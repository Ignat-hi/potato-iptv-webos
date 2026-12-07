# Hardware decoding on the LG OLED55E6V (webOS 3.0): MP2 audio, H.264, HEVC

Research note for the Orbit IPTV app. Web research plus local repo evidence; no code was changed,
nothing was run on the TV.

- **Device**: LG OLED55E6V, 2016 OLED, webOS TV 3.0, firmware 05.70.45, Chromium 38.0.2125.122 /
  QtWebEngine 5.2.1. App is a packaged ES5 web app (`file://`), native `<video>` HLS plus an
  experimentally available MSE path via hls.js 0.14.17.
- **Question**: can the set hardware-decode MP2 (MPEG-1 Layer II) audio and H.264/HEVC video, and
  through which pipeline (native platform HLS vs MSE)?
- **Method**: official LG developer docs (webOS 3.0 format tables, streaming/DRM spec, mediaOption
  reference), webOS OSE LS2 API docs, Chromium source + release history, hls.js sources, homebrew
  projects (jellyfin-webos-native, webos-tvheadend) and LG/Jellyfin forum threads as corroboration.
  Every claim is tagged with a numbered source from §8 and a confidence level. Anything that could
  only be settled on the device is marked **UNVERIFIED** and is covered by the probe plan in §6.

---

## TL;DR

| Codec / container | Verdict | Confidence |
|---|---|---|
| **HEVC (H.265) video, Main/Main10, up to 2160p60** | Hardware-decoded by the TV. Officially in the webOS 3.0 table at 4096x2160@60, L5.1, 50 Mbps. Native `<video>` is the only route. | High (decode), Medium (over HLS on 3.0) |
| **HEVC via MSE / hls.js** | Impossible on this set. Chromium 38 predates HEVC in Chromium by ~8 years; `isTypeSupported('hvc1…')` will be false. | Very high |
| **H.264 (AVC) video** | Hardware-decoded, official table up to 1080p60 for this generation. Native and MSE both work; MSE H.264+AAC is proven on this exact TV. | High |
| **MP2 (MPEG-1 Layer II) audio in .ts** | Listed as supported by the platform (webOS 3.0 audio table). Decoding is done by the platform pipeline, not by the browser. Native path only. | High (decode), Medium (inside HLS on 3.0) |
| **MP2 via MSE / hls.js** | Impossible. Chromium's codec map has no MPEG-1 Layer II entry, and hls.js 0.14.17 does not transmux MP2. | Very high |
| **AAC (ADTS / LATM) audio** | Hardware-decoded, native and MSE. Proven on device in the MSE path. | High |
| **2160p + MP2 audio** | Out of spec: LG's UHD content rules allow only DD / DD+ / AAC audio at 2160p. Do not rely on it. | Medium |

Bottom line: **HEVC and MP2 are native-pipeline features of this TV, not browser features.** They can
work through `<video src="….m3u8">` and cannot work through MediaSource. The one thing still missing
is a device-verified confirmation that the 3.0 HLS demuxer accepts HEVC video and MP2 audio inside the
same HLS stream — §6 is a 15-minute probe that settles it.

---

## 1. What the E6V hardware and webOS 3.0 actually support

### 1.1 SoC and panel

The OLED55E6V is built on the **LG1312** SoC (4x ARM Cortex-A53), 3840x2160 panel, 100/120 Hz,
10-bit panel depth (S11). The 10-bit panel matters for HEVC Main10: the set can actually display
10-bit content rather than downconverting it to 8-bit.

Sources: S11 (display specification page for the exact model), S12 (LG E6 series spec sheet PDF).
The E6 spec sheet contains **no codec table** — it is a marketing sheet (brightness, HDR, ports), so
all codec claims below come from the webOS 3.0 developer documentation, not from the product sheet.

### 1.2 Video: HEVC is the 4K codec of this generation

LG's official webOS TV 3.0 "Video and Audio Format" page (S1) is the authoritative table for this
platform generation. For the 4K models of that generation it gives:

- **HEVC / H.265**: Main and Main10 profiles, up to **4096x2160@60p**, **Level 5.1**, **50 Mbps**.
- **H.264 / AVC**: High Profile, up to **1080p60** on this generation; 2160p H.264 is not part of the
  3.0 table — 4K playback is HEVC's job.

The same page, and the sibling per-version pages for 1.0/2.2/2.4/2.5 (S2), show the same structure:
the codec table is tied to the platform version, not to the individual panel. That is why the 3.0 page
is the correct reference for firmware 05.70.45.

Corroboration that HEVC decode on these sets is real and hardware-accelerated (not software): LG's
developer forum answer on HEVC in the browser states that HEVC playback works when the TV has a
hardware HEVC decoder, and that it is the platform media pipeline — not the HTML5 engine — that
decodes it (S19). This is a forum answer, so it is corroboration only, but it matches S1.

> **Practical reading**: HEVC Main/Main10 at 1080p and 2160p is decodable. Level 5.1 at 50 Mbps is
> generous for IPTV — typical broadcast HEVC is 4–12 Mbps at 1080p.

### 1.3 Audio: MP2 is explicitly listed for MPEG-TS

The webOS 3.0 audio table (S1) lists, for the **MPEG-TS / .ts** container, MPEG-1 Layer I and Layer II
audio — i.e. what the code calls "MP2" — alongside AAC (ADTS and LATM), AC-3 and E-AC-3. This is the
key official fact: **MP2-in-TS is a supported platform format on webOS 3.0**, not an accident.

Two independent corroborations:

- LG's own "supported video codecs for USB devices" help-library article for later model years lists
  MP2 explicitly in the `.ts` row (S10). It is a newer-model page, so it corroborates the container
  mapping rather than proving the 2016 set.
- The Jellyfin webOS client documentation keeps a per-codec compatibility table for LG TVs, and MP2
  appears there as a codec that LG sets can play natively while the browser stack cannot (S17).

The important asymmetry: MP2 is decoded by the **platform media pipeline** (the same component that
plays broadcast TV), not by Chromium. Chromium 38 has no MP2 decoder at all (§3.3).

### 1.4 The catch: 2160p has an audio whitelist

LG's UHD content guidance for this generation restricts audio at 2160p to **Dolby Digital, Dolby
Digital Plus and AAC**; MP2 is not on that list (S1, UHD rows; corroborated by the codec tables in
S10). So an MP2 stream is fine at 1080p and below, but a 2160p HEVC + MP2 stream is outside the
platform's declared envelope and should be treated as unreliable (confidence: medium).

### 1.5 Container and HLS behaviour on webOS 3.0

The platform plays HLS itself: an `<video>` element pointed at an `.m3u8` (or at a URL whose MIME type
is an HLS type) is handed to the media pipeline with `mediaTransportType = HLS`, and LG's guidance is
that this path gives the **best hardware decoding behaviour** — the platform demuxer (`hlsdemux` /
`tsdemux` in the GStreamer stack behind the media server) feeds the SoC decoders directly (S3, S4).

But webOS 3.0's HLS implementation is old and has documented holes (S3, S9):

- `EXT-X-MEDIA` (alternative audio renditions / separate audio playlists) is **not supported before
  webOS 3.5**.
- `EXT-X-INDEPENDENT-SEGMENTS` is ignored.
- `EXT-X-DISCONTINUITY` handling is PTS-based only from webOS 4.0.
- Audio and video segment durations must match; `MEDIA-SEQUENCE` must be consistent across variants of
  a master playlist.

This is not theory for this app: the repo already recorded that native `<video>` HLS hangs on master
playlists that contain `EXT-X-MEDIA` (local evidence L2). A master playlist with a separate audio
rendition is therefore a *worse* choice than a plain media playlist or a single-variant master.

The pipeline architecture (media server `umediaserver` -> GStreamer -> `decproxy` -> hardware decoder)
is documented for webOS OSE in the `com.webos.media` LS2 reference (S15) and matches the components LG
publishes in its open-source drop (S30). It is an architecture description, not a 3.0-specific
document — confidence medium, and it does not change any conclusion here.

---

## 2. App-level APIs on webOS 3.0: what can and cannot be forced

### 2.1 Native `<video>` + HLS

This is the only path that reaches the platform decoders. What the app controls:

- the URL (`<video src>`), which decides the container and lets the platform pick HLS;
- `mediaOption`, passed to the platform when the element starts loading (S4, S6);
- normal HTMLMediaElement API (`play()`, `currentTime`, `volume`, `error`).

What the app does **not** control: which decoder is used, or whether hardware decoding is enabled.
There is no documented switch for that.

### 2.2 `mediaOption`: documented fields vs. the undocumented buffering knobs

The documented `mediaOption` parameter set (S4, S6) covers:

- `mediaFormat` — `type` (video / audio / image), `mode`, and size/bitrate hints such as `maxWidth`,
  `maxHeight`, `maxFrameRate`, `bps`;
- `adaptiveStreaming` — `maxWidth`, `maxHeight`, `bps` hints for the platform's adaptive streaming
  engine;
- `drm` — DRM system and license data;
- `playTime`, `startPlayback` and similar playback hints;
- `transmission` / buffer-related fields as listed in the API reference (S6).

**None of these declares a codec, and none of them forces hardware decoding.** They are hints to the
media pipeline about the *shape* of the stream (so it can pick an adaptive variant or reserve buffers),
not instructions about *which decoder* to instantiate. Any claim that `mediaOption` can "enable HEVC" or
"enable MP2" is unsupported by LG's documentation.

What does exist, and is widely used by homebrew, is an **undocumented** sub-object:
`option.bufferControl.bufferingMinTime` / `bufferingMaxTime`. The `webos-tvheadend` project
(GPL-3.0, behavior reference only — no code copied) passes `bufferingMinTime: 0` and
`bufferingMaxTime: 2` on webOS 3.x to make live streams start faster, and it also carries the 3.x
`play()`-promise workaround (S18; repo note L4). This changes buffering only. It is worth an A/B test
behind a flag, but it is not a codec switch.

### 2.3 `com.webos.media` over Luna

The LS2 service `com.webos.media` is documented for webOS OSE (S15): media load/play/unload and
related methods, with the media server owning the pipeline. On webOS **TV** 3.0, however, LG does not
publish `mediaInfo`, `setMediaOption` or `registerMediaEvent` as public app-facing APIs — they appear
in homebrew code, not in the developer documentation (S15, S16). LG's own app documentation steers
apps to the HTML5 media element and `mediaOption` rather than direct service calls (S4, S8).

A useful, undocumented diagnostic does exist: read the media id from the video element and subscribe
to the media service to receive a `sourceInfo` payload containing the negotiated codec, width and
height (S16, a homebrew gist). It is not needed for playback and is not guaranteed on 05.70.45, but it
is a good *probe* companion because it reports what the platform actually negotiated (§6).

### 2.4 Consequence

There is **no supported way to make the browser decode HEVC or MP2**. Those codecs live below the
browser, in the platform pipeline, and are reachable only through the native media element. This single
fact drives the whole integration recommendation in §7.

---

## 3. MSE on Chromium 38: why HEVC and MP2 are dead ends

### 3.1 What MSE on this set is

Chromium 38 (2014) ships the 2013–2014 Editor's Draft of Media Source Extensions. `MediaSource` and
`MediaSource.isTypeSupported()` exist and work: the repo's own device test proves
`isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2") === true` and that hls.js can drive it to
`readyState 4` with 528 decoded frames (L1, L2). So MSE is real here — for the codecs Chromium 38 knows.

`isTypeSupported()` answers exactly one question: *can this user agent demux and decode this MIME type
and codec string?* If the codec string is not in Chromium's codec map, the answer is `false`
regardless of what the hardware can do (S27). That is the mechanism that kills both codecs below.

### 3.2 HEVC: not before Chrome 107

Chromium gained HEVC hardware decoding only in **Chrome 107 (October 2022)** — roughly eight years after
Chromium 38 — and even then only where the platform provides a decoder (S13). The codec map in
`media/base/mime_util.cc` (now `mime_util_internal.cc`) is where `hvc1` / `hev1` are recognized (S14);
in the Chromium 38 tree that file has no HEVC entry at all.

Therefore on this TV:

```
MediaSource.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.B0"')  -> false
MediaSource.isTypeSupported('video/mp4; codecs="hev1.1.6.L93.B0"')  -> false
```

and no version of hls.js can change that: hls.js can only remux HEVC into fMP4 and hand it to MSE, and
MSE on Chromium 38 will reject the SourceBuffer. **HEVC over MSE is definitively impossible on this
set** (confidence: very high). Upgrading hls.js is pointless for the same reason.

### 3.3 MP2: no mapping, no decoder, no transmuxer

Three independent blockers, any one of which is fatal:

1. **Chromium's codec map has no MPEG-1 Layer II entry.** The audio codec table in `mime_util.cc` maps
   `mp4a` (AAC), `mp3`, `ac3`, `eac3`, `opus`, `vorbis`, `flac`, `pcm` and a few others; MPEG-1
   Layer I/II is absent (S14). `isTypeSupported('audio/mp4; codecs="mp4a.6B"')` (the MP4 object type
   for MPEG-1 audio) and any `mp2a` string return `false`.
2. **hls.js does not transmux MP2.** The TS remuxer in hls.js 0.14.x carries AAC (ADTS and LATM), MP3,
   AC-3 and E-AC-3 audio, and H.264 video; MP2 is not among them (S26). Even if Chromium had a decoder,
   hls.js would drop the audio track.
3. MSE requires a `SourceBuffer` whose MIME type Chromium accepts; with (1) there is no acceptable
   type string.

**MP2 over MSE is definitively impossible on this set** (confidence: very high).

### 3.4 EME / Widevine

webOS 3.0 exposes EME with Widevine Modular (the 2012 Editor's Draft vintage on this Chromium), and
LG's streaming/DRM specification lists the supported DRM systems per platform version (S3). This is
irrelevant for clear IPTV streams and does not affect any conclusion above, but it does mean the
absence of `MediaKeys`-related errors is not a useful signal in the probe.

---

## 4. Decision matrix

"Native" = `<video src>` through the platform HLS/TS pipeline. "MSE" = MediaSource + hls.js 0.14.17.

| # | Stream | Native `<video>` | MSE / hls.js | Recommended route | Confidence |
|---|---|---|---|---|---|
| 1 | H.264 + AAC, TS over HLS | Works (official table; de-facto on this TV) | **Works — proven on this TV** (L1, L2) | Native first; MSE fallback when native fetch stalls (the NTV case) | High |
| 2 | H.264 + MP2, TS over HLS | Very likely works (MP2-in-TS is an official 3.0 format; H.264 is native) | **No** (§3.3) | Native only. Never set `engine:"mse"` | Decode high / HLS medium |
| 3 | HEVC + AAC, TS over HLS | Very likely works (HEVC Main/Main10 is an official 3.0 format) | **No** (§3.2) | Native only | Decode high / HLS medium |
| 4 | HEVC + MP2, TS over HLS | Plausible, **not device-verified** — the two supported pieces have never been observed together in HLS on 3.0 | **No** | Native only, after the §6 probe | Medium |
| 5 | 2160p HEVC + MP2 | Out of the declared UHD audio envelope (only DD/DD+/AAC at 2160p) | **No** | Do not admit; mark out-of-spec | Medium |
| 6 | MP2-only audio stream | Likely works (platform audio pipeline) | **No** | Native `<audio>`/`<video>` without video track | Medium |

Notes on the matrix:

- "Medium" for HLS rows is not doubt about the decoder — it is doubt about the **3.0 HLS demuxer**
  accepting the combination in one stream. Rows 3 and 4 are exactly what §6 measures.
- Row 1's MSE result is the only codec pair actually observed on this television; it is the control for
  every other row.
- Row 5 matters for real playlists: a 4K HEVC channel with MP2 audio is the most likely place where a
  "supported codec" still fails.

---

## 5. Should the AAC-only gate be relaxed?

Current state in `tools/autofinder.py` (L3):

```
VIDEO_STREAM_TYPES = {0x01:"mpeg1video", 0x02:"mpeg2video", 0x1B:"h264", 0x24:"hevc"}
AUDIO_STREAM_TYPES = {0x03:"mp2", 0x04:"mp2", 0x0F:"aac", 0x11:"aac_latm", 0x81:"ac3", 0x87:"eac3"}
score_probe():  hevc -> -20,  mp2 -> -15,  tier = "green" if not flags else "amber"
emit_roster(..., min_tier="green")   # amber entries are dropped by default
```

So "green" today means H.264 + AAC, and everything else silently disappears from the roster. That was
correct while the only playback path was MSE. It is now too strict for the native path — but relaxing it
globally would be wrong, because an amber stream accidentally routed to hls.js fails 100% of the time.

**Recommendation — split the amber tier instead of lowering the green bar:**

1. **Keep `green = H.264 + AAC`.** It is the only pair with a proven MSE fallback, and that fallback is
   what saves streams whose native HLS fetch stalls (the NTV case, L2).
2. **Add `native_only: true` to amber entries whose only problem is `hevc` and/or `mp2`.** Emit them
   with `engine: "native"` and the codec list in the channel record. Never emit `engine: "mse"` for
   them; the app already respects `engine` when choosing a player (L2), so this is a data change, not a
   player change.
3. **Reject `hevc + mp2` at 2160p** (`out_of_spec` flag), per §1.4.
4. **Emit the amber roster** (`--min-tier amber`) for playlists where the native-only entries are
   wanted — e.g. the RU entries on 31.148.5.241 that motivated this question. They should appear as
   amber/native-only, not as green.
5. **Gate the whole relaxation on the §6 probe.** Until the probe passes, `hevc+mp2` stays out of the
   roster; `hevc+aac` and `h264+mp2` may be admitted as native-only at the operator's discretion because
   each of their two halves is independently documented.

This keeps the guarantee that "green" means "we have two working engines", while making the roster stop
hiding streams the TV can probably play.

---

## 6. Probe plan for the E6V

### 6.1 Samples (ffmpeg 9.1, verified present on the dev PC)

`ffmpeg` 9.1 with `libx264`, `libx265` and the `mp2` encoder is installed at
`%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe`. Generate four 12-second 720p25 samples with a
440 Hz tone, so a silent-but-playing result is distinguishable from a working one:

```bat
set FF=%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe
set V=-f lavfi -i testsrc2=size=1280x720:rate=25
set A=-f lavfi -i sine=frequency=440:sample_rate=48000
set T=-t 12

rem 1. control: H.264 + AAC (known good)
%FF% %V% %A% %T% -c:v libx264 -profile:v high -pix_fmt yuv420p -g 50 -b:v 3M ^
     -c:a aac -b:a 128k -f mpegts h264_aac.ts

rem 2. H.264 + MP2
%FF% %V% %A% %T% -c:v libx264 -profile:v high -pix_fmt yuv420p -g 50 -b:v 3M ^
     -c:a mp2 -b:a 192k -f mpegts h264_mp2.ts

rem 3. HEVC + AAC
%FF% %V% %A% %T% -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p ^
     -x265-params keyint=50:min-keyint=50:no-scenecut=1 -b:v 3M ^
     -c:a aac -b:a 128k -f mpegts hevc_aac.ts

rem 4. HEVC + MP2  (the decisive one)
%FF% %V% %A% %T% -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p ^
     -x265-params keyint=50:min-keyint=50:no-scenecut=1 -b:v 3M ^
     -c:a mp2 -b:a 192k -f mpegts hevc_mp2.ts
```

Then wrap each into HLS with plain media playlists — no `EXT-X-MEDIA`, 2-second segments, matching
audio/video durations, all of which are 3.0 requirements (§1.5):

```bat
for %F in (h264_aac h264_mp2 hevc_aac hevc_mp2) do (
  %FF% -i %F%.ts -c copy -f hls -hls_time 2 -hls_list_size 0 ^
       -hls_segment_filename %F%_seg%%03d.ts %F%.m3u8
)
```

Serve the directory over the LAN (`python -m http.server 8000`) and open it from the TV. If the platform
demuxer turns out to require CORS, use a tiny server that adds `Access-Control-Allow-Origin: *`; note
that this is a possible snag, not a known requirement, for the native pipeline.

### 6.2 Order of operations

**Step 0 (20 seconds, no samples): the isTypeSupported matrix.** Run it once in the app's dev console
and record the booleans. This permanently closes the MSE question:

```js
['video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
 'video/mp4; codecs="hvc1.1.6.L93.B0"',
 'video/mp4; codecs="hev1.1.6.L93.B0"',
 'video/mp4; codecs="avc1.42E01E, mp2a"',
 'audio/mp4; codecs="mp4a.6B"',
 'video/mp2t; codecs="avc1.42E01E,mp4a.40.2"'
].forEach(function (t) {
  console.log(t, MediaSource.isTypeSupported(t));
});
```

Expected per §3: `true, false, false, false, false, false`. If any HEVC or MP2 entry comes back `true`,
LG patched the codec map and §3 must be revisited — but there is no evidence of such a patch.

**Step 1 (the single decisive probe): `hevc_mp2.m3u8` on the native path, sound on.** This one stream
tests both open questions at once. If it plays with audio, rows 3 and 4 of the matrix are settled
together and the RU MP2 entries can be admitted native-only.

**Step 2 (only if step 1 fails): split the failure.** Play `hevc_aac.m3u8` and `h264_mp2.m3u8`.
- `hevc_aac` works, `h264_mp2` fails → the problem is MP2 inside HLS, not HEVC. Keep MP2 out of the
  roster, or transcode audio server-side.
- `h264_mp2` works, `hevc_aac` fails → the 3.0 HLS demuxer will not carry HEVC; HEVC is limited to
  non-HLS containers on this firmware.
- Both fail while `h264_aac` works → the 3.0 HLS demuxer is restricted to H.264+AAC; nothing can be
  relaxed.

**Step 3 (optional):** 2160p HEVC + MP2 to confirm the §1.4 out-of-spec prediction (heavy; only if a
real 4K MP2 channel is a candidate).

### 6.3 What to observe (and what each signal proves)

| Signal | Passing value | What it proves |
|---|---|---|
| `video.readyState` | `4` (HAVE_ENOUGH_DATA) | demux + decode pipeline is running |
| `video.videoWidth` | `1280` | **video** was decoded to frames, not merely parsed |
| `video.webkitDecodedFrameCount` | grows over 5 s | actual decode throughput (Chromium 38 property) |
| `video.currentTime` | advances | playback clock, not a frozen first frame |
| audible 440 Hz tone, `volume = 1`, not muted | heard | **audio** decoded — the only reliable MP2 check |
| `video.webkitAudioDecodedByteCount` | grows | audio decoder ran (supporting signal) |
| `video.error` | `null` | no MEDIA_ERR_DECODE / SRC_NOT_SUPPORTED |
| events | no `error`, no endless `stalled` | pipeline did not give up |

Two cautions:

- **Autoplay muting would fake a pass.** The app mutes for autoplay; the probe must unmute (a user
  gesture on the remote is enough) or the audio result is meaningless.
- **A frozen first frame is not a pass.** `readyState 4` with `videoWidth 1280` but a static image and a
  non-advancing `currentTime` means the decoder emitted one frame and stalled — record it as a fail.

Optional companion: the undocumented media-service `sourceInfo` subscription (S16) reports the codec,
width and height the platform actually negotiated. Useful as corroboration; not required, and not
guaranteed to exist on 05.70.45.

### 6.4 The emulator cannot answer this

The webOS TV emulator is an x86 virtual machine that decodes in software on the host CPU and has
historically not supported HLS playback on 3.x/4.0 (S3, S9). It is fine for UI work and for checking
that a failure is not an app bug, but a pass there says nothing about the E6V's hardware decoders or its
HLS demuxer. **Only the TV settles §6.2.** (Confidence: medium — the emulator's HLS limitation is
documented for the SDK era, but emulator builds vary.)

---

## 7. Integration recommendation for the app

1. **Native path is primary for live HLS, including HEVC and MP2.** This is the only route to the
   platform decoders (§2). Once §6 passes, no code change is needed to *play* such a stream — only a
   routing change so the app does not send it to hls.js.
2. **Never route `hevc` or `mp2` to MSE.** hls.js 0.14.17 cannot transmux MP2 and Chromium 38 cannot
   decode HEVC (§3). A stream with either flag must carry `engine: "native"`.
3. **Do not upgrade hls.js.** Newer hls.js needs newer MSE APIs and modern JS, and would still not
   decode HEVC on Chromium 38. 0.14.17 is the correct pin (L1).
4. **Keep the existing native→MSE fallback for H.264+AAC only** (the NTV stall case, L2). That is the
   one combination where MSE is a genuine rescue path.
5. **`mediaOption`: use only documented fields.** `adaptiveStreaming.maxWidth/maxHeight/bps` and
   `mediaFormat` hints are safe (S4, S6). The undocumented `bufferControl.bufferingMinTime/Max` should
   stay behind a debug flag and A/B tested; it changes startup buffering, not codecs (S18, L4).
6. **Prefer media playlists over master playlists on 3.0.** `EXT-X-MEDIA` is unsupported before 3.5 and
   is a known hang for this app (S3, L2). If a master playlist is unavoidable, select the variant URL
   directly.
7. **Codec-aware channel metadata.** Extend the roster output with `codecs` and `engine` (already
   respected by `js/app.js`), so the gate decision in §5 is expressed as data rather than special cases
   in the player.
8. **For MP2 channels, do not rely on muted autoplay.** If the UI starts muted, the operator cannot tell
   a silent MP2 failure from a muted TV; surface the audio state in the player UI or start with sound
   when the stream is flagged MP2.

---

## 8. Sources

Official LG / platform:

- **S1** — LG webOS TV 3.0, *Video and Audio Format*:
  https://developer.lge.com/webOSTV/develop/web-app/media/video-audio-30/
- **S2** — LG webOS TV, *Supported Media Formats* (per-version index):
  https://webostv.developer.lge.com/discover/specifications/supported-media-formats/
- **S3** — LG webOS TV, *Streaming Protocol and DRM* (HLS support, protocol/DRM matrix):
  https://webostv.developer.lge.com/develop/specifications/streaming-protocol-drm
- **S4** — LG webOS TV, *mediaOption parameter* (guide):
  https://webostv.developer.lge.com/develop/guides/mediaoption-parameter
- **S5** — LG webOS TV, *Resuming media with mediaOption*:
  https://webostv.developer.lge.com/develop/guides/resuming-media-with-mediaoption
- **S6** — LG webOS TV, *mediaOption parameter* (API reference):
  https://webostv.developer.lge.com/api/web-api/mediaoption-parameter/
- **S7** — LG webOS TV, *Backward compatibility* guide:
  https://webostv.developer.lge.com/develop/guides/backward-compatibility
- **S8** — LG webOS TV, *Luna service introduction*:
  https://webostv.developer.lge.com/develop/references/luna-service-introduction
- **S9** — LG webOS TV FAQ, *Can I develop an app using Smooth Streaming?* (HLS/streaming FAQ):
  https://webostv.developer.lge.com/common-page/faqs/streaming-can-i-develop-app-using-smooth-streaming/
- **S10** — LG Support, *LG TV supported video codecs for connected USB devices*:
  https://www.lg.com/us/support/help-library/lg-tv-supported-video-codecs-for-connected-usb-devices--20153095976198
- **S11** — DisplaySpecifications, *LG OLED55E6V* (LG1312 SoC, 10-bit panel):
  https://www.displayspecifications.com/en/model/ede1438
- **S12** — LG, *E6 Series Spec Sheet* (PDF, no codec table):
  https://www.lg.com/us/support/products/documents/E6_Series_Spec_Sheet_Updated_10112016.pdf
- **S15** — webOS OSE, *com.webos.media* LS2 API reference:
  https://www.webosose.org/docs/reference/ls2-api/com-webos-media/
- **S30** — LG open-source portal (published webOS components):
  http://opensource.lge.com/index

Chromium / web standards:

- **S13** — Phoronix, *Chrome 107 Released* (HEVC hardware decoding added):
  https://www.phoronix.com/news/Chrome-107-Released
- **S14** — Chromium source, `media/base/mime_util.cc` (codec map; now `mime_util_internal.cc`):
  https://chromium.googlesource.com/chromium/src/+/refs/heads/main/media/base/mime_util.cc
- **S27** — MDN, *MediaSource.isTypeSupported()*:
  https://developer.mozilla.org/en-US/docs/Web/API/MediaSource/isTypeSupported_static

hls.js:

- **S26** — hls.js repository (README, API docs, TS remuxer codec support):
  https://github.com/video-dev/hls.js

Homebrew / community (behavior reference, corroboration only):

- **S16** — aabytt gist, media id + `com.webos.media` `sourceInfo` subscription:
  https://gist.github.com/aabytt/bddbb1bcf031a050d89a89aeee3a6737
- **S17** — jellyfin-webos-native, *codecs.md* (LG TV codec compatibility table):
  https://github.com/HookedBehemoth/jellyfin-webos-native/blob/master/docs/codecs.md
- **S18** — WillinuX-Code/webos-tvheadend (GPL-3.0; `mediaOption` buffering behavior and 3.x
  `play()` workaround — behavior reference only, no code copied):
  https://github.com/WillinuX-Code/webos-tvheadend
- **S19** — LG developer forum, *HEVC browser support*:
  https://forum.webostv.developer.lge.com/t/hevc-browser-support/4382
- **S20** — LG developer forum, *Problem with playing some HLS streams in webOS*:
  https://forum.webostv.developer.lge.com/t/problem-with-playing-some-hls-streams-in-webos/7890
- **S21** — LG developer forum, *HLS live streaming playback not working on webOS TV*:
  https://forum.webostv.developer.lge.com/t/hls-live-streaming-playback-not-working-on-webos-tv/28161
- **S22** — LG developer forum, *Protocol/DRM for live stream*:
  https://forum.webostv.developer.lge.com/t/protocol-drm-for-live-stream/7352
- **S23** — Jellyfin forum, *webOS with hls.js*:
  https://forum.jellyfin.org/t-webos-with-hls-js
- **S24** — Jellyfin forum, *On the LG webOS TV the audio codec MP2 has been incorrectly transcoded*:
  https://forum.jellyfin.org/t-on-the-lg-webos-tv-the-audio-codec-mp2-has-been-incorrectly-transcoded
- **S25** — Jellyfin forum, *Transcoding fails for MPEG-1/MPEG-2 videos with MP2 audio*:
  https://forum.jellyfin.org/t-transcoding-fails-for-mpeg1-mpeg2-videos-with-mp2-audio
- **S28** — webkoding blog, *HLS on Samsung Tizen and LG webOS* (background):
  https://webkodingtheme.com/blog/hls-on-samsung-tizen-and-lg-webos

Local evidence:

- **L1** — `js/mseplayer.js`: `MSE_CODEC = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"'` (line 57),
  `supported()` (lines 85–95), device-test comment (lines 4–11: MANIFEST_PARSED, readyState 4,
  528 decoded frames, zero errors).
- **L2** — `js/channels.js` and `js/app.js`: native `<video>` stalls on the NTV stream while the byte
  relay + MSE path plays it; native HLS hangs on master playlists containing `EXT-X-MEDIA`; engine
  selection via `engine` / `OrbitMsePlayer.handles`.
- **L3** — `tools/autofinder.py`: `VIDEO_STREAM_TYPES` / `AUDIO_STREAM_TYPES`, `score_probe()`
  (hevc −20, mp2 −15, `tier = "green" if not flags else "amber"`), `emit_roster(min_tier="green")`.
- **L4** — `docs/PORTING.md`: `mediaOption` buffering behavior and the 3.x `play()` workaround are
  recorded as behavior of the GPL-3.0 reference; "do not copy code".

---

## 9. Unverified / open questions

1. **HEVC inside HLS on webOS 3.0 is not device-verified.** The decoder support is official (S1); the
   HLS demuxer's willingness to carry HEVC is inferred from the platform architecture and forum
   reports (S19, S20), not from an LG document. §6.2 step 1 settles it.
2. **MP2 inside HLS on webOS 3.0 is not device-verified.** MP2-in-TS is official (S1), but HLS adds a
   second demuxer stage whose behaviour for MP2 is undocumented. Jellyfin maintainers report MP2-in-HLS
   as problematic and disabled by default (S17, S23) — for newer TVs, which is suggestive, not proof.
3. **No public documentation of `com.webos.media` `setMediaOption` / `mediaInfo` /
   `registerMediaEvent` on webOS TV 3.0.** Only OSE docs (S15) and homebrew (S16) exist.
4. **LG may have patched Chromium's codec map** for the TV build; the `isTypeSupported` matrix in §6.2
   step 0 is the only way to know. No evidence of such a patch was found.
5. **The Jellyfin codec table (S17) is for newer LG TVs.** It was used only as corroboration that MP2 is
   a platform-level codec on LG sets, never as evidence for the 2016 model.
6. **The E6 spec sheet (S12) has no codec table**, so no product-sheet claim is made anywhere above.
7. **The exact H.264 ceiling for this generation** (1080p60 vs. any 2160p H.264 row) was not re-verified
   row-by-row on S1. It does not affect any verdict: every H.264 stream in scope is 1080p or below.
