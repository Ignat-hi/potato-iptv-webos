# Порт: smart-tv-keyboard → js/osk.js

Дата порта: 2026-12-07. Статус: выполнено, тесты `tests/osk.test.js`
(214 проверок, 32 саботаж-мутации).

## Источник

- Репозиторий: https://github.com/dipcore/smart-tv-keyboard
- Ветка `master`, коммит `fa71d6ae1130dc9373756b272f056c221d902f32`
- Лицензия: MIT, Copyright (c) Denys Petrovnin (`LICENSE.txt` upstream).

Взятые файлы (SHA-256 загруженных с raw.githubusercontent.com копий):

| файл | SHA-256 |
|---|---|
| `src/main.js` (9 423 B) | `23ea99b2f90fc7879b0fae295d735b98826ec74d48401b08c0dcd71566038cd3` |
| `src/layouts/ru.js` | `7c6dcd64c3dcc703f9bd7dd527729bc241a25494e6e92c70a0f20a4bb5091717` |
| `src/layouts/en.js` | `11645b5e59140757c04e859d09793831071d121ec9a6bdd36111b57d630d1cd7` |
| `src/layouts/num.js` | `d885bae0c18b98a14be3f48f7a509dd01377d7879e70f23a5f932e467a00c314` |
| `src/css/dark.css` | `3b81b87888c004d7f8d9e8a85b91ae74f33a891edb3f950f99bc010c1dbd485e` |
| `LICENSE.txt` | `1a9cdfb2851bcd776da394bef0b16c45dd420d460dcc475a711de38b256299e8` |

## Что создано

- `js/osk.js` — strict ES5-модуль без зависимостей, глобал
  `window.OrbitOSK` (`open`, `close`, `isOpen`, `handleKey`, `getValue`,
  плюс `layouts` и `_createState` для тестов). jQuery/Zepto-плагин
  переписан на DOM-хелперы; ~30 вызовов `$`/`.on`/`.append`/`.clone`/
  `.val`/`.attr`/`.find`/`.hide`/`.after`/`.toggleClass` заменены
  `createElement`/`classList`/`addEventListener`/`textContent`.
  Матрицы раскладок `ru`/`en`/`num` перенесены дословно (режимы
  `unshift`/`shift`/`symb`, длины клавиш 1/2/6, цвета letter/symbol/
  number/toggle/danger/success/warning/navigation/disabled).
- `css/osk.css` — тёмная тема `dark.css`, пересчитанная под 1920×1080
  и палитру `css/style.css` (#000, #F2E5CC, #171009, #9C876D, #C89BF0,
  #FFB454). Только Chromium 38 CSS: без custom properties, grid, clamp.
- `tests/osk.test.js` — чистая модель без DOM + jsdom-рендер; запуск
  `node tests/osk.test.js ./js/osk.js`, саботаж `--self-test`.

## Изменения относительно оригинала

1. Плагин стал самостоятельным модулем: сам владеет DOM и индексным
   фокусом (`x`,`y`), но не вешает слушателей на `window`/`document`.
   Действия пульта приходят через `handleKey(action)` от `OrbitRemote`
   (см. `js/remote.js`, `js/app.js:1824-1864`); коды навигации
   настраиваются через `navKeys` (по умолчанию 37/38/39/40/13/8).
2. Вставка символа исправлена: символ встаёт В позицию курсора
   (в оригинале — на одну позицию правее из-за `cursorPosition++`
   до `slice`).
3. Поиск по сетке получил ограничение шагов — оригинал мог зациклиться
   на ряду, где все клавиши `disabled` (например, `en-boxed.sym`).
4. `num`-раскладка не входит в набор по умолчанию: в ней нет клавиши
   смены языка, из неё нельзя было выбраться. Она доступна как
   `OrbitOSK.layouts.num` для числовых полей.
5. Добавлен `maxLength` (0 — без ограничения): ограничивает только ввод
   пользователя, `setText` не обрезает.
6. `openOn` (события исходного `<input>`) не нужен — модуль открывается
   явно; `useDirectEdit` управляет приёмом действий `handleKey('text',…)`.
7. CSS: геометрия 76px/8px, курсор-каретка, backdrop 0.78, палитра
   проекта. Классы `osk-*` вместо `smart-tv-keyboard-*`.

## Лицензия (текст MIT, как в оригинале)

```
The MIT License (MIT)

Copyright (c)  Denys Petrovnin

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

Тот же текст и copyright стоят в шапке `js/osk.js`.
`THIRD_PARTY_NOTICES.md` не редактировался (по условиям задачи);
запись о порте — этот файл.
