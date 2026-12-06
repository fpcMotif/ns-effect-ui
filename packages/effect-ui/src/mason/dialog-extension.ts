/**
 * `<dialog>` for `MasonHost`: dialogs stay in the logical tree, so `parentOf`
 * and `nextOf` stay exact for reconciliation, but a {@link DialogPresenter}
 * shows them instead of their parent.
 */
import type { View as NSView } from '@nativescript/core';
import { createTopLayerDialogPresenter, type DialogMode, type DialogPresenter } from './dialog.js';
import type { Extension } from './extension.js';
import { createWindowDialogPresenter } from './top-layer.js';

const dialogModeOf = (name: string, value: unknown): DialogMode => {
  if (!value) return false;
  if (name === 'popoverOpen') return 'popover';
  return value === 'modal' ? 'modal' : true;
};

const isOpenProp = (name: string): boolean => name === 'open' || name === 'popoverOpen';

/**
 * Presents `<dialog>` with `presenter`. By default dialogs present into the
 * host's top layer, or one attached to the app window when it has none.
 */
export function dialogExtension(presenter?: DialogPresenter | undefined): Extension {
  return {
    make: (host) => {
      const top = host.topLayer;
      const dialogs =
        presenter ??
        (top !== undefined
          ? createTopLayerDialogPresenter(top.view, undefined, { safeAreaInsets: top.safeAreaInsets })
          : createWindowDialogPresenter());
      const pending = new Map<NSView, DialogMode>();
      const active = new Set<NSView>();
      return {
        portal: (tag) => tag === 'dialog',
        setAttr: (view, tag, name, value) => {
          if (tag !== 'dialog' || name.toLowerCase() !== 'open') return false;
          if (!host.isControlled(view, 'open') && !host.isControlled(view, 'popoverOpen')) {
            pending.set(view, value !== undefined);
          }
          (view as unknown as Record<string, unknown>)['open'] = value;
          return true;
        },
        setControlled: (view, tag, name, value) => {
          if (tag !== 'dialog' || !isOpenProp(name)) return false;
          pending.set(view, dialogModeOf(name, value));
          return true;
        },
        removed: (view) => {
          if (!active.has(view)) return;
          active.delete(view);
          pending.delete(view);
          dialogs.dispose(view);
        },
        commit: () => {
          if (pending.size === 0) return;
          for (const [dialog, desired] of pending) {
            if (desired !== false) active.add(dialog);
            else active.delete(dialog);
            dialogs.sync(dialog, desired, {
              onCancel: () => {
                host.events.fireDirect(dialog, 'cancel', { cancelable: true });
              },
              onClose: () => {
                active.delete(dialog);
                host.events.fireDirect(dialog, 'close', { returnValue: '' });
              },
            });
          }
          pending.clear();
        },
        dispose: () => {
          pending.clear();
          active.clear();
          dialogs.disposeAll();
        },
      };
    },
  };
}
