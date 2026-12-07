/**
 * Native modal dialog presentation for HTML `<dialog>` elements in `MasonHost`.
 *
 * When an Effect UI view renders `h.dialog.modal(model.open).on("cancel", ...)`,
 * `MasonHost` intercepts the controlled `open` property (`"modal"` | `true` | `false`)
 * and presents the dialog's MasonKit subtree inside a transparent NativeScript
 * fullscreen modal (`showModal`), complete with backdrop scrim tap -> `cancel`
 * event dispatch and automatic `.ns-dark` / `.ns-light` theme scope inheritance.
 */
import { Application, Frame, type View as NSView } from '@nativescript/core';
import { Div } from '@triniwiz/nativescript-masonkit';
import {
  applySheetPresentation,
  parseSheetOptionsFromAttributes,
} from '../sheet/index.js';
import type { SafeAreaInsets } from './extension.js';
import { restoreInlineProperties } from './styles.js';

const IOS_OVER_FULL_SCREEN = 5;
const IOS_PAGE_SHEET = 1;

/**
 * How a `<dialog>` is shown: `'modal'` (`showModal()`), `true` (`show()` /
 * the `open` attribute), `'popover'` (`popoverOpen`, the component draws its
 * own backdrop and handles outside presses), or `false` (closed).
 */
export type DialogMode = 'modal' | 'popover' | boolean;

export interface DialogPresenter {
  readonly sync: (
    dialog: NSView,
    desired: DialogMode,
    callbacks: {
      readonly onCancel: () => void;
      readonly onClose: () => void;
    },
  ) => void;
  readonly dispose: (dialog: NSView) => void;
  readonly disposeAll: () => void;
}

interface ActiveModal {
  readonly root: NSView;
  readonly dialog: NSView;
  closing: boolean;
}

function clearModalWindowBackground(root: NSView): void {
  if (typeof __ANDROID__ !== 'undefined' && __ANDROID__) {
    const dialogFragment = (root as unknown as {
      _dialogFragment?: {
        getDialog?: () => { getWindow?: () => {
          setBackgroundDrawable: (d: unknown) => void;
          clearFlags: (f: number) => void;
        } };
      };
    })._dialogFragment;
    const win = dialogFragment?.getDialog?.()?.getWindow?.();
    if (win) {
      win.setBackgroundDrawable(
        new android.graphics.drawable.ColorDrawable(android.graphics.Color.TRANSPARENT),
      );
      win.clearFlags(android.view.WindowManager.LayoutParams.FLAG_DIM_BEHIND);
    }
  }
  if (typeof __APPLE__ !== 'undefined' && __APPLE__) {
    const controller = (root as unknown as { viewController?: { view: { backgroundColor: unknown } } })
      .viewController;
    if (controller) {
      controller.view.backgroundColor = UIColor.clearColor;
    }
  }
}

function currentThemeClass(): string {
  try {
    const rootView = Application.getRootView();
    if (rootView?.cssClasses?.has('ns-dark')) return 'ns-dark';
    const appearance = Application.systemAppearance?.();
    return appearance === 'dark' ? 'ns-dark' : 'ns-light';
  } catch {
    return 'ns-light';
  }
}

function findPresenter(openStack: ReadonlyArray<ActiveModal>): NSView | undefined {
  const top = openStack[openStack.length - 1];
  if (top) return top.root;
  return Frame.topmost()?.currentPage ?? Application.getRootView() ?? undefined;
}

/**
 * Creates a native `<dialog>` presenter for `MasonHost`.
 */
export function createDialogPresenter(): DialogPresenter {
  const active = new Map<NSView, ActiveModal>();
  const stack: Array<ActiveModal> = [];
  const clickGuarded = new WeakSet<NSView>();

  const detachFromStack = (entry: ActiveModal): void => {
    const idx = stack.indexOf(entry);
    if (idx >= 0) stack.splice(idx, 1);
  };

  const closeModal = (dialog: NSView, byHost: boolean, onClose?: () => void): void => {
    const entry = active.get(dialog);
    if (!entry || entry.closing) return;
    entry.closing = true;
    active.delete(dialog);
    detachFromStack(entry);
    try {
      entry.root.closeModal();
    } catch {
      // Already dismissed by platform.
    }
    try {
      (entry.root as unknown as { removeChild?: (child: NSView) => void }).removeChild?.(dialog);
    } catch {
      // Ignore if already detached.
    }
    if (!byHost) onClose?.();
  };

  return {
    sync(dialog, desired, { onCancel, onClose }) {
      const wantOpen = desired !== false;
      const isOpen = active.has(dialog);

      if (wantOpen === isOpen) return;

      if (!wantOpen) {
        closeModal(dialog, true);
        return;
      }

      const presenter = findPresenter(stack);
      if (!presenter || typeof presenter.showModal !== 'function') return;

      const dialogAttrs = dialog as unknown as Record<string, string | undefined>;
      const isSheet = dialogAttrs['data-presentation'] === 'sheet';
      const isPopover = !isSheet && desired === 'popover';
      const sheetOpts = isSheet ? parseSheetOptionsFromAttributes(dialogAttrs) : undefined;

      // Build a MasonKit modal wrapper. Standard `<dialog>` renders centered over a
      // scrim; `<dialog data-presentation="sheet">` uses native iOS
      // UISheetPresentationController (with Liquid Glass on iOS 26+) / Android bottom sheet.
      const root = new Div() as unknown as NSView;
      root.className = `${currentThemeClass()} ${isSheet ? 'ns-effect-sheet-host' : 'ns-effect-dialog-host'}`;
      const anyRoot = root as unknown as Record<string, unknown>;
      anyRoot['iosOverflowSafeAreaEnabled'] = false;
      if (!isSheet) {
        // Android API 35+ edge-to-edge: fullscreen modals receive unconsumed
        // window insets that inflate every descendant Label unless consumed.
        anyRoot['androidOverflowEdge'] = 'dont-apply';
        root.on('androidOverflowInset', (args) => {
          const inset = (args as unknown as { inset?: Record<string, unknown> })?.inset;
          if (!inset) return;
          inset['topConsumed'] = true;
          inset['bottomConsumed'] = true;
          inset['leftConsumed'] = true;
          inset['rightConsumed'] = true;
        });
      }
      const rootStyle = root.style as unknown as Record<string, unknown>;
      rootStyle['display'] = 'flex';
      rootStyle['flexDirection'] = 'column';
      rootStyle['width'] = '100%';
      rootStyle['height'] = '100%';
      if (isSheet) {
        rootStyle['alignItems'] = 'stretch';
        rootStyle['justifyContent'] = 'flex-start';
        rootStyle['padding'] = 16;
        rootStyle['backgroundColor'] = 'transparent';
      } else if (isPopover) {
        rootStyle['alignItems'] = 'stretch';
        rootStyle['justifyContent'] = 'flex-start';
        rootStyle['backgroundColor'] = 'transparent';
      } else {
        rootStyle['alignItems'] = 'center';
        rootStyle['justifyContent'] = 'center';
        rootStyle['padding'] = 20;
        rootStyle['backgroundColor'] = 'rgba(0, 0, 0, 0.52)';
      }

      // Consume taps on the dialog card itself so they don't bubble to the backdrop.
      if (!clickGuarded.has(dialog)) {
        clickGuarded.add(dialog);
        dialog.on('click', (event) => {
          const ev = event as unknown as Record<string, unknown> | undefined;
          if (typeof ev?.['stopPropagation'] === 'function') {
            (ev['stopPropagation'] as () => void)();
          }
        });
      }

      if (!isSheet && !isPopover) {
        root.on('click', () => {
          onCancel();
        });
      }

      root.on('activityBackPressed', (args) => {
        (args as unknown as { cancel?: boolean }).cancel = true;
        onCancel();
      });

      (root as unknown as { addChild: (child: NSView) => void }).addChild(dialog);

      const entry: ActiveModal = { root, dialog, closing: false };
      active.set(dialog, entry);
      stack.push(entry);

      const applyPresentation = () => {
        if (isSheet) {
          applySheetPresentation(root, sheetOpts);
        } else {
          clearModalWindowBackground(root);
        }
      };

      if (isSheet) {
        root.on('loaded', applyPresentation);
      }
      root.on('showingModally', applyPresentation);
      root.on('shownModally', applyPresentation);

      presenter.showModal(root, {
        context: null,
        closeCallback: () => {
          if (!entry.closing) {
            entry.closing = true;
            active.delete(dialog);
            detachFromStack(entry);
            try {
              (root as unknown as { removeChild?: (child: NSView) => void }).removeChild?.(dialog);
            } catch {
              // Ignore if already detached.
            }
            onClose();
          }
        },
        fullscreen: !isSheet,
        stretched: isSheet,
        animated: true,
        cancelable: isSheet ? sheetOpts?.dismissable !== false : false,
        ios: { presentationStyle: isSheet ? IOS_PAGE_SHEET : IOS_OVER_FULL_SCREEN },
      });
    },

    dispose(dialog) {
      closeModal(dialog, true);
    },

    disposeAll() {
      for (const dialog of [...active.keys()]) {
        closeModal(dialog, true);
      }
    },
  };
}

/**
 * Presents `<dialog>` elements inside `layer`, a MasonKit root stacked above
 * the app's root (the browser's top layer), so the dialog stays in the same
 * MasonKit hit-testing and CSS scope as the page. `layer` is collapsed while
 * no dialog is open. Sheets (`data-presentation="sheet"`) use `fallback`.
 */
export interface TopLayerOptions {
  /** Window safe-area insets in DIPs; dialog content is kept inside them. */
  readonly safeAreaInsets?: (() => SafeAreaInsets) | undefined;
  /** Called when the layer starts or stops showing a dialog. */
  readonly onActiveChange?: ((active: boolean) => void) | undefined;
}

export type { SafeAreaInsets };

const NO_INSETS: SafeAreaInsets = { top: 0, right: 0, bottom: 0, left: 0 };

export function createTopLayerDialogPresenter(
  layer: NSView,
  fallback: DialogPresenter = createDialogPresenter(),
  options?: TopLayerOptions,
): DialogPresenter {
  const insetsNow = (): SafeAreaInsets => {
    try {
      return options?.safeAreaInsets?.() ?? NO_INSETS;
    } catch {
      return NO_INSETS;
    }
  };
  interface Shown {
    readonly wrapper: NSView;
    readonly onCancel: () => void;
    readonly modal: boolean;
    readonly restoreStyle: (() => void) | undefined;
  }
  const shown = new Map<NSView, Shown>();
  const sheets = new Set<NSView>();
  const clickGuarded = new WeakSet<NSView>();
  let backWired = false;
  const layerAsParent = layer as unknown as {
    addChild: (child: NSView) => void;
    removeChild: (child: NSView) => void;
  };

  const onBackPressed = (args: unknown) => {
    const top = [...shown.values()].pop();
    if (!top) return;
    (args as { cancel?: boolean }).cancel = true;
    top.onCancel();
  };

  const updateLayer = (): void => {
    const any = shown.size > 0;
    layer.visibility = any ? 'visible' : 'collapse';
    options?.onActiveChange?.(any);
    if (any === backWired) return;
    const android = (Application as unknown as { android?: { on?: Function; off?: Function } }).android;
    try {
      if (any) {
        android?.on?.('activityBackPressed', onBackPressed);
        backWired = true;
      } else {
        android?.off?.('activityBackPressed', onBackPressed);
        backWired = false;
      }
    } catch {
      // Not on Android.
    }
  };

  /**
   * `@effect/ui-kit` resets a portal `<dialog>` to a zero-size fixed box whose
   * fixed-position children cover the viewport; give it the safe viewport so
   * those children have a box to fill and receive taps.
   */
  const fillIfCollapsed = (dialog: NSView, popover: boolean, insets: SafeAreaInsets): (() => void) | undefined => {
    const style = dialog.style as unknown as Record<string, unknown>;
    const zero = (v: unknown) => v === 0 || v === '0' || v === '0px' || (typeof v === 'object' && v !== null && (v as { value?: number }).value === 0);
    if (!popover && !zero(style['width']) && !zero(style['height'])) return undefined;
    const keys = ['position', 'left', 'top', 'right', 'bottom', 'width', 'height'] as const;
    try {
      style['position'] = 'absolute';
      style['left'] = insets.left;
      style['top'] = insets.top;
      style['right'] = insets.right;
      style['bottom'] = insets.bottom;
      style['width'] = 'auto';
      style['height'] = 'auto';
    } catch {
      return undefined;
    }
    return () => restoreInlineProperties(dialog, keys);
  };

  const close = (dialog: NSView): boolean => {
    const entry = shown.get(dialog);
    if (!entry) return false;
    shown.delete(dialog);
    entry.restoreStyle?.();
    try {
      (entry.wrapper as unknown as { removeChild: (c: NSView) => void }).removeChild(dialog);
    } catch {
      // Already detached.
    }
    try {
      layerAsParent.removeChild(entry.wrapper);
    } catch {
      // Already detached.
    }
    updateLayer();
    return true;
  };

  return {
    sync(dialog, desired, callbacks) {
      const dialogAttrs = dialog as unknown as Record<string, string | undefined>;
      if (sheets.has(dialog) || (desired !== false && dialogAttrs['data-presentation'] === 'sheet')) {
        if (desired === false) sheets.delete(dialog);
        else sheets.add(dialog);
        fallback.sync(dialog, desired, {
          onCancel: callbacks.onCancel,
          onClose: () => {
            sheets.delete(dialog);
            callbacks.onClose();
          },
        });
        return;
      }
      if (desired === false) {
        close(dialog);
        return;
      }
      if (shown.has(dialog)) return;

      const modal = desired === 'modal';
      const popover = desired === 'popover';
      const wrapper = new Div() as unknown as NSView;
      wrapper.className = `${currentThemeClass()} ns-effect-dialog-host`;
      (wrapper as unknown as Record<string, unknown>)['iosOverflowSafeAreaEnabled'] = false;
      const ws = wrapper.style as unknown as Record<string, unknown>;
      ws['position'] = 'absolute';
      ws['left'] = 0;
      ws['top'] = 0;
      ws['width'] = '100%';
      ws['height'] = '100%';
      ws['display'] = 'flex';
      ws['flexDirection'] = 'column';
      ws['alignItems'] = popover ? 'stretch' : 'center';
      ws['justifyContent'] = popover ? 'flex-start' : 'center';
      ws['backgroundColor'] = modal ? 'rgba(0, 0, 0, 0.52)' : 'transparent';
      const insets = insetsNow();
      if (!popover) {
        ws['paddingTop'] = 20 + insets.top;
        ws['paddingRight'] = 20 + insets.right;
        ws['paddingBottom'] = 20 + insets.bottom;
        ws['paddingLeft'] = 20 + insets.left;
      }

      if (!clickGuarded.has(dialog)) {
        clickGuarded.add(dialog);
        dialog.on('click', (event) => {
          const ev = event as unknown as Record<string, unknown> | undefined;
          if (typeof ev?.['stopPropagation'] === 'function') {
            (ev['stopPropagation'] as () => void)();
          }
        });
      }
      if (modal) {
        wrapper.on('click', () => callbacks.onCancel());
      }

      const restoreStyle = fillIfCollapsed(dialog, popover, insets);
      (wrapper as unknown as { addChild: (c: NSView) => void }).addChild(dialog);
      layerAsParent.addChild(wrapper);
      shown.set(dialog, { wrapper, onCancel: callbacks.onCancel, modal, restoreStyle });
      updateLayer();
    },

    dispose(dialog) {
      if (sheets.delete(dialog)) {
        fallback.dispose(dialog);
        return;
      }
      close(dialog);
    },

    disposeAll() {
      for (const dialog of [...shown.keys()]) close(dialog);
      sheets.clear();
      fallback.disposeAll();
    },
  };
}
