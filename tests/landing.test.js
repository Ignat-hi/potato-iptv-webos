/*
 * tests/landing.test.js — проверка js/landing.js: главный экран (landing/home).
 * DOM-тесты на jsdom: разметка, пустые состояния, навигация по зонам,
 * отображение действий, сохранение фокуса при refresh, часы и защита от
 * мусорных зависимостей.
 *
 * Запуск:  node tests/landing.test.js ./js/landing.js [путь-к-jsdom]
 * Саботаж: node tests/landing.test.js ./js/landing.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * jsdom ищется в аргументе, затем в NODE_PATH ('jsdom'), затем в
 * %TEMP%\orbit-domtest\node_modules\jsdom. Тесты в .ipk не попадают.
 * Тесты исполняются на node; js/landing.js — strict ES5 для webOS 3.0.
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

var MODULE_PATH = path.resolve(POSITIONAL[0] || './js/landing.js');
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
  console.error('  node tests/landing.test.js ./js/landing.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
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

function printSummary(result) {
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('FAIL ' + result.failures[index]);
  }
  console.log('');
  console.log(result.passed + ' passed, ' + result.failed + ' failed, ' +
    result.checks + ' checks');
}

/* ---------------------------------------------------------------------------
 * DOM-помощники
 * ------------------------------------------------------------------------ */
function host(win) {
  var el = win.document.createElement('div');
  win.document.body.appendChild(el);
  return el;
}

function q(root, selector) {
  return root.querySelector(selector);
}

function qa(root, selector) {
  return Array.prototype.slice.call(root.querySelectorAll(selector));
}

function textList(root, selector) {
  var nodes = qa(root, selector);
  var out = [];
  var i;
  for (i = 0; i < nodes.length; i++) {
    out.push(nodes[i].textContent);
  }
  return out;
}

function attrList(root, selector, name) {
  var nodes = qa(root, selector);
  var out = [];
  var i;
  for (i = 0; i < nodes.length; i++) {
    out.push(nodes[i].getAttribute(name));
  }
  return out;
}

function focused(root) {
  return q(root, '.is-focused');
}

function focusTriple(el) {
  if (!el) {
    return null;
  }
  return [
    el.getAttribute('data-zone'),
    Number(el.getAttribute('data-index')),
    el.getAttribute('data-id')
  ];
}

function railX(el) {
  var match;
  if (!el || !el.style) {
    return null;
  }
  match = /translate3d\((-?\d+)px/.exec(String(el.style.transform));
  return match ? Number(match[1]) : null;
}

function press(api, code) {
  return api.key({ keyCode: code });
}

function copyDeps(deps) {
  var out = {};
  var name;
  deps = deps || {};
  for (name in deps) {
    if (Object.prototype.hasOwnProperty.call(deps, name)) {
      out[name] = deps[name];
    }
  }
  return out;
}

function makeMounter(LANDING, win) {
  return function (deps) {
    var box = host(win);
    var copy = copyDeps(deps);
    if (!Object.prototype.hasOwnProperty.call(copy, 'tickMs')) {
      copy.tickMs = 0;
    }
    var api = LANDING.mount(box, copy);
    return { box: box, api: api, root: api ? api.el : null };
  };
}

/* ---------------------------------------------------------------------------
 * фикстуры: понедельник, 7 декабря 2026, 09:05 (локальное время)
 * ------------------------------------------------------------------------ */
var MIN = 60000;
var NOW = new Date(2026, 11, 7, 9, 5, 0).getTime();
var HERO_START = new Date(2026, 11, 7, 8, 35, 0).getTime();
var HERO_STOP = new Date(2026, 11, 7, 9, 35, 0).getTime();

var CHANNELS = [
  { id: 'demo2', num: 2, name: 'DEMO BIPBOP', group: 'Демо' },
  {
    id: 'ntv',
    num: 4,
    name: 'НТВ',
    group: 'Федеральные',
    epg: {
      now: { title: 'Новости', start: HERO_START, stop: HERO_STOP, channelId: 'ntv' },
      next: { title: 'Сериал', start: HERO_STOP, stop: HERO_STOP + 30 * MIN }
    }
  },
  { id: 'one', num: 1, name: 'ПЕРВЫЙ', group: 'Демо', epgId: 'demo1' },
  { id: 'sport', num: 12, name: 'Спорт ТВ', group: 'Спорт' },
  { id: 'kids', num: 7, name: 'Детский', group: 'Дети' },
  { id: 'doc', num: 9, name: 'Доку', group: 'Документальные' }
];

var EPG = {
  channels: [],
  programmes: [
    { channel: 'demo1', start: HERO_START, stop: HERO_START + 20 * MIN, title: 'Начало' },
    { channel: 'demo1', start: NOW - 10 * MIN, stop: NOW + 20 * MIN, title: 'Прямой эфир' },
    { channel: 'demo1', start: NOW + 20 * MIN, stop: NOW + 50 * MIN, title: 'Следующая' },
    { channel: 'demo2', start: NOW - 60 * MIN, stop: NOW + 60 * MIN, title: 'Марафон' },
    { channel: 'demo2', start: NOW - 20 * MIN, stop: NOW + 40 * MIN, title: 'Поздний старт' },
    { channel: 'sport', start: NOW + 5 * MIN, stop: NOW + 35 * MIN, title: 'Позже' },
    null,
    { channel: '', start: NOW, stop: NOW + MIN, title: 'Без канала' },
    { channel: 'doc', start: 'bad', stop: NOW, title: 'Битые времена' }
  ]
};

var FOLDERS = [
  { id: 'news', name: 'Новости', count: 3 },
  { id: 'sport', name: 'Спорт' },
  { id: 'demo', name: 'Демо', count: 2 }
];

var FLAT = [
  { id: 'a', num: 1, name: 'A' },
  { id: 'b', num: 2, name: 'B' },
  { id: 'c', num: 3, name: 'C' }
];

function favorites(ids) {
  return {
    list: function () {
      return ids.slice(0);
    }
  };
}

function manyChannels(count) {
  var out = [];
  var i;
  for (i = 1; i <= count; i++) {
    out.push({ id: 'c' + i, num: i, name: 'КАНАЛ ' + i });
  }
  return out;
}

function fullDeps(extra) {
  var deps = {
    channels: CHANNELS,
    folders: FOLDERS,
    favorites: favorites(['ntv', 'demo2']),
    epg: EPG,
    continueWatching: 'ntv',
    now: NOW
  };
  var name;
  extra = extra || {};
  for (name in extra) {
    if (Object.prototype.hasOwnProperty.call(extra, name)) {
      deps[name] = extra[name];
    }
  }
  return deps;
}

/* ---------------------------------------------------------------------------
 * 1. публичный API и защита контейнера
 * ------------------------------------------------------------------------ */
function checkApi(LANDING, win) {
  var box, api, names, i;
  truthy('window.OrbitLanding существует', !!LANDING && typeof LANDING === 'object');
  truthy('mount — функция', !!LANDING && typeof LANDING.mount === 'function');
  same('mount(null) возвращает null', LANDING.mount(null, {}), null);
  same('mount(undefined) возвращает null', LANDING.mount(undefined), null);
  same('mount({}) без DOM возвращает null', LANDING.mount({}), null);
  same('mount(контейнер без ownerDocument) возвращает null',
    LANDING.mount({ appendChild: function () {} }), null);
  same('mount(контейнер без createElement) возвращает null',
    LANDING.mount({ appendChild: function () {}, ownerDocument: {} }), null);

  box = host(win);
  api = LANDING.mount(box, { now: NOW, tickMs: 0 });
  truthy('mount вернул экземпляр', !!api);
  if (!api) {
    return;
  }
  same('el — корневой .landing', api.el, q(box, '.landing'));
  names = ['key', 'move', 'activate', 'back', 'focus', 'refresh', 'setNow', 'destroy'];
  for (i = 0; i < names.length; i++) {
    truthy('метод ' + names[i] + ' — функция', typeof api[names[i]] === 'function');
  }
  api.destroy();
}

/* ---------------------------------------------------------------------------
 * 2. пустой экран: состояния, клавиши, действия
 * ------------------------------------------------------------------------ */
function checkEmpty(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var one = mountIn({ now: NOW });
  var box = one.box;
  var root = q(box, '.landing');
  truthy('пустой mount отрисовал корень', !!root);
  if (!root) {
    return;
  }
  same('корень — main', root.getAttribute('role'), 'main');
  same('корень подписан', root.getAttribute('aria-label'), 'Главная');
  same('маркер экрана', root.getAttribute('data-screen'), 'landing');
  same('часы пустого экрана', q(box, '.ld-clock').textContent, '09:05');
  same('дата пустого экрана', q(box, '.ld-date').textContent, 'понедельник, 7 декабря');
  same('заголовок', q(box, '.ld-title').textContent, 'ГЛАВНАЯ');
  same('три быстрых клавиши', qa(box, '.ld-key').length, 3);
  same('подписи быстрых клавиш', textList(box, '.ld-key-label'),
    ['Поиск', 'Гид', 'Настройки']);
  truthy('в пустом герое нет фокусируемой зоны',
    !q(box, '.ld-hero-card').getAttribute('data-zone'));
  same('заголовок пустого героя', q(box, '.ld-hero-empty-title').textContent,
    'Нет последнего канала');
  same('подпись пустого героя', q(box, '.ld-hero-empty-sub').textContent,
    'Выберите канал в списке — он появится здесь.');
  same('пустое избранное', q(box, '.ld-row-favorites .ld-empty-title').textContent,
    'НЕТ ИЗБРАННЫХ');
  same('пустые папки', q(box, '.ld-row-folders .ld-empty-title').textContent,
    'НЕТ ПАПОК');
  same('пустые каналы', q(box, '.ld-row-channels .ld-empty-title').textContent,
    'НЕТ КАНАЛОВ');
  same('нет билетов', qa(box, '.ld-ticket').length, 0);
  same('нет плиток папок', qa(box, '.ld-folder').length, 0);
  same('нет чипов', qa(box, '.ld-chip').length, 0);
  same('нет прогресса без героя', qa(box, '.ld-progress').length, 0);
  same('счётчики пустого экрана', textList(box, '.ld-stat-num'), ['0', '0', '0']);
  same('подписи счётчиков', textList(box, '.ld-stat-label'),
    ['каналов', 'папок', 'в избранном']);
  same('подсказки пульта', textList(box, '.ld-hint-item'),
    ['Стрелки — выбор', 'OK — открыть', 'BACK — выход']);
  same('бренд в подвале', q(box, '.ld-foot-brand').textContent, 'POTATO IPTV');
  same('стартовый фокус — Поиск', focusTriple(focused(box)), ['quick', 0, 'search']);
  same('фокус ровно один', qa(box, '.is-focused').length, 1);

  /* навигация и действия на пустом экране */
  var changes = [];
  var actions = [];
  var two = mountIn({
    now: NOW,
    onChange: function (payload) { changes.push(payload); },
    onAction: function (action) { actions.push(action); }
  });
  var api = two.api;
  same('на mount onChange молчит', changes.length, 0);

  truthy('RIGHT обработан', press(api, 39));
  same('RIGHT двигает фокус', focusTriple(focused(two.box)), ['quick', 1, 'guide']);
  same('onChange один раз', changes.length, 1);
  same('payload RIGHT', changes[0], { zone: 'quick', index: 1, id: 'guide' });

  truthy('LEFT обработан', press(api, 37));
  same('LEFT вернул фокус', focusTriple(focused(two.box)), ['quick', 0, 'search']);
  same('onChange дважды', changes.length, 2);
  press(api, 37);
  same('LEFT на краю не меняет фокус', focusTriple(focused(two.box)),
    ['quick', 0, 'search']);
  same('LEFT на краю молчит', changes.length, 2);
  press(api, 38);
  same('UP на верхнем краю не меняет фокус', focusTriple(focused(two.box)),
    ['quick', 0, 'search']);
  press(api, 40);
  same('DOWN не уходит в пустые зоны', focusTriple(focused(two.box)),
    ['quick', 0, 'search']);
  same('пустые DOWN/UP молчат', changes.length, 2);

  truthy('OK обработан', press(api, 13));
  same('OK отдал действие поиска', actions[0], { type: 'search' });
  same('activate() тоже отдаёт действие', api.activate(), { type: 'search' });
  same('два действия поиска', actions.length, 2);

  truthy('BACK обработан', press(api, 461));
  same('BACK отдал exit', actions[2], { type: 'exit' });
  truthy('ESC обработан', press(api, 27));
  same('ESC отдал exit', actions[3], { type: 'exit' });
  truthy('BACKSPACE обработан', press(api, 8));
  same('BACKSPACE отдал exit', actions[4], { type: 'exit' });

  same('неизвестная клавиша не перехвачена', press(api, 999), false);
  same('неизвестная клавиша не действие', actions.length, 5);
  same('пустой объект события не перехвачен', api.key({}), false);
  same('без события не перехвачено', api.key(null), false);

  api.key({ which: 39 });
  same('which работает без keyCode', focusTriple(focused(two.box)),
    ['quick', 1, 'guide']);
  same('move возвращает снимок', api.move('left'),
    { zone: 'quick', index: 0, id: 'search' });
  same('move с мусорным направлением не двигает', api.move('sideways'),
    { zone: 'quick', index: 0, id: 'search' });
  same('focus() отдаёт снимок', api.focus(), { zone: 'quick', index: 0, id: 'search' });
}

/* ---------------------------------------------------------------------------
 * 3. полная разметка на фикстурах
 * ------------------------------------------------------------------------ */
function checkRender(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var changes = [];
  var view = mountIn(fullDeps({
    onChange: function (payload) { changes.push(payload); }
  }));
  var box = view.box;
  var api = view.api;
  truthy('полный mount отрисован', !!q(box, '.landing'));
  if (!q(box, '.landing')) {
    return;
  }
  same('на mount с фикстурами onChange молчит', changes.length, 0);

  same('стартовый фокус — герой', focusTriple(focused(box)), ['hero', 0, 'ntv']);
  truthy('карточка героя подсвечена',
    q(box, '.ld-hero-card').classList.contains('is-focused'));
  same('часы фикстур', q(box, '.ld-clock').textContent, '09:05');
  same('дата фикстур', q(box, '.ld-date').textContent, 'понедельник, 7 декабря');
  same('номер героя', q(box, '.ld-hero-num').textContent, '04');
  same('имя героя', q(box, '.ld-hero-name').textContent, 'НТВ');
  same('метка эфира', q(box, '.ld-hero-live').textContent, 'В эфире');
  same('передача героя', q(box, '.ld-hero-now').textContent, 'Новости');
  same('время героя', q(box, '.ld-hero-time').textContent, '08:35–09:35');
  same('кнопка героя', q(box, '.ld-hero-stamp').textContent, 'Смотреть');
  truthy('прогресс включён',
    !q(box, '.ld-progress').classList.contains('is-off'));
  same('прогресс 50%', q(box, '.ld-progress-fill').style.width, '50%');

  same('счётчик каналов', textList(box, '.ld-stat-num'), ['6', '3', '2']);
  same('подписи счётчиков', textList(box, '.ld-stat-label'),
    ['каналов', 'папки', 'в избранном']);

  same('избранное: два билета', qa(box, '.ld-ticket').length, 2);
  same('избранное: порядок номеров', textList(box, '.ld-ticket-num'), ['04', '02']);
  same('избранное: имена', textList(box, '.ld-ticket-name'),
    ['НТВ', 'DEMO BIPBOP']);
  same('избранное: id', attrList(box, '.ld-ticket', 'data-id'), ['ntv', 'demo2']);
  same('избранное: зона', attrList(box, '.ld-ticket', 'data-zone'),
    ['favorites', 'favorites']);
  same('избранное: индексы', attrList(box, '.ld-ticket', 'data-index'), ['0', '1']);

  same('папки: три плитки', qa(box, '.ld-folder').length, 3);
  same('папки: имена', textList(box, '.ld-folder-name'),
    ['Новости', 'Спорт', 'Демо']);
  same('папки: счётчики', textList(box, '.ld-folder-count'), ['3', '1', '2']);
  same('папки: id', attrList(box, '.ld-folder', 'data-id'),
    ['news', 'sport', 'demo']);

  same('каналы: шесть чипов', qa(box, '.ld-chip').length, 6);
  same('каналы: сортировка по номеру', attrList(box, '.ld-chip', 'data-id'),
    ['one', 'demo2', 'ntv', 'kids', 'doc', 'sport']);
  same('каналы: номера', textList(box, '.ld-chip-num'),
    ['01', '02', '04', '07', '09', '12']);
  same('каналы: имена', textList(box, '.ld-chip-name'),
    ['ПЕРВЫЙ', 'DEMO BIPBOP', 'НТВ', 'Детский', 'Доку', 'Спорт ТВ']);
  same('каналы: передачи сейчас', textList(box, '.ld-chip-now'),
    ['Прямой эфир', 'Поздний старт', 'Новости', 'Дети',
      'Документальные', 'Спорт']);

  same('ряды подписаны', textList(box, '.ld-row-label'),
    ['Избранное', 'Папки', 'Сейчас в эфире']);
  same('фокус ровно один', qa(box, '.is-focused').length, 1);
  truthy('нет ссылок на OrbitApp в действиях', typeof win.OrbitApp === 'undefined');

  var action = api.activate();
  same('действие героя', action, {
    type: 'play',
    zone: 'hero',
    index: 0,
    id: 'ntv',
    channel: { id: 'ntv', num: 4, name: 'НТВ', group: 'Федеральные' }
  });
  same('ключи действия', Object.keys(action).sort(),
    ['channel', 'id', 'index', 'type', 'zone']);
  same('ключи канала', Object.keys(action.channel).sort(),
    ['group', 'id', 'name', 'num']);
  same('действие сериализуется', JSON.parse(JSON.stringify(action)), action);
}

/* ---------------------------------------------------------------------------
 * 4. навигация между зонами
 * ------------------------------------------------------------------------ */
function checkNavigation(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var changes = [];
  var view = mountIn(fullDeps({
    onChange: function (payload) { changes.push(payload); }
  }));
  var box = view.box;
  var api = view.api;

  press(api, 40);
  same('DOWN: из героя в избранное', focusTriple(focused(box)),
    ['favorites', 0, 'ntv']);
  same('DOWN: один onChange', changes.length, 1);
  same('DOWN: payload', changes[0], { zone: 'favorites', index: 0, id: 'ntv' });
  truthy('ряд избранного активен',
    q(box, '.ld-row-favorites').classList.contains('is-active'));
  truthy('ряд каналов не активен',
    !q(box, '.ld-row-channels').classList.contains('is-active'));

  press(api, 39);
  same('RIGHT: второй билет', focusTriple(focused(box)),
    ['favorites', 1, 'demo2']);
  same('RIGHT: payload', changes[1], { zone: 'favorites', index: 1, id: 'demo2' });
  press(api, 39);
  same('RIGHT на краю: зажим', focusTriple(focused(box)),
    ['favorites', 1, 'demo2']);
  same('RIGHT на краю молчит', changes.length, 2);

  press(api, 40);
  same('DOWN: в папки с тем же индексом', focusTriple(focused(box)),
    ['folders', 1, 'sport']);
  truthy('ряд папок активен',
    q(box, '.ld-row-folders').classList.contains('is-active'));
  truthy('ряд избранного больше не активен',
    !q(box, '.ld-row-favorites').classList.contains('is-active'));

  press(api, 38);
  same('UP: назад в избранное', focusTriple(focused(box)),
    ['favorites', 1, 'demo2']);
  press(api, 40);
  press(api, 40);
  same('DOWN: в каналы', focusTriple(focused(box)), ['channels', 1, 'demo2']);
  truthy('ряд каналов активен',
    q(box, '.ld-row-channels').classList.contains('is-active'));
  press(api, 40);
  same('DOWN на последнем ряду не уходит', focusTriple(focused(box)),
    ['channels', 1, 'demo2']);

  press(api, 38);
  press(api, 38);
  press(api, 38);
  same('UP: через папки и избранное в герой', focusTriple(focused(box)),
    ['hero', 0, 'ntv']);
  press(api, 37);
  same('LEFT в герое не двигает', focusTriple(focused(box)), ['hero', 0, 'ntv']);
  press(api, 38);
  same('UP: в быстрые клавиши', focusTriple(focused(box)),
    ['quick', 0, 'search']);
  press(api, 38);
  same('UP на верхнем краю', focusTriple(focused(box)), ['quick', 0, 'search']);
  press(api, 40);
  same('DOWN: назад в герой', focusTriple(focused(box)), ['hero', 0, 'ntv']);
  press(api, 40);
  same('DOWN: в избранное с нулевым индексом', focusTriple(focused(box)),
    ['favorites', 0, 'ntv']);
  press(api, 37);
  same('LEFT в избранном на краю', focusTriple(focused(box)),
    ['favorites', 0, 'ntv']);

  same('фокус ровно один после переходов', qa(box, '.is-focused').length, 1);
  truthy('активен не больше одного ряда', qa(box, '.ld-row.is-active').length <= 1);
  same('move(down) возвращает снимок', api.move('down'),
    { zone: 'folders', index: 0, id: 'news' });
}

/* ---------------------------------------------------------------------------
 * 5. пустые зоны пропускаются
 * ------------------------------------------------------------------------ */
function checkSkipEmpty(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var deps = {
    channels: FLAT,
    folders: [],
    favorites: favorites(['a']),
    now: NOW
  };
  var view = mountIn(deps);
  var box = view.box;
  var api = view.api;

  same('без героя старт на каналах', focusTriple(focused(box)), ['channels', 0, 'a']);
  press(api, 38);
  same('UP пропускает пустые папки и герой', focusTriple(focused(box)),
    ['favorites', 0, 'a']);
  press(api, 40);
  same('DOWN пропускает пустые папки', focusTriple(focused(box)),
    ['channels', 0, 'a']);
  press(api, 38);
  press(api, 38);
  same('UP пропускает пустой герой', focusTriple(focused(box)),
    ['quick', 0, 'search']);
  press(api, 40);
  same('DOWN пропускает пустой герой', focusTriple(focused(box)),
    ['favorites', 0, 'a']);
  same('пустые папки подписаны', q(box, '.ld-row-folders .ld-empty-title').textContent,
    'НЕТ ПАПОК');
  truthy('герой пуст', q(box, '.ld-hero-card').classList.contains('is-empty'));
  same('герой не фокусируется', qa(box, '.ld-hero-card').length, 1);
}

/* ---------------------------------------------------------------------------
 * 6. окно ряда: сдвиг рельса
 * ------------------------------------------------------------------------ */
function checkRails(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var channels = manyChannels(10);
  var ids = [];
  var i;
  for (i = 1; i <= 10; i++) {
    ids.push('c' + i);
  }
  var view = mountIn({
    channels: channels,
    folders: [],
    favorites: favorites(ids),
    now: NOW
  });
  var box = view.box;
  var api = view.api;
  var railCh = q(box, '.ld-row-channels .ld-rail');
  var railFav = q(box, '.ld-row-favorites .ld-rail');

  same('старт на каналах', focusTriple(focused(box)), ['channels', 0, 'c1']);
  same('рельс каналов в начале', railX(railCh), 0);

  for (i = 0; i < 7; i++) {
    press(api, 39);
  }
  same('фокус на восьмом чипе', focusTriple(focused(box)), ['channels', 7, 'c8']);
  same('рельс каналов сдвинут на шаг', railX(railCh), -252);
  press(api, 39);
  same('рельс каналов сдвинут на два шага', railX(railCh), -504);
  press(api, 39);
  same('рельс каналов сдвинут на три шага', railX(railCh), -756);
  press(api, 39);
  same('RIGHT на последнем чипе не двигает', focusTriple(focused(box)),
    ['channels', 9, 'c10']);
  same('рельс на краю не двигается', railX(railCh), -756);
  for (i = 0; i < 9; i++) {
    press(api, 37);
  }
  same('рельс каналов вернулся в начало', railX(railCh), 0);

  press(api, 38);
  same('UP в избранное', focusTriple(focused(box)), ['favorites', 0, 'c1']);
  for (i = 0; i < 8; i++) {
    press(api, 39);
  }
  same('избранное: девятый билет', focusTriple(focused(box)), ['favorites', 8, 'c9']);
  same('рельс избранного ещё в начале', railX(railFav), 0);
  press(api, 39);
  same('избранное: десятый билет', focusTriple(focused(box)), ['favorites', 9, 'c10']);
  same('рельс избранного сдвинут', railX(railFav), -192);
  press(api, 39);
  same('RIGHT на последнем билете не двигает', focusTriple(focused(box)),
    ['favorites', 9, 'c10']);
  press(api, 37);
  same('LEFT внутри окна не двигает рельс', railX(railFav), -192);
  for (i = 0; i < 8; i++) {
    press(api, 37);
  }
  same('рельс избранного вернулся', railX(railFav), 0);
}

/* ---------------------------------------------------------------------------
 * 7. действия: типы, адресация, приоритет, падения обработчиков
 * ------------------------------------------------------------------------ */
function checkActions(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var calls;
  function spyMap() {
    calls = { play: [], folder: [], search: [], guide: [], settings: [], exit: [], fallback: [] };
    return {
      play: function (a) { calls.play.push(a); },
      folder: function (a) { calls.folder.push(a); },
      search: function (a) { calls.search.push(a); },
      guide: function (a) { calls.guide.push(a); },
      settings: function (a) { calls.settings.push(a); },
      exit: function (a) { calls.exit.push(a); }
    };
  }
  var view = mountIn(fullDeps({
    actions: spyMap(),
    onAction: function (a) { calls.fallback.push(a); }
  }));
  var box = view.box;
  var api = view.api;

  var a = api.activate();
  same('герой: play', a, {
    type: 'play', zone: 'hero', index: 0, id: 'ntv',
    channel: { id: 'ntv', num: 4, name: 'НТВ', group: 'Федеральные' }
  });
  same('actions.play получил действие', calls.play[0], a);
  same('onAction не зовётся при наличии обработчика', calls.fallback.length, 0);

  press(api, 13);
  same('OK повторяет play', calls.play.length, 2);

  press(api, 40);
  press(api, 39);
  a = api.activate();
  same('избранное: play', a, {
    type: 'play', zone: 'favorites', index: 1, id: 'demo2',
    channel: { id: 'demo2', num: 2, name: 'DEMO BIPBOP', group: 'Демо' }
  });
  same('actions.play из избранного', calls.play.length, 3);

  press(api, 40);
  a = api.activate();
  same('папка: folder', a, {
    type: 'folder', zone: 'folders', index: 1, id: 'sport',
    folder: { id: 'sport', name: 'Спорт', count: 1 }
  });
  same('actions.folder получил действие', calls.folder.length, 1);

  press(api, 40);
  a = api.activate();
  same('канал: play с зоной channels', a.zone, 'channels');
  same('канал: индекс', a.index, 1);
  same('канал: id', a.id, 'demo2');
  same('actions.play из каналов', calls.play.length, 4);

  press(api, 38);
  press(api, 38);
  press(api, 38);
  press(api, 38);
  same('фокус на Поиске', focusTriple(focused(box)), ['quick', 0, 'search']);
  same('Поиск: действие', api.activate(), { type: 'search' });
  press(api, 39);
  same('Гид: действие', api.activate(), { type: 'guide' });
  press(api, 39);
  same('Настройки: действие', api.activate(), { type: 'settings' });
  same('actions.search', calls.search.length, 1);
  same('actions.guide', calls.guide.length, 1);
  same('actions.settings', calls.settings.length, 1);
  same('onAction так и не позван', calls.fallback.length, 0);

  same('back() отдаёт exit', api.back(), { type: 'exit' });
  same('actions.exit', calls.exit.length, 1);
  press(api, 461);
  same('BACK повторяет exit', calls.exit.length, 2);
  same('back не уходит в onAction', calls.fallback.length, 0);

  /* actions важнее onAction; отсутствующий тип проваливается в onAction */
  var playCalls = [];
  var fallback = [];
  var pref = mountIn(fullDeps({
    actions: { play: function (a) { playCalls.push(a); } },
    onAction: function (a) { fallback.push(a); }
  }));
  pref.api.activate();
  same('actions.play выигрывает у onAction', playCalls.length, 1);
  same('onAction не зовётся при play', fallback.length, 0);
  pref.api.destroy();

  var onlyFallback = [];
  var fb = mountIn(fullDeps({
    actions: {},
    onAction: function (a) { onlyFallback.push(a); }
  }));
  fb.api.activate();
  same('пустая карта actions отдаёт onAction', onlyFallback.length, 1);
  same('onAction получил play', onlyFallback[0].type, 'play');
  fb.api.destroy();

  var guideCalls = [];
  var mixedFallback = [];
  var mixed = mountIn(fullDeps({
    actions: { guide: function (a) { guideCalls.push(a); } },
    onAction: function (a) { mixedFallback.push(a); }
  }));
  mixed.api.activate();
  same('недостающий play уходит в onAction', mixedFallback.length, 1);
  press(mixed.api, 38);
  press(mixed.api, 39);
  mixed.api.activate();
  same('guide обработан картой', guideCalls.length, 1);
  same('guide не уходит в onAction', mixedFallback.length, 1);
  mixed.api.destroy();

  /* падающие обработчики не ломают экран */
  var motionCalls = { enter: 0, focus: 0, action: 0 };
  var thrown = 0;
  var guard = mountIn(fullDeps({
    actions: {
      play: function () { throw new Error('play'); },
      exit: function () { throw new Error('exit'); }
    },
    onAction: function () { throw new Error('onAction'); },
    onChange: function () { throw new Error('onChange'); },
    motion: {
      enter: function () { motionCalls.enter++; throw new Error('enter'); },
      focus: function () { motionCalls.focus++; throw new Error('focus'); },
      action: function () { motionCalls.action++; throw new Error('action'); }
    }
  }));
  try {
    press(guard.api, 40);
    guard.api.activate();
    guard.api.back();
  } catch (error) {
    thrown++;
  }
  same('падающие хуки не роняют пульт', thrown, 0);
  same('motion.enter позван один раз', motionCalls.enter, 1);
  truthy('motion.focus позван', motionCalls.focus > 0);
  truthy('motion.action позван', motionCalls.action > 0);
  guard.api.destroy();
}

/* ---------------------------------------------------------------------------
 * 8. тема: маркер data-theme и классы
 * ------------------------------------------------------------------------ */
function checkTheme(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var a = mountIn({ now: NOW, theme: 'amber' });
  same('data-theme из строки', a.root.getAttribute('data-theme'), 'amber');
  truthy('класс темы из строки', a.root.classList.contains('ld-theme-amber'));

  var b = mountIn({
    now: NOW,
    theme: { name: 'Amber Room', className: 'night-mode extra' }
  });
  same('data-theme из объекта', b.root.getAttribute('data-theme'), 'Amber Room');
  truthy('класс темы из имени', b.root.classList.contains('ld-theme-amber-room'));
  truthy('класс theme.className добавлен', b.root.classList.contains('night-mode'));
  truthy('второй класс theme.className добавлен', b.root.classList.contains('extra'));

  b.api.refresh({ theme: { name: 'night' } });
  same('refresh меняет data-theme', b.root.getAttribute('data-theme'), 'night');
  truthy('новый класс темы', b.root.classList.contains('ld-theme-night'));
  truthy('старый класс темы снят', !b.root.classList.contains('ld-theme-amber-room'));
  truthy('класс night-mode снят', !b.root.classList.contains('night-mode'));

  b.api.refresh({ theme: null });
  same('refresh без темы убирает data-theme', b.root.getAttribute('data-theme'), null);
  truthy('класс темы убран', !b.root.classList.contains('ld-theme-night'));

  b.api.refresh({ theme: { name: 'x', className: 'bad class!' } });
  truthy('валидный класс добавлен', b.root.classList.contains('bad'));
  truthy('невалидный класс отброшен', !b.root.classList.contains('class!'));

  var c = mountIn({ now: NOW, theme: 5 });
  same('числовая тема игнорируется', c.root.getAttribute('data-theme'), null);
  same('классов темы нет', qa(c.box, '.landing[class*="ld-theme-"]').length, 0);
}

/* ---------------------------------------------------------------------------
 * 9. refresh: сохранение фокуса по id, сброс на стартовый, setNow
 * ------------------------------------------------------------------------ */
function checkRefresh(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var changes = [];
  var motionCalls = { enter: 0 };
  var view = mountIn(fullDeps({
    onChange: function (payload) { changes.push(payload); },
    motion: {
      enter: function () { motionCalls.enter++; },
      focus: function () {},
      action: function () {}
    }
  }));
  var box = view.box;
  var api = view.api;

  press(api, 40);
  press(api, 39);
  same('перед refresh фокус на demo2', focusTriple(focused(box)),
    ['favorites', 1, 'demo2']);
  var before = changes.length;

  var result = api.refresh({ epg: EPG });
  same('refresh сохраняет фокус по id', focusTriple(focused(box)),
    ['favorites', 1, 'demo2']);
  same('refresh возвращает снимок', result,
    { zone: 'favorites', index: 1, id: 'demo2' });
  same('refresh без смены фокуса молчит', changes.length, before);
  same('refresh не повторяет motion.enter', motionCalls.enter, 1);

  api.refresh({ favorites: favorites(['ntv']) });
  same('сжатое избранное прижимает фокус', focusTriple(focused(box)),
    ['favorites', 0, 'ntv']);
  same('смена id после refresh даёт onChange', changes.length, before + 1);
  same('payload после refresh', changes[changes.length - 1],
    { zone: 'favorites', index: 0, id: 'ntv' });

  var dropped = [];
  var drop = mountIn(fullDeps({
    onChange: function (payload) { dropped.push(payload); }
  }));
  press(drop.api, 40);
  press(drop.api, 39);
  same('перед вторым refresh фокус demo2', focusTriple(focused(drop.box)),
    ['favorites', 1, 'demo2']);
  var dropBefore = dropped.length;
  drop.api.refresh({ favorites: favorites(['ntv', 'sport']) });
  same('refresh заменяет id на том же индексе', focusTriple(focused(drop.box)),
    ['favorites', 1, 'sport']);
  same('смена id на том же индексе даёт onChange', dropped.length, dropBefore + 1);
  same('payload смены id', dropped[dropped.length - 1],
    { zone: 'favorites', index: 1, id: 'sport' });

  /* setNow: часы и прогресс без перестройки */
  same('часы до setNow', q(box, '.ld-clock').textContent, '09:05');
  api.setNow(NOW + 15 * MIN);
  same('часы после setNow', q(box, '.ld-clock').textContent, '09:20');
  same('прогресс после setNow', q(box, '.ld-progress-fill').style.width, '75%');
  api.setNow(NOW + 120 * MIN);
  same('прогресс при выходе за передачу', q(box, '.ld-progress-fill').style.width,
    '100%');
  api.setNow(NOW - 120 * MIN);
  same('прогресс до начала передачи', q(box, '.ld-progress-fill').style.width, '0%');
  api.setNow('bad');
  same('мусорный setNow возвращает now deps', q(box, '.ld-clock').textContent,
    '09:05');
  same('мусорный setNow восстанавливает прогресс',
    q(box, '.ld-progress-fill').style.width, '50%');
  same('setNow не двигает фокус', focusTriple(focused(box)),
    ['favorites', 0, 'ntv']);
  same('setNow не даёт onChange', changes.length, before + 1);

  /* полное опустошение возвращает стартовый фокус */
  api.refresh({
    channels: [],
    favorites: null,
    folders: null,
    epg: null,
    continueWatching: null
  });
  same('пустой refresh возвращает фокус на Поиск', focusTriple(focused(box)),
    ['quick', 0, 'search']);
  same('пустой refresh даёт onChange', changes.length, before + 2);
  same('payload пустого refresh', changes[changes.length - 1],
    { zone: 'quick', index: 0, id: 'search' });
  same('повторный refresh возвращает снимок',
    api.refresh({}), { zone: 'quick', index: 0, id: 'search' });
}

/* ---------------------------------------------------------------------------
 * 10. часы: таймер и setNow
 * ------------------------------------------------------------------------ */
function checkClock(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var timers = { set: [], cleared: [] };
  var current = NOW;
  var view = mountIn(fullDeps({
    now: function () { return current; },
    tickMs: 5000,
    setInterval: function (fn, ms) {
      timers.set.push({ fn: fn, ms: ms });
      return 42;
    },
    clearInterval: function (id) {
      timers.cleared.push(id);
    }
  }));
  var box = view.box;
  var api = view.api;
  same('setInterval позван один раз', timers.set.length, 1);
  same('интервал из tickMs', timers.set[0].ms, 5000);
  same('часы до тика', q(box, '.ld-clock').textContent, '09:05');

  current = NOW + MIN;
  timers.set[0].fn();
  same('тик обновляет часы', q(box, '.ld-clock').textContent, '09:06');
  same('тик обновляет прогресс', q(box, '.ld-progress-fill').style.width, '52%');

  api.destroy();
  same('destroy снимает таймер', timers.cleared[0], 42);
  same('destroy убирает разметку', q(box, '.landing'), null);
  same('destroy: key не перехватывает', api.key({ keyCode: 39 }), false);
  same('destroy: activate null', api.activate(), null);
  same('destroy: refresh null', api.refresh({}), null);
  same('destroy: focus null', api.focus(), null);
  api.destroy();
  same('повторный destroy не снимает таймер дважды', timers.cleared.length, 1);

  var def = { set: [] };
  var off = mountIn({
    now: NOW,
    tickMs: 0,
    setInterval: function (fn, ms) { def.set.push(ms); return 1; }
  });
  same('tickMs 0 не заводит таймер', def.set.length, 0);
  off.api.destroy();

  var dflt = { set: [] };
  var on = mountIn({
    now: NOW,
    tickMs: undefined,
    setInterval: function (fn, ms) { dflt.set.push(ms); return 2; },
    clearInterval: function () {}
  });
  same('таймер по умолчанию — 30 секунд', dflt.set[0], 30000);
  on.api.destroy();
}

/* ---------------------------------------------------------------------------
 * 11. защита от мусорных зависимостей
 * ------------------------------------------------------------------------ */
function checkGuards(LANDING, win) {
  var mountIn = makeMounter(LANDING, win);
  var junk = mountIn({
    channels: {},
    folders: 'x',
    favorites: 42,
    epg: 7,
    continueWatching: { id: 'nope' },
    lastChannelId: 5,
    now: 'bad'
  });
  truthy('мусорные зависимости не роняют mount', !!junk.api);
  same('мусорные каналы: чипов нет', qa(junk.box, '.ld-chip').length, 0);
  same('мусорные каналы: пустое состояние',
    q(junk.box, '.ld-row-channels .ld-empty-title').textContent, 'НЕТ КАНАЛОВ');
  same('мусорное избранное', q(junk.box, '.ld-row-favorites .ld-empty-title').textContent,
    'НЕТ ИЗБРАННЫХ');
  same('мусорные папки', q(junk.box, '.ld-row-folders .ld-empty-title').textContent,
    'НЕТ ПАПОК');
  truthy('мусорный герой пуст',
    q(junk.box, '.ld-hero-card').classList.contains('is-empty'));
  truthy('мусорный now даёт валидные часы',
    /^\d\d:\d\d$/.test(q(junk.box, '.ld-clock').textContent));
  junk.api.destroy();

  var mixed = mountIn({ channels: [null, 5, 'x', {}, { id: 'ok' }], now: NOW });
  same('из мусорного массива каналов выжило два', qa(mixed.box, '.ld-chip').length, 2);
  same('канал без полей получил номер', textList(mixed.box, '.ld-chip-num'),
    ['01', '02']);
  same('канал без имени получил имя', textList(mixed.box, '.ld-chip-name'),
    ['Канал 1', 'Канал 2']);
  same('канал без id получил id', attrList(mixed.box, '.ld-chip', 'data-id'),
    ['ch1', 'ok']);

  var throwing = mountIn({
    channels: function () { throw new Error('channels'); },
    favorites: function () { throw new Error('favorites'); },
    epg: function () { throw new Error('epg'); },
    folders: function () { throw new Error('folders'); },
    now: NOW
  });
  same('падающие зависимости дают пустой экран',
    qa(throwing.box, '.ld-chip').length, 0);
  same('падающие зависимости дают пустые папки',
    q(throwing.box, '.ld-row-folders .ld-empty-title').textContent, 'НЕТ ПАПОК');

  var functional = mountIn({
    channels: function () { return [{ id: 'z', num: 5, name: 'Z' }]; },
    folders: function () { return [{ id: 'f', name: 'Ф' }]; },
    favorites: function () { return ['z']; },
    now: NOW
  });
  same('функциональные зависимости читаются', textList(functional.box, '.ld-chip-num'),
    ['05']);
  same('функциональные папки читаются',
    textList(functional.box, '.ld-folder-name'), ['Ф']);
  same('счётчик папки без count', textList(functional.box, '.ld-folder-count'), ['0']);
  same('функциональное избранное читается',
    attrList(functional.box, '.ld-ticket', 'data-id'), ['z']);

  var groups = mountIn({ channels: CHANNELS, folders: [], now: NOW });
  same('папки строятся по группам каналов',
    textList(groups.box, '.ld-folder-name'),
    ['Демо', 'Федеральные', 'Спорт', 'Дети', 'Документальные']);
  same('счётчик группы', textList(groups.box, '.ld-folder-count'),
    ['2', '1', '1', '1', '1']);

  var limited = mountIn({ channels: manyChannels(15), now: NOW });
  same('список каналов ограничен двенадцатью', qa(limited.box, '.ld-chip').length, 12);
  same('последний номер в окне', textList(limited.box, '.ld-chip-num')[11], '12');

  var storeThrow = mountIn({
    channels: CHANNELS,
    favorites: { list: function () { throw new Error('list'); } },
    now: NOW
  });
  same('падающий favorites.list не роняет экран',
    qa(storeThrow.box, '.ld-ticket').length, 0);

  var noTime = mountIn({
    channels: [{
      id: 'x',
      num: 1,
      name: 'X',
      epg: { now: { title: 'Без времени' } }
    }],
    continueWatching: 'x',
    now: NOW
  });
  truthy('передача без времени выключает прогресс',
    q(noTime.box, '.ld-progress').classList.contains('is-off'));
  same('передача без времени видна', q(noTime.box, '.ld-hero-now').textContent,
    'Без времени');
  same('время без данных — живой канал', q(noTime.box, '.ld-hero-time').textContent,
    'Живой канал');

  var lastFlagged = mountIn({
    channels: [{ id: 'last', num: 3, name: 'LAST', last: true }],
    now: NOW
  });
  same('канал с last становится героем', focusTriple(focused(lastFlagged.box)),
    ['hero', 0, 'last']);
}

/* ---------------------------------------------------------------------------
 * 12. окружение: никаких ссылок на внутренности приложения
 * ------------------------------------------------------------------------ */
function checkEnvironment(LANDING, win, source) {
  var mountIn = makeMounter(LANDING, win);
  var view = mountIn(fullDeps());
  same('модуль не создаёт window.OrbitApp', typeof win.OrbitApp, 'undefined');
  same('модуль не обращается к OrbitApp', source.indexOf('OrbitApp.') < 0, true);
  truthy('экземпляр отдаёт корень', view.api.el === view.root);
  view.api.destroy();

  var box = host(win);
  var api = LANDING.mount(box, null);
  truthy('mount с options=null работает', !!api);
  if (api) {
    same('options=null: пустой экран', qa(box, '.ld-chip').length, 0);
    api.destroy();
  }
}

/* ---------------------------------------------------------------------------
 * 13. локаль: строки идут из OrbitI18n, смена языка перерисовывает экран
 * ------------------------------------------------------------------------ */
function checkI18n(LANDING, win) {
  var en = {
    'landing.title': 'HOME',
    'landing.aria': 'Home',
    'landing.quick.search': 'Search',
    'landing.row.channels': 'On now',
    'landing.date': '{weekday}, {month} {day}',
    'landing.weekday1': 'Monday',
    'landing.month11': 'December',
    'landing.channelFallback': 'Channel {num}'
  };
  var ru = {
    'landing.title': 'ГЛАВНАЯ',
    'landing.aria': 'Главная',
    'landing.quick.search': 'Поиск',
    'landing.row.channels': 'Сейчас в эфире',
    'landing.date': '{weekday}, {day} {month}',
    'landing.weekday1': 'понедельник',
    'landing.month11': 'декабря',
    'landing.channelFallback': 'Канал {num}'
  };
  var table = en;
  function lookup(key, params) {
    var value = table[key];
    var options = (params && typeof params === 'object') ? params : {};
    if (typeof value !== 'string') {
      return key;
    }
    return value.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
      return Object.prototype.hasOwnProperty.call(options, name)
        ? String(options[name]) : match;
    });
  }
  win.OrbitI18n = { t: lookup };
  var box = host(win);
  var api = LANDING.mount(box, {
    channels: [{ id: 'x' }],
    now: NOW,
    tickMs: 0
  });
  same('локаль: заголовок из OrbitI18n', q(box, '.ld-title').textContent, 'HOME');
  same('локаль: aria из OrbitI18n', q(box, '.landing').getAttribute('aria-label'),
    'Home');
  same('локаль: подпись кнопки из OrbitI18n',
    q(box, '.ld-key-label').textContent, 'Search');
  same('локаль: дата по шаблону языка',
    q(box, '.ld-date').textContent, 'Monday, December 7');
  same('локаль: имя канала по ключу',
    q(box, '.ld-chip-name').textContent, 'Channel 1');
  /* ключа в таблице нет — печатается русский запасной текст, а не ключ */
  same('локаль: отсутствующий ключ падает в ru',
    textList(box, '.ld-key-label')[1], 'Гид');

  /* смена языка в настройках: app зовёт refreshHome -> refresh */
  table = ru;
  api.refresh({ now: NOW });
  same('смена языка: заголовок перерисован',
    q(box, '.ld-title').textContent, 'ГЛАВНАЯ');
  same('смена языка: дата перерисована',
    q(box, '.ld-date').textContent, 'понедельник, 7 декабря');
  same('смена языка: ряд каналов перерисован',
    q(box, '.ld-row-channels .ld-row-label').textContent, 'Сейчас в эфире');

  api.destroy();
  delete win.OrbitI18n;
}

/* ---------------------------------------------------------------------------
 * прогон
 * ------------------------------------------------------------------------ */
function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  var dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    pretendToBeVisual: true
  });
  var win = dom.window;
  var sandbox = { window: win, console: console };
  var LANDING = null;
  try {
    vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
    LANDING = sandbox.window.OrbitLanding;
    truthy('модуль выставил window.OrbitLanding', !!LANDING);
    if (LANDING && typeof LANDING.mount === 'function') {
      checkApi(LANDING, win);
      checkEmpty(LANDING, win);
      checkRender(LANDING, win);
      checkNavigation(LANDING, win);
      checkSkipEmpty(LANDING, win);
      checkRails(LANDING, win);
      checkActions(LANDING, win);
      checkTheme(LANDING, win);
      checkRefresh(LANDING, win);
      checkClock(LANDING, win);
      checkGuards(LANDING, win);
      checkEnvironment(LANDING, win, source);
      checkI18n(LANDING, win);
    }
  } catch (error) {
    check(false, 'прогон без исключения', error && error.stack ? error.stack : String(error));
  } finally {
    try {
      win.close();
    } catch (closeError) {
      /* jsdom уже закрыт */
    }
  }
  return summary();
}

/* ---------------------------------------------------------------------------
 * саботаж: каждая порча обязана уронить хотя бы одну проверку
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'стартовый фокус игнорирует герой',
    search: "      var order = ['hero', 'channels', 'favorites', 'folders', 'quick'];",
    replace: "      var order = ['channels', 'hero', 'favorites', 'folders', 'quick'];"
  },
  {
    name: 'пустые зоны не пропускаются',
    search: "      for (i = start + direction; i >= 0 && i < ZONES.length; i += direction) {\n        if (zoneEls[ZONES[i]].length) {\n          return ZONES[i];\n        }\n      }",
    replace: "      for (i = start + direction; i >= 0 && i < ZONES.length; i += direction) {\n        return ZONES[i];\n      }"
  },
  {
    name: 'горизонтальная навигация зациклена',
    search: "        next = clampIndex(pos + (dir === 'right' ? 1 : -1), 0, list.length - 1);",
    replace: "        next = (pos + (dir === 'right' ? 1 : -1) + list.length) % list.length;"
  },
  {
    name: 'BACK не перехватывается',
    search: "      if (code === KEY.BACK || code === KEY.ESC || code === KEY.BACKSPACE) {\n        back();\n        return true;\n      }",
    replace: "      if (code === KEY.BACK || code === KEY.ESC || code === KEY.BACKSPACE) {\n        back();\n        return false;\n      }"
  },
  {
    name: 'неизвестная клавиша перехватывается',
    search: "      return false;\n    }\n\n    /* ---------- разметка ---------- */",
    replace: "      return true;\n    }\n\n    /* ---------- разметка ---------- */"
  },
  {
    name: 'избранное берёт канал по индексу, а не по id',
    search: "      ch = findChannel(channels, ids[i]);",
    replace: "      ch = channels[i] || null;"
  },
  {
    name: 'epgId выброшен из ключей программы',
    search: "    keys = [];\n    pushUnique(keys, epgId);\n    pushUnique(keys, trimText(src.tvgId));",
    replace: "    keys = [];\n    pushUnique(keys, trimText(src.tvgId));"
  },
  {
    name: 'выбирается первая программа вместо поздней',
    search: "        if (!best || p.start > best.start) {",
    replace: "        if (!best) {"
  },
  {
    name: 'прогресс не ограничивается сверху',
    search: "      if (pct > 100) {\n        pct = 100;\n      }",
    replace: "      if (false) {\n        pct = 100;\n      }"
  },
  {
    name: 'часы без ведущего нуля',
    search: "    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());",
    replace: "    return date.getHours() + ':' + pad2(date.getMinutes());"
  },
  {
    name: 'месяц даты съехал на единицу',
    search: "      month: tr('landing.month' + date.getMonth())",
    replace: "      month: tr('landing.month' + (date.getMonth() + 1))"
  },
  {
    name: 'правило «2–4» в plural сломано',
    search: "    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {",
    replace: "    if (false && (mod100 < 12 || mod100 > 14)) {"
  },
  {
    name: 'рельс не сдвигается',
    search: "      rail.style.transform = 'translate3d(' + (-start * step) + 'px, 0, 0)';",
    replace: "      rail.style.transform = 'translate3d(0, 0, 0)';"
  },
  {
    name: 'прошлый фокус не снимается',
    search: "      if (focusedEl) {\n        removeClass(focusedEl, 'is-focused');\n      }",
    replace: "      if (false) {\n        removeClass(focusedEl, 'is-focused');\n      }"
  },
  {
    name: 'активный ряд не помечается',
    search: "        if (name === zone) {\n          addClass(zoneRoots[name], 'is-active');\n        } else {\n          removeClass(zoneRoots[name], 'is-active');\n        }",
    replace: "        removeClass(zoneRoots[name], 'is-active');"
  },
  {
    name: 'onAction зовётся даже при наличии обработчика',
    search: "      if (!handled && isFunction(deps.onAction)) {",
    replace: "      if (isFunction(deps.onAction)) {"
  },
  {
    name: 'refresh теряет фокус',
    search: "      previous = focusSnapshot();\n      render();\n      restoreFocus(previous);",
    replace: "      render();"
  },
  {
    name: 'destroy не снимает таймер',
    search: "      destroyed = true;\n      stopTimer();",
    replace: "      destroyed = true;"
  },
  {
    name: 'пустое состояние ряда не рисуется',
    search: "      if (!items.length) {\n        viewport.appendChild(buildEmpty(zone));\n        row.appendChild(viewport);\n        return row;\n      }",
    replace: "      if (false) {\n        viewport.appendChild(buildEmpty(zone));\n        row.appendChild(viewport);\n        return row;\n      }"
  },
  {
    name: 'лимит каналов не применяется',
    search: "    if (copy.length > limit) {\n      copy.length = limit;\n    }",
    replace: "    if (false) {\n      copy.length = limit;\n    }"
  },
  {
    name: 'пустой герой становится фокусируемым',
    search: "        card.className = 'ld-hero-card is-empty';",
    replace: "        card.className = 'ld-hero-card is-empty';\n        card.setAttribute('data-zone', 'hero');\n        card.setAttribute('data-index', '0');\n        card.setAttribute('data-id', '');\n        zoneEls.hero.push(card);"
  },
  {
    name: 'маркер темы пишется в чужой атрибут',
    search: "        rootEl.setAttribute('data-theme', name);",
    replace: "        rootEl.setAttribute('data-theme-x', name);"
  },
  {
    name: 'setNow не обновляет прогресс',
    search: "      if (dateEl) {\n        dateEl.textContent = formatDate(time, tr);\n      }\n      updateProgress(time);",
    replace: "      if (dateEl) {\n        dateEl.textContent = formatDate(time, tr);\n      }"
  },
  {
    name: 'onChange не отправляется',
    search: "      if (changed && !silent) {\n        emitChange(snapshot);\n        motionHook('focus', snapshot);\n      }",
    replace: "      if (changed && !silent) {\n        motionHook('focus', snapshot);\n      }"
  },
  {
    name: 'BACK отдаёт не exit',
    search: "      action = { type: 'exit' };",
    replace: "      action = { type: 'back' };"
  },
  {
    name: 'счётчик папки не считается по каналам',
    search: "      count = toNumber(src.count, NaN);\n      if (isNaN(count)) {\n        count = countChannelsForFolder(channels, id, name);\n      }",
    replace: "      count = toNumber(src.count, 0);"
  },
  {
    name: 'каналы не сортируются по номеру',
    search: "    copy.sort(function (left, right) {\n      if (left.num !== right.num) {\n        return left.num - right.num;\n      }\n      return left.order - right.order;\n    });",
    replace: "    copy.sort(function (left, right) {\n      return left.order - right.order;\n    });"
  },
  {
    name: 'Гид отдаёт действие поиска',
    search: "    { type: 'guide', label: 'Гид' },",
    replace: "    { type: 'search', label: 'Гид' },"
  },
  {
    name: 'папки не строятся по группам каналов',
    search: "    if (!out.length) {\n      out = foldersFromGroups(channels);\n    }",
    replace: "    if (false) {\n      out = foldersFromGroups(channels);\n    }"
  },
  {
    name: 'передача без времени не выключает прогресс',
    search: "      if (pct < 0) {\n        addClass(progressEl, 'is-off');\n        return;\n      }",
    replace: "      if (false) {\n        addClass(progressEl, 'is-off');\n        return;\n      }"
  },
  {
    name: 'channel.epg.now игнорируется',
    search: "      candidate = epg.now;\n      if (candidate && typeof candidate === 'object') {",
    replace: "      candidate = epg.now;\n      if (false) {"
  },
  {
    name: 'смена id на том же индексе не считается сменой фокуса',
    search: "      return !!left && !!right && left.zone === right.zone &&\n        left.index === right.index && left.id === right.id;",
    replace: "      return !!left && !!right && left.zone === right.zone &&\n        left.index === right.index;"
  },
  {
    name: 'last-канал не становится героем',
    search: "      if (channels[i].last) {\n        return channels[i];\n      }",
    replace: "      if (false) {\n        return channels[i];\n      }"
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
      console.log('SABOTAGE PASS: ' + mutation.name +
        ' (suite throws: ' + error.message + ')');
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
