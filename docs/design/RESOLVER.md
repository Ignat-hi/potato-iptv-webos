# RESOLVER — in-app stream autoresolver and custom channels

Status: design + implementation for roadmaps §15/§16 UX program (lane `ux-resolver`).
Files: `js/resolver.js`, `js/customchannels.js`, `tests/resolver.test.js`,
`tests/customchannels.test.js`, this document. No existing file was edited by this lane;
`js/app.js`, `index.html` and `css/style.css` stay with the integration lane.

## 1. Problem

The roster can contain the same channel several times — under a quality suffix
(`НТВ`, `НТВ HD`, `нтв (1080p)`), from the config, from an M3U playlist, from Xtream, or
from a user-created channel. Each copy has one or more stream URLs. Today `app.js` plays
the one URL that `playlist.resolveStream` picks and, when it dies, walks the `alt` list of
that single roster row. If the working copy of the channel sits in another row, it is never
tried.

The resolver fixes that without touching playback internals:

1. groups roster rows into logical channels (`normalized name + category`);
2. keeps every candidate URL of the group, deduplicated by exact URL, with a deterministic
   try-order;
3. probes candidates one at a time with an XHR GET of the playlist (`#EXTM3U`, timeout),
   records per-candidate result, and remembers the last working URL;
4. hands `app.js` the next candidate to play, including a user-pinned URL.

`js/customchannels.js` stores user-created channels and exposes them as virtual roster rows
with ids `custom:<n>`, so the same resolvers/dedupe/favorites machinery sees them as ordinary
channels.

## 2. Files and load order

Both modules are plain ES5 IIFEs with a single global, no dependency on each other:

```html
<script src="js/playlist.js"></script>
...
<script src="js/customchannels.js"></script>
<script src="js/resolver.js"></script>
<script src="js/app.js"></script>
```

`js/playlist.js` is only needed by the app integration (custom entries use the
`UNKNOWN_QUALITY` key `'0'` that `playlist.resolveStream` already supports). The modules
themselves do not call `playlist.js`.

Chromium 38 / webOS 3.0 constraints: `var`/`function` only, no `Promise`/`fetch`/`Map`/`Set`,
XHR only, `Array.prototype.indexOf` avoided in hot paths.

## 3. Data model

### 3.1 Channel identity

```
channelId = 'ch:' + normalizeName(name) + '|' + normalizeCategory(category)
```

`normalizeName`:

- trim, lowercase, `ё` → `е`;
- punctuation/separators (spaces, dashes, dots, commas, brackets, slashes, quotes, `№`,
  `#`, …) collapse to single spaces;
- a leading channel number (`^\d{1,4} `) is dropped — `001 НТВ` → `нтв`;
- trailing quality markers are dropped repeatedly: `1080p 720p 576p 480p 2160p`,
  `1080i 720i 576i 480i`, `2160 1080 720 576 480`, `4k 8k 2k`, `fhd uhd hd sd hdr
  hevc h264 avc mp2 ac3` — `НТВ HD` and `нтв (1080p)` → `нтв`;
- an empty result falls back to the lowercased raw name; if the name is still empty the
  roster row id is used (`#u1`), so two unnamed rows never collapse into one fake channel.

`normalizeCategory` does the same without the number/quality stripping.

Consequences, stated explicitly:

- Case, `ё/е`, punctuation and quality suffixes do **not** create a second channel.
- Different categories are **different** identities; an empty category is its own identity,
  it is not a wildcard.
- Genuinely different spellings (`NTV` vs `НТВ`) do **not** merge. Transliteration is not
  attempted on purpose: it is guesswork and can merge unrelated channels.

### 3.2 Display name/category of a merged group

All raw names of the group are ranked and the smallest wins:

1. shortest normalized form;
2. lexicographically smallest normalized form;
3. shortest raw form;
4. lexicographically smallest raw form.

So `НТВ` beats `НТВ HD`, and the result is identical for any ingest order (no
"first row wins"). Category uses the same rule among the non-empty raw categories.

### 3.3 Candidate

Each candidate is `{url, quality, source, priority, status, httpStatus, checkedAt}`:

- `url` — absolute HTTP(S) URL, length ≤ 4096, deduplicated by exact string;
- `quality` — parsed from the `streams` key (`'1080'` → 1080, `'0'`/`auto` → 0); when a
  duplicate URL appears with different keys, the highest non-zero quality wins;
- `source` — `stream` (declared streams / `url`), `custom` (row id starts with `custom:`),
  `alt` (`alt` array), `mp4` (`mp4` fallback);
- `priority` — index in try order, recomputed after every change;
- `status`, `httpStatus`, `checkedAt` — see §4.

Try order: user pin → last-good → source rank (`stream`/`custom` < `alt` < `mp4`) →
quality descending → declaration order → URL lexicographic. This is total and deterministic.

### 3.4 Dedupe and merge guarantees

- Channel groups merge by identity only (§3.1). Distinct channels are **never** merged by
  URL: `demo1`/`demo2`/`demo3` legitimately share one `mp4` fallback, and URL-based merging
  would collapse them into one channel.
- Inside a group, candidate dedupe is by exact URL. A duplicate keeps the lower source rank,
  the higher quality and the earliest declaration order.
- Statuses are persisted per URL (`candidates[url]`), not per array index, so re-ingest,
  reordering or a changed roster cannot attach a working status to the wrong stream. A
  candidate that probed `ok` stays `ok` after merging and after a reload.

## 4. Status vocabulary

| status | meaning | persisted |
|---|---|---|
| `untried` | never probed, or cleared by `reset()` | no (absence = untried) |
| `probing` | XHR in flight | no (a killed app must not restore "probing") |
| `ok` | HTTP 2xx and body starts with `#EXTM3U` (BOM/leading whitespace tolerated) | yes |
| `http` | response arrived, status outside 2xx | yes, with `httpStatus` |
| `timeout` | XHR hit `probeTimeoutMs` | yes |
| `fail` | network error / abort / exception / playback failure | yes |
| `invalid` | HTTP 2xx but the body is not an HLS playlist | yes |

Group summary for the UI: `ok` if any candidate is `ok`; `failed` if all candidates ended in
a bad status; otherwise `untried`.

Known-bad candidates are skipped while an untried or `ok` candidate remains in the current
pass. If only known-bad candidates are left, `next()` retries one per call (so a transient
CDN outage can recover) and finally reports `exhausted`.

## 5. `window.OrbitResolver`

```js
var resolver = window.OrbitResolver.create(storage, {
  key: 'orbit.resolver.v1',   // persistence key
  probeTimeoutMs: 8000,       // clamped 100..60000
  trustOkMs: 300000,          // 0..3600000; a fresh `ok` is delivered without
                              // re-probing (fast zapping). 0 = always re-probe
  probeMode: 'xhr',           // 'xhr' | 'none'
  probe: function (url, done) {},       // optional transport override
  XMLHttpRequest: constructor           // optional constructor override
});
```

`storage` is `{getItem, setItem, removeItem}` or `null`. Storage exceptions are swallowed;
the resolver keeps working in memory.

| method | result |
|---|---|
| `ingest(roster)` | rebuilds groups from an array of app-shaped rows: `{id, name, group/category, streams, url, quality, alt, mp4}`. Returns `{channels, candidates, skipped, ids}`, where `ids` maps roster row id → channelId. Rows without an HTTP(S) candidate are skipped. Safe to call again after the playlist/Xtream append; statuses/pins/last-good are re-applied from persistence. |
| `list()` | group snapshots `{id, name, category, appIds, candidates, ok, failed, status, lastGood, pin}`, sorted by normalized name/category. |
| `get(channelId)` | one group snapshot or `null`. |
| `idFor(appId)` | channelId for a roster row id (from the last `ingest`), `''` if unknown. |
| `listStreams(channelId)` | candidates in try order: `{url, quality, source, priority, status, httpStatus, checkedAt, pinned, lastGood}`. |
| `next(channelId, done)` | picks the next candidate, probes it, records the result; calls `done(error, pick)` with `{channelId, url, quality, source, priority, status, httpStatus, pinned, lastGood}`. A candidate whose persisted `ok` is younger than `trustOkMs` is delivered immediately without an XHR (fast zapping); older ones are re-probed. Failed probes continue to the next candidate inside the same call. Errors: `unknown-channel`, `no-candidates`, `exhausted`. Exactly one callback, ever. |
| `begin(channelId)` | starts a new attempt pass for the channel (clears in-memory "already handed out" marks, keeps probe results). Call on every channel selection. |
| `selectStream(channelId, url)` | pins a URL the user chose. Returns `false` for unknown channel/URL. Pin is persisted and ordered first. |
| `clearPin(channelId)` | removes the pin; `false` if there was none. |
| `lastGood(channelId)` | last URL whose playlist probe succeeded (or last `markPlaybackOk`), `''` otherwise. |
| `markPlaybackOk(channelId, url)` | call from the `playing` event; records last-good in `probeMode: 'none'` too. |
| `markPlaybackFailed(channelId, url)` | marks the candidate `fail`, clears last-good if it was that URL. Call from `onMediaFail` before `next`. |
| `reset(channelId?)` | clears probe statuses + last-good for one channel (returns 1/0) or all channels (returns group count). **Pins survive** — they are an explicit user choice, not a probe result. |

In `probeMode: 'none'`, `next()` hands candidates out in priority order without XHR
(`status: 'untried'`) and playback feedback (`markPlaybackOk` / `markPlaybackFailed`)
drives the ordering. This is the fallback for devices/CDNs where XHR is CORS-blocked but
`<video>` playback works — the probe would otherwise produce false negatives.

### 5.1 Why probing is playlist-level only

The probe validates: the URL is reachable over HTTP(S), the server answered 2xx, and the
body is an HLS playlist (`#EXTM3U`). It does **not** validate variants, segments, codecs,
DRM or geo-blocking at the segment layer. This is deliberate:

- segment checks multiply the probe into many requests and cannot run for every zap;
- the emulator's software decode differs from the TV, so a segment/codec verdict from the
  host is not authoritative for webOS 05.70.45;
- the real verdict is the app's own playback events (`loadedmetadata`, `canplay`,
  `playing`, watchdog), which already exist and are the final arbiter.

Segment-level validation is a **later device check**, not part of this module — see §9.

## 6. `window.OrbitCustomChannels`

```js
var custom = window.OrbitCustomChannels.create(storage, {
  key: 'orbit.customchannels.v1',  // persistence key
  max: 100                         // channel cap (clamped to >= 1)
});

custom.add({name, url, category, icon}) -> {ok:true, channel} | {ok:false, error}
custom.edit(id, {name?, url?, category?, icon?}) -> {ok:true, channel} | {ok:false, error}
custom.remove(id) -> boolean
custom.clear() -> number            // nextId is NOT reset
custom.count() -> number
custom.list() -> [{id, name, url, category, icon}]     // copies, creation order
custom.get(id) -> channel | null
custom.entries() -> [roster row]    // virtual rows for initChannels()
custom.entryFor(id) -> roster row | null
```

### 6.1 Validation

| field | rule | error |
|---|---|---|
| name | required, trimmed, no control chars, ≤ 64 chars | `name-required`, `name-invalid`, `name-too-long` |
| url | required, trimmed, `https?://…`, no whitespace/control chars, ≤ 2048 chars | `url-required`, `url-invalid`, `url-too-long` |
| category | optional, trimmed, no control chars, ≤ 48 chars | `category-invalid`, `category-too-long` |
| icon | optional, trimmed, no control chars, ≤ 512 chars | `icon-invalid`, `icon-too-long` |

Other errors: `limit` (max channels), `patch` (edit without an object), `not-found`.
A rejected `add`/`edit` changes nothing and does not write storage.

### 6.2 Virtual roster entries

```js
{
  id: 'custom:<n>',
  num: 0,                       // app assigns index+1
  name: '...',
  group: '<category>',
  logo: '<icon>',
  background: '#171009',
  streams: { '0': 'https://...' },
  alt: [], mp4: '', epg: null
}
```

`streams['0']` is `playlist.js`'s `UNKNOWN_QUALITY`, so `playlist.resolveStream` returns the
URL for any requested quality (AUTO badge). Custom channels are native-engine by default;
the resolver treats their candidates as source `custom`.

`icon` is passed through as `logo`; whether it renders as a bundled PNG path or an emoji is
the branding lane's concern. The raw value is available via `list()`/`get()`.

### 6.3 Ids

`custom:<n>`, `n` monotonically increasing, starting at 1. Ids are **never reused**, even
after `remove()`/`clear()`, because favorites, EPG matching and resolver pins may still refer
to the removed id. On load `nextId` is `max(storedNextId, maxStoredId + 1)`.

## 7. Persistence

### 7.1 `orbit.resolver.v1`

```json
{
  "v": 1,
  "channels": {
    "ch:нтв|федеральные": {
      "lastGood": "https://...",
      "pin": "https://...",
      "u": 1730000000000,
      "candidates": {
        "https://...": { "s": "ok", "h": 200, "t": 1730000000000 }
      }
    }
  }
}
```

- Only non-`untried`, non-`probing` statuses are written.
- A record is created/updated on every probe result, pin, playback result and reset.
- `u` is the touch time used for LRU eviction: at most **512** channel records are kept.
- Corrupt JSON or a foreign `v` is ignored (empty state), never thrown.
- Records for channels temporarily absent from the roster are kept (a playlist may not have
  loaded yet); ingest re-applies them when the channel comes back.
- Statuses are keyed by full URL, capped at 4096 chars; candidate lists themselves are not
  capped, so merging never drops a candidate.

### 7.2 `orbit.customchannels.v1`

```json
{
  "v": 1,
  "nextId": 3,
  "channels": [
    { "id": "custom:1", "name": "Мой канал", "url": "https://...", "category": "Свои", "icon": "📺" }
  ]
}
```

On load: corrupt JSON/foreign `v` → empty; malformed records (bad id, bad name/url/category/
icon) are skipped; duplicate ids keep the first; the list is capped at `max`; `nextId` is
recomputed as above.

## 8. `app.js` integration contract (for the integration lane)

This lane did not edit `app.js` or `index.html`. The exact wiring follows; line numbers are
deliberately omitted because those files are owned and changing in parallel.

### 8.1 Boot

```js
var RESOLVER = null;
var CUSTOM = null;

function resolverStore() {
  try { return window.localStorage; } catch (e) { return null; }
}

function resolver() {
  if (!RESOLVER && window.OrbitResolver) {
    RESOLVER = window.OrbitResolver.create(resolverStore(), {
      key: 'orbit.resolver.v1',
      probeTimeoutMs: 8000,
      trustOkMs: 300000
      /* probeMode: 'none' — only if XHR probes are CORS-blocked on the device */
    });
  }
  return RESOLVER;
}

function customChannels() {
  if (!CUSTOM && window.OrbitCustomChannels) {
    CUSTOM = window.OrbitCustomChannels.create(resolverStore(), {});
  }
  return CUSTOM;
}
```

### 8.2 Roster: custom rows before normalization

In `initChannels()` build the raw array as `ORBIT_CHANNELS.concat(customChannels().entries())`
before `normalizeChannel`. Custom rows keep their `custom:<n>` ids, so favorites and the
resolver address them like any other channel. At the end of `initChannels()`, and again after
the M3U/Xtream append (`addChannelsFromPlaylist` / after `startXtream`), call:

```js
var info = resolver().ingest(S.channels);
```

`ingest` is idempotent and re-applies persisted statuses, so calling it more than once is
cheap and safe. `info.ids[channel.id]` (or `resolver().idFor(channel.id)`) gives the
resolver channel id for a roster row.

### 8.3 Selecting a channel: begin a new attempt pass

In `selectChannel(i)`, after `S.channel = i`:

```js
var rid = resolver().idFor(S.channels[i].id);
if (rid) { resolver().begin(rid); }
```

`begin` clears only the "already handed out" marks. Do **not** call `reset` on a zap — it
would erase probe history and last-good. `reset` belongs to the error card's explicit
"retry" action.

### 8.4 `onMediaFail`: resolver.next, then playback retry

The current chain (`fallbackFor` over `alt` + `mp4`) stays as the last line of defence.
Proposed flow:

```js
function onMediaFail() {
  /* ... existing debounce/override/currentChannel guards ... */
  var ch = currentChannel();
  var r = resolver();
  var rid = r ? r.idFor(ch.id) : '';
  var failedUrl = /* v.currentSrc || v.src, already computed above */ '';

  if (r && rid) {
    if (failedUrl) { r.markPlaybackFailed(rid, failedUrl); }
    var token = S.channel;                 /* the viewer may zap during the probe */
    r.next(rid, function (error, pick) {
      if (S.channel !== token || S.override) { return; }
      if (!error && pick) {
        toast('Пробуем резервный поток');
        if (engineFor(ch, pick.quality) === 'mse') {
          playMse(pick.url, 0);
        } else {
          loadUrl(pick.url);
        }
        return;
      }
      playLegacyFallback(ch);              /* existing alt/mp4 chain */
    });
    return;
  }
  playLegacyFallback(ch);                  /* existing behaviour */
}
```

Order of responsibility:

1. `markPlaybackFailed` records the failure so a reload does not retry the same dead URL;
2. `next` walks the remaining candidates, probes playlists, and returns the first `ok`;
3. only when the resolver is exhausted does the legacy `alt`/`mp4` chain run;
4. then the existing `showError('поток не отвечает')` card.

The `token` guard is required: `next` is asynchronous (XHR), and a channel change during the
probe must not start playback of the previous channel.

On the `playing` event call `resolver().markPlaybackOk(rid, currentPlaybackUrl)`. It is
optional in `probeMode: 'xhr'` (a successful probe already set last-good) and required in
`probeMode: 'none'`.

### 8.5 Quality and engine

`pick.quality` is the honest quality parsed from the streams key (0 = unknown). Use it
exactly like `res.quality` today: `engineFor(ch, pick.quality)` picks MSE vs native, and the
banner shows `pick.quality || S.quality`. Never route an HEVC/MP2 candidate through MSE —
that rule is `engineFor`'s, and the resolver must not bypass it.

### 8.6 User pin and status in the stream panel

The stream picker (integration/UX lane) renders `listStreams(rid)` ordered as returned:

- `status` badge: `ok` → «работает», `http` → `HTTP <httpStatus>`, `timeout` → «таймаут»,
  `fail` → «сеть», `invalid` → «не HLS», `untried` → «не проверен»;
- a pin action calls `selectStream(rid, url)`; the pinned row moves to the top and is used
  first by `next`; "unpin" calls `clearPin(rid)`.

Because the pin is persisted per URL, a user choice survives roster reloads, but a candidate
URL that disappears from the roster is simply absent until it returns (the pin value is kept
in storage).

### 8.7 Error-card retry

`retry()` for the direct stream (not `S.override`) should call
`resolver().reset(rid)` before `playCurrent(false)`. That clears dead statuses for this
channel, keeps the user pin, and makes `next` start from the top with last-good cleared.
Archive/catch-up (`S.override`) keeps its current behaviour: it is a fixed URL, not part of
the resolver's candidate chain, and `onMediaFail` already shows the archive error directly.

### 8.8 Quality of service

- **Fast zapping.** A candidate with a persisted `ok` younger than `trustOkMs` (5 min) is
  returned without an XHR; the next zap to the channel starts playing immediately. A stale
  `ok` is re-probed; a `ok` that no longer plays is demoted by `markPlaybackFailed`.
- **Last-good first.** The working URL is tried before higher-quality untried candidates, so
  the usual channel switch pays no discovery cost while a better quality is still available
  for a later pass.
- **Bounded work.** `next()` probes at most one candidate per candidate slot; a channel with
  N candidates does at most N probes per pass, each capped by `probeTimeoutMs` (8 s).
  Duplicate URLs never re-probe because they are merged to one candidate.
- **User pin wins.** A pinned stream is always first; the viewer's choice is never overridden
  by quality sorting or last-good.
- **No stored payloads.** Only statuses/timestamps are persisted; playlist bodies are read for
  the `#EXTM3U` check and released. Storage stays tiny on the TV.
- **False-negative escape hatch.** If the device's XHR is CORS-blocked for provider CDNs, use
  `probeMode: 'none'`: candidates are ordered deterministically and playback feedback
  (`markPlaybackOk` / `markPlaybackFailed`) supplies the verdict.
- **Zap race guard.** `next` is asynchronous; the integration's `S.channel` token check
  prevents a probe that finishes after the viewer zapped from starting the old channel.
- **Legacy chain preserved.** If every candidate is exhausted, the existing `alt`/`mp4`
  fallback and the «сигнал потерян» card still run; the resolver never removes a playback
  path.

## 9. Deferred: segment-level validation on the device

Explicitly out of scope here, to be done as a device check on webOS 05.70.45 (not in the
emulator, whose software decode and CORS behaviour differ):

1. After `next()` returns a playlist-probed candidate, fetch the first segment with an XHR
   `Range: bytes=0-187` (or parse the first segment URI from the media playlist):
   - MPEG-TS: first byte must be `0x47` (sync byte), payload must not be all zeros;
   - fMP4: box header containing `ftyp`/`styp`/`moof`;
   - a segment that 403s/404s/timeouts downgrades the candidate even though the playlist
     was fine.
2. Optionally derive codec from `#EXT-X-STREAM-INF` `CODECS` and refuse to label
   HEVC/MP2 candidates as MSE-playable (the `hw-decode` research verdict).
3. Record the result under a new status (e.g. `segment-ok` / `segment-fail`) in a schema
   version bump; do not overload the existing statuses.

Until that device run happens, the app's playback events and 45 s watchdog remain the real
segment/codec validation, and the resolver only orders and records candidates.

## 10. Verification

```bash
node tests/resolver.test.js ./js/resolver.js                 # 123 checks, 0 failed
node tests/resolver.test.js ./js/resolver.js --self-test     # 26/26 mutants caught
node tests/customchannels.test.js ./js/customchannels.js     # 104 checks, 0 failed
node tests/customchannels.test.js ./js/customchannels.js --self-test  # 18/18 mutants caught
```

The sabotage pass proves the tests fail when the code is broken one place at a time:
case/`ё`/quality/leading-number normalization, category in the identity, deterministic name
choice, URL dedupe (duplicates kept twice, candidates lost, best quality lost), 2xx and
`#EXTM3U` validation, timeout vs failure, last-good and pin ordering, attempted marks,
known-bad skipping, status persistence, reset, playback-failure bookkeeping, schema version
gate, non-HTTP filtering, pinned persistence, HTTP-status persistence, last-good on success,
`probeMode: 'none'`, the `trustOkMs` fast path, plus custom-channel URL/name/cap validation,
trimming, id reuse, remove,
save, schema version, loader dedupe/junk/caps, virtual-entry shape, list copies, edit
validation, icon cap and storage-failure tolerance.

Both new modules and both test files pass ESLint and JSHint individually
(`eslint js/resolver.js js/customchannels.js tests/resolver.test.js tests/customchannels.test.js --max-warnings 0`,
`jshint <same files>`). The full repo lint gate is owned by the integration lane and is red
only for files owned by other lanes at the time of writing.
