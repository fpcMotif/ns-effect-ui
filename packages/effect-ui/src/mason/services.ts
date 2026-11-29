/**
 * NativeScript implementations of `@effect/ui/html` host services:
 * - `Html.Host` (`focus`, `blur`, `scrollIntoView`, `measure`, `select`, `requestSubmit`, `showPicker`)
 * - `HtmlSubscription.AnimationFrames`
 * - `HtmlSubscription.MediaQueries` (dark mode, viewport width/orientation)
 * - `HtmlSubscription.GlobalEvents` (app resume/suspend -> window focus/blur)
 */
import { Html, HtmlSubscription } from '@effect/ui/html';
import { Application, Screen, type View as NSView } from '@nativescript/core';
import type * as Context from 'effect/Context';
import type { EventController } from './events.js';

/**
 * Ensures lightweight standard JS runtime helpers expected by `@effect/ui`
 * exist on NativeScript's V8/JSC runtime.
 */
export function ensureRuntimeGlobals(): void {
  const g = globalThis as Record<string, unknown>;
  if (typeof g['queueMicrotask'] !== 'function') {
    g['queueMicrotask'] = (fn: () => void) => {
      Promise.resolve().then(fn);
    };
  }
  if (
    typeof g['performance'] !== 'object' ||
    g['performance'] === null ||
    typeof (g['performance'] as { now?: unknown }).now !== 'function'
  ) {
    const start = Date.now();
    g['performance'] = { now: () => Date.now() - start };
  }
}

/**
 * Builds the `Html.Host` service over NativeScript/MasonKit views so shared
 * `Html.component(...)` and `HtmlCommand.*` ref commands work natively.
 */
export function makeNativeHtmlHost(
  events: EventController,
): Context.Service.Shape<typeof Html.Host> {
  return {
    focus(element) {
      const view = element as unknown as NSView & { focus?: () => boolean };
      try {
        view?.focus?.();
      } catch {
        // Ignore non-focusable views.
      }
    },

    blur(element) {
      const view = element as unknown as NSView & {
        dismissSoftInput?: () => void;
        blur?: () => void;
      };
      try {
        view?.dismissSoftInput?.();
        view?.blur?.();
      } catch {
        // Ignore views without blur.
      }
    },

    scrollIntoView(element, options) {
      const view = element as unknown as NSView & {
        scrollIntoView?: (opts?: unknown) => void;
      };
      try {
        view?.scrollIntoView?.(options);
      } catch {
        // Ignore if not inside a scroll container.
      }
    },

    measure(element) {
      const view = element as unknown as NSView;
      try {
        const loc = typeof view.getLocationInWindow === 'function'
          ? view.getLocationInWindow()
          : { x: 0, y: 0 };
        const size = typeof view.getActualSize === 'function'
          ? view.getActualSize()
          : { width: 0, height: 0 };
        const x = loc?.x ?? 0;
        const y = loc?.y ?? 0;
        const width = size?.width ?? 0;
        const height = size?.height ?? 0;
        return {
          x,
          y,
          width,
          height,
          top: y,
          left: x,
          right: x + width,
          bottom: y + height,
        };
      } catch {
        return { x: 0, y: 0, width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };
      }
    },

    select(element) {
      const view = element as unknown as NSView & { focus?: () => boolean };
      try {
        view?.focus?.();
      } catch {
        // Ignore non-text views.
      }
    },

    requestSubmit(element) {
      return events.requestFormSubmit(element as unknown as NSView);
    },

    showPicker() {
      return false;
    },
  };
}

/**
 * AnimationFrames service backed by a 60Hz native tick (falls back cleanly to
 * `setTimeout(16)` when running outside a display link).
 */
export function makeNativeAnimationFrames(): HtmlSubscription.AnimationFrames {
  const now = () =>
    typeof globalThis.performance?.now === 'function'
      ? globalThis.performance.now()
      : Date.now();

  return {
    now,
    listen(listener) {
      let stopped = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const tick = () => {
        if (stopped) return;
        listener(now());
        if (!stopped) {
          timer = setTimeout(tick, 16);
        }
      };
      timer = setTimeout(tick, 16);
      return () => {
        stopped = true;
        if (timer !== undefined) clearTimeout(timer);
      };
    },
  };
}

const MEDIA_ROOT_FONT_PX = 16;

function parseMediaLengthPx(raw: string): number | undefined {
  const m = raw.trim().match(/^(\d+(?:\.\d+)?|\.\d+)(px|r?em)?$/);
  if (!m) return undefined;
  const value = Number(m[1]);
  if (!Number.isFinite(value)) return undefined;
  const unit = m[2] ?? 'px';
  if (unit === 'rem' || unit === 'em') return value * MEDIA_ROOT_FONT_PX;
  return value;
}

function compareOp(lhs: number, op: string, rhs: number): boolean {
  switch (op) {
    case '<':
      return lhs < rhs;
    case '<=':
      return lhs <= rhs;
    case '>':
      return lhs > rhs;
    case '>=':
      return lhs >= rhs;
    case '=':
      return lhs === rhs;
    default:
      return false;
  }
}

function readViewportDimension(feature: 'width' | 'height'): number {
  try {
    const s = Screen.mainScreen;
    return feature === 'width' ? (s?.widthDIPs ?? 0) : (s?.heightDIPs ?? 0);
  } catch {
    return 0;
  }
}

function evalMediaFeature(
  rawFeature: string,
  appearanceOverride?: string,
): boolean | undefined {
  const f = rawFeature.trim().replace(/^\(+|\)+$/g, '').trim();
  if (!f) return undefined;

  const colorScheme = f.match(/^prefers-color-scheme\s*:\s*(dark|light)$/);
  if (colorScheme) {
    try {
      const appearance = appearanceOverride ?? Application.systemAppearance?.();
      const isDark = appearance === 'dark';
      return colorScheme[1] === 'dark' ? isDark : !isDark;
    } catch {
      return colorScheme[1] === 'light';
    }
  }

  const orientation = f.match(/^orientation\s*:\s*(landscape|portrait)$/);
  if (orientation) {
    try {
      const s = Screen.mainScreen;
      if (orientation[1] === 'landscape') {
        return s ? s.widthDIPs > s.heightDIPs : false;
      }
      return s ? s.heightDIPs >= s.widthDIPs : true;
    } catch {
      return orientation[1] === 'portrait';
    }
  }

  // Classic prefix syntax: (min-width: 48rem), (max-width: 768px), (min-height: 600px), etc.
  const prefix = f.match(/^(min-|max-)?(width|height)\s*:\s*([^\s)]+)$/);
  if (prefix && prefix[2] && prefix[3]) {
    const px = parseMediaLengthPx(prefix[3]);
    if (px === undefined) return undefined;
    const actual = readViewportDimension(prefix[2] as 'width' | 'height');
    if (prefix[1] === 'min-') return actual >= px;
    if (prefix[1] === 'max-') return actual <= px;
    return actual === px;
  }

  // CSS Media Queries Level 4 double-bounded range: (48rem <= width < 64rem)
  const doubleRange = f.match(
    /^([^\s<>=-]+)\s*(<=|<|>=|>)\s*(width|height)\s*(<=|<|>=|>)\s*([^\s<>=-]+)$/,
  );
  if (doubleRange && doubleRange[1] && doubleRange[2] && doubleRange[3] && doubleRange[4] && doubleRange[5]) {
    const leftPx = parseMediaLengthPx(doubleRange[1]);
    const rightPx = parseMediaLengthPx(doubleRange[5]);
    if (leftPx === undefined || rightPx === undefined) return undefined;
    const actual = readViewportDimension(doubleRange[3] as 'width' | 'height');
    return (
      compareOp(leftPx, doubleRange[2], actual) &&
      compareOp(actual, doubleRange[4], rightPx)
    );
  }

  // Level 4 single range: (width >= 48rem), (height < 800px), (width = 390px)
  const featureFirst = f.match(/^(width|height)\s*(<=|>=|<|>|=)\s*([^\s)]+)$/);
  if (featureFirst && featureFirst[1] && featureFirst[2] && featureFirst[3]) {
    const px = parseMediaLengthPx(featureFirst[3]);
    if (px === undefined) return undefined;
    const actual = readViewportDimension(featureFirst[1] as 'width' | 'height');
    return compareOp(actual, featureFirst[2], px);
  }

  // Level 4 reversed single range: (48rem <= width), (800px > height)
  const valueFirst = f.match(/^([^\s<>=-]+)\s*(<=|>=|<|>|=)\s*(width|height)$/);
  if (valueFirst && valueFirst[1] && valueFirst[2] && valueFirst[3]) {
    const px = parseMediaLengthPx(valueFirst[1]);
    if (px === undefined) return undefined;
    const actual = readViewportDimension(valueFirst[3] as 'width' | 'height');
    return compareOp(px, valueFirst[2], actual);
  }

  return undefined;
}

function evalMediaClause(rawClause: string, appearanceOverride?: string): boolean | undefined {
  let clause = rawClause.trim();
  if (!clause) return undefined;

  let negate = false;
  if (clause.startsWith('not ')) {
    negate = true;
    clause = clause.slice(4).trim();
  } else if (clause.startsWith('only ')) {
    clause = clause.slice(5).trim();
  }

  const parts = clause
    .split(/\band\b/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return undefined;

  let evaluatedAny = false;
  for (const part of parts) {
    if (part === 'screen' || part === 'all') {
      evaluatedAny = true;
      continue;
    }
    if (part === 'print') {
      return negate ? true : false;
    }
    const res = evalMediaFeature(part, appearanceOverride);
    if (res === undefined) return undefined;
    evaluatedAny = true;
    if (!res) return negate ? true : false;
  }

  if (!evaluatedAny) return undefined;
  return negate ? false : true;
}

export function evalMediaQuery(query: string, appearanceOverride?: string): boolean | undefined {
  const q = query.trim().toLowerCase();
  if (!q) return undefined;

  const clauses = q.split(',');
  let matchedAny = false;
  let evaluatedAny = false;
  for (const clause of clauses) {
    const res = evalMediaClause(clause, appearanceOverride);
    if (res === undefined) continue;
    evaluatedAny = true;
    if (res) matchedAny = true;
  }
  return evaluatedAny ? matchedAny : undefined;
}

/**
 * MediaQueries service backed by NativeScript's `Application.systemAppearance()`
 * and `Screen.mainScreen`.
 */
export function makeNativeMediaQueries(): HtmlSubscription.MediaQueries {
  return {
    matches: evalMediaQuery,
    listen(query, listener) {
      const q = query.trim().toLowerCase();
      const cleanups: Array<() => void> = [];

      if (q.includes('prefers-color-scheme')) {
        const handler = (args: { newValue?: string }) => {
          const evaluated = evalMediaQuery(query, args.newValue);
          if (evaluated !== undefined) listener(evaluated);
        };
        try {
          Application.on(Application.systemAppearanceChangedEvent, handler as never);
          cleanups.push(() => {
            Application.off(Application.systemAppearanceChangedEvent, handler as never);
          });
        } catch {
          // ignore in non-NativeScript environments
        }
      }
      if (q.includes('orientation') || q.includes('width') || q.includes('height')) {
        const handler = () => {
          const next = evalMediaQuery(query);
          if (next !== undefined) listener(next);
        };
        try {
          Application.on(Application.orientationChangedEvent, handler as never);
          cleanups.push(() => {
            Application.off(Application.orientationChangedEvent, handler as never);
          });
        } catch {
          // ignore in non-NativeScript environments
        }
      }
      return () => {
        for (const fn of cleanups) fn();
      };
    },
  };
}

/**
 * GlobalEvents service bridging NativeScript app resume/suspend to window
 * `focus` / `blur` subscriptions.
 */
export function makeNativeGlobalEvents(): HtmlSubscription.GlobalEvents {
  return {
    listen(target, event, _options, listener) {
      if (target === 'window' && event === 'focus') {
        const handler = () => listener({ defaultPrevented: false }, () => {});
        try {
          Application.on(Application.resumeEvent, handler);
          return () => Application.off(Application.resumeEvent, handler);
        } catch {
          return () => {};
        }
      }
      if (target === 'window' && event === 'blur') {
        const handler = () => listener({ defaultPrevented: false }, () => {});
        try {
          Application.on(Application.suspendEvent, handler);
          return () => Application.off(Application.suspendEvent, handler);
        } catch {
          return () => {};
        }
      }
      return () => {};
    },
  };
}
