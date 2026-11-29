/**
 * `<select>` for MasonHost: the element shows its selected option's label and
 * opens the platform's action picker on tap. `<option>` / `<optgroup>`
 * children stay in the logical tree only.
 */
import { Dialogs } from '@nativescript/core';

export interface SelectOption {
  readonly value: string;
  readonly label: string;
  readonly disabled: boolean;
  readonly selected: boolean;
}

export interface SelectTree<N> {
  readonly childrenOf: (node: N) => ReadonlyArray<N>;
  readonly tagOf: (node: N) => string | undefined;
  readonly textOf: (node: N) => string;
  readonly attrOf: (node: N, name: string) => unknown;
}

const normalizeLabel = (text: string): string => text.replace(/\s+/g, ' ').trim();

/** The options of a select in document order, flattening `<optgroup>`. */
export function collectSelectOptions<N>(select: N, tree: SelectTree<N>): Array<SelectOption> {
  const out: Array<SelectOption> = [];
  const visit = (node: N, groupDisabled: boolean): void => {
    for (const child of tree.childrenOf(node)) {
      const tag = tree.tagOf(child);
      if (tag === 'optgroup') {
        visit(child, groupDisabled || tree.attrOf(child, 'disabled') !== undefined);
      } else if (tag === 'option') {
        const label = normalizeLabel(
          typeof tree.attrOf(child, 'label') === 'string'
            ? (tree.attrOf(child, 'label') as string)
            : tree.textOf(child),
        );
        const rawValue = tree.attrOf(child, 'value');
        out.push({
          value: typeof rawValue === 'string' ? rawValue : label,
          label,
          disabled: groupDisabled || tree.attrOf(child, 'disabled') !== undefined,
          selected: tree.attrOf(child, 'selected') !== undefined && tree.attrOf(child, 'selected') !== false,
        });
      }
    }
  };
  visit(select, false);
  return out;
}

/**
 * The option a select shows, as a browser picks it: the one whose value
 * matches, else the last `selected` option, else the first enabled one.
 */
export function selectedIndex(options: ReadonlyArray<SelectOption>, value: unknown): number {
  if (typeof value === 'string') {
    const byValue = options.findIndex((o) => o.value === value);
    if (byValue >= 0) return byValue;
  }
  for (let i = options.length - 1; i >= 0; i--) {
    if (options[i]!.selected) return i;
  }
  const firstEnabled = options.findIndex((o) => !o.disabled);
  return firstEnabled >= 0 ? firstEnabled : options.length > 0 ? 0 : -1;
}

/**
 * Shows the platform action picker for `options`; resolves to the index the
 * user chose, or `undefined` when cancelled.
 */
export async function presentSelectPicker(
  options: ReadonlyArray<SelectOption>,
  title: string | undefined,
): Promise<number | undefined> {
  const choices = options.map((o, i) => ({ o, i })).filter(({ o }) => !o.disabled);
  if (choices.length === 0) return undefined;
  // The picker reports the chosen label, so a repeated label gets a
  // zero-width suffix to stay distinguishable.
  const seen = new Map<string, number>();
  const labels = choices.map(({ o }) => {
    const count = seen.get(o.label) ?? 0;
    seen.set(o.label, count + 1);
    return o.label + '\u200b'.repeat(count);
  });
  const picked = await Dialogs.action({
    ...(title ? { title } : {}),
    actions: labels,
    cancelButtonText: 'Cancel',
  });
  const n = labels.indexOf(picked);
  return n >= 0 ? choices[n]!.i : undefined;
}
