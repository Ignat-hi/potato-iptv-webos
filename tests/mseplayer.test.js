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
 * загрузки и повтор, конфиг hls.js (120 c / 80 МБ и откат к
 * 40 c / 40 МБ при mediaError), attachMedia/loadSource,
 * MANIFEST_PARSED -> play, seek только для VOD, fatal vs non-fatal,
 * восстановление сети (2 попытки, backoff) и медиа (1 попытка),
 * video.error и обнуление бюджета попыток после здорового показа,
 * pause/resume/isPaused, seekTo с зажимом в буфер,
 * goLive, buffer/canTimewarp, prefetch (LEVEL_UPDATED, fLoader,
 * кэш-hit, промах в штатный загрузчик, abort), destroy/stop с
 * полным teardown без утечек, качественная карта НТВ из
 * channels.js + playlist.js, ES5-синтаксис.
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

function makeBuffered(ranges) {
  var list = ranges || [];
  return {
    length: list.length,
    start: function (index) { return list[index][0]; },
    end: function (index) { return list[index][1]; }
  };
}

function makeVideo(log) {
  var listeners = {};
  var video = {
    duration: Infinity,
    currentTime: 0,
    paused: true,
    muted: false,
    buffered: makeBuffered([]),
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
      video.paused = false;
      return {
        then: function (onOk, onErr) {
          log.playThenCalls++;
          if (typeof onErr === 'function') { log.playErrorHandler = onErr; }
        }
      };
    },
    pause: function () {
      log.pauseCalls++;
      video.paused = true;
    },
    setBuffered: function (ranges) {
      video.buffered = makeBuffered(ranges);
    },
    emit: function (type, event) {
      var list = (listeners[type] || []).slice();
      var i;
      for (i = 0; i < list.length; i++) { list[i](event || { type: type }); }
    }
  };
  return video;
}

function makeHlsClass(log) {
  function FakeDefaultLoader(config) {
    this.hlsConfig = config;
    this.context = null;
    this.callbacks = null;
    this.aborted = false;
    this.destroyed = false;
    this.loads = [];
    if (!log.defaultLoaders) { log.defaultLoaders = []; }
    log.defaultLoaders.push(this);
  }
  FakeDefaultLoader.prototype.load = function (context, config, callbacks) {
    this.context = context;
    this.config = config;
    this.callbacks = callbacks;
    this.loads.push({ context: context, config: config });
  };
  FakeDefaultLoader.prototype.abort = function () { this.aborted = true; };
  FakeDefaultLoader.prototype.destroy = function () { this.destroyed = true; };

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
    MEDIA_ATTACHED: 'hlsMediaAttached',
    LEVEL_UPDATED: 'hlsLevelUpdated'
  };
  FakeHls.DefaultConfig = { loader: FakeDefaultLoader };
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
    pauseCalls: 0,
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

function scriptIndexBySrc(log, needle) {
  var i;
  for (i = 0; i < log.scripts.length; i++) {
    if (String(log.scripts[i].src).indexOf(needle) >= 0) { return i; }
  }
  return -1;
}

function fireScriptBySrc(log, needle, ok) {
  var index = scriptIndexBySrc(log, needle);
  if (index < 0) { return false; }
  return fireScript(log, index, ok);
}

function countScripts(log, needle) {
  var total = 0;
  var i;
  for (i = 0; i < log.scripts.length; i++) {
    if (String(log.scripts[i].src).indexOf(needle) >= 0) { total++; }
  }
  return total;
}

function makeFakePrefetch(options) {
  var opts = options || {};
  var state = {
    added: [],
    taken: [],
    cleared: 0,
    created: 0,
    holds: 0,
    releases: 0,
    failTake: !!opts.failTake,
    buffers: opts.buffers || {}
  };
  var controller = {
    add: function (urls) {
      state.added = state.added.concat(urls);
      return urls.length;
    },
    take: function (url) {
      state.taken.push(url);
      if (state.failTake) { throw new Error('take упал'); }
      var buffer = state.buffers[url];
      return buffer || null;
    },
    stats: function () {
      return { queued: 0, active: 0, done: 0, bytes: 0 };
    },
    clear: function () {
      state.cleared++;
    },
    hold: function () {
      state.holds++;
    },
    release: function () {
      state.releases++;
    }
  };
  return {
    state: state,
    controller: controller,
    factory: {
      create: function (options) {
        state.created++;
        state.options = options || {};
        return controller;
      }
    }
  };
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
  same('путь к prefetch-скрипту', api.prefetchUrl, 'js/prefetch.js');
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
  same('vendor-скрипт один', countScripts(env.log, 'hls.min.js'), 1);
  same('prefetch-скрипт один', countScripts(env.log, 'prefetch.js'), 1);
  same('src vendor-скрипта', env.log.scripts[0].src, 'js/vendor/hls.min.js');
  same('script.async', env.log.scripts[0].async, true);
  same('до загрузки hls нет', env.log.instances.length, 0);

  env.win.Hls = FakeHls;
  truthy('vendor onload сработал', fireScriptBySrc(env.log, 'hls.min.js', true));
  same('после onload — два инстанса', fakeLog.instances.length, 2);
  same('первый получил свой URL', fakeLog.instances[0].url, 'https://cdn.ntv.ru/a.m3u8');
  same('второй получил свой URL', fakeLog.instances[1].url, 'https://cdn.ntv.ru/b.m3u8');
  same('attachMedia первому', fakeLog.instances[0].video, env.video);
  same('attachMedia второму', fakeLog.instances[1].video, video2);
  same('повторной загрузки vendor нет', countScripts(env.log, 'hls.min.js'), 1);
  same('повторной загрузки prefetch нет', countScripts(env.log, 'prefetch.js'), 1);
  same('fatal не звался', one.calls.fatal.length + two.calls.fatal.length, 0);

  var c3 = env.api.create(makeVideo(env.log), hookLog().hooks);
  c3.play('https://cdn.ntv.ru/c.m3u8');
  same('с готовым Hls vendor не грузится', countScripts(env.log, 'hls.min.js'), 1);
  same('третий инстанс сразу', fakeLog.instances.length, 3);
}

function testVendorErrorAndRetry(source) {
  var env = makeEnv(source);
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/x.m3u8');
  same('скрипт добавлен', countScripts(env.log, 'hls.min.js'), 1);
  truthy('vendor onerror сработал', fireScriptBySrc(env.log, 'hls.min.js', false));
  same('onFatal после ошибки скрипта', log.calls.fatal.length, 1);
  same('тип fatal — engine', log.calls.fatal[0].type, 'engine');
  contains('сообщение называет файл', log.calls.fatal[0].message, 'hls.min.js');
  same('битый script убран из DOM', countScripts(env.log, 'hls.min.js'), 0);
  same('очередь загрузки сброшена', pendingTimers(env.log), 0);

  c.play('https://cdn.ntv.ru/x.m3u8');
  same('повторная попытка снова грузит скрипт', countScripts(env.log, 'hls.min.js'), 1);
  var fakeLog = { instances: [], destroyed: 0 };
  env.win.Hls = makeHlsClass(fakeLog);
  truthy('повторный vendor onload', fireScriptBySrc(env.log, 'hls.min.js', true));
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
  same('script убран после таймаута', countScripts(env.log, 'hls.min.js'), 0);
}

function testConfigAndAttach(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var FakeHls = makeHlsClass(fakeLog);
  var env = makeEnv(source, { hls: FakeHls });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8', { startTime: 12 });

  same('инстанс один', fakeLog.instances.length, 1);
  same('конфиг — 120 c / 80 МБ', fakeLog.instances[0].config, {
    enableWorker: false,
    debug: false,
    manifestLoadingRetryDelay: 1000,
    maxMaxBufferLength: 120,
    maxBufferSize: 80000000,
    liveBackBufferLength: 120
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
  same('потолок буфера — 120 c', fakeLog.instances[0].config.maxMaxBufferLength, 120);
  same('потолок буфера — 80 МБ', fakeLog.instances[0].config.maxBufferSize, 80000000);
  same('слушатель error на video', env.video.listenerCount('error'), 1);

  var attempt;
  for (attempt = 1; attempt <= 8; attempt++) {
    env.video.emit('error');
    same('video.error #' + attempt + ' -> onRecover', log.calls.recover.length, attempt);
    same('fatal ещё нет после #' + attempt, log.calls.fatal.length, 0);
    truthy('таймер перезапуска 500 мс после #' + attempt, fireTimer(env.log, 500));
  }
  same('recover kind video', log.calls.recover[0].kind, 'video');
  same('девять инстансов за восемь перезапусков', fakeLog.instances.length, 9);
  same('URL сохранён', fakeLog.instances[8].url, 'https://cdn.ntv.ru/v.m3u8');
  same('слушатель снова навешен', env.video.listenerCount('error'), 1);

  env.video.emit('error');
  same('девятый video.error -> onFatal', log.calls.fatal.length, 1);
  same('тип videoError', log.calls.fatal[0].type, 'videoError');
  same('инстанс уничтожен', fakeLog.instances[8].destroyed, true);
  same('слушатель снят', env.video.listenerCount('error'), 0);
  same('active() false', c.active(), false);
}

function testVideoHealthyReset(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  var i;
  c.play('https://cdn.ntv.ru/v.m3u8');

  for (i = 1; i <= 8; i++) {
    env.video.emit('error');
    fireTimer(env.log, 500);
  }
  same('8 ранних сбоев пережиты без fatal', log.calls.fatal.length, 0);
  same('восемь перезапусков', log.calls.recover.length, 8);

  /* Сессия реально показала эфир дольше порога — бюджет обнуляется. */
  env.video.currentTime = 45;
  env.video.emit('timeupdate');
  env.video.emit('error');
  same('после здорового показа ошибка снова лечится', log.calls.recover.length, 9);
  same('fatal не появился', log.calls.fatal.length, 0);
  fireTimer(env.log, 500);

  /* После сброса запас снова полный: ещё 7 перезапусков и только
     девятый по счёту сбой уходит в fatal. */
  for (i = 1; i <= 7; i++) {
    env.video.emit('error');
    fireTimer(env.log, 500);
  }
  same('семь сбоев после сброса пережиты', log.calls.fatal.length, 0);
  env.video.emit('error');
  same('девятый сбой после сброса -> fatal', log.calls.fatal.length, 1);
  same('тип videoError', log.calls.fatal[0].type, 'videoError');

  /* Слушатель здорового тика снимается вместе с error. */
  same('слушатель timeupdate снят', env.video.listenerCount('timeupdate'), 0);
  c.destroy();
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
  same('скрипт грузится', countScripts(env.log, 'hls.min.js'), 1);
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

function testPauseResume(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/p.m3u8');

  env.video.paused = false;
  same('isPaused до паузы', c.isPaused(), false);
  same('pause -> true', c.pause(), true);
  same('pause выставил video.paused', env.video.paused, true);
  same('isPaused после pause', c.isPaused(), true);
  same('pause вызвал video.pause', env.log.pauseCalls, 1);

  var before = env.log.playCalls;
  same('resume -> true', c.resume(), true);
  same('resume вызвал play', env.log.playCalls, before + 1);
  same('isPaused после resume', c.isPaused(), false);

  var noVideo = env.api.create(null, hookLog().hooks);
  same('isPaused без video -> true', noVideo.isPaused(), true);
  same('pause без video -> false', noVideo.pause(), false);
  same('resume без video -> false', noVideo.resume(), false);
  same('seekTo без video -> false', noVideo.seekTo(1), false);
  same('buffer без video -> null', noVideo.buffer(), null);
  same('canTimewarp без video -> false', noVideo.canTimewarp(), false);
}

function testTimewarpApi(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/live.m3u8');

  same('buffer без диапазонов -> null', c.buffer(), null);
  same('canTimewarp без буфера -> false', c.canTimewarp(), false);

  env.video.setBuffered([[0, 30]]);
  env.video.currentTime = 10;
  same('buffer: диапазон и метрики', c.buffer(),
    { start: 0, end: 30, current: 10, ahead: 20, span: 30 });
  same('canTimewarp: 30 c -> true', c.canTimewarp(), true);

  env.video.setBuffered([[100, 105]]);
  same('canTimewarp: 5 c -> false', c.canTimewarp(), false);
  env.video.setBuffered([[0, 10]]);
  same('canTimewarp: ровно 10 c -> true', c.canTimewarp(), true);

  env.video.setBuffered([[0, 30], [40, 60]]);
  env.video.currentTime = 10;
  same('seek в буфер -> true', c.seekTo(15), true);
  same('currentTime после seek', env.video.currentTime, 15);
  same('seek до начала -> true', c.seekTo(-5), true);
  same('currentTime зажат к start', env.video.currentTime, 0);
  same('seek в дыру -> true', c.seekTo(35), true);
  same('currentTime зажат к концу предыдущего', env.video.currentTime, 30);
  same('seek за конец -> true', c.seekTo(1000), true);
  same('currentTime зажат к последнему end', env.video.currentTime, 60);
  same('seek NaN -> false', c.seekTo(NaN), false);
  same('seek без числа -> false', c.seekTo('нет'), false);

  env.video.currentTime = 100;
  var outside = c.buffer();
  same('buffer вне диапазона: ближайший start', outside.start, 40);
  same('buffer вне диапазона: span', outside.span, 20);
  same('buffer вне диапазона: ahead 0', outside.ahead, 0);

  same('goLive -> true', c.goLive(), true);
  same('goLive у края буфера', env.video.currentTime, 59.5);

  env.video.setBuffered([]);
  same('seek без буфера -> false', c.seekTo(5), false);
  same('goLive без буфера -> false', c.goLive(), false);
}

function testDegrade(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var pref = makeFakePrefetch({});
  env.win.OrbitPrefetch = pref.factory;
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/m.m3u8');

  var inst = fakeLog.instances[0];
  same('стартовый потолок 120 c', inst.config.maxMaxBufferLength, 120);
  same('стартовый потолок 80 МБ', inst.config.maxBufferSize, 80000000);
  same('fLoader поставлен при prefetch', typeof inst.config.fLoader, 'function');
  same('prefetch создан с 4 соединениями', pref.state.options.maxParallel, 4);
  same('prefetch создан с байтовым кэшем', pref.state.options.cacheBytes, 24000000);

  same('стартовый back-buffer 120 c', inst.config.liveBackBufferLength, 120);
  inst.emit('hlsError', { fatal: false, type: 'mediaError', details: 'bufferAppendError' });
  same('после mediaError потолок 40 c', inst.config.maxMaxBufferLength, 40);
  same('после mediaError потолок 40 МБ', inst.config.maxBufferSize, 40000000);
  same('после mediaError back-buffer 40 c', inst.config.liveBackBufferLength, 40);
  same('fLoader снят после деградации', inst.config.fLoader, null);
  same('pLoader снят после деградации', inst.config.pLoader, null);
  same('prefetch очищен', pref.state.cleared, 1);
  same('non-fatal всё ещё onNonFatal', log.calls.nonFatal.length, 1);

  c.play('https://cdn.ntv.ru/m2.m3u8');
  same('новый инстанс: 40 c', fakeLog.instances[1].config.maxMaxBufferLength, 40);
  same('новый инстанс: 40 МБ', fakeLog.instances[1].config.maxBufferSize, 40000000);
  same('новый инстанс: back-buffer 40 c', fakeLog.instances[1].config.liveBackBufferLength, 40);
  same('после деградации fLoader нет', typeof fakeLog.instances[1].config.fLoader, 'undefined');
  same('второй mediaError не чистит prefetch снова', pref.state.cleared, 1);

  fakeLog.instances[1].emit('hlsError',
    { fatal: true, type: 'mediaError', details: 'bufferAppendError' });
  same('recoverMediaError после fatal', fakeLog.instances[1].recoveries, 1);
  same('fatal ещё нет', log.calls.fatal.length, 0);

  c.destroy();
  c.play('https://cdn.ntv.ru/m3.m3u8');
  same('destroy вернул потолок 120 c', fakeLog.instances[2].config.maxMaxBufferLength, 120);
  same('destroy вернул потолок 80 МБ', fakeLog.instances[2].config.maxBufferSize, 80000000);
  same('destroy вернул back-buffer 120 c',
    fakeLog.instances[2].config.liveBackBufferLength, 120);
  same('destroy вернул prefetch', typeof fakeLog.instances[2].config.fLoader, 'function');
}

function testPrefetchWiring(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var seg1 = 'https://cdn.ntv.ru/seg1.ts';
  var buffer = new ArrayBuffer(32);
  var pref = makeFakePrefetch({ buffers: {} });
  pref.state.buffers[seg1] = buffer;
  env.win.OrbitPrefetch = pref.factory;

  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/w.m3u8');
  var inst = fakeLog.instances[0];
  same('prefetch-скрипт не нужен', countScripts(env.log, 'prefetch.js'), 0);
  same('fLoader — конструктор', typeof inst.config.fLoader, 'function');
  same('pLoader — конструктор', typeof inst.config.pLoader, 'function');

  inst.emit('hlsLevelUpdated', {
    details: {
      live: true,
      fragments: [
        { url: 'https://cdn.ntv.ru/seg0.ts', start: 10 },
        { url: seg1, start: 12 }
      ]
    }
  });
  same('LEVEL_UPDATED кормит prefetch', pref.state.added,
    ['https://cdn.ntv.ru/seg0.ts', seg1]);

  var Loader = inst.config.fLoader;
  var success = null;
  var errors = 0;
  var loader = new Loader(inst.config);
  loader.load({ url: seg1, responseType: 'arraybuffer' }, {}, {
    onSuccess: function (response, stats) { success = { response: response, stats: stats }; },
    onError: function () { errors++; }
  });
  same('кэш-hit не синхронный', success, null);
  truthy('таймер кэш-hit сработал', fireTimer(env.log, 0));
  truthy('кэш-hit отдан hls.js', !!success);
  same('ответ: URL', success.response.url, seg1);
  same('ответ: байты', success.response.data.byteLength, 32);
  same('stats.loaded', success.stats.loaded, 32);
  same('stats.total', success.stats.total, 32);
  same('onError не звался', errors, 0);
  same('take спросил URL', pref.state.taken[0], seg1);

  var abortedSuccess = 0;
  var loader2 = new Loader(inst.config);
  loader2.load({ url: seg1 }, {}, {
    onSuccess: function () { abortedSuccess++; },
    onError: function () {}
  });
  loader2.abort();
  same('abort снял таймер', pendingTimers(env.log), 0);
  same('abort не отдал данные', fireTimer(env.log, 0), false);
  same('abort не позвал onSuccess', abortedSuccess, 0);

  var missContext = { url: 'https://cdn.ntv.ru/miss.ts' };
  var loader3 = new Loader(inst.config);
  var missSuccess = 0;
  loader3.load(missContext, { timeout: 5000 }, {
    onSuccess: function () { missSuccess++; },
    onError: function () {}
  });
  same('промах ушёл в штатный загрузчик', fakeLog.defaultLoaders.length, 1);
  same('штатный загрузчик получил контекст',
    fakeLog.defaultLoaders[0].context.url, missContext.url);
  same('штатный загрузчик получил config',
    fakeLog.defaultLoaders[0].config.timeout, 5000);
  same('промах не позвал onSuccess', missSuccess, 0);
  same('промах держит prefetch', pref.state.holds, 1);
  fakeLog.defaultLoaders[0].callbacks.onSuccess(
    { url: missContext.url, data: new ArrayBuffer(8) }, {}, missContext, null);
  same('успех снял удержание', pref.state.releases, 1);
  same('успех дошёл до hls.js', missSuccess, 1);
  loader3.abort();
  same('abort делегирован', fakeLog.defaultLoaders[0].aborted, true);
  same('abort после успеха не снимает дважды', pref.state.releases, 1);

  pref.state.failTake = true;
  var loader4 = new Loader(inst.config);
  var threw = false;
  try {
    loader4.load({ url: 'https://cdn.ntv.ru/boom.ts' }, {}, {
      onSuccess: function () {},
      onError: function () {}
    });
  } catch (loadError) {
    threw = true;
  }
  pref.state.failTake = false;
  same('исключение take не вылетает', threw, false);
  same('исключение take -> штатный загрузчик', fakeLog.defaultLoaders.length, 2);

  var clearedBefore = pref.state.cleared;
  c.stop();
  same('stop чистит prefetch', pref.state.cleared, clearedBefore + 1);
}

function testPrefetchAutoLoad(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var pref = makeFakePrefetch({});
  var log = hookLog();
  var c = env.api.create(env.video, log.hooks);
  c.play('https://cdn.ntv.ru/auto.m3u8');

  same('prefetch-скрипт подключён лениво', countScripts(env.log, 'prefetch.js'), 1);
  same('до onload fLoader нет', typeof fakeLog.instances[0].config.fLoader, 'undefined');

  env.win.OrbitPrefetch = pref.factory;
  truthy('prefetch onload сработал', fireScriptBySrc(env.log, 'prefetch.js', true));
  same('prefetch создан после onload', pref.state.created, 1);
  same('fLoader поставлен после onload',
    typeof fakeLog.instances[0].config.fLoader, 'function');

  fakeLog.instances[0].emit('hlsLevelUpdated', {
    details: { live: true, fragments: [{ url: 'https://cdn.ntv.ru/late.ts' }] }
  });
  same('после onload LEVEL_UPDATED кормит prefetch',
    pref.state.added, ['https://cdn.ntv.ru/late.ts']);

  c.destroy();
  same('destroy очистил prefetch', pref.state.cleared > 0, true);
  same('destroy погасил инстанс', c.active(), false);
}

/* prefetch уступает hls.js: hold() на время запроса fLoader/pLoader,
   release() на success/error/timeout/abort, ровно один раз. */
function testPrefetchYield(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var pref = makeFakePrefetch({});
  env.win.OrbitPrefetch = pref.factory;

  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/y.m3u8');
  var inst = fakeLog.instances[0];
  same('pLoader поставлен в конфиг', typeof inst.config.pLoader, 'function');

  var Loader = inst.config.fLoader;
  var success = 0;
  var loader = new Loader(inst.config);
  loader.load({ url: 'https://cdn.ntv.ru/y1.ts' }, {}, {
    onSuccess: function () { success++; },
    onError: function () {}
  });
  same('промах держит prefetch', pref.state.holds, 1);
  same('промах ушёл в штатный загрузчик', fakeLog.defaultLoaders.length, 1);
  fakeLog.defaultLoaders[0].callbacks.onSuccess(
    { url: 'y1', data: new ArrayBuffer(4) }, {}, {}, null);
  same('успех снял удержание', pref.state.releases, 1);
  same('успех дошёл до hls.js', success, 1);
  loader.abort();
  same('abort после успеха не снимает дважды', pref.state.releases, 1);

  var loader2 = new Loader(inst.config);
  loader2.load({ url: 'https://cdn.ntv.ru/y2.ts' }, {}, {
    onSuccess: function () {},
    onError: function () {}
  });
  same('второй промах снова держит', pref.state.holds, 2);
  fakeLog.defaultLoaders[1].callbacks.onError({ code: 0, text: 'net' }, {}, null);
  same('onError снял удержание', pref.state.releases, 2);

  var loader3 = new Loader(inst.config);
  loader3.load({ url: 'https://cdn.ntv.ru/y3.ts' }, {}, {
    onSuccess: function () {},
    onError: function () {},
    onTimeout: function () {}
  });
  same('третий промах держит', pref.state.holds, 3);
  fakeLog.defaultLoaders[2].callbacks.onTimeout({}, {}, null);
  same('onTimeout снял удержание', pref.state.releases, 3);

  var loader4 = new Loader(inst.config);
  loader4.load({ url: 'https://cdn.ntv.ru/y4.ts' }, {}, {
    onSuccess: function () {},
    onError: function () {}
  });
  same('четвёртый промах держит', pref.state.holds, 4);
  loader4.abort();
  same('abort снял удержание', pref.state.releases, 4);

  var Playlist = inst.config.pLoader;
  var plSuccess = 0;
  var pl = new Playlist(inst.config);
  pl.load({ url: 'https://cdn.ntv.ru/y.m3u8' }, { timeout: 1000 }, {
    onSuccess: function () { plSuccess++; },
    onError: function () {}
  });
  same('pLoader держит prefetch', pref.state.holds, 5);
  var playlistLoader = fakeLog.defaultLoaders[fakeLog.defaultLoaders.length - 1];
  same('pLoader делегировал', playlistLoader.context.url,
    'https://cdn.ntv.ru/y.m3u8');
  playlistLoader.callbacks.onSuccess({ url: 'y.m3u8', data: '#EXTM3U' }, {}, {}, null);
  same('pLoader снял удержание', pref.state.releases, 5);
  same('pLoader отдал успех', plSuccess, 1);
  pl.abort();
  same('pLoader abort без удержания', pref.state.releases, 5);
}

/* Горизонт предзагрузки равен буферному окну 120 c, а не 180 c. */
function testPrefetchHorizon(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });
  var pref = makeFakePrefetch({});
  env.win.OrbitPrefetch = pref.factory;
  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/vod.m3u8');
  var inst = fakeLog.instances[0];
  env.video.currentTime = 0;

  inst.emit('hlsLevelUpdated', {
    details: {
      live: false,
      fragments: [
        { url: 'f0', start: 0 },
        { url: 'f30', start: 30 },
        { url: 'f60', start: 60 },
        { url: 'f120', start: 120 },
        { url: 'f121', start: 121 },
        { url: 'f200', start: 200 }
      ]
    }
  });
  same('VOD: окно 120 c, не 180', pref.state.added,
    ['f0', 'f30', 'f60', 'f120']);
}

/* levels()/mediaInfo(): метаданные качества для трея (roadmap §19). */
function testLevelsApi(source) {
  var fakeLog = { instances: [], destroyed: 0 };
  var env = makeEnv(source, { hls: makeHlsClass(fakeLog) });

  var fresh = env.api.create(env.video, hookLog().hooks);
  same('levels без hls -> []', fresh.levels(), []);
  same('mediaInfo без hls', fresh.mediaInfo(),
    { currentLevel: -1, autoLevel: false, audioTrack: null, audioTracks: [] });

  var c = env.api.create(env.video, hookLog().hooks);
  c.play('https://cdn.ntv.ru/lv.m3u8');
  var inst = fakeLog.instances[0];
  same('levels до манифеста -> []', c.levels(), []);

  inst.levels = [
    {
      attrs: {
        CODECS: 'avc1.4d001f,mp4a.40.2',
        RESOLUTION: '1920x1080',
        BANDWIDTH: '5000000'
      },
      width: 1920, height: 1080, bitrate: 3660000, name: '1080p'
    },
    {
      attrs: {
        CODECS: 'avc1.4d001e,mp4a.40.2',
        RESOLUTION: '1280x720',
        'AVERAGE-BANDWIDTH': '2500000'
      },
      width: 1280, height: 720, bitrate: 2500000
    },
    { attrs: { RESOLUTION: '854x480', BANDWIDTH: '900000' } },
    { attrs: { CODECS: 'avc1.640028,mp4a.40.2' } }
  ];
  inst.currentLevel = 1;
  inst.loadLevel = 1;
  inst.autoLevelEnabled = true;
  inst.audioTracks = [
    {
      id: 0, name: 'Russian', lang: 'ru', audioCodec: 'mp4a.40.2',
      attrs: { 'AVERAGE-BANDWIDTH': '128000' }
    },
    { id: 1, name: 'English', lang: 'en', attrs: {} }
  ];
  inst.audioTrack = 0;

  var levels = c.levels();
  same('levels: 4 уровня', levels.length, 4);
  same('level0 index', levels[0].index, 0);
  same('level0 width', levels[0].width, 1920);
  same('level0 height', levels[0].height, 1080);
  same('level0 bitrate', levels[0].bitrate, 3660000);
  same('level0 videoCodec', levels[0].videoCodec, 'avc1.4d001f');
  same('level0 audioCodec', levels[0].audioCodec, 'mp4a.40.2');
  same('level0 audioBitrate отдельной дорожки', levels[0].audioBitrate, 128000);
  same('level0 name', levels[0].name, '1080p');
  same('level0 не текущий', levels[0].current, false);
  same('level1 текущий', levels[1].current, true);
  same('level1 bitrate', levels[1].bitrate, 2500000);
  same('level2 width из RESOLUTION', levels[2].width, 854);
  same('level2 height из RESOLUTION', levels[2].height, 480);
  same('level2 bitrate из BANDWIDTH', levels[2].bitrate, 900000);
  same('level2 audioCodec из дорожки', levels[2].audioCodec, 'mp4a.40.2');
  same('level3 videoCodec из attrs.CODECS', levels[3].videoCodec, 'avc1.640028');
  same('level3 width null', levels[3].width, null);
  same('level3 bitrate null', levels[3].bitrate, null);
  same('level3 name null', levels[3].name, null);
  same('level3 не текущий', levels[3].current, false);

  var info = c.mediaInfo();
  same('mediaInfo currentLevel', info.currentLevel, 1);
  same('mediaInfo autoLevel', info.autoLevel, true);
  same('mediaInfo audioTrack index', info.audioTrack.index, 0);
  same('mediaInfo audioTrack name', info.audioTrack.name, 'Russian');
  same('mediaInfo audioTrack lang', info.audioTrack.lang, 'ru');
  same('mediaInfo audioTrack codec', info.audioTrack.codec, 'mp4a.40.2');
  same('mediaInfo audioTrack bitrate', info.audioTrack.bitrate, 128000);
  same('mediaInfo audioTracks: 2', info.audioTracks.length, 2);
  same('mediaInfo вторая дорожка без кодека', info.audioTracks[1].codec, null);

  inst.currentLevel = -1;
  same('currentLevel -1 -> loadLevel', c.mediaInfo().currentLevel, 1);
  inst.loadLevel = 3;
  same('loadLevel как запасной', c.mediaInfo().currentLevel, 3);

  inst.audioTracks = [];
  inst.audioTrack = -1;
  var muxed = c.levels();
  same('muxed: audioBitrate не выдуман', muxed[0].audioBitrate, null);
  same('muxed: audioCodec из CODECS', muxed[0].audioCodec, 'mp4a.40.2');
  same('muxed: аудиодорожек нет', c.mediaInfo().audioTracks.length, 0);
  same('muxed: audioTrack null', c.mediaInfo().audioTrack, null);

  c.stop();
  same('stop: levels снова []', c.levels(), []);
  same('stop: mediaInfo стабилен', c.mediaInfo(),
    { currentLevel: -1, autoLevel: false, audioTrack: null, audioTracks: [] });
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
  testVideoHealthyReset(source);
  testPauseResume(source);
  testTimewarpApi(source);
  testDegrade(source);
  testPrefetchWiring(source);
  testPrefetchAutoLoad(source);
  testPrefetchYield(source);
  testPrefetchHorizon(source);
  testLevelsApi(source);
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
    name: 'видео-восстановление отключено',
    search: 'videoAttempts < VIDEO_RETRIES',
    replace: 'videoAttempts < 0'
  },
  {
    name: 'потолок буфера поднят до 600 c',
    search: '    maxMaxBufferLength: BUFFER_LIMIT_SECONDS,',
    replace: '    maxMaxBufferLength: 600,'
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
  },
  {
    name: 'деградация не ужимает потолок секунд',
    search: '          hls.config.maxMaxBufferLength = BUFFER_FALLBACK_SECONDS;',
    replace: '          hls.config.maxMaxBufferLength = BUFFER_LIMIT_SECONDS;'
  },
  {
    name: 'деградация не снимает fLoader',
    search: '        hls.config.fLoader = null;',
    replace: '        hls.config.fLoader = hls.config.fLoader;'
  },
  {
    name: 'seekTo не зажимает в буфер',
    search: '      var clamped = clampToBuffered(buffered, target);',
    replace: '      var clamped = target;'
  },
  {
    name: 'canTimewarp срабатывает на пустом буфере',
    search: '      return !!info && info.span >= TIMEWARP_MIN_SPAN;',
    replace: '      return !!info && info.span >= 0;'
  },
  {
    name: 'buffer не считает ahead',
    search: '        ahead: inside ? Math.max(0, range.end - current) : 0,',
    replace: '        ahead: 0,'
  },
  {
    name: 'LEVEL_UPDATED не кормит prefetch',
    search: '      feedPrefetch(data);',
    replace: '      void data;'
  },
  {
    name: 'fLoader не ставится в конфиг',
    search: '        config.fLoader = makeFragmentLoader(prefetch);',
    replace: '        config.fLoader = null;'
  },
  {
    name: 'кэш-hit не доходит до hls.js',
    search: '          if (self.aborted) { return; }',
    replace: '          if (true) { return; }'
  },
  {
    name: 'stop не чистит кэш prefetch',
    search: '    function clearAll() {\n      cancelRetry();\n      dropInstance();\n      clearPrefetch();',
    replace: '    function clearAll() {\n      cancelRetry();\n      dropInstance();'
  },
  {
    name: 'prefetch-скрипт грузится по неверному пути',
    search: '    script.src = PREFETCH_URL;',
    replace: "    script.src = 'js/nope.js';"
  },
  {
    name: 'промах не делегирует штатному загрузчику',
    search: '        this.inner.load(context, config, wrapped);',
    replace: '        void 0;'
  },
  {
    name: 'кастомный загрузчик не спрашивает кэш',
    search: '        cached = prefetch.take(url);',
    replace: '        cached = null;'
  },
  {
    name: 'destroy не сбрасывает деградацию',
    search: '      degraded = false;\n      prefetchEnabled = true;',
    replace: '      void 0;'
  },
  {
    name: 'hold() не удерживает prefetch',
    search: '    if (!prefetchRef || loader.held) { return; }',
    replace: '    if (!prefetchRef || true) { return; }'
  },
  {
    name: 'release() не снимает удержание',
    search: '    if (!loader.held) { return; }',
    replace: '    if (true) { return; }'
  },
  {
    name: 'onTimeout не снимает удержание',
    search: '        done();\n        callbacks.onTimeout(stats, context, networkDetails);',
    replace: '        callbacks.onTimeout(stats, context, networkDetails);'
  },
  {
    name: 'pLoader не ставится в конфиг',
    search: '        config.pLoader = makePlaylistLoader(prefetch);',
    replace: '        config.pLoader = null;'
  },
  {
    name: 'audioBitrate выдуман для muxed',
    search: '        var audioBitrate = null;',
    replace: '        var audioBitrate = 0;'
  },
  {
    name: 'audioCodec не берётся из отдельной дорожки',
    search: '        if (audio) {',
    replace: '        if (false) {'
  },
  {
    name: 'RESOLUTION не разбирается',
    search: '          if (match) {',
    replace: '          if (false) {'
  },
  {
    name: 'videoCodec не берётся из attrs.CODECS',
    search: "          level.videoCodec : codecFromAttrs(attrs, 'video');",
    replace: '          level.videoCodec : null;'
  },
  {
    name: 'currentLevel не падает на loadLevel',
    search: '      if (current >= 0) { return current; }',
    replace: '      if (true) { return current; }'
  },
  {
    name: 'горизонт предзагрузки 180 c',
    search: '      var horizon = current + PREFETCH_AHEAD_SECONDS;',
    replace: '      var horizon = current + 180;'
  },
  {
    name: 'liveBackBufferLength оставлен Infinity',
    search: '    liveBackBufferLength: BUFFER_LIMIT_SECONDS\n  };',
    replace: '    liveBackBufferLength: Infinity\n  };'
  },
  {
    name: 'деградация не ужимает back-buffer',
    search: '          hls.config.liveBackBufferLength = BUFFER_FALLBACK_SECONDS;',
    replace: '          hls.config.liveBackBufferLength = BUFFER_LIMIT_SECONDS;'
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
