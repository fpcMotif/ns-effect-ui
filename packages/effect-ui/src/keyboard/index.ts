/**
 * Native keyboard height/phase `Subscription` and docked composer helpers for
 * `@nstudio/nativescript-effect-ui`: zero plugins.
 *
 * - **iOS:** Subscribes directly to `NSNotificationCenter.defaultCenter`
 *   (`UIKeyboardWillChangeFrameNotification` / `UIKeyboardWillHideNotification`).
 * - **Android:** Reads real IME insets via `androidx.core.view.ViewCompat`
 *   (`WindowInsetsCompat.Type.ime()`), converting pixels to DIPs.
 * - **Tests:** `makeTestKeyboardLayer()` provides deterministic `.emit(...)`
 *   driving `Keyboard.watch(...)` in Node Vitest.
 */
import * as Command from '@effect/ui/Command';
import * as Component from '@effect/ui/Component';
import * as Subscription from '@effect/ui/Subscription';
import * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Layer from 'effect/Layer';
import * as Queue from 'effect/Queue';
import * as Schema from 'effect/Schema';
import * as Stream from 'effect/Stream';

export const KeyboardPhase = Schema.Literals(['hidden', 'showing', 'visible', 'hiding']);
export type KeyboardPhase = typeof KeyboardPhase.Type;

export const KeyboardState = Schema.Struct({
  visible: Schema.Boolean,
  height: Schema.Number,
  durationMs: Schema.Number,
  phase: KeyboardPhase,
});
export type KeyboardState = typeof KeyboardState.Type;

export const initialKeyboardState: KeyboardState = {
  visible: false,
  height: 0,
  durationMs: 0,
  phase: 'hidden',
};

export interface KeyboardServiceShape {
  readonly current: Effect.Effect<KeyboardState>;
  readonly changes: Stream.Stream<KeyboardState>;
  readonly dismiss: Effect.Effect<void>;
}

/**
 * Host-agnostic Effect `Context.Service` for keyboard visibility, height,
 * animation duration, and programmatic dismissal.
 */
export class Keyboard extends Context.Service<Keyboard, KeyboardServiceShape>()(
  '@nstudio/nativescript-effect-ui/Keyboard',
) {}

/**
 * Effect UI `Command.Service` that dismisses the native software keyboard.
 */
export class DismissKeyboard extends Command.Service<DismissKeyboard>()('Keyboard/Dismiss', {
  args: {},
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const kb = yield* Keyboard;
      return () => kb.dismiss.pipe(Effect.as(Component.noop));
    }),
  );
}

/**
 * Effect UI `Subscription` streaming native keyboard state transitions to your
 * component's `update` handler.
 */
export const watchKeyboard = <Msg>(
  toMessage: (state: KeyboardState) => Msg,
): Subscription.Subscription<Msg, Keyboard> =>
  Subscription.make('Keyboard/watch', null, () =>
    Stream.unwrap(
      Effect.gen(function* () {
        const kb = yield* Keyboard;
        return Stream.map(kb.changes, toMessage);
      }),
    ),
  );

/**
 * Computes docked composer styles so an input bar sits cleanly above the
 * active keyboard (or resting safe-area inset when hidden).
 */
export function dockedComposerStyle(
  state: KeyboardState,
  restingBottomInset = 12,
): { readonly marginBottom: number; readonly paddingBottom: number } {
  const bottom = state.visible ? Math.max(0, Math.round(state.height)) : restingBottomInset;
  return {
    marginBottom: bottom,
    paddingBottom: state.visible ? 8 : 12,
  };
}

/**
 * Creates a live NativeScript `Keyboard` Layer using direct iOS
 * `NSNotificationCenter` and Android `WindowInsetsCompat.Type.ime()` APIs.
 */
export const KeyboardNativeLayer: Layer.Layer<Keyboard> = Layer.sync(Keyboard, () => {
  let latest: KeyboardState = initialKeyboardState;

  const sameState = (a: KeyboardState, b: KeyboardState): boolean =>
    a.visible === b.visible && a.height === b.height && a.phase === b.phase;

  const dismiss: Effect.Effect<void> = Effect.suspend(() => {
    if (typeof __APPLE__ !== 'undefined' && __APPLE__) {
      return Effect.sync(() => {
        try {
          UIApplication.sharedApplication.sendActionToFromForEvent(
            'resignFirstResponder',
            null,
            null,
            null,
          );
        } catch {
          // Ignore on simulator / unavailable native window.
        }
      });
    }
    if (typeof __ANDROID__ !== 'undefined' && __ANDROID__) {
      return Effect.tryPromise({
        try: async () => {
          const { Application, Utils } = await import('@nativescript/core');
          const activity =
            Application.android?.foregroundActivity ?? Application.android?.startActivity;
          const focus = activity?.getCurrentFocus?.() ?? activity?.getWindow?.()?.getDecorView?.();
          const imm = Utils.android
            .getApplicationContext()
            ?.getSystemService(
              android.content.Context.INPUT_METHOD_SERVICE,
            ) as android.view.inputmethod.InputMethodManager | null;
          if (focus && imm) {
            imm.hideSoftInputFromWindow(focus.getWindowToken(), 0);
          }
        },
        catch: () => undefined,
      }).pipe(Effect.ignore);
    }
    return Effect.void;
  });

  const changes: Stream.Stream<KeyboardState> = Stream.callback<KeyboardState>((queue) =>
    Effect.gen(function* () {
      const push = (next: KeyboardState) => {
        if (sameState(latest, next)) return;
        latest = next;
        Queue.offerUnsafe(queue, next);
      };

      if (typeof __APPLE__ !== 'undefined' && __APPLE__) {
        const center = NSNotificationCenter.defaultCenter;
        const readDurationMs = (notification: NSNotification): number => {
          const durValue = notification.userInfo?.objectForKey(
            UIKeyboardAnimationDurationUserInfoKey,
          ) as NSNumber | null;
          return durValue ? Math.round(durValue.doubleValue * 1000) : 250;
        };
        const currentWindowHeight = (): number => {
          const win = UIApplication.sharedApplication.keyWindow;
          return win ? win.bounds.size.height : UIScreen.mainScreen.bounds.size.height;
        };
        const onFrameChange = (notification: NSNotification) => {
          try {
            const info = notification.userInfo;
            const endValue = info?.objectForKey(UIKeyboardFrameEndUserInfoKey) as NSValue | null;
            const windowH = currentWindowHeight();
            const endRect = endValue?.CGRectValue;
            const height = endRect ? Math.max(0, Math.round(windowH - endRect.origin.y)) : 0;
            const durationMs = readDurationMs(notification);
            push({
              visible: height > 0,
              height,
              durationMs,
              phase: height > 0 ? 'visible' : 'hidden',
            });
          } catch {
            // Ignore malformed notification payload.
          }
        };

        const showObs = center.addObserverForNameObjectQueueUsingBlock(
          UIKeyboardWillChangeFrameNotification,
          null,
          NSOperationQueue.mainQueue,
          onFrameChange,
        );
        const hideObs = center.addObserverForNameObjectQueueUsingBlock(
          UIKeyboardWillHideNotification,
          null,
          NSOperationQueue.mainQueue,
          (notification: NSNotification) => {
            push({
              visible: false,
              height: 0,
              durationMs: readDurationMs(notification),
              phase: 'hidden',
            });
          },
        );

        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            center.removeObserver(showObs);
            center.removeObserver(hideObs);
          }),
        );
        return;
      }

      if (typeof __ANDROID__ !== 'undefined' && __ANDROID__) {
        const { Application, Utils } = yield* Effect.promise(() => import('@nativescript/core'));
        const activity =
          Application.android?.foregroundActivity ?? Application.android?.startActivity;
        const decorView = activity?.getWindow?.()?.getDecorView?.();
        const vto = decorView?.getViewTreeObserver?.();
        if (decorView && vto && typeof androidx !== 'undefined') {
          // Use ViewTreeObserver + getRootWindowInsets instead of
          // setOnApplyWindowInsetsListener so we do not clobber NativeScript's
          // own API 35+ edge-to-edge inset dispatch.
          const listener = new android.view.ViewTreeObserver.OnGlobalLayoutListener({
            onGlobalLayout() {
              try {
                const insets = androidx.core.view.ViewCompat.getRootWindowInsets(decorView);
                if (!insets) return;
                const imeType = androidx.core.view.WindowInsetsCompat.Type.ime();
                const navType = androidx.core.view.WindowInsetsCompat.Type.navigationBars();
                const visible = insets.isVisible(imeType);
                const imeBottom = insets.getInsets(imeType).bottom;
                const navBottom = insets.getInsets(navType).bottom;
                const px = Math.max(0, imeBottom - navBottom);
                const height = visible
                  ? Math.max(0, Math.round(Utils.layout.toDeviceIndependentPixels(px)))
                  : 0;
                push({
                  visible,
                  height,
                  durationMs: 220,
                  phase: visible ? 'visible' : 'hidden',
                });
              } catch {
                // Ignore insets read failure.
              }
            },
          });
          vto.addOnGlobalLayoutListener(listener);
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              try {
                const currentVto = decorView.getViewTreeObserver();
                if (currentVto?.isAlive()) {
                  currentVto.removeOnGlobalLayoutListener(listener);
                }
              } catch {
                // View already detached.
              }
            }),
          );
        }
      }
    }),
  );

  return {
    current: Effect.sync(() => latest),
    changes,
    dismiss,
  };
});

/**
 * Deterministic in-memory `Keyboard` test Layer for Node Vitest suites.
 */
export function makeTestKeyboardLayer(): {
  readonly layer: Layer.Layer<Keyboard>;
  readonly emit: (state: KeyboardState) => void;
  readonly getDismissCount: () => number;
} {
  let latest: KeyboardState = initialKeyboardState;
  let dismissCount = 0;
  const listeners = new Set<(state: KeyboardState) => void>();

  const emit = (state: KeyboardState) => {
    latest = state;
    for (const listener of listeners) {
      listener(state);
    }
  };

  const layer = Layer.succeed(Keyboard, {
    current: Effect.sync(() => latest),
    changes: Stream.callback<KeyboardState>((queue) =>
      Effect.gen(function* () {
        const listener = (state: KeyboardState) => {
          Queue.offerUnsafe(queue, state);
        };
        listeners.add(listener);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            listeners.delete(listener);
          }),
        );
      }),
    ),
    dismiss: Effect.sync(() => {
      dismissCount += 1;
      if (latest.visible) {
        emit({ visible: false, height: 0, durationMs: 0, phase: 'hidden' });
      }
    }),
  });

  return {
    layer,
    emit,
    getDismissCount: () => dismissCount,
  };
}

export const NativeKeyboard = {
  Keyboard,
  KeyboardPhase,
  KeyboardState,
  initialKeyboardState,
  DismissKeyboard,
  watchKeyboard,
  dockedComposerStyle,
  KeyboardNativeLayer,
  makeTestKeyboardLayer,
} as const;
