/*
 * tests/luna.test.js — проверка js/luna.js на фейковом PalmServiceBridge.
 * Запуск:  node tests/luna.test.js ./js/luna.js
 * Саботаж: node tests/luna.test.js ./js/luna.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Покрыто: успех, ошибка сервиса, битый/пустой JSON, отсутствие моста,
 * исключение bridge.call, cancel() до и после ответа, повторная доставка,
 * подписка (обновления, клонирование params, замороженный params,
 * терминальный отказ), launch() и getStatus().
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/luna.js';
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
   Фейковый мост: каждый экземпляр пишет вызовы и умеет отдавать
   ответ через onservicecallback вручную.
   --------------------------------------------------------------- */

function makeBridge() {
  function Bridge() {
    this.calls = [];
    this.cancelled = false;
    this.onservicecallback = null;
    Bridge.instances.push(this);
  }
  Bridge.instances = [];
  Bridge.prototype.throwOnCall = false;
  Bridge.prototype.call = function (uri, payload) {
    this.calls.push({ uri: uri, payload: payload });
    if (this.throwOnCall) { throw new Error('bridge exploded'); }
  };
  Bridge.prototype.cancel = function () { this.cancelled = true; };
  Bridge.prototype.emit = function (raw) {
    if (this.onservicecallback) { this.onservicecallback(raw); }
  };
  return Bridge;
}

function env(source, withBridge, throwOnCall) {
  var Bridge = makeBridge();
  if (throwOnCall) { Bridge.prototype.throwOnCall = true; }
  var win = {};
  if (withBridge !== false) { win.PalmServiceBridge = Bridge; }
  vm.runInNewContext(source, { window: win }, { filename: MODULE_PATH });
  return { win: win, luna: win.OrbitLuna, Bridge: Bridge };
}

/* ---------------------------------------------------------------
   Проверки
   --------------------------------------------------------------- */

function testAvailable(source) {
  var e = env(source, true);
  same('available === true при наличии моста', e.luna.available, true);
  delete e.win.PalmServiceBridge;
  same('available — живое свойство (мост исчез)', e.luna.available, false);
  e = env(source, false);
  same('available === false без моста', e.luna.available, false);
}

function testRequestSuccess(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  var handle = e.luna.request('luna://svc/x', { q: 1 },
    function (d) { got.push(d); },
    function (x) { errs.push(x); });

  truthy('request возвращает handle с cancel()',
    handle && typeof handle.cancel === 'function');
  same('request создаёт ровно один мост', e.Bridge.instances.length, 1);

  var br = e.Bridge.instances[0];
  same('request передаёт uri', br.calls[0].uri, 'luna://svc/x');
  same('request сериализует params', JSON.parse(br.calls[0].payload), { q: 1 });

  br.emit('{"returnValue":true,"value":7}');
  same('request: успех доставлен в onData', got.length, 1);
  same('request: payload разобран', got[0].value, 7);
  same('request: onFail не вызван', errs.length, 0);
  same('request: мост отменён после ответа', br.cancelled, true);
}

function testRequestFailure(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  e.luna.request('luna://svc/x', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  br.emit('{"returnValue":false,"errorCode":5,"errorText":"nope"}');
  same('request: returnValue:false уходит в onFail', errs.length, 1);
  same('request: код ошибки сохранён', errs[0].errorCode, 5);
  same('request: onData не вызван при ошибке', got.length, 0);
}

function testRequestBadResponse(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  e.luna.request('luna://svc/x', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  br.emit('not json at all');
  same('request: битый JSON — это onFail', errs.length, 1);
  same('request: битый JSON помечен errorCode -1', errs[0].errorCode, -1);
  same('request: битый JSON — returnValue false', errs[0].returnValue, false);
  same('request: битый JSON не уходит в onData', got.length, 0);
  same('request: битый JSON отменяет мост', br.cancelled, true);
}

function testRequestEmptyResponse(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  e.luna.request('luna://svc/x', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  e.Bridge.instances[0].emit('');
  same('request: пустой ответ — это onFail', errs.length, 1);
  same('request: пустой ответ помечен errorCode -1', errs[0].errorCode, -1);
  same('request: пустой ответ не уходит в onData', got.length, 0);
}

function testRequestNoBridge(source) {
  var e = env(source, false);
  var errs = [];
  var handle = e.luna.request('luna://svc/x', {},
    function () {},
    function (x) { errs.push(x); });
  same('request без моста возвращает null', handle, null);
  same('request без моста зовёт onFail', errs.length, 1);
  same('request без моста: errorCode -1', errs[0].errorCode, -1);
  same('request без моста: errorText', errs[0].errorText, 'no bridge');
}

function testRequestCallThrows(source) {
  var e = env(source, true, true);
  var errs = [];
  var handle = e.luna.request('luna://svc/x', {},
    function () {},
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];
  same('request: throw в call возвращает null', handle, null);
  same('request: throw в call уходит в onFail', errs.length, 1);
  same('request: throw в call помечен errorCode -1', errs[0].errorCode, -1);
  same('request: throw в call отменяет мост', br.cancelled, true);
}

function testRequestCancel(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  var handle = e.luna.request('luna://svc/x', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  handle.cancel();
  same('request: cancel() отменяет мост', br.cancelled, true);
  br.emit('{"returnValue":true}');
  same('request: после cancel() onData молчит', got.length, 0);
  same('request: после cancel() onFail молчит', errs.length, 0);
}

function testRequestSingleDelivery(source) {
  var e = env(source, true);
  var got = [];
  e.luna.request('luna://svc/x', {},
    function (d) { got.push(d); },
    function () {});
  var br = e.Bridge.instances[0];
  br.emit('{"returnValue":true,"n":1}');
  br.emit('{"returnValue":true,"n":2}');
  same('request: повторный callback не дублирует onData', got.length, 1);
  same('request: доставлен первый ответ', got[0].n, 1);
}

function testSubscribePayloadAndClone(source) {
  var e = env(source, true);
  var params = { query: 'ssid' };
  var handle = e.luna.subscribe('luna://svc/status', params,
    function () {}, function () {});
  var br = e.Bridge.instances[0];
  var sent = JSON.parse(br.calls[0].payload);

  same('subscribe: uri передан', br.calls[0].uri, 'luna://svc/status');
  same('subscribe: флаг subscribe добавлен', sent.subscribe, true);
  same('subscribe: params сохранены', sent.query, 'ssid');
  same('subscribe: исходный params не мутирован',
    Object.prototype.hasOwnProperty.call(params, 'subscribe'), false);
  truthy('subscribe: handle умеет answered()',
    handle && typeof handle.answered === 'function');
}

function testSubscribeFrozenParams(source) {
  var e = env(source, true);
  var params = Object.freeze({ query: 'ssid' });
  var threw = null;
  try {
    e.luna.subscribe('luna://svc/status', params,
      function () {}, function () {});
  } catch (err) {
    threw = err;
  }
  same('subscribe: замороженный params не бросает', threw, null);
  var br = e.Bridge.instances[0];
  same('subscribe: замороженный params ушёл с subscribe',
    JSON.parse(br.calls[0].payload).subscribe, true);
}

function testSubscribeUpdates(source) {
  var e = env(source, true);
  var got = [];
  var handle = e.luna.subscribe('luna://svc/status', {},
    function (d) { got.push(d); },
    function () {});
  var br = e.Bridge.instances[0];

  same('subscribe: answered() до ответа false', handle.answered(), false);
  br.emit('{"returnValue":true,"n":1}');
  br.emit('{"returnValue":true,"n":2}');
  same('subscribe: обновления приходят в onData', got.length, 2);
  same('subscribe: первый ответ', got[0].n, 1);
  same('subscribe: второй ответ', got[1].n, 2);
  same('subscribe: answered() после ответа true', handle.answered(), true);
  same('subscribe: поток не отменяется после обновления', br.cancelled, false);
}

function testSubscribeFailure(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  e.luna.subscribe('luna://svc/status', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  br.emit('{"returnValue":false,"errorCode":3}');
  same('subscribe: отказ уходит в onFail', errs.length, 1);
  same('subscribe: код отказа сохранён', errs[0].errorCode, 3);
  same('subscribe: отказ отменяет мост', br.cancelled, true);
  br.emit('{"returnValue":true,"n":1}');
  same('subscribe: после отказа обновлений нет', got.length, 0);
}

function testSubscribeBadResponse(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  e.luna.subscribe('luna://svc/status', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  br.emit('garbage');
  same('subscribe: битый JSON — это onFail', errs.length, 1);
  same('subscribe: битый JSON помечен errorCode -1', errs[0].errorCode, -1);
  same('subscribe: битый JSON отменяет мост', br.cancelled, true);
  br.emit('{"returnValue":true}');
  same('subscribe: после битого JSON обновлений нет', got.length, 0);
}

function testSubscribeCancel(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  var handle = e.luna.subscribe('luna://svc/status', {},
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  handle.cancel();
  same('subscribe: cancel() отменяет мост', br.cancelled, true);
  br.emit('{"returnValue":true}');
  same('subscribe: после cancel() onData молчит', got.length, 0);
  same('subscribe: после cancel() onFail молчит', errs.length, 0);
}

function testSubscribeNoBridge(source) {
  var e = env(source, false);
  var errs = [];
  var handle = e.luna.subscribe('luna://svc/status', {},
    function () {},
    function (x) { errs.push(x); });
  same('subscribe без моста возвращает null', handle, null);
  same('subscribe без моста: errorCode -1', errs[0].errorCode, -1);
}

function testSubscribeCallThrows(source) {
  var e = env(source, true, true);
  var errs = [];
  var handle = e.luna.subscribe('luna://svc/status', {},
    function () {},
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];
  same('subscribe: throw в call возвращает null', handle, null);
  same('subscribe: throw в call помечен errorCode -1', errs[0].errorCode, -1);
  same('subscribe: throw в call отменяет мост', br.cancelled, true);
}

function testLaunch(source) {
  var e = env(source, true);
  var got = [];
  var errs = [];
  e.luna.launch('com.orbit.iptv', { foo: 1 },
    function (d) { got.push(d); },
    function (x) { errs.push(x); });
  var br = e.Bridge.instances[0];

  same('launch: uri applicationManager/launch',
    br.calls[0].uri, 'luna://com.webos.applicationManager/launch');
  same('launch: payload {id, params}',
    JSON.parse(br.calls[0].payload), { params: { foo: 1 }, id: 'com.orbit.iptv' });

  br.emit('{"returnValue":false,"errorCode":7,"errorText":"nope"}');
  same('launch: ошибка уходит в onFail', errs.length, 1);
  same('launch: ошибка не попадает в onData', got.length, 0);
  same('launch: код ошибки сохранён', errs[0].errorCode, 7);
}

function testGetStatus(source) {
  var e = env(source, true);
  var got = [];
  e.luna.getStatus(function (d) { got.push(d); }, function () {});
  var br = e.Bridge.instances[0];
  same('getStatus: uri connectionmanager/getStatus',
    br.calls[0].uri, 'luna://com.webos.service.connectionmanager/getStatus');
  br.emit('{"returnValue":true,"isInternetConnectionAvailable":true}');
  same('getStatus: ответ доставлен', got.length, 1);
  same('getStatus: поле разобрано', got[0].isInternetConnectionAvailable, true);
}

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];
  testAvailable(source);
  testRequestSuccess(source);
  testRequestFailure(source);
  testRequestBadResponse(source);
  testRequestEmptyResponse(source);
  testRequestNoBridge(source);
  testRequestCallThrows(source);
  testRequestCancel(source);
  testRequestSingleDelivery(source);
  testSubscribePayloadAndClone(source);
  testSubscribeFrozenParams(source);
  testSubscribeUpdates(source);
  testSubscribeFailure(source);
  testSubscribeBadResponse(source);
  testSubscribeCancel(source);
  testSubscribeNoBridge(source);
  testSubscribeCallThrows(source);
  testLaunch(source);
  testGetStatus(source);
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
    name: 'битый JSON снова считается успехом',
    search: '        if (!data) {\n          if (onFail) { onFail(failure(\'bad response\')); }\n          safeCancel(bridge);\n          return;\n        }',
    replace: '        if (!data) {\n          if (onData) { onData({}); }\n          safeCancel(bridge);\n          return;\n        }'
  },
  {
    name: 'синтезированная ошибка теряет errorCode -1',
    search: '    return { returnValue: false, errorCode: -1, errorText: text };',
    replace: '    return { returnValue: false, errorText: text };'
  },
  {
    name: 'request игнорирует cancel()',
    search: '        if (cancelled || settled) { return; }',
    replace: '        if (settled) { return; }'
  },
  {
    name: 'subscribe игнорирует cancel()',
    search: '        if (cancelled) { return; }',
    replace: '        if (false) { return; }'
  },
  {
    name: 'subscribe мутирует params вызывающего',
    search: '      var body = {};',
    replace: '      var body = params || {};'
  },
  {
    name: 'отказ подписки не терминален',
    search: '          cancelled = true;\n          if (onFail) { onFail(data); }\n          safeCancel(bridge);\n          return;',
    replace: '          if (onFail) { onFail(data); }\n          safeCancel(bridge);\n          return;'
  },
  {
    name: 'ошибка launch уходит в onData',
    search: '        p,\n        onData,\n        onFail',
    replace: '        p,\n        onData,\n        onData'
  },
  {
    name: 'request не помечает ответ собранным (дубли)',
    search: '        settled = true;',
    replace: '        settled = false;'
  },
  {
    name: 'обновление подписки теряется',
    search: '        if (onData) { onData(data); }',
    replace: '        if (false) { onData(data); }'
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
