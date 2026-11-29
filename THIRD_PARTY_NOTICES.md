# Third-party notices

Potato IPTV (`Ignat-hi/potato-iptv-webos`) распространяется по лицензии MIT,
полный текст — в файле `LICENSE`.

При подготовке плана портирования (`docs/PORTING.md`) и модуля `js/epg.js`
изучались перечисленные ниже open-source проекты. **Исходный код из них не
копировался**: `js/epg.js` написан с нуля на строгом ES5 по спецификации
XMLTV и по наблюдаемому поведению парсеров. Проекты использованы как
референс семантики (формат дат, сущности, разрешение имён каналов) и как
источник идей для плана.

## MIT

- ohmybahgosh/TiviBro — https://github.com/ohmybahgosh/TiviBro
  (M3U/Xtream/EPG/catch-up; MIT, Copyright (c) ohmybahgosh)
- open-ott-play/ottplay-core — https://github.com/open-ott-play/ottplay-core
  (MIT; в состав входит Kotlin runtime под Apache-2.0 — NOTICE сохраняется при
  любом копировании)
- open-ott-play/ottplay-foss — https://github.com/open-ott-play/ottplay-foss
  (MIT)
- Knikt/APL-TV — https://github.com/Knikt/APL-TV (MIT)

## Apache-2.0

- lennylxx/webos-iptv-player — https://github.com/lennylxx/webos-iptv-player
  (Apache-2.0; при копировании любых файлов обязательны сохранение лицензии,
  уведомлений и пометка изменённых файлов)

## GPL-3.0 — только изучение поведения, код не переносился

- WillinuX-Code/webos-tvheadend — https://github.com/WillinuX-Code/webos-tvheadend
  (GPL-3.0)
- xtivio/xtivio-iptv — https://github.com/xtivio/xtivio-iptv (GPL-3.0)
- open-ott-play/ottplay-lg — https://github.com/open-ott-play/ottplay-lg
  (GPL-3.0-or-later)
- iqui27/nuvio-native-legacy — https://github.com/iqui27/nuvio-native-legacy
  (GPL-3.0, без «or later»)

## Без лицензии — не используется

- IPTV Portal для MSX — CodePen `benzac-de/wvRoGzj`. Отдельного репозитория
  нет; примеры MSX разрешены EULA MSX с атрибуцией, но приложение MSX —
  закрытый freeware.

GPL-код не включался в этот проект: MIT-приложение, содержащее GPL-код,
должно целиком распространяться под GPL. Подробности — в `docs/PORTING.md`,
раздел «Лицензионная модель».
