/*
 * js/osk.js — Orbit IPTV: экранная клавиатура для пульта (OSK).
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, one global, no dependencies.
 *
 * Порт dipcore/smart-tv-keyboard (master, SHA fa71d6ae1130dc9373756b272f056c221d902f32):
 * src/main.js, src/layouts/ru.js, src/layouts/en.js, src/layouts/num.js,
 * src/css/dark.css. jQuery/Zepto заменён на DOM-хелперы, размеры пересчитаны
 * под 1920x1080, оформление — под css/style.css (см. css/osk.css).
 * Раскладки и структура матриц сохранены; исправлено три места оригинала:
 * вставка символа идёт В позицию курсора (в оригинале — после неё), поиск
 * по сетке не может зациклиться на ряду из одних disabled-клавиш, а
 * num-раскладка не входит в набор по умолчанию (в ней нет клавиши смены
 * языка — иначе из неё не выбраться).
 *
 * Copyright (c)  Denys Petrovnin
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 * THE SOFTWARE.
 *
 * API (window.OrbitOSK):
 *
 *   open(opts) -> true
 *       opts: {
 *         value: '',                  // начальный текст (курсор — в конце)
 *         cursor: number,             // необязательная начальная позиция курсора
 *         title: null,                // заголовок окна
 *         placeholder: '',            // подсказка в пустом поле
 *         layouts: { ru: ..., en: ... }, // по умолчанию OrbitOSK.layouts.ru + .en
 *         defLang: null,              // язык по умолчанию, по умолчанию первый
 *         defMode: null,              // режим по умолчанию, по умолчанию первый
 *         type: 'inline' | 'modal',   // inline — в потоке, modal — поверх экрана
 *         container: element,         // куда вставлять DOM (по умолчанию body)
 *         maxLength: 0,               // 0 — без ограничения
 *         useDirectEdit: true,        // принимать handleKey('text', ...)
 *         onEnter: fn(value),         // OK / клавиша Enter
 *         onCancel: fn(value),        // BACK / клавиша Cancel
 *         navKeys: { LEFT, UP, RIGHT, DOWN, ENTER, EXIT }
 *       }
 *
 *   close() -> boolean            — снять клавиатуру, не вызывая onCancel
 *   isOpen() -> boolean
 *   getValue() -> string          — текущий текст; после close() — последний
 *   handleKey(action[, data]) -> boolean
 *       action: 'left'|'right'|'up'|'down'|'ok'|'enter'|'back'|'exit'|
 *               'cancel'|'text'|'char'|'insert'|'num0'..'num9'|keyCode.
 *       Клавиатура НЕ вешает слушателей на window/document: маршрутизатор
 *       приложения (OrbitRemote) сам передаёт ей действия, пока она открыта.
 *       'text'/'char'/'insert' вставляют data как текст (useDirectEdit);
 *       'num5' — цифру 5; числовой keyCode сверяется с opts.navKeys.
 *       Возвращает true, если действие поглощено клавиатурой.
 *
 *   layouts: { ru, en, num }      — встроенные матрицы (можно передать свои).
 *   _createState(opts)            — чистая модель без DOM (для тестов).
 *
 * Колбэки onEnter/onCancel вызываются после снятия DOM, с итоговым текстом.
 *
 * Проверки: node tests/osk.test.js ./js/osk.js [путь-к-jsdom]
 * Саботаж:  node tests/osk.test.js ./js/osk.js --self-test
 */
(function (root) {
  'use strict';

  /* ------------------------------------------------------------------
     Константы
     ------------------------------------------------------------------ */

  var NAV_DEFAULTS = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    EXIT: 8
  };

  /* Геометрия клавиш продублирована в css/osk.css: unit 76px, зазор 8px.
     В JS ширина задаётся только для нестандартной длины > 6. */
  var KEY_UNIT = 76;
  var KEY_GAP = 8;

  /* ------------------------------------------------------------------
     Раскладки (данные smart-tv-keyboard, MIT; см. шапку файла)
     ------------------------------------------------------------------ */

  var RU_LAYOUT = {
    unshift: [
      [
        { text: "\u0060", value: "\u0060", length: 1, color: "letter" },
        { text: "1", value: "1", length: 1, color: "letter" },
        { text: "2", value: "2", length: 1, color: "letter" },
        { text: "3", value: "3", length: 1, color: "letter" },
        { text: "4", value: "4", length: 1, color: "letter" },
        { text: "5", value: "5", length: 1, color: "letter" },
        { text: "6", value: "6", length: 1, color: "letter" },
        { text: "7", value: "7", length: 1, color: "letter" },
        { text: "8", value: "8", length: 1, color: "letter" },
        { text: "9", value: "9", length: 1, color: "letter" },
        { text: "0", value: "0", length: 1, color: "letter" },
        { text: "-", value: "-", length: 1, color: "letter" },
        { text: "=", value: "=", length: 1, color: "letter" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "й", value: "й", length: 1, color: "letter" },
        { text: "ц", value: "ц", length: 1, color: "letter" },
        { text: "у", value: "у", length: 1, color: "letter" },
        { text: "к", value: "к", length: 1, color: "letter" },
        { text: "е", value: "е", length: 1, color: "letter" },
        { text: "н", value: "н", length: 1, color: "letter" },
        { text: "г", value: "г", length: 1, color: "letter" },
        { text: "ш", value: "ш", length: 1, color: "letter" },
        { text: "щ", value: "щ", length: 1, color: "letter" },
        { text: "з", value: "з", length: 1, color: "letter" },
        { text: "[", value: "[", length: 1, color: "letter" },
        { text: "]", value: "]", length: 1, color: "letter" },
        { text: "\\", value: "\\", length: 1, color: "letter" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "ф", value: "ф", length: 1, color: "letter" },
        { text: "ы", value: "ы", length: 1, color: "letter" },
        { text: "в", value: "в", length: 1, color: "letter" },
        { text: "а", value: "а", length: 1, color: "letter" },
        { text: "п", value: "п", length: 1, color: "letter" },
        { text: "р", value: "р", length: 1, color: "letter" },
        { text: "о", value: "о", length: 1, color: "letter" },
        { text: "л", value: "л", length: 1, color: "letter" },
        { text: "д", value: "д", length: 1, color: "letter" },
        { text: ";", value: ";", length: 1, color: "letter" },
        { text: "'", value: "'", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "abc", value: "&&switchMode", length: 2, color: "toggle" },
        { text: "я", value: "я", length: 1, color: "letter" },
        { text: "ч", value: "ч", length: 1, color: "letter" },
        { text: "с", value: "с", length: 1, color: "letter" },
        { text: "м", value: "м", length: 1, color: "letter" },
        { text: "и", value: "и", length: 1, color: "letter" },
        { text: "т", value: "т", length: 1, color: "letter" },
        { text: "ь", value: "ь", length: 1, color: "letter" },
        { text: ",", value: ",", length: 1, color: "letter" },
        { text: ".", value: ".", length: 1, color: "letter" },
        { text: "/", value: "/", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "<", value: "&&cursorMoveLeft", length: 1, color: "navigation" },
        { text: ">", value: "&&cursorMoveRight", length: 1, color: "navigation" }
      ],
      [
        { text: "Rus", value: "&&switchLanguage", length: 2, color: "toggle" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Space", value: " ", length: 6, color: "letter" },
        { text: "", value: ";", length: 1, color: "disabled" },
        { text: "", value: "/", length: 1, color: "disabled" },
        { text: "", value: " ", length: 1, color: "disabled" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ],
    shift: [
      [
        { text: "~", value: "~", length: 1, color: "letter" },
        { text: "!", value: "!", length: 1, color: "letter" },
        { text: "@", value: "@", length: 1, color: "letter" },
        { text: "#", value: "#", length: 1, color: "letter" },
        { text: "$", value: "$", length: 1, color: "letter" },
        { text: "%", value: "%", length: 1, color: "letter" },
        { text: "^", value: "^", length: 1, color: "letter" },
        { text: "&", value: "&", length: 1, color: "letter" },
        { text: "*", value: "*", length: 1, color: "letter" },
        { text: "(", value: "(", length: 1, color: "letter" },
        { text: ")", value: ")", length: 1, color: "letter" },
        { text: "_", value: "_", length: 1, color: "letter" },
        { text: "+", value: "+", length: 1, color: "letter" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "Й", value: "Й", length: 1, color: "letter" },
        { text: "Ц", value: "Ц", length: 1, color: "letter" },
        { text: "У", value: "У", length: 1, color: "letter" },
        { text: "К", value: "К", length: 1, color: "letter" },
        { text: "Е", value: "Е", length: 1, color: "letter" },
        { text: "Н", value: "Н", length: 1, color: "letter" },
        { text: "Г", value: "Г", length: 1, color: "letter" },
        { text: "Ш", value: "Ш", length: 1, color: "letter" },
        { text: "Щ", value: "Щ", length: 1, color: "letter" },
        { text: "З", value: "З", length: 1, color: "letter" },
        { text: "{", value: "{", length: 1, color: "letter" },
        { text: "}", value: "}", length: 1, color: "letter" },
        { text: "|", value: "|", length: 1, color: "letter" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Ф", value: "Ф", length: 1, color: "letter" },
        { text: "Ы", value: "Ы", length: 1, color: "letter" },
        { text: "В", value: "В", length: 1, color: "letter" },
        { text: "А", value: "А", length: 1, color: "letter" },
        { text: "П", value: "П", length: 1, color: "letter" },
        { text: "Р", value: "Р", length: 1, color: "letter" },
        { text: "О", value: "О", length: 1, color: "letter" },
        { text: "Л", value: "Л", length: 1, color: "letter" },
        { text: "Д", value: "Д", length: 1, color: "letter" },
        { text: ":", value: ":", length: 1, color: "letter" },
        { text: "\"", value: "\"", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "ABC", value: "&&switchMode", length: 2, color: "toggle" },
        { text: "Я", value: "Я", length: 1, color: "letter" },
        { text: "Ч", value: "Ч", length: 1, color: "letter" },
        { text: "С", value: "С", length: 1, color: "letter" },
        { text: "М", value: "М", length: 1, color: "letter" },
        { text: "И", value: "И", length: 1, color: "letter" },
        { text: "Т", value: "Т", length: 1, color: "letter" },
        { text: "Ь", value: "Ь", length: 1, color: "letter" },
        { text: "<", value: "<", length: 1, color: "letter" },
        { text: ">", value: ">", length: 1, color: "letter" },
        { text: "?", value: "?", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "<", value: "&&cursorMoveLeft", length: 1, color: "navigation" },
        { text: ">", value: "&&cursorMoveRight", length: 1, color: "navigation" }
      ],
      [
        { text: "Eng", value: "&&switchLanguage", length: 2, color: "toggle" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Space", value: " ", length: 6, color: "letter" },
        { text: "", value: ";", length: 1, color: "disabled" },
        { text: "", value: "/", length: 1, color: "disabled" },
        { text: "", value: " ", length: 1, color: "disabled" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ],
    symb: [
      [
        { text: "\u0060", value: "\u0060", length: 1, color: "letter" },
        { text: "1", value: "1", length: 1, color: "letter" },
        { text: "2", value: "2", length: 1, color: "letter" },
        { text: "3", value: "3", length: 1, color: "letter" },
        { text: "4", value: "4", length: 1, color: "letter" },
        { text: "5", value: "5", length: 1, color: "letter" },
        { text: "6", value: "6", length: 1, color: "letter" },
        { text: "7", value: "7", length: 1, color: "letter" },
        { text: "8", value: "8", length: 1, color: "letter" },
        { text: "9", value: "9", length: 1, color: "letter" },
        { text: "0", value: "0", length: 1, color: "letter" },
        { text: "-", value: "-", length: 1, color: "letter" },
        { text: "=", value: "=", length: 1, color: "letter" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "/", value: "/", length: 1, color: "letter" },
        { text: "^", value: "^", length: 1, color: "letter" },
        { text: "~", value: "~", length: 1, color: "letter" },
        { text: "?", value: "?", length: 1, color: "letter" },
        { text: "!", value: "!", length: 1, color: "letter" },
        { text: "'", value: "'", length: 1, color: "letter" },
        { text: "\"", value: "\"", length: 1, color: "letter" },
        { text: "(", value: "(", length: 1, color: "letter" },
        { text: ")", value: ")", length: 1, color: "letter" },
        { text: ":", value: ":", length: 1, color: "letter" },
        { text: ";", value: ";", length: 1, color: "letter" },
        { text: "+", value: "+", length: 1, color: "letter" },
        { text: "&", value: "&", length: 1, color: "letter" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "%", value: "%", length: 1, color: "letter" },
        { text: "*", value: "*", length: 1, color: "letter" },
        { text: "<", value: "<", length: 1, color: "letter" },
        { text: ">", value: ">", length: 1, color: "letter" },
        { text: "[", value: "[", length: 1, color: "letter" },
        { text: "]", value: "]", length: 1, color: "letter" },
        { text: "{", value: "{", length: 1, color: "letter" },
        { text: "}", value: "}", length: 1, color: "letter" },
        { text: ",", value: ",", length: 1, color: "letter" },
        { text: "§", value: "§", length: 1, color: "letter" },
        { text: "#", value: "#", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "123;)", value: "&&switchMode", length: 2, color: "toggle" },
        { text: "¿", value: "¿", length: 1, color: "letter" },
        { text: "£", value: "£", length: 1, color: "letter" },
        { text: "¥", value: "¥", length: 1, color: "letter" },
        { text: "＼", value: "＼", length: 1, color: "letter" },
        { text: "|", value: "|", length: 1, color: "letter" },
        { text: ".", value: ".", length: 1, color: "letter" },
        { text: "@", value: "@", length: 1, color: "letter" },
        { text: "_", value: "_", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "<", value: "&&cursorMoveLeft", length: 1, color: "navigation" },
        { text: ">", value: "&&cursorMoveRight", length: 1, color: "navigation" }
      ],
      [
        { text: "Eng", value: "&&switchLanguage", length: 2, color: "toggle" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Space", value: " ", length: 6, color: "letter" },
        { text: "", value: ";", length: 1, color: "disabled" },
        { text: "", value: "/", length: 1, color: "disabled" },
        { text: "", value: " ", length: 1, color: "disabled" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ]
  };

  var EN_LAYOUT = {
    unshift: [
      [
        { text: "\u0060", value: "\u0060", length: 1, color: "letter" },
        { text: "1", value: "1", length: 1, color: "letter" },
        { text: "2", value: "2", length: 1, color: "letter" },
        { text: "3", value: "3", length: 1, color: "letter" },
        { text: "4", value: "4", length: 1, color: "letter" },
        { text: "5", value: "5", length: 1, color: "letter" },
        { text: "6", value: "6", length: 1, color: "letter" },
        { text: "7", value: "7", length: 1, color: "letter" },
        { text: "8", value: "8", length: 1, color: "letter" },
        { text: "9", value: "9", length: 1, color: "letter" },
        { text: "0", value: "0", length: 1, color: "letter" },
        { text: "-", value: "-", length: 1, color: "letter" },
        { text: "=", value: "=", length: 1, color: "letter" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "q", value: "q", length: 1, color: "letter" },
        { text: "w", value: "w", length: 1, color: "letter" },
        { text: "e", value: "e", length: 1, color: "letter" },
        { text: "r", value: "r", length: 1, color: "letter" },
        { text: "t", value: "t", length: 1, color: "letter" },
        { text: "y", value: "y", length: 1, color: "letter" },
        { text: "u", value: "u", length: 1, color: "letter" },
        { text: "i", value: "i", length: 1, color: "letter" },
        { text: "o", value: "o", length: 1, color: "letter" },
        { text: "p", value: "p", length: 1, color: "letter" },
        { text: "[", value: "[", length: 1, color: "letter" },
        { text: "]", value: "]", length: 1, color: "letter" },
        { text: "\\", value: "\\", length: 1, color: "letter" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "a", value: "a", length: 1, color: "letter" },
        { text: "s", value: "s", length: 1, color: "letter" },
        { text: "d", value: "d", length: 1, color: "letter" },
        { text: "f", value: "f", length: 1, color: "letter" },
        { text: "g", value: "g", length: 1, color: "letter" },
        { text: "h", value: "h", length: 1, color: "letter" },
        { text: "j", value: "j", length: 1, color: "letter" },
        { text: "k", value: "k", length: 1, color: "letter" },
        { text: "l", value: "l", length: 1, color: "letter" },
        { text: ";", value: ";", length: 1, color: "letter" },
        { text: "'", value: "'", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "abc", value: "&&switchMode", length: 2, color: "toggle" },
        { text: "z", value: "z", length: 1, color: "letter" },
        { text: "x", value: "x", length: 1, color: "letter" },
        { text: "c", value: "c", length: 1, color: "letter" },
        { text: "v", value: "v", length: 1, color: "letter" },
        { text: "b", value: "b", length: 1, color: "letter" },
        { text: "n", value: "n", length: 1, color: "letter" },
        { text: "m", value: "m", length: 1, color: "letter" },
        { text: ",", value: ",", length: 1, color: "letter" },
        { text: ".", value: ".", length: 1, color: "letter" },
        { text: "/", value: "/", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "<", value: "&&cursorMoveLeft", length: 1, color: "navigation" },
        { text: ">", value: "&&cursorMoveRight", length: 1, color: "navigation" }
      ],
      [
        { text: "Eng", value: "&&switchLanguage", length: 2, color: "toggle" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Space", value: " ", length: 6, color: "letter" },
        { text: "", value: ";", length: 1, color: "disabled" },
        { text: "", value: "/", length: 1, color: "disabled" },
        { text: "", value: " ", length: 1, color: "disabled" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ],
    shift: [
      [
        { text: "~", value: "~", length: 1, color: "letter" },
        { text: "!", value: "!", length: 1, color: "letter" },
        { text: "@", value: "@", length: 1, color: "letter" },
        { text: "#", value: "#", length: 1, color: "letter" },
        { text: "$", value: "$", length: 1, color: "letter" },
        { text: "%", value: "%", length: 1, color: "letter" },
        { text: "^", value: "^", length: 1, color: "letter" },
        { text: "&", value: "&", length: 1, color: "letter" },
        { text: "*", value: "*", length: 1, color: "letter" },
        { text: "(", value: "(", length: 1, color: "letter" },
        { text: ")", value: ")", length: 1, color: "letter" },
        { text: "_", value: "_", length: 1, color: "letter" },
        { text: "+", value: "+", length: 1, color: "letter" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "Q", value: "Q", length: 1, color: "letter" },
        { text: "W", value: "W", length: 1, color: "letter" },
        { text: "E", value: "E", length: 1, color: "letter" },
        { text: "R", value: "R", length: 1, color: "letter" },
        { text: "T", value: "T", length: 1, color: "letter" },
        { text: "Y", value: "Y", length: 1, color: "letter" },
        { text: "U", value: "U", length: 1, color: "letter" },
        { text: "I", value: "I", length: 1, color: "letter" },
        { text: "O", value: "O", length: 1, color: "letter" },
        { text: "P", value: "P", length: 1, color: "letter" },
        { text: "{", value: "{", length: 1, color: "letter" },
        { text: "}", value: "}", length: 1, color: "letter" },
        { text: "|", value: "|", length: 1, color: "letter" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "A", value: "A", length: 1, color: "letter" },
        { text: "S", value: "S", length: 1, color: "letter" },
        { text: "D", value: "D", length: 1, color: "letter" },
        { text: "F", value: "F", length: 1, color: "letter" },
        { text: "G", value: "G", length: 1, color: "letter" },
        { text: "H", value: "H", length: 1, color: "letter" },
        { text: "J", value: "J", length: 1, color: "letter" },
        { text: "K", value: "K", length: 1, color: "letter" },
        { text: "L", value: "L", length: 1, color: "letter" },
        { text: ":", value: ":", length: 1, color: "letter" },
        { text: "\"", value: "\"", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "ABC", value: "&&switchMode", length: 2, color: "toggle" },
        { text: "Z", value: "Z", length: 1, color: "letter" },
        { text: "X", value: "X", length: 1, color: "letter" },
        { text: "C", value: "C", length: 1, color: "letter" },
        { text: "V", value: "V", length: 1, color: "letter" },
        { text: "B", value: "B", length: 1, color: "letter" },
        { text: "N", value: "N", length: 1, color: "letter" },
        { text: "M", value: "M", length: 1, color: "letter" },
        { text: "<", value: "<", length: 1, color: "letter" },
        { text: ">", value: ">", length: 1, color: "letter" },
        { text: "?", value: "?", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "<", value: "&&cursorMoveLeft", length: 1, color: "navigation" },
        { text: ">", value: "&&cursorMoveRight", length: 1, color: "navigation" }
      ],
      [
        { text: "Eng", value: "&&switchLanguage", length: 2, color: "toggle" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Space", value: " ", length: 6, color: "letter" },
        { text: "", value: ";", length: 1, color: "disabled" },
        { text: "", value: "/", length: 1, color: "disabled" },
        { text: "", value: " ", length: 1, color: "disabled" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ],
    symb: [
      [
        { text: "\u0060", value: "\u0060", length: 1, color: "letter" },
        { text: "1", value: "1", length: 1, color: "letter" },
        { text: "2", value: "2", length: 1, color: "letter" },
        { text: "3", value: "3", length: 1, color: "letter" },
        { text: "4", value: "4", length: 1, color: "letter" },
        { text: "5", value: "5", length: 1, color: "letter" },
        { text: "6", value: "6", length: 1, color: "letter" },
        { text: "7", value: "7", length: 1, color: "letter" },
        { text: "8", value: "8", length: 1, color: "letter" },
        { text: "9", value: "9", length: 1, color: "letter" },
        { text: "0", value: "0", length: 1, color: "letter" },
        { text: "-", value: "-", length: 1, color: "letter" },
        { text: "=", value: "=", length: 1, color: "letter" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "/", value: "/", length: 1, color: "letter" },
        { text: "^", value: "^", length: 1, color: "letter" },
        { text: "~", value: "~", length: 1, color: "letter" },
        { text: "?", value: "?", length: 1, color: "letter" },
        { text: "!", value: "!", length: 1, color: "letter" },
        { text: "'", value: "'", length: 1, color: "letter" },
        { text: "\"", value: "\"", length: 1, color: "letter" },
        { text: "(", value: "(", length: 1, color: "letter" },
        { text: ")", value: ")", length: 1, color: "letter" },
        { text: ":", value: ":", length: 1, color: "letter" },
        { text: ";", value: ";", length: 1, color: "letter" },
        { text: "+", value: "+", length: 1, color: "letter" },
        { text: "&", value: "&", length: 1, color: "letter" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "%", value: "%", length: 1, color: "letter" },
        { text: "*", value: "*", length: 1, color: "letter" },
        { text: "<", value: "<", length: 1, color: "letter" },
        { text: ">", value: ">", length: 1, color: "letter" },
        { text: "[", value: "[", length: 1, color: "letter" },
        { text: "]", value: "]", length: 1, color: "letter" },
        { text: "{", value: "{", length: 1, color: "letter" },
        { text: "}", value: "}", length: 1, color: "letter" },
        { text: ",", value: ",", length: 1, color: "letter" },
        { text: "§", value: "§", length: 1, color: "letter" },
        { text: "#", value: "#", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "123;)", value: "&&switchMode", length: 2, color: "toggle" },
        { text: "¿", value: "¿", length: 1, color: "letter" },
        { text: "£", value: "£", length: 1, color: "letter" },
        { text: "¥", value: "¥", length: 1, color: "letter" },
        { text: "＼", value: "＼", length: 1, color: "letter" },
        { text: "|", value: "|", length: 1, color: "letter" },
        { text: ".", value: ".", length: 1, color: "letter" },
        { text: "@", value: "@", length: 1, color: "letter" },
        { text: "_", value: "_", length: 1, color: "letter" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "<", value: "&&cursorMoveLeft", length: 1, color: "navigation" },
        { text: ">", value: "&&cursorMoveRight", length: 1, color: "navigation" }
      ],
      [
        { text: "Eng", value: "&&switchLanguage", length: 2, color: "toggle" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "", value: null, length: 1, color: "disabled" },
        { text: "Space", value: " ", length: 6, color: "letter" },
        { text: "", value: ";", length: 1, color: "disabled" },
        { text: "", value: "/", length: 1, color: "disabled" },
        { text: "", value: " ", length: 1, color: "disabled" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ]
  };

  var NUM_LAYOUT = {
    main: [
      [
        { text: "7", value: "7", length: 2, color: "number" },
        { text: "8", value: "8", length: 2, color: "number" },
        { text: "9", value: "9", length: 2, color: "number" },
        { text: "+", value: "+", length: 2, color: "symbol" },
        { text: "Clear", value: "&&clear", length: 2, color: "danger" }
      ],
      [
        { text: "4", value: "4", length: 2, color: "number" },
        { text: "5", value: "5", length: 2, color: "number" },
        { text: "6", value: "6", length: 2, color: "number" },
        { text: "-", value: "-", length: 2, color: "symbol" },
        { text: "Back", value: "&&back", length: 2, color: "danger" }
      ],
      [
        { text: "1", value: "1", length: 2, color: "number" },
        { text: "2", value: "2", length: 2, color: "number" },
        { text: "3", value: "3", length: 2, color: "number" },
        { text: "*", value: "*", length: 2, color: "symbol" },
        { text: "Enter", value: "&&enter", length: 2, color: "success" }
      ],
      [
        { text: "0", value: "0", length: 2, color: "number" },
        { text: ".", value: ".", length: 2, color: "symbol" },
        { text: ",", value: ",", length: 2, color: "symbol" },
        { text: "/", value: "/", length: 2, color: "symbol" },
        { text: "Cancel", value: "&&cancel", length: 2, color: "warning" }
      ]
    ]
  };

  /* ------------------------------------------------------------------
     ES5-хелперы
     ------------------------------------------------------------------ */

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isObject(value) {
    return value !== null && typeof value === 'object';
  }

  function keysOf(obj) {
    var result = [];
    var key;
    if (!isObject(obj)) { return result; }
    for (key in obj) {
      if (hasOwn(obj, key)) { result.push(key); }
    }
    return result;
  }

  function indexOf(list, value) {
    var index;
    for (index = 0; index < list.length; index++) {
      if (list[index] === value) { return index; }
    }
    return -1;
  }

  function toInt(value, fallback) {
    var number = typeof value === 'number' ? value : parseFloat(value);
    if (!isFinite(number)) { return fallback; }
    return Math.floor(number);
  }

  function toPositiveLimit(value) {
    var number = toInt(value, 0);
    return number > 0 ? number : 0;
  }

  function keyLength(key) {
    var length = key ? toInt(key.length, 1) : 1;
    return length > 0 ? length : 1;
  }

  function isDisabled(key) {
    return !key || key.color === 'disabled' ||
      key.value === null || key.value === undefined;
  }

  /* ------------------------------------------------------------------
     Модель клавиатуры (без DOM)
     ------------------------------------------------------------------ */

  function normalizeLayouts(layouts) {
    var names;
    var modes;
    if (isObject(layouts)) {
      names = keysOf(layouts);
      if (names.length > 0) {
        modes = keysOf(layouts[names[0]]);
        if (modes.length > 0) { return layouts; }
      }
    }
    return { ru: RU_LAYOUT, en: EN_LAYOUT };
  }

  function pickName(candidate, names) {
    if (typeof candidate === 'string' && indexOf(names, candidate) >= 0) {
      return candidate;
    }
    return names.length > 0 ? names[0] : null;
  }

  function rowWidth(rows, rowIndex) {
    var row = rows[rowIndex];
    var width = 0;
    var index;
    if (!row) { return 0; }
    for (index = 0; index < row.length; index++) {
      width += keyLength(row[index]);
    }
    return width;
  }

  function totalUnits(rows) {
    var total = 0;
    var index;
    if (!rows) { return 0; }
    for (index = 0; index < rows.length; index++) {
      total += rowWidth(rows, index);
    }
    return total;
  }

  /* Кнопка, занимающая единицу x в ряду y. length > 1 растягивает кнопку
     на несколько единиц; x внутри кнопки нормализуется в её начало. */
  function buttonAt(rows, x, y) {
    var row = rows[y];
    var at = 0;
    var index;
    var key;
    var length;
    if (!row) { return null; }
    for (index = 0; index < row.length; index++) {
      key = row[index];
      length = keyLength(key);
      if (x >= at && x < at + length) {
        return {
          x: at,
          y: y,
          index: index,
          length: length,
          text: key.text,
          value: key.value,
          color: key.color,
          disabled: isDisabled(key)
        };
      }
      at += length;
    }
    return null;
  }

  function firstEnabled(rows) {
    var y;
    var x;
    var row;
    var at;
    var key;
    for (y = 0; y < rows.length; y++) {
      row = rows[y];
      at = 0;
      for (x = 0; x < row.length; x++) {
        key = row[x];
        if (!isDisabled(key)) { return buttonAt(rows, at, y); }
        at += keyLength(key);
      }
    }
    return null;
  }

  function createState(input) {
    var opts = isObject(input) ? input : {};
    var layouts = normalizeLayouts(opts.layouts);
    var langKeys = keysOf(layouts);
    var lang = pickName(opts.defLang, langKeys);
    var modeKeys = keysOf(layouts[lang]);
    var mode = pickName(opts.defMode, modeKeys);
    var text = (opts.value === null || opts.value === undefined) ?
      '' : String(opts.value);
    var cursor = toInt(opts.cursor, text.length);
    var maxLength = toPositiveLimit(opts.maxLength);
    var x = 0;
    var y = 0;

    if (cursor < 0) { cursor = 0; }
    if (cursor > text.length) { cursor = text.length; }

    function rows() {
      return layouts[lang][mode];
    }

    function button(xPos, yPos) {
      return buttonAt(rows(), xPos, yPos);
    }

    /* Курсор/фокус не должен стоять на disabled-клавише. */
    function resetSelection() {
      var matrix = rows();
      var found;
      if (matrix.length === 0) {
        x = 0;
        y = 0;
        return;
      }
      if (y >= matrix.length) { y = matrix.length - 1; }
      if (y < 0) { y = 0; }
      if (x >= rowWidth(matrix, y)) { x = rowWidth(matrix, y) - 1; }
      if (x < 0) { x = 0; }
      found = buttonAt(matrix, x, y);
      if (found && !found.disabled) {
        x = found.x;
        return;
      }
      found = firstEnabled(matrix);
      if (found) {
        x = found.x;
        y = found.y;
      } else {
        x = 0;
        y = 0;
      }
    }

    resetSelection();

    function getText() {
      return text;
    }

    function setText(value) {
      text = (value === null || value === undefined) ? '' : String(value);
      if (cursor > text.length) { cursor = text.length; }
      return text;
    }

    function getCursor() {
      return cursor;
    }

    function setCursor(position) {
      var next = toInt(position, 0);
      if (next < 0) { next = 0; }
      if (next > text.length) { next = text.length; }
      cursor = next;
      return cursor;
    }

    function cursorMove(step) {
      var next = cursor + toInt(step, 0);
      if (next < 0) { next = 0; }
      if (next > text.length) { next = text.length; }
      if (next === cursor) { return false; }
      cursor = next;
      return true;
    }

    /* Вставка идёт в позицию курсора (это исправление бага оригинала:
       там символ попадал на одну позицию правее курсора). maxLength
       ограничивает только пользовательский ввод, не setText. */
    function insertText(value) {
      var source = (value === null || value === undefined) ?
        '' : String(value);
      var changed = false;
      var index;
      var ch;
      for (index = 0; index < source.length; index++) {
        if (maxLength > 0 && text.length >= maxLength) { break; }
        ch = source.charAt(index);
        text = text.slice(0, cursor) + ch + text.slice(cursor);
        cursor += 1;
        changed = true;
      }
      return changed;
    }

    function backspace() {
      if (cursor <= 0) { return false; }
      if (cursor > text.length) { cursor = text.length; }
      text = text.slice(0, cursor - 1) + text.slice(cursor);
      cursor -= 1;
      return true;
    }

    function clear() {
      if (text.length === 0) {
        cursor = 0;
        return false;
      }
      text = '';
      cursor = 0;
      return true;
    }

    function getSelection() {
      return { x: x, y: y };
    }

    function select(xPos, yPos) {
      var found = button(toInt(xPos, 0), toInt(yPos, 0));
      if (!found || found.disabled) { return false; }
      x = found.x;
      y = found.y;
      return true;
    }

    /* Шаг по сетке. Кнопка-«пробел» шириной 6 занимает шесть единиц:
       фокус должен перескочить её целиком, а не ползти внутри, и так же
       пропустить disabled-кнопки. Ограничение числа шагов исключает
       зацикливание на ряду, где все клавиши disabled. */
    function move(direction) {
      var matrix = rows();
      var count = totalUnits(matrix);
      var stepX = 0;
      var stepY = 0;
      var start;
      var guard;
      var width;
      var found;
      if (count === 0) { return false; }
      if (direction === 'left') { stepX = -1; }
      else if (direction === 'right') { stepX = 1; }
      else if (direction === 'up') { stepY = -1; }
      else if (direction === 'down') { stepY = 1; }
      else { return false; }

      start = buttonAt(matrix, x, y);
      guard = count * 2 + 8;

      while (guard > 0) {
        guard -= 1;
        if (stepX !== 0) {
          x += stepX;
          width = rowWidth(matrix, y);
          if (x < 0) { x = width - 1; }
          if (x >= width) { x = 0; }
        } else {
          y += stepY;
          if (y < 0) { y = matrix.length - 1; }
          if (y >= matrix.length) { y = 0; }
          width = rowWidth(matrix, y);
          if (x >= width) { x = width - 1; }
          if (x < 0) { x = 0; }
        }
        found = buttonAt(matrix, x, y);
        if (!found || found.disabled) { continue; }
        if (start && found.x === start.x && found.y === start.y) { continue; }
        x = found.x;
        y = found.y;
        return true;
      }
      return false;
    }

    function toggleMode() {
      var modes = keysOf(layouts[lang]);
      var index = indexOf(modes, mode);
      var next;
      if (modes.length === 0) { return mode; }
      next = index < 0 ? modes[0] : modes[(index + 1) % modes.length];
      mode = next;
      resetSelection();
      return mode;
    }

    function toggleLanguage() {
      var languages = keysOf(layouts);
      var index = indexOf(languages, lang);
      var next;
      if (languages.length === 0) { return lang; }
      next = index < 0 ? languages[0] : languages[(index + 1) % languages.length];
      lang = next;
      if (indexOf(keysOf(layouts[lang]), mode) < 0) {
        mode = pickName(opts.defMode, keysOf(layouts[lang]));
      }
      resetSelection();
      return lang;
    }

    function applyKeyValue(value) {
      var changed;
      if (typeof value !== 'string') { return { type: 'none' }; }
      if (value === '&&cursorMoveLeft') {
        return { type: cursorMove(-1) ? 'change' : 'none' };
      }
      if (value === '&&cursorMoveRight') {
        return { type: cursorMove(1) ? 'change' : 'none' };
      }
      if (value === '&&clear') {
        return { type: clear() ? 'change' : 'none' };
      }
      if (value === '&&back') {
        return { type: backspace() ? 'change' : 'none' };
      }
      if (value === '&&switchMode') {
        toggleMode();
        return { type: 'render' };
      }
      if (value === '&&switchLanguage') {
        toggleLanguage();
        return { type: 'render' };
      }
      if (value === '&&enter') {
        return { type: 'enter', value: text };
      }
      if (value === '&&cancel') {
        return { type: 'cancel', value: text };
      }
      if (value.length === 0) { return { type: 'none' }; }
      changed = insertText(value);
      return { type: changed ? 'change' : 'none' };
    }

    function activate() {
      var found = buttonAt(rows(), x, y);
      if (!found || found.disabled) { return { type: 'none' }; }
      return applyKeyValue(found.value);
    }

    return {
      getText: getText,
      setText: setText,
      getCursor: getCursor,
      setCursor: setCursor,
      cursorMove: cursorMove,
      insertText: insertText,
      backspace: backspace,
      clear: clear,
      getSelection: getSelection,
      select: select,
      move: move,
      activate: activate,
      buttonAt: function (xPos, yPos) { return button(xPos, yPos); },
      getLayout: function () { return rows(); },
      getLang: function () { return lang; },
      getMode: function () { return mode; },
      toggleMode: toggleMode,
      toggleLanguage: toggleLanguage,
      getMaxLength: function () { return maxLength; }
    };
  }

  /* ------------------------------------------------------------------
     DOM-хелперы
     ------------------------------------------------------------------ */

  function addClass(el, name) {
    if (!el || !el.classList || el.classList.contains(name)) { return; }
    el.classList.add(name);
  }

  function removeClass(el, name) {
    if (!el || !el.classList || !el.classList.contains(name)) { return; }
    el.classList.remove(name);
  }

  function makeEl(doc, className, text) {
    var node = doc.createElement('div');
    node.className = className;
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function clearNode(el) {
    if (!el) { return; }
    while (el.firstChild) { el.removeChild(el.firstChild); }
  }

  function removeNode(el) {
    if (el && el.parentNode) { el.parentNode.removeChild(el); }
  }

  function bindEvent(el, type, handler) {
    if (!el || !el.addEventListener) { return; }
    el.addEventListener(type, handler, false);
  }

  /* ------------------------------------------------------------------
     Контроллер (singleton)
     ------------------------------------------------------------------ */

  var active = null;
  var lastValue = '';

  function normalizeNavKeys(custom) {
    var result = {
      LEFT: NAV_DEFAULTS.LEFT,
      UP: NAV_DEFAULTS.UP,
      RIGHT: NAV_DEFAULTS.RIGHT,
      DOWN: NAV_DEFAULTS.DOWN,
      ENTER: NAV_DEFAULTS.ENTER,
      EXIT: NAV_DEFAULTS.EXIT
    };
    var key;
    var name;
    if (!isObject(custom)) { return result; }
    for (key in custom) {
      if (!hasOwn(custom, key)) { continue; }
      name = String(key).toUpperCase();
      if (result[name] === undefined) { continue; }
      if (typeof custom[key] === 'number' && isFinite(custom[key])) {
        result[name] = custom[key];
      }
    }
    return result;
  }

  function isDigits(value) {
    var index;
    var ch;
    if (value.length === 0) { return false; }
    for (index = 0; index < value.length; index++) {
      ch = value.charAt(index);
      if (ch < '0' || ch > '9') { return false; }
    }
    return true;
  }

  function keyKind(action, navKeys) {
    var name;
    if (typeof action === 'number') {
      if (action === navKeys.LEFT) { return 'left'; }
      if (action === navKeys.UP) { return 'up'; }
      if (action === navKeys.RIGHT) { return 'right'; }
      if (action === navKeys.DOWN) { return 'down'; }
      if (action === navKeys.ENTER) { return 'enter'; }
      if (action === navKeys.EXIT) { return 'cancel'; }
      return '';
    }
    if (typeof action !== 'string') { return ''; }
    name = action.replace(/^\s+|\s+$/g, '').toLowerCase();
    if (name === 'left' || name === 'up' || name === 'right' ||
        name === 'down') {
      return name;
    }
    if (name === 'ok' || name === 'enter' || name === 'select') {
      return 'enter';
    }
    if (name === 'back' || name === 'exit' || name === 'cancel' ||
        name === 'escape' || name === 'esc') {
      return 'cancel';
    }
    if (name === 'text' || name === 'char' || name === 'insert' ||
        name === 'input') {
      return 'text';
    }
    if (name.length === 4 && name.slice(0, 3) === 'num' &&
        name.charAt(3) >= '0' && name.charAt(3) <= '9') {
      return 'digit';
    }
    if (isDigits(name)) { return keyKind(parseInt(name, 10), navKeys); }
    return '';
  }

  function refreshSelection(instance) {
    var selected = instance.state.getSelection();
    var units = instance.unitEls[selected.y];
    var element = units ? units[selected.x] : null;
    if (instance.selectedEl) {
      removeClass(instance.selectedEl, 'is-selected');
    }
    instance.selectedEl = element || null;
    if (element) { addClass(element, 'is-selected'); }
  }

  function updateDisplay(instance) {
    var node = instance.valueEl;
    var doc = instance.doc;
    var text;
    var position;
    var caret;
    var width;
    var left;
    if (!node || !doc) { return; }
    text = instance.state.getText();
    position = instance.state.getCursor();
    if (position < 0) { position = 0; }
    if (position > text.length) { position = text.length; }
    clearNode(node);
    if (position > 0) {
      node.appendChild(doc.createTextNode(text.slice(0, position)));
    }
    caret = makeEl(doc, 'osk-caret');
    node.appendChild(caret);
    if (position < text.length) {
      node.appendChild(doc.createTextNode(text.slice(position)));
    }
    if (text.length === 0 && instance.options.placeholder) {
      node.appendChild(makeEl(doc, 'osk-placeholder',
        instance.options.placeholder));
    }
    width = node.clientWidth || 0;
    left = caret.offsetLeft || 0;
    if (width > 0) {
      if (left > width - 48) {
        node.scrollLeft = left - width + 48;
      } else if (left < 48 && node.scrollLeft > 0) {
        node.scrollLeft = 0;
      }
    }
  }

  function bindKeyClick(instance, element, xPos, yPos) {
    bindEvent(element, 'click', function () {
      if (active !== instance) { return; }
      if (!instance.state.select(xPos, yPos)) { return; }
      refreshSelection(instance);
      pressSelected(instance);
    });
  }

  function renderGrid(instance) {
    var doc = instance.doc;
    var rows;
    var rowIndex;
    var keyIndex;
    var rowEl;
    var units;
    var key;
    var length;
    var disabled;
    var className;
    var keyEl;
    var at;
    var unit;
    if (!instance.gridEl || !doc) { return; }
    clearNode(instance.gridEl);
    instance.unitEls = [];
    instance.selectedEl = null;
    rows = instance.state.getLayout();
    for (rowIndex = 0; rowIndex < rows.length; rowIndex++) {
      rowEl = makeEl(doc, 'osk-row');
      units = [];
      at = 0;
      for (keyIndex = 0; keyIndex < rows[rowIndex].length; keyIndex++) {
        key = rows[rowIndex][keyIndex];
        length = keyLength(key);
        disabled = isDisabled(key);
        className = 'osk-key osk-key-len-' + length +
          ' osk-key-color-' + (key.color || 'letter');
        if (disabled) { className += ' is-disabled'; }
        keyEl = makeEl(doc, className, key.text);
        keyEl.setAttribute('data-x', at);
        keyEl.setAttribute('data-y', rowIndex);
        if (length > 6) {
          keyEl.style.width = (length * KEY_UNIT - KEY_GAP) + 'px';
        }
        if (!disabled && key.value !== null && key.value !== undefined) {
          bindKeyClick(instance, keyEl, at, rowIndex);
        }
        for (unit = 0; unit < length; unit++) {
          units[at + unit] = keyEl;
        }
        rowEl.appendChild(keyEl);
        at += length;
      }
      instance.unitEls.push(units);
      instance.gridEl.appendChild(rowEl);
    }
    refreshSelection(instance);
  }

  function destroyDom(instance) {
    removeNode(instance.root);
    removeNode(instance.backdrop);
    instance.root = null;
    instance.backdrop = null;
    instance.gridEl = null;
    instance.valueEl = null;
    instance.unitEls = [];
    instance.selectedEl = null;
  }

  function finish(instance, entered, value) {
    var options = instance.options;
    var callback = entered ? options.onEnter : options.onCancel;
    var text = (value === null || value === undefined) ?
      instance.state.getText() : String(value);
    lastValue = text;
    if (active === instance) {
      destroyDom(instance);
      active = null;
    }
    if (typeof callback === 'function') { callback(text); }
  }

  function pressSelected(instance) {
    var event = instance.state.activate();
    if (event.type === 'enter') {
      finish(instance, true, event.value);
      return true;
    }
    if (event.type === 'cancel') {
      finish(instance, false, event.value);
      return true;
    }
    if (event.type === 'render') {
      renderGrid(instance);
      updateDisplay(instance);
      return true;
    }
    updateDisplay(instance);
    refreshSelection(instance);
    return true;
  }

  function buildDom(instance) {
    var doc = instance.doc;
    var panel = makeEl(doc, 'osk');
    var section;
    var titleEl;
    if (instance.type === 'modal') { addClass(panel, 'osk-modal'); }
    panel.setAttribute('role', 'dialog');
    if (instance.options.title) {
      titleEl = makeEl(doc, 'osk-title', instance.options.title);
      panel.appendChild(titleEl);
    }
    section = makeEl(doc, 'osk-input-section');
    instance.valueEl = makeEl(doc, 'osk-value');
    section.appendChild(instance.valueEl);
    panel.appendChild(section);
    instance.gridEl = makeEl(doc, 'osk-grid');
    panel.appendChild(instance.gridEl);
    instance.root = panel;
    instance.container.appendChild(panel);
    if (instance.type === 'modal') {
      instance.backdrop = makeEl(doc, 'osk-backdrop');
      instance.container.appendChild(instance.backdrop);
    }
    renderGrid(instance);
    updateDisplay(instance);
  }

  function open(input) {
    var opts = isObject(input) ? input : {};
    var container = opts.container || null;
    var doc = opts.doc || null;
    var state;
    var instance;
    if (active) {
      lastValue = active.state.getText();
      destroyDom(active);
      active = null;
    }
    state = createState(opts);
    if (!doc && container && container.ownerDocument) {
      doc = container.ownerDocument;
    }
    if (!doc && root.document) { doc = root.document; }
    if (!container && doc) { container = doc.body || null; }
    instance = {
      state: state,
      options: opts,
      doc: doc,
      container: container,
      type: opts.type === 'modal' ? 'modal' : 'inline',
      navKeys: normalizeNavKeys(opts.navKeys),
      useDirectEdit: opts.useDirectEdit !== false,
      root: null,
      backdrop: null,
      gridEl: null,
      valueEl: null,
      unitEls: [],
      selectedEl: null
    };
    active = instance;
    lastValue = state.getText();
    if (doc && container) { buildDom(instance); }
    return true;
  }

  function close() {
    if (!active) { return false; }
    lastValue = active.state.getText();
    destroyDom(active);
    active = null;
    return true;
  }

  function isOpen() {
    return active !== null;
  }

  function getValue() {
    return active ? active.state.getText() : lastValue;
  }

  function handleKey(action, data) {
    var instance = active;
    var kind;
    var payload;
    if (!instance) { return false; }
    kind = keyKind(action, instance.navKeys);
    if (kind === '') { return false; }
    if (kind === 'left' || kind === 'up' || kind === 'right' ||
        kind === 'down') {
      if (instance.state.move(kind)) { refreshSelection(instance); }
      return true;
    }
    if (kind === 'enter') { return pressSelected(instance); }
    if (kind === 'cancel') {
      finish(instance, false, null);
      return true;
    }
    if (kind === 'text' || kind === 'digit') {
      if (!instance.useDirectEdit) { return false; }
      payload = kind === 'digit' ? String(action).charAt(3) : data;
      if (payload === null || payload === undefined) { return false; }
      if (instance.state.insertText(String(payload))) {
        updateDisplay(instance);
      }
      return true;
    }
    return false;
  }

  root.OrbitOSK = {
    open: open,
    close: close,
    isOpen: isOpen,
    handleKey: handleKey,
    getValue: getValue,
    layouts: { ru: RU_LAYOUT, en: EN_LAYOUT, num: NUM_LAYOUT },
    _createState: createState
  };

}(typeof window !== 'undefined' ? window : this));
