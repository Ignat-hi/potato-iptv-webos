# НТВ (NTV) — прямые HLS-кандидаты для webOS 3.0

Дата: 2026-12-07
Задача: найти свободный HLS, который нативный `<video>` webOS 3.0
(QtWebEngine 5.2.1 / Chromium 38) забирает напрямую — без relay, прокси,
Referer и Cookie. Известный дефект: `cdn.ntv.ru` отвечает 200 на XHR,
но медиаэлемент зависает (`readyState 0`, `networkState 2`, без `error`).

Метод: `curl --noproxy '*' -A "<TV UA>" -H 'Referer:' -H 'Cookie:'` +
`ffprobe` по первому сегменту. Оболочка экспортирует
`HTTP(S)_PROXY=127.0.0.1:4444`, поэтому `--noproxy` обязателен — иначе замер
не «direct». TV UA:

```
Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) QtWebEngine/5.2.1 Chrome/38.0.2125.122 Safari/537.36 WebAppManager
```

Токены/подписи в URL замаскированы (`***`) по конвенции `docs/research`.
Полные подписанные URL — в переписке команды и в `dist/autofinder/verified.json`.
Замаскированные Rutube-адреса autofinder пометит red — это ожидаемо
(подпись всё равно перевыпускается из master).

## Итог

| # | tier (вручную) | канал | кодеки | качество | токен | URL |
|---:|---|---|---|---|---|---|
| 1 | amber (подпись ~7 сут) | НТВ, Rutube simulcast | H264+AAC | 1280x720 | да | `https://river-1.rutube.ru/stream/genetta-315.m9.rutube.ru/am-***/1797221532/c37cd74192c6bc3d6cd6077c0c4fd686/720p_stream.m3u8` |
| 2 | amber (http) | то же, без TLS | H264+AAC | 1280x720 | да | `http://river-1.rutube.ru/stream/genetta-315.m9.rutube.ru/am-***/1797221532/c37cd74192c6bc3d6cd6077c0c4fd686/720p_stream.m3u8` |
| 3 | green (static), риск stall | НТВ HD, официальный | H264+AAC | 1920x1080 | нет | `https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v1a1/mono.ts.m3u8?filter.tracks=v1a1` |
| 4 | green (static), риск stall | НТВ HD, официальный | H264+AAC | 1280x720 | нет | `https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v2a1/mono.ts.m3u8?filter.tracks=v2a1` |
| 5 | master (не media) | НТВ, Rutube simulcast | H264+AAC | 360p–1080p | да | `https://bl.rutube.ru/livestream/c37cd74192c6bc3d6cd6077c0c4fd686/index.m3u8?e=2077050299&s=***&scheme=https` |
| 6 | amber (mp2, третий) | НТВ (iptv-org) | H264+MP2 | 720x576 | нет | `http://31.148.5.241/kanal_4/tracks-v1a1/mono.ts.m3u8` |

## 1. Rutube — официальный simulcast НТВ, 720p media

`https://river-1.rutube.ru/stream/genetta-315.m9.rutube.ru/am-***/1797221532/c37cd74192c6bc3d6cd6077c0c4fd686/720p_stream.m3u8`

- HTTP 200, `application/vnd.apple.mpegurl`, 1362 B.
- Media-плейлист: `#EXT-X-VERSION:3`, `TARGETDURATION:4`, `EXTINF:4.000000`,
  живая `MEDIA-SEQUENCE`. Нет `STREAM-INF`, `EXT-X-MEDIA:`, `EXT-X-MAP:`,
  `EXT-X-I-FRAME-STREAM-INF`, `EXT-X-INDEPENDENT-SEGMENTS`, `.m4s`.
- Сегмент: 200, 1 115 968 B, первый байт `0x47`, `video/mp2t`;
  ffprobe: h264 1280x720 + aac.
- Идентификация: `https://rutube.ru/live/video/c37cd74192c6bc3d6cd6077c0c4fd686/`,
  `<title>LIVE: Прямой эфир НТВ смотреть онлайн видео от НТВ…</title>`.
- Инфраструктура: `river-1.rutube.ru` = 185.62.100.8 (AAAA нет) — не edge
  `edgecdn.ru`, на котором зависает `cdn.ntv.ru`. Лучший шанс выжить.
- Подпись `am-***`, expiry 1797221532 ≈ 2026-12-14 (~7 суток, не минуты).
  Наблюдалась живой через +20 мин (sequence 252114 → 252387). Продление —
  повторный fetch master (#5).

## 2. То же по чистому HTTP (весь тракт без TLS)

`http://river-1.rutube.ru/stream/genetta-315.m9.rutube.ru/am-***/1797221532/c37cd74192c6bc3d6cd6077c0c4fd686/720p_stream.m3u8`

- 200, 1362 B; сегменты относительные и остаются HTTP:
  сегмент 200, 1 010 124 B, `0x47`.
- Запасной вариант, если нативный стек не доверяет сертификату
  TrustAsia LiteSSL RSA CA 2025 (river-1) или GlobalSign R46 (ntv.ru).

## 3. НТВ HD на cdn-dvr — 1080p, без токена (но та же edge, что у сбойного хоста)

`https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v1a1/mono.ts.m3u8?filter.tracks=v1a1`

- 200, 517 B; media, `VERSION 3`, `TARGETDURATION 2`, запрещённых тегов нет.
- Сегмент: 200, 1 386 688 B, `0x47`, `video/MP2T`; ffprobe h264 1920x1080 +
  aac LC 48 kHz stereo; `Range` → 206.
- `?filter.tracks=v1a1` обязателен: без него тот же URL отдаёт gzip
  (`content-encoding: gzip`) — для webOS 3.0 непригодно.
- Красный флаг: `cdn-dvr.ntv.ru` и `cdn.ntv.ru` резолвятся в один IP
  95.181.182.182 (AAAA `2a11:27c0:10::182`) и один сертификат
  GlobalSign GCC R46 OV TLS CA 2025 (CN `www.ntv.ru`). Сегменты — абсолютные
  https даже при fetch плейлиста по http. Если stall привязан к edge/TLS,
  этот URL зависнет так же, как `cdn.ntv.ru`. Проверять на устройстве.

## 4. То же, 720p

`https://cdn-dvr.ntv.ru/ntv0_hd/tracks-v2a1/mono.ts.m3u8?filter.tracks=v2a1`

- 200, 517 B, v3, TD 2; сегмент 200, 616 640 B, `0x47`;
  ffprobe h264 1280x720 + aac.

## 5. Rutube master — стабильная точка входа (но master, не media)

`https://bl.rutube.ru/livestream/c37cd74192c6bc3d6cd6077c0c4fd686/index.m3u8?e=2077050299&s=***&scheme=https`

- 200, 1575 B, `VERSION 3`, шесть `EXT-X-STREAM-INF`, `EXT-X-MEDIA:` нет.
- `e=2077050299` (2035), `s=***`; каждый запрос выдаёт свежие варианты,
  подписанные на ~7 суток. Годится, только если плеер раскрывает master
  (на webOS 3.0 master-плейлисты рискованны).

## 6. Сторонний релей (не официальный)

`http://31.148.5.241/kanal_4/tracks-v1a1/mono.ts.m3u8`

- 200, 303 B, v3, `TARGETDURATION:7`, `EXTINF` 5.6/5.4, теги
  `EXT-OATCLS-SCTE35` / `EXT-X-CUE-OUT` (неизвестные теги должны игнорироваться).
- Сегмент: 200, 2 078 528 B, `0x47`; ffprobe h264 720x576 + **mp2** —
  не проходит требование AAC.
- iptv-org помечает URL как НТВ; SDT-имя в сегменте double-encoded (начинается
  с «04 …»), машинно идентичность не подтверждена. Нестабилен: один запрос
  сегмента сразу после плейлиста дал 404, следующий — 200.

## Проверенные и отброшенные

| URL/хост | Результат |
|---|---|
| `https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8?filter.tracks=v2a1` | 200, 456 B, v3, TD 6, сегмент 200, 2 806 464 B, h264 1080p+aac — но известный stall; сегменты абсолютные https и из http-плейлиста, TLS-обхода нет |
| `https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.ts.m3u8?filter.tracks=v1a1` | 404 (на cdn.ntv.ru пути `.ts.m3u8` нет) |
| `https://stream8.cinerama.uz/1023/tracks-v1a1/mono.m3u8` | 302 → `/blocked/index.m3u8` (гео-блок) |
| `https://zabava-htlive.cdn.ngenix.net/hls/CH_NTV/variant.m3u8` | 302 → `rtk_block.m3u8` (гео-блок CDN; подмена UA не помогла) |
| `http://s7.merlive.am/ntvhd/index.m3u8` | 403 (403 и на playlist/mono/tracks-варианты) |
| `https://streaming.televizor-24-tochka.ru/live/7.m3u8` | 301 → 403 без Referer |
| `http://176.118.197.101/NTV/index.m3u8`, `http://45.153.24.78/NTV/index.m3u8` | 404 |
| `http://31.148.48.15/NTV/index.m3u8`, `http://flussonic.linkintel.ru/ntv/index.m3u8` | 502 |
| VK (`video_ext.php` oid -215385677) | только `hls_fmp4` (EXT-X-MAP/.m4s) → platform_fmp4; страница видео → errorCode 11300 |

## Рекомендации

1. Сначала пробовать #1 (полная подпись), при TLS-ошибке — #2. Это
   единственные кандидаты вне инфраструктуры `edgecdn.ru`, поэтому только они
   реально обходят причину зависания.
2. #3/#4 держать как постоянный официальный резерв, но считать amber, пока
   устройство не подтвердило: тот же IP и сертификат, что у сбойного
   `cdn.ntv.ru`. Autofinder по своим гейтам пометит их green — это ложный green
   для webOS 3.0.
3. Признак риска для любого `*.ntv.ru`: CNAME на `cl-ms80c78caa.edgecdn.ru`
   (95.181.182.182, AAAA `2a11:27c0:10::182`) — это тот же edge, что у
   зависающего хоста.
4. Подпись Rutube живёт ~7 суток; master (#5) перевыпускает её. Для статичного
   плейлиста нужен либо refresh, либо LAN-relay/MSE.
5. `cdn.ntv.ru` сам проходит все curl-гейты (200/v3/media/AAC/TS) — гейты не
   отличают рабочий поток от зависающего; решает только тест на устройстве.

Артефакты замеров (плейлисты, сегменты, вывод ffprobe):
`C:\Users\Ignat\AppData\Local\Temp\ntvhunt\`.
