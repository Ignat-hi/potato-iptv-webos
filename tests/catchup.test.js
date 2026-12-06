/*
 * tests/catchup.test.js — проверка js/catchup.js без зависимостей.
 * Запуск:  node tests/catchup.test.js ./js/catchup.js
 * Саботаж: node tests/catchup.test.js ./js/catchup.js --self-test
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
var MODULE_PATH = './js/catchup.js';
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

function pad(value, size) {
  var text = String(value);
  while (text.length < size) {
    text = '0' + text;
  }
  return text;
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) {
      console.log('PASS ' + pad(checks, 2) + ' ' + label);
    }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) {
      console.log('FAIL ' + pad(checks, 2) + ' ' + label + (detail ? ' -> ' + detail : ''));
    }
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function loadModule(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitCatchup;
}

/* Соседний модуль парсера для интеграционной проверки: M3U -> канал ->
 * catch-up URL. Отсутствует, если тест запускают на копии модуля вне репозитория. */
var PLAYLIST_PATH = path.join(path.dirname(MODULE_PATH), 'playlist.js');

function loadPlaylist() {
  try {
    var playlistSource = fs.readFileSync(PLAYLIST_PATH, 'utf8');
    var sandbox = { window: {}, console: console };
    vm.runInNewContext(playlistSource, sandbox, { filename: PLAYLIST_PATH });
    return sandbox.window.OrbitPlaylist || null;
  } catch (error) {
    return null;
  }
}

var PLAYLIST = loadPlaylist();

/* ---------------------------------------------------------------------------
 * Фиксированное время: 2026-11-29 09:00:00Z .. 10:00:00Z, «сейчас» 09:30:00Z.
 * Локальные проверки считаются через Date теста, поэтому не зависят от
 * часового пояса машины.
 * ------------------------------------------------------------------------ */
var MINUTE = 60000;
var HOUR = 60 * MINUTE;
var START = Date.UTC(2026, 10, 29, 9, 0, 0);
var STOP = START + HOUR;
var NOW = START + 30 * MINUTE;

function seconds(milliseconds) {
  return String(Math.floor(milliseconds / 1000));
}

function localStamp(milliseconds) {
  var date = new Date(milliseconds);
  return pad(date.getFullYear(), 4) + pad(date.getMonth() + 1, 2) + pad(date.getDate(), 2) +
    pad(date.getHours(), 2) + pad(date.getMinutes(), 2) + pad(date.getSeconds(), 2);
}

var PROG = { start: START, stop: STOP };
var OPTS = { now: NOW };
var START_SEC = seconds(START);
var STOP_SEC = seconds(STOP);
var NOW_SEC = seconds(NOW);

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(archive) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var api = ['available', 'mode', 'build', 'formatStamp', 'durationSec', 'applyTemplate'];
  var index;
  for (index = 0; index < api.length; index++) {
    check(archive && typeof archive[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (archive && archive[api[index]]));
  }
  if (!archive || typeof archive.build !== 'function') {
    return summary();
  }

  /* --- 1. durationSec ---------------------------------------------------- */
  same('durationSec one hour', archive.durationSec(START, STOP), 3600);
  same('durationSec 90 minutes', archive.durationSec(START, START + 90 * MINUTE), 5400);
  same('durationSec zero-length programme', archive.durationSec(START, START), 0);
  same('durationSec reversed stop/start -> 0', archive.durationSec(STOP, START), 0);
  same('durationSec floors milliseconds', archive.durationSec(START, START + 2500), 2);
  same('durationSec junk -> 0',
    [archive.durationSec(null, STOP), archive.durationSec('x', STOP),
      archive.durationSec(START, undefined), archive.durationSec(NaN, NaN)],
    [0, 0, 0, 0]);
  same('durationSec accepts only finite numbers',
    [archive.durationSec('0', '1000'), archive.durationSec(Infinity, STOP)],
    [0, 0]);

  /* --- 2. formatStamp ---------------------------------------------------- */
  same('formatStamp UTC', archive.formatStamp(START, true), '20261129090000');
  same('formatStamp UTC pads month/day/hour',
    archive.formatStamp(Date.UTC(2026, 0, 5, 4, 3, 2), true), '20260105040302');
  same('formatStamp local from local Date fields',
    archive.formatStamp(new Date(2026, 0, 5, 4, 3, 2).getTime(), false), '20260105040302');
  same('formatStamp local matches local date fields',
    archive.formatStamp(START, false), localStamp(START));
  same('formatStamp treats the utc flag as truthy',
    archive.formatStamp(START, 1), '20261129090000');
  same('formatStamp junk -> empty',
    [archive.formatStamp(null, true), archive.formatStamp(undefined, true),
      archive.formatStamp('x', true), archive.formatStamp(NaN, true)],
    ['', '', '', '']);
  same('formatStamp out-of-range date -> empty', archive.formatStamp(1e20, true), '');

  /* --- 3. available ------------------------------------------------------ */
  var appendChannel = { url: 'http://host/ch3.ts', catchup: 'append', catchupSource: '?utc={utc}' };
  same('available append with source and live URL', archive.available(appendChannel), true);
  same('available append without source',
    archive.available({ url: 'http://h/x.ts', catchup: 'append' }), false);
  same('available append without live URL',
    archive.available({ catchup: 'append', catchupSource: '?x=1' }), false);
  same('available default with source',
    archive.available({ catchup: 'default', catchupSource: 'http://h/a/{utc}.ts' }), true);
  same('available default without source becomes shift',
    archive.available({ catchup: 'default', url: 'http://h/live.ts' }), true);
  same('available default with a non-URL source and no live URL',
    archive.available({ catchup: 'default', catchupSource: 'x' }), false);
  same('available shift without live URL and source',
    archive.available({ catchup: 'shift' }), false);
  same('available shift with live URL',
    archive.available({ catchup: 'shift', url: 'http://h/live.ts' }), true);
  same('available archive implied by catchup-days',
    archive.available({ url: 'http://h/live.ts', catchupDays: 3 }), true);
  same('available archive implied by tvg-rec',
    archive.available({ url: 'http://h/live.ts', tvgRec: 5 }), true);
  same('available archive implied by timeshift days',
    archive.available({ url: 'http://h/live.ts', timeshift: '4' }), true);
  same('available negative timeshift does not imply archive',
    archive.available({ url: 'http://h/live.ts', timeshift: '-4' }), false);
  same('available no catch-up at all', archive.available({ url: 'http://h/live.ts' }), false);
  same('available flussonic with an HLS URL',
    archive.available({ catchup: 'flussonic', url: 'http://h/ch4/index.m3u8' }), true);
  same('available flussonic with a bare stream URL',
    archive.available({ catchup: 'flussonic', url: 'http://h/live/ch4' }), false);
  same('available unknown type with source',
    archive.available({ catchup: 'zzz', catchupSource: 'http://h/a/{start}.ts' }), true);
  same('available unknown type without source', archive.available({ catchup: 'zzz' }), false);
  same('available vod without source (needs programme ids)', archive.available({ catchup: 'vod' }), true);
  same('available xtream without source', archive.available({ catchup: 'xtream' }), false);
  same('available xtream with source',
    archive.available({ catchup: 'xtream', catchupSource: 'http://h/{start}' }), true);
  same('available junk channels',
    [archive.available(null), archive.available(undefined), archive.available({}),
      archive.available('x')],
    [false, false, false, false]);
  same('available default with a relative source',
    archive.available({ catchup: 'default', catchupSource: 'archive/{utc}.ts' }), false);
  same('available shift with a non-HTTP live URL',
    archive.available({ catchup: 'shift', url: 'udp://@239.1.1.1:1234' }), false);
  same('available append with a non-HTTP live URL',
    archive.available({ catchup: 'append', catchupSource: '?a=1', url: 'udp://@239.1.1.1:1234' }),
    false);
  same('available flussonic with a non-HTTP .m3u8 URL',
    archive.available({ catchup: 'flussonic', url: 'udp://@239.1.1.1:1234/index.m3u8' }), false);
  same('available xc with a source without /',
    archive.available({ catchup: 'xc', catchupSource: 'x' }), false);
  same('available catchup-time alone implies an archive',
    archive.available({ url: 'http://h/l.ts', catchupTime: '7200' }), true);
  same('available catchup-enable=1 alone implies an archive',
    archive.available({ url: 'http://h/l.ts', catchupEnable: '1' }), true);
  same('available catchup-enable=0 disables a declared archive',
    archive.available({ url: 'http://h/l.ts', catchupDays: 3, catchupEnable: '0' }), false);

  /* --- 4. mode ----------------------------------------------------------- */
  same('mode lowercases append', archive.mode({ catchup: 'APPEND' }), 'append');
  same('mode falls back to a source template',
    archive.mode({ catchup: '', catchupSource: 'http://h/{utc}' }), 'default');
  same('mode implied by catchup-days',
    archive.mode({ catchup: '', catchupDays: '5' }), 'shift');
  same('mode implied by timeshift days', archive.mode({ timeshift: '4' }), 'shift');
  same('mode default without source is shift', archive.mode({ catchup: 'default' }), 'shift');
  same('mode default with source',
    archive.mode({ catchup: 'default', catchupSource: 'http://h/{utc}' }), 'default');
  same('mode default ignores a non-URL source and falls back to shift',
    archive.mode({ catchup: 'default', catchupSource: 'x', url: 'http://h/l.ts' }), 'shift');
  same('mode rule type ignores a non-URL source',
    archive.mode({ catchup: 'shift', catchupSource: 'x', url: 'http://h/l.ts' }), 'shift');
  same('mode fs alias', archive.mode({ catchup: 'fs' }), 'flussonic-ts');
  same('mode flussonic auto HLS',
    archive.mode({ catchup: 'flussonic', url: 'http://h/index.m3u8' }), 'flussonic-hls');
  same('mode flussonic auto DASH',
    archive.mode({ catchup: 'flussonic', url: 'http://h/index.mpd' }), 'flussonic-dash');
  same('mode flussonic auto MPEG-TS',
    archive.mode({ catchup: 'flussonic', url: 'http://h/mpegts' }), 'flussonic-ts');
  same('mode flussonic with a bare URL is empty',
    archive.mode({ catchup: 'flussonic', url: 'http://h/live/ch' }), '');
  same('mode variable source turns a rule type into a template',
    archive.mode({ catchup: 'shift', catchupSource: 'http://h/a/{start}' }), 'default');
  same('mode plain source keeps shift',
    archive.mode({ catchup: 'shift', catchupSource: 'http://h/a' }), 'shift');
  same('mode archive', archive.mode({ catchup: 'archive' }), 'archive');
  same('mode timeshift', archive.mode({ catchup: 'timeshift' }), 'timeshift');
  same('mode vod', archive.mode({ catchup: 'vod' }), 'vod');
  same('mode xc with source is a template',
    archive.mode({ catchup: 'xc', catchupSource: 'http://h/{start}' }), 'default');
  same('mode xc without source', archive.mode({ catchup: 'xc' }), '');
  same('mode unknown type with source is a template',
    archive.mode({ catchup: 'zzz', catchupSource: 'http://h/{start}' }), 'default');
  same('mode unknown type without source is empty', archive.mode({ catchup: 'zzz' }), '');
  same('mode junk',
    [archive.mode(null), archive.mode({}), archive.mode('x')], ['', '', '']);
  same('mode ignores a non-URL source when only archive days are declared',
    archive.mode({ catchupDays: 7, catchupSource: '?utc={utc}' }), 'shift');
  same('mode catchup-time alone implies shift', archive.mode({ catchupTime: '86400' }), 'shift');
  same('mode catchup-enable=1 alone implies shift', archive.mode({ catchupEnable: '1' }), 'shift');
  same('mode catchup-enable=0 disables the channel',
    archive.mode({ catchup: 'shift', url: 'http://h/l.ts', catchupEnable: '0' }), '');
  same('mode xc with a source without / is empty',
    archive.mode({ catchup: 'xc', catchupSource: 'x' }), '');

  /* --- 5. build: append -------------------------------------------------- */
  same('build append joins a query suffix',
    archive.build(appendChannel, PROG, OPTS),
    'http://host/ch3.ts?utc=' + START_SEC);
  same('build append adjusts & to an existing query',
    archive.build({ url: 'http://h/ch1.ts?token=t1', catchup: 'append', catchupSource: '&utc={utc}' },
      PROG, OPTS),
    'http://h/ch1.ts?token=t1&utc=' + START_SEC);
  same('build append keeps the fragment',
    archive.build({ url: 'http://h/ch1.ts#frag', catchup: 'append', catchupSource: '?a=1' }, PROG, OPTS),
    'http://h/ch1.ts?a=1#frag');
  same('build append without ?/& appends literally',
    archive.build({ url: 'http://h/ch1.ts', catchup: 'append', catchupSource: '/archive' }, PROG, OPTS),
    'http://h/ch1.ts/archive');

  /* --- 6. build: template and rule modes --------------------------------- */
  same('build default template expands ${start}/${end}/${duration}',
    archive.build({ catchup: 'default', catchupSource: 'http://h/a/${start}-${end}-${duration}.ts' },
      PROG, OPTS),
    'http://h/a/' + START_SEC + '-' + STOP_SEC + '-3600.ts');
  same('build template accepts single-brace aliases',
    archive.build({ catchup: 'default', catchupSource: 'http://h/a/{utc}-{utcend}.ts' }, PROG, OPTS),
    'http://h/a/' + START_SEC + '-' + STOP_SEC + '.ts');
  same('build shift mode',
    archive.build({ url: 'http://h/ch/index.m3u8', catchup: 'shift' }, PROG, OPTS),
    'http://h/ch/index.m3u8?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build shift keeps an existing query',
    archive.build({ url: 'http://h/ch/index.m3u8?token=t1', catchup: 'shift' }, PROG, OPTS),
    'http://h/ch/index.m3u8?token=t1&utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build default with a non-URL source uses the live URL',
    archive.build({ catchup: 'default', catchupSource: 'x', url: 'http://h/l.ts' }, PROG, OPTS),
    'http://h/l.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build shift with a non-URL source uses the live URL',
    archive.build({ catchup: 'shift', catchupSource: 'x', url: 'http://h/l.ts' }, PROG, OPTS),
    'http://h/l.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build archive mode',
    archive.build({ url: 'http://h/ch.ts', catchup: 'archive' }, PROG, OPTS),
    'http://h/ch.ts?archive=' + START_SEC + '&archive_end=' + STOP_SEC);
  same('build timeshift mode',
    archive.build({ url: 'http://h/ch.ts', catchup: 'timeshift' }, PROG, OPTS),
    'http://h/ch.ts?timeshift=' + START_SEC + '&timenow=' + NOW_SEC);
  same('build uses the live URL when a non-URL source meets archive days',
    archive.build({ url: 'http://h/live.ts', catchupDays: 7, catchupSource: '?utc={utc}' },
      PROG, OPTS),
    'http://h/live.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build with catchup-enable=0 is empty',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift', catchupEnable: '0' }, PROG, OPTS), '');
  same('build shift fills an empty trailing query',
    archive.build({ url: 'http://h/a.ts?', catchup: 'shift' }, PROG, OPTS),
    'http://h/a.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build shift keeps a query that already ends with &',
    archive.build({ url: 'http://h/a.ts?x=1&', catchup: 'shift' }, PROG, OPTS),
    'http://h/a.ts?x=1&utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build accepts an uppercase HTTP scheme',
    archive.build({ catchup: 'default', catchupSource: 'HTTP://H/a/{utc}.ts' }, PROG, OPTS),
    'HTTP://H/a/' + START_SEC + '.ts');

  /* --- 7. build: Flussonic ----------------------------------------------- */
  same('build flussonic HLS index keeps the query',
    archive.build({ url: 'http://h/ch4/index.m3u8?token=t1', catchup: 'flussonic' }, PROG, OPTS),
    'http://h/ch4/index-' + START_SEC + '-3600.m3u8?token=t1');
  same('build flussonic HLS keeps a non-index stem',
    archive.build({ url: 'http://h/ch4/mono.m3u8', catchup: 'flussonic-hls' }, PROG, OPTS),
    'http://h/ch4/mono-' + START_SEC + '-3600.m3u8');
  same('build flussonic DASH',
    archive.build({ url: 'http://h/ch5/index.mpd', catchup: 'flussonic-dash' }, PROG, OPTS),
    'http://h/ch5/archive-' + START_SEC + '-3600.mpd');
  same('build fs alias uses the TS archive',
    archive.build({ url: 'http://h/ch6/mpegts', catchup: 'fs' }, PROG, OPTS),
    'http://h/ch6/archive-' + START_SEC + '-3600.ts');
  same('build flussonic rejects a bare stream URL',
    archive.build({ url: 'http://h/live/ch4', catchup: 'flussonic' }, PROG, OPTS), '');
  same('build flussonic recognises an uppercase .M3U8',
    archive.build({ url: 'http://h/ch/Show.M3U8', catchup: 'flussonic' }, PROG, OPTS),
    'http://h/ch/Show-' + START_SEC + '-3600.m3u8');
  same('build flussonic appends to a host-only URL',
    archive.build({ url: 'http://mpegts', catchup: 'fs' }, PROG, OPTS),
    'http://mpegts/archive-' + START_SEC + '-3600.ts');

  /* --- 8. build: stream fallback, vod, unknown --------------------------- */
  same('build uses the best stream when url is absent',
    archive.build({ catchup: 'shift', streams: {
      '720': 'http://h/720.m3u8', '1080': 'http://h/1080.m3u8'
    } }, PROG, OPTS),
    'http://h/1080.m3u8?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build prefers the 0 (AUTO) stream',
    archive.build({ catchup: 'shift', streams: {
      '0': 'http://h/auto.m3u8', '1080': 'http://h/1080.m3u8'
    } }, PROG, OPTS),
    'http://h/auto.m3u8?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build falls back to the first stream without numeric keys',
    archive.build({ catchup: 'shift', streams: {
      hd: 'http://h/first.ts', sd: 'http://h/second.ts'
    } }, PROG, OPTS),
    'http://h/first.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build vod uses the programme catchup-id when there is no source',
    archive.build({ catchup: 'vod' },
      { start: START, stop: STOP, catchupId: 'http://h/vod/7.ts' }, OPTS),
    'http://h/vod/7.ts');
  same('build vod rejects a non-URL catchup-id',
    archive.build({ catchup: 'vod' }, { start: START, stop: STOP, catchupId: 'p1' }, OPTS), '');
  same('build vod source template',
    archive.build({ catchup: 'vod', catchupSource: 'http://h/v/{start}.ts' }, PROG, OPTS),
    'http://h/v/' + START_SEC + '.ts');
  same('build unknown type uses the source template',
    archive.build({ catchup: 'zzz', catchupSource: 'http://h/z/{utc}.ts' }, PROG, OPTS),
    'http://h/z/' + START_SEC + '.ts');
  same('build unknown type without source is empty',
    archive.build({ catchup: 'zzz' }, PROG, OPTS), '');
  same('build rejects unresolved variables',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{foo}.ts' }, PROG, OPTS), '');
  same('build rejects a relative result',
    archive.build({ catchup: 'default', catchupSource: 'archive/{utc}.ts' }, PROG, OPTS), '');
  /* catchup-source приходит из чужого плейлиста: не-http схему в src
     медиаэлемента не пускаем (javascript:, data:, file: и т.п.). */
  same('build rejects javascript: source',
    archive.build({ catchup: 'default', catchupSource: 'javascript://host/alert({utc})' },
      PROG, OPTS), '');
  same('build rejects data: source',
    archive.build({ catchup: 'default', catchupSource: 'data:text/html,{utc}' }, PROG, OPTS), '');

  /* --- 8b. build: Xtream (xc/xtream) source ------------------------------- */
  same('build xtream source: {start} is wall-clock, {duration} in minutes',
    archive.build({ catchup: 'xc', catchupSource: 'http://h/t/{duration}/{start}/7.ts' }, PROG, OPTS),
    'http://h/t/60/2026-11-29:09-00/7.ts');
  same('build xtream source keeps {utc}/{utcend} in seconds and encodes {channel-id}',
    archive.build({
      catchup: 'xtream', catchupSource: 'http://h/a/{utc}-{utcend}/{channel-id}.ts', tvgId: 'a b'
    }, PROG, OPTS),
    'http://h/a/' + START_SEC + '-' + STOP_SEC + '/a%20b.ts');
  same('build xtream source applies the provider time offset',
    archive.build({ catchup: 'xc', catchupTimeOffsetMinutes: 90,
      catchupSource: 'http://h/t/{start}.ts' }, PROG, OPTS),
    'http://h/t/2026-11-29:10-30.ts');
  same('build xtream source rejects a variable argument',
    [archive.build({ catchup: 'xc', catchupSource: 'http://h/t/{start:Ymd}.ts' }, PROG, OPTS),
      archive.build({ catchup: 'xc', catchupSource: 'http://h/t/{duration:60}.ts' }, PROG, OPTS),
      archive.build({ catchup: 'xc', catchupSource: 'http://h/t/{channel-id:x}.ts', tvgId: 'a' },
        PROG, OPTS)],
    ['', '', '']);
  same('build xtream source rejects an unresolved variable',
    archive.build({ catchup: 'xc', catchupSource: 'http://h/t/{foo}.ts' }, PROG, OPTS), '');
  same('build xtream source without / is empty',
    archive.build({ catchup: 'xtream', catchupSource: '{duration}{start}' }, PROG, OPTS), '');
  same('build xtream falls back to the programme catchup-id only for vod',
    archive.build({ catchup: 'xtream', catchupSource: 'http://h/t/{utc}.ts' },
      { start: START, stop: STOP, catchupId: 'http://h/v/7.ts' }, OPTS),
    'http://h/t/' + START_SEC + '.ts');

  /* --- 9. correction and timeshift --------------------------------------- */
  same('build applies a positive correction to utc and lutc',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift', catchupCorrection: 90 }, PROG, OPTS),
    'http://h/l.ts?utc=' + seconds(START + 90 * MINUTE) + '&lutc=' + seconds(NOW + 90 * MINUTE));
  same('build applies a negative correction',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift', catchupCorrection: -150 }, PROG, OPTS),
    'http://h/l.ts?utc=' + seconds(START - 150 * MINUTE) + '&lutc=' + seconds(NOW - 150 * MINUTE));
  same('build opts.correction overrides the channel correction',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift', catchupCorrection: -150 }, PROG,
      { now: NOW, correction: 0 }),
    'http://h/l.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build opts.timeshift adds a negative shift',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift' }, PROG,
      { now: NOW, timeshift: -30 }),
    'http://h/l.ts?utc=' + seconds(START - 30 * MINUTE) + '&lutc=' + seconds(NOW - 30 * MINUTE));
  same('build correction also moves the date-format argument',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${start:YmdHMS}.ts' }, PROG,
      { now: NOW, correction: 60 }),
    'http://h/' + localStamp(START + HOUR) + '.ts');

  /* --- 10. template arguments and directives ----------------------------- */
  same('build {utc:-5m} shifts only that variable',
    archive.build({ catchup: 'default', catchupSource: 'http://h/a/{utc:-5m}-{duration}.ts' },
      PROG, OPTS),
    'http://h/a/' + seconds(START - 5 * MINUTE) + '-3600.ts');
  same('build {{shift:end:+10m}} stretches the duration',
    archive.build({ catchup: 'default', catchupSource: 'http://h/a/{{shift:end:+10m}}{utc}-{duration}.ts' },
      PROG, OPTS),
    'http://h/a/' + START_SEC + '-4200.ts');
  same('build {{shift:start:-5m}} moves start and duration',
    archive.build({ catchup: 'default', catchupSource: 'http://h/a/{{shift:start:-5m}}{utc}-{duration}.ts' },
      PROG, OPTS),
    'http://h/a/' + seconds(START - 5 * MINUTE) + '-3900.ts');
  same('build duration divider {duration:60}',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{duration:60}.ts' }, PROG, OPTS),
    'http://h/60.ts');
  same('build non-numeric duration divider counts as 1',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{duration:x}.ts' }, PROG, OPTS),
    'http://h/3600.ts');
  same('build durmin',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{durmin}.ts' }, PROG, OPTS),
    'http://h/60.ts');
  same('build offset from start to now',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{offset}.ts' }, PROG,
      { now: START + 15 * MINUTE }),
    'http://h/900.ts');
  same('build utc format argument uses local start',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{utc:YmdHMS}.ts' }, PROG, OPTS),
    'http://h/' + localStamp(START) + '.ts');
  same('build start_iso is UTC ISO',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${start_iso}.ts' }, PROG, OPTS),
    'http://h/2026-11-29T09:00:00Z.ts');
  same('build date letters use the local start',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{Y}{m}{d}.ts' }, PROG, OPTS),
    'http://h/' + localStamp(START).slice(0, 8) + '.ts');
  same('build catchup-id variable',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{catchup-id}.ts' },
      { start: START, stop: STOP, catchupId: 'abc' }, OPTS),
    'http://h/abc.ts');
  same('build with catchup-id but no id -> empty',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{catchup-id}.ts' }, PROG, OPTS), '');
  same('build channel-id is URL-encoded',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{channel-id}.ts', tvgId: 'a b' },
      PROG, OPTS),
    'http://h/a%20b.ts');
  same('build channel-id falls back to the channel name',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{channel-id}.ts', name: 'НТВ' },
      PROG, OPTS),
    'http://h/' + encodeURIComponent('НТВ') + '.ts');
  same('build channel-id prefers tvg-id over the name',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{channel-id}.ts',
      tvgId: 'id', name: 'nm' }, PROG, OPTS),
    'http://h/id.ts');
  same('build end_iso is the UTC ISO end',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${end_iso}.ts' }, PROG, OPTS),
    'http://h/2026-11-29T10:00:00Z.ts');
  same('build now_iso is the UTC ISO now',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${now_iso}.ts' }, PROG, OPTS),
    'http://h/2026-11-29T09:30:00Z.ts');
  same('build {utc:+1h} shifts by an hour',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{utc:+1h}.ts' }, PROG, OPTS),
    'http://h/' + seconds(START + HOUR) + '.ts');
  same('build {utc:+1d} shifts by a day',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{utc:+1d}.ts' }, PROG, OPTS),
    'http://h/' + seconds(START + 24 * HOUR) + '.ts');
  same('build {duration:0} divides by one',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{duration:0}.ts' }, PROG, OPTS),
    'http://h/3600.ts');
  same('build {offset:0} divides by one',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{offset:0}.ts' }, PROG, OPTS),
    'http://h/1800.ts');
  same('build variable names are case-insensitive',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{UTC}-${Start}-{LUTC}.ts' },
      PROG, OPTS),
    'http://h/' + START_SEC + '-' + START_SEC + '-' + NOW_SEC + '.ts');
  same('build {CATCHUP-ID} is case-insensitive',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{CATCHUP-ID}.ts' },
      { start: START, stop: STOP, catchupId: 'abc' }, OPTS),
    'http://h/abc.ts');
  same('build ${start-hour} and ${end-hour} use local parts',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${start-hour}-${end-hour}.ts' },
      PROG, OPTS),
    'http://h/' + localStamp(START).slice(8, 10) + '-' + localStamp(STOP).slice(8, 10) + '.ts');
  same('build ${start-year} uses the local year',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${start-year}.ts' }, PROG, OPTS),
    'http://h/' + localStamp(START).slice(0, 4) + '.ts');
  same('build ${start-hour:+1h} shifts the part',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${start-hour:+1h}.ts' }, PROG, OPTS),
    'http://h/' + pad(new Date(START + HOUR).getHours(), 2) + '.ts');
  same('build ${start-year:Ymd} keeps a non-shift argument and is rejected',
    archive.build({ catchup: 'default', catchupSource: 'http://h/${start-year:Ymd}.ts' }, PROG, OPTS),
    '');
  same('build {catchup-id:arg} is not expanded',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{catchup-id:x}.ts' },
      { start: START, stop: STOP, catchupId: 'abc' }, OPTS), '');
  same('build {channel-id:arg} is not expanded',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{channel-id:x}.ts', tvgId: 'a' },
      PROG, OPTS), '');
  same('applyTemplate keeps {catchup-id:arg}',
    archive.applyTemplate('{catchup-id:x}', null,
      { start: START, stop: STOP, catchupId: 'abc' }, OPTS), '{catchup-id:x}');
  same('applyTemplate keeps {channel-id:arg}',
    archive.applyTemplate('{channel-id:x}', { tvgId: 'a' }, PROG, OPTS), '{channel-id:x}');
  same('build applies an uppercase {{SHIFT:end:...}} directive',
    archive.build({ catchup: 'default',
      catchupSource: 'http://h/{{SHIFT:end:+10m}}{duration}.ts' }, PROG, OPTS),
    'http://h/4200.ts');

  /* --- 11. границы и мусор ----------------------------------------------- */
  same('build zero-length programme still builds',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift' }, { start: START, stop: START }, OPTS),
    'http://h/l.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
  same('build stop before start is treated as zero-length',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{duration}.ts' },
      { start: START, stop: START - HOUR }, OPTS),
    'http://h/0.ts');
  same('build missing stop counts as the start, not as zero time',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{end}-{duration}.ts' },
      { start: START }, OPTS),
    'http://h/' + START_SEC + '-0.ts');
  same('build stop before start clamps the end to the start',
    archive.build({ catchup: 'default', catchupSource: 'http://h/{end}.ts' },
      { start: START, stop: START - HOUR }, OPTS),
    'http://h/' + START_SEC + '.ts');
  same('build invalid programme -> empty',
    [archive.build({ catchup: 'default', catchupSource: 'http://h/{utc}' }, null, OPTS),
      archive.build({ catchup: 'default', catchupSource: 'http://h/{utc}' }, {}, OPTS),
      archive.build({ catchup: 'default', catchupSource: 'http://h/{utc}' }, { start: 'x' }, OPTS)],
    ['', '', '']);
  same('build junk channel -> empty',
    [archive.build(null, PROG, OPTS), archive.build(undefined, PROG, OPTS),
      archive.build('x', PROG, OPTS)],
    ['', '', '']);
  same('build without opts still resolves lutc',
    archive.build({ url: 'http://h/l.ts', catchup: 'shift' }, PROG).indexOf('&lutc=') > 0, true);

  var threw = '';
  try {
    var junkInputs = [null, undefined, 0, '', 'x', {}, []];
    for (index = 0; index < junkInputs.length; index++) {
      archive.build(junkInputs[index], junkInputs[junkInputs.length - 1 - index], junkInputs[index]);
      archive.applyTemplate(junkInputs[index], junkInputs[index], junkInputs[index], junkInputs[index]);
      archive.mode(junkInputs[index]);
      archive.available(junkInputs[index]);
      archive.formatStamp(junkInputs[index], junkInputs[index]);
      archive.durationSec(junkInputs[index], junkInputs[index]);
    }
  } catch (error) {
    threw = String(error);
  }
  same('build/applyTemplate/mode/available never throw on junk', threw, '');

  /* --- 12. applyTemplate ------------------------------------------------- */
  same('applyTemplate expands ${start}',
    archive.applyTemplate('x${start}y', null, PROG, OPTS), 'x' + START_SEC + 'y');
  same('applyTemplate keeps an unknown variable',
    archive.applyTemplate('{foo}', null, PROG, OPTS), '{foo}');
  same('applyTemplate keeps ${Y} (single letters need single braces)',
    archive.applyTemplate('${Y}', null, PROG, OPTS), '${Y}');
  same('applyTemplate expands {Y} in local time',
    archive.applyTemplate('{Y}', null, PROG, OPTS), localStamp(START).slice(0, 4));
  same('applyTemplate without a programme -> empty',
    archive.applyTemplate('x', null, null, OPTS), '');
  same('applyTemplate non-string template -> empty',
    [archive.applyTemplate(null, null, PROG, OPTS), archive.applyTemplate('', null, PROG, OPTS)],
    ['', '']);
  same('applyTemplate applies the channel correction',
    archive.applyTemplate('${utc}', { catchupCorrection: 60 }, PROG, OPTS),
    seconds(START + HOUR));
  same('applyTemplate uses opts.now for lutc',
    archive.applyTemplate('${lutc}', null, PROG, OPTS), NOW_SEC);

  /* --- 13. интеграция: playlist -> catch-up ------------------------------ */
  if (PLAYLIST && typeof PLAYLIST.parseM3U === 'function') {
    var parsed = PLAYLIST.parseM3U('#EXTM3U\n' +
      '#EXTINF:-1 tvg-id="ch1" catchup="shift",Alpha\n' +
      'http://h/l.ts\n' +
      '#EXTINF:-1 tvg-id="ch2" catchup="append" catchup-source="?utc={utc}&lutc={lutc}",Bravo\n' +
      'http://h/ch2.ts?token=t1\n' +
      '#EXTINF:-1 timeshift="3",Charlie\n' +
      'http://h/c.ts');
    same('playlist integration: shift channel builds',
      archive.build(parsed[0], PROG, OPTS),
      'http://h/l.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC);
    same('playlist integration: append channel builds',
      archive.build(parsed[1], PROG, OPTS),
      'http://h/ch2.ts?token=t1&utc=' + START_SEC + '&lutc=' + NOW_SEC);
    same('playlist integration: timeshift days imply shift',
      [archive.mode(parsed[2]), archive.build(parsed[2], PROG, OPTS)],
      ['shift', 'http://h/c.ts?utc=' + START_SEC + '&lutc=' + NOW_SEC]);
  }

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
    name: 'formatStamp stops padding the hour',
    search: 'pad(hour, 2) + pad(minute, 2) + pad(second, 2);',
    replace: 'String(hour) + pad(minute, 2) + pad(second, 2);'
  },
  {
    name: 'durationSec rounds milliseconds up instead of down',
    search: 'return Math.floor((to - from) / 1000);',
    replace: 'return Math.ceil((to - from) / 1000);'
  },
  {
    name: 'available(append) ignores the live URL scheme',
    search: "return source !== '' && URL_SCHEME.test(live);",
    replace: "return source !== '' && live !== '';"
  },
  {
    name: 'mode(default, no source) stops falling back to shift',
    search: "return usable ? 'default' : 'shift';",
    replace: "return 'default';"
  },
  {
    name: 'unknown type without source is treated as a template',
    search: "return source ? 'default' : '';",
    replace: "return 'default';"
  },
  {
    name: 'variable catchup-source no longer switches a rule type to template',
    search: "if (usable && usable.indexOf('{') >= 0) {",
    replace: 'if (false) {'
  },
  {
    name: 'Flussonic auto stops detecting DASH',
    search: "return 'flussonic-dash';",
    replace: "return '';"
  },
  {
    name: 'Flussonic HLS keeps the whole file name as the stem',
    search: "var stem = HLS_SUFFIX.test(last) ? last.slice(0, -5) : '';",
    replace: "var stem = HLS_SUFFIX.test(last) ? last : '';"
  },
  {
    name: 'addQuery appends parameters without & or ?',
    search: "} else if (query !== '?' && !/&$/.test(query)) {\n      query = query + '&';\n    }",
    replace: '} else if (false) {\n      query = query + \'&\';\n    }'
  },
  {
    name: 'appendSuffix drops the fragment for a query-less URL',
    search: "return base + '?' + body + parts.hash;",
    replace: "return base + '?' + body;"
  },
  {
    name: 'opts.correction stops overriding the channel correction',
    search: 'if (override !== null) {\n      minutes = override;\n    } else {',
    replace: 'if (false) {\n      minutes = override;\n    } else {'
  },
  {
    name: 'correction is applied in seconds instead of minutes',
    search: 'var shift = minutes * 60000;',
    replace: 'var shift = minutes * 1000;'
  },
  {
    name: 'correction sign is inverted',
    search: 'return { start: start + shift, stop: stop + shift, now: now + shift };',
    replace: 'return { start: start - shift, stop: stop - shift, now: now - shift };'
  },
  {
    name: 'offset units: minutes treated as seconds',
    search: 'unit = 60000;',
    replace: 'unit = 1000;'
  },
  {
    name: 'lutc uses the programme start instead of now',
    search: 'value = timeValue(argument, now);',
    replace: 'value = timeValue(argument, start);'
  },
  {
    name: '{{shift:start}} moves the end instead of the start',
    search: "if (which.toLowerCase() === 'start') {\n          start = start + delta;\n        } else {\n          stop = stop + delta;\n        }",
    replace: "if (which.toLowerCase() === 'start') {\n          stop = stop + delta;\n        } else {\n          start = start + delta;\n        }"
  },
  {
    name: 'build stops validating the result URL',
    search: "if (!URL_SCHEME.test(url) || url.indexOf('{') >= 0 || url.indexOf('}') >= 0) {",
    replace: 'if (false) {'
  },
  {
    name: 'vod stops falling back to the programme catchup-id',
    search: 'template = source || trimText(span.source.catchupId);',
    replace: 'template = source;'
  },
  {
    name: 'duration divider is ignored',
    search: 'if (argument !== undefined && DIVIDER_PATTERN.test(argument)) {',
    replace: 'if (false) {'
  },
  {
    name: 'a catchup-source without / is treated as a usable URL',
    search: "return source.indexOf('/') >= 0 ? source : '';",
    replace: 'return source;'
  },
  {
    name: 'a non-URL source shadows archive days when no type is declared',
    search: 'if (!kind) {\n      if (usable) {',
    replace: 'if (!kind) {\n      if (source) {'
  },
  {
    name: 'catchup-enable=1 stops implying an archive',
    search: 'if (archiveDays(channel) > 0 || catchupEnabled(channel)) {',
    replace: 'if (archiveDays(channel) > 0) {'
  },
  {
    name: 'catchup-enable=0 stops disabling a declared archive',
    search: 'if (!isChannel(channel) || catchupDisabled(channel)) {',
    replace: 'if (!isChannel(channel)) {'
  },
  {
    name: 'catchup-time no longer adds archive days',
    search: 'var seconds = nonNegativeInt(channel.catchupTime);',
    replace: 'var seconds = 0;'
  },
  {
    name: 'timeshift no longer falls back to archive days',
    search: 'var shift = nonNegativeInt(channel.timeshift);',
    replace: 'var shift = 0;'
  },
  {
    name: 'tvg-rec no longer falls back to archive days',
    search: 'return nonNegativeInt(channel.tvgRec);',
    replace: 'return 0;'
  },
  {
    name: 'xc accepts a source without / as a template',
    search: "if (kind === 'xc' || kind === 'xtream') {\n      return usable ? 'default' : '';",
    replace: "if (kind === 'xc' || kind === 'xtream') {\n      return source ? 'default' : '';"
  },
  {
    name: 'build stops expanding Xtream variables',
    search: "var xtream = kind === 'xc' || kind === 'xtream';",
    replace: 'var xtream = false;'
  },
  {
    name: 'Xtream {start} becomes Unix seconds instead of wall-clock',
    search: '? xtreamStamp(start, channel && channel.catchupTimeOffsetMinutes) : null;',
    replace: '? String(Math.floor(start / 1000)) : null;'
  },
  {
    name: 'Xtream {duration} is seconds instead of minutes',
    search: 'var minutes = Math.max(1, Math.ceil((stop - start) / 60000));',
    replace: 'var minutes = Math.max(1, Math.ceil((stop - start) / 1000));'
  },
  {
    name: 'Xtream {start} ignores the provider time offset',
    search: 'var date = new Date(milliseconds + offset * 60000);',
    replace: 'var date = new Date(milliseconds);'
  },
  {
    name: 'Xtream {duration} accepts an argument',
    search: 'value = argument === undefined ? String(minutes) : null;',
    replace: 'value = String(minutes);'
  },
  {
    name: 'Xtream {channel-id} accepts an argument',
    search: "      } else if (name === 'channel-id') {\n        value = argument === undefined ? channelIdText(channel) : null;",
    replace: "      } else if (name === 'channel-id') {\n        value = channelIdText(channel);"
  },
  {
    name: '{catchup-id} accepts an argument',
    search: "    } else if (name === 'catchup-id') {\n      value = argument === undefined ? catchupIdText(programme) : null;",
    replace: "    } else if (name === 'catchup-id') {\n      value = catchupIdText(programme);"
  },
  {
    name: '{channel-id} accepts an argument',
    search: "    } else if (name === 'channel-id') {\n      value = argument === undefined ? channelIdText(channel) : null;",
    replace: "    } else if (name === 'channel-id') {\n      value = channelIdText(channel);"
  },
  {
    name: 'channel-id prefers the name over tvg-id',
    search: 'var id = trimText(channel.tvgId);\n    if (!id) {\n      id = trimText(channel.name);',
    replace: 'var id = trimText(channel.name);\n    if (!id) {\n      id = trimText(channel.tvgId);'
  },
  {
    name: 'URL_SCHEME stops matching uppercase schemes',
    search: 'var URL_SCHEME = /^https?:\\/\\//i;',
    replace: 'var URL_SCHEME = /^https?:\\/\\//;'
  },
  {
    name: 'HLS_SUFFIX stops matching an uppercase extension',
    search: 'var HLS_SUFFIX = /\\.m3u8$/i;',
    replace: 'var HLS_SUFFIX = /\\.m3u8$/;'
  },
  {
    name: 'SHIFT_DIRECTIVE stops matching uppercase names',
    search: 'var SHIFT_DIRECTIVE = /\\{\\{shift:(start|end):([+-]?[0-9]+[mhd]?)\\}\\}/gi;',
    replace: 'var SHIFT_DIRECTIVE = /\\{\\{shift:(start|end):([+-]?[0-9]+[mhd]?)\\}\\}/g;'
  },
  {
    name: 'variable names become case-sensitive',
    search: "var name = rawName.toLowerCase();\n    var value = null;\n    if (name === 'start' || name === 'utc') {",
    replace: "var name = rawName;\n    var value = null;\n    if (name === 'start' || name === 'utc') {"
  },
  {
    name: 'end_iso uses the start',
    search: 'value = isoValue(argument, stop);',
    replace: 'value = isoValue(argument, start);'
  },
  {
    name: 'now_iso uses the start',
    search: 'value = isoValue(argument, now);',
    replace: 'value = isoValue(argument, start);'
  },
  {
    name: 'a zero divider divides by zero',
    search: 'if (divisor < 1) {\n      divisor = 1;\n    }',
    replace: 'if (false) {\n      divisor = 1;\n    }'
  },
  {
    name: 'offset unit: hours treated as seconds',
    search: 'unit = 3600000;',
    replace: 'unit = 1000;'
  },
  {
    name: 'offset unit: days treated as seconds',
    search: 'unit = 86400000;',
    replace: 'unit = 1000;'
  },
  {
    name: 'liveUrl stops falling back to the first stream',
    search: 'return firstUrl;',
    replace: "return '';"
  },
  {
    name: 'missing stop counts as Unix zero',
    search: 'if (stop === null || stop < start) {\n      stop = start;\n    }',
    replace: 'if (stop === null || stop < start) {\n      stop = 0;\n    }'
  },
  {
    name: 'stop before start is no longer clamped to the start',
    search: 'if (stop === null || stop < start) {',
    replace: 'if (stop === null) {'
  },
  {
    name: 'addQuery appends & after a bare ?',
    search: "} else if (query !== '?' && !/&$/.test(query)) {",
    replace: "} else if (!/&$/.test(query)) {"
  },
  {
    name: 'addQuery appends & after an existing &',
    search: "} else if (query !== '?' && !/&$/.test(query)) {",
    replace: "} else if (query !== '?') {"
  },
  {
    name: 'available(default) accepts a relative source',
    search: "if (normalized === 'default') {\n        return URL_SCHEME.test(usable);",
    replace: "if (normalized === 'default') {\n        return true;"
  },
  {
    name: 'available(shift) accepts a non-HTTP base',
    search: "if (normalized === 'shift' || normalized === 'archive' || normalized === 'timeshift') {\n        return base;",
    replace: "if (normalized === 'shift' || normalized === 'archive' || normalized === 'timeshift') {\n        return usable !== '' || live !== '';"
  },
  {
    name: 'available(flussonic) accepts a non-HTTP base',
    search: "return base && flussonicKind(usable || live) !== '';",
    replace: "return flussonicKind(usable || live) !== '';"
  },
  {
    name: 'available returns true for an unknown mode',
    search: "      if (normalized === 'flussonic-hls' || normalized === 'flussonic-dash' ||\n          normalized === 'flussonic-ts') {\n        return base && flussonicKind(usable || live) !== '';\n      }\n      return false;",
    replace: "      if (normalized === 'flussonic-hls' || normalized === 'flussonic-dash' ||\n          normalized === 'flussonic-ts') {\n        return base && flussonicKind(usable || live) !== '';\n      }\n      return true;"
  },
  {
    name: '${start-*} variables stop expanding',
    search: 'var part = /^(start|end)-(year|mon|day|hour|min|sec)$/.exec(name);',
    replace: 'var part = null;'
  },
  {
    name: '${start-*} ignores its shift argument',
    search: 'var partShift = argument === undefined ? 0 : offsetMs(argument);',
    replace: 'var partShift = 0;'
  },
  {
    name: '${start-*} reads the end instead of the start',
    search: "value = localPart((part[1] === 'start' ? start : stop) + partShift,",
    replace: 'value = localPart(stop + partShift,'
  },
  {
    name: 'build prefers the programme catchup-id over the source',
    search: 'template = source;',
    replace: 'template = span.source.catchupId || source;'
  },
  {
    name: 'Flussonic rewrites the host of a host-only URL',
    search: 'if (hostEnd < 0) {',
    replace: 'if (false) {'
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
