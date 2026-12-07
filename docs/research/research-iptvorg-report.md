# iptv-org/iptv — Russian-language HLS sweep (verified report)

Date: 2026-12-07 · Lane: research-iptvorg · Repo snapshot: `iptv-org/iptv@master`

Sources mined:

- `streams/ru.m3u` (826 entries) and all 11 `streams/ru_*.m3u` provider lists (15plusmg, bonustv, catcast, mylifeisgood, ntv, rt, smotrim, televizor24, tvbricks, tvteleport, zabava) — 1,356 unique URLs.
- `iptv-org.github.io/api/streams.json` + `channels.json`: 1,345 RU stream rows; 10 URLs absent from the playlists were tested separately.
- 616 master playlists were resolved one level to 1,367 media variants; 17 more from the 10 API-only masters. Total 2,750 checks.

Verification (direct, no proxy; egress Almaty/KZ 81.88.147.65, AS39824):

- UA: `Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/5.2.1 Chrome/38.0.2125.122 Safari/537.36 WebAppManager`; no Referer, no Cookie, no auth.
- Gate: HTTP 200/206; body starts `#EXTM3U`; media playlist (no top-level `#EXT-X-STREAM-INF`); `#EXT-X-VERSION` <= 3 (absent = 1); no `#EXT-X-MEDIA`, `#EXT-X-MAP`, `.m4s`, `#EXT-X-I-FRAME-STREAM-INF`, `#EXT-X-INDEPENDENT-SEGMENTS`; first segment 200/206, TS sync `0x47`, ffprobe = H.264 + AAC.
- Every URL below was fetched twice 30 s apart: HTTP 200 both times, EXT-X-MEDIA-SEQUENCE advancing, no known geo-slate fingerprint (the blocked-territory slate is an identical 94,376-byte clip).

Token masking: `REDACTED` replaces live signatures/session ids. Masked URLs are **not directly playable** — resolve the unmasked form from the cited iptv-org playlist entry at runtime. Non-token URLs are literal and copy-paste ready.

## Verified streams

| # | Channel | iptv-org id | URL | HTTP | Playlist / codec | Seq +30s | Notes |
|---:|---|---|---|---|---|---|---|
| 1 | NTV HD | `NTV.ru@HD` | `https://river-1.rutube.ru/stream/genetta-315.m9.rutube.ru/REDACTED/1797222297/c37cd74192c6bc3d6cd6077c0c4fd686/1080p_stream.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +15 | Rutube path signature + token. Token expires 2026-12-14. Master in `ru.m3u`: `bl.rutube.ru/livestream/c37cd741...` (query `e`/`s`). 720p/360p variants under same path. |
| 2 | NTV HD (KZ edge) | `NTV.ru@HD` | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-3122.rtbcdn.ru/REDACTED/stream/genetta-315.m9.rutube.ru/REDACTED/1797222297/c37cd74192c6bc3d6cd6077c0c4fd686/1080p_stream.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +16 | Same Rutube feed via Almaty RTB node; same expiry. |
| 3 | Russia 1 HD | `Russia1.ru@HD` | `https://stream.smotrim.ru/hls2/russia_hd/playlist_6.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +13 | No token. VGTRK/Smotrim. |
| 4 | Russia 24 HD | `Russia24.ru@HD` | `https://stream.smotrim.ru/hls2/russia24_hd/playlist_5.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +12 | No token. |
| 5 | Russia K HD | `RussiaK.ru@HD` | `https://live.smotrim.ru/vgtrk/0/kultura-hd/track_105_319a299f/chunklist.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +12 | Track-path hash, stable in test; no query token. |
| 6 | Zvezda HD | `Zvezda.ru@HD` | `https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_hdhigh.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +13 | No token; official CDN. Mirror: `tvzvezda.bonus-tv.ru/cdn/tvzvezda/playlist_hdhigh.m3u8`. |
| 7 | Mir HD | `Mir.ru@HD` | `http://hls.mirtv.cdnvideo.ru/mirtv-parampublish/mirtv_2500/tracks-v1a1/mono.ts.m3u8?hls_proxy_host=REDACTED` | 200 | v3 · H.264 1920x1080 + AAC | +12 | cdnvideo session token; re-resolve from master `.../mirtv_2500/playlist.m3u8`. |
| 8 | RT (RT News) | `RT.ru@SD` | `https://rt-glb.rttv.com/live/rtnews/playlist_4500Kb.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +13 | No token; official RTTV CDN. SD alternative `playlist_1600Kb.m3u8`. |
| 9 | TV Centr | `TVCentr.ru@SD` | `https://tvc-hls.cdnvideo.ru/tvc-res/smil:vd9221.smil/REDACTED--tvc-res--vd9221_480p--tracks-v1a1--mono.m3u8?hls_proxy_host=REDACTED` | 200 | v3 · H.264 854x480 + AAC | +13 | Signed path + cdnvideo token; re-resolve from master. |
| 10 | Spas | `Spas.ru@SD` | `https://tvspas.mediacdn.ru/cdn/spas/tracks-v1a1/mono.ts.m3u8` | 200 | v3 · H.264 720x576 + AAC | +13 | No token. |
| 11 | Karusel | `Carousel.ru@SD` | `https://stream.smotrim.ru/hls2/karusel/playlist_3.m3u8` | 200 | v3 · H.264 1024x576 + AAC | +13 | No token. |
| 12 | Moskva 24 | `Moskva24.ru@SD` | `https://stream.smotrim.ru/hls2/moscow_24/playlist_3.m3u8` | 200 | v3 · H.264 1024x576 + AAC | +13 | No token. |
| 13 | 360 | `360.ru@SD` | `https://edge-tv-ll.facecast.io/evacoder_hls_hi/UBZfFgtKB1JwTwoDERNQVGGs/0.m3u8` | 200 | v1 · H.264 1920x1080 + AAC | +21 | No token. |
| 14 | 2x2 | `2x2.ru@SD` | `http://185.23.80.23:8080/2x2/tracks-v1a1/mono.ts.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +13 | Open flussonic panel; no token. |
| 15 | Perviy Krymskiy | `PerviyKrymskiy.ru@SD` | `https://live1.1tvcrimea.ru/1tvcrimea.m3u8` | 200 | v3 · H.264 960x540 + AAC | +8 | No token. |
| 16 | Crimea 24 | `Crimea24.ru@SD` | `https://cdn.1tvcrimea.ru/24tvcrimea.m3u8` | 200 | v3 · H.264 960x540 + AAC | +9 | No token. |
| 17 | Millet | `Millet.ru@SD` | `https://live1.1tvcrimea.ru/milletlive.m3u8` | 200 | v3 · H.264 1280x720 + AAC | +17 | No token. |
| 18 | U | `U.ru@SD` | `http://178.134.1.158:8081/U/tracks-v1a1/mono.ts.m3u8` | 200 | v3 · H.264 720x576 + AAC | +13 | No token. |
| 19 | Vesti FM | `VestiFM.ru@HD` | `https://stream.smotrim.ru/hls2/vesti_fm/playlist_4.m3u8` | 200 | v3 · H.264 1280x720 + AAC | +13 | Radio with video track; no token. |
| 20 | Radio Rossii | `RadioRossii.ru@HD` | `https://stream.smotrim.ru/hls2/radio_rus/playlist_4.m3u8` | 200 | v3 · H.264 1280x720 + AAC | +13 | Radio with video track; no token. |
| 21 | MMA TV.com | `MMATVcom.ru` | `https://streams2.sofast.tv/vglive-sk-462904/mma_3500k.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +6 | No token; 2500k/1000k variants also passed. |
| 22 | Abaza TV | `AbazaTV.ru` | `https://public.apsny.camera/tv_abaza_tv_to_site/tracks-v1a1/mono.m3u8` | 200 | v3 · H.264 1920x1080 + AAC | +7 | No token. |
| 23 | 3ABN Russia | `3ABNRussia.ru` | `https://3abn.bozztv.com/3abn2/Rus_live/smil:Rus_live.smil/chunklist_w1656361068_b2328000_slen.m3u8?nimblesessionid=REDACTED` | 200 | v3 · H.264 1280x720 + AAC | +6 | Wowza session id; re-resolve from master `.../playlist.m3u8` (master is not webOS-compatible). |

## Rejected / dead entries

| Class | Count | Example / note |
|---|---:|---|
| Master playlists | 624 | Resolved to 1,367 variants; 8 nested masters rejected. Not usable directly. |
| HTTP 403 (geo/provider) | 318 | `s7.merlive.am/*`, `stream.mcquack.net/*`, `fs.uplink.kz/*?token=onlinetv`, `televizor-24-tochka.ru` |
| DNS / connect failure | 197 | `31.148.48.15/*`, `flussonic.linkintel.ru/*`, dead IP panels |
| HTTP 404 | 58 | `176.118.197.101/CTC|THT`, `45.153.24.78/NTV`, `cdn4.skygo.mn/.../THT` |
| HTTP 5xx / redirect | 14 | transient 503 from `45.153.24.78` |
| HLS version > 3 | 109 | `version_5` 68, `version_6` 41 (`streaming.thestream.cyou`, some rtbcdn) |
| MP2 / MP3 audio | 55 | `31.148.5.241/*/tracks-v1a1`, `45.153.24.78/1TV|NTV`, most old flussonic panels |
| No audio stream | 29 | video-only variants |
| Not HLS / DASH | 49 | `edge1.1internet.tv/*.mpd`, HTML error pages served 200 |
| No H.264 | 7 | HEVC-only variants |
| Forbidden tag | 5 | skygo.mn variants for Mir, Pobeda, STSLove, Telecafe, Vremya all carry `#EXT-X-INDEPENDENT-SEGMENTS`; also `tvzvezda` master |
| Segment 404 / no TS sync | 23 | stale or rotated segment URLs |
| Geo-slate false positives | 38 | ngenix `CH_*` "variant.m3u8": identical 94,376-byte clip, on-screen blocked-territory notice |
| Blocked path | 1 | `stream8.cinerama.uz/blocked/...` redirect |
| cdn.ntv.ru family | 10 | 4 `cdn.ntv.ru` + 6 `cdn-dvr.ntv.ru` variants passed the gate but are omitted: known-stalling CDN family (dvr variants were 1080p/640x360, not long-play tested) |

Channels with **no** working H.264+AAC media playlist in the repo: Channel One (`ChannelOne.ru@SD/@HD`), TNT (`TNT.ru@SD/@HD`, `TNT4`, `TNTInternational`), STS (`STS.ru@SD/@HD`), REN TV, all Match feeds, OTR, Friday, Che, TV3, Domashniy, Pyatnitsa. Their candidates were 403 / MP2 / v5+ / master-only / geo-blocked.

## Recommendations

1. Prefer the token-free official set: Russia 1/24/K (Smotrim), Zvezda, RT, Spas, Karusel, Moskva 24, 360, 2x2, Perviy Krymskiy, Crimea 24, Millet, U.
2. NTV: resolve `bl.rutube.ru/livestream/c37cd741...` from `ru.m3u` (`NTV.ru@HD`) at runtime; variant tokens live ~1 week (this run: expiry 2026-12-14 04:24 UTC). Keep 720p/360p as fallbacks. The KZ RTB edge is a drop-in mirror.
3. Tokenized URLs (NTV, Mir, TV Centr, 3ABN) must be refreshed from their masters; do not hardcode the `REDACTED` forms.
4. Exclude ngenix entirely on non-RU egress (geo-slate), skygo.mn (INDEPENDENT-SEGMENTS), cdn.ntv.ru (stalls), and MP2-only flussonic panels for a webOS 3.0 HLS pipeline.
5. The report was produced from a KZ network; RU-only streams may differ on a RU egress. All listed URLs are public (no Referer/Cookie/auth) as tested.

Raw evidence (machine-local, not in repo): `C:\Users\Ignat\AppData\Local\Temp\iptv-sweep\final_validation.json`, `final_list.json`, `extra_validation.json`.
