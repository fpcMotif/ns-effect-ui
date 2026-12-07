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
import type { DialogPresenter } from './dialog.js';
import { dialogExtension } from './dialog-extension.js';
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
} from './elements.js';
import { createEventController, type EventController } from './events.js';
import type { Extension, ExtensionHooks, SafeAreaInsets, TopLayer } from './extension.js';
import { installTapToDismissKeyboard, syncNativeInput } from './input-native.js';
import { selectExtension } from './select.js';
import { svgExtension } from './svg.js';
import { createTopLayerView, safeAreaInsetsOf } from './top-layer.js';
import { videoExtension } from './video.js';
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
  /**
   * Custom `<dialog>` presenter for the default extensions. With `extensions`,
   * pass it to `dialogExtension` instead.
   */
  readonly dialogPresenter?: DialogPresenter | undefined;
  /**
   * Element behaviors to compose, replacing {@link defaultExtensions}
   * (`<select>`, `<svg>`, `<video>`, `<dialog>`). An element no extension
   * owns renders as a block with its children inline: a `<dialog>` without
   * the dialog extension is always shown.
   */
  readonly extensions?: ReadonlyArray<Extension> | undefined;
  /**
   * The MasonKit root above the app that extensions present overlays such as
   * `<dialog>` into. `run` provides the one it stacks above its `Frame`.
   */
  readonly topLayer?: TopLayer | undefined;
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

const NO_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

const INPUT_TRAIT_ATTRS: ReadonlySet<string> = new Set([
  'type',
  'inputmode',
  'autocapitalize',
  'autocorrect',
  'spellcheck',
  'enterkeyhint',
  'autocomplete',
]);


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

/** The extensions `makeHost` composes when `MakeHostOptions.extensions` is not given. */
export const defaultExtensions = (options?: MakeHostOptions | undefined): ReadonlyArray<Extension> => [
  selectExtension(),
  svgExtension(),
  videoExtension(),
  dialogExtension(options?.dialogPresenter),
];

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
  const pendingReverts = new Set<NSView>();
  let revertScheduled = false;
  let lastTitle: string | undefined;

  const extensions = options?.extensions ?? defaultExtensions(options);
  let elements: Readonly<Record<string, ElementConstructor>> | undefined;
  const elementsOf = (): Readonly<Record<string, ElementConstructor>> | undefined => {
    if (elements !== undefined) return elements;
    let merged = options?.elements;
    for (const extension of extensions) {
      const own = extension.elements?.();
      if (own !== undefined) merged = { ...own, ...merged };
    }
    return (elements = merged ?? {});
  };
  const createView = (tag: string): NSView =>
    options?.createElement ? options.createElement(tag) : createMasonElement(tag, elementsOf());

  const getChildren = (node: MasonNode): Array<MasonNode> => {
    if (isContainer(node)) return node.children;
    let list = childrenMap.get(node);
    if (list === undefined) {
      list = [];
      childrenMap.set(node, list);
    }
    return list;
  };

  const textOf = (node: MasonNode): string => {
    if (isTextNode(node)) return node.data;
    let out = '';
    for (const child of getChildren(node)) out += textOf(child);
    return out;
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

  const hooks: ReadonlyArray<ExtensionHooks> = extensions.map((extension) =>
    extension.make({
      events,
      tagOf: getTagName,
      isElement: (node): node is NSView => node !== undefined && isViewNode(node),
      createText: createTextNode,
      parentOf: (node) => parents.get(node),
      childrenOf: getChildren,
      textOf,
      createElement: createView,
      isControlled: (view, name) => wantedControlled.get(view)?.has(name) === true,
      resolveAssetUrl,
      topLayer: options?.topLayer,
    }),
  );
  const anyHook = (test: (h: ExtensionHooks) => boolean | undefined): boolean => hooks.some(test);
  const tagOf = (node: MasonNode): string => getTagName(node) ?? '';

  /** Elements an extension shows itself instead of attaching them inside their parent. */
  const isPortalElement = (node: MasonNode): boolean =>
    isViewNode(node) && anyHook((h) => h.portal?.(tagOf(node)));

  /** Parents whose children exist only in the logical tree. */
  const rendersChildrenItself = (parent: MasonNode): boolean =>
    isViewNode(parent) && anyHook((h) => h.ownsChildren?.(tagOf(parent)));

  const childrenChanged = (parent: MasonNode): void => {
    for (const h of hooks) h.childrenChanged?.(parent);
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
    const tag = tagOf(view);
    if (anyHook((h) => h.setControlled?.(view, tag, name, value))) return false;
    const wrote = writeCoreControlledProp(view, name, value);
    if (wrote) for (const h of hooks) h.controlledWritten?.(view, tag, name);
    return wrote;
  };

  const writeCoreControlledProp = (view: NSView, name: string, value: unknown): boolean => {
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
      events.syncReportedValue(view, next);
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
    if (name === 'popoverOpen') {
      const next = Boolean(value);
      if (anyView['popoverOpen'] === next) return false;
      setPopoverOpenState(view, next);
      return true;
    }
    if (name === 'open') {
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
        try {
          for (const node of pendingReverts) {
            revertControlled(node);
          }
        } finally {
          pendingReverts.clear();
        }
      });
    }
  };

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

  const accessibleControls = new Set<NSView>();
  const dirtyAccessible = new Set<NSView>();

  const markAccessibleAncestors = (start: MasonNode | undefined): void => {
    let cur: MasonNode | undefined = start;
    while (cur !== undefined) {
      if (isViewNode(cur) && accessibleControls.has(cur)) dirtyAccessible.add(cur);
      cur = parents.get(cur);
    }
  };

  const removedSubtree = (node: MasonNode): void => {
    if (isViewNode(node)) {
      accessibleControls.delete(node);
      dirtyAccessible.delete(node);
      pendingReverts.delete(node);
      const tag = tagOf(node);
      for (const h of hooks) h.removed?.(node, tag);
    }
    for (const child of getChildren(node)) {
      removedSubtree(child);
    }
  };

  const refreshAccessibilityLabels = (): void => {
    if (dirtyAccessible.size === 0) return;
    for (const view of dirtyAccessible) {
      if (!accessibleControls.has(view)) continue;
      const anyView = view as unknown as Record<string, unknown>;
      if (anyView['aria-label'] != null) continue;
      const label = textOf(view).replace(/\s+/g, ' ').trim();
      if (anyView['accessibilityLabel'] !== label) anyView['accessibilityLabel'] = label;
    }
    dirtyAccessible.clear();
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
      const view = createView(tag);
      const tagName = getTagName(view);
      if (tagName !== undefined && initAccessibility(view, tagName)) {
        accessibleControls.add(view);
        dirtyAccessible.add(view);
      }
      if (tagName === 'button') {
        events.wireSubmitTrigger(view);
      } else if (tagName === 'a') {
        events.wireAnchorTrigger(view, followLink);
      }
      if (tagName !== undefined) {
        for (const h of hooks) h.created?.(view, tagName);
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
      markAccessibleAncestors(parents.get(node));
      for (const h of hooks) h.setText?.(node, text);
    },

    setAttr(node, name, value, previous) {
      if (!isViewNode(node)) return;
      const lower = name.toLowerCase();
      const tagName = tagOf(node);
      if (anyHook((h) => h.setAttr?.(node, tagName, name, value, previous))) return;
      if ((lower === 'src' || lower === 'poster') && value) {
        applyAttr(node, name, resolveAssetUrl(value, tagName, lower), previous);
        return;
      }
      applyAttr(node, name, value, previous);
      if (lower === 'aria-label' && accessibleControls.has(node)) {
        dirtyAccessible.add(node);
      }
      if (INPUT_TRAIT_ATTRS.has(lower)) {
        if (tagName === 'input' || tagName === 'textarea') syncNativeInput(node, tagName);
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
          const tag = tagOf(node);
          if (!anyHook((h) => h.setControlled?.(node, tag, name, undefined))) {
            if (name === 'popoverOpen') {
              setPopoverOpenState(node, false);
            } else if (name === 'value') {
              writeCoreControlledProp(node, 'value', '');
            } else if (name === 'checked' || name === 'open') {
              writeCoreControlledProp(node, name, false);
            }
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
      const oldParent = parents.get(node);
      if (oldParent !== undefined) {
        detachLogical(node);
        markAccessibleAncestors(oldParent);
        childrenChanged(oldParent);
      }

      const siblings = getChildren(parent);
      const refIndex = ref === undefined ? -1 : siblings.indexOf(ref);
      const insertIndex = refIndex < 0 ? siblings.length : refIndex;

      // Determine the first real native sibling at or after `insertIndex` BEFORE mutating `siblings`.
      const nativeRef = refIndex < 0 ? undefined : findNextNativeSibling(siblings, refIndex);

      siblings.splice(insertIndex, 0, node);
      parents.set(node, parent);
      attachNative(parent, node, nativeRef);
      markAccessibleAncestors(parent);
      for (const h of hooks) h.inserted?.(node);
    },

    remove(node) {
      removedSubtree(node);
      const parent = parents.get(node);
      detachLogical(node);
      if (parent !== undefined) {
        markAccessibleAncestors(parent);
        childrenChanged(parent);
      }
    },

    removeChildren(parent, nodes) {
      for (const node of nodes) {
        removedSubtree(node);
        detachLogical(node);
      }
      markAccessibleAncestors(parent);
      childrenChanged(parent);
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
      for (const h of hooks) h.commit?.();
    },

    head(head) {
      const title = (head as { readonly title?: string | undefined } | undefined)?.title;
      if (title !== undefined && title !== lastTitle) {
        lastTitle = title;
        options?.onTitle?.(title);
      }
    },

    dispose() {
      for (const h of hooks) h.dispose?.();
      accessibleControls.clear();
      dirtyAccessible.clear();
      pendingReverts.clear();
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
        ...(topLayer ? { topLayer: { view: topLayer, safeAreaInsets: () => safeAreaOf?.() ?? NO_INSETS } } : {}),
        ...options?.host,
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
      const topLayer = createTopLayerView();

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
      let uninstallTapDismiss: (() => void) | undefined;
      appRoot.on('loaded', () => {
        uninstallTapDismiss?.();
        uninstallTapDismiss = installTapToDismissKeyboard(appRoot);
      });
      appRoot.on('unloaded', () => {
        uninstallTapDismiss?.();
        uninstallTapDismiss = undefined;
      });
      safeAreaOf = () => safeAreaInsetsOf(appRoot);
      return appRoot;
    },
  });
}
