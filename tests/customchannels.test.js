/*
 * tests/customchannels.test.js — проверка js/customchannels.js без зависимостей.
 * Запуск:  node tests/customchannels.test.js ./js/customchannels.js
 * Саботаж: node tests/customchannels.test.js ./js/customchannels.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/customchannels.js';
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
var KEY = 'orbit.customchannels.v1';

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
  return { passed: passed, failed: failed, checks: checks, failures: failures.slice(0) };
}

function loadModule(source) {
  var sandbox = { window: {}, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return sandbox.window.OrbitCustomChannels;
}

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
    failGet: false,
    failSet: false,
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
      delete this.data[name];
    }
  };
}

function storedJson(store, key) {
  var raw = Object.prototype.hasOwnProperty.call(store.data, key) ? store.data[key] : null;
  if (raw === null || raw === '') {
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch (error) {
    return { parseError: String(error) };
  }
}

function repeatChar(ch, count) {
  return new Array(count + 1).join(ch);
}

function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var api = loadModule(source);
  truthy('OrbitCustomChannels.create exists', api && typeof api.create === 'function',
    'typeof = ' + typeof (api && api.create));
  if (!api || typeof api.create !== 'function') {
    return summary();
  }

  var methods = ['list', 'get', 'add', 'edit', 'remove', 'clear', 'count', 'entries', 'entryFor'];
  var index;
  var bare = api.create(makeStorage());
  for (index = 0; index < methods.length; index++) {
    check(typeof bare[methods[index]] === 'function',
      'instance.' + methods[index] + ' exists', 'typeof = ' + typeof bare[methods[index]]);
  }
  same('limits are exposed', api.limits,
    { name: 64, url: 2048, category: 48, icon: 512 });

  /* --- 1. добавление и форма записи -------------------------------------- */
  var store = makeStorage();
  var custom = api.create(store);
  var added = custom.add({ name: 'Мой канал', url: 'https://h/stream.m3u8' });
  same('add: minimal channel is accepted', added.ok, true);
  same('add: first id is custom:1',
    [added.channel.id, added.channel.name, added.channel.url], ['custom:1', 'Мой канал', 'https://h/stream.m3u8']);
  same('add: optional fields default to empty',
    [added.channel.category, added.channel.icon], ['', '']);
  same('add: count grows', custom.count(), 1);
  same('add: get returns the channel', custom.get('custom:1').name, 'Мой канал');

  var full = custom.add({
    name: '  Второй  ',
    url: '  https://h/two.m3u8  ',
    category: '  Свои  ',
    icon: '  📺  '
  });
  same('add: fields are trimmed',
    [full.channel.name, full.channel.url, full.channel.category, full.channel.icon],
    ['Второй', 'https://h/two.m3u8', 'Свои', '📺']);
  same('add: ids are sequential', full.channel.id, 'custom:2');
  same('list: creation order is kept',
    [custom.list()[0].id, custom.list()[1].id], ['custom:1', 'custom:2']);

  /* --- 2. валидация ------------------------------------------------------- */
  function failedAdd(label, input, error) {
    var before = custom.count();
    var result = custom.add(input);
    same(label + ': rejected', [result.ok, result.error], [false, error]);
    same(label + ': nothing added', custom.count(), before);
    return result;
  }

  failedAdd('add: missing name', { url: 'https://h/x.m3u8' }, 'name-required');
  failedAdd('add: blank name', { name: '   ', url: 'https://h/x.m3u8' }, 'name-required');
  failedAdd('add: non-string name', { name: 5, url: 'https://h/x.m3u8' }, 'name-required');
  failedAdd('add: control char in name', { name: 'a' + String.fromCharCode(0) + 'b',
    url: 'https://h/x.m3u8' }, 'name-invalid');
  failedAdd('add: name too long',
    { name: repeatChar('x', 65), url: 'https://h/x.m3u8' }, 'name-too-long');
  failedAdd('add: missing url', { name: 'X' }, 'url-required');
  failedAdd('add: non-string url', { name: 'X', url: 5 }, 'url-required');
  failedAdd('add: ftp url', { name: 'X', url: 'ftp://h/x.m3u8' }, 'url-invalid');
  failedAdd('add: javascript url', { name: 'X', url: 'javascript:alert(1)' }, 'url-invalid');
  failedAdd('add: file url', { name: 'X', url: 'file:///etc/passwd' }, 'url-invalid');
  failedAdd('add: url with a space', { name: 'X', url: 'https://h/a b.m3u8' }, 'url-invalid');
  failedAdd('add: url too long',
    { name: 'X', url: 'https://h/' + repeatChar('a', 2040) }, 'url-too-long');
  failedAdd('add: category too long',
    { name: 'X', url: 'https://h/x.m3u8', category: repeatChar('c', 49) }, 'category-too-long');
  failedAdd('add: control char in category',
    { name: 'X', url: 'https://h/x.m3u8', category: 'a' + String.fromCharCode(7) },
    'category-invalid');
  failedAdd('add: icon too long',
    { name: 'X', url: 'https://h/x.m3u8', icon: repeatChar('i', 513) }, 'icon-too-long');
  failedAdd('add: control char in icon',
    { name: 'X', url: 'https://h/x.m3u8', icon: 'a' + String.fromCharCode(27) },
    'icon-invalid');
  same('add: exact name limit is accepted',
    custom.add({ name: repeatChar('n', 64), url: 'https://h/limit.m3u8' }).ok, true);

  var junkAdd = custom.add(null);
  same('add: junk input is rejected without throwing', junkAdd.error, 'name-required');

  /* --- 3. редактирование -------------------------------------------------- */
  same('edit: name is updated',
    custom.edit('custom:1', { name: 'Новое имя' }).channel.name, 'Новое имя');
  same('edit: other fields are untouched',
    [custom.get('custom:1').url, custom.get('custom:1').category],
    ['https://h/stream.m3u8', '']);
  same('edit: url is updated',
    custom.edit('custom:1', { url: 'https://h/new.m3u8' }).channel.url,
    'https://h/new.m3u8');
  same('edit: category and icon are updated',
    (function () {
      var result = custom.edit('custom:1', { category: 'Кино', icon: '★' });
      return [result.channel.category, result.channel.icon];
    }()), ['Кино', '★']);
  same('edit: clearing category and icon is allowed',
    (function () {
      var result = custom.edit('custom:1', { category: '', icon: '' });
      return [result.channel.category, result.channel.icon];
    }()), ['', '']);
  same('edit: unknown field is ignored',
    custom.edit('custom:1', { nope: 'x' }).channel.name, 'Новое имя');
  var editEmpty = custom.edit('custom:1', { name: '  ' });
  same('edit: empty name is rejected', [editEmpty.ok, editEmpty.error],
    [false, 'name-required']);
  same('edit: rejected name leaves the channel intact',
    custom.get('custom:1').name, 'Новое имя');
  var editBadUrl = custom.edit('custom:1', { url: 'ftp://h/x' });
  same('edit: invalid url is rejected', [editBadUrl.ok, editBadUrl.error],
    [false, 'url-invalid']);
  same('edit: rejected url leaves the channel intact',
    custom.get('custom:1').url, 'https://h/new.m3u8');
  same('edit: unknown id -> not-found',
    [custom.edit('custom:99', { name: 'X' }).ok, custom.edit('custom:99', {}).error],
    [false, 'not-found']);
  same('edit: missing patch -> patch error',
    [custom.edit('custom:1', null).ok, custom.edit('custom:1', null).error], [false, 'patch']);
  same('get: id is trimmed', custom.get('  custom:1  ').id, 'custom:1');
  same('get: unknown id -> null', custom.get('custom:77'), null);

  /* --- 4. удаление, очистка, отсутствие переиспользования id -------------- */
  same('remove: existing id -> true', custom.remove('custom:2'), true);
  same('remove: count drops', custom.count(), 2);
  same('remove: unknown id -> false', custom.remove('custom:2'), false);
  var afterRemove = custom.add({ name: 'Третий', url: 'https://h/three.m3u8' });
  same('remove: id is never reused', afterRemove.channel.id, 'custom:4');
  same('clear: returns the removed count', custom.clear(), 3);
  same('clear: list is empty', custom.list(), []);
  same('clear: ids still move forward',
    custom.add({ name: 'После очистки', url: 'https://h/after.m3u8' }).channel.id, 'custom:5');
  same('clear: nextId survives a reload', (function () {
    var stored = api.create(store);
    return stored.add({ name: 'После перезагрузки', url: 'https://h/reload.m3u8' }).channel.id;
  }()), 'custom:6');

  /* --- 5. копии и виртуальные записи ростера ------------------------------ */
  var copyStore = makeStorage();
  var copyCustom = api.create(copyStore);
  copyCustom.add({ name: 'Копия', url: 'https://h/copy.m3u8', category: 'Свои', icon: '📺' });
  var listCopy = copyCustom.list();
  listCopy[0].name = 'hacked';
  listCopy.push({ id: 'custom:99' });
  same('list: returns copies of channels and the array',
    [copyCustom.list().length, copyCustom.list()[0].name], [1, 'Копия']);
  var getCopy = copyCustom.get('custom:1');
  getCopy.url = 'https://h/hacked.m3u8';
  same('get: returns a copy', copyCustom.get('custom:1').url, 'https://h/copy.m3u8');

  var entries = copyCustom.entries();
  same('entries: one virtual roster entry', entries.length, 1);
  same('entries: full app roster shape', entries[0], {
    id: 'custom:1',
    num: 0,
    name: 'Копия',
    group: 'Свои',
    logo: '📺',
    background: '#171009',
    streams: { '0': 'https://h/copy.m3u8' },
    alt: [],
    mp4: '',
    epg: null
  });
  same('entryFor: matches entries()', copyCustom.entryFor('custom:1'), entries[0]);
  same('entryFor: unknown id -> null', copyCustom.entryFor('custom:9'), null);
  var emptyEntry = custom.entries()[0];
  same('entries: empty category/icon map to empty strings',
    [emptyEntry.group, emptyEntry.logo], ['', '']);
  entries[0].streams['0'] = 'https://h/hacked.m3u8';
  same('entries: returns copies', copyCustom.entries()[0].streams['0'],
    'https://h/copy.m3u8');

  /* --- 6. персистентность ------------------------------------------------- */
  var raw = storedJson(copyStore, KEY);
  same('persistence: schema version', raw.v, 1);
  same('persistence: nextId stored', raw.nextId, 2);
  same('persistence: channel fields', raw.channels,
    [{ id: 'custom:1', name: 'Копия', url: 'https://h/copy.m3u8', category: 'Свои', icon: '📺' }]);

  var reloadStore = makeStorage();
  var first = api.create(reloadStore);
  first.add({ name: 'A', url: 'https://h/a.m3u8' });
  first.add({ name: 'B', url: 'https://h/b.m3u8', category: 'C' });
  var reloaded = api.create(reloadStore);
  same('persistence: channels survive a reload',
    [reloaded.count(), reloaded.list()[0].name, reloaded.list()[1].category],
    [2, 'A', 'C']);
  same('persistence: nextId survives a reload',
    reloaded.add({ name: 'D', url: 'https://h/d.m3u8' }).channel.id, 'custom:3');

  var corruptStore = makeStorage();
  corruptStore.data[KEY] = '{not json';
  var corrupt = api.create(corruptStore);
  same('persistence: corrupt JSON -> empty list', corrupt.count(), 0);
  same('persistence: corrupt JSON -> fresh ids',
    corrupt.add({ name: 'X', url: 'https://h/x.m3u8' }).channel.id, 'custom:1');
  truthy('persistence: corrupt JSON is replaced with a valid schema',
    storedJson(corruptStore, KEY).v === 1);

  var v2Store = makeStorage();
  v2Store.data[KEY] = JSON.stringify({ v: 2, nextId: 5, channels: [
    { id: 'custom:1', name: 'Old', url: 'https://h/old.m3u8' }
  ] });
  var v2 = api.create(v2Store);
  same('persistence: foreign schema version is ignored', v2.count(), 0);
  same('persistence: foreign schema does not leak its nextId',
    v2.add({ name: 'X', url: 'https://h/x.m3u8' }).channel.id, 'custom:1');

  var junkStore = makeStorage();
  junkStore.data[KEY] = JSON.stringify({ v: 1, nextId: 1, channels: [
    null,
    'nope',
    { id: 'x', name: 'Bad id', url: 'https://h/bad.m3u8' },
    { id: 'custom:1', name: '', url: 'https://h/bad.m3u8' },
    { id: 'custom:2', name: 'Bad url', url: 'ftp://h/bad.m3u8' },
    { id: 'custom:3', name: 'Bad category', url: 'https://h/c.m3u8', category: repeatChar('c', 49) },
    { id: 'custom:4', name: 'Good', url: 'https://h/good.m3u8' }
  ] });
  var junk = api.create(junkStore);
  same('persistence: junk records are skipped, good ones kept',
    [junk.count(), junk.list()[0].id], [1, 'custom:4']);

  var dupStore = makeStorage();
  dupStore.data[KEY] = JSON.stringify({ v: 1, nextId: 1, channels: [
    { id: 'custom:1', name: 'First', url: 'https://h/1.m3u8' },
    { id: 'custom:1', name: 'Second', url: 'https://h/2.m3u8' }
  ] });
  var dup = api.create(dupStore);
  same('persistence: duplicate ids keep the first record',
    [dup.count(), dup.get('custom:1').name], [1, 'First']);

  var maxIdStore = makeStorage();
  maxIdStore.data[KEY] = JSON.stringify({ v: 1, nextId: 1, channels: [
    { id: 'custom:5', name: 'Five', url: 'https://h/five.m3u8' }
  ] });
  var maxId = api.create(maxIdStore);
  same('persistence: nextId is recomputed from stored ids',
    maxId.add({ name: 'Six', url: 'https://h/six.m3u8' }).channel.id, 'custom:6');

  var bigNextStore = makeStorage();
  bigNextStore.data[KEY] = JSON.stringify({ v: 1, nextId: 9, channels: [
    { id: 'custom:1', name: 'One', url: 'https://h/one.m3u8' }
  ] });
  var bigNext = api.create(bigNextStore);
  same('persistence: a larger stored nextId wins',
    bigNext.add({ name: 'Nine', url: 'https://h/nine.m3u8' }).channel.id, 'custom:9');

  /* --- 7. лимит и отказы хранилища --------------------------------------- */
  var limited = api.create(makeStorage(), { max: 2 });
  same('limit: first two channels accepted',
    [limited.add({ name: 'A', url: 'https://h/a.m3u8' }).ok,
      limited.add({ name: 'B', url: 'https://h/b.m3u8' }).ok], [true, true]);
  same('limit: third channel is rejected',
    [limited.add({ name: 'C', url: 'https://h/c.m3u8' }).ok,
      limited.add({ name: 'C', url: 'https://h/c.m3u8' }).error], [false, 'limit']);
  same('limit: list stays at the limit', limited.count(), 2);

  var loadLimitStore = makeStorage();
  loadLimitStore.data[KEY] = JSON.stringify({ v: 1, nextId: 4, channels: [
    { id: 'custom:1', name: 'A', url: 'https://h/a.m3u8' },
    { id: 'custom:2', name: 'B', url: 'https://h/b.m3u8' },
    { id: 'custom:3', name: 'C', url: 'https://h/c.m3u8' }
  ] });
  same('limit: loading respects the max option',
    api.create(loadLimitStore, { max: 2 }).count(), 2);

  var deniedStore = makeStorage();
  deniedStore.failGet = true;
  deniedStore.failSet = true;
  var denied = api.create(deniedStore);
  var deniedAdd = denied.add({ name: 'X', url: 'https://h/x.m3u8' });
  same('storage failures: add still works in memory',
    [deniedAdd.ok, denied.count()], [true, 1]);
  same('storage failures: edit still works in memory',
    denied.edit('custom:1', { name: 'Y' }).channel.name, 'Y');
  same('storage failures: remove still works in memory', denied.remove('custom:1'), true);

  return summary();
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждая мутация — одна точечная правка исходника.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'any URL scheme is accepted',
    search: '    if (!URL_PATTERN.test(url) || hasControl(url)) {\n      return { ok: false, error: \'url-invalid\' };\n    }',
    replace: '    if (false) {\n      return { ok: false, error: \'url-invalid\' };\n    }'
  },
  {
    name: 'an empty name is accepted',
    search: '    if (!name) {\n      return { ok: false, error: \'name-required\' };\n    }',
    replace: '    if (false) {\n      return { ok: false, error: \'name-required\' };\n    }'
  },
  {
    name: 'the name length cap is off by one',
    search: '    if (name.length > MAX_NAME) {',
    replace: '    if (name.length > MAX_NAME + 1) {'
  },
  {
    name: 'user input is not trimmed',
    search: "    return typeof value === 'string' ? value.trim() : '';",
    replace: "    return typeof value === 'string' ? value : '';"
  },
  {
    name: 'ids are reused after a removal',
    search: '      nextId = nextId + 1;',
    replace: '      nextId = nextId;'
  },
  {
    name: 'remove() leaves the channel in place',
    search: '      channels.splice(index, 1);',
    replace: '      index = index;'
  },
  {
    name: 'the persisted payload is emptied',
    search: '      storage.setItem(key, value);',
    replace: "      storage.setItem(key, '');"
  },
  {
    name: 'the persisted schema version is wrong',
    search: '        v: SCHEMA,',
    replace: '        v: 0,'
  },
  {
    name: 'a foreign schema version is accepted',
    search: "    if (!data || typeof data !== 'object' || data.v !== SCHEMA) {",
    replace: "    if (!data || typeof data !== 'object') {"
  },
  {
    name: 'virtual entries put the URL under the wrong stream key',
    search: "        streams: { '0': channel.url },",
    replace: '        streams: { url: channel.url },'
  },
  {
    name: 'list() leaks internal channel objects',
    search: '        out.push(copy(channels[index]));',
    replace: '        out.push(channels[index]);'
  },
  {
    name: 'edit() accepts an empty name',
    search: '        name = validateName(patch.name);\n        if (!name.ok) {\n          return name;\n        }\n        next.name = name.value;',
    replace: '        next.name = clean(patch.name);'
  },
  {
    name: 'nextId is not recomputed from stored ids',
    search: '      nextId: Math.max(toPositiveInt(data.nextId, 1), maxId + 1)',
    replace: '      nextId: toPositiveInt(data.nextId, 1)'
  },
  {
    name: 'duplicate stored ids are not collapsed',
    search: '      if (typeof id !== \'string\' || !ID_PATTERN.test(id) || seen[id]) {',
    replace: '      if (typeof id !== \'string\' || !ID_PATTERN.test(id)) {'
  },
  {
    name: 'the channel limit is ignored',
    search: '      if (channels.length >= max) {',
    replace: '      if (false) {'
  },
  {
    name: 'clear() keeps the channels',
    search: '      channels = [];',
    replace: '      channels = channels;'
  },
  {
    name: 'stored records with an invalid URL are loaded',
    search: '      url = validateUrl(record.url);\n      if (!url.ok) {\n        continue;\n      }',
    replace: '      url = { ok: true, value: record.url };'
  },
  {
    name: 'the icon length cap is ignored',
    search: '    if (icon.length > MAX_ICON) {',
    replace: '    if (false) {'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.checks + ' checks');
  var index;
  if (base.failed !== 0) {
    ok = false;
    for (index = 0; index < base.failures.length; index++) {
      console.log('  ' + base.failures[index]);
    }
  }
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

var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(source);
  console.log('checks: ' + result.checks + ', passed: ' + result.passed +
    ', failed: ' + result.failed);
  var failureIndex;
  for (failureIndex = 0; failureIndex < result.failures.length; failureIndex++) {
    console.log('FAIL ' + result.failures[failureIndex]);
  }
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
