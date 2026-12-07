# Autofinder — проверка публичных HLS-потоков

Дата прогона: 2026-12-07T06:36:28Z

Источники: docs=0, seeds=16, m3u=2, discover=60

Прокси: http://127.0.0.1:4444 · воркеров 10 · таймаут 10.0 с · ретраев 1 · бюджет 300.0 с

## Как это работает

1. Кандидаты собираются из `docs/research/*.md` (`--from-docs`), JSON-сидов (`--seeds`), m3u-файлов и каталогов (`--from-m3u`) и публичных индексов iptv-org (`--discover`, только по явному флагу).
2. Каждый URL проверяется конкурентно, с общим дедлайном. Плейлист качается с телевизионным User-Agent, редиректы считаются вручную, gzip распаковывается для разбора, но сам gzip-манифест считается непригодным для webOS 3.0.
3. Master-плейлист раскрывается: `#EXT-X-STREAM-INF` (RESOLUTION/BANDWIDTH/CODECS/AUDIO) ранжируется в пользу H.264 без отдельной AUDIO-группы, относительный URI разрешается от итогового адреса.
4. Скачиваются первые 1–2 сегмента. Требуется синхробайт TS `0x47`; PAT/PMT разбираются, кодеки определяются по stream_type: H.264 `0x1B`, AAC/ADTS `0x0F`, MP2 `0x03`/`0x04`, HEVC `0x24`.
5. Результат получает tier и score. `green` — H.264+AAC в TS без токенов, редиректов и платформенных ограничений; `amber` — рабочий поток с подписью, MP2/HEVC, http или редиректами; `red` — мёртвый/неразобранный/несовместимый.

Платформенные правила повторяют `tools/check_streams.js`: HLS v3, без `#EXT-X-MEDIA`, `#EXT-X-MAP`/fMP4, `#EXT-X-I-FRAME-STREAM-INF` и `#EXT-X-INDEPENDENT-SEGMENTS`.

## Итоги

| показатель | значение |
|---|---:|
| кандидатов | 61 |
| green | 15 |
| amber | 8 |
| red | 38 |
| источник `discover` | 45 |
| источник `seeds` | 16 |

Видео: н/д: 38, h264: 23.
Аудио: н/д: 35, aac: 24, mp2: 2.

## Победители

| # | tier | score | канал | кодеки | разрешение | задержка | URL |
|---:|---|---:|---|---|---|---:|---|
| 1 | green | 100 | 24 Horas Catalunya (720p) | H264+AAC | 1280x720 | 2077 мс | `https://rtvelivestream.rtve.es/rtvesec/cat/24h_cat_main_dvr_720.m3u8` |
| 2 | green | 100 | 24 Horas (Spain) (720p) | H264+AAC | 1280x720 | 2257 мс | `https://rtvelivestream.rtve.es/rtvesec/24h/24h_main_dvr_720.m3u8` |
| 3 | green | 100 | DEMO ToS 750p | H264+AAC | - | 2333 мс | `https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/tears-of-steel-audio_eng=128002-video_eng=2200000.m3u8` |
| 4 | green | 100 | 24/7 Canal de Noticias (360p) | H264+AAC | 1280x720 | 3069 мс | `https://panel.host-live.com:19360/cn247tv/Source.m3u8` |
| 5 | green | 100 | DEMO BBB 720p | H264+AAC | - | 3465 мс | `https://test-streams.mux.dev/x36xhzz/url_0/193039199_mp4_h264_aac_hd_7.m3u8` |
| 6 | green | 100 | 360° (1080p) | H264+AAC | 1920x1080 | 4627 мс | `https://cdn-evacoder-tv.facecast.io/evacoder_hls_hi/CkxfR1xNUAJwTgtXTBZTAJli/0.m3u8` |
| 7 | green | 100 | DEMO BBB master | H264+AAC | 1920x1080 | 4884 мс | `https://test-streams.mux.dev/x36xhzz/url_8/193039199_mp4_h264_aac_fhd_7.m3u8` |
| 8 | green | 100 | 3ABN Russia (720p) | H264+AAC | 1280x720 | 5185 мс | `https://hls.tv.3angels.ru/stream/HQ.m3u8` |
| 9 | green | 100 | DEMO BIPBOP 720p | H264+AAC | - | 5282 мс | `https://devstreaming-cdn.apple.com/videos/streaming/examples/bipbop_4x3/gear4/prog_index.m3u8` |
| 10 | green | 100 | 6 TV Telugu (576p) | H264+AAC | 1920x1080 | 6491 мс | `https://mumbai-edge.smartplaytv.in/6TVTelugu/tracks-v1a1/mono.m3u8` |
| 11 | green | 100 | 10 TV (720p) | H264+AAC | 1280x720 | 6575 мс | `https://mumbai-edge.smartplaytv.in/10TV/tracks-v1a1/mono.m3u8` |
| 12 | green | 100 | 13 Siam Thai (1080p) | H264+AAC | 1280x720 | 7264 мс | `https://live.x2.co.th/live/13livetv-th_720p/index.m3u8` |
| 13 | green | 100 | 86 (1080p) [Not 24/7] | H264+AAC | - | 9017 мс | `https://sitv.ru/hls/s86.m3u8` |
| 14 | green | 100 | Afontovo | H264+AAC | - | 9077 мс | `https://stream.afontovo.ru/hd.m3u8` |
| 15 | green | 100 | 9 Plus News (1080p) | H264+AAC | 1920x1080 | 9787 мс | `https://stream.ottlive.co.in/9plusnews/tracks-v1a1/mono.ts.m3u8` |

Полные URL с токенами — в `dist/autofinder/verified.json` и в выводе `--emit-roster`; в отчёте значения токенов замаскированы.

## Отказы

| код | сколько | смысл |
|---|---:|---|
| `http_403` | 11 | HTTP 403 — доступ запрещён |
| `http_404` | 9 | HTTP 404 — адрес не найден |
| `gzip_manifest` | 4 | Content-Encoding: gzip — нативный загрузчик webOS 3.0 не распакует |
| `platform_hls_version` | 4 | #EXT-X-VERSION > 3 — webOS 3.0 понимает только HLS v3 |
| `no_video` | 3 | в PMT нет видеопотока |
| `timeout` | 3 | таймаут запроса |
| `network_error` | 2 | сетевая ошибка/DNS/TLS |
| `platform_independent` | 2 | #EXT-X-INDEPENDENT-SEGMENTS — webOS 3.0 не поддерживает |
| `too_large` | 2 | плейлист больше лимита |
| `platform_fmp4` | 1 | fMP4 (EXT-X-MAP/.m4s) — webOS 3.0 не поддерживает |

Примеры (первые 12):

- `gzip_manifest` — НТВ hit: `http://cdn.ntv.ru/th_hit/tracks-v1a1/mono.m3u8`
- `http_403` — .black (576p): `http://stream.mcquack.net/263/index.m3u8`
- `http_403` — 365 days TV (576p): `http://stream.mcquack.net/70/index.m3u8`
- `http_404` — .red (576p): `http://5.188.159.128:8070/RED/index.m3u8`
- `network_error` — 15+ Music (1080p): `https://live.15plusmg.ru/memfs/ce3366b1-bf25-4e24-96bb-1adf0d44bd3d.m3u8`
- `network_error` — alpha Cinema (1080p): `https://live.15plusmg.ru/memfs/b389173a-df4e-4171-8904-e249893e71eb.m3u8`
- `http_403` — .sci-fi (576p): `http://s7.merlive.am/Sci-Fi/index.m3u8`
- `http_403` — A1 (576p): `http://s7.merlive.am/Amedia1/index.m3u8`
- `http_404` — A2 (576p): `http://s7.merlive.am/Amedia2/index.m3u8`
- `gzip_manifest` — 5 minut tishiny (1080p): `https://cdn-dvr.ntv.ru/5_minut_tishiny/index.m3u8`
- `http_403` — 24 Horas Canarias (1080p): `http://185.47.212.25:8080/24h_HD/index.m3u8`
- `http_403` — 24KZ (576p): `https://fs.uplink.kz/24KZ/mono.m3u8?token=***`

## Флаги amber/notes

| флаг | сколько | смысл |
|---|---:|---|
| `master_resolved` | 15 | адрес получен раскрытием master-плейлиста |
| `resolution_unknown` | 10 | разрешение не определено |
| `audio_group` | 7 | вариант master использует отдельную AUDIO-группу |
| `http` | 4 | http вместо https |
| `mp2` | 2 | MP2/MP1 аудио вместо AAC |
| `short_expiry` | 2 | подпись истекает меньше чем через 7 суток |
| `token` | 2 | token/signature в query |
| `redirects` | 1 | редиректы в цепочке |
| `slow` | 1 | медленный ответ (> 8 с на плейлист или сегмент) |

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

Итоговый JSON: `dist\autofinder\verified.json` (61 записей).
