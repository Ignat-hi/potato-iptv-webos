/*
 * tests/resolver.test.js — проверка js/resolver.js без зависимостей.
 * Запуск:  node tests/resolver.test.js ./js/resolver.js
 * Саботаж: node tests/resolver.test.js ./js/resolver.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/resolver.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

var PLAY = '#EXTM3U\n#EXT-X-VERSION:3\n#EXTINF:4,\nseg.ts\n';
var KEY = 'orbit.resolver.v1';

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
  return { passed: passed, failed: failed, checks: checks, failures: failures.slice(0) };
}

/* ---------------------------------------------------------------------------
 * Загрузка модуля в vm: window — корень IIFE, XMLHttpRequest кладём на него.
 * ------------------------------------------------------------------------ */
function loadModule(source, extraWindow) {
  var sandboxWindow = {};
  var key;
  if (extraWindow) {
    for (key in extraWindow) {
      if (Object.prototype.hasOwnProperty.call(extraWindow, key)) {
        sandboxWindow[key] = extraWindow[key];
      }
    }
  }
  var sandbox = { window: sandboxWindow, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitResolver;
}

/* ---------------------------------------------------------------------------
 * Фейковый localStorage: контракт getItem/setItem/removeItem, счётчики и
 * управляемые отказы.
 * ------------------------------------------------------------------------ */
function makeStorage(initial) {
  var data = {};
  var key;
  if (initial) {
    for (key in initial) {
      if (Object.prototype.hasOwnProperty.call(initial, key)) {
        data[key] = initial[key];
      }
    }
  }
  return {
    data: data,
    getCalls: 0,
    setCalls: 0,
    failGet: false,
    failSet: false,
    getItem: function (name) {
      this.getCalls = this.getCalls + 1;
      if (this.failGet) {
        throw new Error('getItem denied');
      }
      return Object.prototype.hasOwnProperty.call(this.data, name) ? this.data[name] : null;
    },
    setItem: function (name, value) {
      this.setCalls = this.setCalls + 1;
      if (this.failSet) {
        throw new Error('QuotaExceededError');
      }
      this.data[name] = String(value);
    },
    removeItem: function (name) {
      delete this.data[name];
    }
  };
}

function storedJson(store, key) {
  var raw = Object.prototype.hasOwnProperty.call(store.data, key) ? store.data[key] : null;
  if (raw === null || raw === '') {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    return { parseError: String(error) };
  }
}

/* ---------------------------------------------------------------------------
 * Фейковый XMLHttpRequest: send() выставляет readyState/status/responseText
 * и вызывает ровно те события, что просит сценарий.
 * ------------------------------------------------------------------------ */
function makeXhr(handler) {
  var api = { calls: [], timeouts: [] };
  function FakeXhr() {
    this.readyState = 0;
    this.status = 0;
    this.responseText = '';
    this.timeout = 0;
    this.url = '';
  }
  FakeXhr.prototype.open = function (method, url, async) {
    this.method = method;
    this.url = url;
    this.async = async;
    this.readyState = 1;
  };
  FakeXhr.prototype.send = function () {
    var self = this;
    var answer = handler(this.url) || { events: ['error'] };
    var events = answer.events || ['load'];
    var index;
    api.calls.push(this.url);
    api.timeouts.push(this.timeout);
    self.readyState = 4;
    self.status = answer.status === undefined ? 200 : answer.status;
    self.responseText = answer.body === undefined ? '' : answer.body;
    for (index = 0; index < events.length; index++) {
      if (events[index] === 'load' && typeof self.onload === 'function') {
        self.onload();
      } else if (events[index] === 'error' && typeof self.onerror === 'function') {
        self.onerror();
      } else if (events[index] === 'timeout' && typeof self.ontimeout === 'function') {
        self.ontimeout();
      }
    }
  };
  api.XMLHttpRequest = FakeXhr;
  return api;
}

function okHandler() {
  return { status: 200, body: PLAY };
}

/* ---------------------------------------------------------------------------
 * Набор проверок. source передаётся, потому что каждый сценарий поднимает
 * свежий модуль со своим фейковым XHR.
 * ------------------------------------------------------------------------ */
function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var index;

  function mk(handler, storage, options) {
    var xhr = makeXhr(handler || okHandler);
    var mod = loadModule(source, { XMLHttpRequest: xhr.XMLHttpRequest });
    var store = storage || makeStorage();
    return {
      mod: mod,
      resolver: mod.create(store, options || {}),
      xhr: xhr,
      store: store
    };
  }

  function streamsOf(env, gid) {
    return env.resolver.listStreams(gid);
  }

  function statusesOf(env, gid) {
    var list = streamsOf(env, gid);
    var out = [];
    var i;
    for (i = 0; i < list.length; i++) {
      out.push(list[i].status);
    }
    return out;
  }

  function candidateByUrl(env, gid, url) {
    var list = streamsOf(env, gid);
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].url === url) {
        return list[i];
      }
    }
    return null;
  }

  /* --- 0. API ------------------------------------------------------------ */
  var api = loadModule(source);
  truthy('OrbitResolver.create exists', api && typeof api.create === 'function',
    'typeof = ' + typeof (api && api.create));
  var bare = api.create(makeStorage());
  var methods = ['ingest', 'list', 'get', 'idFor', 'listStreams', 'next', 'begin',
    'selectStream', 'clearPin', 'lastGood', 'markPlaybackOk', 'markPlaybackFailed', 'reset'];
  for (index = 0; index < methods.length; index++) {
    check(typeof bare[methods[index]] === 'function',
      'instance.' + methods[index] + ' exists', 'typeof = ' + typeof bare[methods[index]]);
  }
  same('ingest(non-array) -> empty summary', bare.ingest('nope'),
    { channels: 0, candidates: 0, skipped: 0, ids: {} });

  /* --- 1. нормализация имён и категорий ----------------------------------- */
  var variants = [
    { id: 'a', name: 'НТВ HD', group: 'Федеральные', streams: { '720': 'https://h/a720.m3u8' } },
    { id: 'b', name: 'нтв (1080p)', group: 'федеральные', streams: { '1080': 'https://h/a1080.m3u8' } },
    { id: 'c', name: 'НТВ', group: 'Федеральные', streams: { '576': 'https://h/a576.m3u8' } }
  ];
  var env = mk();
  var info = env.resolver.ingest(variants);
  same('grouping: name/case/quality variants merge', info.channels, 1);
  same('grouping: all candidates kept', info.candidates, 3);
  var group = env.resolver.list()[0];
  same('grouping: shortest display name wins', group.name, 'НТВ');
  same('grouping: app ids merged', group.appIds, ['a', 'b', 'c']);
  same('grouping: idFor maps every app id',
    [env.resolver.idFor('a') === group.id,
      env.resolver.idFor('b') === group.id,
      env.resolver.idFor('c') === group.id], [true, true, true]);

  var envReorder = mk();
  envReorder.resolver.ingest([variants[2], variants[1], variants[0]]);
  same('grouping: display name is ingest-order independent',
    envReorder.resolver.list()[0].name, 'НТВ');
  same('grouping: group id is ingest-order independent',
    envReorder.resolver.list()[0].id, group.id);

  var envCat = mk();
  same('grouping: different categories stay separate',
    envCat.resolver.ingest([
      { id: 'x', name: 'НТВ', group: 'Федеральные', streams: { '720': 'https://h/x1.m3u8' } },
      { id: 'y', name: 'НТВ', group: 'Новости', streams: { '720': 'https://h/x2.m3u8' } }
    ]).channels, 2);

  var envEmptyCat = mk();
  same('grouping: empty category is its own identity',
    envEmptyCat.resolver.ingest([
      { id: 'x', name: 'НТВ', group: '', streams: { '720': 'https://h/x1.m3u8' } },
      { id: 'y', name: 'НТВ', group: 'Федеральные', streams: { '720': 'https://h/x2.m3u8' } }
    ]).channels, 2);

  var envYo = mk();
  same('grouping: ё and е fold together',
    envYo.resolver.ingest([
      { id: 'x', name: 'Ёлки', group: 'Кино', streams: { '720': 'https://h/y1.m3u8' } },
      { id: 'y', name: 'Елки', group: 'кино', streams: { '720': 'https://h/y2.m3u8' } }
    ]).channels, 1);

  var envNum = mk();
  same('grouping: leading channel number is ignored',
    envNum.resolver.ingest([
      { id: 'x', name: '001 НТВ', group: 'Федеральные', streams: { '720': 'https://h/n1.m3u8' } },
      { id: 'y', name: 'НТВ', group: 'Федеральные', streams: { '720': 'https://h/n2.m3u8' } }
    ]).channels, 1);

  var envScript = mk();
  same('grouping: Latin and Cyrillic spellings do not merge',
    envScript.resolver.ingest([
      { id: 'x', name: 'NTV', group: 'News', streams: { '720': 'https://h/s1.m3u8' } },
      { id: 'y', name: 'НТВ', group: 'News', streams: { '720': 'https://h/s2.m3u8' } }
    ]).channels, 2);

  var envNoName = mk();
  var noNameInfo = envNoName.resolver.ingest([
    { id: 'u1', name: '', group: 'X', streams: { '720': 'https://h/u1.m3u8' } },
    { id: 'u2', name: '   ', group: 'X', streams: { '720': 'https://h/u2.m3u8' } }
  ]);
  same('grouping: unnamed entries fall back to their ids', noNameInfo.channels, 2);

  /* --- 2. кандидаты: слияние, дедупликация, приоритет -------------------- */
  var A = 'https://h/dup.m3u8';
  var B = 'https://h/b480.m3u8';
  var C = 'https://h/alt.m3u8';
  var D = 'https://h/fallback.mp4';
  var envMerge = mk();
  var mergeInfo = envMerge.resolver.ingest([
    { id: 'a', name: 'НТВ', group: 'Федеральные',
      streams: { '720': A, '480': B }, alt: [C], mp4: D },
    { id: 'b', name: 'НТВ HD', group: 'Федеральные', streams: { '1080': A } }
  ]);
  same('merge: two entries collapse into one channel', mergeInfo.channels, 1);
  same('merge: duplicate URL is kept once, extras survive', mergeInfo.candidates, 4);
  var merged = streamsOf(envMerge, envMerge.resolver.list()[0].id);
  same('merge: URL order is priority order',
    [merged[0].url, merged[1].url, merged[2].url, merged[3].url], [A, B, C, D]);
  same('merge: quality keys order high to low',
    [merged[0].quality, merged[1].quality], [1080, 480]);
  same('merge: sources survive', [merged[0].source, merged[2].source, merged[3].source],
    ['stream', 'alt', 'mp4']);
  same('merge: duplicate keeps the highest quality', merged[0].quality, 1080);
  same('merge: priorities are sequential',
    [merged[0].priority, merged[1].priority, merged[2].priority, merged[3].priority], [0, 1, 2, 3]);

  var envShared = mk();
  same('merge: a shared mp4 URL does not merge different channels',
    envShared.resolver.ingest([
      { id: 'demo1', name: 'DEMO 1', group: 'Тест', streams: { '720': 'https://h/d1.m3u8' },
        mp4: D },
      { id: 'demo2', name: 'DEMO 2', group: 'Тест', streams: { '720': 'https://h/d2.m3u8' },
        mp4: D }
    ]).channels, 2);

  var envCustom = mk();
  envCustom.resolver.ingest([
    { id: 'custom:1', name: 'Мой канал', group: 'Свои', streams: { '0': 'https://h/mine.m3u8' } }
  ]);
  var customStreams = streamsOf(envCustom, envCustom.resolver.list()[0].id);
  same('custom: source and quality are carried',
    [customStreams[0].source, customStreams[0].quality], ['custom', 0]);

  var envScheme = mk();
  var schemeInfo = envScheme.resolver.ingest([
    { id: 'bad', name: 'FTP', group: 'G', streams: { '720': 'ftp://host/x.m3u8' } },
    { id: 'part', name: 'PART', group: 'G',
      streams: { '720': 'ftp://host/y.m3u8', '480': 'https://h/part.m3u8' } }
  ]);
  same('ingest: non-HTTP entries are skipped', schemeInfo.channels, 1);
  same('ingest: non-HTTP candidate is dropped, HTTP one kept',
    schemeInfo.candidates, 1);

  /* --- 3. проверка плейлиста --------------------------------------------- */
  var envProbe = mk();
  envProbe.resolver.ingest([
    { id: 'a', name: 'A', group: 'G', streams: { '720': 'https://h/probe.m3u8' } }
  ]);
  var probeId = envProbe.resolver.list()[0].id;
  var probeResult = { called: 0, error: 'not-called', pick: null };
  envProbe.resolver.next(probeId, function (error, pick) {
    probeResult.called++;
    probeResult.error = error;
    probeResult.pick = pick;
  });
  same('probe: next calls back once', probeResult.called, 1);
  same('probe: ok candidate is delivered',
    [probeResult.error, probeResult.pick.url, probeResult.pick.status,
      probeResult.pick.httpStatus],
    [null, 'https://h/probe.m3u8', 'ok', 200]);
  same('probe: candidate priority/source in the pick',
    [probeResult.pick.priority, probeResult.pick.source], [0, 'stream']);
  var probeList = streamsOf(envProbe, probeId);
  same('probe: status and http status recorded',
    [probeList[0].status, probeList[0].httpStatus], ['ok', 200]);
  truthy('probe: checkedAt is set', probeList[0].checkedAt > 0);
  same('probe: last-good is recorded', envProbe.resolver.lastGood(probeId),
    'https://h/probe.m3u8');
  same('probe: XHR timeout is configured', envProbe.xhr.timeouts[0], 8000);
  var probeSaved = storedJson(envProbe.store, KEY);
  same('probe: schema version persisted', probeSaved.v, 1);
  same('probe: candidate status persisted',
    probeSaved.channels[probeId].candidates['https://h/probe.m3u8'].s, 'ok');
  same('probe: http status persisted',
    probeSaved.channels[probeId].candidates['https://h/probe.m3u8'].h, 200);
  same('probe: last-good persisted', probeSaved.channels[probeId].lastGood,
    'https://h/probe.m3u8');

  var envBom = mk(function () {
    return { status: 200, body: '\uFEFF \n\t' + PLAY };
  });
  envBom.resolver.ingest([{ id: 'a', name: 'A', group: 'G', streams: { '720': 'https://h/bom.m3u8' } }]);
  var bomPick = null;
  envBom.resolver.next(envBom.resolver.list()[0].id, function (error, pick) { bomPick = pick; });
  same('probe: BOM and leading whitespace are tolerated',
    bomPick && bomPick.status, 'ok');

  function probeStatus(answer) {
    var scenario = mk(function () { return answer; });
    scenario.resolver.ingest([
      { id: 'a', name: 'A', group: 'G', streams: { '720': 'https://h/status.m3u8' } }
    ]);
    var gid = scenario.resolver.list()[0].id;
    var outcome = { error: 'not-called', pick: null };
    scenario.resolver.next(gid, function (error, pick) {
      outcome.error = error;
      outcome.pick = pick;
    });
    var list = streamsOf(scenario, gid);
    return { outcome: outcome, stream: list[0], scenario: scenario, gid: gid };
  }

  var s404 = probeStatus({ status: 404, body: PLAY });
  same('probe: HTTP 404 is recorded as http/404',
    [s404.stream.status, s404.stream.httpStatus], ['http', 404]);
  same('probe: dead candidate yields exhausted', s404.outcome.error, 'exhausted');

  var sTimeout = probeStatus({ status: 0, events: ['timeout'] });
  same('probe: timeout status', sTimeout.stream.status, 'timeout');

  var sError = probeStatus({ status: 0, events: ['error'] });
  same('probe: network error status', sError.stream.status, 'fail');

  var sInvalid = probeStatus({ status: 200, body: '<html>nope</html>' });
  same('probe: non-HLS body is invalid', sInvalid.stream.status, 'invalid');

  var s500 = probeStatus({ status: 500, body: '' });
  same('probe: HTTP 500 is recorded', [s500.stream.status, s500.stream.httpStatus],
    ['http', 500]);

  var envSeq = mk(function (url) {
    if (url.indexOf('bad') >= 0) {
      return { status: 404, body: '' };
    }
    return { status: 200, body: PLAY };
  });
  var seqRoster = [{
    id: 'a', name: 'A', group: 'G',
    streams: { '720': 'https://h/bad720.m3u8', '480': 'https://h/good480.m3u8' }
  }];
  envSeq.resolver.ingest(seqRoster);
  var seqId = envSeq.resolver.list()[0].id;
  var seqPick = null;
  envSeq.resolver.next(seqId, function (error, pick) { seqPick = pick; });
  same('next: skips a dead candidate and delivers a working one',
    seqPick && seqPick.url, 'https://h/good480.m3u8');
  same('next: both probe attempts made',
    envSeq.xhr.calls, ['https://h/bad720.m3u8', 'https://h/good480.m3u8']);
  same('next: dead candidate status is http',
    [candidateByUrl(envSeq, seqId, 'https://h/bad720.m3u8').status,
      candidateByUrl(envSeq, seqId, 'https://h/bad720.m3u8').httpStatus], ['http', 404]);
  same('next: working candidate status is ok',
    candidateByUrl(envSeq, seqId, 'https://h/good480.m3u8').status, 'ok');
  same('next: last-good is the working candidate', envSeq.resolver.lastGood(seqId),
    'https://h/good480.m3u8');

  envSeq.resolver.begin(seqId);
  var rerunPick = null;
  envSeq.resolver.next(seqId, function (error, pick) { rerunPick = pick; });
  same('next: a new pass delivers last-good first', rerunPick && rerunPick.url,
    'https://h/good480.m3u8');
  same('next: a trusted last-good candidate is not re-probed',
    envSeq.xhr.calls.length, 2);

  var envAllBad = mk(function () { return { status: 404, body: '' }; });
  envAllBad.resolver.ingest(seqRoster);
  var allBadId = envAllBad.resolver.list()[0].id;
  var allBadError = 'not-called';
  envAllBad.resolver.next(allBadId, function (error) { allBadError = error; });
  same('next: all-dead channel reports exhausted', allBadError, 'exhausted');
  same('next: both candidates probed once', envAllBad.xhr.calls.length, 2);
  envAllBad.resolver.begin(allBadId);
  envAllBad.resolver.next(allBadId, function () {});
  same('next: after begin all known-bad candidates are retried once',
    envAllBad.xhr.calls.length, 4);

  var envNone = mk(okHandler, makeStorage(), { probeMode: 'none' });
  envNone.resolver.ingest(seqRoster);
  var noneId = envNone.resolver.list()[0].id;
  var nonePicks = [];
  envNone.resolver.next(noneId, function (error, pick) { nonePicks.push(pick); });
  envNone.resolver.next(noneId, function (error, pick) { nonePicks.push(pick); });
  var noneError = 'not-called';
  envNone.resolver.next(noneId, function (error) { noneError = error; });
  same('probeMode none: no XHR is made', envNone.xhr.calls.length, 0);
  same('probeMode none: candidates are handed out in priority order',
    [nonePicks[0].url, nonePicks[1].url],
    ['https://h/bad720.m3u8', 'https://h/good480.m3u8']);
  same('probeMode none: statuses stay untried',
    [nonePicks[0].status, nonePicks[1].status], ['untried', 'untried']);
  same('probeMode none: exhaustion is reported', noneError, 'exhausted');

  var unknownError = 'not-called';
  envNone.resolver.next('ch:missing|', function (error) { unknownError = error; });
  same('next: unknown channel is reported', unknownError, 'unknown-channel');
  same('next: begin on unknown channel -> false', envNone.resolver.begin('ch:missing|'), false);

  /* --- 4. закрепление потока --------------------------------------------- */
  var PIN_A = 'https://h/pin720.m3u8';
  var PIN_B = 'https://h/pin480.m3u8';
  var envPin = mk();
  envPin.resolver.ingest([{
    id: 'a', name: 'A', group: 'G',
    streams: { '720': PIN_A, '480': PIN_B }
  }]);
  var pinId = envPin.resolver.list()[0].id;
  same('pin: unknown URL -> false', envPin.resolver.selectStream(pinId, 'https://h/nope'), false);
  same('pin: unknown channel -> false',
    envPin.resolver.selectStream('ch:missing|', PIN_B), false);
  same('pin: user choice is accepted', envPin.resolver.selectStream(pinId, PIN_B), true);
  same('pin: pinned candidate goes first', streamsOf(envPin, pinId)[0].url, PIN_B);
  same('pin: flag is exposed', streamsOf(envPin, pinId)[0].pinned, true);
  envPin.resolver.begin(pinId);
  var pinPick = null;
  envPin.resolver.next(pinId, function (error, pick) { pinPick = pick; });
  same('pin: next probes the pinned URL first', envPin.xhr.calls[0], PIN_B);
  same('pin: probe of the pinned URL succeeds', pinPick && pinPick.status, 'ok');

  var envPinReload = mk(okHandler, envPin.store);
  envPinReload.resolver.ingest([{
    id: 'a', name: 'A', group: 'G',
    streams: { '720': PIN_A, '480': PIN_B }
  }]);
  var reloadPinId = envPinReload.resolver.list()[0].id;
  same('pin: survives a reload', streamsOf(envPinReload, reloadPinId)[0].pinned, true);
  same('pin: survives a reload with the right URL',
    streamsOf(envPinReload, reloadPinId)[0].url, PIN_B);
  envPinReload.resolver.begin(reloadPinId);
  same('pin: clearPin -> true', envPinReload.resolver.clearPin(reloadPinId), true);
  same('pin: clearPin again -> false', envPinReload.resolver.clearPin(reloadPinId), false);
  same('pin: after clearPin no candidate is pinned',
    [streamsOf(envPinReload, reloadPinId)[0].pinned,
      streamsOf(envPinReload, reloadPinId)[1].pinned], [false, false]);
  envPinReload.resolver.begin(reloadPinId);
  var lastGoodPick = null;
  envPinReload.resolver.next(reloadPinId, function (error, pick) { lastGoodPick = pick; });
  same('last-good: tried before a higher-quality untried candidate',
    [lastGoodPick && lastGoodPick.url, envPinReload.xhr.calls.length], [PIN_B, 0]);

  /* --- 5. last-good, отказ воспроизведения, reset ------------------------ */
  var envQos = mk(function (url) {
    if (url.indexOf('bad') >= 0) {
      return { status: 404, body: '' };
    }
    return { status: 200, body: PLAY };
  });
  envQos.resolver.ingest(seqRoster);
  var qosId = envQos.resolver.list()[0].id;
  envQos.resolver.next(qosId, function () {});
  same('qos: last-good before playback failure', envQos.resolver.lastGood(qosId),
    'https://h/good480.m3u8');
  same('qos: markPlaybackFailed accepts the URL',
    envQos.resolver.markPlaybackFailed(qosId, 'https://h/good480.m3u8'), true);
  same('qos: playback failure clears last-good', envQos.resolver.lastGood(qosId), '');
  same('qos: playback failure marks the candidate failed',
    streamsOf(envQos, qosId)[1].status, 'fail');
  same('qos: markPlaybackFailed on an unknown URL -> false',
    envQos.resolver.markPlaybackFailed(qosId, 'https://h/nope'), false);
  same('qos: markPlaybackOk records the stream',
    envQos.resolver.markPlaybackOk(qosId, 'https://h/good480.m3u8'), true);
  same('qos: markPlaybackOk sets last-good', envQos.resolver.lastGood(qosId),
    'https://h/good480.m3u8');
  same('qos: markPlaybackOk on an unknown URL -> false',
    envQos.resolver.markPlaybackOk(qosId, 'https://h/nope'), false);

  envQos.resolver.selectStream(qosId, 'https://h/good480.m3u8');
  same('reset: one channel returns 1', envQos.resolver.reset(qosId), 1);
  same('reset: statuses are cleared', statusesOf(envQos, qosId), ['untried', 'untried']);
  same('reset: last-good is cleared', envQos.resolver.lastGood(qosId), '');
  same('reset: a pin is a user choice and survives',
    streamsOf(envQos, qosId)[0].pinned, true);
  same('reset: missing channel returns 0', envQos.resolver.reset('ch:missing|'), 0);
  var resetSaved = storedJson(envQos.store, KEY);
  same('reset: persisted statuses are cleared',
    resetSaved.channels[qosId].candidates, {});
  same('reset: persisted last-good is cleared',
    resetSaved.channels[qosId].lastGood, '');
  same('reset: persisted pin survives', resetSaved.channels[qosId].pin,
    'https://h/good480.m3u8');
  same('reset: all channels returns the group count', envQos.resolver.reset(), 1);

  /* --- 6. персистентность, устойчивость, идемпотентность ----------------- */
  var envReload = mk(function (url) {
    if (url.indexOf('bad') >= 0) {
      return { status: 404, body: '' };
    }
    return { status: 200, body: PLAY };
  });
  envReload.resolver.ingest(seqRoster);
  envReload.resolver.next(envReload.resolver.list()[0].id, function () {});
  var reloadId = envReload.resolver.list()[0].id;
  var envReload2 = mk(okHandler, envReload.store);
  envReload2.resolver.ingest(seqRoster);
  same('persistence: dead status survives a reload',
    candidateByUrl(envReload2, reloadId, 'https://h/bad720.m3u8').status, 'http');
  same('persistence: working status survives a reload',
    candidateByUrl(envReload2, reloadId, 'https://h/good480.m3u8').status, 'ok');
  same('persistence: last-good survives a reload', envReload2.resolver.lastGood(reloadId),
    'https://h/good480.m3u8');
  envReload2.resolver.begin(reloadId);
  var persistedPick = null;
  envReload2.resolver.next(reloadId, function (error, pick) { persistedPick = pick; });
  same('persistence: reloaded last-good is tried first',
    persistedPick && persistedPick.url, 'https://h/good480.m3u8');

  var envStale = mk(okHandler, envReload.store, { trustOkMs: 0 });
  envStale.resolver.ingest(seqRoster);
  var staleId = envStale.resolver.list()[0].id;
  envStale.resolver.begin(staleId);
  var stalePick = null;
  envStale.resolver.next(staleId, function (error, pick) { stalePick = pick; });
  same('trustOkMs 0: a persisted ok is re-probed',
    [envStale.xhr.calls.length, stalePick && stalePick.url],
    [1, 'https://h/good480.m3u8']);

  var foreign = JSON.parse(envReload.store.data[KEY]);
  foreign.v = 2;
  var storeV2 = makeStorage();
  storeV2.data[KEY] = JSON.stringify(foreign);
  var envV2 = mk(okHandler, storeV2);
  envV2.resolver.ingest(seqRoster);
  same('persistence: foreign schema version is ignored',
    statusesOf(envV2, envV2.resolver.list()[0].id), ['untried', 'untried']);

  var freshRoster = [{
    id: 'a', name: 'A', group: 'G',
    streams: { '720': 'https://h/knownbad.m3u8', '480': 'https://h/fresh.m3u8' }
  }];
  var tmpEnv = mk();
  tmpEnv.resolver.ingest(freshRoster);
  var freshId = tmpEnv.resolver.list()[0].id;
  var storeKnown = makeStorage();
  var knownChannels = {};
  knownChannels[freshId] = { lastGood: '', pin: '', u: 1, candidates: {} };
  knownChannels[freshId].candidates['https://h/knownbad.m3u8'] = { s: 'http', h: 404, t: 1 };
  storeKnown.data[KEY] = JSON.stringify({ v: 1, channels: knownChannels });
  var envKnown = mk(okHandler, storeKnown);
  envKnown.resolver.ingest(freshRoster);
  envKnown.resolver.begin(freshId);
  var knownPick = null;
  envKnown.resolver.next(freshId, function (error, pick) { knownPick = pick; });
  same('next: a known-bad candidate is skipped while an untried one exists',
    [envKnown.xhr.calls.length, envKnown.xhr.calls[0], knownPick && knownPick.url],
    [1, 'https://h/fresh.m3u8', 'https://h/fresh.m3u8']);

  var storeBroken = makeStorage();
  storeBroken.data[KEY] = '{not json';
  var envBroken = mk(okHandler, storeBroken);
  envBroken.resolver.ingest([{ id: 'a', name: 'A', group: 'G', streams: { '720': 'https://h/x.m3u8' } }]);
  var brokenPick = null;
  envBroken.resolver.next(envBroken.resolver.list()[0].id, function (error, pick) {
    brokenPick = pick;
  });
  same('persistence: corrupt JSON does not break probing', brokenPick && brokenPick.status, 'ok');
  truthy('persistence: corrupt JSON is overwritten with a valid schema',
    storedJson(envBroken.store, KEY).v === 1);

  var storeDenied = makeStorage();
  storeDenied.failGet = true;
  storeDenied.failSet = true;
  var envDenied = mk(okHandler, storeDenied);
  envDenied.resolver.ingest([{ id: 'a', name: 'A', group: 'G', streams: { '720': 'https://h/x.m3u8' } }]);
  var deniedPick = null;
  envDenied.resolver.next(envDenied.resolver.list()[0].id, function (error, pick) {
    deniedPick = pick;
  });
  same('persistence: storage exceptions never break the resolver',
    deniedPick && deniedPick.status, 'ok');

  var envIdem = mk();
  envIdem.resolver.ingest(variants);
  var idemFirst = envIdem.resolver.list()[0];
  envIdem.resolver.ingest(variants);
  var idemSecond = envIdem.resolver.list()[0];
  same('ingest: repeated ingest keeps the channel count',
    [idemFirst.candidates, idemSecond.candidates], [3, 3]);
  same('ingest: repeated ingest keeps the group id', idemSecond.id, idemFirst.id);
  same('ingest: repeated ingest keeps candidate count',
    streamsOf(envIdem, idemSecond.id).length, 3);
  same('list: two groups are listed deterministically',
    envCat.resolver.list().length, 2);
  same('get: unknown channel -> null', envIdem.resolver.get('ch:missing|'), null);
  same('get: known channel -> snapshot', envIdem.resolver.get(idemSecond.id).id, idemSecond.id);

  /* --- 7. рабочее состояние не теряется при слиянии имён ----------------- */
  var envKeep = mk(function (url) {
    if (url.indexOf('dead') >= 0) {
      return { status: 404, body: '' };
    }
    return { status: 200, body: PLAY };
  });
  var keepFirst = [
    { id: 'a', name: 'НТВ', group: 'Федеральные', streams: { '720': 'https://h/dead.m3u8' } },
    { id: 'b', name: 'НТВ HD', group: 'Федеральные', streams: { '480': 'https://h/live.m3u8' } }
  ];
  envKeep.resolver.ingest(keepFirst);
  var keepId = envKeep.resolver.list()[0].id;
  var keepPick = null;
  envKeep.resolver.next(keepId, function (error, pick) { keepPick = pick; });
  same('merge: a working candidate is found across merged entries',
    keepPick && keepPick.url, 'https://h/live.m3u8');
  envKeep.resolver.ingest([keepFirst[1], keepFirst[0]]);
  var keepStreams = streamsOf(envKeep, keepId);
  same('merge: reversed re-ingest keeps both candidates', keepStreams.length, 2);
  same('merge: reversed re-ingest keeps the working status',
    candidateByUrl(envKeep, keepId, 'https://h/live.m3u8').status, 'ok');
  same('merge: reversed re-ingest keeps last-good', envKeep.resolver.lastGood(keepId),
    'https://h/live.m3u8');

  return summary();
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждая мутация — одна точечная правка исходника. Если после неё
 * набор остался зелёным, значит проверки не проверяют это место.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'names are compared case-sensitively',
    search: "    var out = collapse(raw.toLowerCase().replace(/ё/g, 'е'));",
    replace: '    var out = collapse(raw.replace(/ё/g, \'е\'));'
  },
  {
    name: 'ё and е are not folded',
    search: "    var out = collapse(raw.toLowerCase().replace(/ё/g, 'е'));",
    replace: '    var out = collapse(raw.toLowerCase());'
  },
  {
    name: 'trailing quality markers are not stripped',
    search: "      out = out.replace(QUALITY_TAIL, '');",
    replace: '      out = out;'
  },
  {
    name: 'the leading channel number is not stripped',
    search: "    out = out.replace(/^\\d{1,4} /, '');",
    replace: '    out = out;'
  },
  {
    name: 'category is dropped from the identity',
    search: "        groupId = 'ch:' + normName + '|' + normCategory;",
    replace: "        groupId = 'ch:' + normName;"
  },
  {
    name: 'the first name wins instead of the deterministic shortest',
    search: '    if (best === null) {\n      return true;\n    }',
    replace: '    if (best === null) {\n      return true;\n    }\n    return false;'
  },
  {
    name: 'duplicate URLs are kept twice',
    search: '      if (existing) {',
    replace: '      if (false) {'
  },
  {
    name: 'the dedupe collapse drops every candidate',
    search: '      group.candidates.push(candidate);',
    replace: '      group.candidates.length = group.candidates.length;'
  },
  {
    name: 'the best quality of a duplicate URL is lost',
    search: '        if (item.quality > existing.quality) {\n          existing.quality = item.quality;\n        }',
    replace: '        existing.quality = existing.quality;'
  },
  {
    name: 'a non-2xx response is probed as a playlist',
    search: '        if (http >= 200 && http < 300) {',
    replace: '        if (http >= 0) {'
  },
  {
    name: 'the #EXTM3U header is not validated',
    search: '    if (value.slice(0, PLAYLIST_HEAD.length) !== PLAYLIST_HEAD) {',
    replace: '    if (false) {'
  },
  {
    name: 'a timeout is reported as a network failure',
    search: "      xhr.ontimeout = function () { finish('timeout', 0); };",
    replace: "      xhr.ontimeout = function () { finish('fail', 0); };"
  },
  {
    name: 'last-good is not prioritised',
    search: '        var ag = a.url === group.lastGood;\n        var bg = b.url === group.lastGood;\n        if (ag !== bg) {\n          return ag ? -1 : 1;\n        }',
    replace: '        var ag = a.url === group.lastGood;\n        var bg = b.url === group.lastGood;'
  },
  {
    name: 'attempted candidates are never marked',
    search: '        candidate.attempted = true;',
    replace: '        candidate.attempted = false;'
  },
  {
    name: 'known-bad candidates are probed again immediately',
    search: '        if (!candidate.attempted && !BAD_STATUS[candidate.status]) {',
    replace: '        if (!candidate.attempted) {'
  },
  {
    name: 'the pinned stream is not prioritised',
    search: '        var ap = a.url === group.pin;\n        var bp = b.url === group.pin;\n        if (ap !== bp) {\n          return ap ? -1 : 1;\n        }',
    replace: '        var ap = a.url === group.pin;\n        var bp = b.url === group.pin;'
  },
  {
    name: 'candidate statuses are not persisted',
    search: "        if (candidate.status !== 'untried' && candidate.status !== 'probing') {",
    replace: '        if (false) {'
  },
  {
    name: 'reset leaves candidate statuses intact',
    search: "        candidate.status = 'untried';\n        candidate.httpStatus = 0;",
    replace: '        candidate.status = candidate.status;\n        candidate.httpStatus = 0;'
  },
  {
    name: 'a playback failure keeps last-good',
    search: "      if (group.lastGood === target) {\n        group.lastGood = '';\n      }",
    replace: "      if (false) {\n        group.lastGood = '';\n      }"
  },
  {
    name: 'a foreign schema version is accepted',
    search: "    if (!data || typeof data !== 'object' || data.v !== SCHEMA) {",
    replace: "    if (!data || typeof data !== 'object') {"
  },
  {
    name: 'non-HTTP candidate URLs are accepted',
    search: '    if (!url || url.length > MAX_URL || !HTTP_URL.test(url)) {',
    replace: '    if (!url || url.length > MAX_URL) {'
  },
  {
    name: 'the pin is not persisted',
    search: '      var record = { lastGood: group.lastGood, pin: group.pin, candidates: {}, u: now() };',
    replace: "      var record = { lastGood: group.lastGood, pin: '', candidates: {}, u: now() };"
  },
  {
    name: 'the persisted HTTP status is dropped',
    search: '            h: candidate.httpStatus,',
    replace: '            h: 0,'
  },
  {
    name: 'a successful probe does not set last-good',
    search: '          if (candidate.status === \'ok\') {\n            group.lastGood = candidate.url;\n          }',
    replace: '          if (candidate.status === \'ok\') {\n            group.lastGood = group.lastGood;\n          }'
  },
  {
    name: "probeMode 'none' still probes",
    search: "        if (probeMode === 'none') {",
    replace: '        if (false) {'
  },
  {
    name: 'a trusted last-good candidate is re-probed',
    search: "        if (candidate.status === 'ok' && candidate.checkedAt > 0 &&\n            (now() - candidate.checkedAt) < trustOkMs) {",
    replace: '        if (false) {'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.checks + ' checks');
  var index;
  if (base.failed !== 0) {
    ok = false;
    for (index = 0; index < base.failures.length; index++) {
      console.log('  ' + base.failures[index]);
    }
  }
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
      console.log('SABOTAGE PASS: ' + mutation.name + ' (module throws: ' + error.message + ')');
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

var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(source);
  console.log('checks: ' + result.checks + ', passed: ' + result.passed +
    ', failed: ' + result.failed);
  var failureIndex;
  for (failureIndex = 0; failureIndex < result.failures.length; failureIndex++) {
    console.log('FAIL ' + result.failures[failureIndex]);
  }
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
