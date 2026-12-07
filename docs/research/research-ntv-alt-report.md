# NTV / НТВ — alternative live sources (webOS 3.0 hunt)

Date: 2026-12-07 ~04:15–04:35 UTC.

Scope: VK Video/Live, OK.ru, Rutube, Smotrim, Dzen, MediaVitrina («Витрина ТВ») player, NTV's own CDN family.

Method: pages fetched via the local proxy `127.0.0.1:4444` (env `HTTP(S)_PROXY`); every stream candidate re-verified with `curl --noproxy '*'`, TV UA `Mozilla/5.0 (Web0S; Linux/SmartTV) ... WebAppManager`, empty Referer/Cookie. Segment check: TS sync `0x47`; PAT/PMT parsed manually (no ffprobe installed on host); PMT (PID `0xFFF`) lists `0x1B` PID 211 = H.264 and `0x0F` PID 221 = AAC. TTL: none — no `sig`/`expires`/token on any working URL.

## Verdict

At verification time there is **no live NTV simulcast** on VK, OK.ru, Rutube, Smotrim or Dzen. The only working public NTV live HLS is NTV's own CDN, exposed by the MediaVitrina player that ntv.ru embeds (`stream_key: ntv0_hd`).

**Blocker for the current gate:** every media playlist is returned `Content-Encoding: gzip` unconditionally. The repo autofinder treats a gzip manifest as unsuitable for webOS 3.0, so this family will be scored red/amber by that rule even though the tags and codecs pass. No non-gzip NTV HLS was found on any platform.

## Working URLs (official NTV CDN, ranked)

| # | URL | Quality | Avg bitrate | Status |
|---:|---|---|---:|---|
| 1 | `https://cdn.ntv.ru/ntv0_hd/tracks-v4a1/mono.m3u8` | 854x480 | 1.11 Mbps | 200, media, VERSION 3, TS, H.264+AAC, gzip |
| 2 | `https://cdn.ntv.ru/ntv0_hd/tracks-v5a1/mono.m3u8` | 640x360 | 0.83 Mbps | 200, media, VERSION 3, TS, H.264+AAC, gzip |
| 3 | `https://cdn.ntv.ru/ntv0_hd/tracks-v3a1/mono.m3u8` | 1024x576 | 1.56 Mbps | 200, media, VERSION 3, TS, H.264+AAC, gzip |
| 4 | `https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8` | 1280x720 | 2.44 Mbps | 200, media, VERSION 3, TS, H.264+AAC, gzip |
| 5 | `https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8` | 1920x1080 | 3.66 Mbps | 200, media, VERSION 3, TS, H.264+AAC, gzip |
| 6 | `https://cdn.ntv.ru/ntv0_hd/index.m3u8?filter.tracks=v4a1` | 480p master | — | 200, plain text, one `EXT-X-STREAM-INF`, no `EXT-X-MEDIA` |
| 7 | `https://cdn.ntv.ru/ntv0_hd/index.m3u8?filter.tracks=v5a1` | 360p master | — | 200, plain text, one `EXT-X-STREAM-INF`, no `EXT-X-MEDIA` |

Rejected: `https://cdn.ntv.ru/ntv0_hd/index.m3u8` (unfiltered) — 200 plain master but contains `#EXT-X-MEDIA:TYPE=SUBTITLES`, i.e. fails the `#EXT-X-MEDIA` gate. Do not ship.

## Per-URL verification evidence

- Media playlists: `200 application/vnd.apple.mpegurl`; `#EXT-X-VERSION:3`; `#EXT-X-TARGETDURATION:6`; 4 segments x 6 s; absolute `https://cdn.ntv.ru/...ts` URIs; zero hits for `#EXT-X-MEDIA:`, `#EXT-X-MAP:`, `.m4s`, `#EXT-X-I-FRAME-STREAM-INF`, `#EXT-X-INDEPENDENT-SEGMENTS`; no `EXT-X-STREAM-INF` (true media playlist).
- Liveness: `MEDIA-SEQUENCE` advanced 199628 -> 199665 between 04:21 and 04:25 UTC; `PROGRAM-DATE-TIME` matched wall clock; playlists refetched successfully.
- Segment probes (all `200 video/MP2T`, first byte `0x47`): v4a1 896384 B, v5a1 604608 B, v1a1 2983936 B. PMT stream types 0x1B/0x0F confirm H.264 + AAC; master declares `CODECS="avc1.4d001f,mp4a.40.2"`.
- Provenance: `ntv.ru/air` JSON maps channel «НТВ» to `https://cdn.ntv.ru/ntv0_hd/index.m3u8?filter.tracks=v5a1`; `ntv.ru/air/ntv` contains `"stream_key":"ntv0_hd"` and the MediaVitrina player `https://player.mediavitrina.ru/vlunbeat`.

## Quirks

- **gzip:** media playlists return `Content-Encoding: gzip` even with `Accept-Encoding: identity`, HTTP/1.0, and `--noproxy '*'`. Masters are plain. `curl` checkers need `--compressed`; the webOS 3.0 player must auto-decompress or playback fails. This is the one unresolved compatibility risk.
- **UA filter:** `Lavf/58.29.100` (ffmpeg default) gets `403` (146 B). `VLC/3.0.20`, `stagefright`, webOS TV UA and Chrome get `200`. `ffprobe` must override `-user_agent`.
- No cookies, referer, auth or redirect needed from an RU IP; behaviour outside RU untested.

## Platform findings (all checked 2026-12-07)

| Platform | Endpoint checked | Result |
|---|---|---|
| VK Live | `https://live.vkvideo.ru/ntv` | 200; «Последний стрим больше года назад», «Стример не в сети», «На канале нет записей трансляций». No HLS. |
| VK Video | `https://vkvideo.ru/video-28658784_456357695` | 302 loop; embed `https://vk.com/video_ext.php?oid=-28658784&id=456357695` 200 but video unavailable. Other ids (456349482, 151139963_456239099, 232659839_456239033) not live. |
| Rutube | `https://rutube.ru/live/video/c37cd74192c6bc3d6cd6077c0c4fd686/` | 200, title «LIVE: Прямой эфир НТВ», published 30.04.2023; state `playOptions:null`, `liveInfo.stream_status:null`. |
| Rutube API | `https://rutube.ru/api/play/options/c37cd74192c6bc3d6cd6077c0c4fd686/?format=json` | 404 «Видео недоступно». Not live. |
| OK.ru live | `https://ok.ru/live`, `https://ok.ru/ntv` | 200 catalogs/groups; no NTV live entries. |
| OK.ru video | `https://ok.ru/video/6743010380476` | VOD only; ondemand HLS with `expires/.../srcIp/<masked>/.../sig/<masked>` (~exp 2026-12-08, IP-bound). Not usable/stable. |
| Smotrim | `https://smotrim.ru/live` | 200; NTV absent (VGTRK channels only). |
| Dzen | `https://dzen.ru/ntv` | 302 to `sso.passport.yandex.ru` login; no anonymous stream. |
| MediaVitrina player | `https://player.mediavitrina.ru/vlunbeat` | 200 JSON `{"result":{"lock":0}}` (needs params). |
| VitrinaBeat | `https://beat.vitrinabeat.ru/ntv/beat_ntv_smarttv_sdk.json` (+ `_web`, `_android_tv_sdk`) | 200 `application/json`, 0 bytes even with query params and Referer/Origin `https://www.ntv.ru`. No config/HLS. |

## Recommendations

1. Use `tracks-v4a1/mono.m3u8` (480p) for webOS 3.0; `tracks-v5a1/mono.m3u8` as fallback. Higher variants only if bandwidth allows.
2. URLs are static and unsigned; they return a live sliding window, so refresh the media playlist normally (~every 6 s).
3. If gzip manifests are disqualified, treat NTV as unavailable in this project: the plain masters still expand to gzipped media, so they do not bypass the rule, and no non-gzip NTV HLS exists on the checked platforms.
4. Never ship the unfiltered master (subtitle `EXT-X-MEDIA`).
5. Dead platform endpoints above are recorded for completeness; recheck only if a platform announces a new NTV live stream.

Masking: OK.ru HLS path tokens and client IP masked; working NTV URLs contain no tokens.
