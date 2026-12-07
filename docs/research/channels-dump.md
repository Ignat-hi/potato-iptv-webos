# Public IPTV dumps — harvest, dedupe, host probe

Lane: `channels-dump`. Date: 2026-12-07. Status: complete.

Scope: find public and gray M3U channel dumps, merge and dedupe them, probe every
selected HLS stream from this host, and hand the import lane a verified candidate
set. All probes ran on the host (Windows 11, Python 3.13, direct egress from
Almaty/KZ). No emulator was used, no app file was edited, and nothing was
committed or pushed.

Deliverables:

| file | contents |
|---|---|
| `tools/channels/probe_dump.py` | stdlib-only M3U collector, HLS/TS prober, `--self-test` |
| `tools/channels/dump-candidates.json` | 844 probed candidates, 455 verified, grouped by channel |
| `docs/research/channels-dump.md` | this report |

`tools/channels/import_channels.py` and `tools/channels/extra-candidates.json`
belong to the import lane and were not touched.

## Result at a glance

| metric | value |
|---|---:|
| sources merged | 8 |
| raw entries across sources | 53,408 |
| HLS entries in the collect corpus | 34,246 |
| unique HLS URLs after dedupe | 21,377 |
| distinct channel groups | 18,439 |
| broad eligible set after category/country caps | 21,217 |
| stratified probe set (one per group) | 720 |
| same-channel alternates added | 87 + 37 |
| **tested** | **844** |
| **verified** (`ok=true`) | **455** |
| failed | 389 |
| skipped | 0 |
| verified rate | 53.91% |
| verified linear (non-VOD) | 435 |
| verified VOD-like (excluded from import) | 20 |
| channel groups in probe set | 720 |
| groups with at least one verified stream | 421 |
| groups with 2–4 tested candidates | 87 |
| groups with multiple candidates and a verified one | 60 |
| groups with more than one verified candidate | 27 |
| verified countries/territories | 114 |
| verified streams with no country metadata | 123 |

The JSON is 2,586,641 bytes, has 0 duplicate URLs, 0 missing required fields,
and no invalid country codes.

## Sources

`unique` is the number of distinct URLs in that source (HLS plus any direct
`.ts`/`.mp4`), so it can be a few higher than the HLS column; `only here` is the
number of its URLs absent from every other source (raw union 21,439 before the
18+ exclusion). The table sums to 34,254 HLS entries; the collect summary
recorded 34,246 HLS after its final entry-level filters and before URL dedupe,
which is the number carried into selection. `tested/verified` is the stratified
probe selection, not the whole source; small selections from S3/S6/S7 are not a
quality verdict on those lists.

| id | source | provenance | entries | HLS | unique | only here | tested | verified |
|---|---|---|---:|---:|---:|---:|---:|---:|
| S1 | [iptv-org/iptv index](https://iptv-org.github.io/iptv/index.m3u) ([repo](https://github.com/iptv-org/iptv)) | public community aggregator, Unlicense; official and unofficial streams mixed | 11,608 | 11,064 | 11,083 | 2,899 | 470 | 299 |
| S2 | [Free-TV/IPTV playlist](https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8) | public curated free-TV list, no licence declared | 2,190 | 1,935 | 1,917 | 101 | 48 | 16 |
| S3 | [snake-git/IPTV-2026](https://raw.githubusercontent.com/snake-git/IPTV-2026/master/playlist.m3u8) | public GitHub dump; largely a Free-TV snapshot (1,650 of 1,750 URLs shared) | 2,068 | 1,770 | 1,750 | 69 | 4 | 0 |
| S4 | [iptv2live verified playlist](https://iptv2live.com/playlists/49f648b2-verified-playlist.m3u) | gray aggregator; its URL set is a strict subset of S1 | 2,122 | 2,047 | 2,048 | 0 | 0 | 0 |
| S5 | [iptv.org.ua avto-full](https://iptv.org.ua/iptv/avto-full.m3u) + [kino-plus](https://iptv.org.ua/iptv/kino-plus.m3u) | gray RU/UA self-updating dump; 18+ category dropped; movie feeds tagged `KINO ZAL (VPN)` | 4,652 | 4,037 | 4,050 | 2,539 | 140 | 113 |
| S6 | [justloop gist](https://gist.githubusercontent.com/justloop/f985f43a89efe41100a67876fe540184/raw) | public gist; 16,903 of 17,124 entries are direct Xtream `.ts` endpoints, only 220 HLS; card-sharing style hostnames | 17,124 | 220 | 220 | 212 | 2 | 0 |
| S7 | [francoisjacques gist](https://gist.githubusercontent.com/francoisjacques/0ca384a294b9078e58b29c65fda730a9/raw) | small public M3U gist; mostly North America/Caribbean | 172 | 167 | 152 | 146 | 4 | 0 |
| S8 | [shovo127/IPTV-By-Shovo Pages](https://shovo127.github.io/IPTV-By-Shovo/index.m3u) ([repo](https://github.com/shovo127/IPTV-By-Shovo)) | stale iptv-org fork snapshot (repo MIT); 7,356 URLs shared with current S1, 5,507 absent from all sources | 13,472 | 13,014 | 13,015 | 5,507 | 176 | 27 |

Source notes:

- S1 is the backbone: active daily, widest country coverage, 299 verified streams.
  It also supplies most of the clean 1080p FAST channels.
- S5 has the highest verified rate in the sample (113/140, 80.7%) and the largest
  pool of streams absent from iptv-org: UA/RU local, movie and music feeds. It is
  also where most tokenized URLs and most VOD-like movie titles come from.
- S4 adds nothing: 0 URLs not already in S1, so it was dropped by URL dedupe.
- S3 is a Free-TV snapshot and adds 69 URLs; the 4 selected probes all failed.
- S6 and S7 are tiny HLS subsets of large gists. Their unique URLs were mostly
  crowded out of the stratified one-per-channel selection, so 0/2 and 0/4 say
  nothing about their real yield. S6's 16,903 direct `.ts` endpoints were not
  probed at all: the probe gates on `#EXTM3U`.
- S8 is an archive. 27 of 176 probes passed, and it is the only source for some
  dropped-from-iptv-org URLs (for example QazSport).

## Method

### Harvest and normalisation

- Playlists were downloaded with the TV user agent used by the app
  (`Mozilla/5.0 (Web0S; Linux/SmartTV) ... WebAppManager`), cached outside the
  repo, and parsed as UTF-8 with BOM tolerance.
- Each `#EXTINF` record keeps `tvg-id`, `tvg-logo`, `tvg-country`, `tvg-language`,
  `group-title` and `#EXTGRP`. Relative URLs are resolved against the playlist.
- Channel key = NFKC-normalised, lower-cased name with quality/country tags
  stripped (`HD`, `(1080p)`, `[Not 24/7]`, `UA`, `VIP`, ...). The key is emitted
  as `group`; `group_size` and `group_rank` are attached after merging.
- Country comes from `tvg-country`/`country`, then the ISO alpha-2 suffix of
  `tvg-id`, then a `(XX)` prefix in `group-title`. Three-letter suffixes are
  rejected because they are usually file extensions: the first run inferred
  `XML` from `.../epg.xml` for 4 Film TV entries; those now have an empty country.
- Category is inferred from the channel name against the app's existing buckets
  (news, general, movies, series, kids, music, sports, documentary, culture,
  education, business, lifestyle, family, ...).
- VOD-like entries are flagged only on hard signals: `/vod/`, `/hls-vod/`,
  `.mp4`, release tags, or a movie title with a year. The check is deliberately
  conservative; 21 records were flagged.

### Selection

- Broad collect applied per-category and per-country caps and produced 21,217
  eligible records.
- The probe set is stratified: one candidate per channel group (720), with
  priority names first and caps per category and country. Two alternate passes
  then added same-group streams (87 and 37) so the import lane gets fallbacks.
- Final probe input: 844 records across 720 groups.

### Probe gates

For every URL, in this order:

1. HTTP GET the manifest with a 10 s timeout, at most 4 MiB. Require HTTP 2xx
   and a body starting with `#EXTM3U`.
2. If it is a master, choose the first video variant (H.264 preferred, then
   highest bandwidth), resolve it, and re-check the media playlist.
3. Reject playlists with no segments, `#EXT-X-KEY` encryption, or an fMP4
   `#EXT-X-MAP`.
4. Fetch the first TS segment (up to 3 segment attempts, 1 MiB cap) and require
   at least one 188-byte packet with `0x47` sync.
5. Parse PAT/PMT for stream types: 0x1B H.264, 0x24 HEVC, 0x0F AAC, 0x03/0x04
   MP2/MP3, 0x81 AC-3, 0x87 E-AC-3. Where video is H.264, parse the SPS for real
   width/height. `ffprobe` is not installed on this host, so codecs and
   resolution come from the transport stream itself, not from an external tool.
6. Record HTTP status, manifest/segment timings, HLS version, variant attributes,
   measured bitrate, flags, and a compatibility verdict.

Concurrency was 8 workers, 10 s per URL, bounded by a deadline. Verified means
the manifest parsed and a TS segment synced; it is not a 10-minute soak test.

A missing 1080p name tag does not mean the stream is not 1080p: SPS measurement
overrides playlist names in both directions. For example QazSport is labelled
`(480p)` but its SPS is 1920x1080.

## Results

### By category

`linear verified` excludes VOD-like records. All VOD-like records are in movies.

| category | tested | verified | failed | linear verified | VOD tested | VOD verified |
|---|---:|---:|---:|---:|---:|---:|
| animation | 1 | 0 | 1 | 0 | 0 | 0 |
| auto | 3 | 3 | 0 | 3 | 0 | 0 |
| business | 15 | 7 | 8 | 7 | 0 | 0 |
| comedy | 4 | 1 | 3 | 1 | 0 | 0 |
| cooking | 2 | 1 | 1 | 1 | 0 | 0 |
| culture | 35 | 17 | 18 | 17 | 0 | 0 |
| documentary | 15 | 9 | 6 | 9 | 0 | 0 |
| education | 25 | 17 | 8 | 17 | 0 | 0 |
| family | 9 | 4 | 5 | 4 | 0 | 0 |
| general | 145 | 89 | 56 | 89 | 0 | 0 |
| kids | 68 | 35 | 33 | 35 | 0 | 0 |
| legislative | 14 | 3 | 11 | 3 | 0 | 0 |
| lifestyle | 12 | 7 | 5 | 7 | 0 | 0 |
| movies | 117 | 72 | 45 | 52 | 21 | 20 |
| music | 105 | 72 | 33 | 72 | 0 | 0 |
| news | 125 | 73 | 52 | 73 | 0 | 0 |
| outdoor | 1 | 1 | 0 | 1 | 0 | 0 |
| religion | 2 | 1 | 1 | 1 | 0 | 0 |
| series | 22 | 8 | 14 | 8 | 0 | 0 |
| shopping | 7 | 2 | 5 | 2 | 0 | 0 |
| sports | 116 | 32 | 84 | 32 | 0 | 0 |
| weather | 1 | 1 | 0 | 1 | 0 | 0 |
| **total** | **844** | **455** | **389** | **435** | **21** | **20** |

Music, news, general and kids carry the volume. Sports has the largest absolute
loss (84 failures, 32/116 verified, 27.6%) because many sports URLs are
event-only, geo-blocked or expired; legislative is lower by rate (3/14) but on a
much smaller sample. The verified sports streams are mostly Israeli, Asian and
FAST sports channels.

### Compatibility

`native_hls` = H.264 + AAC, HLS version ≤ 3, no encryption, no fMP4 map, no
`EXT-X-MEDIA` in the master. `hlsjs_mse` = H.264 + AAC regardless of HLS version
or extra tags. `neither` is not automatically garbage; it is a codec the app's
MSE path cannot play.

| verdict | verified streams | linear |
|---|---:|---:|
| native HLS | 377 | 357 |
| HLS.js / MSE (includes native) | 425 | 405 |
| neither (HEVC, MPEG-2, AC-3/MP2, unknown, encrypted) | 30 | 30 |

Importable counts after filters (see merge section):

| filter | candidates | channels |
|---|---:|---:|
| linear + MSE-capable | 405 | 377 |
| linear + native | 357 | 331 |
| linear + MSE-capable + tokenless | 335 | 320 |
| linear + native + tokenless | 288 | 275 |

The 30 "neither" records are a codec review list, not a discard list. Disjoint
buckets: 6 HEVC video, 6 MPEG-2 video, 7 H.264 + MP3, 3 H.264 + AC-3, 1 H.264 +
MP2, 1 H.264 + AAC-LATM, 3 H.264 with no audio (2 of them encrypted), and 3 with
no video (2 radio-only AAC, 1 AAC+MP2). The import lane's `native_only` tier may
accept some HEVC/MP2 streams; this report only says the MSE path cannot.

### Resolution, HLS version, timing

Verified measured heights: 1080p 268, 720p 101, 576p 36, 480p 14, 2160p 3,
1600p 2, 800p 5, 400p 4, 360p 5, other heights 12, unknown 5. Sum 455.

HLS versions seen among verified media playlists: v1 6, v3 396, v4 2, v5 7,
v6 41, v7 3. 348 were master playlists, 107 were direct media playlists.

Probe timings (manifest + variant + segment) among verified: p50 2.9 s,
p95 7.2 s, max 82.6 s. The slow tail is segment fetches from overloaded hosts.

### Failure reasons

| reason | count |
|---|---:|
| http_403 | 86 |
| http_404 | 65 |
| timeout | 59 |
| dns_error | 41 |
| tls_error | 38 |
| segment_not_ts | 27 |
| network_error | 12 |
| not_m3u (HTML/error page) | 12 |
| http_500 | 11 |
| http_400 | 6 |
| http_503 | 5 |
| variant_dns_error | 4 |
| segment_http_403 | 4 |
| http_451 | 4 |
| variant_http_404 | 2 |
| other | 13 |

All verified manifests returned HTTP 200. The 403/404/451 group is the largest
single loss: dead or geo-fenced origins, not parser failures.

### Quality caveats

- **Tokenized URLs: 79 verified, all linear.** These carry a JWT or session token
  in the path/query. 15 expire within 14 days and are marked `expiry_soon`;
  `expires_in_days` and `expiry_epoch` are filled when the JWT contains `exp`.
  A stored tokenized URL is a snapshot, not a permanent stream.
- **Geo labels lie in both directions.** 7 verified streams have `[Geo-blocked]`
  in the source name but passed from this host; 2 encrypted streams also passed
  the manifest/segment gate but cannot be played without keys.
- **`[Not 24/7]`: 17 verified.** These are part-time feeds; they may be offline
  at playback time even though the probe passed.
- **Encrypted: 2 verified** (A&E Crime 360, FOX LOCAL Los Angeles). Both are
  AES-128 HLS; compatibility is false and they must not be imported as-is.
- **VOD: 21 tested, 20 verified, all movies.** They are movie titles served over
  HLS (`Первый мститель`, etc.), not linear channels. Do not import them into
  the channel roster.
- **Radio-only records** (BBC Asian Network, BBC Radio 1) passed because they
  have AAC audio and no video. Import should reject records with no video.
- **Name/height mismatch is common.** Trust `resolution.height` when
  `resolution.source == "sps"`; the source name tag is often stale.
- **Grouping is name-based and does not transliterate.** `1+1 Марафон` and
  `1+1 Marafon` are separate groups. Import should run a second transliteration
  pass if it wants to merge those.
- **`group_rank` is collection order, not quality order.** Example: in group
  `1+1 україна`, rank 1 is MSE-incompatible while rank 2 is native. Re-rank
  inside the group (see below); do not take rank 1 blindly.

### Notable verified examples

All examples are linear, tokenless, and were verified on 2026-12-07.

| channel | country | measured | compatibility | source |
|---|---|---|---:|---|
| Al Jazeera English (1080p) | QA | 1920x1080 | native + MSE | S1 |
| DW | DE | 1920x1080 | native + MSE | S2 |
| France 24 FAST English (1080p) | — | 1920x1080 | native + MSE | S8 |
| CNBC Arabiya (1080p) | AE | 1920x1080 | native + MSE | S1 |
| 24 Канал | — | 1920x1080 | native + MSE | S5 |
| 1+1 International HD (720p) | UA | 1920x1080 | MSE only | S1 |
| HBO 2 (Poland) (1080p) | PL | 1920x1080 | native + MSE | S1 |
| KCM | SG | 1920x1080 | native + MSE | S1 |
| DLTV 1 (1080p) | TH | 1920x1080 | native + MSE | S1 |
| 5Live (1080p) | IL | 1920x1080 | native + MSE | S1 |
| Abai TV (720p) | KZ | 1920x1080 | native + MSE | S1 |
| Balapan HD (1080p) | KZ | 1920x1080 | native + MSE | S1 |
| QazSport (480p) [Geo-blocked] | KZ | 1920x1080 | native + MSE | S8 |
| Bab Al Hara (1080p) | SA | 1920x1080 | native + MSE | S1 |

### Kazakhstan and RU federal coverage

- Four verified `country=KZ` channels: QazSport (S8), Balapan HD (S1), Balapan
  International (S1), Abai TV (S1). All are H.264/AAC and native-ready.
- RU federal is a gap in these public dumps: NTV (RU, 576p) timed out, Channel
  One Eurasia returned 403 (tokenized), and the stratified sample produced only
  360° as a verified RU federal-style channel. The import lane's existing
  149-record roster (built from earlier research reports) already covers НТВ,
  Первый канал, Россия 1/24, СТС and others; do not expect this dump set to
  replace them.

## Proxy retry experiment

The baseline is direct host egress. To measure what geo-blocking costs, 24
direct failures were re-probed through the local HTTP CONNECT proxy
`127.0.0.1:4444` (ThroneCore) at 2026-12-07T12:15Z, with the same gates:

| result | count |
|---|---:|
| retested | 24 |
| recovered | 4 (16.7%) |
| still failed | 20 (12x 403, 6x timeout, 1x 451, 1x network) |

Recovered, not merged into the deliverable JSON:

| channel | country | resolution | codecs |
|---|---|---:|---|
| Fox KMSP-TV (1080p) | US | 1920x1080 | H.264/AAC |
| MRTV Farmer | MM | 1920x1080 | H.264/AAC |
| MRTV NRC | MM | 1920x1080 | H.264/AAC |
| 5Dias TV | PY | 1920x1080 | H.264/AAC |

These are proxy-only from this host. They were left out of `dump-candidates.json`
so every `ok=true` in the deliverable means "verified on direct host egress".
If the app ever ships an optional proxy mode, these four are the documented
upside; they would need an `egress: "proxy"` marker and a re-probe.

## What the import lane should merge

The JSON is deliberately raw evidence plus derived fields. Recommended pipeline:

1. **Exclude existing roster and prior lanes first.** `channels-import` already
   has 19 existing channels and 149 imported records; dedupe by channel name and
   by URL host+path before adding anything here. This report does not duplicate
   that exclusion.
2. **Base filter:** `ok == true`, `vod_likely == false`,
   `compat.hlsjs_mse == true` → 405 candidates over 377 channels. If the app
   should only use the native path, use `compat.native_hls == true` → 357 over
   331 channels.
3. **Re-rank inside each `group`.** `group_rank` is collection order; sort by:
   native first, then MSE-capable, then tokenless, then unexpired, then measured
   height, then probe latency. Keep 2–3 streams per channel for fallback.
4. **Field mapping to `js/channels.js`:** `name` → `name`; `group` → grouping
   key; `category` → app group (`news` → Новости, `sports` → Спорт, `movies` →
   Кино, `kids` → Детские, `music` → Музыка, `general`/`culture` → Общие);
   `logo` → `logo` where present (356 verified); `tvg_id` → `epg` only if the id
   actually resolves in the app's EPG; `url` → `streams`; `engine: 'mse'` when
   `compat.native_hls` is false and MSE is true. `num`/`id` stay with the import
   lane.
5. **Tokenized records:** 79 verified linear candidates are tokenized. Either
   refresh them from the source playlist before generating the roster, or use
   them only as fallbacks. Drop any with `expiry_soon == true` (15 records) unless
   refreshed. Never hand-edit a token into the app.
6. **Skip:** the 20 verified VOD-like movie records, the 2 encrypted streams,
   radio-only records with no video, and streams with `compat` false on both
   paths unless the native tier explicitly accepts their codec.
7. **Unknown country (123 verified) is not a defect.** These are usually
   international FAST feeds or streams whose source omitted `tvg-country`.
   Country is metadata only; keep them if the name/category fits.
8. **Refresh policy:** `checked_at` is per candidate, `generated_at` is the run
   time. Re-probe at build time; treat tokenless URLs as good for days, tokenized
   URLs as good for hours.

A ready count check:

```bash
jq '[.candidates[] | select(.ok and (.vod_likely|not) and .compat.hlsjs_mse)] | length' \
  tools/channels/dump-candidates.json
# 405
```

## Provenance and legal note

S1 is an Unlicense repository but the streams it indexes are third-party
broadcasts; S2/S3/S6/S7 are public lists with no declared licence; S4 and S5 are
gray aggregators; S6 includes card-sharing style hostnames. None of these sources
provides redistribution rights, and a URL passing a probe proves reachability,
not authorisation. Treat the JSON as a candidate pool for user-supplied/opt-in
playlists, not as a licensed catalogue. The app already treats channel sources as
user configuration; this lane does not change that.

## Reproduction and verification

The tool is stdlib-only and runs under `python -I`:

```bash
# unit/self-test: synthetic PAT/PMT/SPS/TS + local HTTP server
python -I tools/channels/probe_dump.py --self-test

# collect a merged, deduped candidate set
python -I tools/channels/probe_dump.py collect \
  --playlist S1=https://iptv-org.github.io/iptv/index.m3u \
  --playlist S5=https://iptv.org.ua/iptv/avto-full.m3u \
  --out tools/channels/candidates.json

# probe with the settings used here
python -I tools/channels/probe_dump.py probe \
  --input tools/channels/candidates.json \
  --out tools/channels/probe-results.json \
  --workers 8 --timeout 10 --segment-timeout 10
```

Verification evidence for this report:

| check | result |
|---|---|
| `python -I tools/channels/probe_dump.py --self-test` | 27/27 passed |
| `python -m ruff check tools/channels/probe_dump.py` | exit 0, "All checks passed!" |
| `python -m pylint --rcfile=pylintrc tools/channels/probe_dump.py` | exit 0 |
| `pyright tools/channels/probe_dump.py` | 0 errors, 0 warnings, 0 informations |
| JSON required fields | 0 missing across 844 records |
| duplicate candidate URLs | 0 |
| invalid country codes | 0 (all non-empty are 2-letter uppercase) |

Probe run timestamp: 2026-12-07T12:07:04Z. Proxy retry: 2026-12-07T12:15:34Z.
