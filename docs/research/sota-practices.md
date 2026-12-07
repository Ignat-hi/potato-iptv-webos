# SOTA practices for the Orbit/Potato IPTV app (webOS 3.0, Chromium 38)

Research note for plans 9–22 in `docs/ROADMAP.md`. Web research plus local repo evidence; no app
code was changed, nothing was run on the TV. Every non-obvious claim is tagged with a numbered
source in §10. Where a recommendation is engineering judgement rather than a sourced fact, it is
marked **[judgement]**; where the answer depends on the real device or firmware, it is marked
**[unverified]**.

Scope of the nine requested topics, in order: 10-foot TV UI, theming without CSS custom
properties, HLS timeshift/prefetch, resolver/failover UX, OLED logo protection, PIP + audio
ducking, quality metadata, localization/CJK, animation performance.

---

## 0. TL;DR — verdict per topic and the exact plan it feeds

| # | Topic | Short verdict | Feeds |
|---|-------|---------------|-------|
| 1 | 10-foot UI | Keep the ticket/rail model; enforce a safe zone, one focus style, low density, Now/Next as the EPG escape hatch | plans 10, 11, 12; `css/style.css`, `js/app.js`, `js/guide.js` |
| 2 | Theming w/o CSS vars | Generate one `<style>` rule-set per theme commit; never per-frame. Per-scope colours as generated selector blocks with source-order precedence; validate contrast | plan 9; new `js/theme.js`, `css/style.css` |
| 3 | HLS timeshift/prefetch | Buffer caps are correct in shape; add an explicit live back-buffer bound and a combined memory budget; 4 prefetch connections fit Chromium's 6-per-host limit only if the hls.js loader is included in the count | plans 6, 7; `js/mseplayer.js`, `js/prefetch.js` |
| 4 | Resolver/failover | 2–3 candidates per channel; status vocabulary `unknown/checking/healthy/degraded/dead`; fail over on TTFB/rebuffer thresholds; cap switches per minute; pin overrides order, not health | plan 18; new `js/resolver.js`, `js/playlist.js` |
| 5 | OLED logo protection | LG itself dims logos/shifts pixels rather than hiding them; solid-black rectangles are the strongest but most intrusive option — keep them per-channel opt-in with tight geometry | plan 13; `js/oled.js`, new blackout editor |
| 6 | PIP + ducking | System PiP on TV is restricted to non-media uses (Android TV) and has no documented webOS 3.0 API; use the in-app transformed mini-player. Ducking to 50% is a product choice, not a platform constant | plan 17; `js/app.js`, `js/mseplayer.js` |
| 7 | Quality metadata | Master playlist gives peak/average bitrate, RESOLUTION and CODECS but not a separate audio bitrate for muxed TS; show what exists and omit invented numbers | plan 19; `js/hlsprobe.js`, `js/app.js` |
| 8 | Localization/CJK | Read `localeInfo` from settingsservice; rely on core `Intl` only; `Intl.PluralRules`/`DisplayNames` do not exist; do not bundle a CJK family — system font stack + test, subset fallback only | plan 20; new `js/i18n.js` |
| 9 | Animation perf | Composite-only (`transform`/`opacity`); `will-change` exists but use sparingly; `prefers-reduced-motion` does not exist in Chromium 38 — keep the app-level «Анимации» switch | plan 14; `js/anim.js`/`app.js`, `css/style.css` |

---

## 1. 10-foot TV UI patterns

### 1.1 Findings

**Distance and density.** The canonical figure across platform vendors is ~3 m / 10 ft, lean-back
viewing, low information density, and a D-pad as the primary input [S1][S2][S4]. Fire TV's
guidance is explicit: limit the number of elements, keep them large and far apart, minimise text,
and put the most important content first [S1]. Samsung adds that complex or diagonal focus layouts
confuse users and that a grid is the best structure for four-way navigation [S4].

**Focus must be unmistakable and consistent.** Fire TV: every actionable element must be reachable
by D-pad, focus must be obvious at a glance, and Select must produce a distinct selected state
[S1]. Samsung: feedback must be instant and distinct at distance, and focus styling must be
consistent within the app [S4]. Android TV: "TV UI must provide instant and distinct feedback when
buttons are pressed" [S2].

**Typography.** Fire TV recommends at least 14sp body text, which it maps to ~19 px at 720p and
~28 px at 1080p, short line lengths, more line spacing than desktop, and light text on a dark
background [S1]. Android TV's current guidance is a role-based type scale (display/headline/title/
body/label), large counters, no decorative fonts, and legibility "at a glance" [S3]. The app's
channel and display type is safely above those floors (26–42 px channel/programme, 26–88 px
display; `docs/DESIGN.md` §4); its 24 px metadata and 16 px technical line are at or below the
floor — see 1.2.

**Colour on TV.** Fire TV warns that TV panels are more saturated and brighter than desktop
monitors and recommends less saturated colours, with cool colours working better than warm ones
[S1]. This is a generic LCD-era warning; on an OLED in a dark room the app's warm bone-on-black
system is defensible, but it is a deliberate deviation worth keeping in mind when tuning presets
(**[judgement]**, not a contradiction).

**EPG density.** Roku's TimeGrid implements the standard EPG model: channels as horizontal rows,
programme cells sized by duration, a channel column on the left, a Now/Next alternative view, a
visible time span (`duration`, default 9,000 s = 2.5 h), and a scrollable range of up to 7 days
[S5]. The important pattern is not the exact numbers but the two-mode design: a dense time grid
for planning and a low-density Now/Next list for quick decisions [S5].

**Landing/home pattern.** Fire TV's home is a left global-nav rail plus horizontal content rows;
entering a row opens a 1D list with mini-details and wrapping focus [S1]. This matches the planned
landing page (continue-watching, favourites row, folder tiles, top channels) more closely than a
grid of app icons.

### 1.2 Do / Don't

Do:
- Keep one focus visual language across player, rail, guide, landing (the app already uses the
  `sprout` fill — `docs/DESIGN.md` §6). Consistency is a platform-level requirement [S1][S4].
- Keep the outer 5% of every edge free of text and focus (Fire TV safe zone) [S1]. In a 1920×1080
  box that is 96 px; the current 88 px rail margin is inside it — verify the guide's channel column
  and the landing hero do not put text in the outer 5%.
- Provide a Now/Next view alongside the time grid [S5]; the guide already has the data
  (`js/epg.js`, `js/epglive.js`) and the TV programme panel can be that mode.
- Keep sentence-length body text at ≥28 px and primary channel names at ≥28–34 px at 1080p: Fire
  TV's 1080p floor is ~28 px for body text [S1], and Android TV's rule is legibility at a glance
  [S3]. The current 24 px metadata and 16 px technical line are below that floor — acceptable only
  for non-essential text, but worth raising if space allows.
- Use dark ground + light ink; the app's bone-cream on black is directionally correct [S1].

Don't:
- Don't add more than one new focus treatment (ring + fill + scale + glow). One fill plus the
  printed offset is already at the limit of what reads at 3 m [S1][S4].
- Don't show a 6-hour EPG without truncation rules; Roku's default visible span is 2.5 h and its
  cells ellipsize [S5]. At the app's 92 px per 30 min, 6 h is ~1,104 px before the channel column —
  workable, but titles must clamp to 1–2 lines and the focused cell must scroll into view.
- Don't put essential text in the outer 5% or rely on thin fonts (Fire TV: avoid light weights;
  Android TV: avoid decorative/thin faces) [S1][S3].

### 1.3 Apply here

- **Plan 11 (landing)**: model it on the Fire TV home — a left/upper focus zone for quick actions,
  horizontal rows for continue-watching/favourites/top channels, one hero with now/next. Keep row
  titles short and the number of visible rows ≤4 at 1080p [S1][S5].
- **Plan 10 (folders/sorting)**: folder tiles are a 1D row, not a dense grid; category grouping is
  a sort, not a second navigation dimension [S4].
- **`js/guide.js` / `css/guide.css`**: keep the current 84 px row / 92 px step geometry; add a
  Now/Next mode as a view switch rather than shrinking the grid further [S5].
- **`css/style.css`**: audit the 5% safe zone on the guide header, landing hero and error card.

### 1.4 Conflicts / uncertainty

- The design uses warm colours; Fire TV recommends cool/desaturated colours for TV [S1]. This is a
  conscious brand decision (`docs/DESIGN.md` §2), not a bug; do not "fix" it, but validate contrast
  and glare on the real panel.
- No source gives an exact "6-hour EPG is too wide" rule. The 2.5 h figure is Roku's default
  visible span, not a hard limit [S5] — **[judgement]** that 6 h needs truncation and a Now/Next
  mode rather than removal.

---

## 2. Theming on a legacy engine without CSS custom properties

### 2.1 Findings

**CSS custom properties are unavailable.** Chrome shipped them disabled-by-default in 48 and
enabled in 49 [S6]. Chromium 38 (the TV engine) predates both, so any `var(--x)` plan is dead on
arrival. This is already stated in `docs/DESIGN.md` §8 and the `css/style.css` header.

**Runtime stylesheets are the supported mechanism.** `CSSStyleSheet.insertRule(rule, index)` inserts
a rule into the sheet's `cssRules`; the documented pattern is to append a `<style>` element, take
`styleEl.sheet`, and insert rules [S7]. Assigning `styleEl.textContent` and re-parsing is the other
supported route. Both exist in Chromium 38 (CSSOM is ancient).

**Per-scope overrides are a cascade/specificity problem.** Specificity is compared per origin and
layer; with equal specificity, source order decides [S8]. Without cascade layers (Chrome 99), the
only portable precedence tools are selector specificity and rule order.

**Contrast is a hard floor, not taste.** WCAG 1.4.3: 4.5:1 for normal text, 3:1 for large text
(≥24 px, or ≥18.66 px bold) [S9]. WCAG 1.4.11: UI component boundaries and state indicators,
including the focus indicator, need 3:1 against adjacent colours [S10]. The app's current token
pairs clear these by a wide margin (`docs/DESIGN.md` §3), but a free colour wheel can produce
combinations that do not.

**OLED ground stays black.** LG's retention guidance treats static bright elements, high brightness
and long static screens as the risk factors [S18][S19]. Pure #000 is off pixels on OLED; the app's
locked black ground is the right anchor ([S19] plus the existing `docs/OLED.md` reasoning).

### 2.2 Recommended engine shape (for `js/theme.js`)

1. **One generated sheet, one commit.** Keep a single `<style id="orbit-theme">`. Build the full
   rule text from the resolved token map and assign `textContent` once when the user confirms a
   theme. During colour-wheel dragging, preview on the focused swatch/preview card via inline
   `style.backgroundColor`, not by rewriting the sheet on every input event. Rewriting thousands of
   rules per frame forces document-wide style recalculation; the wheel is on a weak SoC
   **[judgement]**.
2. **Resolve scopes to concrete selectors, not variables.** Example rule families:
   - base: `.theme-ink { color:#F2E5CC }` (or rules keyed by a body class);
   - preset: `body.theme-<id> .surface { background:#171009 }`;
   - folder: `.folder-<id> .accent { background:#… }`;
   - channel: `.ch-<id> .accent { background:#… }`.
   Because folder and channel selectors have equal specificity, put channel rules **after** folder
   rules; document "later wins" as the precedence contract. Focus/live state rules
   (`.is-current`, `:focus`) must come last or carry higher specificity so a channel colour can
   never hide the focus state [S8][S10].
3. **Only emit overrides that exist.** Most channels/folders have no custom colours. Generate base
   rules plus one block per override; never 200 empty selector blocks **[judgement]**.
4. **Validate at edit time.** Convert hex → relative luminance and enforce: text on its surface
   ≥4.5:1 (≥3:1 for ≥24 px), focus fill vs ground ≥3:1, focus text vs focus fill ≥4.5:1 [S9][S10].
   The design's existing pairs are ~5.4–15:1; reject/warn below the floor rather than silently
   shipping unreadable presets.
5. **Persist a versioned token map**, not CSS. Export/import is JSON; the engine regenerates CSS on
   load. This keeps presets portable across firmware without storing generated selectors.
6. **Keep the ground locked** to `#000000` as planned; also warn when a custom surface is both
   large and near-white (OLED retention risk) [S18][S19].

### 2.3 Do / Don't

Do:
- Use one `<style>` element and `sheet.insertRule`/`textContent` for committed themes [S7].
- Express per-channel/folder overrides as generated class rules with documented source order [S8].
- Compute contrast in JS before saving; show the ratio next to the wheel **[judgement]** grounded
  in [S9][S10].
- Keep `#000000` ground and `sprout` focus semantics; a channel accent must never become the focus
  colour.

Don't:
- Don't use `var()`, `@layer`, `:is()`, `:where()` or `color-mix()` — none exist in Chromium 38
  [S6] (the rest are later features; CSS vars alone settle the architecture).
- Don't inject a new `<style>` per channel or per render: stylesheet count and recalc cost grow
  **[judgement]**.
- Don't allow a preset that drops body text below 4.5:1 or the focus indicator below 3:1 [S9][S10].
- Don't animate the theme rewrite (fade the preview, not thousands of rules).

### 2.4 Apply here

- **Plan 9 / new `js/theme.js`**: implement §2.2; the token set is the nine named roles from plan 9,
  with the ground locked.
- **`css/style.css`**: replace literal token repetition where practical with generated rules at
  runtime, but keep a static fallback block so the app renders before JS runs.
- **Plan 13 / blackout**: the overlay colour is always `#000`, never a theme token — burn-in
  protection must not follow a custom palette.

### 2.5 Conflicts / uncertainty

- The plan says "full color wheel to edit each token independently". That is compatible with the
  engine above, but **contrast validation must be part of the editor**, otherwise the feature can
  produce an inaccessible UI. No source mandates a specific UI for enforcement; the thresholds are
  from [S9][S10], the enforcement is **[judgement]**.
- Per-folder/per-channel precedence is not standardised anywhere; the "channel after folder, state
  last" rule is a local contract. Document it in the module header.

---

## 3. HLS: timeshift, buffer sizing, multi-connection prefetch

### 3.1 Findings

**The live window is controlled by the server, not the player.** RFC 8216 §6.2.2: a live server may
remove segments; it must keep at least three target durations in the playlist; clients must not
assume segments remain available, and should assume each segment disappears about one playlist
duration after load [S12]. §6.3.3 says a client joining live should not start less than three
target durations from the end [S12]. Therefore "pause live and seek back 2 minutes" only works
inside the window the origin publishes. If the origin keeps 60 s, a 120 s buffer cannot be filled.
Apple's older HLS guide frames live sessions the same way — a sliding window with a limited seek
range (or a growing EVENT list) — and notes that alternates should share identical audio for smooth
switching [S14].

**hls.js 0.14 buffer knobs.** In the bundled 0.14.17 API [S11]:
- `maxBufferLength` (default 30 s) — minimum guaranteed buffer the loader tries to reach;
- `maxMaxBufferLength` (default 600 s) — hard seconds cap;
- `maxBufferSize` (default 60 MB) — byte cap; no fragment is loaded when the buffer is bigger;
- `liveSyncDurationCount` (default 3 target durations) — start distance from live edge;
- `liveMaxLatencyDurationCount` (default Infinity) — seek-back-to-sync threshold;
- `liveBackBufferLength` (default Infinity) — how much already-played live buffer is kept; Infinity
  means no restriction;
- `startFragPrefetch` (default false), `enableWorker` (default true), `fragLoadingTimeOut` (20 s),
  `fragLoadingMaxRetry` (6).
The app currently sets `maxMaxBufferLength: 120`, `maxBufferSize: 80e6`, `enableWorker: false`
(`js/mseplayer.js:116-141`), with a 40 s / 40 MB fallback on memory errors
(`js/mseplayer.js:535-547`). That is within the documented semantics, but note `maxBufferSize` is
the byte ceiling for **media buffered in MSE**, not total app memory; the 24 MB prefetch cache
(`js/prefetch.js`) sits on top.

**Custom loaders exist in 0.14.** The 0.14.17 API documents `loader`, `fLoader`, `pLoader`; each is
a constructor with `load(context, config, callbacks)`, `abort()` and `destroy()`, and `fLoader` /
`pLoader` override `loader` [S11]. The local bundle contains `fLoader`/`pLoader` and constructs
`a.fLoader ? new n(a) : new s(a)` (grep of `js/vendor/hls.min.js`), and `js/mseplayer.js:479`
already installs a custom fragment loader. This confirms the roadmap §7 extension point without
depending on v1.x API docs. (The current v1.x Loader interface is `load(context, config,
callbacks)` with `stats`, `context`, `getCacheAge` [S32]; the shape is compatible, but code must
target 0.14's constructor convention.)

**The browser's own connection ceiling is 6 per host.** Chromium's socket pool defaults to 6
normal sockets per host/group, explicitly to avoid router problems; WebSockets get 255 [S13]. A
4-connection prefetch therefore consumes two-thirds of the per-host budget before hls.js issues its
own fragment or playlist request. The app's `take(url)` aborts an in-flight prefetch when hls.js
asks for the same URL, which avoids duplicate downloads (`js/prefetch.js:176-203`), but the total
in-flight count can still reach 4 + hls.js's own requests and queue behind the 6-socket cap.

**Parallel fetching works best across independent segments, not chunks of one segment.** Apple's
HLS guidance describes prefetching segments ahead of playback to absorb throughput variation
[S12 §6.3.3] and hls.js retries/timeouts are per fragment [S11]. "jdownloader-style" chunking of a
single file relies on HTTP Range; HLS segments are already small (2–10 s), so splitting one segment
adds request overhead for little gain **[judgement]**. The useful parallelism is N whole segments
ahead, which is what `js/prefetch.js` does.

**Do not run the prefetch at max when the buffer is already full.** hls.js stops requesting when
`maxBufferSize`/`maxMaxBufferLength` is reached; prefetching further ahead duplicates the same
media in JS memory. The app caps the prefetch cache at 24 MB and ahead-window at 180 s
(`js/mseplayer.js:124-131`) — that ahead-window is larger than the 120 s buffer, so part of the
cache can never be consumed before eviction **[judgement]**; align it with the timewarp span.

### 3.2 Do / Don't

Do:
- Set `liveBackBufferLength` explicitly (e.g. 120 s) for the 2-minute timewarp instead of leaving
  the default Infinity [S11]. This bounds memory after pause/rewind.
- Budget memory as a sum: MSE buffer (80 MB cap) + prefetch cache (24 MB) + JS heap. On a 2016 SoC,
  keep the degraded mode's 40 MB + prefetch off as the safety floor (already implemented).
- Keep the 4-connection cap; make it a **global** cap across prefetch + hls.js if possible
  (pause prefetch while hls.js is loading a fragment), because the browser caps at 6 per host
  [S13].
- Prefetch only segments inside the playlist window and inside the timewarp span; stop when the MSE
  buffer is above the low-water mark.
- Keep `take(url)` abort-on-demand semantics; it is the correct dedupe strategy.
- Measure with a host-side checker: N connections in flight, time-to-first-buffer vs one
  connection, and memory (`performance.memory` is non-standard; use `buffer().span` + stats)
  **[judgement]**.

Don't:
- Don't promise pause-live beyond the origin's playlist window [S12]; surface the actual span from
  `buffer()` (`js/mseplayer.js:956-991`) and disable "seek back" outside it.
- Don't set `maxBufferLength` = `maxMaxBufferLength` = 120 and assume 120 s is guaranteed; the
  guarantee is `maxBufferLength`, capped by bytes and by `maxMaxBufferLength` [S11].
- Don't implement byte-range chunking of individual segments unless the server advertises
  `Accept-Ranges` and the segment is large; measure first **[judgement]**.
- Don't raise the prefetch cache to "use the RAM"; duplicate media in MSE + JS cache is the main
  memory risk on this device.

### 3.3 Apply here

- **Plan 6 / `js/mseplayer.js`**: add `liveBackBufferLength: 120`; keep the 40 s/40 MB degrade; make
  the timewarp UI read `buffer().span` and the origin window; document that the 2-minute target is
  best-effort and origin-dependent.
- **Plan 7 / `js/prefetch.js` + `js/mseplayer.js`**: keep `maxParallel: 4`, but integrate a shared
  in-flight counter with the fragment loader; align `PREFETCH_AHEAD_SECONDS` (180) with the timewarp
  span (120) or explain why 180 is deliberate.
- **`js/hlsprobe.js`**: no change needed for this topic; it already parses playlists without
  hls.js.

### 3.4 Conflicts / uncertainty

- Roadmap §7 says "up to 4 threads". Four XHRs to the same host plus hls.js can hit the 6-socket
  cap [S13]; four is safe only if prefetch yields to playback. Treat "4" as a ceiling, not a
  target.
- Whether the E6V's Chromium build honours the same 6-per-host constant is **[unverified]**; the
  source is current Chromium, and the constant is old and stable, but the TV's network stack is
  LG's fork. The measurement in the plan's acceptance criteria settles it.

---

## 4. Resolver, candidates and failover UX

### 4.1 Findings

**Multi-source at the player is the last line of defence.** A practical IPTV failover guide
recommends 2–3 alternative URIs per content (primary CDN, secondary CDN, origin), a background
health pretest of the next source, a TTFB-based switch after 3–8 s (shorter for low-latency live),
and a cap of 3–5 switches per minute with exponential backoff to prevent flapping [S16]. It also
notes that a seamless switch requires the same codec, resolution and GOP structure; otherwise the
viewer sees a restart [S16].

**Continuity matters more than "the URL answers 200".** An HLS-origin failover runbook stresses
that a backup can return 200 and still be unusable: it must have a current media playlist, matching
target duration, discontinuity sequence, codec strings and audio rendition groups, and the segment
named in the playlist must be retrievable [S17]. It recommends a health check that fetches the
master playlist, a media playlist and at least one recent segment, and a rule such as "switch after
two failed media-playlist checks across two regions, unless the backup is more than three target
durations behind" [S17]. Tokens/clock drift and CDN cache TTLs are common causes of partial
outages [S17].

**HLS itself has no standard client-side "backup stream" tag.** The RFC defines variant streams for
adaptation, not failover; a backup URI list is a player/application construct [S12][S16].

**The app already has a resolver-shaped seam.** `resolveUrl()` falls back through
`playlist.resolveStream(ch, quality)` and returns `{url, quality, fellTo}` (`js/app.js:894-914`);
the quality menu already marks unavailable qualities via `qualityOffered()` (`js/app.js:841-844`).
Plan 18's `js/resolver.js` should replace the fallback ladder behind this seam, not fork it.

### 4.2 Proposed status vocabulary (plan 18)

Per candidate, persist and display:

| Field | Meaning | Source for threshold |
|---|---|---|
| `state` | `unknown` → `checking` → `healthy` / `degraded` / `dead` | [S16][S17] |
| `lastChecked` | epoch ms of last probe | [S17] |
| `ttfbMs` | time to first byte of manifest/segment | [S16] (3–8 s switch window) |
| `httpStatus` | last status (200/206 expected) | [S16][S17] |
| `lastError` | short code + human string | [S17] |
| `failCount` | consecutive failures; resets on success | [S16] (backoff) |
| `lastGoodAt` | last time this candidate actually played | [S17] |
| `pinned` | user preference; order override, not a health claim | **[judgement]** |

Rules:
- Validate a candidate with `#EXTM3U` + HTTP 2xx + TTFB within the budget + one segment 2xx; a
  manifest that parses but whose first segment 404s is `degraded`, not `healthy` [S17].
- When switching mid-playback, compare media sequence/segment identity, target duration, codec
  strings and audio group with the current source; if they differ, expect a visible restart and say
  so in the UI rather than pretending it is seamless [S17].
- Max 3–5 automatic switches per minute per channel, then back off and offer a manual retry [S16].
- Pinning sets the first candidate but must not suppress health checks; if a pinned source is
  `dead`, show it and let the user reset, or fall back automatically with a visible notice
  **[judgement]**.
- Custom channels enter the same model as virtual channels: URL normalisation, dedupe, status,
  pin/reset.

### 4.3 Do / Don't

Do:
- Keep 2–3 candidates; more adds complexity without a real gain for this roster [S16].
- Pretest the next candidate in the background while the current one plays [S16].
- Persist the last good candidate and its timestamp; use it as the preferred start next time [S17].
- Show status honestly ("проверка", "нет ответа", "работает", "слабая сеть") and the last-checked
  time; users can then reason about a dead channel instead of seeing a spinner.
- Dedupe by normalised URL and channel identity before probing, to avoid hammering the same origin
  under two names **[judgement]**.

Don't:
- Don't fail over on a single dropped segment; require consecutive failures or a TTFB/rebuffer
  threshold [S16].
- Don't switch to a source with a different codec/engine and label it seamless; HEVC/MP2 must stay
  on the native pipeline (`docs/research/hw-decode-mp2-h264-hevc.md`), so a fallback can change the
  engine, which means a real restart.
- Don't retry forever in a tight loop; cap switches/minute and back off [S16].
- Don't treat "manifest loaded" as "stream healthy"; probe a segment [S17].

### 4.4 Apply here

- **Plan 18 / new `js/resolver.js`**: implement the table above; expose `next(channel)`,
  `status(channel)`, `pin(channel, candidateId)`, `reset(channel)`; wire `onMediaFail` to it
  (`js/app.js` error path).
- **`js/playlist.js`**: keep `resolveStream` as the single quality/fallback seam; resolver owns
  candidate order and health, playlist owns quality selection.
- **`js/channels.js` / `channels-import`**: emit `candidates: [{url, source, priority}]` per channel
  and reuse the existing `engine` field for routing.
- **UI**: a status row per candidate in the stream-info panel; do not put raw errors on the player
  banner.

### 4.5 Conflicts / uncertainty

- The 3–8 s TTFB switch window comes from an IPTV vendor blog [S16], not a formal standard. It
  matches the RFC's "prefetch to absorb variation" intent [S12] but is a tuning starting point, not
  a law. Measure on the emulator/TV.
- Automatic failover conflicts with "no invented stream URLs": the resolver must only reorder
  verified candidates, never synthesise a backup.
- Pinning semantics are a product decision; no source prescribes whether a pinned dead source
  should block auto-fallback. Recommend: pin wins until it fails N times, then auto-fallback with a
  visible toast, and keep the pin for the next session.

---

## 5. OLED logo/burn-in protection

### 5.1 Findings

**LG's own mechanisms are dimming and shifting, not hiding.** LG lists Screen Shift (moves pixels of
the static area), Logo Luminance Adjustment (detects on-screen logos and reduces luminance in the
affected areas), Temporal Peak Luminance Control (detects stationary high-risk images and adjusts
pixel luminance), and Pixel Refresher (periodic compensation) [S19]. LG's US support page says
"Adjust Logo Brightness" detects static logos and reduces their brightness, with High/Low/Off
[S18]. The causes it names are exactly live TV's risks: channel logos, paused games, static menus,
high brightness for long periods [S18][S19].

**A solid black rectangle is the strongest measure because black pixels are off.** The app's
planned overlay is mechanically the most effective protection: it removes emission entirely in the
logo area, whereas LG's logo dimming still drives those pixels at reduced luminance [S19]. The cost
is that it hides picture content and is visible as a "hole" on bright scenes; LG chose dimming
precisely because it is less intrusive [S19][S20].

**Rectangles must be tight and per-channel.** Burn-in risk is local to the static element; a
too-large overlay hides more content than needed, and a misplaced one protects nothing
**[judgement]** grounded in the local nature of Logo Luminance Adjustment [S19]. A per-channel
rectangle list in normalised coordinates, clamped to the video box, is the right model (plan 13).

**The existing OLED care is already aligned.** `js/oled.js` implements a 2 px / 8-position shift
every 2 minutes, auto-dim at 90 s (28%) and 5 min (55%), and screen-off at 20 min, disabled during
video playback (`js/oled.js:42-50`). LG's own features are the reference for this behaviour [S19].

### 5.2 Do / Don't

Do:
- Keep pixel shift + auto-dim + screen-off; they cover static UI, which rectangles cannot [S19].
- Make blackout per-channel and opt-in, with an editor that shows handles only while editing and
  hides them in playback; clamp rectangles to the video box (plan 13).
- Provide corner presets (top-left/top-right/bottom-left/bottom-right) sized as a fraction of the
  frame, then let the user resize; most broadcast logos live in a corner [judgement].
- Keep the overlay pure `#000000` and never alpha-blended; any transparency still emits [S19].
- Hide the overlay when the channel is not playing or when the user opens an overlay menu, so it
  does not cover UI or subtitles.

Don't:
- Don't apply a global full-width black bar "just in case"; it hides content and is worse than LG's
  local dimming [S19].
- Don't blur or feather the rectangle edge; blur still emits and looks like a smudge
  (plan 13 explicitly forbids it).
- Don't put the blackout above toasts, dialogs or the error card; z-order must be video < blackout <
  UI overlays.
- Don't rely on the TV's own Logo Luminance setting being present on the 2016 E6V
  **[unverified]** — the app-side feature is the portable one.

### 5.3 Apply here

- **Plan 13**: rectangle model + editor as planned; add corner presets, a minimum size, and a
  "preview on current channel" toggle.
- **`js/oled.js`**: no change to shift/dim; blackout is a separate layer between video and UI, not
  part of the OLED dim layer.
- **Persistence**: store `{channelId: [{x,y,w,h}]}` in normalised 0..1 coordinates; version the
  schema.

### 5.4 Conflicts / uncertainty

- Plan 13's "solid black only, no translucency" is correct for protection but maximally intrusive.
  This note does not contradict the plan; it flags the UX trade-off and recommends opt-in +
  tight geometry.
- Whether the E6V firmware exposes Logo Luminance Adjustment is **[unverified]**; do not depend on
  it in docs or tests.
- No fetched source studies rectangle overlays specifically; the recommendation is derived from
  LG's local-dimming mechanism plus the physics of off pixels [S19].

---

## 6. PIP mini-player and audio ducking

### 6.1 Findings

**System PiP on TV is not a media feature.** Android TV's multitasking documentation is explicit:
PiP exists on TV from Android 14, but allowed usage categories are `communication`, `smartHome`,
`health`, `ticker`; "any playback of media content" is **not allowed** in PiP mode on TV [S21].
Entering PiP also requires an explicit user action [S21]. On webOS 3.0 there is no documented PiP
API in LG's web app references (the settings/media APIs are Luna services, not window management)
**[unverified absence]**.

**So the correct pattern is the in-app mini-player**, exactly as plan 17 describes: transform the
existing `#video-wrap` into a corner, never create a second stream. A second `<video>` would double
decode/network and break the "one live channel" model.

**Ducking is a platform-recognised behaviour, but the ratio is app-defined.** Android's audio focus
model says an app that loses focus should pause or duck (reduce volume) so the new audio is heard
[S22]. Automatic ducking was introduced in Android 8: when another app requests
`AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK`, the system lowers the playing app's volume and restores it
when focus is abandoned; the app is not notified and does not choose the factor [S22]. The HTML
media API exposes `volume` as 0..1, so `base × 0.5` is implementable and restorable exactly [S33].

**Mini-player compositing.** Scaling/translating an existing video element is a transform, i.e.
compositor work, whereas changing `width`/`height`/`top`/`left` triggers layout [S31]. Use
`transform: translate(...) scale(...)`; pair with `will-change: transform` only while the
mini-player is active (available since Chrome 36 [S31]).

### 6.2 Do / Don't

Do:
- Keep one `<video>`; move it with `transform` and keep playback running; restore the previous
  geometry on return (plan 17).
- Duck to `volume = base × 0.5` respecting `muted`; remember the pre-duck value and restore it
  exactly; if the user changes volume while ducked, re-derive the base so the change is not lost
  **[judgement]**.
- Pause playback when the app loses visibility/backgrounds, not just when the mini-player is
  hidden.
- Give the mini-player a dismiss/close action and a clear "return to full screen" affordance; keep
  the channel number/name on it.
- Test audio against the TV speaker output, not only the emulator; HDMI/ARC volume is outside the
  app's control **[judgement]**.

Don't:
- Don't call a system PiP API or assume one exists on webOS 3.0; media PiP is disallowed on Android
  TV and undocumented here [S21].
- Don't animate `width`/`height`/`top`/`left` for the shrink; use transform [S31].
- Don't stop decoding the live stream to save CPU unless the mini-player is closed; a stopped
  stream cannot be "restored" instantly without a new join.
- Don't duck by muting; 50% is audible and preserves programme continuity [S22][S33].

### 6.3 Apply here

- **Plan 17 / `js/app.js` + `js/mseplayer.js`**: `leaveBehavior: 'pip'` transforms `#video-wrap`;
  `volume = base * 0.5`; restore on return; keep the existing pause-on-menu default.
- **`css/style.css`**: mini-player corner geometry and a compositor-only transition; no layout
  animation.
- **`js/platform.js`**: if a future firmware exposes PiP, do not switch to it for media on TV per
  [S21]; keep the in-app path as the portable implementation.

### 6.4 Conflicts / uncertainty

- Plan 17 uses the word "PIP"; on this platform it must mean the in-app mini-player, not OS PiP.
  This is a naming/expectation conflict worth fixing in the UI copy.
- The exact −50% is not a platform standard; Android's system ducking chooses its own factor [S22].
  −50% is a reasonable product default, not a "SOTA constant".
- webOS 3.0 PiP absence is **[unverified]** (no API found in LG references); the in-app approach is
  correct regardless.

---

## 7. Quality menu with video + audio codec/bitrate

### 7.1 Findings

**What the master playlist actually publishes (RFC 8216 §4.3.4.2):**
- `BANDWIDTH` — required; peak segment bit rate of the variant (largest sum of peak segment bit
  rates across renditions) [S12].
- `AVERAGE-BANDWIDTH` — optional; average segment bit rate [S12].
- `CODECS` — should be present; comma-separated RFC 6381 formats present in the variant, e.g.
  `"mp4a.40.2,avc1.4d401e"` [S12]. Codec strings identify video and audio, not bitrates.
- `RESOLUTION` — optional but recommended for video [S12].
- `FRAME-RATE` — optional, recommended; `HDCP-LEVEL`, `AUDIO`, `VIDEO`, `SUBTITLES`,
  `CLOSED-CAPTIONS` group references [S12].
- `EXT-X-MEDIA` audio renditions carry `GROUP-ID`, `NAME`, `LANGUAGE`, `DEFAULT`, `AUTOSELECT`,
  `CHANNELS`, but **no BANDWIDTH** [S12].
RFC 8216 requires a variant's `CODECS` to list every format present in its rendition group [S12],
and Apple's authoring spec recommends `avc1`/`hvc1` parameter-set naming [S15].

**Consequence for plan 19:** a muxed HLS variant (video+audio in the same TS) gives one combined
`BANDWIDTH`/`AVERAGE-BANDWIDTH`; there is no separate audio bitrate field. A separate audio
rendition has its own media playlist, so its bitrate can only be derived by measuring its segments
or from hls.js stats, not from the master tag [S12]. The plan's example
`"1080p · H.264 3.2 Mbps · AAC 192 kbps"` is therefore only fully available when audio is a
separate rendition with measured segment sizes; for muxed streams the honest display is
`"1080p · H.264 · ~3.2 Mbps (video+audio)"` plus `"AAC"` without a kbps figure.

**The app already parses the right fields.** `js/hlsprobe.js:377-419` extracts `RESOLUTION`,
`BANDWIDTH`, `AVERAGE-BANDWIDTH`, `CODECS`, splits video/audio codecs, and records the `AUDIO`
group; `js/hlsprobe.js:601` maps resolution to a badge and `:688` maps bandwidth to a tier. The
CODECS registry at `:122-153` already names `avc1`, `hvc1`, `mp4a`, `ac-3`, `ec-3`, `opus`, `mp3`,
etc. Plan 19 should reuse this parser rather than add a second one.

**hls.js exposes runtime level/audio info.** The 0.14 API has `hls.levels`, `hls.audioTracks`,
`hls.audioTrack`, and level objects include bitrate/attrs [S11]. For MSE channels, `levels()` can
come from hls.js; for native channels, only the parsed master playlist is available, and CORS may
block it (plan 19 already says "best effort").

### 7.2 Recommended presentation

Quality pill (focused / current) shows:
- resolution badge (existing `resolutionBadge`),
- video codec name from CODECS (`H.264`, `HEVC`, `AV1`…),
- variant bitrate from `AVERAGE-BANDWIDTH` when present, else `BANDWIDTH`, labelled as the variant
  rate (video+audio),
- audio codec name + channel count when `CHANNELS` exists;
- audio bitrate **only** when a separate audio rendition was measured; otherwise omit.

States:
- unknown metadata (`AUTO`, native stream with no readable playlist) → `"качество задаёт
  провайдер"` as today (`js/app.js:751-758`); never invent 480/720/1080 options.
- HEVC/MP2 variant → show a `native` badge and never an `MSE` label (roadmap §4; quality menu must
  not offer it on the MSE path).

### 7.3 Do / Don't

Do:
- Use `AVERAGE-BANDWIDTH` for the displayed number when present; it is the average, more meaningful
  to a viewer than peak [S12].
- Show `CODECS` as human names using the existing registry; do not print raw `avc1.640028` unless
  the user opens details.
- Show `AUDIO` group name/language when the master playlist has `EXT-X-MEDIA`; on native webOS 3.0
  separate audio groups are not supported (`docs/research/hw-decode-mp2-h264-hevc.md` §1.5), so for
  native playback pick a muxed variant and say so.
- Keep the quality menu's `is-off` semantics: unavailable quality, not "not offered by provider"
  [S12] + existing `js/app.js:823-844`.

Don't:
- Don't display an audio kbps for muxed TS; it is not in the manifest [S12].
- Don't infer codecs from the file extension or URL; use `CODECS`, and if absent say unknown.
- Don't show a bitrate for a variant whose `BANDWIDTH` is 0/absent; HLS requires `BANDWIDTH` but
  broken playlists exist — fall back to "—" [S12].
- Don't show a 2160p option for an MSE channel (roadmap §5).

### 7.4 Apply here

- **Plan 19 / `js/hlsprobe.js`**: expose a `describeVariant(variant)` helper returning
  `{resolution, videoCodec, audioCodec, channels, bitrate, bitrateKind}`; reuse in the quality tray.
- **`js/app.js:751-882`**: render the new line inside each `.q-pill`; keep `hasReadableQuality` and
  `qualityOffered` behaviour.
- **`index.html:78-90`**: add a metadata line element per pill (or generate it in JS); do not put
  it in the pill label if the label must stay 36 px display type.
- **`js/mseplayer.js`**: for MSE, expose `levels()`/`mediaInfo` from the live hls instance [S11];
  for native, use the probe.

### 7.5 Conflicts / uncertainty

- Plan 19's example string promises audio bitrate that muxed HLS does not publish [S12]. This is the
  main premise correction in this note: either measure the audio rendition or drop the kbps.
- `AVERAGE-BANDWIDTH` is optional; many IPTV panels publish only `BANDWIDTH`. Display peak then,
  labelled as peak, or show a range **[judgement]**.
- Native `<video>` gives no codec metadata; probing the master playlist may be CORS-blocked. That is
  already acknowledged in plan 19.

---

## 8. Localization for TV apps: locale switching, fallbacks, CJK

### 8.1 Findings

**webOS exposes the system locale through settingsservice.** `luna://com.webos.settingsservice`
`getSystemSettings` with key `localeInfo` returns language, keyboard, time zone and clock settings;
`option`/`country` and `smartServiceCountryCode2` are also available, and subscription is supported
[S23]. This is the correct source for the default language, not `navigator.language` alone.

**Core `Intl` exists; the newer constructors do not.** Chrome has had the Internationalization API
(collation, number, date/time formatting) since version 24 [S34], so `Intl.Collator`,
`Intl.DateTimeFormat` and `Intl.NumberFormat` are usable in Chromium 38. `Intl.PluralRules` shipped
in Chrome 63 [S26][S25]; `Intl.DisplayNames` and `Intl.Locale` only became available across
browsers in 2021 and 2020 respectively [S35][S36]. None of the three exists in Chromium 38.

**Locale negotiation and fallback are specified.** `Intl` accepts a priority list and picks the
best supported locale, ignoring well-formed but unrecognised tags and eventually falling back to
the runtime default [S24]. The i18n engine should implement the same shape explicitly: requested
locale → language → app default, and never throw on an unknown tag.

**CJK cannot be bundled as a full family.** Noto CJK ships as large collections (a super OTC
contains 45 Sans fonts) and as regional subsets/variable fonts; regional subsetting exists
precisely to reduce size [S29][S30]. Bundling a full CJK family in an IPK is not viable; the plan's
"no multi-MB font bundles" rule is correct. The portable strategy is a system-font stack with CJK
fallbacks, plus a **small subset** font only for the app's own UI strings if the firmware lacks
coverage **[judgement]**.

**Language names in their own script** are standard practice for TV language pickers. Since
`Intl.DisplayNames` is unavailable, hard-code the four endonyms: `Русский`, `English`, `Қазақша`,
`中文（简体）`.

### 8.2 Do / Don't

Do:
- Read `localeInfo` at startup; subscribe for changes so the UI can follow a system language change
  without a restart [S23].
- Implement the fallback chain explicitly: `ru` default; `en`, `kk`, `zh`; missing key → fallback
  locale → key name (visible in debug only) [S24].
- Use `Intl.DateTimeFormat`/`NumberFormat` where a locale-specific format is needed; they exist
  [S34].
- Keep UI strings in JS locale tables keyed by `data-i18n`, not in HTML text nodes, so switching is
  a re-render not a reload (plan 20).
- Use a system stack for CJK: `"LG Smart UI", "Noto Sans CJK SC", "Source Han Sans SC", "Microsoft
  YaHei", sans-serif`; test coverage on the emulator and TV [S29][S30].
- If a bundled subset is used, subset only the glyphs in the UI strings (a few hundred), not a
  whole script; keep it out of the display font path **[judgement]**.

Don't:
- Don't use `Intl.PluralRules`; it does not exist in Chromium 38 [S26]. Encode the plural forms
  your copy actually needs in the tables (Russian and Kazakh have multiple categories, Chinese one);
  do not derive them at runtime.
- Don't use `Intl.DisplayNames` or `Intl.Locale`; unavailable in Chromium 38 [S35][S36].
- Don't bundle Noto Sans CJK / Source Han Sans whole; a full family is far beyond an IPK budget
  **[judgement]** grounded in the collection structure [S29][S30].
- Don't rely on the emulator's fonts matching the TV's firmware; emulator font fallback is a
  different stack **[unverified]**.
- Don't bake text into PNG icons; localisation must be able to change every label (plan 12 icons are
  images, so keep names as text).

### 8.3 Apply here

- **Plan 20 / new `js/i18n.js`**: locale tables, fallback chain, `data-i18n` scanner, persistence
  under `orbit.locale`, `<html lang>` update; use `localeInfo` as the initial value [S23][S24].
- **`index.html`**: replace hard-coded Russian strings with `data-i18n` keys; keep `lang="ru"` as
  the default until the engine runs.
- **`css/style.css`**: add the CJK fallback stack to the body font; keep PT Sans Narrow for display
  (Cyrillic/Latin only) and switch display font to system for `zh` if the embedded font lacks CJK
  **[judgement]**.
- **`js/names.js`**: channel names are data, not UI strings; do not translate them.

### 8.4 Conflicts / uncertainty

- `app.js:2620` currently sends `lang: 'ru'` to an external EPG/metadata call. That is separate
  from UI locale and should probably follow the UI locale; decide explicitly rather than leaving a
  hard-coded `ru`.
- CJK glyph coverage on the 2016 E6V firmware is **[unverified]**. The plan's "system fonts where
  the firmware provides them" is right, but the fallback subset must be tested on the real TV, not
  only the emulator.

---

## 9. Animation performance on Chromium 38-class hardware

### 9.1 Findings

**Composite-only properties.** web.dev's animation guide recommends animating only `transform` and
`opacity`, because other properties trigger layout or paint; it shows a `top/left` animation dropping
~50% of frames versus ~1% for the transform version [S31]. `will-change` is supported from Chrome
36, and the older fallback is `transform: translateZ(0)` to force a layer [S31]. Use `will-change`
sparingly and remove it when the animation ends [S31].

**Reduced motion cannot be detected via CSS here.** `prefers-reduced-motion` shipped in Chrome 74
[S27]; Chromium 38 has no such media query. The app-level «Анимации» setting and `html.no-anim`
(`docs/DESIGN.md` §7) are therefore the only portable mechanism — keep them, and treat them as the
accessibility control [S28] in spirit, not via the media query.

**The existing motion budget is already conservative.** 140 ms focus colour, 160–180 ms overlay
opacity/visibility, 200 ms rail shift, no entrance animations, spinner only (`docs/DESIGN.md` §7).
That matches the "feedback, not decoration" principle and avoids continuous compositor work.

**Video overlays are the risky case.** A compositor animation over a playing video can still drop
frames on a 2016 SoC; keep overlay transitions to opacity/visibility and avoid large blurred
shadows [S31]. The design already forbids blur and large shadows (`docs/DESIGN.md` §6).

### 9.2 Do / Don't

Do:
- Animate `transform`/`opacity` only; add `will-change: transform` on the rail/tray only while it is
  moving, remove it afterwards [S31].
- Keep durations ≤200 ms for focus/tray, ≤250 ms for screen fades; no looping animation except the
  spinner (an indicator) **[judgement]** grounded in [S31].
- Respect `html.no-anim`; also skip the landing reveal when it is set.
- Test with the Chrome FPS meter / paint flashing on the emulator; a smooth emulator is not proof
  for the TV, but dropped frames there are a red flag [S31].
- Prefer CSS transitions on transform/opacity for simple state changes; use the JS animation layer
  only where CSS cannot express it **[judgement]**.

Don't:
- Don't animate `width`, `height`, `top`, `left`, `margin`, `box-shadow` blur, or `background-
  position` for motion [S31].
- Don't use `@media (prefers-reduced-motion)` as the only off switch; it does not parse as active in
  Chromium 38 [S27].
- Don't run entrance animations on every screen or while video is playing; the design's "no
  entrance animations" rule is correct.
- Don't use `requestAnimationFrame` loops for decorative motion; they compete with video decode on
  this SoC **[judgement]**.

### 9.3 Apply here

- **Plan 14 / animation layer**: transform/opacity only; a single `requestAnimationFrame` driver for
  JS-driven motion; `html.no-anim` honoured globally.
- **`css/style.css`**: audit transitions for layout properties; keep the spinner as the only
  infinite animation.
- **Plan 11 (landing)**: reveal via opacity/translate, not height; one short stagger, no continuous
  motion.
- **Plan 17 (mini-player)**: transform-based shrink; no width/height animation.

### 9.4 Conflicts / uncertainty

- No conflict with the plan; the only correction is that `prefers-reduced-motion` cannot be used as
  a media query on this engine, so the app setting is not merely a nicety — it is the accessibility
  path.
- Frame-rate measurements on the emulator are not representative of the E6V SoC; the acceptance
  test should include a real-TV check or be explicitly marked **[unverified]**.

---

## 10. Sources

All sources were fetched and read in full or in the cited section during this research (search
snippets were not used as evidence). Numbers match the inline citations.

1. Amazon — *Design and User Experience Guidelines (Fire TV)*.
   https://developer.amazon.com/docs/fire-tv/design-and-user-experience-guidelines
2. Android Developers — *Design for TV*.
   https://developer.android.com/design/ui/tv/guides/foundations/design-for-tv
3. Android Developers — *Typography (TV)*.
   https://developer.android.com/design/ui/tv/guides/styles/typography
4. Samsung Developer — *Design Principles (Smart TV)*.
   https://developer.samsung.com/smarttv/design/design-principles.html
5. Roku Developer — *TimeGrid (EPG)*. https://developer.roku.com/dev/docs/timegrid
6. Can I use — *CSS Variables (Custom Properties)*. https://caniuse.com/css-variables
7. MDN — *CSSStyleSheet: insertRule()*.
   https://developer.mozilla.org/en-US/docs/Web/API/CSSStyleSheet/insertRule
8. MDN — *Specificity*. https://developer.mozilla.org/en-US/docs/Web/CSS/CSS_cascade/Specificity
9. W3C WAI — *Understanding SC 1.4.3: Contrast (Minimum)*.
   https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
10. W3C WAI — *Understanding SC 1.4.11: Non-text Contrast*.
    https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
11. hls.js v0.14.17 — *API documentation* (raw).
    https://raw.githubusercontent.com/video-dev/hls.js/v0.14.17/docs/API.md
12. RFC 8216 — *HTTP Live Streaming* (Pantos/May, 2017).
    https://datatracker.ietf.org/doc/html/rfc8216
13. Chromium source — *net/socket/client_socket_pool_manager.cc* (6 sockets per host/group).
    https://raw.githubusercontent.com/chromium/chromium/main/net/socket/client_socket_pool_manager.cc
14. Apple — *Using HTTP Live Streaming* (Documentation Archive).
    https://developer.apple.com/library/archive/documentation/NetworkingInternet/Conceptual/StreamingMediaGuide/UsingHTTPLiveStreaming/UsingHTTPLiveStreaming.html
15. Apple — *HTTP Live Streaming (HLS) authoring specification for Apple devices*.
    https://developer.apple.com/documentation/http-live-streaming/hls-authoring-specification-for-apple-devices
16. Ales Player — *Redundant Source and Failover Strategies for IPTV*.
    https://alesplayer.com/en/blog/uninterrupted-monitoring-on-iptv-redundant-source-and-failover-strategies
17. IPTV Restream — *Origin failover runbook for IPTV restream HLS delivery*.
    https://www.iptvrestream.com/post.php?slug=origin-failover-runbook-iptv-restream-hls-delivery
18. LG USA Support — *LG TV — Troubleshooting Image Burn-In*.
    https://www.lg.com/us/support/help-library/lg-tv-troubleshooting-image-burnin--20152745607830
19. LG — *LG OLED TV Technology for Image Retention Prevention and Recovery*.
    https://www.lg.com/hk_en/tv/oled-tv/oled-reliability/
20. NewHomewareReviews — *How to Use Logo Dimming on Your OLED TV* (secondary).
    https://newhomewarereviews.com/how-to-use-logo-dimming-on-an-oled-tv/
21. Android Developers — *Multitasking on TV* (PiP usage types).
    https://developer.android.com/training/tv/get-started/multitasking
22. Android Developers — *Manage audio focus*.
    https://developer.android.com/media/optimize/audio-focus
23. webOS TV Developer — *Settings Service*.
    https://webostv.developer.lge.com/develop/references/settings-service
24. MDN — *Intl*.
    https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl
25. MDN — *Intl.PluralRules*.
    https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/PluralRules
26. Can I use — *Intl.PluralRules API*. https://caniuse.com/intl-pluralrules
27. Can I use — *prefers-reduced-motion media query*.
    https://caniuse.com/prefers-reduced-motion
28. MDN — *prefers-reduced-motion*.
    https://developer.mozilla.org/en-US/docs/Web/CSS/@media/prefers-reduced-motion
29. notofonts — *Noto CJK fonts* (repository). https://github.com/notofonts/noto-cjk
30. DeepWiki — *Noto CJK: Font File Formats and Variations*.
    https://deepwiki.com/notofonts/noto-cjk/2.3-font-file-formats-and-variations
31. web.dev — *How to create high-performance CSS animations*.
    https://web.dev/articles/animations-guide
32. hls.js — *Loader interface* (current API docs). https://hlsjs.video-dev.org/api-docs/hls.js.loader
33. MDN — *HTMLMediaElement: volume*.
    https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/volume
34. Can I use — *Internationalization API*. https://caniuse.com/internationalization
35. MDN — *Intl.DisplayNames*.
    https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DisplayNames
36. MDN — *Intl.Locale*.
    https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/Locale

Local evidence used (not external sources):
- `js/mseplayer.js:116-141` — 120 s / 80 MB buffer and fallback 40 s / 40 MB.
- `js/mseplayer.js:479`, `:535-547` — custom `fLoader`, prefetch and degradation.
- `js/mseplayer.js:934-991` — timewarp API (`goLive`, `buffer`).
- `js/prefetch.js:42`, `:176-203` — 4-parallel cap, `take(url)` abort/dedupe.
- `js/hlsprobe.js:122-153`, `:377-419`, `:601`, `:688` — CODECS registry, variant parsing,
  resolution badge, tier matching.
- `js/app.js:751-914` — quality tray, `qualityOffered`, `resolveUrl` fallback.
- `js/oled.js:42-50` — pixel shift/auto-dim/screen-off constants.
- `js/guide.js:72-73` — 84 px row / 92 px step.
- `css/style.css:1-20` — token comments and "no CSS vars" statement.
- `docs/DESIGN.md`, `docs/OLED.md`, `docs/research/hw-decode-mp2-h264-hevc.md` — internal
  constraints used as ground truth.

---

## 11. Cross-plan contradictions and open questions

Ordered by impact; each names the plan and the correction.

1. **Plan 19 — audio bitrate for muxed HLS is not published.** The master playlist has
   `BANDWIDTH`/`AVERAGE-BANDWIDTH` for the variant and `CODECS` for formats, but no audio-only
   bitrate [S12]. Show `AAC` without kbps for muxed TS, or measure a separate audio rendition.
2. **Plan 17 — "PIP" cannot mean OS PiP on this platform.** Android TV forbids media PiP [S21];
   webOS 3.0 has no documented PiP API **[unverified]**. The in-app mini-player is the correct
   pattern; rename the UI copy accordingly.
3. **Plan 6 — 120 s buffer + 24 MB prefetch can exceed the device's comfortable memory.** The
   caps are individually valid [S11], but they stack. Keep the 40 s/40 MB degrade as the real
   safety mode and add an explicit `liveBackBufferLength` bound (default is Infinity) [S11].
4. **Plan 7 — "4 threads" is a ceiling, not a target.** Chromium allows 6 sockets per host [S13];
   four prefetch XHRs plus hls.js requests can saturate it. Make the cap global across both
   loaders, and align the 180 s prefetch horizon with the 120 s timewarp span.
5. **Plan 9 — a free colour wheel can produce inaccessible themes.** Enforce 4.5:1 text / 3:1
   focus contrast at edit time [S9][S10]; do not let per-channel colours override the focus colour.
6. **Plan 13 — solid black overlays are stronger but more intrusive than LG's own approach.**
   LG dims/shifts rather than hides [S19]; keep overlays opt-in, tight, per-channel, and below UI.
7. **Plan 20 — `zh` depends on firmware CJK coverage.** Do not bundle a full Noto CJK family
   [S29][S30]; use the system stack and verify glyph coverage on the TV, with a small UI-string
   subset as fallback.
8. **Plan 14 — `prefers-reduced-motion` cannot be used.** Chrome 74+ only [S27]; the app-level
   «Анимации» switch is the accessibility mechanism, not a decoration toggle.
9. **Plan 18 — auto-failover thresholds are heuristics.** The 3–8 s TTFB / 3–5 switches-per-minute
   numbers come from vendor practice [S16], not a standard; tune on the device and keep the
   playlist-continuity checks from [S17].
10. **Safe zone** — Fire TV's outer-5% rule [S1] should be audited against the current 88 px rail
    margin and the guide header; at 1920×1080 the 5% safe zone is 96 px.

### What remains unverified

- The E6V's actual font coverage for `zh` and whether `LG Smart UI` includes CJK on this firmware.
- Whether the TV's Chromium network stack enforces the same 6-sockets-per-host constant as upstream
  Chromium.
- Whether the E6V firmware exposes Logo Luminance Adjustment (the app-side blackout does not depend
  on it).
- Whether webOS 3.0 has any undocumented PiP/window API (none found in the public references).
- Real frame times and memory headroom on the TV for 120 s buffering + 4-connection prefetch; the
  emulator is not representative.
