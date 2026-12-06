/*
 * tests/xtream.test.js — проверка js/xtream.js без зависимостей.
 * Запуск:  node tests/xtream.test.js ./js/xtream.js
 * Саботаж: node tests/xtream.test.js ./js/xtream.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Каждая проверка печатает PASS/FAIL, код выхода 1 при любом FAIL.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/xtream.js';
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

function loadModule(source, windowExtras) {
  var sandbox = { window: windowExtras || {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitXtream;
}

/* ---------------------------------------------------------------------------
 * Фикстуры в форме ответов Xtream player_api.php.
 * ------------------------------------------------------------------------ */

var CREDS = {
  protocol: 'http',
  host: 'host.example',
  port: 8080,
  username: 'user',
  password: 'pa ss&x',
  path: ''
};

var ARCHIVE_START_MS = Date.UTC(2026, 10, 29, 12, 0, 0);
var EPG_START_MS = Date.UTC(2026, 10, 29, 6, 0, 0);
var EPG_STOP_MS = Date.UTC(2026, 10, 29, 7, 0, 0);

var CATEGORY_ITEMS = [
  { category_id: '5', category_name: 'Общественные', parent_id: 0 },
  { category_id: 6, category_name: 'Кино' },
  { category_name: 'Без id' },
  null
];

var STREAM_ITEMS = [
  {
    num: 1,
    name: 'Первый',
    stream_type: 'live',
    stream_id: 101,
    stream_icon: 'http://logo.example/1.png',
    epg_channel_id: 'pervy',
    category_id: '5',
    tv_archive: 1,
    tv_archive_duration: 3
  },
  {
    name: 'Второй',
    stream_id: '102',
    stream_icon: null,
    category_id: 6,
    tv_archive: '0',
    tv_archive_duration: '7'
  },
  { name: 'Без id' },
  { name: 'Архивный', stream_id: 103, tv_archive: true, tv_archive_duration: -5, category_id: '99' },
  { name: 'Строковый архив', stream_id: 104, tv_archive: '1', tv_archive_duration: '0' },
  null
];

var EPG_ITEMS = [
  {
    id: '1',
    epg_id: 'pervy',
    title: '0KPRgtGA0LXQvdC90LjQtSDQvdC+0LLQvtGB0YLQuA==',
    lang: 'ru',
    start: '2026-11-29 09:00:00',
    end: '2026-11-29 10:00:00',
    description: '0J7Qv9C40YHQsNC90LjQtQ==',
    channel_id: 'pervy',
    start_timestamp: String(EPG_START_MS / 1000),
    stop_timestamp: String(EPG_STOP_MS / 1000)
  },
  {
    id: 2,
    title: 'Прямой эфир',
    description: 'без кодирования',
    start_timestamp: EPG_STOP_MS / 1000,
    stop_timestamp: EPG_STOP_MS / 1000 + 1800
  },
  {
    id: '3',
    title: 'wyg=',
    description: '!!!',
    start: '2026-11-29 09:30:00'
  },
  { id: 4 }
];

var CATEGORIES_JSON = JSON.stringify(CATEGORY_ITEMS);
var STREAMS_JSON = JSON.stringify(STREAM_ITEMS);
var SHORT_EPG_JSON = JSON.stringify({ epg_listings: EPG_ITEMS });
var SERVER_INFO = {
  timezone: 'Europe/Moscow',
  time_now: '2026-11-29 12:00:00',
  timestamp_now: 1795942800
};
var SERVER_USER = {
  username: 'u',
  auth: 1,
  status: 'Active',
  allowed_output_formats: ['m3u8', 'ts']
};
/* time_now 12:00 при timestamp_now 09:00 UTC = панель в UTC+3 */
var SERVER_JSON = JSON.stringify({ user_info: SERVER_USER, server_info: SERVER_INFO });

function accountBody(userInfo) {
  return JSON.stringify({ user_info: userInfo, server_info: SERVER_INFO });
}

/* ---------------------------------------------------------------------------
 * Вспомогательные объекты клиента.
 * ------------------------------------------------------------------------ */

function fixedClock(value) {
  return function () {
    return value;
  };
}

function makeRequest(handler) {
  var request = function (url, done) {
    request.calls.push(url);
    var answer = handler(url, request.calls.length);
    if (!answer) {
      answer = { error: 'HTTP 404', body: '' };
    }
    done(answer.error, answer.body);
    if (answer.repeat) {
      done(answer.error, answer.body);
    }
  };
  request.calls = [];
  return request;
}

/* Фейковый XMLHttpRequest: send() выставляет readyState/status/responseText
   и вызывает ровно те события, что просит сценарий. Так проверяется сам
   транспорт xhrRequest, а не только внедрённый request. */
function fakeXhrTransport(handler) {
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
  FakeXhr.prototype.send = function (body) {
    var self = this;
    var answer = handler(self.url) || {};
    var events = answer.events || ['load'];
    var index;
    self.sentBody = body;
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
      } else if (events[index] === 'readystatechange' &&
          typeof self.onreadystatechange === 'function') {
        self.onreadystatechange();
      }
    }
  };
  return { XMLHttpRequest: FakeXhr };
}

function statusResponder(overrides, status, events, body) {
  var base = responder(overrides);
  return function (url) {
    var answer = base(url);
    return {
      status: status,
      body: body === undefined ? answer.body : body,
      events: events
    };
  };
}

function responder(overrides) {
  var opts = overrides || {};
  return function (url) {
    if (url.indexOf('get_live_categories') >= 0) {
      return {
        error: opts.catError || null,
        body: opts.catBody !== undefined ? opts.catBody : CATEGORIES_JSON,
        repeat: !!opts.repeat
      };
    }
    if (url.indexOf('get_live_streams') >= 0) {
      return {
        error: opts.streamError || null,
        body: opts.streamBody !== undefined ? opts.streamBody : STREAMS_JSON,
        repeat: !!opts.repeat
      };
    }
    if (url.indexOf('get_short_epg') >= 0) {
      return {
        error: opts.epgError || null,
        body: opts.epgBody !== undefined ? opts.epgBody : SHORT_EPG_JSON,
        repeat: !!opts.repeat
      };
    }
    /* голый player_api.php (server_info) — без action= */
    if (url.indexOf('player_api.php') >= 0 && url.indexOf('action=') < 0) {
      return {
        error: opts.serverError || null,
        body: opts.serverBody !== undefined ? opts.serverBody : SERVER_JSON,
        repeat: !!opts.repeat
      };
    }
    return { error: 'HTTP 404', body: '' };
  };
}

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */

function runSuite(xtream, source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var index;
  var api = ['parseCredentials', 'apiUrl', 'epgUrl', 'streamUrl', 'archiveUrl',
    'parseCategories', 'parseStreams', 'parseShortEpg', 'parseServerInfo', 'decodeBase64',
    'toChannels', 'create'];
  for (index = 0; index < api.length; index++) {
    check(xtream && typeof xtream[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (xtream && xtream[api[index]]));
  }
  if (!xtream || typeof xtream.parseCredentials !== 'function') {
    return summary();
  }

  /* --- 1. parseCredentials ---------------------------------------------- */
  var parsed = xtream.parseCredentials('http://example.com:8080');
  same('credentials: http host port', parsed,
    { protocol: 'http', host: 'example.com', port: 8080, username: '', password: '', path: '' });

  parsed = xtream.parseCredentials('https://example.com');
  same('credentials: https default port', parsed,
    { protocol: 'https', host: 'example.com', port: 443, username: '', password: '', path: '' });

  parsed = xtream.parseCredentials('HTTP://Example.COM/');
  same('credentials: scheme and host case-insensitive',
    [parsed.protocol, parsed.host, parsed.port, parsed.path], ['http', 'example.com', 80, '']);

  parsed = xtream.parseCredentials('http://example.com/get.php?username=alice&password=s3cret');
  same('credentials: get.php query',
    [parsed.username, parsed.password, parsed.path], ['alice', 's3cret', '']);

  parsed = xtream.parseCredentials('http://example.com:8080/iptv/player_api.php?username=a%40b&password=p%26q');
  same('credentials: player_api.php under /iptv',
    [parsed.path, parsed.username, parsed.password], ['/iptv', 'a@b', 'p&q']);

  parsed = xtream.parseCredentials('http://example.com/panel_api.php');
  same('credentials: panel_api.php stripped', parsed.path, '');
  parsed = xtream.parseCredentials('http://example.com/xmltv.php');
  same('credentials: xmltv.php stripped', parsed.path, '');

  parsed = xtream.parseCredentials('http://example.com/get.php?username=q&password=w', 'explicit', 'secret');
  same('credentials: explicit args override query',
    [parsed.username, parsed.password], ['explicit', 'secret']);

  parsed = xtream.parseCredentials('http://example.com/get.php?username=john+doe&password=p');
  same('credentials: query plus decodes to space', parsed.username, 'john doe');

  parsed = xtream.parseCredentials('http://bob:pw@example.com:8080');
  same('credentials: userinfo form',
    [parsed.username, parsed.password, parsed.host], ['bob', 'pw', 'example.com']);

  parsed = xtream.parseCredentials('bob:pw@example.com');
  same('credentials: userinfo form without scheme',
    [parsed.protocol, parsed.host, parsed.port, parsed.username, parsed.password],
    ['http', 'example.com', 80, 'bob', 'pw']);

  parsed = xtream.parseCredentials('bob:pw@example.com:8080');
  same('credentials: userinfo form without scheme and with port',
    [parsed.host, parsed.port, parsed.username, parsed.password],
    ['example.com', 8080, 'bob', 'pw']);

  parsed = xtream.parseCredentials('//bob:pw@example.com');
  same('credentials: protocol-relative userinfo',
    [parsed.protocol, parsed.host, parsed.username, parsed.password],
    ['http', 'example.com', 'bob', 'pw']);

  parsed = xtream.parseCredentials('example.com:8080/iptv/');
  same('credentials: bare host:port defaults to http',
    [parsed.protocol, parsed.host, parsed.port, parsed.path], ['http', 'example.com', 8080, '/iptv']);

  parsed = xtream.parseCredentials('localhost');
  same('credentials: bare host default port', [parsed.host, parsed.port], ['localhost', 80]);

  parsed = xtream.parseCredentials('http://example.com:8080?username=u&password=p');
  same('credentials: query without path',
    [parsed.host, parsed.port, parsed.username, parsed.password, parsed.path],
    ['example.com', 8080, 'u', 'p', '']);

  parsed = xtream.parseCredentials('//example.com/iptv');
  same('credentials: protocol-relative url',
    [parsed.protocol, parsed.host, parsed.path], ['http', 'example.com', '/iptv']);

  parsed = xtream.parseCredentials('http://[2001:db8::1]:8080');
  same('credentials: ipv6 host', [parsed.host, parsed.port], ['2001:db8::1', 8080]);
  same('credentials: ipv6 base url bracketed',
    xtream.apiUrl(parsed, null).indexOf('http://[2001:db8::1]:8080/player_api.php?'), 0);

  parsed = xtream.parseCredentials('http://example.com/player_api.php?username=u&password=p#fragment');
  same('credentials: fragment ignored', [parsed.username, parsed.path], ['u', '']);

  parsed = xtream.parseCredentials('http://example.com/iptv?x=1');
  same('credentials: unknown path kept, query dropped', parsed.path, '/iptv');

  parsed = xtream.parseCredentials('  http://example.com:8080  ');
  same('credentials: surrounding spaces trimmed', [parsed.host, parsed.port], ['example.com', 8080]);

  parsed = xtream.parseCredentials('http://example.com/get.php?password=only');
  same('credentials: missing username stays empty',
    [parsed.username, parsed.password], ['', 'only']);

  var badInputs = ['', null, undefined, 123, {}, [], 'ftp://example.com', 'http://',
    'http://example.com:0', 'http://example.com:70000', 'http://example.com:abc',
    'mailto:user@example.com', 'data:text/html,hi', 'javascript:alert(1)',
    '2001:db8::1', '2001:db8::1:8080'];
  var badOk = true;
  for (index = 0; index < badInputs.length; index++) {
    if (xtream.parseCredentials(badInputs[index]) !== null) {
      badOk = false;
    }
  }
  truthy('credentials: invalid input -> null', badOk);

  /* --- 2. URL builders --------------------------------------------------- */
  same('apiUrl: account info without action', xtream.apiUrl(CREDS, null),
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x');
  same('apiUrl: action and extras', xtream.apiUrl(CREDS, 'get_live_streams',
    { stream_id: 101, limit: 6, skip: null, object: {} }),
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x' +
    '&action=get_live_streams&stream_id=101&limit=6');
  same('apiUrl: keys and values encoded', xtream.apiUrl(CREDS, 'a b', { 'k k': 'v v' }),
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x&action=a%20b&k%20k=v%20v');
  same('apiUrl: invalid creds -> empty', [xtream.apiUrl(null, 'x'), xtream.apiUrl({}, 'x')], ['', '']);

  same('epgUrl: xmltv with encoded creds', xtream.epgUrl(CREDS),
    'http://host.example:8080/xmltv.php?username=user&password=pa%20ss%26x');
  same('epgUrl: invalid creds -> empty', xtream.epgUrl({ host: '' }), '');

  same('streamUrl: default extension is m3u8', xtream.streamUrl(CREDS, 12),
    'http://host.example:8080/live/user/pa%20ss%26x/12.m3u8');
  same('streamUrl: explicit ts', xtream.streamUrl(CREDS, '12', 'ts'),
    'http://host.example:8080/live/user/pa%20ss%26x/12.ts');
  same('streamUrl: ext case and dot normalized', xtream.streamUrl(CREDS, 12, '.TS'),
    'http://host.example:8080/live/user/pa%20ss%26x/12.ts');
  same('streamUrl: bad ext falls back', xtream.streamUrl(CREDS, 12, 'm3u8?x'),
    'http://host.example:8080/live/user/pa%20ss%26x/12.m3u8');
  same('streamUrl: id is percent-encoded', xtream.streamUrl(CREDS, '12/34'),
    'http://host.example:8080/live/user/pa%20ss%26x/12%2F34.m3u8');
  same('streamUrl: default http port omitted',
    xtream.streamUrl({ protocol: 'http', host: 'h', port: 80, username: 'u', password: 'p' }, 5),
    'http://h/live/u/p/5.m3u8');
  same('streamUrl: default https port omitted',
    xtream.streamUrl({ protocol: 'https', host: 'h', port: 443, username: 'u', password: 'p' }, 5),
    'https://h/live/u/p/5.m3u8');
  same('streamUrl: panel subpath preserved',
    xtream.streamUrl({ protocol: 'http', host: 'h', port: 8080, path: '/iptv', username: 'u', password: 'p' }, 5),
    'http://h:8080/iptv/live/u/p/5.m3u8');
  same('streamUrl: invalid input -> empty',
    [xtream.streamUrl(null, 5), xtream.streamUrl(CREDS, ''), xtream.streamUrl(CREDS, null)],
    ['', '', '']);

  same('archiveUrl: default ts and minutes rounded up', xtream.archiveUrl(CREDS, 12, ARCHIVE_START_MS, 1530),
    'http://host.example:8080/timeshift/user/pa%20ss%26x/26/2026-11-29:12-00/12.ts');
  same('archiveUrl: provider offset shifts wall clock',
    xtream.archiveUrl(CREDS, 12, ARCHIVE_START_MS, 1500, 'ts', 180),
    'http://host.example:8080/timeshift/user/pa%20ss%26x/25/2026-11-29:15-00/12.ts');
  same('archiveUrl: m3u8 extension', xtream.archiveUrl(CREDS, 12, ARCHIVE_START_MS, 60, 'm3u8'),
    'http://host.example:8080/timeshift/user/pa%20ss%26x/1/2026-11-29:12-00/12.m3u8');
  same('archiveUrl: sub-minute duration is one minute', xtream.archiveUrl(CREDS, 12, ARCHIVE_START_MS, 30),
    'http://host.example:8080/timeshift/user/pa%20ss%26x/1/2026-11-29:12-00/12.ts');
  same('archiveUrl: Date accepted', xtream.archiveUrl(CREDS, 12, new Date(ARCHIVE_START_MS), 60),
    'http://host.example:8080/timeshift/user/pa%20ss%26x/1/2026-11-29:12-00/12.ts');
  same('archiveUrl: invalid start -> empty',
    [xtream.archiveUrl(CREDS, 12, NaN, 60), xtream.archiveUrl(CREDS, 12, null, 60),
      xtream.archiveUrl(CREDS, 12, 'x', 60)], ['', '', '']);
  same('archiveUrl: out-of-range start -> empty',
    [xtream.archiveUrl(CREDS, 12, 1e20, 60), xtream.archiveUrl(CREDS, 12, -1e20, 60)],
    ['', '']);
  same('archiveUrl: stream id is percent-encoded',
    xtream.archiveUrl(CREDS, '12/34', ARCHIVE_START_MS, 60),
    'http://host.example:8080/timeshift/user/pa%20ss%26x/1/2026-11-29:12-00/12%2F34.ts');
  same('archiveUrl: missing id -> empty', xtream.archiveUrl(CREDS, '', ARCHIVE_START_MS, 60), '');

  /* --- 3. parseCategories ------------------------------------------------ */
  var categories = xtream.parseCategories(CATEGORY_ITEMS);
  same('parseCategories: valid entries', categories,
    [{ id: '5', name: 'Общественные', parentId: '0' },
      { id: '6', name: 'Кино', parentId: '' }]);
  same('parseCategories: wrapper object',
    xtream.parseCategories({ categories: CATEGORY_ITEMS }).length, 2);
  same('parseCategories: JSON string',
    xtream.parseCategories(JSON.stringify(CATEGORY_ITEMS)).length, 2);
  same('parseCategories: junk -> empty',
    [xtream.parseCategories(null), xtream.parseCategories(0),
      xtream.parseCategories('not json'), xtream.parseCategories({})],
    [[], [], [], []]);

  /* --- 4. parseStreams --------------------------------------------------- */
  var streams = xtream.parseStreams(STREAM_ITEMS);
  same('parseStreams: count skips entries without id', streams.length, 4);
  same('parseStreams: first stream fields', streams[0],
    { streamId: '101', name: 'Первый', logo: 'http://logo.example/1.png',
      categoryId: '5', archive: true, archiveDays: 3, epgChannelId: 'pervy' });
  same('parseStreams: numeric and string fields',
    [streams[1].streamId, streams[1].categoryId, streams[1].logo,
      streams[1].archive, streams[1].archiveDays],
    ['102', '6', '', false, 7]);
  same('parseStreams: true archive flag',
    [streams[2].archive, streams[2].archiveDays], [true, 0]);
  same('parseStreams: string "1" archive flag',
    [streams[3].archive, streams[3].archiveDays], [true, 0]);
  same('parseStreams: wrapper object', xtream.parseStreams({ streams: STREAM_ITEMS }).length, 4);
  same('parseStreams: JSON string', xtream.parseStreams(JSON.stringify(STREAM_ITEMS)).length, 4);
  same('parseStreams: junk -> empty',
    [xtream.parseStreams(null), xtream.parseStreams('x'), xtream.parseStreams({})],
    [[], [], []]);

  /* --- 5. base64 / UTF-8 ------------------------------------------------- */
  same('base64: cyrillic padded', xtream.decodeBase64('0JTQsA=='), 'Да');
  same('base64: cyrillic unpadded', xtream.decodeBase64('0J/RgNC40LLQtdGC'), 'Привет');
  same('base64: ascii', xtream.decodeBase64('aGVsbG8='), 'hello');
  same('base64: emoji surrogate pair',
    [xtream.decodeBase64('8J+YgA==').length, xtream.decodeBase64('8J+YgA==').charCodeAt(0)],
    [2, 0xD83D]);
  same('base64: internal whitespace ignored', xtream.decodeBase64('0J/RgNC4 0LLQtdGC'), 'Привет');
  same('base64: empty input', [xtream.decodeBase64(''), xtream.decodeBase64(null)], ['', '']);
  same('base64: plain cyrillic untouched', xtream.decodeBase64('Утренние новости'), 'Утренние новости');
  same('base64: plain ascii that is not canonical untouched', xtream.decodeBase64('News'), 'News');
  same('base64: nonzero tail bits rejected', xtream.decodeBase64('Ja'), 'Ja');
  same('base64: invalid continuation rejected', xtream.decodeBase64('wyg='), 'wyg=');
  same('base64: overlong sequence rejected', xtream.decodeBase64('wK8='), 'wK8=');
  same('base64: bad padding rejected', xtream.decodeBase64('0J/RgNC40LLQtdGC='), '0J/RgNC40LLQtdGC=');
  same('base64: non-alphabet untouched', xtream.decodeBase64('!!!'), '!!!');
  same('base64: one char is not base64', xtream.decodeBase64('Q'), 'Q');
  same('base64: control characters rejected', xtream.decodeBase64('AQ=='), 'AQ==');
  same('base64: utf-8 bom stripped', xtream.decodeBase64('77u/0JTQsA=='), 'Да');
  same('base64: bom-only falls back', xtream.decodeBase64('77u/'), '77u/');

  /* --- 6. parseShortEpg --------------------------------------------------- */
  var programmes = xtream.parseShortEpg(EPG_ITEMS);
  same('parseShortEpg: count', programmes.length, 4);
  same('parseShortEpg: decoded title and description',
    [programmes[0].title, programmes[0].description], ['Утренние новости', 'Описание']);
  same('parseShortEpg: timestamps seconds -> ms',
    [programmes[0].start, programmes[0].stop], [EPG_START_MS, EPG_STOP_MS]);
  same('parseShortEpg: numeric timestamps',
    [programmes[1].title, programmes[1].start, programmes[1].stop],
    ['Прямой эфир', EPG_STOP_MS, EPG_STOP_MS + 1800000]);
  same('parseShortEpg: wall clock without panel offset -> null',
    programmes[2].start, null);
  same('parseShortEpg: missing stop is null', programmes[2].stop, null);
  var shiftedProgrammes = xtream.parseShortEpg(EPG_ITEMS, 180);
  same('parseShortEpg: wall clock converted by panel offset',
    shiftedProgrammes[2].start, Date.UTC(2026, 10, 29, 6, 30, 0));
  same('parseShortEpg: absolute timestamps ignore panel offset',
    shiftedProgrammes[0].start, EPG_START_MS);
  same('parseShortEpg: millisecond timestamp kept',
    xtream.parseShortEpg([{ id: 'm', start_timestamp: 1795942800000 }])[0].start,
    1795942800000);
  same('parseShortEpg: missing fields tolerated',
    [programmes[3].title, programmes[3].start, programmes[3].stop, programmes[3].description],
    ['', null, null, '']);
  same('parseShortEpg: wrapper object',
    xtream.parseShortEpg({ epg_listings: EPG_ITEMS }).length, 4);
  same('parseShortEpg: JSON string', xtream.parseShortEpg(SHORT_EPG_JSON).length, 4);
  same('parseShortEpg: junk -> empty',
    [xtream.parseShortEpg(null), xtream.parseShortEpg('x'), xtream.parseShortEpg({})],
    [[], [], []]);

  /* --- 6.1 parseServerInfo ------------------------------------------------ */
  var server = xtream.parseServerInfo(SERVER_JSON);
  same('parseServerInfo: offset from time_now vs timestamp_now', server.offsetMinutes, 180);
  same('parseServerInfo: timezone kept', server.timezone, 'Europe/Moscow');
  same('parseServerInfo: local clock as UTC ms', server.now, 1795953600000);
  same('parseServerInfo: bare server_info object',
    xtream.parseServerInfo(JSON.parse(SERVER_JSON).server_info).offsetMinutes, 180);
  same('parseServerInfo: legacy timestamp fallback',
    xtream.parseServerInfo({ server_info: { time_now: '2026-11-29 12:00:00',
      timestamp: 1795942800 } }).offsetMinutes, 180);
  same('parseServerInfo: timestamp_now preferred over timestamp',
    xtream.parseServerInfo({ server_info: { time_now: '2026-11-29 12:00:00',
      timestamp_now: 1795942800, timestamp: 1795942800 + 3600 } }).offsetMinutes, 180);
  same('parseServerInfo: millisecond timestamp accepted',
    xtream.parseServerInfo({ server_info: { time_now: '2026-11-29 12:00:00',
      timestamp: 1795942800000 } }).offsetMinutes, 180);
  same('parseServerInfo: negative offset',
    xtream.parseServerInfo({ server_info: {
      time_now: '2026-11-29 06:00:00', timestamp: 1795942800 } }).offsetMinutes, -180);
  same('parseServerInfo: missing clock -> null offset',
    xtream.parseServerInfo({ server_info: { timezone: 'UTC' } }).offsetMinutes, null);
  same('parseServerInfo: absurd offset rejected',
    xtream.parseServerInfo({ server_info: { time_now: '2030-01-01 00:00:00',
      timestamp: 1795942800 } }).offsetMinutes, null);
  same('parseServerInfo: junk -> null',
    [xtream.parseServerInfo('{'), xtream.parseServerInfo(null), xtream.parseServerInfo(42)],
    [null, null, null]);

  /* --- 7. toChannels ------------------------------------------------------ */
  var parsedStreams = xtream.parseStreams(STREAM_ITEMS);
  var parsedCategories = xtream.parseCategories(CATEGORY_ITEMS);
  var channels = xtream.toChannels(parsedStreams, parsedCategories, CREDS);
  same('toChannels: count', channels.length, 4);
  same('toChannels: id is stable and prefixed', channels[0].id, 'xt-101');
  same('toChannels: names, group and logo',
    [channels[0].name, channels[0].group, channels[0].logo],
    ['Первый', 'Общественные', 'http://logo.example/1.png']);
  same('toChannels: background constant', channels[0].background, '#141414');
  same('toChannels: unknown quality uses AUTO key', channels[0].streams['0'],
    'http://host.example:8080/live/user/pa%20ss%26x/101.m3u8');
  same('toChannels: no fake 1080 quality', channels[0].streams['1080'], undefined);
  same('toChannels: alt and mp4 empty', [channels[0].alt, channels[0].mp4], [[], '']);
  same('toChannels: xtream metadata', channels[0].xtream,
    { streamId: '101', archive: true, archiveDays: 3, epgChannelId: 'pervy' });
  same('toChannels: unknown category -> empty group', channels[2].group, '');
  same('toChannels: negative archiveDays clamped', channels[2].xtream.archiveDays, 0);
  var again = xtream.toChannels(parsedStreams, parsedCategories, CREDS);
  same('toChannels: ids idempotent',
    [again[0].id, again[1].id, again[2].id, again[3].id],
    ['xt-101', 'xt-102', 'xt-103', 'xt-104']);
  same('toChannels: duplicate stream ids collapse',
    xtream.toChannels([{ streamId: '7' }, { streamId: '7' }], [], CREDS).length, 1);
  same('toChannels: no creds -> empty streams',
    xtream.toChannels(parsedStreams, parsedCategories, null)[0].streams, {});
  same('toChannels: explicit ts extension',
    xtream.toChannels(parsedStreams, parsedCategories, CREDS, 'ts')[0].streams['0'],
    'http://host.example:8080/live/user/pa%20ss%26x/101.ts');
  same('toChannels: empty input',
    [xtream.toChannels(null, null, CREDS), xtream.toChannels([], [], CREDS)], [[], []]);

  var withAlt = xtream.toChannels(parsedStreams, parsedCategories, CREDS, 'm3u8', ['ts']);
  same('toChannels: alternate format goes to alt',
    withAlt[0].alt, ['http://host.example:8080/live/user/pa%20ss%26x/101.ts']);
  same('toChannels: duplicate format not repeated in alt',
    xtream.toChannels(parsedStreams, parsedCategories, CREDS, 'ts', ['ts'])[0].alt, []);

  var protoChannels = xtream.toChannels(
    [{ streamId: '1', categoryId: '__proto__' },
      { streamId: '__proto__' }, { streamId: '__proto__' }],
    [{ id: '__proto__', name: 'Proto' }], CREDS);
  same('toChannels: __proto__ category resolves', protoChannels[0].group, 'Proto');
  same('toChannels: __proto__ duplicate collapsed', protoChannels.length, 2);

  /* --- 8. create / loadLive ----------------------------------------------- */
  var clock = fixedClock(111);
  var request = makeRequest(responder());
  var client = xtream.create({ request: request, now: clock });
  same('create: returns loaders',
    [typeof client.loadLive, typeof client.loadShortEpg], ['function', 'function']);

  var liveResult = null;
  var liveDone = 0;
  client.loadLive(CREDS, function (result) {
    liveDone++;
    liveResult = result;
  });
  same('loadLive: ok', liveResult && liveResult.ok, true);
  same('loadLive: channel count', liveResult.channels.length, 4);
  same('loadLive: category count', liveResult.categories.length, 2);
  same('loadLive: error empty', liveResult.error, '');
  same('loadLive: done called once', liveDone, 1);
  same('loadLive: three api calls', request.calls.length, 3);
  same('loadLive: server info offset', liveResult.serverInfo && liveResult.serverInfo.offsetMinutes, 180);
  same('loadLive: m3u8 preferred from allowed formats',
    liveResult.channels[0].streams['0'],
    'http://host.example:8080/live/user/pa%20ss%26x/101.m3u8');
  same('loadLive: other allowed format kept as alt',
    liveResult.channels[0].alt,
    ['http://host.example:8080/live/user/pa%20ss%26x/101.ts']);
  same('loadLive: categories url', request.calls[0],
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x' +
    '&action=get_live_categories&_=111');
  same('loadLive: streams url', request.calls[1],
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x' +
    '&action=get_live_streams&_=111');
  same('loadLive: server info url', request.calls[2],
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x&_=111');

  var catFail = null;
  xtream.create({ request: makeRequest(responder({ catError: 'HTTP 500' })), now: clock })
    .loadLive(CREDS, function (result) {
      catFail = result;
    });
  same('loadLive: categories failure is not fatal',
    [catFail.ok, catFail.categories.length, catFail.channels.length, catFail.channels[0].group],
    [true, 0, 4, '']);

  var serverFail = null;
  xtream.create({ request: makeRequest(responder({ serverError: 'HTTP 500' })), now: clock })
    .loadLive(CREDS, function (result) {
      serverFail = result;
    });
  same('loadLive: server info failure is not fatal',
    [serverFail.ok, serverFail.channels.length, serverFail.serverInfo], [true, 4, null]);

  var streamFail = null;
  xtream.create({ request: makeRequest(responder({ streamError: 'HTTP 500' })), now: clock })
    .loadLive(CREDS, function (result) {
      streamFail = result;
    });
  same('loadLive: streams failure fails the load',
    [streamFail.ok, streamFail.channels.length, streamFail.error], [false, 0, 'HTTP 500']);

  var badJson = null;
  xtream.create({ request: makeRequest(responder({ streamBody: '<html>nope</html>' })), now: clock })
    .loadLive(CREDS, function (result) {
      badJson = result;
    });
  same('loadLive: invalid json reported',
    [badJson.ok, badJson.error], [false, 'invalid json']);

  var nonList = null;
  xtream.create({ request: makeRequest(responder({ streamBody: '{"user_info":{"auth":0}}' })), now: clock })
    .loadLive(CREDS, function (result) {
      nonList = result;
    });
  same('loadLive: non-list streams response rejected',
    [nonList.ok, nonList.error], [false, 'unexpected response']);

  var tsOnly = null;
  xtream.create({ request: makeRequest(responder({
    serverBody: accountBody({ auth: 1, status: 'Active', allowed_output_formats: ['ts'] })
  })), now: clock }).loadLive(CREDS, function (result) {
    tsOnly = result;
  });
  same('loadLive: ts-only panel gets ts live urls',
    [tsOnly.ok, tsOnly.channels[0].streams['0'], tsOnly.channels[0].alt],
    [true, 'http://host.example:8080/live/user/pa%20ss%26x/101.ts', []]);

  var noFormats = null;
  xtream.create({ request: makeRequest(responder({
    serverBody: accountBody({ auth: 1, status: 'Active' })
  })), now: clock }).loadLive(CREDS, function (result) {
    noFormats = result;
  });
  same('loadLive: absent allowed formats default to m3u8',
    noFormats.channels[0].streams['0'],
    'http://host.example:8080/live/user/pa%20ss%26x/101.m3u8');

  var authZero = null;
  xtream.create({ request: makeRequest(responder({
    catBody: '[]',
    streamBody: '{"user_info":{"auth":0}}',
    serverBody: accountBody({ auth: 0, status: 'Disabled' })
  })), now: clock }).loadLive(CREDS, function (result) {
    authZero = result;
  });
  same('loadLive: auth 0 fails visibly',
    [authZero.ok, authZero.error, authZero.channels.length], [false, 'auth failed', 0]);

  var authString = null;
  xtream.create({ request: makeRequest(responder({
    serverBody: accountBody({ auth: '0', status: 'Disabled' })
  })), now: clock }).loadLive(CREDS, function (result) {
    authString = result;
  });
  same('loadLive: string auth 0 fails visibly',
    [authString.ok, authString.error], [false, 'auth failed']);

  var authOnly = null;
  xtream.create({ request: makeRequest(responder({
    serverBody: accountBody({ auth: 0, status: 'Active' })
  })), now: clock }).loadLive(CREDS, function (result) {
    authOnly = result;
  });
  same('loadLive: auth 0 alone fails even with Active status',
    [authOnly.ok, authOnly.error], [false, 'auth failed']);

  var disabled = null;
  xtream.create({ request: makeRequest(responder({
    serverBody: accountBody({ auth: 1, status: 'Disabled' })
  })), now: clock }).loadLive(CREDS, function (result) {
    disabled = result;
  });
  same('loadLive: disabled status fails visibly',
    [disabled.ok, disabled.error], [false, 'auth failed']);

  var thrown = null;
  xtream.create({ request: makeRequest(function () { throw new Error('boom'); }), now: clock })
    .loadLive(CREDS, function (result) {
      thrown = result;
    });
  same('loadLive: transport throw reported', [thrown.ok, thrown.error], [false, 'request failed']);

  var twice = 0;
  xtream.create({ request: makeRequest(responder({ repeat: true })), now: clock })
    .loadLive(CREDS, function () {
      twice++;
    });
  same('loadLive: duplicate callbacks not repeated', twice, 1);

  var noDoneOk = true;
  try {
    xtream.create({ request: makeRequest(responder()), now: clock }).loadLive(CREDS);
  } catch (error) {
    noDoneOk = false;
  }
  truthy('loadLive: missing done does not throw', noDoneOk);

  var badCredsRequest = makeRequest(responder());
  var badCreds = null;
  xtream.create({ request: badCredsRequest, now: clock })
    .loadLive(null, function (result) {
      badCreds = result;
    });
  same('loadLive: bad credentials url',
    [badCreds.ok, badCreds.error, badCredsRequest.calls.length], [false, 'bad url', 0]);

  var clockThrowRequest = makeRequest(responder());
  xtream.create({
    request: clockThrowRequest,
    now: function () { throw new Error('no clock'); }
  }).loadLive(CREDS, function () {});
  same('loadLive: clock failure falls back to _=0', clockThrowRequest.calls[0].slice(-4), '&_=0');

  var noXhr = null;
  xtream.create({}).loadLive(CREDS, function (result) {
    noXhr = result;
  });
  same('loadLive: default transport without DOM', [noXhr.ok, noXhr.error], [false, 'request failed']);

  /* --- 8.1 транспорт XHR на фейковом XMLHttpRequest ----------------------- */
  var fakePartial = null;
  loadModule(source, fakeXhrTransport(statusResponder({}, 206)))
    .create({ now: clock }).loadLive(CREDS, function (result) {
      fakePartial = result;
    });
  same('xhr: 206 partial content accepted',
    [fakePartial && fakePartial.ok, fakePartial && fakePartial.channels.length,
      fakePartial && fakePartial.error], [true, 4, '']);

  var fakeNoContent = null;
  loadModule(source, fakeXhrTransport(statusResponder({}, 204, ['load'], '')))
    .create({ now: clock }).loadLive(CREDS, function (result) {
      fakeNoContent = result;
    });
  same('xhr: 204 empty body reaches json parser',
    [fakeNoContent && fakeNoContent.ok, fakeNoContent && fakeNoContent.error],
    [false, 'invalid json']);

  var fakeTimeout = null;
  var fakeTimeoutDone = 0;
  loadModule(source, fakeXhrTransport(statusResponder({}, 0, ['readystatechange', 'timeout'])))
    .create({ now: clock }).loadLive(CREDS, function (result) {
      fakeTimeoutDone++;
      fakeTimeout = result;
    });
  same('xhr: readyState 4 status 0 does not preempt timeout',
    [fakeTimeout && fakeTimeout.ok, fakeTimeout && fakeTimeout.error, fakeTimeoutDone],
    [false, 'timeout', 1]);

  var fakeNetwork = null;
  loadModule(source, fakeXhrTransport(statusResponder({}, 0, ['error'])))
    .create({ now: clock }).loadLive(CREDS, function (result) {
      fakeNetwork = result;
    });
  same('xhr: network error reported',
    [fakeNetwork && fakeNetwork.ok, fakeNetwork && fakeNetwork.error], [false, 'network']);

  var fakeZero = null;
  loadModule(source, fakeXhrTransport(statusResponder({}, 0, ['load'])))
    .create({ now: clock }).loadLive(CREDS, function (result) {
      fakeZero = result;
    });
  same('xhr: status 0 on load reported as network',
    [fakeZero && fakeZero.ok, fakeZero && fakeZero.error], [false, 'network']);

  var fakeHttp = null;
  loadModule(source, fakeXhrTransport(statusResponder({}, 500)))
    .create({ now: clock }).loadLive(CREDS, function (result) {
      fakeHttp = result;
    });
  same('xhr: http error status reported',
    [fakeHttp && fakeHttp.ok, fakeHttp && fakeHttp.error], [false, 'HTTP 500']);

  /* --- 9. create / loadShortEpg ------------------------------------------- */
  var epgRequest = makeRequest(responder());
  var epgClient = xtream.create({ request: epgRequest, now: clock });
  var epgResult = null;
  var epgDone = 0;
  epgClient.loadShortEpg(CREDS, 101, function (result) {
    epgDone++;
    epgResult = result;
  });
  same('loadShortEpg: ok', epgResult && epgResult.ok, true);
  same('loadShortEpg: programmes parsed',
    [epgResult.programmes.length, epgResult.programmes[0].title],
    [4, 'Утренние новости']);
  same('loadShortEpg: done called once', epgDone, 1);
  same('loadShortEpg: unknown panel offset leaves wall clock null',
    epgResult.programmes[2].start, null);
  same('loadShortEpg: url', epgRequest.calls[0],
    'http://host.example:8080/player_api.php?username=user&password=pa%20ss%26x' +
    '&action=get_short_epg&stream_id=101&_=111');

  var epgError = null;
  xtream.create({ request: makeRequest(responder({ epgError: 'HTTP 500' })), now: clock })
    .loadShortEpg(CREDS, 101, function (result) {
      epgError = result;
    });
  same('loadShortEpg: network error reported',
    [epgError.ok, epgError.error, epgError.programmes.length], [false, 'HTTP 500', 0]);

  var emptyIdRequest = makeRequest(responder());
  var emptyId = null;
  xtream.create({ request: emptyIdRequest, now: clock })
    .loadShortEpg(CREDS, '', function (result) {
      emptyId = result;
    });
  same('loadShortEpg: empty stream id',
    [emptyId.ok, emptyId.error, emptyIdRequest.calls.length], [false, 'bad stream id', 0]);

  var epgBadJson = null;
  xtream.create({ request: makeRequest(responder({ epgBody: 'nope' })), now: clock })
    .loadShortEpg(CREDS, 101, function (result) {
      epgBadJson = result;
    });
  same('loadShortEpg: invalid json',
    [epgBadJson.ok, epgBadJson.error], [false, 'invalid json']);

  var epgNonList = null;
  xtream.create({ request: makeRequest(responder({ epgBody: '{"x":1}' })), now: clock })
    .loadShortEpg(CREDS, 101, function (result) {
      epgNonList = result;
    });
  same('loadShortEpg: non-list response rejected',
    [epgNonList.ok, epgNonList.error], [false, 'unexpected response']);

  var epgBadUrlRequest = makeRequest(responder());
  var epgBadUrl = null;
  xtream.create({ request: epgBadUrlRequest, now: clock })
    .loadShortEpg(null, 101, function (result) {
      epgBadUrl = result;
    });
  same('loadShortEpg: bad url',
    [epgBadUrl.ok, epgBadUrl.error, epgBadUrlRequest.calls.length],
    [false, 'bad url', 0]);

  var epgTwice = 0;
  xtream.create({ request: makeRequest(responder({ repeat: true })), now: clock })
    .loadShortEpg(CREDS, 101, function () {
      epgTwice++;
    });
  same('loadShortEpg: duplicate callbacks not repeated', epgTwice, 1);

  var shiftedCreds = {
    protocol: 'http', host: 'host.example', port: 8080,
    username: 'user', password: 'pa ss&x', path: '', offsetMinutes: 180
  };
  var epgShifted = null;
  xtream.create({ request: makeRequest(responder()), now: clock })
    .loadShortEpg(shiftedCreds, 101, function (result) {
      epgShifted = result;
    });
  same('loadShortEpg: creds panel offset converts wall clock',
    epgShifted.programmes[2].start, Date.UTC(2026, 10, 29, 6, 30, 0));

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
  console.log('passed: ' + result.passed + ', failed: ' + result.failed + ', total: ' + result.checks);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждая мутация — одна точечная правка исходника. Если после неё
 * набор остался зелёным, значит проверки не проверяют это место.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'https default port becomes 80',
    search: "var port = scheme === 'https' ? 443 : 80;",
    replace: "var port = scheme === 'https' ? 80 : 80;"
  },
  {
    name: 'host not lowercased',
    search: 'host = host.toLowerCase();',
    replace: 'host = host;'
  },
  {
    name: 'endpoint file name kept in path',
    search: "path = path.replace(ENDPOINT_PATTERN, '').replace(/\\/+$/, '');",
    replace: "path = path.replace(/\\/+$/, '');"
  },
  {
    name: 'base64 trailing bits not validated',
    search: 'if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'utf8 continuation byte accepted',
    search: 'if ((follow & 0xC0) !== 0x80) {',
    replace: 'if (false) {'
  },
  {
    name: 'utf8 overlong sequence accepted',
    search: 'if (code < minimum || code > 0x10FFFF) {',
    replace: 'if (code > 0x10FFFF) {'
  },
  {
    name: 'archive minutes rounded down',
    search: 'minutes = Math.ceil(duration / 60);',
    replace: 'minutes = Math.floor(duration / 60);'
  },
  {
    name: 'archive month not one-based',
    search: 'pad2(shifted.getUTCMonth() + 1)',
    replace: 'pad2(shifted.getUTCMonth())'
  },
  {
    name: 'live extension defaults to ts',
    search: "var DEFAULT_LIVE_EXT = 'm3u8';",
    replace: "var DEFAULT_LIVE_EXT = 'ts';"
  },
  {
    name: 'archive extension defaults to m3u8',
    search: "var DEFAULT_ARCHIVE_EXT = 'ts';",
    replace: "var DEFAULT_ARCHIVE_EXT = 'm3u8';"
  },
  {
    name: 'channel id loses xt prefix',
    search: "id: 'xt-' + id,",
    replace: "id: 'x-' + id,"
  },
  {
    name: 'string archive flag ignored',
    search: "archiveFlag === true || archiveFlag === 1 || archiveFlag === '1',",
    replace: 'archiveFlag === true || archiveFlag === 1,'
  },
  {
    name: 'negative archive days kept',
    search: 'if (days < 0) days = 0;',
    replace: 'if (false) days = 0;'
  },
  {
    name: 'cache buster ignores injected clock',
    search: 'value = Number(clock());',
    replace: 'value = 0;'
  },
  {
    name: 'request error ignored',
    search: "if (error) { finish(toText(error) || 'request failed', null); return; }",
    replace: 'if (false) { finish(toText(error), null); return; }'
  },
  {
    name: 'loadLive always reports ok',
    search: 'ok: !errorText,',
    replace: 'ok: true,'
  },
  {
    name: 'server offset sign flipped',
    search: 'var minutes = Math.round((local - utc) / 60000);',
    replace: 'var minutes = Math.round((utc - local) / 60000);'
  },
  {
    name: 'server millisecond timestamp not detected',
    search: 'var utc = stamp < 1e12 ? stamp * 1000 : stamp;',
    replace: 'var utc = stamp;'
  },
  {
    name: 'server info response ignored',
    search: 'serverInfo = parseServerInfo(value);',
    replace: 'serverInfo = null;'
  },
  {
    name: 'duplicate stream ids kept',
    search: 'if (hasOwn(seen, id)) continue;',
    replace: 'if (false) continue;'
  },
  {
    name: 'base64 fallback returns empty',
    search: 'if (!bytes) return original;',
    replace: "if (!bytes) return '';"
  },
  {
    name: 'plus in query not decoded',
    search: "toText(value).replace(/\\+/g, ' ')",
    replace: "toText(value).replace(/\\+/g, '+')"
  },
  {
    name: 'provider offset ignored in archive url',
    search: 'startMs + offsetMinutes * 60000',
    replace: 'startMs'
  },
  {
    name: 'unix seconds not scaled to ms',
    search: 'number < 1e12 ? number * 1000 : number',
    replace: 'number < 1e12 ? number : number'
  },
  {
    name: 'wall clock parsed with wrong month',
    search: 'Date.UTC(year, month - 1, day, hour, minute, second)',
    replace: 'Date.UTC(year, month, day, hour, minute, second)'
  },
  {
    name: 'port range not validated',
    search: 'if (!/^\\d+$/.test(portText)) {',
    replace: 'if (false) {'
  },
  {
    name: 'stream id not percent-encoded',
    search: "encodeURIComponent(passOf(creds)) + '/' + encodeURIComponent(id)",
    replace: "encodeURIComponent(passOf(creds)) + '/' + id"
  },
  {
    name: 'server offset reads legacy timestamp instead of timestamp_now',
    search: 'var stamp = Number(info.timestamp_now);',
    replace: 'var stamp = Number(info.timestamp);'
  },
  {
    name: 'legacy timestamp fallback removed',
    search: 'if (!(isFinite(stamp) && stamp > 0)) {\n      stamp = Number(info.timestamp);\n    }',
    replace: 'if (false) {\n      stamp = Number(info.timestamp);\n    }'
  },
  {
    name: 'auth 0 not rejected',
    search: "if (auth === 0 || auth === '0' || auth === false) {",
    replace: 'if (false) {'
  },
  {
    name: 'disabled status not rejected',
    search: "if (status === 'disabled' || status === 'banned' || status === 'expired') {",
    replace: 'if (false) {'
  },
  {
    name: 'account auth failure not recorded',
    search: 'authFailure = accountFailure(value);',
    replace: "authFailure = '';"
  },
  {
    name: 'auth failure does not outrank network errors',
    search: 'var errorText = authFailure || failure;',
    replace: 'var errorText = failure;'
  },
  {
    name: 'allowed output formats not read',
    search: 'var format = chooseFormats(allowedFormats(value));',
    replace: 'var format = chooseFormats(null);'
  },
  {
    name: 'm3u8 not preferred among allowed formats',
    search: "if (formats[index] === 'm3u8') {\n        live = 'm3u8';\n        break;\n      }",
    replace: "if (false) {\n        live = 'm3u8';\n        break;\n      }"
  },
  {
    name: 'chosen live format not applied',
    search: 'liveFormat = format.live;',
    replace: 'liveFormat = DEFAULT_LIVE_EXT;'
  },
  {
    name: 'alternate formats not applied',
    search: 'altFormats = format.alts;',
    replace: 'altFormats = [];'
  },
  {
    name: 'alt stream urls not built',
    search: 'if (altUrl && altUrl !== url && alt.indexOf(altUrl) < 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'unknown quality labelled 1080',
    search: 'streamsMap[UNKNOWN_QUALITY] = url;',
    replace: "streamsMap['1080'] = url;"
  },
  {
    name: 'non-http scheme guard removed',
    search: 'if (FORBIDDEN_SCHEME_PATTERN.test(text)) {',
    replace: 'if (false) {'
  },
  {
    name: 'unbracketed ipv6 accepted',
    search: "if (host.indexOf(':') >= 0) {\n        return null;\n      }",
    replace: "if (false) {\n        return null;\n      }"
  },
  {
    name: 'epoch range guard removed',
    search: 'if (time === null || !isFinite(time) || Math.abs(time) > MAX_EPOCH_MS) {',
    replace: 'if (time === null || !isFinite(time)) {'
  },
  {
    name: 'wall clock panel offset ignored',
    search: 'return wall - offsetMinutes * 60000;',
    replace: 'return wall;'
  },
  {
    name: 'unknown wall clock offset treated as UTC',
    search: 'if (wall === null || offsetMinutes === null) {',
    replace: 'if (wall === null) {'
  },
  {
    name: 'millisecond listing timestamp scaled anyway',
    search: 'return number < 1e12 ? number * 1000 : number;',
    replace: 'return number * 1000;'
  },
  {
    name: 'utf-8 bom not stripped',
    search: "if (text.charAt(0) === '\\uFEFF') {\n      text = text.slice(1);\n    }",
    replace: "if (false) {\n      text = text.slice(1);\n    }"
  },
  {
    name: 'control characters accepted from base64',
    search: 'if (!looksLikeText(text)) return original;',
    replace: 'if (false) return original;'
  },
  {
    name: 'archive stream id not percent-encoded',
    search: "formatArchiveStart(start, offset) + '/' + encodeURIComponent(id) + '.' +",
    replace: "formatArchiveStart(start, offset) + '/' + id + '.' +"
  },
  {
    name: 'category map is a plain object',
    search: 'var names = Object.create(null);',
    replace: 'var names = {};'
  },
  {
    name: 'duplicate map is a plain object',
    search: 'var seen = Object.create(null);',
    replace: 'var seen = {};'
  },
  {
    name: 'loadShortEpg bad url guard removed',
    search: "if (!baseUrl(creds)) {\n        emit({ ok: false, programmes: [], error: 'bad url' });\n        return;\n      }",
    replace: "if (false) {\n        emit({ ok: false, programmes: [], error: 'bad url' });\n        return;\n      }"
  },
  /* Отдельной мутации на emitted-guard loadShortEpg нет: второй вызов
     транспорта схлопывают ещё два слоя в fetchJson (guard в обёртке
     callback и guard в finish), поэтому снятие любого одного слоя
     наблюдаемо не меняет. Контракт «done один раз» проверяет тест
     loadShortEpg: duplicate callbacks not repeated — он падает, если снять
     все три слоя сразу (проверено на копии вне репозитория). */
  {
    name: 'loadShortEpg ignores credentials offset',
    search: "parseShortEpg(list, creds.offsetMinutes)",
    replace: 'parseShortEpg(list)'
  },
  {
    name: 'xhr completion driven by readystatechange',
    search: 'xhr.onload = function () {',
    replace: 'xhr.onreadystatechange = function () {'
  },
  {
    name: 'xhr accepts only status 200',
    search: 'if (status >= 200 && status < 300) {',
    replace: 'if (status === 200) {'
  },
  {
    name: 'xhr status 0 branch removed',
    search: '} else if (status === 0) {',
    replace: '} else if (false) {'
  },
  {
    name: 'xhr timeout reported as network',
    search: "finish('timeout', '');",
    replace: "finish('network', '');"
  },
  {
    name: 'xhr onerror handler removed',
    search: "xhr.onerror = function () {\n        finish('network', '');\n      };",
    replace: 'xhr.onerror = function () {};'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(loadModule(source), source);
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
      result = runSuite(loadModule(mutated), mutated);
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

/* --- запуск --------------------------------------------------------------- */
var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(loadModule(source), source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
