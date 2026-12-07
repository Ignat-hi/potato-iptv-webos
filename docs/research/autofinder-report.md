# Autofinder — проверка публичных HLS-потоков

Дата прогона: 2026-12-07T07:33:16Z

Источники: docs=165, seeds=16, m3u=2, discover=60

Прокси: http://127.0.0.1:4444 · воркеров 10 · таймаут 10.0 с · ретраев 1 · бюджет 300.0 с

## Как это работает

1. Кандидаты собираются из `docs/research/*.md` (`--from-docs`), JSON-сидов (`--seeds`), m3u-файлов и каталогов (`--from-m3u`) и публичных индексов iptv-org (`--discover`, только по явному флагу).
2. Каждый URL проверяется конкурентно, с общим дедлайном. Плейлист качается с телевизионным User-Agent, редиректы считаются вручную, gzip распаковывается для разбора, но сам gzip-манифест считается непригодным для webOS 3.0.
3. Master-плейлист раскрывается: `#EXT-X-STREAM-INF` (RESOLUTION/BANDWIDTH/CODECS/AUDIO) ранжируется в пользу H.264 без отдельной AUDIO-группы, относительный URI разрешается от итогового адреса.
4. Скачиваются первые 1–2 сегмента. Требуется синхробайт TS `0x47`; PAT/PMT разбираются, кодеки определяются по stream_type: H.264 `0x1B`, AAC/ADTS `0x0F`, MP2 `0x03`/`0x04`, HEVC `0x24`.
5. Результат получает tier и score. `green` — H.264+AAC в TS без токенов, редиректов и платформенных ограничений; `native_only` — единственная особенность это HEVC-видео и/или MP2-аудио: такой поток играет только нативной медиа-трубкой webOS 3.0, MSE/hls.js его не декодирует; `amber` — прочий рабочий поток с подписью, http, редиректами или кодеком вместе с другим флагом; `red` — мёртвый/неразобранный/несовместимый.

Платформенные правила повторяют `tools/check_streams.js`: HLS v3, без `#EXT-X-MEDIA`, `#EXT-X-MAP`/fMP4, `#EXT-X-I-FRAME-STREAM-INF` и `#EXT-X-INDEPENDENT-SEGMENTS`.

## Итоги

| показатель | значение |
|---|---:|
| кандидатов | 226 |
| green | 64 |
| native_only | 2 |
| amber | 56 |
| red | 104 |
| источник `discover` | 45 |
| источник `docs` | 165 |
| источник `seeds` | 16 |

Видео: h264: 126, н/д: 100.
Аудио: aac: 109, н/д: 99, mp2: 18.

## Победители

| # | tier | score | канал | кодеки | разрешение | задержка | URL |
|---:|---|---:|---|---|---|---:|---|
| 1 | green | 100 | research-cdn-report #11 | H264+AAC | - | 642 мс | `https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_sdhigh.m3u8` |
| 2 | green | 100 | research-iptvorg-report #5 | H264+AAC | - | 806 мс | `https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_hdhigh.m3u8` |
| 3 | green | 100 | research-github-report #2 | H264+AAC | - | 1113 мс | `https://cdn.ntv.ru/ntv2/tracks-v1a1/mono.m3u8` |
| 4 | green | 100 | research-intl-report #24 | H264+AAC | - | 1176 мс | `https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_578.m3u8` |
| 5 | green | 100 | research-ntv-report #4 | H264+AAC | - | 1272 мс | `https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v2a1/mono.ts.m3u8?filter.tracks=v2a1` |
| 6 | green | 100 | NTV vitrina 1tvch | H264+AAC | 270x152 | 1388 мс | `https://cdn.ntv.ru/vitrina18/tracks-v1a1/mono.m3u8` |
| 7 | green | 100 | research-ru-ent-report #5 | H264+AAC | - | 1620 мс | `https://stream.smotrim.ru/hls2/karusel/playlist_2.m3u8` |
| 8 | green | 100 | research-intl-report #23 | H264+AAC | - | 1650 мс | `https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_3360.m3u8` |
| 9 | green | 100 | research-ntv-report #3 | H264+AAC | - | 1654 мс | `https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v1a1/mono.ts.m3u8?filter.tracks=v1a1` |
| 10 | green | 100 | research-ntv-report #7 | H264+AAC | - | 1822 мс | `https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8?filter.tracks=v2a1` |
| 11 | green | 100 | 24 Horas Catalunya (720p) | H264+AAC | 1280x720 | 1843 мс | `https://rtvelivestream.rtve.es/rtvesec/cat/24h_cat_main_dvr_720.m3u8` |
| 12 | green | 100 | research-intl-report #21 | H264+AAC | - | 1980 мс | `https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/stream03/streamPlaylist.m3u8` |
| 13 | green | 100 | DEMO ToS 750p | H264+AAC | - | 2013 мс | `https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/tears-of-steel-audio_eng=128002-video_eng=2200000.m3u8` |
| 14 | green | 100 | research-intl-report #17 | H264+AAC | - | 2023 мс | `https://liveprodeuwest.global.ssl.fastly.net/eu1/Channel-EUTVqvs-AWS-ireland-2/Source-EUTVqvs-10000-1-sknn1p-BP-HD-4-KZVY3t6YToC2_live.m3u8` |
| 15 | green | 100 | research-github-report #6 | H264+AAC | - | 2055 мс | `https://live.smotrim.ru/vgtrk/0/russia1-hd/720p.m3u8` |
| 16 | green | 100 | research-cdn-report #14 | H264+AAC | - | 2063 мс | `https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v3a1/mono.ts.m3u8` |
| 17 | green | 100 | 24 Horas (Spain) (720p) | H264+AAC | 1280x720 | 2160 мс | `https://rtvelivestream.rtve.es/rtvesec/24h/24h_main_dvr_720.m3u8` |
| 18 | green | 100 | research-cdn-report #10 | H264+AAC | - | 2228 мс | `https://live-gtrk.smotrim.ru/vgtrk/0/russia1-hd/792000_576p.m3u8` |
| 19 | green | 100 | research-intl-report #18 | H264+AAC | - | 2268 мс | `https://liveproduseast.global.ssl.fastly.net/evt/Channel-USEvt-AWS-virginia-2/Source-USEvt-10000-1-sdlg9j-BP-HD-4-W7WyphVQipuJ_live.m3u8` |
| 20 | green | 100 | research-intl-report #26 | H264+AAC | - | 2529 мс | `https://amg01079-nbcuuk-amg01079c2-samsung-gb-1258.playouts.now.amagi.tv/playlist360_p.m3u8` |
| 21 | green | 100 | research-iptvorg-report #9 | H264+AAC | - | 2535 мс | `https://tvspas.mediacdn.ru/cdn/spas/tracks-v1a1/mono.ts.m3u8` |
| 22 | green | 100 | research-iptvorg-report #4 | H264+AAC | - | 2609 мс | `https://live.smotrim.ru/vgtrk/0/kultura-hd/track_105_319a299f/chunklist.m3u8` |
| 23 | green | 100 | research-cdn-report #6 | H264+AAC | - | 2620 мс | `https://tvchannelstream1.tvzvezda.ru/cdn/tvzvezda/playlist_hdlow.m3u8` |
| 24 | green | 100 | research-cdn-report #12 | H264+AAC | - | 2627 мс | `https://live-gtrk.smotrim.ru/vgtrk/2/kultura-hd/track_101_ac6e4b11/chunklist.m3u8` |
| 25 | green | 100 | research-iptvorg-report #20 | H264+AAC | - | 2651 мс | `https://streams2.sofast.tv/vglive-sk-462904/mma_3500k.m3u8` |
| 26 | green | 100 | research-github-report #7 | H264+AAC | - | 2757 мс | `https://live.smotrim.ru/vgtrk/0/kultura-hd/track_104_319a299f/chunklist.m3u8` |
| 27 | green | 100 | research-intl-report #25 | H264+AAC | - | 2775 мс | `https://amg00222-amg00222c4-amgplt0002.playout.now3.amagi.tv/aljazeera-noscte/playlist360P.m3u8` |
| 28 | green | 100 | DEMO BBB 720p | H264+AAC | - | 2802 мс | `https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8` |
| 29 | green | 100 | research-intl-report #28 | H264+AAC | - | 2845 мс | `https://rt-ger.rttv.com/dvr/rtdeutsch/playlist_1600Kb.m3u8` |
| 30 | green | 100 | research-iptvorg-report #18 | H264+AAC | - | 2865 мс | `https://stream.smotrim.ru/hls2/vesti_fm/playlist_4.m3u8` |
| 31 | green | 100 | research-ru-ent-report #26 | H264+AAC | 1920x1080 | 3100 мс | `https://live.smotrim.ru/vgtrk/0/kultura-hd/track_105_319a299f/chunklist.m3u8` |
| 32 | green | 100 | research-cdn-report #9 | H264+AAC | - | 3264 мс | `https://live-gtrk.smotrim.ru/vgtrk/0/russia1-hd/1399200_576p.m3u8` |
| 33 | green | 100 | research-github-report #5 | H264+AAC | - | 3271 мс | `https://stream.smotrim.ru/hls2/russia_hd/playlist_6.m3u8` |
| 34 | green | 100 | research-intl-report #27 | H264+AAC | - | 3287 мс | `https://rt-rtd.rttv.com/dvr/rtdoc/playlist_1600Kb.m3u8` |
| 35 | green | 100 | research-cdn-report #3 | H264+AAC | - | 3307 мс | `https://live-gtrk.smotrim.ru/vgtrk/0/russia24-hd/1080p.m3u8` |
| 36 | green | 100 | 24/7 Canal de Noticias (360p) | H264+AAC | 1280x720 | 3316 мс | `https://panel.host-live.com:19360/cn247tv/Source.m3u8` |
| 37 | green | 100 | research-iptvorg-report #10 | H264+AAC | - | 3406 мс | `https://stream.smotrim.ru/hls2/karusel/playlist_3.m3u8` |
| 38 | green | 100 | research-iptvorg-report #19 | H264+AAC | - | 3473 мс | `https://stream.smotrim.ru/hls2/radio_rus/playlist_4.m3u8` |
| 39 | green | 100 | research-intl-report #3 | H264+AAC | - | 3784 мс | `https://amg00222-amg00222c4-amgplt0002.playout.now3.amagi.tv/aljazeera-noscte/playlist720P.m3u8` |
| 40 | green | 100 | research-intl-report #30 | H264+AAC | 1920x1080 | 3964 мс | `https://english-livebkali.cgtn.com/live/encgtn_0.m3u8` |

Показаны первые 40 из 64.

## Native-only (нативный pipeline)

HEVC-видео и/или MP2-аудио декодирует только нативная медиа-трубка webOS 3.0. MSE/hls.js такие потоки не воспроизводит: HEVC нет в Chromium 38, MP2 нет в codec map и в TS-remuxer hls.js. В ростере они идут только при `--min-tier amber` и с `engine: 'native'`.

| # | tier | score | канал | кодеки | разрешение | задержка | URL |
|---:|---|---:|---|---|---|---:|---|
| 1 | native_only | 85 | research-ru-federal-report #22 | H264+MP2 | 720x576 | 5299 мс | `https://stitch.teletarget.ru/vintera/tvcsd/ray2/179662882366479cd9ebcba779ba3fa55eae7e4db635bc436476f7784beb9dd9/lvl1.m3u8` |
| 2 | native_only | 85 | research-ru-ent-report #23 | H264+MP2 | - | 6566 мс | `https://vod.tuva.ru/friday/tracks-v1a1/mono.ts.m3u8` |

Полные URL с токенами — в `dist/autofinder/verified.json` и в выводе `--emit-roster`; в отчёте значения токенов замаскированы.

## Отказы

| код | сколько | смысл |
|---|---:|---|
| `http_403` | 31 | HTTP 403 — доступ запрещён |
| `gzip_manifest` | 23 | Content-Encoding: gzip — нативный загрузчик webOS 3.0 не распакует |
| `http_404` | 16 | HTTP 404 — адрес не найден |
| `platform_independent` | 7 | #EXT-X-INDEPENDENT-SEGMENTS — webOS 3.0 не поддерживает |
| `http_5xx` | 5 | HTTP 5xx — ошибка сервера |
| `not_hls` | 4 | ответ не начинается с #EXTM3U |
| `platform_hls_version` | 4 | #EXT-X-VERSION > 3 — webOS 3.0 понимает только HLS v3 |
| `network_error` | 3 | сетевая ошибка/DNS/TLS |
| `no_video` | 3 | в PMT нет видеопотока |
| `timeout` | 3 | таймаут запроса |
| `no_audio` | 2 | в PMT нет аудиопотока |
| `segment_status` | 2 | сегмент отдал не 200/206 |
| `too_large` | 2 | плейлист больше лимита |
| `http_status` | 1 | HTTP-статус не 200 |
| `platform_fmp4` | 1 | fMP4 (EXT-X-MAP/.m4s) — webOS 3.0 не поддерживает |

Примеры (первые 12):

- `gzip_manifest` — research-cdn-report #13: `http://cdn.ntv.ru/ntv0/tracks-v1a1/mono.m3u8`
- `gzip_manifest` — НТВ hit: `http://cdn.ntv.ru/th_hit/tracks-v1a1/mono.m3u8`
- `gzip_manifest` — НТВ 1080p: `https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8`
- `gzip_manifest` — research-github-report #4: `https://cdn.ntv.ru/th_serial/tracks-v1a1/mono.m3u8`
- `gzip_manifest` — research-ntv-alt-report #5: `https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8`
- `gzip_manifest` — research-github-report #3: `https://cdn.ntv.ru/ntv4/tracks-v1a1/mono.m3u8`
- `http_403` — research-github-report #13: `https://bl.rutube.ru/livestream/67938d3536450ae8d10f12acee7ffde6/index.m3u8?s=`
- `http_404` — research-ru-federal-report #10: `https://stream.1tv.ru/live/index.m3u8`
- `http_404` — research-ru-federal-report #9: `https://stream.1tv.ru/1tv.m3u8`
- `http_403` — research-github-report #12: `https://bl.rutube.ru/livestream/895f3379ab9fee679eb088215263b8d7/index.m3u8?s=`
- `http_404` — research-ntv-report #8: `https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.ts.m3u8?filter.tracks=v1a1`
- `gzip_manifest` — research-ntv-alt-report #1: `https://cdn.ntv.ru/ntv0_hd/tracks-v4a1/mono.m3u8`

## Флаги amber/native-only/notes

| флаг | сколько | смысл |
|---|---:|---|
| `resolution_unknown` | 100 | разрешение не определено |
| `master_resolved` | 24 | адрес получен раскрытием master-плейлиста |
| `http` | 22 | http вместо https |
| `slow` | 17 | медленный ответ (> 8 с на плейлист или сегмент) |
| `mp2` | 16 | MP2/MP1 аудио вместо AAC |
| `redirects` | 10 | редиректы в цепочке |
| `audio_group` | 8 | вариант master использует отдельную AUDIO-группу |
| `token` | 8 | token/signature в query |
| `short_expiry` | 5 | подпись истекает меньше чем через 7 суток |
| `segment2_fail` | 3 | второй сегмент не скачался |
| `unstable_headers` | 3 | нестабильные заголовки ответа |
| `native_only` | 2 | только нативный pipeline: MSE/hls.js не декодирует HEVC/MP2 |
| `psi_in_segment_2` | 2 | PAT/PMT нашлись только во втором сегменте |

## Особый случай НТВ

`cdn.ntv.ru`/`cdn2.ntv.ru` могут отдавать валидный HLS хост-уровню и всё равно не играть нативным `<video>` webOS 3.0: медиаэлемент зависает на собственном fetch (readyState 0, networkState 2). Это известный дефект платформы, а не признак мёртвого потока; НТВ возвращается через MSE (`js/mseplayer.js`) или LAN-relay. Настоящий инструмент такие адреса не «лечит» и не выдаёт за green.

## Воспроизведение

```bash
# проверка без сети (фикстуры, саботаж)
python -I tests/test_autofinder.py --self-test

# полный прогон
python -I tools/autofinder.py --from-docs docs/research \
    --seeds tools/autofinder/seeds.json --from-m3u m3u \
    --probe --report docs/research/autofinder-report.md

# ростер из уже собранного verified.json
python -I tools/autofinder.py --verified dist/autofinder/verified.json --emit-roster
```

Итоговый JSON: `dist\autofinder\verified.json` (226 записей).
