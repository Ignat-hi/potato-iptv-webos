/*
 * tests/playlist.test.js — проверка js/playlist.js без зависимостей.
 * Запуск: node tests/playlist.test.js ./js/playlist.js
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Каждая проверка печатает PASS/FAIL, код выхода 1 при любом FAIL.
 */
var fs = require('fs');
var path = require('path');
var vm = require('vm');

var MODULE_PATH = process.argv[2] || './js/playlist.js';
var ROOT = path.join(__dirname, '..');

var passed = 0;
var failed = 0;
var skipped = 0;
var counter = 0;

function report(ok, label, detail) {
  counter = counter + 1;
  var prefix = counter < 10 ? '0' + counter : String(counter);
  if (ok) {
    passed = passed + 1;
    console.log('PASS ' + prefix + ' ' + label);
  } else {
    failed = failed + 1;
    console.log('FAIL ' + prefix + ' ' + label + (detail ? ' -> ' + detail : ''));
  }
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  report(a === e, label, 'expected ' + e + ', got ' + a);
}

function truthy(label, value, detail) {
  report(!!value, label, detail || 'got ' + JSON.stringify(value));
}

function skip(label, why) {
  counter = counter + 1;
  skipped = skipped + 1;
  console.log('SKIP ' + counter + ' ' + label + ' (' + why + ')');
}

/* ---------------------------------------------------------------------------
 * Оригинальные байты двух реальных файлов из папки m3u/ (вшиты дословно).
 * нтв 1080p.txt — 232 байта, CRLF, без перевода строки в конце.
 * НТВ 720p.txt  — 53 байта, одна строка с адресом, без #EXTINF.
 * ------------------------------------------------------------------------ */
var NTV_1080_FILE = '#EXTM3U url-tvg="https://iptvx.one/epg/epg.xml.gz"\r\n#PLAYLIST:IPTVru\r\n\r\n#EXTINF:-1 tvg-id="ntv" tvg-logo="https://iptvx.one/picons/ntv.png" group-title="Общественные",НТВ (HD)\r\nhttp://cdn2.ntv.ru/ntv0_hd/playlist.m3u8';
var NTV_720_FILE = 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8';

/* --- загрузка модуля в поддельный window ---------------------------------- */
var source = fs.readFileSync(path.resolve(MODULE_PATH), 'utf8');
var sandbox = { window: {}, console: console };
vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
var Orbit = sandbox.window.OrbitPlaylist;

if (!Orbit || typeof Orbit.parseM3U !== 'function') {
  console.log('FAIL 00 window.OrbitPlaylist is missing in ' + MODULE_PATH);
  process.exit(1);
}

function api(label, name) {
  report(typeof Orbit[name] === 'function', label, 'typeof = ' + typeof Orbit[name]);
}

api('API parseM3U exists', 'parseM3U');
api('API normalizeChannel exists', 'normalizeChannel');
api('API resolveStream exists', 'resolveStream');
api('API fallbackMp4 exists', 'fallbackMp4');
api('API describeChannelForBanner exists', 'describeChannelForBanner');

/* --- 1. реальный файл нтв 1080p.txt --------------------------------------- */
var ntv1080 = Orbit.parseM3U(NTV_1080_FILE);
same('NTV 1080p file -> exactly 1 channel', ntv1080.length, 1);
same('NTV 1080p name', ntv1080[0].name, 'НТВ (HD)');
same('NTV 1080p url', ntv1080[0].url, 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8');
same('NTV 1080p tvg-id', ntv1080[0].tvgId, 'ntv');
same('NTV 1080p logo', ntv1080[0].logo, 'https://iptvx.one/picons/ntv.png');
same('NTV 1080p group-title', ntv1080[0].group, 'Общественные');

/* вшитая копия должна совпадать с файлом на диске байт в байт */
var disk1080 = path.join(ROOT, 'm3u', 'нтв', 'нтв 1080p.txt');
var disk720 = path.join(ROOT, 'm3u', 'нтв', 'НТВ 720p.txt');
if (fs.existsSync(disk1080) && fs.existsSync(disk720)) {
  same('embedded fixture == m3u/нтв/нтв 1080p.txt on disk',
    fs.readFileSync(disk1080, 'utf8') === NTV_1080_FILE, true);
  same('embedded fixture == m3u/нтв/НТВ 720p.txt on disk',
    fs.readFileSync(disk720, 'utf8') === NTV_720_FILE, true);
  same('real 1080p file on disk parses the same',
    Orbit.parseM3U(fs.readFileSync(disk1080, 'utf8')), ntv1080);
} else {
  skip('embedded fixture == files on disk', 'm3u/ folder not readable');
}

/* --- 2. реальный файл НТВ 720p.txt (только адрес) ------------------------- */
var ntv720 = Orbit.parseM3U(NTV_720_FILE);
same('NTV 720p file (bare URL) -> exactly 1 channel', ntv720.length, 1);
same('NTV 720p url', ntv720[0].url, 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8');
same('NTV 720p name is taken from the URL file name', ntv720[0].name, 'mono');
same('NTV 720p has no tvg-id', ntv720[0].tvgId, '');

/* --- 3. BOM и LF вместо CRLF ---------------------------------------------- */
var lfBom = '\uFEFF' + NTV_1080_FILE.replace(/\r\n/g, '\n');
same('BOM + LF variant parses to the same channel', Orbit.parseM3U(lfBom), ntv1080);

/* --- 4. атрибуты в одинарных кавычках и в другом порядке ------------------ */
var singleQuotes = "#EXTINF:-1 group-title='Общественные' tvg-logo='https://iptvx.one/picons/ntv 1.png' tvg-id='ntv-sq' ,НТВ (HD)\nhttp://cdn2.ntv.ru/ntv0_hd/playlist.m3u8";
var sq = Orbit.parseM3U(singleQuotes);
same('single quotes -> 1 channel', sq.length, 1);
same('single quotes tvg-id', sq[0].tvgId, 'ntv-sq');
same('single quotes group-title', sq[0].group, 'Общественные');
same('single quotes logo keeps space in the value', sq[0].logo, 'https://iptvx.one/picons/ntv 1.png');
same('single quotes title is trimmed', sq[0].name, 'НТВ (HD)');

/* --- 5. запятые в названии и внутри кавычек ------------------------------- */
var commas = '#EXTINF:-1 tvg-id="x" group-title="Кино, сериалы",Канал, с запятой и (HD)\nhttp://example.com/a.m3u8';
var cm = Orbit.parseM3U(commas);
same('comma inside quotes keeps group-title whole', cm[0].group, 'Кино, сериалы');
same('title keeps every comma after the attribute block', cm[0].name, 'Канал, с запятой и (HD)');

/* --- 6. мусорные и враждебные строки не бросают исключение ---------------- */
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

/* --- 7. normalizeChannel: значения по умолчанию, ничего не undefined ------ */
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
same('normalizeChannel slug from a Cyrillic name', fromFile.id, 'нтв-hd');
same('normalizeChannel keeps logo/group', fromFile.logo + '|' + fromFile.group,
  'https://iptvx.one/picons/ntv.png|Общественные');
same('normalizeChannel puts the parsed URL into streams',
  fromFile.streams['0'], 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8');

var labelled = Orbit.normalizeChannel({ name: 'Канал 720p', url: 'https://example.com/x.m3u8' }, 0);
same('normalizeChannel reads the quality from the title', labelled.streams['720'], 'https://example.com/x.m3u8');
var mp4Channel = Orbit.normalizeChannel({ name: 'Файл', url: 'https://example.com/movie.mp4' }, 0);
same('normalizeChannel detects a direct .mp4 file', mp4Channel.mp4, 'https://example.com/movie.mp4');

/* --- 8. resolveStream: точное качество, вниз, вверх, null ------------------ */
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
  same('sample.m3u keeps the real NTV 1080p entry',
    sampleChannels[0].url, 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8');
  same('sample.m3u keeps the real NTV 720p entry right after it',
    sampleChannels[1].url, 'https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8');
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

/* --- итог --------------------------------------------------------------- */
console.log('');
console.log('passed: ' + passed + ', failed: ' + failed + ', skipped: ' + skipped + ', total: ' + counter);
if (failed > 0) {
  console.log('RESULT: FAIL');
  process.exit(1);
}
console.log('RESULT: PASS');
