/*
 * tests/pipmode.test.js — проверка js/pipmode.js без зависимостей.
 * Запуск:  node tests/pipmode.test.js ./js/pipmode.js
 * Саботаж: node tests/pipmode.test.js ./js/pipmode.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * Покрыто: состояние attached/away, пауза против PIP, математика
 * -50 % громкости, восстановление и идемпотентность (повторный уход
 * не делит звук ещё раз), mute, ошибка/пауза/отсутствие видео,
 * геометрия углов и safe-area, инжект стилей ровно один раз,
 * три стратегии quitApp с фолбэками.
 *
 * Сам модуль — strict ES5 для webOS 3.0; этот файл исполняется на node.
 * DOM подделан минимально: getElementById, createElement, classList,
 * style, head.appendChild — ровно то, что модуль использует.
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/pipmode.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);
var VERBOSE = !SELF_TEST;

/* ---------------------------------------------------------------------------
 * счётчики
 * ------------------------------------------------------------------------ */

var checks = 0;
var passed = 0;
var failed = 0;
var failures = [];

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

function truthy(label, value) {
  return check(!!value, label, 'got ' + JSON.stringify(value));
}

function near(label, actual, expected, epsilon) {
  var eps = typeof epsilon === 'number' ? epsilon : 1e-12;
  return check(typeof actual === 'number' && Math.abs(actual - expected) <= eps,
    label, 'expected ~' + expected + ', got ' + actual);
}

/* ---------------------------------------------------------------------------
 * фейковый DOM
 * ------------------------------------------------------------------------ */

function makeElement(nodes, id) {
  var el = {
    id: id || '',
    tagName: 'DIV',
    type: '',
    textContent: '',
    className: '',
    style: {},
    children: [],
    attrs: {},
    _classes: []
  };
  el.classList = {
    contains: function (name) { return el._classes.indexOf(name) >= 0; },
    add: function (name) {
      if (el._classes.indexOf(name) < 0) { el._classes.push(name); }
      el.className = el._classes.join(' ');
    },
    remove: function (name) {
      var i = el._classes.indexOf(name);
      if (i >= 0) { el._classes.splice(i, 1); }
      el.className = el._classes.join(' ');
    }
  };
  el.appendChild = function (child) {
    el.children.push(child);
    if (child && child.id) { nodes[child.id] = child; }
    return child;
  };
  el.setAttribute = function (key, value) { el.attrs[key] = value; };
  el.getAttribute = function (key) { return el.attrs[key]; };
  return el;
}

function makeDoc() {
  var nodes = {};
  var doc = {
    head: null,
    createElement: function (tag) {
      var el = makeElement(nodes, '');
      el.tagName = String(tag).toUpperCase();
      return el;
    },
    getElementById: function (id) {
      return Object.prototype.hasOwnProperty.call(nodes, id) ? nodes[id] : null;
    },
    /* QA-хелпер: зарегистрировать элемент с id, как в index.html */
    add: function (id) {
      var el = makeElement(nodes, id);
      nodes[id] = el;
      return el;
    }
  };
  doc.head = makeElement(nodes, 'head');
  nodes.head = doc.head;
  return doc;
}

function makeVideo(options) {
  var o = options || {};
  return {
    paused: (typeof o.paused === 'boolean') ? o.paused : false,
    ended: !!o.ended,
    muted: !!o.muted,
    volume: (typeof o.volume === 'number') ? o.volume : 1,
    pauseCalls: 0,
    playCalls: 0,
    pause: function () {
      this.paused = true;
      this.pauseCalls = this.pauseCalls + 1;
    },
    play: function () {
      this.paused = false;
      this.playCalls = this.playCalls + 1;
    }
  };
}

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
  return {
    data: data,
    getItem: function (name) {
      return Object.prototype.hasOwnProperty.call(data, name) ? data[name] : null;
    },
    setItem: function (name, value) { data[name] = String(value); }
  };
}

function makeWindow() {
  var win = {
    closeCalls: 0,
    close: function () { win.closeCalls = win.closeCalls + 1; }
  };
  return win;
}

function loadApi(source) {
  var sandbox = {window: {}, document: null, console: console};
  vm.runInNewContext(source, sandbox, {filename: MODULE_PATH});
  return sandbox.window.OrbitPip;
}

function makeEnv(source, options) {
  var o = options || {};
  var doc = o.doc || makeDoc();
  var win = o.win || makeWindow();
  var video = (o.video === null) ? null : (o.video || makeVideo());
  var screen = (o.screen === null) ? null : (o.screen || doc.add('screen-player'));
  var wrap = (o.wrap === null) ? null : (o.wrap || doc.add('video-wrap'));
  var storage = o.storage || makeStorage();

  var createOpts = {
    window: win,
    document: doc,
    storage: storage,
    screen: screen,
    wrap: wrap
  };
  if (o.video === null) {
    createOpts.video = null;
  } else {
    createOpts.video = video;
  }
  if (typeof o.width === 'number') { createOpts.width = o.width; }
  if (typeof o.margin === 'number') { createOpts.margin = o.margin; }

  var api = loadApi(source);
  return {
    api: api,
    pip: api.create(createOpts),
    doc: doc,
    win: win,
    video: video,
    screen: screen,
    wrap: wrap,
    storage: storage
  };
}

function styleText(env) {
  var i;
  for (i = 0; i < env.doc.head.children.length; i++) {
    if (env.doc.head.children[i].id === 'orbit-pip-style') {
      return env.doc.head.children[i].textContent;
    }
  }
  return '';
}

/* ---------------------------------------------------------------------------
 * проверки
 * ------------------------------------------------------------------------ */

function testSurface(source) {
  var api = loadApi(source);
  truthy('OrbitPip загружен', api);
  truthy('create — функция', api && typeof api.create === 'function');
  truthy('quitApp — функция', api && typeof api.quitApp === 'function');
  same('ключ настройки поведения', api.keys.behavior, 'orbit.leave');
  same('ключ настройки угла', api.keys.corner, 'orbit.pip.corner');
  same('угол по умолчанию — нижний правый', api.defaults.corner, 'br');
  same('доля громкости — 0.5', api.defaults.ratio, 0.5);
  same('URI закрытия через Luna', api.closeUri,
    'luna://com.webos.applicationManager/close');
  same('id приложения', api.appId, 'com.orbit.iptv');
}

function testBehavior(source) {
  var env = makeEnv(source);
  same('поведение по умолчанию — пауза', env.pip.behavior(), 'pause');
  same('setBehavior(pip) возвращает pip', env.pip.setBehavior('pip'), 'pip');
  same('setBehavior сохраняет в localStorage',
    env.storage.data['orbit.leave'], 'pip');
  same('behavior() видит сохранённое', env.pip.behavior(), 'pip');
  same('невалидное значение не меняет настройку',
    env.pip.setBehavior('shrink'), 'pip');
  same('невалидное значение не пишется',
    env.storage.data['orbit.leave'], 'pip');
  same('setBehavior(pause) возвращает pause', env.pip.setBehavior('pause'), 'pause');
  same('pause тоже сохраняется', env.storage.data['orbit.leave'], 'pause');

  var preset = makeEnv(source, {storage: makeStorage({'orbit.leave': 'pip'})});
  same('сохранённый pip читается при создании', preset.pip.behavior(), 'pip');

  var broken = makeEnv(source, {storage: makeStorage({'orbit.leave': 'bogus'})});
  same('испорченное значение падает в pause', broken.pip.behavior(), 'pause');
}

function testPauseMode(source) {
  var env = makeEnv(source);
  var result = env.pip.leavePlayer({});
  same('пауза: действие', result.action, 'paused');
  same('пауза: поведение в результате', result.behavior, 'pause');
  same('пауза: поток играл', result.wasPlaying, true);
  same('пауза: флаг для возврата', result.pausedByMenu, true);
  same('пауза: video.pause вызван один раз', env.video.pauseCalls, 1);
  same('пауза: громкость не тронута', env.video.volume, 1);
  same('пауза: класс PIP не ставится', env.screen._classes.length, 0);
  same('пауза: transform не ставится', env.wrap.style.transform, undefined);
  same('пауза: стили не инжектируются', env.doc.head.children.length, 0);

  var again = env.pip.leavePlayer({});
  same('повторный уход с уже стоящим потоком — none', again.action, 'none');
  same('повторный уход: причина not-playing', again.reason, 'not-playing');

  var back = env.pip.returnToPlayer();
  same('возврат после паузы: restored', back.restored, false);
  same('возврат после паузы: wasPip', back.wasPip, false);
  same('возврат после паузы: pausedByMenu', back.pausedByMenu, true);
  same('возврат после паузы: громкость', back.volume, 1);

  var twice = env.pip.returnToPlayer();
  same('второй возврат не повторяет pausedByMenu', twice.pausedByMenu, false);
}

function testPipMode(source) {
  var env = makeEnv(source);
  env.pip.setBehavior('pip');
  var result = env.pip.leavePlayer({});

  same('pip: действие', result.action, 'pip');
  same('pip: флаг', result.pip, true);
  same('pip: video.pause НЕ вызывается', env.video.pauseCalls, 0);
  same('pip: громкость ровно -50 %', env.video.volume, 0.5);
  same('pip: base в результате', result.volume.base, 1);
  same('pip: applied в результате', result.volume.applied, 0.5);

  truthy('pip: класс orbit-pip на экране',
    env.screen.classList.contains('orbit-pip'));
  same('pip: transform',
    env.wrap.style.transform, 'translate3d(1392px, 762px, 0) scale(0.25)');
  same('pip: -webkit-transform продублирован',
    env.wrap.style.webkitTransform, env.wrap.style.transform);
  same('pip: origin 0 0', env.wrap.style.transformOrigin, '0 0');

  same('pip: геометрия', result.geometry, {
    corner: 'br',
    x: 1392,
    y: 762,
    width: 480,
    height: 270,
    scale: 0.25,
    margin: 48
  });
  same('pip: isPipActive', env.pip.isPipActive(), true);

  same('pip: стили инжектированы один раз', env.doc.head.children.length, 1);
  truthy('pip: css содержит селектор экрана',
    styleText(env).indexOf('#screen-player.orbit-pip') === 0);
  truthy('pip: css прячет шапку и панель',
    styleText(env).indexOf('.hdr') > -1 && styleText(env).indexOf('.ctlbar') > -1);

  var again = env.pip.leavePlayer({});
  same('повторный pip-уход не делит звук ещё раз', env.video.volume, 0.5);
  same('повторный pip-уход: base сохранён', again.volume.base, 1);

  var back = env.pip.returnToPlayer();
  same('pip-возврат: restored', back.restored, true);
  same('pip-возврат: wasPip', back.wasPip, true);
  same('pip-возврат: pausedByMenu', back.pausedByMenu, false);
  same('pip-возврат: громкость восстановлена', env.video.volume, 1);
  same('pip-возврат: класс снят',
    env.screen.classList.contains('orbit-pip'), false);
  same('pip-возврат: transform очищен', env.wrap.style.transform, '');
  same('pip-возврат: isPipActive', env.pip.isPipActive(), false);

  env.pip.leavePlayer({});
  same('повторный вход не дублирует style', env.doc.head.children.length, 1);
}

function testPipVolume(source) {
  var env = makeEnv(source, {video: makeVideo({volume: 0.8})});
  env.pip.setBehavior('pip');
  var result = env.pip.leavePlayer({});
  same('0.8 -> applied 0.4', result.volume.applied, 0.4);
  same('0.8 -> video.volume 0.4', env.video.volume, 0.4);
  env.pip.returnToPlayer();
  same('0.8 восстановлена', env.video.volume, 0.8);

  var muted = makeEnv(source, {video: makeVideo({muted: true})});
  muted.pip.setBehavior('pip');
  muted.pip.leavePlayer({});
  same('mute не снимается', muted.video.muted, true);
  same('mute: громкость всё равно -50 %', muted.video.volume, 0.5);
  muted.pip.returnToPlayer();
  same('mute: громкость восстановлена', muted.video.volume, 1);
  same('mute: флаг остался', muted.video.muted, true);

  var zero = makeEnv(source, {video: makeVideo({volume: 0})});
  zero.pip.setBehavior('pip');
  zero.pip.leavePlayer({});
  same('нулевая громкость остаётся нулевой', zero.video.volume, 0);
}

function testGuards(source) {
  var pausedEnv = makeEnv(source, {video: makeVideo({paused: true})});
  pausedEnv.pip.setBehavior('pip');
  var pausedResult = pausedEnv.pip.leavePlayer({});
  same('стоящий поток: none', pausedResult.action, 'none');
  same('стоящий поток: причина', pausedResult.reason, 'not-playing');
  same('стоящий поток: громкость не тронута', pausedEnv.video.volume, 1);
  same('стоящий поток: класс не ставится',
    pausedEnv.screen.classList.contains('orbit-pip'), false);

  var endedEnv = makeEnv(source, {video: makeVideo({ended: true})});
  same('закончившийся поток: none', endedEnv.pip.leavePlayer({}).action, 'none');

  var errorEnv = makeEnv(source);
  var errorResult = errorEnv.pip.leavePlayer({errorMode: true});
  same('карточка ошибки: none', errorResult.action, 'none');
  same('карточка ошибки: причина', errorResult.reason, 'error');
  same('карточка ошибки: не пауза', errorEnv.video.pauseCalls, 0);
  same('карточка ошибки: громкость', errorEnv.video.volume, 1);

  var noVideo = makeEnv(source, {video: null});
  var noVideoResult = noVideo.pip.leavePlayer({});
  same('нет видео: none', noVideoResult.action, 'none');
  same('нет видео: причина', noVideoResult.reason, 'no-video');

  var noScreen = makeEnv(source, {screen: null});
  noScreen.pip.setBehavior('pip');
  var noScreenResult = noScreen.pip.leavePlayer({});
  same('нет #screen-player: деградация в паузу', noScreenResult.action, 'paused');
  same('нет #screen-player: поведение pause', noScreenResult.behavior, 'pause');
  same('нет #screen-player: причина', noScreenResult.reason, 'no-elements');
  same('нет #screen-player: pause вызван', noScreen.video.pauseCalls, 1);
  same('нет #screen-player: громкость не тронута', noScreen.video.volume, 1);

  var noWrap = makeEnv(source, {wrap: null});
  noWrap.pip.setBehavior('pip');
  var noWrapResult = noWrap.pip.leavePlayer({});
  same('нет #video-wrap: деградация в паузу', noWrapResult.action, 'paused');
  same('нет #video-wrap: причина', noWrapResult.reason, 'no-elements');
}

function testGeometry(source) {
  var env = makeEnv(source);
  same('br: x', env.pip.geometry().x, 1392);
  same('br: y', env.pip.geometry().y, 762);

  same('setCorner(bl)', env.pip.setCorner('bl'), 'bl');
  same('bl: x', env.pip.geometry().x, 48);
  same('bl: y', env.pip.geometry().y, 762);
  same('bl сохраняется', env.storage.data['orbit.pip.corner'], 'bl');

  same('setCorner(tr)', env.pip.setCorner('tr'), 'tr');
  same('tr: x', env.pip.geometry().x, 1392);
  same('tr: y', env.pip.geometry().y, 48);

  same('setCorner(tl)', env.pip.setCorner('tl'), 'tl');
  same('tl: x', env.pip.geometry().x, 48);
  same('tl: y', env.pip.geometry().y, 48);

  same('невалидный угол игнорируется', env.pip.setCorner('center'), 'tl');
  same('невалидный угол не пишется', env.storage.data['orbit.pip.corner'], 'tl');

  var preset = makeEnv(source, {storage: makeStorage({'orbit.pip.corner': 'bl'})});
  same('сохранённый угол читается', preset.pip.corner(), 'bl');

  var wide = makeEnv(source, {margin: 100});
  var wideBox = wide.pip.geometry();
  same('safe-area margin: x', wideBox.x, 1340);
  same('safe-area margin: y', wideBox.y, 710);
  same('safe-area margin: в результате', wideBox.margin, 100);

  var big = makeEnv(source, {width: 640});
  var bigBox = big.pip.geometry();
  same('ширина настраивается', bigBox.width, 640);
  same('высота производная', bigBox.height, 360);
  near('scale производный', bigBox.scale, 640 / 1920);

  var bad = makeEnv(source, {storage: makeStorage({'orbit.pip.corner': 'zz'})});
  same('испорченный угол падает в br', bad.pip.corner(), 'br');
}

function testBehaviorSwitchWhileAway(source) {
  var env = makeEnv(source);
  env.pip.setBehavior('pip');
  env.pip.leavePlayer({});
  same('переключение: сначала pip', env.video.volume, 0.5);
  same('переключение: класс стоит',
    env.screen.classList.contains('orbit-pip'), true);

  env.pip.setBehavior('pause');
  var result = env.pip.leavePlayer({});
  same('переключение: уход теперь в паузу', result.action, 'paused');
  same('переключение: громкость восстановлена до паузы', env.video.volume, 1);
  same('переключение: класс снят',
    env.screen.classList.contains('orbit-pip'), false);
  same('переключение: pip выключен', env.pip.isPipActive(), false);
}

function testAbort(source) {
  var env = makeEnv(source);
  env.pip.setBehavior('pip');
  env.pip.leavePlayer({});
  var aborted = env.pip.abort();
  same('abort: флаг', aborted.aborted, true);
  same('abort: не продолжать', aborted.pausedByMenu, false);
  same('abort: громкость восстановлена', env.video.volume, 1);
  same('abort: класс снят', env.screen.classList.contains('orbit-pip'), false);
  same('abort: isPipActive', env.pip.isPipActive(), false);

  var pauseEnv = makeEnv(source);
  pauseEnv.pip.leavePlayer({});
  var pauseAbort = pauseEnv.pip.abort();
  same('abort после паузы: pausedByMenu снят', pauseAbort.pausedByMenu, false);
}

function testQuit(source) {
  var env = makeEnv(source);
  var platformCalls = 0;
  env.win.OrbitPlatform = {
    exit: function () { platformCalls = platformCalls + 1; }
  };
  var lunaCalls = 0;
  env.win.OrbitLuna = {
    available: true,
    request: function () { lunaCalls = lunaCalls + 1; return {cancel: function () {}}; }
  };

  same('quit: платформенный выход первым',
    env.pip.quitApp({}), 'platform.exit');
  same('quit: OrbitPlatform.exit вызван', platformCalls, 1);
  same('quit: Luna не тронута', lunaCalls, 0);
  same('quit: window.close не тронут', env.win.closeCalls, 0);

  var throwing = makeEnv(source);
  throwing.win.OrbitPlatform = {
    exit: function () { throw new Error('no exit'); }
  };
  var closeUri = '';
  var closeParams = null;
  throwing.win.OrbitLuna = {
    available: true,
    request: function (uri, params) {
      closeUri = uri;
      closeParams = params;
      return {cancel: function () {}};
    }
  };
  same('quit: исключение платформы уводит в Luna',
    throwing.pip.quitApp({}), 'luna.close');
  same('quit: URI applicationManager/close', closeUri,
    'luna://com.webos.applicationManager/close');
  same('quit: id приложения в параметрах', closeParams, {id: 'com.orbit.iptv'});
  same('quit: window.close не тронут', throwing.win.closeCalls, 0);

  var refusing = makeEnv(source);
  refusing.win.OrbitPlatform = {exit: function () { return false; }};
  refusing.win.OrbitLuna = {
    available: true,
    request: function () { return {cancel: function () {}}; }
  };
  same('quit: exit()===false уводит в Luna',
    refusing.pip.quitApp({}), 'luna.close');

  var custom = makeEnv(source);
  var customParams = null;
  custom.win.OrbitLuna = {
    available: true,
    request: function (uri, params) {
      customParams = params;
      return {cancel: function () {}};
    }
  };
  custom.pip.quitApp({appId: 'com.example.app'});
  same('quit: appId настраивается', customParams, {id: 'com.example.app'});

  var noBridge = makeEnv(source);
  var noBridgeCalls = 0;
  noBridge.win.OrbitLuna = {
    available: false,
    request: function () { noBridgeCalls = noBridgeCalls + 1; return null; }
  };
  same('quit: мост недоступен — window.close',
    noBridge.pip.quitApp({}), 'window.close');
  same('quit: request не вызывался', noBridgeCalls, 0);
  same('quit: window.close вызван', noBridge.win.closeCalls, 1);

  var nullHandle = makeEnv(source);
  nullHandle.win.OrbitLuna = {
    available: true,
    request: function () { return null; }
  };
  same('quit: request вернул null — window.close',
    nullHandle.pip.quitApp({}), 'window.close');
  same('quit: fallback закрыл окно', nullHandle.win.closeCalls, 1);

  var syncFail = makeEnv(source);
  syncFail.win.OrbitLuna = {
    available: true,
    request: function (uri, params, onData, onFail) {
      onFail({returnValue: false});
      return {cancel: function () {}};
    }
  };
  same('quit: синхронный отказ Luna — window.close',
    syncFail.pip.quitApp({}), 'window.close');
  same('quit: окно закрыто ровно один раз', syncFail.win.closeCalls, 1);

  var throwingLuna = makeEnv(source);
  throwingLuna.win.OrbitLuna = {
    available: true,
    request: function () { throw new Error('bridge died'); }
  };
  same('quit: исключение Luna — window.close',
    throwingLuna.pip.quitApp({}), 'window.close');
  same('quit: окно закрыто после исключения', throwingLuna.win.closeCalls, 1);

  var bare = makeEnv(source);
  bare.win.close = function () { throw new Error('close blocked'); };
  same('quit: ничего не сработало — none', bare.pip.quitApp({}), 'none');
}

/* ---------------------------------------------------------------------------
 * саботаж
 * ------------------------------------------------------------------------ */

var MUTATIONS = [
  {
    name: 'PIP не делит громкость пополам',
    search: '          setVolume(video, base * PIP_RATIO);',
    replace: '          setVolume(video, base);'
  },
  {
    name: 'базовая громкость запоминается как 1',
    search: '          state.baseVolume = base;',
    replace: '          state.baseVolume = 1;'
  },
  {
    name: 'повторный pip-уход делит звук ещё раз',
    search: '        if (!state.pip) {',
    replace: '        if (true) {'
  },
  {
    name: 'карточка ошибки игнорируется',
    search: '      if (call.errorMode) {',
    replace: '      if (false) {'
  },
  {
    name: 'поведение по умолчанию — pip',
    search: "      return (raw === 'pip') ? 'pip' : 'pause';",
    replace: "      return 'pip';"
  },
  {
    name: 'невалидное поведение принимается',
    search: "      if (value !== 'pause' && value !== 'pip') { return behavior(); }",
    replace: '      if (false) { return behavior(); }'
  },
  {
    name: 'нижний правый угол считается слева',
    search: '        x = STAGE_W - boxWidth - margin;',
    replace: '        x = margin;'
  },
  {
    name: 'нижний правый угол считается сверху',
    search: '        y = STAGE_H - boxHeight - margin;',
    replace: '        y = margin;'
  },
  {
    name: 'класс PIP не снимается при возврате',
    search: '      removeClass(screen, PIP_CLASS);',
    replace: '      addClass(screen, PIP_CLASS);'
  },
  {
    name: 'возврат ставит громкость 1 вместо base',
    search: '        setVolume(video, state.baseVolume);',
    replace: '        setVolume(video, 1);'
  },
  {
    name: 'возврат не сообщает о паузе меню',
    search: '      state.pausedByMenu = true;',
    replace: '      state.pausedByMenu = false;'
  },
  {
    name: 'OrbitPlatform.exit игнорируется',
    search: "    if (platform && typeof platform.exit === 'function') {",
    replace: '    if (false) {'
  },
  {
    name: 'Luna-успех рапортует window.close',
    search: "      if (handle) { return 'luna.close'; }",
    replace: "      if (handle) { return 'window.close'; }"
  },
  {
    name: 'недоступный мост всё равно вызывает Luna',
    search: '      return luna.available !== false;',
    replace: '      return true;'
  },
  {
    name: 'класс мини-плеера переименован',
    search: "  var PIP_CLASS = 'orbit-pip';",
    replace: "  var PIP_CLASS = 'pip';"
  },
  {
    name: 'возврат не очищает PIP',
    search: '      if (state.pip) { clearPip(); }',
    replace: '      if (false) { clearPip(); }'
  },
  {
    name: 'флаг pip не поднимается',
    search: '          state.pip = true;',
    replace: '          state.pip = false;'
  },
  {
    name: 'деградация без разметки рапортует pip',
    search: "          result.behavior = 'pause';",
    replace: "          result.behavior = 'pip';"
  },
  {
    name: 'смена поведения не восстанавливает громкость',
    search: '      setVolume(video, base);',
    replace: '      setVolume(video, 0);'
  }
];

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];

  testSurface(source);
  testBehavior(source);
  testPauseMode(source);
  testPipMode(source);
  testPipVolume(source);
  testGuards(source);
  testGeometry(source);
  testBehaviorSwitchWhileAway(source);
  testAbort(source);
  testQuit(source);

  return {checks: checks, passed: passed, failed: failed, failures: failures};
}

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed +
    ' failed, ' + base.checks + ' checks');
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
      console.log('SABOTAGE PASS: ' + mutation.name +
        ' (suite throws: ' + error.message + ')');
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

var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var summary = runSuite(source);
  console.log('checks: ' + summary.checks + ', passed: ' + summary.passed +
    ', failed: ' + summary.failed);
  var failureIndex;
  for (failureIndex = 0; failureIndex < summary.failures.length; failureIndex++) {
    console.log('FAIL ' + summary.failures[failureIndex]);
  }
  console.log('RESULT: ' + (summary.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(summary.failed === 0 ? 0 : 1);
}
