/*
 * tests/playlist.test.js — проверка js/playlist.js без зависимостей.
 * Запуск:  node tests/playlist.test.js ./js/playlist.js
 * Саботаж: node tests/playlist.test.js ./js/playlist.js --self-test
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
var MODULE_PATH = './js/playlist.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);
var ROOT = path.join(__dirname, '..');

var passed = 0;
var failed = 0;
var skipped = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function report(ok, label, detail) {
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

/* Сравнение по типам, а не по JSON.stringify: JSON превращает NaN в null
   (NaN против ожидаемого null проходил бы), а порядок ключей влиял бы на
   результат. Массивы сравниваются поэлементно, объекты — по набору ключей. */
function deepEqual(a, b) {
  var i;
  var key;
  var aKeys;
  var bKeys;
  if (a === b) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number' && isNaN(a) && isNaN(b)) {
    return true;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) {
    return false;
  }
  if (Object.prototype.toString.call(a) === '[object Array]') {
    if (a.length !== b.length) {
      return false;
    }
    for (i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }
  aKeys = Object.keys(a);
  bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) {
    return false;
  }
  for (i = 0; i < aKeys.length; i++) {
    key = aKeys[i];
    if (!Object.prototype.hasOwnProperty.call(b, key) || !deepEqual(a[key], b[key])) {
      return false;
    }
  }
  return true;
}

function show(value) {
  if (typeof value === 'undefined') {
    return 'undefined';
  }
  if (typeof value === 'number' && isNaN(value)) {
    return 'NaN';
  }
  try {
    return JSON.stringify(value);
  } catch (error) {
    return String(value);
  }
}

function same(label, actual, expected) {
  return report(deepEqual(actual, expected), label,
    'expected ' + show(expected) + ', got ' + show(actual));
}

/* .gitattributes хранит m3u/*.txt как LF; рабочая копия может быть CRLF. */
function normalizeEol(text) {
  return String(text).replace(/\r\n?/g, '\n');
}

function truthy(label, value, detail) {
  return report(!!value, label, detail || 'got ' + JSON.stringify(value));
}

function skip(label, why) {
  checks = checks + 1;
  skipped = skipped + 1;
  if (VERBOSE) {
    console.log('SKIP ' + pad(checks) + ' ' + label + ' (' + why + ')');
  }
}

function loadModule(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitPlaylist;
}

/* ---------------------------------------------------------------------------
 * Две реальные записи из папки m3u/ (вшиты дословно).
 * нтв 1080p.txt — 5 строк, CRLF в рабочей копии (232 байта); git хранит
 * его как LF (228 байт), поэтому сравнение ниже нормализует EOL, иначе
 * свежий checkout даёт ложный FAIL. Вторая запись — одна строка с адресом.
 * ------------------------------------------------------------------------ */
var NTV_1080_FILE = '#EXTM3U url-tvg="https://iptvx.one/epg/epg.xml.gz"\r\n#PLAYLIST:IPTVru\r\n\r\n#EXTINF:-1 tvg-id="ntv" tvg-logo="https://iptvx.one/picons/ntv.png" group-title="Общественные",НТВ (HD)\r\nhttp://cdn2.ntv.ru/ntv0_hd/playlist.m3u8';
var NTV_720_FILE = 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8';

/* ---------------------------------------------------------------------------
 * Фикстура расширений M3U: catch-up, tvg-chno/tvg-rec, timeshift,
 * #EXTVLCOPT и #EXTGRP. Канал 1 — все атрибуты; канал 2 — мусор и
 * отрицательные числа; канал 3 — EXTGRP без group-title; канал 4 —
 * group-title сильнее EXTGRP; канал 5 — catchup-type, отрицательный
 * timeshift и http-referer; канал 6 — без расширений.
 * ------------------------------------------------------------------------ */
var CATCHUP_FILE = [
  '#EXTM3U',
  '#EXTVLCOPT:http-user-agent=VLC/3.0.20',
  '#EXTVLCOPT:http-referrer=https://provider.example/',
  '#EXTINF:-1 tvg-id="ch1" tvg-name="Первый HD" tvg-chno="5" tvg-logo="https://p/1.png" group-title="Кино" catchup="APPEND" catchup-source="?utc={utc}&lutc={lutc}" catchup-days="7" catchup-correction="-2.5" tvg-rec="3" timeshift="3",Первый',
  'http://provider.example/ch1/index.m3u8',
  '#EXTINF:-1 tvg-id="ch2" tvg-chno="-4" tvg-rec="-2" catchup-days="-1" catchup-correction="abc",Второй',
  'http://provider.example/ch2/index.m3u8',
  '#EXTINF:-1 tvg-id="ch3",Третий',
  '#EXTGRP:Спорт',
  'http://provider.example/ch3/index.m3u8',
  '#EXTINF:-1 group-title="Новости",Четвёртый',
  '#EXTGRP:Спорт',
  'http://provider.example/ch4/index.m3u8',
  '#EXTVLCOPT:http-referer=https://alias.example/',
  '#EXTINF:-1 catchup-type="shift" timeshift="-1",Пятый',
  'http://provider.example/ch5/index.m3u8',
  '#EXTINF:-1,Шестой',
  'http://provider.example/ch6/index.m3u8'
].join('\n');

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(Orbit) {
  passed = 0;
  failed = 0;
  skipped = 0;
  checks = 0;
  failures = [];

  /* Не разыменовываем Orbit до проверки: без модуля отчёт должен быть
     чистым FAIL каждой проверки, а не TypeError из api(). */
  function api(label, name) {
    var present = !!Orbit && typeof Orbit[name] === 'function';
    report(present, label, 'typeof = ' + (Orbit ? typeof Orbit[name] : 'no module'));
  }

  api('API parseM3U exists', 'parseM3U');
  api('API normalizeChannel exists', 'normalizeChannel');
  api('API resolveStream exists', 'resolveStream');
  api('API fallbackMp4 exists', 'fallbackMp4');
  api('API describeChannelForBanner exists', 'describeChannelForBanner');

  if (!Orbit || typeof Orbit.parseM3U !== 'function') {
    return summary();
  }

  /* --- 0. сам компаратор ------------------------------------------------ */
  truthy('comparator: NaN equals NaN', deepEqual(NaN, NaN));
  truthy('comparator: NaN differs from null', !deepEqual(NaN, null));
  truthy('comparator: object key order is ignored', deepEqual({ a: 1, b: 2 }, { b: 2, a: 1 }));
  truthy('comparator: an extra key is detected', !deepEqual({ a: 1 }, { a: 1, b: 2 }));

  /* --- 1. реальный файл нтв 1080p.txt ------------------------------------- */
  var ntv1080 = Orbit.parseM3U(NTV_1080_FILE);
  same('NTV 1080p file -> exactly 1 channel', ntv1080.length, 1);
  same('NTV 1080p name', ntv1080[0].name, 'НТВ (HD)');
  same('NTV 1080p url', ntv1080[0].url, 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8');
  same('NTV 1080p tvg-id', ntv1080[0].tvgId, 'ntv');
  same('NTV 1080p stable id is the tvg-id slug', ntv1080[0].id, 'ntv');
  same('NTV 1080p logo', ntv1080[0].logo, 'https://iptvx.one/picons/ntv.png');
  same('NTV 1080p group-title', ntv1080[0].group, 'Общественные');

  /* вшитая копия должна совпадать с файлом на диске без учёта EOL:
     .gitattributes хранит m3u/*.txt как LF, а рабочая копия бывает CRLF */
  var disk1080 = path.join(ROOT, 'm3u', 'нтв', 'нтв 1080p.txt');
  var disk720 = path.join(ROOT, 'm3u', 'нтв', 'НТВ 720p.txt');
  if (fs.existsSync(disk1080) && fs.existsSync(disk720)) {
    same('embedded fixture == m3u/нтв/нтв 1080p.txt (EOL-insensitive)',
      normalizeEol(fs.readFileSync(disk1080, 'utf8')), normalizeEol(NTV_1080_FILE));
    same('embedded fixture == m3u/нтв/НТВ 720p.txt on disk',
      fs.readFileSync(disk720, 'utf8') === NTV_720_FILE, true);
    same('real 1080p file on disk parses the same',
      Orbit.parseM3U(fs.readFileSync(disk1080, 'utf8')), ntv1080);
    same('an LF checkout of the 1080p file parses the same',
      Orbit.parseM3U(normalizeEol(fs.readFileSync(disk1080, 'utf8'))), ntv1080);
  } else {
    skip('embedded fixture == files on disk', 'm3u/ folder not readable');
  }

  /* --- 2. реальный файл НТВ 720p.txt (только адрес) ----------------------- */
  var ntv720 = Orbit.parseM3U(NTV_720_FILE);
  same('NTV 720p file (bare URL) -> exactly 1 channel', ntv720.length, 1);
  same('NTV 720p url', ntv720[0].url, 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8');
  same('NTV 720p name is taken from the URL file name', ntv720[0].name, 'mono');
  same('NTV 720p has no tvg-id', ntv720[0].tvgId, '');

  /* --- 3. BOM и LF вместо CRLF ------------------------------------------- */
  var lfBom = '\uFEFF' + NTV_1080_FILE.replace(/\r\n/g, '\n');
  same('BOM + LF variant parses to the same channel', Orbit.parseM3U(lfBom), ntv1080);

  /* UTF-8 BOM bytes decoded as ISO-8859-1: trimText does not strip them,
     stripBom does. */
  var latinBom = '\u00EF\u00BB\u00BF#EXTINF:-1 tvg-id="lb",\u041B\u0430\u0442\u0438\u043D\u0441\u043A\u0438\u0439 BOM\nhttp://example.com/lb.m3u8';
  var latinParsed = Orbit.parseM3U(latinBom);
  same('Latin-1 BOM bytes -> exactly 1 channel', latinParsed.length, 1);
  same('Latin-1 BOM keeps the first EXTINF title', latinParsed[0].name, '\u041B\u0430\u0442\u0438\u043D\u0441\u043A\u0438\u0439 BOM');

  /* --- 4. атрибуты в одинарных кавычках и в другом порядке ---------------- */
  var singleQuotes = "#EXTINF:-1 group-title='Общественные, кино' tvg-logo='https://iptvx.one/picons/ntv 1.png' tvg-id='ntv-sq' , НТВ (HD) \nhttp://cdn2.ntv.ru/ntv0_hd/playlist.m3u8";
  var sq = Orbit.parseM3U(singleQuotes);
  same('single quotes -> 1 channel', sq.length, 1);
  same('single quotes tvg-id', sq[0].tvgId, 'ntv-sq');
  same('single quotes group-title keeps a comma', sq[0].group, 'Общественные, кино');
  same('single quotes logo keeps space in the value', sq[0].logo, 'https://iptvx.one/picons/ntv 1.png');
  same('single quotes title is trimmed', sq[0].name, 'НТВ (HD)');

  /* --- 4b. значение без кавычек и апострофы ------------------------------- */
  var bareValues = Orbit.parseM3U(
    '#EXTINF:-1 tvg-id=unquoted tvg-chno=7,Название, с запятой\nhttp://example.com/bare.m3u8');
  same('unquoted attribute value is read', bareValues[0].tvgId, 'unquoted');
  same('unquoted numeric attribute is read', bareValues[0].tvgChno, 7);
  same('an unquoted last attribute still leaves the title', bareValues[0].name, 'Название, с запятой');

  var apostrophe = Orbit.parseM3U("#EXTINF:-1 tvg-id=it's,Channel Name\nhttp://example.com/apos.m3u8");
  same('an apostrophe in a bare value does not swallow the title',
    apostrophe[0].name, 'Channel Name');
  same('an apostrophe in a bare value stays in the value', apostrophe[0].tvgId, "it's");

  var rock = Orbit.parseM3U("#EXTINF:-1 tvg-name=Rock 'n' Roll,Title\nhttp://example.com/rock.m3u8");
  same('mid-value quotes do not swallow the title', rock[0].name, 'Title');
  same('a bare value ends at whitespace', rock[0].tvgName, 'Rock');

  /* --- 5. запятые в названии и внутри кавычек ----------------------------- */
  var commas = '#EXTINF:-1 tvg-id="x" group-title="Кино, сериалы",Канал, с запятой и (HD)\nhttp://example.com/a.m3u8';
  var cm = Orbit.parseM3U(commas);
  same('comma inside quotes keeps group-title whole', cm[0].group, 'Кино, сериалы');
  same('title keeps every comma after the attribute block', cm[0].name, 'Канал, с запятой и (HD)');

  /* --- 6. мусорные и враждебные строки не бросают исключение -------------- */
  var hostile = [
    '#EXTM3U',
    '#EXTINF:-1',
    '<<<< not a url >>>>',
    '#EXTINF:-1 tvg-id="broken',
    'http://ok.example/one.m3u8',
    ':: not a url ::',
    '#EXTGRP:Группа',
    'ftp:/broken',
    '#EXTINF:-1 tvg-id="two"'
  ].join('\n');
  var hostileChannels = null;
  var hostileThrew = '';
  try {
    hostileChannels = Orbit.parseM3U(hostile);
  } catch (error) {
    hostileThrew = String(error);
  }
  same('hostile lines do not throw', hostileThrew, '');
  truthy('hostile input still yields the valid URL', hostileChannels && hostileChannels.length === 1,
    'got ' + JSON.stringify(hostileChannels));
  same('hostile input keeps the valid URL', hostileChannels && hostileChannels[0].url, 'http://ok.example/one.m3u8');

  var junkInputs = [null, undefined, 0, 12345, {}, [], ''];
  var junkThrew = '';
  var junk = null;
  try {
    junk = [];
    var i;
    for (i = 0; i < junkInputs.length; i++) {
      junk.push(Orbit.parseM3U(junkInputs[i]));
    }
  } catch (error) {
    junkThrew = String(error);
  }
  same('parseM3U(non-string) never throws', junkThrew, '');
  truthy('parseM3U(non-string) returns empty arrays',
    junk && junk.length === 7 && junk[0].length === 0 && junk[3].length === 0 && junk[6].length === 0,
    'got ' + JSON.stringify(junk));

  /* --- 6b. длинный ключ не должен стоить O(n^2) -------------------------- */
  /* Старый жадный regex на 120k символов ключа шёл ~9 секунд и замораживал
     телевизор; линейный сканер — единицы миллисекунд. */
  var longKey = new Array(120001).join('a');
  var longStart = Date.now();
  var longParsed = Orbit.parseM3U('#EXTINF:-1 ' + longKey + ',Длинный\nhttp://example.com/long.m3u8');
  var longElapsed = Date.now() - longStart;
  truthy('a 120k-char attribute key run stays linear (' + longElapsed + ' ms)',
    longElapsed < 2000, 'took ' + longElapsed + ' ms');
  same('the long key run still yields its channel', longParsed.length, 1);
  same('the long key run keeps the title', longParsed[0].name, 'Длинный');

  /* --- 7. normalizeChannel: значения по умолчанию, ничего не undefined ----- */
  var bare = Orbit.normalizeChannel({}, 4);
  same('normalizeChannel keeps the index-based number', bare.num, 5);
  same('normalizeChannel default name', bare.name, 'Channel');
  same('normalizeChannel default logo is an empty string', bare.logo, '');
  same('normalizeChannel default group is an empty string', bare.group, '');
  same('normalizeChannel default background is an empty string', bare.background, '');
  same('normalizeChannel default mp4 is an empty string', bare.mp4, '');
  same('normalizeChannel streams is always an object', typeof bare.streams, 'object');
  truthy('normalizeChannel derives an id from the name', typeof bare.id === 'string' && bare.id.length > 0, 'id = ' + bare.id);
  same('normalizeChannel result has no undefined fields',
    Object.keys(bare).filter(function (key) {
      return bare[key] === undefined;
    }), []);
  same('normalizeChannel logo concatenation never prints undefined', bare.logo + '|' + bare.name, '|Channel');

  var fromFile = Orbit.normalizeChannel(ntv1080[0], 0);
  same('normalizeChannel keeps the id parseM3U assigned', fromFile.id, 'ntv');
  same('normalizeChannel slug from a Cyrillic name when no id is given',
    Orbit.normalizeChannel({ name: 'НТВ (HD)', url: 'http://h/x.m3u8' }, 0).id, 'нтв-hd');
  same('normalizeChannel keeps logo/group', fromFile.logo + '|' + fromFile.group,
    'https://iptvx.one/picons/ntv.png|Общественные');
  same('normalizeChannel puts the parsed URL into streams',
    fromFile.streams['0'], 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8');

  var labelled = Orbit.normalizeChannel({ name: 'Канал 720p', url: 'https://example.com/x.m3u8' }, 0);
  same('normalizeChannel reads the quality from the title', labelled.streams['720'], 'https://example.com/x.m3u8');
  var mp4Channel = Orbit.normalizeChannel({ name: 'Файл', url: 'https://example.com/movie.mp4' }, 0);
  same('normalizeChannel detects a direct .mp4 file', mp4Channel.mp4, 'https://example.com/movie.mp4');

  var unsafeUrl = Orbit.normalizeChannel({ name: 'Небезопасный', url: 'javascript:alert(1)' }, 0);
  same('normalizeChannel drops a non-playable URL', unsafeUrl.streams, {});
  same('normalizeChannel drops a non-playable mp4',
    Orbit.normalizeChannel({ name: 'x', mp4: 'javascript:alert(1)' }, 0).mp4, '');
  same('normalizeChannel drops a non-playable declared stream',
    Orbit.normalizeChannel({ name: 'x', streams: { '720': 'javascript:alert(1)' } }, 0).streams, {});

  var hint = Orbit.normalizeChannel({
    name: 'Подсказка',
    url: 'https://example.com/stream.m3u8',
    quality: '720'
  }, 0);
  same('normalizeChannel honours an explicit quality hint', hint.streams['720'],
    'https://example.com/stream.m3u8');

  var titleWins = Orbit.normalizeChannel({ name: 'Канал 720p', url: 'https://example.com/1080.m3u8' }, 0);
  same('the title quality wins over the URL quality', titleWins.streams['720'],
    'https://example.com/1080.m3u8');
  truthy('the losing URL quality is not used', !titleWins.streams['1080'],
    JSON.stringify(titleWins.streams));

  var declaredDedupe = Orbit.normalizeChannel({
    name: 'Дубли',
    streams: { '1080': 'https://example.com/first.m3u8', '01080': 'https://example.com/second.m3u8' }
  }, 0);
  same('the first declared stream wins when two keys normalize to one quality',
    declaredDedupe.streams['1080'], 'https://example.com/first.m3u8');
  same('a duplicate declared key does not add a stream',
    Object.keys(declaredDedupe.streams), ['1080']);

  var declaredOverUrl = Orbit.normalizeChannel({
    name: 'Канал 720p',
    url: 'https://example.com/url.m3u8',
    streams: { '720': 'https://example.com/declared.m3u8' }
  }, 0);
  same('a declared stream wins over source.url for the same quality',
    declaredOverUrl.streams['720'], 'https://example.com/declared.m3u8');

  /* --- 8. resolveStream: точное качество, вниз, вверх, null ----------------- */
  var threeQuality = Orbit.normalizeChannel({
    name: 'Три качества',
    streams: {
      '1080': 'https://example.com/1080.m3u8',
      '720': 'https://example.com/720.m3u8',
      '480': 'https://example.com/480.m3u8'
    }
  }, 0);
  same('resolveStream exact 720', Orbit.resolveStream(threeQuality, 720),
    { url: 'https://example.com/720.m3u8', quality: 720, fellTo: false });
  same('resolveStream accepts the quality as a string', Orbit.resolveStream(threeQuality, '720'),
    { url: 'https://example.com/720.m3u8', quality: 720, fellTo: false });

  var only720 = Orbit.normalizeChannel({
    name: 'Только 720',
    streams: { '720': 'https://example.com/720.m3u8' }
  }, 0);
  same('resolveStream falls down 1080 -> 720', Orbit.resolveStream(only720, 1080),
    { url: 'https://example.com/720.m3u8', quality: 720, fellTo: true });
  same('resolveStream falls down 1080 -> 720 when 480/720 exist',
    Orbit.resolveStream(Orbit.normalizeChannel({
      name: 'Низкие',
      streams: { '720': 'https://example.com/720.m3u8', '480': 'https://example.com/480.m3u8' }
    }, 0), 1080),
    { url: 'https://example.com/720.m3u8', quality: 720, fellTo: true });

  var high = Orbit.normalizeChannel({
    name: 'Высокие',
    streams: { '1080': 'https://example.com/1080.m3u8', '720': 'https://example.com/720.m3u8' }
  }, 0);
  same('resolveStream falls up 480 -> 720 when only 720/1080 exist', Orbit.resolveStream(high, 480),
    { url: 'https://example.com/720.m3u8', quality: 720, fellTo: true });

  var unknownQuality = Orbit.normalizeChannel({ name: 'НТВ (HD)', url: 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8' }, 0);
  same('resolveStream uses the unlabelled stream for any request',
    Orbit.resolveStream(unknownQuality, 720),
    { url: 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8', quality: 0, fellTo: true });
  same('resolveStream honours the quality hint on a raw channel',
    Orbit.resolveStream({ name: 'Р', url: 'https://example.com/s.m3u8', quality: '720', streams: {} }, 720),
    { url: 'https://example.com/s.m3u8', quality: 720, fellTo: false });

  var noStreams = Orbit.normalizeChannel({ name: 'Пустой' }, 0);
  same('resolveStream returns null for a channel without streams', Orbit.resolveStream(noStreams, 720), null);
  same('resolveStream returns null for null channel', Orbit.resolveStream(null, 720), null);
  same('resolveStream returns null for a channel with empty streams',
    Orbit.resolveStream({ name: 'x', streams: {} }, 720), null);
  same('resolveStream returns null for junk channels',
    [Orbit.resolveStream(undefined, 720), Orbit.resolveStream({}, 720), Orbit.resolveStream({ streams: null }, 720)],
    [null, null, null]);

  /* --- 9. fallbackMp4 ------------------------------------------------------ */
  same('fallbackMp4 returns null when there is no mp4', Orbit.fallbackMp4(noStreams), null);
  same('fallbackMp4 returns null for a junk channel', Orbit.fallbackMp4(null), null);
  same('fallbackMp4 returns the direct mp4 URL',
    Orbit.fallbackMp4(Orbit.normalizeChannel({ name: 'f', mp4: 'https://example.com/f.mp4' }, 0)),
    'https://example.com/f.mp4');
  same('fallbackMp4 also finds an .mp4 stream',
    Orbit.fallbackMp4(mp4Channel), 'https://example.com/movie.mp4');

  /* --- 10. describeChannelForBanner --------------------------------------- */
  var banner = Orbit.describeChannelForBanner(threeQuality, 720);
  same('banner number is a string', typeof banner.number, 'string');
  same('banner name', banner.name, 'Три качества');
  same('banner qualityLabel for the exact stream', banner.qualityLabel, '720p');
  var bannerFell = Orbit.describeChannelForBanner(only720, 1080);
  same('banner qualityLabel shows the stream actually used', bannerFell.qualityLabel, '720p');
  truthy('banner subtitle mentions the automatic fallback', bannerFell.subtitle.indexOf('720p') >= 0, bannerFell.subtitle);
  var bannerOffline = Orbit.describeChannelForBanner(noStreams, 720);
  same('banner qualityLabel when nothing resolves', bannerOffline.qualityLabel, 'OFFLINE');
  same('banner qualityLabel is AUTO for an unreadable stream',
    Orbit.describeChannelForBanner(unknownQuality, 720).qualityLabel, 'AUTO');

  var lowQuality = Orbit.normalizeChannel({
    name: 'Низкое',
    streams: { '240': 'https://example.com/240.m3u8' }
  }, 0);
  var lowBanner = Orbit.describeChannelForBanner(lowQuality, 480);
  same('banner prints a readable non-UI quality as <n>p', lowBanner.qualityLabel, '240p');
  truthy('banner subtitle names the 240p fallback', lowBanner.subtitle.indexOf('240p') >= 0,
    lowBanner.subtitle);

  var mp4Banner = Orbit.describeChannelForBanner(
    Orbit.normalizeChannel({ name: 'Только MP4', mp4: 'https://example.com/movie.mp4' }, 0), 720);
  same('banner subtitle marks an MP4-only channel', mp4Banner.subtitle, 'Без группы · MP4');

  same('banner name falls back to "Channel"', Orbit.describeChannelForBanner({}, 720).name, 'Channel');
  same('banner never returns undefined values',
    Object.keys(Orbit.describeChannelForBanner({}, 720)).filter(function (key) {
      return Orbit.describeChannelForBanner({}, 720)[key] === undefined;
    }), []);

  /* --- 11. assets/playlists/sample.m3u ------------------------------------ */
  var samplePath = path.join(ROOT, 'assets', 'playlists', 'sample.m3u');
  if (fs.existsSync(samplePath)) {
    var sampleChannels = Orbit.parseM3U(fs.readFileSync(samplePath, 'utf8'));
    truthy('sample.m3u parses to at least 6 channels', sampleChannels.length >= 6,
      'got ' + sampleChannels.length);
    same('sample.m3u keeps the real NTV 1080p entry (direct variant, no SUBTITLES)',
      sampleChannels[0].url, 'https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8?filter.tracks=v2a1');
    same('sample.m3u keeps the real NTV 720p entry right after it (uncompressed)',
      sampleChannels[1].url, 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8?filter.tracks=v1a1');
    same('sample.m3u contains no channel without a URL',
      sampleChannels.filter(function (channel) {
        return !channel.url;
      }), []);
    same('sample.m3u has no active mp4 channel (only a commented example)',
      sampleChannels.filter(function (channel) {
        return channel.url.indexOf('.mp4') >= 0;
      }).length, 0);
  } else {
    skip('assets/playlists/sample.m3u parses', 'file not found');
  }

  /* --- 12. расширения M3U: catch-up, tvg-chno/tvg-rec, EXTVLCOPT, EXTGRP --- */
  var ext = Orbit.parseM3U(CATCHUP_FILE);
  same('catch-up fixture parses 6 channels', ext.length, 6);
  same('catch-up: tvg-name is kept', ext[0].tvgName, 'Первый HD');
  same('catch-up: tvg-chno', ext[0].tvgChno, 5);
  same('catch-up: catchup type is lowercased', ext[0].catchup, 'append');
  same('catch-up: catchup-source is kept verbatim',
    ext[0].catchupSource, '?utc={utc}&lutc={lutc}');
  same('catch-up: catchup-days', ext[0].catchupDays, 7);
  same('catch-up: catchup-correction hours -> minutes', ext[0].catchupCorrection, -150);
  same('catch-up: tvg-rec', ext[0].tvgRec, 3);
  same('catch-up: timeshift is kept as text', ext[0].timeshift, '3');
  same('catch-up: EXTVLCOPT user-agent applies to the next channel',
    ext[0].userAgent, 'VLC/3.0.20');
  same('catch-up: EXTVLCOPT referrer applies to the next channel',
    ext[0].referrer, 'https://provider.example/');
  same('catch-up: options do not leak to the following channel',
    [ext[1].userAgent, ext[1].referrer], ['', '']);
  same('catch-up: negative counts are clamped to 0',
    [ext[1].tvgChno, ext[1].tvgRec, ext[1].catchupDays], [0, 0, 0]);
  same('catch-up: junk correction becomes 0', ext[1].catchupCorrection, 0);
  same('catch-up: EXTGRP fills a missing group', ext[2].group, 'Спорт');
  same('catch-up: group-title wins over EXTGRP', ext[3].group, 'Новости');
  same('catch-up: catchup-type alias is read', ext[4].catchup, 'shift');
  same('catch-up: negative timeshift is preserved verbatim', ext[4].timeshift, '-1');
  same('catch-up: http-referer alias is read', ext[4].referrer, 'https://alias.example/');
  same('catch-up: defaults on a plain channel',
    [ext[5].tvgName, ext[5].tvgChno, ext[5].tvgRec, ext[5].catchup, ext[5].catchupSource,
      ext[5].catchupDays, ext[5].catchupCorrection, ext[5].timeshift,
      ext[5].userAgent, ext[5].referrer],
    ['', 0, 0, '', '', 0, 0, '', '', '']);
  same('catch-up: every parsed channel has all fields',
    ext.filter(function (channel) {
      var keys = ['tvgName', 'tvgChno', 'tvgRec', 'catchup', 'catchupSource',
        'catchupDays', 'catchupCorrection', 'timeshift', 'userAgent', 'referrer'];
      var bad = false;
      var k;
      for (k = 0; k < keys.length; k++) {
        if (channel[keys[k]] === undefined) {
          bad = true;
        }
      }
      return bad;
    }).length, 0);

  var namedOnly = Orbit.parseM3U('#EXTINF:-1 tvg-name="Из твг",\nhttp://example.com/named.m3u8');
  same('an empty title falls back to tvg-name', namedOnly[0].name, 'Из твг');

  var singleCatchup = Orbit.parseM3U(
    "#EXTINF:-1 catchup='APPEND' catchup-source='?utc={utc}' catchup-correction='-1.5' tvg-chno='9',X\nhttp://h/x.ts"
  )[0];
  same('catch-up attributes accept single quotes',
    [singleCatchup.catchup, singleCatchup.catchupSource, singleCatchup.catchupCorrection,
      singleCatchup.tvgChno],
    ['append', '?utc={utc}', -90, 9]);

  var bareUrlChannel = Orbit.parseM3U('http://example.com/bare.m3u8')[0];
  same('catch-up: bare URL channel gets defaults',
    [bareUrlChannel.tvgName, bareUrlChannel.tvgChno, bareUrlChannel.tvgRec,
      bareUrlChannel.catchup, bareUrlChannel.catchupSource, bareUrlChannel.catchupDays,
      bareUrlChannel.catchupCorrection, bareUrlChannel.timeshift,
      bareUrlChannel.userAgent, bareUrlChannel.referrer],
    ['', 0, 0, '', '', 0, 0, '', '', '']);

  /* --- 12b. Kodi-суффикс URL ---------------------------------------------- */
  var kodi = Orbit.parseM3U(
    '#EXTINF:-1 tvg-id="kodi",Kodi\nhttp://h/live.ts|User-Agent=VLC/3.0.20&Referer=https://ref.example/&Unknown=1');
  same('the Kodi suffix is not part of channel.url', kodi[0].url, 'http://h/live.ts');
  same('the Kodi User-Agent suffix becomes userAgent', kodi[0].userAgent, 'VLC/3.0.20');
  same('the Kodi Referer suffix becomes referrer', kodi[0].referrer, 'https://ref.example/');

  var kodiQuoted = Orbit.parseM3U("#EXTINF:-1,К\nhttp://h/a.ts|User-Agent='VLC 3'");
  same('Kodi suffix values may be quoted', kodiQuoted[0].userAgent, 'VLC 3');

  var kodiNormalized = Orbit.normalizeChannel({ name: 'K', url: 'http://h/live.ts|User-Agent=VLC' }, 0);
  same('normalizeChannel strips a suffix left in raw.url',
    kodiNormalized.streams['0'], 'http://h/live.ts');
  same('resolveStream never returns a suffix',
    Orbit.resolveStream({ name: 'K', url: 'http://h/live.ts|User-Agent=VLC', streams: {} }, 0).url,
    'http://h/live.ts');

  /* --- 12c. дедупликация, слияние качеств, стабильные id ------------------ */
  var duplicates = Orbit.parseM3U([
    '#EXTINF:-1 tvg-id="one" tvg-name="One",One',
    'http://example.com/one.m3u8',
    '#EXTINF:-1 tvg-id="one" tvg-name="One",One',
    'http://example.com/one.m3u8',
    '#EXTINF:-1 tvg-id="two",Two',
    'http://example.com/two.m3u8'
  ].join('\n'));
  same('exact duplicate rows are parsed once', duplicates.length, 2);
  same('duplicates keep stable distinct ids', [duplicates[0].id, duplicates[1].id], ['one', 'two']);

  /* URL без цифр качества: качество строки читается только из названия */
  var sameIdDifferentQuality = Orbit.parseM3U([
    '#EXTINF:-1 tvg-id="multi",Multi 1080p',
    'http://example.com/hd.m3u8',
    '#EXTINF:-1 tvg-id="multi",Multi 720p',
    'http://example.com/sd.m3u8'
  ].join('\n'));
  same('same-id rows with different qualities merge into one channel',
    sameIdDifferentQuality.length, 1);
  same('the merged channel exposes every quality as a stream',
    sameIdDifferentQuality[0].streams,
    { '1080': 'http://example.com/hd.m3u8', '720': 'http://example.com/sd.m3u8' });
  same('the merged channel keeps the first URL for single-URL callers',
    sameIdDifferentQuality[0].url, 'http://example.com/hd.m3u8');

  var sameQualityRows = Orbit.parseM3U([
    '#EXTINF:-1 tvg-id="dupq",Дубль 720p',
    'http://example.com/a.m3u8',
    '#EXTINF:-1 tvg-id="dupq",Дубль 720p',
    'http://example.com/b.m3u8'
  ].join('\n'));
  same('same-id rows with the same quality stay separate (no data loss)',
    sameQualityRows.length, 2);
  same('the second same-quality row gets a unique id',
    [sameQualityRows[0] && sameQualityRows[0].id, sameQualityRows[1] && sameQualityRows[1].id],
    ['dupq', 'dupq-2']);

  var sameUrlDifferentId = Orbit.parseM3U([
    '#EXTINF:-1 tvg-id="a",A',
    'http://example.com/shared.m3u8',
    '#EXTINF:-1 tvg-id="b",B',
    'http://example.com/shared.m3u8'
  ].join('\n'));
  same('the same URL under different tvg-ids is not a duplicate', sameUrlDifferentId.length, 2);

  var sameNameRows = Orbit.parseM3U([
    '#EXTINF:-1,Кино',
    'http://example.com/1.m3u8',
    '#EXTINF:-1,Кино',
    'http://example.com/2.m3u8'
  ].join('\n'));
  same('same-name rows get unique stable name-slug ids',
    [sameNameRows[0].id, sameNameRows[1].id], ['кино', 'кино-2']);

  /* --- 13. normalizeChannel: catch-up поля -------------------------------- */
  var rawCatchup = Orbit.normalizeChannel({
    name: 'Тест', url: 'http://h/x.m3u8',
    tvgName: 'Test HD', tvgChno: '12', tvgRec: '4',
    catchup: 'APPEND', catchupSource: 'http://h/a/{utc}',
    catchupDays: '9', catchupCorrection: -90, timeshift: 3,
    userAgent: 'UA', referrer: 'https://r/'
  }, 0);
  same('normalizeChannel keeps the catch-up fields',
    [rawCatchup.tvgName, rawCatchup.tvgChno, rawCatchup.tvgRec, rawCatchup.catchup,
      rawCatchup.catchupSource, rawCatchup.catchupDays, rawCatchup.catchupCorrection,
      rawCatchup.timeshift, rawCatchup.userAgent, rawCatchup.referrer],
    ['Test HD', 12, 4, 'append', 'http://h/a/{utc}', 9, -90, '3', 'UA', 'https://r/']);

  var clamped = Orbit.normalizeChannel({ tvgChno: -1, tvgRec: -2, catchupDays: -3 }, 0);
  same('normalizeChannel clamps negative counts',
    [clamped.tvgChno, clamped.tvgRec, clamped.catchupDays], [0, 0, 0]);

  var bareCatchup = Orbit.normalizeChannel({}, 0);
  same('normalizeChannel defaults for missing catch-up fields',
    [bareCatchup.tvgName, bareCatchup.tvgChno, bareCatchup.tvgRec, bareCatchup.catchup,
      bareCatchup.catchupSource, bareCatchup.catchupDays, bareCatchup.catchupCorrection,
      bareCatchup.timeshift, bareCatchup.userAgent, bareCatchup.referrer],
    ['', 0, 0, '', '', 0, 0, '', '', '']);

  var roundTrip = Orbit.normalizeChannel(ext[0], 0);
  same('normalizeChannel is idempotent on every parsed field',
    [roundTrip.id, roundTrip.name, roundTrip.num, roundTrip.logo, roundTrip.group,
      roundTrip.tvgId, roundTrip.tvgName, roundTrip.tvgChno, roundTrip.tvgRec,
      roundTrip.catchup, roundTrip.catchupSource, roundTrip.catchupDays,
      roundTrip.catchupCorrection, roundTrip.timeshift, roundTrip.userAgent,
      roundTrip.referrer, roundTrip.streams, roundTrip.mp4],
    ['ch1', 'Первый', 1, 'https://p/1.png', 'Кино',
      'ch1', 'Первый HD', 5, 3,
      'append', '?utc={utc}&lutc={lutc}', 7,
      -150, '3', 'VLC/3.0.20',
      'https://provider.example/', { '0': 'http://provider.example/ch1/index.m3u8' }, '']);

  return summary();
}

function summary() {
  return {
    passed: passed,
    failed: failed,
    skipped: skipped,
    checks: checks,
    failures: failures.slice(0)
  };
}

function printSummary(result) {
  console.log('');
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', skipped: ' + result.skipped + ', total: ' + result.checks);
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
    name: 'catch-up type is not lowercased',
    search: 'return trimText(value).toLowerCase();',
    replace: 'return trimText(value);'
  },
  {
    name: 'catchup-correction hours are not converted to minutes',
    search: 'return Math.round(hours * 60);',
    replace: 'return Math.round(hours);'
  },
  {
    name: 'EXTGRP never fills a missing group',
    search: 'if (pending && !pending.group && group) {',
    replace: 'if (false) {'
  },
  {
    name: 'EXTVLCOPT user-agent is ignored',
    search: "if (option.key === 'http-user-agent') {",
    replace: 'if (false) {'
  },
  {
    name: 'EXTVLCOPT referrer is ignored',
    search: "} else if (option.key === 'http-referrer' || option.key === 'http-referer') {",
    replace: '} else if (false) {'
  },
  {
    name: 'EXTVLCOPT options leak to the following channel',
    search: "options.userAgent = '';",
    replace: 'options.userAgent = options.userAgent;'
  },
  {
    name: 'negative counts are not clamped',
    search: 'if (isNaN(number) || number < 0) {',
    replace: 'if (isNaN(number)) {'
  },
  {
    name: 'catchup-source is ignored',
    search: "catchupSource: trimText(attributes['catchup-source']),",
    replace: "catchupSource: '',"
  },
  {
    name: 'a non-playable URL scheme is accepted',
    search: 'if (!url || !URL_PATTERN.test(url)) {',
    replace: 'if (!url) {'
  },
  {
    name: 'an empty title does not fall back to tvg-name',
    search: 'if (!title) {',
    replace: 'if (false) {'
  },
  {
    name: 'the title is not trimmed',
    search: 'var title = trimText(parts.title);',
    replace: 'var title = parts.title;'
  },
  {
    name: 'the AUTO quality label is lowercased',
    search: "return 'AUTO';",
    replace: "return 'auto';"
  },
  {
    name: 'the MP4 banner suffix is not added',
    search: "subtitle = subtitle + ' · MP4';",
    replace: 'subtitle = subtitle;'
  },
  {
    name: 'a numeric quality label prints as AUTO',
    search: "return key + 'p';",
    replace: "return 'AUTO';"
  },
  {
    name: 'the Latin-1 BOM is not stripped',
    search: "if (text.slice(0, 3) === '\\u00EF\\u00BB\\u00BF') {",
    replace: 'if (false) {'
  },
  {
    name: 'a declared stream is overwritten by a later duplicate key',
    search: '        if (!quality) {\n' +
      '          quality = UNKNOWN_QUALITY;\n' +
      '        }\n' +
      '        if (!hasOwn(streams, quality)) {\n' +
      '          streams[quality] = url;\n' +
      '        }',
    replace: '        if (!quality) {\n' +
      '          quality = UNKNOWN_QUALITY;\n' +
      '        }\n' +
      '        streams[quality] = url;'
  },
  {
    name: 'source.url overwrites a declared stream',
    search: '      if (!hasOwn(streams, quality)) {\n' +
      '        streams[quality] = url;\n' +
      '      }',
    replace: '      streams[quality] = url;'
  },
  {
    name: 'the URL quality wins over the title quality',
    search: '      quality = qualityKey(source.quality) ||\n' +
      '        detectQuality(source.name) ||\n' +
      '        detectQuality(url) ||\n' +
      '        UNKNOWN_QUALITY;',
    replace: '      quality = qualityKey(source.quality) ||\n' +
      '        detectQuality(url) ||\n' +
      '        detectQuality(source.name) ||\n' +
      '        UNKNOWN_QUALITY;'
  },
  {
    name: 'the source.quality hint is ignored',
    search: 'quality = qualityKey(source.quality) ||',
    replace: "quality = '' ||"
  },
  {
    name: 'the channel.quality hint is ignored',
    search: 'value = qualityKey(channel.quality) || detectQuality(channel.name) || detectQuality(url) || UNKNOWN_QUALITY;',
    replace: 'value = detectQuality(channel.name) || detectQuality(url) || UNKNOWN_QUALITY;'
  },
  {
    name: 'unquoted attribute values become empty',
    search: '        valueStart = index;\n' +
      '        while (index < length && !SPACE_CHAR.test(body.charAt(index))) {\n' +
      '          index++;\n' +
      '        }\n' +
      '        value = body.slice(valueStart, index);',
    replace: '        valueStart = index;\n' +
      '        while (index < length && !SPACE_CHAR.test(body.charAt(index))) {\n' +
      '          index++;\n' +
      '        }\n' +
      '        value = body.slice(valueStart, valueStart);'
  },
  {
    name: 'single quotes do not open a quoted value in splitExtinf',
    search: '        if (character === \'"\' || character === "\'") {\n' +
      '          quote = character;',
    replace: '        if (character === \'"\') {\n' +
      '          quote = character;'
  },
  {
    name: 'a quote inside a bare value opens a quoted value',
    search: '      if (inBareValue) {\n' +
      "        if (character === ',') {",
    replace: '      if (inBareValue) {\n' +
      '        if (character === \'"\' || character === "\'") {\n' +
      '          quote = character;\n' +
      '          index++;\n' +
      '          continue;\n' +
      '        }\n' +
      "        if (character === ',') {"
  },
  {
    name: 'exact duplicate rows are not deduplicated',
    search: 'if (hasOwn(seen, key)) {',
    replace: 'if (false) {'
  },
  {
    name: 'dedupe keys on the URL only',
    search: "key = row.tvgId + '\\u0001' + row.name + '\\u0001' + row.url + '\\u0001' + rowQuality(row);",
    replace: 'key = row.url;'
  },
  {
    name: 'row quality ignores the title',
    search: 'return detectQuality(row.name) || detectQuality(row.url) || UNKNOWN_QUALITY;',
    replace: 'return detectQuality(row.url) || UNKNOWN_QUALITY;'
  },
  {
    name: 'multi-quality rows are not merged',
    search: 'if (!group.merge) {',
    replace: 'if (true) {'
  },
  {
    name: 'same-quality rows are merged anyway',
    search: 'if (quality === UNKNOWN_QUALITY || hasOwn(group.streams, quality)) {',
    replace: 'if (false) {'
  },
  {
    name: 'the id uniqueness suffix is never added',
    search: 'while (hasOwn(used, candidate)) {',
    replace: 'while (false) {'
  },
  {
    name: 'the id ignores the tvg-id',
    search: "base = slugify(row.tvgId) || slugify(row.name) || ('channel-' + (index + 1));",
    replace: "base = slugify(row.name) || ('channel-' + (index + 1));"
  },
  {
    name: 'normalizeChannel drops the tvg-id',
    search: '      tvgId: tvgId,\n',
    replace: "      tvgId: '',\n"
  },
  {
    name: 'the Kodi suffix is not split off the URL line',
    search: 'urlInfo = splitUrlOptions(line);',
    replace: "urlInfo = { url: line, userAgent: '', referrer: '' };"
  },
  {
    name: 'the Kodi User-Agent suffix is ignored',
    search: 'userAgent: urlInfo.userAgent || options.userAgent,',
    replace: 'userAgent: options.userAgent,'
  },
  {
    name: 'the Kodi Referer suffix is ignored',
    search: 'referrer: urlInfo.referrer || options.referrer',
    replace: 'referrer: options.referrer'
  },
  {
    name: 'usableUrl keeps a Kodi suffix',
    search: 'var url = splitUrlOptions(value).url;',
    replace: 'var url = trimText(value);'
  },
  {
    name: 'attribute scan falls back to the old quadratic regex',
    search: '  function parseAttributes(text) {',
    replace: '  function parseAttributes(text) {\n' +
      '    var legacyPattern = /([A-Za-z0-9_.\\-]+)\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s"\']+))/g;\n' +
      '    var legacyOut = {};\n' +
      '    var legacyMatch;\n' +
      '    var legacyText = toText(text);\n' +
      '    while ((legacyMatch = legacyPattern.exec(legacyText)) !== null) {\n' +
      '      legacyOut[legacyMatch[1].toLowerCase()] = legacyMatch[2] !== undefined ?\n' +
      '        legacyMatch[2] : (legacyMatch[3] !== undefined ? legacyMatch[3] : legacyMatch[4]);\n' +
      '    }\n' +
      '    return legacyOut;\n'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(loadModule(source));
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.skipped + ' skipped, ' + base.checks + ' checks');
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
