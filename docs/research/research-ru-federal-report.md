# RU federal channels — verified direct HLS (webOS 3.0 / firmware 05.70.45)

Date: 2026-12-07
Scope: Первый канал, Россия-1, ТВ Центр, Звезда, РЕН ТВ, Мир, ОТР (NTV is another lane).
Target: native `<video>`, HLS v3 media playlists, MPEG-TS H.264+AAC, no proxy, no Referer/Cookie.

## Method

Every URL was requested DIRECT (no proxy) with the exact TV UA
`Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/5.2.1 Chrome/38.0.2125.122 Safari/537.36 WebAppManager`
and empty Referer/Cookie. Acceptance: HTTP 200 + `#EXTM3U`; media playlist (no
`#EXT-X-STREAM-INF`); `#EXT-X-VERSION` <= 3; no `#EXT-X-MEDIA:` / `#EXT-X-MAP:` / `.m4s` /
`#EXT-X-I-FRAME-STREAM-INF` / `#EXT-X-INDEPENDENT-SEGMENTS`; first segment 200 starting
`0x47`; codecs from PMT/ffprobe (H.264 0x1B, AAC 0x0F, MP2 0x03/0x04). All live URLs were
re-checked at 2026-12-07 ~06:50 UTC: 11/11 answered 200 / VERSION 3 / zero forbidden tags.
Frames were extracted with ffmpeg and the channel bug confirmed visually.

## Verified streams

### Первый канал

- [Первый канал — 1024x576 H.264+AAC (primary)](https://streaming.thestream.cyou/live/210-req_offset_28000000-req_window_0-1k_v3.m3u8) — 200, V3, media; first segment 200 / `0x47`; ffprobe h264 1024x576 + aac; live (MEDIA-SEQUENCE advances on refetch); tokenless; frame shows the 1TV bug and `1TV.LIVE`.
- [Первый канал — 426x240 H.264+AAC (low)](https://streaming.thestream.cyou/live/210-req_offset_28000000-req_window_0-3k_v3.m3u8) — same host/chain and same gate results; ffprobe h264 426x240 + aac; tokenless.

### Россия-1

- [Россия-1 — 1280x720 H.264+AAC (official VGTRK)](https://live.smotrim.ru/vgtrk/0/russia1-hd/720p.m3u8) — 200, V3, media; segment 200 / `0x47`; ffprobe h264 1280x720 + aac; tokenless; official smotrim host.
- [Россия-1 — 1920x1080 H.264+AAC (official, higher res)](https://stream.smotrim.ru/hls2/russia_hd/playlist_6.m3u8) — 200, V3, media; segment 200 / `0x47`; ffprobe h264 1920x1080 + aac; tokenless.

### ТВ Центр

- [ТВ Центр — 854x480 H.264+AAC](https://tvc-hls.cdnvideo.ru/tvc-res/smil:vd9221.smil/3233871a6f9cca31b9eb8379ae7d3f61--tvc-res--vd9221_480p--tracks-v1a1--mono.m3u8) — 200, V3, media; segment 200 / `0x47`; ffprobe h264 854x480 + aac; frame shows the ТВЦ bug; no client token — the CDN appends its own `hls_proxy_host` routing param to segment URIs. The old `?hls_proxy_host=...` query on the playlist URL is unnecessary (tested: identical playlist with and without it).

### Звезда

- [Звезда — 1920x1080 H.264+AAC (official)](https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_hdhigh.m3u8) — 200, V3, media; segment 200 / `0x47`; ffprobe h264 1920x1080 + aac; tokenless; official tvzvezda host.
- [Звезда — 1024x576 H.264+AAC (official, lighter)](https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_sdhigh.m3u8) — 200, V3, media; segment 200 / `0x47`; ffprobe h264 1024x576 + aac; tokenless.

### Мир

- [Мир — 1920x1080 H.264+AAC](http://hls.mirtv.cdnvideo.ru/mirtv-parampublish/mirtv_2500/tracks-v1a1/mono.ts.m3u8) — 200, V3, media; segment 200 / `0x47`; ffprobe h264 1920x1080 + aac; tokenless. HTTP only: the host has no TLS listener (https attempt fails).

### ОТР

- [ОТР — 720x576 H.264+MP2 (amber: no AAC)](http://31.148.5.241/kanal_9/tracks-v1a1/mono.ts.m3u8) — 200, V3, media; segment 200 / `0x47`; PMT/ffprobe h264 720x576 + MPEG-1 Layer II audio (no AAC — fails that one gate); tokenless; empty Referer OK; frame shows the ОТР bug.

### РЕН ТВ

- [РЕН ТВ — 720x576 H.264+MP2 (amber: no AAC)](http://31.148.5.241/kanal_11/tracks-v1a1/mono.ts.m3u8) — 200, V3, media; segment 200 / `0x47`; h264 720x576 + MP2; tokenless; frame shows the РЕН bug with «Загадки человечества».

### Первый канал — fallback

- [Первый канал — 720x576 H.264+MP2 (amber: no AAC)](http://31.148.5.241/kanal_1/tracks-v1a1/mono.ts.m3u8) — 200, V3, media; segment 200 / `0x47`; h264 720x576 + MP2; tokenless.

## Rejected / dead

- [NTV vitrina 1tvch](https://cdn.ntv.ru/vitrina18/index.m3u8) — 403 with empty Referer; 200 only with `Referer: https://www.ntv.ru/`. TV sends no Referer, so the whole vitrina set is unusable; the ntv.ru/air map assigns vitrina2/3/9/10/15/19 to Звезда/Мир/РЕН/Россия-1/ТВЦ/ОТР.
- `https://stream.1tv.ru/1tv.m3u8` — 404; `https://stream.1tv.ru/live/index.m3u8` — 404 after 302. The official 1TV player uses `stream.1tv.ru/api/playlist/*.json` with short-lived sessions and expiring `e=` signatures (DASH-only for desktop). Excluded: expiring tokens.
- `https://45.153.24.78/1TV/index.m3u8` — HTTP 503 `too_many_per_one_media`.
- `https://stream8.cinerama.uz/1020/tracks-v1a1/mono.m3u8` — redirect to a blocked host; not playable.
- `http://s7.merlive.am/pervyj/index.m3u8`, `http://s7.merlive.am/Rossia1/index.m3u8`, `http://s7.merlive.am/RENTV/index.m3u8`, `http://s7.merlive.am/Zvezda/index.m3u8` — HTTP 403.
- `http://31.148.48.15/Pervii_kanal_HD/index.m3u8` (also Mir, Rossiya_1, REN-TV, OTR on that host) — connect timeout; host down.
- `https://zabava-htlive.cdn.ngenix.net/hls/CH_RUSSIA1/variant.m3u8` — media playlist with `#EXT-X-ENDLIST`, 4-segment loop, not live. Same pattern for CH_TVC/CH_RENTV/CH_OTR/CH_MIR.
- `https://cdn4.skygo.mn/live/disk1/MIR/HLSv3-FTA/MIR.m3u8` — served variant contains `#EXT-X-INDEPENDENT-SEGMENTS`; forbidden by the webOS 3 gate.
- `https://streaming.televizor-24-tochka.ru/live/22.m3u8` (also /live/5.m3u8, /live/13.m3u8) — 301 then 403.
- `https://fs.uplink.kz/tvc/mono.m3u8?token=***` — query token (masked); MP2 audio; excluded.
- `https://stitch.teletarget.ru/vintera/tvcsd/index.m3u8` — MPEG-TS with MP2 audio; fails the AAC gate.
- `http://hls.mirtv.cdnvideo.ru/.../playlist.m3u8` variants mirtv2/mirtv3/mirtv7 — alternate CDN edges, not needed; the `mirtv_2500` media URL is the verified one.

## Recommendations

1. Default map: the seven green URLs (Первый 1k, Россия-1 720p with russia_hd as alternate, ТВЦ, Звезда hdhigh/sdhigh, Мир). They passed every platform gate tokenless and with empty Referer.
2. Keep ОТР, РЕН and the `31.148.5.241` Первый fallback as amber fallbacks only: video is H.264 but audio is MP2, which some webOS 3 builds will not decode. Device-test before shipping them as primary.
3. Prefer https; only Мир and the `31.148.5.241` hosts are HTTP-only and have no TLS alternative.
4. Do not use NTV vitrina (Referer-gated) or mediavitrina/1TV/REN official APIs (checksums, ~7-day expiring tokens) for a native `<video>` path.
5. thestream.cyou is the only verified tokenless Первый source; watch it for rotation. The `0-3k_v3` variant is the low-bitrate fallback on the same chain.
