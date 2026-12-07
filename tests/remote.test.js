/*
 * tests/remote.test.js — проверка js/remote.js на фейковом document.
 * Запуск:  node tests/remote.test.js ./js/remote.js
 * Саботаж: node tests/remote.test.js ./js/remote.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Покрыто: карта PLAY/PAUSE/PLAY_PAUSE, preventDefault только при
 * зарегистрированном обработчике, «мёртвые» mapped-клавиши (жёлтая,
 * цифры) не гасятся, guard поля ввода, fallback keyCode -> which.
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/remote.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);
var VERBOSE = !SELF_TEST;

var checks = 0;
var passed = 0;
var failed = 0;
var failures = [];

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) { console.log('PASS ' + pad(checks) + ' ' + label); }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) { console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : '')); }
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function truthy(label, value) {
  return check(!!value, label, 'got ' + JSON.stringify(value));
}

/* ---------------------------------------------------------------
   Фейковый document: запоминает слушателя keydown.
   --------------------------------------------------------------- */

function makeEnv(source) {
  var listeners = [];
  var doc = {
    addEventListener: function (type, fn) {
      listeners.push({ type: type, fn: fn });
    }
  };
  var win = {};
  vm.runInNewContext(source, { window: win, document: doc }, { filename: MODULE_PATH });
  return { win: win, remote: win.OrbitRemote, listeners: listeners };
}

/* Нажатие клавиши: возвращает событие с флагом wasPrevented. */
function press(env, code, tag) {
  var prevented = false;
  var ev = {
    keyCode: code,
    which: code,
    target: tag ? { tagName: tag } : null,
    returnValue: true,
    preventDefault: function () { prevented = true; }
  };
  env.listener(ev);
  ev.wasPrevented = prevented;
  return ev;
}

function handlerLog() {
  var log = { calls: [] };
  log.fn = function (name) {
    return function () { log.calls.push(name); };
  };
  return log;
}

function allHandlers(log) {
  return {
    left: log.fn('left'), up: log.fn('up'), right: log.fn('right'),
    down: log.fn('down'), ok: log.fn('ok'), back: log.fn('back'),
    play: log.fn('play'), pause: log.fn('pause'),
    togglePlay: log.fn('togglePlay'), channelUp: log.fn('channelUp'),
    channelDown: log.fn('channelDown'), red: log.fn('red'),
    green: log.fn('green'), yellow: log.fn('yellow'), blue: log.fn('blue'),
    info: log.fn('info'), mute: log.fn('mute'),
    num0: log.fn('num0'), num9: log.fn('num9')
  };
}

/* ---------------------------------------------------------------
   Проверки
   --------------------------------------------------------------- */

function testBind(source) {
  var e = makeEnv(source);
  truthy('OrbitRemote загружен', e.remote && typeof e.remote.bind === 'function');
  var log = handlerLog();
  var returned = e.remote.bind(allHandlers(log));
  same('bind регистрирует один слушатель', e.listeners.length, 1);
  same('слушатель — keydown', e.listeners[0].type, 'keydown');
  truthy('bind возвращает слушатель', typeof returned === 'function');
  same('bind не зовёт обработчики сам', log.calls.length, 0);
}

function testMap(source) {
  var e = makeEnv(source);
  same('415 (PLAY) -> play', e.remote.MAP[415], 'play');
  same('19 (PAUSE) -> pause', e.remote.MAP[19], 'pause');
  same('179 (PLAY_PAUSE) -> togglePlay', e.remote.MAP[179], 'togglePlay');
  same('32 (пробел) -> togglePlay', e.remote.MAP[32], 'togglePlay');
  same('461 (BACK) -> back', e.remote.MAP[461], 'back');
  same('13 (OK) -> ok', e.remote.MAP[13], 'ok');
}

function testTransportKeys(source) {
  var e = makeEnv(source);
  var log = handlerLog();
  e.remote.bind(allHandlers(log));
  e.listener = e.listeners[0].fn;

  var ev = press(e, 415);
  same('PLAY зовёт play', log.calls[log.calls.length - 1], 'play');
  same('PLAY гасит системное действие', ev.wasPrevented, true);
  same('PLAY не подменяется togglePlay', log.calls.length, 1);

  ev = press(e, 19);
  same('PAUSE зовёт pause', log.calls[log.calls.length - 1], 'pause');
  same('PAUSE гасит системное действие', ev.wasPrevented, true);

  ev = press(e, 179);
  same('179 зовёт togglePlay', log.calls[log.calls.length - 1], 'togglePlay');
  same('179 гасит системное действие', ev.wasPrevented, true);

  press(e, 32);
  same('пробел зовёт togglePlay', log.calls[log.calls.length - 1], 'togglePlay');
}

function testMappedWithoutHandler(source) {
  var e = makeEnv(source);
  var log = handlerLog();
  e.remote.bind({ red: log.fn('red') });
  e.listener = e.listeners[0].fn;

  var ev = press(e, 405); /* yellow — mapped, но обработчика нет */
  same('жёлтая без обработчика не гасится', ev.wasPrevented, false);
  same('жёлтая без обработчика не меняет returnValue', ev.returnValue, true);
  same('жёлтая без обработчика ничего не зовёт', log.calls.length, 0);

  ev = press(e, 48); /* num0 — mapped, обработчика нет */
  same('цифра без обработчика не гасится', ev.wasPrevented, false);
  same('цифра без обработчика не меняет returnValue', ev.returnValue, true);

  ev = press(e, 403); /* red — обработчик есть */
  same('зарегистрированная клавиша гасится', ev.wasPrevented, true);
  same('зарегистрированная клавиша зовёт обработчик', log.calls.length, 1);
}

function testNonFunctionHandler(source) {
  var e = makeEnv(source);
  e.remote.bind({ ok: 'not a function' });
  e.listener = e.listeners[0].fn;
  var ev = press(e, 13);
  same('не-функция в handlers не гасит клавишу', ev.wasPrevented, false);
}

function testUnmappedKey(source) {
  var e = makeEnv(source);
  var log = handlerLog();
  e.remote.bind(allHandlers(log));
  e.listener = e.listeners[0].fn;
  var ev = press(e, 999);
  same('неизвестный код игнорируется', log.calls.length, 0);
  same('неизвестный код не гасится', ev.wasPrevented, false);
}

function testInputGuard(source) {
  var e = makeEnv(source);
  var log = handlerLog();
  e.remote.bind(allHandlers(log));
  e.listener = e.listeners[0].fn;

  var codes = [8, 37, 39, 32, 40, 48, 57];
  var index;
  var ev;
  for (index = 0; index < codes.length; index++) {
    ev = press(e, codes[index], 'INPUT');
    same('INPUT: код ' + codes[index] + ' не гасится', ev.wasPrevented, false);
  }
  same('INPUT: редактору не мешаем', log.calls.length, 0);

  ev = press(e, 40, 'TEXTAREA');
  same('TEXTAREA: DOWN не гасится', ev.wasPrevented, false);

  ev = press(e, 13, 'INPUT');
  same('INPUT: OK уходит приложению', ev.wasPrevented, true);
  same('INPUT: OK зовёт обработчик', log.calls[log.calls.length - 1], 'ok');

  ev = press(e, 461, 'INPUT');
  same('INPUT: BACK уходит приложению', ev.wasPrevented, true);
}

function testWhichFallback(source) {
  var e = makeEnv(source);
  var log = handlerLog();
  e.remote.bind(allHandlers(log));
  e.listener = e.listeners[0].fn;

  var ev = {
    keyCode: 0,
    which: 13,
    target: null,
    returnValue: true,
    preventDefault: function () { this.prevented = true; }
  };
  e.listener(ev);
  same('keyCode=0 -> берётся which', log.calls[log.calls.length - 1], 'ok');
}

function testNoPreventDefaultMethod(source) {
  var e = makeEnv(source);
  var log = handlerLog();
  e.remote.bind(allHandlers(log));
  e.listener = e.listeners[0].fn;

  var threw = null;
  try {
    e.listener({ keyCode: 13, which: 13, target: null });
  } catch (err) {
    threw = err;
  }
  same('событие без preventDefault не бросает', threw, null);
}

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];
  testBind(source);
  testMap(source);
  testTransportKeys(source);
  testMappedWithoutHandler(source);
  testNonFunctionHandler(source);
  testUnmappedKey(source);
  testInputGuard(source);
  testWhichFallback(source);
  testNoPreventDefaultMethod(source);
  return { checks: checks, passed: passed, failed: failed, failures: failures };
}

function printSummary(result) {
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', checks: ' + result.checks);
}

/* ---------------------------------------------------------------
   Саботаж: каждая мутация обязана уронить хотя бы одну проверку.
   --------------------------------------------------------------- */

var MUTATIONS = [
  {
    name: 'PLAY снова свёрнут в togglePlay',
    search: "    415: 'play',",
    replace: "    415: 'togglePlay',"
  },
  {
    name: 'PAUSE снова свёрнут в togglePlay',
    search: "    19: 'pause',",
    replace: "    19: 'togglePlay',"
  },
  {
    name: '179 перестал быть togglePlay',
    search: "    179: 'togglePlay',",
    replace: "    179: 'play',"
  },
  {
    name: 'preventDefault снова до поиска обработчика',
    search: "        if (typeof fn !== 'function') { return; }",
    replace: '        if (false) { return; }'
  },
  {
    name: 'preventDefault не вызывается',
    search: '        if (e.preventDefault) { e.preventDefault(); }',
    replace: '        if (false) { e.preventDefault(); }'
  },
  {
    name: 'guard поля ввода пропускает стрелку влево',
    search: '          if (code === 8 || code === 37 || code === 39 || code === 32 ||',
    replace: '          if (code === 8 ||'
  },
  {
    name: 'потерян fallback keyCode -> which',
    search: '        var code = e.keyCode || e.which;',
    replace: '        var code = e.keyCode;'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed +
    ' failed, ' + base.checks + ' checks');
  if (base.failed !== 0) { ok = false; }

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
        ' (module throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (!caught) { ok = false; }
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
