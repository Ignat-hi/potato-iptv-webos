/*
 * tests/mseplayer.test.js — js/mseplayer.js без jsdom.
 *
 * Запуск:  node tests/mseplayer.test.js ./js/mseplayer.js
 * Саботаж: node tests/mseplayer.test.js ./js/mseplayer.js --self-test
 *          (каждый мутант обязан уронить хотя бы одну проверку)
 *
 * Окружение поддельное: window/document, hls.js (window.Hls),
 * MediaSource, video и таймеры — всё синхронное, сети нет.
 *
 * Покрыто: engine-gate (handles), supported() по MediaSource,
 * ленивая single-flight загрузка vendor-скрипта, ошибка/таймаут
 * загрузки и повтор, конфиг hls.js, attachMedia/loadSource,
 * MANIFEST_PARSED -> play, seek только для VOD, fatal vs non-fatal,
 * восстановление сети (2 попытки, backoff) и медиа (1 попытка),
 * video.error, destroy/stop с полным teardown без утечек,
 * качественная карта НТВ из channels.js + playlist.js, ES5-синтаксис.
 *
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_ARG = './js/mseplayer.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_ARG = ARGS[argIndex];
    break;
  }
}
var MODULE_PATH = path.resolve(MODULE_ARG);
var ROOT = path.resolve(__dirname, '..');
var VERBOSE = !SELF_TEST;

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
    if (VERBOSE) { console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : '')); }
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

function contains(label, haystack, needle) {
  return check(String(haystack).indexOf(needle) >= 0, label,
    'нет ' + JSON.stringify(needle) + ' в ' + JSON.stringify(String(haystack)));
}

/* ---------------------------------------------------------------
   Поддельные hls.js, video, document, таймеры
   --------------------------------------------------------------- */

function makeVideo(log) {
  var listeners = {};
  return {
    duration: Infinity,
    currentTime: 0,
    muted: false,
    addEventListener: function (type, fn) {
      log.videoAdded++;
      if (!listeners[type]) { listeners[type] = []; }
      listeners[type].push(fn);
    },
    removeEventListener: function (type, fn) {
      log.videoRemoved++;
      var list = listeners[type] || [];
      var i;
      for (i = 0; i < list.length; i++) {
        if (list[i] === fn) { list.splice(i, 1); return; }
      }
    },
    listenerCount: function (type) {
      return (listeners[type] || []).length;
    },
    play: function () {
      log.playCalls++;
      return {
        then: function (onOk, onErr) {
          log.playThenCalls++;
          if (typeof onErr === 'function') { log.playErrorHandler = onErr; }
        }
      };
    },
    emit: function (type, event) {
      var list = (listeners[type] || []).slice();
      var i;
      for (i = 0; i < list.length; i++) { list[i](event || { type: type }); }
    }
  };
}

function makeHlsClass(log) {
  function FakeHls(config) {
    this.config = config;
    this.index = log.instances.length;
    this.handlers = {};
    this.video = null;
    this.url = '';
    this.destroyed = false;
    this.recoveries = 0;
    log.instances.push(this);
  }
  FakeHls.version = '0.14.17';
  FakeHls.Events = {
    ERROR: 'hlsError',
    MANIFEST_PARSED: 'hlsManifestParsed',
    MEDIA_ATTACHED: 'hlsMediaAttached'
  };
  FakeHls.isSupported = function () { return true; };
  FakeHls.prototype.on = function (name, fn) {
    if (!this.handlers[name]) { this.handlers[name] = []; }
    this.handlers[name].push(fn);
  };
  FakeHls.prototype.attachMedia = function (video) {
    this.video = video;
  };
  FakeHls.prototype.loadSource = function (url) {
    this.url = url;
  };
  FakeHls.prototype.startLoad = function (position) {
    this.startedAt = position;
  };
  FakeHls.prototype.recoverMediaError = function () {
    this.recoveries++;
  };
  FakeHls.prototype.destroy = function () {
    this.destroyed = true;
    log.destroyed++;
  };
  FakeHls.prototype.emit = function (name, data) {
    var list = (this.handlers[name] || []).slice();
    var i;
    for (i = 0; i < list.length; i++) {
      list[i]({ type: name }, data);
    }
  };
  return FakeHls;
}

function makeEnv(source, options) {
  var opts = options || {};
  var log = {
    instances: [],
    scripts: [],
    timers: [],
    videoAdded: 0,
    videoRemoved: 0,
    playCalls: 0,
    playThenCalls: 0,
    playErrorHandler: null,
    destroyed: 0
  };
  var timerSeq = 0;

  var documentStub = {
    head: {
      appendChild: function (el) {
        log.scripts.push(el);
        el.parentNode = documentStub.head;
      },
      removeChild: function (el) {
        var i;
        for (i = 0; i < log.scripts.length; i++) {
          if (log.scripts[i] === el) { log.scripts.splice(i, 1); break; }
        }
        el.parentNode = null;
      }
    },
    createElement: function (tag) {
      return { tagName: tag, parentNode: null };
    }
  };

  var win = {
    document: documentStub,
    console: { log: function () {} },
    setTimeout: function (fn, ms) {
      timerSeq++;
      log.timers.push({ id: timerSeq, fn: fn, ms: ms, alive: true });
      return timerSeq;
    },
    clearTimeout: function (id) {
      var i;
      for (i = 0; i < log.timers.length; i++) {
        if (log.timers[i].id === id) { log.timers[i].alive = false; }
      }
    }
  };
  if (opts.mediaSource !== null) {
    win.MediaSource = opts.mediaSource ||
      { isTypeSupported: function () { return true; } };
  }
  if (opts.hls) { win.Hls = opts.hls; }

  vm.runInNewContext(source, { window: win, document: documentStub },
    { filename: MODULE_PATH });

  return {
    win: win,
    api: win.OrbitMsePlayer,
    log: log,
    video: makeVideo(log)
  };
}

function pendingTimers(log) {
  var total = 0;
  var i;
  for (i = 0; i < log.timers.length; i++) {
    if (log.timers[i].alive) { total++; }
  }
  return total;
}

function fireTimer(log, ms) {
  var i;
  for (i = 0; i < log.timers.length; i++) {
    if (log.timers[i].alive && log.timers[i].ms === ms) {
      log.timers[i].alive = false;
      log.timers[i].fn();
      return true;
    }
  }
  return false;
}

function fireScript(log, index, ok) {
  var script = log.scripts[index];
  if (!script) { return false; }
  if (ok) { script.onload(); } else { script.onerror(); }
  return true;
}

function hookLog() {
  var calls = { fatal: [], nonFatal: [], recover: [], playRejected: [] };
  return {
    calls: calls,
    hooks: {
      onFatal: function (info) { calls.fatal.push(info); },
      onNonFatal: function (info) { calls.nonFatal.push(info); },
      onRecover: function (info) { calls.recover.push(info); },
      onPlayRejected: function (info) { calls.playRejected.push(info); }
    }
  };
}

/* ---------------------------------------------------------------
   Проверки
   --------------------------------------------------------------- */

function testModuleShape(source) {
  var env = makeEnv(source);
  var api = env.api;
  truthy('OrbitMsePlayer загружен', api && typeof api === 'object');
  same('версия hls.js', api.version, '0.14.17');
  same('путь к vendor-скрипту', api.vendorUrl, 'js/vendor/hls.min.js');
  contains('codec — H.264/AAC', api.codec, 'avc1.42E01E');
  same('create — функция', typeof api.create, 'function');
  same('handles — функция', typeof api.handles, 'function');
  same('supported — функция', typeof api.supported, 'function');
}

function testHandles() {
  var env = makeEnv(loadSource());
  var api = env.api;
  same('engine mse -> true', api.handles({ id: 'ntv', engine: 'mse' }), true);
  same('engine native -> false', api.handles({ id: 'demo1', engine: 'native' }), false);
  same('без engine -> false', api.handles({ id: 'demo1' }), false);
  same('null -> false', api.handles(null), false);
  same('undefined -> false', api.handles(undefined), false);
  same('другой регистр -> false', api.handles({ engine: 'MSE' }), false);
  same('handles не грузит скрипт', env.log.scripts.length, 0);
}

function testSupported() {
  var env = makeEnv(loadSource(), { mediaSource: null });
  same('без MediaSource -> false', env.api.supported(), false);

  env = makeEnv(loadSource(),
    { mediaSource: { isTypeSupported: function () { return true; } } });
  same('isTypeSupported=true -> true', env.api.supported(), true);

  env = makeEnv(loadSource(),
    { mediaSource: { isTypeSupported: function () { return false; } } });
  same('isTypeSupported=false -> false', env.api.supported(), false);

  env = makeEnv(loadSource(), { mediaSource: {} });
  same('MediaSource без isTypeSupported -> true', env.api.supported(), true);

  env = makeEnv(loadSource(), {
    mediaSource: { isTypeSupported: function () { throw new Error('нет'); } }
  });
  same('isTypeSupported бросил -> false', env.api.supported(), false);
}

function testLazySingleFlight(source) {
  var env = makeEnv(source);
  env.win.Hls = null;
  var fakeLog = { instances: [], destroyed: 0 };
  var FakeHls = makeHlsClass(fakeLog);
  var one = hookLog();
  var two = hookLog();
  var c1 = env.api.create(env.video, one.hooks);
  var video2 = makeVideo(env.log);
  var c2 = env.api.create(video2, two.hooks);

  c1.play('https://cdn.ntv.ru/a.m3u8');
  c2.play('https://cdn.ntv.ru/b.m3u8');
  same('на две штуки — один <script>', env.log.scripts.length, 1);
  same('src vendor-скрипта', env.log.scripts[0].src, 'js/vendor/hls.min.js');
  same('script.async', env.log.scripts[0].async, true);
  same('до загрузки hls нет', env.log.instances.length, 0);

  env.win.Hls = FakeHls;
  fireScript(env.log, 0, true);
  same('после onload — два инстанса', fakeLog.instances.length, 2);
  same('первый получил свой URL', fakeLog.instances[0].url, 'https://cdn.ntv.ru/a.m3u8');
  same('второй получил свой URL', fakeLog.instances[1].url, 'https://cdn.ntv.ru/b.m3u8');
  same('attachMedia первому', fakeLog.instances[0].video, env.video);
  same('attachMedia второму', fakeLog.instances[1].video, video2);
  same('повторной загрузки скрипта нет', env.log.scripts.length, 1);
  same('fatal не звался', one.calls.fatal.length + two.calls.fatal.length, 0);

  var c3 = env.api.create(makeVideo(env.log), hookLog().hooks);
  c3.play('https://cdn.ntv.ru/c.m3u8');
  same('с готовым Hls скрипт не грузится', env.log.scripts.length, 1);
  same('третий инстанс сразу', fakeLog.instances.length, 3);
}

function testVendorErrorAndRetry(source) {
  var env = makeEnv(source);
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/x.m3u8');
  same('скрипт добавлен', env.log.scripts.length, 1);
  fireScript(env.log, 0, false);
  same('onFatal после ошибки скрипта', log.calls.fatal.length, 1);
  same('тип fatal — engine', log.calls.fatal[0].type, 'engine');
  contains('сообщение называет файл', log.calls.fatal[0].message, 'hls.min.js');
  same('битый script убран из DOM', env.log.scripts.length, 0);
  same('очередь загрузки сброшена', pendingTimers(env.log), 0);

  c.play('https://cdn.ntv.ru/x.m3u8');
  same('повторная попытка снова грузит скрипт', env.log.scripts.length, 1);
  var fakeLog = { instances: [], destroyed: 0 };
  env.win.Hls = makeHlsClass(fakeLog);
  fireScript(env.log, 0, true);
  same('после успешного повтора hls создан', fakeLog.instances.length, 1);
}

function testVendorTimeout(source) {
  var env = makeEnv(source);
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/x.m3u8');
  same('сторож загрузки взведён', pendingTimers(env.log), 1);
  truthy('сторож на 20000 мс', fireTimer(env.log, 20000));
  same('таймаут -> onFatal', log.calls.fatal.length, 1);
  same('тип fatal — engine', log.calls.fatal[0].type, 'engine');
  contains('сообщение про таймаут', log.calls.fatal[0].message, 'таймаут');
  same('script убран после таймаута', env.log.scripts.length, 0);
}

function testConfigAndAttach(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var FakeHls = makeHlsClass(fakeLog);
  var env = makeEnv(source, { hls: FakeHls });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8', { startTime: 12 });

  same('инстанс один', fakeLog.instances.length, 1);
  same('конфиг — проверенный на ТВ', fakeLog.instances[0].config, {
    enableWorker: false,
    debug: false,
    manifestLoadingRetryDelay: 1000
  });
  same('attachMedia получил video', fakeLog.instances[0].video, env.video);
  same('loadSource получил URL', fakeLog.instances[0].url,
    'https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8');
  same('play до MANIFEST_PARSED не звался', env.log.playCalls, 0);

  env.video.duration = 100;
  fakeLog.instances[0].emit('hlsManifestParsed', {});
  same('MANIFEST_PARSED -> video.play', env.log.playCalls, 1);
  same('VOD: seek применён', env.video.currentTime, 12);
  same('play().then получил обработчик', env.log.playThenCalls, 1);

  /* live: duration === Infinity — seek не применяем */
  env.video.currentTime = 0;
  env.video.duration = Infinity;
  c.play('https://cdn.ntv.ru/live.m3u8', { startTime: 30 });
  fakeLog.instances[1].emit('hlsManifestParsed', {});
  same('live: seek игнорируется', env.video.currentTime, 0);

  /* VOD, но seek за концом — тоже не применяем */
  env.video.duration = 10;
  c.play('https://cdn.ntv.ru/vod.m3u8', { startTime: 30 });
  fakeLog.instances[2].emit('hlsManifestParsed', {});
  same('seek за duration игнорируется', env.video.currentTime, 0);

  /* play() отклонён — onPlayRejected, не fatal */
  var rejected = 0;
  var hooks = hookLog();
  hooks.hooks.onPlayRejected = function () { rejected++; };
  c.destroy();
  c = env.api.create(env.video, hooks.hooks);
  c.play('https://cdn.ntv.ru/reject.m3u8');
  fakeLog.instances[3].emit('hlsManifestParsed', {});
  env.log.playErrorHandler({ name: 'NotAllowedError' });
  same('play() rejected -> onPlayRejected', rejected, 1);
  same('play() rejected не fatal', hooks.calls.fatal.length, 0);
}

function testErrors(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var FakeHls = makeHlsClass(fakeLog);
  var env = makeEnv(source, { hls: FakeHls });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/e.m3u8');
  var inst = fakeLog.instances[0];

  inst.emit('hlsError', { fatal: false, type: 'networkError', details: 'fragLoadError' });
  same('non-fatal -> onNonFatal', log.calls.nonFatal.length, 1);
  same('non-fatal -> не fatal', log.calls.fatal.length, 0);
  same('non-fatal не убивает инстанс', inst.destroyed, false);

  inst.emit('hlsError', { fatal: true, type: 'networkError', details: 'manifestLoadError' });
  same('fatal network -> onRecover', log.calls.recover.length, 1);
  same('recover kind', log.calls.recover[0].kind, 'network');
  same('recover attempt', log.calls.recover[0].attempt, 1);
  same('recover delay', log.calls.recover[0].delay, 1000);
  same('пока не onFatal', log.calls.fatal.length, 0);
  same('битый инстанс уничтожен', inst.destroyed, true);
  same('backoff-таймер взведён', pendingTimers(env.log), 1);

  truthy('backoff 1000 сработал', fireTimer(env.log, 1000));
  same('после backoff — новый инстанс', fakeLog.instances.length, 2);
  same('URL сохранён', fakeLog.instances[1].url, 'https://cdn.ntv.ru/e.m3u8');

  fakeLog.instances[1].emit('hlsError',
    { fatal: true, type: 'networkError', details: 'levelLoadError' });
  same('второй recover', log.calls.recover.length, 2);
  same('второй delay', log.calls.recover[1].delay, 2000);
  truthy('backoff 2000 сработал', fireTimer(env.log, 2000));
  same('третий инстанс', fakeLog.instances.length, 3);

  fakeLog.instances[2].emit('hlsError',
    { fatal: true, type: 'networkError', details: 'manifestLoadError' });
  same('после 2 попыток -> onFatal', log.calls.fatal.length, 1);
  same('fatal type', log.calls.fatal[0].type, 'networkError');
  same('fatal details', log.calls.fatal[0].details, 'manifestLoadError');
  same('мёртвый инстанс уничтожен', fakeLog.instances[2].destroyed, true);
  same('active() false после fatal', c.active(), false);
  same('url() очищен после fatal', c.url(), '');
}

function testMediaRecovery(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/m.m3u8');
  fakeLog.instances[0].emit('hlsError',
    { fatal: true, type: 'mediaError', details: 'bufferAppendError' });
  same('медиа-fatal -> recoverMediaError', fakeLog.instances[0].recoveries, 1);
  same('recover kind media', log.calls.recover[0].kind, 'media');
  same('после recover не fatal', log.calls.fatal.length, 0);
  same('инстанс ещё жив', c.active(), true);

  fakeLog.instances[0].emit('hlsError',
    { fatal: true, type: 'mediaError', details: 'bufferAppendError' });
  same('второй медиа-fatal -> onFatal', log.calls.fatal.length, 1);
  same('тип mediaError', log.calls.fatal[0].type, 'mediaError');
  same('инстанс уничтожен', fakeLog.instances[0].destroyed, true);
}

function testVideoError(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/v.m3u8');
  same('слушатель error на video', env.video.listenerCount('error'), 1);
  env.video.emit('error');
  same('video.error -> onFatal', log.calls.fatal.length, 1);
  same('тип videoError', log.calls.fatal[0].type, 'videoError');
  same('инстанс уничтожен', fakeLog.instances[0].destroyed, true);
  same('слушатель снят', env.video.listenerCount('error'), 0);
  same('active() false', c.active(), false);
}

function testTeardown(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/t.m3u8');
  same('до destroy active', c.active(), true);
  same('url() до destroy', c.url(), 'https://cdn.ntv.ru/t.m3u8');
  same('слушатель error навешен', env.video.listenerCount('error'), 1);

  c.play('https://cdn.ntv.ru/t2.m3u8');
  same('смена URL уничтожила старый', fakeLog.instances[0].destroyed, true);
  same('новый инстанс', fakeLog.instances.length, 2);
  same('старый слушатель снят, новый навешен', env.video.listenerCount('error'), 1);

  c.destroy();
  same('destroy убил инстанс', fakeLog.instances[1].destroyed, true);
  same('active() false', c.active(), false);
  same('url() очищен', c.url(), '');
  same('слушатель снят', env.video.listenerCount('error'), 0);
  same('video listeners сбалансированы', env.log.videoAdded, env.log.videoRemoved);
  same('таймеров не осталось', pendingTimers(env.log), 0);

  c.play('https://cdn.ntv.ru/after.m3u8');
  same('после destroy контроллер снова играет', fakeLog.instances.length, 3);
  same('after destroy active', c.active(), true);
}

function testDestroyCancelsRetry(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/r.m3u8');
  fakeLog.instances[0].emit('hlsError',
    { fatal: true, type: 'networkError', details: 'manifestLoadError' });
  same('backoff взведён', pendingTimers(env.log), 1);
  c.destroy();
  same('destroy снял backoff', pendingTimers(env.log), 0);
  fireTimer(env.log, 1000);
  same('после destroy новый инстанс не создан', fakeLog.instances.length, 1);
  fakeLog.instances[0].emit('hlsError',
    { fatal: true, type: 'networkError', details: 'late' });
  same('поздняя ошибка старого инстанса игнорируется', log.calls.fatal.length, 0);
}

function testVendorLoadAfterDestroy(source) {
  var env = makeEnv(source);
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/late.m3u8');
  same('скрипт грузится', env.log.scripts.length, 1);
  c.destroy();
  var fakeLog = { instances: [], destroyed: 0 };
  env.win.Hls = makeHlsClass(fakeLog);
  fireScript(env.log, 0, true);
  same('поздний onload не создаёт hls', fakeLog.instances.length, 0);
  same('поздний onload не зовёт onFatal', log.calls.fatal.length, 0);
  same('active() false', c.active(), false);
}

function testStop(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/s.m3u8');
  c.stop();
  same('stop убил инстанс', fakeLog.instances[0].destroyed, true);
  same('stop очистил active', c.active(), false);
  same('stop очистил url', c.url(), '');
  c.play('https://cdn.ntv.ru/s2.m3u8');
  same('после stop play работает', fakeLog.instances.length, 2);
}

function testPlayGuards(source) {
  var env = makeEnv(source, { mediaSource: null });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  same('без MediaSource play -> false', c.play('https://cdn.ntv.ru/g.m3u8'), false);
  same('без MediaSource onFatal', log.calls.fatal.length, 1);
  same('тип unsupported', log.calls.fatal[0].type, 'unsupported');
  same('скрипт не грузился', env.log.scripts.length, 0);

  var env2 = makeEnv(source);
  var log2 = hookLog();
  var c2 = env2.api.create(null, log2.hooks);
  same('без video play -> false', c2.play('https://cdn.ntv.ru/g.m3u8'), false);
  same('без video onFatal', log2.calls.fatal.length, 1);

  var env3 = makeEnv(source);
  var log3 = hookLog();
  var c3 = env3.api.create(env3.video, log3.hooks);
  same('пустой URL play -> false', c3.play(''), false);
  same('пустой URL onFatal', log3.calls.fatal.length, 1);
  same('пустой URL не грузит скрипт', env3.log.scripts.length, 0);
}

function testQualityMap() {
  var channelsSource = fs.readFileSync(path.join(ROOT, 'js/channels.js'), 'utf8');
  var playlistSource = fs.readFileSync(path.join(ROOT, 'js/playlist.js'), 'utf8');
  var sandbox = {};
  sandbox.window = sandbox;
  vm.runInNewContext(channelsSource, sandbox, { filename: 'js/channels.js' });
  vm.runInNewContext(playlistSource, sandbox, { filename: 'js/playlist.js' });

  var list = sandbox.ORBIT_CHANNELS || [];
  var ntv = null;
  var i;
  for (i = 0; i < list.length; i++) {
    if (list[i] && list[i].id === 'ntv') { ntv = list[i]; }
  }
  truthy('канал ntv есть в конфиге', !!ntv);
  same('номер НТВ', ntv && ntv.num, 4);
  same('имя НТВ', ntv && ntv.name, 'НТВ');
  same('группа НТВ', ntv && ntv.group, 'Федеральные');
  same('логотип НТВ', ntv && ntv.logo, 'assets/logos/ntv.png');
  same('движок НТВ', ntv && ntv.engine, 'mse');

  var expected = {
    '1080': 'https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8',
    '720': 'https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8',
    '576': 'https://cdn.ntv.ru/ntv0_hd/tracks-v3a1/mono.m3u8',
    '480': 'https://cdn.ntv.ru/ntv0_hd/tracks-v4a1/mono.m3u8'
  };
  var key;
  for (key in expected) {
    if (Object.prototype.hasOwnProperty.call(expected, key)) {
      same('поток ' + key + 'p', ntv && ntv.streams[key], expected[key]);
    }
  }
  var keys = Object.keys(ntv.streams).sort();
  same('ровно четыре честных качества', keys, ['1080', '480', '576', '720']);

  var p = sandbox.OrbitPlaylist || sandbox.window.OrbitPlaylist;
  truthy('js/playlist.js загружен', p && typeof p.resolveStream === 'function');
  var qualities = [480, 576, 720, 1080];
  for (i = 0; i < qualities.length; i++) {
    var res = p.resolveStream(ntv, qualities[i]);
    same('резолвер ' + qualities[i] + 'p: URL', res && res.url,
      expected[String(qualities[i])]);
    same('резолвер ' + qualities[i] + 'p: качество', res && res.quality, qualities[i]);
    same('резолвер ' + qualities[i] + 'p: без fallback', res && res.fellTo, false);
  }
  for (key in ntv.streams) {
    if (Object.prototype.hasOwnProperty.call(ntv.streams, key)) {
      contains('поток ' + key + 'p — media, не master',
        ntv.streams[key], '/mono.m3u8');
      same('поток ' + key + 'p — https',
        ntv.streams[key].indexOf('https://') === 0, true);
      same('поток ' + key + 'p — без index.m3u8',
        ntv.streams[key].indexOf('index.m3u8') < 0, true);
    }
  }
}

function testEs5(source) {
  check(source.indexOf('=>') < 0, 'ES5: нет стрелок');
  check(!/(^|[^\w$])(let|const)\s+[A-Za-z_$]/.test(source), 'ES5: нет let/const');
  check(!/\bclass\s+[A-Za-z_$]/.test(source), 'ES5: нет class');
  check(source.indexOf('`') < 0, 'ES5: нет шаблонных строк');
  check(!/\bPromise\b/.test(source), 'ES5: нет Promise');
}

/* ---------------------------------------------------------------
   Набор
   --------------------------------------------------------------- */

var cachedSource = '';

function loadSource() {
  return cachedSource;
}

function runSuite(source) {
  cachedSource = source;
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];
  testModuleShape(source);
  testHandles();
  testSupported();
  testLazySingleFlight(source);
  testVendorErrorAndRetry(source);
  testVendorTimeout(source);
  testConfigAndAttach(source);
  testErrors(source);
  testMediaRecovery(source);
  testVideoError(source);
  testTeardown(source);
  testDestroyCancelsRetry(source);
  testVendorLoadAfterDestroy(source);
  testStop(source);
  testPlayGuards(source);
  testQualityMap();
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

/* ---------------------------------------------------------------
   Саботаж: каждый мутант обязан уронить хотя бы одну проверку.
   --------------------------------------------------------------- */

var MUTATIONS = [
  {
    name: 'vendor-скрипт грузится по неверному пути',
    search: '    script.src = VENDOR_URL;',
    replace: "    script.src = 'js/hls.js';"
  },
  {
    name: 'сломана single-flight очередь',
    search: '    if (vendorQueue) { vendorQueue.push(callback); return; }',
    replace: '    if (false) { vendorQueue.push(callback); return; }'
  },
  {
    name: 'в hls.js включён debug',
    search: '    debug: false,',
    replace: '    debug: true,'
  },
  {
    name: 'не-fatal ошибка трактуется как fatal',
    search: '      if (!data.fatal) {',
    replace: '      if (false) {'
  },
  {
    name: 'сетевое восстановление отключено',
    search: 'networkAttempts < NETWORK_RETRIES',
    replace: 'networkAttempts < 0'
  },
  {
    name: 'медиа-восстановление отключено',
    search: 'mediaAttempts < MEDIA_RETRIES',
    replace: 'mediaAttempts < 0'
  },
  {
    name: 'teardown не уничтожает hls-инстанс',
    search: '      try { inst.destroy(); } catch (error) { note(error); }',
    replace: '      try { void inst; } catch (error) { note(error); }'
  },
  {
    name: 'поздний onload после destroy создаёт hls',
    search: '        if (destroyed || myGeneration !== generation) { return; }',
    replace: '        if (false) { return; }'
  },
  {
    name: 'seek применяется и к live',
    search: '      if (seek > 0 && isFinite(video.duration) && seek < video.duration) {',
    replace: '      if (seek > 0) {'
  },
  {
    name: 'video.error не снимает слушатель',
    search: '    function dropInstance() {\n      unbindVideoError();',
    replace: '    function dropInstance() {\n      void 0;'
  },
  {
    name: 'битый script остаётся в DOM',
    search: '      if (error && script.parentNode &&',
    replace: '      if (false && script.parentNode &&'
  },
  {
    name: 'handles принимает любой канал',
    search: "    return !!channel && channel.engine === 'mse';",
    replace: '    return !!channel;'
  },
  {
    name: 'supported игнорирует отсутствие MediaSource',
    search: '    if (!MediaSourceImpl) { return false; }',
    replace: '    if (false) { return false; }'
  },
  {
    name: 'destroy не снимает backoff-таймер',
    search: '      root.clearTimeout(retryTimer);\n      retryTimer = 0;',
    replace: '      retryTimer = 0;'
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
