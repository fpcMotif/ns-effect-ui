# Changelog

All notable changes to `@nstudio/nativescript-effect-ui` are documented here.

## 0.1.6 (2026-12-06)

### Mason (`@nstudio/nativescript-effect-ui/mason`)

- `MasonHost` composes `<select>`, `<svg>`, `<video>` and `<dialog>` as extensions (`selectExtension`, `svgExtension`, `videoExtension`, `dialogExtension`). `makeHost` uses `defaultExtensions()` unless `MakeHostOptions.extensions` is given, so default rendering is unchanged. Custom extensions implement `MasonHost.Extension`.
- New `MakeHostOptions.topLayer`: the MasonKit root `<dialog>` presents into. `run` provides its own; custom roots (`createRoot`, `mount`) can pass one.
- `getDefaultElementRegistry()` and `createMasonElement()` no longer include `svg` and `video`; their element classes come from `svgExtension` and `videoExtension`.
- Moving a node between parents now redraws the `<svg>` or `<video>` it left.
- Hardened event dispatch, controlled input sync/reset, iOS tap-to-dismiss gesture retention/teardown, Android reduced-motion detection, dynamic iOS default locale resolution, Android API 35+ fullscreen modal window inset handling, iOS `UIScene` window lookup + live theme sync on `WindowTopLayer`, `<video>` main-queue KVO dispatch & disposal, `<svg>` modern CSS color conversion & iOS `NSMutableArray` dash patterns, and dirty-tracked `<select>` refreshes.

### Native vocabulary, kit & PostCSS

- `NativeHost` & `NativeCommand`: added controlled input revert/reset, listener cleanup on removal/dispose, `className` swap reset, `scroll` event on `scrollView` with `ScrollTo`/`scrollTo`, expanded `Animate` options (`scale`, `translate`, `delay`, `curve`) with sync-throw protection and interruption cancellation.
- `Keyboard`: replaced Android `setOnApplyWindowInsetsListener` with non-destructive `ViewTreeObserver.OnGlobalLayoutListener` + `ViewCompat.getRootWindowInsets` (subtracting `navigationBars`), added iOS key-window height + dedup, and wrapped Android dismiss in `Effect.tryPromise`.
- `Motion`: always resets Android `startDelay`, deduplicates `loaded` listeners, respects iOS reduced motion, and guards `view.animate` sync throws.
- `VirtualList`: added O(1) uniform-height fast path and pruned stale measured heights / clamped scroll offset on `setCount`.
- `Clipboard` & `Crash`: guarded empty iOS/Android clipboards, scoped desktop clipboard fallback per layer, handled bare `Cause` values, added inline flex styles on HTML crash fallback, and wrapped NativeScript crash fallback in `scrollView`.
- `PostCSS`: made `Once` async, flattened arbitrary-depth nested `@media`, added single-side and two-value logical property rewrites, and guarded against duplicate declaration restoration.

### Desktop hosts (`@nstudio/nativescript-effect-ui/macos`, `/windows`, `/linux`)

- Memoized `measureNode` per layout pass across macOS, Windows, and Linux hosts (eliminating `O(2^depth)` re-measurement).
- `MacosHost`: added standard macOS `Edit` menu (`Cmd+X/C/V/A`), dynamic `NSTextField` height, HTML-default `<button>` form submit with `{ fields, entries }`, and controlled input revert.
- `LinuxHost`: preserved GTK4 dialog `close-request` across updates and scoped dialog stylesheets per dialog window so dialogs no longer clobber main window CSS.

## 0.1.5 (2026-12-04)

### Desktop hosts (`@nstudio/nativescript-effect-ui/macos`, `/windows`, `/linux`)

- `<input type="hidden">` resolves to `display: 'none'` with zero box geometry in the shared desktop style resolver, matching `MasonHost`, so `@effect/ui-kit` controls with a `name` (such as `Switch`) no longer render a visible input field inside the switch track.
- `MacosHost`: clicking a button or interactive row no longer paints a persistent blue focus ring (`controlAccentColor` border is now reserved for keyboard Tab navigation and active text inputs), fixed `NSWindow` ObjC wrapper equality in focus tracking so multiple buttons never stay highlighted at once, and disabled the native `NSTextField` inner bezel (`bezeled = false`, `bordered = false`) so text inputs render with a single clean rounded border on macOS 26.

## 0.1.4 (2026-12-01)

### Sheet (`@nstudio/nativescript-effect-ui/sheet`)

- Configure the Android sheet dialog window synchronously during `loaded`/`showingModally`/`shownModally` with `stretched: true` and slide-up window animations so native bottom sheets (`<dialog data-presentation="sheet">` and `presentNativeSheet`) dock at the bottom from the first frame without a center-screen flash ([#16](https://github.com/nstudio/ns-effect-ui/pull/16)). Thanks to [@herefishyfish](https://github.com/herefishyfish).

## 0.1.3 (2026-11-29)

Apps compiled with `@nstudio/nativescript-compiler` need `9.2.0-alpha.23` or later with this release: hiding an element now goes through MasonKit's visibility setter, which earlier compiler versions overflow the stack on in iOS builds.

### MasonHost (`@nstudio/nativescript-effect-ui/mason`)

- Custom roots (`MasonHost.mount`, `mountEffect`, `layer`, and `run` with `createRoot`) present `<dialog>` in a top layer attached to the app window instead of a native modal, so dialogs are centered on iOS and keep MasonKit hit-testing. An explicit `host.dialogPresenter` still wins ([#5](https://github.com/nstudio/ns-effect-ui/issues/5)).
- `<input type="hidden">` is not rendered, so `@effect/ui-kit` controls with a `name` (Switch, Checkbox, RadioGroup) no longer draw a text field. Its value is still submitted with the form.

## 0.1.2 (2026-11-29)

Fixes the `MasonHost` and CSS pipeline issues found porting an `@effect/ui` + `@effect/ui-kit` web app to iOS ([#3](https://github.com/nstudio/ns-effect-ui/issues/3)). Thanks to [@cliffordfajardo](https://github.com/cliffordfajardo) for the isolated repros, per-item issues and PRs.

### Behavior changes

- **`runsMounts` defaults to `false`** on `MasonHost`. `@effect/ui-kit` mounts need a browser DOM. Set `runsMounts: true` in the host options to run host-neutral mounts such as `NativeMotion.track` or your own `onMount` ([#4](https://github.com/nstudio/ns-effect-ui/issues/4)).
- **`<dialog>` renders in an in-tree top layer** (a second MasonKit root stacked above the Frame) under `MasonHost.run`, instead of core's native `showModal`. Custom roots (`createRoot`/`mount`) and `data-presentation="sheet"` still use the native modal. `createTopLayerDialogPresenter` is exported for custom roots ([#5](https://github.com/nstudio/ns-effect-ui/issues/5)).
- **`position: fixed` is mapped to `absolute`** in stylesheets and inline styles until [triniwiz/nativescript-mason#237](https://github.com/triniwiz/nativescript-mason/issues/237) is fixed. Inside the full-window top layer this is equivalent, but a page-level `fixed` element now scrolls with its root.
- **The Tailwind pipeline ships in the package.** Replace a copied `vite.config.mts` pipeline with `masonPostcssPlugins()` from `@nstudio/nativescript-effect-ui/postcss`.

### PostCSS pipeline (`@nstudio/nativescript-effect-ui/postcss`)

- New `masonPostcssPlugins()` export with the Tailwind v4 + `@nativescript/tailwind` pipeline. Runtime-safe value converters are exported from `./postcss/values`.
- CSS nesting is flattened after Tailwind (`postcss-nesting`), so NativeScript's parser never sees a nested rule. `postcss-preset-env` is no longer used ([#12](https://github.com/nstudio/ns-effect-ui/issues/12)).
- `oklch()`, `oklab()`, `lab()`, `lch()`, `color()` and resolvable `color-mix()` convert to sRGB at build time, and the same converter runs on inline `style` values ([#12](https://github.com/nstudio/ns-effect-ui/issues/12)).
- Length line-heights keep their unit (`leading-8` → `32px`). Unitless ratios stay multipliers ([#13](https://github.com/nstudio/ns-effect-ui/issues/13), [#15](https://github.com/nstudio/ns-effect-ui/pull/15)).
- `@media` rules survive `@nativescript/tailwind`, and Level 4 ranges such as `(width >= 48rem)` become `(min-width: 768)`. Declarations `@nativescript/tailwind` deletes are restored ([#13](https://github.com/nstudio/ns-effect-ui/issues/13)).
- `inline-flex`/`inline-grid`, `dvh`/`svh`/`lvh` and `position: sticky` are rewritten to forms MasonKit lays out.

### MasonHost (`@nstudio/nativescript-effect-ui/mason`)

- `<dialog>` presents from the controlled `popoverOpen` prop and from the HTML `open` attribute. A closed popover on any other element is hidden ([#4](https://github.com/nstudio/ns-effect-ui/issues/4)).
- Dialog children keep MasonKit hit-testing and CSS scope. A collapsed (`0×0`) portal dialog gets the safe viewport box, and top-layer dialogs stay inside the window safe area while the scrim covers the window ([#5](https://github.com/nstudio/ns-effect-ui/issues/5)).
- `makeNativeMediaQueries` handles CSS Media Queries Level 4 range syntax, `rem`/`em` units, and `and`/`or`/`not` lists ([#6](https://github.com/nstudio/ns-effect-ui/issues/6), [#14](https://github.com/nstudio/ns-effect-ui/pull/14)).
- Tapping an `<a href>` calls `router.navigate(href)` on the `Router` in context, after the element's own click handler unless it prevented default. Absolute `http(s):`, `mailto:` and `tel:` URLs open with the system handler. The new `onNavigate` host option overrides this ([#7](https://github.com/nstudio/ns-effect-ui/issues/7)).
- `<a>` is MasonKit's inline, natively clickable `A`, so links inside text are tappable ([#10](https://github.com/nstudio/ns-effect-ui/issues/10)).
- Text inputs:
  - Keyboard traits follow `type`, `inputmode`, `autocapitalize`, `autocorrect`, `spellcheck`, `enterkeyhint` and `autocomplete`.
  - iOS `<input type="password">` reports controlled edits.
  - Return submits the form, after a `keydown` `Enter`.
  - Tapping outside a field dismisses the keyboard without cancelling the tap. `installTapToDismissKeyboard` and `dismissKeyboard` are exported for custom roots.

  ([#8](https://github.com/nstudio/ns-effect-ui/issues/8))
- New `resolveUrl(url, { tag, attribute })` and `assetBaseUrl` host options rewrite `src`/`poster`, including `<source src>` ([#9](https://github.com/nstudio/ns-effect-ui/issues/9)).
- `<ul>`/`<ol>` render as block elements instead of MasonKit's native recycling list ([#10](https://github.com/nstudio/ns-effect-ui/issues/10)).
- `<select>` shows the selected option and opens the native picker. A choice dispatches `input` and `change`, and `value`, `selected`, `disabled` and `<optgroup>` are supported ([#11](https://github.com/nstudio/ns-effect-ui/issues/11)).
- `<svg>` is drawn natively: `path`, `circle`, `ellipse`, `rect`, `line`, `polyline`, `polygon`, and `g` with transforms and inherited presentation attributes, plus `viewBox`/`preserveAspectRatio` and `currentColor`. It uses CoreAnimation shape layers on iOS and a canvas overlay on Android ([#11](https://github.com/nstudio/ns-effect-ui/issues/11)).
- `<video>` embeds `AVPlayerViewController` on iOS and `VideoView` on Android. It supports `src`/`<source>`, `poster`, `controls`, `autoplay`, `muted` and `loop`, and raises `play`, `pause`, `ended` and `loadedmetadata` ([#11](https://github.com/nstudio/ns-effect-ui/issues/11)).
- Buttons, links and ARIA roles become native accessibility elements with labels, and `data-testid` becomes the accessibility identifier.
- Inline styles go through the same value normalizer as stylesheets.
- When an inline declaration is removed, a hidden element is shown again, or a dialog closes, the style property is reset with `unset`. The previous value no longer stays applied.

### Platform

- New native-backed `Intl` polyfill for the ICU-less NativeScript V8 runtimes: `Intl.DateTimeFormat` and `Intl.NumberFormat` (`format`, `formatToParts`, `resolvedOptions`) and patched `Date`/`Number` `toLocale*`. It is backed by `NSDateFormatter`/`NSNumberFormatter` on Apple and `android.icu` on Android, and `ensureRuntimeGlobals()` installs it.
- macOS: native AppKit focus rings, a Tab/Shift+Tab key-view loop, and Space/Return/Escape support.
- macOS: buttons and checkmarks are centered correctly with 64-bit `NSTextAlignment` values.

### Known limitations

- `<svg>` does not draw gradients, `<text>`, `<use>`, masks or clip paths yet.
- The Android `<svg>` and `<video>` paths have not been verified on a device yet.
- `overflow-y: auto` scroll containers with `flex-grow: 1` still collapse to their content height until a MasonKit release includes [triniwiz/nativescript-mason#235](https://github.com/triniwiz/nativescript-mason/pull/235).

## 0.1.1 (2026-11-27)

### Windows support (`@nstudio/nativescript-effect-ui/windows`)

- Added `WindowsHost` mounting unmodified `@effect/ui/html` (`Html.component`) views onto WinUI 3 (`Microsoft.UI.Xaml` under `@nativescript/windows`), XAML Islands (`Windows.UI.Xaml` via `XamlWindow`), and WinRT Composition (`Windows.UI.Composition` via `@nativescript/windows-napi`) with pointer hit-testing, controlled inputs, and modal `<dialog>` windows.
- Added `WindowsPlatformLayer` (`DeviceInfo` via WinRT `AnalyticsInfo` and `SystemSupportInfo`, `AppLifecycle` dark-mode detection via `UISettings`, `Clipboard` via `DataTransfer.Clipboard`, and `Haptics`).
- Added runnable Windows desktop demo in `apps/windows` (`pnpm windows`) and `ns run windows` script in `apps/native`.

### Linux support (`@nstudio/nativescript-effect-ui/linux`)

- Added `LinuxHost` mounting unmodified `@effect/ui/html` components onto native GTK4 widgets (`GtkWindow`, `GtkScrolledWindow`, `GtkFixed`, `GtkBox`, `GtkLabel`, `GtkButton`, `GtkEntry`, `GtkCssProvider`, `interop.callback` signal trampolines, transient modal `<dialog>`, and `runGLib()`/`stopGLib()`) under `@nativescript/linux` or `@nativescript/linux-napi`.
- Added `LinuxPlatformLayer` (`DeviceInfo` from `/etc/os-release` and DMI, `AppLifecycle` via `GTK_THEME`, `Clipboard` via `gdk_clipboard_set_text`, and `Haptics`).
- Added runnable Linux GTK4 desktop demo in `apps/linux` (`pnpm linux`) and `ns run linux` script in `apps/native`.

### Shared platform & package updates

- Extended `NativePlatformLayer` (`@nstudio/nativescript-effect-ui/platform/native`) to resolve `windows` and `linux` for `DeviceInfo` and native WinRT / GTK4 `Clipboard` when running `MasonHost` under `@nativescript/windows` or `@nativescript/linux`.
- Extracted shared desktop HTML services and color/text helpers in `src/desktop/html-services.ts`.
- Added behavioral Vitest suites covering `WindowsHost`, `LinuxHost`, `WindowsPlatformLayer`, and `LinuxPlatformLayer`.
- Updated package `README.md` and `exports` for `./windows` and `./linux`.
