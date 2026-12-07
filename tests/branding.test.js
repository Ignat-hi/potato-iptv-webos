/*
 * tests/branding.test.js — проверка js/branding.js без зависимостей.
 * Запуск:  node tests/branding.test.js ./js/branding.js ./js/names.js
 * Саботаж: node tests/branding.test.js ./js/branding.js ./js/names.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 *
 * Каждая проверка печатает PASS/FAIL, код выхода 1 при любом FAIL.
 * Второй путь необязателен: без js/names.js проверяется работа без cleaner.
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/branding.js';
var NAMES_PATH = './js/names.js';
var paths = [];
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    paths.push(ARGS[argIndex]);
  }
}
if (paths.length > 0) { MODULE_PATH = paths[0]; }
if (paths.length > 1) { NAMES_PATH = paths[1]; }
MODULE_PATH = path.resolve(MODULE_PATH);
NAMES_PATH = path.resolve(NAMES_PATH);
var REPO_ROOT = path.dirname(path.dirname(MODULE_PATH));

var BRANDING_SOURCE = fs.readFileSync(MODULE_PATH, 'utf8');
var NAMES_SOURCE = null;
try {
  NAMES_SOURCE = fs.readFileSync(NAMES_PATH, 'utf8');
} catch (error) {
  NAMES_SOURCE = null;
}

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

function repeat(text, count) {
  var out = '';
  var index;
  for (index = 0; index < count; index++) { out = out + text; }
  return out;
}

function loadModules(brandingSource, namesSource, localStorage) {
  var sandbox = { window: {}, console: console };
  var api;
  if (localStorage) { sandbox.window.localStorage = localStorage; }
  if (namesSource) {
    vm.runInNewContext(namesSource, sandbox, { filename: NAMES_PATH });
  }
  vm.runInNewContext(brandingSource, sandbox, { filename: MODULE_PATH });
  api = sandbox.window.OrbitBranding;
  return api;
}

function pngHeader(file) {
  var buffer = fs.readFileSync(file);
  if (buffer.length < 26 || buffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
    return null;
  }
  return {
    width: buffer.readUInt32BE(16),
    height: buffer.readUInt32BE(20),
    depth: buffer[24],
    colorType: buffer[25]
  };
}

/* ---------------------------------------------------------------------------
 * Фейковый localStorage: тот же контракт (getItem/setItem/removeItem),
 * счётчики вызовов и управляемые отказы (квота, запрет доступа).
 * ------------------------------------------------------------------------ */
function makeStorage(initial) {
  var data = Object.create(null);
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
      if (this.failGet) { throw new Error('getItem denied'); }
      return Object.prototype.hasOwnProperty.call(this.data, name) ? this.data[name] : null;
    },
    setItem: function (name, value) {
      this.setCalls = this.setCalls + 1;
      if (this.failSet) { throw new Error('QuotaExceededError'); }
      this.data[name] = String(value);
    },
    removeItem: function (name) {
      this.removeCalls = this.removeCalls + 1;
      if (this.failRemove) { throw new Error('removeItem denied'); }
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
function runSuite(branding, options) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var withNames = !!options.withNames;
  var NTV = { id: 'ntv', name: 'НТВ', logo: 'assets/logos/ntv.png' };
  var DEMO = { id: 'demo1', name: 'DEMO BBB', logo: '' };
  var PNG = { kind: 'png', src: 'assets/branding/news.png' };
  var EMOJI = { kind: 'emoji', char: '📺' };
  var index;
  var groupIndex;
  var itemIndex;

  truthy('OrbitBranding object exists', branding && typeof branding.create === 'function',
    'typeof = ' + typeof (branding && branding.create));
  if (!branding || typeof branding.create !== 'function') {
    return summary();
  }

  same('version', branding.version, '1.0.0');
  same('schema', branding.schema, 1);
  same('defaultKey', branding.defaultKey, 'orbit.branding.v1');
  var helpers = ['normalizeName', 'initialFor', 'isCustomIconPath', 'isBundledPath', 'isEmojiChar'];
  for (index = 0; index < helpers.length; index++) {
    check(typeof branding[helpers[index]] === 'function',
      'helper.' + helpers[index] + ' exists', 'typeof = ' + typeof branding[helpers[index]]);
  }
  truthy('emojiGroups is a non-empty array',
    Object.prototype.toString.call(branding.emojiGroups) === '[object Array]' &&
    branding.emojiGroups.length >= 8);

  var instance = branding.create(makeStorage());
  var methods = ['resolve', 'get', 'has', 'count', 'entries', 'setName', 'setIcon',
    'clearName', 'clearIcon', 'clear', 'reset', 'prune'];
  for (index = 0; index < methods.length; index++) {
    check(typeof instance[methods[index]] === 'function',
      'instance.' + methods[index] + ' exists', 'typeof = ' + typeof instance[methods[index]]);
  }

  /* --- 1. bundled PNG manifest vs assets/branding ----------------------- */
  var pack = branding.iconPack;
  truthy('iconPack is the 11-file manifest',
    Object.prototype.toString.call(pack) === '[object Array]' && pack.length === 11);
  var packIds = Object.create(null);
  var packSrcs = Object.create(null);
  var packDup = [];
  var packLabelsOk = true;
  var packPathsOk = true;
  var packHeadersOk = true;
  var packMissing = [];
  var manifestNames = [];
  for (index = 0; index < pack.length; index++) {
    var packEntry = pack[index];
    if (packIds[packEntry.id]) { packDup.push(packEntry.id); }
    packIds[packEntry.id] = true;
    if (packSrcs[packEntry.src]) { packDup.push(packEntry.src); }
    packSrcs[packEntry.src] = true;
    if (typeof packEntry.label !== 'string' || packEntry.label.length === 0) {
      packLabelsOk = false;
    }
    if (!branding.isCustomIconPath(packEntry.src) ||
        packEntry.src.indexOf('assets/branding/') !== 0) {
      packPathsOk = false;
    }
    manifestNames.push(packEntry.src.slice('assets/branding/'.length));
    var pngPath = path.join(REPO_ROOT, packEntry.src);
    if (!fs.existsSync(pngPath)) {
      packMissing.push(packEntry.src);
      continue;
    }
    var header = pngHeader(pngPath);
    if (!header || header.width !== 128 || header.height !== 128 ||
        header.depth !== 8 || header.colorType !== 6) {
      packHeadersOk = false;
    }
  }
  same('iconPack ids and paths are unique', packDup, []);
  truthy('iconPack labels are non-empty', packLabelsOk);
  truthy('iconPack paths are valid assets/branding PNGs', packPathsOk);
  same('iconPack files exist', packMissing, []);
  truthy('every iconPack file is a 128x128 RGBA PNG', packHeadersOk);
  var onDisk = [];
  var diskDir = path.join(REPO_ROOT, 'assets', 'branding');
  if (fs.existsSync(diskDir)) {
    var diskEntries = fs.readdirSync(diskDir);
    for (index = 0; index < diskEntries.length; index++) {
      if (/\.png$/i.test(diskEntries[index])) { onDisk.push(diskEntries[index]); }
    }
  }
  onDisk.sort();
  manifestNames.sort();
  same('iconPack matches the PNG files on disk', onDisk, manifestNames);

  /* --- 2. emoji palette: broadcast quick-picks, unique, usable ----------- */
  var groups = branding.emojiGroups;
  var required = ['tv', 'news', 'film', 'sport', 'music', 'kids', 'docs', 'other'];
  var groupIds = Object.create(null);
  var seenChars = Object.create(null);
  var duplicates = [];
  var paletteChars = [];
  for (groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    var group = groups[groupIndex];
    truthy('emoji group ' + groupIndex + ' has id/label',
      typeof group.id === 'string' && group.id.length > 0 &&
      typeof group.label === 'string' && group.label.length > 0);
    check(group.items.length >= 4, 'emoji group ' + group.id + ' has >= 4 items',
      'got ' + group.items.length);
    groupIds[group.id] = true;
    for (itemIndex = 0; itemIndex < group.items.length; itemIndex++) {
      var item = group.items[itemIndex];
      truthy('emoji item ' + group.id + '/' + itemIndex + ' has char/label',
        typeof item.char === 'string' && item.char.length > 0 && item.char.length <= 16 &&
        typeof item.label === 'string' && item.label.length > 0);
      check(branding.isEmojiChar(item.char),
        'palette char accepted: ' + item.char, 'isEmojiChar returned false');
      if (seenChars[item.char]) { duplicates.push(item.char); }
      seenChars[item.char] = true;
      paletteChars.push(item.char);
    }
  }
  for (index = 0; index < required.length; index++) {
    truthy('emoji group present: ' + required[index], groupIds[required[index]]);
  }
  same('palette has no duplicate chars', duplicates, []);

  var paletteStore = makeStorage();
  var palette = branding.create(paletteStore);
  var paletteAccepted = 0;
  for (index = 0; index < paletteChars.length; index++) {
    if (palette.setIcon('e' + index, { kind: 'emoji', char: paletteChars[index] })) {
      paletteAccepted++;
    }
  }
  same('every palette char stores as an emoji icon', paletteAccepted, paletteChars.length);

  /* --- 2. normalizeName: trim, controls, whitespace, cap, junk ----------- */
  same('normalize trims and collapses', branding.normalizeName('  Мой   канал  '), 'Мой канал');
  same('normalize drops non-whitespace controls', branding.normalizeName('A\u0000B\nC'), 'AB C');
  same('normalize keeps NBSP as whitespace', branding.normalizeName(' CNN '), 'CNN');
  same('normalize caps at 40', branding.normalizeName(repeat('A', 60)).length, 40);
  same('normalize honours an explicit cap', branding.normalizeName('abcdef', 3), 'abc');
  same('normalize rejects a zero cap', branding.normalizeName('abcdef', 0), 'abcdef');
  same('normalize trims a space left by the cap',
    branding.normalizeName(repeat('A', 39) + ' BC').length, 39);
  same('normalize never splits a surrogate pair',
    branding.normalizeName(repeat('A', 39) + '😀').length, 39);
  same('normalize null/undefined/objects/arrays',
    [branding.normalizeName(null), branding.normalizeName(undefined),
      branding.normalizeName({}), branding.normalizeName([])], ['', '', '', '']);
  same('normalize NaN and Infinity', [branding.normalizeName(NaN), branding.normalizeName(Infinity)],
    ['', '']);
  same('normalize finite numbers', [branding.normalizeName(123), branding.normalizeName(0)],
    ['123', '0']);

  /* --- 3. initialFor ----------------------------------------------------- */
  same('initial Cyrillic', branding.initialFor('НТВ', ''), 'Н');
  same('initial skips decorative prefixes', branding.initialFor('★ НТВ', ''), 'Н');
  same('initial digit', branding.initialFor('1080', ''), '1');
  same('initial Latin-1 uppercase', branding.initialFor('éclair', ''), 'É');
  same('initial expands sharp s to one letter', branding.initialFor('ß', ''), 'S');
  same('initial falls back to id', branding.initialFor('', 'ntv-demo'), 'N');
  same('initial falls back to a digit id', branding.initialFor('', '123abc'), '1');
  same('initial last resort', branding.initialFor('', ''), '#');
  same('initial junk never throws', [branding.initialFor(null, null), branding.initialFor(5, 5)],
    ['#', '#']);

  /* --- 4. path validation ------------------------------------------------ */
  var goodPaths = [
    'assets/branding/news.png',
    'assets/logos/custom.PNG',
    'assets/branding/other.png'
  ];
  for (index = 0; index < goodPaths.length; index++) {
    truthy('accepts bundled png: ' + goodPaths[index], branding.isCustomIconPath(goodPaths[index]));
  }
  var badPaths = [
    '', null, 5, 'news.png', '/assets/x.png', 'http://x/y.png', 'https://x/y.png',
    'javascript:alert(1)', 'assets/../x.png', 'assets/icons/../../x.png', 'assets\\x.png',
    'assets/x.svg', 'assets/x.jpg', 'assets/x.gif', 'assets/x.png?1', 'assets/x.png#a',
    'assets/x y.png', 'ASSETS/x.png', 'assets/', 'assets/' + repeat('a', 200) + '.png'
  ];
  for (index = 0; index < badPaths.length; index++) {
    check(!branding.isCustomIconPath(badPaths[index]),
      'rejects bad custom path #' + index, 'accepted ' + JSON.stringify(badPaths[index]));
  }
  same('bundled logo svg/jpg/jpeg are accepted',
    [branding.isBundledPath('assets/logos/x.svg'), branding.isBundledPath('assets/logos/x.jpg'),
      branding.isBundledPath('assets/logos/x.jpeg'), branding.isBundledPath('assets/logos/x.gif')],
    [true, true, true, false]);
  same('bundled logo rejects remote and traversal',
    [branding.isBundledPath('https://x/y.png'), branding.isBundledPath('assets/../x.png')],
    [false, false]);

  /* --- 5. empty state and resolve basics --------------------------------- */
  var basic = branding.create(makeStorage());
  same('resolve DEMO name', basic.resolve(DEMO).name, 'DEMO BBB');
  same('resolve DEMO initial icon', basic.resolve(DEMO).icon, { kind: 'initial', char: 'D' });
  same('resolve NTV logo icon', basic.resolve(NTV).icon,
    { kind: 'logo', src: 'assets/logos/ntv.png' });
  same('resolve missing channel', basic.resolve(null), { name: '', icon: { kind: 'initial', char: '#' } });
  same('resolve undefined channel', basic.resolve(undefined),
    { name: '', icon: { kind: 'initial', char: '#' } });
  same('resolve junk channel values never throw',
    [basic.resolve('x'), basic.resolve(5), basic.resolve({})],
    [{ name: '', icon: { kind: 'initial', char: '#' } },
      { name: '', icon: { kind: 'initial', char: '#' } },
      { name: '', icon: { kind: 'initial', char: '#' } }]);
  same('resolve without name uses id', basic.resolve({ id: 'demo1' }).name, 'demo1');
  same('resolve blank name uses id', basic.resolve({ id: 'demo1', name: '   ' }).name, 'demo1');
  same('resolve numeric-looking name keeps it', basic.resolve({ id: '123', name: '1080' }),
    { name: '1080', icon: { kind: 'initial', char: '1' } });
  same('resolve caps the id fallback', basic.resolve({ id: repeat('a', 60), name: '' }).name.length, 40);
  same('get unknown', basic.get('nope'), { name: '', icon: null });
  same('has unknown', basic.has('nope'), false);
  same('count empty', basic.count(), 0);
  same('entries empty', basic.entries(), []);

  /* --- 6. names.js cleaning (consumed lazily, never forked) -------------- */
  if (withNames) {
    same('fallback name is cleaned by OrbitNames',
      basic.resolve({ id: 'clean', name: 'VIP | CNN FHD' }).name, 'CNN');
    same('cleaned name drives the initial',
      basic.resolve({ id: 'clean', name: 'VIP | CNN FHD' }).icon,
      { kind: 'initial', char: 'C' });
    same('opts.clean=false keeps the roster name',
      basic.resolve({ id: 'clean', name: 'VIP | CNN FHD' }, { clean: false }).name, 'VIP | CNN FHD');
    var noNames = loadModules(options.source, null).create(null);
    same('branding works without names.js',
      noNames.resolve({ id: 'clean', name: 'VIP | CNN FHD' }).name, 'VIP | CNN FHD');
    same('branding without names.js still resolves icons',
      noNames.resolve({ id: 'clean', name: 'VIP | CNN FHD' }).icon,
      { kind: 'initial', char: 'V' });
  }

  /* --- 7. custom names: precedence, normalization, persistence ----------- */
  var nameStore = makeStorage();
  var named = branding.create(nameStore);
  same('setName trims', [named.setName('demo1', '  Мой   канал  '),
    named.get('demo1').name], [true, 'Мой канал']);
  same('setName creates the entry', [named.has('demo1'), named.count()], [true, 1]);
  same('custom name wins in resolve', named.resolve(DEMO).name, 'Мой канал');
  same('custom name drives the initial', named.resolve(DEMO).icon,
    { kind: 'initial', char: 'М' });
  same('persist schema shape', JSON.parse(nameStore.data['orbit.branding.v1']),
    { v: 1, channels: { demo1: { name: 'Мой канал', icon: null } } });
  var reloaded = branding.create(nameStore);
  same('custom name survives reload', reloaded.get('demo1').name, 'Мой канал');
  same('custom name resolves after reload', reloaded.resolve(DEMO).name, 'Мой канал');

  named.setName('demo1', '  Мой   канал  ');
  var writesAfterSameName = nameStore.setCalls;
  same('identical custom name does not write', nameStore.setCalls, writesAfterSameName);
  same('custom name is not re-cleaned', (function () {
    named.setName('demo1', 'VIP | CNN FHD');
    return named.resolve(DEMO).name;
  }()), 'VIP | CNN FHD');
  same('setName caps at 40', (function () {
    named.setName('demo1', repeat('A', 60));
    return named.get('demo1').name.length;
  }()), 40);
  same('setName accepts finite numbers', (function () {
    named.setName('demo1', 123);
    return named.get('demo1').name;
  }()), '123');
  same('setName trims the id', [named.setName('  demo1  ', 'Trim'), named.get('demo1').name],
    [true, 'Trim']);

  same('empty setName clears and reports false', (function () {
    named.setName('demo1', 'X');
    return [named.setName('demo1', '   '), named.has('demo1')];
  }()), [false, false]);
  same('cleared name falls back to the roster name', named.resolve(DEMO).name, 'DEMO BBB');
  same('setName junk id -> false',
    [named.setName('', 'x'), named.setName(null, 'x'), named.setName(5, 'x')],
    [false, false, false]);
  same('setName junk value clears nothing on an absent entry',
    [named.setName('absent', null), named.setName('absent', {}), named.has('absent')],
    [false, false, false]);

  var namedStore2 = makeStorage();
  var named2 = branding.create(namedStore2);
  named2.setName('a', 'A');
  named2.setIcon('a', PNG);
  same('clearName keeps the icon', [named2.clearName('a'), named2.get('a').name,
    named2.get('a').icon], [true, '', PNG]);
  same('clearName twice -> false', named2.clearName('a'), false);

  /* --- 8. icons: precedence, validation, persistence --------------------- */
  var iconStore = makeStorage();
  var icons = branding.create(iconStore);
  same('setIcon png accepted', icons.setIcon('demo1', PNG), true);
  same('png icon stored', icons.get('demo1').icon, PNG);
  same('png icon wins in resolve', icons.resolve(DEMO).icon, PNG);
  same('png icon survives reload', branding.create(iconStore).get('demo1').icon, PNG);

  same('custom png beats a channel logo', icons.setIcon('ntv', PNG) &&
    icons.resolve(NTV).icon, PNG);
  same('emoji icon on a logo channel is stored', icons.setIcon('ntv', EMOJI), true);
  same('emoji icon is stored for inspection', icons.get('ntv').icon, EMOJI);
  same('bundled channel logo outranks emoji', icons.resolve(NTV).icon,
    { kind: 'logo', src: 'assets/logos/ntv.png' });
  same('clearIcon removes the emoji', icons.clearIcon('ntv'), true);
  same('cleared emoji restores the logo', icons.resolve(NTV).icon,
    { kind: 'logo', src: 'assets/logos/ntv.png' });

  var emojiStore = makeStorage();
  var emoji = branding.create(emojiStore);
  same('emoji icon wins with no logo', emoji.setIcon('demo1', EMOJI) &&
    emoji.resolve(DEMO).icon, EMOJI);
  same('emoji block replaces the initial', emoji.resolve(DEMO).name, 'DEMO BBB');
  same('clearIcon makes the initial return', (function () {
    emoji.clearIcon('demo1');
    return emoji.resolve(DEMO).icon;
  }()), { kind: 'initial', char: 'D' });

  var invalidStore = makeStorage();
  var invalid = branding.create(invalidStore);
  invalid.setIcon('demo1', PNG);
  var writesBeforeInvalid = invalidStore.setCalls;
  same('invalid png is rejected', invalid.setIcon('demo1', { kind: 'png', src: 'assets/x.svg' }), false);
  same('invalid png keeps the previous icon', invalid.get('demo1').icon, PNG);
  same('invalid icon does not write', invalidStore.setCalls, writesBeforeInvalid);
  same('empty icon object is rejected', invalid.setIcon('demo1', {}), false);
  same('empty icon object keeps the previous icon', invalid.get('demo1').icon, PNG);
  same('invalid emoji is rejected', invalid.setIcon('demo1', { kind: 'emoji', char: 'A' }), false);
  same('emoji with a space is rejected',
    invalid.setIcon('demo1', { kind: 'emoji', char: '📺 📺' }), false);
  same('emoji with markup is rejected',
    invalid.setIcon('demo1', { kind: 'emoji', char: '<b>' }), false);
  same('unknown icon kind is rejected', invalid.setIcon('demo1', { kind: 'svg', src: PNG.src }), false);
  same('invalid icon leaves the icon intact', invalid.get('demo1').icon, PNG);
  same('null clears the icon', invalid.setIcon('demo1', null), false);
  same('null cleared the icon', invalid.get('demo1').icon, null);
  same('second null clear -> false', invalid.setIcon('demo1', null), false);
  same('setIcon junk id -> false',
    [invalid.setIcon('', PNG), invalid.setIcon(null, PNG), invalid.setIcon(5, PNG)],
    [false, false, false]);

  same('emoji validator accepts VS16', branding.isEmojiChar('❤️'), true);
  same('emoji validator rejects ASCII', branding.isEmojiChar('A'), false);
  same('emoji validator rejects controls', branding.isEmojiChar('📺\u0000'), false);
  same('emoji validator rejects junk', [branding.isEmojiChar(''), branding.isEmojiChar('   '),
    branding.isEmojiChar(null), branding.isEmojiChar(5)], [false, false, false, false]);

  same('svg roster logo resolves as a logo',
    icons.resolve({ id: 's', name: 'S', logo: 'assets/logos/s.svg' }).icon,
    { kind: 'logo', src: 'assets/logos/s.svg' });
  same('remote roster logo is ignored',
    icons.resolve({ id: 'r', name: 'R', logo: 'https://iptvx.one/picons/ntv.png' }).icon,
    { kind: 'initial', char: 'R' });
  same('javascript logo is ignored',
    icons.resolve({ id: 'j', name: 'J', logo: 'javascript:alert(1)' }).icon,
    { kind: 'initial', char: 'J' });

  same('same png set twice does not write', (function () {
    var store = makeStorage();
    var inst = branding.create(store);
    inst.setIcon('a', PNG);
    var writes = store.setCalls;
    return [inst.setIcon('a', PNG), store.setCalls === writes];
  }()), [true, true]);

  /* --- 9. copies: get, entries, resolve ---------------------------------- */
  var copyStore = makeStorage();
  var copy = branding.create(copyStore);
  copy.setName('demo1', 'Original');
  copy.setIcon('demo1', PNG);
  var got = copy.get('demo1');
  got.name = 'Hacked';
  got.icon.src = 'assets/branding/other.png';
  same('get returns copies', [copy.get('demo1').name, copy.get('demo1').icon],
    ['Original', PNG]);
  var listed = copy.entries();
  listed[0].name = 'Hacked';
  listed[0].icon.kind = 'emoji';
  same('entries returns copies',
    [copy.entries()[0].id, copy.entries()[0].name, copy.entries()[0].icon],
    ['demo1', 'Original', PNG]);
  var resolved = copy.resolve(DEMO);
  resolved.name = 'Hacked';
  resolved.icon.src = 'assets/branding/other.png';
  same('resolve returns copies', [copy.resolve(DEMO).name, copy.resolve(DEMO).icon],
    ['Original', PNG]);

  /* --- 10. entries: sort, count ----------------------------------------- */
  var listStore = makeStorage();
  var list = branding.create(listStore);
  list.setName('zz', 'Z');
  list.setName('aa', 'A');
  list.setName('mm', 'M');
  same('entries are sorted by id', (function () {
    var out = [];
    var all = list.entries();
    var i;
    for (i = 0; i < all.length; i++) { out.push(all[i].id); }
    return out;
  }()), ['aa', 'mm', 'zz']);
  same('count tracks entries', list.count(), 3);

  /* --- 11. persistence: key, schema, junk, caps, failures ---------------- */
  var customStore = makeStorage();
  var custom = branding.create(customStore, { key: 'test.branding' });
  custom.setName('a', 'A');
  same('custom key is used', hasKey(customStore, 'test.branding'), true);
  same('default key untouched with a custom key',
    hasKey(customStore, 'orbit.branding.v1'), false);
  same('custom key restores', branding.create(customStore, { key: 'test.branding' }).get('a').name, 'A');

  var brokenStore = makeStorage({ 'orbit.branding.v1': '{not json' });
  same('broken JSON -> empty', branding.create(brokenStore).count(), 0);
  var broken = branding.create(brokenStore);
  broken.setName('ok', 'OK');
  same('broken JSON is rewritten as v1',
    JSON.parse(brokenStore.data['orbit.branding.v1']),
    { v: 1, channels: { ok: { name: 'OK', icon: null } } });

  var foreignStore = makeStorage({
    'orbit.branding.v1': JSON.stringify({ v: 0, channels: { a: { name: 'A', icon: null } } })
  });
  same('foreign schema version -> empty', branding.create(foreignStore).count(), 0);
  var foreign = branding.create(foreignStore);
  foreign.setName('new', 'N');
  same('foreign schema is rewritten as v1',
    JSON.parse(foreignStore.data['orbit.branding.v1']),
    { v: 1, channels: { new: { name: 'N', icon: null } } });

  var shapes = [
    { v: 1, channels: [] },
    { v: 1, channels: [{ name: 'X' }] },
    { v: 1, channels: 'x' },
    { v: 1, channels: 5 },
    { v: 1 },
    { channels: { a: { name: 'A' } } },
    ['a'],
    'text',
    5,
    null
  ];
  var shapesOk = true;
  for (index = 0; index < shapes.length; index++) {
    var shapeStore = makeStorage({ 'orbit.branding.v1': JSON.stringify(shapes[index]) });
    if (branding.create(shapeStore).count() !== 0) { shapesOk = false; }
  }
  truthy('wrong persisted shapes -> empty', shapesOk);

  var junkStore = makeStorage({
    'orbit.branding.v1': JSON.stringify({
      v: 1,
      channels: {
        good: { name: ' Good  Name ', icon: null },
        empty: { name: '   ', icon: null },
        badicon: { name: '', icon: { kind: 'png', src: '../evil.png' } },
        badkind: { name: '', icon: { kind: 'svg', src: 'assets/x.svg' } },
        badname: { name: 42, icon: { kind: 'emoji', char: '📺' } },
        '  ': { name: 'Trimmed id', icon: null }
      }
    })
  });
  var junk = branding.create(junkStore);
  same('load keeps and normalizes good entries', junk.get('good').name, 'Good Name');
  same('load drops empty names', junk.has('empty'), false);
  same('load drops invalid icon-only entries', junk.has('badicon'), false);
  same('load drops unknown icon kinds', junk.has('badkind'), false);
  same('load normalizes numeric names', junk.get('badname').name, '42');
  same('load drops blank ids', junk.has(''), false);

  var longStored = makeStorage({
    'orbit.branding.v1': JSON.stringify({
      v: 1, channels: { long: { name: repeat('B', 80), icon: null } }
    })
  });
  same('load caps a persisted name', branding.create(longStored).get('long').name.length, 40);

  var iconLoad = makeStorage({
    'orbit.branding.v1': JSON.stringify({
      v: 1,
      channels: {
        png: { name: '', icon: { kind: 'png', src: 'assets/branding/tv.png' } },
        emoji: { name: '', icon: { kind: 'emoji', char: '⚽' } }
      }
    })
  });
  var iconLoaded = branding.create(iconLoad);
  same('load restores a png icon', iconLoaded.get('png').icon,
    { kind: 'png', src: 'assets/branding/tv.png' });
  same('load restores an emoji icon', iconLoaded.get('emoji').icon,
    { kind: 'emoji', char: '⚽' });

  var manyChannels = {};
  for (index = 0; index < 502; index++) {
    manyChannels['c' + index] = { name: 'C' + index, icon: null };
  }
  var manyStore = makeStorage({
    'orbit.branding.v1': JSON.stringify({ v: 1, channels: manyChannels })
  });
  same('load caps the number of entries', branding.create(manyStore).count(), 500);

  var protoStore = makeStorage();
  var proto = branding.create(protoStore);
  same('__proto__ id is accepted', proto.setName('__proto__', 'Proto'), true);
  same('__proto__ id persists as an own key',
    Object.prototype.hasOwnProperty.call(
      JSON.parse(protoStore.data['orbit.branding.v1']).channels, '__proto__'), true);
  same('__proto__ id survives reload', branding.create(protoStore).get('__proto__').name, 'Proto');

  var deniedStore = makeStorage();
  deniedStore.failGet = true;
  var denied = branding.create(deniedStore);
  same('throwing getItem -> empty', denied.count(), 0);
  same('throwing getItem does not break writes', [denied.setName('a', 'A'), denied.has('a')],
    [true, true]);

  var quotaStore = makeStorage();
  var quota = branding.create(quotaStore);
  quotaStore.failSet = true;
  var quotaThrew = '';
  var quotaResult = null;
  try {
    quotaResult = quota.setName('q', 'Q');
  } catch (error) {
    quotaThrew = String(error);
  }
  same('quota: setName does not throw', quotaThrew, '');
  same('quota: memory keeps the name', [quotaResult, quota.get('q').name], [true, 'Q']);
  same('quota: nothing persisted', hasKey(quotaStore, 'orbit.branding.v1'), false);
  quotaStore.failSet = false;
  quota.setName('r', 'R');
  same('later write persists both names',
    [branding.create(quotaStore).get('q').name, branding.create(quotaStore).get('r').name],
    ['Q', 'R']);

  var mem = branding.create(null);
  same('null storage: memory instance works',
    [mem.setName('a', 'A'), mem.setIcon('a', PNG), mem.resolve({ id: 'a' }).name],
    [true, true, 'A']);

  var autoStore = makeStorage();
  var auto = loadModules(options.source, options.namesSource, autoStore).create();
  auto.setName('auto', 'Auto');
  same('create() binds window.localStorage by default',
    JSON.parse(autoStore.data['orbit.branding.v1']).channels.auto.name, 'Auto');

  /* --- 12. reset and prune ----------------------------------------------- */
  var resetStore = makeStorage();
  var resetter = branding.create(resetStore);
  resetter.setName('a', 'A');
  resetter.setIcon('b', EMOJI);
  same('reset returns the removed count', resetter.reset(), 2);
  same('reset empties memory', [resetter.count(), resetter.has('a')], [0, false]);
  same('reset removes the storage key', hasKey(resetStore, 'orbit.branding.v1'), false);
  same('reset is visible to a new instance', branding.create(resetStore).count(), 0);

  var noRemove = makeStorage();
  var noRemoveInst = branding.create(noRemove);
  noRemoveInst.setName('a', 'A');
  noRemove.failRemove = true;
  var removeThrew = '';
  var removedCount = -1;
  try {
    removedCount = noRemoveInst.reset();
  } catch (error) {
    removeThrew = String(error);
  }
  same('reset does not throw when removeItem throws', removeThrew, '');
  same('reset empties memory when removeItem throws', [removedCount, noRemoveInst.count()], [1, 0]);
  same('reset writes an empty schema as a fallback',
    JSON.parse(noRemove.data['orbit.branding.v1']), { v: 1, channels: {} });
  same('fallback empty schema reloads as empty', branding.create(noRemove).count(), 0);

  var pruneStore = makeStorage();
  var pruner = branding.create(pruneStore);
  pruner.setName('a', 'A');
  pruner.setName('b', 'B');
  pruner.setName('c', 'C');
  same('prune array removes unknown ids', pruner.prune(['b']), ['a', 'c']);
  same('prune keeps valid ids', pruner.entries().length, 1);
  same('prune persists', branding.create(pruneStore).get('b').name, 'B');
  same('prune removals are visible to a new instance',
    [branding.create(pruneStore).has('a'), branding.create(pruneStore).has('c')],
    [false, false]);
  var pruneWrites = pruneStore.setCalls;
  same('prune without removals does not write', pruner.prune(['b']), []);
  same('prune no-op keeps write count', pruneStore.setCalls, pruneWrites);
  same('prune map trims keys', pruner.prune({ ' b ': true }), []);
  same('prune junk -> []',
    [pruner.prune(null), pruner.prune('x'), pruner.prune(5), pruner.prune(undefined)],
    [[], [], [], []]);
  same('prune keeps entries when every id is valid', pruner.has('b'), true);

  same('clear removes one entry', (function () {
    pruner.setName('x', 'X');
    return [pruner.clear('x'), pruner.has('x')];
  }()), [true, false]);
  same('clear absent -> false', pruner.clear('x'), false);
  same('clear junk id -> false', [pruner.clear(''), pruner.clear(null)], [false, false]);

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
    name: 'custom name no longer wins in resolve',
    search: '      if (entry && entry.name) {\n        name = entry.name;\n      } else {',
    replace: '      if (false) {\n        name = entry.name;\n      } else {'
  },
  {
    name: 'custom name is re-cleaned',
    search: '      if (entry && entry.name) {\n        name = entry.name;\n      } else {',
    replace: '      if (entry && entry.name) {\n        name = cleanName(entry.name);\n      } else {'
  },
  {
    name: 'fallback roster name is not cleaned',
    search: '        if (name && settings.clean !== false) { name = cleanName(name); }',
    replace: '        if (false) { name = cleanName(name); }'
  },
  {
    name: 'custom png tier is skipped',
    search: "      if (entry && entry.icon && entry.icon.kind === 'png') {",
    replace: "      if (false) {"
  },
  {
    name: 'bundled channel logo tier is skipped',
    search: '      } else if (info && isBundledPath(info.logo)) {',
    replace: '      } else if (false) {'
  },
  {
    name: 'initial is generated from the id, not the name',
    search: "        icon = { kind: 'initial', char: initialFor(name, id) };",
    replace: "        icon = { kind: 'initial', char: initialFor(id, id) };"
  },
  {
    name: 'initial never falls back to the id',
    search: "    text = typeof fallback === 'string' ? fallback : '';",
    replace: "    text = '';"
  },
  {
    name: 'path traversal is accepted',
    search: "    if (path.indexOf('..') >= 0) { return ''; }",
    replace: '    if (false) { return \'\'; }'
  },
  {
    name: 'custom path may be anywhere containing assets/',
    search: "    return path !== '' && path.indexOf('assets/') === 0 && PNG_EXT_RE.test(path);",
    replace: "    return path !== '' && path.indexOf('assets/') >= 0 && PNG_EXT_RE.test(path);"
  },
  {
    name: 'custom path accepts the assets prefix case-insensitively',
    search: "    return path !== '' && path.indexOf('assets/') === 0 && PNG_EXT_RE.test(path);",
    replace: "    return path !== '' && path.toLowerCase().indexOf('assets/') === 0 && PNG_EXT_RE.test(path);"
  },
  {
    name: 'custom path extension is not checked',
    search: "    return path !== '' && path.indexOf('assets/') === 0 && PNG_EXT_RE.test(path);",
    replace: "    return path !== '' && path.indexOf('assets/') === 0;"
  },
  {
    name: 'invalid png icons are stored anyway',
    search: "      if (isCustomIconPath(src)) { return { kind: 'png', src: src }; }",
    replace: "      return { kind: 'png', src: src };"
  },
  {
    name: 'ascii-only emoji are accepted',
    search: "    return nonAscii ? text : '';",
    replace: '    return text;'
  },
  {
    name: 'emoji whitespace is accepted',
    search: '    if (/[\\s<>"&\']/.test(text)) { return \'\'; }',
    replace: '    if (false) { return \'\'; }'
  },
  {
    name: 'foreign schema version is accepted',
    search: '    if (!isObject(data) || data.v !== SCHEMA) { return out; }',
    replace: '    if (!isObject(data)) { return out; }'
  },
  {
    name: 'an array channels field is accepted as a map',
    search: '    if (!isObject(channels) || isArray(channels)) { return out; }',
    replace: '    if (!isObject(channels)) { return out; }'
  },
  {
    name: 'broken JSON throws instead of falling back',
    search: '    } catch (error) {\n      return out;\n    }',
    replace: '    } catch (error) {\n      throw error;\n    }'
  },
  {
    name: 'load keeps entries with no name and no icon',
    search: '      if (!entry.name && !entry.icon) { continue; }',
    replace: '      if (false) { continue; }'
  },
  {
    name: 'persisted names are not capped',
    search: '      name = normalizeName(value.name, NAME_MAX);',
    replace: '      name = toText(value.name).trim();'
  },
  {
    name: 'setName does not persist',
    search: '      entry.name = name;\n      save();\n      return true;',
    replace: '      entry.name = name;\n      return true;'
  },
  {
    name: 'setIcon does not persist',
    search: '      entry.icon = next;\n      save();\n      return true;',
    replace: '      entry.icon = next;\n      return true;'
  },
  {
    name: 'empty setName does not clear the stored name',
    search: '      if (!name) {\n        if (!entry || !entry.name) { return false; }\n' +
      '        entry.name = \'\';\n        dropIfEmpty(nid);\n        save();\n        return false;\n      }',
    replace: '      if (!name) {\n        return false;\n      }'
  },
  {
    name: 'reset does not drop the storage key',
    search: '      save();\n      dropKey(store, key);\n      return removed;',
    replace: '      save();\n      return removed;'
  },
  {
    name: 'empty entries are never dropped',
    search: '      if (entry && !entry.name && !entry.icon) { delete entries[id]; }',
    replace: '      if (false) { delete entries[id]; }'
  },
  {
    name: 'prune keeps unknown ids',
    search: '          if (hasOwn(lookup, id)) {',
    replace: '          if (true) {'
  },
  {
    name: 'prune does not persist removals',
    search: '      if (removed.length) {\n        entries = kept;\n        save();\n      }',
    replace: '      if (removed.length) {\n        entries = kept;\n      }'
  },
  {
    name: 'get leaks the internal icon',
    search: '        icon: entry ? copyIcon(entry.icon) : null',
    replace: '        icon: entry ? entry.icon : null'
  },
  {
    name: 'entries leaks the internal icon',
    search: '          out.push({ id: id, name: entries[id].name, icon: copyIcon(entries[id].icon) });',
    replace: '          out.push({ id: id, name: entries[id].name, icon: entries[id].icon });'
  },
  {
    name: 'resolve leaks the internal png icon',
    search: "        icon = { kind: 'png', src: entry.icon.src };",
    replace: '        icon = entry.icon;'
  },
  {
    name: 'entry cap is not enforced on load',
    search: '      if (!hasOwn(channels, id) || total >= MAX_CHANNELS) { continue; }',
    replace: '      if (!hasOwn(channels, id)) { continue; }'
  },
  {
    name: 'icon manifest points at a missing file',
    search: "    { id: 'tv', src: 'assets/branding/tv.png', label: 'Эфирный монитор' },",
    replace: "    { id: 'tv', src: 'assets/branding/tv-missing.png', label: 'Эфирный монитор' },"
  },
  {
    name: 'setName bypasses the name cap',
    search: '      name = normalizeName(value, NAME_MAX);',
    replace: '      name = normalizeName(value, 200);'
  },
  {
    name: 'id fallback is not capped',
    search: '        if (!name) { name = normalizeName(id, NAME_MAX); }',
    replace: '        if (!name) { name = id; }'
  },
  {
    name: 'initial no longer accepts digits',
    search: '  var INITIAL_RE = /[0-9A-Za-zÀ-ÖØ-öø-ɏͰ-ϿЀ-ӿ]/;',
    replace: '  var INITIAL_RE = /[A-Za-zÀ-ÖØ-öø-ɏͰ-ϿЀ-ӿ]/;'
  },
  {
    name: 'save map is a plain object (loses __proto__)',
    search: '    var channels = Object.create(null);',
    replace: '    var channels = {};'
  },
  {
    name: 'storage read errors are rethrown',
    search: '    } catch (error) {\n      return null;\n    }',
    replace: '    } catch (error) {\n      throw error;\n    }'
  },
  {
    name: 'toId does not trim',
    search: '    id = value.trim();',
    replace: '    id = value;'
  }
];

function selfTest() {
  var ok = true;
  var base = runSuite(loadModules(BRANDING_SOURCE, NAMES_SOURCE), {
    source: BRANDING_SOURCE,
    namesSource: NAMES_SOURCE,
    withNames: NAMES_SOURCE !== null
  });
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed + ' failed, ' +
    base.checks + ' checks');
  if (base.failed !== 0) { ok = false; }
  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var occurrences = BRANDING_SOURCE.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = BRANDING_SOURCE.replace(mutation.search, mutation.replace);
    var result;
    try {
      result = runSuite(loadModules(mutated, NAMES_SOURCE), {
        source: mutated,
        namesSource: NAMES_SOURCE,
        withNames: NAMES_SOURCE !== null
      });
    } catch (error) {
      console.log('SABOTAGE PASS: ' + mutation.name + ' (suite throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (!caught) { ok = false; }
  }
  console.log('');
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* --- запуск --------------------------------------------------------------- */
if (NAMES_SOURCE === null && !SELF_TEST) {
  console.log('note: js/names.js not found; cleaner-integration checks are skipped');
}

if (SELF_TEST) {
  selfTest();
} else {
  var result = runSuite(loadModules(BRANDING_SOURCE, NAMES_SOURCE), {
    source: BRANDING_SOURCE,
    namesSource: NAMES_SOURCE,
    withNames: NAMES_SOURCE !== null
  });
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
