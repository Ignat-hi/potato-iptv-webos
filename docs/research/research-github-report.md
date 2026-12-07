# GitHub sweep — российские HLS-каналы (не iptv-org)

Дата: 2026-12-07. Профиль проверки: webOS 3.0, UA `Mozilla/5.0 (Web0S; Linux/SmartTV) ... WebAppManager`,
пустой Referer/Cookie, прямой запрос без прокси. Кандидаты: 10 курируемых плейлистов + ~20 свежих
GitHub-репозиториев/гистов (обновления ноябрь–декабрь 2026), ~470 уникальных URL.

Гейт: HTTP 200/206 + `#EXTM3U`; media-плейлист (не master); `#EXT-X-VERSION:3`; нет
`#EXT-X-MEDIA`, `#EXT-X-MAP`, `.m4s`, `#EXT-X-I-FRAME-STREAM-INF`, `#EXT-X-INDEPENDENT-SEGMENTS`;
сегменты TS (200/206, синхробайт `0x47`); ffprobe H.264 + AAC; живой плейлист (MEDIA-SEQUENCE растёт);
канал подтверждён кадром из потока. Ниже — 15 прошедших.

## Стабильные URL (без токенов, готовы для autofinder)

| # | канал | URL | HTTP | плейлист | сегмент | кодек | разрешение | кадр |
|---:|---|---|---|---|---|---|---|---|
| 1 | НТВ | `https://cdn.ntv.ru/ntv0/tracks-v2a1/mono.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1280x720 | логотип НТВ |
| 2 | НТВ +1 | `https://cdn.ntv.ru/ntv1/tracks-v1a1/mono.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1024x576 | логотип НТВ |
| 3 | НТВ +2 | `https://cdn.ntv.ru/ntv2/tracks-v1a1/mono.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1024x576 | тот же CDN |
| 4 | НТВ +4 | `https://cdn.ntv.ru/ntv4/tracks-v1a1/mono.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1024x576 | тот же CDN |
| 5 | НТВ Сериал | `https://cdn.ntv.ru/th_serial/tracks-v1a1/mono.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1024x576 | логотип НТВ Сериал |
| 6 | Россия 1 | `https://stream.smotrim.ru/hls2/russia_hd/playlist_6.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1920x1080 | «РОССИЯ 1» |
| 7 | Россия 1 HD | `https://live.smotrim.ru/vgtrk/0/russia1-hd/720p.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1280x720 | «РОССИЯ 1» |
| 8 | Россия К | `https://live.smotrim.ru/vgtrk/0/kultura-hd/track_104_319a299f/chunklist.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1280x720 | «РОССИЯ К» |
| 9 | FON TV | `https://fonstreams.mediacdn.ru/stream/fontvclear/tracks-v2a1/mono.ts.m3u8` | 200 | v3 media | 206, 0x47 | H264+AAC | 1280x720 | логотип FON TV |

Примечание по НТВ: master `https://cdn.ntv.ru/ntv0/playlist.m3u8` содержит `#EXT-X-MEDIA`
(субтитры) и для webOS 3.0 не годится — в таблице указаны media-варианты.

## Rutube: подписанные URL (токены замаскированы, требуют refresh)

Все 6 проверены так же: 200, v3 media, сегмент 206/0x47, H264+AAC, MEDIA-SEQUENCE растёт,
кадр подтверждает канал. Подпись варианта живёт ~7 суток (до ~2026-12-14); сам stream-id и
master-подпись долгоживущие (e = 2035–2036), поэтому URL надо пере-минтить из master.

| # | канал | media-вариант (токены замаскированы) | разрешение | кадр |
|---:|---|---|---|---|
| 10 | Первый канал | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-3123.rtbcdn.ru/<tok>/stream/genetta-311.m9.rutube.ru/<tok>/<exp>/c58f502c7bb34a8fcdd976b221fca292/720p_stream.m3u8` | 1280x720 | «1 HD», студия |
| 11 | ТНТ | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-361.rtbcdn.ru/<tok>/stream/genetta-318.m9.rutube.ru/<tok>/<exp>/546602986e6a424d74d594876ddb3f04/720p_stream.m3u8` | 1280x720 | логотип ТНТ |
| 12 | ТНТ4 | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-393.rtbcdn.ru/<tok>/stream/genetta-321.m9.rutube.ru/<tok>/<exp>/c801a7087e29a097192d74c270fbc6c1/720p_stream.m3u8` | 1280x720 | — |
| 13 | СТС | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-373.rtbcdn.ru/<tok>/stream/genetta-318.m9.rutube.ru/<tok>/<exp>/895f3379ab9fee679eb088215263b8d7/720p_stream.m3u8` | 1280x720 | логотип СТС |
| 14 | РЕН ТВ | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-317.rtbcdn.ru/<tok>/stream/genetta-302.m9.rutube.ru/<tok>/<exp>/67938d3536450ae8d10f12acee7ffde6/576p_stream.m3u8` | 1024x576 | «РЕН ТВ», студия новостей |
| 15 | Матч ТВ | `https://salam-kz-kzt-61.rtbcdn.ru/dive/river-3-378.rtbcdn.ru/<tok>/stream/genetta-408.ntv.rutube.ru/<tok>/<exp>/11bbbec75a2ceb8cf446ad16813c6eec/720p_stream.m3u8` | 1280x720 | «МАТЧ!», футбол |

Master для пере-минта (media-вариант получается из `#EXT-X-STREAM-INF`; отдавать приложению
нельзя — это master, не media). Значение `s` замаскировано, `e` — срок действия подписи:

| канал | master | e |
|---|---|---:|
| Первый канал | `https://bl.rutube.ru/livestream/c58f502c7bb34a8fcdd976b221fca292/index.m3u8?s=<redacted>&e=2068506931&scheme=https` | 2035 |
| ТНТ | `https://bl.rutube.ru/livestream/546602986e6a424d74d594876ddb3f04/index.m3u8?s=<redacted>&e=2082157024&scheme=https` | 2036 |
| ТНТ4 | `https://bl.rutube.ru/livestream/c801a7087e29a097192d74c270fbc6c1/index.m3u8?s=<redacted>&e=2070623480&scheme=https` | 2035 |
| СТС | `https://bl.rutube.ru/livestream/895f3379ab9fee679eb088215263b8d7/index.m3u8?s=<redacted>&e=2094087910&scheme=https` | 2036 |
| РЕН ТВ | `https://bl.rutube.ru/livestream/67938d3536450ae8d10f12acee7ffde6/index.m3u8?s=<redacted>&e=2094087900&scheme=https` | 2036 |
| Матч ТВ | `https://bl.rutube.ru/livestream/11bbbec75a2ceb8cf446ad16813c6eec/index.m3u8?s=<redacted>&e=2068506970&scheme=https` | 2035 |

Точные подписанные URL прогона (с живыми токенами) — в локальном артефакте исследователя
`iptv-verify/final_results.json`; в отчёт они не попадают по требованию маскировки.

## Мёртвые/отклонённые (классы)

| класс | шт. | примеры/пояснение |
|---|---:|---|
| placeholder-слейт | 48 | `zabava-htlive.cdn.ngenix.net` и `stream8.cinerama.uz` → 302 на `rtk_block.m3u8` / `/blocked/index.m3u8`; валидный TS, но заставка «канал заблокирован». Именно на ngenix сидят все федеральные каналы в популярных списках. |
| HTTP 401 | 230 | агрегатор на 2371 канал; платный провайдер, нужен токен/сессия. |
| MP2 вместо AAC | 16 | `31.148.5.241`, `178.134.1.158`, `185.23.80.23` — H264+MP2, гейт AAC не пройден. |
| HTTP 403 | 28 | гео/хотлинк (`s7.merlive.am`, `stream.mcquack.net`, `fs.uplink.kz`, `streaming.televizor-24-tochka.ru`). |
| HTTP 404 | 8 | битые пути. |
| нет соединения | 20 | таймауты/битые IP (`31.148.48.15`, `94.230.128.107`, `87.246.54.249`, `178.217.72.66`). |
| версия > 3 | 5 | `streaming.thestream.cyou` — `#EXT-X-VERSION:5`. |
| запрещённый тег | 1 | `cdn4.skygo.mn` (РЕН ТВ) — `#EXT-X-INDEPENDENT-SEGMENTS`, тело сегмента не TS. |
| шифр/мусор | 1 | официальный `bl.video.matchtv.ru` «free_» — сегменты 0x63F3, ffprobe invalid. |
| stub-сегменты | 4 | `31.131.141.195:8000` — сегменты по 188 байт. |
| UDP/multicast | — | `udp://@...` пропущены (не HTTP). |

## Источники

`ngrch/iptv` (ru.m3u, ru_full.m3u), `mellefresh13-tech/russian-iptv`, `pvfymvpnv6-hash/iptv-russia`,
`dvinokurov80/iptv-russia-spb`, `substanc1/iptv-russia`, `chelslava/iptv-ru-monitor`,
`tv-rus/tv-rus.github.io`, `davidarny/ru-iptv-epg`, `Free-TV/IPTV`, `ByteBudda/RuVideoHub`,
`Rafail1082GitHUB/rafail1982.ru`, `loganettv/playlists`, `musyaitsyou-beep/ruIPtv`,
`Nikolaibrasas/russian-hd-iptv`, `zakzam22802/Iptv-Russia-4`, `LsMacox/iptv`,
`maklarenm-ux/iptv-russia`, `seid600/iptv-russia`, `menusefreezer/IPTV`.

## Рекомендации

1. В приложение в первую очередь класть 9 стабильных URL (НТВ/Россия/Культура/FON) — они без
   подписей и редиректов.
2. Rutube-каналы (Первый, ТНТ, ТНТ4, СТС, РЕН, Матч) добавлять только через refresh: раз в
   ~6 суток дёргать master, брать `#EXT-X-STREAM-INF` 720p/576p и сохранять media-вариант.
   Иначе через неделю URL умрут.
3. Не использовать ngenix/cinerama-URL и `s7.iptv-24.net` — это заставки, а не эфир.
4. Не брать потоки с MP2-звуком: webOS-гейт требует AAC.
5. `cdn.ntv.ru`-варианты стабильны, но master содержит `#EXT-X-MEDIA` — в приложение отдавать
   только `tracks-*/mono.m3u8`.
