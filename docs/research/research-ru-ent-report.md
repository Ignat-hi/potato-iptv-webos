# Russian entertainment channels — direct HLS research

Date: 2026-12-07. Scope: free, directly playable HLS for webOS 3.0 (QtWebEngine 5.2.1 / Chromium 38).
Verification profile: UA `Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/5.2.1 Chrome/38.0.2125.122 Safari/537.36 WebAppManager`, empty `Referer`/`Cookie`, **no proxy**.
Gate applied: HTTP 200/206 + `#EXTM3U`; media playlist only (no top-level `#EXT-X-STREAM-INF`); `#EXT-X-VERSION <= 3`; no `EXT-X-MEDIA/MAP/I-FRAME-STREAM-INF/INDEPENDENT-SEGMENTS`, no `.m4s`; first segment HTTP 200 with first byte `0x47`; ffprobe shows H.264 video + AAC audio; channel identity confirmed by decoding a frame and reading the on-screen logo.

**Egress caveat:** checks ran from this machine's direct egress (Kazakhstan, AS39824). Sources that gate on RU IP (MediaVitrina, ngenix/zabava, televizor-24, cinerama) returned geo placeholders/403 from here and are listed as unusable rather than "dead".

**Token note:** no account credentials appear in this report. All URLs are public playback URLs. Two Rutube entries (marked `signed`) contain a CDN playback signature in the path; it is required for playback and expires 2026-12-14, so those two entries are not tokenless.

## Verified compliant (v3 media playlist, TS, H.264 + AAC)

| # | Channel | URL | Evidence |
|---|---------|-----|----------|
| 1 | ТНТ | `https://streaming.thestream.cyou/live/38-req_offset_28000000-req_window_0-1k_v3.m3u8` | 200; V3; media; seg 200 0x47; 1024x576 h264+aac; frame = ТНТ logo; tokenless |
| 2 | СТС | `https://streaming.thestream.cyou/live/296-req_offset_28000000-req_window_0-1k_v3.m3u8` | 200; V3; media; seg 200 0x47; 1024x576 h264+aac; frame = СТС; tokenless |
| 3 | Муз-ТВ | `https://streaming.thestream.cyou/live/618-req_offset_28000000-req_window_0-1k_v3.m3u8` | 200; V3; media; seg 200 0x47; 1024x576 h264+aac; frame = МУЗ logo; tokenless |
| 4 | 2x2 | `http://185.23.80.23:8080/2x2/tracks-v1a1/mono.ts.m3u8` | 200; V3; media; seg 200 0x47; 1920x1080 h264+aac; frame = 2x2; tokenless |
| 5 | Ю | `http://178.134.1.158:8081/U/tracks-v1a1/mono.m3u8` | 200; V3; media; seg 200 0x47; 1024x576 h264+aac; frame = Ю; tokenless |
| 6 | Карусель | `https://stream.smotrim.ru/hls2/karusel/playlist_2.m3u8` | 200; V3; media; seg 200 0x47; 1024x576 h264+aac; frame = Карусель; tokenless |
| 7 | РБК (576p) | `http://online-video.rbc.ru/cdnvideo/rbctvhd_576p/index.m3u8` | 200; V3; media; seg 200 0x47; 1024x576 h264+aac; РБК ticker; tokenless |
| 8 | РБК (720p) | `http://online-video.rbc.ru/cdnvideo/rbctvhd_720p/index.m3u8` | 200; V3; media; seg 200 0x47; 1280x720 h264+aac; tokenless |
| 9 | Дождь (720p) | `https://wl.tvrain.tv/transcode/ngrp:ses_all/chunklist_b2692000.m3u8` | 200; V3; media; seg 200 0x47; 1280x720 h264+aac; TVRAIN ticker; tokenless |
| 10 | ТВ-3 | `https://river-1.rutube.ru/stream/genetta-318.m9.rutube.ru/DpXbhGDSWQWW4iqdjyN9qQ/1797223914/7bf12d9c050f9a7ef3728db5730432ae/720p_stream.m3u8` | 200; V3; media; seg 200 0x47; 1280x720 h264+aac; frame = «3»; **signed, expires 2026-12-14** |
| 11 | Пятница | `https://river-1.rutube.ru/stream/genetta-406.ntv.rutube.ru/zZwWrd3bYDSyBrBFRrBuDQ/1797223914/9f87a9a0cecbe773be6fddcbd93585ac/720p_stream.m3u8` | 200; V3; media; seg 200 0x47; 1280x720 h264+aac; frame = Пятница!; **signed, expires 2026-12-14** |
| 12 | Культура / Россия-К | `https://river-1.rutube.ru/stream/genetta-421.ntv.rutube.ru/x-l1nJogVx0EYHSuLu6I3w/1797223975/d0c0d69362edfbe706cb82d973439bb5/720p_stream.m3u8` | 200; V3; media; seg 200 0x47; 1280x720 h264+aac; frame = РОССИЯ К; **signed, expires 2026-12-14** |

Extra verified alternative: Карусель via `https://streaming.thestream.cyou/live/232-req_offset_28000000-req_window_0-1k_v3.m3u8` (200, V3, 1024x576 h264+aac, tokenless).
Дождь 480p alternative: `https://wl.tvrain.tv/transcode/ngrp:ses_all/chunklist_b1628000.m3u8` (200, V3, 854x480 h264+aac; contains `#EXT-X-DISCONTINUITY`, which is not on the forbidden-tag list).

## Near-miss — clean v3 media playlists, but MP2 audio (fails H.264+AAC gate)

Host `http://31.148.5.241` (Streamer), all: 200, V3, media, seg 200 0x47, H.264 720x576, **audio `mp2`**, no endlist.

| Channel | URL |
|---------|-----|
| ТНТ | `http://31.148.5.241/kanal_19/tracks-v1a1/mono.ts.m3u8` |
| СТС | `http://31.148.5.241/kanal_13/tracks-v1a1/mono.ts.m3u8` |
| ТВ-3 | `http://31.148.5.241/kanal_15/tracks-v1a1/mono.ts.m3u8` |
| Пятница | `http://31.148.5.241/kanal_16/tracks-v1a1/mono.ts.m3u8` |
| Муз-ТВ | `http://31.148.5.241/kanal_20/tracks-v1a1/mono.ts.m3u8` |
| Культура | `http://31.148.5.241/kanal_6/tracks-v1a1/mono.ts.m3u8` |

Also MP2: `http://178.134.1.158:8081/CTC/tracks-v1a1/mono.m3u8` (СТС, 576p), `http://178.134.1.158:8081/RBK/tracks-v1a1/mono.m3u8` (РБК, 1080p), `http://tshift-1.telecoma.tv/sts/tracks-v1a1/mono.ts.m3u8` (СТС), `https://vod.tuva.ru/friday/tracks-v1a1/mono.ts.m3u8` (Пятница; master at `.../friday/index.m3u8`).

## Near-miss — video-only (audio is a separate `EXT-X-MEDIA` rendition, so master also fails gate)

- `https://stream.smotrim.ru/hls2/russia_k/playlist_5.m3u8` — 200, V3, media, seg 200 0x47, H.264 1920x1080, **no audio stream**. Same for `playlist_1..4` and `https://stream.smotrim.ru/hls3/russia_k/playlist_5.m3u8`.
- `https://live.smotrim.ru/vgtrk/0/kultura-hd/index.m3u8` is a master containing `#EXT-X-MEDIA` audio/subtitles; rejected at parse stage.

## Version-gate near-miss (content identical, playlist declares V5)

The same thestream.cyou feeds exist with `_v5`/`_v4`/`_v6` suffixes. `_v3` variants are verified compliant (used above). `_v5` URLs return `#EXT-X-VERSION:5` and were rejected by the gate even though payload is plain TS; do not use them in the webOS 3 profile.

## Dead / unusable / geo-blocked (checked, do not add)

- `https://zabava-htlive.cdn.ngenix.net/hls/CH_*/variant.m3u8` and `http://rt-*-htlive.cdn.ngenix.net/hls/CH_*/variant.m3u8` — 200 but redirect to a 4-segment VOD block (`rtk_block.m3u8`, `#EXT-X-ENDLIST`, duplicated index0.ts for every channel). Placeholder, not live. Affects CH_TNT/STS/TV3/PYATNIZZA/MUZTV/2X2/KARUSEL/U and all regional `CH_R0*` paths.
- `http://streaming.televizor-24-tochka.ru/live/19.m3u8` — 301 to `streaming.televizor24.cc`, then 403 (TV UA and Chrome UA).
- `https://streaming.thestream.cyou/live/18-...`, `.../19-...` — 403 (ТВ-3, Пятница not carried on this host; only 38/296/618/232/30 exist).
- `https://media.mediavitrina.ru/balancer/v3/karusel/karusel/streams.json` — 200 only with `player_referer_hostname` + Referer `player.mediavitrina.ru`; returns `georestrictions/karusel_vitrinatv_16x9_v2/index.m3u8` (KZ placeholder). RU-IP only.
- `https://stream3.cinerama.uz/1435/tracks-v1a1/mono.m3u8` — one 200 media response, then 302 to `stream8.cinerama.uz/blocked/index.m3u8`; unstable/geo-blocked.
- `http://online-video.rbc.ru/online2/rbctv.m3u8` — 302 to signed host `*.trbcdn.net/cdnvideo/rbctv.m3u8?e=...&t=...`; master playlist, token in query. Use the tokenless `/cdnvideo/...` paths above instead.
- `https://stream.russian-tv.com/stream?channel=tnt|sts|muztv|tv3` — master or 502; wrapper around thestream/cinerama, adds nothing.
- `https://bl.rutube.ru/livestream/<id>/index.m3u8?...` — masters with `#EXT-X-STREAM-INF`; media variants expire in 7 days (source of entries 10–12).
- 404/timeout/403: `176.118.197.101/*` (404), `45.153.24.78/TNT|STS` (404), `stream.mcquack.net/*` (403), `s7.merlive.am/*` (403), `flussonic.linkintel.ru/*` (timeout), `31.148.48.15/*` (timeout), `ott-cdn.ucom.am/*` (timeout), `fs.uplink.kz/*?token=onlinetv` (403), `cdn-01.bonus-tv.ru/u/playlist.m3u8` (403), `92.50.128.180/utv/1358` (403), `46.32.176.50/muztv` (timeout), `185.71.81.6:8080/20` (timeout), `178.124.179.122:8080/TB-3` (400), `uiptv.do.am/1ufc/701293058/playlist.m3u8` (404).

## Recommendations

1. Use tokenless entries 1–9 as the primary set for the webOS 3 profile; they satisfy every gate (media playlist, V3, TS, H.264+AAC).
2. Entries 10–12 (ТВ-3, Пятница, Культура) pass every gate but carry a 7-day Rutube path signature. Either refresh them via `https://rutube.ru/api/play/options/<video_id>/` on a schedule (video ids: ТВ-3 `7bf12d9c...`, Пятница `9f87a9a0...`, Культура `d0c0d693...`) or keep the MP2 fallbacks out of the default playlist.
3. Do not ship MP2 streams in the default AAC profile; keep them behind a "compatibility" flag only.
4. Keep the KZ/RU geo note: MediaVitrina and ngenix families will work for RU-IP clients but returned placeholders from this test network; they need separate RU verification before inclusion.
5. Verifier script used for all evidence: `C:\Users\Ignat\Downloads\hlsverify.py` (not part of the repo).
