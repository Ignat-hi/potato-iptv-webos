# OSS port scan B — ten-foot TV UX for Potato IPTV (webOS 3.0)

Date: 2026-12-07
Target: LG OLED55E6V, webOS 3.0 (firmware 05.70.45), Chromium 38.0.2125.122 /
QtWebEngine 5.2.1.
Runtime contract: strict ES5 (`var`, `function`; no `let`/`const`, arrows, classes,
template strings, `Promise`, `fetch`), no npm, no bundler, XHR only, native `<video>`
HLS, 1920×1080 canvas viewed from ~3 m with a magic remote.
Scope: interaction layer only — focus/navigation engines, remote-key handling,
on-screen keyboard, EPG grid UI, ten-foot CSS, webOS integration patterns.
Data/playback modules are covered by `docs/research/oss-port-scan-a.md`; this scan does
not repeat them.

Method: the local tree was read first (`README.md`, `docs/PORTING.md`,
`tests/dom.smoke.js`, `js/app.js`, `js/remote.js`, `js/guide.js`, `js/luna.js`,
`index.html`, `css/`). Every repository below was checked through the GitHub API on
2026-12-07 — actual `LICENSE`/`LICENCE`/`LICENSE.md` content, default-branch tip SHA,
and exact file paths. No upstream code was executed. Effort is a port estimate, not a
measured value. S ≈ under one day, M ≈ 1–3 days, L ≈ more than 3 days for one developer
who knows this codebase.

---

## 0. Local ground truth (what exists, and what does not)

| Area | Evidence in this tree | Consequence |
|---|---|---|
| Focus model | `js/app.js:569` `rebuildZones()` builds named zones from `.fz-*`; `js/app.js:642` `setFocus(zone, idx)`; `js/app.js:1556` `nav(dir)` hard-codes every zone-to-zone transition | Deterministic but hand-wired; every new screen/dialog needs new transition code. No geometry, no focus library. |
| Remote keys | `js/remote.js:28-51` maps keyCodes to action names; `js/app.js:1701-1740` binds left/right/up/down/ok/back/play/pause/channelUp/channelDown/mute/red/green/blue/info | No key-repeat filtering, no OK-hold, no long-press. Digits are mapped (`num0`–`num9` at `js/remote.js:48-50`) but **never bound**, so number keys do nothing. |
| Search input | `index.html:170-174` is a plain `<input>`; `js/app.js:2031` just calls `input.focus()` | Input relies entirely on the webOS system keyboard. No on-screen keyboard code exists in the tree. |
| EPG guide | `js/guide.js:259` `buildCells()` / `:287` `buildModel()` use fixed 30-minute slots; `:376` `moveFocus()`; `:847` `activate()` only plays/opens archive; rows are virtualised | No programme-detail card, no day switching, no genre filter, no continuous-duration cells. `js/epg.js:589-591` already parses `desc`, `category`, `icon` — they are unused by the guide. |
| Settings / quality trays | `index.html:78-90`, `:137-146`; linear `.fz-quality` / `.fz-settings` lists | Linear focus is enough today; no generic dialog/menu component. |
| CSS | `css/style.css` 22,875 B, `css/guide.css` 5,798 B; zero `var(--...)`; literal px sizes 18–128 px; left edge 64 px; stage scaling in `js/app.js` `fitStage()` | Already a ten-foot design, but no documented token sheet and no reusable focus language. |
| webOS bridge | `js/luna.js` — `OrbitLuna.request/subscribe/launch/getStatus` on `PalmServiceBridge`; `js/app.js:1684` `exitApp()` uses `window.close()` then `window.webOS.platformBack()` | No platform/version detection, no input-type detection. Network state is `navigator.onLine` only (`js/app.js:1351-1353`); pointer/remote distinction is a `mouseover` heuristic (`js/app.js:599-616`). |
| Modal UI | only the error card at `index.html:153-158` and toasts | No generic confirm/details dialog. |

Conclusion: the data layer is mature; the gaps below are interaction-layer gaps.

---

## 1. Ranked list

| # | Feature | Repo @ default-branch SHA | Licence (verified text) | Key files | Effort | UX gain | Novel vs local |
|---|---|---|---|---|---|---|---|
| 1 | Key-repeat/hold filtering, OK-hold long press, screen stack, small-set geometric Nav | `Knikt/APL-TV` @ `56127944fb38f2f57a63ef5299f2ffd2561054df` | MIT (API badge says NOASSERTION; `LICENSE` text is MIT) | `app/js/nav.js` (14,751 B), `app/js/keys.example.js` | S | High | Yes |
| 2 | Geometry spatial focus with container memory and block-exit | `bbc/lrud-spatial` @ `67cb138647a355ecdfa3c92bb5bef1f540c62f9b` (tag `v0.0.18`) | Apache-2.0 | `lib/lrud.js` (15,024 B); npm build `lib/lrud.min.js` (10,265 B, ES5) | S–M | Medium–High | Yes |
| 3 | TV on-screen keyboard with Russian layout and remote nav keys | `dipcore/smart-tv-keyboard` @ `fa71d6ae1130dc9373756b272f056c221d902f32` | MIT | `src/main.js` (9,423 B), `src/layouts/ru.js`, `en.js`, `num.js`, `src/css/dark.css`, `dist/smartTvKeyboard.js` | S–M | Medium–High | Yes |
| 4 | Reusable TV modal dialog (programme details / confirmations) | `HbbTV-Association/ReferenceApplication` @ `af21ed24a20b1d221623c109d087ceae6057cc78` | MIT | `src/dialog.js` (9,866 B), `src/dialog.css` | S–M | High | Yes |
| 5 | Continuous-duration EPG cell layout + viewport culling | `l3tnun/EPGStation` @ `8b0cc6f569792a7115106020523b72b086142c08` | MIT | `client/src/features/guide/lib/guideGridLayout.ts` (6,215 B), `guideGridVisibility.ts` (1,950 B), `GuideGridRenderer.ts` (8,812 B), `ProgramDialog.tsx` (8,725 B) | M | Medium–High | Partial |
| 6 | Ten-foot focus language and type/spacing token sheet | `4gray/iptvnator` @ `b7c5ea77c8f30ca33a697fbb4fabdc0f7b401768` | MIT | `apps/tv/src/focus.css` (3,570 B), `tokens.css` (2,238 B), `grid-guide.css` (5,749 B), `programme-guide.css` (2,770 B) | S | Medium | Partial |
| 7 | On-screen keyboard with multitap and capitalisation (alternative to #3) | `bbc/tal` @ `0b9723fd291ebb3d1a7a21fc7ea06a48e33d9113` | Apache-2.0 (API badge NOASSERTION; `LICENSE` text is Apache-2.0) | `static/script/widgets/keyboard.js` (15,117 B), `grid.js` (13,000 B), `button.js` (6,584 B), `static/script/events/keyevent.js` (5,281 B) | M | Medium | Yes |
| 8 | Full DOM spatial navigation with sections and restrictions (alternative to #2) | `luke-chang/js-spatial-navigation` @ `b3539758b31d4d5df40de5da5942a4bb92b947bc` | MPL-2.0 | `spatial_navigation.js` (33,486 B), `demo/` | S–M | Medium | Yes |
| 9 | Catalogue grid paging / column scroll, 10-foot menu CSS | `HbbTV-Association/ReferenceApplication` @ `af21ed24a20b1d221623c109d087ceae6057cc78` | MIT | `src/catalogue/gridscrollview.js` (2,546 B), `gridview.js` (5,221 B), `gridcolumn.js` (1,035 B), `navigation.js` (1,378 B), `menu.css` (8,839 B) | S–M | Low–Medium | Partial |
| 10 | webOS version/input-type/keyboard/back helpers | `enactjs/enact` @ `882f16220af7eb13b0d883010edf522d48c39000` | Apache-2.0 | `packages/webos/platform/platform.js` (4,290 B), `lastInputType/lastInputType.js` (491 B), `keyboard/keyboard.js` (502 B), `application/application.js` (3,011 B) | S | Low–Medium | Yes |
| 11 | Hierarchical focus tree with index ranges and cancellable movement (reference) | `bbc/lrud` @ `92c050db5294f4d7d074b160fbbc259ae679a6e3` | Apache-2.0 | `src/index.ts` (40,225 B), `src/utils.ts`, `src/key-codes.ts` | M–L | Low–Medium | Partial |

---

## 2. Per-item assessment

### 2.1 APL-TV — remote key handling and screen stack

```
Repository: Knikt/APL-TV
Default branch: main
SHA: 56127944fb38f2f57a63ef5299f2ffd2561054df
Licence first lines:
  MIT License
  Copyright (c) 2026 Knikt (Gero Corp.)
```

Relevant files: `app/js/nav.js` (14,751 B), `app/js/keys.example.js` (trivial config).
`app/css/tv.css` exists but is not portable: it uses CSS custom properties
(`--focus-bg`, `var(--spring)`) and `gap`, none of which Chromium 38 supports.

What `nav.js` provides:

- `counts(e)` — suppresses duplicate keydowns from remotes that send
  "released, pressed" pairs, filters repeats below 450 ms, then paces held arrows at
  one step per ~95 ms (`ARROW_HOLD_MS`, `ARROW_EVERY_MS`, `REPRESS_GAP_MS`,
  `HOLD_MIN_MS`). One press = one action.
- `TV.isHeld()` — true while the same key is held.
- OK-hold: `holdStart()` / `holdFire()` / `holdEnd()` with `LONG_MS = 600`,
  `GAP_MS = 45`; an `OK` held 600 ms calls `longOk()`, a short press calls `ok()` on
  release, and `swallowEnter()` prevents the OK that closes the system keyboard from
  leaking into the page behind it.
- Screen stack: `TV.pushNav`, `TV.popNav`, `TV.topNav`; only the top screen receives
  keys.
- `Nav` — a small geometric focus helper: `getBoundingClientRect()` centres, direction
  filter, cross-axis gap `gap() * cross + |delta| * 0.3`, `onLongPress`, `onEdge`.
- `TV.digit(c)` — numeric key helper.

Port notes:

- Pure ES5 (`var`, functions, `classList`, `Date.now`, `getBoundingClientRect`) —
  Chromium 38 compatible.
- Cut the app-specific dependencies: `TV.sound.select/tick/edge/back`, `TV.lift`,
  `TV.calm`, `TV.later`, `TV.mark`, `TV.perf`, `TV.DEV`. Keep `counts`, `isHeld`,
  the hold machine, `pushNav/popNav`, `Nav`, `digit`.
- `KeyboardEvent.repeat` may be missing in Chromium 38. The code does not depend on
  it alone: `counts()` falls back to `now - releasedAt < REPRESS_GAP_MS`, and
  `!e.repeat` is treated as "not a repeat" for the 250 ms floor. Verify the exact
  repeat cadence of the E6V remote on device.
- Integration is incremental: keep `OrbitRemote.bind()` and add the hold tracker
  inside `bindKeys()` (`js/app.js:1701`). The highest-value use is OK-hold on a channel
  card or guide cell (details/favourite/reminder), plus press debouncing.

Effort S. UX gain high. Novel: yes — the local app has no repeat/hold logic at all.

### 2.2 BBC lrud-spatial — geometry spatial focus

```
Repository: bbc/lrud-spatial
Default branch: master
SHA: 67cb138647a355ecdfa3c92bb5bef1f540c62f9b  (tag v0.0.18 points at the same commit)
Licence first lines:
                                   Apache License
                             Version 2.0, January 2004
                          http://www.apache.org/licenses/
```

Relevant files: `lib/lrud.js` (15,024 B, ES6 source); `lib/types.d.ts`;
`test/layouts/*.html` (geometry fixtures); `README.md`. The published npm package
`@bbc/tv-lrud-spatial@0.0.18` ships `lib/lrud.min.js` (10,265 B) built by Babel
`preset-env` — verified ES5 (no `const`/arrow/spread), CommonJS (`exports.getNextFocus`).

What it provides: `getNextFocus(currentFocus, keyOrKeyCode, [scope])` returns the next
focusable element. It measures edges with `getBoundingClientRect()`, allows up to 30 %
overlap by default (`data-lrud-overlap-threshold`), supports focus containers
(`nav`, `section`, `.lrud-container`) with last-focus memory via `data-focus`,
`data-block-exit` to stop at a list edge, `data-lrud-consider-container-distance`,
`.lrud-ignore` / `[disabled]` skipping, and `tabindex="-1"` exclusion.

Port notes:

- The repo source is ES6, but the npm build is ES5. In a plain browser, wrap it:
  `var exports = {}, module = {exports: exports};` + the minified body, then
  `var getNextFocus = exports.getNextFocus;`. One `Array.from` use remains in the
  build; Chromium 38 lacks `Array.from` (Chrome 45), so add a three-line polyfill or
  replace it with `Array.prototype.slice.call`.
- Uses `querySelectorAll`, `getBoundingClientRect`, `Element.matches` with fallbacks —
  all Chromium 38 compatible.
- Focusables are found by `[tabindex], a, input, button`. Our `<span id="btn-wifi">`
  is not focusable by that selector; add `tabindex="-1"` or a one-line selector patch.
- The library returns an element; our app uses class-based focus (`.is-focused`), not
  native focus. Refactor `setFocus(zone, idx)` (`js/app.js:642`) into an
  element-based setter (or map the returned element back to its zone/index) and keep
  the existing ring classes.
- Scope calls to the active screen/overlay (`#screen-player`, `#screen-panel`,
  `#guide-root`, `#search-root`). The library does not ignore `opacity: 0` by default;
  mark inactive screens `.lrud-ignore` or always pass a scope.
- Containers map naturally to the current zones: header, player, channels, panelbar,
  settings. This is the largest structural change in the list and needs the DOM smoke
  suite (`tests/dom.smoke.js`) to be extended.

Effort S–M. UX gain medium–high (less hand-wired nav, new dialogs work automatically).
Novel: yes — no geometry engine locally.

### 2.3 dipcore/smart-tv-keyboard — on-screen keyboard with Russian layout

```
Repository: dipcore/smart-tv-keyboard
Default branch: master
SHA: fa71d6ae1130dc9373756b272f056c221d902f32
Licence first lines:
  The MIT License (MIT)
  Copyright (c)  Denys Petrovnin
```

Relevant files: `src/main.js` (9,423 B), `src/layouts/ru.js` (Russian layout),
`src/layouts/en.js`, `src/layouts/num.js`, `src/css/dark.css`, `src/css/light.css`,
`dist/smartTvKeyboard.js` (9,423 B). No modern built-ins were found (`Array.from`,
`Object.assign`, `includes`, `startsWith` absent); the CSS uses no custom properties.

What it provides: a jQuery/Zepto plugin (`$.fn.smartTvKeyboard`) that turns an input
into a TV keyboard. Options: `layouts`, `defLang`, `defMode`, `type: 'inline'|'modal'`,
`openOn`, `onEnter`, `onCancel`, `useDirectEdit`, `useNavKeys` with custom remote key
codes (`LEFT/UP/RIGHT/DOWN/ENTER/EXIT`). Layouts are matrices of
`{text, value, length, color}` with `&&clear`, `&&back`, `&&shift`-style actions and
shift/unshift/symb modes. Russian layout is included.

Port notes:

- Replace the ~30 jQuery/Zepto calls (`$`, `.on`, `.append`, `.clone`, `.val`,
  `.attr`, `.find`, `.hide`, `.after`, `.toggleClass`) with small DOM helpers. The
  plugin structure and layout data can stay verbatim.
- The keyboard's internal selection is index-based (`x`, `y`) and reacts to the
  configured nav key codes; it does not use our zone machine. Either let it own keys
  while open (like the guide does) or map its `navKeys` to our `OrbitRemote` actions.
- Use it for playlist URL entry (`docs/PORTING.md` §10.3 says this was deliberately
  not built) and optionally as a fallback for search when the system keyboard is
  unavailable. The system webOS keyboard can remain for search.
- CSS is 2015-era but plain; rescale to 1920×1080 and match `css/style.css`.

Effort S–M. UX gain medium–high (URL entry becomes possible from the remote).
Novel: yes — no OSK code locally.

### 2.4 HbbTV Reference Application — reusable TV dialog

```
Repository: HbbTV-Association/ReferenceApplication
Default branch: master
SHA: af21ed24a20b1d221623c109d087ceae6057cc78
Licence first lines:
  MIT License
  Copyright (c) 2017 HbbTV Association
```

Relevant files: `src/dialog.js` (9,866 B), `src/dialog.css`. The repo also contains a
jQuery 1.11.3 copy and catalogue grid code (see 2.9).

What it provides: `showDialog(title, subtext, buttons, callback, ...)` — an ES5 modal
with title, subtext, an array of buttons, optional checkmarks, focus index, a class
hook, chained dialogs, and a callback receiving the chosen index. It builds its own
DOM under `#dialog`, so it does not depend on a framework.

Port notes:

- ES5 syntax, but jQuery (`$`) and an `addClass` prototype extension from
  `src/common.js` are used. Strip both; the DOM construction is straightforward.
- Key handling is not self-contained: the reference app routes keys through its global
  `onKey()` (`src/catalogue/navigation.js`). Port the DOM/callback part and connect
  the dialog's button focus to `OrbitRemote` / the local zone machine.
- `dialog.css` is written for 1280×720; rescale to 1920×1080.
- Best first use: programme-details card in the guide. The data already exists:
  `js/epg.js:589-591` parses `desc`, `category`, `icon`; `js/guide.js:847`
  `activate()` currently jumps straight to playback. A details dialog on INFO/OK-hold
  would use the parsed fields and the existing archive action.
- Also usable for confirmations (clear favourites, retry, exit).

Effort S–M. UX gain high. Novel: yes — the app has only an error card, no generic
modal.

### 2.5 EPGStation — continuous-duration EPG layout and culling

```
Repository: l3tnun/EPGStation
Default branch: master
SHA: 8b0cc6f569792a7115106020523b72b086142c08
Licence first lines:
  MIT License
  Copyright (c) 2017-2021 l3tnun
```

Relevant files: `client/src/features/guide/lib/guideGridLayout.ts` (6,215 B),
`guideGridVisibility.ts` (1,950 B), `GuideGridRenderer.ts` (8,812 B),
`ProgramDialog.tsx` (8,725 B), `components/ProgramDialogBody.tsx`,
`GuidePage.module.css`. The app is React + MUI + TypeScript; the code is **not**
drop-in.

What is portable:

- `createGuideGridLayout()` computes `topMinutes` and `heightMinutes` from real
  programme start/stop, clipped to the window; this replaces fixed 30-minute slots.
  Note the axis: EPGStation lays time vertically and channels horizontally (Japanese
  guide style), while `js/guide.js` lays time horizontally and channels as rows. The
  maths transfers with an axis swap.
- `applyGuideGridVisibility()` is a ~20-line culling test against `scrollTop`,
  `scrollLeft`, `width`, `height`; useful if the guide ever renders both axes.
- `ProgramDialogBody` shows the field order worth copying for a details card:
  title, time range, genre, description, then actions.
- `createProgramCellClassList()` shows how to classify live/reserve/genre cells.

Port notes:

- Rewrite in ES5: the file uses `Intl.DateTimeFormat(...).formatToParts()`
  (Chrome 57+), `String.prototype.padStart` (ES2017), optional chaining, `Array.from`,
  and TypeScript types. Manual `Date` maths replaces the formatter.
- Do not port React/MUI/CSS modules; only the layout/culling algorithms and the
  dialog field order.
- Our guide model is slot-based (`buildCells()` at `js/guide.js:259`); switching to
  absolute cell geometry changes `moveFocus()`, hit-testing and `refresh()`. Keep the
  existing model API and add a continuous-position layer if this is pursued.

Effort M. UX gain medium–high (no more empty half-slots for 45/70-minute programmes).
Novel: partial — the grid exists, continuous geometry and details do not.

### 2.6 IPTVnator `apps/tv` — ten-foot focus language and tokens

```
Repository: 4gray/iptvnator
Default branch: master
SHA: b7c5ea77c8f30ca33a697fbb4fabdc0f7b401768
Licence first lines (LICENSE.md):
  MIT License
  Copyright (c) 2019-2026 4gray
```

Relevant files: `apps/tv/src/focus.css` (3,570 B), `tokens.css` (2,238 B),
`grid-guide.css` (5,749 B), `programme-guide.css` (2,770 B), `theme.css` (29,953 B).
The `apps/tv` UI is React/TypeScript, but these CSS files are framework-agnostic.

What is portable:

- `tokens.css` — a documented 3 m design scale: minimum type 22 px; display 88,
  title 56, heading 32, body 28, meta 24, eyebrow 22; spacing 8 px base; safe area
  64×48; control height 72; focus ring 5 px at 5 px offset; selected bar 5 px;
  card focus scale 1.06.
- `focus.css` — one focus language: ring for focus, mint fill for action buttons,
  1.06 scale for cards, inset ring for list rows, selected bar for tabs/days,
  disabled at 40 % and skipped.
- `grid-guide.css` / `programme-guide.css` — 10-foot guide header, day buttons,
  schedule rows, detail pane (uses CSS grid, which Chromium 38 lacks).

Port notes:

- Flatten every `var(--tv-*)` to a literal; the local CSS already has zero custom
  properties.
- Map `:focus` to `.is-focused` (the local app treats hover as focus on the magic
  remote). `outline`, `outline-offset`, `box-shadow: inset`, `transform: scale`
  are all Chromium 38 compatible.
- Do not copy the `display: grid` layouts in `programme-guide.css` / `grid-guide.css`;
  the tokens and focus rules are the value.
- Local CSS is already close (font sizes 18–128 px, 64 px left edge). Gain is a
  documented system and consistent focus states, not a visual overhaul.

Effort S. UX gain medium. Novel: partial.

### 2.7 BBC TAL — on-screen keyboard with multitap (alternative to 2.3)

```
Repository: bbc/tal
Default branch: master
SHA: 0b9723fd291ebb3d1a7a21fc7ea06a48e33d9113
Licence first lines:
  Copyright (c) 2013-present British Broadcasting Corporation
  ...
  Licensed under the Apache License, Version 2.0
```

Relevant files: `static/script/widgets/keyboard.js` (15,117 B), `grid.js`
(13,000 B), `button.js` (6,584 B), `static/script/events/keyevent.js` (5,281 B).
TAL is an ES5 AMD/RequireJS framework (`define('antie/widgets/keyboard', [...])`).

What it provides: a grid keyboard with configurable columns/rows/keys, horizontal and
vertical wrapping, `-` DEL, space, `_` spacer, multitap input, upper/lower/title
capitalisation, maximum length, and automatic focus movement to DEL at max length.
This is richer text entry than smart-tv-keyboard, but coupled to TAL's
Grid/Button/Label/KeyEvent classes.

Port notes:

- ES5, but not standalone: extract the layout/multitap/capitalisation logic and
  rebuild it on our DOM and zone focus. Do not bring TAL's widget tree.
- Useful if URL/title entry needs multitap or title-case; smart-tv-keyboard is the
  cheaper port. Licence is Apache-2.0, so notices and modified-file marks are needed.

Effort M. UX gain medium. Novel: yes (alternative, not additive).

### 2.8 luke-chang/js-spatial-navigation — full DOM spatial navigation (alternative)

```
Repository: luke-chang/js-spatial-navigation
Default branch: master
SHA: b3539758b31d4d5df40de5da5942a4bb92b947bc
Licence first lines:
  Mozilla Public License, version 2.0
```

Relevant file: `spatial_navigation.js` (33,486 B, single file), `demo/` with 14
examples. Verified: no `let`/`const`/`class`/arrows and no modern built-ins; pure ES5.

What it provides: sections (conceptual scopes independent of DOM), per-section
configuration, `straightOnly`, `straightOverlapThreshold`, `rememberSource`,
`restrict: 'self-first'|'self-only'|'none'`, `defaultElement`, `enterTo`
(`last-focused`/`default-element`), `leaveFor`, `navigableFilter`, `pause`/`resume`,
`focus`, `makeFocusable`, and `sn:` events.

Port notes:

- MPL-2.0 is file-level copyleft: the file (and modifications to it) stay MPL-2.0;
  the rest of the MIT app is unaffected. Add `licenses/MPL-2.0.txt`, keep the file's
  header, and disclose changes. This is compatible with distributing the app as MIT,
  but it is a new licence family in the tree — decide deliberately.
- Unlike lrud-spatial, this library works with native focus and `tabindex`, so the
  same class-vs-native-focus refactor applies.
- Sections map to screens/overlays; restrictions are useful for keeping focus inside
  a modal.

Effort S–M. UX gain medium. Novel: yes (alternative to 2.2; more features, older
codebase).

### 2.9 HbbTV Reference Application — catalogue grid paging and 10-foot menu CSS

```
Repository: HbbTV-Association/ReferenceApplication
Default branch: master
SHA: af21ed24a20b1d221623c109d087ceae6057cc78
Licence: MIT (text above)
```

Relevant files: `src/catalogue/gridscrollview.js` (2,546 B), `gridview.js`
(5,221 B), `gridcolumn.js` (1,035 B), `navigation.js` (1,378 B), `menu.css`
(8,839 B), `src/keycodes.js`.

What it provides: `GridScrollView` lays grids horizontally with 160 px gaps,
populates only the grids intersecting the 1280 px viewport (plus one neighbour on each
side), and scrolls with a 350 ms animation; `GridView`/`GridColumn` handle rows and
columns; `navigation.js` maps key codes to menu navigation; `menu.css` is a complete
10-foot menu/top-menu style.

Port notes:

- ES5, but jQuery and the `addClass` prototype extension are used in
  `gridviewbox.js`; 1280×720 constants and a dated visual design. For our 1920×1080
  guide, the paging/culling idea matters more than the code.
- The local channel rail already scrolls (`scrollRail()` in `js/app.js`), and the
  guide virtualises rows, so the gain is limited to column paging if the rail grows.
- `menu.css` is not recommended as a kit (720p, Tiresias font, background images);
  use it only as a structural reference.

Effort S–M. UX gain low–medium. Novel: partial.

### 2.10 Enact `packages/webos` — platform, input type, keyboard, back

```
Repository: enactjs/enact
Default branch: master
SHA: 882f16220af7eb13b0d883010edf522d48c39000
Licence first lines:
                                   Apache License
                             Version 2.0, January 2004
```

Relevant files: `packages/webos/platform/platform.js` (4,290 B) — UA table maps
Chrome 38 → webOS 3, Chrome 53 → 4, 68 → 5, 79 → 6, 87 → 22, 94 → 23, 108 → 24,
120 → 25, 132 → 26, plus `webOSSystem.stageReady()`;
`application/application.js` (3,011 B) — `platformBack()` via
`window.webOSSystem.platformBack` (fallback `window.PalmSystem`);
`keyboard/keyboard.js` (502 B) — `webOSSystem.isKeyboardVisible`;
`lastInputType/lastInputType.js` (491 B) — subscribes to
`luna://com.webos.surfacemanager/getLastInputType`;
`LS2Request/LS2Request.js` — a promise/job-based luna wrapper (not needed; `js/luna.js`
already covers callbacks).

Port notes:

- Modern syntax (`const`, arrows, `??`) — rewrite the ~40 lines you need in ES5.
- `platform.js` is directly useful for gating webOS-3-specific behaviour and logging;
  the local app currently has no version detection.
- `lastInputType` would replace the `mouseover` heuristic (`js/app.js:599-616`) with
  a real remote-vs-pointer signal, but the `surfacemanager/getLastInputType` service
  on webOS 3.0 is **unverified** — test on the E6V and keep the heuristic as fallback.
- `platformBack()` is a better fallback than `window.webOS.platformBack()` in
  `js/app.js:1691` (webOS 3.0 exposes `PalmSystem`, not necessarily `window.webOS`).

Effort S. UX gain low–medium. Novel: yes.

### 2.11 BBC LRUD v8 — hierarchical focus tree (reference only)

```
Repository: bbc/lrud
Default branch: master
SHA: 92c050db5294f4d7d074b160fbbc259ae679a6e3
Licence: Apache-2.0
```

Relevant files: `src/index.ts` (40,225 B), `src/utils.ts`, `src/key-codes.ts`,
`src/interfaces.ts`. TypeScript, ESM, dependency `mitt`, archived in 2023 and
superseded by `lrud-spatial` (its README says so). Provides hierarchical nodes,
orientation, index ranges, cancellable movement, overrides, focus events.

Port notes: useful only as a design reference for virtualised rails with recycled DOM
(`indexRange`, `findChildWithMatchingIndexRange`, `findChildWithClosestIndex`). A port
is M–L and duplicates what lrud-spatial already does geometrically. Not recommended
for code.

---

## 3. Assessed and rejected

| Repository | Licence / SHA | Why not ported |
|---|---|---|
| `NoriginMedia/Norigin-Spatial-Navigation` (505★) | MIT, `fa336cd33017de32a62b58549e0e8d91ffe4cbcb` | React Hooks library. The focus-tree model (parent/child/sibling, focusable registration) is a useful pattern, but the code cannot run in a vanilla ES5 DOM app. |
| `bamlab/react-tv-space-navigation` (322★) | MIT | React Native module; not portable to a DOM app. |
| `WICG/spatial-navigation` (224★) | NOASSERTION | Polyfill for CSS `spatial-navigation` properties; Chromium 38 has none of them, and the licence is unclear. Excluded. |
| `hodgef/simple-keyboard` (2,466★) | MIT, `210b49dd51e26fd1c54e6fbb2bc7436bda705c24` | TypeScript/ES6 build with `core-js`/Babel; large. Direct port is more work than smart-tv-keyboard and brings a modern toolchain assumption. |
| `procot/webostv` | NONE | No licence file — cannot use. The official `webOSTV.js` is not distributed as a licensed open-source repo; `js/luna.js` already implements the same `PalmServiceBridge` pattern. |
| `webos-tools/cli` (110★) | Apache-2.0, `ed7a6994be443207f3427b19f210f6606f004eb6` | Build/packaging CLI (`ares-*`), not runtime UX code. `tools/build_ipk.py` already reproduces the LG package layout and validates against this CLI's `lib/package.js` behaviour. |
| `webosbrew/webos-homebrew-channel` (1,865★) | MIT, `18932f07c5ac74b5638b99c5e6889ea540760511` | luna install service / root tooling, not TV UI. The install path is already documented in `README.md` §3.2. |
| `webosbrew/dev-manager-desktop` (3,017★) | Apache-2.0 | Desktop Electron device manager; no ten-foot UI code. |
| `Moonfin-Client/Smart-TV` (513★) | MPL-2.0 | React Native TV client; not vanilla ES5. |
| `Pirito10/IPTV-Guide` (11★) | MIT, `7579ccc612f03bb3b5aff30cb8137b0d5cafbf6e` | Python backend + Node frontend; not an ES5 module, and the project already has a fuller guide. |
| `dbghelp/html-epg-viewer` (23★) | NONE | No licence — cannot use. |
| IPTVnator full app / EPGStation full app | MIT | Angular/Electron and React/MUI respectively; only their CSS/algorithms are usable (items 2.5, 2.6). |

---

## 4. Local gaps with no direct OSS port

1. **Channel-number entry.** `js/remote.js:48-50` maps `num0`–`num9`, but
   `js/app.js:1701-1740` binds no numeric handlers, so digits fall through to the
   system. Implement locally (~60 lines): digit buffer, 2 s timeout, OSD reusing the
   banner, match `tvg-chno` / `num` / channel index. APL-TV's `TV.digit()` is the only
   OSS fragment; no repo has a complete TV number-entry OSD worth porting.
2. **Playlist URL entry from the remote.** Deliberately absent (`docs/PORTING.md`
   §10.3). The smart-tv-keyboard port (2.3) is the enabling piece; the URL fetch path
   already exists via `OrbitApp.loadPlaylistFromUrl`.
3. **Day switching and genre filters in the guide.** EPGStation and IPTVnator have
   the UX (day select buttons, genre visibility), but their code is React/Angular.
   No ES5 module found; implement on top of `js/guide.js` after the details dialog.
4. **Programme details.** Data is already parsed (`js/epg.js:589-591`) and unused;
   the HbbTV dialog port (2.4) plus a card body is local work, not an upstream port.

---

## 5. Licence housekeeping if these are adopted

- MIT: APL-TV (`nav.js`), smart-tv-keyboard, HbbTV ReferenceApplication,
  IPTVnator CSS, EPGStation algorithms. Keep the copyright line and MIT text in the
  ported file header or in `THIRD_PARTY_NOTICES.md`; the project already has an MIT
  `LICENSE`.
- Apache-2.0: lrud-spatial, TAL, Enact. `licenses/Apache-2.0.txt` already exists and
  is shipped in the `.ipk`; add the new sources to `THIRD_PARTY_NOTICES.md`, keep any
  upstream `NOTICE`, and mark modified files (Apache-2.0 §4(b)).
- MPL-2.0: only if `js-spatial-navigation` is used. Add `licenses/MPL-2.0.txt`, keep
  the file's MPL header, and disclose modifications. The rest of the app can remain
  MIT; MPL is file-level copyleft.
- GPL: none of the ranked sources is GPL. Do not copy from `webos-tvheadend`,
  `xtivio-iptv`, `ottplay-lg`, or `nuvio-native-legacy` (already documented in
  `docs/PORTING.md` §5).

---

## 6. Suggested implementation order

1. **APL-TV `nav.js` hold/repeat** (S) — immediate remote-feel improvement, no
   structural change.
2. **HbbTV dialog + programme details** (S–M) — uses already-parsed `desc`/`category`;
   visible UX win in the guide.
3. **smart-tv-keyboard** (S–M) — unlocks playlist URL entry; Russian layout is
   included.
4. **lrud-spatial** (S–M) — replace the hand-wired zone graph after extending
   `tests/dom.smoke.js`; biggest long-term simplification.
5. **IPTVnator tokens/focus CSS** (S) — polish and consistency; low risk.
6. **EPGStation continuous layout** (M) — only if 30-minute slot gaps are a real
   complaint; larger guide-model rewrite.
7. Optional alternatives: TAL keyboard (multitap), js-spatial-navigation (sections),
   HbbTV grid paging, Enact webOS helpers.

---

## 7. Verification limits

- Licences and SHAs were verified from repository contents and the GitHub API on
  2026-12-07. API licence badges were not trusted where they said `NOASSERTION`
  (APL-TV and TAL were checked against the actual licence text).
- No upstream code was executed. Chromium 38 behaviour is assessed from the source
  and known API support; the following need device checks before committing:
  `KeyboardEvent.repeat` cadence on the E6V remote; `Array.from` polyfill in the
  lrud-spatial build; `surfacemanager/getLastInputType` availability on webOS 3.0;
  class-based vs native focus in lrud-spatial/js-spatial-navigation; CSS features in
  the IPTVnator files (`grid`, custom properties) were deliberately not ported.
- Effort estimates are estimates, not measured. UX-gain and novelty ratings are
  relative to this tree, checked against `js/app.js`, `js/remote.js`, `js/guide.js`,
  `js/epg.js`, `index.html`, and `css/`.
