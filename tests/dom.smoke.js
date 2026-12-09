/* ============================================================
   Potato IPTV — DOM smoke test (node + jsdom, без зависимостей в проекте)

   Проверяет, что ядро действительно работает, а не «написано»:
   загрузка всех скриптов, карусель из конфига, заставка и её guard,
   экраны, зоны фокуса, переходы пультом, меню качества, тумблер
   анимаций, mute, карточка «Сигнал потерян», очередь резервов
   (alt -> mp4 -> стоп), автоскрытие UI, EPG/гид/поиск/избранное/
   напоминания и архивный баннер.

   Запуск:
       npm install jsdom          # один раз, ВНЕ каталога проекта
       node tests/dom.smoke.js [путь-к-jsdom]

   Саботаж (in-memory копия приложения в OS temp, репозиторий не
   трогается): каждый мутант обязан уронить хотя бы одну проверку.
       node tests/dom.smoke.js [путь-к-jsdom] --self-test

   jsdom берётся из NODE_PATH или из аргумента. В .ipk тесты не попадают
   (см. EXCLUDE_DIRS в tools/build_ipk.py).
   ============================================================ */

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

/* глотаем ожидаемые ошибки кандидатов, не теряя диагностику */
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
    try { return require(candidates[i]); } catch (err) { skip(err); /* следующий */ }
  }
  console.error('jsdom не найден. Поставьте его вне проекта:');
  console.error('  mkdir %TEMP%\\orbit-domtest && cd %TEMP%\\orbit-domtest && npm install jsdom');
  console.error('  node tests/dom.smoke.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
}

var JSDOM = loadJsdom().JSDOM;

/* ------------------------------------------------------------
   ожидание условий без фиксированных «магических» пауз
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
  check(suite, name + ' == ' + JSON.stringify(expected), actual === expected,
    'got ' + JSON.stringify(actual));
}

/* ------------------------------------------------------------
   одна песочница jsdom на прогон
   ------------------------------------------------------------ */

function closeDom(dom) {
  if (!dom) { return; }
  /* окно могло подменить close (см. beforeParse: exitApp не должен
     закрывать песочницу) — настоящий close лежит в __closeDom */
  try {
    if (typeof dom.window.__closeDom === 'function') { dom.window.__closeDom(); }
    else { dom.window.close(); }
  } catch (err) { skip(err); }
}

function waitForWindow(win) {
  return waitUntil(function () {
    return win.document.readyState === 'complete' &&
      win.OrbitApp &&
      typeof win.OrbitApp.channels === 'function' &&
      win.OrbitApp.channels().length > 0;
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
        /* jsdom не умеет играть медиа — ставим управляемые заглушки,
           чтобы проверить нашу логику, а не декодер */
        window.HTMLMediaElement.prototype.play = function () { this.__played = true; };
        window.HTMLMediaElement.prototype.pause = function () { this.__paused = true; };
        window.HTMLMediaElement.prototype.load = function () {};

        /* exitApp() зовёт window.close(): в песочнице это закрыло бы окно
           jsdom и уронило весь прогон (InvalidStateError). Считаем вызовы,
           а настоящий close оставляем для closeDom(). */
        var realClose = window.close.bind(window);
        window.__appCloseCalls = 0;
        window.close = function () { window.__appCloseCalls++; };
        window.__closeDom = function () { realClose(); };

        /* MSE-канал (НТВ) не должен тянуть настоящий hls.js в jsdom:
           подменяем конструктор и MediaSource, а вызовы пишем в журнал.
           window.Hls задан заранее — ленивый загрузчик vendor-скрипта
           тогда вообще не трогает сеть/файлы. */
        window.__hlsCalls = { created: [], destroyed: 0 };
        function FakeHls(config) {
          this.config = config;
          this.handlers = {};
          this.url = '';
          this.dead = false;
          window.__hlsCalls.created.push(this);
        }
        FakeHls.Events = { ERROR: 'hlsError', MANIFEST_PARSED: 'hlsManifestParsed' };
        FakeHls.prototype.on = function (name, fn) {
          if (!this.handlers[name]) { this.handlers[name] = []; }
          this.handlers[name].push(fn);
        };
        FakeHls.prototype.attachMedia = function (video) { this.video = video; };
        FakeHls.prototype.loadSource = function (url) { this.url = url; };
        FakeHls.prototype.recoverMediaError = function () {};
        FakeHls.prototype.destroy = function () {
          this.dead = true;
          window.__hlsCalls.destroyed++;
        };
        window.Hls = FakeHls;
        window.MediaSource = {
          isTypeSupported: function () { return true; }
        };

        /* у file:// источника localStorage в jsdom непрозрачный (SecurityError),
           поэтому подсовываем эквивалент в памяти — проверяем НАШ код записи */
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
   сами проверки
   ------------------------------------------------------------ */

function runChecks(win, suite) {
  var doc = win.document;
  var APP = win.OrbitApp;
  var steps = [];
  var splashSeenAt = 0;
  var idxDemo1 = -1;
  var idxDemo2 = -1;
  var idxDemo3 = -1;
  var demo1 = null;
  var demo2 = null;

  function step(fn) { steps.push(fn); }
  function ok(name, condition, extra) { check(suite, name, condition, extra); }
  function equal(name, actual, expected) { eq(suite, name, actual, expected); }
  function $(id) { return doc.getElementById(id); }
  function hasClass(el, cls) { return !!(el && el.classList && el.classList.contains(cls)); }
  function pad2(n) {
    var value = parseInt(n, 10);
    if (isNaN(value)) { return '00'; }
    return (value < 10 ? '0' : '') + value;
  }

  function key(code) {
    var event = new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: code });
    Object.defineProperty(event, 'which', { value: code });
    doc.dispatchEvent(event);
  }

  function keyOn(target, code) {
    var event = new win.KeyboardEvent('keydown', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'keyCode', { value: code });
    Object.defineProperty(event, 'which', { value: code });
    target.dispatchEvent(event);
    return event;
  }

  function focusedText() {
    var el = doc.querySelector('.is-focused');
    if (!el) { return null; }
    if (el.getAttribute('data-quality')) { return 'q:' + el.getAttribute('data-quality'); }
    if (el.getAttribute('data-setting')) { return 's:' + el.getAttribute('data-setting'); }
    if (el.getAttribute('data-folder')) { return 'f:' + el.getAttribute('data-folder'); }
    if (el.getAttribute('data-ch')) { return 'c:' + el.getAttribute('data-ch'); }
    return el.id || el.className;
  }

  function channelList() { return APP.channels(); }

  function findChannel(id) {
    var list = channelList();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === id) { return list[i]; }
    }
    return null;
  }

  function indexOfChannel(id) {
    var list = channelList();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === id) { return i; }
    }
    return -1;
  }

  /* Категория канала по той же модели, что и панель. Если js/folders.js
     не загружен, довольствуемся полем самого канала. */
  function assignedCategory(ch) {
    if (win.OrbitFolders && typeof win.OrbitFolders.assignCategory === 'function') {
      return win.OrbitFolders.assignCategory(ch);
    }
    return String((ch && (ch.category || ch.group)) || '');
  }

  function countCategory(key) {
    var list = channelList();
    var total = 0;
    var i;
    for (i = 0; i < list.length; i++) {
      if (assignedCategory(list[i]) === key) { total++; }
    }
    return total;
  }

  function tileSum() {
    var counts = doc.querySelectorAll('#rail .card-folder-count');
    var total = 0;
    var i;
    for (i = 0; i < counts.length; i++) {
      total += parseInt(counts[i].textContent, 10) || 0;
    }
    return total;
  }

  /* Сколько каналов представляет текущий ряд: карточки каналов — штуками,
     слой папок — суммой счётчиков категорий (категории делят ростер). */
  function railTotal() {
    if (doc.querySelectorAll('#rail .card.is-folder').length) { return tileSum(); }
    return railCards().length;
  }

  /* заглушка не даёт тесту упасть, если мутация убрала канал:
     проверки просто станут красными */
  function channelOrStub(id) {
    var found = findChannel(id);
    if (found) { return found; }
    return { id: id, num: 0, name: '', logo: '', streams: {}, alt: [], mp4: '', epg: null, epgId: '' };
  }

  function railCards() { return doc.querySelectorAll('#rail .card'); }

  function cardFor(globalIndex) {
    var cards = railCards();
    var i;
    for (i = 0; i < cards.length; i++) {
      if (cards[i].getAttribute('data-ch') === String(globalIndex)) { return cards[i]; }
    }
    return null;
  }

  function domOrderOfCard(el) {
    var cards = railCards();
    var i;
    for (i = 0; i < cards.length; i++) {
      if (cards[i] === el) { return i; }
    }
    return -1;
  }

  function rawHasId(id) {
    var raw = win.ORBIT_CHANNELS || [];
    var i;
    for (i = 0; i < raw.length; i++) {
      if (raw[i] && raw[i].id === id) { return true; }
    }
    return false;
  }

  function countNtvReferences() {
    var list = channelList();
    var total = 0;
    var i, k;
    for (i = 0; i < list.length; i++) {
      /* считаем только базовый конфиг: импорт несёт свои адреса */
      if (!rawHasId(list[i].id)) { continue; }
      for (k in list[i].streams) {
        if (Object.prototype.hasOwnProperty.call(list[i].streams, k) &&
            String(list[i].streams[k]).indexOf('ntv.ru') >= 0) {
          total++;
        }
      }
      if (String(list[i].mp4).indexOf('ntv.ru') >= 0) { total++; }
      if (list[i].alt) {
        for (k = 0; k < list[i].alt.length; k++) {
          if (String(list[i].alt[k]).indexOf('ntv.ru') >= 0) { total++; }
        }
      }
    }
    return total;
  }

  function fireVideoError(video) {
    var event = doc.createEvent('Event');
    event.initEvent('error', false, false);
    video.dispatchEvent(event);
  }

  function focusedGuideCell() {
    return doc.querySelector('#guide-root .guide-cell.is-focused');
  }

  function cellMark(el) {
    if (!el) { return ''; }
    return 'r' + el.getAttribute('data-row') + 'c' + el.getAttribute('data-col') +
      '@' + el.getAttribute('data-channel');
  }

  /* --- 1. модули загрузились --- */
  step(function () {
    ok('js/icons.js загружен', typeof win.OrbitIcons === 'object' && !!win.OrbitIcons.home);
    ok('js/playlist.js загружен', typeof win.OrbitPlaylist === 'object');
    ok('js/epg.js загружен', typeof win.OrbitEpg === 'object');
    ok('js/catchup.js загружен', typeof win.OrbitCatchup === 'object');
    ok('js/epglive.js загружен', typeof win.OrbitEpgLive === 'object');
    ok('js/xtream.js загружен', typeof win.OrbitXtream === 'object');
    ok('js/search.js загружен', typeof win.OrbitSearch === 'object');
    ok('js/favorites.js загружен', typeof win.OrbitFavorites === 'object');
    ok('js/reminders.js загружен', typeof win.OrbitReminders === 'object');
    ok('js/guide.js загружен', typeof win.OrbitGuide === 'object');
    ok('js/channels.js загружен',
      Object.prototype.toString.call(win.ORBIT_CHANNELS) === '[object Array]');
    ok('js/luna.js загружен', typeof win.OrbitLuna === 'object');
    ok('js/remote.js загружен', typeof win.OrbitRemote === 'object');
    ok('js/app.js загружен', typeof APP === 'object');
    ok('в браузере luna недоступна', win.OrbitLuna.available === false);
  });

  /* --- 2. состав каналов: ищем по id, никаких индексов и НТВ --- */
  step(function () {
    var raw = win.ORBIT_CHANNELS || [];
    var list = channelList();
    var expected = ['demo1', 'demo2', 'demo3', 'ntv',
      'dw-en', 'france24-en', 'aljazeera-en', 'bloomberg', 'cgtn-en',
      'cnbc-uk', 'nhk-world', 'redbull-tv', 'rt-doc', 'rt-de', 'euronews-en',
      'love-nature-4k', 'test1', 'test2', 'test3'];
    var i;

    /* интеграция: панель строится по конфигу + импорту (channels.extra.js);
       дублей по id/имени в объединении нет */
    var extra = win.ORBIT_CHANNELS_EXTRA || [];
    equal('каналов в конфиге', raw.length + extra.length, list.length);
    equal('каналов в конфиге ровно 19', raw.length, 19);
    ok('в конфиге есть каналы', list.length > 0, String(list.length));
    for (i = 0; i < expected.length; i++) {
      ok('канал ' + expected[i] + ' есть', !!findChannel(expected[i]));
    }
    ok('НТВ включён в конфиг', !!findChannel('ntv') && rawHasId('ntv'));
    equal('НТВ: четыре потока с ntv.ru', countNtvReferences(), 4);
    equal('карточек в карусели', railCards().length, list.length);

    var textOk = true;
    var cleanFallbackOk = true;
    var logoOk = true;
    var ntvTextOk = false;
    var badCard = '';
    var card, txt, img;
    for (i = 0; i < list.length; i++) {
      card = cardFor(i);
      if (!card) { badCard = list[i].id; textOk = false; continue; }
      txt = card.querySelector('.card-txt');
      img = card.querySelector('img.card-logo');
      if (list[i].logo === '') {
        if (!txt || txt.textContent !== list[i].name) {
          textOk = false;
          badCard = list[i].id + ':' + (txt ? txt.textContent : 'нет .card-txt');
        }
        if (img) { cleanFallbackOk = false; }
      } else {
        /* НТВ — единственный канал с логотипом: карточка обязана нести
           img с точным data-logo (src грузится лениво, окном фокуса). */
        if (!img || img.getAttribute('data-logo') !== list[i].logo) {
          logoOk = false;
          badCard = list[i].id + ': нет img[data-logo]';
        }
        if (txt && txt.textContent === list[i].name) { ntvTextOk = true; }
      }
    }
    ok('карточки без логотипа показывают название', textOk, badCard);
    ok('у карточек без логотипа нет пустого img', cleanFallbackOk);
    ok('логотип есть только у НТВ и с точным путём', logoOk, badCard);
    ok('у карточки НТВ есть текстовая подпись', ntvTextOk);
    ok('карточка НТВ построена',
      !!doc.querySelector('#rail') &&
      doc.querySelector('#rail').textContent.indexOf('НТВ') >= 0);

    var numbers = { demo1: 1, demo2: 2, demo3: 3, ntv: 4,
      'dw-en': 5, 'france24-en': 6, 'aljazeera-en': 7, bloomberg: 8, 'cgtn-en': 9,
      'cnbc-uk': 10, 'nhk-world': 11, 'redbull-tv': 12, 'rt-doc': 13, 'rt-de': 14,
      'euronews-en': 15, 'love-nature-4k': 16, test1: 91, test2: 92, test3: 93 };
    var id;
    for (id in numbers) {
      if (Object.prototype.hasOwnProperty.call(numbers, id) && findChannel(id)) {
        equal('номер канала ' + id, findChannel(id).num, numbers[id]);
      }
    }

    /* конфиг потоков: демо — media-плейлисты, тесты — master/media/live */
    demo1 = channelOrStub('demo1');
    demo2 = channelOrStub('demo2');
    idxDemo1 = indexOfChannel('demo1');
    idxDemo2 = indexOfChannel('demo2');
    idxDemo3 = indexOfChannel('demo3');

    var demo1Stream = String(demo1.streams['720'] || '');
    ok('demo1: поток 720 задан', demo1Stream.length > 0);
    ok('demo1: основной — media-плейлист, а не master',
      demo1Stream.indexOf('/url_0/') >= 0 && demo1Stream.indexOf('/x36xhzz.m3u8') < 0,
      demo1Stream);
    ok('demo1: поток по https', demo1Stream.indexOf('https://') === 0, demo1Stream);

    var test1 = channelOrStub('test1');
    var test2 = channelOrStub('test2');
    var test3 = channelOrStub('test3');
    var test1Url = String(test1.streams['1080'] || '');
    var test2Url = String(test2.streams['720'] || '');
    var test3Url = String(test3.streams['720'] || '');
    ok('test1: master-плейлист с ошибкой 3',
      test1Url.indexOf('/x36xhzz.m3u8') >= 0 && test1Url.indexOf('/url_0/') < 0, test1Url);
    ok('test2: media-плейлист (играет)',
      test2Url.indexOf('/url_0/') >= 0, test2Url);
    ok('test3: живой HLS с чужого CDN',
      test3Url.indexOf('demo.unified-streaming.com') >= 0, test3Url);

    /* Одиннадцать нативных каналов, проверенных на эмуляторе 2026-12-07:
       имя, группа, честный ключ качества и точный адрес закреплены,
       engine быть не должно. */
    var verifiedNative = [
      { id: 'dw-en', name: 'DW English', group: 'Новости', quality: '720',
        url: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/stream04/streamPlaylist.m3u8' },
      { id: 'france24-en', name: 'France 24', group: 'Новости', quality: '720',
        url: 'https://live.france24.com/hls/live/2037218/F24_EN_HI_HLS/master_5000.m3u8' },
      { id: 'aljazeera-en', name: 'Al Jazeera English', group: 'Новости', quality: '720',
        url: 'https://amg00222-amg00222c4-amgplt0002.playout.now3.amagi.tv/aljazeera-noscte/playlist720P.m3u8' },
      { id: 'bloomberg', name: 'Bloomberg TV', group: 'Новости', quality: '720',
        url: 'https://liveproduseast.global.ssl.fastly.net/us/Channel-USTV-AWS-virginia-2/Source-USTV-10000-1-slxdlg-BP-HD-4-86X4McEAF4SL_live.m3u8' },
      { id: 'cgtn-en', name: 'CGTN English', group: 'Новости', quality: '1080',
        url: 'https://english-livebkali.cgtn.com/live/encgtn_0.m3u8' },
      { id: 'cnbc-uk', name: 'CNBC UK', group: 'Новости', quality: '720',
        url: 'https://amg01079-nbcuuk-amg01079c2-samsung-gb-1258.playouts.now.amagi.tv/playlist720_p.m3u8' },
      { id: 'nhk-world', name: 'NHK World-Japan', group: 'Новости', quality: '720',
        url: 'https://nhk.lls.pbs.org/index_720p.m3u8' },
      { id: 'redbull-tv', name: 'Red Bull TV', group: 'Спорт', quality: '1080',
        url: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master_6660.m3u8' },
      { id: 'rt-doc', name: 'RT Documentary', group: 'Документальные', quality: '540',
        url: 'https://rt-rtd.rttv.com/live/rtdoc/playlist_1600Kb.m3u8' },
      { id: 'rt-de', name: 'RT DE', group: 'Новости', quality: '720',
        url: 'https://rt-ger.rttv.com/live/rtdeutsch/playlist_2500Kb.m3u8' },
      { id: 'euronews-en', name: 'Euronews English', group: 'Новости', quality: '720',
        url: 'https://a-cdn.klowdtv.com/live3/euronews_720p/chunks.m3u8' }
    ];
    var vn, vch;
    for (i = 0; i < verifiedNative.length; i++) {
      vn = verifiedNative[i];
      vch = channelOrStub(vn.id);
      equal('канал ' + vn.id + ': имя', vch.name, vn.name);
      equal('канал ' + vn.id + ': группа', vch.group, vn.group);
      equal('канал ' + vn.id + ': поток ' + vn.quality,
        (vch.streams || {})[vn.quality], vn.url);
      ok('канал ' + vn.id + ': нативный путь (без engine)', !vch.engine);
    }

    /* НТВ: единственный MSE-канал; потоки — готовые media-плейлисты */
    var ntv = channelOrStub('ntv');
    var ntvStreams = ntv.streams || {};
    equal('НТВ: номер 4', ntv.num, 4);
    equal('НТВ: движок mse', ntv.engine, 'mse');
    equal('НТВ: логотип', ntv.logo, 'assets/logos/ntv.png');
    equal('НТВ: группа', ntv.group, 'Федеральные');
    equal('НТВ: 1080p — tracks-v1a1', ntvStreams['1080'],
      'https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8');
    equal('НТВ: 720p — tracks-v2a1', ntvStreams['720'],
      'https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8');
    equal('НТВ: 576p — tracks-v3a1', ntvStreams['576'],
      'https://cdn.ntv.ru/ntv0_hd/tracks-v3a1/mono.m3u8');
    equal('НТВ: 480p — tracks-v4a1', ntvStreams['480'],
      'https://cdn.ntv.ru/ntv0_hd/tracks-v4a1/mono.m3u8');
    var ntvMaster = false;
    var nk;
    for (nk in ntvStreams) {
      if (Object.prototype.hasOwnProperty.call(ntvStreams, nk) &&
          /index\.m3u8|master/i.test(String(ntvStreams[nk]))) {
        ntvMaster = true;
      }
    }
    ok('НТВ: только media-плейлисты, без master/index', !ntvMaster);

    /* Love Nature 4K: единственный 2160p HEVC, только нативный путь.
       Прямой media-плейлист (мастер с EXT-X-MEDIA не отдаём плееру). */
    var love = channelOrStub('love-nature-4k');
    var loveStreams = love.streams || {};
    var loveVariant = (love.variants || {})['2160'] || {};
    equal('Love Nature: номер 16', love.num, 16);
    equal('Love Nature: кодек hevc', love.codec, 'hevc');
    equal('Love Nature: звук aac', love.audio, 'aac');
    equal('Love Nature: вариант 2160 — hevc', loveVariant.codec, 'hevc');
    equal('Love Nature: полоса варианта 2160', loveVariant.vbr, 11282);
    equal('Love Nature: единственный поток — 2160', String(loveStreams['2160'] || ''),
      'https://pb-ehs1glsha1juy.akamaized.net/Love_Nature_4Kp2160.m3u8');
    ok('Love Nature: нет потоков 1080/720',
      !loveStreams['1080'] && !loveStreams['720'] && !loveStreams['480']);
    ok('Love Nature: metaUrl — мастер-плейлист',
      String(love.metaUrl || '').indexOf('Love_Nature_4K.m3u8') > 0, String(love.metaUrl || ''));
    var loveAlt = (love.alt || [])[0] || '';
    ok('Love Nature: резерв — 1080p-вариант того же мастера',
      loveAlt.indexOf('Love_Nature_4Kp1080_1.m3u8') > 0, loveAlt);

    var httpsOnly = true;
    var urlSample = '';
    var j, k2;
    var all = channelList();
    var urls;
    for (j = 0; j < all.length; j++) {
      /* https-гарантия относится к базовому конфигу; импортированные
         каналы могут отдавать http и это их собственное свойство */
      if (!rawHasId(all[j].id)) { continue; }
      urls = [];
      for (k2 in all[j].streams) {
        if (Object.prototype.hasOwnProperty.call(all[j].streams, k2)) {
          urls.push(all[j].streams[k2]);
        }
      }
      if (all[j].alt) { urls = urls.concat(all[j].alt); }
      if (all[j].mp4) { urls.push(all[j].mp4); }
      for (k2 = 0; k2 < urls.length; k2++) {
        if (urls[k2] && String(urls[k2]).indexOf('https://') !== 0) {
          httpsOnly = false;
          urlSample = String(urls[k2]);
        }
      }
    }
    ok('все адреса потоков идут по https', httpsOnly, urlSample);

    /* очередь резервов проходит ВСЕ alt по порядку, затем mp4, затем стоп */
    var fb = APP.fallbackFor;
    var first = fb(demo1, 1);
    ok('demo1: первый резерв — mp4 (alt пуст)',
      !!first && first.url === demo1.mp4 && !!demo1.mp4, first ? first.url : 'null');
    ok('demo1: после mp4 очередь кончилась', fb(demo1, 2) === null,
      String(fb(demo1, 2)));
    var synth = { alt: ['a', 'b'], mp4: 'https://example.com/f.mp4' };
    equal('синтетика: alt[0]', fb(synth, 1) ? fb(synth, 1).url : null, 'a');
    equal('синтетика: alt[1]', fb(synth, 2) ? fb(synth, 2).url : null, 'b');
    equal('синтетика: mp4 после всех alt',
      fb(synth, 3) ? fb(synth, 3).url : null, 'https://example.com/f.mp4');
    ok('синтетика: очередь кончилась', fb(synth, 4) === null);
    ok('после alt без mp4 — стоп', fb({ alt: ['a'], mp4: '' }, 2) === null);
  });

  /* --- 3. заставка TV-0: показ, автопереход, guard действий --- */
  step(function () {
    ok('стартует с заставки', hasClass($('screen-splash'), 'is-active'));
    ok('на заставке есть маскот', !!doc.querySelector('#splash-mascot-img'));
    var word = doc.querySelector('.splash-word');
    equal('на заставке надпись POTATO IPTV', word ? word.textContent : null, 'POTATO IPTV');
    splashSeenAt = Date.now();
  });

  step(function () {
    return waitUntil(function () {
      return APP.state.screen === 'home' && hasClass($('screen-home'), 'is-active');
    }, 5000, 25).then(function (advanced) {
      var elapsed = Date.now() - splashSeenAt;
      ok('заставка сама уходит на главный экран без клавиши', advanced, 'elapsed=' + elapsed);
      ok('автопереход занимает около 1900 мс',
        advanced && elapsed >= 800 && elapsed <= 4500, 'elapsed=' + elapsed);
      ok('заставка скрыта', !hasClass($('screen-splash'), 'is-active'));
    });
  });

  step(function () {
    var searchBefore = APP.state.searchOpen;
    APP.state.screen = 'splash';
    key(403);   /* RED */
    ok('на заставке RED не открывает поиск', APP.state.searchOpen === searchBefore,
      'searchOpen=' + APP.state.searchOpen);
    ok('RED на заставке только пропускает её', APP.state.screen === 'home',
      APP.state.screen);

    APP.state.screen = 'splash';
    key(457);   /* INFO */
    ok('на заставке INFO не открывает гид', APP.state.guideOpen === false,
      'guideOpen=' + APP.state.guideOpen);
    ok('INFO на заставке только пропускает её', APP.state.screen === 'home',
      APP.state.screen);

    APP.state.screen = 'splash';
    var pausedBefore = APP.state.paused;
    var playingBefore = APP.state.playing;
    key(32);    /* SPACE -> togglePlay */
    ok('на заставке SPACE не ставит паузу', APP.state.paused === pausedBefore,
      'paused=' + APP.state.paused);
    ok('на заставке SPACE не трогает playing', APP.state.playing === playingBefore,
      'playing=' + APP.state.playing);
    ok('SPACE на заставке только пропускает её', APP.state.screen === 'home',
      APP.state.screen);

    APP.state.screen = 'splash';
    var channelBefore = APP.state.channel;
    key(33);    /* CH+ */
    ok('на заставке CH+ не переключает канал', APP.state.channel === channelBefore,
      'channel=' + APP.state.channel);
    ok('CH+ на заставке только пропускает её', APP.state.screen === 'home',
      APP.state.screen);

    if (APP.state.searchOpen) { APP.closeSearch(); }
    if (APP.state.guideOpen) { APP.closeGuide(); }
    APP.goPlayer();
  });

  /* --- 4. зоны фокуса и масштаб сцены --- */
  step(function () {
    APP.goPlayer();
    equal('фокус по умолчанию в нижней панели', focusedText(), 'ctl-play');
    ok('иконка паузы отрисована', !!doc.querySelector('#ctl-play svg'));
    ok('иконка дома отрисована', !!doc.querySelector('#ctl-home svg'));
    ok('иконка плейлиста отрисована', !!doc.querySelector('#ctl-list svg'));
    ok('спиннер существует', !!doc.querySelector('#spinner svg'));

    var stage = $('stage');
    ok('сцена 1920x1080 задана', !!stage);
    var scale = Math.min(win.innerWidth / 1920, win.innerHeight / 1080);
    if (Math.abs(scale - 1) < 0.002) {
      equal('сцена 1:1 без transform', stage.style.transform, '');
    } else {
      ok('сцена масштабируется под окно',
        String(stage.style.transform).indexOf('scale(') === 0, stage.style.transform);
      ok('сцена центрируется отступом',
        /px$/.test(String(stage.style.left) || ''), stage.style.left);
    }
  });

  /* --- 5. TV-1: панель каналов, папки-категории и карусель --- */
  step(function () {
    APP.goPlayer();
    key(40);   /* DOWN */
    ok('DOWN открывает панель каналов', hasClass($('screen-panel'), 'is-active'));

    /* По умолчанию панель — слой папок: одна плитка на непустую
       категорию, карточек каналов на этом слое нет. */
    var tiles = doc.querySelectorAll('#rail .card.is-folder');
    ok('панель открывается слоем папок', tiles.length > 0, 'tiles=' + tiles.length);
    equal('на слое папок нет карточек каналов',
      doc.querySelectorAll('#rail .card[data-ch]').length, 0);
    equal('все карточки ряда — плитки папок', railCards().length, tiles.length);
    equal('зона каналов собрана из плиток папок',
      APP.zones().channels, tiles.length);

    var tilesOk = true;
    var tileInfo = '';
    var tileByFolder = {};
    var t, tile, folderId, catKey, labelEl, countEl, tileCount;
    for (t = 0; t < tiles.length; t++) {
      tile = tiles[t];
      folderId = tile.getAttribute('data-folder') || '';
      catKey = folderId.slice(4);
      if (folderId.slice(0, 4) !== 'cat:' || !catKey) {
        tilesOk = false;
        tileInfo += ' id[' + t + ']=' + folderId;
        continue;
      }
      tileByFolder[folderId] = tile;
      labelEl = tile.querySelector('.card-txt');
      countEl = tile.querySelector('.card-folder-count');
      tileCount = countEl ? parseInt(countEl.textContent, 10) : NaN;
      if (!labelEl || !labelEl.textContent) {
        tilesOk = false;
        tileInfo += ' no-label[' + catKey + ']';
      } else if (win.OrbitFolders &&
          typeof win.OrbitFolders.categoryLabel === 'function' &&
          labelEl.textContent !== win.OrbitFolders.categoryLabel(catKey)) {
        tilesOk = false;
        tileInfo += ' label[' + catKey + ']=' + labelEl.textContent;
      }
      if (tileCount !== countCategory(catKey) || !(tileCount > 0)) {
        tilesOk = false;
        tileInfo += ' count[' + catKey + ']=' + tileCount + '/' + countCategory(catKey);
      }
    }
    ok('плитки: cat:-id, имя категории и живой счётчик', tilesOk, tileInfo);
    var focusedTile = doc.querySelector('#rail .card.is-focused');
    ok('фокус стоит на плитке папки',
      !!focusedTile && !!focusedTile.getAttribute('data-folder'));
    equal('сумма счётчиков = весь ростер', tileSum(), channelList().length);

    /* Категория демо-каналов (группа «Тест»): доводим фокус стрелками до
       её плитки и раскрываем OK — так проверяется и навигация по слою. */
    var demoCat = assignedCategory(channelOrStub('demo1'));
    var targetTile = tileByFolder['cat:' + demoCat];
    ok('плитка категории демо-каналов есть', !!targetTile, 'cat:' + demoCat);
    if (!targetTile) { targetTile = tiles[0]; }
    var guard = 0;
    while (doc.querySelector('#rail .card.is-focused') !== targetTile && guard < 12) {
      key(39);
      guard++;
    }
    ok('стрелки доводят фокус до нужной плитки',
      doc.querySelector('#rail .card.is-focused') === targetTile, focusedText());

    key(13);   /* OK на плитке папки */
    ok('OK на папке остаётся в панели', hasClass($('screen-panel'), 'is-active'));
    equal('OK на папке убирает слой папок',
      doc.querySelectorAll('#rail .card.is-folder').length, 0);
    var cards = railCards();
    ok('в категории есть карточки каналов', cards.length > 0, 'cards=' + cards.length);
    var filterOk = true;
    var at, ch, ci;
    for (ci = 0; ci < cards.length; ci++) {
      at = parseInt(cards[ci].getAttribute('data-ch'), 10);
      ch = channelList()[at];
      if (!ch || assignedCategory(ch) !== demoCat) { filterOk = false; }
    }
    ok('ряд категории — только каналы этой категории', filterOk, 'cat=' + demoCat);
    equal('карточек ровно столько, сколько каналов категории',
      cards.length, countCategory(demoCat));
    ok('фильтр панели — id категории',
      String(APP.state.folderFilter).slice(0, 4) === 'cat:',
      APP.state.folderFilter);

    var rail = $('rail');
    var match = /translate3d\((-?\d+)px/.exec(rail.style.transform || '');
    var cardCount = cards.length;
    var totalW = cardCount * 300 + (cardCount - 1) * 56;
    var railFits = totalW <= 1920 - 88 * 2;
    /* панель сгруппирована по категориям (js/folders.js): позиция фокуса —
       DOM-позиция карточки текущего канала, а не глобальный индекс */
    var focusPos = domOrderOfCard(cardFor(idxDemo1));
    var railExpected = railFits ? Math.round((1920 - totalW) / 2) : 88;
    if (!railFits) {
      railExpected = Math.round(960 - (focusPos * 356 + 150));
      var minX = 1920 - 88 - totalW;
      if (railExpected < minX) { railExpected = minX; }
      if (railExpected > 88) { railExpected = 88; }
    }
    equal('ряд карточек стоит по правилу карусели',
      match ? parseInt(match[1], 10) : null, railExpected);

    var demo1Card = cardFor(idxDemo1);
    var demo2Card = cardFor(idxDemo2);
    var size1 = demo1Card && demo1Card.querySelector('.card-txt') ?
      parseFloat(demo1Card.querySelector('.card-txt').style.fontSize) : NaN;
    var size2 = demo2Card && demo2Card.querySelector('.card-txt') ?
      parseFloat(demo2Card.querySelector('.card-txt').style.fontSize) : NaN;
    ok('длинное имя уменьшает кегль', size1 > size2,
      (demo1 ? demo1.name : '?') + '=' + size1 + ' / ' +
      (demo2 ? demo2.name : '?') + '=' + size2);

    equal('фокус на текущем канале', focusedText(), 'c:' + idxDemo1);
    var focusedCard = doc.querySelector('#rail .card.is-focused');
    ok('кольцо фокуса = класс на карточке',
      !!focusedCard && focusedCard.getAttribute('data-ch') === String(idxDemo1));

    key(39);   /* RIGHT */
    equal('RIGHT двигает карусель', focusedText(), 'c:' + idxDemo2);
    key(37);   /* LEFT */
    equal('LEFT двигает карусель назад', focusedText(), 'c:' + idxDemo1);
    key(39);
    key(13);   /* OK на второй карточке */
    ok('OK возвращает в плеер', hasClass($('screen-player'), 'is-active'));
    equal('канал переключился по data-ch', APP.state.channel, idxDemo2);
    equal('баннер показал номер', $('banner-num').textContent, pad2(demo2.num));
    equal('баннер показал название', $('banner-name').textContent, demo2.name);
    ok('баннер виден', hasClass($('banner'), 'is-on'));

    /* Фильтр категории пережил возврат в плеер: DOWN снова открывает её,
       BACK возвращает на слой папок, второй BACK — в плеер. */
    key(40);
    ok('DOWN снова открывает панель', hasClass($('screen-panel'), 'is-active'));
    equal('фильтр категории сохранён',
      String(APP.state.folderFilter).slice(0, 4), 'cat:');
    equal('в категории снова карточки, а не папки',
      doc.querySelectorAll('#rail .card.is-folder').length, 0);
    key(461);   /* BACK -> слой папок */
    ok('BACK из категории остаётся в панели',
      hasClass($('screen-panel'), 'is-active'));
    ok('BACK из категории показывает слой папок',
      doc.querySelectorAll('#rail .card.is-folder').length > 0);
    equal('BACK из категории сбрасывает фильтр', APP.state.folderFilter, 'all');
    ok('фокус вернулся на плитку папки',
      !!doc.querySelector('#rail .card.is-focused[data-folder]'));
    key(461);   /* BACK -> плеер */
    ok('BACK со слоя папок выходит в плеер',
      hasClass($('screen-player'), 'is-active'));
  });

  /* --- 6. TV-3: меню качества --- */
  step(function () {
    equal('качество по умолчанию', APP.state.quality, 1080);
    key(38);   /* UP -> шапка */
    equal('UP ведёт в шапку', focusedText(), 'badge-quality');
    key(38);   /* UP -> лоток качества */
    ok('второй UP открывает лоток качества', hasClass($('quality-tray'), 'is-on'));
    equal('фокус на текущем качестве', focusedText(), 'q:1080');
    ok('галочка у текущего качества',
      hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="1080"]'), 'is-current'));
    ok('у 1080p есть отрисованная галочка',
      !!doc.querySelector('#quality-tray .q-pill[data-quality="1080"] .q-check svg'));
    ok('480p помечено недоступным для текущего канала',
      hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="480"]'), 'is-off'));
    ok('720p доступно и не помечено is-off',
      !hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="720"]'), 'is-off'));

    key(38);   /* UP -> 720p */
    equal('UP двигает фокус по пилюлям', focusedText(), 'q:720');
    key(13);   /* OK */
    equal('качество применилось', APP.state.quality, 720);
    equal('бейдж качества в шапке', $('badge-quality').textContent, '720p');
    equal('предпочтение сохранено', win.localStorage.getItem('orbit.quality'), '720');
    ok('лоток закрылся', !hasClass($('quality-tray'), 'is-on'));
    ok('галочка переехала на 720p',
      hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="720"]'), 'is-current'));
    ok('с 1080p галочка снята',
      !hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="1080"]'), 'is-current'));
    equal('фокус вернулся в нижнюю панель', focusedText(), 'ctl-play');
  });

  /* --- 6b. НТВ: engine-gate и MSE-путь (hls.js подменён в beforeParse) --- */
  step(function () {
    APP.goPlayer();
    /* запоминаем живой контроллер: тесты timewarp потом снимают у него
       методы, изображая старую сборку без timewarp-API */
    if (!win.__mseCreateWrapped && win.OrbitMsePlayer &&
        typeof win.OrbitMsePlayer.create === 'function') {
      win.__mseCreateWrapped = true;
      var realCreate = win.OrbitMsePlayer.create;
      win.OrbitMsePlayer.create = function (v, h) {
        var made = realCreate(v, h);
        win.__mseLast = made;
        return made;
      };
    }
    var calls = win.__hlsCalls;
    var before = calls.created.length;
    var ntvIndex = indexOfChannel('ntv');
    ok('индекс НТВ найден', ntvIndex >= 0, String(ntvIndex));

    APP.selectChannel(idxDemo1);
    equal('нативный канал не создаёт hls', calls.created.length, before);
    equal('нативный канал не подключает vendor-скрипт',
      doc.querySelectorAll('script[src*="hls.min.js"]').length, 0);

    APP.selectChannel(ntvIndex);
    equal('НТВ создал ровно один hls-инстанс', calls.created.length, before + 1);
    var inst = calls.created[calls.created.length - 1] || {};
    equal('hls получил 720-поток НТВ', inst.url,
      'https://cdn.ntv.ru/ntv0_hd/tracks-v2a1/mono.m3u8');
    equal('hls привязан к тому же video', inst.video, $('video'));
    equal('баннер НТВ: номер', $('banner-num').textContent, '04');
    equal('баннер НТВ: имя', $('banner-name').textContent, 'НТВ');
    ok('карточка ошибки не показана', !hasClass($('error-card'), 'is-on'));
    ok('MSE-путь не ставит m3u8 в video.src напрямую',
      String($('video').src).indexOf('cdn.ntv.ru') < 0, String($('video').src));

    /* video.error у MSE-канала лечит js/mseplayer.js; нативный обработчик
       не должен рисовать карточку и трогать attempt. */
    var attemptBeforeErr = APP.state.attempt || 0;
    fireVideoError($('video'));
    ok('MSE: ошибка видеоэлемента не показывает карточку',
      !hasClass($('error-card'), 'is-on'));
    equal('MSE: ошибка видеоэлемента не трогает attempt',
      APP.state.attempt || 0, attemptBeforeErr);

    APP.setQuality(1080);
    equal('смена качества НТВ пересоздала hls', calls.created.length, before + 2);
    var inst1080 = calls.created[calls.created.length - 1] || {};
    equal('hls получил 1080-поток НТВ', inst1080.url,
      'https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8');
    ok('старый 720-инстанс убит', !!inst && inst.dead === true);
    APP.setQuality(720);
    equal('возврат на 720 снова пересоздал hls', calls.created.length, before + 3);
    var inst720 = calls.created[calls.created.length - 1] || {};

    APP.selectChannel(idxDemo1);
    ok('уход с НТВ убил hls-инстанс', !!inst720 && inst720.dead === true);
    equal('нативный поток снова в video.src', String($('video').src),
      String(demo1.streams['720']));
    ok('после ухода карточки ошибки нет', !hasClass($('error-card'), 'is-on'));
    APP.goPlayer();
  });

  /* --- 6c. 2160p HEVC: движок, потолок MSE, выбор качества --- */
  step(function () {
    APP.goPlayer();
    var loveIndex = indexOfChannel('love-nature-4k');
    var ntvIndex = indexOfChannel('ntv');
    var love = channelOrStub('love-nature-4k');
    var ntv = channelOrStub('ntv');
    var demo = channelOrStub('demo1');

    /* маршрутизация по кодекам: HEVC/MP2 не попадают в MSE даже с engine:mse */
    equal('движок Love Nature 2160 — нативный', APP.engineFor(love, 2160), 'native');
    equal('движок НТВ 1080 — MSE', APP.engineFor(ntv, 1080), 'mse');
    equal('движок demo 720 — нативный', APP.engineFor(demo, 720), 'native');
    equal('HEVC с engine:mse уходит нативно',
      APP.engineFor({ engine: 'mse', codec: 'hevc', audio: 'aac' }, 1080), 'native');
    equal('MP2 с engine:mse уходит нативно',
      APP.engineFor({ engine: 'mse', codec: 'h264', audio: 'mp2' }, 720), 'native');
    equal('H.264+AAC на MSE остаётся MSE',
      APP.engineFor({ engine: 'mse', codec: 'h264', audio: 'aac' }, 1080), 'mse');
    equal('H.264+AAC выше 1080 — только нативно',
      APP.engineFor({ engine: 'mse', codec: 'h264', audio: 'aac' }, 2160), 'native');

    equal('2160 разрешён у HEVC-канала', APP.qualityAllowed(love, 2160), true);
    equal('2160 запрещён у MSE-канала', APP.qualityAllowed(ntv, 2160), false);
    equal('1440 не предлагается никому', APP.qualityAllowed(love, 1440), false);

    var savedQuality = APP.state.quality;
    APP.state.quality = 2160;
    equal('НТВ при предпочтении 2160 прижимается к 1080',
      APP.effectiveQuality(ntv), 1080);
    equal('Love Nature при 2160 остаётся 2160', APP.effectiveQuality(love), 2160);
    APP.state.quality = savedQuality;

    /* Love Nature играет нативно: hls не создаётся */
    var hlsBeforeLove = win.__hlsCalls.created.length;
    APP.selectChannel(loveIndex);
    equal('Love Nature не создаёт hls', win.__hlsCalls.created.length, hlsBeforeLove);
    APP.setQuality(2160);
    equal('качество 2160 применилось', APP.state.quality, 2160);
    equal('бейдж 2160p', $('badge-quality').textContent, '2160p');
    equal('2160 сохранён', win.localStorage.getItem('orbit.quality'), '2160');
    ok('пилюля 2160 — текущая',
      hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="2160"]'),
        'is-current'));

    /* предпочтение 2160 не отдаёт НТВ HEVC/2160: потолок MSE — 1080 */
    var hlsBeforeNtv = win.__hlsCalls.created.length;
    APP.selectChannel(ntvIndex);
    equal('НТВ создал hls при предпочтении 2160',
      win.__hlsCalls.created.length, hlsBeforeNtv + 1);
    var lastHls = win.__hlsCalls.created[win.__hlsCalls.created.length - 1] || {};
    equal('hls получил 1080-поток, а не 2160', lastHls.url,
      'https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8');
    /* меню, открытое на НТВ при предпочтении 2160, обязано погасить пилюлю */
    APP.openQuality();
    ok('пилюля 2160 у НТВ недоступна',
      hasClass(doc.querySelector('#quality-tray .q-pill[data-quality="2160"]'), 'is-off'));
    APP.closeQuality();
    APP.goPlayer();
    equal('бейдж НТВ — 1080p', $('badge-quality').textContent, '1080p');

    APP.selectChannel(idxDemo1);
    APP.setQuality(1080);
    equal('предпочтение вернулось на 1080', APP.state.quality, 1080);
  });

  /* --- 6d. меню качества: кодек и битрейт, прочерк когда неизвестно --- */
  step(function () {
    APP.selectChannel(idxDemo1);
    equal('мета без данных — прочерки', APP.qualityMetaText(720), '— · —');
    equal('мета 1080 без данных — прочерки', APP.qualityMetaText(1080), '— · —');

    APP.selectChannel(indexOfChannel('love-nature-4k'));
    equal('мета 2160: HEVC и полоса варианта', APP.qualityMetaText(2160),
      'HEVC 11,3 Мбит/с · AAC');
    equal('мета 720: кодек канала известен, полоса нет', APP.qualityMetaText(720),
      'HEVC · AAC');

    /* markQuality дорисовывает мету в пилюли: переключение качества её зовёт */
    APP.setQuality(720);
    var metaEl = doc.querySelector('#quality-tray .q-pill[data-quality="2160"] .q-meta');
    equal('мета 2160 отрисована в меню', metaEl ? metaEl.textContent : null,
      'HEVC 11,3 Мбит/с · AAC');
    var meta720 = doc.querySelector('#quality-tray .q-pill[data-quality="720"] .q-meta');
    equal('мета 720 отрисована в меню', meta720 ? meta720.textContent : null,
      'HEVC · AAC');
    APP.setQuality(1080);
    APP.selectChannel(idxDemo1);
    APP.setQuality(1080);

    /* мастер-плейлист: RESOLUTION + AVERAGE-BANDWIDTH/BANDWIDTH + CODECS */
    var parsed = APP.parseMasterPlaylist([
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=11718961,AVERAGE-BANDWIDTH=11281600,' +
        'CODECS="hvc1.1.6.L153.B0,mp4a.40.2",RESOLUTION=3840x2160',
      'Love_Nature_4Kp2160.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=5929880,CODECS="hvc1.1.6.L120.B0,mp4a.40.2",' +
        'RESOLUTION=1920x1080',
      'Love_Nature_4Kp1080_1.m3u8'
    ].join('\n'));
    equal('мастер: 2160 — hevc', parsed['2160'] ? parsed['2160'].codec : null, 'hevc');
    equal('мастер: 2160 — aac', parsed['2160'] ? parsed['2160'].audio : null, 'aac');
    equal('мастер: 2160 — средняя полоса', parsed['2160'] ? parsed['2160'].vbr : null, 11282);
    equal('мастер: 1080 — полоса без AVERAGE', parsed['1080'] ? parsed['1080'].vbr : null, 5930);
    ok('мастер без STREAM-INF — пусто',
      Object.keys(APP.parseMasterPlaylist('#EXTM3U\n#EXT-X-VERSION:3')).length === 0);

    /* levels() media-core: высота, битрейт в б/с, videoCodec/audioCodec */
    var lvl = APP.levelMetaFrom([
      { height: 1080, bitrate: 3200000, videoCodec: 'avc1.640028',
        audioCodec: 'mp4a.40.2', audioBitrate: 192000 }
    ], 1080);
    equal('hls.js уровень: кодек', lvl ? lvl.codec : null, 'h264');
    equal('hls.js уровень: звук', lvl ? lvl.audio : null, 'aac');
    equal('hls.js уровень: битрейт', lvl ? lvl.vbr : null, 3200);
    equal('hls.js уровень: аудио-битрейт', lvl ? lvl.abr : null, 192);
    equal('чужой уровень не подставляется', APP.levelMetaFrom([
      { height: 1080, bitrate: 3200000 }
    ], 720), null);
    /* запасной разбор сырых hls.js levels: CODECS в attrs */
    var rawLvl = APP.levelMetaFrom([
      { height: 720, bitrate: 1500000, attrs: { CODECS: 'avc1.4d401f,mp4a.40.2' } }
    ], 720);
    equal('сырой уровень: кодек из CODECS', rawLvl ? rawLvl.codec : null, 'h264');
    equal('сырой уровень: битрейт', rawLvl ? rawLvl.vbr : null, 1500);

    /* mediaInfo() от media-core: готовые видео/аудио поля */
    var mi = APP.levelMetaFrom({
      video: { codec: 'h264', height: 1080, bitrate: 2500000 },
      audio: { codec: 'aac', bitrate: 192000 }
    }, 1080);
    equal('mediaInfo: видео-битрейт', mi ? mi.vbr : null, 2500);
    equal('mediaInfo: аудио-битрейт', mi ? mi.abr : null, 192);
    equal('mediaInfo: видео-кодек', mi ? mi.codec : null, 'h264');
    equal('mediaInfo: аудио-кодек', mi ? mi.audio : null, 'aac');
  });

  /* --- 6e. timewarp живого MSE: панель, −10/+10, LIVE, старая сборка --- */
  step(function () {
    APP.goPlayer();
    var ntvIndex = indexOfChannel('ntv');
    APP.selectChannel(ntvIndex);
    var video = $('video');
    var inst = win.__mseLast || {};
    ok('timewarp: живой контроллер получен',
      typeof inst.canTimewarp === 'function');

    /* буфер эфира 100..220 c; играем у края */
    var ranges = {
      length: 1,
      start: function () { return 100; },
      end: function () { return 220; }
    };
    Object.defineProperty(video, 'buffered', { configurable: true, value: ranges });
    video.currentTime = 220;

    APP.state.playing = true;
    APP.state.paused = false;
    APP.goPlayer();
    key(13);   /* OK на ctl-play -> пауза */
    equal('timewarp: пауза поставлена', APP.state.paused, true);
    ok('timewarp: панель появилась на паузе', $('tw-bar').hidden === false);
    equal('timewarp: зона tw собрана', APP.zones().tw, 4);

    key(38);   /* UP из плеера -> полоса буфера */
    equal('timewarp: UP ведёт на полосу', focusedText(), 'tw-seek');
    var t0 = video.currentTime;
    key(37);   /* LEFT -> −10 */
    equal('timewarp: LEFT двигает по кнопкам', focusedText(), 'tw-back');
    key(13);   /* OK -> −10 c */
    ok('timewarp: −10 сдвинул позицию',
      video.currentTime <= t0 - 9.5 && video.currentTime >= t0 - 10.5,
      't=' + video.currentTime);
    equal('timewarp: отставание в отчёте', $('tw-readout').textContent,
      '−0:10 · 2:00');

    key(39);   /* RIGHT -> полоса */
    key(39);   /* RIGHT -> +10 */
    equal('timewarp: RIGHT доходит до +10', focusedText(), 'tw-fwd');
    key(13);   /* OK -> +10 c, зажим у края */
    ok('timewarp: +10 вернул к краю',
      video.currentTime >= 219 && video.currentTime <= 220, 't=' + video.currentTime);

    /* LIVE: из середины буфера одним действием к эфиру и в плей */
    video.currentTime = 150;
    key(39);   /* RIGHT -> LIVE */
    equal('timewarp: фокус на LIVE', focusedText(), 'tw-live');
    key(13);   /* OK -> goLive */
    ok('timewarp: LIVE вернул к краю',
      video.currentTime >= 219 && video.currentTime <= 220, 't=' + video.currentTime);
    equal('timewarp: LIVE снял паузу', APP.state.paused, false);
    ok('timewarp: панель скрылась после LIVE', $('tw-bar').hidden === true);

    /* старая сборка: у контроллера нет timewarp-методов — панель молчит,
       но пауза/плей работают через <video> */
    var savedCan = inst.canTimewarp;
    var savedBuffer = inst.buffer;
    delete inst.canTimewarp;
    delete inst.buffer;
    video.currentTime = 220;
    key(13);
    equal('старая сборка: пауза работает', APP.state.paused, true);
    ok('старая сборка: панель не показана', $('tw-bar').hidden === true);
    key(13);
    equal('старая сборка: плей работает', APP.state.paused, false);
    inst.canTimewarp = savedCan;
    inst.buffer = savedBuffer;

    /* нативный канал: пауза без панели — платформенный буфер не подделываем */
    APP.selectChannel(idxDemo1);
    APP.state.playing = true;
    key(13);
    equal('нативный: пауза поставлена', APP.state.paused, true);
    ok('нативный: панели timewarp нет', $('tw-bar').hidden === true);
    key(13);
    equal('нативный: плей вернул', APP.state.paused, false);
  });

  /* --- 7. BACK закрывает слои --- */
  step(function () {
    key(38);            /* в шапку */
    key(38);            /* открыть качество */
    key(461);           /* BACK */
    ok('BACK закрывает меню качества', !hasClass($('quality-tray'), 'is-on'));
    key(40);            /* в панель каналов */
    key(461);           /* BACK -> плеер */
    ok('BACK из панели ведёт в плеер', hasClass($('screen-player'), 'is-active'));
  });

  /* --- 8. mute одним действием --- */
  step(function () {
    equal('звук изначально включён', APP.state.muted, false);
    key(449);
    equal('MUTE выключил звук', APP.state.muted, true);
    equal('состояние сохранено', win.localStorage.getItem('orbit.muted'), '1');
    key(449);
    equal('MUTE вернул звук', APP.state.muted, false);
  });

  /* --- 9. настройки: анимации и качество --- */
  step(function () {
    key(406);   /* СИНЯЯ */
    ok('синяя кнопка открывает настройки', hasClass($('settings-tray'), 'is-on'));
    equal('фокус в настройках', focusedText(), 's:anim');
    key(13);    /* OK по строке «Анимации» */
    ok('анимации выключились', APP.state.animations === false);
    ok('на html появился no-anim', hasClass(doc.documentElement, 'no-anim'));
    key(13);
    ok('анимации включились обратно', APP.state.animations === true);
    key(40);    /* DOWN -> «Качество» */
    equal('вторая строка вниз = Качество', focusedText(), 's:quality');
    key(13);
    ok('OK на «Качество» открывает лоток качества',
      hasClass($('quality-tray'), 'is-on'));
    ok('фокус в лотке, а не на мёртвой зоне',
      String(focusedText()).indexOf('q:') === 0, focusedText());
    key(461);   /* закрыть лоток */
    ok('BACK закрывает лоток после настроек', !hasClass($('quality-tray'), 'is-on'));
    equal('фокус вернулся в плеер', focusedText(), 'ctl-play');
  });

  /* --- 10. play/pause: togglePlay пишет S.paused, а не S.playing --- */
  step(function () {
    APP.goPlayer();
    APP.state.playing = true;
    APP.state.paused = false;
    var btn = $('ctl-play');
    equal('перед OK фокус на кнопке play', focusedText(), 'ctl-play');

    key(13);   /* OK -> пауза */
    equal('OK ставит паузу в S.paused', APP.state.paused, true);
    equal('OK не сбрасывает S.playing', APP.state.playing, true);
    equal('aria-label переключился на «Плей»',
      btn ? btn.getAttribute('aria-label') : null, 'Плей');
    equal('тост паузы', $('toast').textContent, 'Пауза');
    ok('иконка play отрисована', !!btn && !!btn.querySelector('svg'));

    key(13);   /* OK -> плей */
    equal('повторный OK снимает паузу', APP.state.paused, false);
    equal('S.playing по-прежнему true', APP.state.playing, true);
    equal('aria-label вернулся на «Пауза»',
      btn ? btn.getAttribute('aria-label') : null, 'Пауза');
    equal('тост плея', $('toast').textContent, 'Плей');

    key(32);   /* SPACE -> togglePlay */
    equal('SPACE ставит паузу', APP.state.paused, true);
    equal('SPACE не трогает S.playing', APP.state.playing, true);
    key(32);
    equal('SPACE снимает паузу', APP.state.paused, false);
  });

  /* --- 11. автоскрытие: реальный путь playing -> armUiHide -> UI_HIDE_MS --- */
  step(function () {
    return new Promise(function (resolve) {
      APP.goPlayer();
      APP.state.playing = true;
      APP.state.paused = false;
      var stage = $('stage');
      var realTimeout = win.setTimeout;
      /* ускоряем только таймер автоскрытия: остальные сроки не трогаем */
      win.setTimeout = function (callback, delay) {
        var extra = [];
        var i;
        for (i = 2; i < arguments.length; i++) { extra.push(arguments[i]); }
        var actual = delay === APP.uiHideMs ? 30 : delay;
        return realTimeout.apply(win, [callback, actual].concat(extra));
      };
      APP.showUi();
      waitUntil(function () { return hasClass(stage, 'ui-off'); }, 1500, 20)
        .then(function (hidden) {
          win.setTimeout = realTimeout;
          ok('автоскрытие срабатывает по реальному таймеру UI_HIDE_MS', hidden,
            'uiHideMs=' + APP.uiHideMs);
          ok('состояние uiHidden выставлено', APP.state.uiHidden === true);
          key(38);   /* клавиша возвращает интерфейс */
          ok('клавиша пульта возвращает интерфейс', !hasClass(stage, 'ui-off'));
          ok('uiHidden снят', APP.state.uiHidden === false);
          resolve();
        });
    });
  });

  /* --- 12. Wi-Fi — чистый индикатор: клик не идёт в luna --- */
  step(function () {
    APP.goPlayer();
    var luna = win.OrbitLuna;
    var calls = { request: 0, subscribe: 0, launch: 0 };
    var originals = {
      request: luna.request,
      subscribe: luna.subscribe,
      launch: luna.launch
    };
    function wrap(name) {
      luna[name] = function () {
        calls[name] = calls[name] + 1;
        return originals[name].apply(luna, arguments);
      };
    }
    wrap('request');
    wrap('subscribe');
    wrap('launch');

    var bridgeCount = 0;
    var originalBridge = win.PalmServiceBridge;
    win.PalmServiceBridge = function () { bridgeCount = bridgeCount + 1; };

    var toastBefore = $('toast').textContent;
    $('btn-wifi').click();
    ok('клик по wi-fi не вызывает luna.request', calls.request === 0,
      'request=' + calls.request);
    ok('клик по wi-fi не вызывает luna.subscribe', calls.subscribe === 0,
      'subscribe=' + calls.subscribe);
    ok('клик по wi-fi не запускает приложение через luna', calls.launch === 0,
      'launch=' + calls.launch);
    ok('клик по wi-fi не поднимает PalmServiceBridge', bridgeCount === 0,
      'bridge=' + bridgeCount);
    ok('клик по wi-fi не показывает сообщений', $('toast').textContent === toastBefore,
      $('toast').textContent);

    luna.request = originals.request;
    luna.subscribe = originals.subscribe;
    luna.launch = originals.launch;
    win.PalmServiceBridge = originalBridge;

    ok('Wi-Fi иконка отрисована', !!doc.querySelector('#btn-wifi svg'));
    ok('Wi-Fi иконка в шапке панели отрисована', !!doc.querySelector('#panel-wifi svg'));
    ok('у иконки есть подпись состояния', !!$('btn-wifi').getAttribute('title'));

    win.dispatchEvent(new win.Event('offline'));
    ok('offline переключает индикатор в «нет сети»',
      String($('btn-wifi').getAttribute('title')).indexOf('Нет подключения') >= 0,
      $('btn-wifi').getAttribute('title'));
    win.dispatchEvent(new win.Event('online'));
    ok('online возвращает «подключено»',
      String($('btn-wifi').getAttribute('title')).indexOf('Подключено') >= 0,
      $('btn-wifi').getAttribute('title'));
  });

  /* --- 13. каждая кнопка достижима стрелками --- */
  step(function () {
    var keys = [38, 39, 40, 37];   /* UP RIGHT DOWN LEFT */
    var visited = {};
    var playerLeaks = {};
    var panelLeaks = {};

    function record(seen) {
      var target = focusedText();
      var screen = APP.state.screen;
      seen[target] = true;
      if (screen === 'player' && (target === 'panel-close' || target === 'panel-wifi')) {
        playerLeaks[target] = true;
      }
      if (screen === 'panel' && (target === 'btn-mute' || target === 'badge-quality')) {
        panelLeaks[target] = true;
      }
    }

    function walk(reset, seen, depth, trail) {
      var i;
      var t;
      if (depth === 0) {
        record(seen);
        return;
      }
      for (i = 0; i < keys.length; i++) {
        reset();
        for (t = 0; t < trail.length; t++) { key(trail[t]); }
        record(seen);
        key(keys[i]);
        walk(reset, seen, depth - 1, trail.concat([keys[i]]));
      }
    }

    function hasQualityFocus(seen) {
      var name;
      for (name in seen) {
        if (Object.prototype.hasOwnProperty.call(seen, name) && name.indexOf('q:') === 0) {
          return true;
        }
      }
      return false;
    }

    APP.refresh();
    var zonesPlayer = APP.zones();
    equal('на плеере в шапке 2 кнопки (бейдж и звук)', zonesPlayer.header, 2);
    equal('на плеере в нижней панели 3 кнопки', zonesPlayer.player, 3);

    APP.openPanel();
    var zonesPanel = APP.zones();
    equal('на панели в шапке только 1 кнопка (закрыть)', zonesPanel.header, 1);
    equal('в зоне плеера на панели пусто (экран неактивен)', zonesPanel.player, 0);

    APP.refresh();
    APP.state.attempt = 0;
    APP.state.failing = false;

    walk(function () { APP.refresh(); }, visited, 3, []);
    ok('стрелками достижима шапка (бейдж)', !!visited['badge-quality'],
      JSON.stringify(visited));
    ok('иконка wi-fi не участвует в фокусе шапки', !visited['btn-wifi'],
      JSON.stringify(visited));
    ok('стрелками достижим mute', !!visited['btn-mute']);
    ok('стрелками достижимы кнопки плеера',
      !!visited['ctl-home'] && !!visited['ctl-list'] && !!visited['ctl-play']);
    ok('стрелками достижимо меню качества', hasQualityFocus(visited),
      JSON.stringify(visited));
    /* панель открывается слоем папок: стрелка вниз приводит на плитку */
    var panelEntrySeen = false;
    var visitedKey;
    for (visitedKey in visited) {
      if (!Object.prototype.hasOwnProperty.call(visited, visitedKey)) { continue; }
      if (visitedKey.indexOf('c:') === 0 || visitedKey.indexOf('f:') === 0) {
        panelEntrySeen = true;
      }
    }
    ok('стрелками открывается панель каналов', panelEntrySeen,
      JSON.stringify(visited));
    ok('на плеер не утекают кнопки панели',
      !playerLeaks['panel-close'] && !playerLeaks['panel-wifi'],
      JSON.stringify(playerLeaks));

    var panelVisited = {};
    walk(function () { APP.openPanel(); }, panelVisited, 2, []);
    ok('в панели стрелками достижима кнопка настроек', !!panelVisited['btn-settings'],
      JSON.stringify(panelVisited));
    ok('в панели стрелками достижимо закрытие', !!panelVisited['panel-close']);
    ok('в панели иконка wi-fi тоже вне фокуса', !panelVisited['panel-wifi'],
      JSON.stringify(panelVisited));
    ok('на панели не утекают кнопки плеера',
      !panelLeaks['btn-mute'] && !panelLeaks['badge-quality'],
      JSON.stringify(panelLeaks));
    APP.refresh();
  });

  /* --- 14. ошибка потока: первый отказ -> mp4, второй -> карточка --- */
  step(function () {
    APP.selectChannel(idxDemo1);
    APP.state.attempt = 0;
    APP.state.failing = false;
    APP.state.failUrl = '';
    var video = $('video');
    video.src = String(demo1.streams['720'] || '');

    fireVideoError(video);
    ok('первая ошибка не показывает карточку (пробуем mp4)',
      !hasClass($('error-card'), 'is-on'));
    equal('первая ошибка переводит на mp4 из конфига',
      String(video.src), String(demo1.mp4));
    ok('в очереди резервов больше нечего предложить', APP.fallbackFor(demo1, 2) === null);

    fireVideoError(video);
    ok('вторая ошибка показывает карточку', hasClass($('error-card'), 'is-on'));
    equal('фокус ушёл на кнопку повтора', focusedText(), 'btn-retry');
    equal('кнопка повтора в зоне error', APP.zones().error, 1);

    Object.defineProperty(video, 'error', { value: { code: 4 }, configurable: true });
    APP.state.failing = false;
    APP.state.failUrl = '';
    APP.state.attempt = 2;
    fireVideoError(video);
    var tech = $('err-tech').textContent;
    ok('в карточке ошибки виден код медиастека',
      tech.indexOf('MEDIA_ERR_SRC_NOT_SUPPORTED') >= 0, tech);
    var mp4Host = String(demo1.mp4).replace(/^[a-z]+:\/\//i, '').split('/')[0];
    ok('в карточке ошибки виден хост потока', tech.indexOf(mp4Host) >= 0, tech);

    APP.retry();
    ok('ПОВТОРИТЬ перезапускает поток', !hasClass($('error-card'), 'is-on'));
    equal('после повтора фокус вернулся в плеер', focusedText(), 'ctl-play');
    equal('после повтора attempt сброшен', APP.state.attempt, 0);
    equal('после повтора грузится основной поток', String(video.src),
      String(demo1.streams['720']));
    key(39);
    equal('после повтора стрелки работают', focusedText(), 'ctl-list');
    key(37);
    APP.refresh();
  });

  /* --- 15. ошибка с панели каналов: карточка модальна и её кнопка в фокусе --- */
  step(function () {
    APP.selectChannel(idxDemo3);
    APP.openPanel();
    var video = $('video');
    APP.state.attempt = 5;
    APP.state.failing = false;
    APP.state.failUrl = '';
    fireVideoError(video);
    ok('ошибка с панели показывает карточку', hasClass($('error-card'), 'is-on'));
    ok('карточка ошибки не переключает экран', hasClass($('screen-panel'), 'is-active'));
    equal('фокус на кнопке повтора с любого экрана', focusedText(), 'btn-retry');
    key(39);
    equal('в режиме ошибки стрелки не уводят фокус', focusedText(), 'btn-retry');
    key(13);
    ok('OK на карточке закрывает её', !hasClass($('error-card'), 'is-on'));
    /* панель открыта на слое папок: фокус возвращается на плитку папки */
    ok('после повтора фокус на элементе ряда каналов',
      String(focusedText()).indexOf('c:') === 0 ||
      String(focusedText()).indexOf('f:') === 0, focusedText());
    APP.goPlayer();
  });

  /* программный pause() при переключении канала — не пауза зрителя */
  step(function () {
    APP.selectChannel(idxDemo2);
    var pauseEvent = doc.createEvent('Event');
    pauseEvent.initEvent('pause', false, false);
    $('video').dispatchEvent(pauseEvent);
    equal('пауза при загрузке канала не включает паузу', APP.state.paused, false);
  });

  /* --- 16. «Качество» из настроек, вызванных с панели: должен быть плеер --- */
  step(function () {
    APP.openPanel();
    key(406);                        /* СИНЯЯ -> настройки */
    ok('настройки открываются с панели', hasClass($('settings-tray'), 'is-on'));
    key(40);                         /* DOWN -> Качество */
    equal('в настройках из панели фокус на Качество', focusedText(), 's:quality');
    key(13);                         /* OK */
    ok('Качество из панели переводит на плеер',
      hasClass($('screen-player'), 'is-active'));
    ok('и открывает лоток качества', hasClass($('quality-tray'), 'is-on'));
    ok('фокус в лотке, а не на мёртвой зоне',
      String(focusedText()).indexOf('q:') === 0, focusedText());
    key(461);                        /* закрыть лоток */
    ok('лоток закрыт перед EPG', !hasClass($('quality-tray'), 'is-on'));
  });

  /* --- 17. EPG: применение к каналу и баннеру --- */
  var epgFixture = null;
  step(function () {
    var nowMs = Date.now();
    var HOUR = 3600000;
    var MIN = 60000;
    epgFixture = {
      channels: [
        { id: 'demo1', names: ['DEMO BBB'] },
        { id: 'demo2', names: ['DEMO BIPBOP'] },
        { id: 'demo3', names: ['DEMO TOS'] }
      ],
      programmes: [
        { channel: 'demo1', start: nowMs - HOUR, stop: nowMs + HOUR,
          title: 'Тестовая программа', desc: '', category: '', icon: '' },
        { channel: 'demo1', start: nowMs + HOUR, stop: nowMs + 2 * HOUR,
          title: 'Следующая', desc: '', category: '', icon: '' },
        { channel: 'demo2', start: nowMs - 30 * MIN, stop: nowMs + 90 * MIN,
          title: 'BipBop сейчас', desc: '', category: '', icon: '' },
        { channel: 'demo3', start: nowMs - 30 * MIN, stop: nowMs + 90 * MIN,
          title: 'TOS сейчас', desc: '', category: '', icon: '' }
      ]
    };
    APP.selectChannel(idxDemo1);
    /* карусель на момент прихода EPG: ряд сейчас на слое папок */
    var railBeforeEpg = railCards().length;
    APP.applyEpg(epgFixture);
    var channel = findChannel('demo1');
    ok('EPG применён к demo1',
      !!(channel && channel.epg && channel.epg.title === 'Тестовая программа'),
      JSON.stringify(channel && channel.epg));
    ok('EPG now заполнен', !!(channel && channel.epg && channel.epg.now));
    ok('EPG next заполнен',
      !!(channel && channel.epg && channel.epg.next &&
        channel.epg.next.title === 'Следующая'));
    equal('epgId выставлен для сетки', channel && channel.epgId, 'demo1');
    var bannerSub = doc.querySelector('#banner .banner-sub');
    ok('баннер показывает передачу',
      !!bannerSub && bannerSub.textContent.indexOf('Тестовая программа') >= 0,
      bannerSub ? bannerSub.textContent : 'нет .banner-sub');
    equal('пересборка EPG не трогает карусель', railCards().length, railBeforeEpg);
  });

  /* --- 18. гид: стрелки реально двигают фокус, OK включает канал --- */
  step(function () {
    APP.openGuide();
    ok('гид открылся', APP.state.guideOpen === true);
    ok('оверлей гида виден', hasClass($('guide-root'), 'is-open'));
    ok('в гиде есть ячейки', doc.querySelectorAll('#guide-root .guide-cell').length > 0);
    var guide = APP.guide();
    ok('гид доступен через API', !!guide);
    ok('в гиде есть фокус', !!doc.querySelector('#guide-root .guide-cell.is-focused'));
    var beforeFocus = guide ? guide.focus() : null;
    var beforeCell = focusedGuideCell();
    ok('фокус гида отдаёт координаты', !!beforeFocus, JSON.stringify(beforeFocus));

    key(40);   /* DOWN */
    var afterDown = guide ? guide.focus() : null;
    var downCell = focusedGuideCell();
    ok('DOWN двигает фокус гида по строкам',
      !!afterDown && !!beforeFocus && afterDown.row !== beforeFocus.row,
      JSON.stringify(beforeFocus) + ' -> ' + JSON.stringify(afterDown));
    ok('DOWN переносит кольцо на другую DOM-ячейку',
      !!downCell && cellMark(downCell) !== cellMark(beforeCell),
      cellMark(beforeCell) + ' -> ' + cellMark(downCell));

    key(39);   /* RIGHT */
    var afterRight = guide ? guide.focus() : null;
    var rightCell = focusedGuideCell();
    ok('RIGHT двигает фокус гида по колонкам',
      !!afterRight && !!afterDown && afterRight.col !== afterDown.col,
      JSON.stringify(afterDown) + ' -> ' + JSON.stringify(afterRight));
    ok('RIGHT переносит кольцо на другую DOM-ячейку',
      !!rightCell && cellMark(rightCell) !== cellMark(downCell),
      cellMark(downCell) + ' -> ' + cellMark(rightCell));

    key(13);   /* OK на текущей передаче */
    ok('OK в гиде закрывает гид', APP.state.guideOpen === false);
    ok('OK в гиде возвращает в плеер',
      hasClass($('screen-player'), 'is-active'));
    equal('OK в гиде включает канал фокусной строки', APP.state.channel, idxDemo2);

    APP.openGuide();
    key(461);  /* BACK */
    ok('BACK закрывает гид', APP.state.guideOpen === false);
  });

  /* --- 19. пустой гид: без программ фокус не фабрикуется --- */
  step(function () {
    APP.applyEpg({ channels: [], programmes: [] });
    APP.openGuide();
    ok('пустой гид всё равно открывается', APP.state.guideOpen === true);
    var guide = APP.guide();
    ok('на пустой сетке фокуса нет', !!guide && guide.focus() === null,
      guide ? JSON.stringify(guide.focus()) : 'нет гида');
    equal('на пустой сетке нет кольца фокуса',
      doc.querySelectorAll('#guide-root .guide-cell.is-focused').length, 0);
    ok('пустой гид предупреждает об EPG',
      String($('toast').textContent).indexOf('EPG') >= 0, $('toast').textContent);
    key(461);
    ok('BACK закрывает пустой гид', APP.state.guideOpen === false);
    APP.applyEpg(epgFixture);
  });

  /* --- 20. поиск: нет результатов и успешный выбор --- */
  step(function () {
    APP.goPlayer();
    APP.openSearch();
    ok('поиск открылся', APP.state.searchOpen === true);
    ok('оверлей поиска виден', hasClass($('search-root'), 'is-on'));
    var input = $('search-input');
    var inputEvent = doc.createEvent('Event');
    inputEvent.initEvent('input', true, false);

    input.value = 'ЪЪЪ-НЕТ-ТАКОГО';
    input.dispatchEvent(inputEvent);
    equal('поиск без совпадений не рисует результатов',
      doc.querySelectorAll('#search-results .search-item').length, 0);
    ok('заглушка «ничего не найдено» показана',
      hasClass($('search-empty'), 'is-on') &&
      String($('search-empty').textContent).indexOf('НИЧЕГО') >= 0,
      $('search-empty').textContent);

    input.value = 'BIPBOP';
    input.dispatchEvent(inputEvent);
    var items = doc.querySelectorAll('#search-results .search-item');
    ok('поиск нашёл BIPBOP', items.length > 0, 'items=' + items.length);
    ok('первый результат — DEMO BIPBOP',
      items.length > 0 && items[0].textContent.indexOf('DEMO BIPBOP') >= 0,
      items.length > 0 ? items[0].textContent : '');
    key(40);   /* DOWN -> результаты */
    ok('фокус ушёл в результаты', items.length > 0 && hasClass(items[0], 'is-focused'));
    key(13);   /* OK -> включить */
    ok('OK в поиске закрывает поиск', APP.state.searchOpen === false);
    equal('OK в поиске включает канал', APP.state.channel, idxDemo2);
    ok('OK в поиске возвращает в плеер', hasClass($('screen-player'), 'is-active'));
  });

  /* --- 21. пустая панель: заглушка и фокус не теряется --- */
  step(function () {
    var list = channelList();
    var i;
    for (i = list.length - 1; i >= 0; i--) { list.splice(i, 1); }
    APP.toggleFavoritesFilter();
    ok('пустой ряд показывает заглушку панели', hasClass($('panel-empty'), 'is-on'));
    ok('заглушка объясняет пустоту',
      String($('panel-empty-sub').textContent).indexOf('избранном') >= 0,
      $('panel-empty-sub').textContent);
    equal('в пустом ряду нет карточек', railCards().length, 0);
    APP.openPanel();
    ok('пустая панель не запирает фокус',
      focusedText() === 'btn-search' || focusedText() === 'btn-settings',
      focusedText());
    APP.toggleFavoritesFilter();
    APP.refresh();
    ok('refresh возвращает каналы из конфига', channelList().length > 0,
      String(channelList().length));
    equal('карусель восстановлена', railTotal(), channelList().length);
    APP.goPlayer();
  });

  /* --- 22. избранное --- */
  step(function () {
    var fav = APP.favorites();
    var channel = findChannel('demo2');
    fav.clear();
    APP.selectChannel(idxDemo2);
    key(404);   /* ЗЕЛЁНАЯ — в избранное */
    ok('зелёная добавляет канал в избранное', !!fav && fav.has(channel.id), channel.id);
    ok('избранное сохранено',
      String(win.localStorage.getItem('orbit.favorites.v1')).indexOf(channel.id) >= 0,
      win.localStorage.getItem('orbit.favorites.v1'));
    ok('звезда появилась на карточке',
      !!doc.querySelector('#rail .card[data-ch="' + idxDemo2 + '"] .card-fav'));

    APP.openPanel();
    APP.toggleFavoritesFilter();
    equal('фильтр избранного оставил один канал', railCards().length, 1);
    equal('фокус на единственной карточке', focusedText(), 'c:' + idxDemo2);
    key(404);   /* убрать из избранного */
    ok('повторная зелёная убирает из избранного', !fav.has(channel.id));
    APP.toggleFavoritesFilter();
    equal('фильтр снят — все каналы', railTotal(), channelList().length);
    APP.goPlayer();
  });

  /* --- 23. фильтр + фокус: DOM-позиция не равна глобальному индексу --- */
  step(function () {
    var fav = APP.favorites();
    var demo2Ch = findChannel('demo2');
    var demo3Ch = findChannel('demo3');
    fav.clear();
    fav.add(demo2Ch.id);
    fav.add(demo3Ch.id);
    if (APP.state.favoritesOnly) { APP.toggleFavoritesFilter(); }

    APP.selectChannel(idxDemo2);          /* S.channel = 1, S.idx.channels = 1 */
    APP.toggleFavoritesFilter();          /* фильтр включён, ряд [demo2, demo3] */
    APP.openPanel();

    equal('в фильтре две карточки', railCards().length, 2);
    var focused = doc.querySelector('#rail .card.is-focused');
    ok('фокус стоит на карточке играющего канала',
      !!focused && focused.getAttribute('data-ch') === String(idxDemo2),
      focused ? focused.getAttribute('data-ch') : 'нет фокуса');
    equal('DOM-позиция карточки', domOrderOfCard(focused), 0);
    equal('глобальный индекс канала отличается от DOM', idxDemo2, 1);

    key(13);   /* OK -> включить именно сфокусированный канал */
    equal('OK включает сфокусированный канал, а не соседний',
      APP.state.channel, idxDemo2);
    ok('OK из фильтра возвращает в плеер', hasClass($('screen-player'), 'is-active'));
  });

  /* --- 24. пересборка ряда сохраняет кольцо фокуса панели --- */
  step(function () {
    var fav = APP.favorites();
    APP.selectChannel(idxDemo3);
    APP.openPanel();                      /* ряд [demo2, demo3], фокус на demo3 */
    key(37);                              /* LEFT -> demo2 (DOM 0, глобальный 1) */
    var focused = doc.querySelector('#rail .card.is-focused');
    ok('перед обновлением фокус на demo2',
      !!focused && focused.getAttribute('data-ch') === String(idxDemo2),
      focused ? focused.getAttribute('data-ch') : 'нет фокуса');

    var added = -1;
    var loaded = false;
    var m3u = '#EXTM3U\n#EXTINF:-1 tvg-id="pl-smoke" tvg-name="PL SMOKE",PL SMOKE\n' +
      'https://example.com/pl-smoke.m3u8\n';
    var dataUrl = 'data:text/plain,' + encodeURIComponent(m3u);
    APP.loadPlaylistFromUrl(dataUrl, function (err, count) {
      added = err ? -1 : count;
      loaded = true;
    });
    return waitUntil(function () { return loaded; }, 4000, 25).then(function (done) {
      ok('плейлист по URL загрузился', done && added === 1,
        'err=' + added);
      var after = doc.querySelector('#rail .card.is-focused');
      ok('фокус пережил пересборку ряда',
        !!after && after.getAttribute('data-ch') === String(idxDemo2),
        after ? after.getAttribute('data-ch') : 'нет фокуса');
      equal('фокус остался на DOM-позиции 0', domOrderOfCard(after), 0);

      APP.refresh();                      /* убрать канал из плейлиста */
      fav.clear();
      if (APP.state.favoritesOnly) { APP.toggleFavoritesFilter(); }
      equal('после refresh карусель снова из конфига',
        railTotal(), channelList().length);
      APP.goPlayer();
    });
  });

  /* --- 25. напоминания --- */
  step(function () {
    var rem = APP.reminders();
    var remStart = Date.now() - 1000;
    var channel = findChannel('demo1');
    rem.clear();
    rem.add({
      channelId: channel.id,
      channelName: channel.name,
      programme: { start: remStart, stop: remStart + 120000, title: 'Напоминание-тест' }
    });
    equal('напоминание сохранено', rem.list().length, 1);
    equal('напоминание попало в due', rem.due(Date.now()).length, 1);
    APP.checkReminders();
    equal('показ напоминания помечает fired', rem.due(Date.now()).length, 0);
    ok('тост напоминания показан',
      String($('toast').textContent).indexOf('Напоминание-тест') >= 0,
      $('toast').textContent);
  });

  /* --- 26. архив: баннер архива не перетирается обновлением EPG --- */
  step(function () {
    APP.goPlayer();
    if (APP.state.searchOpen) { APP.closeSearch(); }
    if (APP.state.guideOpen) { APP.closeGuide(); }
    var channel = findChannel('demo1');
    /* даём каналу архивный шаблон: приложение построит URL через
       OrbitCatchup.build, как это делает гид на прошедшей передаче */
    channel.catchup = 'default';
    channel.catchupSource = 'https://archive.example/demo1/{utc}-{utcend}.m3u8';

    var nowMs = Date.now();
    var archiveEpg = {
      channels: [{ id: 'demo1', names: ['DEMO BBB'] }],
      programmes: [
        { channel: 'demo1', start: nowMs - 600000, stop: nowMs - 1000,
          title: 'Архив: прошлый выпуск', desc: '', category: '', icon: '' }
      ]
    };
    APP.selectChannel(idxDemo1);
    APP.applyEpg(archiveEpg);
    APP.openGuide();
    var guide = APP.guide();
    var focus = guide ? guide.focus() : null;
    ok('гид сфокусирован на прошедшей передаче',
      !!focus && focus.row === 0, JSON.stringify(focus));

    key(13);   /* OK -> архив */
    ok('OK на прошедшей передаче открывает архив',
      !!APP.state.override && String(APP.state.override.url).indexOf('https://archive.example/demo1/') === 0,
      APP.state.override ? APP.state.override.url : 'override нет');
    ok('архив закрывает гид', APP.state.guideOpen === false);
    var video = $('video');
    equal('архивный URL попал в плеер', String(video.src), APP.state.override.url);
    var bannerSub = doc.querySelector('#banner .banner-sub');
    ok('баннер показывает название архивной передачи',
      !!bannerSub && bannerSub.textContent.indexOf('Архив: прошлый выпуск') >= 0,
      bannerSub ? bannerSub.textContent : 'нет .banner-sub');
    var archiveBanner = bannerSub ? bannerSub.textContent : '';

    /* новая сетка «сейчас в эфире»: без guard баннер архива был бы затёрт */
    var liveEpg = {
      channels: [{ id: 'demo1', names: ['DEMO BBB'] }],
      programmes: [
        { channel: 'demo1', start: nowMs - 300000, stop: nowMs + 3300000,
          title: 'ПРЯМОЙ ЭФИР', desc: '', category: '', icon: '' }
      ]
    };
    APP.applyEpg(liveEpg);
    var liveChannel = findChannel('demo1');
    ok('фикстура live EPG применена',
      !!(liveChannel && liveChannel.epg && liveChannel.epg.now &&
        liveChannel.epg.now.title === 'ПРЯМОЙ ЭФИР'),
      JSON.stringify(liveChannel && liveChannel.epg));
    equal('обновление EPG не трогает баннер архива',
      bannerSub ? bannerSub.textContent : null, archiveBanner);
    ok('баннер архива всё ещё про архив',
      !!bannerSub && bannerSub.textContent.indexOf('Архив: прошлый выпуск') >= 0,
      bannerSub ? bannerSub.textContent : '');
    ok('override архива пережил EPG', !!APP.state.override);

    var archiveSrc = String(video.src);
    var otherQuality = APP.state.quality === 720 ? 480 : 720;
    APP.setQuality(otherQuality);
    equal('качество не подменяет архив эфиром', String(video.src), archiveSrc);
    ok('тост объясняет, что качество архивное',
      String($('toast').textContent).indexOf('архив') >= 0, $('toast').textContent);
    APP.setQuality(720);

    APP.state.override = null;
    channel.catchup = '';
    channel.catchupSource = '';
    APP.retry();
    ok('после выхода из архива карточки ошибки нет',
      !hasClass($('error-card'), 'is-on'));
    equal('после выхода из архива грузится прямой эфир', String(video.src),
      String(demo1.streams['720']));
  });

  /* --- 27. клавиатура в поле поиска не перехватывается --- */
  step(function () {
    APP.goPlayer();
    APP.openSearch();
    var typeInput = $('search-input');
    var pausedBefore = APP.state.paused;
    var playingBefore = APP.state.playing;
    var channelBefore = APP.state.channel;

    var spaceEvent = keyOn(typeInput, 32);
    ok('пробел в поле поиска не перехвачен', spaceEvent.defaultPrevented === false);
    equal('пробел не ставит эфир на паузу', APP.state.paused, pausedBefore);
    equal('пробел не трогает playing', APP.state.playing, playingBefore);

    var digitEvent = keyOn(typeInput, 50);
    ok('цифра в поле поиска не перехвачена', digitEvent.defaultPrevented === false);
    equal('цифра не переключила канал', APP.state.channel, channelBefore);

    var editingEvent = keyOn(typeInput, 8);
    ok('BACKSPACE остаётся редактору', editingEvent.defaultPrevented === false);
    APP.closeSearch();
    ok('BACKSPACE не закрыл поиск сам', APP.state.searchOpen === false);
  });

  /* --- 28. кнопки нижней панели: гид и поиск, а не настройки --- */
  step(function () {
    var guard;
    APP.openPanel();
    key(40);   /* DOWN -> нижняя панель */
    guard = 0;
    while (focusedText() !== 'btn-guide' && guard < 5) { key(39); guard++; }
    equal('фокус на кнопке гида', focusedText(), 'btn-guide');
    key(13);   /* OK -> гид, а не настройки */
    ok('OK на кнопке гида открывает гид', APP.state.guideOpen === true);
    ok('OK на кнопке гида не открывает настройки',
      !hasClass($('settings-tray'), 'is-on'));
    key(461);  /* BACK из гида */
    ok('BACK закрывает гид из панели', APP.state.guideOpen === false);

    APP.openPanel();
    key(40);
    guard = 0;
    while (focusedText() !== 'btn-search' && guard < 5) { key(39); guard++; }
    equal('фокус на кнопке поиска', focusedText(), 'btn-search');
    key(13);
    ok('OK на кнопке поиска открывает поиск', APP.state.searchOpen === true);
    APP.closeSearch();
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
    name: 'снят splash-guard действий пульта',
    search: "        if (S.screen === 'splash') { finishSplash(); return; }\n        showUi();",
    replace: '        if (false) { finishSplash(); return; }\n        showUi();'
  },
  {
    file: 'js/app.js',
    name: 'openPanel ставит фокус по устаревшему S.idx.channels',
    search: '    var pos = channelDomIndex(S.channel);\n' +
      '    if (pos < 0) { pos = 0; }\n' +
      '    /* если каналов нет — фокус уходит на шестерёнку, иначе он теряется',
    replace: '    var pos = S.idx.channels;\n' +
      '    if (pos < 0) { pos = 0; }\n' +
      '    /* если каналов нет — фокус уходит на шестерёнку, иначе он теряется'
  },
  {
    file: 'js/app.js',
    name: 'снят guard баннера архива в applyEpg',
    search: 'if (!S.override) { updateBanner(currentChannel(), S.quality); }',
    replace: 'if (true) { updateBanner(currentChannel(), S.quality); }'
  },
  {
    file: 'js/app.js',
    name: 'showError не ставит фокус на кнопку повтора',
    search: '    S.errorMode = true;\n    syncTimewarp();              /* ошибка прячет панель timewarp */\n' +
      '    rebuildZones();\n    setFocus(\'error\', 0);',
    replace: '    S.errorMode = true;\n    syncTimewarp();              /* ошибка прячет панель timewarp */\n' +
      '    rebuildZones();\n    setFocus(\'player\', S.idx.player);'
  },
  {
    file: 'js/app.js',
    name: 'togglePlay пишет S.playing вместо S.paused',
    search: '        try { v.pause(); } catch (e5) { note(e5); }\n      }\n      S.paused = true;',
    replace: '        try { v.pause(); } catch (e5) { note(e5); }\n      }\n      S.playing = false;'
  },
  {
    file: 'js/app.js',
    name: 'fallbackFor возвращает основной HLS вместо mp4',
    search: "if (mp4) { return { url: mp4, label: tr('status.tryingMp4') }; }",
    replace: "if (mp4) { return { url: (resolveUrl(ch, S.quality) || {}).url || mp4, label: tr('status.tryingMp4') }; }"
  },
  {
    file: 'js/app.js',
    name: 'armUiHide не взводит таймер автоскрытия',
    search: 'S.timers.ui = setTimeout(hideUi, UI_HIDE_MS);',
    replace: 'S.timers.ui = 0;'
  },
  {
    file: 'js/app.js',
    name: 'заставка не уходит на главный экран сама',
    search: 'S.timers.splash = setTimeout(finishSplash, 1900);',
    replace: 'S.timers.splash = 0;'
  },
  {
    file: 'js/app.js',
    name: 'refreshRail не сохраняет фокус панели',
    search: "        keepCh = current.getAttribute('data-ch');",
    replace: '        keepCh = null;'
  },
  {
    file: 'index.html',
    name: 'у кнопки play пропал id ctl-play',
    search: '<button id="ctl-play" class="ctl fz-player" type="button" aria-label="Пауза" data-i18n-attr="aria-label:media.pause">',
    replace: '<button id="ctl-play-x" class="ctl fz-player" type="button" aria-label="Пауза" data-i18n-attr="aria-label:media.pause">'
  },
  {
    file: 'js/channels.js',
    name: 'у demo2 неверный номер канала',
    search: '    num: 2,',
    replace: '    num: 9,'
  },
  {
    file: 'js/channels.js',
    name: 'у НТВ неверный номер канала',
    search: '    num: 4,',
    replace: '    num: 5,'
  },
  {
    file: 'js/channels.js',
    name: 'у НТВ пропал MSE-движок',
    search: "    engine: 'mse',",
    replace: "    engine: '',"
  },
  {
    file: 'js/channels.js',
    name: 'у CNBC UK подменено имя',
    search: "    name: 'CNBC UK',",
    replace: "    name: 'CNBC',"
  },
  {
    file: 'js/channels.js',
    name: 'у Euronews подменён адрес потока',
    search: "'720': 'https://a-cdn.klowdtv.com/live3/euronews_720p/chunks.m3u8'",
    replace: "'720': 'https://example.com/euronews.m3u8'"
  },
  {
    file: 'js/app.js',
    name: 'engineFor игнорирует HEVC/MP2-кодеки',
    search: "    if (info.codec === 'hevc' || info.audio === 'mp2') { return 'native'; }\n" +
      "    if (info.codec && info.codec !== 'h264') { return 'native'; }\n" +
      "    if (info.audio && info.audio !== 'aac') { return 'native'; }",
    replace: "    if (false) { return 'native'; }\n" +
      "    if (false) { return 'native'; }\n" +
      "    if (false) { return 'native'; }"
  },
  {
    file: 'js/app.js',
    name: 'qualityAllowed пускает 2160 всем',
    search: "    return variantInfo(ch, value).codec === 'hevc' && engineFor(ch, value) === 'native';",
    replace: '    return true;'
  },
  {
    file: 'js/app.js',
    name: 'twVisible показывает панель без паузы и проверки API',
    search: "    return S.screen === 'player' && !S.errorMode && !!S.paused && twCapable();",
    replace: "    return S.screen === 'player' && !S.errorMode;"
  },
  {
    file: 'js/app.js',
    name: 'timewarpSeek не двигает позицию',
    search: '    var target = b.current + delta;',
    replace: '    var target = b.current;'
  },
  {
    file: 'js/app.js',
    name: 'markQuality не печатает кодек и битрейт',
    search: '      if (meta) { meta.textContent = qualityMetaText(ch, q); }',
    replace: "      if (meta) { meta.textContent = '— · —'; }"
  },
  {
    file: 'js/app.js',
    name: 'парсер мастера теряет BANDWIDTH',
    search: '        vbr: bw ? Math.round(parseInt(bw[1], 10) / 1000) : 0,',
    replace: '        vbr: 0,'
  },
  {
    file: 'js/app.js',
    name: 'скрытые кнопки снова ловят фокус',
    search: '      if (node.hidden === true) { return true; }',
    replace: '      if (false) { return true; }'
  },
  {
    file: 'js/app.js',
    name: 'папки: счётчик плитки перестаёт быть живым',
    search: '          count: group.count',
    replace: '          count: 1'
  },
  {
    file: 'js/app.js',
    name: 'папки: ряд категории снова показывает весь ростер',
    search: '      groups = folders.groupedChannels({ folder: folder });',
    replace: "      groups = folders.groupedChannels({ folder: 'all' });"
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
  var dir = path.join(os.tmpdir(), 'orbit-dom-selftest-' + process.pid + '-' + Date.now());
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
        /* мутация, ломающая загрузку/прогон, — провал harness, не успех */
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
  runSuite({ root: ROOT }).then(function (result) {
    console.log('');
    console.log('passed: ' + result.passed + ', failed: ' + result.failed +
      ', checks: ' + result.checks);
    console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
    process.exit(result.failed === 0 ? 0 : 1);
  }).catch(function (err) {
    console.log('FAIL исключение: ' + (err && err.stack ? err.stack : err));
    console.log('RESULT: FAIL');
    process.exit(1);
  });
}
