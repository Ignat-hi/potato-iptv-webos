# Extra channels — one fresh research pass (verified from host)

Date: 2026-12-07 · Lane: channels-research · Target: LG webOS 3.0
(firmware 05.70.45, Chromium 38 / QtWebEngine 5.2.1, HLS v3, MPEG-TS, H.264+AAC).

Scope: free, public live TV across categories and regions (RU/KZ/CIS + international),
**not already covered by the eight lane reports** (`research-iptvorg`, `research-github`,
`research-intl`, `research-cdn`, `research-ru-ent`, `research-ru-federal`, `research-ntv`,
`research-ntv-alt`). Every URL below was probed from this host; the webOS emulator was not
used for bulk probes.

## Method

- **Discovery:** four curated, openly licensed public lists — iptv-org country playlists
  (KZ/BY/AM/GE/AZ/UZ/MD), Free-TV/IPTV's Kazakhstan list, and Nexonic IPTV category
  playlists (music/kids/documentary/movies/sports), plus the official Qazaqstan TV site.
  Sources S1–S14 below. No URL in this report was invented.
- **Probe:** direct request first, with the webOS TV User-Agent
  `Mozilla/5.0 (Web0S; Linux/SmartTV) ... WebAppManager`, empty Referer/Cookie,
  `Accept-Encoding: identity`, 12 s per request, 6 workers. On a direct 403/timeout the
  same URL was retried once through the local HTTP proxy `127.0.0.1:4444`; the column
  "via 4444 proxy" marks those.
- **Gate:** HTTP 200/206 + body starts `#EXTM3U`; master playlists resolved one level to a
  media playlist; `#EXT-X-VERSION <= 3`; no `#EXT-X-MEDIA` / `#EXT-X-MAP` / `.m4s` /
  `#EXT-X-I-FRAME-STREAM-INF` / `#EXT-X-INDEPENDENT-SEGMENTS` **in the media playlist**;
  first segment 200/206 with TS sync `0x47`; PAT/PMT parsed (H.264 `0x1B`, AAC `0x0F`,
  MP2 `0x03/0x04`, HEVC `0x24`).
- **Liveness:** each accepted media playlist was re-fetched after the first pass and its
  `#EXT-X-MEDIA-SEQUENCE` compared; a positive delta is reported as `seq +N`. Three
  entries could not confirm liveness on recheck and are marked amber.
- **Slate guard:** a resolved media URL containing `/blocked/` (or `rtk_block`) is treated
  as a geo-slate, not a channel. Ten `stream8.cinerama.uz` entries passed the byte-level
  gate but all resolved to the same `/blocked/tracks-v1a1/mono.m3u8` with identical
  sequence numbers — they are rejected and listed separately.

## Sources

| ID | Source | What | License |
|---|---|---|---|
| S1 | `https://iptv-org.github.io/iptv/countries/kz.m3u` | iptv-org KZ playlist | Unlicense (public domain) |
| S2 | `https://iptv-org.github.io/iptv/countries/by.m3u` | iptv-org BY playlist | Unlicense |
| S3 | `https://iptv-org.github.io/iptv/countries/am.m3u` | iptv-org AM playlist | Unlicense |
| S4 | `https://iptv-org.github.io/iptv/countries/ge.m3u` | iptv-org GE playlist | Unlicense |
| S5 | `https://iptv-org.github.io/iptv/countries/az.m3u` | iptv-org AZ playlist | Unlicense |
| S6 | `https://iptv-org.github.io/iptv/countries/uz.m3u` | iptv-org UZ playlist | Unlicense |
| S7 | `https://iptv-org.github.io/iptv/countries/md.m3u` | iptv-org MD playlist | Unlicense |
| S8 | `https://raw.githubusercontent.com/Free-TV/IPTV/master/lists/kazakhstan.md` | Free-TV/IPTV KZ list | repo list (no LICENSE file found) |
| S9 | `https://nexonic-technologies.github.io/nexonic-iptv/playlists/categories/music.m3u` | nexonic music category | data CC0 1.0 |
| S10 | `https://nexonic-technologies.github.io/nexonic-iptv/playlists/categories/kids.m3u` | nexonic kids category | data CC0 1.0 |
| S11 | `https://nexonic-technologies.github.io/nexonic-iptv/playlists/categories/documentary.m3u` | nexonic documentary category | data CC0 1.0 |
| S12 | `https://nexonic-technologies.github.io/nexonic-iptv/playlists/categories/movies.m3u` | nexonic movies category | data CC0 1.0 |
| S13 | `https://nexonic-technologies.github.io/nexonic-iptv/playlists/categories/sports.m3u` | nexonic sports category | data CC0 1.0 |
| S14 | `https://qazaqstan.tv/` | official Qazaqstan TV site (live page) | broadcaster site |

## Summary

| metric | value |
|---|---:|
| candidates tested | 128 |
| manifest + first TS segment OK | 98 |
| **green** (strict gate, live) | **64** |
| **amber** (works; http/token/recheck caveat) | **10** |
| native-only (HEVC/MP2) | 0 |
| platform-incompatible (v>3, no audio, forbidden tag) | 14 |
| failed / rejected | 40 |
| egress direct / proxy | 80 / 8 |

Categories among usable candidates (green+amber): docs 12, kids 9, movies 1, music 12, news 7, other 15, regional 16, sport 2. Countries: AM 2, AZ 1, BY 10, CA 2, CH 1, CN 1, DE 2, EE 2, FR 1, GE 7, IR 2, KZ 20, LT 1, LU 1, MD 6, MK 1, MN 1, NL 2, RU 6, SG 1, UK 2, US 1, ZA 1.

## Green — strict gate pass (64)

All rows: HTTP 200 on the media playlist and on the first segment, `0x47` sync,
PAT/PMT parsed H.264+AAC, HLS v3, no forbidden tags, live media sequence advancing.
Resolution/bandwidth are the declared master variant values where the input was a master;
"-" means the input was already a media playlist and declares no variant attributes.

| # | Channel | Cat | CC | Lang | Media URL (HLS v3, MPEG-TS) | Codecs | Res | Bandwidth | Evidence / notes |
|---:|---|---|---|---|---|---|---:|---:|---|
| 1 | First Channel News | news | AM | hy | `https://amtvusdvr.tulix.tv/am3abr/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 3150000 | pl HTTP 200, 851 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +13 |
| 2 | Az TV | other | AZ | az | `https://operativmm.az/tvs/az/stream9/stream.m3u8` | h264/aac | 1280x720 | 2930000 | pl HTTP 200, 395 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +36 |
| 3 | Belarus 3 | docs | BY | be | `https://edge42.dc.beltelecom.by/ngtrk/_definst_/smil:belarus3.smil/chunklist_b5160000_sleng.m3u8` | h264/aac | 1920x1080 | 5160000 | pl HTTP 200, 258 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 4 | Radio Mir | music | BY | ru | `https://stream1.dc.beltelecom.by/radiomir/studio.stream/chunklist_w304161486.m3u8` | h264/aac | 1280x720 | 3007662 | pl HTTP 200, 554 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +7 |
| 5 | Belarus 24 | news | BY | ru | `https://edge42.dc.beltelecom.by/ngtrk/_definst_/smil:belarus24.smil/chunklist_b5160000_sleng.m3u8` | h264/aac | 1920x1080 | 5160000 | pl HTTP 200, 270 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 6 | Perviy Informacionniy | news | BY | ru | `https://edge42.dc.beltelecom.by/ngtrk/_definst_/smil:informacionnyy.smil/chunklist_b5160000_sleng.m3u8` | h264/aac | 1920x1080 | 5160000 | pl HTTP 200, 260 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 7 | Belarus 1 | other | BY | be | `https://edge42.dc.beltelecom.by/ngtrk/_definst_/smil:belarus1.smil/chunklist_b5160000_sleng.m3u8` | h264/aac | 1920x1080 | 5160000 | pl HTTP 200, 285 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 8 | Belarus 2 | other | BY | be | `https://edge42.dc.beltelecom.by/ngtrk/_definst_/smil:belarus2.smil/chunklist_b5160000_sleng.m3u8` | h264/aac | 1920x1080 | 5160000 | pl HTTP 200, 259 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 9 | STV Belarus | other | BY | be | `https://edge42.dc.beltelecom.by/ctv/_definst_/ctv.stream/chunklist.m3u8` | h264/aac | 1280x720 | 1906169 | pl HTTP 200, 327 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 10 | Belarus 4 Gomel | regional | BY | be | `https://edge42.dc.beltelecom.by/trkgomel/_definst_/trkgomel.stream/chunklist.m3u8` | h264/aac | 1920x1080 | 6581052 | pl HTTP 200, 271 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 11 | Vitebsk | regional | BY | be | `https://edge42.dc.beltelecom.by/vtv/_definst_/vitebsk.stream/chunklist_w1631021142.m3u8` | h264/aac | 1280x720 | 2687347 | pl HTTP 200, 319 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +2 |
| 12 | Belarus 5 | sport | BY | be | `https://edge42.dc.beltelecom.by/ngtrk/_definst_/smil:belarus5.smil/chunklist_b2660000_sleng.m3u8` | h264/aac | 1920x1080 | 2660000 | pl HTTP 200, 278 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 13 | Stingray Classica | music | CA | en | `https://lotus.stingray.com/manifest/classica-cla008-montreal/samsungtvplus/ab2001ec-760a-3ffc-94e5-f8a15e702859/5711200/manifest.m3u8` | h264/aac | 1920x1080 | 5711200 | pl HTTP 200, 1142 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11 |
| 14 | Stingray DJAZZ | music | CA | en | `https://lotus.stingray.com/manifest/djazz-djaads-montreal/samsungtvplus/73e02e1d-5121-3c33-b4f9-5fe1cc759880/5711200/manifest.m3u8` | h264/aac | 1920x1080 | 5711200 | pl HTTP 200, 683 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12 |
| 15 | WaterBear | docs | CH | en | `https://amg01415-waterbearnetwor-waterbear-samsunguk-1h0y8.amagi.tv/ts-eu-w1-n2/playlist/amg01415-waterbearnetwor-waterbear-samsunguk/cb56341f657a6d909bce3878d6f4621cea7b3dcb0e6c886470af4a9765d9780cd7bc92c8fd37b63619d700bd3c5b2f153901d209af3c419b8b1dfd034f25536b9f9bb565da9f0211c9a06b5756af6a4208a55b05a7700079d6a05a39910ab07b201def0060537dd8f35bb37742b6d848d4227c94aed57f3963585e9d5843e4a25cb39cb00b149a35beb41f4f8b2c43f7e5179ba55cfbfd8505cf14d334e3009b90f0dad21282858c35ab54b2795809242cd4d820c1cf10e2dbcc313899772e114a01e5919e943a5455de7f269ad4f1fd0fd412d4882e897323ba0eea20ee52ab58dac2237c2cdac99acc4b4043c8accb951ad2838186f63427a4248aca72294e0efad738593daf4cd42f2a2c89b7ab46c5ab74e77e142fe6cddc1de0e82af048749ab483ad00f704d9cef5d71c4e4362101bbc8dc3f081ba04d262a1c21f2013180afdda1df383db0e03390faa8950c10b548ad68a91cb3a0d83203a4af86cdc6c006ee73d7833b07eaed46f3ac96e21ad0110d714758c4bf7bd6cd2a2d8ee0972f5efd375fa6dcabb0ddbf807e638720b4ce2b20f57574370d5a135557e298d17b5819faf265b52acc4ccf8c14131486c440542d8b4a7479e8ce1390d3bc05d2767710265f16eb37eda02663354bf74b1802e06e72a06578ef26a68723ac39a85c3e5e2fc4ed72c852f9c91e281e1053019e16e41d23bdbf8118aabc234cccc/36/1920x1080_4716800/index.m3u8` | h264/aac | 1920x1080 | 4716800 | pl HTTP 200, 662 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +9 |
| 16 | CGTN Documentary | docs | CN | en | `https://english-livebkali.cgtn.com/live/doccgtn_0.m3u8` | h264/aac | 1920x1080 | 4540800 | pl HTTP 200, 992 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +17 |
| 17 | ARTE Deutsch | docs | DE | de | `https://artesimulcast.akamaized.net/hls/live/2030993/artelive_de/master_v720.m3u8` | h264/aac | 1280x720 | 3150440 | pl HTTP 200, 439 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11; via 4444 proxy (direct 403) |
| 18 | Curiosity NOW | docs | DE | en | `https://amg00170-amg00170c4-samsung-gb-4232.playouts.now.amagi.tv/1080p-vtt/index.m3u8` | h264/aac | 1920x1080 | 6046040 | pl HTTP 200, 392 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11; via 4444 proxy (direct 403) |
| 19 | Vantage Music | music | EE | en | `https://cdn-non-eu.lulzy.eu/vmusic_stream/main_stream.m3u8` | h264/aac | - | - | pl HTTP 200, 1432 ms; seg HTTP 200, 68056 B, TS 0x47; PAT/PMT ok; seq +34 |
| 20 | ARTE Francais | docs | FR | fr | `https://artesimulcast.akamaized.net/hls/live/2031003/artelive_fr/master_v720.m3u8` | h264/aac | 1280x720 | 3150440 | pl HTTP 200, 353 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12; via 4444 proxy (direct 403) |
| 21 | Formula | news | GE | ka | `https://c4635.cdn.xsg.ge/c4635/TVFormula/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1964x1080 | 3400000 | pl HTTP 200, 617 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +37; SDT FORMULA |
| 22 | Palitra News | news | GE | ka | `https://live.palitranews.ge/hls/palitratv/index.m3u8` | h264/aac | - | - | pl HTTP 200, 567 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +13 |
| 23 | 1TV Georgia | other | GE | ka | `https://tv.cdn.xsg.ge/gpb-1tv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1280x720 | 1990000 | pl HTTP 200, 944 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +13 |
| 24 | 2TV Georgia | other | GE | ka | `https://tv.cdn.xsg.ge/gpb-2tv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1280x720 | 2080000 | pl HTTP 200, 398 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12 |
| 25 | BMG TV | other | GE | ka | `https://ams01.cdn.xsg.ge:443/ge/bmg/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 5820000 | pl HTTP 200, 1362 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12 |
| 26 | Imedi TV | other | GE | ka | `https://tv.cdn.xsg.ge/imedihd/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 3760000 | pl HTTP 200, 421 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12 |
| 27 | Rioni TV | regional | GE | ka | `https://video.rionitv.com/hls/live/rioni.m3u8` | h264/aac | - | - | pl HTTP 200, 721 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +38 |
| 28 | Meta Film TV | movies | IR | fa | `https://metafilmhls.wns.live/hls/stream.m3u8` | h264/aac | - | - | pl HTTP 200, 1034 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +13 |
| 29 | 4 Music | music | IR | fa | `https://musichls.persiana.live/hls/stream.m3u8` | h264/aac | - | - | pl HTTP 200, 548 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +14 |
| 30 | Abai TV | docs | KZ | kk | `https://abaitv-stream.qazcdn.com/abaitv/abaitv/tracks-v4a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 8130000 | pl HTTP 200, 133 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 31 | Balapan | kids | KZ | kk | `https://balapantv-stream.qazcdn.com/balapantv/balapantv/tracks-v4a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 8130000 | pl HTTP 200, 134 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 32 | Jibek Joly HD | other | KZ | kk | `https://stream.qazcdn.net/ex6r514/jjtv/tracks-v3a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 3590000 | pl HTTP 200, 352 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 33 | Qazaqstan International | other | KZ | kk | `https://qazaqstantv-stream.qazcdn.com/international/international/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 8070000 | pl HTTP 200, 133 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +9 |
| 34 | TDK 42 | other | KZ | kk | `https://live-tdk42kz.cdnvideo.ru/tdk42kz/tdk42kz_720.smil/tracks-v1a1/mono.ts.m3u8?hls_proxy_host=99420c7437b26c1acdf5e19b0b5a11b5` | h264/aac | 1280x720 | 2220000 | pl HTTP 200, 615 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +17; cdn routing param hls_proxy_host (not an auth token) |
| 35 | Aqtobe | regional | KZ | kk | `https://stream.kaztrk.kz/regional/aktobetv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1024x576 | 750000 | pl HTTP 200, 95 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 36 | Atyray | regional | KZ | kk | `https://stream.kaztrk.kz/regional/atyrautv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 5460000 | pl HTTP 200, 654 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +7 |
| 37 | Ertis | regional | KZ | kk | `https://stream.kaztrk.kz/regional/pavlodartv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 2880000 | pl HTTP 200, 101 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +7 |
| 38 | Jambyl | regional | KZ | kk | `https://stream.kaztrk.kz/regional/taraztv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 640x360 | 3560000 | pl HTTP 200, 121 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +7 |
| 39 | Kokshe | regional | KZ | kk | `https://stream.kaztrk.kz/regional/kokshetautv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 10720000 | pl HTTP 200, 89 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +6 |
| 40 | MTRK | regional | KZ | kk | `https://tvcdn01.esilnet.kz/tv/mtrk/tracks-v1a1/mono.m3u8` | h264/aac | 1024x576 | 4180000 | pl HTTP 200, 851 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +10 |
| 41 | Mangystay | regional | KZ | kk | `https://stream.kaztrk.kz/regional/mangystautv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 5240000 | pl HTTP 200, 115 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 42 | Ontustik | regional | KZ | kk | `https://stream.kaztrk.kz/regional/shymkenttv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 5470000 | pl HTTP 200, 208 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 43 | Qostanai | regional | KZ | kk | `https://stream.kaztrk.kz/regional/kostanaytv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1280x720 | 1560000 | pl HTTP 200, 255 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +7 |
| 44 | Qyzyljar | regional | KZ | kk | `https://stream.kaztrk.kz/regional/petropavltv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1280x720 | 960000 | pl HTTP 200, 137 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 45 | Qyzylorda | regional | KZ | kk | `https://stream.kaztrk.kz/regional/kyzylordatv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 8110000 | pl HTTP 200, 126 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 46 | Saryarqa | regional | KZ | kk | `https://stream.kaztrk.kz/regional/karagandytv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 1560000 | pl HTTP 200, 145 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +8 |
| 47 | Semei | regional | KZ | kk | `https://stream.kaztrk.kz/regional/semeytv/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1280x720 | 6240000 | pl HTTP 200, 108 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +5 |
| 48 | LRT Klasika | music | LT | lt | `https://stream-live.lrt.lt/klasika/stream03/streamPlaylist.m3u8` | h264/aac | 1920x1080 | 5353059 | pl HTTP 200, 764 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +17 |
| 49 | RTL Gold | music | LU | lb | `https://stream.rtl.lu/data/live/tele/rtlgold/1080p.m3u8` | h264/aac | 1920x1080 | 6452712 | pl HTTP 200, 937 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +18 |
| 50 | Hit FM Moldova | music | MD | ro | `https://hitfm.nfthost.net/hls/hitfm/live_all/chunklist_w353716064_b5527691.m3u8` | h264/aac | 1920x1080 | 5527691 | pl HTTP 200, 502 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +35 |
| 51 | Realitatea TV | news | MD | ro | `https://realitatealive.md/tv/rlive.m3u8` | h264/aac | - | - | pl HTTP 200, 791 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +6 |
| 52 | Jazz TV | music | MK | mk | `https://stream.nasatv.com.mk/jazztv/hls/jazztv_live.m3u8` | h264/aac | - | - | pl HTTP 200, 1040 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +17 |
| 53 | MNB Sport | sport | MN | mn | `https://live.mnb.mn/hls/mnb_sport.stream.m3u8` | h264/aac | - | - | pl HTTP 200, 830 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +23 |
| 54 | BEATTV | music | NL | nl | `https://tv.beatfm.nl/live.m3u8` | h264/aac | - | - | pl HTTP 200, 614 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +6 |
| 55 | Qmusic | music | NL | nl | `https://live-streaming.dpgmedia.net/qmusic-nl-srt-y1xf5lha3ebd4eaq0tcup2rm6umy7/index_720.m3u8` | h264/aac | 1280x720 | 5755200 | pl HTTP 200, 2004 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +18 |
| 56 | City Eden KinoDok | docs | RU | ru | `https://cityeden.catcast.tv/content/38354/index.m3u8` | h264/aac | - | - | pl HTTP 200, 6448 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +6 |
| 57 | Smotrim 100% Fakty | docs | RU | ru | `https://stream.smotrim.ru/hls2/fasttv06/playlist_3.m3u8` | h264/aac | - | - | pl HTTP 200, 256 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11 |
| 58 | Smotrim 100% Detskoe | kids | RU | ru | `https://stream.smotrim.ru/hls2/fasttv05/playlist_3.m3u8` | h264/aac | - | - | pl HTTP 200, 1153 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11 |
| 59 | Solnce | kids | RU | ru | `https://tv.mediacdn.ru/live/solntse/playlist_3000k.m3u8` | h264/aac | 1024x576 | 3643200 | pl HTTP 200, 734 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11 |
| 60 | ZooMoo | kids | SG | en | `https://zoomoo-samsungau.amagi.tv/playlist1080p.m3u8` | h264/aac | 1920x1080 | 4716800 | pl HTTP 200, 1048 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11 |
| 61 | Moonbug Kids | kids | UK | en | `https://moonbug-rokuus.amagi.tv/1080p-cc/index.m3u8` | h264/aac | 1920x1080 | 6046040 | pl HTTP 200, 1274 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +11 |
| 62 | Tiny Pop | kids | UK | en | `https://amg01753-narrativeuk-amg01753c1-rakuten-uk-2339.playouts.now.amagi.tv/1080p/index.m3u8` | h264/aac | 1920x1080 | 5903040 | pl HTTP 200, 894 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12 |
| 63 | MagellanTV Now | docs | US | en | `https://amg00376-magellan-amg00376c5-samsung-nz-1714.playouts.now.amagi.tv/ts-us-e2-n2/playlist/amg00376-magellantv-magellantvnowww-samsungnz/cb513e0079757b889ad43e67d2d3fc91a65928d80b6c852a6ab454876da64a0b85dffad39112b12d14807c83304829353b7edb689e3c5d92b92ffa2a6d380871999fac78df890a72cabc725636a326470aab1e628576087d90a92b1cb238b75c0b14e1076b1967c3ef47ac66219dc255d62a3688a5c361277f5b5d9a435ce7a24ec0aeb70c078173a4b21b5696295580d710b8945cc6d18a0ac916c464e5129e90f68cdb44849bc761aa57af65585e7330c1d77a91840ae4dc9c3c3c9d2170454b01d471f294375479cc833d829dec9d279126c0803184647790099648803f8719db63c5c47bd0613f42203b5f81d1496e37a59fd2e203fbf2dc14908ee6d3777397f2116a55d02fa44a9fc3519cb977aaea27ecc60d8aa67d153dd29f05b28fb78feebe8908df4d5b5020fd4f216a513778f179a7887fc269fe71bcd753205249049e8e47c584d850352829ece47ce04743eb98e3d1aedf0bc19a0cbec340a02a533011061a01456794bf297e86360fca1932f55c3a8e782cd94619c6f6ea1c32b9d2c60daa21bff542e5f300f95e67192ebafc39470a7f70d1fc723906308364f4c3c6e4400c02c7fed9b195006f496a411244a0cad35db7c28025141dc4130165771b18df44e77de8054b2520ce17dda94621cb546f7ca684374f55619387e2d9c9868416e42d8681ac6b7d7b6a62bb32172f2186e5da17ae6e0b497f5fa11f746ebc095b45ef87bb82f3e579cb9e4b9942147e01e9d765232575090b5fcea540810bb0a75fdbaffc56afbeda41a5e4966ebba8f8e7979db8698f60d429ed8938daafb1b8/173/1920x1080_5129264/index.m3u8` | h264/aac | 1920x1080 | 5129264 | pl HTTP 200, 1018 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +9; via 4444 proxy (direct 403) |
| 64 | WildEarth | docs | ZA | en | `https://wildearth-xumo.amagi.tv/masterR1080p.m3u8` | h264/aac | 1920x1080 | 5253600 | pl HTTP 200, 967 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12 |

## Amber — plays, but one caveat (10)

| # | Channel | Cat | CC | Lang | Media URL (HLS v3, MPEG-TS) | Codecs | Res | Bandwidth | Evidence / notes |
|---:|---|---|---|---|---|---|---:|---:|---|
| 1 | Armenia 2 | other | AM | hy | `https://amtv.tulixcdn.com/amtv3/am3abr/tracks-v1a1/mono.m3u8?nimblesessionid=1276550103` | h264/aac | 1920x1080 | 3150000 | pl HTTP 200, 1535 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +13; session/token query: nimblesessionid |
| 2 | ETV 2 | kids | EE | et | `https://skroob.err.ee/live/etv2-kval2/index.m3u8?id=41747017400859` | h264/aac | - | 1500000 | pl HTTP 200, 1111 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; session/token query: id; liveness unconfirmed |
| 3 | Balapan International | kids | KZ | kk | `https://live-3.otcnet.ru/Balapan/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1920x1080 | 8070000 | pl HTTP 200, 412 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; recheck status 503; liveness unconfirmed |
| 4 | KTK | other | KZ | kk | `http://89.218.30.37/ktklive/live.hq/chunklist_w351222626.m3u8` | h264/aac | 1280x720 | 3302784 | pl HTTP 200, 84 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +9; http only |
| 5 | Busuioc TV | music | MD | ro | `https://live.busuioctv.md/hls/busuioctv/4_6/index.m3u8?tkn=3876874030` | h264/aac | 1280x720 | 2575336 | pl HTTP 200, 584 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +28; SDT busuioctv; session/token query: tkn |
| 6 | UNU TV | news | MD | ro | `https://live.unutv.md/hls/unutv/4_7/index.m3u8?tkn=3069672475` | h264/aac | 1920x1080 | 6122400 | pl HTTP 200, 751 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +37; SDT unutv; session/token query: tkn |
| 7 | Agro TV Moldova | other | MD | ro | `https://live.agrotv.md/hls/agrotv/4_6/index.m3u8?tkn=3069672475` | h264/aac | 1280x720 | 2542424 | pl HTTP 200, 544 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +16; SDT agrotv; session/token query: tkn |
| 8 | TSV | other | MD | ro | `https://tsv.md/stream/hls/tsv-online/0_1/index.m3u8?tkn=3461638414` | h264/aac | 1920x1080 | 5282808 | pl HTTP 200, 467 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +25; SDT tsv-online; session/token query: tkn |
| 9 | Nano | docs | RU | ru | `http://s1.tv-nano.com/Nano_rec/tracks-v1a1/mono.ts.m3u8` | h264/aac | 1024x576 | 2930000 | pl HTTP 200, 225 ms; seg HTTP 206, 262144 B, TS 0x47; PAT/PMT ok; seq +12; SDT Nano SD; http only |
| 10 | Tooku | kids | RU | ru | `http://live-saha.cdnvideo.ru/saha/tooky/tracks-v1a1/mono.ts.m3u8?hls_proxy_host=7fccbb7bbabf781d2b97487b967e3663` | h264/aac | 1920x1080 | 2940000 | pl HTTP 200, 1057 ms; seg HTTP 200, 262144 B, TS 0x47; PAT/PMT ok; seq +13; http only; cdn routing param hls_proxy_host (not an auth token) |

Amber reasons: `http` (plain HTTP only), `tkn`/`nimblesessionid`/`id` (short-lived session
query that must be refreshed), or a failed liveness recheck (503 / TLS timeout). They are
kept because the first probe passed every byte-level gate; the import lane should treat
them as second-tier.

## Platform-incompatible (14)

These streams are live and byte-valid, but fail a webOS 3.0 platform rule; do not import
them into the native/MSE roster.

| # | Channel | CC | Reason | Resolved media URL |
|---:|---|---|---|---|
| 1 | Yerkir Media | AM | hls_version_6 | `http://yerkirmedia.am/yerkirmedia/live.m3u8` |
| 2 | 3sat | DE | no_audio_in_media_playlist | `https://zdf-hls-18.akamaized.net/hls/live/2016501/dach/6cb44709a25251b6b24e7c16539cb887/3/3.m3u8` |
| 3 | ZDFinfo | DE | no_audio_in_media_playlist | `https://zdf-hls-17.akamaized.net/hls/live/2016500/de/73e30aec7f53b39bb0e5398ab0a5820e/3/3.m3u8` |
| 4 | phoenix | DE | no_audio_in_media_playlist | `https://zdf-hls-19.akamaized.net/hls/live/2016502/de/c86ac1494b6b5a51934cbe48b4555559/3/3.m3u8` |
| 5 | KiKA | DE | hls_version_4 | `https://kikahls.akamaized.net/hls/live/2022690/livetvkika_ww/master-1080p-5000.m3u8` |
| 6 | ZDFneo | DE | no_audio_in_media_playlist | `https://zdf-hls-16.akamaized.net/hls/live/2016499/de/8b93b2c9c98687b7d855a1258634bf6e/3/3.m3u8` |
| 7 | Silk Way | KZ | hls_version_5 | `https://hlspackager.akamaized.net/live/DB/SILKWAY/SILKWAY/SILKWAY-avc1_4500000=10002.m3u8` |
| 8 | Ulytau | KZ | hls_version_6 | `https://ulytau.tv/hls/stream_720p.m3u8` |
| 9 | Noroc TV | MD | hls_version_6 | `https://media.noroc.tv/noroc/bitrate_1080p.m3u8` |
| 10 | Tezaur TV | MD | hls_version_6 | `https://tezaurtv.md/stream/stream_2.m3u8` |
| 11 | Moldova 1 | MD | hls_version_6 | `https://v0.trm.md/static/streaming-playlists/hls/9b79338b-1870-4cd7-91d4-0f6ce5cac7ca/0.m3u8` |
| 12 | Moldova 2 | MD | hls_version_6 | `https://v0.trm.md/static/streaming-playlists/hls/d5fafab0-9c37-4746-9e7a-b2d6c0427015/0.m3u8` |
| 13 | TVR Moldova HD | MD | forbidden:#EXT-X-INDEPENDENT-SEGMENTS | `https://tvr-moldova.lg.mncdn.com/tvrmoldova/smil:tvrmoldova.smil/chunklist_b3250000.m3u8` |
| 14 | PBS Kids | US | hls_version_6 | `https://livestream.pbskids.org/out/v1/14507d931bbe48a69287e4850e53443c/est_2.m3u8` |

## Failed / rejected (30)

Classes: HTTP 403 provider/geo block; segment 403/404; not HLS (MP4/MPEG-TS/relinker);
DNS/timeout; 503/404. Slate false positives are listed separately below.

| # | Channel | Cat | CC | HTTP | Reason | Tested URL |
|---:|---|---|---|---:|---|---|
| 1 | Armenia 1 | other | AM | 403 | http_403 | `https://ifl01eu-new.bozztv.com/am1abr/index.m3u8` |
| 2 | ServusTV | movies | AT | 403 | http_403 | `https://stv-live.akamaized.net/hls/live/2031011/lingeoSTVATwebPri/master.m3u8` |
| 3 | KN Music TV | music | AZ | 403 | http_403 | `https://cdn4.yayin.com.tr/kntv/tracks-v1a1/mono.m3u8` |
| 4 | ARB 24 | news | AZ | 403 | http_403 | `https://az.tvstream.az/hls/stream5/stream.m3u8` |
| 5 | Xezer TV | other | AZ | 200 | segment_http_403 | `https://xezer.tvstream.az/hls/stream/index.m3u8` |
| 6 | CBC Sport | sport | AZ | 403 | http_403 | `https://cbcsports-live.lg.mncdn.com/cbcsports_live/cbcsports/playlist.m3u8` |
| 7 | Soyuzny | other | BY | 200 | segment_http_404 | `https://souzny.mediacdn.ru/cdn/souzny/playlist.m3u8` |
| 8 | Vantage Rock | music | EE | 200 | segment_http_404 | `https://hls.vantagetv.ee/vrock_stream/index.m3u8` |
| 9 | Clan | kids | ES | 200 | segment_http_403 | `https://rtvelivestream.rtve.es/rtvesec/clan/clan_main.m3u8` |
| 10 | Esport3 | sport | ES | 403 | http_403 | `https://directes-tv-cat.3catdirectes.cat/live-content/esport3-hls/master.m3u8` |
| 11 | Teledeporte | sport | ES | 200 | segment_http_403 | `https://rtvelivestream.rtve.es/rtvesec/tdp/tdp_main.m3u8` |
| 12 | Yle Teema & Fem | movies | FI | 403 | http_403 | `https://yletv.akamaized.net/hls/live/622367/yletvteemafemfin/playlist.m3u8` |
| 13 | Euronews Georgia | news | GE | 200 | not_hls | `http://nue01-edge01.itdc.ge/euronewsgeorgia/mpegts` |
| 14 | Rustavi 2 | other | GE | 200 | not_hls | `http://nue01-edge01.itdc.ge/rustavi2hqnew/mpegts` |
| 15 | Rai YoYo | kids | IT | 200 | not_hls | `https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=746899` |
| 16 | Rai Movie | movies | IT | 200 | not_hls | `https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=747002` |
| 17 | Rai Sport | sport | IT | 200 | not_hls | `https://mediapolis.rai.it/relinker/relinkerServlet.htm?cont=358025` |
| 18 | Silk Way Cinema | movies | KZ | 403 | http_403 | `https://stream.qazcdn.net/ex6r514/silkwaycinema/index.m3u8` |
| 19 | MuzzOne | music | KZ | None | network: timed out | `https://streams.adapto.kz/hls/live/muzzone/main_stream.m3u8` |
| 20 | 24KZ | news | KZ | 403 | http_403 | `https://fs.uplink.kz/24KZ/mono.m3u8?token=onlinetv` |
| 21 | Novoe televidenie | other | KZ | 200 | segment_http_404 | `https://live.zhanafm.kz:8181/memfs/fd715789-382f-4ec6-b4ba-d8e2fde59c7b.m3u8` |
| 22 | Qonaev Media | other | KZ | None | network: timed out | `https://s.qonaevtv.kz/live/qonaev/playlist.m3u8` |
| 23 | Rika TV | other | KZ | 503 | http_503 | `https://live-rikatv.cdnvideo.ru/rikatv/rikatv_tcode.sdp/playlist.m3u8` |
| 24 | Aqjaiyq | regional | KZ | 404 | http_404 | `https://stream.kaztrk.kz/regional/oraltv/index.m3u8` |
| 25 | TVR Moldova | other | MD | None | network: [Errno 11001] getaddrinfo failed | `https://tvr-tvrmoldova.cdn.zitec.com/live/tvrmoldova/main.m3u8` |
| 26 | Astrahan.Ru Sport | sport | RU | 200 | segment_http_404 | `https://streaming.astrakhan.ru/astrakhanrusporthd/playlist.m3u8` |
| 27 | MiMi TV | kids | UZ | 403 | http_403 | `https://fl.biztv.media/MiMiTV_720/playlist.m3u8` |
| 28 | BIZ Cinema | movies | UZ | 403 | http_403 | `https://fl.biztv.media/cinema_720_EMfSyXgoRdiIHgldXTZICucKTIeCKO/index.m3u8` |
| 29 | BIZ Music | music | UZ | 403 | http_403 | `https://fl.biztv.media/music_720_QAKpGmVUjaPApCNjpsgBxrdqNihAkl/index.m3u8` |
| 30 | BIZ TV | other | UZ | 403 | http_403 | `https://fl.biztv.media/biz_tv_720_uni8jhub4h8fub4idejswh8dh3j94finbu4nidj39inwsj92in3d/index.m3u8` |

## Slate false positives — `stream8.cinerama.uz` (10)

The following candidates returned a valid `#EXTM3U`, a v3 media playlist and a real
H.264+AAC TS segment — but the master redirected to `/blocked/`, and all ten resolved to
the **same** media playlist and sequence number. This is the known cinerama geo-block
slate, not the named channel. Rejected; keep the guard in autofinder.

| # | Channel | Tested URL | Resolved (slate) URL |
|---:|---|---|---|
| 1 | Nickelodeon CIS | `https://stream8.cinerama.uz/1500/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 2 | Detskiy | `https://stream8.cinerama.uz/1033/tracks-v1a1/mono.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 3 | Multilandia | `https://stream8.cinerama.uz/1440/tracks-v1a1/mono.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 4 | Bolajon | `https://stream8.cinerama.uz/1007/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 5 | Kinoteatr | `https://stream8.cinerama.uz/1009/tracks-v1a1/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 6 | FTV Uzbekistan | `https://stream8.cinerama.uz/1018/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 7 | O'zbekiston 24 | `https://stream8.cinerama.uz/1011/tracks-v1a1/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 8 | UzReport TV | `https://stream8.cinerama.uz/1015/tracks-v1a1/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 9 | O'zbekiston | `https://stream8.cinerama.uz/1001/tracks-v1a1/playlist.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |
| 10 | Sport Uzbekistan | `https://stream8.cinerama.uz/1004/tracks-v1a1/mono.m3u8` | `https://stream8.cinerama.uz/blocked/tracks-v1a1/mono.m3u8` |

## Egress notes

- Direct egress is Kazakhstan (the same host used by the earlier reports). KZ, BY, AM, GE,
  AZ, UZ, MD and most international sources answered 200 directly with an empty Referer.
- Eight German-language / German-hosted streams returned **403 direct** and **200 via the
  local 4444 proxy**: ARTE Deutsch, ARTE Français, 3sat, ZDFinfo, phoenix, ZDFneo,
  Curiosity NOW, MagellanTV Now. The proxy path is recorded in each entry.
- ZDF/3sat/phoenix/ZDFneo media playlists are **video-only** (audio is a separate
  `EXT-X-MEDIA` rendition), so they are platform-incompatible for a direct media-URL import
  even though they play in a browser that resolves the master.
- `stream8.cinerama.uz` now serves 200 + valid TS from KZ but redirects every channel to
  `/blocked/` — a geo-slate, not a working source.

## Import notes

1. **Import the green set** (tier `green`): media-playlist URLs only, exactly as listed;
   they need no Referer, Cookie or auth header from this host.
2. **Amber set**: usable after a health check. `tkn`/`nimblesessionid`/`id` values are
   issued per session and must be refreshed from the master; `http` entries have no TLS
   alternative; the two recheck failures need a retry loop.
3. **Do not import** `incompatible` entries (HLS v4/v5/v6, `EXT-X-INDEPENDENT-SEGMENTS`,
   or no audio in the media playlist) and do not import the cinerama slate.
4. Suggested categories are already in the JSON (`news/sport/movies/series/music/kids/docs/
   regional/other`); `culture` was folded into `docs`.
5. `hls_proxy_host=` on TDK 42 / Tooku is a CDN routing parameter, not an auth token; the
   URL works as-is.
6. The JSON (`tools/channels/extra-candidates.json`) carries per-entry probe evidence
   (`playlist.status/ms/bytes`, `segment.status/bytes/ts/pat/pmt`, `live.seq_before/after/
   delta`, `sdt`), the source ID, and the variant list for master inputs, so the import lane
   can merge without re-probing. `input_url` is the exact URL tested; `url` is the resolved
   media playlist (master inputs were resolved one level).

## Recommendations

1. Prefer KZ official CDNs (`*.qazcdn.com`, `stream.kaztrk.kz`, `*.cdnvideo.ru` regional)
   for regional breadth: 17 KZ channels pass the strict gate.
2. The Belarus `beltelecom.by` set (10 channels) is the largest single-country green block;
   all v3, 1080p, AAC, tokenless.
3. Add `ARTE`, `Curiosity`, `MagellanTV`, `WaterBear` and `WildEarth` for documentary
   breadth, but serve ARTE/Curiosity/Magellan through a proxy-aware path or re-test from a
   non-blocked egress.
4. Re-run the verifier before merging: session tokens (`tkn`, `nimblesessionid`, `id`) and
   Amagi/Stingray resource ids can rotate.
5. Keep the slate guard (`/blocked/`, identical media URL across channels) in autofinder —
   it caught 10 would-be false greens in this pass.
