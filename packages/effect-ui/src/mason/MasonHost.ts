/**
 * `MasonHost`: an HTML-compatible NativeScript rendering host for `@effect/ui`,
 * powered by `@triniwiz/nativescript-masonkit`.
 *
 * Mounts unmodified `@effect/ui/html` components (`Html.component(...)`): and
 * `@effect/ui-kit` headless components: directly onto native iOS & Android
 * views with Rust/Taffy CSS Flexbox & Grid layout, native `<dialog>` modals,
 * controlled inputs, and `h.keepAlive` support.
 *
 * @example
 * ```ts
 * import { MasonHost } from "@nstudio/nativescript-effect-ui/mason"
 * import { App } from "./App"
 *
 * MasonHost.run(App, {}, {
 *   title: "Effect Studio",
 *   layer: NativePlatformLayer,
 * })
 * ```
 */
import type * as Component from '@effect/ui/Component';
import { Html, HtmlSubscription } from '@effect/ui/html';
import * as Renderer from '@effect/ui/Renderer';
import * as Router from '@effect/ui/Router';
import type * as View from '@effect/ui/View';
import { Application, Frame, GridLayout, Page, Utils, type View as NSView } from '@nativescript/core';
import { Scroll, View as MasonView } from '@triniwiz/nativescript-masonkit';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Option from 'effect/Option';
import type * as AsyncResult from 'effect/reactivity/AsyncResult';
import type * as Scope from 'effect/Scope';
import {
  createDialogPresenter,
  createTopLayerDialogPresenter,
  type DialogMode,
  type DialogPresenter,
  type SafeAreaInsets,
} from './dialog.js';
import {
  createContainerNode,
  createMasonElement,
  createTextNode,
  type ElementConstructor,
  getTagName,
  isContainer,
  isTextNode,
  isViewNode,
  type MasonNode,
  type MasonTextNode,
} from './elements.js';
import { createEventController, type EventController } from './events.js';
import { installTapToDismissKeyboard, syncNativeInput } from './input-native.js';
import { collectSelectOptions, presentSelectPicker, selectedIndex } from './select.js';
import { collectSvgTree, setSvgTree, SVG_TAGS } from './svg.js';
import { setVideoSources } from './video.js';
import {
  ensureRuntimeGlobals,
  makeNativeAnimationFrames,
  makeNativeGlobalEvents,
  makeNativeHtmlHost,
  makeNativeMediaQueries,
} from './services.js';
import { applyAttr, applyNonControlledProp, initAccessibility, setPopoverOpenState } from './styles.js';

/**
 * Passes when a root renders HTML or is host-neutral, matching `BrowserHost.HtmlRoot`.
 */
export type MasonRoot<V> = [Renderer.HostOf<V>] extends [Html.Host]
  ? unknown
  : {
      readonly 'MasonHost.mount shows HTML elements. This root vocabulary needs': Renderer.HostOf<V>;
    };

export interface MakeHostOptions {
  /** Override or extend the HTML tag -> NativeScript/MasonKit view constructor map. */
  readonly elements?: Readonly<Record<string, ElementConstructor>> | undefined;
  /** Custom element factory (primarily useful for headless/mock testing in Node). */
  readonly createElement?: ((tag: string) => NSView) | undefined;
  /** Custom `<dialog>` presenter (defaults to NativeScript `showModal`). */
  readonly dialogPresenter?: DialogPresenter | undefined;
  /** Called whenever the folded document `<title>` changes. */
  readonly onTitle?: ((title: string) => void) | undefined;
  /**
   * Run `onMount` work (`Mount.make` / `Mount.makeStream`). Defaults to `false`:
   * `@effect/ui-kit`'s mounts (Dialog/Drawer focus handling, swipe, ScrollArea
   * and Toast tracking) need a browser DOM and fail their component on native
   * views. Enable it for host-neutral mounts such as `NativeMotion.track`
   * when the tree renders no ui-kit components that mount.
   */
  readonly runsMounts?: boolean | undefined;
  /**
   * Rewrites URL attributes (`src`, `poster`) before they reach the native
   * view. Natively there is no document origin, so root-relative URLs such as
   * `/media/photo.jpg` need a base. Takes precedence over `assetBaseUrl`.
   */
  readonly resolveUrl?: ((url: string, context: { readonly tag: string; readonly attribute: string }) => string) | undefined;
  /**
   * Base that relative and root-relative `src` / `poster` URLs resolve
   * against, e.g. `https://cdn.example.com` or `~/assets` (an app folder).
   */
  readonly assetBaseUrl?: string | undefined;
  /**
   * Called when an `<a href>` is tapped and no click handler prevented it.
   * Return `true` when handled. Without it, hrefs the mounted `Router` parses
   * navigate that Router, and absolute `http(s):`, `mailto:` and `tel:` URLs
   * open with the system handler.
   */
  readonly onNavigate?: ((href: string) => boolean | void) | undefined;
}

export interface MountOptions<V extends View.Elements, RF = never, Events = unknown> {
  readonly onEmit?: ((event: Events) => void) | undefined;
  readonly fallback?:
    | ((
        failure: AsyncResult.Failure<never, unknown>,
        h: View.Helper<never, {}> & View.Tags<V, never>,
      ) => View.Content<never, RF>)
    | undefined;
  readonly query?: Renderer.QueryOptions | undefined;
  readonly head?: boolean | undefined;
  readonly host?: MakeHostOptions | undefined;
}

export interface RunOptions<V extends View.Elements, RF = never, Events = unknown, R = never>
  extends MountOptions<V, RF, Events> {
  /** Initial NativeScript ActionBar title (also updated dynamically by `Head.title`). */
  readonly title?: string | undefined;
  /** Hide the native ActionBar for full-bleed custom headers. Defaults to `false`. */
  readonly actionBarHidden?: boolean | undefined;
  /** Enable MasonKit CSS Preflight defaults (`box-sizing: border-box`, `margin: 0`, etc.). Defaults to `true`. */
  readonly preflight?: boolean | undefined;
  /** Additional class names applied to the root MasonKit scroll container. */
  readonly rootClassName?: string | undefined;
  /** Application Effect Layer providing domain/platform services (e.g. `Haptics`, `DeviceInfo`). */
  readonly layer?: Layer.Layer<R, never, never> | undefined;
  /** Optional custom root container factory instead of the default `Page` + `Scroll`. */
  readonly createRoot?: ((mountInto: (container: NSView, page?: Page) => void) => NSView) | undefined;
}

export const controlledProps: ReadonlySet<string> = new Set([
  'value',
  'checked',
  'selected',
  'open',
  'popoverOpen',
]);

const INPUT_TRAIT_ATTRS: ReadonlySet<string> = new Set([
  'type',
  'inputmode',
  'autocapitalize',
  'autocorrect',
  'spellcheck',
  'enterkeyhint',
  'autocomplete',
]);


const dialogModeOf = (name: string, value: unknown): DialogMode => {
  if (!value) return false;
  if (name === 'popoverOpen') return 'popover';
  return value === 'modal' ? 'modal' : true;
};

interface HostInternals {
  /** Router-backed link navigation, supplied when a `Router` is in context. */
  readonly navigate?: ((href: string) => boolean) | undefined;
}

/**
 * Builds link navigation over the `Router` in context, if any, mirroring
 * `BrowserRouter`: only hrefs the routes parse are followed.
 */
const routerNavigation: Effect.Effect<HostInternals> = Effect.map(
  Effect.serviceOption(Router.Router),
  (router): HostInternals =>
    Option.isNone(router)
      ? {}
      : {
          navigate: (href) => {
            const r = router.value;
            if (Option.isNone(r.routes.parse(href) as Option.Option<unknown>)) return false;
            Effect.runFork(r.navigate(href));
            return true;
          },
        },
);

type MasonParentView = NSView & {
  insertBefore?: (child: unknown, ref: unknown) => void;
  addChild?: (child: unknown) => void;
  removeChild?: (child: unknown) => void;
  removeChildren?: () => void;
};

/**
 * Builds a `Renderer.Host<MasonNode>` backed by NativeScript + MasonKit, plus
 * its `EventController` and `dispose` cleanup hook.
 */
export function makeHost(
  options?: MakeHostOptions | undefined,
  internal?: HostInternals | undefined,
): Renderer.Host<MasonNode> & {
  readonly eventController: EventController;
  readonly dispose: () => void;
} {
  ensureRuntimeGlobals();

  const parents = new WeakMap<MasonNode, MasonNode>();
  const childrenMap = new WeakMap<MasonNode, Array<MasonNode>>();
  const wantedControlled = new WeakMap<NSView, Map<string, unknown>>();
  const pendingDialogs = new Map<NSView, DialogMode>();
  const activeDialogs = new Set<NSView>();
  const pendingReverts = new Set<NSView>();
  let revertScheduled = false;
  let lastTitle: string | undefined;

  const dialogPresenter = options?.dialogPresenter ?? createDialogPresenter();

  const getChildren = (node: MasonNode): Array<MasonNode> => {
    if (isContainer(node)) return node.children;
    let list = childrenMap.get(node);
    if (list === undefined) {
      list = [];
      childrenMap.set(node, list);
    }
    return list;
  };

  /**
   * `<dialog>` nodes are tracked in the logical tree (so `parentOf`/`nextOf`
   * remain exact for Effect UI reconciliation) but are presented via native
   * `showModal` rather than attached inline into their parent's visual tree.
   */
  const isPortalElement = (node: MasonNode): boolean =>
    isViewNode(node) && getTagName(node) === 'dialog';

  /** Parents whose children exist only in the logical tree. */
  const rendersChildrenItself = (parent: MasonNode): boolean => {
    if (!isViewNode(parent)) return false;
    const tag = getTagName(parent);
    return (
      tag === 'select' ||
      tag === 'optgroup' ||
      tag === 'datalist' ||
      tag === 'video' ||
      (tag !== undefined && SVG_TAGS.has(tag))
    );
  };

  /** Attributes as written, for elements the host draws from their attributes. */
  const rawAttrs = new WeakMap<MasonNode, Record<string, string>>();
  const recordsRawAttrs = (tag: string | undefined): boolean =>
    tag === 'source' || (tag !== undefined && SVG_TAGS.has(tag));
  const recordAttr = (node: MasonNode, name: string, value: string | undefined): void => {
    let attrs = rawAttrs.get(node);
    if (attrs === undefined) {
      attrs = {};
      rawAttrs.set(node, attrs);
    }
    if (value === undefined) delete attrs[name];
    else attrs[name] = value;
  };

  const dirtySvgs = new Set<NSView>();
  const dirtyVideos = new Set<NSView>();
  /** Queues a redraw of the outermost `<svg>` containing `node`, and of a `<video>` owning it. */
  const markDrawnAncestors = (node: MasonNode): void => {
    let svg: NSView | undefined;
    let cur: MasonNode | undefined = node;
    let depth = 0;
    while (cur !== undefined) {
      if (isViewNode(cur)) {
        const tag = getTagName(cur);
        if (tag === 'svg') svg = cur;
        else if (tag === 'video' && depth <= 1) dirtyVideos.add(cur);
      }
      cur = parents.get(cur);
      depth++;
    }
    if (svg !== undefined) dirtySvgs.add(svg);
  };
  const isInsideSvg = (node: MasonNode): boolean => {
    for (let cur = parents.get(node); cur !== undefined; cur = parents.get(cur)) {
      if (isViewNode(cur) && getTagName(cur) === 'svg') return true;
    }
    return false;
  };

  const findNextNativeSibling = (
    siblings: ReadonlyArray<MasonNode>,
    fromIndex: number,
  ): MasonNode | undefined => {
    for (let i = fromIndex; i < siblings.length; i++) {
      const candidate = siblings[i]!;
      if (!isPortalElement(candidate) && !isContainer(candidate)) {
        return candidate;
      }
    }
    return undefined;
  };

  const writeControlledProp = (view: NSView, name: string, value: unknown): boolean => {
    const anyView = view as unknown as Record<string, unknown>;
    if (name === 'value') {
      const next = value == null ? '' : String(value);
      const current = String(anyView['value'] ?? anyView['text'] ?? '');
      if (current === next) return false;
      events.setSuppressing(true);
      try {
        anyView['value'] = next;
        if ('text' in anyView && typeof anyView['text'] === 'string') {
          anyView['text'] = next;
        }
      } finally {
        events.setSuppressing(false);
      }
      if (selectLabels.has(view)) refreshSelect(view);
      return true;
    }
    if (name === 'checked') {
      const next = Boolean(value);
      if (Boolean(anyView['checked']) === next) return false;
      events.setSuppressing(true);
      try {
        anyView['checked'] = next;
      } finally {
        events.setSuppressing(false);
      }
      return true;
    }
    if (name === 'open' || name === 'popoverOpen') {
      if (getTagName(view) === 'dialog') {
        pendingDialogs.set(view, dialogModeOf(name, value));
        return false;
      }
      if (name === 'popoverOpen') {
        const next = Boolean(value);
        if (anyView['popoverOpen'] === next) return false;
        setPopoverOpenState(view, next);
        return true;
      }
      const next = Boolean(value);
      if (Boolean(anyView['open']) === next) return false;
      anyView['open'] = next;
      return true;
    }
    if (anyView[name] === value) return false;
    anyView[name] = value;
    return true;
  };

  const revertControlled = (view: NSView): void => {
    const wanted = wantedControlled.get(view);
    if (!wanted) return;
    for (const [prop, value] of wanted) {
      writeControlledProp(view, prop, value);
    }
  };

  const scheduleRevert = (view: NSView): void => {
    pendingReverts.add(view);
    if (!revertScheduled) {
      revertScheduled = true;
      queueMicrotask(() => {
        revertScheduled = false;
        for (const node of pendingReverts) {
          revertControlled(node);
        }
        pendingReverts.clear();
      });
    }
  };

  const events = createEventController(
    {
      parentOf: (node) => parents.get(node),
      childrenOf: (node) => getChildren(node),
    },
    (node, handled) => {
      if (!wantedControlled.has(node)) return;
      if (handled) scheduleRevert(node);
      else revertControlled(node);
    },
  );

  const detachNative = (parent: MasonNode, child: MasonNode): void => {
    if (isContainer(parent) || isPortalElement(child) || rendersChildrenItself(parent)) return;
    const p = parent as MasonParentView;
    try {
      if (typeof p.removeChild === 'function') {
        p.removeChild(child);
      }
    } catch {
      // Ignore if native child was already removed.
    }
  };

  const attachNative = (
    parent: MasonNode,
    child: MasonNode,
    nativeRef: MasonNode | undefined,
  ): void => {
    if (isContainer(parent) || isPortalElement(child) || rendersChildrenItself(parent)) return;
    const p = parent as MasonParentView;
    if (typeof p.insertBefore === 'function') {
      p.insertBefore(child, nativeRef ?? null);
    } else if (typeof p.addChild === 'function' && isViewNode(child)) {
      p.addChild(child);
    }
  };

  const closeDialogsInSubtree = (node: MasonNode): void => {
    if (isViewNode(node)) {
      accessibleControls.delete(node);
      selectLabels.delete(node);
      dirtySvgs.delete(node);
      dirtyVideos.delete(node);
    }
    if (isViewNode(node) && activeDialogs.has(node)) {
      activeDialogs.delete(node);
      pendingDialogs.delete(node);
      dialogPresenter.dispose(node);
    }
    for (const child of getChildren(node)) {
      closeDialogsInSubtree(child);
    }
  };

  /**
   * An accessibility element hides its descendants from VoiceOver/TalkBack, so
   * buttons and links without `aria-label` get their text content as label.
   */
  const accessibleControls = new Set<NSView>();
  const textOf = (node: MasonNode): string => {
    if (isTextNode(node)) return node.data;
    let out = '';
    for (const child of getChildren(node)) out += textOf(child);
    return out;
  };
  const selectLabels = new Map<NSView, MasonTextNode>();
  const selectTree = {
    childrenOf: (node: MasonNode) => getChildren(node),
    tagOf: (node: MasonNode) => getTagName(node),
    textOf: (node: MasonNode) => textOf(node),
    attrOf: (node: MasonNode, name: string) =>
      isViewNode(node) ? (node as unknown as Record<string, unknown>)[name] : undefined,
  };
  const refreshSelect = (select: NSView): void => {
    const label = selectLabels.get(select);
    if (!label) return;
    const opts = collectSelectOptions<MasonNode>(select, selectTree);
    const index = selectedIndex(opts, (select as unknown as Record<string, unknown>)['value']);
    const text = index >= 0 ? opts[index]!.label : '';
    if (label.data !== `${text} \u25BE`) label.data = `${text} \u25BE`;
    const anyView = select as unknown as Record<string, unknown>;
    if (anyView['aria-label'] == null && anyView['accessibilityLabel'] !== text) {
      anyView['accessibilityLabel'] = text;
    }
  };
  const openSelect = (select: NSView): void => {
    if ((select as unknown as Record<string, unknown>)['disabled'] !== undefined) return;
    const opts = collectSelectOptions<MasonNode>(select, selectTree);
    const title = (select as unknown as Record<string, unknown>)['aria-label'];
    void presentSelectPicker(opts, typeof title === 'string' ? title : undefined).then((index) => {
      if (index === undefined) return;
      const anySelect = select as unknown as Record<string, unknown>;
      if (anySelect['value'] === opts[index]!.value) return;
      events.setSuppressing(true);
      try {
        anySelect['value'] = opts[index]!.value;
      } finally {
        events.setSuppressing(false);
      }
      refreshSelect(select);
      events.emitControlEdit(select);
    });
  };
  const initSelect = (select: NSView): void => {
    const label = createTextNode('');
    const labelView = options?.createElement
      ? options.createElement('span')
      : createMasonElement('span', options?.elements);
    (labelView as MasonParentView).insertBefore?.(label, null);
    (select as MasonParentView).insertBefore?.(labelView, null);
    selectLabels.set(select, label);
    if (typeof select.on === 'function') select.on('click', () => openSelect(select));
  };

  const refreshAccessibilityLabels = (): void => {
    for (const view of accessibleControls) {
      const anyView = view as unknown as Record<string, unknown>;
      if (anyView['aria-label'] != null || selectLabels.has(view)) continue;
      const label = textOf(view).replace(/\s+/g, ' ').trim();
      if (anyView['accessibilityLabel'] !== label) anyView['accessibilityLabel'] = label;
    }
  };

  const resolveAssetUrl = (url: string, tag: string, attribute: string): string => {
    if (options?.resolveUrl) return options.resolveUrl(url, { tag, attribute });
    const base = options?.assetBaseUrl;
    if (!base || /^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith('~') || url.startsWith('//')) {
      return url;
    }
    const trimmedBase = base.endsWith('/') ? base.slice(0, -1) : base;
    return url.startsWith('/') ? `${trimmedBase}${url}` : `${trimmedBase}/${url}`;
  };

  const followLink = (href: string): boolean => {
    if (options?.onNavigate) return options.onNavigate(href) === true;
    if (internal?.navigate?.(href) === true) return true;
    if (/^(https?:|mailto:|tel:|sms:)/i.test(href)) {
      try {
        return Utils.openUrl(href);
      } catch {
        return false;
      }
    }
    return false;
  };

  const detachLogical = (node: MasonNode): void => {
    const oldParent = parents.get(node);
    if (oldParent === undefined) return;
    const list = getChildren(oldParent);
    const idx = list.indexOf(node);
    if (idx >= 0) list.splice(idx, 1);
    parents.delete(node);
    detachNative(oldParent, node);
  };

  return {
    eventController: events,

    createElement(tag) {
      const view = options?.createElement
        ? options.createElement(tag)
        : createMasonElement(tag, options?.elements);
      const tagName = getTagName(view);
      if (tagName !== undefined && initAccessibility(view, tagName)) {
        accessibleControls.add(view);
      }
      if (tagName === 'button') {
        events.wireSubmitTrigger(view);
      } else if (tagName === 'a') {
        events.wireAnchorTrigger(view, followLink);
      } else if (tagName === 'select') {
        initSelect(view);
      }
      return view;
    },

    createText(text) {
      return createTextNode(text);
    },

    createContainer() {
      return createContainerNode();
    },

    setText(node, text) {
      if (!isTextNode(node)) return;
      if (node.data === text) return;
      node.text = text;
      // Writing `.data` triggers MasonKit's installed native text-node proxy
      // (see MasonKit `common.js` `_installTextNodeProxy`), updating native text
      // and requesting layout automatically.
      node.data = text;
    },

    setAttr(node, name, value, previous) {
      if (!isViewNode(node)) return;
      const lower = name.toLowerCase();
      const tagName = getTagName(node);
      if (recordsRawAttrs(tagName)) {
        recordAttr(node, name, value);
        markDrawnAncestors(node);
        if (tagName !== 'svg' && tagName !== 'source') return;
      } else if (isInsideSvg(node)) {
        recordAttr(node, name, value);
        markDrawnAncestors(node);
        return;
      }
      if (lower === 'open' && getTagName(node) === 'dialog') {
        const wanted = wantedControlled.get(node);
        if (!wanted?.has('open') && !wanted?.has('popoverOpen')) {
          pendingDialogs.set(node, value !== undefined);
        }
        (node as unknown as Record<string, unknown>)['open'] = value;
        return;
      }
      if ((lower === 'src' || lower === 'poster') && value) {
        applyAttr(node, name, resolveAssetUrl(value, getTagName(node) ?? '', lower), previous);
        return;
      }
      applyAttr(node, name, value, previous);
      if (INPUT_TRAIT_ATTRS.has(lower)) {
        const inputTag = getTagName(node);
        if (inputTag === 'input' || inputTag === 'textarea') syncNativeInput(node, inputTag);
      }
    },

    setProp(node, name, value) {
      if (!isViewNode(node)) return;

      if (controlledProps.has(name)) {
        if (name === 'value' || name === 'checked') {
          events.ensureControlledListener(node);
        }
        let wanted = wantedControlled.get(node);
        if (value === undefined) {
          wanted?.delete(name);
          if ((name === 'open' || name === 'popoverOpen') && getTagName(node) === 'dialog') {
            pendingDialogs.set(node, false);
          } else if (name === 'popoverOpen') {
            setPopoverOpenState(node, false);
          }
        } else {
          if (wanted === undefined) {
            wanted = new Map();
            wantedControlled.set(node, wanted);
          }
          wanted.set(name, value);
          writeControlledProp(node, name, value);
        }
        return;
      }

      applyNonControlledProp(node, name, value);
    },

    insertBefore(parent, node, ref) {
      // Remove from previous parent first if reparenting or moving.
      if (parents.get(node) !== undefined) {
        detachLogical(node);
      }

      const siblings = getChildren(parent);
      const refIndex = ref === undefined ? -1 : siblings.indexOf(ref);
      const insertIndex = refIndex < 0 ? siblings.length : refIndex;

      // Determine the first real native sibling at or after `insertIndex` BEFORE mutating `siblings`.
      const nativeRef = refIndex < 0 ? undefined : findNextNativeSibling(siblings, refIndex);

      siblings.splice(insertIndex, 0, node);
      parents.set(node, parent);
      attachNative(parent, node, nativeRef);
      markDrawnAncestors(node);
    },

    remove(node) {
      closeDialogsInSubtree(node);
      const parent = parents.get(node);
      if (parent !== undefined) markDrawnAncestors(parent);
      detachLogical(node);
    },

    removeChildren(parent, nodes) {
      markDrawnAncestors(parent);
      for (const node of nodes) {
        closeDialogsInSubtree(node);
        detachLogical(node);
      }
    },

    parentOf(node) {
      return parents.get(node);
    },

    nextOf(node) {
      const parent = parents.get(node);
      if (parent === undefined) return undefined;
      const siblings = getChildren(parent);
      const idx = siblings.indexOf(node);
      return idx >= 0 ? siblings[idx + 1] : undefined;
    },

    setEvents(node, handlers, dispatch, eventOptions) {
      if (!isViewNode(node)) return;
      events.setEvents(node, handlers, dispatch, eventOptions);
    },

    elements: [Html.name],
    controlled: controlledProps,
    runsMounts: options?.runsMounts ?? false,

    commit() {
      refreshAccessibilityLabels();
      for (const select of selectLabels.keys()) refreshSelect(select);
      for (const svg of dirtySvgs) {
        if (isInsideSvg(svg)) continue;
        setSvgTree(
          svg,
          collectSvgTree<MasonNode>(svg, {
            tagOf: (n) => getTagName(n),
            attrsOf: (n) => rawAttrs.get(n) ?? {},
            childrenOf: (n) => getChildren(n),
          }),
        );
      }
      dirtySvgs.clear();
      for (const video of dirtyVideos) {
        const sources = getChildren(video)
          .filter((c) => isViewNode(c) && getTagName(c) === 'source')
          .map((c) => {
            const attrs = rawAttrs.get(c) ?? {};
            return {
              src: attrs['src'] ? resolveAssetUrl(attrs['src'], 'source', 'src') : '',
              ...(attrs['type'] ? { type: attrs['type'] } : {}),
            };
          })
          .filter((source) => source.src !== '');
        setVideoSources(video, sources);
      }
      dirtyVideos.clear();
      if (pendingDialogs.size === 0) return;
      for (const [dialog, desired] of pendingDialogs) {
        const wantOpen = desired !== false;
        if (wantOpen) activeDialogs.add(dialog);
        else activeDialogs.delete(dialog);

        dialogPresenter.sync(dialog, desired, {
          onCancel: () => {
            events.fireDirect(dialog, 'cancel', { cancelable: true });
          },
          onClose: () => {
            activeDialogs.delete(dialog);
            events.fireDirect(dialog, 'close', { returnValue: '' });
          },
        });
      }
      pendingDialogs.clear();
    },

    head(head) {
      const title = (head as { readonly title?: string | undefined } | undefined)?.title;
      if (title !== undefined && title !== lastTitle) {
        lastTitle = title;
        options?.onTitle?.(title);
      }
    },

    dispose() {
      pendingDialogs.clear();
      activeDialogs.clear();
      dialogPresenter.disposeAll();
    },
  };
}

function makeHostContext(
  host: ReturnType<typeof makeHost>,
): Context.Context<Renderer.Renderer | Html.Host> {
  return Context.make(Renderer.Renderer, { host }).pipe(
    Context.add(Html.Host, makeNativeHtmlHost(host.eventController)),
    Context.add(HtmlSubscription.AnimationFrames, makeNativeAnimationFrames()),
    Context.add(HtmlSubscription.MediaQueries, makeNativeMediaQueries()),
    Context.add(HtmlSubscription.GlobalEvents, makeNativeGlobalEvents()),
  );
}

/**
 * Provides `Renderer.Renderer`, `Html.Host`, and native `HtmlSubscription`
 * services for the life of the Layer.
 */
export const layer = (
  options?: MakeHostOptions | undefined,
): Layer.Layer<Renderer.Renderer | Html.Host> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const host = makeHost(options, yield* routerNavigation);
      yield* Effect.addFinalizer(() => Effect.sync(host.dispose));
      return makeHostContext(host);
    }),
  );

/**
 * Mounts an Effect UI HTML component tree into a NativeScript/MasonKit
 * container view for the life of the current Scope, returning its `Renderer.Root`.
 */
export const mountEffect = <
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  R,
  V extends View.Elements,
  RF = never,
  RP = never,
>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, any> & MasonRoot<V>,
  props: Props | Effect.Effect<Props, never, RP>,
  container: NSView,
  options?: MountOptions<V, RF, Events> | undefined,
): Effect.Effect<
  Renderer.Root<Model, Msg>,
  never,
  Exclude<R | RF | RP, Html.Host> | Scope.Scope
> =>
  Effect.gen(function* () {
    const host = makeHost(options?.host, yield* routerNavigation);
    yield* Effect.addFinalizer(() => Effect.sync(host.dispose));
    return yield* Effect.provideContext(
      Renderer.mount(component as any, props as any, container, {
        fallback: options?.fallback as any,
        query: options?.query,
        head: options?.head,
        onEmit: options?.onEmit,
      }),
      makeHostContext(host),
    );
  }) as any;

/**
 * A Layer that mounts an Effect UI HTML component tree into a NativeScript /
 * MasonKit container view for as long as the Layer is built.
 */
export const mount = <
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  R,
  V extends View.Elements,
  RF = never,
  RP = never,
>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, any> & MasonRoot<V>,
  props: Props | Effect.Effect<Props, never, RP>,
  container: NSView,
  options?: MountOptions<V, RF, Events> | undefined,
): Layer.Layer<never, never, Exclude<R | RF | RP, Html.Host>> =>
  Layer.effectDiscard(mountEffect(component, props, container, options)) as any;

/**
 * Launches a NativeScript application rendering an Effect UI HTML component
 * through `MasonHost` inside a `Frame` -> `Page` -> MasonKit `Scroll` root.
 *
 * Updates the NativeScript `ActionBar` title automatically whenever the
 * component tree updates `Head.title(...)`.
 */
export function run<
  Name extends string,
  Props,
  Model,
  Msg,
  Events,
  R,
  V extends View.Elements,
  RF = never,
  RP = never,
>(
  component: Component.Members<Name, Props, Model, Msg, Events, R, V, any> & MasonRoot<V>,
  props: Props | Effect.Effect<Props, never, RP>,
  options?: RunOptions<V, RF, Events, Exclude<R | RF | RP, Html.Host>> | undefined,
): void {
  ensureRuntimeGlobals();
  if (options?.preflight !== false) {
    MasonView.preflight = true;
  }

  let safeAreaOf: (() => SafeAreaInsets) | undefined;
  const mountInto = (container: NSView, page?: Page, topLayer?: NSView): void => {
    const onTitle = (title: string) => {
      if (page?.actionBar) {
        page.actionBar.title = title;
      }
      options?.host?.onTitle?.(title);
    };

    const appLayer = mount(component, props, container, {
      ...options,
      host: {
        ...options?.host,
        dialogPresenter:
          options?.host?.dialogPresenter ??
          (topLayer
            ? createTopLayerDialogPresenter(topLayer, undefined, {
                safeAreaInsets: () => safeAreaOf?.() ?? { top: 0, right: 0, bottom: 0, left: 0 },
              })
            : undefined),
        onTitle,
      },
    });

    const provided = options?.layer
      ? Layer.provide(appLayer, options.layer)
      : appLayer;

    Effect.runFork(Layer.launch(provided as Layer.Layer<never, never, never>));
  };

  Application.run({
    create: () => {
      if (options?.createRoot) {
        return options.createRoot(mountInto);
      }

      // `<dialog>` renders in a second MasonKit root above the Frame (the
      // browser's top layer), covering the whole window; the presenter keeps
      // dialog content inside the safe area.
      const topLayer = new Scroll() as unknown as NSView;
      topLayer.className = 'mason-top-layer';
      const topLayerStyle = topLayer.style as unknown as Record<string, unknown>;
      topLayerStyle['width'] = '100%';
      topLayerStyle['height'] = '100%';
      topLayer.visibility = 'collapse';
      const overflowing = topLayer as unknown as Record<string, unknown>;
      overflowing['iosOverflowSafeArea'] = true;
      overflowing['iosOverflowSafeAreaEnabled'] = true;

      const frame = new Frame();
      frame.navigate({
        create: () => {
          const page = new Page();
          page.actionBarHidden = options?.actionBarHidden ?? false;
          if (options?.title && page.actionBar) {
            page.actionBar.title = options.title;
          }

          const scroll = new Scroll() as unknown as NSView;
          scroll.className = options?.rootClassName ?? 'mason-root';
          const scrollStyle = scroll.style as unknown as Record<string, unknown>;
          scrollStyle['width'] = '100%';
          scrollStyle['height'] = '100%';

          page.content = scroll;
          mountInto(scroll, page, topLayer);
          return page;
        },
        animated: false,
      });

      const appRoot = new GridLayout();
      (appRoot as unknown as Record<string, unknown>)['iosOverflowSafeArea'] = true;
      appRoot.addChild(frame);
      appRoot.addChild(topLayer);
      appRoot.once('loaded', () => {
        installTapToDismissKeyboard(appRoot);
      });
      safeAreaOf = () => {
        const px = appRoot.getSafeAreaInsets();
        const dip = (n: number) => Utils.layout.toDeviceIndependentPixels(n);
        return { top: dip(px.top), right: dip(px.right), bottom: dip(px.bottom), left: dip(px.left) };
      };
      return appRoot;
    },
  });
}
