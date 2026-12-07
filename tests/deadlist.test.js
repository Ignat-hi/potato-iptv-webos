/*
 * tests/deadlist.test.js — js/deadlist.js checks, no dependencies.
 * Run:    node tests/deadlist.test.js ./js/deadlist.js
 *         node js/deadlist.js --self-test
 * Sabotage: node tests/deadlist.test.js ./js/deadlist.js --self-test
 *          (one point mutation at a time; every mutant MUST fail at least
 *           one check, otherwise the suite has a hole)
 * ES5 (checked on node; the module itself is strict ES5 for webOS 3.0).
 *
 * Every check prints PASS/FAIL; exit code 1 on any FAIL.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/deadlist.js';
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
  return sandbox.window.OrbitDeadlist;
}

/* Fake localStorage: same contract, call counters, controllable failures. */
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

function makeClock(start) {
  var box = {
    t: start,
    now: function () {
      return box.t;
    }
  };
  return box;
}

function hasKey(storage, key) {
  return Object.prototype.hasOwnProperty.call(storage.data, key);
}

function hasOwn(object, name) {
  return Object.prototype.hasOwnProperty.call(object, name);
}

function payload(storage, key) {
  return JSON.parse(storage.data[key || 'orbit.deadlist.v1']);
}

function keysOf(object) {
  var out = [];
  var name;
  for (name in object) {
    if (Object.prototype.hasOwnProperty.call(object, name)) {
      out.push(name);
    }
  }
  return out;
}

var T0 = 1000000000;

/* ---------------------------------------------------------------------------
 * Suite. Returns counters; printing only in normal mode.
 * ------------------------------------------------------------------------ */
function runSuite(dl, source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  truthy('OrbitDeadlist exists', dl && typeof dl.create === 'function',
    'typeof = ' + typeof (dl && dl.create));
  if (!dl || typeof dl.create !== 'function') {
    return summary();
  }

  var methods = ['noteFail', 'noteSuccess', 'isDead', 'playlistHealth', 'purge', 'onChange'];
  var index;
  var instance = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < methods.length; index++) {
    check(typeof instance[methods[index]] === 'function',
      'instance.' + methods[index] + ' exists',
      'typeof = ' + typeof instance[methods[index]]);
  }
  for (index = 0; index < methods.length; index++) {
    check(typeof dl[methods[index]] === 'function',
      'singleton.' + methods[index] + ' exists',
      'typeof = ' + typeof dl[methods[index]]);
  }
  same('STREAK default', dl.STREAK, 2);
  same('RECENT_MS default', dl.RECENT_MS, 259200000);
  same('CAP default', dl.CAP, 300);
  same('MIN_FAILS default', dl.MIN_FAILS, 5);
  same('WARN_MS default', dl.WARN_MS, 86400000);

  /* --- 1. empty state, junk keys ---------------------------------------- */
  var empty = dl.create(makeStorage(), { now: T0 });
  same('empty: isDead -> false', empty.isDead('ch'), false);
  same('empty: noteSuccess -> false', empty.noteSuccess('ch'), false);
  var eh = empty.playlistHealth('pl', T0);
  same('empty: health counts', [eh.fails, eh.plays, eh.bad, eh.warn, eh.codes],
    [0, 0, false, false, []]);
  same('junk keys rejected',
    [empty.noteFail('', 404, T0), empty.noteFail(null, 404, T0),
      empty.noteFail(undefined, 404, T0), empty.noteFail(5, 404, T0),
      empty.noteFail({}, 404, T0), empty.isDead(''), empty.isDead(5),
      empty.noteSuccess(null), empty.noteSuccess('')],
    [false, false, false, false, false, false, false, false, false]);

  var junkStore = makeStorage();
  var junk = dl.create(junkStore, { now: T0 });
  junk.noteFail('', 404, T0);
  junk.noteFail(null, 404, T0);
  junk.noteSuccess('', T0);
  same('junk keys do not write storage', junkStore.setCalls, 0);

  /* --- 2. streak thresholds --------------------------------------------- */
  var clock = makeClock(T0);
  var s = dl.create(makeStorage(), { now: clock.now });
  same('first fail is not dead', s.noteFail('ch1', 404), false);
  same('isDead after one fail', s.isDead('ch1'), false);
  clock.t = T0 + 1000;
  same('second fail marks dead', s.noteFail('ch1', 404), true);
  clock.t = T0 + 2000;
  same('isDead after two fails', s.isDead('ch1'), true);
  same('third fail stays dead', s.noteFail('ch1', 0), true);
  same('third fail isDead', s.isDead('ch1'), true);

  var iso = dl.create(makeStorage(), { now: T0 });
  iso.noteFail('ch', 404, T0, 'plA');
  iso.noteFail('ch', 404, T0 + 1, 'plA');
  same('playlist A mark', iso.isDead('ch', T0 + 2, 'plA'), true);
  same('same key in playlist B is not marked', iso.isDead('ch', T0 + 2, 'plB'), false);
  same('same key in default playlist is not marked', iso.isDead('ch', T0 + 2), false);
  iso.noteFail('ch', 404, T0 + 3, 'plB');
  iso.noteFail('ch', 404, T0 + 4, 'plB');
  same('playlist B gets its own mark', iso.isDead('ch', T0 + 5, 'plB'), true);

  var trimStore = makeStorage();
  var trim = dl.create(trimStore, { now: T0 });
  trim.noteFail('  ch1  ', 404, T0);
  trim.noteFail('\tch1\n', 404, T0 + 1);
  same('keys are trimmed', trim.isDead('ch1', T0 + 2), true);
  same('trimmed key persisted', keysOf(payload(trimStore).playlists['']), ['ch1']);

  var numeric = dl.create(makeStorage(), { now: T0 });
  numeric.noteFail('num', '404', T0);
  numeric.noteFail('num', '404', T0 + 1);
  same('numeric status strings work', numeric.isDead('num', T0 + 2), true);

  var proto = dl.create(makeStorage(), { now: T0 });
  proto.noteFail('__proto__', 404, T0);
  proto.noteFail('__proto__', 404, T0 + 1);
  same('__proto__ is an ordinary channel key',
    proto.isDead('__proto__', T0 + 2), true);
  proto.noteFail('k', 404, T0, '__proto__');
  proto.noteFail('k', 404, T0 + 1, '__proto__');
  same('__proto__ is an ordinary playlist id',
    proto.isDead('k', T0 + 2, '__proto__'), true);
  same('Object.prototype is untouched', ({}).k, undefined);

  var protoStore = makeStorage({
    'orbit.deadlist.v1': '{"v":1,"playlists":{"__proto__":{"k":[2,' +
      (T0 - 1) + ']}},"warned":{}}'
  });
  same('a __proto__ playlist in storage loads as data',
    dl.create(protoStore, { now: T0 }).isDead('k', T0, '__proto__'), true);

  /* --- 3. three-day window ---------------------------------------------- */
  var RECENT = dl.RECENT_MS;
  var win = dl.create(makeStorage(), { now: T0 });
  win.noteFail('w', 404, T0);
  win.noteFail('w', 404, T0 + RECENT - 1);
  same('two fails inside window mark', win.isDead('w', T0 + 2 * RECENT - 2), true);
  same('still dead one ms before three days',
    win.isDead('w', T0 + RECENT - 1 + RECENT - 1), true);
  same('not dead at exactly three days',
    win.isDead('w', T0 + RECENT - 1 + RECENT), false);

  var sep = dl.create(makeStorage(), { now: T0 });
  sep.noteFail('gap', 404, T0);
  sep.noteFail('gap', 404, T0 + RECENT);
  same('fail after a three-day gap resets the streak',
    sep.isDead('gap', T0 + RECENT + 1), false);
  sep.noteFail('gap', 404, T0 + RECENT + 1);
  same('two close fails after the reset mark',
    sep.isDead('gap', T0 + RECENT + 2), true);

  var oldStore = makeStorage();
  var pg = dl.create(oldStore, { now: T0 });
  pg.noteFail('old', 404, T0);
  pg.noteFail('old', 404, T0 + 1);
  same('purge removes an expired entry', pg.purge(T0 + RECENT + 1), 1);
  same('purge is idempotent', pg.purge(T0 + RECENT + 1), 0);
  same('purged entry is gone', pg.isDead('old', T0 + RECENT + 1), false);
  same('purge persists', dl.create(oldStore, { now: T0 }).isDead('old', T0 + RECENT), false);

  var recentPurge = dl.create(makeStorage(), { now: T0 });
  recentPurge.noteFail('new', 404, T0);
  recentPurge.noteFail('new', 404, T0 + 1);
  same('purge keeps a recent mark', recentPurge.purge(T0 + RECENT - 1), 0);
  same('recent mark survives purge', recentPurge.isDead('new', T0 + RECENT - 2), true);

  var filterPurge = dl.create(makeStorage(), { now: T0 });
  filterPurge.noteFail('a', 404, T0, 'plA');
  filterPurge.noteFail('b', 404, T0, 'plB');
  same('purge with a playlist removes only that playlist',
    filterPurge.purge(T0 + RECENT, 'plA'), 1);
  same('other playlist kept', filterPurge.isDead('b', T0 + RECENT, 'plB'), false);

  var purgeAll = dl.create(makeStorage(), { now: T0 });
  purgeAll.noteFail('d', 404, T0);
  purgeAll.noteFail('d', 404, T0 + 1);
  purgeAll.noteFail('p', 404, T0, 'plA');
  purgeAll.noteFail('p', 404, T0 + 1, 'plA');
  same('purge with no playlist purges every playlist',
    purgeAll.purge(T0 + RECENT + 1), 2);
  var purgeUndefined = dl.create(makeStorage(), { now: T0 });
  purgeUndefined.noteFail('d', 404, T0);
  purgeUndefined.noteFail('d', 404, T0 + 1);
  purgeUndefined.noteFail('p', 404, T0, 'plA');
  purgeUndefined.noteFail('p', 404, T0 + 1, 'plA');
  same('purge(now, undefined) purges every playlist',
    purgeUndefined.purge(T0 + RECENT + 1, undefined), 2);

  /* --- 4. success clears ------------------------------------------------- */
  var sc = dl.create(makeStorage(), { now: T0 });
  sc.noteFail('c', 404, T0);
  sc.noteFail('c', 404, T0 + 1);
  same('noteSuccess reports the cleared mark', sc.noteSuccess('c', T0 + 2), true);
  same('success clears the mark', sc.isDead('c', T0 + 2), false);
  same('success on a clean key returns false', sc.noteSuccess('c', T0 + 2), false);
  sc.noteFail('c', 404, T0 + 3);
  same('one fail after success is not dead', sc.isDead('c', T0 + 4), false);
  sc.noteFail('c', 404, T0 + 4);
  same('two fails after success mark', sc.isDead('c', T0 + 5), true);

  var sc2 = dl.create(makeStorage(), { now: T0 });
  sc2.noteFail('one', 404, T0);
  sc2.noteSuccess('one', T0 + 1);
  sc2.noteFail('one', 404, T0 + 2);
  same('success clears a one-fail streak too', sc2.isDead('one', T0 + 3), false);

  var clearStore = makeStorage();
  var cl = dl.create(clearStore, { now: T0 });
  cl.noteFail('z', 404, T0);
  cl.noteFail('z', 404, T0 + 1);
  cl.noteSuccess('z', T0 + 2);
  same('success removes the stored entry',
    keysOf(payload(clearStore).playlists['']), []);
  same('success visible to a new instance',
    dl.create(clearStore, { now: T0 }).isDead('z', T0 + 3), false);

  /* --- 5. provider-wide statuses do not mark channels -------------------- */
  var providerStatuses = [401, 403, 407, 418, 429, 456, 458, 500, 502, 503, 504, 599];
  var wide = dl.create(makeStorage(), { now: T0 });
  var wideOk = true;
  for (index = 0; index < providerStatuses.length; index++) {
    wide.noteFail('p' + index, providerStatuses[index], T0);
    wide.noteFail('p' + index, providerStatuses[index], T0 + 1);
    if (wide.isDead('p' + index, T0 + 2)) {
      wideOk = false;
    }
  }
  truthy('provider-wide statuses never mark a channel', wideOk);
  wide.noteFail('plain', 404, T0);
  wide.noteFail('plain', 404, T0 + 1);
  same('404 still marks', wide.isDead('plain', T0 + 2), true);
  wide.noteFail('strwide', '503', T0);
  wide.noteFail('strwide', '503', T0 + 1);
  same('numeric-string 503 is excluded', wide.isDead('strwide', T0 + 2), false);

  var pw = dl.create(makeStorage(), { now: T0 });
  pw.noteFail('x', 503, T0);
  pw.noteFail('x', 503, T0 + 1);
  pw.noteFail('x', 404, T0 + 2);
  same('provider-wide tries do not build a streak', pw.isDead('x', T0 + 3), false);
  pw.noteFail('x', 404, T0 + 3);
  same('two real fails after provider-wide tries mark', pw.isDead('x', T0 + 4), true);

  var zero = dl.create(makeStorage(), { now: T0 });
  zero.noteFail('z', 0, T0);
  zero.noteFail('z', undefined, T0 + 1);
  same('status 0 / missing status counts as a streak', zero.isDead('z', T0 + 2), true);

  /* --- 6. cap ------------------------------------------------------------ */
  var capStore = makeStorage();
  var cap = dl.create(capStore, { now: T0, cap: 3 });
  cap.noteFail('a', 404, T0);
  cap.noteFail('a', 404, T0 + 1);
  cap.noteFail('b', 404, T0 + 2);
  cap.noteFail('b', 404, T0 + 3);
  cap.noteFail('c', 404, T0 + 4);
  cap.noteFail('c', 404, T0 + 5);
  cap.noteFail('d', 404, T0 + 6);
  same('cap evicts the oldest last-failure',
    [cap.isDead('a', T0 + 7), cap.isDead('b', T0 + 7), cap.isDead('c', T0 + 7)],
    [false, true, true]);
  same('cap keeps the newest entry', cap.isDead('d', T0 + 7), false);
  same('cap storage keys', keysOf(payload(capStore).playlists['']).sort(),
    ['b', 'c', 'd']);

  var capOne = dl.create(makeStorage(), { now: T0, cap: 1 });
  capOne.noteFail('first', 404, T0);
  capOne.noteFail('second', 404, T0 + 1);
  same('cap 1 keeps only the newest', capOne.isDead('first', T0 + 2), false);

  var bigStore = makeStorage({
    'orbit.deadlist.v1': JSON.stringify({
      v: 1,
      playlists: {
        '': { a: [2, 1], b: [2, 2], c: [2, 3], d: [2, 4] }
      },
      warned: {}
    })
  });
  var big = dl.create(bigStore, { now: 5, cap: 2 });
  same('load trims to cap, keeping newest',
    [big.isDead('a', 5), big.isDead('b', 5), big.isDead('c', 5), big.isDead('d', 5)],
    [false, false, true, true]);

  var strCapStore = makeStorage({
    'orbit.deadlist.v1': JSON.stringify({
      v: 1,
      playlists: { '': { a: [2, 1], b: [2, 2] } },
      warned: {}
    })
  });
  var strCap = dl.create(strCapStore, { now: 3, cap: '2' });
  same('non-number cap falls back to 300',
    [strCap.isDead('a', 3), strCap.isDead('b', 3)], [true, true]);
  var zeroCap = dl.create(strCapStore, { now: 3, cap: 0 });
  same('cap 0 falls back to 300',
    [zeroCap.isDead('a', 3), zeroCap.isDead('b', 3)], [true, true]);
  var negCap = dl.create(strCapStore, { now: 3, cap: -4 });
  same('negative cap falls back to 300',
    [negCap.isDead('a', 3), negCap.isDead('b', 3)], [true, true]);

  /* --- 7. provider outage and once-a-day warning ------------------------ */
  var oh = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 5; index++) {
    oh.noteFail('f' + index, 404, T0, 'pl');
  }
  var health = oh.playlistHealth('pl', T0);
  same('outage: unique fails', health.fails, 5);
  same('outage: unique plays', health.plays, 0);
  same('outage: bad', health.bad, true);
  same('outage: first warning is due', health.warn, true);
  same('outage: codes', health.codes,
    [{ status: 404, count: 5, name: 'Not Found' }]);
  var health2 = oh.playlistHealth('pl', T0);
  same('outage: second warning is throttled', health2.warn, false);
  same('outage: warning time recorded', health2.lastWarn, T0);
  var health3 = oh.playlistHealth('pl', T0 + dl.WARN_MS - 1);
  same('outage: still throttled before 24h', health3.warn, false);
  var health4 = oh.playlistHealth('pl', T0 + dl.WARN_MS);
  same('outage: warning due after 24h', health4.warn, true);

  var peek = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 5; index++) {
    peek.noteFail('f' + index, 404, T0, 'pl');
  }
  same('peek reports a due warning', peek.playlistHealth('pl', T0, true).warn, true);
  same('peek does not consume the warning', peek.playlistHealth('pl', T0, true).warn, true);
  same('normal call still warns after peek', peek.playlistHealth('pl', T0).warn, true);
  same('warning consumed after the normal call', peek.playlistHealth('pl', T0).warn, false);

  var smallClock = dl.create(makeStorage(), { now: 10 });
  for (index = 0; index < 5; index++) {
    smallClock.noteFail('f' + index, 404, 10, 'pl');
  }
  same('never-warned is due even on a small clock',
    smallClock.playlistHealth('pl', 10).warn, true);

  var four = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 4; index++) {
    four.noteFail('f' + index, 404, T0, 'pl');
  }
  same('four provider failures are not an outage', four.playlistHealth('pl', T0).bad, false);

  var onePlay = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 5; index++) {
    onePlay.noteFail('f' + index, 404, T0, 'pl');
  }
  onePlay.noteSuccess('other', T0, 'pl');
  same('five fails with one play is still bad', onePlay.playlistHealth('pl', T0).bad, true);

  var twoPlays = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 5; index++) {
    twoPlays.noteFail('f' + index, 404, T0, 'pl');
  }
  twoPlays.noteSuccess('other1', T0, 'pl');
  twoPlays.noteSuccess('other2', T0, 'pl');
  var twoHealth = twoPlays.playlistHealth('pl', T0);
  same('five fails with two plays is not bad', twoHealth.bad, false);
  same('five fails with two plays counts', [twoHealth.fails, twoHealth.plays], [5, 2]);

  var eight = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 8; index++) {
    eight.noteFail('f' + index, 404, T0, 'pl');
  }
  eight.noteSuccess('o1', T0, 'pl');
  eight.noteSuccess('o2', T0, 'pl');
  same('eight fails with two plays is bad (<= boundary)',
    eight.playlistHealth('pl', T0).bad, true);

  var recovered = dl.create(makeStorage(), { now: T0 });
  recovered.noteFail('a', 404, T0, 'pl');
  recovered.noteFail('b', 404, T0, 'pl');
  recovered.noteSuccess('a', T0 + 1, 'pl');
  var recHealth = recovered.playlistHealth('pl', T0 + 2);
  same('success removes a failure from the outage counters',
    [recHealth.fails, recHealth.plays], [1, 1]);

  var sticky = dl.create(makeStorage(), { now: T0 });
  sticky.noteFail('a', 404, T0, 'pl');
  sticky.noteSuccess('a', T0 + 1, 'pl');
  sticky.noteFail('a', 404, T0 + 2, 'pl');
  same('a channel that played is not counted as failed again',
    sticky.playlistHealth('pl', T0 + 3).fails, 0);

  var noStatus = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 10; index++) {
    noStatus.noteFail('n' + index, 0, T0, 'pl');
  }
  var nsHealth = noStatus.playlistHealth('pl', T0);
  same('status 0 does not feed the outage counters', nsHealth.fails, 0);
  same('status 0 is not an outage', nsHealth.bad, false);

  var wideHealth = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 5; index++) {
    wideHealth.noteFail('w' + index, 503, T0, 'pl');
  }
  var wh = wideHealth.playlistHealth('pl', T0);
  same('provider-wide 5xx feeds the outage counters', wh.fails, 5);
  same('provider-wide 5xx outage is bad', wh.bad, true);
  same('503 code is named', wh.codes, [{ status: 503, count: 5, name: 'Unavailable' }]);

  var mixedCodes = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 3; index++) {
    mixedCodes.noteFail('a' + index, 404, T0, 'pl');
  }
  mixedCodes.noteFail('b1', 503, T0, 'pl');
  mixedCodes.noteFail('b2', 503, T0, 'pl');
  same('codes are sorted by frequency then status',
    mixedCodes.playlistHealth('pl', T0).codes,
    [{ status: 404, count: 3, name: 'Not Found' },
      { status: 503, count: 2, name: 'Unavailable' }]);

  var healthIso = dl.create(makeStorage(), { now: T0 });
  for (index = 0; index < 5; index++) {
    healthIso.noteFail('f' + index, 404, T0, 'plA');
  }
  same('outage counters are per playlist',
    [healthIso.playlistHealth('plA', T0).fails,
      healthIso.playlistHealth('plB', T0).fails], [5, 0]);
  same('playlist ids are trimmed in health',
    healthIso.playlistHealth('  plA  ', T0).fails, 5);

  var throttleStore = makeStorage();
  var throttle1 = dl.create(throttleStore, { now: T0 });
  for (index = 0; index < 5; index++) {
    throttle1.noteFail('f' + index, 404, T0, 'pl');
  }
  same('first instance warns', throttle1.playlistHealth('pl', T0).warn, true);
  var throttle2 = dl.create(throttleStore, { now: T0 });
  for (index = 0; index < 5; index++) {
    throttle2.noteFail('f' + index, 404, T0, 'pl');
  }
  same('warning throttle survives a restart',
    throttle2.playlistHealth('pl', T0).warn, false);
  same('warning is due after a day across restart',
    throttle2.playlistHealth('pl', T0 + dl.WARN_MS).warn, true);

  /* --- 8. corrupt storage ------------------------------------------------ */
  var brokenStore = makeStorage({ 'orbit.deadlist.v1': '{not json' });
  var broken = dl.create(brokenStore, { now: T0 });
  same('broken JSON -> empty state', broken.isDead('x', T0), false);
  broken.noteFail('x', 404, T0);
  broken.noteFail('x', 404, T0 + 1);
  same('broken JSON recovers in memory', broken.isDead('x', T0 + 2), true);
  same('broken JSON is rewritten as v1',
    payload(brokenStore).v, 1);
  same('rewritten state keeps the new entry',
    payload(brokenStore).playlists[''].x, [2, T0 + 1]);

  var oldStoreV0 = makeStorage({
    'orbit.deadlist.v1': JSON.stringify({
      v: 0,
      playlists: { '': { old: [2, 1] } },
      warned: {}
    })
  });
  var oldV = dl.create(oldStoreV0, { now: 10 });
  same('foreign schema version is ignored', oldV.isDead('old', 10), false);
  oldV.noteFail('fresh', 404, 10);
  same('foreign schema is rewritten as v1',
    [payload(oldStoreV0).v, keysOf(payload(oldStoreV0).playlists[''])],
    [1, ['fresh']]);

  var shapes = [
    null,
    [],
    'text',
    5,
    { v: 1 },
    { v: 1, playlists: 'x' },
    { v: 1, playlists: [] },
    { v: 1, playlists: { '': [] } },
    { v: 1, playlists: { '': { a: 'x' } } },
    { v: 1, playlists: { '': { a: [1] } } },
    { v: 1, playlists: { '': { a: [2, 'x'] } } },
    { v: 1, playlists: { '': { a: [0, 5] } } },
    { v: 1, playlists: { '': { a: [-1, 5] } } },
    { v: 1, playlists: { '': { x: [2, 5] } }, warned: 'x' }
  ];
  var shapesOk = true;
  for (index = 0; index < shapes.length; index++) {
    var shapeStore = makeStorage({
      'orbit.deadlist.v1': JSON.stringify(shapes[index])
    });
    if (dl.create(shapeStore, { now: 6 }).isDead('a', 6)) {
      shapesOk = false;
    }
  }
  truthy('wrong persisted shapes -> empty state', shapesOk);

  var mixedStore = makeStorage({
    'orbit.deadlist.v1': JSON.stringify({
      v: 1,
      playlists: {
        '': {
          good: [2, 100],
          badText: 'x',
          badCount: [2, 'x'],
          badZero: [0, 100],
          badNull: null,
          good2: [2, 101]
        }
      },
      warned: {}
    })
  });
  var mixed = dl.create(mixedStore, { now: 102 });
  same('junk entries are filtered, valid ones survive',
    [mixed.isDead('good', 102), mixed.isDead('badText', 102),
      mixed.isDead('badCount', 102), mixed.isDead('badZero', 102),
      mixed.isDead('badNull', 102), mixed.isDead('good2', 102)],
    [true, false, false, false, false, true]);

  var denied = makeStorage();
  denied.failGet = true;
  var deniedList = dl.create(denied, { now: T0 });
  same('throwing getItem -> empty state', deniedList.isDead('x', T0), false);
  deniedList.noteFail('x', 404, T0);
  deniedList.noteFail('x', 404, T0 + 1);
  same('works in memory when getItem throws', deniedList.isDead('x', T0 + 2), true);

  var quota = makeStorage();
  var quotaList = dl.create(quota, { now: T0 });
  quota.failSet = true;
  var quotaThrew = '';
  var quotaFirst = null;
  try {
    quotaFirst = quotaList.noteFail('q', 404, T0);
  } catch (error) {
    quotaThrew = String(error);
  }
  same('quota: noteFail does not throw', quotaThrew, '');
  same('quota: first fail accepted', quotaFirst, false);
  quotaList.noteFail('q', 404, T0 + 1);
  same('quota: marking works in memory', quotaList.isDead('q', T0 + 2), true);
  same('quota: nothing persisted yet', hasKey(quota, 'orbit.deadlist.v1'), false);
  quota.failSet = false;
  quotaList.noteFail('q', 404, T0 + 2);
  same('quota: a later write persists the recovered state',
    dl.create(quota, { now: T0 }).isDead('q', T0 + 3), true);

  var mem = dl.create(null, { now: T0 });
  mem.noteFail('m', 404, T0);
  mem.noteFail('m', 404, T0 + 1);
  same('null storage: marks work', mem.isDead('m', T0 + 2), true);
  same('null storage: success clears', mem.noteSuccess('m', T0 + 3), true);
  same('null storage: cleared', mem.isDead('m', T0 + 4), false);

  var customStore = makeStorage();
  var custom = dl.create(customStore, { key: 'test.deadlist.v1', now: T0 });
  custom.noteFail('c', 404, T0);
  custom.noteFail('c', 404, T0 + 1);
  same('custom key is used', hasKey(customStore, 'test.deadlist.v1'), true);
  same('default key untouched with a custom key',
    hasKey(customStore, 'orbit.deadlist.v1'), false);
  same('custom key restores',
    dl.create(customStore, { key: 'test.deadlist.v1', now: T0 }).isDead('c', T0 + 2), true);

  /* --- 9. clock injection ------------------------------------------------ */
  var fixed = dl.create(makeStorage(), { now: 5000 });
  fixed.noteFail('n', 404);
  fixed.noteFail('n', 404);
  same('numeric option clock is used', fixed.isDead('n', 5000), true);

  var box = makeClock(10000);
  var fnClock = dl.create(makeStorage(), { now: box.now });
  fnClock.noteFail('f', 404);
  box.t = 11000;
  fnClock.noteFail('f', 404);
  same('function option clock is used', fnClock.isDead('f', 11000), true);
  same('function clock expiry applies', fnClock.isDead('f', 11000 + RECENT), false);

  var override = dl.create(makeStorage(), { now: 1000 });
  override.noteFail('o', 404, 2000);
  override.noteFail('o', 404, 2500);
  same('per-call now overrides the clock', override.isDead('o', 2600), true);
  same('per-call timestamps drive expiry',
    override.isDead('o', 2500 + RECENT), false);

  var invalidNow = dl.create(makeStorage(), { now: 1000 });
  invalidNow.noteFail('b', 404, NaN);
  invalidNow.noteFail('b', 404, Infinity);
  same('invalid per-call now falls back to the option clock',
    invalidNow.isDead('b', 1001), true);

  var throwingClock = dl.create(makeStorage(), {
    now: function () {
      throw new Error('clock down');
    }
  });
  var clockThrew = '';
  try {
    throwingClock.noteFail('t', 404);
  } catch (error) {
    clockThrew = String(error);
  }
  same('throwing clock does not throw', clockThrew, '');

  /* --- 10. onChange ------------------------------------------------------ */
  var events = [];
  var observable = dl.create(makeStorage(), { now: T0 });
  var unsubscribe = observable.onChange(function (key) {
    events.push(key);
  });
  observable.noteFail('e', 404, T0);
  same('no event for a first fail', events, []);
  observable.noteFail('e', 404, T0 + 1);
  same('event when a mark appears', events, ['e']);
  observable.noteFail('e', 404, T0 + 2);
  same('no duplicate event for an existing mark', events, ['e']);
  observable.noteSuccess('e', T0 + 3);
  same('event when a mark clears', events, ['e', 'e']);
  observable.noteFail('wide', 503, T0 + 4);
  same('no event for provider-wide failures', events, ['e', 'e']);
  unsubscribe();
  observable.noteFail('e', 404, T0 + 5);
  observable.noteFail('e', 404, T0 + 6);
  same('unsubscribe stops events', events, ['e', 'e']);

  var throwingListener = dl.create(makeStorage(), { now: T0 });
  throwingListener.onChange(function () {
    throw new Error('listener down');
  });
  var listenerThrew = '';
  try {
    throwingListener.noteFail('l', 404, T0);
    throwingListener.noteFail('l', 404, T0 + 1);
  } catch (error) {
    listenerThrew = String(error);
  }
  same('throwing listener does not break marking', listenerThrew, '');
  same('mark survives a throwing listener',
    throwingListener.isDead('l', T0 + 2), true);

  /* --- 11. persistence and storage traffic ------------------------------- */
  var shared = makeStorage();
  var persist1 = dl.create(shared, { now: T0 });
  persist1.noteFail('s', 404, T0);
  persist1.noteFail('s', 404, T0 + 1);
  var persist2 = dl.create(shared, { now: T0 });
  same('mark survives a restart', persist2.isDead('s', T0 + 2), true);
  persist2.noteSuccess('s', T0 + 3);
  same('clear survives a restart',
    dl.create(shared, { now: T0 }).isDead('s', T0 + 4), false);

  var counted = makeStorage();
  var countedList = dl.create(counted, { now: T0 });
  var reads = counted.getCalls;
  var writes = counted.setCalls;
  same('create reads storage once', reads, 1);
  same('create does not write', writes, 0);
  countedList.isDead('x', T0);
  countedList.playlistHealth('pl', T0);
  same('reads do not write', counted.setCalls, writes);
  countedList.noteSuccess('unknown', T0);
  same('success on an unknown key does not write', counted.setCalls, writes);
  countedList.noteFail('x', 503, T0);
  same('provider-wide failure does not write', counted.setCalls, writes);
  countedList.noteFail('x', 404, T0);
  same('a real failure writes once', counted.setCalls, writes + 1);
  same('the instance does not re-read storage', counted.getCalls, reads);
  countedList.noteSuccess('x', T0 + 1);
  same('success on a known key writes once', counted.setCalls, writes + 2);

  var payloadStore = makeStorage();
  var payloadList = dl.create(payloadStore, { now: T0 });
  payloadList.noteFail('key', 404, T0);
  payloadList.noteFail('key', 404, T0 + 1);
  same('persisted schema shape',
    payload(payloadStore), {
      v: 1,
      playlists: { '': { key: [2, T0 + 1] } },
      warned: {}
    });

  var playlistTrimStore = makeStorage();
  var playlistTrim = dl.create(playlistTrimStore, { now: T0 });
  playlistTrim.noteFail('k', 404, T0, '  pl  ');
  playlistTrim.noteFail('k', 404, T0 + 1, 'pl');
  same('playlist ids are trimmed across calls',
    playlistTrim.isDead('k', T0 + 2, 'pl'), true);
  same('playlist id is stored trimmed',
    hasOwn(payload(playlistTrimStore).playlists, 'pl'), true);

  /* --- 12. ES5 source shape --------------------------------------------- */
  if (typeof source === 'string') {
    check(source.indexOf('=>') < 0, 'ES5: no arrow functions');
    check(!/(^|[^\w$])(let|const)\s+[A-Za-z_$]/.test(source), 'ES5: no let/const');
    check(!/\bclass\s+[A-Za-z_$]/.test(source), 'ES5: no class');
    check(source.indexOf(String.fromCharCode(96)) < 0, 'ES5: no template literals');
    check(!/\bPromise\b/.test(source), 'ES5: no Promise');
    check(!/\bArray\.from\b/.test(source), 'ES5: no Array.from');
    check(!/\bnew\s+(Map|Set)\b/.test(source), 'ES5: no Map/Set');
    check(!/\bfetch\s*\(/.test(source), 'ES5: no fetch');
    check(!/\bObject\.assign\b/.test(source), 'ES5: no Object.assign');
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
 * Sabotage: each mutation is one point edit of the source. If the suite stays
 * green after it, that behaviour is not covered.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'streak threshold raised to three fails',
    search: 'entry[0] >= streakLimit && nowMs - entry[1] < recentMs',
    replace: 'entry[0] > streakLimit && nowMs - entry[1] < recentMs'
  },
  {
    name: 'mark never expires',
    search: 'return !!(entry && entry[0] >= streakLimit && nowMs - entry[1] < recentMs);',
    replace: 'return !!(entry && entry[0] >= streakLimit);'
  },
  {
    name: 'failures after a long gap keep the old streak',
    search: 'if (entry && nowMs - entry[1] < recentMs) {',
    replace: 'if (entry) {'
  },
  {
    name: 'first failure starts at two',
    search: 'entry = [1, nowMs];',
    replace: 'entry = [2, nowMs];'
  },
  {
    name: '429 is not provider-wide',
    search: 'status === 418 || status === 429 || status === 456 ||',
    replace: 'status === 418 || status === 456 ||'
  },
  {
    name: 'HTTP 500 is not provider-wide',
    search: 'status === 458 || status >= 500;',
    replace: 'status === 458 || status > 500;'
  },
  {
    name: 'provider-wide answers build streaks',
    search: 'if (!providerWide(code)) {',
    replace: 'if (true) {'
  },
  {
    name: 'success leaves the mark in place',
    search: '          delete list[normalizedKey];\n          save();',
    replace: '          save();'
  },
  {
    name: 'success does not persist',
    search: '          delete list[normalizedKey];\n          save();',
    replace: '          delete list[normalizedKey];'
  },
  {
    name: 'cap is not enforced on new failures',
    search: '        list[normalizedKey] = entry;\n        trimToCap(list, cap);\n        save();',
    replace: '        list[normalizedKey] = entry;\n        save();'
  },
  {
    name: 'cap evicts the newest entry',
    search: 'return list[left][1] - list[right][1];',
    replace: 'return list[right][1] - list[left][1];'
  },
  {
    name: 'foreign schema version is accepted',
    search: 'if (data.v !== SCHEMA) {',
    replace: 'if (false) {'
  },
  {
    name: 'broken JSON loads a fake mark',
    search: '    try {\n      data = JSON.parse(raw);\n    } catch (error) {\n      return state;\n    }',
    replace: '    try {\n      data = JSON.parse(raw);\n    } catch (error) {\n' +
      '      data = { v: SCHEMA, playlists: { "": { x: [2, 999999999] } }, warned: {} };\n    }'
  },
  {
    name: 'outage threshold becomes six fails',
    search: 'var bad = fails >= minFails && plays * 4 <= fails;',
    replace: 'var bad = fails > minFails && plays * 4 <= fails;'
  },
  {
    name: 'outage ratio boundary is strict',
    search: 'var bad = fails >= minFails && plays * 4 <= fails;',
    replace: 'var bad = fails >= minFails && plays * 4 < fails;'
  },
  {
    name: 'warning is never throttled',
    search: 'var warn = bad && (lastWarn === 0 || nowMs - lastWarn >= warnMs);',
    replace: 'var warn = bad;'
  },
  {
    name: 'never-warned sentinel needs a full day',
    search: 'var warn = bad && (lastWarn === 0 || nowMs - lastWarn >= warnMs);',
    replace: 'var warn = bad && (nowMs - lastWarn >= warnMs);'
  },
  {
    name: 'warning time is not recorded',
    search: '        state.warned[normalizedPlaylist] = nowMs;\n        save();',
    replace: '        save();'
  },
  {
    name: 'peek consumes the warning',
    search: 'if (warn && peek !== true) {',
    replace: 'if (warn) {'
  },
  {
    name: 'status 0 feeds outage counters',
    search: 'if (code && !hasOwn(counters.ok, normalizedKey)) {',
    replace: 'if (!hasOwn(counters.ok, normalizedKey)) {'
  },
  {
    name: 'success is not counted as a play',
    search: '      bumpCounter(counters.ok, counters.okOrder, normalizedKey, 1);\n',
    replace: ''
  },
  {
    name: 'success leaves the outage failure counter',
    search: '        delete counters.fails[normalizedKey];\n        removeFromOrder(counters.failOrder, normalizedKey);',
    replace: '        removeFromOrder(counters.failOrder, normalizedKey);'
  },
  {
    name: 'purge removes recent marks too',
    search: 'if (!isTime(list[channelKey][1]) || nowMs - list[channelKey][1] >= recentMs) {',
    replace: 'if (true) {'
  },
  {
    name: 'purge does not persist',
    search: '      if (removed > 0) {\n        save();\n      }',
    replace: '      if (false) {\n        save();\n      }'
  },
  {
    name: 'channel keys are not trimmed',
    search: '    return value.trim();',
    replace: '    return value;'
  },
  {
    name: 'empty channel keys are accepted',
    search: '      var counters;\n      if (!normalizedKey) {\n        return false;\n      }\n      nowMs = currentTime(nowValue);\n      code = toStatus(status);',
    replace: '      var counters;\n      nowMs = currentTime(nowValue);\n      code = toStatus(status);'
  },
  {
    name: 'noteFail does not save the streak',
    search: '        list[normalizedKey] = entry;\n        trimToCap(list, cap);\n        save();',
    replace: '        list[normalizedKey] = entry;\n        trimToCap(list, cap);'
  },
  {
    name: 'channel streak ignores the playlist',
    search: '        list = state.playlists[normalizedPlaylist];\n        entry = hasOwn(list, normalizedKey) ? list[normalizedKey] : null;',
    replace: '        list = state.playlists[""] || (state.playlists[""] = {});\n        entry = hasOwn(list, normalizedKey) ? list[normalizedKey] : null;'
  },
  {
    name: 'load does not trim to cap',
    search: '        trimToCap(target, cap);\n        if (countKeys(target) > 0) {',
    replace: '        if (countKeys(target) > 0) {'
  },
  {
    name: 'purge ignores the playlist filter',
    search: 'if (only !== null && playlist !== only) {',
    replace: 'if (only !== null && false) {'
  },
  {
    name: 'maps are not prototype-safe',
    search: 'return Object.create ? Object.create(null) : {};',
    replace: 'return {};'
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

/* --- run ------------------------------------------------------------------ */
var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(loadModule(source), source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
