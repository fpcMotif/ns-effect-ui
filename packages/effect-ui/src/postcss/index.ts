/**
 * PostCSS pipeline that turns Tailwind v4 / modern web CSS into stylesheets
 * NativeScript core and MasonKit apply correctly. Node-only (build time); the
 * runtime-safe value rewrites live in `./values`.
 *
 * ```ts
 * // vite.config.ts
 * import { masonPostcssPlugins } from '@nstudio/nativescript-effect-ui/postcss';
 * css: { postcss: { plugins: masonPostcssPlugins() } }
 * ```
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';
import type { AcceptedPlugin, AtRule, ChildNode, Container, Declaration, Plugin, Root } from 'postcss';
import postcssNesting from 'postcss-nesting';
import { DEFAULT_SPACING, convertMediaQuery, normalizeMasonDeclaration, resolveRem, resolveSpacingCalc } from './values.ts';

export {
  DEFAULT_SPACING,
  convertMediaQuery,
  convertModernColor,
  normalizeLineHeight,
  normalizeMasonDeclaration,
} from './values.ts';

export interface MasonPostcssOptions {
  /**
   * Directory `@tailwindcss/postcss` and `@nativescript/tailwind` are resolved
   * from (the app's own copies). Defaults to `process.cwd()`.
   */
  readonly projectRoot?: string;
  /**
   * Options for `@tailwindcss/postcss`, or `false` to leave Tailwind out of the
   * chain. `optimize` is always off: its Lightning CSS pass appends `px` to the
   * unitless lengths NativeScript reads as DIPs.
   */
  readonly tailwind?: Readonly<Record<string, unknown>> | false;
}

export interface MasonPostcssPluginOptions {
  /**
   * The `@nativescript/tailwind` PostCSS plugin/processor, run between the
   * guard steps; `null` skips it.
   */
  readonly nsTailwind: AcceptedPlugin | null;
}

/**
 * The full chain for a NativeScript + MasonKit app: `@tailwindcss/postcss`
 * followed by {@link masonPostcss}. Keep it last in the PostCSS plugin list.
 */
export function masonPostcssPlugins(options: MasonPostcssOptions = {}): AcceptedPlugin[] {
  const appRequire = createRequire(join(options.projectRoot ?? process.cwd(), 'package.json'));
  const nsTailwind = appRequire('@nativescript/tailwind') as AcceptedPlugin;
  const plugins: AcceptedPlugin[] = [];
  if (options.tailwind !== false) {
    const tailwind = loadTailwindPostcss(appRequire);
    plugins.push(tailwind({ ...options.tailwind, optimize: false }));
  }
  plugins.push(masonPostcss({ nsTailwind }));
  return plugins;
}

type TailwindPostcss = (options: Record<string, unknown>) => AcceptedPlugin;

/** The app's `@tailwindcss/postcss`, else the copy `@nativescript/tailwind` depends on. */
function loadTailwindPostcss(appRequire: NodeJS.Require): TailwindPostcss {
  const unwrap = (mod: unknown) =>
    ((mod as { default?: TailwindPostcss }).default ?? mod) as TailwindPostcss;
  try {
    return unwrap(appRequire('@tailwindcss/postcss'));
  } catch (error) {
    const viaNsTailwind = createRequire(appRequire.resolve('@nativescript/tailwind'));
    try {
      return unwrap(viaNsTailwind('@tailwindcss/postcss'));
    } catch {
      throw error;
    }
  }
}

const MEDIA_STASH = 'ns-mason-media';
const KEEP = '--ns-mason-keep-';
const KEEP_MARK = 'nsMasonKeep';
/** Renamed past `@nativescript/tailwind`, which drops rules using them; MasonKit matches them. */
const PSEUDO_ALIASES: readonly (readonly [string, string])[] = [
  [':hover', ':-ns-mason-hover'],
  [':focus-within', ':-ns-mason-focus-within'],
];
/**
 * Declarations whose value must reach the app exactly as normalized here:
 * `@nativescript/tailwind` rewrites `em`/`rem` to bare numbers, which a
 * `line-height` would read as a font-size multiplier.
 */
const VALUE_PROTECTED: ReadonlySet<string> = new Set(['line-height', '--tw-leading']);

interface OriginalDeclaration {
  readonly prop: string;
  readonly value: string;
  readonly important: boolean;
}

/**
 * Runs after `@tailwindcss/postcss`:
 * 1. flattens CSS nesting (core's parser drops everything after a nested rule);
 * 2. rewrites values MasonKit/core can't read ({@link normalizeMasonDeclaration})
 *    and splits symmetric logical axis shorthands into physical sides;
 * 3. converts `@media` preludes to what core evaluates and drops the rest;
 * 4. runs `@nativescript/tailwind`, restoring every declaration and `@media`
 *    rule it deletes (MasonKit supports far more CSS than core), and keeping
 *    `line-height` values exactly as normalized.
 */
export function masonPostcss(options: MasonPostcssPluginOptions): Plugin {
  const { nsTailwind } = options;
  return {
    postcssPlugin: 'ns-effect-ui-mason',
    async Once(root, { result, postcss }) {
      const run = async (plugins: AcceptedPlugin[]) => {
        const nested = await postcss(plugins).process(root, { from: result.opts.from });
        result.messages.push(...nested.messages);
      };

      await run([postcssNesting()]);
      const spacing = themeSpacing(root);
      root.walkDecls((decl) => {
        decl.value = normalizeMasonDeclaration(decl.prop, decl.value, { spacing });
        splitLogicalAxis(decl);
      });
      stashMedia(root);
      if (nsTailwind) {
        const originals = guardBefore(root);
        await run([nsTailwind]);
        guardAfter(root, originals, spacing);
      }
      restoreMedia(root);
    },
  };
}

/**
 * Tailwind's `px-*`/`py-*`/`mx-*`/`inset-x-*` and single-side `ps-*`/`pe-*`
 * emit logical properties, which core doesn't know (only MasonKit registers
 * them). Mapping to physical longhands works on every view.
 */
const LOGICAL_AXES: Readonly<Record<string, readonly [string, string]>> = {
  'padding-inline': ['padding-left', 'padding-right'],
  'padding-block': ['padding-top', 'padding-bottom'],
  'margin-inline': ['margin-left', 'margin-right'],
  'margin-block': ['margin-top', 'margin-bottom'],
  'inset-inline': ['left', 'right'],
  'inset-block': ['top', 'bottom'],
};

const LOGICAL_SIDES: Readonly<Record<string, string>> = {
  'padding-inline-start': 'padding-left',
  'padding-inline-end': 'padding-right',
  'padding-block-start': 'padding-top',
  'padding-block-end': 'padding-bottom',
  'margin-inline-start': 'margin-left',
  'margin-inline-end': 'margin-right',
  'margin-block-start': 'margin-top',
  'margin-block-end': 'margin-bottom',
  'inset-inline-start': 'left',
  'inset-inline-end': 'right',
  'inset-block-start': 'top',
  'inset-block-end': 'bottom',
  'border-inline-start-width': 'border-left-width',
  'border-inline-end-width': 'border-right-width',
  'border-inline-start-color': 'border-left-color',
  'border-inline-end-color': 'border-right-color',
  'border-block-start-width': 'border-top-width',
  'border-block-end-width': 'border-bottom-width',
  'border-block-start-color': 'border-top-color',
  'border-block-end-color': 'border-bottom-color',
};

function splitTopLevelTokens(value: string): string[] {
  const tokens: string[] = [];
  let depth = 0;
  let current = '';
  for (const ch of value.trim()) {
    if (ch === '(') {
      depth++;
      current += ch;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
      current += ch;
    } else if (depth === 0 && /\s/.test(ch)) {
      if (current.length > 0) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current.length > 0) tokens.push(current);
  return tokens;
}

function splitLogicalAxis(decl: Declaration): void {
  const singleSide = LOGICAL_SIDES[decl.prop];
  if (singleSide) {
    decl.prop = singleSide;
    return;
  }
  const sides = LOGICAL_AXES[decl.prop];
  if (!sides) return;
  const tokens = splitTopLevelTokens(decl.value);
  if (tokens.length === 1) {
    decl.cloneBefore({ prop: sides[0], value: tokens[0]! });
    decl.prop = sides[1];
    decl.value = tokens[0]!;
  } else if (tokens.length === 2) {
    decl.cloneBefore({ prop: sides[0], value: tokens[0]! });
    decl.prop = sides[1];
    decl.value = tokens[1]!;
  }
}

/** CSS px per `var(--spacing)` step, from the theme's root `--spacing`. */
function themeSpacing(root: Root): number {
  let spacing = DEFAULT_SPACING;
  root.walkDecls('--spacing', (decl) => {
    const parent = decl.parent;
    if (parent?.type !== 'rule' || !/:root|:host/.test((parent as { selector?: string }).selector ?? '')) return;
    const m = /^\s*((?:\d+\.?\d*|\.\d+))(rem|px)?\s*$/.exec(decl.value);
    if (m) {
      spacing = m[2] === 'rem' ? Number(m[1]) * 16 : Number(m[1]);
      return false;
    }
    return undefined;
  });
  return spacing;
}

function stashMedia(root: Root): void {
  root.walkAtRules('media', (rule) => {
    const params = convertMediaQuery(rule.params);
    if (params === null) {
      rule.remove();
      return;
    }
    rule.params = params;
    rule.name = MEDIA_STASH;
  });
  // Stacked Tailwind variants (`sm:max-md:dark:`) can nest arbitrarily deep;
  // flatten iteratively into a single combined query core evaluates cleanly.
  const simple = (params: string) => !params.includes(',') && params.startsWith('(');
  let merged = true;
  while (merged) {
    merged = false;
    root.walkAtRules(MEDIA_STASH, (rule) => {
      const child = rule.nodes?.length === 1 ? rule.nodes[0] : undefined;
      if (child?.type !== 'atrule' || child.name !== MEDIA_STASH) return;
      if (!simple(rule.params) || !simple(child.params)) return;
      rule.params = `${rule.params} and ${child.params}`;
      child.replaceWith(child.nodes ?? []);
      merged = true;
    });
  }
}

function restoreMedia(root: Root): void {
  root.walkAtRules(MEDIA_STASH, (rule: AtRule) => {
    if (!rule.nodes || rule.nodes.length === 0) {
      rule.remove();
      return;
    }
    rule.name = 'media';
  });
}

const marks = (node: ChildNode): Record<string, unknown> => node.raws as Record<string, unknown>;

/**
 * Pairs each declaration with a `--ns-mason-keep-N` sibling; custom
 * properties survive `@nativescript/tailwind`, so the sibling marks where a
 * deleted declaration belongs.
 */
function guardBefore(root: Root): Map<string, OriginalDeclaration> {
  const originals = new Map<string, OriginalDeclaration>();
  let id = 0;
  root.walkDecls((decl) => {
    if (decl.prop.startsWith('--') && !VALUE_PROTECTED.has(decl.prop)) return;
    const key = String(id++);
    originals.set(key, { prop: decl.prop, value: decl.value, important: decl.important === true });
    decl.cloneAfter({ prop: KEEP + key, value: '0', important: false });
    marks(decl)[KEEP_MARK] = key;
  });
  root.walkRules((rule) => {
    for (const [pseudo, alias] of PSEUDO_ALIASES) {
      if (rule.selector.includes(pseudo)) rule.selector = rule.selector.split(pseudo).join(alias);
    }
  });
  return originals;
}

function guardAfter(root: Root, originals: Map<string, OriginalDeclaration>, spacing: number): void {
  const restored = new Set<string>();
  root.walkDecls((decl) => {
    if (!decl.prop.startsWith(KEEP)) return;
    const key = decl.prop.slice(KEEP.length);
    const original = originals.get(key);
    const parent = decl.parent as Container | undefined;
    if (!original || !parent || restored.has(key)) {
      decl.remove();
      return;
    }
    const kept = parent.nodes?.find(
      (node): node is Declaration => node !== decl && node.type === 'decl' && marks(node)[KEEP_MARK] === key,
    );
    if (kept) {
      if (VALUE_PROTECTED.has(original.prop)) kept.value = original.value;
      delete marks(kept)[KEEP_MARK];
      restored.add(key);
      decl.remove();
      return;
    }
    restored.add(key);
    decl.replaceWith(
      decl.clone({
        prop: original.prop,
        value: restoredValue(original.prop, original.value, spacing),
        important: original.important,
      }),
    );
  });
  root.walkRules((rule) => {
    for (const [pseudo, alias] of PSEUDO_ALIASES) {
      if (rule.selector.includes(alias)) rule.selector = rule.selector.split(alias).join(pseudo);
    }
  });
}

/**
 * A declaration `@nativescript/tailwind` deleted gets the unit handling it
 * applies to the ones it keeps: spacing steps and `rem` become unitless CSS px.
 */
function restoredValue(prop: string, value: string, spacing: number): string {
  if (VALUE_PROTECTED.has(prop)) return value;
  let v = resolveRem(resolveSpacingCalc(value, spacing));
  // Tailwind's `repeat(N, minmax(0, 1fr))` as the plain track list MasonKit parses.
  if (prop === 'grid-template-columns' || prop === 'grid-template-rows') {
    v = v.replace(/repeat\(\s*(\d+)\s*,\s*minmax\(\s*0\s*,\s*1fr\s*\)\s*\)/g, (_, count: string) =>
      Array.from({ length: Number(count) }, () => '1fr').join(' '),
    );
  }
  return v;
}
