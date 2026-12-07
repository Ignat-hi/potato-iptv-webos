/*
 * tests/osk.test.js — проверка js/osk.js: матрицы раскладок, режимы,
 * курсор, maxLength, навигация, клики и DOM-контроллер (jsdom).
 *
 * Запуск:  node tests/osk.test.js ./js/osk.js [путь-к-jsdom]
 * Саботаж: node tests/osk.test.js ./js/osk.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * Чистая модель (_createState) проверяется без DOM; jsdom нужен только
 * для рендер-тестов и ищется в аргументе, затем в NODE_PATH ('jsdom'),
 * затем в %TEMP%\orbit-domtest\node_modules\jsdom. Без jsdom набор
 * выполняет только беспороговые проверки. Самосаботаж без jsdom
 * не имеет смысла: DOM-мутации некому ловить.
 *
 * Тесты в .ipk не попадают. Тесты исполняются на node; js/osk.js —
 * strict ES5 для webOS 3.0.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var POSITIONAL = [];
var argIndex;

for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    POSITIONAL.push(ARGS[argIndex]);
  }
}

var MODULE_PATH = path.resolve(POSITIONAL[0] || './js/osk.js');
var JSDOM_PATH = POSITIONAL[1] || '';

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

/* ---------------------------------------------------------------------------
 * jsdom (необязателен)
 * ------------------------------------------------------------------------ */
function tryLoadJsdom() {
  var candidates = [
    JSDOM_PATH,
    'jsdom',
    path.join(process.env.TEMP || '/tmp', 'orbit-domtest', 'node_modules', 'jsdom')
  ];
  var index;
  for (index = 0; index < candidates.length; index++) {
    if (!candidates[index]) { continue; }
    try {
      return require(candidates[index]);
    } catch (error) {
      /* следующий кандидат */
    }
  }
  return null;
}

var JSDOM_MODULE = tryLoadJsdom();
var JSDOM = JSDOM_MODULE ? JSDOM_MODULE.JSDOM : null;

/* ---------------------------------------------------------------------------
 * счётчики
 * ------------------------------------------------------------------------ */
function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) {
      console.log('PASS ' + pad(checks) + ' ' + label);
    }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) {
      console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : ''));
    }
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function truthy(label, value, detail) {
  return check(!!value, label, detail || ('got ' + JSON.stringify(value)));
}

function summary() {
  return {
    passed: passed,
    failed: failed,
    checks: checks,
    failures: failures.slice(0)
  };
}

/* ---------------------------------------------------------------------------
 * фикстуры
 * ------------------------------------------------------------------------ */
function keysOf(obj) {
  var result = [];
  var key;
  for (key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) { result.push(key); }
  }
  return result;
}

function rowWidths(matrix) {
  var result = [];
  var rowIndex;
  var keyIndex;
  var width;
  for (rowIndex = 0; rowIndex < matrix.length; rowIndex++) {
    width = 0;
    for (keyIndex = 0; keyIndex < matrix[rowIndex].length; keyIndex++) {
      width += matrix[rowIndex][keyIndex].length;
    }
    result.push(width);
  }
  return result;
}

function rowValues(matrix, rowIndex) {
  var result = [];
  var index;
  for (index = 0; index < matrix[rowIndex].length; index++) {
    result.push(matrix[rowIndex][index].value);
  }
  return result;
}

function findKeyText(panel, text) {
  var nodes;
  var index;
  if (!panel) { return null; }
  nodes = panel.querySelectorAll('.osk-key');
  for (index = 0; index < nodes.length; index++) {
    if (nodes[index].textContent === text) { return nodes[index]; }
  }
  return null;
}

function findKeyAt(panel, x, y) {
  if (!panel) { return null; }
  return panel.querySelector('.osk-key[data-x="' + x + '"][data-y="' + y + '"]');
}

function loadOsk(source, win) {
  var sandbox = { window: win, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitOSK;
}

/* ---------------------------------------------------------------------------
 * 1. API
 * ------------------------------------------------------------------------ */
function checkApi(osk) {
  var api = ['open', 'close', 'isOpen', 'handleKey', 'getValue', '_createState'];
  var index;
  for (index = 0; index < api.length; index++) {
    check(osk && typeof osk[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (osk && osk[api[index]]));
  }
  truthy('layouts.ru exists', !!(osk && osk.layouts && osk.layouts.ru));
  truthy('layouts.en exists', !!(osk && osk.layouts && osk.layouts.en));
  truthy('layouts.num exists', !!(osk && osk.layouts && osk.layouts.num));
}

/* ---------------------------------------------------------------------------
 * 2. раскладки
 * ------------------------------------------------------------------------ */
function checkLayouts(osk) {
  var L = osk.layouts;
  var modes = ['unshift', 'shift', 'symb'];
  var modeIndex;
  var rowIndex;
  var keyIndex;
  var key;
  var shapeProblem = '';
  var symbolSeen = false;

  same('ru modes', keysOf(L.ru), modes);
  same('en modes', keysOf(L.en), modes);
  same('num modes', keysOf(L.num), ['main']);

  for (modeIndex = 0; modeIndex < modes.length; modeIndex++) {
    same('ru ' + modes[modeIndex] + ' row widths',
      rowWidths(L.ru[modes[modeIndex]]), [15, 15, 15, 15, 15]);
    same('en ' + modes[modeIndex] + ' row widths',
      rowWidths(L.en[modes[modeIndex]]), [15, 15, 15, 15, 15]);
  }
  same('num row widths', rowWidths(L.num.main), [10, 10, 10, 10]);

  same('ru unshift row0 order', rowValues(L.ru.unshift, 0),
    ['`', '1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '=', '&&clear']);
  same('ru unshift row1 order', rowValues(L.ru.unshift, 1),
    ['й', 'ц', 'у', 'к', 'е', 'н', 'г', 'ш', 'щ', 'з', '[', ']', '\\', '&&back']);
  same('ru shift row1 order', rowValues(L.ru.shift, 1),
    ['Й', 'Ц', 'У', 'К', 'Е', 'Н', 'Г', 'Ш', 'Щ', 'З', '{', '}', '|', '&&back']);
  same('ru unshift nav row', rowValues(L.ru.unshift, 3),
    ['&&switchMode', 'я', 'ч', 'с', 'м', 'и', 'т', 'ь', ',', '.', '/', null,
      '&&cursorMoveLeft', '&&cursorMoveRight']);
  same('ru unshift bottom row', rowValues(L.ru.unshift, 4),
    ['&&switchLanguage', null, null, ' ', ';', '/', ' ', '&&cancel']);
  same('en unshift row1 order', rowValues(L.en.unshift, 1),
    ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p', '[', ']', '\\', '&&back']);
  same('en shift row1 order', rowValues(L.en.shift, 1),
    ['Q', 'W', 'E', 'R', 'T', 'Y', 'U', 'I', 'O', 'P', '{', '}', '|', '&&back']);
  same('num row0 order', rowValues(L.num.main, 0),
    ['7', '8', '9', '+', '&&clear']);
  same('num row1 order', rowValues(L.num.main, 1),
    ['4', '5', '6', '-', '&&back']);
  same('num row2 order', rowValues(L.num.main, 2),
    ['1', '2', '3', '*', '&&enter']);
  same('num row3 order', rowValues(L.num.main, 3),
    ['0', '.', ',', '/', '&&cancel']);

  for (modeIndex = 0; modeIndex < modes.length; modeIndex++) {
    for (rowIndex = 0; rowIndex < L.ru[modes[modeIndex]].length; rowIndex++) {
      for (keyIndex = 0; keyIndex < L.ru[modes[modeIndex]][rowIndex].length; keyIndex++) {
        key = L.ru[modes[modeIndex]][rowIndex][keyIndex];
        if (typeof key.text !== 'string' ||
            (key.value !== null && typeof key.value !== 'string') ||
            typeof key.length !== 'number' || key.length < 1 ||
            key.length > 6 || typeof key.color !== 'string') {
          shapeProblem = modes[modeIndex] + ' row ' + rowIndex + ' key ' + keyIndex;
        }
        if (key.value === '§') { symbolSeen = true; }
      }
    }
  }
  truthy('all ru keys have shape {text,value,length,color}', shapeProblem === '',
    shapeProblem);
  truthy('ru symbol mode contains §', symbolSeen);
}

/* ---------------------------------------------------------------------------
 * 3. чистая модель
 * ------------------------------------------------------------------------ */
function checkState(osk) {
  var L = osk.layouts;
  var s;
  var t;
  var event;
  var num;

  s = osk._createState({ layouts: { ru: L.ru, en: L.en } });
  same('default language is ru', s.getLang(), 'ru');
  same('default mode is unshift', s.getMode(), 'unshift');
  same('selection starts at 0,0', s.getSelection(), { x: 0, y: 0 });
  same('initial button is backtick', s.buttonAt(0, 0).value, '`');
  same('initial text is empty', s.getText(), '');
  same('initial cursor is 0', s.getCursor(), 0);
  same('default maxLength is 0', s.getMaxLength(), 0);

  s = osk._createState({ defLang: 'en', defMode: 'shift', layouts: L });
  same('defLang/defMode honoured', s.getLang() + '/' + s.getMode(), 'en/shift');
  same('en shift starts at ~', s.buttonAt(0, 0).value, '~');

  s = osk._createState({ value: 'abc', cursor: 1 });
  same('value/cursor honoured', [s.getText(), s.getCursor()], ['abc', 1]);
  s.setCursor(99);
  same('setCursor clamps to text length', s.getCursor(), 3);
  s.setCursor(-4);
  same('setCursor clamps to zero', s.getCursor(), 0);
  s.cursorMove(-1);
  same('cursorMove clamps at zero', s.getCursor(), 0);
  s.cursorMove(10);
  same('cursorMove clamps at the end', s.getCursor(), 3);

  s = osk._createState({ value: 'ab' });
  same('cursor starts at the end', s.getCursor(), 2);
  s.setCursor(1);
  s.insertText('X');
  same('insert goes INTO the cursor position', s.getText(), 'aXb');
  same('insert advances the cursor', s.getCursor(), 2);
  s.insertText('Y');
  same('second insert keeps order', s.getText(), 'aXYb');
  s.setCursor(0);
  s.insertText('Z');
  same('insert at the start', s.getText(), 'ZaXYb');

  s = osk._createState({ value: 'abc' });
  s.setCursor(2);
  truthy('backspace deletes the char left of the cursor', s.backspace() === true);
  same('backspace result', s.getText(), 'ac');
  same('backspace moves the cursor left', s.getCursor(), 1);
  s.backspace();
  same('backspace at zero leaves the remaining text', s.getText(), 'c');
  truthy('backspace at zero returns false', s.backspace() === false);
  same('refused backspace keeps the cursor at zero', s.getCursor(), 0);
  same('refused backspace keeps the text', s.getText(), 'c');

  s = osk._createState({ value: 'abc' });
  truthy('clear returns true with text', s.clear() === true);
  same('clear empties the text', s.getText(), '');
  same('clear resets the cursor', s.getCursor(), 0);
  truthy('clear on empty returns false', s.clear() === false);

  s = osk._createState({ maxLength: 3 });
  truthy('maxLength accepts chars up to the limit', s.insertText('abcd') === true);
  same('maxLength truncates the insert', s.getText(), 'abc');
  same('maxLength keeps the cursor at the limit', s.getCursor(), 3);
  truthy('maxLength rejects an insert at the limit', s.insertText('x') === false);
  same('maxLength value unchanged when full', s.getText(), 'abc');
  s.backspace();
  same('maxLength frees a slot after backspace', s.getText(), 'ab');
  s.insertText('Q');
  same('maxLength accepts after backspace', s.getText(), 'abQ');
  s.setText('abcdef');
  same('setText is not truncated by maxLength', s.getText(), 'abcdef');
  truthy('maxLength still rejects inserts', s.insertText('x') === false);

  /* навигация */
  s = osk._createState({});
  truthy('move right', s.move('right') === true);
  same('right selects 1', s.getSelection(), { x: 1, y: 0 });
  same('right button is 1', s.buttonAt(1, 0).value, '1');
  s.move('left');
  same('left returns to the start', s.getSelection(), { x: 0, y: 0 });
  s.move('left');
  same('left wraps to the last button', s.getSelection(), { x: 13, y: 0 });
  same('wrapped button is Clear', s.buttonAt(13, 0).value, '&&clear');
  s.move('right');
  same('right after Clear wraps to the first button', s.getSelection(), { x: 0, y: 0 });
  s.move('up');
  same('up wraps to the bottom row', s.getSelection(), { x: 0, y: 4 });
  same('bottom row starts with the language key', s.buttonAt(0, 4).value,
    '&&switchLanguage');
  s.move('down');
  same('down wraps to the first row', s.getSelection(), { x: 0, y: 0 });
  truthy('unknown direction returns false', s.move('sideways') === false);

  s = osk._createState({});
  s.select(2, 1);
  same('vertical entry point is у', s.buttonAt(2, 1).value, 'у');
  s.move('up');
  same('up keeps the column', s.getSelection(), { x: 2, y: 0 });
  same('up lands on 2', s.buttonAt(2, 0).value, '2');

  s = osk._createState({});
  truthy('select normalizes a spanning button', s.select(5, 4) === true);
  same('span normalizes to its start', s.getSelection(), { x: 4, y: 4 });
  truthy('select on a disabled key fails', s.select(0, 2) === false);
  same('failed select keeps the selection', s.getSelection(), { x: 4, y: 4 });
  s.select(1, 2);
  s.move('left');
  same('left skips the disabled first cell', s.getSelection(), { x: 13, y: 2 });
  same('skipped to Enter', s.buttonAt(13, 2).value, '&&enter');

  s = osk._createState({});
  s.select(4, 4);
  same('Space button starts at unit 4', s.getSelection(), { x: 4, y: 4 });
  s.move('right');
  same('right skips the six-wide Space and three disabled cells',
    s.getSelection(), { x: 13, y: 4 });
  same('skipped to Cancel', s.buttonAt(13, 4).value, '&&cancel');
  s.move('right');
  same('right over the two-wide Cancel wraps to Rus', s.getSelection(), { x: 0, y: 4 });

  /* активация клавиш */
  s = osk._createState({});
  s.select(2, 1);
  event = s.activate();
  same('letter activation is a change', event.type, 'change');
  same('letter activation inserts', s.getText(), 'у');
  same('letter activation moves the cursor', s.getCursor(), 1);

  s = osk._createState({ value: 'abc' });
  s.select(13, 1);
  event = s.activate();
  same('Back key deletes left of the cursor', s.getText(), 'ab');
  same('Back key returns change', event.type, 'change');

  s = osk._createState({ value: 'abc' });
  s.select(13, 0);
  event = s.activate();
  same('Clear key empties the text', s.getText(), '');
  same('Clear key resets the cursor', s.getCursor(), 0);
  event = s.activate();
  same('Clear on empty is a no-op', event.type, 'none');

  s = osk._createState({ value: 'abc' });
  s.select(13, 3);
  event = s.activate();
  same('cursor-left button moves the cursor', s.getCursor(), 2);
  same('cursor-left button returns change', event.type, 'change');
  s.select(14, 3);
  s.activate();
  same('cursor-right button moves the cursor', s.getCursor(), 3);
  s.activate();
  same('cursor-right at the end keeps the cursor', s.getCursor(), 3);
  s.setCursor(0);
  s.select(13, 3);
  s.activate();
  same('cursor-left at zero keeps the cursor', s.getCursor(), 0);

  /* режимы */
  s = osk._createState({});
  s.select(0, 3);
  event = s.activate();
  same('switchMode returns render', event.type, 'render');
  same('mode cycles unshift -> shift', s.getMode(), 'shift');
  same('shift layout uppercases Cyrillic', s.buttonAt(2, 1).value, 'У');
  s.select(0, 3);
  s.activate();
  same('mode cycles shift -> symb', s.getMode(), 'symb');
  same('symb layout exposes §', s.buttonAt(10, 2).value, '§');
  s.select(0, 3);
  s.activate();
  same('mode cycles symb -> unshift', s.getMode(), 'unshift');
  same('unshift layout returns lowercase', s.buttonAt(2, 1).value, 'у');

  s = osk._createState({ layouts: { ru: L.ru, en: L.en } });
  s.select(0, 4);
  event = s.activate();
  same('switchLanguage returns render', event.type, 'render');
  same('language cycles ru -> en', s.getLang(), 'en');
  same('en layout replaces Cyrillic', s.buttonAt(1, 1).value, 'w');
  s.select(0, 4);
  s.activate();
  same('language cycles en -> ru', s.getLang(), 'ru');
  same('ru layout returns', s.buttonAt(1, 1).value, 'ц');

  /* enter/cancel-клавиши */
  s = osk._createState({ value: 'hi' });
  s.select(13, 2);
  event = s.activate();
  same('Enter key reports enter', event.type, 'enter');
  same('Enter key passes the text', event.value, 'hi');
  s.select(13, 4);
  event = s.activate();
  same('Cancel key reports cancel', event.type, 'cancel');
  same('Cancel key passes the text', event.value, 'hi');

  /* num-раскладка */
  num = osk._createState({ layouts: { num: L.num } });
  same('num default mode is main', num.getMode(), 'main');
  same('num starts at 7', num.buttonAt(0, 0).value, '7');
  num.move('right');
  same('num right moves one key, not one unit', num.getSelection(), { x: 2, y: 0 });
  same('num right lands on 8', num.buttonAt(2, 0).value, '8');
  num.select(9, 0);
  same('num spanning key normalizes', num.getSelection(), { x: 8, y: 0 });
  same('num Clear', num.buttonAt(8, 0).value, '&&clear');
  num.select(2, 1);
  num.activate();
  same('num digit inserts', num.getText(), '5');
  same('single-layout language toggle stays put', num.toggleLanguage(), 'num');

  /* singleton без DOM: open/handleKey/getValue/close работают и без рендера */
  truthy('close before open returns false', osk.close() === false);
  truthy('isOpen is false before open', osk.isOpen() === false);
  truthy('handleKey before open returns false', osk.handleKey('left') === false);
  same('getValue before open is empty', osk.getValue(), '');
  truthy('open returns true', osk.open({ value: 'ab' }) === true);
  truthy('isOpen after open', osk.isOpen() === true);
  truthy('handleKey before render consumed', osk.handleKey('right') === true);
  osk.handleKey('ok');
  same('OK inserts without DOM', osk.getValue(), 'ab1');
  osk.handleKey('text', 'X');
  same('text action inserts without DOM', osk.getValue(), 'ab1X');
  truthy('back closes without DOM', osk.handleKey('back') === true);
  truthy('back closed the keyboard', osk.isOpen() === false);
  same('getValue keeps the last text after close', osk.getValue(), 'ab1X');
  truthy('close after back returns false', osk.close() === false);
}

/* ---------------------------------------------------------------------------
 * 4. DOM-контроллер (jsdom)
 * ------------------------------------------------------------------------ */
function checkDom(osk, win) {
  var doc = win.document;
  var host = doc.createElement('div');
  var panel;
  var selected;
  var key;
  var entered = null;
  var cancelled = null;

  doc.body.appendChild(host);

  truthy('DOM: open returns true', osk.open({
    container: host,
    title: 'АДРЕС',
    placeholder: 'URL',
    value: '',
    onEnter: function (value) { entered = value; },
    onCancel: function (value) { cancelled = value; }
  }) === true);
  truthy('DOM: isOpen', osk.isOpen() === true);

  panel = host.querySelector('.osk');
  truthy('DOM: panel rendered', !!panel);
  same('DOM: title', panel.querySelector('.osk-title').textContent, 'АДРЕС');
  same('DOM: five rows', panel.querySelectorAll('.osk-row').length, 5);
  same('DOM: 14 buttons in row 0',
    panel.querySelectorAll('.osk-row')[0].querySelectorAll('.osk-key').length, 14);
  selected = panel.querySelectorAll('.osk-key.is-selected');
  same('DOM: exactly one selected key', selected.length, 1);
  same('DOM: initial selection is backtick', selected[0].textContent, '`');
  same('DOM: initial value', osk.getValue(), '');
  same('DOM: one caret', panel.querySelectorAll('.osk-caret').length, 1);
  truthy('DOM: placeholder rendered', !!panel.querySelector('.osk-placeholder'));

  key = findKeyAt(panel, 10, 4);
  truthy('DOM: disabled key exists', !!key && key.classList.contains('is-disabled'));
  key.click();
  same('DOM: disabled key does not edit', osk.getValue(), '');
  same('DOM: disabled key does not take selection',
    panel.querySelector('.osk-key.is-selected').textContent, '`');

  truthy('DOM: right action consumed', osk.handleKey('right') === true);
  same('DOM: right moves the highlight',
    panel.querySelector('.osk-key.is-selected').textContent, '1');
  same('DOM: still exactly one highlight',
    panel.querySelectorAll('.osk-key.is-selected').length, 1);
  truthy('DOM: numeric keyCode consumed', osk.handleKey(39) === true);
  same('DOM: numeric keyCode moves the highlight',
    panel.querySelector('.osk-key.is-selected').textContent, '2');
  osk.handleKey('ok');
  same('DOM: OK inserts the selected key', osk.getValue(), '2');
  truthy('DOM: value display follows the value',
    panel.querySelector('.osk-value').textContent.indexOf('2') === 0,
    panel.querySelector('.osk-value').textContent);

  truthy('DOM: text action consumed', osk.handleKey('text', '!') === true);
  same('DOM: text action inserts', osk.getValue(), '2!');
  same('DOM: display follows the text action',
    panel.querySelector('.osk-value').textContent, '2!');
  truthy('DOM: no placeholder while non-empty',
    !panel.querySelector('.osk-placeholder'));

  key = findKeyText(panel, 'й');
  truthy('DOM: letter key present', !!key);
  key.click();
  same('DOM: click inserts the letter', osk.getValue(), '2!й');
  same('DOM: click takes the selection',
    panel.querySelector('.osk-key.is-selected').textContent, 'й');

  key = findKeyText(panel, 'Clear');
  key.click();
  same('DOM: Clear empties the value', osk.getValue(), '');
  truthy('DOM: placeholder returns after Clear',
    !!panel.querySelector('.osk-placeholder'));

  key = findKeyText(panel, 'abc');
  truthy('DOM: mode key present', !!key);
  key.click();
  same('DOM: mode switch rebuilds the grid',
    panel.querySelectorAll('.osk-row')[1].querySelectorAll('.osk-key')[0].textContent, 'Й');
  key = findKeyText(panel, 'ABC');
  key.click();
  same('DOM: second mode switch reaches symb',
    panel.querySelectorAll('.osk-row')[1].querySelectorAll('.osk-key')[0].textContent, '/');
  key = findKeyText(panel, '123;)');
  key.click();
  same('DOM: mode cycles back to unshift',
    panel.querySelectorAll('.osk-row')[1].querySelectorAll('.osk-key')[0].textContent, 'й');

  key = findKeyText(panel, 'Rus');
  truthy('DOM: language key present', !!key);
  key.click();
  same('DOM: language switch rebuilds the grid',
    panel.querySelectorAll('.osk-row')[1].querySelectorAll('.osk-key')[0].textContent, 'q');
  key = findKeyText(panel, 'Eng');
  key.click();
  same('DOM: language cycles back',
    panel.querySelectorAll('.osk-row')[1].querySelectorAll('.osk-key')[0].textContent, 'й');

  truthy('DOM: close returns true', osk.close() === true);
  truthy('DOM: close removes the keyboard', !host.querySelector('.osk'));
  truthy('DOM: close after close returns false', osk.close() === false);

  /* maxLength в DOM-пути */
  osk.open({ container: host, maxLength: 2 });
  osk.handleKey('text', 'abc');
  same('DOM: maxLength truncates', osk.getValue(), 'ab');
  osk.handleKey('text', 'd');
  same('DOM: maxLength blocks further input', osk.getValue(), 'ab');
  osk.close();

  /* useDirectEdit=false: текст не принимается, навигация работает */
  osk.open({ container: host, useDirectEdit: false });
  truthy('DOM: text rejected when useDirectEdit is false',
    osk.handleKey('text', 'x') === false);
  same('DOM: value unchanged after rejected text', osk.getValue(), '');
  truthy('DOM: nav still works with useDirectEdit false',
    osk.handleKey('right') === true);
  osk.close();

  /* настраиваемые коды навигации */
  osk.open({ container: host, navKeys: { RIGHT: 4242 } });
  truthy('DOM: custom nav code consumed', osk.handleKey(4242) === true);
  panel = host.querySelector('.osk');
  same('DOM: custom nav code moves the highlight',
    panel.querySelector('.osk-key.is-selected').textContent, '1');
  truthy('DOM: default code is no longer mapped', osk.handleKey(39) === false);
  cancelled = null;
  osk.open({ container: host, value: 'bye', onCancel: function (value) { cancelled = value; } });
  truthy('DOM: back consumed', osk.handleKey('back') === true);
  same('DOM: back passes the text to onCancel', cancelled, 'bye');
  truthy('DOM: back closes the keyboard', osk.isOpen() === false);
  truthy('DOM: back removes the DOM', !host.querySelector('.osk'));
  same('DOM: getValue survives an explicit close', osk.getValue(), 'bye');

  /* Enter-клавиша */
  entered = null;
  osk.open({
    container: host,
    value: 'hi',
    onEnter: function (value) { entered = value; }
  });
  panel = host.querySelector('.osk');
  key = findKeyText(panel, 'Enter');
  truthy('DOM: Enter key present', !!key);
  key.click();
  same('DOM: Enter passes the text to onEnter', entered, 'hi');
  truthy('DOM: Enter closes the keyboard', osk.isOpen() === false);
  truthy('DOM: Enter removes the DOM', !host.querySelector('.osk'));
  same('DOM: getValue after Enter', osk.getValue(), 'hi');

  /* exit синонимен back */
  cancelled = null;
  osk.open({ container: host, value: 'x', onCancel: function (value) { cancelled = value; } });
  truthy('DOM: exit consumed', osk.handleKey('exit') === true);
  same('DOM: exit is cancel', cancelled, 'x');
  truthy('DOM: exit closed', osk.isOpen() === false);

  /* modal */
  osk.open({ type: 'modal', title: 'ССЫЛКА' });
  panel = doc.querySelector('.osk-modal');
  truthy('DOM: modal panel rendered', !!panel);
  truthy('DOM: modal backdrop rendered', !!doc.querySelector('.osk-backdrop'));
  same('DOM: modal lives on body', panel.parentNode, doc.body);
  osk.close();
  truthy('DOM: close removes the modal', !doc.querySelector('.osk-modal'));
  truthy('DOM: close removes the backdrop', !doc.querySelector('.osk-backdrop'));

  /* повторный open не плодит клавиатуры */
  osk.open({ container: host });
  osk.open({ container: host });
  same('DOM: reopen replaces the old panel', host.querySelectorAll('.osk').length, 1);
  osk.close();

  /* open без opts кладёт клавиатуру в body */
  osk.open({});
  truthy('DOM: default container is body', !!doc.querySelector('.osk'));
  osk.close();
  truthy('DOM: default keyboard removed', !doc.querySelector('.osk'));
}

/* ---------------------------------------------------------------------------
 * запуск набора
 * ------------------------------------------------------------------------ */
function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];
  var dom = null;

  try {
    var osk = loadOsk(source, {});
    checkApi(osk);
    if (!osk || typeof osk._createState !== 'function') {
      return summary();
    }
    checkLayouts(osk);
    checkState(osk);
    if (JSDOM) {
      dom = new JSDOM('<!DOCTYPE html><html><body></body></html>',
        { pretendToBeVisual: true });
      checkDom(loadOsk(source, dom.window), dom.window);
    }
  } catch (error) {
    var text = String(error && error.message ? error.message : error);
    check(false, 'suite runs without throwing', text);
  } finally {
    if (dom) {
      try { dom.window.close(); } catch (closeError) { /* уже закрыт */ }
    }
  }

  return summary();
}

function printSummary(result) {
  console.log('');
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', total: ' + result.checks);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * саботаж: каждая мутация — одна точечная правка исходника.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'ru unshift first letter is not й',
    search: '{ text: "й", value: "й", length: 1, color: "letter" }',
    replace: '{ text: "ц", value: "ц", length: 1, color: "letter" }'
  },
  {
    name: 'row width counts buttons instead of units',
    search: 'width += keyLength(row[index]);',
    replace: 'width += 1;'
  },
  {
    name: 'button lookup includes one extra unit',
    search: 'if (x >= at && x < at + length) {',
    replace: 'if (x >= at && x <= at + length) {'
  },
  {
    name: 'navigation stops skipping disabled keys',
    search: 'if (!found || found.disabled) { continue; }',
    replace: 'if (!found) { continue; }'
  },
  {
    name: 'navigation stops skipping a spanning button',
    search: 'if (start && found.x === start.x && found.y === start.y) { continue; }',
    replace: 'if (false) { continue; }'
  },
  {
    name: 'left wrap lands on the first unit',
    search: 'if (x < 0) { x = width - 1; }',
    replace: 'if (x < 0) { x = 0; }'
  },
  {
    name: 'insert lands after the cursor',
    search: 'text = text.slice(0, cursor) + ch + text.slice(cursor);',
    replace: 'text = text.slice(0, cursor + 1) + ch + text.slice(cursor + 1);'
  },
  {
    name: 'maxLength rejects only beyond the limit',
    search: 'if (maxLength > 0 && text.length >= maxLength) { break; }',
    replace: 'if (maxLength > 0 && text.length > maxLength) { break; }'
  },
  {
    name: 'backspace deletes the char right of the cursor',
    search: 'text = text.slice(0, cursor - 1) + text.slice(cursor);',
    replace: 'text = text.slice(0, cursor) + text.slice(cursor + 1);'
  },
  {
    name: 'backspace does not guard cursor zero',
    search: 'if (cursor <= 0) { return false; }',
    replace: 'if (cursor < 0) { return false; }'
  },
  {
    name: 'clear forgets to reset the cursor',
    search: "      text = '';\n      cursor = 0;\n      return true;",
    replace: "      text = '';\n      return true;"
  },
  {
    name: 'setCursor stops clamping to the text length',
    search: '    function setCursor(position) {\n      var next = toInt(position, 0);\n      if (next < 0) { next = 0; }\n      if (next > text.length) { next = text.length; }',
    replace: '    function setCursor(position) {\n      var next = toInt(position, 0);\n      if (next < 0) { next = 0; }\n      if (false) { next = text.length; }'
  },
  {
    name: 'Clear button action is misspelled',
    search: "if (value === '&&clear') {",
    replace: "if (value === '&&CLEAR') {"
  },
  {
    name: 'Enter button reports a plain change',
    search: "return { type: 'enter', value: text };",
    replace: "return { type: 'change', value: text };"
  },
  {
    name: 'Cancel button reports nothing',
    search: "return { type: 'cancel', value: text };",
    replace: "return { type: 'none', value: text };"
  },
  {
    name: 'mode switch always picks the first mode',
    search: 'next = index < 0 ? modes[0] : modes[(index + 1) % modes.length];',
    replace: 'next = modes[0];'
  },
  {
    name: 'language switch always picks the first layout',
    search: 'next = index < 0 ? languages[0] : languages[(index + 1) % languages.length];',
    replace: 'next = languages[0];'
  },
  {
    name: 'default mode is forced to symb',
    search: 'var mode = pickName(opts.defMode, modeKeys);',
    replace: "var mode = pickName('symb', modeKeys);"
  },
  {
    name: 'highlight is never applied',
    search: "if (element) { addClass(element, 'is-selected'); }",
    replace: "if (false) { addClass(element, 'is-selected'); }"
  },
  {
    name: 'old highlight is not cleared',
    search: "removeClass(instance.selectedEl, 'is-selected');",
    replace: "removeClass(instance.selectedEl, 'is-focused');"
  },
  {
    name: 'last grid row is not rendered',
    search: 'for (rowIndex = 0; rowIndex < rows.length; rowIndex++) {',
    replace: 'for (rowIndex = 0; rowIndex < rows.length - 1; rowIndex++) {'
  },
  {
    name: 'key clicks are never bound',
    search: 'bindKeyClick(instance, keyEl, at, rowIndex);',
    replace: 'if (false) { bindKeyClick(instance, keyEl, at, rowIndex); }'
  },
  {
    name: 'click does not move the selection',
    search: 'if (!instance.state.select(xPos, yPos)) { return; }',
    replace: 'if (false) { return; }'
  },
  {
    name: 'modal backdrop is not created',
    search: 'instance.container.appendChild(instance.backdrop);',
    replace: 'if (false) { instance.container.appendChild(instance.backdrop); }'
  },
  {
    name: 'title is not created',
    search: 'panel.appendChild(titleEl);',
    replace: 'if (false) { panel.appendChild(titleEl); }'
  },
  {
    name: 'close leaves the DOM behind',
    search: '    lastValue = active.state.getText();\n    destroyDom(active);',
    replace: '    lastValue = active.state.getText();'
  },
  {
    name: 'getValue forgets the last text after close',
    search: 'return active ? active.state.getText() : lastValue;',
    replace: "return active ? active.state.getText() : '';"
  },
  {
    name: 'numeric RIGHT key behaves like LEFT',
    search: "if (action === navKeys.RIGHT) { return 'right'; }",
    replace: "if (action === navKeys.RIGHT) { return 'left'; }"
  },
  {
    name: 'useDirectEdit is ignored',
    search: 'if (!instance.useDirectEdit) { return false; }',
    replace: 'if (false) { return false; }'
  },
  {
    name: 'custom nav key codes are ignored',
    search: 'result[name] = custom[key];',
    replace: 'result[name] = result[name];'
  },
  {
    name: 'display is not refreshed after direct text',
    search: '      if (instance.state.insertText(String(payload))) {\n        updateDisplay(instance);',
    replace: '      if (instance.state.insertText(String(payload))) {\n        if (false) { updateDisplay(instance); }'
  },
  {
    name: 'onEnter/onCancel callback is never invoked',
    search: "if (typeof callback === 'function') { callback(text); }",
    replace: "if (false) { callback(text); }"
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed +
    ' failed, ' + base.checks + ' checks');
  if (base.failed !== 0) {
    ok = false;
  }
  if (!JSDOM) {
    console.log('SELF-TEST: jsdom не найден — DOM-мутации не будут пойманы');
  }

  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var occurrences = source.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = source.replace(mutation.search, mutation.replace);
    var result;
    try {
      result = runSuite(mutated);
    } catch (error) {
      console.log('SABOTAGE PASS: ' + mutation.name +
        ' (suite throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (!caught) {
      ok = false;
    }
  }

  console.log('');
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* --- запуск --------------------------------------------------------------- */
var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(source);
  printSummary(result);
  if (!JSDOM) {
    console.log('jsdom не найден — DOM-проверки пропущены:');
    console.log('  npm install --prefix %TEMP%\\orbit-domtest jsdom');
    console.log('  node tests/osk.test.js ./js/osk.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  }
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
