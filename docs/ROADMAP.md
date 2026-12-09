# Roadmap — Orbit IPTV / Potato IPTV (webOS 3.0)

Status: active plan register. Each item names its owner lane, scope, and the evidence that closes it.
Created 2026-12-07. Nothing here is committed to the repo until the operator asks.

## Plan table

| # | Plan | Owner | Status |
|---|------|-------|--------|
| 3 | C/C++/Rust backend | native-svc | research done; JS Luna service delivery in progress |
| 4 | Hardware-decoding routing | media-core + media-ui | research done; routing + TV probe in progress |
| 5 | 2160p + HEVC support | media-ui | in progress |
| 6 | Preload ~2 min buffer + timewarp | media-core + media-ui | in progress |
| 7 | Up-to-4-thread input fetching (jdownloader style) | media-core | in progress |
| 8 | Verification + packaging | all lanes | required for each item |

Hard constraints for every item: ES5 only in `js/` (var/function, no let/const/arrow/Promise/
fetch/Map/Set; Chromium 38), no commits or pushes, bounded commands, lint gate
(`python -I tools/lint.py`) stays green, every new test carries sabotage mutants.

---

## 3. C/C++/Rust backend

Research: `docs/research/webos-native-backend.md`. Verdict matrix (§0):
- (a) Native Luna service in the IPK — feasible only on a rooted TV via HBC `elevate-service`;
  stock install does not adjust a native service's Luna ACL.
- (b) Sidecar binary spawned by a bundled JS service — plausible but UNVERIFIED on a stock 3.0 jail.
- (c) Rust static helper via C ABI — buildable (`armv7-unknown-linux-gnueabi`), no verified Rust
  component on 3.x.
- (d) WASM in Chromium 38 — impossible (WASM shipped in Chrome 57).
- (e) JS Luna service only — feasible now, officially supported, no root (Node 0.12, ES5).

Decision: do not move the app backend to C/C++/Rust. The real backend deliverable is (e): a
bundled JS Luna service that can fetch upstream without browser CORS, add UA/Referer headers and
rewrite playlists, and optionally relay to `127.0.0.1` so the platform pipeline decodes. C/Rust
stays documented as the future path only for a rooted device or a verified sidecar.

Acceptance: service source + packaging + self-tests; integration notes; a clear statement of what
was verified on the emulator vs what only a rooted TV can settle.

## 4. Hardware decoding — routing rules from research

Research: `docs/research/hw-decode-mp2-h264-hevc.md` (TL;DR): HEVC Main/Main10 up to 2160p60 and
MP2 audio are decoded by the TV platform, **native `<video>` only**; MSE/hls.js cannot decode HEVC
or MP2 on this set (Chromium 38 predates HEVC; no MPEG-1 Layer II in the MSE codec map). H.264+AAC
works on both paths. 2160p + MP2 audio is out of LG's UHD content rules (DD/DD+/AAC only).

App rule: any channel/variant whose video is HEVC or whose audio is MP2 must use the native
pipeline; MSE is only for H.264+AAC. The quality selector must never offer an MSE-labled HEVC/MP2
variant. A device probe page settles HEVC/MP2 inside HLS on 05.70.45 (15-minute procedure, §6 of
the research note); until then the routing is conservative.

Acceptance: engine selection implemented + tested; probe page + procedure documented; emulator
limitation (software decode) stated in the report.

## 5. 2160p + HEVC support

Add roster entries and UI support for 2160p HEVC channels on the native pipeline:
- `js/channels.js`: 2160p HEVC variants (native engine; never MSE), stream URLs from verified
  sources only (no invented endpoints).
- Quality ladder: 2160 option for native HEVC channels; badge `2160p`; MSE channels cap at 1080p.
- Autofinder already tags HEVC/MP2-only streams `native_only` (`tools/autofinder.py`); the roster
  consumer uses that tier as a hint, never as an MSE label.
- Emulator cannot decode 4K HEVC in software; real-TV verification required. Deliver a probe/
  evidence plan and state the limitation honestly.

Acceptance: code + tests; a verified public 2160p HEVC source, or a documented absence with the
exact tested URLs and their failures.

## 6. Preload ~2 min buffer + timewarp

MSE path (H.264+AAC): raise hls.js buffer caps to ~120 s of media (`maxMaxBufferLength: 120`,
`maxBufferSize` tuned for webOS 3 memory, ~80 MB, with a documented fallback to 40 s), and expose
timewarp controls:
- pause live / resume,
- seek within the buffered span (up to ~2 min behind live),
- "go live" jump to the live edge,
- buffer/latency readout.

Native channels: pause/resume and seek are best-effort with the platform buffer; document limits.
No in-progress scene or channel behaviour may regress; memory errors must degrade to the old caps.
Bound `liveBackBufferLength` explicitly (hls.js defaults to Infinity) and treat the 40 s/40 MB mode
as the real safety mode — the 120 s buffer and the prefetch cache stack on the same heap.

Acceptance: tests (unit + DOM), measured buffered span on the emulator (e.g. pause, wait, seek
back, verify currentTime and decode advance), and a report of memory use.

## 7. Up-to-4-thread input fetching (jdownloader style)

Implement parallel segment fetching with at most 4 concurrent connections, used to prefill the
~2-minute cache ahead of playback. The 4 is a ceiling, not a target: Chromium 38 allows 6 sockets
per host shared with hls.js, so the cap is global and prefetch yields to playback; the cache
horizon is capped at the 120 s timewarp span (not 180 s):
- standalone module (`js/prefetch.js`), ES5, XHR arraybuffer, queue with `maxParallel: 4`,
  byte-capped cache, stats;
- wire into the MSE path via the hls.js 0.14 loader extension point if the vendor bundle supports
  it (verify against `js/vendor/hls.min.js`); otherwise prefetch playlist-published segments and
  keep the default loader, documenting the dedupe strategy;
- a host-side checker that proves 4 connections are actually used (e.g. timing vs 1 connection).

Acceptance: tests + a measurement showing N connections in flight and lower time-to-buffer than
the single-connection path; no deadlock or unbounded memory.

## 8. Verification + packaging

Every item: module self-tests with sabotage mutants, `python -I tools/lint.py` green, DOM/regression
suites green, and a rebuilt IPK only after all lanes report. The current verified artifact is
`orbit-ipk-final/com.orbit.iptv_0.2.0_all.ipk` sha256
`9a0a2258a988d32686340dec1a8ce24c957966dbdd215dad2ad89e237eb74db5` (18-channel roster, NTV MSE
acceptance passed). Do not overwrite or rebuild it until the new work is tested.

---

## Added 2026-12-07 (UX program) — plan table

| # | Plan | Owner | Status |
|---|------|-------|--------|
| 9 | Design system + full color wheel, per-token and per-channel/folder colors | ux-theme | in progress |
| 10 | Folders / favorites / categories + custom sort algorithms | ux-folders | in progress |
| 11 | Landing page (home) | ux-landing | in progress |
| 12 | Custom channel names and icons (PNG + emoji) | ux-branding | in progress |
| 13 | Logo blackout for streams (solid black, configurable, burn-in) | ux-blackout | in progress |
| 14 | Animation system | ux-anim | in progress |
| 15 | Import all channels found by research + one fresh research pass | channels-import, channels-research | in progress |
| 16 | Integration of UX + media + imported roster | lead / integration lane | queued until media lanes finish |

### 9. Colors and theming

Base direction stays «НОЧНАЯ ПЕЧАТЬ» (`docs/DESIGN.md`, token block at the top of
`css/style.css`): soot #000000 ground, bone-cream ink, sprout focus, tally live. Requirements:
- full color wheel (HSV, canvas-drawn, remote-navigable) to edit **each token independently**:
  ink, secondary ink, accent/focus, live/tally, warning, surface, hairline, danger;
- the ground/letterbox/OLED black is **locked to #000000** — "solid black stays solid black";
- contrast is enforced at edit time (4.5:1 body text, 3:1 focus) for every scope, including
  scoped accents; every token — accent included — is editable per channel/folder; the wheel
  itself is validated on the emulator (canvas + D-pad);
- per-channel and per-folder color overrides (e.g. a folder accent; a channel accent that wins
  over the folder), resolved with a documented precedence;
- theme presets + persistence + export/import; Chromium 38 has no CSS custom properties, so the
  engine must generate a runtime `<style>` (or equivalent) and never rely on CSS vars.

### 10. Folders, categories and sorting

- default category taxonomy assigned to every roster channel (news, sport, movies, series, music,
  kids, docs, regional, other) and a default sort that groups by category/folder first;
- custom folders (create/rename/reorder/delete), membership, a smart Favorites folder that
  reuses `js/favorites.js` (do not fork its storage), smart Recent folder;
- pluggable sort algorithms: channel number, name, category, manual order, recent; documented
  registry so further sorts can be added; persistence with a versioned schema.

### 11. Landing page

A TV-1 home screen before the channel panel: clock, continue-watching/last channel, favorites
row, folder tiles, top channels, quick actions (search/guide/settings). 1920x1080 design box,
remote-navigable focus zones, empty states. Renders into its own container; integration adds the
screen to `index.html`/`app.js` after the media lanes release those files.

### 12. Branding: names and icons

- custom display name per channel (extend `js/names.js` if its model fits; do not fork it);
- icon per channel: bundled PNG (`assets/...`) or emoji character, with a documented precedence:
  custom icon > channel logo > emoji > initial;
- sample PNG icon pack generated locally (no external assets), emoji palette; persistence.

### 13. Logo blackout (burn-in protection)

Solid #000 rectangles drawn over the video area, per channel, for static logos:
- configurable list of rectangles in normalized video coordinates, clamped to the video box;
- editor mode: add/select/move/resize/delete with the remote, visible handles while editing,
  hidden during playback;
- global enable/disable + per-channel config; persistence; sits above the video and below UI
  overlays. Solid black only — no blur, no translucency. Opt-in and kept tight: LG's own retention
  tools dim/shift rather than hide, so overlays are the strongest but most intrusive option.

### 14. Animations

A small ES5 animation layer: screen fades, tray slides, subtle focus scaling, banner/toast motion,
landing reveal; transform/opacity only, no continuous animation, honours the existing
«Анимации» setting and stays subtle at 10-foot distance. No CSS vars, no `@keyframes`-only
features unsupported by Chromium 38 (basic keyframes are fine).

### 15. Channel import and fresh research

- Convert everything usable from `dist/autofinder/verified.json` (226 candidates: green 64,
  native_only 2, amber 56; red excluded) plus the eight research reports into a generated roster
  extension (`js/channels.extra.js`) with categories, dedupe against the existing 18 channels,
  and tests;
- one fresh research pass for more free channels across categories, verified from the host
  (manifest + first segment), delivered as `docs/research/channels-extra.md` +
  `tools/channels/extra-candidates.json`; host probes only (no bulk emulator probes).

### 16. Integration and delivery

After media-core/media-ui finish: wire theme, folders, landing, branding, blackout, animations,
the imported roster into `index.html`/`app.js`/CSS with exclusive
file ownership, update DOM suites, lint, rebuild the IPK to a new path, and rerun the emulator
acceptance. The current verified IPK stays untouched until then.

---

## Added 2026-12-07 (player, resolver, metadata, i18n) — plan table

| # | Plan | Owner | Status |
|---|------|-------|--------|
| 17 | Player behaviour: pause-on-menu, PIP ‑50%, quit-X, playlist-button fix | ux-player | in progress |
| 18 | In-app autoresolver: dedupe, candidate retries, status, pin, custom channels | ux-resolver | in progress |
| 19 | Quality menu: video + audio codec and bitrate | media-core + media-ui | in progress |
| 20 | Localizations: ru / en / kk / zh | ux-i18n | in progress |
| 21 | SOTA practices research feeding all plans | sota-research | in progress |
| 22 | Creative polish added by the lead | lead / integration | queued |

### 17. Player behaviour

- Leaving the player to any menu pauses the live channel by default; an alternative
  `leaveBehavior: 'pip'` shrinks the live video into a corner mini-player (transform of the
  existing #video-wrap, never a second stream) at exactly **‑50 % loudness** (volume = base × 0.5,
  restored on return, mute respected). The mini-player is in-app only — webOS 3.0 exposes no OS
  PiP API, so UI copy must not imply a system window.
- The panel's top-right X closes the **app**, not the panel: quitApp() tries
  OrbitPlatform.exit → Luna applicationManager close → window.close, and reports which fired.
- Bug: the player's playlist button currently duplicates the home button. The module documents the
  exact app.js patch so the integration lane can wire it to a real playlist/rail action.

### 18. Autoresolver and custom channels

The app itself resolves streams (in-app ES5, "нативно" inside the app):
- channel identity groups candidates — the same channel found with different streams becomes one
  entry with an ordered candidate list (priority/source/status);
- resolution tries candidates until one manifest validates (`#EXTM3U`, HTTP ok, timeout bounds),
  records per-candidate status, persists the last good one;
- the user can inspect stream status, pin a preferred stream, or reset;
- custom channel addition: name, URL, category, icon; validated and persisted as virtual channels;
- play retry integration: onMediaFail → resolver.next(channel) → retry playback;
- channels-import emits the candidate map the resolver seeds from.

### 19. Quality metadata

Each quality option shows video codec + bitrate and audio codec + bitrate
("1080p · H.264 3.2 Mbps · AAC 192 kbps"). media-core exposes levels()/mediaInfo from the hls.js
instance (attrs.CODECS, level bitrate, audio track info when available); media-ui renders it.
Native channels parse the master playlist best-effort when CORS permits; otherwise show what is
known. HEVC/MP2 variants remain native-only and never MSE-labelled.

### 20. Localizations

ru (default), en, kk (Kazakh), zh (Simplified Chinese). ES5 i18n engine with fallback chain,
persistence, `data-i18n` scanning for integration, and four locale files using real UI vocabulary.
CJK font strategy must use system fonts where the firmware provides them; no multi-MB font
bundles. `zh` glyph coverage must be verified on the E6V itself — a small UI-string subset with a
documented fallback is the safety net. Language names shown in their own script.

### 21. SOTA research

One research lane maps current best practices to each plan: TV 10-foot UX, theming on legacy
engines without CSS vars, HLS timeshift/prefetch, resolver/fallback UX, OLED logo dimming, PIP and
audio ducking, quality metadata, TV localization (CJK), animation performance. Deliverable:
`docs/research/sota-practices.md` with numbered sources and do/don't lists.

### 22. Creative polish (lead)

Beyond the asks, the integration will add a small set of opinionated touches consistent with
«НОЧНАЯ ПЕЧАТЬ»: channel-number wayfinding as the visual anchor, now/next line on the landing
hero, continue-watching resume state, a live-latency readout in the player, folder colour coding
through the theme overrides, and a quiet clock. Everything must survive the emulator E2E and the
lint gate.

---

## Delivery log (verified this session)

- **media-core (plans 4/6/7/19 core)** — `js/mseplayer.js` 120 s/80 MB caps with 40 s/40 MB
  degrade, bounded `liveBackBufferLength`, timewarp API, `levels()`/`mediaInfo()` (audio bitrate
  null for muxed TS, never synthesized); `js/prefetch.js` (4-connection cap, 120 s horizon,
  `hold()/release()` yielding to hls.js); `tools/hw-probe/` + `docs/HW-PROBE.md` (serve.py
  Pyright 0). Lead re-ran final suites: mseplayer 362/362 PASS, prefetch 105/105 PASS. Host
  measurement 4-conn = 3.02x. Device probe intentionally unrun; no invented results.
- **sota-research (plan 21)** — `docs/research/sota-practices.md`, 36 numbered fetched sources;
  cross-plan contradictions folded into §§6/7/9/13/17/19/20 above.
- **ux-anim (plan 14)** — `js/anim.js`, `css/anim.css`, `docs/design/MOTION.md`. Lead re-ran the
  suite: 208/208 PASS; lane's self-test: 19 mutants PASS.
- **ux-branding (plan 12)** — `js/branding.js`, `tests/branding.test.js`,
  `tools/make_channel_icons.py`, `assets/branding/` (11 PNGs + README), `docs/design/BRANDING.md`.
  Lane evidence: 304 checks, 37 mutants, icon generator 11/11 verified, pyright 0/0/0.
  Integration: load `names.js` before `branding.js`, register `OrbitBranding` in lint globals,
  wire the branding suite into CI; picker uses `OrbitBranding.iconPack`.
- **channels-research (plan 15)** — `docs/research/channels-extra.md` + 204 KB
  `tools/channels/extra-candidates.json`: 128 probed, 64 green + 10 amber usable, 14 incompatible,
  40 rejected (incl. 10 cinatech/cinerama slate false positives).
- **ux-player (plan 17)** — `js/pipmode.js`, `tests/pipmode.test.js`, `docs/design/PLAYER-BEHAVIOR.md`.
  Lane evidence: 140 checks, 19/19 mutants, jsdom smoke 0.9→0.45→0.9. Integration needs the exact
  app.js patches in the doc, an `OrbitPlatform.exit` alias (today only `platformBack` exists), and
  on-TV acceptance of the transformed mini-player (native video plane may ignore CSS transforms;
  fallback = pause). OLED dimming treats PIP as a static menu by design.
- **native-svc (plan 3)** — `services/com.orbit.iptv.relay/` JS Luna service (ES5/Node 0.12),
  additive `tools/build_ipk.py` service packaging, `docs/research/native-service-delivery.md`.
  Lead re-ran: service.test.js 146/146 PASS, bundle self-test PASS. C helper cross-built and
  inspected (ELF32 ARM EABI5, svc syscalls); Rust helper built against a fetched armv7 std.
  Runtime on TV/emulator NOT verified (no webos-service run) — stated in the doc. CI needs the two
  service-suite lines added.
- **ux-i18n (plan 20)** — `js/i18n.js`, `js/locales/{ru,en,kk,zh}.js` (89 keys each), `tests/i18n.test.js`,
  `docs/design/I18N.md`. Lead re-ran: 203/203 PASS; lane self-test 21/21 mutants. Adds
  `followPlatform` via luna settingsservice `localeInfo` (a manual choice wins over late platform
  replies). Integration documented but not applied: script order, `data-i18n` map, `tr()` helper,
  settings row + `zh` glyph check on the real set.
- **ux-folders (plan 10)** — `js/folders.js`, `tests/folders.test.js`, `docs/design/FOLDERS.md`.
  Lead re-ran: 255/255 PASS; lane self-test 27/27 mutants. Smart favorites reuses `orbit.favorites.v1`
  (no fork); categories assigned deterministically to the current 18-channel roster.
- **ux-resolver (plan 18)** — `js/resolver.js`, `js/customchannels.js`, both suites, `docs/design/RESOLVER.md`.
  Lead re-ran: resolver 123/123 PASS, customchannels 104/104 PASS; lane mutants 26/26 and 18/18.
  Deterministic identity grouping, per-URL status, pin/last-good persistence, custom:`<n>` virtual rows.
- **ux-blackout (plan 13)** — `js/blackout.js`, `css/blackout.css`, `tests/blackout.test.js`,
  `docs/design/BLACKOUT.md`. Lane evidence: 322 checks, 43 mutants; layer mounts in `#video-wrap`
  at z-index 5, pure #000 rects, per-channel normalized geometry, capture-phase `key()` routing
  contract. Painted CSS awaits the emulator/visual pass.
- **media-ui (plans 4/5/6/19 UI)** — `js/app.js`, `js/channels.js`, `index.html`, `css/style.css`,
  `tests/dom.smoke.js`, `tests/app-integration.test.js`, `docs/UI-NOTES.md`. Lead re-ran:
  dom.smoke 447/447 PASS, app-integration 67/67 PASS. Engine routing (MSE only H.264+AAC ≤1080;
  HEVC/MP2/>1080 native), quality menu with video+audio codec and bitrate, 2160 preference clamp,
  timewarp bar, Love Nature 4K (2160p HEVC, verified host probe). Real-TV 4K/CORS/timewarp span
  acceptance still pending.
- **channels-import (plan 15)** — `tools/channels/import_channels.py`, `js/channels.extra.js`
  (120 channels / 147 candidates, ES5), `docs/research/channels-import.md`,
  `tests/test_channels_import.py`. Lead re-ran: `--check` OK for both generated files; suite
  47/47 PASS. Integration: load after `js/channels.js`, add `category` to `normalizeChannel`'s
  whitelist, 16 channels only have an AUTO stream (no invented frame heights).
- **ux-landing (plan 11)** — `js/landing.js`, `css/landing.css`, `tests/landing.test.js`,
  `docs/design/LANDING.md`. Lead re-ran: 284/284 PASS; lane self-test 33/33 mutants. Mount API
  returns key/move/activate/back/focus/refresh/setNow/destroy; integration sketch in the doc
  (index.html + app.js not touched). Lacks emulator visual pass; folder action needs an app handler.
- **channels-dump (Wink replacement)** — `tools/channels/probe_dump.py`,
  `tools/channels/dump-candidates.json`, `docs/research/channels-dump.md`. Lead verified JSON:
  844 probed, 455 verified (53.9%), 389 failed, 377 native HLS / 425 MSE-capable, 405 linear
  importable over 377 channels, 114 countries, 79 tokenized. Self-test 27/27 PASS; lead re-checked
  the final revision: probe_dump.py pyright 0 errors / 0 warnings (hint-level unused params only).
- **ux-theme (plan 9, final)** — `js/theme.js`, `css/theme.css`, `tests/theme.test.js`,
  `docs/design/THEMING.md`. Lead re-ran: 567/567 PASS; 42 mutants. All tokens including accent are
  scope-editable (channel > folder > global) with contrast enforced per scope (4.5:1 body, 3:1
  focus); soot stays #000000. `setScopeOverride('ch:<id>'/'folder:<id>', {accent})` implemented. Wheel validated on the webOS 3.0 emulator (Chromium 38): D-pad
  keyCodes 39/38/33, OK 13, BACK 8, screenshots captured; harness app removed after the run.
- **integration (roadmap §16)** — `index.html`, `js/app.js`, `css/style.css` wired by the integrator
  lane: landing as home, folders rail, branding names/icons, blackout mount + capture key routing,
  animations, theme engine + wheel modal + accent rows, pip/quit semantics, i18n boot, resolver API,
  `js/channels.extra.js` merge (139 channels). Lead re-ran the whole battery on the frozen revision:
  dom.smoke 447/447, app-integration 72/72, landing 284, folders 255, resolver 123, customchannels 104,
  i18n 203, anim 208, blackout 322, branding 304, pipmode 140, mseplayer 362, prefetch 105, theme 567,
  service 146, test_ipk 26 — all PASS; lint gate (ESLint/JSHint/Ruff/Pylint) OK.
- **integrated acceptance (emulator, webOS 3.0)** — new package
  `orbit-ipk-integration/com.orbit.iptv_0.2.0_all.ipk` (608 766 байт,
  sha256 `1952fe629d7bbf4b8ef2a3d1ce58b53c030001a33eddd8549d7656b8c0b78669`);
  ares-install/ares-launch OK; E2E 29/29 PASS: заставка ведёт на главный экран (лендинг),
  НТВ через MSE 1080p (blob-source, 1920×1080, decoded frames растут, буфер ~30 с),
  ladder 720/480/1080 меняет реальное разрешение, уход в панель ставит эфир на паузу, возврат
  продолжает, тема `#c89bf0` при soot `#000000` и живом stylesheet, folders/branding/resolver
  API отвечают, blackout и animations переключаются, i18n ru/en/kk/zh (КАНАЛЫ→CHANNELS),
  0 исключений, quitApp `luna.close` закрывает приложение; лендинг снят скриншотом VBox.
  Интеграционная правка: `finishSplash()` раньше вёл прямо в плеер и лендинг на запуске не
  показывался — теперь ведёт в `openHome()` (тесты dom.smoke/app-integration обновлены).
  Проверенный пакет `dist/com.orbit.iptv_0.2.0_all.ipk` (493 576 байт, sha256 `9a0a2258…`)
  не тронут. Ограничения эмулятора (4K HEVC, CORS-парсинг мастера → прочерки в мете качества,
  native-video transform, измеренный span timewarp) остаются real-TV-only.
- **editors + custom HLS engine (post-integration)** — `js/app.js` learns the engine of custom
  channels: a `custom:` entry whose stream is `*.m3u8` gets `engine:'mse'` in `rawRoster()`.
  Without it a custom channel was played by the native element and died with
  `MEDIA_ERR_SRC_NOT_SUPPORTED (4)`: webOS 3.0 does not open an HLS master playlist from
  `<video src>`, while hls.js parses it itself. Custom-channel editor (`#custom-editor`) and
  channel name/icon editor (`#brand-editor`) were integrated by the lane into `index.html`,
  `css/style.css`, `js/app.js`, locales (61 keys × 4 languages), plus `tests/app-editors.test.js`.
  Lead re-ran on the frozen revision: app-editors 94/94, app-integration 77/77, dom.smoke
  447/447 PASS; lint gate (ESLint/JSHint/Ruff/Pylint) OK. New package
  `orbit-ipk-integration/com.orbit.iptv_0.2.0_all.ipk` (619 400 байт,
  sha256 `d4cea2877570477419dd49bac20dd99c2d2e63edaa02da64dbcf1516a8376bb6`);
  `tests/test_ipk.py` 26/26 PASS. Emulator E2E (extended, 39 checks) — RESULT: PASS, 0 исключений:
  добавление канала через настоящий редактор (`custom:3`), запись в `orbit.customchannels.v1`
  (153 байта), проигрывание через MSE (blob-source, 1280×720, decoded frames растут, err=null),
  удаление кнопкой строки (ростер 140→139, в хранилище пустой список), branding-редактор
  сохраняет имя и PNG-иконку и сбрасывает их, quitApp `luna.close` закрывает приложение.
  Драйвер E2E сделали детерминированным: перед сценарием он удаляет оставшиеся с прошлых
  прогонов custom-записи и жмёт удаление по id только что добавленного канала — прежние два
  FAIL были следствием дубликата `E2E Custom` из упавшего прогона, а не дефектом приложения
  (изолированная проверка: клик по строке удаляет канал за один кадр).
- **reliability: платформенный MEDIA_ERR_DECODE (эмулятор) и запас перезапусков** — соак 6.5 мин
  с обрывом NAT-линка показал: эфир переживает 12-секундную потерю сети без карточки и без
  действий пользователя, но каждые ~66 секунд медиаэлемент отдаёт `MEDIA_ERR_DECODE (3)`.
  Чистый hls.js 0.14.17 без кода приложения (свой `<video>`, дефолтный конфиг, тот же URL)
  падает так же ровно на ~65–66 секундах и замирает навсегда, при нуле ошибок hls.js — значит
  причина в медиабэкенде эмулятора, а не в приложении; приложение как раз и лечит сбой
  перезапуском пайплайна за 500 мс. Найдена дыра: счётчики попыток (`videoAttempts` и др.)
  обнулялись только по новому `play()`, поэтому восемь платформенных сбоев за ~9 минут
  выжигали бюджет и живой поток уходил в карточку «Сигнал потерян». Исправление в
  `js/mseplayer.js`: сессия, реально показавшая эфир дольше `VIDEO_HEALTHY_SECONDS = 30`,
  обнуляет все три счётчика попыток (слушатель `timeupdate` снимается вместе с `error`);
  ранние отказы порог не переходят, бюджет по-прежнему исчерпывается и уходит в резервы.
  Проверки: mseplayer 370/370 (+8: сброс после здорового показа, повторное исчерпание бюджета,
  снятие слушателя) и саботаж-тест PASS; линт-гейт OK; app-editors 94/94, app-integration 77/77,
  dom.smoke 447/447. Пакет пересобран: `orbit-ipk-integration/com.orbit.iptv_0.2.0_all.ipk`
  (619 830 байт, sha256 `38b0c95396da8012cbfab38686d4d5fcbbb13898936f84a8cde2b86536376636`),
  `test_ipk.py` 26/26; E2E 39/39 PASS на пересобранном пакете. Итоговый соак 11.8 минут:
  11 сбоев `MEDIA_ERR_DECODE` пережиты, 12 сессий, экран ни разу не ушёл в errorMode
  (badSamples 0), в конце эфир идёт (readyState 4, кадры растут); раньше в этой точке
  уже была бы карточка. Поведение реального ТВ с этим сбоем не проверено — эмулятор лишь
  подтверждает, что повторяющийся отказ декодера теперь не убивает канал.
- **reliability addendum: буфер ни при чём** — чистый hls.js с ужатыми потолками
  (`maxMaxBufferLength 30`, `maxBufferSize 30e6`, `liveBackBufferLength 20`; в SourceBuffer
  всего 38 c данных) падает с тем же `MEDIA_ERR_DECODE` ровно на 65-й секунде. Значит сбой
  декодера эмулятора привязан к длительности непрерывного показа, а не к размеру буфера или
  квоте MSE: уменьшать потолки бессмысленно и вредно для реального ТВ (там нужен запас
  ~2 минуты). Единственное лекарство — перезапуск пайплайна, который `js/mseplayer.js` и
  делает за 500 мс; запас попыток после правки не выжигается, пока эфир между сбоями живёт
  дольше 30 c.
- **network: только напрямую к CDN, без прокси** — 25 секунд эфира НТВ, снятые CDP `Network`:
  19 запросов, все на `cdn.ntv.ru` (12 × 200), мастер-плейлист — 200
  `application/vnd.apple.mpegurl`, сегменты — 200 `video/mp2t` по ~2.8 МБ; других хостов нет.
  В исходниках приложения нет настройки HTTP-прокси (единственные совпадения «proxy» — это
  параметр `hls_proxy_host` в самих URL каналов CDN, то есть параметр сервера, а не локальный
  прокси). Это и есть доказательство цели «НТВ играет домашней сетью без проксирования» на
  уровне приложения; реальный ТВ подтверждает оператор своим прогоном.
- **final acceptance на отгруженном пакете (38b0c953)** — 3.5 минуты эфира НТВ: два
  платформенных `MEDIA_ERR_DECODE` (~66 c) пережиты перезапуском (t продолжал расти после
  каждого), затем 12-секундный обрыв NAT-линка эмулятора — эфир сам вернулся, `errorMode`
  ни разу не включался (bad=0, recovered=true), кадры декодируются до конца прогона.
  Это последняя проверка на артефакте, который оператор ставит на реальный телевизор;
  дальнейшее подтверждение — прогон на ТВ (LG OLED55E6V, webOS 3.0 05.70.45).
- **real-TV fixes (2026-12-08)** — four fixes landed and tested this session: (a) landing
  localization — `js/landing.js` now takes `deps.t`/`OrbitI18n.t`, counts a string as
  translated only when it is non-empty and differs from the key, otherwise answers from its
  built-in Russian `FALLBACK_STRINGS`, and all four locales carry the 48 `landing.*` keys
  (per-language date templates, ru one/few/many, en/kk one/other, zh other); (b) the settings
  tray opened over «Главная» but OK/BACK/arrows fell through to the landing — the settings
  branch in `act`/`nav`/`goBack` now runs before the home branch, gated on
  `trayVisible('settings')`, and `focusAfterOverlay` restores the landing focus ring;
  (c) theme accent cloned into static CSS — `appendAccentClones()` copies every static rule
  containing #C89BF0 (hex or `rgb(200,155,240)`, alpha preserved) with the active accent into
  the generated `<style>`, so bottom icons and folder/channel chrome follow the chosen accent;
  (d) player spinner — `waiting`/`stalled` arm it with a 600 ms delay and any `timeupdate`
  proves liveness and clears it, so it cannot hang forever after an internal hls.js restart.
  Suites green: landing 293, theme 575, i18n 203, app-integration 93 (+11 mutants), dom.smoke
  447 (+22 mutants), lint gate OK, IPK 624,552 B, test_ipk 26.
- **on-TV acceptance of the four fixes (2026-12-08)** — LG OLED55E6V, webOS 3.0 05.70.45,
  build 629,194 B installed through the Dev Manager root SSH session with
  `luna://com.webos.appInstallService/dev/install`; package files on the TV are byte-identical
  to the host tree (app.js 227,247 B, en.js 11,155 B, `folders.cat` ×9). Live CDP checks:
  landing renders English (`HOME Search Guide Settings … Folders All channels … Other`), and
  `setLocale` en→kk→en repaints the quick row in place; the settings tray over «Главная»
  opens by OK on Settings, DOWN moves the selection (OLED care → Language), OK on Language
  cycles the locale; the focused bottom control ring follows the accent live (#f00001 →
  #00a0ff → #f00001); NTV plays 1920×1080 over MSE with no proxy — currentTime 26.7 → 37.3 s
  across 10 s of polling, readyState 4, ≈17 s buffered, and the spinner (`#spinner.is-on`)
  is cleared on the first `timeupdate`.
- **cold-boot rerun (2026-12-09)** — after an overnight power-off the app was relaunched on
  the TV: locale `en` and accent `#f00001` persisted, landing fully English with localized
  folder names; NTV cold-started to readyState 4 in ≈8 s and held 26+ min of continuous
  playback (currentTime 60 → 1580 s, readyState 4 at every poll, spinner never shown,
  buffer 10–18 s, zero errors). Resource Timing on the TV itself recorded 150 HLS requests,
  all to `cdn.ntv.ru` — no local proxy host appears in the page's network tree.
- **ux-channels category folders (2026-12-08)** — channels are folderized by category by
  default. `js/folders.js` adds read-only virtual folders `cat:<key>` (trimmed,
  case-insensitive, unknown key → empty like any bad folder id): a spec with `category`,
  filtered `sortedChannels`/`groupedChannels`, and `categoryFolders()` — non-empty buckets
  in taxonomy order with live, id-deduplicated counts. The channel panel's default «Все»
  view renders category tiles (`.card.is-folder`, `data-folder`, name + count, same 300×360
  ticket so carousel math is untouched); OK opens the category, BACK returns to the folder
  layer with the ring on the tile just exited, and the landing «Папки» row lists categories
  after the smart folders and before custom ones. Category folders map to the existing
  `folder:<category>` theme scope, so per-folder accents keep working. Evidence: folders
  287 checks / 38 mutants, app-integration 125 / 19, dom.smoke 470 / 24, landing 293,
  lint gate OK. On-TV pass on the same build: the panel opens on 9 English category tiles
  (`data-folder` cat:news…cat:other), OK opens a category (34 news cards), and BACK returns
  to the folder layer with the ring on the exited tile — verified on cat:other at position 8.
