import { describe, expect, it, vi } from 'vitest';

vi.mock('@nativescript/core', () => ({
  Application: {
    run: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    getRootView: () => undefined,
    systemAppearance: () => 'light',
  },
  CSSType: () => (cls: unknown) => cls,
  Frame: { topmost: () => undefined },
  Page: class {},
  GridLayout: class {},
  IOSHelper: {},
  Utils: { openUrl: vi.fn(() => true), layout: { toDeviceIndependentPixels: (n: number) => n } },
}));

vi.mock('@triniwiz/nativescript-masonkit', () => {
  class StubView {}
  class MockDiv {
    readonly style: Record<string, unknown> = {};
    readonly nativeChildren: Array<unknown> = [];
    readonly listeners = new Map<string, Array<() => void>>();
    className = '';
    addChild(child: unknown) {
      this.nativeChildren.push(child);
    }
    removeChild(child: unknown) {
      const i = this.nativeChildren.indexOf(child);
      if (i >= 0) this.nativeChildren.splice(i, 1);
    }
    on(event: string, fn: () => void) {
      this.listeners.set(event, [...(this.listeners.get(event) ?? []), fn]);
    }
    emit(event: string) {
      for (const fn of this.listeners.get(event) ?? []) fn();
    }
  }
  const names = [
    'A', 'Abbr', 'Address', 'Article', 'Aside', 'B', 'Bdi', 'Bdo', 'Blockquote', 'Br',
    'Cite', 'Code', 'Dd', 'Del', 'Details', 'Dfn', 'Dl', 'Dt', 'Em',
    'Fieldset', 'Figcaption', 'Figure', 'Footer', 'Form', 'Header', 'Hgroup', 'Hr',
    'I', 'Img', 'Input', 'Ins', 'Legend', 'Link', 'Main', 'Mark', 'Nav', 'Ol',
    'Output', 'P', 'Picture', 'Pre', 'Q', 'S', 'Samp', 'Scroll', 'Section', 'Small',
    'Span', 'Strong', 'Sub', 'Summary', 'Sup', 'TextArea', 'Time', 'U', 'Ul', 'Var',
  ];
  const mod: Record<string, unknown> = {
    View: Object.assign(class extends StubView {}, { preflight: false }),
    Div: MockDiv,
  };
  for (const name of names) mod[name] = StubView;
  return mod;
});

const windowFixture = vi.hoisted(() => ({ attach: undefined as undefined | (() => unknown) }));

// `makeHost` builds its default presenter with no options; route that one to a fake window.
vi.mock('./top-layer.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./top-layer.js')>();
  return {
    ...actual,
    createWindowDialogPresenter: (options?: Parameters<typeof actual.createWindowDialogPresenter>[0]) =>
      actual.createWindowDialogPresenter(
        options ?? {
          attach: () => windowFixture.attach?.() as ReturnType<typeof actual.attachWindowTopLayer>,
          windowOwner: () => 'window',
          fallback: { sync: () => {}, dispose: () => {}, disposeAll: () => {} },
        },
      ),
  };
});

import { UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import type { View as NSView } from '@nativescript/core';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import type { DialogPresenter } from './dialog.js';
import { MasonHost } from './index.js';
import { createWindowDialogPresenter, type WindowTopLayer } from './top-layer.js';
import {
  createMockDialogPresenter,
  createMockMasonView,
  findViews,
  type MockMasonView,
} from '../testing/MockMasonHost.js';

const asView = (v: MockMasonView) => v as unknown as NSView;
const callbacks = () => ({ onCancel: vi.fn(), onClose: vi.fn() });

const fakeWindowLayer = (owner: unknown = 'window') => {
  const layer = createMockMasonView('scroll');
  layer.visibility = 'collapse';
  const active: Array<boolean> = [];
  const top: { -readonly [K in keyof WindowTopLayer]: WindowTopLayer[K] } & { detached: boolean } = {
    layer: asView(layer),
    owner,
    setActive: (a: boolean) => {
      active.push(a);
    },
    safeAreaInsets: () => ({ top: 47, right: 0, bottom: 34, left: 0 }),
    detach: () => {
      top.detached = true;
    },
    detached: false,
  };
  return { top, layer, active };
};

const recordingFallback = () => {
  const calls: Array<[unknown, unknown]> = [];
  const presenter: DialogPresenter = {
    sync: (dialog, desired) => calls.push([dialog, desired]),
    dispose: () => {},
    disposeAll: () => {},
  };
  return { presenter, calls };
};

describe('createWindowDialogPresenter', () => {
  it('attaches a top layer on the first dialog and shows the dialog in it', () => {
    const win = fakeWindowLayer();
    const attach = vi.fn(() => win.top);
    const presenter = createWindowDialogPresenter({
      attach,
      windowOwner: () => 'window',
      fallback: recordingFallback().presenter,
    });
    expect(attach).not.toHaveBeenCalled();

    const dialog = createMockMasonView('dialog');
    presenter.sync(asView(dialog), 'modal', callbacks());

    expect(attach).toHaveBeenCalledTimes(1);
    const wrapper = win.layer.nativeChildren[0] as MockMasonView;
    expect(wrapper.nativeChildren).toEqual([dialog]);
    expect(wrapper.style['paddingTop']).toBe(20 + 47);
    expect(win.active).toEqual([true]);

    presenter.sync(asView(dialog), false, callbacks());
    expect(win.layer.nativeChildren).toEqual([]);
    expect(win.active).toEqual([true, false]);

    presenter.sync(asView(dialog), 'modal', callbacks());
    expect(attach).toHaveBeenCalledTimes(1);
  });

  it('hands sheets to the native fallback without attaching a layer', () => {
    const attach = vi.fn(() => fakeWindowLayer().top);
    const fallback = recordingFallback();
    const presenter = createWindowDialogPresenter({ attach, windowOwner: () => 'window', fallback: fallback.presenter });
    const sheet = createMockMasonView('dialog');
    sheet['data-presentation'] = 'sheet';

    presenter.sync(asView(sheet), 'modal', callbacks());
    presenter.sync(asView(sheet), false, callbacks());

    expect(attach).not.toHaveBeenCalled();
    expect(fallback.calls).toEqual([
      [sheet, 'modal'],
      [sheet, false],
    ]);
  });

  it('falls back to the native presenter and warns once on a device with no window', () => {
    const fallback = recordingFallback();
    const warn = vi.fn();
    const globals = globalThis as unknown as Record<string, unknown>;
    globals['__ANDROID__'] = true;
    try {
      const presenter = createWindowDialogPresenter({
        attach: () => undefined,
        windowOwner: () => undefined,
        fallback: fallback.presenter,
        warn,
      });
      const a = createMockMasonView('dialog');
      const b = createMockMasonView('dialog');
      presenter.sync(asView(a), 'modal', callbacks());
      presenter.sync(asView(b), true, callbacks());
      presenter.sync(asView(a), false, callbacks());

      expect(fallback.calls).toEqual([
        [a, 'modal'],
        [b, true],
        [a, false],
      ]);
      expect(warn).toHaveBeenCalledTimes(1);
    } finally {
      delete globals['__ANDROID__'];
    }
  });

  it('moves to a new window once no dialog is open in the old one', () => {
    let owner = 'first';
    const first = fakeWindowLayer('first');
    const second = fakeWindowLayer('second');
    const attach = vi.fn().mockReturnValueOnce(first.top).mockReturnValueOnce(second.top);
    const presenter = createWindowDialogPresenter({
      attach,
      windowOwner: () => owner,
      fallback: recordingFallback().presenter,
    });
    const dialog = createMockMasonView('dialog');

    presenter.sync(asView(dialog), 'modal', callbacks());
    owner = 'second';
    const other = createMockMasonView('dialog');
    presenter.sync(asView(other), 'modal', callbacks());
    expect(first.layer.nativeChildren).toHaveLength(2);

    presenter.sync(asView(dialog), false, callbacks());
    presenter.sync(asView(other), false, callbacks());
    presenter.sync(asView(dialog), 'modal', callbacks());
    expect(first.top.detached).toBe(true);
    expect((second.layer.nativeChildren[0] as MockMasonView).nativeChildren).toEqual([dialog]);
  });

  it('detaches the layer when the host is disposed', () => {
    const win = fakeWindowLayer();
    const presenter = createWindowDialogPresenter({
      attach: () => win.top,
      windowOwner: () => 'window',
      fallback: recordingFallback().presenter,
    });
    presenter.sync(asView(createMockMasonView('dialog')), 'modal', callbacks());
    presenter.disposeAll();
    expect(win.top.detached).toBe(true);
    expect(win.layer.nativeChildren).toEqual([]);
  });
});

describe('MasonHost custom roots', () => {
  const Msg = UiSchema.TaggedEnum({ ClickedOpen: {}, Cancelled: {} });
  const DialogDemo = Html.component({
    name: 'DialogDemo',
    model: Schema.Struct({ open: Schema.Boolean }),
    message: Msg,
  }).make({
    init: () => ({ open: false }),
    update: {
      ClickedOpen: ($) => $.evolve({ open: true }),
      Cancelled: ($) => $.evolve({ open: false }),
    },
    view: (h, model) =>
      h.div(
        h.button.id('open').on('click', Msg.ClickedOpen()).children('Open'),
        h.dialog.id('dlg').modal(model.open).on('cancel', Msg.Cancelled()).children(h.p('Body')),
      ),
  });

  const mountAndOpen = (host: MasonHost.MakeHostOptions) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const root = createMockMasonView('scroll');
          yield* MasonHost.mountEffect(DialogDemo, {}, asView(root), {
            host: { createElement: (tag) => createMockMasonView(tag) as unknown as NSView, ...host },
          });
          findViews(root, (v) => v.id === 'open')[0]!.emit('click');
          yield* Effect.promise(() => new Promise((r) => setTimeout(r, 10)));
        }),
      ),
    );

  it('presents <dialog> in a window top layer by default', async () => {
    const win = fakeWindowLayer();
    let shownInLayer: Array<unknown> = [];
    windowFixture.attach = () => win.top;
    win.top.setActive = (active) => {
      if (active) shownInLayer = (win.layer.nativeChildren[0] as MockMasonView).nativeChildren.slice();
    };
    try {
      await mountAndOpen({});
    } finally {
      windowFixture.attach = undefined;
    }
    expect((shownInLayer[0] as MockMasonView | undefined)?.id).toBe('dlg');
  });

  it('uses an explicit dialogPresenter instead', async () => {
    const attach = vi.fn();
    windowFixture.attach = attach;
    const mock = createMockDialogPresenter();
    const opened: Array<string> = [];
    const presenter: DialogPresenter = {
      ...mock.presenter,
      sync: (dialog, desired, cbs) => {
        if (desired !== false) opened.push((dialog as unknown as MockMasonView).id);
        mock.presenter.sync(dialog, desired, cbs);
      },
    };
    try {
      await mountAndOpen({ dialogPresenter: presenter });
    } finally {
      windowFixture.attach = undefined;
    }
    expect(opened).toEqual(['dlg']);
    expect(attach).not.toHaveBeenCalled();
  });
});
