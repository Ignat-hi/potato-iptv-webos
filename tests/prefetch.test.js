/*
 * tests/prefetch.test.js — js/prefetch.js без jsdom.
 *
 * Запуск:  node tests/prefetch.test.js ./js/prefetch.js
 * Саботаж: node tests/prefetch.test.js ./js/prefetch.js --self-test
 *          (каждый мутант обязан уронить хотя бы одну проверку)
 *
 * Окружение поддельное: window.XMLHttpRequest — синхронный фейк,
 * который сам «открывает» и «завершает» запросы из теста. Сети нет.
 *
 * Покрыто: форма API, жёсткий предел 4 одновременных XHR (и зажим
 * maxParallel), дедупликация URL, FIFO-кэш с байтовым потолком,
 * take() с отменой активного/ожидающего URL, освобождение слота на
 * error/timeout/abort, clear(), отсутствие XMLHttpRequest, ES5.
 *
 * ES5-синтаксис проверяется на исходнике модуля; сам тест — node.
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_ARG = './js/prefetch.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_ARG = ARGS[argIndex];
    break;
  }
}
var MODULE_PATH = path.resolve(MODULE_ARG);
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
   Поддельный XMLHttpRequest
   --------------------------------------------------------------- */

function makeEnv(source, options) {
  var opts = options || {};
  var log = { xhrs: [], aborted: 0 };

  function FakeXhr() {
    this.method = '';
    this.url = '';
    this.async = false;
    this.responseType = '';
    this.timeout = 0;
    this.status = 0;
    this.response = null;
    this.sent = false;
    this.done = false;
    this.aborted = false;
    this.onload = null;
    this.onerror = null;
    this.ontimeout = null;
    this.onabort = null;
    this.index = log.xhrs.length;
    log.xhrs.push(this);
  }

  FakeXhr.prototype.open = function (method, url, async) {
    this.method = method;
    this.url = url;
    this.async = async;
  };
  FakeXhr.prototype.send = function () { this.sent = true; };
  FakeXhr.prototype.abort = function () {
    if (this.done) { return; }
    this.done = true;
    this.aborted = true;
    log.aborted++;
    if (typeof this.onabort === 'function') { this.onabort(); }
  };
  FakeXhr.prototype.respond = function (size, status) {
    if (this.done) { return; }
    this.status = (typeof status === 'number') ? status : 200;
    this.response = new ArrayBuffer(size);
    this.done = true;
    if (typeof this.onload === 'function') { this.onload(); }
  };
  FakeXhr.prototype.fail = function (status) {
    if (this.done) { return; }
    this.status = (typeof status === 'number') ? status : 500;
    this.response = null;
    this.done = true;
    if (typeof this.onerror === 'function') { this.onerror(); }
  };
  FakeXhr.prototype.timeoutNow = function () {
    if (this.done) { return; }
    this.done = true;
    if (typeof this.ontimeout === 'function') { this.ontimeout(); }
  };

  var win = {
    console: { log: function () {} },
    ORBIT_DEBUG: false
  };
  if (opts.withXhr !== false) { win.XMLHttpRequest = FakeXhr; }

  vm.runInNewContext(source, { window: win }, { filename: MODULE_PATH });

  return { win: win, api: win.OrbitPrefetch, log: log };
}

function firstLiveXhr(log) {
  var i;
  for (i = 0; i < log.xhrs.length; i++) {
    if (!log.xhrs[i].done && log.xhrs[i].sent) { return log.xhrs[i]; }
  }
  return null;
}

function drain(controller, log, limit, size) {
  var chunk = (typeof size === 'number') ? size : 10;
  var guard = 0;
  while (controller.stats().queued > 0 || controller.stats().active > 0) {
    guard++;
    if (guard > (limit || 100)) { break; }
    var xhr = firstLiveXhr(log);
    if (!xhr) { break; }
    xhr.respond(chunk);
  }
  return guard;
}

/* ---------------------------------------------------------------
   Проверки
   --------------------------------------------------------------- */

function testShape(source) {
  var env = makeEnv(source);
  var api = env.api;
  truthy('OrbitPrefetch загружен', api && typeof api === 'object');
  same('версия', api.version, '1.0');
  same('create — функция', typeof api.create, 'function');
  same('предел соединений — 4', api.maxParallel, 4);
  var c = api.create();
  same('add — функция', typeof c.add, 'function');
  same('take — функция', typeof c.take, 'function');
  same('stats — функция', typeof c.stats, 'function');
  same('clear — функция', typeof c.clear, 'function');
  same('hold — функция', typeof c.hold, 'function');
  same('release — функция', typeof c.release, 'function');
  same('пустая статистика', c.stats(), { queued: 0, active: 0, done: 0, bytes: 0 });
  same('take пустого кэша', c.take('u1'), null);
  same('add без аргумента', c.add(null), 0);
}

function testFourConnections(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 4, cacheBytes: 1000000, maxQueue: 64 });
  var urls = [];
  var i;
  for (i = 1; i <= 10; i++) { urls.push('u' + i); }

  same('add принял 10 URL', c.add(urls), 10);
  same('одновременно ровно 4', c.stats().active, 4);
  same('в очереди 6', c.stats().queued, 6);
  same('создано ровно 4 XHR', env.log.xhrs.length, 4);
  same('open: GET', env.log.xhrs[0].method, 'GET');
  same('open: async', env.log.xhrs[0].async, true);
  same('responseType: arraybuffer', env.log.xhrs[0].responseType, 'arraybuffer');
  same('timeout выставлен', env.log.xhrs[0].timeout, 20000);

  env.log.xhrs[0].respond(100);
  same('после завершения active снова 4', c.stats().active, 4);
  same('после завершения queued 5', c.stats().queued, 5);
  same('создан пятый XHR', env.log.xhrs.length, 5);
  same('done 1', c.stats().done, 1);
  same('bytes 100', c.stats().bytes, 100);

  var guard = drain(c, env.log, 100, 100);
  same('очередь дренирована без дедлока', guard < 100, true);
  same('все 10 завершены', c.stats().done, 10);
  same('active 0', c.stats().active, 0);
  same('queued 0', c.stats().queued, 0);
  same('bytes 1000', c.stats().bytes, 1000);

  var clampEnv = makeEnv(source);
  var clamped = clampEnv.api.create({ maxParallel: 8 });
  clamped.add(['a', 'b', 'c', 'd', 'e', 'f']);
  same('maxParallel=8 зажат до 4', clamped.stats().active, 4);
  same('зажим: создано 4 XHR', clampEnv.log.xhrs.length, 4);
}

function testDedupe(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 4, cacheBytes: 1000000 });

  same('повторы в одном add схлопнуты', c.add(['u1', 'u1', 'u2']), 2);
  same('два XHR', env.log.xhrs.length, 2);
  same('повторный add активного URL', c.add('u1'), 0);
  same('дубль не создал XHR', env.log.xhrs.length, 2);

  env.log.xhrs[0].respond(20);
  same('add уже скачанного URL', c.add('u1'), 0);
  truthy('take отдал буфер', c.take('u1') !== null);
  same('add после take не перекачивает', c.add('u1'), 0);
  same('XHR по-прежнему 2', env.log.xhrs.length, 2);
}

function testCacheBound(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 1, cacheBytes: 100 });

  c.add(['a', 'b', 'c']);
  same('a качается', env.log.xhrs.length, 1);
  env.log.xhrs[0].respond(60);
  same('a в кэше: 60 байт', c.stats().bytes, 60);
  env.log.xhrs[1].respond(60);
  same('b вытеснил a: всё ещё 60 байт', c.stats().bytes, 60);
  env.log.xhrs[2].respond(60);
  same('c вытеснил b: 60 байт', c.stats().bytes, 60);
  same('потолок кэша соблюдён', c.stats().bytes <= 100, true);

  same('a вытеснен', c.take('a'), null);
  same('b вытеснен', c.take('b'), null);
  truthy('c остался', c.take('c') !== null);
  same('take обнулил bytes', c.stats().bytes, 0);
  same('повторный take', c.take('c'), null);

  var bigEnv = makeEnv(source);
  var big = bigEnv.api.create({ maxParallel: 1, cacheBytes: 100 });
  big.add('huge');
  bigEnv.log.xhrs[0].respond(150);
  same('сегмент больше кэша не кэшируется', big.stats().bytes, 0);
  same('сегмент больше кэша не отдаётся', big.take('huge'), null);
  same('но скачивание учтено', big.stats().done, 1);
}

function testTakeCancels(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 4, cacheBytes: 1000000 });
  var urls = ['a', 'b', 'c', 'd', 'e', 'f'];
  c.add(urls);
  same('старт: 4 активных, 2 в очереди', c.stats(), { queued: 2, active: 4, done: 0, bytes: 0 });

  same('take ожидающего URL -> null', c.take('e'), null);
  same('ожидающий убран из очереди', c.stats().queued, 1);
  same('take не создал новый XHR', env.log.xhrs.length, 4);

  same('take активного URL -> null', c.take('a'), null);
  same('активный XHR отменён', env.log.xhrs[0].aborted, true);
  same('слот занят следующим', c.stats().active, 4);
  same('f стартовал вместо e', c.stats().queued, 0);
  same('создан пятый XHR', env.log.xhrs.length, 5);
  same('отмена не считается done', c.stats().done, 0);
}

function testFailures(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 1, cacheBytes: 1000000 });
  c.add(['a', 'b', 'c']);

  env.log.xhrs[0].fail(500);
  same('ошибка освободила слот', c.stats().active, 1);
  same('b стартовал', env.log.xhrs.length, 2);
  same('ошибка не попала в кэш', c.stats().bytes, 0);
  same('ошибка не считается done', c.stats().done, 0);
  same('take ошибки -> null', c.take('a'), null);

  env.log.xhrs[1].timeoutNow();
  same('таймаут освободил слот', c.stats().active, 1);
  same('c стартовал', env.log.xhrs.length, 3);
  env.log.xhrs[2].respond(0);
  same('пустой ответ не кэшируется', c.stats().bytes, 0);
  same('done не вырос', c.stats().done, 0);
}

function testClear(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 1, cacheBytes: 1000000 });
  c.add(['a', 'b', 'c']);
  env.log.xhrs[0].respond(30);
  same('до clear есть кэш', c.stats().bytes, 30);

  c.clear();
  same('clear обнулил статистику', c.stats(), { queued: 0, active: 0, done: 0, bytes: 0 });
  same('активный XHR отменён', env.log.xhrs[1].aborted, true);
  same('кэш пуст', c.take('a'), null);

  same('после clear add работает', c.add('d'), 1);
  same('после clear создан XHR', env.log.xhrs.length, 3);
  env.log.xhrs[2].respond(30);
  same('после clear кэш снова наполняется', c.stats().bytes, 30);
}

function testQueueBound(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 1, maxQueue: 3 });
  same('add с потолком очереди', c.add(['a', 'b', 'c', 'd', 'e', 'f']), 3);
  same('активен 1', c.stats().active, 1);
  same('в очереди не больше 3', c.stats().queued, 2);
  same('лишние URL отброшены', env.log.xhrs.length, 1);

  env.log.xhrs[0].respond(10);
  same('после завершения очередь убыла', c.stats().queued, 1);
  same('следующий XHR стартовал', env.log.xhrs.length, 2);
}

/* hold()/release(): пока hls.js качает, новые XHR не стартуют. */
function testYield(source) {
  var env = makeEnv(source);
  var c = env.api.create({ maxParallel: 2, cacheBytes: 1000000 });

  c.hold();
  same('под удержанием add принят', c.add(['a', 'b', 'c']), 3);
  same('под удержанием XHR не стартуют', env.log.xhrs.length, 0);
  same('под удержанием очередь ждёт', c.stats().queued, 3);

  c.release();
  same('release запустил maxParallel', env.log.xhrs.length, 2);

  c.hold();
  c.hold();
  c.release();
  env.log.xhrs[0].respond(10);
  same('одно удержание ещё держит', env.log.xhrs.length, 2);
  same('завершённый слот не занят', c.stats().active, 1);

  c.release();
  same('второе release запустило следующий', env.log.xhrs.length, 3);

  c.hold();
  c.clear();
  same('clear снял удержание', c.add('d'), 1);
  same('после clear XHR стартует', env.log.xhrs.length, 4);

  var zero = env.api.create();
  zero.release();
  zero.release();
  same('лишний release не бросает', zero.stats().active, 0);
}

function testNoXhr(source) {
  var env = makeEnv(source, { withXhr: false });
  var c = env.api.create();
  var threw = false;
  try {
    same('add без XHR принят', c.add('a'), 1);
    same('без XHR active 0', c.stats().active, 0);
    same('без XHR queued 0', c.stats().queued, 0);
    c.clear();
  } catch (error) {
    threw = true;
  }
  same('отсутствие XMLHttpRequest не бросает', threw, false);
}

function testEs5(source) {
  check(source.indexOf('=>') < 0, 'ES5: нет стрелок');
  check(!/(^|[^\w$])(let|const)\s+[A-Za-z_$]/.test(source), 'ES5: нет let/const');
  check(!/\bclass\s+[A-Za-z_$]/.test(source), 'ES5: нет class');
  check(source.indexOf('`') < 0, 'ES5: нет шаблонных строк');
  check(!/\bPromise\b/.test(source), 'ES5: нет Promise');
}

/* ---------------------------------------------------------------
   Набор
   --------------------------------------------------------------- */

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];
  testShape(source);
  testFourConnections(source);
  testDedupe(source);
  testCacheBound(source);
  testTakeCancels(source);
  testFailures(source);
  testClear(source);
  testQueueBound(source);
  testYield(source);
  testNoXhr(source);
  testEs5(source);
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
   Саботаж: каждый мутант обязан уронить хотя бы одну проверку.
   --------------------------------------------------------------- */

var MUTATIONS = [
  {
    name: 'предел 4 соединений снят',
    search: '      while (activeCount < maxParallel && queued.length) {',
    replace: '      while (activeCount < 99 && queued.length) {'
  },
  {
    name: 'maxParallel больше не зажимается',
    search: '    if (number > max) { return max; }',
    replace: '    if (number > max) { return number; }'
  },
  {
    name: 'байтовый потолок кэша снят',
    search: '      while (bytes > cacheBytes && cache.length) {',
    replace: '      while (false && cache.length) {'
  },
  {
    name: 'вытеснение не уменьшает bytes',
    search: '        bytes -= old.bytes;',
    replace: '        bytes -= 0;'
  },
  {
    name: 'take не отменяет активный XHR',
    search: '        abortRecord(record);\n        pump();',
    replace: '        pump();'
  },
  {
    name: 'take не убирает запись из кэша',
    search: '        delete cacheMap[url];\n        bytes -= entry.bytes;',
    replace: '        bytes -= entry.bytes;'
  },
  {
    name: 'дедупликация URL сломана',
    search: '        if (cacheMap[url] || active[url] || queuedSet[url] || seen[url]) { continue; }',
    replace: '        if (false) { continue; }'
  },
  {
    name: 'потолок очереди снят',
    search: '        if (queued.length >= maxQueue) { continue; }',
    replace: '        if (false) { continue; }'
  },
  {
    name: 'clear не отменяет активные XHR',
    search: '      for (i = 0; i < doomed.length; i++) { abortRecord(doomed[i]); }',
    replace: '      for (i = 0; i < 0; i++) { abortRecord(doomed[i]); }'
  },
  {
    name: 'ошибка XHR не освобождает слот',
    search: '      if (!record || active[record.url] !== record) { return; }\n      delete active[record.url];',
    replace: '      if (!record || active[record.url] !== record) { return; }\n      void 0;'
  },
  {
    name: 'pump игнорирует hold()',
    search: '      if (holds > 0) { return; }',
    replace: '      if (false) { return; }'
  },
  {
    name: 'release не запускает pump',
    search: '      if (holds === 0) { pump(); }',
    replace: '      void 0;'
  },
  {
    name: 'clear не сбрасывает удержания',
    search: '      holds = 0;',
    replace: '      holds = holds;'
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
        ' (suite throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (caught) {
      console.log('    e.g. ' + result.failures.slice(0, 2).join('; '));
    } else {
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
