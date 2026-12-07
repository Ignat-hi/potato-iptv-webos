/*
 * tests/blackout.test.js — проверка js/blackout.js без зависимостей
 * (модель) и на jsdom (слой, проценты, ручки редактора).
 *
 * Запуск:  node tests/blackout.test.js ./js/blackout.js [путь-к-jsdom]
 * Саботаж: node tests/blackout.test.js ./js/blackout.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * jsdom ищется в аргументе, затем в NODE_PATH ('jsdom'), затем в
 * %TEMP%\orbit-domtest\node_modules\jsdom. Тесты в .ipk не попадают.
 * Тесты исполняются на node; js/blackout.js — strict ES5 для webOS 3.0.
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

var MODULE_PATH = path.resolve(POSITIONAL[0] || './js/blackout.js');
var JSDOM_PATH = POSITIONAL[1] || '';
var KEY = 'orbit.blackout';

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

/* ---------------------------------------------------------------------------
 * счёт и вывод
 * ------------------------------------------------------------------------ */

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) { console.log('PASS ' + pad(checks) + ' ' + label); }
    return true;
  }
  failed = failed + 1;
  failures.push(label + (detail ? ' -> ' + detail : ''));
  if (VERBOSE) {
    console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : ''));
  }
  return false;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function truthy(label, value, detail) {
  return check(!!value, label, detail || ('got ' + JSON.stringify(value)));
}

function contains(label, text, needle) {
  return check(String(text).indexOf(needle) >= 0, label,
    'expected "' + needle + '" in ' + JSON.stringify(text));
}

function hasClass(element, name) {
  return !!(element && element.classList && element.classList.contains(name));
}

/* ---------------------------------------------------------------------------
 * загрузка модуля
 * ------------------------------------------------------------------------ */

function makeStorage(initial) {
  var data = {};
  var key;
  if (initial) {
    for (key in initial) {
      if (Object.prototype.hasOwnProperty.call(initial, key)) {
        data[key] = String(initial[key]);
      }
    }
  }
  var store = {
    data: data,
    getCalls: 0,
    setCalls: 0,
    failGet: false,
    failSet: false,
    getItem: function (name) {
      store.getCalls = store.getCalls + 1;
      if (store.failGet) { throw new Error('getItem denied'); }
      return Object.prototype.hasOwnProperty.call(data, name) ? data[name] : null;
    },
    setItem: function (name, value) {
      store.setCalls = store.setCalls + 1;
      if (store.failSet) { throw new Error('QuotaExceededError'); }
      data[name] = String(value);
    },
    removeItem: function (name) {
      delete data[name];
    }
  };
  return store;
}

/* storage === null — window без localStorage вообще */
function loadHeadless(source, storage) {
  var win = {};
  if (storage !== null) {
    win.localStorage = storage || makeStorage();
  }
  var sandbox = { window: win, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return win.OrbitBlackout;
}

function loadInWindow(source, win) {
  var sandbox = { window: win, console: console };
  vm.runInNewContext(source, sandbox, { filename: MODULE_PATH });
  return win.OrbitBlackout;
}

var JSDOM = null;

function getJsdom() {
  if (JSDOM) { return JSDOM; }
  var candidates = [
    JSDOM_PATH,
    'jsdom',
    path.join(process.env.TEMP || '/tmp', 'orbit-domtest', 'node_modules', 'jsdom')
  ];
  var i;
  for (i = 0; i < candidates.length; i++) {
    if (!candidates[i]) { continue; }
    try {
      JSDOM = require(candidates[i]).JSDOM;
      return JSDOM;
    } catch (error) { /* следующий кандидат */ }
  }
  console.error('jsdom не найден. Поставьте его вне проекта:');
  console.error('  mkdir %TEMP%\\orbit-domtest && cd %TEMP%\\orbit-domtest && npm install jsdom');
  console.error('  node tests/blackout.test.js ./js/blackout.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
  return null;
}

function makeEvent(code, which) {
  var event = {
    keyCode: code,
    prevented: false,
    preventDefault: function () { this.prevented = true; }
  };
  if (which !== undefined) { event.which = which; }
  return event;
}

function saved(storage) {
  var raw = storage.data[KEY];
  return raw ? JSON.parse(raw) : null;
}

/* ---------------------------------------------------------------------------
 * 1. API и умолчания
 * ------------------------------------------------------------------------ */

function checkApi(source) {
  var api = loadHeadless(source, makeStorage());

  truthy('api: OrbitBlackout exists', !!api);
  same('api: schema version', api.version, 1);
  same('api: storage key', api.storageKey, 'orbit.blackout');
  same('api: max rects', api.maxRects, 8);
  same('api: min width', api.minSize.w, 0.02);
  same('api: min height', api.minSize.h, 0.02);
  same('api: arrow step', api.step, 0.01);
  same('api: enabled by default', api.isEnabled(), true);
  same('api: no channel by default', api.channel(), null);
  same('api: not editing by default', api.isEditing(), false);
  same('api: mode is off by default', api.mode(), 'off');
  same('api: no selection by default', api.selectedIndex(), -1);
  same('api: no rects by default', api.rects(), []);
  truthy('api: key is exposed', typeof api.key === 'function');
  truthy('api: handleKey aliases key', api.key === api.handleKey);
  truthy('api: mount is exposed', typeof api.mount === 'function');
  truthy('api: import/export are exposed',
    typeof api.importJSON === 'function' && typeof api.exportJSON === 'function');
  truthy('api: not mounted without a document', api.isMounted() === false);
}

/* ---------------------------------------------------------------------------
 * 2. геометрия и зажим
 * ------------------------------------------------------------------------ */

function checkGeometry(source) {
  var api = loadHeadless(source, makeStorage());
  api.setChannel('a');

  api.add('tl');
  same('geometry: top-left preset', api.rects()[0],
    { x: 0.02, y: 0.02, w: 0.14, h: 0.10 });

  api.setRects([{ x: -0.5, y: -0.5, w: 2, h: 2 }]);
  same('geometry: oversized rect fills the box', api.rects()[0],
    { x: 0, y: 0, w: 1, h: 1 });

  api.setRects([{ x: 0.99, y: 0.99, w: 0.5, h: 0.5 }]);
  same('geometry: rect is pushed inside the right/bottom edge', api.rects()[0],
    { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });

  api.setRects([{ x: 0.1, y: 0.1, w: 0.001, h: 0.001 }]);
  same('geometry: minimum size is enforced', api.rects()[0],
    { x: 0.1, y: 0.1, w: 0.02, h: 0.02 });

  api.setRects([{ x: -5, y: -5, w: 0.2, h: 0.2 }]);
  same('geometry: negative origin clamps to zero', api.rects()[0],
    { x: 0, y: 0, w: 0.2, h: 0.2 });

  api.setRects([{ x: 0.9, y: 0.9, w: 0.2, h: 0.2 }]);
  same('geometry: origin clamps when size crosses the edge', api.rects()[0],
    { x: 0.8, y: 0.8, w: 0.2, h: 0.2 });

  api.setRects([{ x: 0.123456, y: 0.234567, w: 0.333333, h: 0.111111 }]);
  same('geometry: coordinates quantize to 1/10000', api.rects()[0],
    { x: 0.1235, y: 0.2346, w: 0.3333, h: 0.1111 });

  api.setRects([{ x: 0.5, y: 0.5, w: 0.5, h: 0.5 }]);
  same('geometry: exact right/bottom edge is allowed', api.rects()[0],
    { x: 0.5, y: 0.5, w: 0.5, h: 0.5 });

  var many = [];
  var i;
  for (i = 0; i < 12; i++) {
    many.push({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 });
  }
  same('geometry: setRects caps the list at 8', api.setRects(many), 8);
  same('geometry: stored list is capped', api.rects().length, 8);

  var mixed = [
    { x: 0.2, y: 0.2, w: 0.1, h: 0.1 },
    'x',
    null,
    { x: 1, y: 1, w: 1 },
    { x: '1', y: 0, w: 0.1, h: 0.1 },
    [1, 2, 3, 4],
    { x: NaN, y: 0, w: 0.1, h: 0.1 },
    { x: Infinity, y: 0, w: 0.1, h: 0.1 },
    { x: 0.5, y: 0.5, w: NaN, h: 0.1 }
  ];
  same('geometry: invalid rect entries are dropped', api.setRects(mixed), 1);
  same('geometry: only the valid rect remains', api.rects(),
    [{ x: 0.2, y: 0.2, w: 0.1, h: 0.1 }]);

  var copy = api.rects();
  copy[0].x = 0.9;
  copy.push({ x: 0, y: 0, w: 0.1, h: 0.1 });
  same('geometry: rects() returns a copy', api.rects(),
    [{ x: 0.2, y: 0.2, w: 0.1, h: 0.1 }]);

  var presets = api.presets();
  presets.tl.x = 0.5;
  same('geometry: presets() returns a copy', api.presets().tl.x, 0.02);
  same('geometry: preset keys', Object.keys(api.presets()).sort(),
    ['bl', 'br', 'tl', 'tr']);

  same('geometry: setRects without a channel is rejected',
    loadHeadless(source, makeStorage()).setRects([{ x: 0, y: 0, w: 0.1, h: 0.1 }]), -1);
  same('geometry: setRects rejects a non-array', api.setRects('nope'), -1);
}

/* ---------------------------------------------------------------------------
 * 3. канал, добавление, движение, размер, удаление
 * ------------------------------------------------------------------------ */

function checkEditingOps(source) {
  var api = loadHeadless(source, makeStorage());
  var i;

  same('channel: no channel rejects add', api.add(), false);
  same('channel: no channel has no rects', api.rects(), []);
  same('channel: numeric id becomes a string', api.setChannel(123), '123');
  same('channel: empty id clears the channel', api.setChannel(''), null);

  api.setChannel('a');
  api.add('tl');
  api.setChannel('b');
  same('channel: rects are per channel', api.rects(), []);
  same('channel: switching clears a stale selection', api.selectedIndex(), -1);
  api.setChannel('a');
  same('channel: returning to a channel restores its rects', api.rects().length, 1);
  same('channel: returning restores the preset', api.rects()[0],
    { x: 0.02, y: 0.02, w: 0.14, h: 0.10 });

  /* порядок добавления по умолчанию: tr, tl, br, bl */
  api = loadHeadless(source, makeStorage());
  api.setChannel('order');
  api.add();
  api.add();
  api.add();
  api.add();
  same('add: default order starts top-right', api.rects()[0],
    { x: 0.84, y: 0.02, w: 0.14, h: 0.10 });
  same('add: default order second is top-left', api.rects()[1],
    { x: 0.02, y: 0.02, w: 0.14, h: 0.10 });
  same('add: default order third is bottom-right', api.rects()[2],
    { x: 0.84, y: 0.88, w: 0.14, h: 0.10 });
  same('add: default order fourth is bottom-left', api.rects()[3],
    { x: 0.02, y: 0.88, w: 0.14, h: 0.10 });

  api = loadHeadless(source, makeStorage());
  api.setChannel('adds');
  truthy('add: explicit preset key', api.add('bl'));
  same('add: explicit preset geometry', api.rects()[0],
    { x: 0.02, y: 0.88, w: 0.14, h: 0.10 });
  truthy('add: explicit rect object', api.add({ x: 0.4, y: 0.4, w: 0.1, h: 0.1 }));
  same('add: explicit rect geometry', api.rects()[1],
    { x: 0.4, y: 0.4, w: 0.1, h: 0.1 });
  same('add: unknown preset key is rejected', api.add('nope'), false);
  same('add: numeric argument is rejected', api.add(42), false);
  same('add: out-of-range rect is clamped', api.add({ x: 2, y: 2, w: 0.1, h: 0.1 }),
    true);
  same('add: clamped rect geometry', api.rects()[2],
    { x: 0.9, y: 0.9, w: 0.1, h: 0.1 });
  same('add: selection follows the new rect', api.selectedIndex(), 2);

  api = loadHeadless(source, makeStorage());
  api.setChannel('cap');
  for (i = 0; i < 9; i++) { api.add(); }
  same('add: cap stops at 8 rectangles', api.rects().length, 8);
  same('add: ninth add returns false', api.add(), false);

  api = loadHeadless(source, makeStorage());
  api.setChannel('ops');
  api.add('tl');
  api.add('tr');
  truthy('move: select wraps forward', api.selectNext(1));
  same('move: selection wrapped to the first rect', api.selectedIndex(), 0);
  truthy('move: select wraps backward', api.selectNext(-1));
  same('move: selection wrapped to the last rect', api.selectedIndex(), 1);
  truthy('move: move left by one step', api.move(-0.01, 0));
  same('move: x decreased', api.rects()[1].x, 0.83);
  truthy('move: move down by one step', api.move(0, 0.01));
  same('move: y increased', api.rects()[1].y, 0.03);
  api.move(-9, 0);
  same('move: left edge clamps', api.rects()[1].x, 0);
  api.move(9, 0);
  same('move: right edge clamps', api.rects()[1].x, 0.86);
  api.move(0, 9);
  same('move: bottom edge clamps', api.rects()[1].y, 0.9);
  same('move: size is preserved', [api.rects()[1].w, api.rects()[1].h], [0.14, 0.1]);
  same('move: NaN delta is rejected', api.move(NaN, 0), false);
  same('move: NaN did not change geometry', api.rects()[1].x, 0.86);

  /* возвращаем прямоугольник в середину, чтобы было куда расти */
  api.move(-0.5, -0.5);
  same('resize: starting origin', [api.rects()[1].x, api.rects()[1].y], [0.36, 0.4]);
  truthy('resize: grow width', api.resize(0.02, 0));
  same('resize: width grew', api.rects()[1].w, 0.16);
  truthy('resize: grow height', api.resize(0, 0.01));
  same('resize: height grew', api.rects()[1].h, 0.11);
  api.resize(-9, 0);
  same('resize: width stops at the minimum', api.rects()[1].w, 0.02);
  api.resize(9, 0);
  same('resize: width stops at the right edge', api.rects()[1].w, 0.64);
  api.resize(0, 9);
  same('resize: height stops at the bottom edge', api.rects()[1].h, 0.6);
  same('resize: origin is unchanged', [api.rects()[1].x, api.rects()[1].y], [0.36, 0.4]);
  same('resize: NaN delta is rejected', api.resize(0, NaN), false);

  truthy('remove: deletes the selected rect', api.remove());
  same('remove: count decreased', api.rects().length, 1);
  same('remove: selection falls back to the remaining rect', api.selectedIndex(), 0);
  truthy('remove: deletes the last rect', api.remove());
  same('remove: empty list', api.rects(), []);
  same('remove: selection clears', api.selectedIndex(), -1);
  same('remove: nothing left to remove', api.remove(), false);

  api.add('tl');
  api.add('tr');
  api.selectNext(1);
  truthy('clear: drops the channel rects', api.clearChannel());
  same('clear: rects are gone', api.rects(), []);
  same('clear: selection clears', api.selectedIndex(), -1);
  same('clear: second call is a no-op', api.clearChannel(), false);
}

/* ---------------------------------------------------------------------------
 * 4. выбор и режимы редактора
 * ------------------------------------------------------------------------ */

function checkStateMachine(source) {
  var api = loadHeadless(source, makeStorage());
  var i;

  same('editing: no channel blocks the editor', api.setEditing(true), false);
  api.setChannel('sm');
  api.add('tr');
  api.add('tl');

  truthy('editing: enters the editor', api.setEditing(true));
  same('editing: mode starts at select', api.mode(), 'select');
  same('editing: first rect is selected', api.selectedIndex(), 0);

  truthy('select: right moves to the next rect', api.key(makeEvent(39)));
  same('select: next index', api.selectedIndex(), 1);
  truthy('select: right wraps to the first rect', api.key(makeEvent(39)));
  same('select: wrapped index', api.selectedIndex(), 0);
  truthy('select: left wraps to the last rect', api.key(makeEvent(37)));
  same('select: wrapped back', api.selectedIndex(), 1);

  truthy('mode: OK enters move', api.key(makeEvent(13)));
  same('mode: move', api.mode(), 'move');
  truthy('mode: OK enters resize', api.key(makeEvent(13)));
  same('mode: resize', api.mode(), 'resize');
  truthy('mode: OK returns to select', api.key(makeEvent(13)));
  same('mode: select again', api.mode(), 'select');

  api.key(makeEvent(13));
  same('arrow: move mode keeps the selection', api.selectedIndex(), 1);
  var before = api.rects()[1].x;
  truthy('arrow: left moves in move mode', api.key(makeEvent(37)));
  same('arrow: x moved by one step', api.rects()[1].x, before - 0.01);

  api.key(makeEvent(13));
  same('arrow: resize mode', api.mode(), 'resize');
  before = api.rects()[1].w;
  truthy('arrow: right grows width in resize mode', api.key(makeEvent(39)));
  same('arrow: width grew by one step', api.rects()[1].w, 0.15);

  api.key(makeEvent(13));
  same('mode: back to select after resize', api.mode(), 'select');

  var count = api.rects().length;
  truthy('key: red adds a rect', api.key(makeEvent(403)));
  same('key: red increased the count', api.rects().length, count + 1);
  same('key: red selects the new rect', api.selectedIndex(), count);
  var added = api.rects()[count];
  truthy('key: green applies the next corner', api.key(makeEvent(404)));
  truthy('key: green changed the geometry',
    JSON.stringify(api.rects()[count]) !== JSON.stringify(added));

  truthy('key: yellow deletes the selected rect', api.key(makeEvent(405)));
  same('key: yellow decreased the count', api.rects().length, count);
  same('key: yellow restores the selection', api.selectedIndex(), count - 1);

  truthy('key: Delete deletes too', api.key(makeEvent(46)));
  same('key: Delete decreased the count', api.rects().length, count - 1);

  truthy('key: blue cycles the mode', api.key(makeEvent(406)));
  same('key: blue moved select to move', api.mode(), 'move');
  api.key(makeEvent(406));
  same('key: blue moved move to resize', api.mode(), 'resize');
  api.key(makeEvent(406));
  same('key: blue moved resize to select', api.mode(), 'select');

  var ev = makeEvent(39);
  truthy('key: BACK exits the editor', api.key(makeEvent(461)));
  same('key: BACK turns editing off', api.isEditing(), false);
  same('key: BACK returns mode to off', api.mode(), 'off');
  same('key: BACK clears the selection', api.selectedIndex(), -1);
  same('key: BACK prevents the default', ev.prevented, false);

  api.setEditing(true);
  truthy('key: ESC exits the editor', api.key(makeEvent(27)));
  same('key: ESC turns editing off', api.isEditing(), false);
  api.setEditing(true);
  truthy('key: BACKSPACE exits the editor', api.key(makeEvent(8)));
  same('key: BACKSPACE turns editing off', api.isEditing(), false);

  api.setEditing(true);
  truthy('key: unknown keys are not consumed', api.key(makeEvent(99)) === false);
  same('key: unknown key keeps the editor open', api.isEditing(), true);
  truthy('key: null event is not consumed', api.key(null) === false);

  ev = makeEvent(0, 39);
  truthy('key: which fallback works', api.key(ev));
  truthy('key: handled key prevents the default', ev.prevented);

  api.setEditing(false);
  truthy('key: playback ignores editor keys', api.key(makeEvent(403)) === false);
  same('key: playback does not add', api.rects().length, count - 1);

  truthy('editing: re-enter', api.setEditing(true));
  truthy('editing: toggle leaves', api.toggleEditing() === true);
  same('editing: toggle state', api.isEditing(), false);
  truthy('editing: toggle returns', api.toggleEditing() === true);

  api.setEnabled(false);
  same('editing: disabling exits the editor', api.isEditing(), false);
  same('editing: disabling returns mode off', api.mode(), 'off');
  same('editing: disabled blocks re-entry', api.setEditing(true), false);
  api.setEnabled(true);
  same('editing: enabling does not re-open the editor', api.isEditing(), false);

  /* смена канала в редакторе: выбор начинается с первого прямоугольника */
  api = loadHeadless(source, makeStorage());
  api.setChannel('one');
  api.add('tl');
  api.add('tr');
  api.setChannel('two');
  api.add('bl');
  api.setChannel('one');
  api.setEditing(true);
  api.selectNext(1);
  same('channel: second rect selected before the switch', api.selectedIndex(), 1);
  api.setChannel('two');
  truthy('channel: switching keeps the editor', api.isEditing());
  same('channel: switching reselects the first rect', api.selectedIndex(), 0);
  same('channel: switching renders the new channel', api.rects().length, 1);

  /* пустой канал: OK создаёт первый прямоугольник и сразу даёт двигать */
  api = loadHeadless(source, makeStorage());
  api.setChannel('empty');
  truthy('editing: empty channel can be edited', api.setEditing(true));
  same('editing: no selection on an empty channel', api.selectedIndex(), -1);
  truthy('mode: OK on empty adds a rect', api.key(makeEvent(13)));
  same('mode: OK after add enters move', api.mode(), 'move');
  same('mode: add selected the new rect', api.selectedIndex(), 0);
  same('mode: add used the first preset', api.rects()[0],
    { x: 0.84, y: 0.02, w: 0.14, h: 0.10 });

  /* граница: клавиша всё равно съедена, геометрия не меняется */
  same('key: add left the editor in move mode', api.mode(), 'move');
  api.key(makeEvent(39));
  api.key(makeEvent(39));
  var edge = api.rects()[0];
  same('key: rect reached the right edge', edge.x, 0.86);
  api.key(makeEvent(39));
  same('key: boundary arrow changes nothing', api.rects()[0], edge);
  truthy('key: boundary arrow is still consumed', api.key(makeEvent(39)));

  /* полный список: красная не добавляет, но съедена */
  for (i = api.rects().length; i < 8; i++) { api.add(); }
  var full = api.rects().length;
  truthy('key: red on a full list is consumed', api.key(makeEvent(403)));
  same('key: red on a full list adds nothing', api.rects().length, full);
}

/* ---------------------------------------------------------------------------
 * 5. сохранение и загрузка
 * ------------------------------------------------------------------------ */

function checkPersistence(source) {
  var store = makeStorage();
  var api = loadHeadless(source, store);

  api.setChannel('ntv');
  api.add('tl');
  api.add('tr');
  truthy('save: add persists', typeof store.data[KEY] === 'string');
  var savedConfig = saved(store);
  same('save: schema version is written', savedConfig.version, 1);
  same('save: enabled is written', savedConfig.enabled, true);
  same('save: channels are written', Object.keys(savedConfig.channels), ['ntv']);
  same('save: rect count', savedConfig.channels.ntv.length, 2);
  same('save: first rect geometry', savedConfig.channels.ntv[0],
    { x: 0.02, y: 0.02, w: 0.14, h: 0.1 });

  api.setEnabled(false);
  same('save: disabled state is persisted', saved(store).enabled, false);

  var restored = loadHeadless(source, store);
  same('load: disabled flag is restored', restored.isEnabled(), false);
  restored.setChannel('ntv');
  same('load: rects are restored', restored.rects().length, 2);
  same('load: geometry is restored', restored.rects()[1],
    { x: 0.84, y: 0.02, w: 0.14, h: 0.1 });

  var removeStore = makeStorage();
  var remover = loadHeadless(source, removeStore);
  remover.setChannel('r');
  remover.add('tl');
  remover.add('tr');
  remover.selectNext(-1);
  truthy('save: remove updates memory', remover.remove());
  same('save: remove persists the shorter list', saved(removeStore).channels.r.length, 1);
  var remover2 = loadHeadless(source, removeStore);
  remover2.setChannel('r');
  same('save: remove survives a reload', remover2.rects().length, 1);

  var corrupt = loadHeadless(source, makeStorage({ 'orbit.blackout': '{oops' }));
  same('load: corrupt JSON falls back to defaults', corrupt.isEnabled(), true);
  same('load: corrupt JSON has no rects', corrupt.rects(), []);

  var future = loadHeadless(source, makeStorage({
    'orbit.blackout': '{"version":2,"enabled":false,"channels":{"a":[{"x":0,"y":0,"w":0.1,"h":0.1}]}}'
  }));
  same('load: unknown schema version falls back', future.isEnabled(), true);
  future.setChannel('a');
  same('load: unknown schema has no rects', future.rects(), []);

  var noVersion = loadHeadless(source, makeStorage({
    'orbit.blackout': '{"enabled":false,"channels":{}}'
  }));
  same('load: missing version falls back', noVersion.isEnabled(), true);

  var badBag = loadHeadless(source, makeStorage({
    'orbit.blackout': '{"version":1,"channels":[]}'
  }));
  same('load: channels must be an object', badBag.isEnabled(), true);

  var partial = loadHeadless(source, makeStorage({
    'orbit.blackout': JSON.stringify({
      version: 1,
      enabled: true,
      channels: {
        a: [
          { x: -1, y: -1, w: 0.2, h: 0.2 },
          { x: 'bad', y: 0, w: 0.1, h: 0.1 },
          null
        ],
        b: 'nope'
      }
    })
  }));
  partial.setChannel('a');
  same('load: invalid entries are dropped', partial.rects(),
    [{ x: 0, y: 0, w: 0.2, h: 0.2 }]);
  partial.setChannel('b');
  same('load: non-array channel lists are skipped', partial.rects(), []);

  var ten = [];
  for (var i = 0; i < 10; i++) { ten.push({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }); }
  var capped = loadHeadless(source, makeStorage({
    'orbit.blackout': JSON.stringify({ version: 1, channels: { a: ten } })
  }));
  capped.setChannel('a');
  same('load: stored lists are capped at 8', capped.rects().length, 8);

  var denied = makeStorage();
  denied.failGet = true;
  var deniedApi = loadHeadless(source, denied);
  same('storage: read failure falls back to defaults', deniedApi.isEnabled(), true);
  deniedApi.setChannel('a');
  truthy('storage: memory still works without reads', deniedApi.add('tl'));
  same('storage: save reports failure when setItem throws',
    (function () { denied.failSet = true; return deniedApi.save(); }()), false);

  var quota = makeStorage();
  var quotaApi = loadHeadless(source, quota);
  quotaApi.setChannel('a');
  quota.failSet = true;
  truthy('storage: add still updates memory when save fails', quotaApi.add('tl'));
  same('storage: failed save leaves storage untouched', quota.data[KEY], undefined);

  var bare = loadHeadless(source, null);
  bare.setChannel('a');
  truthy('storage: module works with no localStorage', bare.add('tl'));
  same('storage: save without storage returns false', bare.save(), false);

  /* явная перезагрузка подхватывает внешнее изменение */
  var live = makeStorage();
  var liveApi = loadHeadless(source, live);
  liveApi.setChannel('a');
  liveApi.add('tl');
  liveApi.add('tr');
  same('load: selection is on the last rect before reload', liveApi.selectedIndex(), 1);
  live.data[KEY] = JSON.stringify({
    version: 1,
    enabled: true,
    channels: { a: [{ x: 0.5, y: 0.5, w: 0.2, h: 0.1 }] }
  });
  truthy('load: explicit reload reads storage again', liveApi.load());
  same('load: explicit reload applied the new rect', liveApi.rects(),
    [{ x: 0.5, y: 0.5, w: 0.2, h: 0.1 }]);
  same('load: selection clamps to the shorter list', liveApi.selectedIndex(), 0);
  delete live.data[KEY];
  same('load: empty storage resets to defaults', liveApi.load(), false);
  same('load: reset cleared the rects', liveApi.rects(), []);

  liveApi.setChannel('a');
  liveApi.add('tl');
  liveApi.setEnabled(false);
  truthy('reset: clears the configuration', liveApi.reset());
  same('reset: enabled is restored', liveApi.isEnabled(), true);
  same('reset: channels are cleared', liveApi.rects(), []);
  same('reset: storage is rewritten', saved(live),
    { version: 1, enabled: true, channels: {} });
}

/* ---------------------------------------------------------------------------
 * 6. импорт и экспорт
 * ------------------------------------------------------------------------ */

function checkImportExport(source) {
  var api = loadHeadless(source, makeStorage());
  api.setChannel('a');
  api.add('tl');
  api.add({ x: 0.5, y: 0.5, w: 0.2, h: 0.1 });
  api.setChannel('b');
  api.add('br');

  var text = api.exportJSON();
  var raw = JSON.parse(text);
  same('export: version', raw.version, 1);
  same('export: enabled', raw.enabled, true);
  same('export: channel ids are sorted', Object.keys(raw.channels), ['a', 'b']);
  same('export: channel a count', raw.channels.a.length, 2);
  same('export: channel b count', raw.channels.b.length, 1);

  var target = loadHeadless(source, makeStorage());
  var result = target.importJSON(text);
  same('import: success flag', result.ok, true);
  same('import: channel count', result.channels, 2);
  same('import: rect count', result.rects, 3);
  same('import: round trip is stable', target.exportJSON(), text);
  target.setChannel('a');
  same('import: geometry arrived', target.rects()[1],
    { x: 0.5, y: 0.5, w: 0.2, h: 0.1 });

  var existing = loadHeadless(source, makeStorage());
  existing.setChannel('old');
  existing.add('tl');
  existing.importJSON(text);
  existing.setChannel('old');
  same('import: replaces the previous channels', existing.rects(), []);

  var before = target.exportJSON();
  var bad = target.importJSON('{not json');
  same('import: invalid JSON is rejected', bad.ok, false);
  same('import: invalid JSON keeps the state', target.exportJSON(), before);

  same('import: wrong version is rejected',
    target.importJSON('{"version":2,"channels":{}}').error, 'unsupported version');
  same('import: an array is rejected',
    target.importJSON('[]').error, 'config must be an object');
  same('import: an array of channels is rejected',
    target.importJSON('{"version":1,"channels":[]}').error, 'channels must be an object');
  same('import: a non-string is rejected', target.importJSON({}).ok, false);

  target.setChannel('a');
  target.add('tl');
  target.setEditing(true);
  var off = target.importJSON('{"version":1,"enabled":false}');
  same('import: missing channels means an empty config', off.channels, 0);
  same('import: enabled false is applied', target.isEnabled(), false);
  same('import: disabled config exits the editor', target.isEditing(), false);
  target.setChannel('a');
  same('import: imported config cleared the rects', target.rects(), []);

  var weird = target.importJSON('{"version":1,"enabled":"yes"}');
  same('import: non-boolean enabled defaults to true', weird.ok, true);
  same('import: non-boolean enabled applied as true', target.isEnabled(), true);

  var trimmed = target.importJSON(JSON.stringify({
    version: 1,
    channels: {
      a: [
        { x: -2, y: -2, w: 3, h: 3 },
        { x: 1, y: 1 },
        'junk'
      ],
      b: [],
      c: [{ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }]
    }
  }));
  same('import: only valid entries survive', trimmed.rects, 2);
  same('import: empty channels are omitted', trimmed.channels, 2);
  target.setChannel('a');
  same('import: rect was clamped on import', target.rects(),
    [{ x: 0, y: 0, w: 1, h: 1 }]);

  var ten = [];
  for (var i = 0; i < 10; i++) { ten.push({ x: 0.1, y: 0.1, w: 0.1, h: 0.1 }); }
  var capped = target.importJSON(JSON.stringify({ version: 1, channels: { a: ten } }));
  same('import: channel lists are capped', capped.rects, 8);

  var proto = target.importJSON(
    '{"version":1,"channels":{"__proto__":[{"x":0,"y":0,"w":0.1,"h":0.1}]}}');
  same('import: prototype key is skipped', proto.channels, 0);

  target.setChannel('live');
  target.add('tl');
  target.setEditing(true);
  var replace = target.importJSON('{"version":1,"channels":{"other":[{"x":0,"y":0,"w":0.1,"h":0.1}]}}');
  same('import: replaces while editing', replace.ok, true);
  same('import: editing stays on', target.isEditing(), true);
  same('import: lost channel resets the mode', target.mode(), 'select');
  same('import: lost channel clears the selection', target.selectedIndex(), -1);
  same('import: lost channel shows no rects', target.rects(), []);
}

/* ---------------------------------------------------------------------------
 * 7. DOM (jsdom)
 * ------------------------------------------------------------------------ */

function checkDom(source) {
  var JSDOMClass = getJsdom();
  var windows = [];
  var html = '<!doctype html><html><body>' +
    '<div id="video-wrap"><video id="video"></video></div>' +
    '<div id="box"></div></body></html>';
  var dom = new JSDOMClass(html, { url: 'https://orbit.test/' });
  windows.push(dom.window);
  var win = dom.window;
  var doc = win.document;
  var api = loadInWindow(source, win);
  var layer;
  var rects;
  var hud;

  function rectNode(index) {
    return doc.querySelectorAll('.blackout-rect')[index];
  }

  try {
    /* jsdom отдаёт уже готовый документ, поэтому модуль монтируется сам */
    layer = doc.getElementById('blackout-layer');
    truthy('dom: module auto-mounts on a ready document', !!layer);
    truthy('dom: auto-mount flag', api.isMounted());
    truthy('dom: unmount removes the auto layer', api.unmount());
    same('dom: auto layer is gone after unmount',
      doc.getElementById('blackout-layer'), null);
    truthy('dom: mount succeeds in #video-wrap', api.mount());
    truthy('dom: mounted flag', api.isMounted());
    layer = doc.getElementById('blackout-layer');
    truthy('dom: layer exists', !!layer);
    same('dom: layer parent is the video box', layer.parentNode.id, 'video-wrap');
    same('dom: layer is the last child of the video box',
      layer.parentNode.lastElementChild === layer, true);
    truthy('dom: layer carries the blackout class', hasClass(layer, 'blackout'));
    same('dom: layer is hidden by aria', layer.getAttribute('aria-hidden'), 'true');
    truthy('dom: layer is hidden without a channel', !hasClass(layer, 'is-on'));

    truthy('dom: remount is idempotent', api.mount('video-wrap'));
    same('dom: only one layer exists', doc.querySelectorAll('#blackout-layer').length, 1);

    api.setChannel('a');
    api.add('tr');
    truthy('dom: layer is visible with rects', hasClass(layer, 'is-on'));
    truthy('dom: playback has no editing class', !hasClass(layer, 'is-editing'));
    same('dom: one rect rendered', doc.querySelectorAll('.blackout-rect').length, 1);
    same('dom: rect left', rectNode(0).style.left, '84%');
    same('dom: rect top', rectNode(0).style.top, '2%');
    same('dom: rect width', rectNode(0).style.width, '14%');
    same('dom: rect height', rectNode(0).style.height, '10%');
    same('dom: rect index attribute', rectNode(0).getAttribute('data-index'), '0');
    same('dom: playback has no handles', doc.querySelectorAll('.blackout-handle').length, 0);
    same('dom: playback has no hud', doc.querySelectorAll('.blackout-hud').length, 0);

    api.add('tl');
    rects = doc.querySelectorAll('.blackout-rect');
    same('dom: two rects rendered', rects.length, 2);
    same('dom: DOM order follows the list', [rects[0].style.left, rects[1].style.left],
      ['84%', '2%']);

    truthy('dom: enter the editor', api.setEditing(true));
    truthy('dom: editor class', hasClass(layer, 'is-editing'));
    same('dom: editor selects the first rect', api.selectedIndex(), 0);
    truthy('dom: selected rect marked',
      hasClass(doc.querySelectorAll('.blackout-rect')[0], 'is-selected'));
    truthy('dom: unselected rect not marked',
      !hasClass(doc.querySelectorAll('.blackout-rect')[1], 'is-selected'));
    same('dom: selected rect has four handles',
      doc.querySelectorAll('.blackout-rect')[0].querySelectorAll('.blackout-handle').length, 4);
    same('dom: unselected rect has no handles',
      doc.querySelectorAll('.blackout-rect')[1].querySelectorAll('.blackout-handle').length, 0);
    hud = doc.querySelector('.blackout-hud');
    truthy('dom: editor hud exists', !!hud);
    contains('dom: hud names the mode', hud.textContent, 'правка');
    contains('dom: hud names the position', hud.textContent, '1/2');
    same('dom: hud is the last child', layer.lastElementChild === hud, true);

    api.key(makeEvent(13));
    same('dom: OK moved to move mode', api.mode(), 'move');
    contains('dom: hud follows the mode', doc.querySelector('.blackout-hud').textContent,
      'двигать');
    api.key(makeEvent(39));
    same('dom: arrow moved the rect', rectNode(0).style.left, '85%');
    same('dom: render did not duplicate rects',
      doc.querySelectorAll('.blackout-rect').length, 2);
    same('dom: render did not duplicate the hud',
      doc.querySelectorAll('.blackout-hud').length, 1);

    api.key(makeEvent(13));
    contains('dom: hud shows resize', doc.querySelector('.blackout-hud').textContent, 'размер');
    api.key(makeEvent(39));
    same('dom: resize updated the width', rectNode(0).style.width, '15%');

    api.key(makeEvent(13));
    api.key(makeEvent(405));
    same('dom: yellow deleted the selected rect',
      doc.querySelectorAll('.blackout-rect').length, 1);
    same('dom: remaining rect keeps handles',
      doc.querySelectorAll('.blackout-rect')[0].querySelectorAll('.blackout-handle').length, 4);

    api.setEditing(false);
    truthy('dom: playback class removed', !hasClass(layer, 'is-editing'));
    same('dom: playback hides handles', doc.querySelectorAll('.blackout-handle').length, 0);
    same('dom: playback hides the hud', doc.querySelectorAll('.blackout-hud').length, 0);
    same('dom: rect survives leaving the editor',
      doc.querySelectorAll('.blackout-rect').length, 1);

    api.setEnabled(false);
    truthy('dom: disabling hides the layer', !hasClass(layer, 'is-on'));
    same('dom: disabling clears the layer', layer.childNodes.length, 0);
    api.setEnabled(true);
    truthy('dom: enabling shows the layer', hasClass(layer, 'is-on'));
    same('dom: enabling restores the rect', doc.querySelectorAll('.blackout-rect').length, 1);

    api.setChannel('b');
    truthy('dom: channel without rects hides the layer', !hasClass(layer, 'is-on'));
    truthy('dom: empty channel can enter the editor', api.setEditing(true));
    truthy('dom: editor layer stays visible with no rects', hasClass(layer, 'is-on'));
    contains('dom: empty editor hud', doc.querySelector('.blackout-hud').textContent, '0/0');
    truthy('dom: red adds in the editor', api.key(makeEvent(403)));
    same('dom: red rendered a rect', doc.querySelectorAll('.blackout-rect').length, 1);

    api.setChannel('a');
    truthy('dom: switching channels keeps the editor', api.isEditing());
    same('dom: switching channels reselects', api.selectedIndex(), 0);
    same('dom: switching channels renders its rects',
      doc.querySelectorAll('.blackout-rect').length, 1);

    api.setRects([{ x: 0.25, y: 0.5, w: 0.25, h: 0.125 }]);
    same('dom: setRects updates the left', rectNode(0).style.left, '25%');
    same('dom: setRects updates the top', rectNode(0).style.top, '50%');
    same('dom: setRects updates the width', rectNode(0).style.width, '25%');
    same('dom: setRects updates the height', rectNode(0).style.height, '12.5%');

    truthy('dom: explicit container mount', api.mount('box'));
    same('dom: layer moved to the explicit container', layer.parentNode.id, 'box');
    truthy('dom: default mount moves it back', api.mount());
    same('dom: layer is back in the video box', layer.parentNode.id, 'video-wrap');
    same('dom: missing explicit container is rejected', api.mount('missing'), false);
    same('dom: missing container did not move the layer', layer.parentNode.id, 'video-wrap');

    truthy('dom: unmount succeeds', api.unmount());
    same('dom: layer removed from the document', doc.getElementById('blackout-layer'), null);
    same('dom: unmounted flag', api.isMounted(), false);
    truthy('dom: mount after unmount recreates the layer', api.mount());
    truthy('dom: recreated layer', !!doc.getElementById('blackout-layer'));

    /* документ без #video-wrap: mount() обязан вернуть false */
    var bare = new JSDOMClass('<!doctype html><html><body><div id="stage"></div></body></html>');
    windows.push(bare.window);
    var bareApi = loadInWindow(source, bare.window);
    same('dom: mount without #video-wrap fails', bareApi.mount(), false);
    same('dom: no layer without #video-wrap',
      bare.window.document.getElementById('blackout-layer'), null);
  } finally {
    var i;
    for (i = 0; i < windows.length; i++) {
      try { windows[i].close(); } catch (error) { /* уже закрыт */ }
    }
  }
}

/* ---------------------------------------------------------------------------
 * набор
 * ------------------------------------------------------------------------ */

function runSuite(source) {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];
  checkApi(source);
  checkGeometry(source);
  checkEditingOps(source);
  checkStateMachine(source);
  checkPersistence(source);
  checkImportExport(source);
  checkDom(source);
  return {
    checks: checks,
    passed: passed,
    failed: failed,
    failures: failures
  };
}

function printSummary(result) {
  console.log('');
  console.log('checks: ' + result.checks + ', passed: ' + result.passed +
    ', failed: ' + result.failed);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  FAILED: ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * саботаж: каждая мутация обязана уронить хотя бы одну проверку
 * ------------------------------------------------------------------------ */

var MUTATIONS = [
  {
    name: 'clampRect drops the minimum width',
    search: 'var w = quant(clampNum(rect.w, MIN_W, 1));',
    replace: 'var w = quant(clampNum(rect.w, 0, 1));'
  },
  {
    name: 'clampRect allows width above 1',
    search: 'var w = quant(clampNum(rect.w, MIN_W, 1));',
    replace: 'var w = quant(clampNum(rect.w, MIN_W, 2));'
  },
  {
    name: 'clampRect does not clamp x',
    search: 'var x = quant(clampNum(rect.x, 0, 1 - w));',
    replace: 'var x = quant(rect.x);'
  },
  {
    name: 'clampRect does not clamp y',
    search: 'var y = quant(clampNum(rect.y, 0, 1 - h));',
    replace: 'var y = quant(rect.y);'
  },
  {
    name: 'isRect skips the size checks',
    search: 'return isNum(value.x) && isNum(value.y) && isNum(value.w) && isNum(value.h);',
    replace: 'return isNum(value.x) && isNum(value.y);'
  },
  {
    name: 'schema version is not checked',
    search: 'if (raw.version !== SCHEMA_VERSION) {',
    replace: 'if (false) {'
  },
  {
    name: 'snapshot writes version 0',
    search: 'var out = { version: SCHEMA_VERSION, enabled: state.enabled, channels: {} };',
    replace: 'var out = { version: 0, enabled: state.enabled, channels: {} };'
  },
  {
    name: 'snapshot loses the disabled flag',
    search: 'var out = { version: SCHEMA_VERSION, enabled: state.enabled, channels: {} };',
    replace: 'var out = { version: SCHEMA_VERSION, enabled: true, channels: {} };'
  },
  {
    name: 'add ignores the rectangle cap',
    search: 'if (list.length >= MAX_RECTS) { return false; }',
    replace: 'if (false) { return false; }'
  },
  {
    name: 'add does not persist',
    search: '    list.push(rect);\n' +
      '    state.selected = list.length - 1;\n' +
      '    save();\n' +
      '    render();',
    replace: '    list.push(rect);\n' +
      '    state.selected = list.length - 1;\n' +
      '    render();'
  },
  {
    name: 'remove does not persist',
    search: '    if (!list.length) {\n' +
      '      state.selected = -1;\n' +
      '      if (state.editing) { state.mode = \'select\'; }\n' +
      '    }\n' +
      '    save();',
    replace: '    if (!list.length) {\n' +
      '      state.selected = -1;\n' +
      '      if (state.editing) { state.mode = \'select\'; }\n' +
      '    }\n'
  },
  {
    name: 'move does not clamp the right edge',
    search: 'var x = quant(clampNum(rect.x + dx, 0, 1 - rect.w));',
    replace: 'var x = quant(clampNum(rect.x + dx, 0, 2));'
  },
  {
    name: 'move does not clamp the left edge',
    search: 'var x = quant(clampNum(rect.x + dx, 0, 1 - rect.w));',
    replace: 'var x = quant(rect.x + dx);'
  },
  {
    name: 'resize grows past the right edge',
    search: 'var w = quant(clampNum(rect.w + dw, MIN_W, 1 - rect.x));',
    replace: 'var w = quant(clampNum(rect.w + dw, MIN_W, 2));'
  },
  {
    name: 'resize drops the minimum width',
    search: 'var w = quant(clampNum(rect.w + dw, MIN_W, 1 - rect.x));',
    replace: 'var w = quant(clampNum(rect.w + dw, 0.0001, 1 - rect.x));'
  },
  {
    name: 'move accepts NaN deltas',
    search: 'if (!isNum(dx) || !isNum(dy)) { return false; }',
    replace: 'if (false) { return false; }'
  },
  {
    name: 'selectNext does not wrap',
    search: 'next = ((state.selected + step) % count + count) % count;',
    replace: 'next = state.selected + step;\n      if (next >= count) { next = count - 1; }'
  },
  {
    name: 'OK does not enter resize',
    search: '      } else if (state.mode === \'move\') {\n        state.mode = \'resize\';',
    replace: '      } else if (false) {\n        state.mode = \'resize\';'
  },
  {
    name: 'red key does not add',
    search: 'if (code === 403) {\n      add();',
    replace: 'if (code === 403) {\n      remove();'
  },
  {
    name: 'yellow key does not delete',
    search: 'if (code === 405 || code === 46) {\n      remove();',
    replace: 'if (code === 405 || code === 46) {\n      add();'
  },
  {
    name: 'BACK does not exit the editor',
    search: '      setEditing(false);\n      prevent(event);',
    replace: '      render();\n      prevent(event);'
  },
  {
    name: 'editing is allowed while disabled',
    search: 'if (!state.enabled || !state.channel) { return false; }',
    replace: 'if (!state.channel) { return false; }'
  },
  {
    name: 'disabling keeps the editor open',
    search: '    state.enabled = !!on_;\n' +
      '    if (!state.enabled) {\n' +
      '      state.editing = false;\n' +
      '      state.mode = \'off\';\n' +
      '      state.selected = -1;\n' +
      '    }',
    replace: '    state.enabled = !!on_;\n' +
      '    if (false) {\n' +
      '      state.editing = false;\n' +
      '      state.mode = \'off\';\n' +
      '      state.selected = -1;\n' +
      '    }'
  },
  {
    name: 'handles are drawn during playback',
    search: 'var selected = state.editing && index === state.selected;',
    replace: 'var selected = index === state.selected;'
  },
  {
    name: 'rect percentages use a 0..1000 scale',
    search: 'return parseFloat((value * 100).toFixed(4)) + \'%\';',
    replace: 'return parseFloat((value * 1000).toFixed(4)) + \'%\';'
  },
  {
    name: 'render keeps stale rectangles',
    search: 'while (layer.firstChild) { layer.removeChild(layer.firstChild); }',
    replace: ''
  },
  {
    name: 'mount attaches the layer to the body',
    search: 'if (layer.parentNode !== host) { host.appendChild(layer); }',
    replace: 'if (layer.parentNode !== host) { doc.body.appendChild(layer); }'
  },
  {
    name: 'rects leaks the internal array',
    search: 'for (i = 0; i < list.length; i++) { out.push(copyRect(list[i])); }',
    replace: 'for (i = 0; i < list.length; i++) { out.push(list[i]); }'
  },
  {
    name: 'presets leaks the internal table',
    search: 'tl: copyRect(PRESETS.tl),',
    replace: 'tl: PRESETS.tl,'
  },
  {
    name: 'import merges instead of replacing',
    search: 'state.channels = parsed.channels;',
    replace: 'if (!Object.keys(state.channels).length) { state.channels = parsed.channels; }'
  },
  {
    name: 'setRects does not sanitize',
    search: 'var clean = sanitizeList(list);',
    replace: 'var clean = list.slice();'
  },
  {
    name: 'setChannel keeps the old selection',
    search: 'state.selected = listFor(next).length ? 0 : -1;',
    replace: 'state.selected = state.selected;'
  },
  {
    name: 'load ignores stored geometry',
    search: 'state.channels = result.channels;',
    replace: 'state.channels = state.channels;'
  },
  {
    name: 'setEnabled does not persist',
    search: '    save();\n    render();\n    return state.enabled;',
    replace: '    render();\n    return state.enabled;'
  },
  {
    name: 'reset keeps the old channels',
    search: '  function reset() {\n    state.channels = Object.create(null);',
    replace: '  function reset() {\n    state.channels = state.channels;'
  },
  {
    name: 'key consumes events outside the editor',
    search: 'if (!state.editing || !event) { return false; }',
    replace: 'if (!state.editing || !event) { return true; }'
  },
  {
    name: 'mode is wrong while the editor is off',
    search: 'mode: function () { return state.mode; },',
    replace: 'mode: function () { return state.editing ? state.mode : \'select\'; },'
  },
  {
    name: 'exiting the editor keeps the selection',
    search: '        state.editing = false;\n' +
      '        state.mode = \'off\';\n' +
      '        state.selected = -1;\n' +
      '        render();',
    replace: '        state.editing = false;\n' +
      '        state.mode = \'off\';\n' +
      '        render();'
  },
  {
    name: 'default add always uses the top-right corner',
    search: 'var key = ADD_ORDER[list.length % ADD_ORDER.length];',
    replace: 'var key = ADD_ORDER[0];'
  },
  {
    name: 'green key never changes the corner',
    search: 'return applyPreset(CORNER_ORDER[(index + 1) % CORNER_ORDER.length]);',
    replace: 'return applyPreset(current);'
  },
  {
    name: 'delete leaves the selection dangling',
    search: 'if (state.selected >= list.length) { state.selected = list.length - 1; }',
    replace: 'if (false) { state.selected = list.length - 1; }'
  },
  {
    name: 'clearChannel keeps the list',
    search: 'delete state.channels[state.channel];',
    replace: 'state.channels[state.channel] = state.channels[state.channel];'
  },
  {
    name: 'unmount leaves the layer in the document',
    search: 'if (state.layer && state.layer.parentNode) {\n' +
      '      state.layer.parentNode.removeChild(state.layer);\n' +
      '    }',
    replace: 'if (false) {\n' +
      '      state.layer.parentNode.removeChild(state.layer);\n' +
      '    }'
  }
];

function selfTest(source) {
  var ok = true;
  var baseline;
  try {
    baseline = runSuite(source);
  } catch (error) {
    console.log('SELF-TEST FAIL: baseline threw: ' +
      (error && error.stack ? error.stack : error));
    process.exit(1);
  }
  console.log('SELF-TEST baseline: ' + baseline.passed + ' passed, ' +
    baseline.failed + ' failed, ' + baseline.checks + ' checks');
  if (baseline.failed !== 0) {
    printSummary(baseline);
    console.log('SELF-TEST FAIL: baseline is not green');
    process.exit(1);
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
        ' (run throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (caught) {
      console.log('    e.g. ' + result.failures.slice(0, 3).join('; '));
    } else {
      ok = false;
    }
  }

  console.log('');
  console.log('MUTATIONS: ' + MUTATIONS.length);
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* ---------------------------------------------------------------------------
 * запуск
 * ------------------------------------------------------------------------ */

var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
