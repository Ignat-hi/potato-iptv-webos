/*
 * tests/favorites.test.js — проверка js/favorites.js без зависимостей.
 * Запуск:  node tests/favorites.test.js ./js/favorites.js
 * Саботаж: node tests/favorites.test.js ./js/favorites.js --self-test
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
var MODULE_PATH = './js/favorites.js';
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
  return sandbox.window.OrbitFavorites;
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

/* ---------------------------------------------------------------------------
 * Набор проверок. Возвращает счётчики; печать — только в обычном режиме.
 * ------------------------------------------------------------------------ */
function runSuite(fav) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  truthy('OrbitFavorites.create exists', fav && typeof fav.create === 'function',
    'typeof = ' + typeof (fav && fav.create));
  if (!fav || typeof fav.create !== 'function') {
    return summary();
  }

  var methods = ['list', 'has', 'count', 'add', 'remove', 'toggle', 'clear', 'prune'];
  var index;
  var instance = fav.create(makeStorage());
  for (index = 0; index < methods.length; index++) {
    check(typeof instance[methods[index]] === 'function',
      'instance.' + methods[index] + ' exists',
      'typeof = ' + typeof instance[methods[index]]);
  }

  /* --- 1. пустой список и мусорные id ----------------------------------- */
  var storage = makeStorage();
  var f = fav.create(storage);
  same('empty: list -> []', f.list(), []);
  same('empty: count -> 0', f.count(), 0);
  same('empty: has unknown -> false', f.has('ntv'), false);
  same('empty: has junk -> false', [f.has(''), f.has(null), f.has(5)], [false, false, false]);

  var junkIds = [null, undefined, '', '   ', '\n\t', 5, 0, true, {}, [], ['ntv']];
  var junkResults = [];
  var junkThrew = '';
  try {
    for (index = 0; index < junkIds.length; index++) {
      junkResults.push(f.add(junkIds[index]));
    }
  } catch (error) {
    junkThrew = String(error);
  }
  same('add junk never throws', junkThrew, '');
  same('add junk -> false',
    junkResults, [false, false, false, false, false, false, false, false, false, false, false]);
  same('add junk leaves list empty', f.list(), []);

  /* --- 2. добавление, порядок, дубликаты -------------------------------- */
  same('add ntv -> true', f.add('ntv'), true);
  same('has ntv after add', f.has('ntv'), true);
  same('count after first add', f.count(), 1);
  same('duplicate add -> true', f.add('ntv'), true);
  same('duplicate add keeps one entry', f.list(), ['ntv']);
  same('add trims id', [f.add('  fx\t'), f.has('fx'), f.list()],
    [true, true, ['ntv', 'fx']]);
  var trimStore = makeStorage();
  var trimF = fav.create(trimStore);
  var exoticId = String.fromCharCode(0x0B, 0x0C, 0xA0, 0x2028, 0x2029) + 'ntv' + String.fromCharCode(0x3000, 0x09);
  same('add trims every ES5 whitespace character',
    [trimF.add(exoticId), trimF.list(), trimF.has(exoticId)],
    [true, ['ntv'], true]);
  same('persisted id is trimmed',
    JSON.parse(trimStore.data['orbit.favorites.v1']).ids, ['ntv']);
  same('has trims id', f.has('  ntv\t'), true);
  same('insertion order kept', [f.add('b'), f.add('a'), f.list()],
    [true, true, ['ntv', 'fx', 'b', 'a']]);
  same('count matches list length', f.count(), 4);
  same('list returns a copy', (function () {
    var copy = f.list();
    copy.push('evil');
    copy[0] = 'changed';
    return f.list();
  }()), ['ntv', 'fx', 'b', 'a']);

  /* --- 3. remove --------------------------------------------------------- */
  same('remove trims id', f.remove('  fx\t'), true);
  same('remove drops id, order kept', f.list(), ['ntv', 'b', 'a']);
  same('remove absent -> false', f.remove('fx'), false);
  same('remove junk -> false', [f.remove(null), f.remove(5), f.remove('')],
    [false, false, false]);
  same('remove junk leaves list', f.list(), ['ntv', 'b', 'a']);

  /* --- 4. toggle --------------------------------------------------------- */
  same('toggle absent -> true', f.toggle('newch'), true);
  same('toggle appends to the end', f.list(), ['ntv', 'b', 'a', 'newch']);
  same('toggle present -> false', f.toggle('newch'), false);
  same('toggle removes the id', f.list(), ['ntv', 'b', 'a']);
  same('toggle trims id', f.toggle('  z  '), true);
  same('toggle trimmed id stored', f.list(), ['ntv', 'b', 'a', 'z']);
  same('toggle junk -> false', [f.toggle(''), f.toggle(null), f.toggle(7)],
    [false, false, false]);
  same('toggle junk leaves list', f.list(), ['ntv', 'b', 'a', 'z']);
  var toggleStore = makeStorage();
  var tg = fav.create(toggleStore);
  same('toggle add persists', [tg.toggle('a'), fav.create(toggleStore).list()],
    [true, ['a']]);
  same('toggle remove persists', [tg.toggle('  a  '), fav.create(toggleStore).list()],
    [false, []]);

  /* --- 5. prune ---------------------------------------------------------- */
  var pf = fav.create(makeStorage());
  pf.add('a');
  pf.add('b');
  pf.add('c');
  pf.add('d');
  same('prune array removes unknown ids', pf.prune(['b', 'd']), ['a', 'c']);
  same('prune array keeps valid ids', pf.list(), ['b', 'd']);
  same('prune nothing -> []', pf.prune(['b', 'd']), []);
  same('prune nothing leaves list', pf.list(), ['b', 'd']);
  same('prune map removes unknown ids', [pf.prune({ b: true }), pf.list()],
    [['d'], ['b']]);
  same('prune empty map removes everything', [pf.prune({}), pf.list(), pf.count()],
    [['b'], [], 0]);
  pf.add('x');
  same('prune junk -> []', [pf.prune(null), pf.prune('x'), pf.prune(5), pf.prune(undefined)],
    [[], [], [], []]);
  same('prune junk leaves list', pf.list(), ['x']);
  pf.add('y');
  same('prune skips junk entries in array', [pf.prune(['x', null, 5, '  ']), pf.list()],
    [['y'], ['x']]);

  var pm = fav.create(makeStorage());
  pm.add('ntv');
  pm.add('fx');
  same('prune map keys are trimmed', [pm.prune({ ' ntv ': true }), pm.list()],
    [['fx'], ['ntv']]);
  same('prune skips empty map keys', [pm.prune({ '  ': true, '': true }), pm.list()],
    [['ntv'], []]);

  var pw = fav.create(makeStorage());
  pw.add('b');
  pw.add('d');
  same('prune array ids are trimmed', [pw.prune([' b ']), pw.list()],
    [['d'], ['b']]);

  var persistPruneStore = makeStorage();
  var pp = fav.create(persistPruneStore);
  pp.add('old');
  pp.add('keep');
  same('prune persists its removals',
    [pp.prune(['keep']), fav.create(persistPruneStore).list()],
    [['old'], ['keep']]);

  var quietStore = makeStorage();
  var qq = fav.create(quietStore);
  qq.add('a');
  var quietWrites = quietStore.setCalls;
  qq.prune(['a']);
  same('prune without removals does not write', quietStore.setCalls, quietWrites);

  /* --- 6. лимит ---------------------------------------------------------- */
  var limited = fav.create(makeStorage(), { limit: 3 });
  limited.add('a');
  limited.add('b');
  limited.add('c');
  limited.add('d');
  same('limit evicts the oldest id', limited.list(), ['b', 'c', 'd']);
  same('limit count', limited.count(), 3);
  same('limit: evicted id is gone', limited.has('a'), false);
  limited.add('c');
  same('duplicate add at limit does not evict', limited.list(), ['b', 'c', 'd']);

  var single = fav.create(makeStorage(), { limit: 1 });
  single.add('a');
  single.add('b');
  same('limit 1 keeps the newest id', single.list(), ['b']);

  var stringLimit = fav.create(makeStorage(), { limit: '2' });
  stringLimit.add('a');
  stringLimit.add('b');
  stringLimit.add('c');
  same('non-number limit falls back to 500', stringLimit.list(), ['a', 'b', 'c']);

  var zeroLimit = fav.create(makeStorage(), { limit: 0 });
  zeroLimit.add('a');
  zeroLimit.add('b');
  zeroLimit.add('c');
  same('limit 0 falls back to 500', zeroLimit.list(), ['a', 'b', 'c']);

  var negativeLimit = fav.create(makeStorage(), { limit: -3 });
  negativeLimit.add('a');
  negativeLimit.add('b');
  same('negative limit falls back to 500', negativeLimit.list(), ['a', 'b']);

  var infiniteLimit = fav.create(makeStorage(), { limit: Infinity });
  for (index = 0; index < 502; index++) {
    infiniteLimit.add('n' + index);
  }
  same('non-finite limit falls back to 500',
    [infiniteLimit.count(), infiniteLimit.has('n0'), infiniteLimit.has('n1'),
      infiniteLimit.has('n2'), infiniteLimit.has('n501')],
    [500, false, false, true, true]);

  var evictStore = makeStorage();
  var evict = fav.create(evictStore, { limit: 2 });
  evict.add('a');
  evict.add('b');
  evict.add('c');
  same('add persists the post-eviction list',
    JSON.parse(evictStore.data['orbit.favorites.v1']).ids, ['b', 'c']);
  same('eviction is visible to a default instance', fav.create(evictStore).list(),
    ['b', 'c']);

  /* --- 7. сохранение и восстановление ----------------------------------- */
  var shared = makeStorage();
  var p1 = fav.create(shared);
  p1.add('ntv');
  p1.add('fx');
  var p2 = fav.create(shared);
  same('restore: list', p2.list(), ['ntv', 'fx']);
  same('restore: has', [p2.has('ntv'), p2.has('zzz')], [true, false]);
  var persisted = JSON.parse(shared.data['orbit.favorites.v1']);
  same('persist schema version', persisted.v, 1);
  same('persist ids', persisted.ids, ['ntv', 'fx']);
  p2.remove('ntv');
  same('remove persists', fav.create(shared).list(), ['fx']);
  var p3 = fav.create(shared);
  same('clear returns removed count', p3.clear(), 1);
  same('clear empties list', p3.list(), []);
  same('clear removes storage key', hasKey(shared, 'orbit.favorites.v1'), false);
  same('clear visible to a new instance', fav.create(shared).list(), []);

  var custom = makeStorage();
  var cf = fav.create(custom, { key: 'test.favorites' });
  cf.add('a');
  same('custom key is used', hasKey(custom, 'test.favorites'), true);
  same('default key untouched with custom key',
    hasKey(custom, 'orbit.favorites.v1'), false);
  same('custom key restores', fav.create(custom, { key: 'test.favorites' }).list(), ['a']);

  /* --- 7b. сколько раз инстанс трогает storage -------------------------- */
  var counted = makeStorage();
  var cf2 = fav.create(counted);
  cf2.add('a');
  var writesAfterAdd = counted.setCalls;
  same('add writes storage exactly once', writesAfterAdd, 1);
  same('has/count/list do not write', (function () {
    cf2.has('a');
    cf2.count();
    cf2.list();
    return counted.setCalls;
  }()), writesAfterAdd);
  cf2.add('a');
  same('duplicate add does not write', counted.setCalls, writesAfterAdd);
  cf2.remove('absent');
  same('remove of an absent id does not write', counted.setCalls, writesAfterAdd);
  cf2.remove('a');
  same('remove writes storage exactly once', counted.setCalls, writesAfterAdd + 1);
  same('instance does not re-read storage', counted.getCalls, 1);

  /* --- 8. битые и чужие данные ------------------------------------------ */
  var broken = makeStorage({ 'orbit.favorites.v1': '{not json' });
  same('broken JSON -> empty list', fav.create(broken).list(), []);
  var brokenF = fav.create(broken);
  brokenF.add('ok');
  same('broken JSON overwritten on add',
    JSON.parse(broken.data['orbit.favorites.v1']).ids, ['ok']);

  var oldV = makeStorage({
    'orbit.favorites.v1': JSON.stringify({ v: 0, ids: ['old'] })
  });
  same('old schema version -> empty list', fav.create(oldV).list(), []);
  var oldF = fav.create(oldV);
  oldF.add('new');
  same('old schema rewritten as v1',
    JSON.parse(oldV.data['orbit.favorites.v1']), { v: 1, ids: ['new'] });

  var shapes = [
    { v: 1, ids: 'ntv' },
    { v: 1 },
    { v: 1, ids: { a: true } },
    { ids: ['a'] },
    ['a'],
    'text',
    5,
    null
  ];
  var shapesOk = true;
  for (index = 0; index < shapes.length; index++) {
    var shapeStorage = makeStorage({
      'orbit.favorites.v1': JSON.stringify(shapes[index])
    });
    if (fav.create(shapeStorage).list().length !== 0) {
      shapesOk = false;
    }
  }
  truthy('wrong persisted shapes -> empty list', shapesOk);

  var noisy = makeStorage({
    'orbit.favorites.v1': JSON.stringify({
      v: 1,
      ids: ['ok', null, '', '  ', 5, {}, [], 'ok', 'ok2']
    })
  });
  same('load filters junk and duplicates', fav.create(noisy).list(), ['ok', 'ok2']);

  var big = makeStorage({
    'orbit.favorites.v1': JSON.stringify({ v: 1, ids: ['a', 'b', 'c', 'd'] })
  });
  same('restore over limit keeps the newest ids',
    fav.create(big, { limit: 2 }).list(), ['c', 'd']);
  var bigDup = makeStorage({
    'orbit.favorites.v1': JSON.stringify({ v: 1, ids: ['a', 'b', 'a', 'c', 'd'] })
  });
  same('restore dedups before applying the limit',
    fav.create(bigDup, { limit: 3 }).list(), ['b', 'c', 'd']);

  /* --- 9. отказы storage ------------------------------------------------ */
  var denied = makeStorage();
  denied.failGet = true;
  var df = fav.create(denied);
  same('throwing getItem -> empty list', df.list(), []);
  same('add works when getItem throws', [df.add('a'), df.has('a')], [true, true]);

  var quota = makeStorage();
  var qf = fav.create(quota);
  quota.failSet = true;
  var quotaThrew = '';
  var quotaResult = null;
  try {
    quotaResult = qf.add('q');
  } catch (error) {
    quotaThrew = String(error);
  }
  same('quota: add does not throw', quotaThrew, '');
  same('quota: in-memory add accepted', [quotaResult, qf.list(), qf.has('q')],
    [true, ['q'], true]);
  same('quota: nothing persisted', hasKey(quota, 'orbit.favorites.v1'), false);
  quota.failSet = false;
  qf.add('r');
  same('quota: later write persists both', fav.create(quota).list(), ['q', 'r']);

  var noRemove = makeStorage();
  var nf = fav.create(noRemove);
  nf.add('a');
  nf.add('b');
  noRemove.failRemove = true;
  var clearThrew = '';
  var clearCount = -1;
  try {
    clearCount = nf.clear();
  } catch (error) {
    clearThrew = String(error);
  }
  same('clear does not throw when removeItem throws', clearThrew, '');
  same('clear count when removeItem throws', clearCount, 2);
  same('clear empties memory when removeItem throws', nf.list(), []);
  same('clear persists an empty list as fallback',
    fav.create(noRemove).list(), []);

  var bare = {
    data: {},
    getItem: function (name) {
      return Object.prototype.hasOwnProperty.call(this.data, name) ? this.data[name] : null;
    },
    setItem: function (name, value) {
      this.data[name] = String(value);
    }
  };
  var bf = fav.create(bare);
  bf.add('a');
  bf.clear();
  same('clear without removeItem blanks the key', bare.data['orbit.favorites.v1'], '');
  same('blanked key reloads as empty', fav.create(bare).list(), []);

  var mem = fav.create(null);
  same('null storage: operations still work',
    [mem.add('a'), mem.toggle('b'), mem.list()], [true, true, ['a', 'b']]);
  same('null storage: remove and clear',
    [mem.remove('a'), mem.clear()], [true, 1]);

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
    name: 'list returns the internal array',
    search: '      return ids.slice(0);',
    replace: '      return ids;'
  },
  {
    name: 'load keeps duplicate ids',
    search: '      if (id && indexOfId(out, id) < 0) {',
    replace: '      if (id) {'
  },
  {
    name: 'restore over limit keeps the oldest ids',
    search: '        out.shift();',
    replace: '        out.pop();'
  },
  {
    name: 'add does not enforce the limit',
    search: '      while (ids.length > limit) {',
    replace: '      while (false) {'
  },
  {
    name: 'toggle reports true after removing',
    search: '        remove(normalized);\n        return false;',
    replace: '        remove(normalized);\n        return true;'
  },
  {
    name: 'duplicate add pushes a second copy',
    search: '      if (indexOfId(ids, normalized) >= 0) {\n' +
      '        return true;\n' +
      '      }\n' +
      '      ids.push(normalized);',
    replace: '      if (indexOfId(ids, normalized) >= 0) {\n' +
      '        ids.push(normalized);\n' +
      '        return true;\n' +
      '      }\n' +
      '      ids.push(normalized);'
  },
  {
    name: 'clear leaves ids in memory',
    search: '      ids = [];\n      save();',
    replace: '      save();'
  },
  {
    name: 'old schema version is accepted',
    search: '    if (data.v !== SCHEMA) {',
    replace: '    if (false) {'
  },
  {
    name: 'prune keeps invalid ids',
    search: '        if (hasOwn(lookup, ids[index])) {',
    replace: '        if (true) {'
  },
  {
    name: 'broken JSON falls back to a fake id',
    search: '    } catch (error) {\n      return [];\n    }',
    replace: '    } catch (error) {\n      return [\'broken\'];\n    }'
  },
  {
    name: 'toId does not trim whitespace',
    search: '    return value.trim();',
    replace: '    return value;'
  },
  {
    name: 'has does not normalize the id',
    search: '    function has(id) {\n      var normalized = toId(id);',
    replace: '    function has(id) {\n      var normalized = id;'
  },
  {
    name: 'remove does not normalize the id',
    search: '    function remove(id) {\n      var normalized = toId(id);',
    replace: '    function remove(id) {\n      var normalized = id;'
  },
  {
    name: 'remove does not persist',
    search: '      ids.splice(index, 1);\n      save();\n      return true;',
    replace: '      ids.splice(index, 1);\n      return true;'
  },
  {
    name: 'toggle adds without saving',
    search: '      add(normalized);\n      return true;',
    replace: '      ids.push(normalized);\n      return true;'
  },
  {
    name: 'prune map keys are not normalized',
    search: '        for (id in validIds) {\n' +
      '          if (hasOwn(validIds, id)) {\n' +
      '            normalized = toId(id);\n' +
      '            if (normalized) {\n' +
      '              lookup[normalized] = true;\n' +
      '            }\n' +
      '          }\n' +
      '        }',
    replace: '        for (id in validIds) {\n' +
      '          if (hasOwn(validIds, id)) {\n' +
      '            lookup[id] = true;\n' +
      '          }\n' +
      '        }'
  },
  {
    name: 'prune array ids are not normalized',
    search: '          id = toId(validIds[index]);',
    replace: '          id = validIds[index];'
  },
  {
    name: 'prune does not persist removals',
    search: '      if (removed.length) {\n' +
      '        ids = kept;\n' +
      '        save();\n' +
      '      }',
    replace: '      if (removed.length) {\n' +
      '        ids = kept;\n' +
      '      }'
  },
  {
    name: 'prune writes even without removals',
    search: '      if (removed.length) {\n        ids = kept;\n        save();',
    replace: '      if (true) {\n        ids = kept;\n        save();'
  },
  {
    name: 'add saves before evicting the oldest id',
    search: '      ids.push(normalized);\n' +
      '      while (ids.length > limit) {\n' +
      '        ids.shift();\n' +
      '      }\n' +
      '      save();',
    replace: '      ids.push(normalized);\n' +
      '      save();\n' +
      '      while (ids.length > limit) {\n' +
      '        ids.shift();\n' +
      '      }'
  },
  {
    name: 'create accepts a zero limit',
    search: '    var limit = (typeof opts.limit === \'number\' && isFinite(opts.limit) && opts.limit >= 1)',
    replace: '    var limit = (typeof opts.limit === \'number\' && isFinite(opts.limit) && opts.limit >= 0)'
  },
  {
    name: 'create accepts a non-finite limit',
    search: '    var limit = (typeof opts.limit === \'number\' && isFinite(opts.limit) && opts.limit >= 1)',
    replace: '    var limit = (typeof opts.limit === \'number\' && opts.limit >= 1)'
  },
  {
    name: 'create rejects the limit of 1',
    search: 'opts.limit >= 1)',
    replace: 'opts.limit > 1)'
  },
  {
    name: 'duplicate add rewrites storage',
    search: '      if (indexOfId(ids, normalized) >= 0) {\n' +
      '        return true;\n' +
      '      }\n' +
      '      ids.push(normalized);',
    replace: '      if (indexOfId(ids, normalized) >= 0) {\n' +
      '        save();\n' +
      '        return true;\n' +
      '      }\n' +
      '      ids.push(normalized);'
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
