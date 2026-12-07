/*
 * tests/dialog.test.js — проверка js/dialog.js: модель диалога без DOM
 * (навигация по кругу, индекс callback, порядок закрытия цепочки) и
 * DOM-контроллер на jsdom (разметка #dialog, классы фокуса/отметки).
 *
 * Запуск:  node tests/dialog.test.js ./js/dialog.js [путь-к-jsdom]
 * Саботаж: node tests/dialog.test.js ./js/dialog.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * jsdom ищется в аргументе, затем в NODE_PATH ('jsdom'), затем в
 * %TEMP%\orbit-domtest\node_modules\jsdom. Тесты в .ipk не попадают.
 * Тесты исполняются на node; js/dialog.js — strict ES5 для webOS 3.0.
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

var MODULE_PATH = path.resolve(POSITIONAL[0] || './js/dialog.js');
var JSDOM_PATH = POSITIONAL[1] || '';

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

/* ---------------------------------------------------------------------------
 * jsdom
 * ------------------------------------------------------------------------ */
function loadJsdom() {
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
  console.error('jsdom не найден. Поставьте его вне проекта:');
  console.error('  npm install --prefix %TEMP%\\orbit-domtest jsdom');
  console.error('  node tests/dialog.test.js ./js/dialog.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
}

var JSDOM = loadJsdom().JSDOM;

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
 * загрузка модуля
 * ------------------------------------------------------------------------ */
function loadHeadless(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitDialog;
}

function loadInWindow(source, win) {
  var sandbox = { window: win, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return win.OrbitDialog;
}

function classList(element) {
  var names = [];
  var index;
  if (!element || !element.className) { return names; }
  var parts = String(element.className).split(/\s+/);
  for (index = 0; index < parts.length; index++) {
    if (parts[index]) { names.push(parts[index]); }
  }
  return names;
}

function hasClass(element, name) {
  var names = classList(element);
  return names.indexOf(name) >= 0;
}

/* ---------------------------------------------------------------------------
 * 1. API
 * ------------------------------------------------------------------------ */
function checkApi(source) {
  var api = loadHeadless(source);
  truthy('API OrbitDialog exists', api);
  truthy('API open is a function', api && typeof api.open === 'function');
  truthy('API close is a function', api && typeof api.close === 'function');
  truthy('API isOpen is a function', api && typeof api.isOpen === 'function');
  truthy('API handleKey is a function', api && typeof api.handleKey === 'function');

  var names = [];
  var name;
  if (api) {
    for (name in api) {
      if (Object.prototype.hasOwnProperty.call(api, name)) { names.push(name); }
    }
  }
  names.sort();
  same('API exposes exactly open/close/isOpen/handleKey', names,
    ['close', 'handleKey', 'isOpen', 'open']);
  truthy('API starts closed', api && !api.isOpen());
  same('API handleKey when closed is not handled', api && api.handleKey('ok'), false);
  same('API close when closed returns false', api && api.close(), false);
}

/* ---------------------------------------------------------------------------
 * 2. модель без DOM
 * ------------------------------------------------------------------------ */
function checkModel(source) {
  var api;
  var got;
  var calls;
  var log;

  /* умолчания и индекс callback */
  api = loadHeadless(source);
  got = null;
  api.open({ title: 'T', callback: function (index) { got = index; } });
  truthy('model: open reports open', api.isOpen());
  api.handleKey('ok');
  same('model: alert defaults to one OK button at index 0', got, 0);
  truthy('model: OK closes a non-chained dialog', !api.isOpen());

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 2,
    callback: function (index) { got = index; } });
  api.handleKey('ok');
  same('model: initial focus index is honoured', got, 2);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 99,
    callback: function (index) { got = index; } });
  api.handleKey('ok');
  same('model: focus index clamps high', got, 2);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: -7,
    callback: function (index) { got = index; } });
  api.handleKey('ok');
  same('model: focus index clamps low', got, 0);

  /* навигация и заворот */
  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 0,
    callback: function (index) { got = index; } });
  api.handleKey('up');
  api.handleKey('ok');
  same('model: up from first wraps to last', got, 2);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 2,
    callback: function (index) { got = index; } });
  api.handleKey('down');
  api.handleKey('ok');
  same('model: down from last wraps to first', got, 0);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 0,
    callback: function (index) { got = index; } });
  api.handleKey('down');
  api.handleKey('ok');
  same('model: down moves one button', got, 1);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['only'],
    callback: function (index) { got = index; } });
  api.handleKey('up');
  api.handleKey('down');
  api.handleKey('ok');
  same('model: single button stays focused', got, 0);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 1,
    callback: function (index) { got = index; } });
  same('model: left is consumed', api.handleKey('left'), true);
  same('model: right is consumed', api.handleKey('right'), true);
  api.handleKey('ok');
  same('model: left/right do not move focus', got, 1);

  api = loadHeadless(source);
  api.open({ buttons: ['a', 'b'] });
  same('model: unknown action is not handled', api.handleKey('play'), false);
  truthy('model: unknown action leaves dialog open', api.isOpen());
  api.close();

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 0,
    callback: function (index) { got = index; } });
  api.handleKey('down');
  api.handleKey('down');
  api.handleKey('ok');
  same('model: callback gets the focused index', got, 2);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: ['a', 'b', 'c'], focused: 0, checked: 2,
    callback: function (index) { got = index; } });
  api.handleKey('ok');
  same('model: checked index does not move focus', got, 0);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: [], callback: function (index) { got = index; } });
  api.handleKey('ok');
  same('model: empty button array defaults to OK', got, 0);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: 'nope', callback: function (index) { got = index; } });
  api.handleKey('ok');
  same('model: non-array buttons default to OK', got, 0);

  api = loadHeadless(source);
  got = null;
  api.open({ buttons: [{ label: 'One' }, 'Two'], callback: function (index) { got = index; } });
  api.handleKey('down');
  api.handleKey('ok');
  same('model: object buttons expose labels', got, 1);

  /* закрытие */
  api = loadHeadless(source);
  calls = [];
  api.open({ buttons: ['a'],
    callback: function (index) { calls.push('cb' + index); },
    onClose: function () { calls.push('close'); } });
  same('model: close returns true while open', api.close(), true);
  same('model: close fires onClose once', calls.join(','), 'close');
  same('model: close does not fire callback', calls.indexOf('cb0'), -1);
  same('model: second close returns false', api.close(), false);
  same('model: second close does not refire onClose', calls.join(','), 'close');

  api = loadHeadless(source);
  calls = [];
  api.open({ buttons: ['a'],
    callback: function (index) { calls.push('cb' + index); },
    onClose: function () { calls.push('close'); } });
  same('model: back is handled', api.handleKey('back'), true);
  same('model: back fires onClose', calls.join(','), 'close');
  truthy('model: back closes the dialog', !api.isOpen());

  /* порядок callback -> onClose */
  api = loadHeadless(source);
  log = [];
  api.open({ buttons: ['a', 'b'], focused: 1,
    callback: function (index) { log.push('cb' + index); },
    onClose: function () { log.push('close'); } });
  api.handleKey('ok');
  same('model: callback runs before onClose', log.join(','), 'cb1,close');

  /* chained: без следующего диалога */
  api = loadHeadless(source);
  log = [];
  api.open({ buttons: ['go'], chained: true,
    callback: function (index) { log.push('cb' + index); },
    onClose: function () { log.push('close'); } });
  api.handleKey('ok');
  truthy('model: chained OK keeps the dialog open', api.isOpen());
  same('model: chained fires callback then onClose', log.join(','), 'cb0,close');
  api.handleKey('ok');
  same('model: chained onClose fires only once', log.join(','), 'cb0,close,cb0');
  same('model: chained BACK closes', api.handleKey('back'), true);
  truthy('model: chained BACK leaves it closed', !api.isOpen());
  same('model: chained BACK does not refire onClose', log.join(','), 'cb0,close,cb0');

  /* chained: callback открывает следующий диалог */
  api = loadHeadless(source);
  log = [];
  api.open({ title: 'A', chained: true,
    callback: function () {
      log.push('A.cb');
      api.open({ title: 'B', buttons: ['B1', 'B2'],
        callback: function (index) { log.push('B.cb' + index); },
        onClose: function () { log.push('B.close'); } });
      log.push('B.open');
    },
    onClose: function () { log.push('A.close'); } });
  api.handleKey('ok');
  same('model: chained replacement order is callback, old close, new open',
    log.join(','), 'A.cb,A.close,B.open');
  truthy('model: chained next dialog is open', api.isOpen());
  api.handleKey('down');
  api.handleKey('ok');
  same('model: chained next callback index', log.join(','),
    'A.cb,A.close,B.open,B.cb1,B.close');
  truthy('model: chained next dialog closes', !api.isOpen());

  /* замена диалога */
  api = loadHeadless(source);
  log = [];
  api.open({ title: 'A', onClose: function () { log.push('A.close'); } });
  api.open({ title: 'B' });
  same('model: opening a replacement closes the previous', log.join(','), 'A.close');
  truthy('model: replacement is open', api.isOpen());
  api.close();

  /* позиционные аргументы и объект инициализации */
  api = loadHeadless(source);
  got = null;
  api.open('Title', 'Sub', ['Yes', 'No'], function (index) { got = index; }, 1, 1);
  api.handleKey('ok');
  same('model: positional checked/focused arguments', got, 1);

  api = loadHeadless(source);
  got = null;
  api.open('Title', 'Sub', ['Yes', 'No'], function (index) { got = index; },
    { focused: 1 });
  api.handleKey('ok');
  same('model: init object overrides positional arguments', got, 1);

  api = loadHeadless(source);
  got = null;
  api.open('Title', 'Sub', ['Yes', 'No'], function (index) { got = index; },
    { checkmarks: false, chained: false });
  api.handleKey('ok');
  same('model: object merge keeps callback', got, 0);
}

/* ---------------------------------------------------------------------------
 * 3. DOM (jsdom)
 * ------------------------------------------------------------------------ */
function checkDom(source) {
  var dom = new JSDOM('<!doctype html><html><body><div id="stage"></div></body></html>');
  var win = dom.window;
  var document = win.document;
  var api = loadInWindow(source, win);
  var root;
  var buttons;
  var picked;
  var backCalls;

  truthy('dom: no #dialog before open', !document.getElementById('dialog'));

  picked = null;
  api.open({ title: 'Заголовок', subtext: 'Подтекст', buttons: ['Да', 'Нет'],
    checked: 1, callback: function (index) { picked = index; } });

  root = document.getElementById('dialog');
  truthy('dom: #dialog created', !!root);
  same('dom: root mounted on #stage', root && root.parentNode && root.parentNode.id, 'stage');
  same('dom: root id', root && root.id, 'dialog');
  truthy('dom: root shown', hasClass(root, 'show'));
  same('dom: title text', root.querySelector('.dialogTitle').textContent, 'Заголовок');
  same('dom: subtext text', root.querySelector('.dialogText').textContent, 'Подтекст');
  same('dom: aria-modal', root.getAttribute('aria-modal'), 'true');
  same('dom: aria-hidden while open', root.getAttribute('aria-hidden'), 'false');

  buttons = root.querySelectorAll('.dialogButton');
  same('dom: button count', buttons.length, 2);
  same('dom: button labels', [
    buttons[0].querySelector('.dialogLabel').textContent,
    buttons[1].querySelector('.dialogLabel').textContent
  ], ['Да', 'Нет']);
  truthy('dom: first button focused', hasClass(buttons[0], 'is-focused'));
  truthy('dom: initial checked index marked', hasClass(buttons[1], 'is-checked'));
  truthy('dom: other button not marked checked', !hasClass(buttons[0], 'is-checked'));
  same('dom: checkmarks drawn by default', root.querySelectorAll('.checkmark').length, 2);

  api.handleKey('down');
  truthy('dom: down moves the focus class',
    hasClass(buttons[1], 'is-focused') && !hasClass(buttons[0], 'is-focused'));
  api.handleKey('up');
  truthy('dom: up returns focus to the first button', hasClass(buttons[0], 'is-focused'));
  api.handleKey('up');
  truthy('dom: focus wraps to the last button', hasClass(buttons[1], 'is-focused'));

  api.handleKey('ok');
  same('dom: OK callback gets focused index', picked, 1);
  truthy('dom: OK hides the root', hasClass(root, 'hide') && !hasClass(root, 'show'));
  same('dom: buttons cleared on close', root.querySelectorAll('.dialogButton').length, 0);
  same('dom: aria-hidden on close', root.getAttribute('aria-hidden'), 'true');

  api.open({ title: 'B', buttons: ['OK'] });
  truthy('dom: root element is reused', document.getElementById('dialog') === root);
  same('dom: only one #dialog exists', document.querySelectorAll('#dialog').length, 1);
  truthy('dom: reopened root is shown', hasClass(root, 'show'));
  same('dom: default label on a single button',
    root.querySelector('.dialogLabel').textContent, 'OK');
  truthy('dom: default checked marks the first button',
    hasClass(root.querySelectorAll('.dialogButton')[0], 'is-checked'));
  truthy('dom: default focus marks the first button',
    hasClass(root.querySelectorAll('.dialogButton')[0], 'is-focused'));

  api.open({ buttons: ['A', 'B'], checkmarks: false });
  same('dom: checkmarks can be disabled', root.querySelectorAll('.checkmark').length, 0);

  api.open({ buttons: ['A'], className: 'danger' });
  truthy('dom: custom class applied to root', hasClass(root, 'danger'));
  api.open({ buttons: ['A'] });
  truthy('dom: custom class removed by the next open', !hasClass(root, 'danger'));

  api.open({ title: '<b>x</b>', subtext: '<i>y</i>', buttons: ['<u>z</u>'] });
  same('dom: title is text, not markup', root.querySelector('.dialogTitle').textContent, '<b>x</b>');
  same('dom: title has no element children', root.querySelector('.dialogTitle').childElementCount, 0);
  same('dom: button label is text, not markup', root.querySelector('.dialogLabel').textContent, '<u>z</u>');
  same('dom: no injected <b> element', root.querySelector('.dialogTitle b'), null);

  api.open({ buttons: ['a', 'b', 'c'], checked: 99 });
  buttons = root.querySelectorAll('.dialogButton');
  truthy('dom: checked index clamps to the last button',
    hasClass(buttons[2], 'is-checked') && !hasClass(buttons[0], 'is-checked'));
  truthy('dom: focus starts at the first button when unspecified',
    hasClass(buttons[0], 'is-focused'));

  api.open({ buttons: ['a', 'b', 'c'], focused: 1,
    callback: function (index) { picked = index; } });
  buttons = root.querySelectorAll('.dialogButton');
  truthy('dom: requested focus index is marked', hasClass(buttons[1], 'is-focused'));
  picked = null;
  api.handleKey('ok');
  same('dom: DOM dialog callback index', picked, 1);
  truthy('dom: DOM dialog closed after OK', !api.isOpen());

  backCalls = 0;
  api.open({ title: 'Back', buttons: ['a'],
    callback: function () { backCalls = backCalls + 1; } });
  api.handleKey('back');
  same('dom: BACK skips the callback', backCalls, 0);
  truthy('dom: BACK hides the root', hasClass(root, 'hide'));

  win.close();

  /* без #stage диалог монтируется в body */
  var dom2 = new JSDOM('<!doctype html><html><body></body></html>');
  var api2 = loadInWindow(source, dom2.window);
  api2.open({ title: 'No stage', buttons: ['OK'] });
  var root2 = dom2.window.document.getElementById('dialog');
  truthy('dom: mounts in body when #stage is absent',
    root2 && root2.parentNode === dom2.window.document.body);
  api2.close();
  dom2.window.close();
}

/* ---------------------------------------------------------------------------
 * набор
 * ------------------------------------------------------------------------ */
function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];
  checkApi(source);
  checkModel(source);
  checkDom(source);
  return summary();
}

function printSummary(result) {
  console.log('');
  console.log('checks: ' + result.checks + ', passed: ' + result.passed +
    ', failed: ' + result.failed);
  if (result.failed) {
    var index;
    for (index = 0; index < result.failures.length; index++) {
      console.log('  FAILED: ' + result.failures[index]);
    }
  }
}

/* ---------------------------------------------------------------------------
 * саботаж: каждая мутация обязана уронить хотя бы одну проверку
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'focus navigation does not wrap',
    search: '    var next = (model.focused + delta) % count;\n' +
      '    if (next < 0) { next += count; }\n' +
      '    model.focused = next;',
    replace: '    var next = model.focused + delta;\n' +
      '    if (next < 0) { next = 0; }\n' +
      '    if (next > count - 1) { next = count - 1; }\n' +
      '    model.focused = next;'
  },
  {
    name: 'callback always receives index 0',
    search: '    var chosen = model.focused;',
    replace: '    var chosen = 0;'
  },
  {
    name: 'chained dialog closes after OK',
    search: '    if (model.chained && current === model) {',
    replace: '    if (false) {'
  },
  {
    name: 'chained dialog never fires onClose',
    search: '      fireOnClose(model);\n      return;',
    replace: '      return;'
  },
  {
    name: 'closing leaves the root visible',
    search: "    dom.root.className = 'hide';",
    replace: "    dom.root.className = 'show';"
  },
  {
    name: 'checkmarks ignore the option',
    search: '      if (model.checkmarks) {',
    replace: '      if (true) {'
  },
  {
    name: 'focus class is never applied',
    search: "      addClass(view.buttonEls[model.focused], 'is-focused');",
    replace: "      addClass(view.buttonEls[model.focused], 'is-focus');"
  },
  {
    name: 'title is written as HTML',
    search: '    view.title.textContent = model.title;',
    replace: '    view.title.innerHTML = model.title;'
  },
  {
    name: 'root is never mounted on #stage',
    search: "    var host = document.getElementById('stage') || document.body ||",
    replace: '    var host = document.body ||'
  },
  {
    name: 'BACK is not handled',
    search: "    if (name === 'back' || name === 'close' || name === 'escape') {",
    replace: '    if (false) {'
  },
  {
    name: 'left/right are not consumed',
    search: "    if (name === 'left' || name === 'right') {\n      return true;\n    }",
    replace: "    if (name === 'left' || name === 'right') {\n      return false;\n    }"
  },
  {
    name: 'empty buttons get no OK default',
    search: "    if (!buttons.length) { buttons.push(DEFAULT_LABEL); }",
    replace: '    if (!buttons.length) { /* no default */ }'
  },
  {
    name: 'checked index is not clamped',
    search: '      checked: clampIndex(config.checked, count),',
    replace: '      checked: config.checked || 0,'
  },
  {
    name: 'isOpen always true',
    search: '    return !!(current && current.open && !current.closed);',
    replace: '    return true;'
  },
  {
    name: 'handleKey reports handled while closed',
    search: '  function handleKey(action) {\n    if (!current) { return false; }',
    replace: '  function handleKey(action) {\n    if (!current) { return true; }'
  },
  {
    name: 'callback is never invoked',
    search: '    if (model.callback) { model.callback(chosen); }',
    replace: '    if (model.callback) { /* dropped */ }'
  },
  {
    name: 'previous dialog is not closed on replacement',
    search: '      fireOnClose(previous);',
    replace: '      /* leaked */'
  },
  {
    name: 'checked class follows focus instead of checked',
    search: '      if (index === model.checked) {',
    replace: '      if (index === model.focused) {'
  },
  {
    name: 'navigation does not refresh the DOM focus',
    search: '    if (dom) { applyFocus(model, dom); }',
    replace: '    if (false) { applyFocus(model, dom); }'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.checks + ' checks');
  if (base.failed !== 0) {
    ok = false;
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
      console.log('SABOTAGE PASS: ' + mutation.name + ' (suite throws: ' + error.message + ')');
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
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
