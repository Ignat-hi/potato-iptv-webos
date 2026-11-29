# План портирования: что взять из open-source IPTV для Potato IPTV

Дата: 2026-11-29. Контекст: LG OLED55E6V, webOS 3.0 (прошивка 05.70.45),
Chromium 38, strict ES5, без JS-библиотек, сеть только через XMLHttpRequest,
HLS играет нативный `<video>`, пульт — коды клавиш, luna:// доступен.

Документ основан на проверке реальных репозиториев (клоны в
`C:/Users/Ignat/Downloads/repo-analysis/`, код не запускался). Сводка из
скриншота проверена построчно; всё, что в ней неверно, отмечено ниже.

---

## 1. Короткий вывод

1. **Единственный источник, который можно копировать в MIT-проект без смены
   лицензии, — MIT/Apache-2.0 репозитории.** Это `TiviBro` (MIT),
   `ottplay-core`/`ottplay-foss` (MIT), `lennylxx/webos-iptv-player`
   (Apache-2.0), `Knikt/APL-TV` (MIT). GPL-3.0 (`webos-tvheadend`,
   `xtivio-iptv`, `ottplay-lg`, `nuvio-native-legacy`) — только чтение
   поведения, не код.
2. **Главный дефицит проекта — EPG и catch-up**, а не плеер: HLS уже играет,
   каналы и качество есть. Этап 1 закрывает фундамент EPG: XMLTV-парсер,
   обнаружение `url-tvg` в M3U и «сейчас/далее» — уже в этом коммите
   (`js/epg.js`, 96 проверок + 12 саботаж-мутаций).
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
| «локальный Rust-сервер проксирует потоки» | Сервер проксирует **метаданные** (M3U, EPG, порталы), видео остаётся прямым. README: «A data relay does not proxy video». |
| «WebOS TVHeadend: React + Canvas 2D, портирован на webOS 3–5» | Реально: React 16 + Enact Moonstone, сборка ES5 + core-js, подтверждённый ES5-бандл в IPK. Работает **только с TVHeadend**; ни Xtream, ни Stalker, ни catch-up. Лицензия **GPL-3.0**. |
| «IPTV Portal для MSX: JSONOS-плагины» | **Репозитория нет**, «JSONOS» в документации MSX отсутствует. Есть CodePen-конфиг `benzac-de/wvRoGzj`; конвертация M3U идёт на сервере MSX, клиентского парсинга нет. JSON-модель MSX вне MSX не интерпретируется. |
| «Nuvio Native Legacy: нативный C/SDL2/GLES2, webOS 3+» | Реально: `iqui27/nuvio-native-legacy`, C + SDL2/GLES2, **GPL-3.0 (без «or later»)**. Автор разрабатывает на webOS 4 (C9 2019); по его README один и тот же пакет работает на webOS 3.x по отчётам тестеров (**3.4.3**; запуск на 3.0.0 не подтверждён). В коде есть Live TV (Xtream/Stalker), M3U/XMLTV-парсеры (`src/m3u.c`, `xmltv.c`, `epg.c`) и сетка (`guia.c`), но обязателен вход в аккаунт. |
| «lennyx/webrews-iptv-player и TiviBro требуют webOS 4+» | Имена искажены: `lennylxx/webos-iptv-player` (Apache-2.0, Chrome 53) и `ohmybahgosh/TiviBro` (MIT, ES2015). Требование webOS 4+ подтверждено. |

---

## 3. Проверенные репозитории

### 3.1. Можно копировать (MIT / Apache-2.0)

| Проект | Лицензия | Стек | Что даёт | Вердикт для нас |
|---|---|---|---|---|
| [ohmybahgosh/TiviBro](https://github.com/ohmybahgosh/TiviBro) | MIT | ES2015 + Node-helper | M3U, Xtream, Stalker, XMLTV, catch-up, DVR | **Главный источник логики.** Код без async/await и object spread — переводится в ES5 механически. Файлы-кандидаты: `app/js/source.js`, `epg.js`, `pubepg.js`, `names.js`, `tidy.js`, `plshape.js`, `links.js`, `keymap.js`, `vlist.js`, `store.js`; helper: `service/proxy.js`, `rawhttp.js`, `tssync.js`, `unzip.js`. |
| [open-ott-play/ottplay-core](https://github.com/open-ott-play/ottplay-core) | MIT (+ Apache-2.0 NOTICE Kotlin runtime) | Kotlin MP → JVM/ES5 | Готовый ES5-бандл `ottplay-foss2/vendor/ottplay-core.js` (497 КБ): `parseBrowserPlaylist`, `XtreamClient`, `StalkerClient`, `WebXmltvRecords`, `BrowserGuideLookup`, `archiveUrl`, ретраи. Клиент FOSS2 — чистый ES5 + XHR. Спеки: `Playlist.kt` (catchup-days/timeshift/tvg-rec), `Archive.kt`, `XmltvRecords.kt`, `XtreamSession.kt`, `XtreamCatalog.kt`, `StalkerProtocol.kt`. | **Семантика M3U/EPG/архива/Xtream/Stalker и структура данных.** Бандл можно взять целиком, но 497 КБ на webOS 3 — только если не хватит своей реализации (для Chromium 38 нужны `Object.assign`-шим и подмножество core-js); предпочтительнее переносить идеи. |
| [open-ott-play/ottplay-foss](https://github.com/open-ott-play/ottplay-foss) | MIT | TS → ES5, Rust/Python relay | M3U, Xtream, Stalker, Plex, XMLTV, catch-up; hosted player | Полезен как **архитектурный референс** (ES5-политика, engine compatibility). Офлайн-плеера в IPK нет — как готовое решение не подходит. |
| [lennylxx/webos-iptv-player](https://github.com/lennylxx/webos-iptv-player) | Apache-2.0 | TS, esbuild `chrome53`, hls.js/shaka | M3U, Xtream, XMLTV, catch-up (7 форматов URL), фильмы/сериалы | **Лучший справочник по парсерам и catch-up.** Кандидаты: `src/parsers/m3u-parser.ts`, `m3u-loader.ts`, `xmltv-parser.ts`, `xmltv-loader.ts`; `src/utils/catchup-url.ts`, `epg-offset.ts`, `epg-time-index.ts`, `video-quality.ts`; `src/services/xtream-client.ts`, `xtream-catalog.ts`, `xtream-archive.ts`. При копировании — сохранить лицензию/NOTICE и пометить изменённые файлы; лучше переписать на ES5. |
| [Knikt/APL-TV](https://github.com/Knikt/APL-TV) | MIT (текст LICENSE проверен) | ES5, 22 524 LOC | M3U/Xtream/Stalker, EPG; общий ES5-код LG/Samsung/Android | Запасной источник ES5-логики. Заявлена проверка только на webOS 23/25 — совместимость с 3.0 проверять самим. |

### 3.2. Только чтение поведения (GPL-3.0)

| Проект | Лицензия | Стек | Что можно взять идеей |
|---|---|---|---|
| [WillinuX-Code/webos-tvheadend](https://github.com/WillinuX-Code/webos-tvheadend) | GPL-3.0 | TS + React 16 + Enact, ES5-сборка | `TV.tsx` — `mediaOption` (`bufferingMinTime=0`, `bufferingMaxTime=2`) и обход промиса `play()` в webOS 3.x; `TVGuide.tsx` + `EPGUtils`/`EPGCache` — canvas-сетка (2 часа, 8 каналов, фокус, маркеры записей); `M3UParser.ts` — `tvg-chno`, `x-tvg-url`, `#EXTVLCOPT`; Node-сервис — CORS/digest-прокси. **Код не копировать.** |
| [xtivio/xtivio-iptv](https://github.com/xtivio/xtivio-iptv) | GPL-3.0 | ES5, 58 977 LOC, без фреймворка | Самый близкий по стилю ES5-код (M3U/Xtream/Stalker/EPG/catch-up). Только сравнивать поведение. |
| [open-ott-play/ottplay-lg](https://github.com/open-ott-play/ottplay-lg) | GPL-3.0-or-later | Rust + SDL2/GLES2 + QuickJS | Нативный стек для webOS; в разработке, паритет не подтверждён. Для нашего веб-приложения не применим. |
| [iqui27/nuvio-native-legacy](https://github.com/iqui27/nuvio-native-legacy) | GPL-3.0 (без «or later») | C + SDL2 + GLES2, ARM IPK | Нативный клиент: M3U, Xtream (`xtream.c`), Stalker (`stalker.c`), XMLTV (`xmltv.c`), EPG-сетка (`guia.c`), архив каналов. Авторская проверка — webOS 4; webOS 3.x — по отчётам тестеров (3.4.3), один пакет для webOS 3+. Код не переносим (GPL), но это **референс протоколов и сетки**; приложение требует вход в аккаунт. |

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
| **P2** | Поиск и избранное | README, точки расширения | TiviBro `vlist.js`/`store.js` (MIT), lennylxx `spatial-nav.ts` (Apache) |
| **P2** | Компаньон-прокси: gzip EPG, CORS, digest-auth | Провайдеры, которые не отдают CORS/сжатый XML | TiviBro `service/*` (MIT), lennylxx `bundled-service` (Apache) |
| **P3** | Фильмы/сериалы, DVR | Вне текущей задачи (лаунчер живого ТВ) | TiviBro (MIT), lennylxx (Apache) — только если понадобится |

---

## 5. Лицензионная модель

**Решение: проект остаётся MIT** (`LICENSE`). Это разрешает брать код из MIT и
Apache-2.0 репозиториев и не заставляет раскрывать весь проект.

| Источник | Можно ли копировать код | Обязательства |
|---|---|---|
| MIT (TiviBro, ottplay-core/foss, APL-TV) | Да | Сохранить copyright и текст лицензии в копируемых файлах/распространении |
| Apache-2.0 (lennylxx) | Да | Сохранить `LICENSE`, NOTICE; **пометить изменённые файлы**; патентная оговорка сохраняется |
| GPL-3.0 (webos-tvheadend, xtivio, ottplay-lg, nuvio) | **Нет** | Любое включение обязывает распространять **весь** проект под GPL-3.0 (source, notices, installation information). Для MIT-проекта это смена лицензии всего приложения. |
| MSX-примеры | Только JSON-примеры | EULA MSX разрешает примеры с атрибуцией; само приложение MSX — закрытое |
| Без лицензии | Нет | Использование запрещено по умолчанию |

Практика: код из MIT/Apache-источников либо копируется с уведомлениями, либо
переписывается на ES5 «по мотивам» (текущий `js/epg.js` — вторая стратегия).
GPL-проекты используются только как описание поведения. Уведомления —
`THIRD_PARTY_NOTICES.md`.

---

## 6. Этапы

### Этап 1 — EPG-фундамент (сделано, этот коммит)

- `js/epg.js` — ES5, один глобал `OrbitEpg`:
  `parseUrlTvg`, `parseXmltv`, `parseXmltvDate`, `matchChannelId`, `nowNext`,
  `programmesFor`, `decodeEntities`.
- `tests/epg.test.js` — 96 проверок; `--self-test` — 12 саботаж-мутаций,
  каждая обязана уронить набор.
- Подключён в `index.html` после `js/playlist.js`; упаковка исключает
  `docs/`, `LICENSE`, `THIRD_PARTY_NOTICES.md`.

Критерии готовности: `node tests/epg.test.js ./js/epg.js` → PASS;
`--self-test` → PASS; `python tests/test_ipk.py --self-test` → PASS.

### Этап 2 — Catch-up URL (следующий)

- `js/catchup.js`: разбор атрибутов `#EXTINF` (`catchup`,
  `catchup-source`, `catchup-days`, `catchup-correction`, `tvg-rec`,
  `timeshift`) и шаблонов `${start}`, `${end}`, `${utc}`, `${lutc}`;
  поддержка `append` и `default`.
- Тесты: арифметика времени, `utc`-флаг, отрицательные смещения,
  провайдерские шаблоны, мусор; `--self-test` с мутациями.
- Референс: `lennylxx/src/utils/catchup-url.ts` (Apache-2.0),
  `TiviBro/app/js/source.js` (MIT), `ottplay-core/Archive.kt` (MIT).

### Этап 3 — EPG в приложении

- XHR-загрузка XMLTV по `OrbitEpg.parseUrlTvg(window.ORBIT_DEFAULT_PLAYLIST_URL)`
  или отдельному `window.ORBIT_EPG_URL` из `js/channels.js`.
- Окно `now − 6 ч … now + 24 ч`, `limit` по памяти; кеш в `localStorage`
  с TTL и версией; обновление раз в час.
- `channel.epg.title` = название текущей программы; баннер уже читает это поле
  (`js/app.js → updateBanner`).
- Ограничение: `.gz`-файл XHR не распаковывает (это тело файла, а не
  `Content-Encoding`); нужен `.xml`-адрес или этап 6.

### Этап 4 — Сетка EPG

- Новый экран по образцу `quality`: зоны фокуса в `js/app.js → nav()`,
  LEFT/RIGHT — время, UP/DOWN — каналы, OK — переход, BACK — закрыть.
- DOM-сетка (стиль проекта) предпочтительнее canvas; canvas — если
  производительность на E6V окажется недостаточной (опыт TVHeadend).
- Данные — из `OrbitEpg` (`programmesFor`, `nowNext`), без нового парсера.

### Этап 5 — Xtream Codes

- `js/xtream.js`: `player_api.php` (live/VOD/series), `xmltv.php`/EPG,
  архивные ссылки; ES5 + XHR, JSON.parse.
- Логин: либо конфиг в `js/channels.js`, либо экран ввода (системная
  клавиатура webOS через `<input>`).
- Референс: `ottplay-core/XtreamSession.kt`, `XtreamCatalog.kt` (MIT),
  `lennylxx/src/services/xtream-*.ts` (Apache-2.0), `TiviBro/app/js/source.js` (MIT).

### Этап 6 — Опциональный компаньон-прокси (по желанию)

- Node-сервис на LAN: gzip-распаковка EPG, CORS, digest-auth, релей
  плейлистов; TV работает и без него.
- Код-основа: `TiviBro/service/proxy.js`, `rawhttp.js` (MIT) или
  `lennylxx/bundled-service` (Apache-2.0). Пакетировать как отдельный
  сервис, не в `.ipk` клиента.

### Этап 7 — Поиск, избранное, напоминания

- Точки расширения уже есть (`js/icons.js`: search/plus; зоны фокуса).
- Идеи: `TiviBro/vlist.js`, `store.js` (MIT), `lennylxx/spatial-nav.ts` (Apache-2.0).

---

## 7. Ограничения webOS 3.0 и решения

| Ограничение | Решение |
|---|---|
| Только ES5 (Chromium 38): нет `fetch`, `Promise`, `class`, `let/const`, шаблонных строк | XHR, колбэки, `var`; парсеры — чистые функции; проверка сканером (как в README) |
| Нативный HLS; MSE-черновики старые, hls.js опасен | Только `<video>` + media-плейлисты (уже так); никаких MSE-движков |
| XMLTV бывает 10–50 МБ | Разбор с окном и `limit`; не хранить сырой XML; кеш только отфильтрованного окна |
| `.xml.gz` не распаковывается XHR | Просить `.xml`; иначе — компаньон-прокси (этап 6) или JS-inflate (дорого) |
| `localStorage` ~5 МБ | Хранить окно программ, не весь EPG; версия кеша и TTL |
| Часовые пояса и DST | Всё в epoch ms; `parseXmltvDate` понимает `±HHMM`; без зоны — UTC |
| Пульт: нет курсора/клавиатуры | Сетка и списки — зоны фокуса и стрелки; ввод — системная клавиатура |
| Память и GC на старом движке | Ограничивать `limit`, не держать ссылки на большой XML; строки не «пинить» |

---

## 8. Тесты и критерии готовности

1. `node tests/playlist.test.js ./js/playlist.js` — 73 проверки (регресс M3U).
2. `node tests/epg.test.js ./js/epg.js` — 96 проверок.
3. `node tests/epg.test.js ./js/epg.js --self-test` — 12 саботаж-мутаций,
   каждая должна уронить хотя бы одну проверку.
4. `python tools/build_ipk.py` — сборка; `python tests/test_ipk.py --self-test` —
   состав/раскладка/байты пакета + доказательство, что тест ловит регрессию.
5. `node tests/dom.smoke.js <jsdom>` — живой DOM (если jsdom установлен).
6. `node tools/check_streams.js` — живая проверка потоков (по сети).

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

## 10. Открытые решения

1. Нужен ли **компаньон-прокси** (этап 6) или достаточно прямых запросов?
2. Приоритет: **сетка EPG** (этап 4) или **Xtream** (этап 5) — что раньше?
3. Нужен ли **ввод URL плейлиста с пульта** (системная клавиатура) или
   достаточно конфига в `js/channels.js`?
4. Брать ли готовый ES5-бандл `ottplay-core.js` (497 КБ) как зависимость
   или писать свои модули (текущий курс — свои).
