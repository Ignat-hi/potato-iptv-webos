# International free channels — verified HLS media playlists

Date: 2026-12-07
Target: LG webOS 3.0 (firmware 05.70.45), Chromium 38.0.2125.122 / QtWebEngine 5.2.1.
Contract: media playlist only (no top-level `#EXT-X-STREAM-INF`), `#EXT-X-VERSION` <= 3,
no `#EXT-X-MEDIA`, `#EXT-X-MAP`/fMP4/`.m4s`, `#EXT-X-I-FRAME-STREAM-INF` or
`#EXT-X-INDEPENDENT-SEGMENTS`; MPEG-TS segments H.264 + AAC.

## Method

Every URL below was fetched **directly, without the 127.0.0.1:4444 proxy**, using
`User-Agent: Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/5.2.1 Chrome/38.0.2125.122 Safari/537.36 WebAppManager`,
empty `Referer` and empty `Cookie`. Accepted only on: HTTP 200/206 + `#EXTM3U`; media
playlist; tag/version gate; first `.ts` 200 with `0x47` sync; PAT/PMT stream types
`0x1B` (H.264) and `0x0F` (AAC); media-sequence advancing on a 15-18 s recheck.
`ffprobe` is not installed on this host, so codecs were read from PAT/PMT instead.
No URL in this report carries a signed query token, expiry parameter or cookie.

## Green — strict gate pass, usable as-is

| # | Channel | Quality | Codecs | URL |
|---:|---|---|---|---|
| 1 | DW English (official) | 1280x720 | H264+AAC | `https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/stream04/streamPlaylist.m3u8` |
| 2 | France 24 English (official) | 5 Mb/s tier | H264+AAC | `https://live.france24.com/hls/live/2037218/F24_EN_HI_HLS/master_5000.m3u8` |
| 3 | Al Jazeera English (official Amagi, no-SCTE) | 1280x720 | H264+AAC | `https://amg00222-amg00222c4-amgplt0002.playout.now3.amagi.tv/aljazeera-noscte/playlist720P.m3u8` |
| 4 | Bloomberg TV US (official) | 1280x720 | H264+AAC | `https://liveproduseast.global.ssl.fastly.net/us/Channel-USTV-AWS-virginia-2/Source-USTV-10000-1-slxdlg-BP-HD-4-86X4McEAF4SL_live.m3u8` |
| 5 | CGTN English (official) | 1920x1080 | H264+AAC | `https://english-livebkali.cgtn.com/live/encgtn_0.m3u8` |
| 6 | CNBC UK (official NBCU/Samsung) | 1280x720 | H264+AAC | `https://amg01079-nbcuuk-amg01079c2-samsung-gb-1258.playouts.now.amagi.tv/playlist720_p.m3u8` |
| 7 | Red Bull TV (official) | 1920x1080 | H264+AAC | `https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_6660.m3u8` |
| 8 | RT Documentary English (official) | 960x540 | H264+AAC | `https://rt-rtd.rttv.com/live/rtdoc/playlist_1600Kb.m3u8` |
| 9 | RT DE (official) | 1280x720 | H264+AAC | `https://rt-ger.rttv.com/live/rtdeutsch/playlist_2500Kb.m3u8` |
| 10 | TRT World (public edge, not broadcaster CDN) | 1440p | H264+AAC | `https://mumbai-edge.smartplaytv.in/TRTWorld/tracks-v1a1/mono.m3u8` |
| 11 | Euronews English (KlowdTV, not broadcaster CDN) | 1280x720 | H264+AAC | `https://a-cdn.klowdtv.com/live3/euronews_720p/chunks.m3u8` |

Per-URL evidence: each is a sliding media playlist, `EXT-X-VERSION:3`, no forbidden tags,
playlist size 294 B-5.3 KB (DW 42.7 KB), first segment 200 + `0x47` + H264/AAC, sequence
advanced on recheck (e.g. DW 299437201->299437210, AJE 2624238->2624245, CNBC 974391->974398,
NHK 984583->984587). Numbered rows 1-9 are broadcaster/CDN-hosted; 10-11 are third-party
edges kept because the official endpoints fail or carry a forbidden tag (see below).

## Amber — works but blocked by one stated rule, or third-party only

| Channel | Status | URL / reason |
|---|---|---|
| NHK World-Japan (PBS-hosted NHK relay) | v3, TS H264+AAC, no forbidden tags, live; **S3 sends `Content-Encoding: gzip`** | `https://nhk.lls.pbs.org/index_720p.m3u8` — Chromium decodes gzip transparently, but autofinder's rule treats a gzip manifest as unfit for webOS 3.0. Marked amber, not green. |
| Al Jazeera English (official getaj.net) | v3, TS H264+AAC; has `EXT-X-INDEPENDENT-SEGMENTS` | `https://live-hls-apps-aje-fa.getaj.net/AJE/01.m3u8` — strict gate fail; row 3 is the clean substitute. |
| Al Jazeera English (official, 480p) | v3, TS H264+AAC; `EXT-X-INDEPENDENT-SEGMENTS` | `https://live-hls-apps-aje-fa.getaj.net/AJE/03.m3u8` |
| Euronews English (official CDN) | v3, TS H264+AAC; `EXT-X-INDEPENDENT-SEGMENTS` | `https://cdn-euronews.akamaized.net/live/eds/euronews-en/25002/euronews-en-avc1_2000000=8-mp4a_143200_eng=2.m3u8` — strict gate fail; row 11 is the clean substitute. |
| Euronews English (Sofast) | v3, TS H264+AAC; `EXT-X-INDEPENDENT-SEGMENTS` | `https://streams.sofast.tv/euronewsen/live/eds/euronews-en/25017/euronews-en-avc1_2000000=8-mp4a_143200_eng=2.m3u8` |
| Bloomberg TV EU | v3, TS H264+AAC (+PRIV/SCTE); passes tags, EU feed | `https://liveprodeuwest.global.ssl.fastly.net/eu1/Channel-EUTVqvs-AWS-ireland-2/Source-EUTVqvs-10000-1-sknn1p-BP-HD-4-KZVY3t6YToC2_live.m3u8` |
| Bloomberg TV Live Event | v3, TS H264+AAC; event feed, not 24/7 main channel | `https://liveproduseast.global.ssl.fastly.net/evt/Channel-USEvt-AWS-virginia-2/Source-USEvt-10000-1-sdlg9j-BP-HD-4-W7WyphVQipuJ_live.m3u8` |
| CGTN via Rakuten/Amagi | v3, TS H264+AAC, 720p alternative | `https://amg00405-rakutentv-cgtn-rakuten-i9tar.amagi.tv/master720p.m3u8` |

## Other verified alternates (same channel, lower/higher tier)

- DW English 640x360: `https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/stream02/streamPlaylist.m3u8`
- DW English 960x540: `https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/stream03/streamPlaylist.m3u8`
- France 24 English 576p: `https://live.france24.com/hls/live/2037218/F24_EN_HI_HLS/master_900.m3u8`
- Red Bull TV 1280x720: `https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_3360.m3u8`
- Red Bull TV 426x240: `https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_578.m3u8`
- Al Jazeera English 640x360 (Amagi): `https://amg00222-amg00222c4-amgplt0002.playout.now3.amagi.tv/aljazeera-noscte/playlist360P.m3u8`
- CNBC UK 640x360: `https://amg01079-nbcuuk-amg01079c2-samsung-gb-1258.playouts.now.amagi.tv/playlist360_p.m3u8`
- RT Documentary English DVR window: `https://rt-rtd.rttv.com/dvr/rtdoc/playlist_1600Kb.m3u8`
- RT DE DVR window: `https://rt-ger.rttv.com/dvr/rtdeutsch/playlist_1600Kb.m3u8`

These passed the same gate and segment probe (except where a row above says otherwise).

## Dead / rejected — do not add

| Entry | Status |
|---|---|
| ABC News Live (`abcnews-livestreams.akamaized.net/out/v1/42a9b78d0a1f4b6599bbdfb1ae512bc4/abcn-live-01-cmaf-manifest/abcn-live-01-index.m3u8`) | HTTP 200 master but CMAF: `EXT-X-MAP`, `.mp4` segments, v6 — incompatible. |
| ABC News Live old Hudson TS (`abcnews-streams.akamaized.net/hls/live/2023560/abcnewshudson1/master.m3u8`) | HTTP 404. |
| Sky News (`linear417-gb-hls1-prd-ak.cdn.skycdp.com/1001/Content/HLS_001_1080/Live/channel(skynews)/index.m3u8`) | HTTP 503 (edge DNS failure); 100e path 503, encoded 403. iptv-org marks the feed `channel_blocked`. No public plain-HLS Sky News UK. |
| NASA TV Public (`ntv1.akamaized.net/hls/live/2014075/NASA-NTV1-HLS/master.m3u8`) | Master 200 but `master_500/700/2000.m3u8` all 404. NASA TV linear is retired (NASA+), only event streams (`launchNNNNNN`) exist. |
| NASA TV Media (`ntv2.akamaized.net/hls/live/2013923/NASA-NTV2-HLS/master.m3u8`) | Master 200, variants 404. |
| NASA Ustream (`iphone-streaming.ustream.tv/uhls/6540154/streams/live/iphone/playlist.m3u8`) | Playlist empty/no segment lines. |
| NHK World official (`masterpl.hls.nhkworld.jp/hls/w/live/smarttv.m3u8`, `media-tyo.hls.nhkworld.jp/hls/w/live/master.m3u8`) | v6, `EXT-X-MAP`, fMP4 — incompatible. |
| TRT World official (`tv-trtworld.live.trt.com.tr/master.m3u8`) | TLS handshake failure (Schannel `SEC_E_ILLEGAL_MESSAGE`, OpenSSL `sslv3 alert handshake failure`) from this network; row 10 used instead. |
| Al Jazeera old host (`live-hls-web-aje.getaj.net/AJE/index.m3u8`) | NXDOMAIN. |
| CGTN old host (`live.cgtn.com/1000/prog_index.m3u8`) | NXDOMAIN. |
| France 24 old host (`f24hls-i.akamaihd.net/hls/live/221193/F24_EN_LO_HLS/master_old_900.m3u8`) | HTTP 400 Invalid URL. |
| Bloomberg Plex (`bloomberg-bloombergtv-1-us.plex.wurl.tv/playlist.m3u8`) | NXDOMAIN. |
| CGTN official packager (`hlspackager.akamaized.net/live/DB/CGTN_ENGLISH/HLS/CGTN_ENGLISH.m3u8`) | Master resolves to v5, `EXT-X-INDEPENDENT-SEGMENTS`, video-only/fMP4 — incompatible. |

## Token / expiry notes

- No listed URL has `?token=`, a signature, an expiry timestamp or a required cookie.
- Bloomberg row 4 is the resolved media variant under the stable manifest
  `https://bloomberg.com/media-manifest/streams/us.m3u8` (master, not directly playable).
  Its opaque source-id segment (`...-BP-HD-4-86X4McEAF4SL_live.m3u8`) is a CDN resource id,
  not an auth token; it was stable across re-fetches, but re-resolve from the manifest if it
  ever 404s.
- CGTN row 5 is the variant under `https://english-livebkali.cgtn.com/live/encgtn.m3u8`
  (master); store the variant, not the master.
- All green playlists are sliding windows (329 B-42.7 KB) with relative segment URIs; no expiry.
- NHK row is gzip-encoded at the S3 layer (see Amber); every other green URL is identity-encoded.

## Recommendations

1. Ship rows 1-9 as the international set: broadcaster-hosted, strict-gate clean, live-tested.
2. Treat rows 10-11 as fallbacks with a health check: both are third-party edges, not
   broadcaster CDNs. Re-test TRT official periodically; its failure here is TLS/geo, not 404.
3. Do not add ABC News Live, Sky News or NASA TV: no compatible public TS media playlist exists
   today (CMAF-only / blocked / retired respectively).
4. Store media-playlist URLs only; the app never resolves masters. Keep the masters above for
   periodic re-resolution of Bloomberg and CGTN.
5. Re-run the verifier before shipping: sliding-window URLs and Amagi/fastly ids can rotate.
6. NHK is playable in a browser despite the gzip manifest, but autofinder's gzip rule will mark
   it red; decide the rule before adding it.
