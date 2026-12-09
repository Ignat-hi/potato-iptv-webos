/*
 * tests/app-editors.test.js — jsdom suite for the custom-channel and
 * channel-branding editors plus editor i18n coverage.
 *
 * Scenarios:
 *   A. A valid custom channel is added through the real UI, persisted, and
 *      remains selectable.
 *   B. A non-HTTP stream URL is rejected and adds nothing.
 *   C. Deleting a stored custom channel removes it from state and storage.
 *   D. A branding name and PNG icon are saved and reset through the real UI.
 *   E. Every editor i18n key resolves in ru, en, kk, and zh raw locale tables.
 *
 * Run:
 *       node tests/app-editors.test.js [path-to-jsdom]
 *
 * ES5/CommonJS; the application itself targets webOS 3.0 (Chromium 38).
 */
'use strict';

var path = require('path');

var ARGS = process.argv.slice(2);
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
  console.error('  node tests/app-editors.test.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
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
    return !!win.OrbitApp &&
      typeof win.OrbitApp.channels === 'function' &&
      !!win.OrbitApp.state &&
      win.OrbitApp.channels().length > 0 &&
      (win.OrbitApp.state.screen === 'home' ||
        win.OrbitApp.state.screen === 'player');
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
   сами проверки
   ------------------------------------------------------------ */

var CUSTOM_NAME = 'Test CH';
var CUSTOM_URL = 'https://example.com/test.m3u8';
var BAD_NAME = 'Bad CH';
var BAD_URL = 'ftp://bad/stream';
var BRAND_NAME = 'Моё Имя';

/* Every editor key required by the application contract. */
var KEYS = [
  'settings.accent', 'settings.accentChannel', 'settings.accentFolder',
  'settings.blackout', 'settings.blackoutEdit', 'settings.customAdd',
  'settings.branding',
  'common.enter', 'common.exit',
  'theme.title', 'theme.hint', 'theme.noteGlobal', 'theme.noteChannel',
  'theme.noteFolder', 'theme.contrast',
  'custom.title', 'custom.note', 'custom.name', 'custom.namePlaceholder',
  'custom.url', 'custom.urlPlaceholder', 'custom.category',
  'custom.categoryPlaceholder', 'custom.save', 'custom.cancel',
  'custom.listTitle', 'custom.listEmpty', 'custom.delete', 'custom.added',
  'custom.saved', 'custom.deleted',
  'custom.error.nameRequired', 'custom.error.nameInvalid',
  'custom.error.nameTooLong', 'custom.error.urlRequired',
  'custom.error.urlInvalid', 'custom.error.urlTooLong',
  'custom.error.categoryInvalid', 'custom.error.categoryTooLong',
  'custom.error.iconInvalid', 'custom.error.iconTooLong', 'custom.error.limit',
  'custom.error.patch', 'custom.error.notFound', 'custom.error.generic',
  'brand.title', 'brand.note', 'brand.name', 'brand.namePlaceholder',
  'brand.pack', 'brand.emoji', 'brand.reset', 'brand.save', 'brand.cancel',
  'brand.saved', 'brand.iconAria',
  'toast.timewarpUnavailable', 'toast.liveUnavailable', 'toast.live',
  'toast.selectChannelFirst', 'toast.noChannelFolder'
];

/* Six reportable groups keep the check count readable while still probing
   every key. */
var KEY_GROUPS = [
  { label: 'settings/common', keys: KEYS.slice(0, 9) },
  { label: 'theme', keys: KEYS.slice(9, 15) },
  { label: 'custom', keys: KEYS.slice(15, 31) },
  { label: 'custom-errors', keys: KEYS.slice(31, 45) },
  { label: 'brand', keys: KEYS.slice(45, 56) },
  { label: 'toast', keys: KEYS.slice(56, 61) }
];

function runChecks(win, suite) {
  var doc = win.document;
  var APP = win.OrbitApp;
  var steps = [];
  var customId = '';

  function ok(name, condition, extra) { check(suite, name, condition, extra); }
  function equal(name, actual, expected) { eq(suite, name, actual, expected); }
  function $(id) { return doc.getElementById(id); }
  function hasClass(el, cls) { return !!(el && el.classList && el.classList.contains(cls)); }
  function appState() { return (APP && APP.state) ? APP.state : {}; }

  function channels() {
    if (!APP || typeof APP.channels !== 'function') { return []; }
    try {
      var list = APP.channels();
      return (list && typeof list.length === 'number') ? list : [];
    } catch (err) {
      skip(err);
      return [];
    }
  }

  function findChannelByName(name) {
    var list = channels();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].name === name) { return list[i]; }
    }
    return null;
  }

  function findChannelById(id) {
    var list = channels();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) { return list[i]; }
    }
    return null;
  }

  function indexOfChannelId(id) {
    var list = channels();
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) { return i; }
    }
    return -1;
  }

  function safeClick(el) {
    if (!el || typeof el.click !== 'function') { return false; }
    try { el.click(); return true; } catch (err) { skip(err); return false; }
  }

  function callApp(method) {
    if (!APP || typeof APP[method] !== 'function') { return false; }
    try { APP[method](); return true; } catch (err) { skip(err); return false; }
  }

  function selectIndex(index) {
    if (!APP || typeof APP.selectChannel !== 'function' || index < 0) { return false; }
    try { APP.selectChannel(index); return true; } catch (err) { skip(err); return false; }
  }

  function customStoreList() {
    var api = win.OrbitCustomChannels;
    if (!api || typeof api.create !== 'function') { return null; }
    try {
      var store = api.create(win.localStorage);
      return (store && typeof store.list === 'function') ? store.list() : null;
    } catch (err) {
      skip(err);
      return null;
    }
  }

  function listHasId(list, id) {
    var i;
    if (!list || typeof list.length !== 'number' || !id) { return false; }
    for (i = 0; i < list.length; i++) {
      if (list[i] && list[i].id === id) { return true; }
    }
    return false;
  }

  function brandingApi() {
    if (!APP || typeof APP.branding !== 'function') { return null; }
    try { return APP.branding(); } catch (err) { skip(err); return null; }
  }

  function brandingGet(api, id) {
    if (!api || typeof api.get !== 'function' || !id) { return null; }
    try { return api.get(id); } catch (err) { skip(err); return null; }
  }

  function brandingResolve(api, channel) {
    if (!api || typeof api.resolve !== 'function' || !channel) { return null; }
    try { return api.resolve(channel, { clean: false }); } catch (err) { skip(err); return null; }
  }

  /* --- 0. settings rows are the real entry points for both editors --- */
  steps.push(function () {
    var row;
    var brandRow; /* ES5 declaration hoisted to the step top */
    /* на главной act() отдаёт OK лендингу, поэтому строки настроек
       проверяем с экрана плеера — там они и живут в обычном сценарии */
    callApp('goPlayer');
    callApp('openSettings');
    row = doc.querySelector('#settings-tray [data-setting="custom-add"]');
    ok('0 custom-add settings row exists', !!row);
    safeClick(row);
    equal('0 custom-add opens the custom editor', appState().customEditorOpen, true);
    ok('0 #custom-editor is visible', hasClass($('custom-editor'), 'is-on'));
    callApp('closeEditors');

    brandRow = doc.querySelector('#settings-tray [data-setting="branding"]');
    ok('0 branding settings row exists', !!brandRow);
    safeClick(brandRow);
    equal('0 branding opens the brand editor', appState().brandEditorOpen, true);
    ok('0 #brand-editor is visible', hasClass($('brand-editor'), 'is-on'));
    callApp('closeEditors');
    equal('0 closeEditors clears both editors',
      !appState().customEditorOpen && !appState().brandEditorOpen, true);
  });

  /* --- A. valid custom channel add --- */
  steps.push(function () {
    callApp('openCustomEditor');
    equal('A customEditorOpen', appState().customEditorOpen, true);
    ok('A #custom-editor has is-on', hasClass($('custom-editor'), 'is-on'));

    var name = $('custom-name');
    var url = $('custom-url');
    var cat = $('custom-cat');
    if (name) { name.value = CUSTOM_NAME; }
    if (url) { url.value = CUSTOM_URL; }
    if (cat) { cat.value = 'news'; }
    safeClick($('custom-save'));

    var error = $('custom-error');
    equal('A #custom-error is empty after save',
      error ? String(error.textContent || '').trim() : 'missing', '');

    var channel = findChannelByName(CUSTOM_NAME);
    ok('A channel named ' + CUSTOM_NAME + ' exists', !!channel);
    ok('A custom channel id starts with custom:',
      !!channel && typeof channel.id === 'string' && channel.id.indexOf('custom:') === 0,
      channel ? String(channel.id) : 'no channel');
    customId = (channel && typeof channel.id === 'string') ? channel.id : '';

    var engine = (APP && typeof APP.engineFor === 'function' && channel)
      ? APP.engineFor(channel, 1080) : '';
    ok('A custom HLS channel routes to MSE', engine === 'mse', String(engine));

    ok('A custom channel is persisted', listHasId(customStoreList(), customId),
      customId || 'no id');

    var index = indexOfChannelId(customId);
    ok('A custom channel is selectable', index >= 0, 'index=' + index);
    selectIndex(index);
    equal('A selected custom channel index', appState().channel, index);

    /* jsdom не умеет MediaSource: MSE-канал сразу уходит в ошибку, а редакторы
       в errorMode не открываются. Сбрасываем флаг, чтобы сценарии B–E
       проверяли свои поверхности, а не последствие отсутствия декодера. */
    if (APP.state) { APP.state.errorMode = false; }

    callApp('closeEditors');
    ok('A closeEditors removes is-on', !hasClass($('custom-editor'), 'is-on'));
  });

  /* --- B. invalid URL rejected --- */
  steps.push(function () {
    var before = channels().length;
    callApp('openCustomEditor');

    var name = $('custom-name');
    var url = $('custom-url');
    var cat = $('custom-cat');
    if (name) { name.value = BAD_NAME; }
    if (url) { url.value = BAD_URL; }
    if (cat) { cat.value = ''; }
    safeClick($('custom-save'));

    var error = $('custom-error');
    ok('B invalid save shows an error',
      !!error && String(error.textContent || '').trim() !== '',
      error ? JSON.stringify(error.textContent) : 'missing');
    ok('B #custom-error gets is-on', hasClass(error, 'is-on'));
    ok('B no channel named ' + BAD_NAME + ' was added', !findChannelByName(BAD_NAME));
    equal('B channel count unchanged', channels().length, before);

    callApp('closeEditors');
  });

  /* --- C. delete removes the stored custom channel --- */
  steps.push(function () {
    callApp('openCustomEditor');
    var selector = customId
      ? '#custom-list [data-custom-del="' + customId + '"]'
      : '';
    var del = selector ? doc.querySelector(selector) : null;
    ok('C delete button for the custom channel exists', !!del, customId || 'no id');
    safeClick(del);

    ok('C deleted channel is gone from state', !findChannelById(customId),
      customId || 'no id');
    ok('C deleted channel is gone from storage', !listHasId(customStoreList(), customId),
      customId || 'no id');

    callApp('closeEditors');
  });

  /* --- D. branding name + PNG icon through the real UI --- */
  steps.push(function () {
    var list = channels();
    var state = appState();
    var channel = list[state.channel] || null;
    var channelId = (channel && typeof channel.id === 'string') ? channel.id : '';
    var api;
    var got;
    var icon;
    var resolved;

    ok('D current channel exists for branding', !!channel,
      'index=' + String(state.channel));

    callApp('openBrandEditor');
    equal('D brandEditorOpen', appState().brandEditorOpen, true);
    ok('D #brand-editor has is-on', hasClass($('brand-editor'), 'is-on'));

    var nameInput = $('brand-name');
    if (nameInput) { nameInput.value = BRAND_NAME; }

    var png = doc.querySelector('#brand-icons .brand-tile[data-brand-kind="png"]');
    ok('D PNG brand tile exists', !!png);
    safeClick(png);
    safeClick($('brand-save'));

    api = brandingApi();
    got = brandingGet(api, channelId);
    ok('D saved branding name', !!got && got.name === BRAND_NAME,
      got ? JSON.stringify(got.name) : 'no entry');
    icon = got ? got.icon : null;
    ok('D saved icon is an object', !!icon && typeof icon === 'object');
    ok('D saved icon kind is png', !!icon && icon.kind === 'png',
      icon ? JSON.stringify(icon.kind) : 'no icon');
    ok('D saved icon src is a non-empty string',
      !!icon && typeof icon.src === 'string' && icon.src.length > 0,
      icon ? JSON.stringify(icon.src) : 'no icon');
    resolved = brandingResolve(api, channel);
    ok('D resolve uses the custom name', !!resolved && resolved.name === BRAND_NAME,
      resolved ? JSON.stringify(resolved.name) : 'no result');

    callApp('openBrandEditor');
    var reset = doc.querySelector('#brand-icons .brand-tile[data-brand-kind="reset"]');
    ok('D reset brand tile exists', !!reset);
    safeClick(reset);
    var resetName = $('brand-name');
    if (resetName) { resetName.value = ''; }
    safeClick($('brand-save'));

    got = brandingGet(api, channelId);
    equal('D reset icon is null', got ? got.icon : 'missing', null);
    equal('D reset name is empty', got ? got.name : 'missing', '');

    callApp('closeEditors');
    ok('D closeEditors removes is-on', !hasClass($('brand-editor'), 'is-on'));
  });

  /* --- E. i18n: every editor key in all four raw locale tables --- */
  steps.push(function () {
    var api = win.OrbitI18n || null;
    var codes = ['ru', 'en', 'kk', 'zh'];
    var ci;
    var gi;

    for (ci = 0; ci < codes.length; ci++) {
      var code = codes[ci];
      var switched = false;
      if (api && typeof api.setLocale === 'function') {
        try { switched = api.setLocale(code, { persist: false }) !== false; }
        catch (err) { skip(err); switched = false; }
      }
      ok('E ' + code + ' setLocale accepted', switched);

      var active = '';
      if (api && typeof api.locale === 'function') {
        try { active = api.locale(); } catch (err) { skip(err); active = ''; }
      }
      equal('E ' + code + ' locale active', active, code);

      for (gi = 0; gi < KEY_GROUPS.length; gi++) {
        var group = KEY_GROUPS[gi];
        var apiBad = [];
        var rawBad = [];
        var raw = win['ORBIT_LOCALE_' + code.toUpperCase()];
        var ki;

        for (ki = 0; ki < group.keys.length; ki++) {
          var key = group.keys[ki];
          var value = null;
          if (api && typeof api.t === 'function') {
            try { value = api.t(key); } catch (err) { skip(err); value = null; }
          }
          if (typeof value !== 'string' || value === '' || value === key) {
            apiBad.push(key);
          }
          if (!raw || !raw.strings || typeof raw.strings[key] !== 'string' ||
              raw.strings[key].length < 1) {
            rawBad.push(key);
          }
        }

        ok('E ' + code + ' ' + group.label + ': t() resolves ' +
          group.keys.length + ' keys', apiBad.length === 0,
          apiBad.slice(0, 4).join(', '));
        ok('E ' + code + ' ' + group.label + ': raw table has ' +
          group.keys.length + ' keys', rawBad.length === 0,
          rawBad.slice(0, 4).join(', '));
      }
    }

    if (api && typeof api.setLocale === 'function') {
      try { api.setLocale('ru', { persist: false }); } catch (err) { skip(err); }
    }
    var restored = '';
    if (api && typeof api.locale === 'function') {
      try { restored = api.locale(); } catch (err) { skip(err); restored = ''; }
    }
    equal('E locale restored to ru', restored, 'ru');
  });

  return runSteps(steps);
}

/* ------------------------------------------------------------
   запуск
   ------------------------------------------------------------ */

runSuite({}).then(function (suite) {
  console.log('');
  console.log('passed: ' + suite.passed + ', failed: ' + suite.failed +
    ', checks: ' + suite.checks);
  console.log('RESULT: ' + (suite.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(suite.failed === 0 ? 0 : 1);
}, function (error) {
  console.log('FAIL: ' + (error && error.stack ? error.stack : error));
  console.log('');
  console.log('passed: 0, failed: 1, checks: 0');
  console.log('RESULT: FAIL');
  process.exit(1);
});
