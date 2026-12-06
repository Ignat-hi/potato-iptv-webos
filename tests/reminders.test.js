/*
 * tests/reminders.test.js — проверка js/reminders.js без зависимостей.
 * Запуск:  node tests/reminders.test.js ./js/reminders.js
 * Саботаж: node tests/reminders.test.js ./js/reminders.js --self-test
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
var MODULE_PATH = './js/reminders.js';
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

var MIN = 60000;
var HOUR = 3600000;
var DAY = 86400000;
var T = Date.UTC(2026, 10, 29, 12, 0, 0);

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
  return sandbox.window.OrbitReminders;
}

/* ---------------------------------------------------------------------------
 * Фейковый localStorage: тот же контракт (getItem/setItem/removeItem),
 * счётчики вызовов и управляемые отказы (квота, запрет доступа).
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
    removeCalls: 0,
    failGet: false,
    failSet: false,
    failRemove: false,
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
      this.removeCalls = this.removeCalls + 1;
      if (this.failRemove) {
        throw new Error('removeItem denied');
      }
      delete this.data[name];
    }
  };
}

function hasKey(storage, key) {
  return Object.prototype.hasOwnProperty.call(storage.data, key);
}

function makeClock(value) {
  var box = { now: value };
  box.clock = function () {
    return box.now;
  };
  return box;
}

function programme(start, stop, title) {
  return { start: start, stop: stop, title: title };
}

function idsOf(list) {
  var out = [];
  var index;
  for (index = 0; index < list.length; index++) {
    out.push(list[index].id);
  }
  return out;
}

function findById(list, id) {
  var index;
  for (index = 0; index < list.length; index++) {
    if (list[index].id === id) {
      return list[index];
    }
  }
  return null;
}

function everyNull(list) {
  var index;
  for (index = 0; index < list.length; index++) {
    if (list[index] !== null) {
      return false;
    }
  }
  return true;
}

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(reminders) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  truthy('OrbitReminders.create exists', reminders && typeof reminders.create === 'function',
    'typeof = ' + typeof (reminders && reminders.create));
  if (!reminders || typeof reminders.create !== 'function') {
    return summary();
  }

  var methods = ['add', 'remove', 'list', 'due', 'markFired', 'prune', 'clear'];
  var index;
  var instance = reminders.create(makeStorage());
  for (index = 0; index < methods.length; index++) {
    check(typeof instance[methods[index]] === 'function',
      'instance.' + methods[index] + ' exists',
      'typeof = ' + typeof instance[methods[index]]);
  }

  /* --- 1. добавление ----------------------------------------------------- */
  var storage = makeStorage();
  var r = reminders.create(storage);
  var p1 = programme(T + HOUR, T + 2 * HOUR, 'Новости');
  var added = r.add({ channelId: 'ntv', channelName: 'НТВ', programme: p1 }) || {};
  truthy('add returns a reminder', added.id);
  same('add id is channelId@start', added.id, 'ntv@' + (T + HOUR));
  same('add keeps channel fields', [added.channelId, added.channelName], ['ntv', 'НТВ']);
  same('add keeps programme fields',
    [added.programme.start, added.programme.stop, added.programme.title],
    [T + HOUR, T + 2 * HOUR, 'Новости']);
  same('add starts unfired', added.fired, false);
  same('list returns one reminder', r.list().length, 1);
  same('list keeps the stable id', (r.list()[0] || {}).id, 'ntv@' + (T + HOUR));

  var noTitle = r.add({
    channelId: 'fx',
    programme: { start: T + 3 * HOUR, stop: T + 4 * HOUR }
  }) || {};
  same('add without channelName/title uses empty strings',
    [noTitle.channelName, noTitle.programme.title], ['', '']);

  var paddedStore = makeStorage();
  var padded = reminders.create(paddedStore);
  var exoticChannel = String.fromCharCode(0x0B, 0x0C, 0xA0, 0x2028, 0x2029) +
    'ntv' + String.fromCharCode(0x3000, 0x09);
  var paddedRem = padded.add({
    channelId: exoticChannel,
    programme: programme(T + 4 * HOUR, T + 5 * HOUR, 'P')
  }) || {};
  same('add trims channelId with every ES5 whitespace character', paddedRem.id,
    'ntv@' + (T + 4 * HOUR));
  same('trimmed channelId is stored', (padded.list()[0] || {}).channelId, 'ntv');

  var addCopy = reminders.create(makeStorage());
  var addCopyRem = addCopy.add({
    channelId: 'c', channelName: 'C', programme: programme(T, T + HOUR, 'T')
  }) || {};
  addCopyRem.channelName = 'Changed';
  addCopyRem.programme.title = 'Changed';
  addCopyRem.programme.start = T + 5 * HOUR;
  same('add returns a deep copy',
    [(addCopy.list()[0] || {}).channelName,
      ((addCopy.list()[0] || {}).programme || {}).title,
      ((addCopy.list()[0] || {}).programme || {}).start],
    ['C', 'T', T]);

  /* --- 2. порядок -------------------------------------------------------- */
  var ordered = reminders.create(makeStorage());
  ordered.add({ channelId: 'b', programme: programme(T + 2 * HOUR, T + 3 * HOUR, 'B') });
  ordered.add({ channelId: 'a', programme: programme(T + HOUR, T + 2 * HOUR, 'A') });
  ordered.add({ channelId: 'c', programme: programme(T, T + HOUR, 'C') });
  same('list sorted by start', idsOf(ordered.list()),
    ['c@' + T, 'a@' + (T + HOUR), 'b@' + (T + 2 * HOUR)]);
  ordered.add({ channelId: 'aa', programme: programme(T, T + HOUR, 'AA') });
  same('equal starts sorted by id', idsOf(ordered.list()),
    ['aa@' + T, 'c@' + T, 'a@' + (T + HOUR), 'b@' + (T + 2 * HOUR)]);

  /* --- 3. повторный add заменяет ---------------------------------------- */
  var replaceStore = makeStorage();
  var rr = reminders.create(replaceStore);
  var original = rr.add({
    channelId: 'ntv', channelName: 'НТВ', programme: programme(T + HOUR, T + 2 * HOUR, 'Старое')
  }) || {};
  rr.add({
    channelId: 'ntv', channelName: 'НТВ HD',
    programme: programme(T + HOUR, T + 2 * HOUR, 'Новое')
  });
  same('repeat add does not duplicate', rr.list().length, 1);
  same('repeat add updates fields',
    [(rr.list()[0] || {}).channelName, ((rr.list()[0] || {}).programme || {}).title],
    ['НТВ HD', 'Новое']);
  same('repeat add keeps the stable id', (rr.list()[0] || {}).id, original.id);
  rr.markFired(original.id);
  same('markFired before re-add keeps it out of due', rr.due(T + HOUR).length, 0);
  rr.add({ channelId: 'ntv', programme: programme(T + HOUR, T + 2 * HOUR, 'Новое') });
  same('repeat add resets fired', [(rr.list()[0] || {}).fired, rr.due(T + HOUR).length],
    [false, 1]);

  /* --- 4. невалидный add ------------------------------------------------- */
  var invalid = reminders.create(makeStorage());
  var badInputs = [
    null,
    undefined,
    5,
    'x',
    [],
    {},
    { channelId: '', programme: programme(T, T + HOUR, 'x') },
    { channelId: '   ', programme: programme(T, T + HOUR, 'x') },
    { channelId: 5, programme: programme(T, T + HOUR, 'x') },
    { channelId: 'x' },
    { channelId: 'x', programme: null },
    { channelId: 'x', programme: { start: 'soon', stop: T } },
    { channelId: 'x', programme: { start: T } },
    { channelId: 'x', programme: { start: T, stop: T - 1 } },
    { channelId: 'x', programme: { start: NaN, stop: T } }
  ];
  var badResults = [];
  var badThrew = '';
  try {
    for (index = 0; index < badInputs.length; index++) {
      badResults.push(invalid.add(badInputs[index]));
    }
  } catch (error) {
    badThrew = String(error);
  }
  same('add invalid never throws', badThrew, '');
  truthy('add invalid -> null', everyNull(badResults));
  same('add invalid leaves list empty', invalid.list(), []);

  var zeroLength = invalid.add({
    channelId: 'live', programme: programme(T, T, 'Прямой эфир')
  }) || {};
  truthy('add accepts stop == start', zeroLength.id);
  same('zero-length due window is [start - earlyMs, start)',
    [invalid.due(T - MIN).length, invalid.due(T - 1).length, invalid.due(T).length],
    [1, 1, 0]);

  /* --- 5. границы due ---------------------------------------------------- */
  var dueStore = makeStorage();
  var rd = reminders.create(dueStore);
  var start = T + HOUR;
  var stop = T + 2 * HOUR;
  rd.add({ channelId: 'ntv', programme: programme(start, stop, 'Программа') });
  same('due before the early window -> []', rd.due(start - MIN - 1), []);
  same('due at exact start - earlyMs -> included', rd.due(start - MIN).length, 1);
  same('due between start - earlyMs and start -> included', rd.due(start - 1).length, 1);
  same('due at exact start -> included', rd.due(start).length, 1);
  same('due at stop - 1 -> included', rd.due(stop - 1).length, 1);
  same('due at exact stop -> excluded', rd.due(stop).length, 0);
  same('due after stop -> []', rd.due(stop + 1), []);
  same('due returns the reminder id', (rd.due(start)[0] || {}).id, 'ntv@' + start);

  var earlyZero = reminders.create(makeStorage(), { earlyMs: 0 });
  earlyZero.add({ channelId: 'e', programme: programme(start, stop, 'E') });
  same('earlyMs 0: not due before start', earlyZero.due(start - 1).length, 0);
  same('earlyMs 0: due at start', earlyZero.due(start).length, 1);

  var earlyBig = reminders.create(makeStorage(), { earlyMs: 5 * MIN });
  earlyBig.add({ channelId: 'e', programme: programme(start, stop, 'E') });
  same('custom earlyMs applied',
    [earlyBig.due(start - 5 * MIN).length, earlyBig.due(start - 5 * MIN - 1).length],
    [1, 0]);

  var earlyBad = reminders.create(makeStorage(), { earlyMs: -5 });
  earlyBad.add({ channelId: 'e', programme: programme(start, stop, 'E') });
  same('negative earlyMs falls back to 60000',
    [earlyBad.due(start - MIN).length, earlyBad.due(start - MIN - 1).length],
    [1, 0]);

  var clockBox = makeClock(start - 1);
  var clocked = reminders.create(makeStorage(), { now: clockBox.clock });
  clocked.add({ channelId: 'ntv', programme: programme(start, stop, 'C') });
  same('due without now uses options.now', clocked.due().length, 1);
  same('due with unusable now uses options.now', clocked.due(null).length, 1);
  clockBox.now = stop;
  same('due follows the clock', clocked.due().length, 0);

  var fixedNow = reminders.create(makeStorage(), { now: start - 1 });
  fixedNow.add({ channelId: 'ntv', programme: programme(start, stop, 'N') });
  same('numeric options.now acts as a fixed clock', fixedNow.due().length, 1);

  var windowed = reminders.create(makeStorage());
  windowed.add({ channelId: 'now', programme: programme(T, T + HOUR, 'Сейчас') });
  windowed.add({ channelId: 'later', programme: programme(T + 2 * HOUR, T + 3 * HOUR, 'Позже') });
  same('due filters by window', idsOf(windowed.due(T)), ['now@' + T]);

  var nearNow = Date.now();
  var throwingClock = reminders.create(makeStorage(), {
    now: function () {
      throw new Error('clock broken');
    }
  });
  throwingClock.add({
    channelId: 'th', programme: programme(nearNow - HOUR, nearNow + HOUR, 'T')
  });
  same('throwing clock falls back to Date.now', throwingClock.due().length, 1);

  var garbageClock = reminders.create(makeStorage(), {
    now: function () {
      return 'garbage';
    }
  });
  garbageClock.add({
    channelId: 'gb', programme: programme(nearNow - HOUR, nearNow + HOUR, 'G')
  });
  same('non-numeric clock falls back to Date.now', garbageClock.due().length, 1);

  var nanClock = reminders.create(makeStorage(), {
    now: function () {
      return NaN;
    }
  });
  nanClock.add({
    channelId: 'nc', programme: programme(nearNow - HOUR, nearNow + HOUR, 'N')
  });
  same('NaN clock falls back to Date.now', nanClock.due().length, 1);

  var nanNowBox = makeClock(start - 1);
  var nanNow = reminders.create(makeStorage(), { now: nanNowBox.clock });
  nanNow.add({ channelId: 'nn', programme: programme(start, stop, 'N') });
  same('due ignores NaN and Infinity now and uses the clock',
    [nanNow.due(NaN).length, nanNow.due(Infinity).length], [1, 1]);

  var nanPruneBox = makeClock(T);
  var nanPrune = reminders.create(makeStorage(), { now: nanPruneBox.clock });
  var nanPruneRem = nanPrune.add({
    channelId: 'np', programme: programme(T - 2 * DAY, T - DAY - 1, 'P')
  }) || {};
  same('prune ignores NaN and Infinity now and uses the clock',
    [nanPrune.prune(NaN), nanPrune.prune(Infinity)], [[nanPruneRem.id], []]);

  /* --- 6. markFired ------------------------------------------------------ */
  var firedStore = makeStorage();
  var rf = reminders.create(firedStore);
  var target = rf.add({ channelId: 'ntv', programme: programme(start, stop, 'F') }) || {};
  var other = rf.add({ channelId: 'fx', programme: programme(start, stop, 'O') }) || {};
  same('markFired existing -> true', rf.markFired(target.id), true);
  same('markFired removes from due', idsOf(rf.due(start)), [other.id]);
  var writesAfterFire = firedStore.setCalls;
  same('markFired twice -> true', rf.markFired(target.id), true);
  same('markFired is idempotent (no extra write)',
    firedStore.setCalls, writesAfterFire);
  same('markFired unknown -> false', rf.markFired('nope@1'), false);
  same('markFired junk -> false',
    [rf.markFired(''), rf.markFired(null), rf.markFired(5)],
    [false, false, false]);

  var trimFire = reminders.create(makeStorage());
  var trimFireRem = trimFire.add({
    channelId: 'tf', programme: programme(T, T + HOUR, 'TF')
  }) || {};
  same('markFired trims id', trimFire.markFired('  ' + trimFireRem.id + '\t'), true);
  same('markFired sees the trimmed id', (trimFire.list()[0] || {}).fired, true);
  same('fired flag survives restore',
    (findById(reminders.create(firedStore).list(), target.id) || {}).fired, true);
  same('other reminder stays in due after restore',
    reminders.create(firedStore).due(start).length, 1);

  /* --- 7. prune ---------------------------------------------------------- */
  var pruneStore = makeStorage();
  var pr = reminders.create(pruneStore);
  var firedRem = pr.add({ channelId: 'fired', programme: programme(T, T + HOUR, 'F') }) || {};
  pr.markFired(firedRem.id);
  var staleRem = pr.add({
    channelId: 'stale', programme: programme(T - 2 * DAY, T - DAY - 1, 'S')
  }) || {};
  var edgeRem = pr.add({
    channelId: 'edge', programme: programme(T - 2 * DAY, T - DAY, 'E')
  }) || {};
  var freshRem = pr.add({
    channelId: 'fresh', programme: programme(T + HOUR, T + 2 * HOUR, 'N')
  }) || {};
  same('prune removes fired and stale, keeps exact keepMs boundary',
    pr.prune(T), [staleRem.id, firedRem.id]);
  same('prune survivors', idsOf(pr.list()), [edgeRem.id, freshRem.id]);
  same('prune nothing -> []', pr.prune(T), []);
  same('prune persists', idsOf(reminders.create(pruneStore).list()),
    [edgeRem.id, freshRem.id]);

  var pruneClockBox = makeClock(T);
  var pruneClocked = reminders.create(makeStorage(), { now: pruneClockBox.clock });
  var clockedStale = pruneClocked.add({
    channelId: 'c', programme: programme(T - 2 * DAY, T - DAY - 1, 'C')
  }) || {};
  same('prune without now uses options.now', pruneClocked.prune(), [clockedStale.id]);

  var pruneEmptyStore = makeStorage();
  var pruneEmpty = reminders.create(pruneEmptyStore);
  var emptyWrites = pruneEmptyStore.setCalls;
  same('prune on empty list -> []', pruneEmpty.prune(T), []);
  same('prune on empty list does not write', pruneEmptyStore.setCalls, emptyWrites);

  var keepZero = reminders.create(makeStorage(), { keepMs: 0 });
  var keepZeroRem = keepZero.add({
    channelId: 'k', programme: programme(T - HOUR, T, 'K')
  }) || {};
  same('keepMs 0: stop == now is kept', keepZero.prune(T), []);
  same('keepMs 0: 1ms past stop is removed', keepZero.prune(T + 1), [keepZeroRem.id]);

  var keepBad = reminders.create(makeStorage(), { keepMs: -5 });
  keepBad.add({ channelId: 'kb', programme: programme(T - HOUR, T, 'K') });
  same('negative keepMs falls back to 86400000', keepBad.prune(T), []);

  /* --- 8. сохранение и восстановление ----------------------------------- */
  var shared = makeStorage();
  var pa = reminders.create(shared);
  pa.add({
    channelId: 'ntv', channelName: 'НТВ',
    programme: programme(T + HOUR, T + 2 * HOUR, 'Новости')
  });
  pa.add({
    channelId: 'fx', channelName: 'FX',
    programme: programme(T + 2 * HOUR, T + 3 * HOUR, 'Сериал')
  });
  var payload = JSON.parse(shared.data['orbit.reminders.v1']);
  same('persist schema version', payload.v, 1);
  same('persist reminders count', payload.reminders.length, 2);
  var restored = reminders.create(shared).list();
  same('restore count', restored.length, 2);
  same('restore fields',
    [restored[0].channelId, restored[0].channelName, restored[0].programme.start,
      restored[0].programme.stop, restored[0].programme.title],
    ['ntv', 'НТВ', T + HOUR, T + 2 * HOUR, 'Новости']);

  var unsortedStore = makeStorage({
    'orbit.reminders.v1': JSON.stringify({
      v: 1,
      reminders: [
        { channelId: 'late', programme: programme(T + 2 * HOUR, T + 3 * HOUR, 'L') },
        { channelId: 'early', programme: programme(T, T + HOUR, 'E') },
        { channelId: 'mid', programme: programme(T + HOUR, T + 2 * HOUR, 'M') }
      ]
    })
  });
  same('load sorts reminders by start', idsOf(reminders.create(unsortedStore).list()),
    ['early@' + T, 'mid@' + (T + HOUR), 'late@' + (T + 2 * HOUR)]);

  var firedShapes = makeStorage({
    'orbit.reminders.v1': JSON.stringify({
      v: 1,
      reminders: [
        { channelId: 'one', programme: programme(T, T + HOUR, '1'), fired: 1 },
        { channelId: 'str', programme: programme(T + HOUR, T + 2 * HOUR, 'S'), fired: 'true' },
        { channelId: 'lit', programme: programme(T + 2 * HOUR, T + 3 * HOUR, 'L'), fired: true }
      ]
    })
  });
  var firedShapesList = reminders.create(firedShapes).list();
  same('load treats only literal true as fired',
    [firedShapesList[0].fired, firedShapesList[1].fired, firedShapesList[2].fired],
    [false, false, true]);

  var custom = makeStorage();
  var cf = reminders.create(custom, { key: 'test.reminders' });
  cf.add({ channelId: 'a', programme: programme(T, T + HOUR, 'A') });
  same('custom key is used', hasKey(custom, 'test.reminders'), true);
  same('default key untouched with custom key',
    hasKey(custom, 'orbit.reminders.v1'), false);
  same('custom key restores',
    reminders.create(custom, { key: 'test.reminders' }).list().length, 1);

  var emptyKeyStore = makeStorage();
  var emptyKey = reminders.create(emptyKeyStore, { key: '' });
  emptyKey.add({ channelId: 'ek', programme: programme(T, T + HOUR, 'E') });
  same('empty key falls back to the default key',
    [hasKey(emptyKeyStore, 'orbit.reminders.v1'), hasKey(emptyKeyStore, '')],
    [true, false]);

  var brokenStore = makeStorage({ 'orbit.reminders.v1': '{oops' });
  same('broken JSON -> empty list', reminders.create(brokenStore).list(), []);
  var brokenF = reminders.create(brokenStore);
  brokenF.add({ channelId: 'a', programme: programme(T, T + HOUR, 'A') });
  same('broken JSON overwritten on add',
    JSON.parse(brokenStore.data['orbit.reminders.v1']).reminders.length, 1);

  var badShapes = [
    { v: 0, reminders: [{ channelId: 'a', programme: programme(T, T + HOUR, 'A') }] },
    { v: 1 },
    { v: 1, reminders: {} },
    { v: 1, reminders: 'x' },
    { reminders: [] },
    ['x'],
    'x',
    null,
    5
  ];
  var shapesOk = true;
  for (index = 0; index < badShapes.length; index++) {
    var shapeStore = makeStorage({
      'orbit.reminders.v1': JSON.stringify(badShapes[index])
    });
    if (reminders.create(shapeStore).list().length !== 0) {
      shapesOk = false;
    }
  }
  truthy('wrong persisted shapes -> empty list', shapesOk);

  var junkStore = makeStorage({
    'orbit.reminders.v1': JSON.stringify({
      v: 1,
      reminders: [
        null,
        'x',
        5,
        {},
        { channelId: '', programme: programme(T, T + HOUR, 'A') },
        { channelId: 'a' },
        { channelId: 'a', programme: { start: 'soon', stop: T } },
        { channelId: 'a', programme: programme(T + 2 * HOUR, T + HOUR, 'backwards') },
        { channelId: 'ok', programme: programme(T, T + HOUR, 'Old') },
        { channelId: 'ok', channelName: 'OK', programme: programme(T, T + HOUR, 'New') }
      ]
    })
  });
  var junkList = reminders.create(junkStore).list();
  same('load drops invalid entries', junkList.length, 1);
  same('load dedups by id, last entry wins',
    [junkList[0].programme.title, junkList[0].channelName], ['New', 'OK']);

  /* --- 9. несколько каналов --------------------------------------------- */
  var multi = reminders.create(makeStorage());
  var m1 = multi.add({ channelId: 'ntv', programme: programme(T, T + HOUR, 'A') }) || {};
  var m2 = multi.add({ channelId: 'fx', programme: programme(T, T + HOUR, 'B') }) || {};
  same('same start, different channels -> two ids', [m1.id, m2.id],
    ['ntv@' + T, 'fx@' + T]);
  same('same start, both due in id order', idsOf(multi.due(T)),
    ['fx@' + T, 'ntv@' + T]);
  multi.markFired(m2.id);
  same('firing one channel keeps the other', idsOf(multi.due(T)), ['ntv@' + T]);

  /* --- 10. remove -------------------------------------------------------- */
  var removeStore = makeStorage();
  var rx = reminders.create(removeStore);
  var x1 = rx.add({ channelId: 'x', programme: programme(T, T + HOUR, 'X') }) || {};
  rx.add({ channelId: 'y', programme: programme(T + HOUR, T + 2 * HOUR, 'Y') });
  same('remove trims id', rx.remove(' ' + x1.id + '\t'), true);
  same('remove leaves the other reminder', rx.list().length, 1);
  same('remove persists', idsOf(reminders.create(removeStore).list()),
    ['y@' + (T + HOUR)]);
  same('remove absent -> false', rx.remove(x1.id), false);
  same('remove junk -> false', [rx.remove(''), rx.remove(null), rx.remove(5)],
    [false, false, false]);

  /* --- 11. list/due возвращают копии ------------------------------------ */
  var copyStore = makeStorage();
  var rc = reminders.create(copyStore);
  rc.add({ channelId: 'ntv', programme: programme(T, T + HOUR, 'Original') });
  var listCopy = rc.list();
  listCopy[0].programme.title = 'Changed';
  listCopy[0].channelName = 'Changed';
  listCopy.push({});
  same('list returns deep copies',
    [rc.list().length, rc.list()[0].programme.title, rc.list()[0].channelName],
    [1, 'Original', '']);
  var dueCopy = rc.due(T);
  dueCopy[0].programme.title = 'Changed';
  same('due returns copies', rc.list()[0].programme.title, 'Original');

  /* --- 12. отказы storage ------------------------------------------------ */
  var denied = makeStorage();
  denied.failGet = true;
  var dr = reminders.create(denied);
  same('throwing getItem -> empty list', dr.list(), []);
  truthy('add works when getItem throws',
    dr.add({ channelId: 'a', programme: programme(T, T + HOUR, 'A') }));
  same('add visible in memory when getItem throws', dr.list().length, 1);

  var quota = makeStorage();
  var qr = reminders.create(quota);
  quota.failSet = true;
  var quotaThrew = '';
  var quotaResult = null;
  try {
    quotaResult = qr.add({ channelId: 'q', programme: programme(T, T + HOUR, 'Q') });
  } catch (error) {
    quotaThrew = String(error);
  }
  same('quota: add does not throw', quotaThrew, '');
  truthy('quota: add returned a reminder', quotaResult);
  same('quota: in-memory list works', qr.list().length, 1);
  same('quota: nothing persisted', hasKey(quota, 'orbit.reminders.v1'), false);
  quota.failSet = false;
  qr.add({ channelId: 'r', programme: programme(T + HOUR, T + 2 * HOUR, 'R') });
  same('quota: later write persists both',
    reminders.create(quota).list().length, 2);

  var clearStore = makeStorage();
  var cr = reminders.create(clearStore);
  cr.add({ channelId: 'a', programme: programme(T, T + HOUR, 'A') });
  cr.add({ channelId: 'b', programme: programme(T + HOUR, T + 2 * HOUR, 'B') });
  same('clear returns count on normal storage', cr.clear(), 2);
  same('clear removes storage key', hasKey(clearStore, 'orbit.reminders.v1'), false);
  same('clear visible to a new instance', reminders.create(clearStore).list(), []);

  var noRemove = makeStorage();
  var nr = reminders.create(noRemove);
  nr.add({ channelId: 'a', programme: programme(T, T + HOUR, 'A') });
  nr.add({ channelId: 'b', programme: programme(T + HOUR, T + 2 * HOUR, 'B') });
  noRemove.failRemove = true;
  var clearThrew = '';
  var clearCount = -1;
  try {
    clearCount = nr.clear();
  } catch (error) {
    clearThrew = String(error);
  }
  same('clear does not throw when removeItem throws', clearThrew, '');
  same('clear returns removed count', clearCount, 2);
  same('clear empties memory when removeItem throws', nr.list(), []);
  same('clear persists empty list as fallback',
    reminders.create(noRemove).list(), []);

  var bareStore = {
    data: {},
    getItem: function (name) {
      return Object.prototype.hasOwnProperty.call(this.data, name) ? this.data[name] : null;
    },
    setItem: function (name, value) {
      this.data[name] = String(value);
    }
  };
  var bareRem = reminders.create(bareStore);
  bareRem.add({ channelId: 'bare', programme: programme(T, T + HOUR, 'B') });
  bareRem.clear();
  same('clear without removeItem blanks the key', bareStore.data['orbit.reminders.v1'], '');
  same('blanked reminders key reloads as empty', reminders.create(bareStore).list(), []);

  var doomedStore = makeStorage();
  var doomed = reminders.create(doomedStore);
  doomed.add({ channelId: 'a', programme: programme(T, T + HOUR, 'A') });
  doomed.add({ channelId: 'b', programme: programme(T + HOUR, T + 2 * HOUR, 'B') });
  doomedStore.failSet = true;
  doomedStore.failRemove = true;
  var doomedThrew = '';
  var doomedCount = -1;
  try {
    doomedCount = doomed.clear();
  } catch (error) {
    doomedThrew = String(error);
  }
  same('clear survives set and remove failures', doomedThrew, '');
  same('clear count with failing storage', doomedCount, 2);
  same('clear empties memory with failing storage', doomed.list(), []);

  var mem = reminders.create(null);
  var memRem = mem.add({ channelId: 'm', programme: programme(T, T + HOUR, 'M') }) || {};
  same('null storage: add/list/remove',
    [!!memRem.id, mem.list().length, mem.remove(memRem.id), mem.list().length],
    [true, 1, true, 0]);

  var nullOps = reminders.create(null);
  nullOps.add({ channelId: 'n', programme: programme(T, T + HOUR, 'N') });
  same('null storage: prune and clear',
    [nullOps.prune(T), nullOps.clear(), nullOps.list()], [[], 1, []]);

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
    name: 'due lower bound is exclusive',
    search: '        if (from <= when && when < reminder.programme.stop) {',
    replace: '        if (from < when && when < reminder.programme.stop) {'
  },
  {
    name: 'due upper bound is inclusive',
    search: '        if (from <= when && when < reminder.programme.stop) {',
    replace: '        if (from <= when && when <= reminder.programme.stop) {'
  },
  {
    name: 'earlyMs ignored',
    search: '        from = reminder.programme.start - earlyMs;',
    replace: '        from = reminder.programme.start;'
  },
  {
    name: 'fired reminders stay in due',
    search: '        if (reminder.fired) {\n          continue;\n        }',
    replace: '        if (false) {\n          continue;\n        }'
  },
  {
    name: 'prune keeps fired reminders',
    search: '        if (reminder.fired || when - reminder.programme.stop > keepMs) {',
    replace: '        if (when - reminder.programme.stop > keepMs) {'
  },
  {
    name: 'prune keepMs boundary is inclusive',
    search: 'when - reminder.programme.stop > keepMs',
    replace: 'when - reminder.programme.stop >= keepMs'
  },
  {
    name: 'reminder id ignores the channel',
    search: "    return channelId + '@' + start;",
    replace: "    return '@' + start;"
  },
  {
    name: 'list order reversed',
    search: '      items.sort(compareReminders);',
    replace: '      items.sort(function (a, b) { return compareReminders(b, a); });'
  },
  {
    name: 'repeat add duplicates instead of replacing',
    search: '      if (index >= 0) {\n' +
      '        items[index] = reminder;\n' +
      '      } else {\n' +
      '        items.push(reminder);\n' +
      '      }',
    replace: '      items.push(reminder);'
  },
  {
    name: 'old schema version is accepted',
    search: '    if (data.v !== SCHEMA || !isArray(data.reminders)) {',
    replace: '    if (!isArray(data.reminders)) {'
  },
  {
    name: 'load keeps duplicate ids',
    search: '      if (existing >= 0) {',
    replace: '      if (false) {'
  },
  {
    name: 'broken JSON falls back to a fake reminder',
    search: '    } catch (error) {\n      return out;\n    }',
    replace: '    } catch (error) {\n' +
      "      out.push(makeReminder('broken', '', { start: 0, stop: 0, title: '' }, false));\n" +
      '      return out;\n' +
      '    }'
  },
  {
    name: 'markFired writes on every call',
    search: '      if (!reminder.fired) {',
    replace: '      if (true) {'
  },
  {
    name: 'toId does not trim whitespace',
    search: '    return value.trim();',
    replace: '    return value;'
  },
  {
    name: 'add does not trim channelId',
    search: '      channelId = toId(input.channelId);',
    replace: '      channelId = input.channelId;'
  },
  {
    name: 'remove does not normalize the id',
    search: '    function remove(id) {\n      var normalized = toId(id);',
    replace: '    function remove(id) {\n      var normalized = id;'
  },
  {
    name: 'markFired does not normalize the id',
    search: '    function markFired(id) {\n      var normalized = toId(id);',
    replace: '    function markFired(id) {\n      var normalized = id;'
  },
  {
    name: 'add returns the internal reminder',
    search: '      return cloneReminder(reminder);',
    replace: '      return reminder;'
  },
  {
    name: 'create accepts a negative keepMs',
    search: '    var keepMs = (isTime(opts.keepMs) && opts.keepMs >= 0) ? opts.keepMs : DEFAULT_KEEP_MS;',
    replace: '    var keepMs = isTime(opts.keepMs) ? opts.keepMs : DEFAULT_KEEP_MS;'
  },
  {
    name: 'create accepts an empty key',
    search: '    var key = (typeof opts.key === \'string\' && opts.key.length) ? opts.key : DEFAULT_KEY;',
    replace: '    var key = (typeof opts.key === \'string\') ? opts.key : DEFAULT_KEY;'
  },
  {
    name: 'fired accepts any truthy value on load',
    search: '      fired: fired === true',
    replace: '      fired: !!fired'
  },
  {
    name: 'clock exceptions are not caught',
    search: '        try {\n' +
      '          value = clock();\n' +
      '        } catch (error) {\n' +
      '          value = null;\n' +
      '        }',
    replace: '        value = clock();'
  },
  {
    name: 'non-finite clock values are used as-is',
    search: '        if (isTime(value)) {\n          return value;\n        }',
    replace: '        return value;'
  },
  {
    name: 'clock fallback is not the real time',
    search: '      return Date.now();',
    replace: '      return 0;'
  },
  {
    name: 'due uses NaN/Infinity now as-is',
    search: '    function due(now) {\n      var when = isTime(now) ? now : nowMs();',
    replace: '    function due(now) {\n      var when = typeof now === \'number\' ? now : nowMs();'
  },
  {
    name: 'prune uses NaN/Infinity now as-is',
    search: '    function prune(now) {\n      var when = isTime(now) ? now : nowMs();',
    replace: '    function prune(now) {\n      var when = typeof now === \'number\' ? now : nowMs();'
  },
  {
    name: 'remove does not persist',
    search: '      items.splice(index, 1);\n      save();\n      return true;',
    replace: '      items.splice(index, 1);\n      return true;'
  },
  {
    name: 'load keeps storage order',
    search: '    out.sort(compareReminders);\n    return out;',
    replace: '    return out;'
  },
  {
    name: 'dropKey has no fallback without removeItem',
    search: '      } else if (typeof storage.setItem === \'function\') {\n' +
      '        storage.setItem(key, \'\');\n' +
      '      }',
    replace: '      }'
  },
  {
    name: 'dropKey rethrows storage errors',
    search: '    } catch (error) {\n      /* квота или запрещённый storage: ключ останется, память уже чиста */\n    }',
    replace: '    } catch (error) {\n      throw error;\n    }'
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
