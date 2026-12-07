/*
 * tests/epglive.test.js — проверка js/epglive.js без зависимостей.
 * Запуск:  node tests/epglive.test.js ./js/epglive.js
 *          (второй путь необязателен: ./js/epg.js)
 * Саботаж: node tests/epglive.test.js ./js/epglive.js --self-test
 *          (каждая мутация исходника ОБЯЗАНА уронить хотя бы одну проверку)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Модуль грузится в vm с пустым window: DOM на этапе загрузки не нужен.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var positionals = [];
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    positionals.push(ARGS[argIndex]);
  }
}
var MODULE_PATH = path.resolve(positionals[0] || './js/epglive.js');
/* epg.js ищем рядом с модулем: при запуске с абсолютным путём из другого
   каталога относительный './js/epg.js' уже не существует. */
var EPG_PATH = positionals[1] ?
  path.resolve(positionals[1]) :
  path.join(path.dirname(MODULE_PATH), 'epg.js');
var MODULE_SOURCE = fs.readFileSync(MODULE_PATH, 'utf8');
var EPG_SOURCE = fs.readFileSync(EPG_PATH, 'utf8');

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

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

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function makeStorage() {
  var data = {};
  return {
    getItem: function (key) {
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem: function (key, value) {
      data[key] = String(value);
    },
    removeItem: function (key) {
      delete data[key];
    }
  };
}

/* localStorage-подобное хранилище с length/key: модуль убирает старые
   ключи orbit.epg.v1.* и orbit.epg.v2.* только если storage их перечисляет. */
function makeKeyedStorage() {
  var data = {};
  var api = {
    length: 0,
    getItem: function (key) {
      return hasOwn(data, key) ? data[key] : null;
    },
    setItem: function (key, value) {
      if (!hasOwn(data, key)) {
        api.length = api.length + 1;
      }
      data[key] = String(value);
    },
    removeItem: function (key) {
      if (hasOwn(data, key)) {
        delete data[key];
        api.length = api.length - 1;
      }
    },
    key: function (index) {
      var keys = [];
      var name;
      for (name in data) {
        if (hasOwn(data, name)) {
          keys.push(name);
        }
      }
      return index >= 0 && index < keys.length ? keys[index] : null;
    }
  };
  return api;
}

/* Загрузка с дополнительными глобалами песочницы (например, FakeXhr). */
function loadExtra(source, globals) {
  var sandbox = { window: {}, console: console };
  var name;
  for (name in globals) {
    if (hasOwn(globals, name)) {
      sandbox[name] = globals[name];
    }
  }
  vm.runInNewContext(EPG_SOURCE, sandbox, { filename: 'js/epg.js' });
  vm.runInNewContext(source, sandbox, { filename: 'js/epglive.js' });
  return sandbox.window.OrbitEpgLive;
}

/* Минимальный XMLHttpRequest: тест сам решает, какое событие и в каком
   порядке выстрелит (спека XHR при таймауте сначала даёт readyState 4,
   status 0, и только потом событие timeout). */
function FakeXhr() {
  this.timeout = 0;
  this.status = 0;
  this.responseText = '';
  this.readyState = 0;
  this.sent = false;
  FakeXhr.last = this;
}

FakeXhr.prototype.open = function (method, url, async) {
  this.method = method;
  this.url = url;
  this.async = async;
};

FakeXhr.prototype.send = function () {
  this.sent = true;
};

function loadPair(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(EPG_SOURCE, sandbox, { filename: 'js/epg.js' });
  vm.runInNewContext(source, sandbox, { filename: 'js/epglive.js' });
  return { live: sandbox.window.OrbitEpgLive, epg: sandbox.window.OrbitEpg };
}

function loadBare(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: 'js/epglive.js' });
  return sandbox.window.OrbitEpgLive;
}

/* ---------------------------------------------------------------------------
 * Фикстуры. Всё в UTC, чтобы окна и границы считались без сюрпризов.
 * Полный список программ (7):
 *   08:00-09:00  ntv  Ранняя передача
 *   09:00-10:30  ntv  Перед эфиром
 *   11:00-13:00  fx   FX утро
 *   11:30-12:30  ntv  Noon News / Дневные новости (en + ru)
 *   12:30-13:30  ntv  После новостей
 *   13:30-15:00  ntv  Дневной сериал
 *   15:00-16:00  ntv  Поздняя передача
 * ------------------------------------------------------------------------ */
var H = 3600000;
var NOW = Date.UTC(2026, 10, 29, 12, 0, 0);
var T0800 = Date.UTC(2026, 10, 29, 8, 0, 0);
var T0900 = Date.UTC(2026, 10, 29, 9, 0, 0);
var T1030 = Date.UTC(2026, 10, 29, 10, 30, 0);
var T1100 = Date.UTC(2026, 10, 29, 11, 0, 0);
var T1130 = Date.UTC(2026, 10, 29, 11, 30, 0);
var T1230 = Date.UTC(2026, 10, 29, 12, 30, 0);

var XMLTV = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<tv date="20261129">',
  '  <channel id="ntv"><display-name>НТВ</display-name><display-name>NTV</display-name></channel>',
  '  <channel id="fx"><display-name>FX</display-name></channel>',
  '  <programme start="20261129080000 +0000" stop="20261129090000 +0000" channel="ntv">',
  '    <title>Ранняя передача</title>',
  '  </programme>',
  '  <programme start="20261129090000 +0000" stop="20261129103000 +0000" channel="ntv">',
  '    <title>Перед эфиром</title>',
  '  </programme>',
  '  <programme start="20261129113000 +0000" stop="20261129123000 +0000" channel="ntv">',
  '    <title lang="en">Noon News</title>',
  '    <title lang="ru">Дневные новости</title>',
  '    <desc>Описание</desc>',
  '  </programme>',
  '  <programme start="20261129123000 +0000" stop="20261129133000 +0000" channel="ntv">',
  '    <title>После новостей</title>',
  '  </programme>',
  '  <programme start="20261129133000 +0000" stop="20261129150000 +0000" channel="ntv">',
  '    <title>Дневной сериал</title>',
  '  </programme>',
  '  <programme start="20261129150000 +0000" stop="20261129160000 +0000" channel="ntv">',
  '    <title>Поздняя передача</title>',
  '  </programme>',
  '  <programme start="20261129110000 +0000" stop="20261129130000 +0000" channel="fx">',
  '    <title>FX утро</title>',
  '  </programme>',
  '</tv>'
].join('\n');

var CACHE_URL = 'https://epg.example/guide.xml';
var GZ_URL = 'https://epg.example/guide.xml.gz';
/* Задокументированный адрес LAN-прокси: снаружи .gz, но тело уже распаковано. */
var PROXY_EPG_URL = 'http://192.168.1.10:4567/proxy?url=' +
  encodeURIComponent('https://iptvx.one/epg/epg.xml.gz');
var M3U = '#EXTM3U url-tvg="https://m3u.example/epg.xml"\n' +
  '#EXTINF:-1 tvg-id="ntv",НТВ\nhttp://cdn.example/ntv.m3u8';

/* ---------------------------------------------------------------------------
 * Набор проверок. Печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(loaded, bare, source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var live = loaded && loaded.live;
  var epg = loaded && loaded.epg;
  var codeSource = source || MODULE_SOURCE;

  var api = ['chooseUrl', 'cacheKey', 'isFresh', 'isGzipUrl', 'applyToChannels',
    'serialize', 'parseCache', 'create'];
  var i;
  for (i = 0; i < api.length; i++) {
    check(live && typeof live[api[i]] === 'function',
      'API ' + api[i] + ' exists',
      'typeof = ' + typeof (live && live[api[i]]));
  }
  if (!live || typeof live.create !== 'function' || !epg) {
    return summary();
  }

  /* --- 1. Модуль без OrbitEpg ------------------------------------------- */
  truthy('module loads in a window without DOM/OrbitEpg',
    bare && typeof bare.chooseUrl === 'function' && typeof bare.create === 'function');
  same('bare chooseUrl: explicit url survives without OrbitEpg',
    bare.chooseUrl('', 'https://explicit.example/e.xml'), 'https://explicit.example/e.xml');
  same('bare chooseUrl: no parser and no explicit -> empty',
    bare.chooseUrl(M3U, ''), '');
  var bareChannels = [{ id: 'ntv', name: 'НТВ' }];
  same('bare applyToChannels -> 0 and channels untouched',
    [bare.applyToChannels(bareChannels, { channels: [], programmes: [] }, NOW),
      bareChannels[0].epg === undefined], [0, true]);
  var bareResult = null;
  var bareRequests = 0;
  bare.create({
    url: 'https://explicit.example/e.xml',
    request: function (u, cb) { bareRequests++; cb(null, XMLTV); },
    storage: null,
    now: function () { return NOW; }
  }).refresh(function (r) { bareResult = r; });
  same('bare refresh -> no-parser, request not called',
    [bareResult && bareResult.ok, bareResult && bareResult.error, bareRequests],
    [false, 'no-parser', 0]);

  /* --- 2. chooseUrl ----------------------------------------------------- */
  same('chooseUrl: explicit https wins over M3U',
    live.chooseUrl(M3U, 'https://explicit.example/guide.xml'),
    'https://explicit.example/guide.xml');
  same('chooseUrl: explicit http wins',
    live.chooseUrl('', 'http://explicit.example/guide.xml'),
    'http://explicit.example/guide.xml');
  same('chooseUrl: falls back to url-tvg',
    live.chooseUrl(M3U, ''), 'https://m3u.example/epg.xml');
  same('chooseUrl: non-http explicit ignored',
    live.chooseUrl(M3U, 'ftp://bad.example/e.xml'), 'https://m3u.example/epg.xml');
  same('chooseUrl: trims explicit url',
    live.chooseUrl('', '  https://trim.example/e.xml  '), 'https://trim.example/e.xml');
  same('chooseUrl: no sources -> empty',
    [live.chooseUrl('', ''), live.chooseUrl(null, null)], ['', '']);
  same('chooseUrl: junk m3u -> empty', live.chooseUrl({ bad: true }, ''), '');
  /* XHR не читает gzip: если в url-tvg перечислен и .gz, и обычный XML,
     берём второй, иначе телепрограмма не загрузится никогда. */
  var M3U_GZ = '#EXTM3U url-tvg="https://m3u.example/epg.xml.gz,https://m3u.example/epg.xml"\n' +
    '#EXTINF:-1,НТВ\nhttp://x/1.m3u8';
  same('chooseUrl: skips .gz when a plain xml is listed',
    live.chooseUrl(M3U_GZ, ''), 'https://m3u.example/epg.xml');
  same('chooseUrl: lone .gz is still returned',
    live.chooseUrl('#EXTM3U url-tvg="https://m3u.example/epg.xml.gz"', ''),
    'https://m3u.example/epg.xml.gz');
  /* Прокси в query содержит target .xml.gz, но отдаёт обычный XML —
     он не должен считаться gzip и должен выбираться первым. */
  same('chooseUrl: proxy url with a .gz target is preferred as plain xml',
    live.chooseUrl('#EXTM3U url-tvg="' + PROXY_EPG_URL + '"', ''), PROXY_EPG_URL);

  /* --- 3. cacheKey ------------------------------------------------------ */
  var keyA = live.cacheKey('https://a.example/e.xml');
  var keyB = live.cacheKey('https://b.example/e.xml');
  truthy('cacheKey: non-empty string',
    typeof keyA === 'string' && keyA.length > 5, 'got ' + typeof keyA);
  same('cacheKey: stable for same url', live.cacheKey('https://a.example/e.xml'), keyA);
  truthy('cacheKey: different urls differ', keyA !== keyB, keyA + ' vs ' + keyB);
  truthy('cacheKey: versioned prefix',
    keyA.indexOf('orbit.epg.v2.') === 0, keyA);
  same('cacheKey: trims url', live.cacheKey('  https://a.example/e.xml '), keyA);
  var keyOffset120 = live.cacheKey('https://a.example/e.xml', 120);
  same('cacheKey: no offset equals offset 0',
    live.cacheKey('https://a.example/e.xml'), live.cacheKey('https://a.example/e.xml', 0));
  truthy('cacheKey: offset changes the key', keyA !== keyOffset120,
    keyA + ' vs ' + keyOffset120);
  same('cacheKey: offset is normalised (string/round)',
    live.cacheKey('https://a.example/e.xml', '120'), keyOffset120);
  truthy('cacheKey: negative offset differs from positive',
    live.cacheKey('https://a.example/e.xml', -120) !== keyOffset120);

  /* --- 4. isGzipUrl ----------------------------------------------------- */
  same('isGzipUrl: .gz true', live.isGzipUrl('https://cdn.example/epg.xml.gz'), true);
  same('isGzipUrl: uppercase + query true',
    live.isGzipUrl('https://cdn.example/epg.xml.GZ?token=1'), true);
  same('isGzipUrl: hash after .gz true',
    live.isGzipUrl('https://cdn.example/epg.gz#frag'), true);
  same('isGzipUrl: plain xml false',
    live.isGzipUrl('https://cdn.example/epg.xml'), false);
  same('isGzipUrl: .gz path segment false',
    live.isGzipUrl('https://cdn.example/epg.gz/file.xml'), false);
  same('isGzipUrl: junk false',
    [live.isGzipUrl(null), live.isGzipUrl(''), live.isGzipUrl(42)], [false, false, false]);
  /* Регрессия companion: target .gz живёт в query, тело — уже XML. */
  same('isGzipUrl: proxy url with a .gz target is not gzip',
    live.isGzipUrl(PROXY_EPG_URL), false);
  same('isGzipUrl: .gz before the query is still gzip',
    live.isGzipUrl('https://cdn.example/epg.xml.gz?url=a.gz'), true);

  /* --- 5. isFresh ------------------------------------------------------- */
  same('isFresh: age 0 is fresh', live.isFresh({ savedAt: NOW }, NOW, H), true);
  same('isFresh: age ttl-1 is fresh',
    live.isFresh({ savedAt: NOW - H + 1 }, NOW, H), true);
  same('isFresh: age exactly ttl is stale',
    live.isFresh({ savedAt: NOW - H }, NOW, H), false);
  same('isFresh: savedAt in the future is stale',
    live.isFresh({ savedAt: NOW + 1 }, NOW, H), false);
  same('isFresh: ttl 0 is always stale', live.isFresh({ savedAt: NOW }, NOW, 0), false);
  same('isFresh: junk meta is stale',
    [live.isFresh(null, NOW, H), live.isFresh({}, NOW, H),
      live.isFresh({ savedAt: 'x' }, NOW, H)], [false, false, false]);
  same('isFresh: junk now is stale', live.isFresh({ savedAt: NOW }, NaN, H), false);

  /* --- 6. serialize / parseCache --------------------------------------- */
  var parsed = epg.parseXmltv(XMLTV);
  same('fixture: all programmes parsed', parsed.programmes.length, 7);
  var json = live.serialize(parsed, { savedAt: NOW, url: CACHE_URL });
  truthy('serialize: returns a json string',
    typeof json === 'string' && json.length > 20, 'got ' + typeof json);
  var back = live.parseCache(json);
  truthy('parseCache: roundtrip returns an object', !!back);
  same('cache: schema version is 2', JSON.parse(json).v, 2);
  same('cache: channels stored as compact arrays',
    JSON.parse(json).channels[0], ['ntv', ['НТВ', 'NTV']]);
  same('cache: programme stored as compact array',
    JSON.parse(json).programmes[0], ['ntv', T0800, T0900, 'Ранняя передача']);
  same('cache: savedAt roundtrip', back.savedAt, NOW);
  /* В кеше URL не хранится: у Xtream в нём username/password, а
     localStorage на телевизоре переживает приложение. */
  same('cache: url is not persisted', JSON.parse(json).url, undefined);
  same('cache: parsed cache has no url', back.url, undefined);
  same('cache: channels roundtrip', back.channels, parsed.channels);
  same('cache: programme count roundtrip', back.programmes.length, 7);
  same('cache: programme fields roundtrip',
    [back.programmes[2].channel, back.programmes[2].start, back.programmes[2].stop,
      back.programmes[2].title], ['ntv', T1130, T1230, 'Noon News']);
  same('cache: version field in parsed result', back.version, 2);

  /* Rich-поля и сдвиг — в том же компактном кеше. Обычная программа без
     них остаётся массивом из 4 элементов и не раздувает квоту. */
  same('cache: plain programme stays a 4-element array',
    JSON.parse(json).programmes[0].length, 4);
  same('cache: parsed plain programme has default rich fields',
    [back.programmes[0].subTitle, back.programmes[0].episode,
      back.programmes[0].isNew, back.programmes[0].isRepeat],
    ['', '', false, false]);
  var richProgramme = {
    channel: 'r', start: NOW, stop: NOW + H, title: 'Матч',
    subTitle: 'A at B', episode: 'S1 E2',
    isNew: true, isLive: false, isPremiere: true, isRepeat: false
  };
  var richJson = live.serialize(
    { channels: [], programmes: [richProgramme] },
    { savedAt: NOW, offsetMinutes: 120 });
  var richCache = live.parseCache(richJson);
  same('cache: offset persisted',
    [JSON.parse(richJson).o, richCache.offsetMinutes], [120, 120]);
  same('cache: rich fields roundtrip',
    [richCache.programmes[0].subTitle, richCache.programmes[0].episode,
      richCache.programmes[0].isNew, richCache.programmes[0].isLive,
      richCache.programmes[0].isPremiere, richCache.programmes[0].isRepeat],
    ['A at B', 'S1 E2', true, false, true, false]);
  same('cache: rich fields are optional trailing elements',
    JSON.parse(richJson).programmes[0].length, 7);
  var negOffsetJson = live.serialize(
    { channels: [], programmes: [] }, { savedAt: NOW, offsetMinutes: -30 });
  same('cache: negative offset persisted',
    live.parseCache(negOffsetJson).offsetMinutes, -30);
  var junkFlags = live.parseCache(JSON.stringify({
    v: 2, savedAt: 1, o: 0, channels: [],
    programmes: [['c', 1, 2, 'T', '', '', 99]]
  }));
  same('parseCache: junk flag bits ignored',
    [junkFlags.programmes[0].isNew, junkFlags.programmes[0].isLive,
      junkFlags.programmes[0].isPremiere, junkFlags.programmes[0].isRepeat],
    [false, false, false, false]);

  var trickyCache = live.parseCache(live.serialize({
    channels: [{ id: 'q', names: ['Канал "Q"'] }],
    programmes: [{ channel: 'q', start: NOW, stop: NOW + H, title: 'Он сказал "да" & ушёл \\' }]
  }, { savedAt: NOW, url: 'u' }));
  same('cache: quotes/backslashes/UTF-8 roundtrip',
    [trickyCache.channels[0].names[0], trickyCache.programmes[0].title],
    ['Канал "Q"', 'Он сказал "да" & ушёл \\']);

  var windowJson = live.serialize(parsed, {
    savedAt: NOW, url: CACHE_URL, from: NOW - 2 * H, to: NOW + 2 * H
  });
  same('serialize: keeps only window programmes',
    live.parseCache(windowJson).programmes.length, 5);
  var fromJson = live.serialize(parsed, { savedAt: NOW, from: T1030 });
  same('serialize: programme ending at window start dropped',
    live.parseCache(fromJson).programmes.length, 5);
  var toJson = live.serialize(parsed, { savedAt: NOW, to: T1130 });
  same('serialize: programme starting at window end dropped',
    live.parseCache(toJson).programmes.length, 3);
  same('serialize: junk epg -> empty string', live.serialize(null, null), '');
  var emptyCache = live.parseCache(live.serialize(
    { channels: [], programmes: [] }, { savedAt: NOW, url: '' }));
  same('serialize: empty epg is a valid cache',
    [emptyCache !== null, emptyCache.programmes.length], [true, 0]);

  same('parseCache: broken json -> null', live.parseCache('{"v":2,'), null);
  same('parseCache: empty string -> null', live.parseCache(''), null);
  same('parseCache: non-string -> null',
    [live.parseCache(null), live.parseCache(undefined), live.parseCache(42)],
    [null, null, null]);
  same('parseCache: json null -> null', live.parseCache('null'), null);
  same('parseCache: array root -> null', live.parseCache('[]'), null);
  same('parseCache: old v1 schema rejected',
    live.parseCache(JSON.stringify({
      v: 1, savedAt: 1, url: '', channels: [], programmes: []
    })), null);
  same('parseCache: future schema version -> null',
    live.parseCache(JSON.stringify({
      v: 3, savedAt: 1, url: '', channels: [], programmes: []
    })), null);
  same('parseCache: missing programmes -> null',
    live.parseCache(JSON.stringify({ v: 2, savedAt: 1, url: '', channels: [] })), null);
  same('parseCache: savedAt is not a number -> null',
    live.parseCache(JSON.stringify({
      v: 2, savedAt: 'now', url: '', channels: [], programmes: []
    })), null);
  /* array-like с length:1e9 раньше крутил цикл миллиард раз на старте ТВ. */
  same('parseCache: array-like lengths without arrays -> null',
    live.parseCache(JSON.stringify({
      v: 2, savedAt: 1, channels: { length: 1000000000 }, programmes: []
    })), null);
  same('parseCache: non-string programme channel skipped',
    live.parseCache(JSON.stringify({
      v: 2, savedAt: 1, channels: [], programmes: [[{ id: 'x' }, 1, 2, 'T']]
    })).programmes.length, 0);
  var oversizedCache = { v: 2, savedAt: 1, channels: [], programmes: [] };
  for (i = 0; i < 40001; i++) {
    oversizedCache.programmes.push(['c', 1, 2]);
  }
  same('parseCache: implausible programme count -> null',
    live.parseCache(JSON.stringify(oversizedCache)), null);

  var dirty = live.parseCache(JSON.stringify({
    v: 2,
    savedAt: 5,
    url: 'u',
    channels: [['ok', ['N']], null, [], ['', ['X']]],
    programmes: [['ok', 1, 2, 'T'], null, ['ok', 'bad', 2, 'X'], ['ok', 5, 6]]
  }));
  same('parseCache: skips malformed channel entries', dirty.channels.length, 1);
  same('parseCache: skips malformed programme entries', dirty.programmes.length, 2);
  same('parseCache: missing title -> empty string', dirty.programmes[1].title, '');
  var backwards = live.parseCache(JSON.stringify({
    v: 2, savedAt: 5, url: '', channels: [],
    programmes: [['ok', 10, 5, 'T']]
  }));
  same('parseCache: stop before start clamped', backwards.programmes[0].stop, 10);

  /* --- 7. applyToChannels ---------------------------------------------- */
  var channels = [
    { id: 'ntv', name: 'НТВ', tvgId: 'ntv' },
    { id: 'by-name', name: 'НТВ', tvgId: '' },
    { id: 'fx', name: 'FX HD', tvgId: 'fx' },
    { id: 'unmatched', name: 'Неизвестный', tvgId: '' },
    { id: 'static', name: 'Static', tvgId: '', epg: { title: 'Статическая программа' } }
  ];
  var matched = live.applyToChannels(channels, parsed, NOW);
  same('apply: matched count by tvg-id and name', matched, 3);
  same('apply: title is the current programme', channels[0].epg.title, 'Noon News');
  same('apply: now programme attached',
    [channels[0].epg.now.title, channels[0].epg.now.start], ['Noon News', T1130]);
  same('apply: next programme attached',
    [channels[0].epg.next.title, channels[0].epg.next.start], ['После новостей', T1230]);
  same('apply: channelId set', channels[0].epg.channelId, 'ntv');
  same('apply: matches by display-name', channels[1].epg.title, 'Noon News');
  same('apply: matches fx by tvg-id',
    [channels[2].epg.channelId, channels[2].epg.title], ['fx', 'FX утро']);
  same('apply: unmatched without epg -> empty/null',
    [channels[3].epg.title, channels[3].epg.now, channels[3].epg.next,
      channels[3].epg.channelId], ['', null, null, '']);
  same('apply: unmatched keeps static title',
    channels[4].epg.title, 'Статическая программа');

  var boundary = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  live.applyToChannels(boundary, parsed, T1230);
  same('apply: exact stop/start boundary moves now to the next programme',
    [boundary[0].epg.now.title, boundary[0].epg.next.title],
    ['После новостей', 'Дневной сериал']);
  var gap = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv', epg: { title: 'Статика' } }];
  live.applyToChannels(gap, parsed, T1100);
  same('apply: gap -> now null', gap[0].epg.now, null);
  same('apply: gap -> next upcoming',
    gap[0].epg.next && gap[0].epg.next.title, 'Noon News');
  same('apply: gap -> falls back to static title', gap[0].epg.title, 'Статика');
  var zeroChannels = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  live.applyToChannels(zeroChannels, {
    channels: parsed.channels,
    programmes: [{ channel: 'ntv', start: T1130, stop: T1130, title: 'Ноль' }]
  }, T1130);
  same('apply: zero-length programme is not now', zeroChannels[0].epg.now, null);
  same('apply: junk inputs -> 0',
    [live.applyToChannels(null, parsed, NOW), live.applyToChannels([null, 7], {}, NOW)],
    [0, 0]);

  /* XMLTV без <channel> (DTD: channel*) — программы всё равно находятся
     по tvg-id, затем по id канала. */
  var channelLess = [
    { id: 'ntv', name: 'НТВ', tvgId: 'ntv' },
    { id: 'fx', name: 'FX', tvgId: '' }
  ];
  same('apply: XMLTV without <channel> falls back to programme ids',
    [live.applyToChannels(channelLess, { channels: [], programmes: parsed.programmes }, NOW),
      channelLess[0].epg.title, channelLess[1].epg.title],
    [2, 'Noon News', 'FX утро']);
  /* Ключ канала в XMLTV в верхнем регистре, tvg-id — в нижнем. */
  var upperModel = {
    channels: [{ id: 'UPPER', names: ['U'] }],
    programmes: [{ channel: 'UPPER', start: T1130, stop: T1230, title: 'Up' }]
  };
  var upperTvg = [{ id: 'x', name: 'X', tvgId: 'upper' }];
  same('apply: tvg-id matches case-insensitively',
    [live.applyToChannels(upperTvg, upperModel, NOW), upperTvg[0].epg.channelId],
    [1, 'UPPER']);

  /* Индекс программ строится один раз: проверяем корректность на объёме,
     где старый перебор channels*programmes был бы квадратичным. */
  var manyChannels = [];
  var manyProgrammes = [];
  var manyIndex;
  var manySlot;
  for (manyIndex = 0; manyIndex < 200; manyIndex++) {
    manyChannels.push({
      id: 'ch' + manyIndex, name: 'CH ' + manyIndex, tvgId: 'ch' + manyIndex
    });
    for (manySlot = 0; manySlot < 20; manySlot++) {
      manyProgrammes.push({
        channel: 'ch' + manyIndex,
        start: NOW - 10 * H + manySlot * H,
        stop: NOW - 10 * H + (manySlot + 1) * H,
        title: 'ch' + manyIndex + ':' + manySlot
      });
    }
  }
  same('apply: many channels matched via index',
    live.applyToChannels(manyChannels, { channels: [], programmes: manyProgrammes }, NOW), 200);
  same('apply: many channels keep correct now/next',
    [manyChannels[0].epg.title, manyChannels[137].epg.title, manyChannels[199].epg.title],
    ['ch0:10', 'ch137:10', 'ch199:10']);

  /* --- 8. create: успешная загрузка, окно, кеш, статус ------------------ */
  var storage = makeStorage();
  var updates = [];
  var requested = '';
  var refreshCalls = 0;
  var controller = live.create({
    url: CACHE_URL,
    request: function (u, cb) { requested = u; cb(null, XMLTV); },
    storage: storage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    onUpdate: function (e, m) { updates.push({ epg: e, meta: m }); }
  });
  var first = null;
  controller.refresh(function (r) { refreshCalls++; first = r; });
  same('create: refresh calls done once', refreshCalls, 1);
  same('create: refresh ok / no error / network',
    [first.ok, first.error, first.fromCache], [true, '', false]);
  same('create: refresh count is the window size', first.count, 5);
  same('create: request got the configured url', requested, CACHE_URL);
  same('create: onUpdate called once', updates.length, 1);
  same('create: onUpdate gets the filtered epg', updates[0].epg.programmes.length, 5);
  same('create: onUpdate meta',
    [updates[0].meta.savedAt, updates[0].meta.url, updates[0].meta.fromCache],
    [NOW, CACHE_URL, false]);
  var stored = storage.getItem(live.cacheKey(CACHE_URL));
  truthy('create: cache written to storage',
    typeof stored === 'string' && stored.length > 20);
  same('create: cache holds the filtered window',
    live.parseCache(stored).programmes.length, 5);

  var st = controller.status();
  same('status: after refresh',
    [st.hasData, st.fromCache, st.savedAt, st.programmes, st.channels, st.cached, st.error],
    [true, false, NOW, 5, 2, true, '']);
  same('status: cache key', st.key, live.cacheKey(CACHE_URL));
  same('status: url', st.url, CACHE_URL);

  var liveChannels = [
    { id: 'ntv', name: 'НТВ', tvgId: 'ntv' },
    { id: 'fx', name: 'FX', tvgId: 'fx' }
  ];
  same('create: apply uses fetched data', controller.apply(liveChannels), 2);
  same('create: apply sets live titles',
    [liveChannels[0].epg.title, liveChannels[1].epg.title],
    ['Noon News', 'FX утро']);

  /* --- 9. свежий кеш, TTL ---------------------------------------------- */
  var cacheRequests = 0;
  var controller2 = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cacheRequests++; cb('network-down', ''); },
    storage: storage,
    now: function () { return NOW + 60000; },
    ttlMs: H
  });
  var second = null;
  controller2.refresh(function (r) { second = r; });
  same('cache: fresh cache served without network',
    [second.ok, second.fromCache, cacheRequests], [true, true, 0]);
  same('cache: fresh cache count', second.count, 5);
  var cachedChannels = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  same('cache: apply from fresh cache',
    [controller2.apply(cachedChannels), cachedChannels[0].epg.title],
    [1, 'Noon News']);

  var expiredRequests = 0;
  var controller3 = live.create({
    url: CACHE_URL,
    request: function (u, cb) { expiredRequests++; cb('network-down', ''); },
    storage: storage,
    now: function () { return NOW + H; },
    ttlMs: H
  });
  var third = null;
  controller3.refresh(function (r) { third = r; });
  same('cache: age exactly ttl -> network call',
    [third.ok, third.error, expiredRequests], [false, 'network-down', 1]);
  same('cache: stale cache still usable after failed refresh',
    [controller3.status().hasData, controller3.status().programmes], [true, 5]);

  /* Приложение узнаёт EPG только через onUpdate: старый кеш обязан быть
     отдан и при неудачном refresh, а не молча лежать в состоянии. */
  var staleUpdates = [];
  var staleController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb('net-down', ''); },
    storage: storage,
    now: function () { return NOW + H; },
    ttlMs: H,
    onUpdate: function (e, m) { staleUpdates.push({ epg: e, meta: m }); }
  });
  var staleResult = null;
  staleController.refresh(function (r) { staleResult = r; });
  same('stale: cache delivered via onUpdate when refresh fails',
    [staleUpdates.length,
      staleUpdates[0] && staleUpdates[0].epg.programmes.length,
      staleUpdates[0] && staleUpdates[0].meta.fromCache,
      staleUpdates[0] && staleUpdates[0].meta.error],
    [1, 5, true, 'net-down']);
  same('stale: failed refresh reports fromCache from state',
    [staleResult.ok, staleResult.error, staleResult.fromCache],
    [false, 'net-down', true]);

  /* --- 9b. сдвиг источника в ключе кеша -------------------------------- */
  var offsetStorage = makeStorage();
  var offsetRequests = 0;
  function offsetControllerFor(minutes, request) {
    return live.create({
      url: CACHE_URL,
      offsetMinutes: minutes,
      request: request,
      storage: offsetStorage,
      now: function () { return NOW; },
      ttlMs: H
    });
  }
  var offsetFirst = null;
  offsetControllerFor(120, function (u, cb) { offsetRequests++; cb(null, XMLTV); })
    .refresh(function (r) { offsetFirst = r; });
  same('offset cache: network refresh ok',
    [offsetFirst.ok, offsetFirst.fromCache, offsetRequests], [true, false, 1]);
  var offsetStoredJson = offsetStorage.getItem(live.cacheKey(CACHE_URL, 120));
  truthy('offset cache: written under the offset key',
    typeof offsetStoredJson === 'string');
  same('offset cache: not under the zero-offset key',
    offsetStorage.getItem(live.cacheKey(CACHE_URL, 0)), null);
  var offsetCached = offsetStoredJson ? live.parseCache(offsetStoredJson) : null;
  same('offset cache: stored programmes are shifted',
    offsetCached ? [offsetCached.programmes[0].start, offsetCached.programmes[0].stop] : null,
    [T0800 + 2 * H, T0900 + 2 * H]);
  same('offset cache: offset is stored',
    offsetCached ? offsetCached.offsetMinutes : null, 120);

  var offsetSecond = null;
  var offsetSecondRequests = 0;
  offsetControllerFor(120, function (u, cb) {
    offsetSecondRequests++;
    cb('net-down', '');
  }).refresh(function (r) { offsetSecond = r; });
  same('offset cache: fresh cache served without network',
    [offsetSecond.ok, offsetSecond.fromCache, offsetSecondRequests], [true, true, 0]);

  var offsetThird = null;
  var offsetThirdRequests = 0;
  offsetControllerFor(0, function (u, cb) { offsetThirdRequests++; cb(null, XMLTV); })
    .refresh(function (r) { offsetThird = r; });
  same('offset cache: changed offset misses the old cache',
    [offsetThird.ok, offsetThird.fromCache, offsetThirdRequests], [true, false, 1]);
  truthy('offset cache: zero-offset key now written',
    typeof offsetStorage.getItem(live.cacheKey(CACHE_URL, 0)) === 'string');

  /* Карта OrbitEpg.setSourceOffset(url) даёт тот же сдвиг и ключ. */
  epg.clearSourceOffsets();
  epg.setSourceOffset(CACHE_URL, 60);
  var registryStorage = makeStorage();
  var registryResult = null;
  live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: registryStorage,
    now: function () { return NOW; },
    ttlMs: H
  }).refresh(function (r) { registryResult = r; });
  var registryStored = registryStorage.getItem(live.cacheKey(CACHE_URL, 60));
  same('offset cache: registry offset is applied',
    [registryResult.ok, typeof registryStored], [true, 'string']);
  same('offset cache: registry offset shifts programme times',
    registryStored ? live.parseCache(registryStored).programmes[0].start : null,
    T0800 + H);
  var explicitStorage = makeStorage();
  live.create({
    url: CACHE_URL,
    offsetMinutes: -30,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: explicitStorage,
    now: function () { return NOW; },
    ttlMs: H
  }).refresh(function () {});
  same('offset cache: explicit offset wins over the registry',
    [typeof explicitStorage.getItem(live.cacheKey(CACHE_URL, -30)),
      explicitStorage.getItem(live.cacheKey(CACHE_URL, 60))],
    ['string', null]);
  epg.clearSourceOffsets();

  /* Подмена сдвига в самом JSON: ключ верный, но payload врёт — читать
     такие времена нельзя, источник перечитывается. */
  var mismatchStorage = makeStorage();
  mismatchStorage.setItem(live.cacheKey(CACHE_URL, 0),
    live.serialize(parsed, { savedAt: NOW, offsetMinutes: 120 }));
  var mismatchRequests = 0;
  var mismatchResult = null;
  live.create({
    url: CACHE_URL,
    request: function (u, cb) { mismatchRequests++; cb(null, XMLTV); },
    storage: mismatchStorage,
    now: function () { return NOW; },
    ttlMs: H
  }).refresh(function (r) { mismatchResult = r; });
  same('offset cache: mismatched payload offset rejected',
    [mismatchResult.ok, mismatchResult.fromCache, mismatchRequests],
    [true, false, 1]);

  var clearStorage = makeStorage();
  var clearOffsetController = live.create({
    url: CACHE_URL,
    offsetMinutes: -30,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: clearStorage,
    now: function () { return NOW; },
    ttlMs: H
  });
  clearOffsetController.refresh(function () {});
  truthy('offset cache: clearCache fixture written',
    typeof clearStorage.getItem(live.cacheKey(CACHE_URL, -30)) === 'string');
  same('offset cache: clearCache removes the offset key',
    clearOffsetController.clearCache(), true);
  same('offset cache: offset key gone after clearCache',
    clearStorage.getItem(live.cacheKey(CACHE_URL, -30)), null);
  same('offset cache: status reports the offset',
    clearOffsetController.status().offsetMinutes, -30);

  var resetStorage = makeStorage();
  var resetController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb('net-down', ''); },
    storage: resetStorage,
    now: function () { return NOW; },
    ttlMs: H
  });
  resetController.refresh(function () {});
  same('error: last failure recorded', resetController.status().error, 'net-down');
  resetStorage.setItem(live.cacheKey(CACHE_URL),
    live.serialize(parsed, { savedAt: NOW }));
  var resetSecond = null;
  resetController.refresh(function (r) { resetSecond = r; });
  same('error: cleared by a successful fresh-cache serve',
    [resetSecond.ok, resetSecond.fromCache, resetController.status().error],
    [true, true, '']);

  /* --- 10. gzip --------------------------------------------------------- */
  var gzipRequests = 0;
  var gzipController = live.create({
    url: GZ_URL,
    request: function (u, cb) { gzipRequests++; cb(null, XMLTV); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H
  });
  var gzipResult = null;
  gzipController.refresh(function (r) { gzipResult = r; });
  same('gzip: refused without request',
    [gzipResult.ok, gzipResult.error, gzipRequests],
    [false, 'gzip-unsupported', 0]);

  var gzipStorage = makeStorage();
  gzipStorage.setItem(live.cacheKey(GZ_URL),
    live.serialize(parsed, { savedAt: NOW, url: GZ_URL }));
  var gzCacheRequests = 0;
  var gzipCached = live.create({
    url: GZ_URL,
    request: function (u, cb) { gzCacheRequests++; cb(null, XMLTV); },
    storage: gzipStorage,
    now: function () { return NOW; },
    ttlMs: H
  });
  var gzipCachedResult = null;
  gzipCached.refresh(function (r) { gzipCachedResult = r; });
  same('gzip: fresh cache checked before the gzip refusal',
    [gzipCachedResult.ok, gzipCachedResult.fromCache, gzCacheRequests],
    [true, true, 0]);

  /* --- 11. сохранение данных при ошибках -------------------------------- */
  var flakyStorage = makeStorage();
  var failing = false;
  var flakyController = live.create({
    url: CACHE_URL,
    request: function (u, cb) {
      if (failing) { cb('timeout', ''); } else { cb(null, XMLTV); }
    },
    storage: flakyStorage,
    now: function () { return NOW; },
    ttlMs: 0,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var flakyFirst = null;
  flakyController.refresh(function (r) { flakyFirst = r; });
  same('preserve: first refresh ok', [flakyFirst.ok, flakyFirst.count], [true, 5]);
  var cacheBefore = flakyStorage.getItem(live.cacheKey(CACHE_URL));
  failing = true;
  var flakySecond = null;
  flakyController.refresh(function (r) { flakySecond = r; });
  same('preserve: failed refresh reports error',
    [flakySecond.ok, flakySecond.error, flakySecond.count], [false, 'timeout', 0]);
  var keepChannels = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  same('preserve: old data still applied',
    [flakyController.apply(keepChannels), keepChannels[0].epg.title],
    [1, 'Noon News']);
  same('preserve: old cache not overwritten',
    flakyStorage.getItem(live.cacheKey(CACHE_URL)), cacheBefore);

  /* Неудачный refresh не должен понижать более свежие данные в памяти
     до старого кеша из storage. */
  var downgradeStorage = makeStorage();
  var downgradeMode = 'ok';
  var downgradeController = live.create({
    url: CACHE_URL,
    request: function (u, cb) {
      if (downgradeMode === 'ok') { cb(null, XMLTV); } else { cb('net-down', ''); }
    },
    storage: downgradeStorage,
    now: function () { return NOW; },
    ttlMs: 0,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var downgradeFirst = null;
  downgradeController.refresh(function (r) { downgradeFirst = r; });
  same('downgrade: baseline refresh ok', [downgradeFirst.ok, downgradeFirst.count], [true, 5]);
  downgradeStorage.setItem(live.cacheKey(CACHE_URL), live.serialize(
    { channels: parsed.channels, programmes: [parsed.programmes[0]] },
    { savedAt: NOW - 10 * H }));
  downgradeMode = 'fail';
  var downgradeSecond = null;
  downgradeController.refresh(function (r) { downgradeSecond = r; });
  same('downgrade: failed refresh keeps newer in-memory data',
    [downgradeSecond.ok, downgradeSecond.fromCache,
      downgradeController.status().programmes, downgradeController.status().fromCache],
    [false, false, 5, false]);

  var htmlMode = false;
  var htmlController = live.create({
    url: CACHE_URL,
    request: function (u, cb) {
      cb(null, htmlMode ? '<html><body>error</body></html>' : XMLTV);
    },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: 0,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  htmlController.refresh(function () {});
  htmlMode = true;
  var htmlSecond = null;
  htmlController.refresh(function (r) { htmlSecond = r; });
  same('preserve: non-xml answer -> parse-empty',
    [htmlSecond.ok, htmlSecond.error], [false, 'parse-empty']);
  var htmlKeep = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  same('preserve: parse-empty keeps old data',
    [htmlController.apply(htmlKeep), htmlKeep[0].epg.title], [1, 'Noon News']);

  /* XMLTV только с <channel> (0 программ) — не успех: иначе пустой кеш
     затирает рабочий EPG на весь TTL. */
  var channelsOnlyMode = false;
  var channelsOnlyXml = '<tv date="20261129">' +
    '<channel id="ntv"><display-name>НТВ</display-name></channel></tv>';
  var channelsOnlyStorage = makeStorage();
  var channelsOnlyController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, channelsOnlyMode ? channelsOnlyXml : XMLTV); },
    storage: channelsOnlyStorage,
    now: function () { return NOW; },
    ttlMs: 0,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var channelsOnlyFirst = null;
  channelsOnlyController.refresh(function (r) { channelsOnlyFirst = r; });
  same('channels-only: baseline refresh ok',
    [channelsOnlyFirst.ok, channelsOnlyFirst.count], [true, 5]);
  var channelsOnlyCache = channelsOnlyStorage.getItem(live.cacheKey(CACHE_URL));
  channelsOnlyMode = true;
  var channelsOnlySecond = null;
  channelsOnlyController.refresh(function (r) { channelsOnlySecond = r; });
  same('channels-only: XMLTV with 0 programmes -> parse-empty',
    [channelsOnlySecond.ok, channelsOnlySecond.error], [false, 'parse-empty']);
  var channelsOnlyKeep = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  same('channels-only: old data and cache preserved',
    [channelsOnlyController.apply(channelsOnlyKeep), channelsOnlyKeep[0].epg.title,
      channelsOnlyStorage.getItem(live.cacheKey(CACHE_URL)) === channelsOnlyCache],
    [1, 'Noon News', true]);

  var emptyController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, ''); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: 0
  });
  var emptyResult = null;
  emptyController.refresh(function (r) { emptyResult = r; });
  same('response: empty text -> empty-response',
    [emptyResult.ok, emptyResult.error], [false, 'empty-response']);

  var throwController = live.create({
    url: CACHE_URL,
    request: function () { throw new Error('boom'); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: 0
  });
  var throwResult = null;
  throwController.refresh(function (r) { throwResult = r; });
  same('response: request throw -> request-failed',
    [throwResult.ok, throwResult.error], [false, 'request-failed']);

  /* --- 12. done и onUpdate --------------------------------------------- */
  var doubleCalls = 0;
  var doubleResult = null;
  var doubleController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); cb('late-error', ''); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  doubleController.refresh(function (r) { doubleCalls++; doubleResult = r; });
  same('done: exactly once on double callback', doubleCalls, 1);
  same('done: first response wins',
    [doubleResult.ok, doubleResult.error], [true, '']);
  same('done: late second callback ignored',
    doubleController.status().error, '');

  var doneThrew = false;
  var throwingDone = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  try {
    throwingDone.refresh(function () { throw new Error('app callback'); });
  } catch (error) {
    doneThrew = true;
  }
  same('done: callback exceptions do not escape', doneThrew, false);

  var updateThrew = false;
  var updateResult = null;
  var throwingUpdate = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    onUpdate: function () { throw new Error('ui'); }
  });
  try {
    throwingUpdate.refresh(function (r) { updateResult = r; });
  } catch (error) {
    updateThrew = true;
  }
  same('onUpdate: exceptions do not break refresh',
    [updateThrew, updateResult && updateResult.ok], [false, true]);

  /* --- 13. limit и lang ------------------------------------------------- */
  var limitStorage = makeStorage();
  var limitController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: limitStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    limit: 2
  });
  var limitResult = null;
  limitController.refresh(function (r) { limitResult = r; });
  same('limit: refresh count capped', limitResult.count, 2);
  same('limit: cache capped',
    live.parseCache(limitStorage.getItem(live.cacheKey(CACHE_URL))).programmes.length, 2);

  /* Глобальный limit режет документ по порядку; perChannel гарантирует
     «сейчас/далее» каждому каналу, а не только первым в файле. */
  var perStorage = makeStorage();
  var perController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: perStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    limit: 0,
    perChannel: 1
  });
  var perResult = null;
  perController.refresh(function (r) { perResult = r; });
  same('perChannel: one programme per channel', perResult.count, 2);

  /* app.js передаёт anchor: без него 6-часовой look-back съедает бюджет
     perChannel, и now/next остаются пустыми. */
  var anchorOptions = null;
  var originalParseForAnchor = epg.parseXmltv;
  try {
    epg.parseXmltv = function (text, opts) {
      anchorOptions = opts;
      return parsed;
    };
    var anchorController = live.create({
      url: CACHE_URL,
      request: function (u, cb) { cb(null, XMLTV); },
      storage: makeStorage(),
      now: function () { return NOW; },
      ttlMs: 0,
      perChannel: 24,
      anchor: NOW,
      windowBeforeMs: 2 * H,
      windowAfterMs: 2 * H
    });
    anchorController.refresh(function () {});
  } finally {
    epg.parseXmltv = originalParseForAnchor;
  }
  same('create: anchor forwarded to the parser',
    [anchorOptions && anchorOptions.anchor, anchorOptions && anchorOptions.perChannel],
    [NOW, 24]);

  /* anchor-функция решается на каждый разбор: иначе часовые refresh'и одного
     экземпляра замораживают опорное время на моменте create(). */
  var fnAnchorOptions = null;
  var originalParseForFnAnchor = epg.parseXmltv;
  try {
    epg.parseXmltv = function (text, opts) {
      fnAnchorOptions = opts;
      return parsed;
    };
    var fnAnchorController = live.create({
      url: CACHE_URL,
      request: function (u, cb) { cb(null, XMLTV); },
      storage: makeStorage(),
      now: function () { return NOW; },
      ttlMs: 0,
      perChannel: 24,
      anchor: function () { return NOW - H; },
      windowBeforeMs: 2 * H,
      windowAfterMs: 2 * H
    });
    fnAnchorController.refresh(function () {});
  } finally {
    epg.parseXmltv = originalParseForFnAnchor;
  }
  same('create: function anchor is resolved per parse',
    fnAnchorOptions && fnAnchorOptions.anchor, NOW - H);

  /* >MAX программ: кеш не пропускается, а детерминированно урезается по
     каналам, чтобы после перезапуска «сейчас/далее» было у всех. */
  var originalParseXmltv = epg.parseXmltv;
  var bigChannels = [];
  var bigProgrammes = [];
  var bigIndex;
  for (bigIndex = 0; bigIndex < 3; bigIndex++) {
    bigChannels.push({ id: 'big' + bigIndex, names: ['Big ' + bigIndex] });
  }
  for (bigIndex = 0; bigIndex < 20001; bigIndex++) {
    bigProgrammes.push({
      channel: 'big' + (bigIndex % 3),
      start: NOW,
      stop: NOW + H,
      title: 'P' + bigIndex
    });
  }
  var bigStorage = makeStorage();
  var bigController = null;
  var bigResult = null;
  try {
    epg.parseXmltv = function () {
      return { channels: bigChannels, programmes: bigProgrammes };
    };
    bigController = live.create({
      url: CACHE_URL,
      request: function (u, cb) { cb(null, '<tv/>'); },
      storage: bigStorage,
      now: function () { return NOW; },
      ttlMs: H
    });
    bigController.refresh(function (r) { bigResult = r; });
  } finally {
    epg.parseXmltv = originalParseXmltv;
  }
  var bigCache = live.parseCache(bigStorage.getItem(live.cacheKey(CACHE_URL)));
  var bigSeen = {};
  var bigPosition;
  for (bigPosition = 0; bigCache && bigPosition < bigCache.programmes.length; bigPosition++) {
    bigSeen[bigCache.programmes[bigPosition].channel] = true;
  }
  same('cache cap: >MAX programmes still cached truncated',
    [bigResult.ok, bigResult.count, bigController.status().cached,
      !!bigCache, bigCache && bigCache.programmes.length],
    [true, 20001, true, true, 20000]);
  same('cache cap: every channel keeps programmes',
    [!!bigSeen.big0, !!bigSeen.big1, !!bigSeen.big2], [true, true, true]);

  var langStorage = makeStorage();
  var langController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: langStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    lang: 'ru'
  });
  var langResult = null;
  langController.refresh(function (r) { langResult = r; });
  var langCache = live.parseCache(langStorage.getItem(live.cacheKey(CACHE_URL)));
  var langTitles = [];
  for (i = 0; i < langCache.programmes.length; i++) {
    langTitles.push(langCache.programmes[i].title);
  }
  truthy('lang: ru title cached',
    langTitles.indexOf('Дневные новости') >= 0, langTitles.join('|'));
  same('lang: refresh ok', langResult.ok, true);
  var langChannels = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  same('lang: ru title applied',
    [langController.apply(langChannels), langChannels[0].epg.title],
    [1, 'Дневные новости']);

  /* --- 14. квота и сломанный storage ----------------------------------- */
  var quotaStorage = {
    getItem: function () { return null; },
    setItem: function () { throw new Error('QuotaExceededError'); },
    removeItem: function () {}
  };
  var quotaController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: quotaStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var quotaResult = null;
  quotaController.refresh(function (r) { quotaResult = r; });
  same('quota: refresh still ok', [quotaResult.ok, quotaResult.count], [true, 5]);
  same('quota: status cached false', quotaController.status().cached, false);
  var quotaChannels = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }];
  same('quota: data still applies',
    [quotaController.apply(quotaChannels), quotaChannels[0].epg.title],
    [1, 'Noon News']);

  var deniedStorage = {
    getItem: function () { throw new Error('SecurityError'); },
    setItem: function () { throw new Error('SecurityError'); },
    removeItem: function () { throw new Error('SecurityError'); }
  };
  var deniedController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: deniedStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var deniedResult = null;
  deniedController.refresh(function (r) { deniedResult = r; });
  same('storage: throwing getItem ignored',
    [deniedResult.ok, deniedResult.count], [true, 5]);
  same('storage: clearCache survives throwing storage',
    deniedController.clearCache(), true);

  /* Обычная запись не трогает чужие ключи (их может писать другой
     контроллер), но при квоте старые ключи убираются — см. retry ниже. */
  var keyedStorage = makeKeyedStorage();
  keyedStorage.setItem('orbit.epg.v1.stale', 'old');
  var keyedController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: keyedStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  keyedController.refresh(function () {});
  same('storage: successful write keeps unrelated keys',
    [keyedStorage.getItem('orbit.epg.v1.stale'),
      typeof keyedStorage.getItem(live.cacheKey(CACHE_URL))],
    ['old', 'string']);

  var retryStorage = makeKeyedStorage();
  retryStorage.setItem('orbit.epg.v1.stale', 'old');
  retryStorage.setItem('orbit.epg.v2.stale', 'old2');
  var retryAttempts = 0;
  var originalSet = retryStorage.setItem;
  retryStorage.setItem = function (key, value) {
    retryAttempts = retryAttempts + 1;
    if (retryAttempts === 1) {
      throw new Error('QuotaExceededError');
    }
    originalSet(key, value);
  };
  var retryController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: retryStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var retryResult = null;
  retryController.refresh(function (r) { retryResult = r; });
  same('storage: quota retry after sweeping succeeds',
    [retryResult.ok, retryController.status().cached, retryAttempts,
      retryStorage.getItem('orbit.epg.v1.stale'),
      retryStorage.getItem('orbit.epg.v2.stale')],
    [true, true, 2, null, null]);

  /* --- 15. штатные request/storage ------------------------------------- */
  var defaultStoreController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var defaultStoreResult = null;
  defaultStoreController.refresh(function (r) { defaultStoreResult = r; });
  same('storage: missing localStorage degrades gracefully',
    [defaultStoreResult.ok, defaultStoreResult.count,
      defaultStoreController.status().cached], [true, 5, false]);

  var defaultRequestController = live.create({
    url: CACHE_URL,
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H
  });
  var defaultRequestResult = null;
  defaultRequestController.refresh(function (r) { defaultRequestResult = r; });
  same('request: default without XHR -> no-xhr',
    [defaultRequestResult.ok, defaultRequestResult.error], [false, 'no-xhr']);

  /* Штатный XHR завершается по onload/onerror/ontimeout, а не по
     readystatechange: при таймауте спека сначала даёт readyState 4/status 0
     и только потом событие timeout; статус 0 не должен становиться 'network'. */
  var fakeLive = loadExtra(codeSource, { XMLHttpRequest: FakeXhr });
  var fakeTimeoutController = fakeLive.create({
    url: CACHE_URL,
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H,
    timeoutMs: 7777
  });
  var fakeTimeoutResult = null;
  fakeTimeoutController.refresh(function (r) { fakeTimeoutResult = r; });
  var timeoutXhr = FakeXhr.last;
  truthy('default request: opened GET and sent',
    timeoutXhr && timeoutXhr.sent && timeoutXhr.method === 'GET' &&
      timeoutXhr.url === CACHE_URL,
    timeoutXhr ? timeoutXhr.method + ' ' + timeoutXhr.url : 'no xhr');
  same('default request: timeout option applied', timeoutXhr.timeout, 7777);
  same('default request: done waits for completion', fakeTimeoutResult, null);
  timeoutXhr.readyState = 4;
  timeoutXhr.status = 0;
  if (typeof timeoutXhr.onreadystatechange === 'function') {
    timeoutXhr.onreadystatechange();
  }
  if (typeof timeoutXhr.ontimeout === 'function') {
    timeoutXhr.ontimeout();
  }
  same('default request: timeout event reported as timeout',
    [fakeTimeoutResult && fakeTimeoutResult.ok,
      fakeTimeoutResult && fakeTimeoutResult.error],
    [false, 'timeout']);
  if (typeof timeoutXhr.onerror === 'function') {
    timeoutXhr.onerror();
  }
  same('default request: late error event ignored',
    fakeTimeoutResult && fakeTimeoutResult.error, 'timeout');

  var fakeOkController = fakeLive.create({
    url: CACHE_URL,
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: 0,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var fakeOkResult = null;
  fakeOkController.refresh(function (r) { fakeOkResult = r; });
  var okXhr = FakeXhr.last;
  okXhr.status = 200;
  okXhr.responseText = XMLTV;
  if (typeof okXhr.onload === 'function') {
    okXhr.onload();
  } else if (typeof okXhr.onreadystatechange === 'function') {
    okXhr.readyState = 4;
    okXhr.onreadystatechange();
  }
  same('default request: 200 response parsed',
    [fakeOkResult && fakeOkResult.ok, fakeOkResult && fakeOkResult.count], [true, 5]);

  var fakeHttpController = fakeLive.create({
    url: CACHE_URL,
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: 0
  });
  var fakeHttpResult = null;
  fakeHttpController.refresh(function (r) { fakeHttpResult = r; });
  var httpXhr = FakeXhr.last;
  httpXhr.status = 404;
  if (typeof httpXhr.onload === 'function') {
    httpXhr.onload();
  } else {
    httpXhr.readyState = 4;
    httpXhr.onreadystatechange();
  }
  same('default request: HTTP 404 reported',
    [fakeHttpResult && fakeHttpResult.ok, fakeHttpResult && fakeHttpResult.error],
    [false, 'http-404']);

  var fakeAbortController = fakeLive.create({
    url: CACHE_URL,
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: 0
  });
  var fakeAbortResult = null;
  fakeAbortController.refresh(function (r) { fakeAbortResult = r; });
  var abortXhr = FakeXhr.last;
  if (typeof abortXhr.onabort === 'function') {
    abortXhr.onabort();
  }
  same('default request: abort reported',
    fakeAbortResult && fakeAbortResult.error, 'aborted');

  /* --- 16. url, статус до загрузки, apply до данных -------------------- */
  var noUrlRequests = 0;
  var noUrlController = live.create({
    m3uText: '',
    url: '',
    request: function () { noUrlRequests++; },
    storage: makeStorage(),
    now: function () { return NOW; }
  });
  var noUrlResult = null;
  noUrlController.refresh(function (r) { noUrlResult = r; });
  same('url: no source -> no-url',
    [noUrlResult.ok, noUrlResult.error, noUrlRequests], [false, 'no-url', 0]);

  var m3uController = live.create({
    m3uText: M3U,
    storage: makeStorage(),
    request: function (u, cb) { cb(null, XMLTV); },
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  same('url: create resolves url from m3uText',
    m3uController.status().url, 'https://m3u.example/epg.xml');
  var m3uResult = null;
  m3uController.refresh(function (r) { m3uResult = r; });
  same('url: refresh uses the m3u url', m3uResult.ok, true);

  var freshController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: makeStorage(),
    now: function () { return NOW; }
  });
  var freshStatus = freshController.status();
  same('status: before refresh',
    [freshStatus.hasData, freshStatus.programmes, freshStatus.channels,
      freshStatus.cached, freshStatus.loading],
    [false, 0, 0, false, false]);
  var earlyChannels = [{ id: 'ntv', name: 'НТВ', tvgId: 'ntv', epg: { title: 'Старое' } }];
  same('create: apply before refresh -> 0 and untouched',
    [freshController.apply(earlyChannels), earlyChannels[0].epg.title], [0, 'Старое']);

  /* Xtream-креды не должны утекать через status()/onUpdate: их видит
     приложение и отладочная консоль, ключ кеша — только хеш URL. */
  var credUrl = 'http://bob:secret@panel.example/xmltv.php' +
    '?username=bob&password=secret&type=m3u';
  var credStorage = makeStorage();
  var credUpdates = [];
  var credController = live.create({
    url: credUrl,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: credStorage,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    onUpdate: function (e, m) { credUpdates.push(m); }
  });
  var credResult = null;
  credController.refresh(function (r) { credResult = r; });
  var credRedacted = 'http://***@panel.example/xmltv.php' +
    '?username=***&password=***&type=m3u';
  same('status: credentials redacted in url', credController.status().url, credRedacted);
  same('onUpdate: credentials redacted in meta.url',
    credUpdates[0] && credUpdates[0].url, credRedacted);
  var credCache = credStorage.getItem(live.cacheKey(credUrl)) || '';
  same('cache: credentials not persisted',
    [credResult.ok, credCache.indexOf('secret') < 0, credCache.indexOf('username') < 0],
    [true, true, true]);

  /* --- 17. clearCache и loading --------------------------------------- */
  var clearStorage2 = makeStorage();
  var clearController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { cb(null, XMLTV); },
    storage: clearStorage2,
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  clearController.refresh(function () {});
  var clearKey = live.cacheKey(CACHE_URL);
  truthy('clearCache: cache exists before clear',
    typeof clearStorage2.getItem(clearKey) === 'string');
  same('clearCache: returns true', clearController.clearCache(), true);
  same('clearCache: storage entry removed', clearStorage2.getItem(clearKey), null);
  var clearStatus = clearController.status();
  same('clearCache: in-memory data reset',
    [clearStatus.hasData, clearStatus.programmes, clearStatus.cached],
    [false, 0, false]);
  same('clearCache: apply after clear -> 0',
    clearController.apply([{ id: 'ntv', name: 'НТВ', tvgId: 'ntv' }]), 0);

  var pendingCallback = null;
  var pendingController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { pendingCallback = cb; },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H
  });
  var pendingDone = 0;
  pendingController.refresh(function () { pendingDone++; });
  same('loading: true while the request is pending',
    [pendingController.status().loading, pendingDone], [true, 0]);
  pendingCallback(null, XMLTV);
  same('loading: false after the response',
    [pendingController.status().loading, pendingDone], [false, 1]);

  /* Два refresh подряд: старый вытесняется, его поздний ответ не меняет
     состояние и не шлёт onUpdate. */
  var concurrentCallbacks = [];
  var concurrentUpdates = [];
  var concurrentController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { concurrentCallbacks.push(cb); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H,
    windowBeforeMs: 2 * H,
    windowAfterMs: 2 * H,
    onUpdate: function (e, m) { concurrentUpdates.push(m); }
  });
  var concurrentFirst = null;
  var concurrentSecond = null;
  var concurrentFirstDone = 0;
  var concurrentSecondDone = 0;
  concurrentController.refresh(function (r) { concurrentFirstDone++; concurrentFirst = r; });
  same('concurrent: first request pending',
    [concurrentController.status().loading, concurrentFirstDone], [true, 0]);
  concurrentController.refresh(function (r) { concurrentSecondDone++; concurrentSecond = r; });
  same('concurrent: superseded run finished once',
    [concurrentFirstDone, concurrentFirst && concurrentFirst.error,
      concurrentFirst && concurrentFirst.ok],
    [1, 'superseded', false]);
  same('concurrent: new run keeps loading',
    [concurrentCallbacks.length, concurrentController.status().loading], [2, true]);
  concurrentCallbacks[0](null, XMLTV);
  same('concurrent: stale response ignored',
    [concurrentController.status().hasData, concurrentController.status().loading,
      concurrentSecondDone],
    [false, true, 0]);
  concurrentCallbacks[1](null, XMLTV);
  same('concurrent: latest response applied',
    [concurrentSecondDone, concurrentSecond.ok, concurrentController.status().hasData,
      concurrentController.status().loading, concurrentUpdates.length],
    [1, true, true, false, 1]);
  concurrentCallbacks[0](null, '<tv></tv>');
  same('concurrent: late stale response cannot win',
    concurrentController.status().programmes, 5);

  /* clearCache во время запроса: поздний ответ не воскрешает данные. */
  var clearCallbacks = [];
  var clearInFlightController = live.create({
    url: CACHE_URL,
    request: function (u, cb) { clearCallbacks.push(cb); },
    storage: makeStorage(),
    now: function () { return NOW; },
    ttlMs: H
  });
  var clearInFlightResult = null;
  var clearInFlightDone = 0;
  clearInFlightController.refresh(function (r) {
    clearInFlightDone++;
    clearInFlightResult = r;
  });
  clearInFlightController.clearCache();
  same('clearCache: cancels the in-flight refresh',
    [clearInFlightDone, clearInFlightResult && clearInFlightResult.error,
      clearInFlightController.status().loading, clearInFlightController.status().hasData],
    [1, 'superseded', false, false]);
  clearCallbacks[0](null, XMLTV);
  same('clearCache: late response does not repopulate',
    [clearInFlightController.status().hasData,
      clearInFlightController.status().programmes,
      clearInFlightController.status().cached],
    [false, 0, false]);

  return summary();
}

function summary() {
  return {
    passed: passed,
    failed: failed,
    checks: checks,
    failures: failures.slice(0)
  };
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
 * Саботаж: одна точечная правка исходника на мутацию. Если набор остался
 * зелёным — проверки не покрывают это место.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'gzip detection disabled',
    search: 'return /\\.gz$/i.test(text);',
    replace: 'return false;'
  },
  {
    name: 'gzip path check ignores the query string',
    search: '    var query = text.indexOf(\'?\');\n' +
      '    if (query >= 0) {\n' +
      '      text = text.slice(0, query);',
    replace: '    var query = -1;\n' +
      '    if (query >= 0) {\n' +
      '      text = text.slice(0, query);'
  },
  {
    name: 'freshness ttl boundary inclusive',
    search: 'return age < ttl;',
    replace: 'return age <= ttl;'
  },
  {
    name: 'freshness accepts savedAt in the future',
    search: 'if (age < 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'cache schema version not validated',
    search: 'if (raw.v !== CACHE_VERSION) {',
    replace: 'if (false) {'
  },
  {
    name: 'serialize window end boundary inclusive',
    search: 'if (to !== null && start >= to) {',
    replace: 'if (to !== null && start > to) {'
  },
  {
    name: 'serialize window start boundary inclusive',
    search: 'if (stop > from) {',
    replace: 'if (stop >= from) {'
  },
  {
    name: 'static title fallback dropped',
    search: 'title: liveTitle || previousTitle,',
    replace: 'title: liveTitle,'
  },
  {
    name: 'channel matching disabled',
    search: 'if (matchedId) {',
    replace: 'if (false) {'
  },
  {
    name: 'matched channel counter frozen',
    search: 'matched = matched + 1;',
    replace: 'matched = matched;'
  },
  {
    name: 'cache key ignores url',
    search: 'hash = (((hash << 5) + hash) ^ text.charCodeAt(index)) >>> 0;',
    replace: 'hash = 0;'
  },
  {
    name: 'explicit url priority dropped',
    search: 'if (explicit && HTTP_PATTERN.test(explicit)) {',
    replace: 'if (false) {'
  },
  {
    name: 'fresh cache ignored',
    search: 'if (adopted && isFresh({ savedAt: cache.savedAt }, stamp, ttlMs)) {',
    replace: 'if (false) {'
  },
  {
    name: 'second response not ignored',
    search: 'if (settled || responded) {',
    replace: 'if (responded && false) {'
  },
  {
    name: 'stale cache not delivered on failure',
    search: 'if (adopted && state.hasData) {',
    replace: 'if (false) {'
  },
  {
    name: 'older cache may overwrite newer memory data',
    search: 'if (cache && (!state.hasData || cache.savedAt >= state.meta.savedAt)) {',
    replace: 'if (cache) {'
  },
  {
    name: 'network run not registered (no supersede)',
    search: 'activeRun = { id: myRun, supersede: supersede };',
    replace: 'activeRun = null;'
  },
  {
    name: 'clearCache does not cancel the in-flight refresh',
    search: '      runId = runId + 1;\n      if (activeRun) {',
    replace: '      runId = runId + 1;\n      if (false) {'
  },
  {
    name: 'channels-only XMLTV accepted as success',
    search: 'if (!parsedProgrammes.length) {',
    replace: 'if (!parsedChannels.length && !parsedProgrammes.length) {'
  },
  {
    name: 'cache truncation skipped above the cap',
    search: 'programmes: capProgrammes(epg.programmes, MAX_CACHE_PROGRAMMES)',
    replace: 'programmes: epg.programmes'
  },
  {
    name: 'old cache keys never swept',
    search: 'sweepStored(key);',
    replace: 'void 0;'
  },
  {
    name: 'default xhr timeout reported as network',
    search: "xhr.ontimeout = function () { finish('timeout', ''); };",
    replace: "xhr.ontimeout = function () { finish('network', ''); };"
  },
  {
    name: 'fresh cache serve keeps the old error',
    search: "          state.lastError = '';\n          notify(state.meta, true);",
    replace: '          notify(state.meta, true);'
  },
  {
    name: 'display-name index ignored',
    search: 'if (!hasOwn(index.names, key)) {',
    replace: 'if (false) {'
  },
  {
    name: 'programme channel type check dropped',
    search: "if (!Array.isArray(item) || item.length < 3 || typeof item[0] !== 'string') {",
    replace: 'if (!Array.isArray(item) || item.length < 3) {'
  },
  {
    name: 'failure fromCache forced to false',
    search: '          error: message,\n          fromCache: state.fromCache',
    replace: '          error: message,\n          fromCache: false'
  },
  {
    name: 'status url not redacted',
    search: 'url: redactUrl(url),',
    replace: 'url: url,'
  },
  {
    name: 'onUpdate failure reason dropped',
    search: "error: reason || ''",
    replace: "error: ''"
  },
  {
    name: 'channel-less XMLTV fallback disabled',
    search: 'if (!matchedId) {',
    replace: 'if (false) {'
  },
  {
    name: 'case-insensitive tvg-id index disabled',
    search: "key = '#' + id.toLowerCase();",
    replace: "key = '#' + id;"
  },
  {
    name: 'quota retry does not report success',
    search: '          try {\n' +
      '            storage.setItem(key, json);\n' +
      '            return true;\n' +
      '          } catch (retryError) {',
    replace: '          try {\n' +
      '            storage.setItem(key, json);\n' +
      '            return false;\n' +
      '          } catch (retryError) {'
  },
  {
    name: 'default xhr ignores the success status',
    search: 'if (xhr.status >= 200 && xhr.status < 300) {',
    replace: 'if (xhr.status >= 200 && xhr.status < 300 && false) {'
  },
  {
    name: 'default xhr abort not reported',
    search: "xhr.onabort = function () { finish('aborted', ''); };",
    replace: 'xhr.onabort = null;'
  },
  {
    name: 'limit not passed to parser',
    search: 'limit: limit,',
    replace: 'limit: 0,'
  },
  {
    name: 'lang not passed to parser',
    search: 'lang: lang',
    replace: "lang: ''"
  },
  {
    name: 'plain xml is no longer preferred over .gz',
    search: 'if (candidate && HTTP_PATTERN.test(candidate) && !isGzipUrl(candidate)) {',
    replace: 'if (candidate && HTTP_PATTERN.test(candidate)) {'
  },
  {
    name: 'per-channel limit not passed to parser',
    search: 'perChannel: perChannel,',
    replace: 'perChannel: 0,'
  },
  {
    name: 'anchor not forwarded to the parser',
    search: 'anchor: anchorValue,',
    replace: 'anchor: undefined,'
  },
  {
    name: 'cache key ignores the source offset',
    search: "return CACHE_PREFIX + hashText(trimText(url) + '|' + offsetMinutesOf(offsetMinutes));",
    replace: 'return CACHE_PREFIX + hashText(trimText(url));'
  },
  {
    name: 'cache payload offset not written',
    search: '        o: offsetMinutes,',
    replace: '        o: 0,'
  },
  {
    name: 'cache payload offset not parsed',
    search: '      var offsetMinutes = offsetMinutesOf(raw.o);',
    replace: '      var offsetMinutes = 0;'
  },
  {
    name: 'rich sub-title dropped by the serializer',
    search: '        var subTitle = trimText(item.subTitle);',
    replace: "        var subTitle = '';"
  },
  {
    name: 'rich episode dropped by the serializer',
    search: '        var episode = trimText(item.episode);',
    replace: "        var episode = '';"
  },
  {
    name: 'rich flags dropped by the serializer',
    search: '        var flags = programmeFlags(item);',
    replace: '        var flags = 0;'
  },
  {
    name: 'rich flags dropped by parseCache',
    search: '          Math.floor(item[6]) : 0;',
    replace: '          0 : 0;'
  },
  {
    name: 'cache payload offset mismatch accepted',
    search: '        if (cache && cache.offsetMinutes !== offsetMinutes) {',
    replace: '        if (false) {'
  },
  {
    name: 'registry offset ignored by create',
    search: '        return offsetMinutesOf(api.sourceOffset(url));',
    replace: '        return 0;'
  },
  {
    name: 'explicit offset option ignored by create',
    search: '      offsetMinutesOf(config.offsetMinutes) : null;',
    replace: '      0 : null;'
  },
  {
    name: 'offset not forwarded to the parser',
    search: '              lang: lang,\n              offsetMinutes: offsetMinutes',
    replace: '              lang: lang,\n              offsetMinutes: 0'
  },
  {
    name: 'clearCache ignores the source offset',
    search: '          storage.removeItem(cacheKey(url, currentOffset()));',
    replace: '          storage.removeItem(cacheKey(url));'
  },
  {
    name: 'legacy cache keys never swept',
    search: '              (key.indexOf(CACHE_PREFIX) === 0 ||\n' +
      '                key.indexOf(LEGACY_CACHE_PREFIX) === 0)) {',
    replace: '              key.indexOf(CACHE_PREFIX) === 0) {'
  }
];

function selfTest() {
  var ok = true;
  var base = runSuite(loadPair(MODULE_SOURCE), loadBare(MODULE_SOURCE), MODULE_SOURCE);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' +
    base.failed + ' failed, ' + base.checks + ' checks');
  if (base.failed !== 0) {
    ok = false;
  }
  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var occurrences = MODULE_SOURCE.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = MODULE_SOURCE.replace(mutation.search, mutation.replace);
    var result;
    try {
      result = runSuite(loadPair(mutated), loadBare(mutated), mutated);
    } catch (error) {
      console.log('SABOTAGE PASS: ' + mutation.name +
        ' (module throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' +
      mutation.name + ' (' + result.failed + ' FAIL)');
    if (!caught) {
      ok = false;
    }
  }
  console.log('');
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* --- запуск --------------------------------------------------------------- */
if (SELF_TEST) {
  selfTest();
} else {
  var result = runSuite(loadPair(MODULE_SOURCE), loadBare(MODULE_SOURCE), MODULE_SOURCE);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
