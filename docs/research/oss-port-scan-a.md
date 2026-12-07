# OSS port scan A — portable IPTV features for Potato IPTV

Date: 2026-12-07
Target: LG OLED55E6V, webOS 3.0 (firmware 05.70.45), Chromium 38.0.2125.122 /
QtWebEngine 5.2.1.
Runtime contract: strict ES5 (`var`, `function`, no `let`/`const`, arrows, classes,
template strings, `Promise`, `fetch`), no npm, no bundler, XHR only, native `<video>`
HLS with TS media playlists only (no `EXT-X-MEDIA`, no fMP4 / `EXT-X-MAP`).

Method: local modules were read first; every repository below was checked through the
GitHub API on 2026-12-07 — `LICENSE` content, default-branch commit SHA, and file paths.
No upstream code was executed. Effort is a port estimate, not a measured value.

The previous survey (`docs/PORTING.md`) already covers the big framework-level sources
(TiviBro, ottplay-core/foss, lennylxx, APL-TV, GPL projects). This scan is deliberately
feature-level: small modules that can be translated into `js/` without importing a
framework or changing the project licence.

---

## 0. Local baseline relevant to this scan

| Area | What exists | Consequence |
|---|---|---|
| M3U parsing | `js/playlist.js` — attributes, `#EXTGRP`, `#EXTVLCOPT`, quality folding, alt URLs, Kodi URL suffix | Mature; no new parser needed |
| Stream resolution | `js/app.js:885 resolveUrl()`, `js/app.js:937 loadUrl()` — static `channel.streams` map | No manifest is ever fetched; master playlists fail |
| EPG | `js/epg.js` — XMLTV parser (`title`, `desc`, `category`, `icon`), exact `tvg-id` / normalised-name matching; `js/epglive.js` — XHR, cache, window | No rich metadata, no time offset, no fuzzy matching |
| Guide | `js/guide.js` — virtualised DOM grid | Guide is virtualised; the channel rail is not |
| Xtream | `js/xtream.js` — live, categories, short EPG, archive URLs, server-info offset | No VOD/series, no Stalker |
| Catch-up | `js/catchup.js` — all major attribute/template modes | Comprehensive; no live DVR |
| Playback safety | `js/app.js:986 armWatchdog()` (45 s first frame), `js/app.js:1005 armStallWatch()` (single 30 s timer), `js/app.js:1013 onMediaFail()` alt/mp4 chain, error card | No persistent dead-channel memory, no reload budget |
| UI features | Search, favourites, reminders, settings, luna network status, remote keys | No parental PIN, no content filter, no channel hide/reorder |
| luna | `js/luna.js` — `OrbitLuna.request/subscribe/launch`, status only | No screensaver registration |
| Known gaps | README §10: no VOD/DVR, no URL entry, rail not paged, EPG window limited, `.xml.gz` needs companion | Several items below target these gaps |

---

## 1. Verified source metadata

Only repositories that are actually proposed for porting are listed here. Licence text
was fetched from the repository, not inferred from the API badge. SHAs are the
default-branch tip on 2026-12-07.

### S1 — videojs/m3u8-parser

- Repository: `videojs/m3u8-parser`
- Default branch / SHA: `main` / `b0cbc6d9a565b5d0137c806aa6172350c5d339c4`
- API badge: `NOASSERTION` (non-standard copyright header); **LICENSE text is Apache-2.0**.
- Licence first lines:

```
Copyright Brightcove, Inc

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at
```

- Relevant files: `src/parse-stream.js` (761 lines; attribute scanner at 32–80,
  `#EXT-X-MAP` at 291, `#EXT-X-STREAM-INF` at 312, `#EXT-X-MEDIA` at 337),
  `src/parser.js` (`Parser` class at 96), `src/line-stream.js`.
- Dependencies: `@videojs/vhs-utils/es/stream.js` and `decode-b64-to-uint8-array.js`.
  For this feature only the attribute scanner and the master-tag branches are needed;
  the stream/class wrapper is not.

### S2 — lennylxx/webos-iptv-player

- Repository: `lennylxx/webos-iptv-player`
- Default branch / SHA: `main` / `da0497183e7949eaa5bb7b90b79c0d6db22c175e`
- SPDX: Apache-2.0 (LICENSE text verified).
- Licence first lines:

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/
```

- Relevant files:
  - `src/utils/stream-info.ts` — `parseVariants()`, codec registry, `resolutionBadge()`
  - `src/utils/video-quality.ts` — `qualityTiers()`, `tierIndex()`, `qualityRule()`
  - `src/components/video-quality-labels.ts`
  - `src/utils/dvr.ts` — `dvrWindow()`, `dvrState()`
  - `src/utils/seek-scrub.ts`
  - `src/components/player.ts` — DVR integration around 2367–2570, watchdog at 395,
    608–611, 698–701, 1258, 2145–2155
  - `src/utils/stall-watchdog.ts`
  - `src/services/epg-service.ts` — `offsetMs`, `tzOffsetMinutes`,
    `applyChannelOffset()` (75, 366–373, 745–861)
  - `src/components/settings.ts` — EPG offset editor (351, 624–625, 880–905)
  - `src/utils/epg-offset.ts`
  - `src/utils/virtual-list.ts`, `src/utils/virtual-scroll.ts`,
    `src/utils/virtual-grid.ts`, `src/components/channel-list.ts`
- Notice: repository has `THIRD_PARTY_NOTICES.txt`; any Apache-2.0 port must keep the
  applicable notices and mark modified files. The project already attributes this repo
  in `THIRD_PARTY_NOTICES.md`; add the new files to that list.

### S3 — ohmybahgosh/TiviBro

- Repository: `ohmybahgosh/TiviBro`
- Default branch / SHA: `main` / `0e82414977acaef020df826748797ff6543e67e4`
- SPDX: MIT (LICENSE text verified).
- Licence first lines:

```
MIT License

Copyright (c) 2026 OhMyBahGosh
```

- Relevant files:
  - `app/js/names.js` (16,325 bytes) — channel-name cleaning rules
  - `app/js/parental.js` (3,824 bytes) — PIN gate
  - `app/js/filter.js` (5,983 bytes) — adult/content filter
  - `app/js/library.js` (51,114 bytes) — hidden channels/groups, own order
  - `app/js/deadlist.js` (8,911 bytes) — per-channel failure streaks, provider outage
  - `app/js/awake.js` (9,392 bytes) — webOS tvpower screensaver hold-off
  - `app/js/arrange.js` (5,363 bytes) — remote-first reorder dialog
  - `app/js/epg.js` (117,643 bytes) — XMLTV worker, per-source offset, rich fields
  - `app/js/settings.js` — Manage groups / Hidden channels / EPG offset UI
- Style: `var` + `function` modules; some use `Object.assign`, `Promise`, or DOM APIs
  that need ES5 replacement. The feature files above are mostly ES5-shaped already.

### S4 — Knikt/APL-TV

- Repository: `Knikt/APL-TV`
- Default branch / SHA: `main` / `56127944fb38f2f57a63ef5299f2ffd2561054df`
- API badge: `NOASSERTION`; **LICENSE text is MIT**.
- Licence first lines:

```
MIT License

Copyright (c) 2026 Knikt (Gero Corp.)
```

- Relevant files:
  - `app/js/stalker.js` (605 lines) — handshake, profile, genres, live channels,
    VOD/series, `create_link`, MAC normalisation, API candidate discovery,
    429/503 backoff
  - `app/js/player.js` — the `stalker:` URL branch (178, 251, 292, 780)
- Caveat: `stalker.js` uses `Promise` (20 occurrences) and `TV.helper.sget()`.
  It is ES5 syntax but not Promise-free; port requires callbacks/XHR and a header
  relay. See item 12.

### S5 — freearhey/epg-parser (assessed, not ranked)

- `master` / `5d730e777f973e465279414416dcfd504a60858a`; MIT; first lines
  “MIT License / Copyright (c) 2019 Arhey”.
- Node-only: depends on `xml-js`, `dayjs`, `lodash.groupby`. Useful as a field list,
  not as copyable ES5 code. TiviBro's ES5 parser is the better source.

---

## 2. Ranked backlog

Order is value on a TV divided by port risk. Every item is novel against the local
modules named in its “Novelty” line.

| # | Feature | Source | Licence | Effort |
|---|---|---|---|---|
| 1 | HLS manifest preflight + master-variant selection | lennylxx + m3u8-parser | Apache-2.0 | M |
| 2 | Channel-name cleaner | TiviBro | MIT | S/M |
| 3 | Screensaver hold-off during playback | TiviBro | MIT | S |
| 4 | Persistent dead-channel marks + provider outage detection | TiviBro | MIT | S/M |
| 5 | Parental PIN + content filter | TiviBro | MIT | M |
| 6 | Stall watchdog with shared reconnect budget | lennylxx | Apache-2.0 | S |
| 7 | Per-source EPG time offset | TiviBro + lennylxx | MIT / Apache-2.0 | M |
| 8 | Live DVR / timeshift scrub | lennylxx | Apache-2.0 | M |
| 9 | Virtualised channel rail | lennylxx | Apache-2.0 | M |
| 10 | Manual channel arrange / hide | TiviBro | MIT | M |
| 11 | Rich XMLTV programme metadata | TiviBro | MIT | S/M |
| 12 | Stalker portal support | APL-TV | MIT | L/XL |

---

### 1. HLS manifest preflight and master-variant selection — M

**Source:** S2 (`src/utils/stream-info.ts` `parseVariants()`,
`src/utils/video-quality.ts` `qualityTiers()`/`tierIndex()`,
`src/components/video-quality-labels.ts`) and S1 (`src/parse-stream.js` attribute scanner
and master tags). `uupaa/M3U8.js` is assessed in §3 as an ES5 alternative, but its
WebModule dependency set makes it less practical than the S1/S2 subset.

**What it does:** XHR-fetches a master `.m3u8`, reads `#EXT-X-STREAM-INF`
(`RESOLUTION`, `BANDWIDTH`, `AVERAGE-BANDWIDTH`, `CODECS`, `FRAME-RATE`,
`VIDEO-RANGE`, `AUDIO`), ranks variants by `AVERAGE-BANDWIDTH || BANDWIDTH`, and
chooses a media playlist that the native webOS 3 player can actually consume.
The same pass rejects a manifest that declares `#EXT-X-MAP` (fMP4) or a variant whose
audio/subtitles are separate `EXT-X-MEDIA` groups — the two known webOS 3 failure
modes. The chosen media URL is handed to `<video>`; the parsed tiers fill the quality
menu instead of the static `streams` keys. A short preflight (4–8 s) runs in parallel
with the first-frame watchdog and falls back to the existing alt/mp4 chain on failure.

**Port plan:**
- Translate `parseVariants()` to ES5: `var`, regex, `indexOf`, no `Set`/`Map`/arrow.
  Keep its codec classifier for honest labels; drop Atmos/`EXT-X-MEDIA` audio
  detection if unused on this engine.
- Reuse m3u8-parser's `attributeSeparator()` / `parseAttributes()` logic for quoted
  commas; it is ~50 lines and has no runtime dependency. Do not port the `Stream`
  class hierarchy.
- `qualityTiers()`/`tierIndex()` translate almost mechanically; replace
  `Number.isFinite` and `Array.prototype.some` if aiming below ES5.1 (Chromium 38 has
  ES5.1, so they are present; the project's own scanner may still prefer explicit
  loops).
- XHR with timeout; cache the resolved media URL per channel for the session;
  invalidate on quality switch/retry. Never hand `EXT-X-MEDIA` or `EXT-X-MAP` to
  `<video>`.
- Fill `channel.streams` with `height` keys only when the master advertises them;
  leave the existing static `streams` as the fallback source of truth.
- Effort M: one new `js/hls.js` module, ~350–500 lines plus tests.

**Why it helps:** providers increasingly publish only a master playlist. Today those
channels either fail with media error 3/4 or stall silently (`js/channels.js` documents
both). This converts them into playable media playlists and gives honest quality
labels. It also prevents the “spinner forever” case before it starts.

**Novelty:** `js/playlist.js` only maps predeclared `streams`; `js/app.js:885
resolveUrl()` never fetches a manifest. No local module parses HLS tags.

---

### 2. Channel-name cleaner — S/M

**Source:** S3 `app/js/names.js` (`RULES`, `compile()`, `clean()`, prefix/suffix
lists).

**What it does:** removes provider noise from display names: country/region prefixes
(`USA | ESPN`, `|UK| BBC One`, `CA: TSN 1`), package/category prefixes (`VIP |`,
`24/7 -`), quality/format suffixes (`FHD`, `1080p`, `HEVC`, `RAW`), decorative symbols,
optional free-service prefixes (`Pluto US |`, `TUBI |`), optional timezone feeds, and
optional bracketed tags. It also has a safety rule: a step that would leave an empty
or numeric-only name is undone. Users can add literal prefixes/suffixes.

**Port plan:**
- Keep the rule data and `compile()`/`clean()` core; remove `Store`/`I18n` coupling.
  Configuration goes into the existing settings object + `localStorage`.
- Apply in `js/app.js:1825 addChannelsFromPlaylist()` / `normalizeChannel()` to a new
  `displayName` field. Keep raw `name` and `tvgName` intact for stream/EPG identity.
- Add a second EPG matching pass in `js/epg.js:706 matchChannelId()` using the cleaned
  name (raw exact match first, cleaned match second).
- UI: a settings sub-page listing the rule switches and two comma-separated lists.
  Remote-only: rows are focusable, left/right toggles.
- Effort S for the cleaner, S/M with the settings page and matching pass.

**Why it helps:** a TV list full of `|UK| SKY CINEMA HD` looks like a debug screen;
cleaned names are shorter, fit the card, and match the guide more often.

**Novelty:** local code displays `name` exactly as parsed; `matchChannelId()` only
lowercases and strips punctuation. No cleaning rules exist.

---

### 3. Screensaver hold-off during playback — S

**Source:** S3 `app/js/awake.js`.

**What it does:** registers with
`luna://com.webos.service.tvpower/power/registerScreenSaverRequest`
(`{subscribe:true, clientName}`), receives the TV's question on the subscription, and
answers `luna://com.webos.service.tvpower/power/responseScreenSaverRequest`
(`{clientName, ack, timestamp}`) with `ack:false` while a channel is playing, loading
or buffering. It says yes when paused, when the app is in the background, and after
grace periods (90 s since playback, 3 min since input). It handles “already
registered” by re-registering under a page-unique name.

**Port plan:**
- Use the existing `js/luna.js` `OrbitLuna.subscribe()` / `.request()`; no new bridge.
- Map `S.playing`, `S.loading`, `S.paused`, `document.hidden`, and the app's last-input
  timestamp to the same `busy()`/`wait()` predicates.
- ES5, no timers beyond one 1 s or event-driven re-evaluation; fail silently when
  `PalmServiceBridge` is absent (browser).
- Device-test on 3.0: the service exists on webOS 3, but the exact reply shape should
  be confirmed on the E6V. If the registration is refused, log once and continue.
- Effort S: ~150–250 lines.

**Why it helps:** webOS starts its screensaver even over a playing web app; a live
channel disappears behind the screensaver or a black homebrew screen. This is one of
the highest-value small fixes for a TV app.

**Novelty:** `js/luna.js` only exposes network status; there is no `tvpower` or
`screensaver` reference in `js/` or `tools/`.

---

### 4. Persistent dead-channel marks and provider outage detection — S/M

**Source:** S3 `app/js/deadlist.js`.

**What it does:** two independent signals:
1. Per channel: two failed tries within 3 days marks it “not playing lately” in lists,
   guide and search; the mark clears on the first successful play. Capped at 300
   channels per playlist.
2. Per playlist: counts channels that failed with a provider-side HTTP code and
   channels that played. Five or more failures with almost no successes raises a
   once-a-day warning that the playlist/provider is dead or geo-blocked.

It deliberately ignores provider-wide statuses (401, 403, 407, 418, 429, 456, 458,
5xx) so one outage does not mark every channel. Channel identity is a stable key, not
the display name.

**Port plan:**
- Hook `js/app.js:1013 onMediaFail()` and the successful `playing` event. Local code
  already knows the attempted URL and channel; add a stable `key` (slug or URL hash).
- Store `{key: [failCount, lastFailAt]}` in `localStorage` under a versioned key;
  cap entries.
- Add a `dead` flag to the channel model at render time; draw a small dot/badge on
  the card and in the guide cell; show “not playing lately” in the banner.
- Provider-outage counters can live in the same store keyed by playlist id; emit one
  toast per day via the existing `toast()`.
- Effort S/M: ~200–300 lines plus DOM badge CSS.

**Why it helps:** users currently see one error card after another and blame the app.
A persistent mark tells them which channels are broken, and the playlist-level warning
distinguishes “bad app” from “expired/geo-blocked provider”. It also gives the retry
logic a reason to skip known-dead URLs.

**Novelty:** `onMediaFail()` only tries alt URLs and mp4, then shows an error card.
Nothing is remembered across zaps or restarts.

---

### 5. Parental PIN and content filter — M

**Source:** S3 `app/js/parental.js`, `app/js/filter.js`, `app/js/library.js`
(`hiddenChannels`, blocked helpers).

**What it does:** a 4-digit PIN gates blocked channels and optionally Settings. Five
wrong attempts trigger a 30 s lock; the PIN is stored as a hash, not plaintext.
The content filter removes adult channels/groups from every surface (list, guide,
search, reminders), using a multilingual adult-word regex plus user words, hidden
channel names and hidden group names. Nothing is deleted; loosening the filter brings
everything back. It explicitly avoids false positives such as “Adult Swim”.

**Port plan:**
- Implement the PIN overlay in the existing app overlay style; the numeric keypad can
  use the remote's number keys (webOS key codes already handled in `js/remote.js`).
- Use a simple non-cryptographic hash (the source uses `U.hash`); this is a TV
  convenience lock, not a security boundary. Store `{hash, scope, stayUnlocked}` in
  `localStorage`.
- Apply the filter at the earliest point: `initChannels()` and
  `addChannelsFromPlaylist()` produce a filtered view; keep the full list in memory so
  the filter can be changed without reloading. Feed the same predicate to
  `js/search.js`, `js/guide.js` and reminders.
- Add Settings rows: “Parental PIN”, “Content filter”, “Hide adult groups”,
  “Hidden channels”.
- Effort M: ~400–600 lines plus settings UI and tests.

**Why it helps:** a TV in a family room needs a way to hide adult groups and lock
settings. The current app has favourites but no hiding or locking at all.

**Novelty:** no PIN, no adult filter, no hidden-channel state in `js/`; favourites
only filter by star.

---

### 6. Stall watchdog with shared reconnect budget — S

**Source:** S2 `src/utils/stall-watchdog.ts`; integration in
`src/components/player.ts` (395, 608–611, 698–701, 1258, 2145–2155).

**What it does:** polls a DOM-free probe (`currentTime`, `readyState`,
`networkState`, `paused`, `seeking`) on a fixed interval. A frozen `currentTime` for N
ticks triggers a reload; the reload counter is shared with explicit media errors, so a
stall and an error cannot each spend a full budget. Sustained forward playback refills
the budget after a stable period. A `holdStall` callback lets the startup deadline own
the stall; `canReload` escalates immediately when a reload cannot help.

**Port plan:**
- Translate the class to an ES5 constructor/closure; no DOM types are needed.
- Replace the local `armStallWatch()` one-shot 30 s timer with this poller; keep the
  45 s first-frame watchdog (`armWatchdog()`).
- Feed `onReload` into `loadUrl(current, keepTime)` and `onEscalate` into
  `showError()`. Share the counter with `onMediaFail()`.
- Keep the existing alt/mp4 chain: a reload is tried before consuming an alt URL.
- Effort S: ~200 lines plus tests; the pure probe/time math is easy to unit-test.

**Why it helps:** the current watchdog catches “waiting/stalled” once but cannot tell
a slow buffer from a dead stream, and a failed reload can loop. The shared budget
makes recovery predictable and bounded.

**Novelty:** `js/app.js:1005 armStallWatch()` is a single 30 s timer; there is no
progress polling, no reload budget and no refill.

---

### 7. Per-source EPG time offset — M

**Source:** S3 `app/js/epg.js` — per-source `offset` (510, 666–673), `epgXmlFix`
(262), settings in `app/js/settings.js`; S2 `src/services/epg-service.ts`
(`offsetMs`, `tzOffsetMinutes`, `applyChannelOffset()`), `src/components/settings.ts`
(offset editor), `src/utils/epg-offset.ts` (label).

**What it does:** each XMLTV source carries a minutes offset. Programme start/stop are
shifted before the window filter and before caching, so “now/next” and the guide are
correct even when the provider publishes in another timezone. An optional auto-detect
compares the provider's short EPG with the XMLTV file and proposes a correction; the
display label reads `+2 h`, `-30 min`, `0`.

**Port plan:**
- Add `{url, offsetMinutes}` to the EPG source configuration (today
  `window.ORBIT_EPG_URL` + `url-tvg`; extend to a small array, still config-first).
- In `js/epg.js`, apply `offsetMinutes * 60000` to `start`/`stop` after
  `parseXmltvDate()` and before `overlapsWindow()` / `perChannel` selection. Keep the
  cache key including the offset so a change invalidates it.
- Do not reuse the Xtream `server_info` offset for XMLTV; they are independent.
  `js/xtream.js:783 parseServerInfo()` already handles the archive offset.
- Settings row: source list, each with `◀ ▶` 30-minute steps and a “Reset” action;
  show the formatted label. Optional auto-detect is a later increment.
- Effort M: ~250–350 lines plus tests for window boundaries and DST.

**Why it helps:** a guide that is two hours off is worse than no guide — it sends the
user to the wrong programme and breaks catch-up selection. This is a common IPTV
provider defect.

**Novelty:** local EPG uses the XMLTV timestamps as-is. The only offset in the project
is the Xtream panel offset used for archive URLs.

---

### 8. Live DVR / timeshift scrub — M (device-test risk)

**Source:** S2 `src/utils/dvr.ts` (`dvrWindow()`, `dvrState()`),
`src/utils/seek-scrub.ts`, integration in `src/components/player.ts` (2367–2570) and
the player OSD components.

**What it does:** reads the last `video.seekable` range when `duration === Infinity`;
requires a minimum window; computes start/end/length, fraction, seconds behind live and
`atLiveEdge`. The UI is a progress bar with a cursor; Left/Right steps grow with hold
time via `scrubStep`; “Go live” jumps to `end - pad`; pausing keeps the window alive.
A finite duration takes the catch-up/VOD path instead.

**Port plan:**
- Port the pure math to ES5 first; it has no DOM dependency and is unit-testable with
  a fake `TimeRanges`.
- Add a DVR bar to the player overlay. On webOS 3 the remote's Left/Right currently
  seek only when an explicit `pendingSeek` exists; reuse that path for DVR targets.
- Show the bar only when `duration === Infinity`, `seekable.length > 0`, and the
  window exceeds a floor (e.g. 60 s). Otherwise hide it — never show a dead bar.
- Device-test is mandatory: some webOS 3 native HLS stacks expose no useful
  `seekable` range for live playlists. If the E6V reports an empty range, the feature
  degrades to no bar and no code is wasted.
- Effort M for math + OSD; L if the engine needs a playlist-refresh workaround.

**Why it helps:** pause/rewind live TV is a headline TV feature and a natural
complement to the existing catch-up support. It also makes channel zapping less
punishing.

**Novelty:** local `loadUrl()` seeks only on quality switch/resume; there is no
`seekable` read, no DVR bar and no “behind live” state.

---

### 9. Virtualised channel rail — M

**Source:** S2 `src/utils/virtual-list.ts`, `src/utils/virtual-scroll.ts`,
`src/utils/virtual-grid.ts`; integration `src/components/channel-list.ts`.

**What it does:** a windowed list model with fixed or variable item sizes, overscan,
leading content, scroll offset, and a visible range. The DOM contains only the visible
items plus overscan; focus movement updates the range and scroll position.

**Port plan:**
- Port `VirtualList` to ES5 (it is mostly arithmetic). Adapt “item size” to card width
  for the horizontal rail, or reuse the vertical list model if the rail is changed to
  a vertical list.
- Replace `js/app.js:389 renderRail()`'s “one card per channel” with a window render
  around the focused index; keep the existing focus-zone machinery
  (`rebuildZones`, `setFocus`, `scrollRail`).
- Keep logo lazy-loading (`ensureRailLogos`) and card recycling. Do not virtualise the
  guide again — `js/guide.js` already does it.
- Effort M: ~300 lines plus DOM tests; the risk is focus/index bookkeeping, not the
  math.

**Why it helps:** README §10.3 explicitly warns that the rail creates a card per
channel and recommends limiting large providers. A 3,000-channel Xtream list currently
allocates 3,000 cards. Virtualisation removes that ceiling.

**Novelty:** `js/guide.js` is virtualised; `renderRail()` is not.

---

### 10. Manual channel arrange / hide — M

**Source:** S3 `app/js/library.js` — `hiddenChannels`, group order, own channel order
(562–563, 623–625); `app/js/arrange.js` — remote-first reorder dialog;
`app/js/settings.js` — Manage groups / Hidden channels pages (1879–1964, 2043–2127).

**What it does:** hide individual channels or whole groups, restore them one by one or
all at once, reorder channels inside a group (your placed channels first, then the
provider's new ones), and show hidden items dimmed when “Show hidden” is on. The
reorder dialog uses OK to pick up, Up/Down to move, OK to drop, Back to finish.

**Port plan:**
- Add `orbit.edits.v1` to `localStorage`: `{hidden: {key:1}, order: {group: [key]}}`.
- Apply in `addChannelsFromPlaylist()` / `renderRail()` / guide / search. Keep the full
  list so “show hidden” and restore work.
- Add an “Edit list” mode reachable from the channel panel: OK-hold picks up a card,
  Left/Right/Up/Down moves it, OK drops, yellow hides, Back exits. Reuse the existing
  focus ring and zone model.
- A simpler first increment: hide/show only (no reorder). That is S; reorder makes it M.
- Effort M for hide + reorder + settings pages.

**Why it helps:** provider lists contain duplicates, junk, adult channels and channels
the user never watches. Favourites alone cannot remove them. Reordering lets users put
the handful of channels they actually watch first.

**Novelty:** local state has favourites and reminders only; no hidden/order store.

---

### 11. Rich XMLTV programme metadata — S/M

**Source:** S3 `app/js/epg.js` — `progFlag()` (77–103), `ts()` / `unesc()`
(459–472), `withSub()` (474–489); episode-number regexes at 90–102.

**What it does:** parses fields the local parser currently discards:
`<sub-title>` (merged into sports titles when it carries “A at B”), `<episode-num>`
(`system="xmltv_ns"` and `system="onscreen"`), `<new/>`, `<live/>`, `<premiere>`,
`<previously-shown>`. It derives compact flags: new, live, replay, season/episode.
These drive “NEW”, “LIVE”, “REPLAY” badges and programme detail.

**Port plan:**
- Extend the programme object in `js/epg.js` with `subTitle`, `episode`, `isNew`,
  `isLive`, `isPremiere`, `isRepeat`. Keep the existing window/limit logic; the extra
  strings are small but must be included in the cache serializer and its byte budget.
- Parse only what the UI uses first: `sub-title`, `episode-num`, `new`, `live`,
  `previously-shown`. `rating`/`credits` can follow if a detail screen is built.
- UI: badges in the guide cell and banner; a programme detail card is a separate
  increment.
- Effort S/M: ~150 lines parser + badges.

**Why it helps:** the guide currently shows only a title and description. “New/Live/
Replay” and season/episode make the grid readable at a glance, and `rating` is the
foundation for parental filtering by age.

**Novelty:** `js/epg.js` parses only `title`, `desc`, `category`, `icon`; no flags or
episode fields.

---

### 12. Stalker portal support — L/XL (conditional)

**Source:** S4 `app/js/stalker.js` (605 lines; handshake at 126, profile at 129,
genres/live at 294, `create_link` at 517 and 538, MAC/portal normalisation, API
candidate discovery, 429/503 backoff) and `app/js/player.js` (stalker URL branch at
178, 251, 292, 780).

**What it does:** talks to Ministra/MAG portals the way a MAG box does: handshake token,
profile, live genres and channels, VOD/series, and a per-play `create_link` request
because portal URLs expire. It normalises MAC addresses and portal URLs, tries the
known API paths, and backs off on 429/503.

**Port plan:**
- This cannot be a pure browser port: a portal requires a `Cookie` with the MAC and a
  MAG `User-Agent`, and browser XHR forbids setting those headers. The existing
  optional `tools/companion/` is the natural relay. Add a small `/stalker` endpoint
  that forwards the request with the required headers and returns JSON; keep the
  portal/MAC only on the TV and in the companion config.
- Rewrite the 20 `Promise` chains as callback XHR; keep the token/session state and the
  backoff. The APL-TV module is otherwise ES5-shaped and reads well.
- Map portal channels to the local model: `id`, `num`, `name`, `group`, `logo`,
  `streams` left empty, and a `stalker:channelId` marker. Resolve the real URL at play
  time through the companion, then hand it to `<video>`.
- Add a “Stalker portal” login mode next to Xtream: portal URL + MAC. Do not store the
  MAC in logs.
- Effort L/XL; only worth it if the companion is an accepted dependency. Without the
  companion, this item is not feasible.

**Why it helps:** some providers hand out a portal address and a MAC instead of an M3U
or Xtream login. Supporting it widens the app's provider coverage substantially.

**Novelty:** local `js/xtream.js` handles `player_api.php` only; there is no Stalker
code or portal login.

---

## 3. Assessed and excluded

These were checked and are not in the ranked backlog. None is UNVERIFIED; reasons are
substantive.

| Repository | Licence / SHA | Why not ranked |
|---|---|---|
| `freearhey/epg-parser` | MIT / `5d730e777f973e465279414416dcfd504a60858a` | Node-only, depends on `xml-js`, `dayjs`, `lodash.groupby`; field list is useful but TiviBro's ES5 parser is the better source |
| `freearhey/iptv-playlist-parser` | MIT / `b6a3d65881b6d99957522b59185701f108ad43aa` | Local `js/playlist.js` already handles more attributes (`catchup-*`, `#EXTVLCOPT`, quality folding) |
| `uupaa/M3U8.js` | MIT / `674d858311a6d9ee2a24e8a81034794d0ab5725f` | Genuine ES5 parser, but `lib/M3U8.js` requires `WebModule` plus `URI`, `Task`, `FileLoader`, `AACProfile`, `H264Profile`; vendoring the dependency set is heavier than porting the small subset from S1/S2 |
| `NimitzDEV/m3u8-file-parser` | MIT / `b13b4dfdd8a5a0c43a063c7065d350ecd536e6b9` | ES6 modules, tag-per-file design; no advantage over S1 for the subset we need |
| `video-dev/hls.js` | Apache-2.0 / `a9d2f9e7fa53628e1136f9161f5191e145d840ad` | MSE-centric; only its playlist parser is relevant, and S1 is the smaller source. Do not ship hls.js on Chromium 38 |
| `4gray/iptvnator` | MIT / `b7c5ea77c8f30ca33a697fbb4fabdc0f7b401768` | Angular/TypeScript monorepo; multi-playlist UX is a good reference but the code is not ES5-portable. Feature could be reimplemented later |
| `iptv-org/epg` | Unlicense / `e308d6eeaac1172ddca8c06d03451b2008693400` | Server-side grabber (TypeScript, site configs); it produces XMLTV, it does not parse it for a TV client |
| `iptv-org/iptv` | Unlicense / `4f71ea171a900c8ff7300e105135d7727449e7bb` | Data-only playlist collection; useful as test data, not a feature source |
| `freearhey/iptv-checker` | MIT / `6265833d1a4140fa9f39fb75db9b4a223054b3e1` | Node CLI; checks streams with external tooling. A browser cannot set the required headers or run ffprobe; the useful part is a media-element preflight, which item 1 already includes |
| `zhimin-dev/iptv-checker` | MIT / `ca3a8dbc3cc1b2232e3177d5ec1db6563e732597` | Repository has no source tree at the pinned SHA (Makefile, Docker, docs only); nothing to port |
| `NaturalIntelligence/fast-xml-parser` | MIT / `d92f44ff1046c42f6d67889737365e75ba664cf4` | General XML DOM builder; the local parser is windowed and memory-bounded for 10–50 MB XMLTV. Replacing it would increase memory, not reduce it |
| `isaacs/sax-js` | BlueOak-1.0.0 / `961ceeefcc5186005466f2085aeb36f31b161e37` | Permissive but outside the requested MIT/BSD/ISC/Apache whitelist; excluded to keep the licence policy simple |
| `sharktie/lg-iptv` | no LICENSE file | Cannot use |
| `saqlainraza14/IPTV-webOS-Player` | no LICENSE file | Cannot use |

### GPL / AGPL — pattern-only, never code

These remain useful as behaviour references only. Do not copy code into this MIT
project.

- `xtivio/xtivio-iptv` (GPL-3.0) — ES5 catch-up/EPG/Stalker patterns.
- `WillinuX-Code/webos-tvheadend` (GPL-3.0) — `mediaOption` workaround and guide canvas.
- `VRF-Tech/nuvio-native-legacy` (GPL-3.0) — Stalker/XMLTV/guide protocol behaviour.
- `ahXN00/OwnTV` (GPL-3.0), `EdenwareApps/Megacubo` (GPL-3.0),
  `stackia/rtp2httpd` (GPL-2.0) — no client code needed for this scan.

The local `THIRD_PARTY_NOTICES.md` already records the GPL projects used as behaviour
references; keep that list current if any of the above are consulted.

---

## 4. Licence and compliance notes

- **MIT sources (S3, S4):** keep the copyright line and the MIT text in the ported
  file header or in `THIRD_PARTY_NOTICES.md`; the project already has both patterns.
  Add the new files to `THIRD_PARTY_NOTICES.md`.
- **Apache-2.0 sources (S1, S2):** keep `licenses/Apache-2.0.txt`, mark modified files
  in the header, and preserve any `NOTICE`/`THIRD_PARTY_NOTICES.txt` content that
  applies. `lennylxx` ships a `THIRD_PARTY_NOTICES.txt`; the portions relevant to the
  ported files must be carried over. The project already has an Apache-2.0 section in
  `THIRD_PARTY_NOTICES.md`.
- **Unlicense sources:** public domain; no attribution required, but attribution is
  still good practice. None is ranked.
- **Data:** this scan does not propose copying channel logos, EPG files or playlist
  data. Public guide data licences were not verified, so no public-EPG fill-in feature
  is proposed.
- **No GPL code** is proposed. Pattern-only references stay out of `js/`.

---

## 5. Suggested implementation order

1. Item 1 (HLS preflight) — unlocks channels; highest user-visible payoff.
2. Item 3 (screensaver) and item 6 (watchdog) — small, high reliability.
3. Item 2 (name cleaner) and item 4 (dead marks) — TV polish and trust.
4. Item 5 (parental) — family deployment.
5. Item 7 (EPG offset), item 8 (DVR), item 9 (virtual rail) — deeper UX.
6. Item 10 (arrange/hide), item 11 (metadata) — personalisation and guide detail.
7. Item 12 (Stalker) — only after the companion relay is accepted.

Each item should arrive with its own unit test and a sabotage mutation, per the
project rule in `docs/PORTING.md` §8. Items 1, 6, 8 and 9 have pure functions that can
be tested in Node without a TV; items 3 and 12 need device/companion verification.

---

## 6. Verification log and open questions

Verified on 2026-12-07 with `gh api`:
`repos/OWNER/REPO` (licence badge and default branch),
`repos/OWNER/REPO/commits?per_page=1` (SHA),
`repos/OWNER/REPO/contents/LICENSE` (licence text),
`repos/OWNER/REPO/contents/...` (file paths and sizes).

Open questions that only the device can answer:

- Does webOS 3.0's native HLS expose a usable `video.seekable` range for live media
  playlists? If not, item 8 must degrade to no DVR bar.
- Does the E6V accept `registerScreenSaverRequest` from a homebrew app, and what is
  the exact reply shape? Item 3 is small but must be confirmed on firmware 05.70.45.
- Do provider master playlists commonly include `EXT-X-MEDIA` audio groups that the
  engine cannot switch? Item 1's variant filter assumes they do; the fallback is to
  keep the current static media URL.
- Stalker requires a header relay. If the companion is not acceptable as a runtime
  dependency, item 12 is not shippable in this app's current architecture.

No upstream code was run, and no claim about runtime behaviour on the TV is made
beyond what the local `js/channels.js` and README already document.
