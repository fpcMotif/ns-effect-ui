/**
 * The browser's top layer for `MasonHost`: a MasonKit root stacked above the
 * app that `<dialog>` presents into, so dialog content keeps MasonKit
 * hit-testing and CSS scope instead of moving into a native modal.
 *
 * `MasonHost.run` stacks it above its `Frame`. Roots `MasonHost` does not own
 * (`MasonHost.mount`, `mountEffect`, `layer`, `run` with `createRoot`) get one
 * attached to the app window the first time a dialog opens.
 */
import { Application, GridLayout, IOSHelper, Utils, type View as NSView } from '@nativescript/core';
import { Scroll } from '@triniwiz/nativescript-masonkit';
import {
  createDialogPresenter,
  createTopLayerDialogPresenter,
  type DialogPresenter,
  type SafeAreaInsets,
} from './dialog.js';

const NO_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };
// UIViewAutoresizing.FlexibleWidth | FlexibleHeight
const IOS_FLEXIBLE_SIZE = 2 | 16;

/** The MasonKit root `<dialog>` presents into, covering its parent and collapsed while empty. */
export function createTopLayerView(): NSView {
  const topLayer = new Scroll() as unknown as NSView;
  topLayer.className = 'mason-top-layer';
  const style = topLayer.style as unknown as Record<string, unknown>;
  style['width'] = '100%';
  style['height'] = '100%';
  // A scrolling root has an indefinite height on Android, where the dialog
  // wrapper's `height: 100%` would collapse to its padding.
  style['overflow'] = 'hidden';
  topLayer.visibility = 'collapse';
  const overflowing = topLayer as unknown as Record<string, unknown>;
  overflowing['iosOverflowSafeArea'] = true;
  overflowing['iosOverflowSafeAreaEnabled'] = true;
  return topLayer;
}

/** `view`'s safe-area insets in DIPs. */
export function safeAreaInsetsOf(view: NSView): SafeAreaInsets {
  const px = view.getSafeAreaInsets();
  const dip = (n: number) => Utils.layout.toDeviceIndependentPixels(n);
  return { top: dip(px.top), right: dip(px.right), bottom: dip(px.bottom), left: dip(px.left) };
}

/** A top layer attached to a window, outside the app's view tree. */
export interface WindowTopLayer {
  /** The MasonKit root dialogs are added to. */
  readonly layer: NSView;
  /** The `UIWindow` / `Activity` it is attached to. */
  readonly owner: unknown;
  readonly setActive: (active: boolean) => void;
  readonly safeAreaInsets: () => SafeAreaInsets;
  readonly detach: () => void;
}

type RootableView = NSView & {
  _setupAsRootView(context: unknown): void;
  callLoaded(): void;
  callUnloaded(): void;
  _tearDownUI(force?: boolean): void;
  viewController: unknown;
};

/**
 * A `GridLayout` holding the top layer, like the root `MasonHost.run` builds:
 * a MasonKit root without a parent view is laid out offset by half its size
 * (triniwiz/nativescript-mason#238).
 */
function createHost(): { host: RootableView; layer: NSView } {
  const host = new GridLayout() as unknown as RootableView;
  const layer = createTopLayerView();
  (host as unknown as GridLayout).addChild(layer);
  const anyHost = host as unknown as Record<string, unknown>;
  anyHost['iosOverflowSafeArea'] = true;
  anyHost['androidOverflowEdge'] = 'ignore';
  // Classed like a modal root: `:root` compiles to `.ns-root, .ns-modal`, so
  // CSS variables resolve, and `.ns-ios` / `.ns-dark` selectors match as they
  // do under the app root.
  const classes = ['ns-modal'];
  try {
    for (const c of Application.getRootView()?.cssClasses ?? []) {
      if (c.startsWith('ns-') && c !== 'ns-root') classes.push(c);
    }
  } catch {
    // No root view yet.
  }
  host.className = classes.join(' ');
  (host.style as unknown as Record<string, unknown>)['backgroundColor'] = 'transparent';
  return { host, layer };
}

// Platform code sits inside inline `__APPLE__` / `__ANDROID__` checks so the
// NativeScript compiler drops it from the other platform's build.

function syncHostThemeClass(host: NSView, appearance: unknown): void {
  const isDark = appearance === 'dark';
  const classes = (host.className ?? '')
    .split(/\s+/)
    .filter((c) => c.length > 0 && c !== 'ns-dark' && c !== 'ns-light');
  classes.push(isDark ? 'ns-dark' : 'ns-light');
  host.className = classes.join(' ');
}

function wireThemeSync(host: NSView): () => void {
  const onAppearance = (args: { newValue?: unknown }) => {
    syncHostThemeClass(host, args?.newValue);
  };
  try {
    Application.on(Application.systemAppearanceChangedEvent, onAppearance);
  } catch {
    return () => {};
  }
  return () => {
    try {
      Application.off(Application.systemAppearanceChangedEvent, onAppearance);
    } catch {
      // Already detached.
    }
  };
}

function iosWindow(): UIWindow | undefined {
  if (typeof __APPLE__ !== 'undefined' && __APPLE__) {
    if (typeof UIWindow === 'undefined') return undefined;
    const root = Application.getRootView() as unknown as
      | { nativeViewProtected?: UIView; viewController?: UIViewController }
      | undefined;
    const direct =
      root?.nativeViewProtected?.window ??
      root?.viewController?.view?.window ??
      UIApplication.sharedApplication.keyWindow;
    if (direct) return direct;
    try {
      const scenes = (UIApplication.sharedApplication as unknown as { connectedScenes?: NSSet<unknown> })
        .connectedScenes;
      if (scenes) {
        const all = scenes.allObjects;
        for (let i = 0; i < all.count; i++) {
          const scene = all.objectAtIndex(i) as {
            activationState?: number;
            windows?: NSArray<UIWindow>;
            keyWindow?: UIWindow;
          };
          if (scene.keyWindow) return scene.keyWindow;
          const wins = scene.windows;
          if (wins && wins.count > 0) {
            for (let j = 0; j < wins.count; j++) {
              const w = wins.objectAtIndex(j);
              if (w.isKeyWindow) return w;
            }
            if (scene.activationState === 0) return wins.objectAtIndex(0);
          }
        }
      }
    } catch {
      // connectedScenes unavailable on older iOS.
    }
    return undefined;
  }
  return undefined;
}

function attachIOS(): WindowTopLayer | undefined {
  if (typeof __APPLE__ !== 'undefined' && __APPLE__) {
    const window = iosWindow();
    if (!window) return undefined;
    const { host, layer } = createHost();
    host._setupAsRootView({});
    // A layout controller re-measures the host whenever it requests layout,
    // as it does for root views and modals.
    const controller = IOSHelper.UILayoutViewController.initWithOwner(
      new WeakRef(host as NSView),
    ) as unknown as UIViewController;
    const container = controller.view;
    container.addSubview(host.nativeViewProtected as UIView);
    host.viewController = controller;
    container.backgroundColor = UIColor.clearColor;
    container.frame = window.bounds;
    container.autoresizingMask = IOS_FLEXIBLE_SIZE;
    // Hidden views take no touches; a visible container would swallow every tap.
    container.hidden = true;
    window.addSubview(container);
    host.callLoaded();
    const unwireTheme = wireThemeSync(host);
    return {
      layer,
      owner: window,
      setActive(active) {
        container.hidden = !active;
        if (active) container.setNeedsLayout();
      },
      safeAreaInsets() {
        const i = window.safeAreaInsets;
        return { top: i.top, right: i.right, bottom: i.bottom, left: i.left };
      },
      detach() {
        unwireTheme();
        container.removeFromSuperview();
        host.callUnloaded();
        host._tearDownUI(true);
      },
    };
  }
  return undefined;
}

function androidActivity(): androidx.appcompat.app.AppCompatActivity | undefined {
  if (typeof __ANDROID__ !== 'undefined' && __ANDROID__) {
    return Application.android?.foregroundActivity ?? Application.android?.startActivity;
  }
  return undefined;
}

function androidInsets(host: NSView): SafeAreaInsets {
  if (typeof __ANDROID__ !== 'undefined' && __ANDROID__) {
    const view = host.nativeViewProtected as android.view.View | undefined;
    const insets = view?.getRootWindowInsets();
    if (!view || !insets) return NO_INSETS;
    let px: { left: number; top: number; right: number; bottom: number };
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      const types = android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout();
      px = insets.getInsets(types);
    } else {
      px = {
        left: insets.getSystemWindowInsetLeft(),
        top: insets.getSystemWindowInsetTop(),
        right: insets.getSystemWindowInsetRight(),
        bottom: insets.getSystemWindowInsetBottom(),
      };
    }
    // The window insets are measured from the window edges; the host may start inside them.
    const root = view.getRootView();
    const loc = host.getLocationInWindow() ?? { x: 0, y: 0 };
    const dip = (n: number) => Utils.layout.toDeviceIndependentPixels(n);
    // Before its first layout the host has no size; it will fill the window.
    const width = view.getWidth() || root.getWidth();
    const height = view.getHeight() || root.getHeight();
    const right = dip(root.getWidth()) - loc.x - dip(width);
    const bottom = dip(root.getHeight()) - loc.y - dip(height);
    return {
      top: Math.max(0, dip(px.top) - loc.y),
      left: Math.max(0, dip(px.left) - loc.x),
      right: Math.max(0, dip(px.right) - right),
      bottom: Math.max(0, dip(px.bottom) - bottom),
    };
  }
  return NO_INSETS;
}

function attachAndroid(): WindowTopLayer | undefined {
  if (typeof __ANDROID__ !== 'undefined' && __ANDROID__) {
    const activity = androidActivity();
    const content = activity?.findViewById(android.R.id.content) as android.view.ViewGroup | null | undefined;
    if (!activity || !content) return undefined;
    const { host, layer } = createHost();
    host._setupAsRootView(activity);
    const params = new android.widget.FrameLayout.LayoutParams(
      android.view.ViewGroup.LayoutParams.MATCH_PARENT,
      android.view.ViewGroup.LayoutParams.MATCH_PARENT,
    );
    const hostView = host.nativeViewProtected as android.view.View;
    content.addView(hostView, params);
    host.callLoaded();
    const unwireTheme = wireThemeSync(host);
    return {
      layer,
      owner: activity,
      // The host takes no touches while the layer inside it is collapsed.
      setActive: () => {},
      safeAreaInsets: () => androidInsets(host),
      detach() {
        unwireTheme();
        content.removeView(hostView);
        host.callUnloaded();
        host._tearDownUI(true);
      },
    };
  }
  return undefined;
}

/** The window the next dialog shows in: the key `UIWindow` or the foreground `Activity`. */
function currentWindowOwner(): unknown {
  return iosWindow() ?? androidActivity();
}

/** Attaches a top layer to the current window; `undefined` where there is none. */
export function attachWindowTopLayer(): WindowTopLayer | undefined {
  return attachIOS() ?? attachAndroid();
}

export interface WindowDialogPresenterOptions {
  /** Presents sheets, and every dialog when no top layer can be attached. */
  readonly fallback?: DialogPresenter | undefined;
  readonly attach?: (() => WindowTopLayer | undefined) | undefined;
  readonly windowOwner?: (() => unknown) | undefined;
  readonly warn?: ((message: string) => void) | undefined;
}

let warnedNoWindow = false;

/**
 * Presents `<dialog>` in a top layer attached to the app window, for roots
 * `MasonHost` does not own. Sheets (`data-presentation="sheet"`) use the
 * native fallback, as does every dialog when no window is available.
 */
export function createWindowDialogPresenter(options?: WindowDialogPresenterOptions): DialogPresenter {
  const fallback = options?.fallback ?? createDialogPresenter();
  const attach = options?.attach ?? attachWindowTopLayer;
  const windowOwner = options?.windowOwner ?? currentWindowOwner;
  const warn = options?.warn ?? ((message: string) => console.warn(message));

  let current: { readonly top: WindowTopLayer; readonly presenter: DialogPresenter } | undefined;
  const routed = new Map<NSView, DialogPresenter>();

  const release = (): void => {
    if (!current) return;
    const { top } = current;
    current = undefined;
    try {
      top.detach();
    } catch {
      // Window already gone.
    }
  };

  const topLayerPresenter = (): DialogPresenter | undefined => {
    if (current) {
      const inUse = [...routed.values()].includes(current.presenter);
      if (inUse || current.top.owner === windowOwner()) return current.presenter;
      release();
    }
    let top: WindowTopLayer | undefined;
    try {
      top = attach();
    } catch {
      top = undefined;
    }
    if (!top) {
      const onDevice =
        (typeof __APPLE__ !== 'undefined' && __APPLE__) || (typeof __ANDROID__ !== 'undefined' && __ANDROID__);
      if (!warnedNoWindow && onDevice) {
        warnedNoWindow = true;
        warn(
          '[effect-ui] MasonHost found no app window to attach the <dialog> top layer to, so dialogs use a native modal, which iOS lays out offset. Mount after the app window exists, or pass host.dialogPresenter.',
        );
      }
      return undefined;
    }
    const presenter = createTopLayerDialogPresenter(top.layer, fallback, {
      safeAreaInsets: top.safeAreaInsets,
      onActiveChange: top.setActive,
    });
    current = { top, presenter };
    return presenter;
  };

  return {
    sync(dialog, desired, callbacks) {
      const wrappedCallbacks = {
        onCancel: callbacks.onCancel,
        onClose: () => {
          routed.delete(dialog);
          callbacks.onClose();
        },
      };
      const owner = routed.get(dialog);
      if (owner) {
        if (desired === false) routed.delete(dialog);
        owner.sync(dialog, desired, wrappedCallbacks);
        return;
      }
      if (desired === false) return;
      const isSheet = (dialog as unknown as Record<string, unknown>)['data-presentation'] === 'sheet';
      const target = (isSheet ? undefined : topLayerPresenter()) ?? fallback;
      routed.set(dialog, target);
      target.sync(dialog, desired, wrappedCallbacks);
    },

    dispose(dialog) {
      const owner = routed.get(dialog);
      routed.delete(dialog);
      owner?.dispose(dialog);
    },

    disposeAll() {
      routed.clear();
      current?.presenter.disposeAll();
      fallback.disposeAll();
      release();
    },
  };
}
