/*
 * tests/guide.test.js — проверка js/guide.js: модель сетки EPG, навигация,
 * форматирование времени и DOM-контроллер (jsdom).
 *
 * Запуск:  node tests/guide.test.js ./js/guide.js [путь-к-jsdom]
 * Саботаж: node tests/guide.test.js ./js/guide.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * jsdom ищется в аргументе, затем в NODE_PATH ('jsdom'), затем в
 * %TEMP%\orbit-domtest\node_modules\jsdom. Тесты в .ipk не попадают.
 * Тесты исполняются на node; js/guide.js — strict ES5 для webOS 3.0.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var POSITIONAL = [];
var argIndex;

for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    POSITIONAL.push(ARGS[argIndex]);
  }
}

var MODULE_PATH = path.resolve(POSITIONAL[0] || './js/guide.js');
var JSDOM_PATH = POSITIONAL[1] || '';

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

/* ---------------------------------------------------------------------------
 * jsdom
 * ------------------------------------------------------------------------ */
function loadJsdom() {
  var candidates = [
    JSDOM_PATH,
    'jsdom',
    path.join(process.env.TEMP || '/tmp', 'orbit-domtest', 'node_modules', 'jsdom')
  ];
  var index;
  for (index = 0; index < candidates.length; index++) {
    if (!candidates[index]) { continue; }
    try {
      return require(candidates[index]);
    } catch (error) {
      /* следующий кандидат */
    }
  }
  console.error('jsdom не найден. Поставьте его вне проекта:');
  console.error('  npm install --prefix %TEMP%\\orbit-domtest jsdom');
  console.error('  node tests/guide.test.js ./js/guide.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
}

var JSDOM = loadJsdom().JSDOM;

/* ---------------------------------------------------------------------------
 * счётчики
 * ------------------------------------------------------------------------ */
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
  return {
    passed: passed,
    failed: failed,
    checks: checks,
    failures: failures.slice(0)
  };
}

/* ---------------------------------------------------------------------------
 * фикстуры
 * ------------------------------------------------------------------------ */
var MIN = 60000;
var HOUR = 3600000;
var SLOT = 30 * MIN;
var NOW = Date.UTC(2026, 10, 29, 12, 17, 0);
var W = Math.floor(NOW / SLOT) * SLOT;             /* 12:00 */
var END = W + 6 * HOUR;

var CHANNELS = [
  { id: 'ntv', name: 'НТВ' },
  { id: 'fx', name: 'FX' },
  { id: 'empty', name: 'БЕЗ EPG' }
];

var PROGRAMMES = [
  { channel: 'ntv', start: Date.UTC(2026, 10, 29, 10, 0), stop: Date.UTC(2026, 10, 29, 11, 0), title: 'До окна' },
  { channel: 'ntv', start: Date.UTC(2026, 10, 29, 11, 30), stop: Date.UTC(2026, 10, 29, 12, 30), title: 'Утро' },
  { channel: 'ntv', start: Date.UTC(2026, 10, 29, 12, 30), stop: Date.UTC(2026, 10, 29, 14, 0), title: 'Новости' },
  { channel: 'ntv', start: Date.UTC(2026, 10, 29, 14, 0), stop: Date.UTC(2026, 10, 29, 15, 0), title: 'Кино' },
  { channel: 'ntv', start: Date.UTC(2026, 10, 29, 16, 0), stop: Date.UTC(2026, 10, 29, 18, 0), title: 'Сериал' },
  { channel: 'ntv', start: Date.UTC(2026, 10, 29, 18, 0), stop: Date.UTC(2026, 10, 29, 19, 0), title: 'После окна' },
  { channel: 'fx', start: Date.UTC(2026, 10, 29, 12, 0), stop: Date.UTC(2026, 10, 29, 13, 0), title: 'Мультфильмы' },
  { channel: 'fx', start: Date.UTC(2026, 10, 29, 15, 0), stop: Date.UTC(2026, 10, 29, 15, 30), title: 'Пауза' }
];

/* Локальная подпись времени — независимая от formatClock реализация. */
function clockOf(ms) {
  var date = new Date(ms);
  var hours = date.getHours();
  var minutes = date.getMinutes();
  return (hours < 10 ? '0' : '') + hours + ':' + (minutes < 10 ? '0' : '') + minutes;
}

function loadGuide(source, win) {
  var sandbox = { window: win, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitGuide;
}

/* ---------------------------------------------------------------------------
 * 1. API
 * ------------------------------------------------------------------------ */
function checkApi(guide) {
  var api = ['buildModel', 'moveFocus', 'focusFromTime', 'timeAt',
    'formatClock', 'formatRange', 'create'];
  var index;
  for (index = 0; index < api.length; index++) {
    check(guide && typeof guide[api[index]] === 'function',
      'API ' + api[index] + ' exists',
      'typeof = ' + typeof (guide && guide[api[index]]));
  }
}

/* ---------------------------------------------------------------------------
 * 2. модель
 * ------------------------------------------------------------------------ */
function checkModel(guide) {
  var model = guide.buildModel(CHANNELS, PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });

  same('model.start floors to the half hour', model.start, W);
  same('model.end is start + 6h', model.end, END);
  same('model.slotMs is 30 min', model.slotMs, SLOT);
  same('model.hours is 6', model.hours, 6);
  same('model rows count', model.rows.length, 3);
  same('row channel ids', [model.rows[0].channelId, model.rows[1].channelId, model.rows[2].channelId],
    ['ntv', 'fx', 'empty']);
  same('row channel names', [model.rows[0].channelName, model.rows[1].channelName, model.rows[2].channelName],
    ['НТВ', 'FX', 'БЕЗ EPG']);
  same('row0 has 12 half-hour cells', model.rows[0].cells.length, 12);
  same('row1 has 12 half-hour cells', model.rows[1].cells.length, 12);
  same('row2 has 12 half-hour cells', model.rows[2].cells.length, 12);

  var row0 = model.rows[0].cells;
  var row1 = model.rows[1].cells;
  var row2 = model.rows[2].cells;

  same('cell 0 programme is clipped from before window', row0[0].title, 'Утро');
  same('cell 1 starts at 12:30', row0[1].title, 'Новости');
  same('cell 2 is Новости', row0[2].title, 'Новости');
  same('cell 3 is Новости', row0[3].title, 'Новости');
  same('cell 4 is Кино', row0[4].title, 'Кино');
  same('cell 5 is Кино', row0[5].title, 'Кино');
  same('cell 6 gap is empty', row0[6].programme, null);
  same('cell 7 gap is empty', row0[7].programme, null);
  same('cell 8 is Сериал', row0[8].title, 'Сериал');
  same('cell 11 is Сериал', row0[11].title, 'Сериал');

  var sawBefore = false;
  var sawAfter = false;
  var cellIndex;
  for (cellIndex = 0; cellIndex < row0.length; cellIndex++) {
    if (row0[cellIndex].title === 'До окна') { sawBefore = true; }
    if (row0[cellIndex].title === 'После окна') { sawAfter = true; }
  }
  truthy('programme before window is dropped', !sawBefore);
  truthy('programme at window end is dropped', !sawAfter);

  var row2Empty = true;
  for (cellIndex = 0; cellIndex < row2.length; cellIndex++) {
    if (row2[cellIndex].programme || row2[cellIndex].title !== '' || row2[cellIndex].isLive) {
      row2Empty = false;
    }
  }
  truthy('channel without programmes has only empty cells', row2Empty);

  same('cell 0 leftPct', row0[0].leftPct, 0);
  same('cell 0 widthPct', row0[0].widthPct, 100 / 12);
  same('cell 3 leftPct', row0[3].leftPct, 25);
  truthy('cells tile the window',
    Math.abs(row0[11].leftPct + row0[11].widthPct - 100) < 1e-9,
    String(row0[11].leftPct + row0[11].widthPct));
  same('cell 0 start', row0[0].start, W);
  same('cell 0 stop', row0[0].stop, W + SLOT);
  same('last cell stop is window end', row0[11].stop, END);

  truthy('live: Утро is live at 12:17', row0[0].isLive === true);
  truthy('live: Новости is not live yet', row0[1].isLive === false);
  truthy('live: Мультфильмы is live on fx', row1[0].isLive === true);
  truthy('live: fx second slot of the same programme is live', row1[1].isLive === true);
  truthy('live: empty row is never live', row2[0].isLive === false);

  /* границы live: start включён, stop исключён.
     Время программы намеренно не на границе слота — иначе buildModel
     сдвинул бы окно вместе с now и проверяемая ячейка уехала бы. */
  var probe = [{ channel: 'x', start: W + 10 * MIN, stop: W + 40 * MIN, title: 'Probe' }];
  var atStart = guide.buildModel([{ id: 'x' }], probe,
    { now: W + 10 * MIN, hours: 6, slotMinutes: 30 });
  truthy('live boundary: programme is live at exact start', atStart.rows[0].cells[0].isLive === true);
  var atStop = guide.buildModel([{ id: 'x' }], probe,
    { now: W + 40 * MIN, hours: 6, slotMinutes: 30 });
  same('live boundary: programme is still in the window at stop', atStop.rows[0].cells[0].title, 'Probe');
  truthy('live boundary: programme is not live at exact stop', atStop.rows[0].cells[0].isLive === false);

  /* окно: floor по получасу */
  var lateHalf = guide.buildModel(CHANNELS, PROGRAMMES,
    { now: Date.UTC(2026, 10, 29, 12, 29, 30), hours: 6, slotMinutes: 30 });
  same('window floors 12:29 to 12:00', lateHalf.start, W);
  var nextHour = guide.buildModel(CHANNELS, PROGRAMMES,
    { now: Date.UTC(2026, 10, 29, 13, 0, 0), hours: 6, slotMinutes: 30 });
  same('window at 13:00 starts at 13:00', nextHour.start, W + 2 * SLOT);

  /* часы и слоты настраиваются */
  var twoHours = guide.buildModel(CHANNELS, PROGRAMMES, { now: NOW, hours: 2, slotMinutes: 60 });
  same('hours=2 slot=60: cell count', twoHours.rows[0].cells.length, 2);
  same('hours=2 slot=60: start floors to the hour', twoHours.start, Date.UTC(2026, 10, 29, 12, 0));
  same('hours=2 slot=60: end', twoHours.end, Date.UTC(2026, 10, 29, 14, 0));
  same('hours=2 slot=60: slotMs', twoHours.slotMs, HOUR);
  same('hours=2 slot=60: first cell width', twoHours.rows[0].cells[0].widthPct, 50);
  same('hours=2 slot=60: second cell left', twoHours.rows[0].cells[1].leftPct, 50);

  /* наложение программ: побеждает более позднее начало */
  var overlap = guide.buildModel(
    [{ id: 'ov', name: 'OV' }],
    [
      { channel: 'ov', start: W, stop: W + 2 * HOUR, title: 'A' },
      { channel: 'ov', start: W + HOUR / 2, stop: W + 1.5 * HOUR, title: 'B' }
    ],
    { now: NOW, hours: 6, slotMinutes: 30 }
  );
  same('overlap: latest start wins per slot',
    [overlap.rows[0].cells[0].title, overlap.rows[0].cells[1].title,
      overlap.rows[0].cells[2].title, overlap.rows[0].cells[3].title],
    ['A', 'B', 'B', 'A']);

  /* мусор и защитные случаи */
  same('buildModel(null, null) has no rows', guide.buildModel(null, null).rows.length, 0);
  var junkModel = guide.buildModel(CHANNELS, [
    null,
    {},
    { channel: 'ntv', start: 'bad', stop: W + HOUR, title: 'X' },
    { channel: 'ntv', start: W, stop: W, title: 'zero' },
    { channel: 'ntv', start: W + HOUR, stop: W, title: 'backwards' }
  ], { now: NOW, hours: 6, slotMinutes: 30 });
  truthy('malformed programmes are ignored',
    junkModel.rows[0].cells[0].programme === null && junkModel.rows[0].cells[1].programme === null);

  var stringChannel = guide.buildModel(['ntv'], PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });
  same('string channel id', stringChannel.rows[0].channelId, 'ntv');
  same('string channel name', stringChannel.rows[0].channelName, 'ntv');
  same('string channel still gets programmes', stringChannel.rows[0].cells[0].title, 'Утро');

  var epgChannel = guide.buildModel(
    [{ id: 'ch1', epgId: 'ntv', name: 'НТВ HD' }],
    PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });
  same('epgId maps the channel to XMLTV id', epgChannel.rows[0].channelId, 'ntv');
  same('epgId keeps the display name', epgChannel.rows[0].channelName, 'НТВ HD');
  same('epgId channel gets programmes', epgChannel.rows[0].cells[0].title, 'Утро');

  /* app.js сохраняет объект epg — маппинг можно положить туда */
  var epgObject = guide.buildModel(
    [{ id: 'ch1', name: 'НТВ', epg: { title: 'Новости', channelId: 'ntv' } }],
    PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });
  same('epg.channelId maps the channel to XMLTV id', epgObject.rows[0].channelId, 'ntv');
  same('epg.channelId channel gets programmes', epgObject.rows[0].cells[0].title, 'Утро');

  /* tvgId — второй ключ сопоставления после epgId */
  var tvgChannel = guide.buildModel(
    [{ id: 'ch2', tvgId: 'ntv', name: 'НТВ по tvgId' }],
    PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });
  same('tvgId maps the channel to XMLTV id', tvgChannel.rows[0].channelId, 'ntv');
  same('tvgId channel gets programmes', tvgChannel.rows[0].cells[0].title, 'Утро');

  var unnamed = guide.buildModel([{}], [], { now: NOW, hours: 6, slotMinutes: 30 });
  same('channel without id/name gets a numbered fallback name',
    unnamed.rows[0].channelName, 'Канал 1');

  var tinyWindow = guide.buildModel(CHANNELS, PROGRAMMES,
    { now: NOW, hours: 0.25, slotMinutes: 30 });
  same('hours below MIN_HOURS clamp to 1', tinyWindow.hours, 1);
  same('hours clamp yields two half-hour cells', tinyWindow.rows[0].cells.length, 2);
  var hugeWindow = guide.buildModel(CHANNELS, PROGRAMMES,
    { now: NOW, hours: 100, slotMinutes: 30 });
  same('hours above MAX_HOURS clamp to 24', hugeWindow.hours, 24);

  /* Date и числовые строки: pickProgramme обязан нормализовать времена */
  var dateTimes = guide.buildModel(
    [{ id: 'dt', name: 'DT' }],
    [
      { channel: 'dt', start: new Date(W), stop: new Date(W + HOUR), title: 'Короткая' },
      { channel: 'dt', start: new Date(W), stop: new Date(W + 2 * HOUR), title: 'Длинная' }
    ],
    { now: NOW, hours: 6, slotMinutes: 30 }
  );
  same('Date starts: the later stop wins the tie', dateTimes.rows[0].cells[0].title, 'Длинная');

  var stringTimes = guide.buildModel(
    [{ id: 'st', name: 'ST' }],
    [
      { channel: 'st', start: '999', stop: 3600000, title: 'Ранняя' },
      { channel: 'st', start: '1000', stop: 3600000, title: 'Поздняя' }
    ],
    { now: 1500, hours: 1, slotMinutes: 60 }
  );
  same('numeric-string starts compare as numbers',
    stringTimes.rows[0].cells[0].title, 'Поздняя');

  var trimmed = guide.buildModel([{ id: 'ntv' }], [
    { channel: ' ntv ', start: W, stop: W + HOUR, title: 'Trim' }
  ], { now: NOW, hours: 6, slotMinutes: 30 });
  same('programme channel is trimmed', trimmed.rows[0].cells[0].title, 'Trim');

  var defaulted = guide.buildModel(CHANNELS, PROGRAMMES);
  same('default options: slotMs', defaulted.slotMs, SLOT);
  same('default options: hours', defaulted.hours, 6);
  same('default options: 12 cells', defaulted.rows[0].cells.length, 12);
}

/* ---------------------------------------------------------------------------
 * 3. навигация
 * ------------------------------------------------------------------------ */
function checkNavigation(guide) {
  var model = guide.buildModel(CHANNELS, PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });
  var base = { row: 0, col: 0 };

  same('right moves one column', guide.moveFocus(model, base, 'right'), { row: 0, col: 1 });
  same('left moves back', guide.moveFocus(model, { row: 0, col: 1 }, 'left'), { row: 0, col: 0 });
  same('left clamps at the row start', guide.moveFocus(model, base, 'left'), { row: 0, col: 0 });
  same('up clamps at the first row', guide.moveFocus(model, base, 'up'), { row: 0, col: 0 });

  var col = 0;
  var cursor = { row: 0, col: 0 };
  var step;
  for (step = 0; step < 5; step++) {
    cursor = guide.moveFocus(model, cursor, 'right');
    col = cursor.col;
  }
  same('five rights reach column 5', col, 5);
  same('right skips the 15:00 gap', guide.moveFocus(model, cursor, 'right'), { row: 0, col: 8 });
  same('left skips the 15:00 gap backwards',
    guide.moveFocus(model, { row: 0, col: 8 }, 'left'), { row: 0, col: 5 });

  cursor = { row: 0, col: 11 };
  same('right clamps at the row end', guide.moveFocus(model, cursor, 'right'), { row: 0, col: 11 });

  same('down moves to the next row', guide.moveFocus(model, base, 'down'), { row: 1, col: 0 });
  same('down to an all-empty row stays', guide.moveFocus(model, { row: 1, col: 0 }, 'down'), { row: 1, col: 0 });
  same('up returns to the programme row', guide.moveFocus(model, { row: 1, col: 0 }, 'up'), { row: 0, col: 0 });

  var twoRows = guide.buildModel([{ id: 'a' }, { id: 'b' }], [
    { channel: 'a', start: W, stop: W + HOUR, title: 'A' },
    { channel: 'b', start: W, stop: W + HOUR, title: 'B' }
  ], { now: NOW, hours: 6, slotMinutes: 30 });
  same('down clamps at the last row',
    guide.moveFocus(twoRows, { row: 1, col: 0 }, 'down'), { row: 1, col: 0 });

  same('down picks nearest valid column in the target row',
    guide.moveFocus(model, { row: 0, col: 8 }, 'down'), { row: 1, col: 6 });
  same('up picks nearest valid column in the target row',
    guide.moveFocus(model, { row: 1, col: 6 }, 'up'), { row: 0, col: 5 });

  /* равное расстояние — побеждает левая колонка */
  var tie = guide.buildModel(
    [{ id: 'a' }, { id: 'b' }],
    [
      { channel: 'a', start: W + 2 * HOUR, stop: W + 2.5 * HOUR, title: 'A' },
      { channel: 'b', start: W + HOUR, stop: W + 1.5 * HOUR, title: 'B1' },
      { channel: 'b', start: W + 3 * HOUR, stop: W + 3.5 * HOUR, title: 'B2' }
    ],
    { now: NOW, hours: 6, slotMinutes: 30 }
  );
  same('equal distance prefers the left column',
    guide.moveFocus(tie, { row: 0, col: 4 }, 'down'), { row: 1, col: 2 });

  /* ряд короче колонки: зажим в границах ряда */
  function fakeCell(hasProgramme) {
    return {
      programme: hasProgramme ? { title: 'P' } : null,
      start: W, stop: W + HOUR, title: hasProgramme ? 'P' : '',
      leftPct: 0, widthPct: 50, isLive: false
    };
  }
  var truncated = {
    start: W, end: W + HOUR, slotMs: SLOT, hours: 1,
    rows: [
      { channelId: 'a', channelName: 'A', cells: [fakeCell(true), fakeCell(false)] },
      { channelId: 'b', channelName: 'B', cells: [fakeCell(true)] }
    ]
  };
  same('shorter target row clamps the column',
    guide.moveFocus(truncated, { row: 0, col: 1 }, 'down'), { row: 1, col: 0 });

  same('unknown direction keeps the normalized focus',
    guide.moveFocus(model, base, 'sideways'), { row: 0, col: 0 });
  same('null focus normalizes to first cell',
    guide.moveFocus(model, null, 'right'), { row: 0, col: 1 });
  same('empty model has no focus',
    guide.moveFocus(guide.buildModel([], [], { now: NOW }), base, 'right'), null);

  var original = { row: 0, col: 0 };
  guide.moveFocus(model, original, 'right');
  same('moveFocus does not mutate the input focus', original, { row: 0, col: 0 });
}

/* ---------------------------------------------------------------------------
 * 4. форматирование и время колонок
 * ------------------------------------------------------------------------ */
function checkFormatting(guide) {
  var nineFive = new Date(2026, 10, 29, 9, 5, 0).getTime();
  var tenSeven = new Date(2026, 10, 29, 10, 7, 0).getTime();

  same('formatClock pads hours and minutes', guide.formatClock(nineFive), '09:05');
  same('formatClock 23:59', guide.formatClock(new Date(2026, 10, 29, 23, 59, 0).getTime()), '23:59');
  same('formatClock midnight', guide.formatClock(new Date(2026, 10, 29, 0, 0, 0).getTime()), '00:00');
  same('formatClock accepts a Date', guide.formatClock(new Date(nineFive)), '09:05');
  same('formatClock invalid -> placeholder',
    [guide.formatClock(NaN), guide.formatClock(null), guide.formatClock(undefined), guide.formatClock('abc')],
    ['--:--', '--:--', '--:--', '--:--']);
  same('formatClock out-of-Date-range -> placeholder',
    [guide.formatClock(8640000000000001), guide.formatClock(-8640000000000001)],
    ['--:--', '--:--']);
  same('formatRange uses an en dash', guide.formatRange(nineFive, tenSeven), '09:05–10:07');
  same('formatRange invalid -> empty', guide.formatRange('bad', 1), '');

  var model = guide.buildModel(CHANNELS, PROGRAMMES, { now: NOW, hours: 6, slotMinutes: 30 });
  same('timeAt column 0', guide.timeAt(model, 0), W);
  same('timeAt column 3', guide.timeAt(model, 3), W + 3 * SLOT);
  same('timeAt clamps beyond the last column', guide.timeAt(model, 99), W + 11 * SLOT);
  same('timeAt clamps negative columns', guide.timeAt(model, -1), W);
  same('timeAt invalid model -> null', guide.timeAt(null, 0), null);
  same('timeAt model without end -> null', guide.timeAt({ start: W, slotMs: SLOT }, 99), null);
  same('timeAt inverted window -> null',
    guide.timeAt({ start: W, end: W, slotMs: SLOT }, 99), null);

  same('focusFromTime at now', guide.focusFromTime(model, 0, NOW), { row: 0, col: 0 });
  same('focusFromTime after 50 min', guide.focusFromTime(model, 0, W + 50 * MIN), { row: 0, col: 1 });
  same('focusFromTime before window clamps', guide.focusFromTime(model, 0, W - HOUR), { row: 0, col: 0 });
  same('focusFromTime after window clamps', guide.focusFromTime(model, 0, END + HOUR), { row: 0, col: 11 });
  same('focusFromTime clamps the row', guide.focusFromTime(model, 99, NOW), { row: 2, col: 0 });
  same('focusFromTime negative row clamps', guide.focusFromTime(model, -5, NOW), { row: 0, col: 0 });
  same('focusFromTime invalid model -> null', guide.focusFromTime(null, 0, NOW), null);
}

/* ---------------------------------------------------------------------------
 * 5. DOM-контроллер (jsdom)
 * ------------------------------------------------------------------------ */
function checkDom(guide, win) {
  var doc = win.document;
  var host = doc.createElement('div');
  doc.body.appendChild(host);

  var plays = [];
  var moves = [];
  var closes = 0;

  var controller = guide.create(host, {
    hours: 6,
    slotMinutes: 30,
    onPlay: function (channel, cell) { plays.push({ channel: channel, cell: cell }); },
    onMove: function (focus, channel, cell) { moves.push({ focus: focus, channel: channel, cell: cell }); },
    onClose: function () { closes = closes + 1; }
  });

  truthy('create adds .guide to the host', host.classList.contains('guide'));
  truthy('new controller is closed', controller.isOpen() === false);
  same('focus before show is null', controller.focus(), null);
  same('refresh before show returns null', controller.refresh(NOW), null);

  var shown = controller.show(CHANNELS, PROGRAMMES, NOW);
  same('show returns the model', shown.rows.length, 3);
  truthy('isOpen after show', controller.isOpen() === true);
  truthy('.guide is-open after show', host.classList.contains('is-open'));
  same('show does not fire onMove', moves.length, 0);
  var shownChannel = controller.channel();
  same('channel() reports the focused row channel', shownChannel && shownChannel.id, 'ntv');

  same('.guide-row count', host.querySelectorAll('.guide-row').length, 3);
  same('.guide-channel count', host.querySelectorAll('.guide-channel').length, 3);
  same('first channel label', host.querySelectorAll('.guide-channel')[0].textContent, 'НТВ');
  same('third channel label', host.querySelectorAll('.guide-channel')[2].textContent, 'БЕЗ EPG');
  same('total cell count', host.querySelectorAll('.guide-cell').length, 36);
  same('row0 cell count', host.querySelectorAll('.guide-row')[0].querySelectorAll('.guide-cell').length, 12);
  same('row2 cell count', host.querySelectorAll('.guide-row')[2].querySelectorAll('.guide-cell').length, 12);
  same('.guide-time count', host.querySelectorAll('.guide-time').length, 12);
  same('first time label', host.querySelectorAll('.guide-time')[0].textContent, clockOf(W));
  same('second time label', host.querySelectorAll('.guide-time')[1].textContent, clockOf(W + SLOT));

  var row0Cells = host.querySelectorAll('.guide-row')[0].querySelectorAll('.guide-cell');
  same('first cell left style', row0Cells[0].style.left, '0%');
  /* jsdom округляет проценты до 5 значащих цифр (8.33333%) */
  truthy('first cell width style',
    Math.abs(parseFloat(row0Cells[0].style.width) - 100 / 12) < 1e-3,
    row0Cells[0].style.width);
  same('first cell coordinates',
    [row0Cells[0].getAttribute('data-row'), row0Cells[0].getAttribute('data-col')], ['0', '0']);
  same('first cell channel attribute', row0Cells[0].getAttribute('data-channel'), 'ntv');
  same('first cell title text', row0Cells[0].querySelector('.guide-cell-title').textContent, 'Утро');

  var row1Cells = host.querySelectorAll('.guide-row')[1].querySelectorAll('.guide-cell');
  truthy('live programme cell has .is-live', row0Cells[0].classList.contains('is-live'));
  truthy('non-live cell has no .is-live', !row0Cells[1].classList.contains('is-live'));
  truthy('live stripe only on the first cell of a programme',
    row1Cells[0].classList.contains('is-live') &&
    !row1Cells[1].classList.contains('is-live'));
  truthy('gap cell has .is-empty', row0Cells[6].classList.contains('is-empty'));
  truthy('gap cell has no title node', row0Cells[6].querySelector('.guide-cell-title') === null);
  same('.is-live cell count at 12:17', host.querySelectorAll('.guide-cell.is-live').length, 2);

  var row2Cells = host.querySelectorAll('.guide-row')[2].querySelectorAll('.guide-cell');
  var row2AllEmpty = true;
  var cellIndex;
  for (cellIndex = 0; cellIndex < row2Cells.length; cellIndex++) {
    if (!row2Cells[cellIndex].classList.contains('is-empty')) { row2AllEmpty = false; }
  }
  truthy('row without EPG renders empty cells', row2AllEmpty);

  var focused = host.querySelectorAll('.guide-cell.is-focused');
  same('exactly one focused cell', focused.length, 1);
  same('default focus is the now column',
    [focused[0].getAttribute('data-row'), focused[0].getAttribute('data-col')], ['0', '0']);
  same('controller focus matches DOM', controller.focus(), { row: 0, col: 0 });

  var nowEl = host.querySelector('.guide-now');
  truthy('.guide-now exists', !!nowEl);
  truthy('.guide-now-layer is a sibling of .guide-body',
    nowEl.parentNode.className === 'guide-now-layer' && nowEl.parentNode.parentNode === host);
  truthy('.guide-body contains no now layer',
    host.querySelector('.guide-body .guide-now-layer') === null);
  truthy('.guide-now is at the now position',
    Math.abs(parseFloat(nowEl.style.left) - ((NOW - W) * 100) / (6 * HOUR)) < 1e-3,
    nowEl.style.left);
  truthy('.guide-clock shows the window',
    host.querySelector('.guide-clock').textContent.indexOf(clockOf(W)) >= 0,
    host.querySelector('.guide-clock').textContent);

  /* движение */
  same('move right', controller.move('right'), { row: 0, col: 1 });
  focused = host.querySelectorAll('.guide-cell.is-focused');
  same('focus class follows the move',
    [focused[0].getAttribute('data-row'), focused[0].getAttribute('data-col')], ['0', '1']);
  same('onMove receives the focus', moves[moves.length - 1].focus, { row: 0, col: 1 });
  same('onMove receives the channel', moves[moves.length - 1].channel.id, 'ntv');
  same('onMove receives the cell', moves[moves.length - 1].cell.title, 'Новости');

  var moveCount = moves.length;
  same('move left', controller.move('left'), { row: 0, col: 0 });
  same('edge move stays put', controller.move('left'), { row: 0, col: 0 });
  same('edge move does not fire onMove', moves.length, moveCount + 1);

  same('move down', controller.move('down'), { row: 1, col: 0 });
  same('channel() follows the focused row', controller.channel().id, 'fx');
  same('down into an empty row stays', controller.move('down'), { row: 1, col: 0 });
  same('move up', controller.move('up'), { row: 0, col: 0 });
  same('channel() follows the focus back up', controller.channel().id, 'ntv');

  var step;
  for (step = 0; step < 5; step++) { controller.move('right'); }
  same('five rights reach column 5', controller.focus(), { row: 0, col: 5 });
  same('right skips the gap in the DOM', controller.move('right'), { row: 0, col: 8 });
  same('down picks the nearest programme', controller.move('down'), { row: 1, col: 6 });
  same('onMove down reports the fx channel', moves[moves.length - 1].channel.id, 'fx');

  /* прокрутка: 12 рядов не помещаются в 918px, фокус обязан скроллить тело */
  var tallChannels = [];
  var tallProgrammes = [];
  var tallIndex;
  for (tallIndex = 0; tallIndex < 12; tallIndex++) {
    tallChannels.push({ id: 'c' + tallIndex, name: 'КАНАЛ ' + tallIndex });
    tallProgrammes.push({
      channel: 'c' + tallIndex,
      start: W, stop: END, title: 'Передача ' + tallIndex
    });
  }
  var tallHost = doc.createElement('div');
  doc.body.appendChild(tallHost);
  var tallController = guide.create(tallHost, { hours: 6, slotMinutes: 30 });
  tallController.show(tallChannels, tallProgrammes, NOW);
  var tallBody = tallHost.querySelector('.guide-body');
  same('tall grid starts unscrolled', tallBody.scrollTop, 0);
  var tallStep;
  for (tallStep = 0; tallStep < 10; tallStep++) { tallController.move('down'); }
  same('focus reaches the 11th row', tallController.focus().row, 10);
  truthy('focused bottom row scrolls the body', tallBody.scrollTop > 0, tallBody.scrollTop);
  truthy('now layer stays outside the scrolled body',
    tallHost.querySelector('.guide-now-layer').parentNode === tallHost);
  for (tallStep = 0; tallStep < 10; tallStep++) { tallController.move('up'); }
  same('focus returns to the first row', tallController.focus().row, 0);
  same('scrolling returns to the top', tallBody.scrollTop, 0);
  tallController.hide();

  /* виртуализация: 60 рядов в DOM не строятся целиком — только окно */
  var manyChannels = [];
  var manyProgrammes = [];
  var manyIndex;
  for (manyIndex = 0; manyIndex < 60; manyIndex++) {
    manyChannels.push({ id: 'm' + manyIndex, name: 'КАНАЛ ' + manyIndex });
    manyProgrammes.push({
      channel: 'm' + manyIndex,
      start: W, stop: END, title: 'Передача ' + manyIndex
    });
  }
  var manyHost = doc.createElement('div');
  doc.body.appendChild(manyHost);
  var manyController = guide.create(manyHost, { hours: 6, slotMinutes: 30 });
  manyController.show(manyChannels, manyProgrammes, NOW);
  var manyRendered = manyHost.querySelectorAll('.guide-row').length;
  /* 918px viewport / 92px step = 10 видимых рядов + 2 буфера сверху и снизу */
  same('virtualized grid renders exactly one buffer window', manyRendered, 13);
  for (manyIndex = 0; manyIndex < 59; manyIndex++) {
    manyController.move('down');
  }
  same('virtualized grid reaches the last row', manyController.focus().row, 59);
  truthy('last row is rendered on demand',
    !!manyHost.querySelector('.guide-row[data-row="59"]'));
  same('virtualized window stays at 13 rows after scrolling',
    manyHost.querySelectorAll('.guide-row').length, 13);
  truthy('last row cell holds the focus',
    !!manyHost.querySelector('.guide-cell[data-row="59"].is-focused'));
  manyController.hide();

  plays = [];
  truthy('activate on a programme returns true', controller.activate() === true);
  same('activate fires onPlay once', plays.length, 1);
  same('activate passes the row channel', plays[0].channel.id, 'fx');
  same('activate passes the focused programme', plays[0].cell.programme.title, 'Пауза');
  same('activate cell keeps slot bounds', plays[0].cell.stop - plays[0].cell.start, SLOT);

  plays = [];
  controller.show(CHANNELS, PROGRAMMES, NOW);
  same('show resets focus to the now column', controller.focus(), { row: 0, col: 0 });
  truthy('activate at default focus', controller.activate() === true);
  same('default activate channel', plays[0].channel.id, 'ntv');
  same('default activate programme', plays[0].cell.programme.title, 'Утро');

  /* пустое состояние */
  plays = [];
  controller.show([], [], NOW);
  truthy('empty grid is open', controller.isOpen() === true);
  same('empty grid renders no rows', host.querySelectorAll('.guide-row').length, 0);
  var emptyEl = host.querySelector('.guide-empty');
  truthy('.guide-empty exists', !!emptyEl);
  truthy('.guide-empty is visible', !!emptyEl && emptyEl.classList.contains('is-on'));
  truthy('.guide-empty has text', !!emptyEl && emptyEl.textContent.indexOf('НЕТ ПРОГРАММ') >= 0);
  same('empty grid has no focus', controller.focus(), null);
  truthy('activate on empty grid returns false', controller.activate() === false);
  same('activate on empty grid does not call onPlay', plays.length, 0);
  truthy('move on empty grid returns null', controller.move('right') === null);

  controller.show([{ id: 'empty', name: 'БЕЗ EPG' }], [], NOW);
  same('channel without EPG shows the empty state', host.querySelectorAll('.guide-row').length, 0);
  var movesBeforeEmpty = moves.length;
  same('empty-programme grid: move returns null', controller.move('right'), null);
  same('empty-programme grid: no focus fabricated', controller.focus(), null);
  same('empty-programme grid: no onMove fired', moves.length, movesBeforeEmpty);

  /* EPG стёрли при открытом гиде: фокус не должен «залипнуть» на пустой ячейке */
  controller.show(CHANNELS, PROGRAMMES, NOW);
  movesBeforeEmpty = moves.length;
  controller.refresh(NOW, []);
  same('EPG wipe: focus is cleared', controller.focus(), null);
  same('EPG wipe: move returns null', controller.move('down'), null);
  same('EPG wipe: no onMove fired', moves.length, movesBeforeEmpty);

  /* скрытие и повторный показ */
  controller.show(CHANNELS, PROGRAMMES, NOW);
  var closesBefore = closes;
  truthy('hide returns true when open', controller.hide() === true);
  truthy('hide closes the guide', controller.isOpen() === false);
  truthy('hide removes .is-open', !host.classList.contains('is-open'));
  same('hide clears the focused class', host.querySelectorAll('.guide-cell.is-focused').length, 0);
  same('hide clears the controller focus', controller.focus(), null);
  same('hide leaves no focused channel', controller.channel(), null);
  same('hide releases the model (refresh returns null)', controller.refresh(NOW), null);
  truthy('move after hide returns null', controller.move('right') === null);
  same('hide fires onClose once', closes, closesBefore + 1);
  truthy('second hide returns false', controller.hide() === false);
  same('second hide does not fire onClose', closes, closesBefore + 1);
  controller.show(CHANNELS, PROGRAMMES, NOW);
  truthy('show after hide reopens', controller.isOpen() === true);
  same('show after hide restores one focus', host.querySelectorAll('.guide-cell.is-focused').length, 1);

  /* refresh: окно едет, фокус сохраняется */
  controller.show(CHANNELS, PROGRAMMES, NOW);
  var later = NOW + SLOT;
  var refreshed = controller.refresh(later);
  same('refresh returns a new model', refreshed.start, W + SLOT);
  same('refresh moves the window end', refreshed.end, W + SLOT + 6 * HOUR);
  same('refresh keeps the focus cell', controller.focus(), { row: 0, col: 0 });
  same('refresh relabels the timeline', host.querySelectorAll('.guide-time')[0].textContent, clockOf(W + SLOT));
  var movedNow = host.querySelector('.guide-now');
  truthy('refresh moves the now line',
    Math.abs(parseFloat(movedNow.style.left) - ((later - (W + SLOT)) * 100) / (6 * HOUR)) < 1e-3,
    movedNow.style.left);

  controller.show(CHANNELS, PROGRAMMES, NOW);
  controller.move('down');
  controller.move('right');
  controller.move('right');
  same('setup: focus is fx at 15:00', controller.focus(), { row: 1, col: 6 });
  var movesBeforeRefresh = moves.length;
  controller.refresh(later);
  same('refresh keeps the row and the nearest column', controller.focus(), { row: 1, col: 5 });
  same('refresh does not fire onMove', moves.length, movesBeforeRefresh);

  /* тик «сейчас» без полной перестройки сетки */
  controller.show(CHANNELS, PROGRAMMES, NOW);
  var tickNow = W + 2 * SLOT + 5 * MIN; /* 13:05 */
  var clockNode = host.querySelector('.guide-clock');
  var gridCell = host.querySelector('.guide-cell.has-programme');
  var focusBeforeTick = controller.focus();
  controller.setNow(tickNow);
  truthy('setNow updates the clock without a re-render',
    clockNode.textContent.indexOf(clockOf(tickNow)) >= 0, clockNode.textContent);
  truthy('setNow does not rebuild the grid',
    host.querySelector('.guide-cell.has-programme') === gridCell);
  same('setNow keeps the focus', controller.focus(), focusBeforeTick);
  truthy('setNow moves the now marker',
    Math.abs(parseFloat(host.querySelector('.guide-now').style.left) -
      ((tickNow - W) * 100) / (6 * HOUR)) < 1e-3,
    host.querySelector('.guide-now').style.left);
  var tickRow0 = host.querySelectorAll('.guide-row')[0].querySelectorAll('.guide-cell');
  truthy('setNow clears the stale live stripe',
    !tickRow0[0].classList.contains('is-live'));
  truthy('setNow marks the newly live programme', tickRow0[1].classList.contains('is-live'));
  same('setNow keeps one live stripe per programme',
    host.querySelectorAll('.guide-cell.is-live').length, 1);
  controller.setNow(END + HOUR);
  same('setNow hides the marker outside the window',
    host.querySelector('.guide-now').style.display, 'none');
  controller.setNow(NOW);
  truthy('setNow brings the marker back into the window',
    host.querySelector('.guide-now').style.display !== 'none');

  /* тихий refresh переносит фокус в другой ряд: channel() обязан
     вернуть канал ЭТОГО ряда, а не ранее закэшированный приложением */
  var lateChannels = [
    { id: 'c0', name: 'C0' },
    { id: 'c1', name: 'C1' },
    { id: 'c2', name: 'C2' }
  ];
  controller.show(lateChannels, [], NOW);
  same('late EPG: no focus before programmes arrive', controller.focus(), null);
  same('late EPG: channel() is null before programmes arrive', controller.channel(), null);
  var movesBeforeLate = moves.length;
  controller.refresh(NOW, [{ channel: 'c2', start: W, stop: END, title: 'Поздняя' }]);
  same('late EPG: focus jumps to the only programme row', controller.focus(), { row: 2, col: 0 });
  var lateChannel = controller.channel();
  same('late EPG: channel() reports the refreshed row channel',
    lateChannel && lateChannel.id, 'c2');
  same('late EPG: quiet refresh does not fire onMove', moves.length, movesBeforeLate);

  /* EPG приходит позже открытия гида: applyEpg передаёт новый массив,
     refresh обязан его принять, иначе сетка навсегда остаётся пустой. */
  controller.show([{ id: 'ntv', name: 'НТВ' }], [], NOW);
  same('late EPG: grid empty before refresh', host.querySelectorAll('.guide-row').length, 0);
  var lateModel = controller.refresh(NOW, PROGRAMMES);
  truthy('late EPG: model gets the programmes', !!lateModel &&
    lateModel.rows[0].cells[0].programme !== null);
  truthy('late EPG: grid appears after refresh',
    host.querySelectorAll('.guide-cell.has-programme').length > 0);

  /* автотик: show заводит интервал, hide снимает его */
  var realSetInterval = win.setInterval;
  var realClearInterval = win.clearInterval;
  var tickRegistration = null;
  var tickCleared = null;
  win.setInterval = function (fn, ms) {
    tickRegistration = { fn: fn, ms: ms };
    return 4242;
  };
  win.clearInterval = function (id) { tickCleared = id; };
  var tickHost = doc.createElement('div');
  doc.body.appendChild(tickHost);
  var tickController = guide.create(tickHost, { hours: 6, slotMinutes: 30, tickMs: 50 });
  tickController.show(CHANNELS, PROGRAMMES, NOW);
  truthy('show starts the now-tick timer',
    !!tickRegistration && tickRegistration.ms === 50);
  var tickClockBefore = tickHost.querySelector('.guide-clock').textContent;
  tickRegistration.fn();
  truthy('the tick timer advances the clock',
    tickHost.querySelector('.guide-clock').textContent !== tickClockBefore);
  tickController.hide();
  same('hide clears the now-tick timer', tickCleared, 4242);
  win.setInterval = realSetInterval;
  win.clearInterval = realClearInterval;

  /* create(null) не должен бросать */
  var blind = guide.create(null, {});
  var blindOk = true;
  try {
    blind.show(CHANNELS, PROGRAMMES, NOW);
    blind.move('right');
    blind.activate();
    blind.refresh(NOW);
    blind.hide();
  } catch (error) {
    blindOk = false;
  }
  truthy('controller without an element is safe', blindOk);
}

/* ---------------------------------------------------------------------------
 * запуск набора
 * ------------------------------------------------------------------------ */
function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];
  var dom = null;

  try {
    dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', { pretendToBeVisual: true });
    var guide = loadGuide(source, dom.window);
    checkApi(guide);
    if (!guide || typeof guide.buildModel !== 'function') {
      return summary();
    }
    checkModel(guide);
    checkNavigation(guide);
    checkFormatting(guide);
    checkDom(guide, dom.window);
  } catch (error) {
    var text = String(error && error.message ? error.message : error);
    check(false, 'suite runs without throwing', text);
  } finally {
    if (dom) {
      try { dom.window.close(); } catch (closeError) { /* уже закрыт */ }
    }
  }

  return summary();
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
 * саботаж: каждая мутация — одна точечная правка исходника.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'window start is not floored to the slot',
    search: 'var start = Math.floor(now / slotMs) * slotMs;',
    replace: 'var start = now;'
  },
  {
    name: 'window duration is halved',
    search: 'var cols = Math.round((options.hours * MS_PER_HOUR) / slotMs);',
    replace: 'var cols = Math.round((options.hours * MS_PER_HOUR / 2) / slotMs);'
  },
  {
    name: 'cell left percentage is shifted by one column',
    search: 'leftPct: (col * 100) / cols,',
    replace: 'leftPct: ((col + 1) * 100) / cols,'
  },
  {
    name: 'cell width is one column too narrow',
    search: 'widthPct: 100 / cols,',
    replace: 'widthPct: 100 / (cols + 1),'
  },
  {
    name: 'live start boundary is strict',
    search: 'cell.isLive = picked.start <= now && now < picked.stop;',
    replace: 'cell.isLive = picked.start < now && now < picked.stop;'
  },
  {
    name: 'slot overlap includes merely touching programmes',
    search: 'if (itemStart < slotStop && itemStop > slotStart) {',
    replace: 'if (itemStart <= slotStop && itemStop >= slotStart) {'
  },
  {
    name: 'overlap picks the earliest start instead of the latest',
    search: 'itemStart > bestStart',
    replace: 'itemStart < bestStart'
  },
  {
    name: 'down navigation loses the bottom clamp',
    search: 'if (row >= rows.length - 1) { return current; }',
    replace: 'if (row > rows.length - 1) { return current; }'
  },
  {
    name: 'down navigation ignores the nearest valid column',
    search: 'nextCol = nearestInRow(rows[row + 1].cells, col);',
    replace: 'nextCol = col;'
  },
  {
    name: 'right navigation no longer skips empty slots',
    search: 'nextCol = scanRow(cells, col + 1, 1);',
    replace: 'nextCol = col + 1;'
  },
  {
    name: 'clock hour is not zero-padded',
    search: "return pad2(date.getHours()) + ':' + pad2(date.getMinutes());",
    replace: "return date.getHours() + ':' + pad2(date.getMinutes());"
  },
  {
    name: 'timeAt returns the end of the column',
    search: 'return model.start + index * model.slotMs;',
    replace: 'return model.start + (index + 1) * model.slotMs;'
  },
  {
    name: 'focusFromTime does not clamp to the last column',
    search: 'col = clampIndex(col, 0, Math.max(0, cells.length - 1));',
    replace: 'col = Math.max(0, col);'
  },
  {
    name: 'channel without programmes loses its empty cells',
    search: 'cells = buildCells(own, start, slotMs, cols, now);',
    replace: 'cells = own.length ? buildCells(own, start, slotMs, cols, now) : [];'
  },
  {
    name: 'activation swaps channel and cell arguments',
    search: 'opts.onPlay(channel, cell);',
    replace: 'opts.onPlay(cell, channel);'
  },
  {
    name: 'empty state loses its visible class',
    search: "emptyEl = makeEl(doc, 'guide-empty is-on');",
    replace: "emptyEl = makeEl(doc, 'guide-empty');"
  },
  {
    name: 'focus class is never applied to the cell',
    search: "if (el) { addClass(el, 'is-focused'); }",
    replace: "if (false) { addClass(el, 'is-focused'); }"
  },
  {
    name: 'programme index keeps only the last programme per channel',
    search: 'index[key].push(item);',
    replace: 'index[key] = [item];'
  },
  {
    name: 'grid renders every row instead of a window',
    search: 'var first = Math.floor(scroll / ROW_STEP) - WINDOW_BUFFER;',
    replace: 'var first = 0;'
  },
  {
    name: 'refresh ignores the new programme list',
    search: 'programmes = programmeList;',
    replace: 'programmes = programmes;'
  },
  {
    name: 'focused row is never scrolled into view',
    search: 'ensureRowVisible(focus.row);',
    replace: 'if (false) { ensureRowVisible(focus.row); }'
  },
  {
    name: 'window buffer is disabled',
    search: 'var WINDOW_BUFFER = 2;',
    replace: 'var WINDOW_BUFFER = 0;'
  },
  {
    name: 'tvgId fallback is dropped',
    search: "var tvgId = trimText(channel.tvgId);\n    if (tvgId) { return tvgId; }",
    replace: 'var tvgId = trimText(channel.tvgId);'
  },
  {
    name: 'left navigation scans the wrong direction',
    search: 'nextCol = scanRow(cells, col - 1, -1);',
    replace: 'nextCol = scanRow(cells, col - 1, 1);'
  },
  {
    name: 'hours minimum clamp is removed',
    search: 'if (hours < MIN_HOURS) { hours = MIN_HOURS; }',
    replace: 'if (false) { hours = MIN_HOURS; }'
  },
  {
    name: 'channel name fallback loses the channel number',
    search: "return 'Канал ' + (index + 1);",
    replace: "return 'Канал';"
  },
  {
    name: 'show fires onMove instead of staying silent',
    search: 'applyFocus(initialFocus(model, currentNow), true);',
    replace: 'applyFocus(initialFocus(model, currentNow), false);'
  },
  {
    name: 'pickProgramme compares raw Date/string times',
    search: 'itemStart = toNumber(item.start, NaN);\n      itemStop = toNumber(item.stop, NaN);\n      if (isNaN(itemStart) || isNaN(itemStop)) { continue; }\n      if (itemStart < slotStop && itemStop > slotStart) {',
    replace: 'itemStart = item.start;\n      itemStop = item.stop;\n      if (itemStart < slotStop && itemStop > slotStart) {'
  },
  {
    name: 'move fabricates a focus on an empty grid',
    search: 'if (!open || !model || !focus) { return null; }',
    replace: 'if (!open || !model) { return null; }'
  },
  {
    name: 'formatClock accepts out-of-Date-range values',
    search: 'if (!isFinite(date.getTime())) {',
    replace: 'if (false) {'
  },
  {
    name: 'timeAt does not validate model.end',
    search: '!isFinite(model.end) ||\n        !isFinite(model.slotMs) || model.slotMs <= 0 || model.end <= model.start) {',
    replace: '!isFinite(model.slotMs) || model.slotMs <= 0) {'
  },
  {
    name: 'now layer is appended inside the scrolling body',
    search: 'element.appendChild(nowLayer);',
    replace: 'bodyEl.appendChild(nowLayer);'
  },
  {
    name: 'setNow leaves the clock frozen',
    search: "clockEl.textContent = formatRange(model.start, model.end) + ' ' +\n        MIDDLE_DOT + ' ' + formatClock(currentNow);",
    replace: 'clockEl.textContent = clockEl.textContent;'
  },
  {
    name: 'setNow does not move the now marker',
    search: 'updateNowMarker();',
    replace: 'if (false) { updateNowMarker(); }'
  },
  {
    name: 'setNow leaves live stripes stale',
    search: 'refreshLiveClasses();',
    replace: 'if (false) { refreshLiveClasses(); }'
  },
  {
    name: 'setNow repeats the live stripe on every slot',
    search: 'if (live && (colIndex === 0 ||',
    replace: 'if (live && (true ||'
  },
  {
    name: 'show does not start the now-tick timer',
    search: '      startTick();\n      return model;',
    replace: '      return model;'
  },
  {
    name: 'hide leaks the now-tick timer',
    search: '      clearFocusClasses();\n      stopTick();',
    replace: '      clearFocusClasses();'
  },
  {
    name: 'channel() ignores the focused row',
    search: 'return focus ? rowChannel(focus.row) : null;',
    replace: 'return focus ? rowChannel(0) : null;'
  },
  {
    name: 'hide keeps the model alive',
    search: '      model = null;\n      channels = [];',
    replace: '      channels = [];'
  },
  {
    name: 'live stripe repeats on every slot of the programme',
    search: 'if (cell.isLive && (colIndex === 0 ||',
    replace: 'if (cell.isLive && (true ||'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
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
      result = runSuite(mutated);
    } catch (error) {
      console.log('SABOTAGE PASS: ' + mutation.name + ' (suite throws: ' + error.message + ')');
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
  var result = runSuite(source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
