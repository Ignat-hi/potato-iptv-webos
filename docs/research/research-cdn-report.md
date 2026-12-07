# Russian broadcasters — direct HLS CDN scan

Date: 2026-12-07. Scope: plain HLS for Первый, ВГТРК/Россия, НТВ, Газпром-Медиа/ТНТ, СТС, Мир, Звезда,
verified for webOS 3.0 (HLS v3, TS, muxed audio) with no proxy.

## Method

- Discovery through the local HTTP proxy (127.0.0.1:4444): live pages, player configs, JS bundles, CDN JSPs.
- Verification direct, no proxy: TV UA `Mozilla/5.0 (Web0S; Linux/SmartTV) ... WebAppManager`,
  empty Referer/Cookie. Egress of this machine is KZ (see caveats).
- Per candidate: 200/206 + `#EXTM3U`; media playlist (not master); `#EXT-X-VERSION <= 3`;
  no `#EXT-X-MEDIA`, `#EXT-X-MAP`, `.m4s`, `#EXT-X-I-FRAME-STREAM-INF`, `#EXT-X-INDEPENDENT-SEGMENTS`;
  first segment 200/206, TS sync 0x47, PAT/PMT parse -> h264 + aac; playlist re-fetched after 7 s
  to confirm the media sequence advances.
- Verifier script: `C:\Users\Ignat\AppData\Local\Temp\cdnhunt\verify.py` (urllib direct, PAT/PMT codec parse).
- Note: masters on these CDNs carry subtitles/independent-segments; every URL below is the media
  playlist itself, so it is webOS-clean. All listed URLs are tokenless.

## Verified endpoints (ranked)

| # | Channel | URL | Evidence |
|---|---------|-----|----------|
| 1 | НТВ HD 1080 | https://cdn.ntv.ru/ntv0/tracks-v1a1/mono.m3u8 | media v3, seg 206 video/MP2T, h264+aac, seq 241907->241909/7 s |
| 2 | Россия 1 HD | https://live-gtrk.smotrim.ru/vgtrk/0/russia1-hd/1080p.m3u8 | media v3, seg 206 video/mp2t, h264+aac, seq 10463547->10463550/7 s |
| 3 | Россия 24 HD | https://live-gtrk.smotrim.ru/vgtrk/0/russia24-hd/1080p.m3u8 | media v3, seg 206 video/mp2t, h264+aac |
| 4 | Мир HD | https://hls-mirtv.cdnvideo.ru/mirtv-parampublish/mirtv_2500/tracks-v1a1/mono.ts.m3u8 | media v3, seg 200 video/MP2T, h264+aac, seq +2/7 s |
| 5 | Мир 24 HD | https://hls-mirtv.cdnvideo.ru/mirtv-parampublish/mir24_2500/tracks-v1a1/mono.ts.m3u8 | media v3, seg 200 video/MP2T, h264+aac |
| 6 | Звезда 720 | https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_hdlow.m3u8 | media v3, seg 206 video/mp2t, h264+aac, seq +2/7 s |
| 7 | НТВ 720 | https://cdn.ntv.ru/ntv0/tracks-v2a1/mono.m3u8 | media v3, seg 206 video/MP2T, h264+aac |
| 8 | НТВ 576 | https://cdn.ntv.ru/ntv0/tracks-v3a1/mono.m3u8 | media v3, seg 206 video/MP2T, h264+aac |
| 9 | Россия 1 576 | https://live-gtrk.smotrim.ru/vgtrk/0/russia1-hd/1399200_576p.m3u8 | media v3, seg 206 video/mp2t, h264+aac |
| 10 | Россия 1 792k | https://live-gtrk.smotrim.ru/vgtrk/0/russia1-hd/792000_576p.m3u8 | media v3, seg 206 video/mp2t, h264+aac |
| 11 | Звезда 576 | https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_sdhigh.m3u8 | media v3, seg 206 video/mp2t, h264+aac |
| 12 | Россия К | https://live-gtrk.smotrim.ru/vgtrk/2/kultura-hd/track_101_ac6e4b11/chunklist.m3u8 | media v3, seg 206 video/MP2T, h264+aac; URL hash may rotate, re-resolve from master |

## Alternates verified (brief asked for these)

- `http://cdn.ntv.ru/ntv0/tracks-v1a1/mono.m3u8` — port 80 serves the same v3 media playlist (200).
- `https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v3a1/mono.ts.m3u8` — alternate NTV host, media v3,
  seg 206 video/MP2T, h264+aac, 2 s segments, works tokenless.
- NTV path map: 1080 = `tracks-v1a1`, 720 = `tracks-v2a1`, 576 = `tracks-v3a1`, 480 = `tracks-v4a1`,
  360 = `tracks-v5a1`, all `/mono.m3u8` under `https://cdn.ntv.ru/ntv0/`.
- NTV masters: `https://cdn.ntv.ru/ntv0/playlist.m3u8` and
  `https://cdn.ntv.ru/ntv0_hd/index.m3u8?filter.tracks=v3v4v5a1l1t1` are v1 masters with
  `#EXT-X-MEDIA` subtitles — do not feed these to webOS 3.0.
- Smotrim masters (`.../index.m3u8`) carry `#EXT-X-MEDIA`; Zvezda master carries
  `#EXT-X-INDEPENDENT-SEGMENTS`. Use the media playlists above instead.

## Dead entries

- `https://cdn.ntv.ru/ntv/index.m3u8`, `/ntv/mono.m3u8`, `/live/ntv/index.m3u8`, `/ntv/ntv/index.m3u8`,
  `/index.m3u8`, `/ntv.m3u8`, `/ntv/` -> all 404 (10-byte "Not found"). The old `/ntv/...` form is dead;
  the working root is `/ntv0/`.
- Первый (1TV): `https://stream.1tv.ru/api/playlist/1tvch-v1_as_array.json` -> 200, country KZ,
  returns `mobdrm.1tv.ru` URLs with `e=<token masked>`. Fetching them (direct KZ, DE proxy, desktop/TV UA,
  Referer/Origin, cookie jar) -> 403 "Error parse session or old session". `cdn01.1internet.tv`
  `hls-live2/...` 302s to `hls-vod1/streams/1tv/oldapp_,350,950,.mp4.urlset/master.m3u8`, which is
  `#EXT-X-PLAYLIST-TYPE:VOD` + `#EXT-X-ENDLIST`, 5 static segments, identical MD5 after 7 s.
  No plain live HLS.
- ТНТ: live page `https://tnt-online.ru/live` is a Rutube embed
  (`rutube.ru/play/embed/546602986e6a424d74d594876ddb3f04/`, 200, no HLS). Rutube options API ->
  404 `blocking_rule_4352552` outside RU; `https://bl.rutube.ru/livestream/<id>/index.m3u8` -> 403
  unsigned (direct and DE proxy). No broadcaster HLS.
- СТС: `https://ctc.ru/live` is a ServicePipe JS challenge. In a real browser the page calls
  `https://media.mediavitrina.ru/balancer/v3/ctc/ctc/streams.json?application_id=&player_referer_hostname=ctc.ru&egress_version_id=<id>&`
  -> 409 to curl even with Origin/Referer/Sec-Fetch; browser capture returned a tokenized
  `edge01d.mediavitrina.ru/hls-vod/streams/georestrictions/ctc_ctc_16x9_v2/index.m3u8?token=<masked>`
  (exp 2026-12-14). Master v1, all variants `#EXT-X-VERSION:6`, `PLAYLIST-TYPE:VOD` + `ENDLIST`,
  georestricted to KZ-75. Fails webOS 3.0; tokenless request -> 409.
- НТВ `/air/<channel>` pages (200) expose only `cdn.ntv.ru/vitrinaN/index.m3u8` previews for partner
  channels; `/air/source` -> 404. No partner live streams there.
- `https://mir24.tv/live`, `https://mirtv.ru/live` -> 403 anti-bot from KZ and DE; the Belarus mirror
  `https://by.mir24.tv/live` (200) is what exposed the `hls-mirtv.cdnvideo.ru` URLs above.

## Token / expiry notes

- All 12 shipped URLs are tokenless and need no Referer/Cookie; only a UA is sent.
- 1TV `mobdrm.1tv.ru` URLs are session-sealed (`e=` token masked, rejected as "old session").
- CTC `mediavitrina` token masked, expires 2026-12-14, geo-bound; `#EXT-X-VERSION:6` and VOD.
- No keys/DRM in any of the 12 playlists.

## Recommendations

1. Ship ranks 1-12 as direct channel URLs; prefer rank 1 (НТВ 1080) and rank 2 (Россия 1 1080) as defaults.
2. Never hand a master to the webOS 3.0 player; use the media playlists above (masters contain
   `#EXT-X-MEDIA`/`#EXT-X-INDEPENDENT-SEGMENTS`).
3. NTV fallback chain: ranks 1/7/8; if `cdn.ntv.ru` stalls, try `cdn-dvr.ntv.ru` (576p) or port 80.
4. Mir/Mir24: `hls-mirtv.cdnvideo.ru`; Mir timezone feeds also exist (`mirtv2/3/7_2500`) if needed.
5. Do not ship 1TV/TNT/CTC as plain URLs: 1TV requires its session/player (RU geo), TNT only works
   inside Rutube, CTC needs a refreshed MediaVitrina token and HLS v6.
6. Geo caveat: verification egress was KZ; these are RU/CIS CDNs and should serve RU, but re-check
   ranks 1-12 from the target region. Kultura's `track_101_<hash>` may rotate — re-resolve from the
   master if it 404s.
