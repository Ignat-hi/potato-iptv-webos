# План портирования: что взять из open-source IPTV для Potato IPTV

Дата: 2026-11-29 (обновлено 2026-12-06: лицензионные уведомления и фактические
числа тестов). Контекст: LG OLED55E6V, webOS 3.0 (прошивка 05.70.45),
Chromium 38, strict ES5, без JS-библиотек, сеть только через XMLHttpRequest,
HLS играет нативный `<video>`, пульт — коды клавиш, luna:// доступен.

Документ основан на проверке реальных репозиториев (ссылки — в §3; код не
запускался). Сводка из скриншота проверена построчно; всё, что в ней неверно,
отмечено ниже.

---

## 1. Короткий вывод

1. **Единственный источник, который можно копировать в MIT-проект без смены
   лицензии, — MIT/Apache-2.0 репозитории.** Это `TiviBro` (MIT),
   `ottplay-core`/`ottplay-foss` (MIT), `lennylxx/webos-iptv-player`
   (Apache-2.0), `Knikt/APL-TV` (MIT). GPL-3.0 (`webos-tvheadend`,
   `xtivio-iptv`, `ottplay-lg`, `nuvio-native-legacy`) — только чтение
   поведения, не код.
2. **Главный дефицит проекта — EPG и catch-up — закрыт.** Реализованы все
   семь этапов §6: XMLTV-парсер и «сейчас/далее» (`js/epg.js`), загрузка с
   кешем (`js/epglive.js`), catch-up (`js/catchup.js`), сетка
   (`js/guide.js`), Xtream (`js/xtream.js`), поиск/избранное/напоминания
   (`js/search.js`, `js/favorites.js`, `js/reminders.js`) и опциональный
   компаньон-прокси (`tools/companion/`). Все модули — strict ES5, без
   библиотек; у каждого свой набор тестов с саботажем (см. §8).
3. **Рекомендуемая лицензия проекта — MIT** (файл `LICENSE` добавлен).
   GPL-компоненты не переносим; если когда-нибудь понадобится GPL-код,
   решение о смене лицензии всего проекта принимается отдельно.
4. **Скриншот содержит фабрикации**: «IPTV Portal для MSX / JSONOS» не
   существует как репозиторий (это CodePen-конфиг, а «JSONOS» в
   документации MSX не встречается); «Rust-сервер OTT-play проксирует
   потоки» — неверно (только метаданные: плейлисты, EPG, порталы; видео
   идёт напрямую); IPK OTT-play FOSS — тонкий лаунчер к hosted-плееру, а не
   офлайн-приложение.

---

## 2. Проверка сводки со скриншота

| Утверждение из сводки | Что на самом деле |
|---|---|
| «OTT-play FOSS — лучший готовый вариант для webOS 3.0» | Реальный проект MIT, но `.ipk` — **тонкий лаунчер** к `https://player.ottplay.here.now/`; офлайн-плеера и декодера в пакете нет. Рабочий ES5-код живёт в `ottplay-core`. |
| «ядро на ESS (ottplay-core) или нативный SDL-порт» | `ottplay-core` — **Kotlin Multiplatform** (JVM/ES5), не C/C++. Нативный SDL-порт — отдельный `ottplay-lg` под GPL-3.0, в разработке. |
| «локальный Rust-сервер проксирует потоки» | Сервер релеит **метаданные** (M3U, EPG, порталы), видео и `.ipk` идут напрямую; отдельный stream-proxy в проекте есть только для заголовков. |
| «WebOS TVHeadend: React + Canvas 2D, портирован на webOS 3–5» | Реально: React 16 + Enact Moonstone, сборка ES5 + core-js, подтверждённый ES5-бандл в IPK. Работает **только с TVHeadend**; ни Xtream, ни Stalker, ни catch-up. Лицензия **GPL-3.0**. |
| «IPTV Portal для MSX: JSONOS-плагины» | **Репозитория нет**, «JSONOS» в документации MSX отсутствует. Есть CodePen-конфиг `benzac-de/wvRoGzj`; конвертация M3U идёт на сервере MSX, клиентского парсинга нет. JSON-модель MSX вне MSX не интерпретируется. |
| «Nuvio Native Legacy: нативный C/SDL2/GLES2, webOS 3+» | Реально: `VRF-Tech/nuvio-native-legacy` (бывший `iqui27/nuvio-native-legacy`), C + SDL2/GLES2, **GPL-3.0 (без «or later»)**. Автор разрабатывает на webOS 4 (C9 2019); по его README один и тот же пакет работает на webOS 3.x по отчётам тестеров (**3.4.3**; запуск на 3.0.0 не подтверждён). В коде есть Live TV (Xtream/Stalker), M3U/XMLTV-парсеры (`src/m3u.c`, `xmltv.c`, `epg.c`) и сетка (`guia.c`), но обязателен вход в аккаунт. |
| «lennyx/webrews-iptv-player и TiviBro требуют webOS 4+» | Имена искажены: `lennylxx/webos-iptv-player` (Apache-2.0, Chrome 53) и `ohmybahgosh/TiviBro` (MIT, ES2015). Требование webOS 4+ подтверждено. |

---

## 3. Проверенные репозитории

### 3.1. Можно копировать (MIT / Apache-2.0)

| Проект | Лицензия | Стек | Что даёт | Вердикт для нас |
|---|---|---|---|---|
| [ohmybahgosh/TiviBro](https://github.com/ohmybahgosh/TiviBro) | MIT | ES2015 + Node-helper | M3U, Xtream, Stalker, XMLTV, catch-up, DVR | **Главный источник логики.** Код без async/await и object spread — переводится в ES5 механически. Файлы-кандидаты: `app/js/source.js`, `epg.js`, `pubepg.js`, `names.js`, `tidy.js`, `plshape.js`, `links.js`, `keymap.js`, `vlist.js`, `store.js`; helper: `service/proxy.js`, `rawhttp.js`, `tssync.js`, `unzip.js`. |
| [open-ott-play/ottplay-core](https://github.com/open-ott-play/ottplay-core) | MIT (+ Apache-2.0 NOTICE Kotlin runtime) | Kotlin MP → JVM/ES5 | Готовый ES5-бандл `ottplay-foss2/vendor/ottplay-core.js` (497 КБ): `parseBrowserPlaylist`, `XtreamClient`, `StalkerClient`, `WebXmltvRecords`, `BrowserGuideLookup`, `archiveUrl`, ретраи. Клиент FOSS2 — чистый ES5 + XHR. Спеки: `Playlist.kt` (catchup-days/timeshift/tvg-rec), `Archive.kt`, `XmltvRecords.kt`, `XtreamSession.kt`, `XtreamCatalog.kt`, `StalkerProtocol.kt`. | **Семантика M3U/EPG/архива/Xtream/Stalker и структура данных.** Бандл можно взять целиком, но 497 КБ на webOS 3 — только если не хватит своей реализации (для Chromium 38 нужны `Object.assign`-шим и подмножество core-js); предпочтительнее переносить идеи. |
| [open-ott-play/ottplay-foss](https://github.com/open-ott-play/ottplay-foss) | MIT | TS → ES5, Rust/Python relay | M3U, Xtream, Stalker, Plex, XMLTV, catch-up; hosted player | Полезен как **архитектурный референс** (ES5-политика, engine compatibility). Офлайн-плеера в IPK нет — как готовое решение не подходит. |
| [lennylxx/webos-iptv-player](https://github.com/lennylxx/webos-iptv-player) | Apache-2.0 | TS, esbuild `chrome53`, hls.js/shaka | M3U, Xtream, XMLTV, catch-up (7 форматов URL), фильмы/сериалы | **Лучший справочник по парсерам и catch-up.** Кандидаты: `src/parsers/m3u-parser.ts`, `m3u-loader.ts`, `xmltv-parser.ts`, `xmltv-loader.ts`; `src/utils/catchup-url.ts`, `epg-offset.ts`, `epg-time-index.ts`, `video-quality.ts`; `src/services/xtream-client.ts`, `xtream-catalog.ts`, `xtream-archive.ts`. Часть catch-up и XMLTV-хелперов переведена на ES5 с сохранением Apache-2.0 и пометкой изменений (см. §5); остальное — референс. |
| [Knikt/APL-TV](https://github.com/Knikt/APL-TV) | MIT (текст LICENSE проверен) | ES5, 22 524 LOC | M3U/Xtream/Stalker, EPG; общий ES5-код LG/Samsung/Android | Запасной источник ES5-логики. Заявлена проверка только на webOS 23/25 — совместимость с 3.0 проверять самим. |

### 3.2. Только чтение поведения (GPL-3.0)

| Проект | Лицензия | Стек | Что можно взять идеей |
|---|---|---|---|
| [WillinuX-Code/webos-tvheadend](https://github.com/WillinuX-Code/webos-tvheadend) | GPL-3.0 | TS + React 16 + Enact, ES5-сборка | `TV.tsx` — `mediaOption` (`bufferingMinTime=0`, `bufferingMaxTime=2`) и обход промиса `play()` в webOS 3.x; `TVGuide.tsx` + `EPGUtils`/`EPGCache` — canvas-сетка (2 часа, 8 каналов, фокус, маркеры записей); `M3UParser.ts` — `tvg-chno`, `x-tvg-url`, `#EXTVLCOPT`; Node-сервис — CORS/digest-прокси. **Код не копировать.** |
| [xtivio/xtivio-iptv](https://github.com/xtivio/xtivio-iptv) | GPL-3.0 | ES5, 58 977 LOC, без фреймворка | Самый близкий по стилю ES5-код (M3U/Xtream/Stalker/EPG/catch-up). Только сравнивать поведение. |
| [open-ott-play/ottplay-lg](https://github.com/open-ott-play/ottplay-lg) | GPL-3.0-or-later | Rust + SDL2/GLES2 + QuickJS | Нативный стек для webOS; в разработке, паритет не подтверждён. Для нашего веб-приложения не применим. |
| [VRF-Tech/nuvio-native-legacy](https://github.com/VRF-Tech/nuvio-native-legacy) (бывший iqui27) | GPL-3.0 (без «or later») | C + SDL2 + GLES2, ARM IPK | Нативный клиент: M3U, Xtream (`xtream.c`), Stalker (`stalker.c`), XMLTV (`xmltv.c`), EPG-сетка (`guia.c`), архив каналов. Авторская проверка — webOS 4; webOS 3.x — по отчётам тестеров (3.4.3), один пакет для webOS 3+. Код не переносим (GPL), но это **референс протоколов и сетки**; приложение требует вход в аккаунт. |

### 3.3. Не существует / не лицензировано

| Артефакт | Статус |
|---|---|
| «IPTV Portal для MSX / JSONOS-плагины» | Репозитория нет; CodePen `benzac-de/wvRoGzj`. Модель MSX вне MSX не работает; «JSONOS» в документации MSX не встречается. |
| `saqlainraza14/IPTV-webOS-Player`, `sharktie/lg-iptv` | Заявляют webOS 3.x, но **файла лицензии нет** — код использовать нельзя. |
| [ZUI-WebOS/ZUI-IPTV-Player](https://github.com/ZUI-WebOS/ZUI-IPTV-Player) | MIT, но React 18 + Vite `es2019` + Tailwind + hls.js; на Chromium 38 не портируется, только UX-референс. |

---

## 4. Что нам нужно

Приоритеты выведены из README (известные ограничения) и из реального плейлиста
провайдера (`m3u/нтв/*`, `url-tvg="https://iptvx.one/epg/epg.xml.gz"`).

| Приоритет | Возможность | Зачем | Источники (лицензия) |
|---|---|---|---|
| **P0** | XMLTV EPG: парсер, `url-tvg`, сопоставление каналов, «сейчас/далее» | Баннер «сейчас в эфире»; основа сетки EPG | lennylxx (Apache), TiviBro (MIT), ottplay-core (MIT) |
| **P0** | Catch-up / архив: `catchup`, `catchup-source`, `catchup-days`, `tvg-rec`, `timeshift`, шаблоны `${start}/${end}/${utc}` | Провайдеры отдают архив по тем же каналам | lennylxx `catchup-url.ts` (Apache), TiviBro `source.js` (MIT) |
| **P1** | Расширения M3U: `tvg-chno`, `#EXTVLCOPT`, `x-tvg-url` | Порядок каналов и заголовки потока | webos-tvheadend `M3UParser.ts` (GPL — только поведение), TiviBro `source.js` (MIT) |
| **P1** | Xtream Codes: логин, live/VOD, EPG, архив | Если провайдер даёт Xtream вместо M3U | ottplay-core `Xtream*.kt` (MIT), lennylxx `xtream-*.ts` (Apache), TiviBro `source.js` (MIT) |
| **P1** | Сетка EPG (canvas или DOM) | Полноценный гид | webos-tvheadend `TVGuide.tsx` (GPL — только поведение), lennylxx layout (Apache) |
| **P2** | Поиск и избранное | README, точки расширения | TiviBro `vlist.js`/`store.js` (MIT), lennylxx `src/navigation/spatial-nav.ts` (Apache) |
| **P2** | Компаньон-прокси: gzip EPG, CORS, digest-auth | Провайдеры, которые не отдают CORS/сжатый XML | TiviBro `service/*` (MIT), lennylxx `bundled-service` (Apache) |
| **P3** | Фильмы/сериалы, DVR | Вне текущей задачи (лаунчер живого ТВ) | TiviBro (MIT), lennylxx (Apache) — только если понадобится |

---

## 5. Лицензионная модель

**Решение: проект остаётся MIT** (`LICENSE`). Это разрешает брать код из MIT и
Apache-2.0 репозиториев и не заставляет раскрывать весь проект.

| Источник | Можно ли копировать код | Обязательства |
|---|---|---|
| MIT (TiviBro, ottplay-core/foss, APL-TV) | Да | Сохранить copyright и текст лицензии в копируемых файлах/распространении |
| Apache-2.0 (lennylxx) | Да | Сохранить текст `LICENSE` и уведомления (NOTICE, если он есть); **пометить изменённые файлы**; патентная оговорка сохраняется |
| GPL-3.0 (webos-tvheadend, xtivio, ottplay-lg, nuvio) | **Нет** | Любое включение обязывает распространять **весь** проект под GPL-3.0 (source, notices, installation information). Для MIT-проекта это смена лицензии всего приложения. |
| MSX-примеры | Только JSON-примеры | EULA MSX разрешает примеры с атрибуцией; само приложение MSX — закрытое |
| Без лицензии | Нет | Использование запрещено по умолчанию |

Практика: `js/catchup.js` — ES5-перевод `catchup-url.ts`, а в `js/epg.js`
переведены helper-функции из `xmltv-parser.ts`. Оба файла несут шапку
Apache-2.0 с пометкой об изменениях, полный текст лицензии лежит в
`licenses/Apache-2.0.txt` и входит в `.ipk`. Остальные модули написаны с нуля
по спецификациям. GPL-проекты используются только как описание поведения.
Уведомления — `THIRD_PARTY_NOTICES.md`.

---

## 6. Этапы

### Этап 1 — EPG-фундамент (сделано)

- `js/epg.js` — ES5, один глобал `OrbitEpg`:
  `parseUrlTvg`, `parseXmltv`, `parseXmltvDate`, `matchChannelId`, `nowNext`,
  `programmesFor`, `decodeEntities`.
- `tests/epg.test.js` — 153 проверки; `--self-test` — 28 саботаж-мутаций,
  каждая обязана уронить набор.
- Подключён в `index.html` после `js/playlist.js`. Упаковка исключает
  `docs/`, но включает `LICENSE`, `THIRD_PARTY_NOTICES.md` и
  `licenses/Apache-2.0.txt`.

Критерии готовности: `node tests/epg.test.js ./js/epg.js` → PASS;
`--self-test` → PASS; `python tests/test_ipk.py --self-test` → PASS.

### Этап 2 — Catch-up URL (сделано)

- `js/catchup.js`: разбор атрибутов `#EXTINF` (`catchup`,
  `catchup-source`, `catchup-days`, `catchup-correction`, `tvg-rec`,
  `timeshift`) и шаблонов `${start}`, `${end}`, `${utc}`, `${lutc}`,
  `${duration}`, `${offset}`; режимы `append`, `default`, `shift`,
  `archive`, `timeshift`, `vod`, `flussonic`.
- `js/playlist.js` сохраняет все атрибуты в канал, включая `#EXTVLCOPT`
  и `#EXTGRP`.
- Тесты: `tests/catchup.test.js` — 176 проверок, 59 саботаж-мутаций;
  `tests/playlist.test.js` — 149 проверок, 36 саботаж-мутаций.
- Источник перевода: `lennylxx/src/utils/catchup-url.ts` (Apache-2.0; ES5-перевод
  с уведомлением в шапке файла). Дополнительные референсы:
  `TiviBro/app/js/source.js` (MIT), `ottplay-core/Archive.kt` (MIT).

### Этап 3 — EPG в приложении (сделано)

- `js/epglive.js` — XHR-загрузка XMLTV по `OrbitEpg.parseUrlTvg(m3uText)` или
  отдельному `window.ORBIT_EPG_URL` из `js/channels.js`; выбор адреса,
  таймаут 120 с, определение `.gz`.
- Окно `now − 6 ч … now + 24 ч`, не больше 24 передач на канал (глобального
  лимита нет); из `url-tvg` предпочитается обычный `.xml`, а не `.gz`;
  кеш в `localStorage` (URL с кредами Xtream не сохраняется)
  с версией и TTL 1 ч; обновление раз в час; при ошибке остаётся кеш.
- `applyToChannels` проставляет `epg.now` / `epg.next` / `epgId`; баннер
  (`js/app.js → updateBanner`) и поиск читают эти поля. Публичный
  `OrbitApp.applyEpg(epg)` работает и без загрузчика.
- Ограничение: `.gz`-файл XHR не распаковывает (это тело файла, а не
  `Content-Encoding`); нужен `.xml`-адрес или этап 6.
- Тесты: `tests/epglive.test.js` — 189 проверок, 38 саботаж-мутаций.

### Этап 4 — Сетка EPG (сделано)

- `js/guide.js` + `css/guide.css` — DOM-сетка на весь экран, без canvas:
  6 часов по 30 минут, прокрутка по времени, маркер «сейчас», пустые слоты.
- Открывается по INFO и кнопкой в панели; `←/→` — время, `↑/↓` — каналы,
  OK — эфир или архив, `ЗЕЛЁНАЯ` — напоминание, BACK — закрыть. Пока гид
  открыт, нижняя панель и качество пульт не перехватывают.
- Данные — `S.epg` (результат `js/epglive.js`), без нового парсера.
- Тесты: `tests/guide.test.js` — 252 проверки, 41 саботаж-мутация;
  гид виртуализирован (в DOM только видимые ряды).

### Этап 5 — Xtream Codes (сделано)

- `js/xtream.js`: `player_api.php` (live, категории, short EPG), `xmltv.php`,
  архивные ссылки; ES5 + XHR, JSON.parse, таймауты.
- Логин — конфиг `window.ORBIT_XTREAM = { url, username, password }` в
  `js/channels.js`; каналы добавляются к статическому списку, EPG
  подхватывается из `xmltv.php`, если не задан `ORBIT_EPG_URL`.
- Референс: `ottplay-core/XtreamSession.kt`, `XtreamCatalog.kt` (MIT),
  `lennylxx/src/services/xtream-*.ts` (Apache-2.0), `TiviBro/app/js/source.js` (MIT).
- Тесты: `tests/xtream.test.js` — 180 проверок, 57 саботаж-мутаций;
  `parseServerInfo` даёт сдвиг пояса панели для архива.

### Этап 6 — Опциональный компаньон-прокси (сделано)

- `tools/companion/` — Node-сервис только на встроенных модулях:
  gzip/`.xml.gz`, CORS, редиректы, лимит размера, TTL-кеш, allowlist
  хостов, маскирование секретов в логах. Digest-auth осознанно не
  реализован (см. `tools/companion/README.md`).
- TV работает и без него; каталог `tools/` в `.ipk` не входит.
- Код написан с нуля; референсы — `TiviBro/service/proxy.js`, `rawhttp.js`
  (MIT), `lennylxx/bundled-service` (Apache-2.0).
- Тесты: `tests/companion.test.js` — 307 проверок, 29 саботаж-мутаций.

### Этап 7 — Поиск, избранное, напоминания (сделано)

- `js/search.js` — поиск с нормализацией и ранжированием; оверлей
  `#search-root`, ввод с системной клавиатуры webOS. В UI подключён только
  поиск по каналам (`js/app.js` вызывает `searchChannels`); `searchProgrammes`
  в модуле есть, но приложение его пока не вызывает.
- `js/favorites.js` — `orbit.favorites.v1`; зелёная кнопка в плеере,
  ★ в панели включает фильтр, звезда на карточке.
- `js/reminders.js` — `orbit.reminders.v1`; зелёная кнопка в сетке,
  проверка раз в 30 с, тост и `fired` без дублей.
- Идеи: `TiviBro/vlist.js`, `store.js` (MIT), `lennylxx/src/navigation/spatial-nav.ts` (Apache-2.0).
- Тесты: search 170, favorites 108, reminders 120; все с саботажем
  (37, 26 и 30 мутаций).

---

## 7. Ограничения webOS 3.0 и решения

| Ограничение | Решение |
|---|---|
| Только ES5 (Chromium 38): нет `fetch`, `Promise`, `class`, `let/const`, шаблонных строк | XHR, колбэки, `var`; парсеры — чистые функции; проверка сканером (как в README) |
| Нативный HLS не тянет некоторые CDN (НТВ: stall без error) | Обычные каналы — `<video>` + media-плейлисты. Для НТВ — единственный MSE-путь: вендорный hls.js 0.14.17 (ES5-UMD) + `js/mseplayer.js`, lazy-load, проверено на телевизоре |
| XMLTV бывает 10–50 МБ | Разбор с окном и `limit`; не хранить сырой XML; кеш только отфильтрованного окна |
| `.xml.gz` не распаковывается XHR | Просить `.xml`; иначе — компаньон-прокси (этап 6) или JS-inflate (дорого) |
| `localStorage` ~5 МБ | Хранить окно программ, не весь EPG; версия кеша и TTL |
| Часовые пояса и DST | Всё в epoch ms; `parseXmltvDate` понимает `±HHMM`; без зоны — UTC |
| Пульт: нет курсора/клавиатуры | Сетка и списки — зоны фокуса и стрелки; ввод — системная клавиатура |
| Память и GC на старом движке | Ограничивать `limit`, не держать ссылки на большой XML; строки не «пинить» |

---

## 8. Тесты и критерии готовности

1. `node tests/playlist.test.js ./js/playlist.js --self-test` — 149 проверок,
   36 мутаций.
2. `node tests/epg.test.js ./js/epg.js --self-test` — 153 проверки, 28 мутаций.
3. `node tests/catchup.test.js ./js/catchup.js --self-test` — 176 проверок,
   59 мутаций.
4. `node tests/epglive.test.js ./js/epglive.js ./js/epg.js --self-test` —
   189 проверок, 38 мутаций.
5. `node tests/guide.test.js ./js/guide.js --self-test` — 252 проверки,
   41 мутация.
6. `node tests/xtream.test.js ./js/xtream.js --self-test` — 180 проверок,
   57 мутаций.
7. `node tests/search.test.js ./js/search.js --self-test` — 170 проверок,
   37 мутаций.
8. `node tests/favorites.test.js ./js/favorites.js --self-test` — 108 проверок,
   26 мутаций.
9. `node tests/reminders.test.js ./js/reminders.js --self-test` — 120 проверок,
   30 мутаций.
10. `node tests/companion.test.js --self-test` — 307 проверок, 29 мутаций.
11. `node tests/luna.test.js ./js/luna.js --self-test` — 72 проверки, 9 мутаций.
12. `node tests/remote.test.js ./js/remote.js --self-test` — 43 проверки,
    7 мутаций.
13. `node tests/mseplayer.test.js ./js/mseplayer.js --self-test` — 170 проверок
    MSE-движка (hls.js/MediaSource/video подменены), 14 мутаций.
14. `node tests/dom.smoke.js <jsdom>` — 370 проверок живого DOM, 15 мутаций.
15. `python tools/build_ipk.py` — сборка; `python -I tests/test_ipk.py --self-test` —
    23 проверки состава/раскладки/байтов пакета + 23 саботаж-мутации.
16. `node tools/check_streams.js` — живая проверка потоков (по сети).

Правило проекта: каждый новый тест обязан падать при саботаже; «зелёный тест,
который ничего не проверяет» считается дефектом.

---

## 9. Риски

- **GPL-заражение** при неаккуратном копировании из tvheadend/xtivio/ottplay-lg.
  Митигация: список источников и лицензий в `THIRD_PARTY_NOTICES.md`,
  код-ревью на копирование, предпочтение MIT/Apache.
- **Имена и факты из сводки ненадёжны** (см. §2): любые новые «готовые
  репозитории» проверять по LICENSE и коду, а не по описанию.
- **Реальный E6V не в контуре CI**: совместимость проверяется установкой;
  webOS 3.0-специфика (видео, память, клавиатура) — только на устройстве.
- **EPG провайдера**: формат может быть не XMLTV, а JSON (Xtream) или
  gzip; потребуется адаптер/прокси.
- **Размер кода**: перенос «как есть» из 40–90k LOC проектов на ES5
  нереален; план — точечные модули с тестами, а не форк.

---

## 10. Принятые решения

1. **Компаньон-прокси** сделан опциональным (`tools/companion/`): TV работает
   напрямую, прокси нужен только для CORS/gzip/редиректов и в `.ipk` не входит.
2. **Сетка EPG и Xtream** реализованы обе, в порядке этапов 4 → 5; сетка
   работает и без Xtream, на обычном XMLTV.
3. **Ввод URL плейлиста с пульта** не делался: список подключается конфигом
   `ORBIT_DEFAULT_PLAYLIST_URL` или вызовом `OrbitApp.loadPlaylistFromUrl`.
   Системная клавиатура webOS используется только в поиске.
4. **Свои ES5-модули вместо бандла `ottplay-core.js`** (497 КБ): бандл требует
   шимов для Chromium 38 и тянет лишний код; перенесена семантика, не код.
5. **Лицензия остаётся MIT**. GPL-проекты использованы только как описание
   поведения. Из Apache-2.0 проекта переведены `js/catchup.js` и helper-функции
   `js/epg.js` — с уведомлениями в шапках и полным текстом лицензии в
   `licenses/Apache-2.0.txt` (см. `THIRD_PARTY_NOTICES.md`).
