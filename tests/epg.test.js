/*
 * tests/epg.test.js — проверка js/epg.js без зависимостей.
 * Запуск:  node tests/epg.test.js ./js/epg.js
 * Саботаж: node tests/epg.test.js ./js/epg.js --self-test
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
var MODULE_PATH = './js/epg.js';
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

function loadModule(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitEpg;
}

/* ---------------------------------------------------------------------------
 * Фикстуры. Время в XMLTV — московское (+0300), проверяем перевод в UTC:
 *   P1 = 09:00–10:00 +0300 = 06:00–07:00Z
 *   P2 = 10:00–11:00 +0300 = 07:00–08:00Z
 *   P3 = 11:30–12:00 +0300 = 08:30–09:00Z (атрибуты stop/start в обратном порядке)
 * ------------------------------------------------------------------------ */
var P1_START = Date.UTC(2026, 10, 29, 6, 0, 0);
var P1_STOP = Date.UTC(2026, 10, 29, 7, 0, 0);
var P2_START = P1_STOP;
var P2_STOP = Date.UTC(2026, 10, 29, 8, 0, 0);
var P3_START = Date.UTC(2026, 10, 29, 8, 30, 0);
var P3_STOP = Date.UTC(2026, 10, 29, 9, 0, 0);

var XMLTV = [
  '<?xml version="1.0" encoding="UTF-8"?>',
  '<tv date="20261129">',
  '  <channel id="ntv"><display-name>НТВ</display-name><display-name>NTV</display-name></channel>',
  '  <channel id="fx"><display-name lang="en">FX</display-name></channel>',
  '  <programme start="20261129090000 +0300" stop="20261129100000 +0300" channel="ntv">',
  '    <title lang="en">Morning News</title>',
  '    <title lang="ru">Утренние новости &amp; погода</title>',
  '    <desc>Новости дня</desc>',
  '    <category>Новости</category>',
  '  </programme>',
  '  <programme start="20261129100000 +0300" stop="20261129110000 +0300" channel="ntv">',
  '    <title>Дневник</title>',
  '    <desc>Описание</desc>',
  '  </programme>',
  '  <programme channel="fx" stop="20261129120000 +0300" start="20261129113000 +0300">',
  '    <title><![CDATA[Сериал &amp; кино]]></title>',
  '  </programme>',
  '</tv>'
].join('\n');

var ENTITY_XML = [
  '<tv><channel id="e"><display-name>E</display-name></channel>',
  '<programme start="20261129120000 +0000" stop="20261129130000 +0000" channel="e">',
  '<title>&#1053;&#x41F;&amp;&lt;&gt;&quot;&apos;&nbsp;</title>',
  '</programme></tv>'
].join('');

var ICON_XML = [
  '<tv><channel id="i"><display-name>I</display-name></channel>',
  '<programme start="20261129120000 +0000" stop="20261129130000 +0000" channel="i">',
  '<title>Icon</title><icon src="https://logos.example/i.png" />',
  '</programme></tv>'
].join('');

var SINGLE_QUOTE_XML = [
  "<tv><channel id='sq'><display-name lang='ru'>Канал</display-name></channel>",
  "<programme stop='20261129130000 +0000' channel='sq' start='20261129120000 +0000'>",
  "<title lang='ru'>Название</title></programme></tv>"
].join('');

var MALFORMED_XML = [
  '<tv>',
  '<programme start="bad" stop="20261129100000 +0000" channel="x"><title>Bad start</title></programme>',
  '<programme start="20261129090000 +0000" channel="x"><title>No stop</title></programme>',
  '<programme start="20261129090000 +0000" stop="20261129100000 +0000"><title>No channel</title></programme>',
  '<programme start="20261129090000 +0000" stop="20261129100000 +0000" channel="x"><title>Truncated'
].join('');

var WS_XML = [
  '<tv><programme start="20261129120000 +0000" stop="20261129130000 +0000" channel="w">',
  '<title>  Много\n   пробелов  </title></programme></tv>'
].join('');

var ENTITY_TITLE = 'НП&<>' + '"' + "'" + '&nbsp;';

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(epg) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var api = ['parseUrlTvg', 'parseXmltv', 'parseXmltvDate', 'matchChannelId',
    'nowNext', 'programmesFor', 'decodeEntities'];
  var index;
  for (index = 0; index < api.length; index++) {
    check(epg && typeof epg[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (epg && epg[api[index]]));
  }
  if (!epg || typeof epg.parseXmltv !== 'function') {
    return summary();
  }

  /* --- 1. parseUrlTvg ---------------------------------------------------- */
  var tvg = epg.parseUrlTvg('#EXTM3U url-tvg="https://iptvx.one/epg/epg.xml.gz"\n#EXTINF:-1,НТВ\nhttp://x/1.m3u8');
  same('parseUrlTvg double quotes -> url', tvg.url, 'https://iptvx.one/epg/epg.xml.gz');
  same('parseUrlTvg double quotes -> urls', tvg.urls, ['https://iptvx.one/epg/epg.xml.gz']);

  tvg = epg.parseUrlTvg("#EXTM3U x-tvg-url='https://epg.example/a.xml'");
  same('parseUrlTvg single quotes + x-tvg-url alias', tvg.url, 'https://epg.example/a.xml');

  tvg = epg.parseUrlTvg('#EXTM3U url-tvg="https://a.example/1.xml,https://b.example/2.xml"');
  same('parseUrlTvg comma separated -> both urls',
    tvg.urls, ['https://a.example/1.xml', 'https://b.example/2.xml']);
  same('parseUrlTvg comma separated -> first url', tvg.url, 'https://a.example/1.xml');

  tvg = epg.parseUrlTvg('#EXTM3U url-tvg="ftp://bad.example/e.xml"\nhttp://x');
  same('parseUrlTvg ignores non-http urls', tvg.urls, []);

  tvg = epg.parseUrlTvg('\uFEFF#EXTM3U url-tvg="https://bom.example/e.xml"\r\n#PLAYLIST:IPTVru\r\n\r\n#EXTINF:-1,НТВ\r\nhttp://x');
  same('parseUrlTvg reads BOM+CRLF header', tvg.url, 'https://bom.example/e.xml');

  tvg = epg.parseUrlTvg('#EXTM3U url-tvg="https://dup.example/e.xml"\n#EXTM3U url-tvg="https://dup.example/e.xml"');
  same('parseUrlTvg deduplicates urls', tvg.urls, ['https://dup.example/e.xml']);

  tvg = epg.parseUrlTvg('#EXTINF:-1,No header\nhttp://x');
  same('parseUrlTvg without #EXTM3U -> empty', tvg.url, '');

  var junkTvgOk = true;
  var junkTvg = [null, undefined, 0, 123, {}, []];
  for (index = 0; index < junkTvg.length; index++) {
    try {
      var junkResult = epg.parseUrlTvg(junkTvg[index]);
      if (!junkResult || junkResult.url !== '' || junkResult.urls.length !== 0) {
        junkTvgOk = false;
      }
    } catch (error) {
      junkTvgOk = false;
    }
  }
  truthy('parseUrlTvg never throws on junk', junkTvgOk);

  /* --- 2. parseXmltvDate ------------------------------------------------- */
  same('date +0300', epg.parseXmltvDate('20261129090000 +0300'), P1_START);
  same('date -0530', epg.parseXmltvDate('20261129120000 -0530'), Date.UTC(2026, 10, 29, 17, 30, 0));
  same('date without zone is UTC', epg.parseXmltvDate('20261129120000'), Date.UTC(2026, 10, 29, 12, 0, 0));
  same('date without space before zone', epg.parseXmltvDate('20261129120000+0300'),
    Date.UTC(2026, 10, 29, 9, 0, 0));
  same('date with extra spaces', epg.parseXmltvDate(' 20261129120000   +0300 '),
    Date.UTC(2026, 10, 29, 9, 0, 0));
  same('leap day 2024-02-29', epg.parseXmltvDate('20240229000000 +0000'),
    Date.UTC(2024, 1, 29, 0, 0, 0));
  same('invalid 2023-02-29 -> null', epg.parseXmltvDate('20230229000000 +0000'), null);
  same('invalid month 13 -> null', epg.parseXmltvDate('20261329000000 +0000'), null);
  same('invalid day 32 -> null', epg.parseXmltvDate('20261132000000 +0000'), null);
  same('invalid hour 26 -> null', epg.parseXmltvDate('20261129260000 +0000'), null);
  same('invalid offset +2400 -> null', epg.parseXmltvDate('20261129120000 +2400'), null);
  same('short date -> null', epg.parseXmltvDate('2026112912000'), null);
  same('trailing garbage after zone -> null', epg.parseXmltvDate('20261129120000 +0300x'), null);
  same('junk date -> null',
    [epg.parseXmltvDate(''), epg.parseXmltvDate(null), epg.parseXmltvDate(undefined), epg.parseXmltvDate('abc')],
    [null, null, null, null]);

  /* --- 3. parseXmltv: каналы и программы --------------------------------- */
  var parsed = epg.parseXmltv(XMLTV);
  same('xmltv channels count', parsed.channels.length, 2);
  same('xmltv channel ids', [parsed.channels[0].id, parsed.channels[1].id], ['ntv', 'fx']);
  same('xmltv ntv display names', parsed.channels[0].names, ['НТВ', 'NTV']);
  same('xmltv programmes count', parsed.programmes.length, 3);

  var p1 = parsed.programmes[0];
  same('programme channel', p1.channel, 'ntv');
  same('programme start offset parsed', p1.start, P1_START);
  same('programme stop parsed', p1.stop, P1_STOP);
  same('programme first title without lang', p1.title, 'Morning News');
  same('programme desc', p1.desc, 'Новости дня');
  same('programme category', p1.category, 'Новости');
  same('programme icon empty when absent', p1.icon, '');

  var ru = epg.parseXmltv(XMLTV, { lang: 'ru' });
  same('programme prefers ru title', ru.programmes[0].title, 'Утренние новости & погода');
  var en = epg.parseXmltv(XMLTV, { lang: 'en' });
  same('programme lang=en keeps English title', en.programmes[0].title, 'Morning News');

  var p3 = parsed.programmes[2];
  same('attributes in any order: fx start', p3.start, P3_START);
  same('attributes in any order: fx stop', p3.stop, P3_STOP);
  same('CDATA title is literal', p3.title, 'Сериал &amp; кино');

  /* --- 4. окно, каналы, limit ------------------------------------------- */
  var windowed = epg.parseXmltv(XMLTV, {
    from: Date.UTC(2026, 10, 29, 6, 30), to: Date.UTC(2026, 10, 29, 7, 30)
  });
  same('window keeps overlapping programmes', windowed.programmes.length, 2);

  var fromOnly = epg.parseXmltv(XMLTV, { from: P1_STOP });
  same('from == P1.stop drops P1', fromOnly.programmes.length, 2);

  var toOnly = epg.parseXmltv(XMLTV, { to: P2_START });
  same('to == P2.start drops P2', toOnly.programmes.length, 1);

  var onlyNtv = epg.parseXmltv(XMLTV, { channelIds: ['ntv'] });
  same('channelIds filter', onlyNtv.programmes.length, 2);

  var onlyFx = epg.parseXmltv(XMLTV, { channelIds: ['fx'] });
  same('channelIds filter single', onlyFx.programmes.length, 1);
  same('channelIds filter keeps channel', onlyFx.programmes[0].channel, 'fx');

  var limited = epg.parseXmltv(XMLTV, { limit: 2 });
  same('limit caps programmes', limited.programmes.length, 2);

  /* --- 5. сущности и CDATA ----------------------------------------------- */
  var entity = epg.parseXmltv(ENTITY_XML);
  same('numeric and named entities decoded', entity.programmes[0].title, ENTITY_TITLE);
  same('decodeEntities hex surrogate pair length', epg.decodeEntities('&#x1F600;').length, 2);
  same('decodeEntities surrogate high', epg.decodeEntities('&#x1F600;').charCodeAt(0), 0xD83D);
  same('decodeEntities surrogate low', epg.decodeEntities('&#x1F600;').charCodeAt(1), 0xDE00);
  same('decodeEntities unknown entity stays', epg.decodeEntities('&unknown;'), '&unknown;');
  same('decodeEntities zero code stays', epg.decodeEntities('&#0;'), '&#0;');
  same('decodeEntities uppercase AMP', epg.decodeEntities('&AMP;'), '&');
  same('decodeEntities null -> empty', epg.decodeEntities(null), '');

  var iconParsed = epg.parseXmltv(ICON_XML);
  same('icon src extracted', iconParsed.programmes[0].icon, 'https://logos.example/i.png');

  var sq = epg.parseXmltv(SINGLE_QUOTE_XML);
  same('single-quoted attributes parsed',
    [sq.channels[0].id, sq.programmes[0].channel, sq.programmes[0].title],
    ['sq', 'sq', 'Название']);

  same('title whitespace collapsed', epg.parseXmltv(WS_XML).programmes[0].title, 'Много пробелов');

  /* --- 6. мусор и усечённый XML ----------------------------------------- */
  var mal = epg.parseXmltv(MALFORMED_XML);
  same('malformed programmes: only the valid one kept', mal.programmes.length, 1);
  same('malformed keeps the programme with no stop', mal.programmes[0].title, 'No stop');
  same('missing stop -> stop equals start', mal.programmes[0].stop, mal.programmes[0].start);

  var junkParsedOk = true;
  var junkParsed = null;
  var junkThrew = '';
  try {
    junkParsed = [];
    var junkInputs = [null, undefined, 0, {}, '', 'not xml at all'];
    for (index = 0; index < junkInputs.length; index++) {
      junkParsed.push(epg.parseXmltv(junkInputs[index]));
    }
  } catch (error) {
    junkThrew = String(error);
  }
  same('parseXmltv never throws', junkThrew, '');
  for (index = 0; index < junkParsed.length; index++) {
    if (junkParsed[index].channels.length !== 0 || junkParsed[index].programmes.length !== 0) {
      junkParsedOk = false;
    }
  }
  truthy('parseXmltv junk -> empty result', junkParsedOk);

  /* --- 7. matchChannelId ------------------------------------------------- */
  same('match by exact tvg-id', epg.matchChannelId({ tvgId: 'ntv', name: 'X' }, parsed.channels), 'ntv');
  same('match tvg-id case-insensitive', epg.matchChannelId({ tvgId: 'NTV' }, parsed.channels), 'ntv');
  same('match by display-name', epg.matchChannelId({ name: 'НТВ' }, parsed.channels), 'ntv');
  same('match by normalized display-name',
    epg.matchChannelId({ name: 'НТВ (HD)' }, [{ id: 'ntv', names: ['НТВ HD'] }]), 'ntv');
  same('match returns empty when nothing matches',
    epg.matchChannelId({ tvgId: 'zzz', name: 'Нет такого' }, parsed.channels), '');
  same('match tolerates junk', [epg.matchChannelId(null, null), epg.matchChannelId({}, [])], ['', '']);
  same('exact id wins over display-name collision',
    epg.matchChannelId({ tvgId: 'fx', name: 'НТВ' }, parsed.channels), 'fx');

  /* --- 8. nowNext -------------------------------------------------------- */
  var nn = epg.nowNext(parsed.programmes, P1_START);
  same('nowNext at exact start -> now P1', nn.now && nn.now.title, 'Morning News');
  same('nowNext at exact start -> next P2', nn.next && nn.next.title, 'Дневник');

  nn = epg.nowNext(parsed.programmes, P1_STOP);
  same('nowNext at exact stop -> now P2', nn.now && nn.now.title, 'Дневник');
  same('nowNext at exact stop -> next P3', nn.next && nn.next.title, 'Сериал &amp; кино');

  var gapNow = Date.UTC(2026, 10, 29, 8, 15, 0);
  nn = epg.nowNext(parsed.programmes, gapNow);
  same('nowNext in gap -> now null', nn.now, null);
  same('nowNext in gap -> next P3', nn.next && nn.next.title, 'Сериал &amp; кино');

  nn = epg.nowNext(parsed.programmes, P3_STOP + 3600000);
  same('nowNext after the last stop -> nothing', [nn.now, nn.next], [null, null]);

  var unsorted = [parsed.programmes[2], parsed.programmes[0], parsed.programmes[1]];
  nn = epg.nowNext(unsorted, P1_START + 1800000);
  same('nowNext unsorted input picks P1', nn.now && nn.now.title, 'Morning News');
  same('nowNext unsorted input picks nearest next', nn.next && nn.next.title, 'Дневник');

  var single = [parsed.programmes[0]];
  nn = epg.nowNext(single, P1_STOP);
  same('nowNext exact stop with no successor -> now null', nn.now, null);
  nn = epg.nowNext(single, P1_START);
  same('nowNext exact start with single programme -> now P1', nn.now && nn.now.title, 'Morning News');

  var overlapping = [
    { channel: 'x', start: Date.UTC(2026, 10, 29, 6, 0), stop: Date.UTC(2026, 10, 29, 8, 0), title: 'A' },
    { channel: 'x', start: Date.UTC(2026, 10, 29, 7, 0), stop: Date.UTC(2026, 10, 29, 9, 0), title: 'B' }
  ];
  nn = epg.nowNext(overlapping, Date.UTC(2026, 10, 29, 7, 30));
  same('nowNext overlapping programmes -> latest start wins', nn.now && nn.now.title, 'B');

  nn = epg.nowNext([{ channel: 'x', start: P1_START, stop: P1_START, title: 'zero' }], P1_START);
  same('nowNext zero-length programme is not "now"', nn.now, null);

  nn = epg.nowNext(null, P1_START);
  same('nowNext junk list -> nulls', [nn.now, nn.next], [null, null]);
  nn = epg.nowNext([null, {}, { start: 'x' }], P1_START);
  same('nowNext junk items -> nulls', [nn.now, nn.next], [null, null]);

  /* --- 9. programmesFor -------------------------------------------------- */
  var ntvList = epg.programmesFor(parsed.programmes, 'ntv');
  same('programmesFor filters channel', ntvList.length, 2);
  same('programmesFor sorts by start', [ntvList[0].start, ntvList[1].start], [P1_START, P2_START]);
  var reversed = epg.programmesFor([parsed.programmes[1], parsed.programmes[0]], 'ntv');
  same('programmesFor sorts reversed input', reversed[0].title, 'Morning News');
  same('programmesFor unknown channel -> empty', epg.programmesFor(parsed.programmes, 'zzz').length, 0);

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
    name: 'entity amp returns the raw entity',
    search: "return '&';",
    replace: "return '&amp;';"
  },
  {
    name: 'timezone sign ignored',
    search: '(sign === 45 ? -1 : 1)',
    replace: '(sign === 45 ? 1 : 1)'
  },
  {
    name: 'month length not validated',
    search: 'day > daysInMonth(year, month)',
    replace: 'day > 31'
  },
  {
    name: 'now boundary: start < now instead of start <= now',
    search: 'start <= when && when < stop',
    replace: 'start < when && when < stop'
  },
  {
    name: 'stop boundary: now <= stop instead of now < stop',
    search: 'start <= when && when < stop',
    replace: 'start <= when && when <= stop'
  },
  {
    name: 'window end is exclusive -> inclusive',
    search: 'if (to !== null && start >= to) {',
    replace: 'if (to !== null && start > to) {'
  },
  {
    name: 'CDATA not unwrapped',
    search: 'if (text.slice(start, start + 9) === CDATA_OPEN) {',
    replace: 'if (false) {'
  },
  {
    name: 'preferred language ignored',
    search: 'if (lang && hasPreferred) { return preferred; }',
    replace: 'if (false) { return preferred; }'
  },
  {
    name: 'display-name matching disabled',
    search: 'if (normalizeKey(names[inner]) === name) {',
    replace: 'if (false) {'
  },
  {
    name: 'limit ignored',
    search: 'if (limit && programmes.length >= limit) {',
    replace: 'if (false) {'
  },
  {
    name: 'x-tvg-url alias ignored',
    search: "if (value === undefined) { value = attributes['x-tvg-url']; }",
    replace: "if (false) { value = ''; }"
  },
  {
    name: 'hex entity parsed as decimal',
    search: 'hex ? 16 : 10',
    replace: '10'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(loadModule(source));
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
      result = runSuite(loadModule(mutated));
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
  var result = runSuite(loadModule(source));
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
