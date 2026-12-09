/*
 * tests/app-integration.test.js — интеграционные швы js/app.js + js/playlist.js.
 *
 * Пять сценариев, найденных финальным ревью:
 *   1. Строки одного tvg-id (ntv, ntv-2, ntv-3) не должны схлопываться в один
 *      канал: приложение берёт стабильный id строки от парсера.
 *   2. Слитая multi-quality строка доносит карту streams: setQuality реально
 *      меняет URL, а не перезапускает тот же поток.
 *   3. EPGLIVE.create получает anchor: look-back не съедает perChannel-бюджет,
 *      now/next живы и гид заполняет 12 из 12 ячеек.
 *   4. catchup-enable / catchup-time переживают app- и playlist-normalize:
 *      catchup-enable="0" гасит архив, catchup-time задаёт срок.
 *   5. Поток '0' — AUTO: шапка не печатает 1080p, меню не выдумывает выбор.
 *
 * Запуск:
 *       node tests/app-integration.test.js [путь-к-jsdom]
 * Саботаж (копия приложения в OS temp, репозиторий не трогается):
 *       node tests/app-integration.test.js [путь-к-jsdom] --self-test
 *
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 */
'use strict';

var path = require('path');
var fs = require('fs');
var os = require('os');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var JSDOM_ARG = '';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') { JSDOM_ARG = ARGS[argIndex]; break; }
}

var ROOT = path.resolve(__dirname, '..');

function skip(err) {
  if (process.env.ORBIT_DEBUG && err) { console.error('orbit-test:', err.message); }
}

function loadJsdom() {
  var candidates = [
    JSDOM_ARG,
    'jsdom',
    path.join(process.env.TEMP || '/tmp', 'orbit-domtest', 'node_modules', 'jsdom')
  ];
  var i;
  for (i = 0; i < candidates.length; i++) {
    if (!candidates[i]) { continue; }
    try { return require(candidates[i]); } catch (err) { skip(err); }
  }
  console.error('jsdom не найден. Поставьте его вне проекта:');
  console.error('  mkdir %TEMP%\\orbit-domtest && cd %TEMP%\\orbit-domtest && npm install jsdom');
  console.error('  node tests/app-integration.test.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
}

var JSDOM = loadJsdom().JSDOM;

/* ------------------------------------------------------------
   ожидание условий
   ------------------------------------------------------------ */

function waitUntil(predicate, timeoutMs, intervalMs) {
  return new Promise(function (resolve) {
    var started = Date.now();
    var step = intervalMs > 0 ? intervalMs : 25;
    function tick() {
      var value = false;
      try { value = !!predicate(); } catch (err) { skip(err); value = false; }
      if (value) { resolve(true); return; }
      if (Date.now() - started >= timeoutMs) { resolve(false); return; }
      setTimeout(tick, step);
    }
    tick();
  });
}

function runSteps(steps) {
  var index = 0;
  function next() {
    if (index >= steps.length) { return Promise.resolve(); }
    var fn = steps[index];
    index++;
    var value;
    try { value = fn(); } catch (err) { return Promise.reject(err); }
    return Promise.resolve(value).then(next);
  }
  return next();
}

/* ------------------------------------------------------------
   счёт и вывод
   ------------------------------------------------------------ */

function makeSuite(quiet) {
  return { quiet: !!quiet, passed: 0, failed: 0, checks: 0, failures: [] };
}

function check(suite, name, condition, extra) {
  suite.checks++;
  if (condition) {
    suite.passed++;
    if (!suite.quiet) { console.log('PASS ' + name); }
    return;
  }
  suite.failed++;
  suite.failures.push(name);
  if (!suite.quiet) {
    console.log('FAIL ' + name + (extra ? '  -> ' + extra : ''));
  }
}

function eq(suite, name, actual, expected) {
  var want = JSON.stringify(expected);
  var got = JSON.stringify(actual);
  check(suite, name + ' == ' + want, got === want, 'got ' + got);
}

/* ------------------------------------------------------------
   одна песочница jsdom на прогон
   ------------------------------------------------------------ */

function closeDom(dom) {
  if (!dom) { return; }
  try { dom.window.close(); } catch (err) { skip(err); }
}

function waitForWindow(win) {
  return waitUntil(function () {
    return win.document.readyState === 'complete' &&
      win.OrbitApp &&
      typeof win.OrbitApp.channels === 'function' &&
      win.OrbitApp.channels().length > 0 &&
      win.OrbitApp.state.screen === 'home';
  }, 15000, 25).then(function (ready) {
    if (!ready) { throw new Error('приложение не загрузилось за 15 с'); }
  });
}

function runSuite(options) {
  var opts = options || {};
  var suite = makeSuite(opts.quiet);
  var indexFile = path.join(opts.root || ROOT, 'index.html');
  var dom = null;
  var deadlineTimer = null;

  var work = new Promise(function (resolve, reject) {
    JSDOM.fromFile(indexFile, {
      runScripts: 'dangerously',
      resources: 'usable',
      pretendToBeVisual: true,
      url: 'file://' + indexFile.replace(/\\/g, '/'),
      beforeParse: function (window) {
        window.HTMLMediaElement.prototype.play = function () { this.__played = true; };
        window.HTMLMediaElement.prototype.pause = function () { this.__paused = true; };
        window.HTMLMediaElement.prototype.load = function () {};

        var usable = true;
        var mem = {};
        try { window.localStorage.getItem('probe'); } catch (err) { skip(err); usable = false; }
        if (!usable) {
          Object.defineProperty(window, 'localStorage', {
            configurable: true,
            value: {
              getItem: function (k) {
                return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : null;
              },
              setItem: function (k, v) { mem[k] = String(v); },
              removeItem: function (k) { delete mem[k]; }
            }
          });
        }
      }
    }).then(function (loaded) {
      dom = loaded;
      return waitForWindow(dom.window);
    }).then(function () {
      return runChecks(dom.window, suite);
    }).then(function () {
      resolve(suite);
    }, reject);
  });

  var deadline = new Promise(function (resolveUnused, reject) {
    deadlineTimer = setTimeout(function () {
      reject(new Error('общий таймаут ' + (opts.deadlineMs || 60000) + ' мс'));
    }, opts.deadlineMs || 60000);
  });

  return Promise.race([work, deadline]).then(function (result) {
    clearTimeout(deadlineTimer);
    closeDom(dom);
    return result;
  }, function (error) {
    clearTimeout(deadlineTimer);
    closeDom(dom);
    throw error;
  });
}

/* ------------------------------------------------------------
   вспомогательные данные
   ------------------------------------------------------------ */

function m3u(rows) {
  return '#EXTM3U\n' + rows.join('\n') + '\n';
}

function dataUrl(text) {
  return 'data:text/plain,' + encodeURIComponent(text);
}

function pad2(n) {
  var v = parseInt(n, 10);
  return (v < 10 ? '0' : '') + v;
}

/* XMLTV: 'YYYYMMDDHHMMSS +0000' (parseXmltvDate понимает зону). */
function xmltvStamp(ms) {
  var d = new Date(ms);
  return '' + d.getUTCFullYear() + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) +
    pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + ' +0000';
}

function epgXml(base, count, stepMs, channelId) {
  var parts = ['<?xml version="1.0" encoding="UTF-8"?><tv>'];
  parts.push('<channel id="' + channelId + '"><display-name>CH</display-name></channel>');
  var i;
  for (i = 0; i < count; i++) {
    parts.push('<programme start="' + xmltvStamp(base + i * stepMs) +
      '" stop="' + xmltvStamp(base + (i + 1) * stepMs) + '" channel="' + channelId + '">' +
      '<title>P' + i + '</title></programme>');
  }
  parts.push('</tv>');
  return parts.join('');
}

/* ------------------------------------------------------------
   сами проверки
   ------------------------------------------------------------ */

function runChecks(win, suite) {
  var doc = win.document;
  var APP = win.OrbitApp;
  var steps = [];

  function ok(name, condition, extra) { check(suite, name, condition, extra); }
  function equal(name, actual, expected) { eq(suite, name, actual, expected); }
  function $(id) { return doc.getElementById(id); }
  function hasClass(el, cls) { return !!(el && el.classList && el.classList.contains(cls)); }
  function video() { return $('video'); }

  function key(code) {
    var event = new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: code });
    Object.defineProperty(event, 'which', { value: code });
    doc.dispatchEvent(event);
  }

  function channels() { return APP.channels(); }

  function findChannel(id) {
    var list = channels();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === id) { return list[i]; }
    }
    return null;
  }

  function indexOfChannel(id) {
    var list = channels();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === id) { return i; }
    }
    return -1;
  }

  function loadPlaylist(text) {
    return new Promise(function (resolve) {
      var done = false;
      var error = null;
      var count = 0;
      APP.loadPlaylistFromUrl(dataUrl(text), function (err, n) {
        error = err;
        count = n;
        done = true;
      });
      waitUntil(function () { return done; }, 5000, 25).then(function (finished) {
        resolve({ finished: finished, error: error, count: count });
      });
    });
  }

  function pill(q) {
    return doc.querySelector('#quality-tray .q-pill[data-quality="' + q + '"]');
  }

  /* --- 1. модули и исходное качество --- */
  steps.push(function () {
    ok('js/playlist.js загружен', typeof win.OrbitPlaylist === 'object');
    ok('js/app.js загружен', typeof APP === 'object');
    equal('предпочтение качества по умолчанию', APP.state.quality, 1080);
  });

  /* --- 2. Fix 1: три строки одного tvg-id выживают целиком --- */
  steps.push(function () {
    var text = m3u([
      '#EXTINF:-1 tvg-id="dup",DUP ONE',
      'http://example.com/dup/one.ts',
      '#EXTINF:-1 tvg-id="dup",DUP TWO',
      'http://example.com/dup/two.ts',
      '#EXTINF:-1 tvg-id="dup",DUP THREE',
      'http://example.com/dup/three.ts'
    ]);
    var parsed = win.OrbitPlaylist.parseM3U(text);
    equal('парсер выдал три уникальных id',
      [parsed[0].id, parsed[1].id, parsed[2].id], ['dup', 'dup-2', 'dup-3']);
    return loadPlaylist(text).then(function (res) {
      equal('импорт добавил все три строки', res.count, 3);
      var a = findChannel('pl-dup');
      var b = findChannel('pl-dup-2');
      var c = findChannel('pl-dup-3');
      ok('все три канала живы в state', !!(a && b && c));
      equal('у каждого свой адрес потока',
        [a ? a.streams['1080'] : '', b ? b.streams['1080'] : '', c ? c.streams['1080'] : ''],
        ['http://example.com/dup/one.ts', 'http://example.com/dup/two.ts',
          'http://example.com/dup/three.ts']);
    });
  });

  /* --- 3. Fix 1: повторный импорт не меняет id и ничего не добавляет --- */
  steps.push(function () {
    var text = m3u([
      '#EXTINF:-1 tvg-id="dup",DUP ONE',
      'http://example.com/dup/one.ts',
      '#EXTINF:-1 tvg-id="dup",DUP TWO',
      'http://example.com/dup/two.ts',
      '#EXTINF:-1 tvg-id="dup",DUP THREE',
      'http://example.com/dup/three.ts'
    ]);
    var before = channels().length;
    return loadPlaylist(text).then(function (res) {
      equal('повторный импорт ничего не добавил', res.count, 0);
      equal('состав каналов не изменился', channels().length, before);
      var a = findChannel('pl-dup');
      equal('id и адрес стабильны между импортами',
        [a ? a.id : '', a ? a.streams['1080'] : ''],
        ['pl-dup', 'http://example.com/dup/one.ts']);
    });
  });

  /* --- 4. Fix 1: pl- id не сталкивается с demo- id --- */
  steps.push(function () {
    var text = m3u([
      '#EXTINF:-1 tvg-id="demo1",PL DEMO',
      'http://example.com/pl-demo1.ts'
    ]);
    return loadPlaylist(text).then(function (res) {
      equal('плейлист с tvg-id=demo1 импортирован', res.count, 1);
      ok('канал плейлиста получил pl- id', !!findChannel('pl-demo1'));
      ok('demo-канал конфига не затёрт', !!findChannel('demo1'));
      ok('id плейлиста не равен demo- id',
        !!findChannel('pl-demo1') && findChannel('pl-demo1').id !== 'demo1');
    });
  });

  /* --- 5. Fix 2: слитая multi-quality строка переключает URL --- */
  steps.push(function () {
    var text = m3u([
      '#EXTINF:-1 tvg-id="q",Q 1080',
      'http://example.com/q/1080.m3u8',
      '#EXTINF:-1 tvg-id="q",Q 720',
      'http://example.com/q/720.m3u8'
    ]);
    return loadPlaylist(text).then(function (res) {
      equal('multi-quality строка импортирована одним каналом', res.count, 1);
      var channel = findChannel('pl-q');
      ok('канал pl-q есть', !!channel);
      equal('streams хранит оба адреса',
        [channel ? channel.streams['1080'] : '', channel ? channel.streams['720'] : ''],
        ['http://example.com/q/1080.m3u8', 'http://example.com/q/720.m3u8']);
      APP.goPlayer();
      APP.selectChannel(indexOfChannel('pl-q'));
      equal('выбор канала играет 1080-адрес', video().src,
        'http://example.com/q/1080.m3u8');
      APP.setQuality(720);
      equal('setQuality(720) меняет video.src на 720-адрес', video().src,
        'http://example.com/q/720.m3u8');
      ok('путь «У канала один поток» не сработал',
        String($('toast').textContent).indexOf('один поток') < 0,
        $('toast').textContent);
    });
  });

  /* --- 6. Fix 4: catchup-enable и catchup-time переживают импорт --- */
  steps.push(function () {
    var text = m3u([
      '#EXTINF:-1 tvg-id="cu-off" catchup="shift" timeshift="7" catchup-enable="0" catchup-time="86400",CU OFF',
      'http://example.com/cu/off.ts',
      '#EXTINF:-1 tvg-id="cu-on" catchup-enable="1" catchup-time="172800",CU ON',
      'http://example.com/cu/on.ts',
      '#EXTINF:-1 tvg-id="cu-time" catchup-time="86400",CU TIME',
      'http://example.com/cu/time.ts'
    ]);
    return loadPlaylist(text).then(function (res) {
      equal('catch-up строки импортированы', res.count, 3);
      var off = findChannel('pl-cu-off');
      var on = findChannel('pl-cu-on');
      var timed = findChannel('pl-cu-time');
      equal('catchup-enable="0" сохранён', off ? off.catchupEnable : 'нет', '0');
      equal('catchup-time сохранён (off)', off ? off.catchupTime : -1, 86400);
      equal('catchup-time сохранён (on)', on ? on.catchupTime : -1, 172800);
      equal('catchup-enable="1" сохранён', on ? on.catchupEnable : 'нет', '1');
      equal('catchup-time один задаёт срок', timed ? timed.catchupTime : -1, 86400);
      var probe = { start: Date.now() - 3600000, stop: Date.now() - 1800000, title: 'x' };
      equal('catchup-enable="0" гасит архив', win.OrbitCatchup.mode(off), '');
      equal('catchup-enable="0" не строит архивный URL',
        win.OrbitCatchup.build(off, probe, { now: Date.now() }), '');
      equal('catchup-enable="1" включает shift-архив',
        win.OrbitCatchup.mode(on), 'shift');
      ok('catchup-time даёт рабочий шаблон архива',
        win.OrbitCatchup.build(on, probe, { now: Date.now() })
          .indexOf('http://example.com/cu/on.ts?utc=') === 0,
        win.OrbitCatchup.build(on, probe, { now: Date.now() }));
      equal('catchup-time без enable тоже включает архив',
        win.OrbitCatchup.mode(timed), 'shift');
    });
  });

  /* --- 7. Fix 5: поток '0' — AUTO, а не 1080p; меню не врёт ---
     Xtream отдаёт канал с единственным потоком под ключом '0' (js/xtream.js);
     его форма и добавляется в state — публичного импорта Xtream здесь нет. */
  steps.push(function () {
    var autoUrl = 'http://example.com/xt/auto.ts';
    channels().push({
      id: 'xt-auto', num: 99, name: 'XT AUTO', group: '', logo: '',
      background: '#141414', streams: { '0': autoUrl }, alt: [], mp4: '',
      epg: null, epgId: '', epgIdFixed: false, tvgId: 'auto-xt', tvgName: '',
      tvgChno: 0, tvgRec: 0, catchup: '', catchupSource: '', catchupDays: 0,
      catchupEnable: '', catchupTime: 0, catchupCorrection: 0, timeshift: '',
      userAgent: '', referrer: '', xtream: null
    });
    var channel = channels()[channels().length - 1];
    equal('единственный поток лежит под ключом 0',
      channel ? channel.streams['0'] : '', autoUrl);
    APP.goPlayer();
    APP.selectChannel(channels().length - 1);
    equal('плеер получил AUTO-адрес', video().src, autoUrl);
    equal('бейдж шапки показывает AUTO', $('badge-quality').textContent, 'AUTO');
    APP.setQuality(1080);
    equal('смена предпочтения не выдаёт 1080p за качество потока',
      $('badge-quality').textContent, 'AUTO');
    ok('тост «один поток» тоже говорит AUTO',
      String($('toast').textContent).indexOf('AUTO') >= 0 &&
      String($('toast').textContent).indexOf('1080p') < 0,
      $('toast').textContent);
    ok('ни одна пилюля не помечена текущей',
      !hasClass(pill(480), 'is-current') && !hasClass(pill(720), 'is-current') &&
      !hasClass(pill(1080), 'is-current'));
    ok('все пилюли честно недоступны',
      hasClass(pill(480), 'is-off') && hasClass(pill(720), 'is-off') &&
      hasClass(pill(1080), 'is-off'));
    APP.goPlayer();
    key(38);
    key(38);
    ok('меню качества не открывается для AUTO-канала',
      !hasClass($('quality-tray'), 'is-on'));
    ok('вместо выбора — тост про провайдера',
      String($('toast').textContent).indexOf('провайдер') >= 0,
      $('toast').textContent);
  });

  /* --- 8. Fix 3: anchor не даёт look-back'у съесть perChannel ---
     Полный путь: app.startEpg -> EPGLIVE.create -> XHR -> parseXmltv ->
     onUpdate -> S.epg -> guide. XHR подменён, чтобы не ходить в сеть. */
  steps.push(function () {
    var t0 = Date.now();
    var gridBase = t0 - 6 * 3600000;
    var xml = epgXml(gridBase, 120, 900000, 'ch1');
    var RealXhr = win.XMLHttpRequest;
    function FakeXhr() {
      this.status = 200;
      this.responseText = xml;
      this.timeout = 0;
    }
    FakeXhr.prototype.open = function () {};
    FakeXhr.prototype.send = function () { if (this.onload) { this.onload(); } };

    var EpgLive = win.OrbitEpgLive;
    var realCreate = EpgLive.create;
    var captured = null;
    EpgLive.create = function (options) {
      captured = options;
      return realCreate.call(EpgLive, options);
    };
    try {
      win.XMLHttpRequest = FakeXhr;
      APP.startEpg('', 'http://example.com/epg-live.xml');
    } finally {
      win.XMLHttpRequest = RealXhr;
      EpgLive.create = realCreate;
    }

    ok('EPGLIVE.create получил опции', !!captured);
    ok('anchor передан функцией (свежее время на каждый разбор)',
      !!captured && typeof captured.anchor === 'function',
      captured ? typeof captured.anchor : 'нет');
    equal('perChannel остался 24', captured ? captured.perChannel : -1, 24);

    var live = APP.epg();
    var programmes = (live && live.programmes) ? live.programmes : [];
    var past = 0;
    var future = 0;
    var k;
    for (k = 0; k < programmes.length; k++) {
      if (programmes[k].stop <= t0 + 1) { past++; } else { future++; }
    }
    equal('look-back сохранён целиком через весь путь', past, 24);
    equal('perChannel ограничил только будущее', future, 24);
    var nn = win.OrbitEpg.nowNext(programmes, t0 + 1);
    equal('now пережил 6-часовой look-back', nn.now ? nn.now.title : 'нет', 'P24');
    equal('next пережил 6-часовой look-back', nn.next ? nn.next.title : 'нет', 'P25');
    var model = win.OrbitGuide.buildModel(
      [{ id: 'g1', name: 'CH1', tvgId: 'ch1' }],
      programmes,
      { hours: 6, slotMinutes: 30, now: t0 + 1 }
    );
    var filled = 0;
    var cells = model.rows[0] ? model.rows[0].cells : [];
    var i;
    for (i = 0; i < cells.length; i++) {
      if (cells[i].programme) { filled++; }
    }
    equal('гид построил 12 колонок', cells.length, 12);
    equal('заполнены все 12 ячеек', filled, 12);

    /* Негативный контроль: тот же XML без anchor — прежнее поведение. */
    var noAnchorEpg = null;
    var ctrl = win.OrbitEpgLive.create({
      url: 'http://example.com/epg-noanchor.xml',
      request: function (u, cb) { cb(null, xml); },
      storage: null,
      now: function () { return t0 + 1; },
      ttlMs: 0,
      perChannel: 24,
      onUpdate: function (epg) { noAnchorEpg = epg; }
    });
    ctrl.refresh(function () {});
    var plainProgrammes = (noAnchorEpg && noAnchorEpg.programmes)
      ? noAnchorEpg.programmes : [];
    equal('без anchor сохранён только look-back', plainProgrammes.length, 24);
    var plainNn = win.OrbitEpg.nowNext(plainProgrammes, t0 + 1);
    equal('без anchor now пуст (поведение не изменилось)', plainNn.now, null);
    var plainModel = win.OrbitGuide.buildModel(
      [{ id: 'g1', name: 'CH1', tvgId: 'ch1' }],
      plainProgrammes,
      { hours: 6, slotMinutes: 30, now: t0 + 1 }
    );
    var plainFilled = 0;
    var plainCells = plainModel.rows[0] ? plainModel.rows[0].cells : [];
    for (i = 0; i < plainCells.length; i++) {
      if (plainCells[i].programme) { plainFilled++; }
    }
    ok('без anchor гид заполняется не полностью', plainFilled < 12,
      'filled=' + plainFilled);
  });

  /* --- 9. 2160p HEVC: маршрутизация по кодекам и метаданные меню --- */
  steps.push(function () {
    var love = findChannel('love-nature-4k');
    var ntv = findChannel('ntv');

    equal('Love Nature 2160 — нативный движок', APP.engineFor(love, 2160), 'native');
    equal('НТВ 1080 — MSE', APP.engineFor(ntv, 1080), 'mse');
    equal('HEVC не уходит в MSE даже с engine:mse',
      APP.engineFor({ engine: 'mse', codec: 'hevc', audio: 'aac' }, 1080), 'native');
    equal('MP2 не уходит в MSE даже с engine:mse',
      APP.engineFor({ engine: 'mse', codec: 'h264', audio: 'mp2' }, 720), 'native');
    equal('2160 у MSE-канала запрещён', APP.qualityAllowed(ntv, 2160), false);
    equal('2160 у HEVC-канала разрешён', APP.qualityAllowed(love, 2160), true);

    var saved = APP.state.quality;
    APP.state.quality = 2160;
    equal('MSE-канал прижимается к 1080', APP.effectiveQuality(ntv), 1080);
    equal('HEVC-канал держит 2160', APP.effectiveQuality(love), 2160);
    APP.state.quality = saved;

    APP.goPlayer();
    APP.selectChannel(indexOfChannel('love-nature-4k'));
    equal('Love Nature играет прямым 2160p-плеером', video().src,
      'https://pb-ehs1glsha1juy.akamaized.net/Love_Nature_4Kp2160.m3u8');
    APP.setQuality(2160);
    equal('бейдж 2160p', $('badge-quality').textContent, '2160p');
    equal('мета 2160: HEVC и полоса', APP.qualityMetaText(2160),
      'HEVC 11,3 Мбит/с · AAC');
    var meta = doc.querySelector('#quality-tray .q-pill[data-quality="2160"] .q-meta');
    equal('мета отрисована в пилюле', meta ? meta.textContent : null,
      'HEVC 11,3 Мбит/с · AAC');

    /* без данных — прочерк, а не выдуманный кодек */
    APP.selectChannel(indexOfChannel('demo1'));
    equal('мета без данных — прочерки', APP.qualityMetaText(720), '— · —');

    /* мастер-плейлист: RESOLUTION+AVERAGE-BANDWIDTH+CODECS -> варианты */
    var parsed = APP.parseMasterPlaylist(
      '#EXTM3U\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=11718961,AVERAGE-BANDWIDTH=11281600,' +
      'CODECS="hvc1.1.6.L153.B0,mp4a.40.2",' +
      'RESOLUTION=3840x2160\nA.m3u8\n');
    equal('парсер мастера: hevc', parsed['2160'] ? parsed['2160'].codec : null, 'hevc');
    equal('парсер мастера: средняя полоса', parsed['2160'] ? parsed['2160'].vbr : null, 11282);

    APP.setQuality(1080);
    APP.goPlayer();
  });

  /* --- 10. акцент: колесо правит канал через scope override --- */
  steps.push(function () {
    var theme = APP.theme();
    var row = doc.querySelector('#settings-tray .q-pill[data-setting="accent-ch"]');
    var ch;
    var scope;
    var ov;
    ok('на #rail есть scope-класс канала',
      /orb-scope-ch-/.test($('rail').className));
    ok('на #screen-player есть scope-класс канала',
      /orb-scope-ch-/.test($('screen-player').className));
    ok('в настройках есть строка «Цвет канала»', !!row);
    if (!row) { return; }
    APP.openSettings();
    row.click();
    ok('колесо открылось в режиме канала', APP.state.themeEditorOpen === true);
    ch = APP.channels()[APP.state.channel];
    scope = ch ? 'ch:' + ch.id : '';
    equal('цель колеса — играющий канал', APP.state.themeScope, scope);
    key(13); /* OK — взять текущий цвет колеса */
    ok('OK закрывает колесо', APP.state.themeEditorOpen === false);
    ov = (ch && theme && typeof theme.getScopeOverride === 'function') ?
      theme.getScopeOverride(scope) : null;
    ok('override канала записан', !!(ov && ov.accent));
    if (ch && theme && typeof theme.clearScopeOverride === 'function') {
      theme.clearScopeOverride(scope);
    }
    /* папка: цель — папка-категория канала; BACK отменяет без записи */
    APP.openSettings();
    doc.querySelector('#settings-tray .q-pill[data-setting="accent-folder"]').click();
    ok('колесо открылось в режиме папки', APP.state.themeEditorOpen === true);
    scope = APP.state.themeScope || '';
    ok('цель колеса — папка', scope.indexOf('folder:') === 0);
    key(461); /* BACK */
    ok('BACK закрывает колесо без записи', APP.state.themeEditorOpen === false &&
      (!scope || !theme.getScopeOverride(scope)));
  });

  /* --- 11. накладка настроек поверх «Главной»: стрелки и OK принадлежат
     меню, а не лендингу (регресс: меню открывалось, но не управлялось). --- */
  steps.push(function () {
    APP.openHome();
    equal('openHome вернул «Главную»', APP.state.screen, 'home');
    APP.openSettings();
    ok('настройки открылись поверх «Главной»',
      hasClass($('settings-tray'), 'is-on'));
    equal('фокус перешёл в зону настроек', APP.state.zone, 'settings');
    var first = doc.querySelector('#settings-tray .q-pill.is-focused');
    ok('первая строка настроек подсвечена', !!first,
      first ? first.getAttribute('data-setting') : 'нет');
    key(40);
    var second = doc.querySelector('#settings-tray .q-pill.is-focused');
    ok('DOWN двигает строку настроек, а не лендинг',
      !!second && second.getAttribute('data-setting') === 'quality',
      second ? second.getAttribute('data-setting') : 'нет');
    ok('лендинг не перехватил фокус',
      !doc.querySelector('#landing-root .is-focused'));
    key(38);
    var animBefore = APP.state.animations;
    key(13);
    ok('OK в настройках применяет параметр, а не открывает канал',
      APP.state.animations === !animBefore);
    key(13);
    key(461);
    ok('BACK закрыл настройки поверх «Главной»',
      !hasClass($('settings-tray'), 'is-on'));
    ok('«Главная» осталась активным экраном',
      hasClass($('screen-home'), 'is-active'));
    ok('кольцо фокуса вернулось на лендинг',
      !!doc.querySelector('#landing-root .is-focused'));
  });

  /* --- 12. спиннер: короткое подвисание не мигает, а живой поток снимает
     значок сам (регресс: «буферизация» висела, пока картинка играла). --- */
  steps.push(function () {
    APP.goPlayer();
    APP.state.playing = true;
    APP.state.paused = false;
    var spinner = $('spinner');
    var v = video();
    ok('спиннер и видео на месте', !!spinner && !!v);
    if (!spinner || !v) { return; }

    /* предыдущие шаги оставили включённую загрузку; живой поток её снимает */
    v.dispatchEvent(new win.Event('timeupdate'));
    equal('timeupdate снимает застрявший спиннер',
      hasClass(spinner, 'is-on'), false);
    v.dispatchEvent(new win.Event('waiting'));
    equal('waiting не показывает спиннер мгновенно',
      hasClass(spinner, 'is-on'), false);

    return waitUntil(function () { return hasClass(spinner, 'is-on'); }, 3000, 30)
      .then(function (shown) {
        ok('долгий waiting показывает спиннер', shown);
        /* поток пошёл — timeupdate обязан снять значок */
        v.dispatchEvent(new win.Event('timeupdate'));
        equal('timeupdate живого потока снимает спиннер',
          hasClass(spinner, 'is-on'), false);
        /* waiting, за которым сразу идёт timeupdate: показа не будет */
        v.dispatchEvent(new win.Event('waiting'));
        v.dispatchEvent(new win.Event('timeupdate'));
        return waitUntil(function () { return hasClass(spinner, 'is-on'); },
          1000, 30).then(function (flashed) {
          ok('отложенный показ отменён живым потоком', !flashed);
        });
      });
  });

  /* --- 13. панель по умолчанию — папки-категории: OK раскрывает папку,
     BACK возвращает на слой папок, второй BACK — в плеер; лендинг
     получает те же категории в ряду «Папки». --- */
  steps.push(function () {
    var folders = APP.folders();
    var fine = !!(folders && typeof folders.assignCategory === 'function');
    APP.goPlayer();
    key(40);   /* DOWN */
    ok('DOWN открывает панель', APP.state.screen === 'panel');
    ok('фильтр панели по умолчанию — all',
      APP.state.folderFilter === 'all' && APP.state.favoritesOnly === false,
      APP.state.folderFilter);

    var tiles = doc.querySelectorAll('#rail .card.is-folder');
    ok('панель открывается папками категорий', tiles.length > 0, 'tiles=' + tiles.length);
    equal('на слое папок нет карточек каналов',
      doc.querySelectorAll('#rail .card[data-ch]').length, 0);
    equal('зона channels собрана из плиток', APP.zones().channels, tiles.length);

    var targetKey = fine ? folders.assignCategory(findChannel('demo1')) : '';
    var tilesOk = true;
    var targetTile = null;
    var t, tile, id, label, count;
    for (t = 0; t < tiles.length; t++) {
      tile = tiles[t];
      id = tile.getAttribute('data-folder') || '';
      label = tile.querySelector('.card-txt');
      count = tile.querySelector('.card-folder-count');
      if (id.slice(0, 4) !== 'cat:' || !id.slice(4) || !label || !label.textContent ||
          !count || !(parseInt(count.textContent, 10) > 0)) {
        tilesOk = false;
      }
      if (id === 'cat:' + targetKey) { targetTile = tile; }
    }
    ok('у плиток есть cat:-id, имя и положительный счётчик', tilesOk);
    ok('плитка категории демо-канала найдена', !!targetTile, 'cat=' + targetKey);

    if (!targetTile) { targetTile = tiles[0]; }
    var guard = 0;
    while (doc.querySelector('#rail .card.is-focused') !== targetTile && guard < 12) {
      key(39);   /* RIGHT по слою папок */
      guard++;
    }
    ok('фокус доведён до нужной папки',
      doc.querySelector('#rail .card.is-focused') === targetTile, 'guard=' + guard);
    /* индекс покидаемого тайла среди плиток — эталон для позиции кольца
       после BACK: восстановление обязано вернуть ровно на него */
    var targetPos = -1;
    for (t = 0; t < tiles.length; t++) {
      if (tiles[t] === targetTile) { targetPos = t; }
    }
    ok('цель — не первая плитка: до неё шли вправо',
      guard > 0 && targetPos > 0, 'guard=' + guard + ' pos=' + targetPos);

    key(13);   /* OK на плитке папки */
    ok('OK на папке не уводит в плеер', APP.state.screen === 'panel');
    equal('OK убирает слой папок',
      doc.querySelectorAll('#rail .card.is-folder').length, 0);
    var cards = doc.querySelectorAll('#rail .card[data-ch]');
    ok('в категории есть карточки каналов', cards.length > 0, 'cards=' + cards.length);
    var onlyCat = true;
    var at, ch, c;
    for (c = 0; c < cards.length; c++) {
      at = parseInt(cards[c].getAttribute('data-ch'), 10);
      ch = APP.channels()[at];
      if (!ch || (fine && folders.assignCategory(ch) !== targetKey)) { onlyCat = false; }
    }
    ok('ряд фильтрован по выбранной категории', onlyCat, 'cat=' + targetKey);
    equal('фильтр панели — id категории',
      APP.state.folderFilter, 'cat:' + targetKey);
    ok('на #rail scope-класс категории, а не сырого cat:-id',
      String($('rail').className).indexOf('orb-scope-folder-' + targetKey) >= 0,
      $('rail').className);

    /* BACK: категория -> слой папок, панель остаётся открытой */
    var exitedId = APP.state.folderFilter;
    key(461);
    ok('BACK из категории оставляет панель', APP.state.screen === 'panel');
    equal('BACK из категории возвращает фильтр all', APP.state.folderFilter, 'all');
    ok('BACK показывает слой папок',
      doc.querySelectorAll('#rail .card.is-folder').length > 0);
    var focusedTile = doc.querySelector('#rail .card.is-focused[data-folder]');
    var firstTile = doc.querySelector('#rail .card.is-folder');
    var focusedPos = APP.state.idx.channels;
    ok('фокус вернулся на плитку папки', !!focusedTile);
    equal('фокус — на тайле закрытой категории, а не на первой плитке',
      focusedTile ? focusedTile.getAttribute('data-folder') : '', exitedId);
    equal('позиция кольца — индекс покинутого тайла', focusedPos, targetPos);
    ok('кольцо не свалено на первую плитку ряда',
      !!focusedTile && focusedTile !== firstTile && focusedPos > 0,
      'focus=' + (focusedTile ? focusedTile.getAttribute('data-folder') : 'none') +
        ' pos=' + focusedPos +
        ' first=' + (firstTile ? firstTile.getAttribute('data-folder') : 'none'));

    /* второй BACK со слоя папок — в плеер */
    key(461);
    ok('второй BACK выходит в плеер', APP.state.screen === 'player');

    /* Лендинг: категории в ряду «Папки» по умолчанию, после умных папок */
    APP.openHome();
    equal('openHome открыл главную', APP.state.screen, 'home');
    var folderEls = doc.querySelectorAll('#landing-root .ld-row-folders .ld-folder');
    var ids = [];
    for (t = 0; t < folderEls.length; t++) {
      ids.push(folderEls[t].getAttribute('data-id'));
    }
    var catIndex = ids.indexOf('cat:' + targetKey);
    ok('на лендинге есть папка категории', catIndex >= 0, ids.join(','));
    ok('категории идут после умных папок',
      catIndex > ids.indexOf('recent'), ids.join(','));
    var expectCount = 0;
    if (fine) {
      for (c = 0; c < APP.channels().length; c++) {
        if (folders.assignCategory(APP.channels()[c]) === targetKey) { expectCount++; }
      }
    }
    equal('счётчик категории на лендинге живой',
      catIndex >= 0
        ? parseInt(folderEls[catIndex].querySelector('.ld-folder-count').textContent, 10)
        : -1,
      expectCount);

    /* Имена папок — UI-строки, а не данные канала: английский выбор обязан
       перевести и умные папки, и категории на лендинге и в панели. */
    ok('OrbitI18n доступен тесту',
      !!win.OrbitI18n && typeof win.OrbitI18n.setLocale === 'function');
    win.OrbitI18n.setLocale('en');
    var enNames = [];
    var enFolderNames = doc.querySelectorAll(
      '#landing-root .ld-row-folders .ld-folder-name');
    for (t = 0; t < enFolderNames.length; t++) {
      enNames.push(enFolderNames[t].textContent);
    }
    ok('английский: умные папки переведены',
      enNames[0] === 'All channels' && enNames.indexOf('Favorites') >= 0,
      enNames.join('|'));
    ok('английский: категории переведены',
      enNames.indexOf('News') >= 0 && enNames.indexOf('Новости') < 0,
      enNames.join('|'));
    APP.openFolder('all');
    equal('английский: панель открыта', APP.state.screen, 'panel');
    var enTiles = doc.querySelectorAll('#rail .card.is-folder .card-txt');
    var enTileNames = [];
    for (t = 0; t < enTiles.length; t++) { enTileNames.push(enTiles[t].textContent); }
    ok('английский: плитки панели переведены',
      enTileNames.indexOf('News') >= 0 && enTileNames.indexOf('Новости') < 0,
      enTileNames.join('|'));
    win.OrbitI18n.setLocale('ru');
    APP.goPlayer();
  });

  return runSteps(steps);
}

/* ------------------------------------------------------------
   --self-test: мутанты в копии приложения (OS temp, не репозиторий)
   ------------------------------------------------------------ */

var MUTATIONS = [
  {
    file: 'js/app.js',
    name: 'Fix 1: id приложения снова выводится только из tvg-id',
    search: "if (entry && typeof entry.id === 'string' && entry.id) {",
    replace: 'if (false) {'
  },
  {
    file: 'js/app.js',
    name: 'Fix 2: streams слитой строки заменяются одним url',
    search: 'if (!streamsFromRow) {',
    replace: 'if (true) {'
  },
  {
    file: 'js/app.js',
    name: 'Fix 3: EPGLIVE.create больше не получает anchor',
    search: 'anchor: function () { return Date.now(); },',
    replace: 'anchor: undefined,'
  },
  {
    file: 'js/playlist.js',
    name: 'Fix 4: парсер выбрасывает catchup-enable',
    search: "catchupEnable: normalizeCatchup(attributes['catchup-enable']),",
    replace: "catchupEnable: '',"
  },
  {
    file: 'js/app.js',
    name: 'Fix 4: app-normalize выбрасывает catchupEnable',
    search: "catchupEnable: e.catchupEnable || '',",
    replace: "catchupEnable: '',"
  },
  {
    file: 'js/app.js',
    name: 'Fix 5: AUTO снова печатается как предпочтение',
    search: "return (isFinite(q) && q > 0) ? (q + 'p') : tr('quality.auto');",
    replace: "return (isFinite(q) && q > 0) ? (q + 'p') : (S.quality + 'p');"
  },
  {
    file: 'js/app.js',
    name: '2160: engineFor игнорирует HEVC/MP2',
    search: "    if (info.codec === 'hevc' || info.audio === 'mp2') { return 'native'; }\n" +
      "    if (info.codec && info.codec !== 'h264') { return 'native'; }\n" +
      "    if (info.audio && info.audio !== 'aac') { return 'native'; }",
    replace: "    if (false) { return 'native'; }\n" +
      "    if (false) { return 'native'; }\n" +
      "    if (false) { return 'native'; }"
  },
  {
    file: 'js/app.js',
    name: '2160: qualityAllowed пускает 2160 всем',
    search: "    return variantInfo(ch, value).codec === 'hevc' && engineFor(ch, value) === 'native';",
    replace: '    return true;'
  },
  {
    file: 'js/app.js',
    name: 'метаданные: вариант теряет битрейт',
    search: '      if (item.vbr > 0) { info.vbr = bitrateKbps(item.vbr); }',
    replace: '      if (false) { info.vbr = bitrateKbps(item.vbr); }'
  },
  {
    file: 'js/app.js',
    name: 'Настройки над «Главной»: OK уходит в лендинг',
    search: "    if (S.zone === 'settings' && trayVisible('settings')) {\n" +
      '      settingsAct(Z.settings[S.idx.settings || 0]);\n      return;\n    }',
    replace: "    if (false) {\n" +
      '      settingsAct(Z.settings[S.idx.settings || 0]);\n      return;\n    }'
  },
  {
    file: 'js/app.js',
    name: 'Спиннер не снимается живым потоком',
    search: '      if (!S.paused) { clearStallWatch(); setSpinner(false); }',
    replace: '      if (!S.paused) { clearStallWatch(); }'
  },
  {
    file: 'js/app.js',
    name: 'Папки: OK на плитке проваливается в selectChannel/goPlayer',
    search: '      var folderId = el.getAttribute(\'data-folder\');\n' +
      '      if (folderId) { openFolder(folderId); return; }',
    replace: '      var folderId = el.getAttribute(\'data-folder\');\n' +
      '      if (false) { openFolder(folderId); return; }'
  },
  {
    file: 'js/app.js',
    name: 'Папки: BACK из категории уходит в плеер, а не на слой папок',
    search: '    if (S.screen === \'panel\' &&\n' +
      '        String(S.folderFilter || \'\').slice(0, 4).toLowerCase() === \'cat:\') {\n' +
      '      var exitedFolder = S.folderFilter;\n' +
      '      openFolder(\'all\');\n      focusFolderTile(exitedFolder);\n      return;\n    }',
    replace: '    if (false &&\n' +
      '        String(S.folderFilter || \'\').slice(0, 4).toLowerCase() === \'cat:\') {\n' +
      '      var exitedFolder = S.folderFilter;\n' +
      '      openFolder(\'all\');\n      focusFolderTile(exitedFolder);\n      return;\n    }'
  },
  {
    file: 'js/app.js',
    name: 'Папки: BACK из категории не возвращает кольцо на покинутую плитку',
    search: "      openFolder('all');\n      focusFolderTile(exitedFolder);\n      return;",
    replace: "      openFolder('all');\n      return;"
  },
  {
    file: 'js/app.js',
    name: 'Панель по умолчанию больше не рисует плитки папок',
    search: '    entries = (forceLayer === true || S.screen === \'panel\') && panelFolderLayer()\n' +
      '      ? categoryFolderEntries() : [];',
    replace: '    entries = [];'
  },
  {
    file: 'js/app.js',
    name: 'Лендинг больше не получает категории в ряду «Папки»',
    search: '    cats = categoryFolderEntries();\n' +
      '    for (i = 0; i < cats.length; i++) {\n' +
      '      out.push({ id: cats[i].id, name: cats[i].name, count: cats[i].count });\n' +
      '    }',
    replace: '    cats = categoryFolderEntries();\n' +
      '    for (i = 0; i < 0; i++) {\n' +
      '      out.push({ id: cats[i].id, name: cats[i].name, count: cats[i].count });\n' +
      '    }'
  },
  {
    file: 'js/app.js',
    name: 'Папки: scope-класс ряда берёт сырой cat:-id',
    search: "        railCls = theme.scopeClass('folder:' + folderKey);",
    replace: "        railCls = theme.scopeClass('folder:' + folder);"
  },
  {
    file: 'js/app.js',
    name: 'Локализация папок: умные папки снова берут русское имя модели',
    search: "        name: folderDisplayName('folders.' + folder.id, folder.name),",
    replace: '        name: folder.name,'
  },
  {
    file: 'js/app.js',
    name: 'Локализация папок: категории снова берут русскую метку модели',
    search: "          name: folderDisplayName('folders.cat.' + key, group.name ||\n" +
      "            (hasFn(folders, 'categoryLabel') ? folders.categoryLabel(key) : key)),",
    replace: "          name: group.name ||\n" +
      "            (hasFn(folders, 'categoryLabel') ? folders.categoryLabel(key) : key),"
  }
];

function copyTree(source, target) {
  fs.mkdirSync(target, { recursive: true });
  var names = fs.readdirSync(source);
  var i;
  for (i = 0; i < names.length; i++) {
    var from = path.join(source, names[i]);
    var to = path.join(target, names[i]);
    var stat = fs.statSync(from);
    if (stat.isDirectory()) {
      copyTree(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  }
}

function makeSandbox() {
  var dir = path.join(os.tmpdir(), 'orbit-app-integration-' + process.pid + '-' + Date.now());
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'index.html'), path.join(dir, 'index.html'));
  copyTree(path.join(ROOT, 'js'), path.join(dir, 'js'));
  copyTree(path.join(ROOT, 'css'), path.join(dir, 'css'));
  return dir;
}

function selfTest() {
  var sandbox = null;
  try {
    sandbox = makeSandbox();
  } catch (err) {
    console.log('SELF-TEST FAIL: не удалось создать песочницу: ' + err.message);
    process.exit(1);
  }
  console.log('SELF-TEST песочница: ' + sandbox);

  function cleanup() {
    try { fs.rmSync(sandbox, { recursive: true, force: true }); } catch (err) { skip(err); }
  }

  runSuite({ root: sandbox, quiet: true }).then(function (baseline) {
    console.log('SELF-TEST baseline: ' + baseline.passed + ' passed, ' +
      baseline.failed + ' failed, ' + baseline.checks + ' checks');
    if (baseline.failed !== 0) {
      console.log('SELF-TEST FAIL: baseline не зелёный: ' +
        baseline.failures.slice(0, 6).join('; '));
      cleanup();
      process.exit(1);
    }

    var index = 0;
    var caught = 0;
    var broken = 0;

    function next() {
      if (index >= MUTATIONS.length) { return Promise.resolve(); }
      var mutation = MUTATIONS[index];
      index++;
      var file = path.join(sandbox, mutation.file);
      var original;
      try {
        original = fs.readFileSync(file, 'utf8');
      } catch (err) {
        broken++;
        console.log('SABOTAGE FAIL: ' + mutation.name + ' (нет файла ' + mutation.file + ')');
        return next();
      }
      var occurrences = original.split(mutation.search).length - 1;
      if (occurrences !== 1) {
        broken++;
        console.log('SABOTAGE FAIL: ' + mutation.name +
          ' (цель мутации встречается ' + occurrences + ' раз)');
        return next();
      }
      fs.writeFileSync(file, original.replace(mutation.search, mutation.replace), 'utf8');

      function restore() {
        try { fs.writeFileSync(file, original, 'utf8'); } catch (err) { skip(err); }
      }

      return runSuite({ root: sandbox, quiet: true }).then(function (result) {
        var failed = result.failed > 0;
        if (failed) { caught++; } else { broken++; }
        console.log('SABOTAGE ' + (failed ? 'PASS' : 'FAIL') + ': ' + mutation.name +
          ' (' + result.failed + ' FAIL)');
        if (failed) {
          console.log('    e.g. ' + result.failures.slice(0, 3).join('; '));
        }
        restore();
        return next();
      }, function (error) {
        broken++;
        console.log('SABOTAGE FAIL: ' + mutation.name +
          ' (мутация сломала загрузку/прогон: ' + error.message + ')');
        restore();
        return next();
      });
    }

    return next().then(function () {
      cleanup();
      console.log('');
      console.log('MUTATIONS: ' + MUTATIONS.length + ', passed: ' + caught +
        ', failed: ' + broken);
      console.log('RESULT: ' + (broken === 0 && caught === MUTATIONS.length ? 'PASS' : 'FAIL'));
      process.exit(broken === 0 && caught === MUTATIONS.length ? 0 : 1);
    });
  }).catch(function (err) {
    console.log('SELF-TEST FAIL: ' + (err && err.stack ? err.stack : err));
    cleanup();
    process.exit(1);
  });
}

/* ------------------------------------------------------------
   запуск
   ------------------------------------------------------------ */

if (SELF_TEST) {
  selfTest();
} else {
  runSuite({}).then(function (suite) {
    console.log('');
    console.log('passed: ' + suite.passed + ', failed: ' + suite.failed +
      ', checks: ' + suite.checks);
    console.log('RESULT: ' + (suite.failed === 0 ? 'PASS' : 'FAIL'));
    process.exit(suite.failed === 0 ? 0 : 1);
  }, function (error) {
    console.log('FAIL: ' + (error && error.stack ? error.stack : error));
    process.exit(1);
  });
}
