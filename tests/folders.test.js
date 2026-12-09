/*
 * tests/folders.test.js — js/folders.js without jsdom.
 *
 * Запуск:  node tests/folders.test.js ./js/folders.js
 * Саботаж: node tests/folders.test.js ./js/folders.js --self-test
 *          (каждый мутант обязан уронить хотя бы одну проверку)
 *
 * js/favorites.js загружается рядом в тот же vm-контекст: проверяется
 * настоящее совпадение ключа orbit.favorites.v1 и живая делегация, а не
 * копия хранилища. Каналы — фикстуры; реальный ростер js/channels.js
 * проверяется отдельно (18+ каналов, детерминированные категории).
 *
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_ARG = './js/folders.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_ARG = ARGS[argIndex];
    break;
  }
}
var MODULE_PATH = path.resolve(MODULE_ARG);
var ROOT = path.resolve(__dirname, '..');
var FAVORITES_SOURCE = fs.readFileSync(path.join(ROOT, 'js/favorites.js'), 'utf8');
var CHANNELS_SOURCE = fs.readFileSync(path.join(ROOT, 'js/channels.js'), 'utf8');
var VERBOSE = !SELF_TEST;

var checks = 0;
var passed = 0;
var failed = 0;
var failures = [];

var TAXONOMY = ['news', 'sport', 'movies', 'series', 'music', 'kids', 'docs', 'regional', 'other'];

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) { console.log('PASS ' + pad(checks) + ' ' + label); }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) { console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : '')); }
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

function ids(list) {
  var out = [];
  var index;
  for (index = 0; index < list.length; index++) {
    out.push(list[index].id);
  }
  return out;
}

function groupKeys(groups) {
  var out = [];
  var index;
  for (index = 0; index < groups.length; index++) {
    out.push(groups[index].key);
  }
  return out;
}

function groupTitles(groups) {
  var out = [];
  var index;
  for (index = 0; index < groups.length; index++) {
    out.push(groups[index].title);
  }
  return out;
}

function compareIdAsc(a, b) {
  if (a.id === b.id) { return 0; }
  return a.id < b.id ? -1 : 1;
}

function compareIdDesc(a, b) {
  if (a.id === b.id) { return 0; }
  return a.id < b.id ? 1 : -1;
}

function fixtureChannels() {
  return [
    { id: 'beta', num: 20, name: 'Beta', group: 'Спорт' },
    { id: 'alpha', num: 10, name: 'alpha', group: 'Новости' },
    { id: 'gamma', num: 5, name: 'Gamma', group: 'Кино' },
    { id: 'delta', name: 'delta', group: 'Прочее' }
  ];
}

var NUMBER_ORDER = ['delta', 'gamma', 'alpha', 'beta'];
var NAME_ORDER = ['alpha', 'beta', 'delta', 'gamma'];
var CATEGORY_ORDER = ['alpha', 'beta', 'gamma', 'delta'];

/* ---------------------------------------------------------------------------
 * Фейковый localStorage: тот же контракт (getItem/setItem), счётчики и
 * управляемые отказы. removeItem модулю не нужен.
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
    }
  };
}

function hasKey(storage, key) {
  return Object.prototype.hasOwnProperty.call(storage.data, key);
}

function loadFavorites(source) {
  var sandbox = { window: {}, console: { log: function () {} } };
  vm.runInNewContext(source, sandbox, { filename: 'js/favorites.js' });
  return sandbox.window.OrbitFavorites;
}

function makeEnv(source, options) {
  var opts = options || {};
  var win = {};
  win.ORBIT_CHANNELS = opts.channels !== undefined ? opts.channels : fixtureChannels();
  var sandbox = { window: win };
  if (!opts.skipFavorites) {
    vm.runInNewContext(FAVORITES_SOURCE, sandbox, { filename: 'js/favorites.js' });
  }
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return {
    win: win,
    folders: win.OrbitFolders,
    favorites: win.OrbitFavorites
  };
}

/* ---------------------------------------------------------------------------
 * Набор проверок.
 * ------------------------------------------------------------------------ */

function testModuleShape(source) {
  var env = makeEnv(source);
  var api = env.folders;
  truthy('OrbitFolders загружен', api && typeof api === 'object');
  same('версия схемы', api.version, 1);
  same('ключ папок', api.defaultKey, 'orbit.folders.v1');
  same('ключ избранного — как в js/favorites.js', api.favoritesKey,
    loadFavorites(FAVORITES_SOURCE) && 'orbit.favorites.v1');
  same('таксономия', api.categories, TAXONOMY);
  same('assignCategory — функция', typeof api.assignCategory, 'function');
  same('create — функция', typeof api.create, 'function');
  same('defineSort — функция', typeof api.defineSort, 'function');
  same('getSortNames — функция', typeof api.getSortNames, 'function');
  same('встроенные сорты', api.getSortNames().slice(0, 5),
    ['number', 'name', 'category', 'manual', 'recent']);

  var instance = api.create(makeStorage(), {});
  var methods = [
    'assignCategory', 'categoryLabel', 'getFolders', 'getFolder',
    'getSmartFolder', 'getSmartFolders', 'createFolder', 'renameFolder',
    'deleteFolder', 'moveFolder', 'moveFolderUp', 'moveFolderDown',
    'getMembers', 'hasMember', 'addMember', 'removeMember', 'moveMember',
    'moveMemberUp', 'moveMemberDown', 'touch', 'getRecent', 'clearRecent',
    'getSort', 'setSort', 'getSortNames', 'defineSort', 'sortedChannels',
    'groupedChannels', 'categoryFolders', 'setChannels'
  ];
  var index;
  var allFunctions = true;
  for (index = 0; index < methods.length; index++) {
    if (typeof instance[methods[index]] !== 'function') {
      allFunctions = false;
    }
  }
  truthy('все методы инстанса на месте', allFunctions);
  same('markWatched — псевдоним touch', instance.markWatched, instance.touch);
  same('версия и ключ инстанса', [instance.version, instance.key], [1, 'orbit.folders.v1']);
}

function testDefaults(source) {
  var env = makeEnv(source);
  var storage = makeStorage();
  var f = env.folders.create(storage, {});

  same('пусто: папок нет', f.getFolders(), []);
  same('пусто: recent пуст', f.getRecent(), []);
  same('пусто: sort по умолчанию', f.getSort(), 'number');
  same('умные папки в порядке', ids(f.getSmartFolders()), ['all', 'favorites', 'recent']);
  same('подписи умных папок', [
    f.getSmartFolder('all').name,
    f.getSmartFolder('favorites').name,
    f.getSmartFolder('recent').name
  ], ['Все каналы', 'Избранное', 'Недавние']);
  same('all: все id ростера по порядку', f.getSmartFolder('all').members,
    ['beta', 'alpha', 'gamma', 'delta']);
  same('favorites пуст', f.getSmartFolder('favorites').members, []);
  same('recent пуст', f.getSmartFolder('recent').members, []);
  same('умное имя без регистра', f.getSmartFolder('ALL').id, 'all');
  same('неизвестная умная папка', f.getSmartFolder('nope'), null);
  same('getFolder отдаёт умную папку', f.getFolder('recent').id, 'recent');
  same('getFolder неизвестной', f.getFolder('nope'), null);

  var empty = makeEnv(source, { channels: [] });
  var ef = empty.folders.create(makeStorage(), {});
  same('пустой ростер: all пуст', ef.getSmartFolder('all').members, []);

  var bare = makeEnv(source, { skipFavorites: true });
  same('без js/favorites.js модуля нет', typeof bare.win.OrbitFavorites, 'undefined');
  var bf = bare.folders.create(makeStorage(), {});
  same('без избранного: папка пуста', bf.getSmartFolder('favorites').members, []);
  same('без избранного: add/has/remove', [
    bf.addMember('favorites', 'alpha'),
    bf.hasMember('favorites', 'alpha'),
    bf.removeMember('favorites', 'alpha')
  ], [false, false, false]);
  var bfolder = bf.createFolder('A');
  same('без избранного обычные папки работают',
    [bfolder.id, bf.addMember(bfolder.id, 'beta'), bf.getMembers(bfolder.id)],
    ['f1', true, ['beta']]);
}

function testCrud(source) {
  var env = makeEnv(source);
  var storage = makeStorage();
  var f = env.folders.create(storage, {});

  same('create обрезает имя', f.createFolder('  Кино  '),
    { id: 'f1', name: 'Кино', order: 0, members: [] });
  same('вторая папка', f.createFolder('Спорт'),
    { id: 'f2', name: 'Спорт', order: 1, members: [] });
  same('две папки по порядку', ids(f.getFolders()), ['f1', 'f2']);

  var copy = f.getFolders();
  copy[0].name = 'Hacked';
  copy[0].members.push('beta');
  same('getFolders отдаёт копии', [f.getFolder('f1').name, f.getFolder('f1').members],
    ['Кино', []]);

  same('rename обрезает имя', f.renameFolder('f1', ' Фильмы '), true);
  same('имя изменено', f.getFolder('f1').name, 'Фильмы');
  same('пустое имя отклонено', [f.renameFolder('f1', '   '), f.getFolder('f1').name],
    [false, 'Фильмы']);
  same('rename неизвестной', f.renameFolder('f9', 'X'), false);
  var writes = storage.setCalls;
  same('rename тем же именем не пишет', [f.renameFolder('f1', 'Фильмы'), storage.setCalls],
    [true, writes]);

  same('moveFolderUp', f.moveFolderUp('f2'), true);
  same('порядок после up', ids(f.getFolders()), ['f2', 'f1']);
  same('order перенумерован', [f.getFolder('f2').order, f.getFolder('f1').order], [0, 1]);
  same('верхняя не двигается вверх', f.moveFolderUp('f2'), false);
  same('moveFolderDown', f.moveFolderDown('f2'), true);
  same('порядок после down', ids(f.getFolders()), ['f1', 'f2']);
  same('плохая дельта', [
    f.moveFolder('f1', 0),
    f.moveFolder('f1', 1.5),
    f.moveFolder('nope', 1)
  ], [false, false, false]);
  same('move за край прижимается', f.moveFolder('f1', 99), true);
  same('порядок после прижатия', ids(f.getFolders()), ['f2', 'f1']);

  same('умные папки не удаляются', [
    f.deleteFolder('all'),
    f.deleteFolder('favorites'),
    f.deleteFolder('recent')
  ], [false, false, false]);
  same('неизвестная не удаляется', f.deleteFolder('nope'), false);
  same('delete', f.deleteFolder('f1'), true);
  same('после delete', ids(f.getFolders()), ['f2']);
  same('order после delete', f.getFolder('f2').order, 0);
  same('id не переиспользуется', f.createFolder('Новый').id, 'f3');

  var longName = new Array(101).join('x');
  same('имя обрезано до 80', f.createFolder(longName).name.length, 80);
  same('пустые имена отклонены', [
    f.createFolder(''),
    f.createFolder('   '),
    f.createFolder(null),
    f.createFolder(5)
  ], [null, null, null, null]);
  same('три папки', f.getFolders().length, 3);
}

function testMembership(source) {
  var env = makeEnv(source);
  var storage = makeStorage();
  var fav = env.favorites.create(storage, {});
  var f = env.folders.create(storage, { favorites: fav });
  var a = f.createFolder('A');

  same('add обрезает id', f.addMember(a.id, ' beta '), true);
  same('повторный add — без дубликата',
    [f.addMember(a.id, 'beta'), f.getMembers(a.id)], [true, ['beta']]);
  same('второй член', [f.addMember(a.id, 'gamma'), f.getMembers(a.id)],
    [true, ['beta', 'gamma']]);
  same('hasMember обрезает id', f.hasMember(a.id, '  beta '), true);
  same('hasMember отсутствующего', f.hasMember(a.id, 'zz'), false);

  var membersCopy = f.getMembers(a.id);
  membersCopy.push('evil');
  membersCopy[0] = 'changed';
  same('getMembers отдаёт копию', f.getMembers(a.id), ['beta', 'gamma']);

  same('moveMember вверх', f.moveMember(a.id, 'gamma', -1), true);
  same('порядок после move', f.getMembers(a.id), ['gamma', 'beta']);
  same('move на краю', f.moveMember(a.id, 'gamma', -1), false);
  same('moveMemberDown', f.moveMemberDown(a.id, 'gamma'), true);
  same('порядок после down', f.getMembers(a.id), ['beta', 'gamma']);
  same('move отсутствующего', f.moveMember(a.id, 'zz', -1), false);
  same('move с нулевой дельтой', f.moveMember(a.id, 'beta', 0), false);

  same('remove', f.removeMember(a.id, 'beta'), true);
  same('повторный remove', f.removeMember(a.id, 'beta'), false);
  same('мусорные id', [f.removeMember(a.id, ''), f.addMember(a.id, null)],
    [false, false]);

  same('неизвестная папка', [
    f.getMembers('nope'),
    f.hasMember('nope', 'beta'),
    f.addMember('nope', 'beta'),
    f.removeMember('nope', 'beta')
  ], [[], false, false, false]);

  same('all только для чтения', [
    f.addMember('all', 'beta'),
    f.removeMember('all', 'beta'),
    f.hasMember('all', 'beta'),
    f.hasMember('all', 'zz')
  ], [false, false, true, false]);

  same('recent через addMember', [
    f.addMember('recent', 'gamma'),
    f.hasMember('recent', 'gamma'),
    f.getRecent()
  ], [true, true, ['gamma']]);
  same('recent remove', [f.removeMember('recent', 'gamma'), f.getRecent()],
    [true, []]);

  same('favorites через addMember', [
    f.addMember('favorites', 'alpha'),
    f.hasMember('favorites', 'alpha'),
    f.getMembers('favorites'),
    fav.has('alpha')
  ], [true, true, ['alpha'], true]);
  same('favorites remove', [f.removeMember('favorites', 'alpha'),
    f.getMembers('favorites')], [true, []]);
  same('moveMember в умной папке', f.moveMember('favorites', 'alpha', -1), false);

  var members = f.getMembers('favorites');
  members.push('evil');
  same('умная папка тоже отдаёт копию', f.getMembers('favorites'), []);
}

var CATEGORY_CASES = [
  [{ id: 'n1', name: 'BBC News' }, 'news'],
  [{ id: 's1', name: 'Match TV' }, 'sport'],
  [{ id: 'm1', name: 'Кино HD' }, 'movies'],
  [{ id: 'sr1', name: 'Сериалы' }, 'series'],
  [{ id: 'mu1', name: 'Music Box' }, 'music'],
  [{ id: 'k1', name: 'Cartoon Network' }, 'kids'],
  [{ id: 'd1', name: 'Discovery Channel' }, 'docs'],
  [{ id: 'r1', name: 'Регион 42' }, 'regional'],
  [{ id: 'o1', name: 'Просто канал' }, 'other'],
  [{ id: 'e1', name: 'Кино', category: 'sport' }, 'sport'],
  [{ id: 'c1', name: 'Alpha', country: 'regional' }, 'regional'],
  [{ id: 'f1', name: 'НТВ', group: 'Федеральные' }, 'news'],
  [{ id: 's2', name: 'Спорт-1' }, 'sport'],
  [{ id: 'k2', name: 'Детский мир' }, 'kids'],
  [{ id: 'd2', name: 'National Geographic' }, 'docs'],
  [{ id: 'm2', name: 'Фильм HD' }, 'movies'],
  [{ id: 'ser2', name: 'Сериал HD' }, 'series'],
  [{ id: 'mu2', name: 'Музыка Первого' }, 'music'],
  [{ id: 'r2', name: 'Областное ТВ' }, 'regional'],
  [{ id: 'doc2', name: 'RT Documentary' }, 'docs'],
  [{ id: 'kid3', name: 'Disney Channel' }, 'kids'],
  [{ id: 'news2', name: 'Россия 24' }, 'news'],
  [{ id: 'reg2', name: 'Alpha TV', region: 'Moscow' }, 'regional'],
  [{ id: 'ex2', name: 'Music', category: 'Новости' }, 'news']
];

function testCategories(source) {
  var env = makeEnv(source, { channels: [] });
  var api = env.folders;
  var index;
  var item;

  for (index = 0; index < CATEGORY_CASES.length; index++) {
    item = CATEGORY_CASES[index];
    same('категория ' + item[0].id, api.assignCategory(item[0]), item[1]);
  }
  same('null -> other', api.assignCategory(null), 'other');
  same('{} -> other', api.assignCategory({}), 'other');
  same('неизвестная category -> other', api.assignCategory({ category: 'unknown' }), 'other');
  same('регион важнее имени', api.assignCategory({ name: 'Кино', region: 'Moscow' }), 'regional');
  same('явная category важнее group',
    api.assignCategory({ category: 'kids', group: 'Спорт', name: 'Music' }), 'kids');
  same('group важнее имени',
    api.assignCategory({ group: 'Спорт', name: 'Кино' }), 'sport');

  var channel = { id: 'safe', name: 'Кино', group: 'Кино' };
  var before = JSON.stringify(channel);
  api.assignCategory(channel);
  api.assignCategory(channel);
  same('assignCategory не мутирует канал', JSON.stringify(channel), before);
  same('assignCategory детерминирована',
    [api.assignCategory(channel), api.assignCategory(channel)], ['movies', 'movies']);
  same('подписи категорий', [
    api.categoryLabel('news'), api.categoryLabel('sport'), api.categoryLabel('other'),
    api.categoryLabel('bogus')
  ], ['Новости', 'Спорт', 'Другое', 'Другое']);
}

function testRealRoster(source) {
  var win = {};
  vm.runInNewContext(CHANNELS_SOURCE, { window: win }, { filename: 'js/channels.js' });
  var roster = win.ORBIT_CHANNELS;
  var env = makeEnv(source, { channels: [] });
  var api = env.folders;
  var expected = {
    demo1: 'other',
    demo2: 'other',
    demo3: 'other',
    ntv: 'news',
    'dw-en': 'news',
    'france24-en': 'news',
    'aljazeera-en': 'news',
    bloomberg: 'news',
    'cgtn-en': 'news',
    'cnbc-uk': 'news',
    'nhk-world': 'news',
    'redbull-tv': 'sport',
    'rt-doc': 'docs',
    'rt-de': 'news',
    'euronews-en': 'news',
    'love-nature-4k': 'docs',
    test1: 'other',
    test2: 'other',
    test3: 'other'
  };
  var valid = true;
  var matching = true;
  var detail = '';
  var index;
  var channel;
  var category;

  truthy('в роутере не меньше 18 каналов', roster.length >= 18,
    'got ' + roster.length);
  for (index = 0; index < roster.length; index++) {
    channel = roster[index];
    category = api.assignCategory(channel);
    if (api.categories.indexOf(category) < 0) {
      valid = false;
      detail = detail + ' invalid:' + channel.id + '=' + category;
    }
    /* The roster grows in other lanes; only the documented channels are
       pinned. Every channel, including new ones, must still be in taxonomy. */
    if (Object.prototype.hasOwnProperty.call(expected, channel.id) &&
        expected[channel.id] !== category) {
      matching = false;
      detail = detail + ' ' + channel.id + ' expected ' + expected[channel.id] +
        ' got ' + category;
    }
  }
  truthy('каждый канал получает категорию таксономии', valid, detail);
  truthy('категории ростера совпадают с задокументированной эвристикой', matching, detail);
}

function testSorts(source) {
  var env = makeEnv(source);
  var f = env.folders.create(makeStorage(), {});
  var f2 = env.folders.create(makeStorage(), {});

  same('number', ids(f.sortedChannels({ sort: 'number' })), NUMBER_ORDER);
  same('name (locale, без регистра)', ids(f.sortedChannels({ sort: 'name' })), NAME_ORDER);
  same('category', ids(f.sortedChannels({ sort: 'category' })), CATEGORY_ORDER);
  same('по умолчанию number', ids(f.sortedChannels({})), NUMBER_ORDER);
  same('getSort по умолчанию', f.getSort(), 'number');

  same('setSort name', f.setSort('name'), true);
  same('сохранённый сорт применён', [f.getSort(), ids(f.sortedChannels({}))],
    ['name', NAME_ORDER]);
  same('неизвестный сорт отклонён', [f.setSort('nope'), f.getSort()], [false, 'name']);
  same('setSort обрезает имя', f.setSort('  number  '), true);
  same('неизвестный sort в вызове -> number', ids(f.sortedChannels({ sort: 'nope' })),
    NUMBER_ORDER);

  var folder = f.createFolder('Ручной');
  f.addMember(folder.id, 'beta');
  f.addMember(folder.id, 'gamma');
  f.addMember(folder.id, 'alpha');
  same('manual — порядок членства',
    ids(f.sortedChannels({ folder: folder.id, sort: 'manual' })),
    ['beta', 'gamma', 'alpha']);
  same('в папке по умолчанию number',
    ids(f.sortedChannels({ folder: folder.id })), ['gamma', 'alpha', 'beta']);
  same('moveMember меняет manual', [
    f.moveMember(folder.id, 'alpha', -1),
    ids(f.sortedChannels({ folder: folder.id, sort: 'manual' }))
  ], [true, ['beta', 'alpha', 'gamma']]);

  f.touch('gamma');
  f.touch('alpha');
  same('recent хранит новые первыми', f.getRecent(), ['alpha', 'gamma']);
  f.touch('gamma');
  same('повторный просмотр не дублирует recent', f.getRecent(), ['gamma', 'alpha']);
  same('recent сорт', ids(f.sortedChannels({ sort: 'recent' })),
    ['gamma', 'alpha', 'delta', 'beta']);
  same('recent smart folder', ids(f.sortedChannels({ folder: 'recent', sort: 'recent' })),
    ['gamma', 'alpha']);

  same('instance defineSort', f.defineSort('by-id-desc', function () {
    return compareIdDesc;
  }), true);
  same('instance сорт работает', ids(f.sortedChannels({ sort: 'by-id-desc' })),
    ['gamma', 'delta', 'beta', 'alpha']);
  truthy('instance сорт в списке', f.getSortNames().indexOf('by-id-desc') >= 0);
  same('встроенные сорты идут первыми', f2.getSortNames().slice(0, 5),
    ['number', 'name', 'category', 'manual', 'recent']);
  same('instance сорт не глобален', f2.getSortNames().indexOf('by-id-desc'), -1);

  same('глобальный defineSort', env.folders.defineSort('by-id', function () {
    return compareIdAsc;
  }), true);
  truthy('глобальный сорт виден', env.folders.getSortNames().indexOf('by-id') >= 0);
  same('глобальный сорт работает во втором инстансе',
    ids(f2.sortedChannels({ sort: 'by-id' })), ['alpha', 'beta', 'delta', 'gamma']);
  same('невалидные defineSort', [
    f.defineSort('', function () {}),
    f.defineSort('x', null),
    env.folders.defineSort('y', 'nope')
  ], [false, false, false]);

  var captured = null;
  f.defineSort('ctx', function (context) {
    captured = context;
    return function () { return 0; };
  });
  f.sortedChannels({ folder: folder.id, sort: 'ctx' });
  truthy('фабрика получила контекст', !!captured);
  same('ctx.folderId', captured && captured.folderId, folder.id);
  same('ctx.folder — копия папки', captured && captured.folder.name, 'Ручной');
  same('ctx.smart', captured && captured.smart, false);
  same('ctx.members', captured && captured.members, ['beta', 'alpha', 'gamma']);
  same('ctx.numbers', captured && captured.numbers.beta, 20);
  same('ctx.recentIndex', captured && captured.recentIndex.alpha, 1);
  same('ctx.categories', captured && captured.categories, TAXONOMY);

  f.defineSort('boom', function () { throw new Error('boom'); });
  same('фабрика бросила -> number', ids(f.sortedChannels({ sort: 'boom' })), NUMBER_ORDER);
  f.defineSort('notafactory', function () { return 7; });
  same('фабрика вернула не функцию -> number', ids(f.sortedChannels({ sort: 'notafactory' })),
    NUMBER_ORDER);
  f.defineSort('thrower', function () {
    return function () { throw new Error('compare'); };
  });
  same('компаратор бросил -> исходный порядок',
    ids(f.sortedChannels({ sort: 'thrower' })), ['beta', 'alpha', 'gamma', 'delta']);
  f.defineSort('zero', function () {
    return function () { return 0; };
  });
  same('нулевой компаратор стабилен',
    ids(f.sortedChannels({ sort: 'zero' })), ['beta', 'alpha', 'gamma', 'delta']);
  same('нулевой компаратор стабилен в папке',
    ids(f.sortedChannels({ folder: folder.id, sort: 'zero' })),
    ['beta', 'alpha', 'gamma']);
}

function testGrouped(source) {
  var env = makeEnv(source);
  var f = env.folders.create(makeStorage(), {});
  var groups = f.groupedChannels({});

  same('группы по таксономии', groupKeys(groups), ['news', 'sport', 'movies', 'other']);
  same('заголовки групп', groupTitles(groups), ['Новости', 'Спорт', 'Кино', 'Другое']);
  same('news содержит alpha', ids(groups[0].channels), ['alpha']);
  same('sport содержит beta', ids(groups[1].channels), ['beta']);
  same('movies содержит gamma', ids(groups[2].channels), ['gamma']);
  same('other содержит delta', ids(groups[3].channels), ['delta']);

  var chans = [
    { id: 'n9', num: 9, name: 'Zeta News', group: 'Новости' },
    { id: 'n2', num: 2, name: 'Alpha News', group: 'Новости' },
    { id: 's1', num: 1, name: 'Sport', group: 'Спорт' }
  ];
  var env2 = makeEnv(source, { channels: chans });
  var f2 = env2.folders.create(makeStorage(), {});
  var g2 = f2.groupedChannels({});
  same('порядок групп не зависит от каналов', groupKeys(g2), ['news', 'sport']);
  same('внутри группы — по номеру', ids(g2[0].channels), ['n2', 'n9']);

  var folder = f.createFolder('A');
  f.addMember(folder.id, 'beta');
  f.addMember(folder.id, 'gamma');
  var filtered = f.groupedChannels({ folder: folder.id });
  same('группы папки', groupKeys(filtered), ['sport', 'movies']);
  same('каналы папки', ids(filtered[0].channels), ['beta']);

  var searched = f.groupedChannels({ query: 'gam' });
  same('поиск оставляет одну группу', groupKeys(searched), ['movies']);
  same('поиск оставляет один канал', ids(searched[0].channels), ['gamma']);
  same('неизвестная папка -> нет групп', f.groupedChannels({ folder: 'nope' }), []);
  same('query не строка игнорируется', ids(f.sortedChannels({ query: 5 })), NUMBER_ORDER);
  same('query по группе', ids(f.sortedChannels({ query: 'спорт' })), ['beta']);
}

/* Фикстура для категорийных папок: три категории с новостями (явная
   category, group и имя), спорт, кино и «прочее». Порядок в ростере
   намеренно не совпадает ни с номером, ни с именем. */
function categoryFixture() {
  return [
    { id: 'n-group', num: 20, name: 'Beta', group: 'Новости' },
    { id: 's-one', num: 4, name: 'Match TV' },
    { id: 'n-explicit', num: 10, name: 'Alpha', category: 'news' },
    { id: 'm-one', num: 5, name: 'Кино HD' },
    { id: 'n-name', num: 1, name: 'Euronews' },
    { id: 'o-one', num: 6, name: 'Просто канал' }
  ];
}

function testCategoryFolders(source) {
  var env = makeEnv(source, { channels: categoryFixture() });
  var f = env.folders.create(makeStorage(), {});
  var expected = [
    { id: 'cat:news', key: 'news', name: 'Новости', count: 3 },
    { id: 'cat:sport', key: 'sport', name: 'Спорт', count: 1 },
    { id: 'cat:movies', key: 'movies', name: 'Кино', count: 1 },
    { id: 'cat:other', key: 'other', name: 'Другое', count: 1 }
  ];
  var newsNumber = ['n-name', 'n-explicit', 'n-group'];
  var newsName = ['n-explicit', 'n-group', 'n-name'];
  var folders = f.categoryFolders();
  var groups;
  var captured = null;
  var list;
  var countMatches = folders.length === 4;
  var onlyNews;
  var index;

  same('categoryFolders: порядок таксономии, пустые пропущены', folders, expected);
  for (index = 0; index < folders.length; index++) {
    list = f.sortedChannels({ folder: folders[index].id });
    if (list.length !== folders[index].count) {
      countMatches = false;
    }
  }
  truthy('categoryFolders: count совпадает с размером папки', countMatches);

  /* Повтор id в ростере не должен раздувать счётчик: иначе плитка покажет
     «4», а папка отфильтрует 3 канала, как в categoryMemberIds/allIds. */
  var dupEnv = makeEnv(source, {
    channels: categoryFixture().concat([
      { id: 'n-group', num: 21, name: 'Beta Duplicate', group: 'Новости' }
    ])
  });
  var dupFolders = dupEnv.folders.create(makeStorage(), {}).categoryFolders();
  same('categoryFolders: дубликат id не раздувает счётчик', dupFolders[0],
    { id: 'cat:news', key: 'news', name: 'Новости', count: 3 });
  same('categoryFolders: дубликат id не дублирует папку', dupFolders.length, 4);

  same('cat:news: только новости, порядок number',
    ids(f.sortedChannels({ folder: 'cat:news' })), newsNumber);
  same('cat:sport: только спорт', ids(f.sortedChannels({ folder: 'cat:sport' })),
    ['s-one']);
  same('cat:movies: только кино', ids(f.sortedChannels({ folder: 'cat:movies' })),
    ['m-one']);
  same('cat:other: только прочее', ids(f.sortedChannels({ folder: 'cat:other' })),
    ['o-one']);
  same('cat:kids: пустая категория -> []', f.sortedChannels({ folder: 'cat:kids' }), []);

  list = f.sortedChannels({ folder: 'cat:news' });
  onlyNews = list.length === 3;
  for (index = 0; index < list.length; index++) {
    if (f.assignCategory(list[index]) !== 'news') {
      onlyNews = false;
    }
  }
  truthy('cat:news: каждая запись — news (category, group и имя)', onlyNews);

  same('cat:NEWS без регистра', ids(f.sortedChannels({ folder: 'cat:NEWS' })),
    newsNumber);
  same('CAT:News без регистра', ids(f.sortedChannels({ folder: 'CAT:News' })),
    newsNumber);
  same('cat:news с пробелами', ids(f.sortedChannels({ folder: '  cat:news  ' })),
    newsNumber);

  same('cat: пустой ключ -> []', f.sortedChannels({ folder: 'cat:' }), []);
  same('cat:nope -> []', f.sortedChannels({ folder: 'cat:nope' }), []);
  same('cat без ключа -> []', f.sortedChannels({ folder: 'cat' }), []);
  same('просто news -> []', f.sortedChannels({ folder: 'news' }), []);
  same('cat:nope без групп', f.groupedChannels({ folder: 'cat:nope' }), []);

  f.defineSort('catctx', function (context) {
    captured = context;
    return function () { return 0; };
  });
  f.sortedChannels({ folder: 'CAT:News', sort: 'catctx' });
  same('категорийная папка: контекст сорта', captured && [
    captured.folderId,
    captured.smart,
    captured.folder,
    captured.members
  ], ['cat:news', false, null, ['n-group', 'n-explicit', 'n-name']]);

  captured = null;
  f.sortedChannels({ folder: 'cat:kids', sort: 'catctx' });
  same('известная пустая категория: spec валиден', captured && captured.folderId,
    'cat:kids');
  captured = null;
  f.sortedChannels({ folder: 'cat:nope', sort: 'catctx' });
  same('неизвестный ключ: spec null (фабрика не вызвана)', captured, null);

  groups = f.groupedChannels({ folder: 'cat:news' });
  same('cat:news: ровно одна группа', groupKeys(groups), ['news']);
  same('cat:news: заголовок и каналы группы',
    [groupTitles(groups), ids(groups[0].channels)], [['Новости'], newsNumber]);
  same('cat:kids: групп нет', f.groupedChannels({ folder: 'cat:kids' }), []);

  same('cat:news + name сортирует внутри категории',
    ids(f.sortedChannels({ folder: 'cat:news', sort: 'name' })), newsName);
  same('cat:news + явный number', ids(f.sortedChannels({ folder: 'cat:news', sort: 'number' })),
    newsNumber);
  same('setSort name', f.setSort('name'), true);
  same('cat:news: сохранённый сорт применён',
    ids(f.sortedChannels({ folder: 'cat:news' })), newsName);

  var roster = [
    { id: 'a1', num: 1, name: 'Alpha News' },
    { id: 's1', num: 2, name: 'Match TV' }
  ];
  var liveEnv = makeEnv(source, {});
  var live = liveEnv.folders.create(makeStorage(), {
    channels: function () { return roster; }
  });
  same('categoryFolders: счётчики источника-функции', live.categoryFolders(), [
    { id: 'cat:news', key: 'news', name: 'Новости', count: 1 },
    { id: 'cat:sport', key: 'sport', name: 'Спорт', count: 1 }
  ]);
  roster = roster.concat([{ id: 'a2', num: 3, name: 'Beta News' }]);
  same('categoryFolders: счётчики живые без setChannels', live.categoryFolders(), [
    { id: 'cat:news', key: 'news', name: 'Новости', count: 2 },
    { id: 'cat:sport', key: 'sport', name: 'Спорт', count: 1 }
  ]);
  live.setChannels([{ id: 'only', num: 1, name: 'Кино HD' }]);
  same('categoryFolders: setChannels меняет счётчики', live.categoryFolders(), [
    { id: 'cat:movies', key: 'movies', name: 'Кино', count: 1 }
  ]);

  var emptyEnv = makeEnv(source, { channels: [] });
  same('categoryFolders: пустой ростер', emptyEnv.folders.create(makeStorage(), {})
    .categoryFolders(), []);
}

function testFavoritesInterop(source) {
  var env = makeEnv(source);
  var storage = makeStorage();
  var fav = env.favorites.create(storage, {});
  var f = env.folders.create(storage, { favorites: fav });

  same('favoritesKey совпадает', env.folders.favoritesKey, 'orbit.favorites.v1');
  same('defaultKey отдельный', env.folders.defaultKey, 'orbit.folders.v1');

  fav.add('beta');
  same('живой инстанс виден сразу', f.getSmartFolder('favorites').members, ['beta']);
  same('add через папки', f.addMember('favorites', 'alpha'), true);
  same('тот же инстанс увидел add', fav.has('alpha'), true);
  same('порядок избранного', fav.list(), ['beta', 'alpha']);
  same('ключ избранного — общий',
    JSON.parse(storage.data['orbit.favorites.v1']).ids, ['beta', 'alpha']);
  same('hasMember избранного', f.hasMember('favorites', 'alpha'), true);
  same('remove через папки', f.removeMember('favorites', 'beta'), true);
  same('тот же инстанс увидел remove', fav.has('beta'), false);
  same('getMembers избранного', f.getMembers('favorites'), ['alpha']);

  var storage2 = makeStorage();
  var fav2 = env.favorites.create(storage2, {});
  fav2.add('gamma');
  var f2 = env.folders.create(storage2, {});
  same('без переданного инстанса читается тот же ключ',
    f2.getSmartFolder('favorites').members, ['gamma']);

  var storage3 = makeStorage();
  var fav3 = env.favorites.create(storage3, {});
  fav3.add('alpha');
  var f3 = env.folders.create(storage3, { favorites: fav3 });
  f3.createFolder('X');
  same('запись папок не затирает избранное',
    env.favorites.create(storage3, {}).list(), ['alpha']);
  same('папки лежат под своим ключом',
    JSON.parse(storage3.data['orbit.folders.v1']).v, 1);
}

function testPersistence(source) {
  var env = makeEnv(source);
  var storage = makeStorage();
  var f = env.folders.create(storage, {});
  var cinema = f.createFolder('Кино');
  var sport = f.createFolder('Спорт');

  same('id папок', [cinema.id, sport.id], ['f1', 'f2']);
  f.addMember('f1', 'beta');
  f.addMember('f1', 'alpha');
  f.addMember('f2', 'gamma');
  f.moveMember('f1', 'alpha', -1);
  f.moveFolderDown('f1');
  f.touch('gamma');
  f.touch('beta');
  same('rename перед сохранением', f.renameFolder('f1', 'Кинозал'), true);
  same('setSort перед сохранением', f.setSort('name'), true);
  same('addMember перед перезагрузкой', f.addMember('f2', 'delta'), true);

  var saved = JSON.parse(storage.data['orbit.folders.v1']);
  same('схема v1', saved.v, 1);
  same('seq сохранён', saved.seq, 3);
  same('порядок папок сохранён', ids(saved.folders), ['f2', 'f1']);
  same('order сохранён', [saved.folders[0].order, saved.folders[1].order], [0, 1]);
  same('члены f1 сохранены', saved.folders[1].members, ['alpha', 'beta']);
  same('recent сохранён', saved.recent, ['beta', 'gamma']);
  same('sort сохранён', saved.sort, 'name');

  var reloaded = env.folders.create(storage, {});
  same('папки после перезагрузки', reloaded.getFolders(), f.getFolders());
  same('имя после перезагрузки', reloaded.getFolder('f1').name, 'Кинозал');
  same('поздний член после перезагрузки', reloaded.getMembers('f2'),
    ['gamma', 'delta']);
  same('члены после перезагрузки', reloaded.getMembers('f1'), ['alpha', 'beta']);
  same('recent после перезагрузки', reloaded.getRecent(), ['beta', 'gamma']);
  same('sort после перезагрузки', reloaded.getSort(), 'name');
  same('seq продолжается', reloaded.createFolder('Новый').id, 'f3');

  same('clearRecent считает', reloaded.clearRecent(), 2);
  same('clearRecent сохранён', env.folders.create(storage, {}).getRecent(), []);

  var sortStorage = makeStorage();
  var f4 = env.folders.create(sortStorage, {});
  env.folders.defineSort('globalpersist', function () {
    return compareIdAsc;
  });
  same('глобальный сорт выбран', f4.setSort('globalpersist'), true);
  same('глобальный сорт восстановлен',
    env.folders.create(sortStorage, {}).getSort(), 'globalpersist');

  var localStorage2 = makeStorage();
  var f5 = env.folders.create(localStorage2, {});
  f5.defineSort('localonly', function () { return compareIdAsc; });
  same('локальный сорт выбран', f5.setSort('localonly'), true);
  same('локальный сорт не восстанавливается',
    env.folders.create(localStorage2, {}).getSort(), 'number');

  var renameStorage = makeStorage();
  var f6 = env.folders.create(renameStorage, {});
  var renamed = f6.createFolder('Старое');
  same('rename сохранён сразу', f6.renameFolder(renamed.id, 'Новое'), true);
  same('имя видно новому инстансу',
    env.folders.create(renameStorage, {}).getFolder(renamed.id).name, 'Новое');
}

function testSanitize(source) {
  var env = makeEnv(source);
  var broken = makeStorage({ 'orbit.folders.v1': '{not json' });
  same('битый JSON -> пусто', env.folders.create(broken, {}).getFolders(), []);

  var oldVersion = makeStorage({
    'orbit.folders.v1': JSON.stringify({ v: 0, folders: [{ id: 'f1', name: 'Old' }] })
  });
  same('чужая версия схемы -> пусто', env.folders.create(oldVersion, {}).getFolders(), []);

  var shapeStorage = makeStorage({
    'orbit.folders.v1': JSON.stringify({ v: 1, folders: 'nope', recent: 'nope' })
  });
  same('неверные формы -> пусто', env.folders.create(shapeStorage, {}).getFolders(), []);

  var noisy = makeStorage({
    'orbit.folders.v1': JSON.stringify({
      v: 1,
      seq: 1,
      sort: 'bogus',
      folders: [
        { id: 'f2', name: 'B', order: 9, members: ['a', 'a', null, 'b'] },
        { id: 'f1', name: 'A', order: 2, members: 'x' },
        { id: 'f1', name: 'dupe', order: 0 },
        { id: 'all', name: 'smart', order: 0 },
        { id: 'Favorites', name: 'smart upper', order: 0 },
        { id: '', name: 'empty', order: 0 },
        { id: 'f3', name: '', order: 0 },
        'junk',
        { id: 'f4', name: 'C' }
      ],
      recent: ['r1', 'r1', '', null, 'r2']
    })
  });
  var n = env.folders.create(noisy, {});
  same('дубликаты и мусор папок отброшены', ids(n.getFolders()), ['f1', 'f4', 'f2']);
  same('order нормализован', [
    n.getFolder('f1').order,
    n.getFolder('f4').order,
    n.getFolder('f2').order
  ], [0, 1, 2]);
  same('члены продублированы и почищены', n.getMembers('f2'), ['a', 'b']);
  same('members не массив -> пусто', n.getMembers('f1'), []);
  same('recent почищен', n.getRecent(), ['r1', 'r2']);
  same('неизвестный sort -> number', n.getSort(), 'number');
  same('seq поднят выше максимального id', n.createFolder('New').id, 'f5');

  var limited = makeStorage({
    'orbit.folders.v1': JSON.stringify({ v: 1, recent: ['a', 'b', 'c', 'd'] })
  });
  var lf = env.folders.create(limited, { recentLimit: 2 });
  same('recent обрезан при загрузке', lf.getRecent(), ['a', 'b']);
  lf.touch('d');
  same('recent обрезан при touch', lf.getRecent(), ['d', 'a']);

  var manyMembers = [];
  var index;
  for (index = 0; index < 520; index++) {
    manyMembers.push('m' + index);
  }
  var memberStorage = makeStorage({
    'orbit.folders.v1': JSON.stringify({
      v: 1,
      folders: [{ id: 'f1', name: 'Many', order: 0, members: manyMembers }]
    })
  });
  var mf = env.folders.create(memberStorage, {});
  same('членов не больше 500', [mf.getMembers('f1').length, mf.getMembers('f1')[499]],
    [500, 'm499']);

  var manyFolders = [];
  for (index = 0; index < 60; index++) {
    manyFolders.push({ id: 'f' + (index + 1), name: 'F' + (index + 1), order: index });
  }
  var folderStorage = makeStorage({
    'orbit.folders.v1': JSON.stringify({ v: 1, folders: manyFolders })
  });
  var ff = env.folders.create(folderStorage, {});
  same('папок не больше 50', ff.getFolders().length, 50);

  var shapes = [null, [], 'text', 5, { v: 1, folders: [{ id: 5 }] }];
  var shapesOk = true;
  for (index = 0; index < shapes.length; index++) {
    var shape = makeStorage({ 'orbit.folders.v1': JSON.stringify(shapes[index]) });
    if (env.folders.create(shape, {}).getFolders().length !== 0) {
      shapesOk = false;
    }
  }
  truthy('разные чужие формы -> пусто', shapesOk);
}

function testStorageFailures(source) {
  var env = makeEnv(source);

  var denied = makeStorage();
  denied.failGet = true;
  var df = env.folders.create(denied, {});
  same('getItem бросил -> пусто', df.getFolders(), []);
  var dfolder = df.createFolder('X');
  same('getItem бросил: память работает',
    [dfolder.id, df.getFolders().length, hasKey(denied, 'orbit.folders.v1')],
    ['f1', 1, true]);

  var quota = makeStorage();
  quota.failSet = true;
  var qf = env.folders.create(quota, {});
  var qfolder = qf.createFolder('Q');
  same('setItem бросил: память работает',
    [qfolder.id, qf.getFolders().length, hasKey(quota, 'orbit.folders.v1')],
    ['f1', 1, false]);
  quota.failSet = false;
  same('после восстановления quota запись проходит', qf.addMember(qfolder.id, 'beta'), true);
  same('состояние записалось целиком',
    [JSON.parse(quota.data['orbit.folders.v1']).folders.length,
      JSON.parse(quota.data['orbit.folders.v1']).folders[0].members],
    [1, ['beta']]);

  var mem = env.folders.create(null, {});
  var mfolder = mem.createFolder('M');
  same('null storage: память',
    [mfolder.id, mem.addMember(mfolder.id, 'beta'), mem.getMembers(mfolder.id)],
    ['f1', true, ['beta']]);
  mem.touch('alpha');
  same('null storage: recent', mem.getRecent(), ['alpha']);

  var bare = {
    data: { 'orbit.folders.v1': 5 },
    getItem: function (name) {
      return Object.prototype.hasOwnProperty.call(this.data, name) ? this.data[name] : null;
    },
    setItem: function (name, value) {
      this.data[name] = String(value);
    }
  };
  same('не-строка в storage -> пусто', env.folders.create(bare, {}).getFolders(), []);
}

function testChannelsAndCopies(source) {
  var channels = fixtureChannels();
  var env = makeEnv(source, { channels: channels });
  var f = env.folders.create(makeStorage(), {});
  var snapshot = JSON.stringify(channels);
  var folder = f.createFolder('A');
  f.addMember(folder.id, 'beta');
  f.addMember(folder.id, 'gamma');
  var memberSnapshot = JSON.stringify(f.getMembers(folder.id));

  f.sortedChannels({ sort: 'number' });
  f.sortedChannels({ sort: 'name' });
  f.sortedChannels({ sort: 'category' });
  f.sortedChannels({ folder: folder.id, sort: 'manual' });
  f.touch('beta');
  f.sortedChannels({ sort: 'recent' });

  same('исходный массив каналов не мутирован', JSON.stringify(channels), snapshot);
  same('порядок исходного массива цел', ids(channels), ['beta', 'alpha', 'gamma', 'delta']);
  same('члены папки не мутированы', JSON.stringify(f.getMembers(folder.id)), memberSnapshot);

  var first = f.sortedChannels({});
  var second = f.sortedChannels({});
  same('каждый вызов возвращает новый массив', first === second, false);
  first.push({ id: 'evil' });
  same('мутация результата не влияет на следующие вызовы',
    ids(f.sortedChannels({})), NUMBER_ORDER);

  var channel = { id: 'safe', name: 'Кино', group: 'Кино' };
  var before = JSON.stringify(channel);
  f.assignCategory(channel);
  same('assignCategory не пишет в канал', JSON.stringify(channel), before);

  same('setChannels массивом', f.setChannels([
    { id: 'z', num: 1, name: 'Zed' }
  ]), true);
  same('setChannels сменил ростер', f.getSmartFolder('all').members, ['z']);
  same('setChannels мусор отклонён', [
    f.setChannels('nope'),
    f.setChannels(null),
    f.setChannels({})
  ], [false, false, false]);
  same('ростер не изменился после мусора', f.getSmartFolder('all').members, ['z']);

  var env2 = makeEnv(source, { channels: [] });
  var f2 = env2.folders.create(makeStorage(), {
    channels: function () { return fixtureChannels(); }
  });
  same('ростер-функция', f2.getSmartFolder('all').members,
    ['beta', 'alpha', 'gamma', 'delta']);
}

function testEs5(source) {
  check(source.indexOf('=>') < 0, 'ES5: нет стрелок');
  check(!/(^|[^\w$])(let|const)\s+[A-Za-z_$]/.test(source), 'ES5: нет let/const');
  check(!/\bclass\s+[A-Za-z_$]/.test(source), 'ES5: нет class');
  check(source.indexOf('`') < 0, 'ES5: нет шаблонных строк');
  check(!/\bPromise\b/.test(source), 'ES5: нет Promise');
  check(!/\bObject\.assign\b/.test(source), 'ES5: нет Object.assign');
  check(!/\bArray\.from\b/.test(source), 'ES5: нет Array.from');
  check(!/\bNumber\.(isFinite|isInteger|isNaN)\b/.test(source), 'ES5: нет Number.is*');
  check(!/\.(includes|startsWith|endsWith|findIndex)\(/.test(source),
    'ES5: нет String/Array ES6-методов');
  check(!/\bMap\b/.test(source) && !/\bSet\b/.test(source), 'ES5: нет Map/Set');
}

/* ---------------------------------------------------------------------------
 * Набор
 * ------------------------------------------------------------------------ */

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];
  testModuleShape(source);
  testDefaults(source);
  testCrud(source);
  testMembership(source);
  testCategories(source);
  testRealRoster(source);
  testSorts(source);
  testGrouped(source);
  testCategoryFolders(source);
  testFavoritesInterop(source);
  testPersistence(source);
  testSanitize(source);
  testStorageFailures(source);
  testChannelsAndCopies(source);
  testEs5(source);
  return { checks: checks, passed: passed, failed: failed, failures: failures };
}

function printSummary(result) {
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', checks: ' + result.checks);
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждый мутант обязан уронить хотя бы одну проверку.
 * ------------------------------------------------------------------------ */

var MUTATIONS = [
  {
    name: 'getFolders отдаёт внутренний массив',
    search: '      return out;\n    }\n\n    function smartFolderCopy(id) {',
    replace: '      return state.folders;\n    }\n\n    function smartFolderCopy(id) {'
  },
  {
    name: 'getMembers отдаёт внутренний массив',
    search: '      folder = findFolder(toId(folderId));\n' +
      '      return folder ? folder.members.slice(0) : [];',
    replace: '      folder = findFolder(toId(folderId));\n' +
      '      return folder ? folder.members : [];'
  },
  {
    name: 'addMember не дедуплицирует',
    search: '      if (indexOfId(folder.members, id) >= 0) {\n' +
      '        return true;\n' +
      '      }',
    replace: '      if (false) {\n' +
      '        return true;\n' +
      '      }'
  },
  {
    name: 'стабильная сортировка берёт правый элемент при равенстве',
    search: '          if (compare(list[left], list[right]) <= 0) {',
    replace: '          if (compare(list[left], list[right]) < 0) {'
  },
  {
    name: 'сортировка мутирует исходный массив',
    search: '      stableSort(list, makeComparator(sortName, spec, numbers, categoryById));',
    replace: '      stableSort(raw, makeComparator(sortName, spec, numbers, categoryById));'
  },
  {
    name: 'явная category игнорируется',
    search: '    explicit = normalizeCategoryId(channel.category);\n' +
      '    if (explicit) {\n' +
      '      return explicit;\n' +
      '    }',
    replace: '    explicit = normalizeCategoryId(channel.category);\n' +
      '    if (false) {\n' +
      '      return explicit;\n' +
      '    }'
  },
  {
    name: 'Федеральные больше не news',
    search: "      if (keywordHit(text, 'федеральн')) {\n" +
      "        return 'news';\n" +
      '      }',
    replace: "      if (false) {\n" +
      "        return 'news';\n" +
      '      }'
  },
  {
    name: 'ключевые слова имени игнорируются',
    search: "    text = normalizeSearch((typeof channel.name === 'string' ? channel.name : '') +\n" +
      "      ' ' + (typeof channel.id === 'string' ? channel.id : ''));\n" +
      '    result = categoryFromText(text);\n' +
      '    if (result) {\n' +
      '      return result;\n' +
      '    }',
    replace: "    text = normalizeSearch((typeof channel.name === 'string' ? channel.name : '') +\n" +
      "      ' ' + (typeof channel.id === 'string' ? channel.id : ''));\n" +
      '    result = categoryFromText(text);\n' +
      '    if (false) {\n' +
      '      return result;\n' +
      '    }'
  },
  {
    name: 'country-фолбэк категории убран',
    search: '    result = categoryFromText(normalizeSearch(channel.country));\n' +
      '    if (result) {\n' +
      '      return result;\n' +
      '    }',
    replace: '    result = categoryFromText(normalizeSearch(channel.country));\n' +
      '    if (false) {\n' +
      '      return result;\n' +
      '    }'
  },
  {
    name: 'чужой ключ избранного',
    search: "  var FAVORITES_KEY = 'orbit.favorites.v1';",
    replace: "  var FAVORITES_KEY = 'orbit.folders.fav.v1';"
  },
  {
    name: 'ключ папок совпал с ключом избранного',
    search: "  var DEFAULT_KEY = 'orbit.folders.v1';",
    replace: "  var DEFAULT_KEY = 'orbit.favorites.v1';"
  },
  {
    name: 'чужая версия схемы принимается',
    search: '    if (!isObject(data) || data.v !== SCHEMA) {',
    replace: '    if (!isObject(data)) {'
  },
  {
    name: 'дубликаты id папок при загрузке сохраняются',
    search: '      if (!id || hasOwn(SMART_IDS, id.toLowerCase()) || hasOwn(seen, id)) {',
    replace: '      if (!id || hasOwn(SMART_IDS, id.toLowerCase())) {'
  },
  {
    name: 'зарезервированные id умных папок принимаются',
    search: '      if (!id || hasOwn(SMART_IDS, id.toLowerCase()) || hasOwn(seen, id)) {',
    replace: '      if (!id || hasOwn(seen, id)) {'
  },
  {
    name: 'дубликаты членов при загрузке сохраняются',
    search: '      if (id && indexOfId(out, id) < 0) {',
    replace: '      if (id) {'
  },
  {
    name: 'touch оставляет дубликат',
    search: '      if (index > 0) {\n' +
      '        state.recent.splice(index, 1);\n' +
      '      }',
    replace: '      if (false) {\n' +
      '        state.recent.splice(index, 1);\n' +
      '      }'
  },
  {
    name: 'лимит recent не работает',
    search: '      while (state.recent.length > recentLimit) {',
    replace: '      while (false) {'
  },
  {
    name: 'manual сортирует по номеру, а не по членству',
    search: '      var ai = memberOrder(context, a);\n' +
      '      var bi = memberOrder(context, b);',
    replace: '      var ai = channelNumber(context, a);\n' +
      '      var bi = channelNumber(context, b);'
  },
  {
    name: 'неизвестная папка показывает все каналы',
    search: '      folder = findFolder(id);\n' +
      '      if (!folder) {\n' +
      '        return null;\n' +
      '      }',
    replace: '      folder = findFolder(id);\n' +
      '      if (!folder) {\n' +
      "        return { id: 'all', smart: true, members: allIds() };\n" +
      '      }'
  },
  {
    name: 'query игнорируется',
    search: '        if (query && searchText(item).indexOf(query) < 0) {',
    replace: '        if (false) {'
  },
  {
    name: 'rename не сохраняется',
    search: '      if (folder.name !== normalized) {\n' +
      '        folder.name = normalized;\n' +
      '        saveState();\n' +
      '      }',
    replace: '      if (folder.name !== normalized) {\n' +
      '        folder.name = normalized;\n' +
      '      }'
  },
  {
    name: 'addMember не сохраняется',
    search: '      folder.members.push(id);\n' +
      '      saveState();\n' +
      '      return true;',
    replace: '      folder.members.push(id);\n' +
      '      return true;'
  },
  {
    name: 'setSort принимает неизвестный сорт',
    search: '      if (!normalized || !findFactory(normalized)) {',
    replace: '      if (!normalized) {'
  },
  {
    name: 'seq не поднимается выше максимального id',
    search: '    if (state.seq <= maxSeq) {',
    replace: '    if (false) {'
  },
  {
    name: 'order папок не нормализуется',
    search: '      decorated[index].folder.order = index;',
    replace: '      decorated[index].folder.order = decorated[index].order;'
  },
  {
    name: 'clearRecent не сохраняется',
    search: '      state.recent = [];\n' +
      '      saveState();\n' +
      '      return removed;',
    replace: '      state.recent = [];\n' +
      '      return removed;'
  },
  {
    name: 'addMember не делегирует избранному',
    search: "      if (normalized === 'favorites') {\n" +
      '        return favoriteAdd(id);\n' +
      '      }',
    replace: "      if (normalized === 'favorites') {\n" +
      '        return false;\n' +
      '      }'
  },
  {
    name: 'categoryFolders показывает пустые категории',
    search: '        if (counts[key]) {',
    replace: '        if (true) {'
  },
  {
    name: 'categoryFolders идёт против порядка таксономии',
    search: '      for (index = 0; index < CATEGORIES.length; index++) {\n' +
      '        key = CATEGORIES[index];\n' +
      '        if (counts[key]) {',
    replace: '      for (index = CATEGORIES.length - 1; index >= 0; index--) {\n' +
      '        key = CATEGORIES[index];\n' +
      '        if (counts[key]) {'
  },
  {
    name: 'categoryFolders теряет префикс cat:',
    search: '            id: CATEGORY_PREFIX + key,',
    replace: '            id: key,'
  },
  {
    name: 'categoryFolders отдаёт ключ вместо подписи',
    search: '            name: categoryLabel(key),',
    replace: '            name: key,'
  },
  {
    name: 'categoryFolders считает всё как other',
    search: '        key = assignCategory(list[index]);\n' +
      '        if (!hasOwn(counts, key)) {',
    replace: "        key = 'other';\n" +
      '        if (!hasOwn(counts, key)) {'
  },
  {
    name: 'categoryFolders кэширует счётчики навсегда',
    search: '    function categoryFolders() {\n' +
      '      var list = channelList();',
    replace: '    function categoryFolders() {\n' +
      '      if (state.categoryFolderCache) {\n' +
      '        return state.categoryFolderCache.slice(0);\n' +
      '      }\n' +
      '      state.categoryFolderCache = buildCategoryFolders();\n' +
      '      return state.categoryFolderCache.slice(0);\n' +
      '    }\n' +
      '\n' +
      '    function buildCategoryFolders() {\n' +
      '      var list = channelList();'
  },
  {
    name: 'categoryFolders считает дубликаты id',
    search: '        id = channelIdOf(list[index]);\n' +
      '        if (hasOwn(seen, id)) { continue; }\n' +
      '        seen[id] = true;\n',
    replace: '        id = channelIdOf(list[index]);\n'
  },
  {
    name: 'категорийная папка показывает все каналы',
    search: '          members: categoryMemberIds(category)',
    replace: '          members: allIds()'
  },
  {
    name: 'categoryMemberIds не фильтрует по категории',
    search: '        if (hasOwn(seen, id) || assignCategory(item) !== key) {',
    replace: '        if (hasOwn(seen, id)) {'
  },
  {
    name: 'категорийный id без учёта регистра',
    search: '      category = categoryKeyFromId(lower);',
    replace: '      category = categoryKeyFromId(id);'
  },
  {
    name: 'неизвестный ключ категории принимается',
    search: "    return hasOwn(CATEGORY_LABELS, key) ? key : '';",
    replace: '    return key;'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed +
    ' failed, ' + base.checks + ' checks');
  if (base.failed !== 0) { ok = false; }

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
      console.log('SABOTAGE PASS: ' + mutation.name +
        ' (suite throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (caught) {
      console.log('    e.g. ' + result.failures.slice(0, 2).join('; '));
    } else {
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
