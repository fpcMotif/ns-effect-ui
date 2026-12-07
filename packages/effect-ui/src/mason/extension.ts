/**
 * Element behaviors composed into `MasonHost.makeHost`. The core host renders
 * plain HTML elements; an extension adds elements whose native view is drawn
 * from their logical subtree (`<select>`, `<svg>`, `<video>`) or shown outside
 * their parent (`<dialog>`).
 */
import type { View as NSView } from '@nativescript/core';
import type { ElementConstructor, MasonNode, MasonTextNode } from './elements.js';

export interface SafeAreaInsets {
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
  readonly left: number;
}

/** A MasonKit root stacked above the app, which extensions present overlays into. */
export interface TopLayer {
  readonly view: NSView;
  /** Window safe-area insets in DIPs. */
  readonly safeAreaInsets: () => SafeAreaInsets;
}

/** The host's event dispatch, as extensions drive it. */
export interface ExtensionEvents {
  /** Dispatches `name` to the element's own handlers only. Returns `false` when a handler prevented it. */
  readonly fireDirect: (
    node: NSView,
    name: string,
    payload: unknown,
    preventDefault?: (() => void) | undefined,
  ) => boolean;
  /** While on, native change notifications are not reported as user edits. */
  readonly setSuppressing: (on: boolean) => void;
  /** Reports a value the extension changed for the user as `input` then `change`. */
  readonly emitControlEdit: (node: NSView) => void;
}

/** What an extension reads from the host it is composed into. */
export interface ExtensionHost {
  readonly events: ExtensionEvents;
  /** The element's lowercase tag; `#text` for text nodes. */
  readonly tagOf: (node: MasonNode) => string | undefined;
  readonly isElement: (node: MasonNode | undefined) => node is NSView;
  readonly parentOf: (node: MasonNode) => MasonNode | undefined;
  readonly childrenOf: (node: MasonNode) => ReadonlyArray<MasonNode>;
  readonly textOf: (node: MasonNode) => string;
  /** Creates an element through the host's element factory. */
  readonly createElement: (tag: string) => NSView;
  readonly createText: (text: string) => MasonTextNode;
  /** Whether the app controls `name` on `view` through `setProp`. */
  readonly isControlled: (view: NSView, name: string) => boolean;
  readonly resolveAssetUrl: (url: string, tag: string, attribute: string) => string;
  readonly topLayer: TopLayer | undefined;
}

/**
 * Per-host hooks. Each runs for every element and acts only on the ones the
 * extension owns; `tag` is the element's lowercase tag. Hooks that return a
 * boolean return `true` when they handled the call, which stops the host and
 * later extensions from handling it.
 */
export interface ExtensionHooks {
  readonly created?: ((view: NSView, tag: string) => void) | undefined;
  /** Children stay in the logical tree only; the extension draws them. */
  readonly ownsChildren?: ((tag: string) => boolean) | undefined;
  /** Shown by the extension rather than attached inside its parent. */
  readonly portal?: ((tag: string) => boolean) | undefined;
  readonly setAttr?:
    | ((
        view: NSView,
        tag: string,
        name: string,
        value: string | undefined,
        previous: string | undefined,
      ) => boolean)
    | undefined;
  /** Sets a controlled prop; `value` is `undefined` when the app stops controlling it. */
  readonly setControlled?: ((view: NSView, tag: string, name: string, value: unknown) => boolean) | undefined;
  /** The host changed controlled prop `name` of `view`, from the app or reverting a rejected edit. */
  readonly controlledWritten?: ((view: NSView, tag: string, name: string) => void) | undefined;
  readonly inserted?: ((node: MasonNode) => void) | undefined;
  /** A text node's content changed. */
  readonly setText?: ((node: MasonTextNode, text: string) => void) | undefined;
  /** A child left `parent`, by removal or by moving elsewhere. */
  readonly childrenChanged?: ((parent: MasonNode) => void) | undefined;
  /**
   * `view` is leaving the tree, visited once per element of the removed
   * subtree before it detaches, so `parentOf` still resolves.
   */
  readonly removed?: ((view: NSView, tag: string) => void) | undefined;
  readonly commit?: (() => void) | undefined;
  readonly dispose?: (() => void) | undefined;
}

export interface Extension {
  /**
   * Element classes for the tags the extension draws, read when the host first
   * creates an element. `MakeHostOptions.elements` wins over these.
   */
  readonly elements?: (() => Readonly<Record<string, ElementConstructor>>) | undefined;
  readonly make: (host: ExtensionHost) => ExtensionHooks;
}

/** Attributes as written, for elements an extension draws from their attributes. */
export interface AttrStore {
  readonly get: (node: MasonNode) => Readonly<Record<string, string>>;
  readonly set: (node: MasonNode, name: string, value: string | undefined) => void;
}

export function makeAttrStore(): AttrStore {
  const attrs = new WeakMap<MasonNode, Record<string, string>>();
  return {
    get: (node) => attrs.get(node) ?? {},
    set: (node, name, value) => {
      let record = attrs.get(node);
      if (record === undefined) {
        record = {};
        attrs.set(node, record);
      }
      if (value === undefined) delete record[name];
      else record[name] = value;
    },
  };
}
