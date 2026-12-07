# UI notes — quality menu, timewarp, 2160p sources

Status: implementation notes for the media-ui lane, 2026-12-07. The app is ES5 on
Chromium 38; everything below is implemented in `js/app.js`, `js/channels.js`,
`index.html`, `css/style.css` and covered by `tests/dom.smoke.js` /
`tests/app-integration.test.js`.

---

## 1. Quality menu: codec and bitrate per option

Each quality pill is two rows: the number (`1080p`) and the stream facts
(`H.264 3,2 Мбит/с · AAC 192 кбит/с`). Unknown fields print an em dash; a known
codec with an unknown bitrate prints the codec alone (`AAC`). A muxed TS master
playlist never publishes a separate audio bitrate, so audio shows codec-only
unless the roster or a live level declares `audioBitrate`. Nothing is invented.

Precedence, field by field:

1. **Roster config** — `variants[q] = { codec, audio, vbr, abr }` overrides the
   channel-level `codec/audio/vbr/abr`. Bitrates are kbps.
2. **Live hls.js** — `OrbitMsePlayer.levels()` (media-core): array of
   `{ height, bitrate, videoCodec, audioCodec, audioBitrate, current }`, bitrates
   in bps. Raw hls.js levels with `attrs.CODECS` are also accepted. Only a level
   whose `height` equals the menu quality is used, never a neighbouring one.
3. **Master playlist** — `metaUrl`, parsed best-effort by XHR when the CDN sends
   CORS headers. `RESOLUTION` selects the variant, `AVERAGE-BANDWIDTH` becomes
   the variant bitrate (falling back to `BANDWIDTH` when the average is absent),
   `CODECS` become video/audio codecs. Failure is cached and never retried for
   the same URL.

`AVERAGE-BANDWIDTH` is the whole variant (video + audio) averaged over the
playlist; HLS does not publish a separate video bitrate. The menu prints it as
the variant bitrate rather than splitting it into a number the provider never
declared.

Engine rule: HEVC or MP2 (or any codec other than H.264+AAC, or any quality above
1080p) means **native pipeline only**. `engine: 'mse'` in the roster cannot
override that. The 2160p pill is only selectable when the variant is HEVC and the
engine resolves to native; an MSE channel always caps at 1080p, and the settings
row plus the header badge show the effective quality, not the stored preference.

## 2. Timewarp for live MSE

UI: `#tw-bar` inside `#video-wrap` — `−10`, buffered-window seek/readout, `+10`,
`LIVE`. It is visible only on the player screen, outside the error card, while
the viewer paused, and only when the controller reports `canTimewarp()`.

Controller API consumed from `OrbitMsePlayer.create()` (js/mseplayer.js):
`pause()`, `resume()`, `isPaused()`, `seekTo(seconds)`, `goLive()`,
`buffer() -> {start,end,current,ahead,span}`, `canTimewarp()`. Every method is
feature-detected: an older `js/mseplayer.js` without the timewarp block plays
exactly as before, and the bar stays hidden.

Behaviour:

- Pause/resume (OK on the central key, OK on the seek bar, PLAY/PAUSE codes) goes
  through the controller when it is alive, otherwise straight to `<video>`.
- `−10`/`+10` clamp to `[start, end − 0.5]`; at the edges the toast says
  «Начало буфера» / «Прямой эфир» instead of pretending to seek.
- The readout shows `LIVE` when the delay is ≤ 2 s, otherwise
  `−M:SS · M:SS` (delay · buffered span).
- `LIVE` calls `goLive()`, resumes playback and leaves the bar.
- Remote: player `UP` → seek bar (only while visible) → `UP` to the header,
  `DOWN` back to the player buttons; `LEFT`/`RIGHT` move between the four
  controls; `BACK` returns focus to the player.

Native channels: pause/resume is the platform's own `<video>` pause; there is no
seek UI and none is faked. The platform buffer of the native HLS pipeline is not
exposed to the app, so timewarp remains an MSE-only feature.

## 3. Sources tested for 2160p HEVC (host probes, 2026-12-07)

| Source | Result | Verdict |
|---|---|---|
| `pb-ehs1glsha1juy.akamaized.net/Love_Nature_4Kp2160.m3u8` | 200, HLS v3 media playlist, 10 `.ts` segments, target 7 s; segment 200 (7,944,316 B); PMT `0x24` HEVC (pid 481) + `0x0F` AAC (pid 492); SPS 3840x2160, level 153 (L5.1), 4:2:0 | **accepted** (`love-nature-4k`, num 16) |
| `pb-ehs1glsha1juy.akamaized.net/Love_Nature_4Kp1080_1.m3u8` | 200, HLS v3 media playlist, `.ts`, hvc1.1.6.L120 | accepted as `alt` fallback (not used as the 1080 menu option) |
| `pb-ehs1glsha1juy.akamaized.net/Love_Nature_4K.m3u8` | 200, master: 3840x2160 BANDWIDTH 11718961, 1920x1080 ×2, 1280x720, `EXT-X-MEDIA:SUBTITLES` | metadata only (`metaUrl`), never played: native HLS on webOS 3.0 hangs on `EXT-X-MEDIA` masters |
| Bloomberg TV 2160 (`d8975dc3.wurl.com/.../0.m3u8`) | 200, TS, `hev1.1.1.L153.90`, 3840x2160 | rejected: HLS v6 (`platform_hls_version`), redirecting segment URLs |
| Apple `adv_dv_atmos/main.m3u8` | 200, hvc1 3840x2160 + AAC | rejected: fMP4 + `EXT-X-MEDIA` + HLS v6 |
| Apple `bipbop_adv_example_hevc/master.m3u8` | 200, HEVC | rejected: max 1080p, `EXT-X-MEDIA` |
| Unified `tears-of-steel-hevc.ism/.m3u8` | 200, HEVC | rejected: max 3360x1500, fMP4/`EXT-X-MEDIA`/v6 |
| Vodobox 4K | 200, 3840x2160 | rejected: H.264 (`avc1.640028`); the platform caps H.264 at 1080p |
| Bitmovin HEVC, Dolby Vision profile 5 | 403 | rejected: unavailable |
| ATK test streams | 200, TS | rejected: HLS v6 (`platform_hls_version`, `platform_independent`) |

CORS note: the Love Nature host did not send `Access-Control-Allow-Origin` in the
host probe, so the in-app master parse will usually fail on the TV. The declared
`variants['2160']` values (HEVC, 11,3 Мбит/с from the master's
`AVERAGE-BANDWIDTH`) are therefore the metadata shown even without the probe.

## 4. What still needs a real TV

- 4K HEVC decode and HDR handling on the E6V panel (the emulator decodes in
  software and cannot stand in for this).
- Whether the Akamai CDN serves `Love_Nature_4Kp2160.m3u8` to the TV's IP/region.
- Actual HLS buffering span for timewarp on the platform pipeline: `canTimewarp()`
  reports `video.buffered`, and only the device shows how much the MSE path
  really keeps (~2 min target).
- MP2/HEVC inside HLS via the native pipeline is covered by the device probe
  described in `docs/research/hw-decode-mp2-h264-hevc.md` §6.
