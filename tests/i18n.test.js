/*
 * tests/i18n.test.js — проверка js/i18n.js и четырёх языковых таблиц:
 * поиск ключей, подстановка параметров, цепочка ru/en, плюральные формы,
 * переключение и сохранение языка, сканирование data-i18n в fixture DOM.
 *
 * Запуск:   node tests/i18n.test.js ./js/i18n.js [путь-к-jsdom]
 * Саботаж:  node tests/i18n.test.js ./js/i18n.js --self-test
 *           (каждая мутация — одна точечная правка движка; мутант обязан
 *            уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * Языковые файлы читаются из <каталог i18n.js>/locales/{ru,en,kk,zh}.js.
 * jsdom ищется в аргументе, затем в NODE_PATH ('jsdom'), затем в
 * %TEMP%\orbit-domtest\node_modules\jsdom. В .ipk тесты не попадают.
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

var MODULE_PATH = path.resolve(POSITIONAL[0] || './js/i18n.js');
var JSDOM_PATH = POSITIONAL[1] || '';
var LOCALE_DIR = path.join(path.dirname(MODULE_PATH), 'locales');
var LOCALE_FILES = ['ru', 'en', 'kk', 'zh'];

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var ENGINE = '';
var LOCALE_SOURCES = {};
var JSDOM;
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
  console.error('  node tests/i18n.test.js ./js/i18n.js %TEMP%\\orbit-domtest\\node_modules\\jsdom');
  process.exit(2);
}

JSDOM = loadJsdom().JSDOM;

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

function scenario(fn) {
  try {
    fn();
  } catch (error) {
    check(false, 'scenario threw', error && error.message ? error.message : String(error));
  }
}

/* ---------------------------------------------------------------------------
 * окружение
 * ------------------------------------------------------------------------ */
function makeStorage(seed, throwing) {
  var data = {};
  if (seed) { data['orbit.locale'] = String(seed); }
  var storage = {
    data: data,
    writes: [],
    getItem: function (key) {
      if (throwing) { throw new Error('storage blocked'); }
      return Object.prototype.hasOwnProperty.call(data, key) ? data[key] : null;
    },
    setItem: function (key, value) {
      if (throwing) { throw new Error('storage blocked'); }
      storage.writes.push(key);
      data[key] = String(value);
    },
    removeItem: function (key) {
      delete data[key];
    }
  };
  return storage;
}

function makeConsole() {
  var lines = { log: [], warn: [] };
  return {
    lines: lines,
    log: function (message) { lines.log.push(String(message)); },
    warn: function (message) { lines.warn.push(String(message)); }
  };
}

/* Заглушка Luna: запоминает вызов и отдаёт onSuccess/onFailure тесту. */
function fakeWebos() {
  var calls = [];
  return {
    calls: calls,
    service: {
      request: function (uri, options) {
        calls.push({ uri: uri, options: options });
        return {};
      }
    }
  };
}

function fresh(options) {
  options = options || {};
  var consoleObj = options.console || makeConsole();
  var win;
  var html;
  if (options.dom) {
    html = '<!DOCTYPE html><html lang="ru"><body>' + (options.html || '') + '</body></html>';
    win = new JSDOM(html, { url: 'http://localhost/' }).window;
    win.localStorage.clear();
    if (options.seed) { win.localStorage.setItem('orbit.locale', options.seed); }
  } else {
    win = { localStorage: options.storage || makeStorage(options.seed) };
  }
  if (options.start) { win.ORBIT_LOCALE_START = options.start; }
  if (options.debug) { win.ORBIT_I18N_DEBUG = true; }
  if (options.webos) { win.webOS = options.webos; }
  /* Движок пишет диагностику в root.console — как в браузере. */
  try {
    Object.defineProperty(win, 'console', { value: consoleObj, configurable: true });
  } catch (error) {
    win.console = consoleObj;
  }

  var sandbox = { window: win, console: consoleObj };
  vm.createContext(sandbox);
  var run = function (code, name) {
    vm.runInContext(code, sandbox, { filename: name });
  };
  run(ENGINE, 'i18n.js');

  var codes = options.codes || LOCALE_FILES;
  var index;
  for (index = 0; index < codes.length; index++) {
    run(LOCALE_SOURCES[codes[index]], 'locales/' + codes[index] + '.js');
  }
  return { api: win.OrbitI18n, win: win, console: consoleObj };
}

/* ---------------------------------------------------------------------------
 * fixture DOM
 * ------------------------------------------------------------------------ */
var FIXTURE_HTML = [
  '<div id="scope">',
  '  <span id="title" data-i18n="panel.title">old</span>',
  '  <button id="btn" data-i18n="common.close" data-i18n-attr="aria-label">x</button>',
  '  <button id="btn2" data-i18n-attr="aria-label:nav.search; title: nav.search">y</button>',
  '  <input id="field" data-i18n-attr="placeholder:search.placeholder;aria-label:search.inputLabel">',
  '  <span id="missing" data-i18n="no.such.key">old</span>',
  '</div>',
  '<span id="outside" data-i18n="panel.title">outer</span>'
].join('\n');

/* ---------------------------------------------------------------------------
 * 1. API и старт
 * ------------------------------------------------------------------------ */
function apiShape() {
  var env = fresh();
  var api = env.api;
  var names = ['t', 'apply', 'locale', 'setLocale', 'available', 'register',
    'followPlatform', 'has', 'missing', 'onChange', 'offChange', 'debug', 'init'];
  var index;
  for (index = 0; index < names.length; index++) {
    check(api && typeof api[names[index]] === 'function',
      'API ' + names[index] + ' exists',
      'typeof = ' + typeof (api && api[names[index]]));
  }
  same('defaultLocale property', api.defaultLocale, 'ru');
  same('storage key property', api.storageKey, 'orbit.locale');
  same('init returns active code', api.init(), 'ru');
}

function startupDefaults() {
  var env = fresh();
  var api = env.api;
  same('default locale is ru', api.locale(), 'ru');
  var list = api.available();
  same('registry codes', list.map(function (item) { return item.code; }),
    ['ru', 'en', 'kk', 'zh']);
  same('registry english names', list.map(function (item) { return item.name; }),
    ['Russian', 'English', 'Kazakh', 'Chinese']);
  same('language names in own script',
    list.map(function (item) { return item.nativeName; }),
    ['Русский', 'English', 'Қазақша', '中文']);
  same('zh htmlLang is zh-CN', list[3].htmlLang, 'zh-CN');
  same('all locales ltr', list.map(function (item) { return item.dir; }),
    ['ltr', 'ltr', 'ltr', 'ltr']);
}

/* ---------------------------------------------------------------------------
 * 2. поиск, параметры, пропуски
 * ------------------------------------------------------------------------ */
function lookupRu() {
  var env = fresh();
  var api = env.api;
  same('panel.title', api.t('panel.title'), 'КАНАЛЫ');
  same('status.onAir', api.t('status.onAir'), 'сейчас в эфире');
  same('panel.hint keeps NBSP gap', api.t('panel.hint'),
    'OK — смотреть   INFO — программа');
  same('error.title', api.t('error.title'), 'СИГНАЛ ПОТЕРЯН');
  truthy('has existing key', api.has('common.close'));
  truthy('has unknown key', !api.has('no.such.key'));
  same('empty key returns empty string', api.t(''), '');
  same('empty key is not recorded', api.missing().length, 0);
  same('non-string key returns empty string', api.t(null), '');
}

function missingKeys() {
  var env = fresh();
  var api = env.api;
  same('missing key returns the key', api.t('no.such.key'), 'no.such.key');
  same('missing list has the key', api.missing(), ['no.such.key']);
  api.t('no.such.key');
  api.t('another.missing');
  same('missing list is deduplicated and ordered',
    api.missing(), ['no.such.key', 'another.missing']);
  same('no debug output by default', env.console.lines.warn.length, 0);
}

function params() {
  var env = fresh();
  var api = env.api;
  same('named parameter', api.t('quality.unavailable', { quality: '720p' }),
    'Качество 720p недоступно');
  same('numeric params mean {n}', api.t('channel.fallbackName', 7), 'Канал 7');
  same('numeric zero is substituted', api.t('channel.fallbackName', 0), 'Канал 0');

  api.register('zz', {
    meta: { code: 'zz', name: 'Test', nativeName: 'Test' },
    strings: {
      'synthetic.repeat': '{n}/{n}',
      'synthetic.raw': '{value}',
      'synthetic.pair': '{a}-{b}'
    }
  });
  truthy('synthetic locale registered', api.setLocale('zz', { persist: false }));
  same('repeated placeholder filled everywhere',
    api.t('synthetic.repeat', { n: 3 }), '3/3');
  same('dollar sequences stay literal', api.t('synthetic.raw', { value: '$& $1 $$' }),
    '$& $1 $$');
  same('unknown placeholder stays visible', api.t('synthetic.pair', { a: 'A' }),
    'A-{b}');
}

function pluralForms() {
  var env = fresh();
  var api = env.api;
  function pl(number) {
    return api.t('toast.playlistAdded', { n: number });
  }
  same('ru 1 -> one', pl(1), 'Плейлист: +1 канал');
  same('ru 2 -> few', pl(2), 'Плейлист: +2 канала');
  same('ru 3 -> few', pl(3), 'Плейлист: +3 канала');
  same('ru 5 -> many', pl(5), 'Плейлист: +5 каналов');
  same('ru 11 -> many', pl(11), 'Плейлист: +11 каналов');
  same('ru 12 -> many', pl(12), 'Плейлист: +12 каналов');
  same('ru 21 -> one', pl(21), 'Плейлист: +21 канал');
  same('ru 22 -> few', pl(22), 'Плейлист: +22 канала');
  same('ru 101 -> one', pl(101), 'Плейлист: +101 канал');
  same('ru without count uses many', api.t('toast.playlistAdded'),
    'Плейлист: +{n} каналов');

  api.setLocale('en', { persist: false });
  same('en 1 -> one', api.t('toast.playlistAdded', { n: 1 }),
    'Playlist: +1 channel');
  same('en 2 -> other', api.t('toast.playlistAdded', { n: 2 }),
    'Playlist: +2 channels');
  same('en 0 -> other', api.t('toast.playlistAdded', { n: 0 }),
    'Playlist: +0 channels');

  api.setLocale('kk', { persist: false });
  same('kk 1 is invariant', api.t('toast.playlistAdded', { n: 1 }),
    'Ойнату тізімі: +1 арна');
  same('kk 5 is invariant', api.t('toast.playlistAdded', { n: 5 }),
    'Ойнату тізімі: +5 арна');

  api.setLocale('zh', { persist: false });
  same('zh 1 is invariant', api.t('toast.playlistAdded', { n: 1 }),
    '播放列表：+1 个频道');
  same('zh 5 is invariant', api.t('toast.playlistAdded', { n: 5 }),
    '播放列表：+5 个频道');
}

/* ---------------------------------------------------------------------------
 * 3. цепочка языков
 * ------------------------------------------------------------------------ */
function fallbackChain() {
  var env = fresh();
  var api = env.api;
  api.register('xx', {
    meta: { code: 'xx', name: 'Test', nativeName: 'Test' },
    strings: { 'panel.title': 'XX TITLE', 'only.xx': 'XX ONLY' }
  });
  truthy('test locale selected', api.setLocale('xx', { persist: false }));
  same('requested locale wins', api.t('panel.title'), 'XX TITLE');
  same('requested locale own key', api.t('only.xx'), 'XX ONLY');
  same('missing in requested falls to ru', api.t('status.onAir'), 'сейчас в эфире');

  /* ru раньше en: у подменённого ru нет ключа search.title */
  var env2 = fresh({ codes: ['en'] });
  var api2 = env2.api;
  api2.register('ru', {
    meta: { code: 'ru', name: 'Russian', nativeName: 'Русский' },
    strings: { 'panel.title': 'RU TITLE' }
  });
  api2.register('xx', {
    meta: { code: 'xx', name: 'Test', nativeName: 'Test' },
    strings: { 'only.xx': 'XX ONLY' }
  });
  truthy('second test locale selected', api2.setLocale('xx', { persist: false }));
  same('ru wins over en', api2.t('panel.title'), 'RU TITLE');
  same('en is the last resort', api2.t('search.title'), 'SEARCH');
  same('key missing everywhere returns key', api2.t('no.key.at.all'), 'no.key.at.all');
}

/* ---------------------------------------------------------------------------
 * 4. переключение и сохранение
 * ------------------------------------------------------------------------ */
function localeSwitch() {
  var storage = makeStorage();
  var env = fresh({ storage: storage });
  var api = env.api;

  truthy('switch to en succeeds', api.setLocale('en'));
  same('locale is en', api.locale(), 'en');
  same('english value', api.t('panel.title'), 'CHANNELS');
  same('stored locale written', storage.data['orbit.locale'], 'en');
  same('one storage write', storage.writes.length, 1);

  var env2 = fresh({ storage: storage });
  same('locale restored from storage', env2.api.locale(), 'en');
  same('restored value renders in english', env2.api.t('common.close'), 'Close');

  truthy('unknown locale rejected', env2.api.setLocale('de') === false);
  same('locale unchanged after rejection', env2.api.locale(), 'en');
  same('storage unchanged after rejection', storage.data['orbit.locale'], 'en');
  truthy('non-string locale rejected', env2.api.setLocale(123) === false);
  truthy('empty locale rejected', env2.api.setLocale('  ') === false);

  var storage2 = makeStorage();
  var env3 = fresh({ storage: storage2 });
  truthy('region code accepted', env3.api.setLocale('zh-CN', { persist: false }));
  same('region code normalized to zh', env3.api.locale(), 'zh');
  truthy('persist:false writes nothing',
    !Object.prototype.hasOwnProperty.call(storage2.data, 'orbit.locale'));
  truthy('underscore region accepted', env3.api.setLocale('kk_KZ') === true);
  same('underscore normalized to kk', env3.api.locale(), 'kk');
  same('persisted after default switch', storage2.data['orbit.locale'], 'kk');
}

function startOverrideAndBrokenStorage() {
  var env = fresh({ seed: 'en', start: 'zh' });
  same('ORBIT_LOCALE_START wins over storage', env.api.locale(), 'zh');
  same('start override renders', env.api.t('panel.title'), '频道');

  var env2 = fresh({ seed: 'xx' });
  same('unknown stored locale falls back to ru', env2.api.locale(), 'ru');

  var env3 = fresh({ storage: makeStorage(null, true) });
  same('throwing storage does not break startup', env3.api.locale(), 'ru');
  truthy('switch still works with throwing storage',
    env3.api.setLocale('en') === true);
  same('locale switched with throwing storage', env3.api.locale(), 'en');
  same('throwing storage logs nothing by default',
    env3.console.lines.warn.length, 0);
}

function listeners() {
  var env = fresh();
  var api = env.api;
  var calls = [];
  var listener = api.onChange(function (code, previous) {
    calls.push([code, previous]);
  });
  truthy('onChange returns the listener', listener === listener && !!listener);
  truthy('onChange rejects non-functions', api.onChange(null) === null);

  truthy('switch with listener', api.setLocale('en', { persist: false }));
  same('listener receives code and previous', calls, [['en', 'ru']]);
  truthy('switch to the same locale', api.setLocale('en', { persist: false }));
  same('same locale does not notify', calls.length, 1);

  truthy('offChange removes listener', api.offChange(listener) === true);
  truthy('offChange twice returns false', api.offChange(listener) === false);
  api.setLocale('kk', { persist: false });
  same('removed listener is silent', calls.length, 1);

  api.onChange(function () { throw new Error('listener boom'); });
  truthy('throwing listener does not break switching',
    api.setLocale('zh', { persist: false }) === true);
  same('locale still switched', api.locale(), 'zh');
}

/* ---------------------------------------------------------------------------
 * 5. системная локаль webOS (luna://com.webos.settingsservice)
 * ------------------------------------------------------------------------ */
function platformLocale() {
  var env0 = fresh();
  truthy('followPlatform without webOS returns false',
    env0.api.followPlatform() === false);
  same('locale unchanged without webOS', env0.api.locale(), 'ru');

  var webos = fakeWebos();
  var env = fresh({ webos: webos });
  var events = [];
  env.api.onChange(function (code, previous) { events.push([code, previous]); });
  truthy('followPlatform issues a request', env.api.followPlatform() === true);
  same('one luna call', webos.calls.length, 1);
  same('luna uri', webos.calls[0].uri, 'luna://com.webos.settingsservice');
  same('luna method', webos.calls[0].options.method, 'getSystemSettings');
  same('luna asks for localeInfo', webos.calls[0].options.parameters.keys,
    ['localeInfo']);
  same('one-shot is not a subscription', webos.calls[0].options.subscribe, false);
  same('locale waits for the response', env.api.locale(), 'ru');
  webos.calls[0].options.onSuccess({
    settings: { localeInfo: { locales: { ui: 'en-US' } } }
  });
  same('platform locale applied', env.api.locale(), 'en');
  same('platform switch is not persisted',
    env.win.localStorage.getItem('orbit.locale'), null);
  same('platform switch notifies listeners', events, [['en', 'ru']]);
  same('platform locale renders', env.api.t('panel.title'), 'CHANNELS');

  var storedWebos = fakeWebos();
  var storedEnv = fresh({ storage: makeStorage('kk'), webos: storedWebos });
  truthy('stored choice blocks luna', storedEnv.api.followPlatform() === false);
  same('no request when a choice exists', storedWebos.calls.length, 0);
  same('stored choice stays active', storedEnv.api.locale(), 'kk');

  var startWebos = fakeWebos();
  var startEnv = fresh({ start: 'zh', webos: startWebos });
  truthy('start override blocks luna', startEnv.api.followPlatform() === false);
  same('no request with a start override', startWebos.calls.length, 0);

  var junkWebos = fakeWebos();
  var junkEnv = fresh({ seed: 'xx', webos: junkWebos });
  truthy('junk in storage does not block luna',
    junkEnv.api.followPlatform() === true);
  junkWebos.calls[0].options.onSuccess({
    localeInfo: { locales: { ui: 'kk-KZ' } }
  });
  same('kk-KZ maps to kk', junkEnv.api.locale(), 'kk');

  var shapeWebos = fakeWebos();
  var shapeEnv = fresh({ webos: shapeWebos });
  shapeEnv.api.followPlatform();
  shapeWebos.calls[0].options.onSuccess({ localeInfo: { locale: 'zh-CN' } });
  same('localeInfo.locale maps to zh', shapeEnv.api.locale(), 'zh');

  var badWebos = fakeWebos();
  var badEnv = fresh({ webos: badWebos });
  badEnv.api.followPlatform();
  badWebos.calls[0].options.onSuccess({ localeInfo: {} });
  same('empty localeInfo keeps the default', badEnv.api.locale(), 'ru');
  badWebos.calls[0].options.onSuccess({
    settings: { localeInfo: { locales: { ui: 'de-DE' } } }
  });
  same('unsupported system locale keeps the default', badEnv.api.locale(), 'ru');
  badWebos.calls[0].options.onSuccess(null);
  same('null response is ignored', badEnv.api.locale(), 'ru');

  var staleWebos = fakeWebos();
  var staleEnv = fresh({ webos: staleWebos });
  staleEnv.api.followPlatform();
  staleEnv.api.setLocale('en', { persist: false });
  staleWebos.calls[0].options.onSuccess({
    localeInfo: { locales: { ui: 'kk-KZ' } }
  });
  same('late one-shot response does not override a manual switch',
    staleEnv.api.locale(), 'en');

  var watchWebos = fakeWebos();
  var watchEnv = fresh({ webos: watchWebos });
  truthy('followPlatform(true) issues a request',
    watchEnv.api.followPlatform(true) === true);
  same('watch subscribes', watchWebos.calls[0].options.subscribe, true);
  watchWebos.calls[0].options.onSuccess({
    localeInfo: { locales: { ui: 'en-US' } }
  });
  same('watch applies the first event', watchEnv.api.locale(), 'en');
  watchWebos.calls[0].options.onSuccess({
    localeInfo: { locales: { ui: 'kk-KZ' } }
  });
  same('watch applies a later system change', watchEnv.api.locale(), 'kk');
  watchEnv.win.localStorage.setItem('orbit.locale', 'ru');
  watchWebos.calls[0].options.onSuccess({
    localeInfo: { locales: { ui: 'zh-Hans' } }
  });
  same('viewer choice stops system following', watchEnv.api.locale(), 'kk');

  var failWebos = fakeWebos();
  var failEnv = fresh({ webos: failWebos });
  failEnv.api.followPlatform();
  failWebos.calls[0].options.onFailure(new Error('luna down'));
  same('failed luna call keeps the default', failEnv.api.locale(), 'ru');
  same('failed luna call logs nothing by default',
    failEnv.console.lines.warn.length, 0);

  var throwing = {
    service: {
      request: function () { throw new Error('bridge boom'); }
    }
  };
  var throwEnv = fresh({ webos: throwing });
  truthy('throwing luna request returns false',
    throwEnv.api.followPlatform() === false);
  same('throwing luna request keeps the default', throwEnv.api.locale(), 'ru');
}

/* ---------------------------------------------------------------------------
 * 6. DOM
 * ------------------------------------------------------------------------ */
function domApply() {
  var env = fresh({ dom: true, html: FIXTURE_HTML });
  var api = env.api;
  var doc = env.win.document;

  same('apply(document) counts elements', api.apply(doc), 6);
  same('data-i18n fills text', doc.getElementById('title').textContent, 'КАНАЛЫ');
  same('data-i18n-attr shorthand uses data-i18n key',
    doc.getElementById('btn').getAttribute('aria-label'), 'Закрыть');
  same('data-i18n-attr pair list: first attribute',
    doc.getElementById('btn2').getAttribute('aria-label'), 'Поиск');
  same('data-i18n-attr pair list: second attribute with spaces',
    doc.getElementById('btn2').getAttribute('title'), 'Поиск');
  same('input placeholder',
    doc.getElementById('field').getAttribute('placeholder'), 'Канал или передача');
  same('input aria-label',
    doc.getElementById('field').getAttribute('aria-label'), 'Поиск канала или передачи');
  same('missing key is written as the key',
    doc.getElementById('missing').textContent, 'no.such.key');
  same('html lang reflects locale', doc.documentElement.getAttribute('lang'), 'ru');
  same('data-locale set on html', doc.documentElement.getAttribute('data-locale'), 'ru');

  truthy('switch to zh', api.setLocale('zh', { persist: false }));
  api.apply(doc);
  same('text re-rendered in zh', doc.getElementById('title').textContent, '频道');
  same('attribute re-rendered in zh',
    doc.getElementById('field').getAttribute('placeholder'), '频道或节目');
  same('html lang for zh', doc.documentElement.getAttribute('lang'), 'zh-CN');
  same('data-locale for zh', doc.documentElement.getAttribute('data-locale'), 'zh');
  same('missing key stays the key in zh',
    doc.getElementById('missing').textContent, 'no.such.key');
}

function domScope() {
  var env = fresh({ dom: true, html: FIXTURE_HTML });
  var api = env.api;
  var doc = env.win.document;
  same('apply(subtree) counts inside only',
    api.apply(doc.getElementById('scope')), 5);
  same('inside text updated', doc.getElementById('title').textContent, 'КАНАЛЫ');
  same('outside subtree untouched', doc.getElementById('outside').textContent, 'outer');
  same('object without querySelectorAll is a no-op', api.apply({}), 0);

  var env2 = fresh({ dom: true, html: FIXTURE_HTML });
  same('apply() defaults to document', env2.api.apply(), 6);
  same('default apply reaches the whole document',
    env2.win.document.getElementById('outside').textContent, 'КАНАЛЫ');
}

/* ---------------------------------------------------------------------------
 * 7. отладка
 * ------------------------------------------------------------------------ */
function debugLogging() {
  var env = fresh({ debug: true });
  var api = env.api;
  same('missing key still returns key', api.t('no.such.key'), 'no.such.key');
  same('debug logs one warning', env.console.lines.warn.length, 1);
  truthy('warning names the key',
    env.console.lines.warn[0].indexOf('no.such.key') >= 0,
    env.console.lines.warn[0]);
  api.t('no.such.key');
  same('repeated miss logs again', env.console.lines.warn.length, 2);
  same('missing list still has one entry', api.missing().length, 1);

  var env2 = fresh({ debug: true });
  env2.api.debug(false);
  env2.api.t('no.such.key');
  same('debug(false) silences missing keys',
    env2.console.lines.warn.length, 0);
}

/* ---------------------------------------------------------------------------
 * 8. целостность реальных таблиц
 * ------------------------------------------------------------------------ */
function placeholdersOf(value) {
  var out = [];
  function scan(text) {
    var matches = String(text).match(/\{[a-zA-Z0-9_]+\}/g) || [];
    var index;
    for (index = 0; index < matches.length; index++) {
      if (out.indexOf(matches[index]) < 0) { out.push(matches[index]); }
    }
  }
  if (value && typeof value === 'object') {
    var key;
    for (key in value) {
      if (Object.prototype.hasOwnProperty.call(value, key)) { scan(value[key]); }
    }
  } else {
    scan(value);
  }
  return out.sort();
}

var TRADITIONAL_ONLY = '頻設語開關網選節視暫碼錄畫質護單復應與為這們時間連線號電聲';

function localeIntegrity() {
  var env = fresh();
  var tables = {
    ru: env.win.ORBIT_LOCALE_RU,
    en: env.win.ORBIT_LOCALE_EN,
    kk: env.win.ORBIT_LOCALE_KK,
    zh: env.win.ORBIT_LOCALE_ZH
  };
  var ru = tables.ru.strings;
  var codes = ['en', 'kk', 'zh'];
  var index;
  var keyIndex;
  var key;

  truthy('ru table is substantial', Object.keys(ru).length >= 80,
    Object.keys(ru).length + ' keys');
  same('ru canonical panel title', ru['panel.title'], 'КАНАЛЫ');
  same('ru canonical error title', ru['error.title'], 'СИГНАЛ ПОТЕРЯН');
  same('ru canonical on-air line', ru['status.onAir'], 'сейчас в эфире');

  for (index = 0; index < codes.length; index++) {
    var table = tables[codes[index]].strings;
    var absentKeys = [];
    for (key in ru) {
      if (Object.prototype.hasOwnProperty.call(ru, key) &&
          !Object.prototype.hasOwnProperty.call(table, key)) {
        absentKeys.push(key);
      }
    }
    same(codes[index] + ' has every ru key', absentKeys, []);

    var extraKeys = [];
    for (key in table) {
      if (Object.prototype.hasOwnProperty.call(table, key) &&
          !Object.prototype.hasOwnProperty.call(ru, key)) {
        extraKeys.push(key);
      }
    }
    same(codes[index] + ' has no extra keys', extraKeys, []);

    var placeholderMismatch = [];
    for (keyIndex = 0; keyIndex < Object.keys(ru).length; keyIndex++) {
      key = Object.keys(ru)[keyIndex];
      if (!Object.prototype.hasOwnProperty.call(table, key)) { continue; }
      if (JSON.stringify(placeholdersOf(ru[key])) !==
          JSON.stringify(placeholdersOf(table[key]))) {
        placeholderMismatch.push(key);
      }
    }
    same(codes[index] + ' placeholders match ru', placeholderMismatch, []);
  }

  var zh = tables.zh.strings;
  var traditional = [];
  for (key in zh) {
    if (!Object.prototype.hasOwnProperty.call(zh, key)) { continue; }
    var value = zh[key];
    var text = (typeof value === 'string') ? value : JSON.stringify(value);
    for (keyIndex = 0; keyIndex < TRADITIONAL_ONLY.length; keyIndex++) {
      if (text.indexOf(TRADITIONAL_ONLY.charAt(keyIndex)) >= 0) {
        traditional.push(key + ':' + TRADITIONAL_ONLY.charAt(keyIndex));
      }
    }
  }
  same('zh uses Simplified characters', traditional, []);

  same('zh native name', tables.zh.meta.nativeName, '中文');
  same('kk native name', tables.kk.meta.nativeName, 'Қазақша');
  same('en native name', tables.en.meta.nativeName, 'English');
  same('ru native name', tables.ru.meta.nativeName, 'Русский');
}

/* ---------------------------------------------------------------------------
 * 9. ограничения движка
 * ------------------------------------------------------------------------ */
function sourceConstraints() {
  var sources = { engine: ENGINE };
  var index;
  for (index = 0; index < LOCALE_FILES.length; index++) {
    sources[LOCALE_FILES[index]] = LOCALE_SOURCES[LOCALE_FILES[index]];
  }
  var names = Object.keys(sources);
  for (index = 0; index < names.length; index++) {
    var text = sources[names[index]];
    truthy(names[index] + ': no arrow functions', text.indexOf('=>') < 0);
    truthy(names[index] + ': no let/const declarations',
      !/\b(let|const)\s+[A-Za-z_$]/.test(text));
    truthy(names[index] + ': no Promise/fetch',
      !/\bPromise\b/.test(text) && !/\bfetch\s*\(/.test(text));
    truthy(names[index] + ': no Intl usage', text.indexOf('Intl') < 0);
  }
}

/* ---------------------------------------------------------------------------
 * запуск набора
 * ------------------------------------------------------------------------ */
function runSuite(engineSource) {
  ENGINE = engineSource;
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];

  scenario(apiShape);
  scenario(startupDefaults);
  scenario(lookupRu);
  scenario(missingKeys);
  scenario(params);
  scenario(pluralForms);
  scenario(fallbackChain);
  scenario(localeSwitch);
  scenario(startOverrideAndBrokenStorage);
  scenario(listeners);
  scenario(platformLocale);
  scenario(domApply);
  scenario(domScope);
  scenario(debugLogging);
  scenario(localeIntegrity);
  scenario(sourceConstraints);

  return summary();
}

function printSummary(result) {
  console.log('checks: ' + result.checks + ', passed: ' + result.passed +
    ', failed: ' + result.failed);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  FAIL ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * саботаж: каждая мутация — одна точечная правка движка
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'fallback chain is not consulted',
    search: 'var chain = chainFor(current);',
    replace: 'var chain = [current];'
  },
  {
    name: 'fallback order prefers en over ru',
    search: "var FALLBACK = ['ru', 'en'];",
    replace: "var FALLBACK = ['en', 'ru'];"
  },
  {
    name: 'missing key returns an empty string',
    search: 'return key;',
    replace: "return '';"
  },
  {
    name: 'parameters are not substituted',
    search: 'if (has(params, name)) { return String(params[name]); }',
    replace: 'if (has(params, name)) { return match; }'
  },
  {
    name: 'plural form is always one',
    search: "var form = isFinite(count) ? pickForm(code, count) : 'other';",
    replace: "var form = 'one';"
  },
  {
    name: 'russian plural treats 11 as one',
    search: "if (mod10 === 1 && mod100 !== 11) { return 'one'; }",
    replace: "if (mod10 === 1) { return 'one'; }"
  },
  {
    name: 'setLocale ignores its argument',
    search: 'var next = normalizeCode(code);',
    replace: 'var next = current || DEFAULT_LOCALE;'
  },
  {
    name: 'stored locale is ignored',
    search: 'stored: normalizeCode(readStore())',
    replace: "stored: ''"
  },
  {
    name: 'locale switch is not persisted',
    search: 'if (persist) { writeStore(next); }',
    replace: 'if (false) { writeStore(next); }'
  },
  {
    name: 'ORBIT_LOCALE_START override is ignored',
    search: "forced: normalizeCode(root ? root.ORBIT_LOCALE_START : '')",
    replace: "forced: ''"
  },
  {
    name: 'region subtag is not stripped',
    search: 'if (dash > 0) { value = value.slice(0, dash); }',
    replace: 'if (false) { value = value.slice(0, dash); }'
  },
  {
    name: 'attribute scan is skipped',
    search: 'var SCAN = \'[data-i18n], [data-i18n-attr]\';',
    replace: "var SCAN = '[data-i18n]';"
  },
  {
    name: 'text scan is skipped',
    search: 'var SCAN = \'[data-i18n], [data-i18n-attr]\';',
    replace: "var SCAN = '[data-i18n-attr]';"
  },
  {
    name: 'missing keys log even with debug off',
    search: "if (debugOn) { warn('missing key: ' + key + ' (' + current + ')'); }",
    replace: "if (root) { warn('missing key: ' + key + ' (' + current + ')'); }"
  },
  {
    name: 'missing key list keeps duplicates',
    search: 'if (!has(missingSeen, key)) {',
    replace: 'if (true) {'
  },
  {
    name: 'same locale still notifies listeners',
    search: 'if (previous !== next) { notify(next, previous); }',
    replace: 'notify(next, previous);'
  },
  {
    name: 'platform locale tag is ignored',
    search: 'var code = normalizeCode(tag);',
    replace: "var code = '';"
  },
  {
    name: 'platform request never subscribes',
    search: 'subscribe: wantsWatch,',
    replace: 'subscribe: false,'
  },
  {
    name: 'late one-shot platform answer overrides a manual switch',
    search: 'if (!wantsWatch && current !== baseline) { return; }',
    replace: 'if (false) { return; }'
  },
  {
    name: 'viewer choice does not stop platform following',
    search: 'if (hasExplicitLocale()) { return; }',
    replace: 'if (false) { return; }'
  },
  {
    name: 'platform request ignores an existing choice',
    search: 'if (hasExplicitLocale()) { return false; }',
    replace: 'if (false) { return false; }'
  }
];

function selfTest(engineSource) {
  var ok = true;
  var base = runSuite(engineSource);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed +
    ' failed, ' + base.checks + ' checks');
  if (base.failed !== 0) {
    ok = false;
  }

  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var occurrences = engineSource.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = engineSource.replace(mutation.search, mutation.replace);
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
var localeIndex;
for (localeIndex = 0; localeIndex < LOCALE_FILES.length; localeIndex++) {
  var code = LOCALE_FILES[localeIndex];
  LOCALE_SOURCES[code] = fs.readFileSync(
    path.join(LOCALE_DIR, code + '.js'), 'utf8');
}

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
