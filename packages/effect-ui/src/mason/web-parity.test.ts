import { describe, expect, it, vi } from 'vitest';

vi.mock('@nativescript/core', () => ({
  Application: {
    run: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    getRootView: () => undefined,
    systemAppearance: () => 'light',
    systemAppearanceChangedEvent: 'systemAppearanceChanged',
    orientationChangedEvent: 'orientationChanged',
    resumeEvent: 'resume',
    suspendEvent: 'suspend',
  },
  CSSType: () => (cls: unknown) => cls,
  Frame: class {},
  Page: class {},
  Screen: { mainScreen: { widthDIPs: 390, heightDIPs: 844 } },
  Utils: { openUrl: vi.fn(() => true) },
  Dialogs: { action: vi.fn(async () => 'Cancel') },
  colorProperty: { setNative: Symbol('color:setNative') },
}));

vi.mock('@triniwiz/nativescript-masonkit', () => {
  class StubView {}
  const names = [
    'A', 'Abbr', 'Address', 'Article', 'Aside', 'B', 'Bdi', 'Bdo', 'Blockquote', 'Br',
    'Cite', 'Code', 'Dd', 'Del', 'Details', 'Dfn', 'Div', 'Dl', 'Dt', 'Em',
    'Fieldset', 'Figcaption', 'Figure', 'Footer', 'Form', 'Header', 'Hgroup', 'Hr',
    'I', 'Img', 'Input', 'Ins', 'Legend', 'Link', 'Main', 'Mark', 'Nav', 'Ol',
    'Output', 'P', 'Picture', 'Pre', 'Q', 'S', 'Samp', 'Scroll', 'Section', 'Small',
    'Span', 'Strong', 'Sub', 'Summary', 'Sup', 'TextArea', 'Time', 'U', 'Ul', 'Var',
  ];
  const mod: Record<string, unknown> = {
    View: Object.assign(class extends StubView {}, { preflight: false }),
  };
  for (const name of names) mod[name] = class extends StubView {};
  return mod;
});

import { Route, Router, UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import * as Mount from '@effect/ui/Mount';
import * as Component from '@effect/ui/Component';
import { Dialogs, Utils, type View as NSView } from '@nativescript/core';
import { Ol, Ul } from '@triniwiz/nativescript-masonkit';
import * as Effect from 'effect/Effect';
import * as Schema from 'effect/Schema';
import { getDefaultElementRegistry, MasonHost } from './index.js';
import { makeNativeMediaQueries } from './services.js';
import {
  createMockDialogPresenter,
  createMockMasonView,
  findViews,
  type MockMasonView,
} from '../testing/MockMasonHost.js';

const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

const mockHost = (extra?: MasonHost.MakeHostOptions) => {
  const dialogs = createMockDialogPresenter();
  const host = MasonHost.makeHost({
    createElement: (tag) => createMockMasonView(tag) as unknown as NSView,
    dialogPresenter: dialogs.presenter,
    ...extra,
  });
  return { host, dialogs };
};

const byId = (root: MockMasonView, id: string) => findViews(root, (v) => v.id === id)[0]!;

describe('<dialog> and popover state', () => {
  it('presents a <dialog> from the controlled popoverOpen prop', () => {
    const { host, dialogs } = mockHost();
    const dialog = host.createElement('dialog');
    host.setProp(dialog, 'popoverOpen', true);
    host.commit?.();
    expect(dialogs.openDialogs.get(dialog as never)?.mode).toBe('popover');

    host.setProp(dialog, 'popoverOpen', false);
    host.commit?.();
    expect(dialogs.openDialogs.has(dialog as never)).toBe(false);
  });

  it('presents a <dialog> from the open attribute', () => {
    const { host, dialogs } = mockHost();
    const dialog = host.createElement('dialog');
    host.setAttr(dialog, 'open', '', undefined);
    host.commit?.();
    expect(dialogs.openDialogs.get(dialog as never)?.mode).toBe(true);

    host.setAttr(dialog, 'open', undefined, '');
    host.commit?.();
    expect(dialogs.openDialogs.has(dialog as never)).toBe(false);
  });

  it('hides a closed non-dialog popover and never presents it', () => {
    const { host, dialogs } = mockHost();
    const toast = host.createElement('div') as unknown as MockMasonView;
    host.setProp(toast as never, 'popoverOpen', false);
    host.commit?.();
    expect(toast.style['display']).toBe('none');
    expect(dialogs.openDialogs.size).toBe(0);

    host.setProp(toast as never, 'popoverOpen', true);
    expect(toast.style['display']).not.toBe('none');
    expect(toast.visibility).toBe('visible');
  });

  it('keeps an element hidden while it is both hidden and an open popover', () => {
    const { host } = mockHost();
    const el = host.createElement('div') as unknown as MockMasonView;
    host.setAttr(el as never, 'hidden', '', undefined);
    host.setProp(el as never, 'popoverOpen', true);
    expect(el.style['display']).toBe('none');
  });
});

describe('<input type="hidden">', () => {
  it('lays out no box while hidden and reappears when the type changes', () => {
    const { host } = mockHost();
    const input = host.createElement('input') as unknown as MockMasonView;
    host.setAttr(input as never, 'type', 'hidden', undefined);
    expect(input.visibility).toBe('collapse');
    expect(input.style['display']).toBe('none');

    host.setAttr(input as never, 'type', 'text', 'hidden');
    expect(input.visibility).toBe('visible');
    expect(input.style['display']).toBe('unset');
  });

  it('stays hidden by the hidden attribute after leaving type="hidden"', () => {
    const { host } = mockHost();
    const input = host.createElement('input') as unknown as MockMasonView;
    host.setAttr(input as never, 'hidden', '', undefined);
    host.setAttr(input as never, 'type', 'hidden', undefined);
    host.setAttr(input as never, 'type', 'text', 'hidden');
    expect(input.style['display']).toBe('none');
  });

  it('leaves non-input elements with type="hidden" alone', () => {
    const { host } = mockHost();
    const button = host.createElement('button') as unknown as MockMasonView;
    host.setAttr(button as never, 'type', 'hidden', undefined);
    expect(button.visibility).toBe('visible');
  });
});

describe('mounts', () => {
  const Ran = Mount.make('TestMount', {}, () => Effect.sync(() => Component.noop));

  const MountProbe = Html.component({
    name: 'MountProbe',
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: {},
    view: (h) => h.div.id('probe').onMount(Ran()),
  });

  it('does not run mounts by default', () => {
    const { host } = mockHost();
    expect(host.runsMounts).toBe(false);
  });

  it('runs mounts when runsMounts is enabled', () => {
    const { host } = mockHost({ runsMounts: true });
    expect(host.runsMounts).toBe(true);
  });

  it('mounts a tree whose element has onMount work without failing it', async () => {
    const root = createMockMasonView('scroll');
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* MasonHost.mountEffect(MountProbe, {}, root as unknown as NSView, {
            host: { createElement: (tag) => createMockMasonView(tag) as unknown as NSView },
          });
          expect(byId(root, 'probe')).toBeDefined();
        }),
      ),
    );
  });
});

describe('media queries', () => {
  it('understands Level 4 range syntax and rem on a 390 DIP phone', () => {
    const mq = makeNativeMediaQueries();
    expect(mq.matches('(width < 48rem)')).toBe(true);
    expect(mq.matches('(min-width: 48rem)')).toBe(false);
  });
});

describe('<a href> navigation', () => {
  const Routes = Route.union({
    Home: Route.make('/'),
    About: Route.make('/about'),
  });

  const Msg = UiSchema.TaggedEnum({
    RouteChanged: { route: Routes },
    LoggedClick: {},
    ClickedHash: {},
  });

  const App = Html.component({
    name: 'Links',
    model: Schema.Struct({ route: Routes, clicks: Schema.Number }),
    message: Msg,
  }).make({
    init: () => ({ route: Routes.Home({}), clicks: 0 }),
    subscriptions: ($) => [
      Router.subscription(Routes, $.model.route, (route: typeof Routes.Type) => Msg.RouteChanged({ route })),
    ],
    update: {
      RouteChanged: ($, { route }) => $.evolve({ route }),
      LoggedClick: ($) => $.evolve({ clicks: (c) => c + 1 }),
      ClickedHash: ($) => $.evolve({ clicks: (c) => c + 10 }),
    },
    view: (h) =>
      h.nav.children(
        h.a.id('about').attr('href', '/about').children('About'),
        h.a.id('logged').attr('href', '/about').on('click', Msg.LoggedClick()).children('Log + go'),
        h.a
          .id('hash')
          .attr('href', '/about')
          .on('click', Msg.ClickedHash(), { preventDefault: 'always' })
          .children('Prevented'),
        h.a.id('external').attr('href', 'https://effect.website').children('External'),
      ),
  });

  const run = (
    act: (root: MockMasonView) => void,
    check: (model: { route: { _tag: string }; clicks: number }) => void,
  ) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const root = createMockMasonView('scroll');
          const mounted = yield* MasonHost.mountEffect(App, {}, root as unknown as NSView, {
            host: { createElement: (tag) => createMockMasonView(tag) as unknown as NSView },
          });
          act(root);
          yield* Effect.promise(flush);
          check(mounted.model() as never);
        }),
      ).pipe(Effect.provide(Router.memory({ routes: Routes, url: '/' }))) as Effect.Effect<void>,
    );

  it('navigates the Router for a plain link', () =>
    run(
      (root) => byId(root, 'about').emit('click'),
      (model) => expect(model.route._tag).toBe('About'),
    ));

  it('runs a link click handler and still navigates', () =>
    run(
      (root) => byId(root, 'logged').emit('click'),
      (model) => {
        expect(model.clicks).toBe(1);
        expect(model.route._tag).toBe('About');
      },
    ));

  it('does not navigate when the click handler always prevents default', () =>
    run(
      (root) => byId(root, 'hash').emit('click'),
      (model) => {
        expect(model.clicks).toBe(10);
        expect(model.route._tag).toBe('Home');
      },
    ));

  it('opens absolute URLs with the system handler', () =>
    run(
      (root) => byId(root, 'external').emit('click'),
      (model) => {
        expect(Utils.openUrl).toHaveBeenCalledWith('https://effect.website');
        expect(model.route._tag).toBe('Home');
      },
    ));

  it('prefers an onNavigate host option', () => {
    const seen: Array<string> = [];
    const { host } = mockHost({ onNavigate: (href) => (seen.push(href), true) });
    const a = host.createElement('a') as unknown as MockMasonView;
    host.setAttr(a as never, 'href', '/settings', undefined);
    a.emit('click');
    return flush().then(() => expect(seen).toEqual(['/settings']));
  });
});

describe('asset URLs', () => {
  it('resolves src through resolveUrl', () => {
    const { host } = mockHost({
      resolveUrl: (u) => (u.startsWith('/') ? `http://localhost:5173${u}` : u),
    });
    const img = host.createElement('img') as unknown as MockMasonView;
    host.setAttr(img as never, 'src', '/favicon.png', undefined);
    expect(img['src']).toBe('http://localhost:5173/favicon.png');
  });

  it('resolves relative and root-relative src / poster against assetBaseUrl', () => {
    const { host } = mockHost({ assetBaseUrl: '~/assets/' });
    const img = host.createElement('img') as unknown as MockMasonView;
    host.setAttr(img as never, 'src', '/photo.jpg', undefined);
    expect(img['src']).toBe('~/assets/photo.jpg');
    host.setAttr(img as never, 'src', 'thumbs/a.jpg', undefined);
    expect(img['src']).toBe('~/assets/thumbs/a.jpg');
    host.setAttr(img as never, 'src', 'https://cdn.example.com/a.jpg', undefined);
    expect(img['src']).toBe('https://cdn.example.com/a.jpg');
    const video = host.createElement('video') as unknown as MockMasonView;
    host.setAttr(video as never, 'poster', '/thumb.jpg', undefined);
    expect(video['poster']).toBe('~/assets/thumb.jpg');
  });
});

describe('accessibility', () => {
  it('exposes buttons with their label, test id and role', () => {
    const { host } = mockHost();
    const button = host.createElement('button') as unknown as MockMasonView;
    host.setAttr(button as never, 'aria-label', 'Save Workout', undefined);
    host.setAttr(button as never, 'data-testid', 'save-btn', undefined);
    expect(button['accessible']).toBe(true);
    expect(button['accessibilityRole']).toBe('button');
    expect(button['accessibilityLabel']).toBe('Save Workout');
    expect(button['testID']).toBe('save-btn');
  });

  it('labels a button without aria-label from its text', () => {
    const { host } = mockHost();
    const button = host.createElement('button');
    host.insertBefore(button, host.createText('Save (0)'), undefined);
    host.commit?.();
    expect((button as unknown as MockMasonView)['accessibilityLabel']).toBe('Save (0)');
  });

  it('maps ARIA roles to native roles', () => {
    const { host } = mockHost();
    const div = host.createElement('div') as unknown as MockMasonView;
    host.setAttr(div as never, 'role', 'checkbox', undefined);
    expect(div['accessibilityRole']).toBe('checkbox');
    expect(div['accessible']).toBe(true);
  });
});

describe('controlled text inputs', () => {
  const Msg = UiSchema.TaggedEnum({
    PasswordChanged: { value: Schema.String },
    Submitted: {},
  });

  const SignIn = Html.component({
    name: 'SignIn',
    model: Schema.Struct({ password: Schema.String, submitted: Schema.String }),
    message: Msg,
  }).make({
    init: () => ({ password: '', submitted: '' }),
    update: {
      PasswordChanged: ($, { value }) => $.evolve({ password: value }),
      Submitted: ($) => $.evolve({ submitted: () => `length=${$.model.password.length}` }),
    },
    view: (h, model) =>
      h.form.on('submit', Msg.Submitted(), { preventDefault: true }).children(
        h.input
          .id('pw')
          .attrs({ type: 'password', name: 'password' })
          .prop('value', model.password)
          .on('input', (e) => Msg.PasswordChanged({ value: e.value })),
        h.input.id('email').attrs({ type: 'email', name: 'email' }),
        h.button.id('go').attr('type', 'submit').children('Sign In'),
      ),
  });

  const mountSignIn = (act: (root: MockMasonView) => void) =>
    Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const root = createMockMasonView('scroll');
          const mounted = yield* MasonHost.mountEffect(SignIn, {}, root as unknown as NSView, {
            host: { createElement: (tag) => createMockMasonView(tag) as unknown as NSView },
          });
          act(root);
          yield* Effect.promise(flush);
          return mounted.model();
        }),
      ),
    );

  it('reports an edit the control never announced before the form submits', async () => {
    const model = await mountSignIn((root) => {
      byId(root, 'pw').value = 'secret123';
      byId(root, 'go').emit('click');
    });
    expect(model).toEqual({ password: 'secret123', submitted: 'length=9' });
  });

  it('treats a newline in a single-line input as Return: strips it and submits', async () => {
    const model = await mountSignIn((root) => {
      const pw = byId(root, 'pw');
      pw.value = 'abc\n';
      pw.emit('input', { value: 'abc\n' });
    });
    expect(model).toEqual({ password: 'abc', submitted: 'length=3' });
  });
});

describe('element registry', () => {
  it('maps ul / ol to block elements rather than MasonKit native lists', () => {
    const registry = getDefaultElementRegistry();
    expect(registry['ul']).not.toBe(Ul);
    expect(registry['ol']).not.toBe(Ol);
    expect(registry['ul']).not.toBe(registry['ol']);
  });
});

describe('<select>', () => {
  const Msg = UiSchema.TaggedEnum({ RestChanged: { value: Schema.String } });

  const Picker = Html.component({
    name: 'Picker',
    model: Schema.Struct({ rest: Schema.String }),
    message: Msg,
  }).make({
    init: () => ({ rest: '90' }),
    update: { RestChanged: ($, { value }) => $.evolve({ rest: value }) },
    view: (h, model) =>
      h.select
        .id('rest')
        .prop('value', model.rest)
        .on('change', (e) => Msg.RestChanged({ value: e.value }))
        .children(
          h.option.attr('value', '60').children('1m 00s'),
          h.option.attr('value', '90').children('1m 30s'),
          h.option.attr('value', '120').children('2m 00s'),
        ),
  });

  const labelOf = (select: MockMasonView): string =>
    String(((select.nativeChildren[0] as MockMasonView).nativeChildren[0] as { data: string }).data);

  it('shows the selected option, keeps options out of the native tree, and reports a picked option', async () => {
    vi.mocked(Dialogs.action).mockResolvedValueOnce('2m 00s' as never);
    await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const root = createMockMasonView('scroll');
          const mounted = yield* MasonHost.mountEffect(Picker, {}, root as unknown as NSView, {
            host: { createElement: (tag) => createMockMasonView(tag) as unknown as NSView },
          });
          const select = byId(root, 'rest');
          expect(select.nativeChildren).toHaveLength(1);
          expect(labelOf(select)).toBe('1m 30s \u25BE');
          expect(select['accessibilityLabel']).toBe('1m 30s');

          select.emit('click');
          yield* Effect.promise(flush);

          expect(Dialogs.action).toHaveBeenCalledWith(
            expect.objectContaining({ actions: ['1m 00s', '1m 30s', '2m 00s'] }),
          );
          expect(mounted.model()).toEqual({ rest: '120' });
          expect(labelOf(select)).toBe('2m 00s \u25BE');
        }),
      ),
    );
  });
});
