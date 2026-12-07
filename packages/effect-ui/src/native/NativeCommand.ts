/**
 * Ref Commands for the dedicated NativeScript vocabulary (`Native.component`).
 */
import * as Command from '@effect/ui/Command';
import * as Component from '@effect/ui/Component';
import * as Renderer from '@effect/ui/Renderer';
import type { View as NSView } from '@nativescript/core';
import type * as Context from 'effect/Context';
import * as Effect from 'effect/Effect';
import * as Option from 'effect/Option';
import * as Schema from 'effect/Schema';
import * as Native from './Native.js';

export interface Found {
  readonly found: boolean;
}

const withNode = <N, A>(
  ref: Renderer.Ref<N>,
  f: (host: Context.Service.Shape<typeof Native.Host>, node: N) => A,
): Effect.Effect<Option.Option<A>, never, Renderer.Refs | Native.Host> =>
  Renderer.Refs.use((refs) =>
    Effect.flatMap(refs.lookup(ref), (node) =>
      Option.isNone(node)
        ? Effect.succeed(Option.none())
        : Native.Host.useSync((host) => Option.some(f(host, node.value))),
    ),
  );

const found = <N>(
  ref: Renderer.Ref<N>,
  f: (host: Context.Service.Shape<typeof Native.Host>, node: N) => void,
): Effect.Effect<Found, never, Renderer.Refs | Native.Host> =>
  Effect.map(withNode(ref, f), (done): Found => ({ found: Option.isSome(done) }));

export const Focus: Command.Factory<{ readonly ref: Renderer.Ref<any> }, Found> = Command.make(
  'NativeCommand.focus',
  { args: { ref: Renderer.Ref } },
  ({ ref }) => found(ref, (host, node) => host.focus(node as NSView)),
);

export const Blur: Command.Factory<{ readonly ref: Renderer.Ref<any> }, Found> = Command.make(
  'NativeCommand.blur',
  { args: { ref: Renderer.Ref } },
  ({ ref }) => found(ref, (host, node) => host.blur(node as NSView)),
);

export const Measure: Command.Factory<
  { readonly ref: Renderer.Ref<any> },
  Option.Option<Native.NativeRect>
> = Command.make(
  'NativeCommand.measure',
  { args: { ref: Renderer.Ref } },
  ({ ref }) => withNode(ref, (host, node) => host.measure(node as NSView)),
);

const Vec2 = Schema.Struct({ x: Schema.Number, y: Schema.Number });

export const Animate: Command.Factory<
  {
    readonly ref: Renderer.Ref<any>;
    readonly opacity?: number | undefined;
    readonly scale?: { readonly x: number; readonly y: number } | undefined;
    readonly translate?: { readonly x: number; readonly y: number } | undefined;
    readonly duration?: number | undefined;
    readonly delay?: number | undefined;
    readonly rotate?: number | undefined;
    readonly curve?: string | undefined;
  },
  Component.Noop
> = Command.make(
  'NativeCommand.animate',
  {
    args: {
      ref: Renderer.Ref,
      opacity: Schema.optional(Schema.Number),
      scale: Schema.optional(Vec2),
      translate: Schema.optional(Vec2),
      duration: Schema.optional(Schema.Number),
      delay: Schema.optional(Schema.Number),
      rotate: Schema.optional(Schema.Number),
      curve: Schema.optional(Schema.String),
    },
  },
  ({ ref, opacity, scale, translate, duration, delay, rotate, curve }) =>
    Effect.gen(function* () {
      const refs = yield* Renderer.Refs;
      const host = yield* Native.Host;
      const node = yield* refs.lookup(ref as Renderer.Ref<NSView>);
      if (Option.isSome(node)) {
        const opts: Native.NativeAnimateOptions = {
          opacity,
          scale,
          translate,
          duration,
          delay,
          rotate,
          curve,
        };
        const target = node.value as NSView & {
          createAnimation?: (o: unknown) => { play(): Promise<void>; cancel(): void };
        };
        if (typeof target.createAnimation === 'function') {
          yield* Effect.callback<void>((resume) => {
            let anim: { play(): Promise<void>; cancel(): void } | undefined;
            try {
              anim = target.createAnimation!(opts);
              void anim.play().then(
                () => resume(Effect.void),
                () => resume(Effect.void),
              );
            } catch {
              resume(Effect.void);
              return;
            }
            return Effect.sync(() => {
              try {
                anim?.cancel();
              } catch {
                // Already settled.
              }
            });
          });
        } else {
          yield* Effect.tryPromise({
            try: () => host.animate(node.value, opts),
            catch: () => undefined,
          }).pipe(Effect.ignore);
        }
      }
      return Component.noop;
    }),
);

export const ScrollTo: Command.Factory<
  {
    readonly ref: Renderer.Ref<any>;
    readonly offset: number;
    readonly animated?: boolean | undefined;
  },
  Found
> = Command.make(
  'NativeCommand.scrollTo',
  {
    args: {
      ref: Renderer.Ref,
      offset: Schema.Number,
      animated: Schema.optional(Schema.Boolean),
    },
  },
  ({ ref, offset, animated }) =>
    found(ref, (host, node) => {
      if (host.scrollTo) {
        host.scrollTo(node as NSView, offset, animated);
      } else {
        try {
          (node as unknown as { scrollToVerticalOffset?: (y: number, a: boolean) => void })
            .scrollToVerticalOffset?.(offset, animated ?? true);
        } catch {
          // Ignore non-scrollable view.
        }
      }
    }),
);

export const focus = (ref: Renderer.Ref<NSView>) => Command.asNoop(Focus.make({ ref }));
export const blur = (ref: Renderer.Ref<NSView>) => Command.asNoop(Blur.make({ ref }));
export const measure = <Msg>(
  ref: Renderer.Ref<NSView>,
  f: (rect: Option.Option<Native.NativeRect>) => Msg,
) => Command.map(Measure.make({ ref }), f);
export const animate = (
  ref: Renderer.Ref<NSView>,
  options: Native.NativeAnimateOptions,
) => Animate.make({ ref, ...options });
export const scrollTo = (
  ref: Renderer.Ref<NSView>,
  offset: number,
  animated?: boolean,
) => Command.asNoop(ScrollTo.make({ ref, offset, animated }));
