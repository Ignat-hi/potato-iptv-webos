# Third-party notices

Potato IPTV (`Ignat-hi/potato-iptv-webos`) распространяется по лицензии MIT,
полный текст — в файле `LICENSE`.

Ниже — всё стороннее, что используется в проекте: переведённый код, иконки,
логотипы и инструменты сборки. Для каждого пункта указано, что именно взято
и на каких условиях.

## Apache-2.0 — код переведён и изменён

- **lennylxx/webos-iptv-player** — https://github.com/lennylxx/webos-iptv-player
  (Apache License 2.0, Copyright 2026 lennylxx).
  - `js/catchup.js` — ES5-перевод и доработка файла
    `src/utils/catchup-url.ts` (splitUrl, lastSegment, flussonicKind,
    flussonicMode, addQuery, appendSuffix, replaceLastSegment, expandTemplate
    и связанные с ними функции). Файл **изменён** относительно оригинала:
    TypeScript заменён на strict ES5, добавлены Xtream-переменные
    (`xc`/`xtream`), `catchup-time`/`catchup-enable`, `${start-*}`/`${end-*}`
    и строгие проверки `available()`.
  - `js/epg.js` — ES5-перевод helper-функций из
    `src/parsers/xmltv-parser.ts` (isSpace, decodeEntities, readDigits,
    daysInMonth, parseTimestamp). Остальной код файла написан с нуля; файл
    **изменён** (TypeScript → ES5, адаптация к парсеру проекта).
  - Полный текст Apache License 2.0 — `licenses/Apache-2.0.txt`; файл входит
    в `.ipk`. В шапках обоих файлов стоит стандартное уведомление Apache-2.0
    с пометкой об изменениях.
- Остальные модули (`js/epglive.js`, `js/guide.js`, `js/xtream.js`,
  `js/search.js`, `js/favorites.js`, `js/reminders.js`,
  `tools/companion/`) написаны с нуля; lennylxx использован только как
  референс семантики (формат дат, сущности, режимы catch-up).

## Apache-2.0 — вендорная библиотека (без изменений)

- **hls.js 0.14.17** — https://github.com/video-dev/hls.js
  (Apache License 2.0, Copyright (c) 2017 Dailymotion).
  - `js/vendor/hls.min.js` — официальный ES5-UMD-сборник версии 0.14.17,
    240 482 байта, sha256
    `4b7a5a4cc369fbf887fc098793578f308d0b3e1f51c6fdb5765e5b433e1dfc89`;
    файл **не изменялся**. Подключается лениво из `js/mseplayer.js`
    только при первом канале с `engine: 'mse'` (НТВ), на нативном
    HLS-пути не загружается.
  - Полный текст Apache License 2.0 — `licenses/Apache-2.0.txt`; файл
    входит в `.ipk`.

## MIT — только изучение, код не копировался

- **ohmybahgosh/TiviBro** — https://github.com/ohmybahgosh/TiviBro
  (MIT, Copyright (c) 2026 OhMyBahGosh; M3U/Xtream/EPG/catch-up).
- **open-ott-play/ottplay-core** — https://github.com/open-ott-play/ottplay-core
  (MIT; в состав входит Kotlin runtime под Apache-2.0 — NOTICE сохраняется при
  любом копировании).
- **open-ott-play/ottplay-foss** — https://github.com/open-ott-play/ottplay-foss
  (MIT).
- **Knikt/APL-TV** — https://github.com/Knikt/APL-TV (MIT).
- **ZUI-WebOS/ZUI-IPTV-Player** — https://github.com/ZUI-WebOS/ZUI-IPTV-Player
  (MIT, Copyright (c) 2026 Kaan AYSAL). Только UX-референс: React 18 +
  Vite `es2019` + Tailwind + hls.js несовместимы с Chromium 38, код не
  переносился.

## GPL-3.0 — только изучение поведения, код не переносился

- **WillinuX-Code/webos-tvheadend** — https://github.com/WillinuX-Code/webos-tvheadend
  (GPL-3.0).
- **xtivio/xtivio-iptv** — https://github.com/xtivio/xtivio-iptv (GPL-3.0).
- **open-ott-play/ottplay-lg** — https://github.com/open-ott-play/ottplay-lg
  (GPL-3.0-or-later).
- **VRF-Tech/nuvio-native-legacy** — https://github.com/VRF-Tech/nuvio-native-legacy
  (GPL-3.0, без «or later»; прежний адрес — `iqui27/nuvio-native-legacy`).

## Без лицензии — код не использовался

- **saqlainraza14/IPTV-webOS-Player** — https://github.com/saqlainraza14/IPTV-webOS-Player.
  Файла лицензии нет, поэтому код не копировался и не переводился.
- **sharktie/lg-iptv** — https://github.com/sharktie/lg-iptv. Файла лицензии
  нет, код не использовался.
- **IPTV Portal для MSX** — CodePen `benzac-de/wvRoGzj`. Отдельного
  репозитория нет; примеры MSX разрешены EULA MSX с атрибуцией, но само
  приложение MSX — закрытый freeware.

## Иконки — Lucide

- **Lucide** — https://lucide.dev, пакет `lucide-static@1.80.0`.
  - ISC, Copyright (c) 2026 Lucide Icons and Contributors;
  - иконки, производные от Feather, — MIT, Copyright (c) 2013-present
    Cole Bemis (в используемом наборе это check, chevron-down, chevron-up,
    plus, power, search, x).
  - Полный текст обеих лицензий — `assets/icons/LICENSE`; происхождение и
    SHA-256 каждого файла — `assets/icons/SOURCE.txt`. Файл лицензии входит
    в `.ipk`.

## Логотипы каналов

- **НТВ / NTV** — `assets/logos/ntv.png`. Логотип версии 2003 года взят с
  Wikimedia Commons (`File:NTV_logo_2003.svg`), где он отмечен как
  **общественное достояние** (`LicenseShortName` = "Public domain",
  `Copyrighted` = false). Знак остаётся **товарным знаком** своего
  правообладателя; это не авторско-правовое притязание. Логотип включён
  только для идентификации канала в списке. Запись `ntv` в `js/channels.js`
  включена и играет через MSE (см. README, раздел про НТВ); подробности
  провенанса — `assets/logos/README.md`.

## Шрифт

- **PT Sans Narrow** — https://fonts.google.com/specimen/PT+Sans+Narrow
  (SIL Open Font License 1.1, Copyright 2010 ParaType Ltd).
  - `assets/fonts/ptsansnarrow-bold.woff` — subset (латиница + кириллица,
    U+0020–007E, U+00A0–00FF, U+0400–045F, U+2116, U+2013–2014, «», …,
    •, ·, ₽) из PT Sans Narrow Bold v19, собран `pyftsubset`; оригинал
    не изменялся, урезан только набор глифов.
  - Полный текст OFL — `licenses/OFL-PT-Sans-Narrow.txt`; файл входит
    в `.ipk` вместе со шрифтом.

## Маскот

`assets/mascot.svg` — оригинальная векторная реконструкция маскота из
дизайн-макета этого проекта (`Rough design template/`), нарисована для
проекта; сторонняя лицензия к ней не применяется. Из неё скриптами собраны
`assets/appicon/*.png` и `assets/splash.png`.

## Инструменты сборки (в `.ipk` не входят)

- **PyMuPDF** — AGPL-3.0 или коммерческая лицензия Artifex. Используется
  только скриптами `tools/make_appicons.py` и `tools/make_splash.py` для
  рендера маскота/заставки при сборке ассетов; в пакет не попадает.
- **Pillow** — MIT-CMU. Используется теми же скриптами для ресемплинга PNG;
  в пакет не попадает.

## Лицензионная модель

GPL-код не включался в этот проект: MIT-приложение, содержащее GPL-код,
должно целиком распространяться под GPL. Подробности — в `docs/PORTING.md`,
раздел «Лицензионная модель».
