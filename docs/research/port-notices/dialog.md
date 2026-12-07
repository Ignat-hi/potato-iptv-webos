# Порт HbbTV ReferenceApplication: dialog

Дата: 2026-12-07. Lane: `porter-dialog` (Potato IPTV, webOS 3.0 / Chromium 38).

## Источник

- Репозиторий: <https://github.com/HbbTV-Association/ReferenceApplication>
- Ветка: `master`, коммит `af21ed24a20b1d221623c109d087ceae6057cc78`
- Лицензия: MIT, `Copyright (c) 2017 HbbTV Association`
- Взятые файлы (raw.githubusercontent.com, тот же коммит):
  - `src/dialog.js` — 9 866 байт, sha256
    `e0cc16b5952db49d8a246ff417f05c18e82e1f1cdeddb1aa13656217c9b1332a`
  - `src/dialog.css` — 5 712 байт, sha256
    `9370b21e4c00251b42ff60440274dde612ffe07cde85d7ac0a0cbc73a2ff0ae1`

Оригинал — ES5-диалог `showDialog(title, subtext, buttons, callback, ...)`
с jQuery (`$`), расширением `addClass` на `Element.prototype` из `src/common.js`,
часами, логотипом и отдельным вариантом `basicInfoDialog`. Клавиши оригинал
не обрабатывает сам: приложение зовёт его `navigateDialog(keyCode)` из
глобального `onKey()`.

## Назначение

- `js/dialog.js` — strict ES5, один глобал `window.OrbitDialog`,
  без зависимостей и без сетевых вызовов. Собирает собственный DOM под
  `#dialog` (монтируется в `#stage`, если он есть, иначе в `body`).
- `css/dialog.css` — скин `#dialog`; отдельный `<link>`.
- `tests/dialog.test.js` — модель без DOM + DOM на jsdom, с саботажем.

## Что перенесено

- Позиционная сигнатура `showDialog(title, subtext, buttons, callback,
  checked, focused, className, chained)` и объект инициализации, который
  перекрывает позиционные аргументы.
- Массив кнопок, `callback(chosenIndex)`, опциональные отметки
  (`checkmarks`), начальный фокус и отмеченный индекс, `chained`,
  `onClose`, класс-хук на корень.
- Идея прокручиваемого списка кнопок со стрелками (обновляются по
  `scrollTop`/`scrollHeight`) и подстройки `scrollTop` под фокус.
- Собственная разметка под `#dialog`; текст и подписи кнопок пишутся
  через `textContent`, а не `innerHTML`.

## Изменения относительно оригинала

Отмечены и в шапках обоих файлов.

- Убраны jQuery и `addClass`-хак на `Element.prototype`: DOM через
  `createElement`/`appendChild`, классы — локальные `hasClass`/`addClass`/
  `removeClass`.
- Убраны часы (`setInterval`), логотип `#dialog_logo`, вариант
  `basicInfoDialog` и анимация `$.animate` — вне требований порта.
- Модуль не читает пульт и не вешает `keydown`: приложение передаёт
  действия в `handleKey(action)` (`up`, `down`, `ok`/`enter`/`select`,
  `back`/`close`/`escape`, `left`/`right`). Возврат `true` означает, что
  действие поглощено.
- Навигация `up`/`down` заворачивается по кругу (оригинал упирался в
  края); тесты это фиксируют.
- Фокус — класс `.is-focused` (как в остальном приложении), отметка —
  `.is-checked`; вместо `.focused`/`.checked` оригинала.
- `open()` при замене диалога вызывает `onClose` предыдущего ровно один
  раз до отрисовки нового. `chained` после OK не закрывает диалог, если
  callback не открыл следующий; `onClose` при этом срабатывает один раз.
  В оригинале этот путь читал уже перезаписанный `dialog.onClose`.
- `visibleItems`/ручной расчёт `scrollTop` заменены на
  «прокрутить фокусную кнопку в видимую область»; `scrollHeight`/`offsetHeight`
  в jsdom нулевые, поэтому стрелки в тестах не проверяются.
- Пустой/невалидный массив кнопок даёт `['OK']` (диалог-оповещение);
  оригинал при `[]` оставлял диалог без кнопок.
- `css/dialog.css`: размеры кнопок и отступов пересчитаны с 1280×720 на
  1920×1080 (коэффициент 1.5: кнопка 46→69 px, шрифт 26→36 px, отступ
  10→15 px). Вместо полноэкранного `#dialog` 1280×720 и обёртки 540 px —
  панель 1080 px по центру, список 420 px = 5×(69+15). Палитра заменена
  токенами проекта: `peat #171009`, `flesh #F2E5CC`, `sprout #C89BF0`,
  `husk #6B5A44`; шрифт заголовка/кнопок — `Potato Display`. Панель
  центрируется `translateY(-50%)`.
- Противоречивые метрики заголовка оригинала (font-size 54 px при
  line-height/max-height 40 px) нормализованы до 54/64 px без обрезки.

## Лицензионные обязанности

- Полный текст MIT License и `Copyright (c) 2017 HbbTV Association`
  сохранены в шапках `js/dialog.js` и `css/dialog.css`; файлы помечены
  как изменённые.
- Этот файл — уведомление о происхождении и изменениях.
- `THIRD_PARTY_NOTICES.md` в этой lane не редактировался по условию
  задачи; интегратору нужно добавить туда запись о HbbTV
  ReferenceApplication (MIT, `src/dialog.js` + `src/dialog.css`,
  файлы изменены) до релиза.

## Проверка

```
node --check js/dialog.js
node tests/dialog.test.js ./js/dialog.js
node tests/dialog.test.js ./js/dialog.js --self-test
```

- Обычный прогон: 96 проверок, 0 падений.
- Саботаж: baseline 96/0; 19 мутаций, каждая роняет набор
  (`SABOTAGE PASS`, итог `RESULT: PASS`). Мутации покрывают заворот
  навигации, индекс callback, `chained`, порядок `callback`→`onClose`,
  замену диалога, классы `.is-focused`/`.is-checked`, отметки, скрытие
  корня, `BACK`, `left/right`, дефолт `OK`, зажим `checked`, `isOpen`,
  `textContent` против `innerHTML`, монтирование в `#stage`.
- jsdom 31.0.1, fallback-путь `%TEMP%\orbit-domtest\node_modules\jsdom`.

## Интеграция (файлы lane не менялись)

- `index.html`: добавить `<link rel="stylesheet" href="css/dialog.css">`
  в `<head>` и `<script src="js/dialog.js"></script>` перед `js/app.js`
  (после `js/guide.js`).
- `js/app.js`, `bindKeys()` — строка 1824; объект `OrbitRemote.bind({...})`
  — строки 1843–1863. Пока `window.OrbitDialog.isOpen()` истинно, действия
  `up`/`down`/`left`/`right`/`ok`/`back` надо отдавать в
  `OrbitDialog.handleKey(action)` и не пропускать в `nav()`/`act()`/
  `goBack()`. Удобная точка — обёртка `act_(fn)` (строка 1830), если
  передавать в неё имя действия, либо отдельный маршрутизатор перед
  `OrbitRemote.bind`.
- `js/app.js`: `nav(dir)` — 1679, `act()` — 1542, `goBack()` — 1767,
  `finishSplash()` — 1870. `act_` вызывает `showUi()` и `armUiHide()`;
  при открытом диалоге их лучше не трогать.
- Диалог сам монтируется в `#stage` (масштабируется вместе с макетом
  1920×1080) и сам создаёт `#dialog`; приложению не нужно держать разметку.
- Пример: `OrbitDialog.open({ title: 'Остановить просмотр?',
  subtext: 'Эфир продолжится в фоне', buttons: ['Стоп', 'Отмена'],
  focused: 1, callback: function (i) { if (i === 0) { stopPlayback(); } } });`
