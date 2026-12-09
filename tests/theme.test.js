/*
 * tests/theme.test.js — проверка js/theme.js без jsdom.
 *
 * Запуск:  node tests/theme.test.js ./js/theme.js
 * Саботаж: node tests/theme.test.js ./js/theme.js --self-test
 *          (порча кода по одному месту за раз; каждый вариант ОБЯЗАН
 *           уронить хотя бы одну проверку, иначе это дыра в тестах)
 *
 * Покрыто: реестр токенов и дефолты «НОЧНОЙ ПЕЧАТИ», неизменяемый soot,
 * set/get/reset, полная HSV-математика и round-trip, WCAG-контраст,
 * принудительный контраст 4.5:1 (тело) и 3:1 (фокус) при каждой правке,
 * включая scoped accent, scope-приоритет канал > папка > глобал,
 * привязка канала к папке, версионное хранение и терпимость к мусору,
 * генерация CSS (без CSS-переменных) и scope-префиксов,
 * <style id="orbit-theme">, вставка правил через CSSStyleSheet.insertRule
 * с текстовым fallback и авто-обновление, пресеты, export/import JSON,
 * подписки, колесо (стрелки, CH+/-, OK/BACK, canvas-отрисовка), ES5-синтаксис.
 *
 * ES5 (проверяется на node; сам модуль — strict ES5 для webOS 3.0).
 */
'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_PATH = './js/theme.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_PATH = ARGS[argIndex];
    break;
  }
}
MODULE_PATH = path.resolve(MODULE_PATH);

var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];
var VERBOSE = !SELF_TEST;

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

function falsy(label, value) {
  return check(!value, label, 'got ' + JSON.stringify(value));
}

function near(label, actual, expected, epsilon) {
  var ok = typeof actual === 'number' &&
    Math.abs(actual - expected) <= (epsilon === undefined ? 0.000001 : epsilon);
  return check(ok, label, 'expected ~' + expected + ', got ' + actual);
}

function contains(label, haystack, needle) {
  return check(String(haystack).indexOf(needle) >= 0, label,
    'нет ' + JSON.stringify(needle) + ' в ' + JSON.stringify(String(haystack)));
}

function notContains(label, haystack, needle) {
  return check(String(haystack).indexOf(needle) < 0, label,
    'лишнее ' + JSON.stringify(needle) + ' в ' + JSON.stringify(String(haystack)));
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

/* ---------------------------------------------------------------
   Поддельные storage, document, canvas, 2d-контекст
   --------------------------------------------------------------- */

function makeStorage(initial) {
  var data = {};
  var key;
  if (initial) {
    for (key in initial) {
      if (hasOwn(initial, key)) { data[key] = initial[key]; }
    }
  }
  return {
    data: data,
    getItem: function (name) {
      return hasOwn(data, name) ? data[name] : null;
    },
    setItem: function (name, value) {
      data[name] = String(value);
    },
    removeItem: function (name) {
      delete data[name];
    }
  };
}

function makeCtxLog() {
  return {
    imageData: 0,
    put: 0,
    clearRect: 0,
    save: 0,
    restore: 0,
    clips: 0,
    arcs: [],
    strokes: 0,
    gradients: 0,
    stops: 0,
    fillRects: 0
  };
}

function makeCtx(log) {
  return {
    createImageData: function (width, height) {
      log.imageData++;
      return {
        width: width,
        height: height,
        data: new Uint8ClampedArray(width * height * 4)
      };
    },
    putImageData: function () { log.put++; },
    clearRect: function () { log.clearRect++; },
    save: function () { log.save++; },
    restore: function () { log.restore++; },
    beginPath: function () {},
    arc: function (x, y, radius) {
      log.arcs.push({ x: x, y: y, r: radius });
    },
    clip: function () { log.clips++; },
    fillRect: function () { log.fillRects++; },
    stroke: function () { log.strokes++; },
    createLinearGradient: function () {
      log.gradients++;
      return {
        addColorStop: function () { log.stops++; }
      };
    },
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 0,
    globalAlpha: 1
  };
}

function makeSheet() {
  return {
    cssRules: [],
    inserts: 0,
    deletes: 0,
    insertRule: function (text, index) {
      var at = typeof index === 'number' ? index : this.cssRules.length;
      this.inserts++;
      this.cssRules.splice(at, 0, { cssText: text });
      return at;
    },
    deleteRule: function (index) {
      this.deletes++;
      this.cssRules.splice(index, 1);
    }
  };
}

function styleCss(element) {
  var css = '';
  var index;
  if (element.sheet && element.sheet.cssRules) {
    for (index = 0; index < element.sheet.cssRules.length; index++) {
      css = css + element.sheet.cssRules[index].cssText + '\n';
    }
  }
  return css || element.textContent;
}

function makeCanvas() {
  var log = makeCtxLog();
  var ctx = makeCtx(log);
  return {
    width: 0,
    height: 0,
    className: '',
    _log: log,
    getContext: function (kind) {
      return kind === '2d' ? ctx : null;
    }
  };
}

function makeDoc() {
  var doc = {
    canvases: [],
    /* статические <link> и сгенерированный <style>: движок обходит
       cssRules, чтобы перекрасить литералы акцента */
    styleSheets: [],
    head: {
      children: [],
      appendChild: function (element) {
        element.parentNode = doc.head;
        doc.head.children.push(element);
        if (element.sheet) { doc.styleSheets.push(element.sheet); }
      },
      removeChild: function (element) {
        var index;
        for (index = 0; index < doc.head.children.length; index++) {
          if (doc.head.children[index] === element) {
            doc.head.children.splice(index, 1);
            element.parentNode = null;
            return;
          }
        }
      }
    }
  };

  doc.createElement = function (tag) {
    var element;
    if (tag === 'canvas') {
      element = makeCanvas();
      doc.canvases.push(element);
      return element;
    }
    if (tag === 'style') {
      return {
        tagName: 'style',
        id: '',
        type: '',
        textContent: '',
        parentNode: null,
        sheet: makeSheet()
      };
    }
    return {
      tagName: tag,
      id: '',
      children: [],
      parentNode: null,
      appendChild: function (child) {
        child.parentNode = this;
        this.children.push(child);
      }
    };
  };

  doc.createTextNode = function (text) {
    return { nodeValue: text, parentNode: null };
  };

  doc.getElementById = function (id) {
    var index;
    for (index = 0; index < doc.head.children.length; index++) {
      if (doc.head.children[index].id === id) {
        return doc.head.children[index];
      }
    }
    return null;
  };

  return doc;
}

function makeEnv(source) {
  var doc = makeDoc();
  var win = {
    document: doc,
    console: { log: function () {} }
  };
  var sandbox = { window: win, document: doc };
  vm.runInNewContext(source, sandbox, { filename: 'js/theme.js' });
  return { win: win, api: win.OrbitTheme, doc: doc };
}

/* ---------------------------------------------------------------
   Набор проверок
   --------------------------------------------------------------- */

var EXPECTED_DEFAULTS = {
  soot: '#000000',
  surface: '#171009',
  surfaceAlt: '#1d150d',
  surfaceDeep: '#120c07',
  ink: '#f2e5cc',
  inkDim: '#9c876d',
  inkFaint: '#6b5a44',
  accentInk: '#000000',
  hairline: '#f2e5cc',
  hairlineDim: '#5a4a36',
  accent: '#c89bf0',
  live: '#ffb454',
  warn: '#ffb454',
  danger: '#ffb454',
  ok: '#ffb454'
};

function testModuleShape(env) {
  var api = env.api;
  truthy('OrbitTheme есть', !!api);
  same('версия схемы', api.VERSION, 1);
  same('ключ storage', api.STORAGE_KEY, 'orbit.theme.v1');
  same('id style', api.STYLE_ID, 'orbit-theme');
  same('OrbitColorWheel — алиас', env.win.OrbitColorWheel, api.ColorWheel);
  same('реестр: 15 токенов', api.TOKENS.length, 15);
  same('неизменяемый список', api.IMMUTABLE, ['soot']);
  same('дефолты совпадают', api.DEFAULTS, EXPECTED_DEFAULTS);
  same('defaults копия не влияет', (function () {
    api.DEFAULTS.ink = '#000000';
    var engine = api.create(null);
    var value = engine.get('ink');
    api.DEFAULTS.ink = EXPECTED_DEFAULTS.ink;
    return value;
  })(), '#f2e5cc');

  var list = api.tokenList();
  same('tokenList: длина', list.length, 15);
  same('tokenList: первый soot', list[0].key, 'soot');
  same('tokenList: className', list[4].className, 'orb-ink');
  truthy('tokenList: роль', typeof list[0].role === 'string' && list[0].role.length > 0);
  truthy('tokenList: группа', typeof list[0].group === 'string' && list[0].group.length > 0);
  list[0].label = 'изменено';
  same('tokenList: копия', api.tokenList()[0].label, 'Сажа');

  same('presetList: порядок',
    api.presetList().map(function (item) { return item.id; }),
    ['night-print', 'bone', 'moss', 'cyanotype', 'ember']);
  same('buildStylesheet — функция', typeof api.buildStylesheet, 'function');
  same('create — функция', typeof api.create, 'function');
}

function testColorMath(env) {
  var api = env.api;

  same('normalizeHex: #ABC', api.normalizeHex('#ABC'), '#aabbcc');
  same('normalizeHex: без решётки', api.normalizeHex('AABBCC'), '#aabbcc');
  same('normalizeHex: пробелы', api.normalizeHex('  #FfF  '), '#ffffff');
  same('normalizeHex: мусор', api.normalizeHex('red'), '');
  same('normalizeHex: #12345', api.normalizeHex('#12345'), '');
  same('normalizeHex: #ggg', api.normalizeHex('#ggg'), '');
  same('normalizeHex: число', api.normalizeHex(123), '');

  same('hexToRgb', api.hexToRgb('#C89BF0'), { r: 200, g: 155, b: 240 });
  same('hexToRgb: мусор', api.hexToRgb('nope'), null);
  same('rgbToHex', api.rgbToHex(200, 155, 240), '#c89bf0');
  same('rgbToHex: clamp', api.rgbToHex(-20, 300, 12.6), '#00ff0d');
  same('rgbToHex: NaN', api.rgbToHex(NaN, 0, 0), '#000000');

  same('rgbToHsv: красный', api.rgbToHsv(255, 0, 0), { h: 0, s: 1, v: 1 });
  same('rgbToHsv: зелёный', api.rgbToHsv(0, 255, 0), { h: 120, s: 1, v: 1 });
  same('rgbToHsv: синий', api.rgbToHsv(0, 0, 255), { h: 240, s: 1, v: 1 });
  same('rgbToHsv: серый', api.rgbToHsv(128, 128, 128), { h: 0, s: 0, v: 128 / 255 });

  same('hsvToRgb: красный', api.hsvToRgb(0, 1, 1), { r: 255, g: 0, b: 0 });
  same('hsvToRgb: зелёный', api.hsvToRgb(120, 1, 1), { r: 0, g: 255, b: 0 });
  same('hsvToRgb: синий', api.hsvToRgb(240, 1, 1), { r: 0, g: 0, b: 255 });
  same('hsvToRgb: пурпурный', api.hsvToRgb(300, 1, 1), { r: 255, g: 0, b: 255 });
  same('hsvToRgb: 360 = 0', api.hsvToRgb(360, 1, 1), { r: 255, g: 0, b: 0 });
  same('hsvToRgb: отрицательный тон', api.hsvToRgb(-120, 1, 1), { r: 0, g: 0, b: 255 });
  same('hsvToRgb: clamp s', api.hsvToRgb(0, 2, 1), { r: 255, g: 0, b: 0 });
  same('hsvToRgb: clamp v', api.hsvToRgb(0, 1, 2), { r: 255, g: 0, b: 0 });
  same('hsvToRgb: NaN s = белый', api.hsvToRgb(0, NaN, 1), { r: 255, g: 255, b: 255 });

  var key;
  var hsv;
  for (key in EXPECTED_DEFAULTS) {
    if (hasOwn(EXPECTED_DEFAULTS, key)) {
      hsv = api.hexToHsv(EXPECTED_DEFAULTS[key]);
      same('HSV round-trip ' + key, api.hsvToHex(hsv.h, hsv.s, hsv.v),
        EXPECTED_DEFAULTS[key]);
    }
  }

  var extra = ['#ff0000', '#00ff00', '#0000ff', '#ff00ff', '#808080', '#123456', '#fedcba'];
  var index;
  for (index = 0; index < extra.length; index++) {
    hsv = api.hexToHsv(extra[index]);
    same('HSV round-trip ' + extra[index], api.hsvToHex(hsv.h, hsv.s, hsv.v),
      extra[index]);
  }

  near('luminance чёрного', api.relativeLuminance('#000000'), 0, 1e-12);
  near('luminance белого', api.relativeLuminance('#ffffff'), 1, 1e-12);
  same('luminance мусора', api.relativeLuminance('nope'), -1);
  near('контраст чёрный/белый', api.contrastRatio('#000000', '#ffffff'), 21, 0.001);
  near('контраст тот же', api.contrastRatio('#171009', '#171009'), 1, 0.000001);
  near('контраст симметричен',
    Math.abs(api.contrastRatio('#f2e5cc', '#171009') -
      api.contrastRatio('#171009', '#f2e5cc')), 0, 1e-12);
  near('контраст flesh/peat', api.contrastRatio('#f2e5cc', '#171009'), 15.12, 0.01);
  same('контраст мусора', api.contrastRatio('nope', '#000000'), 0);

  near('wheelPoint: вправо x', api.wheelPoint(0, 1).x, 1, 1e-12);
  near('wheelPoint: вправо y', api.wheelPoint(0, 1).y, 0, 1e-12);
  near('wheelPoint: вниз y', api.wheelPoint(90, 1).y, 1, 1e-12);
  near('wheelPoint: радиус s', api.wheelPoint(0, 0.5).x, 0.5, 1e-12);
  near('pointToHsv: вправо h', api.pointToHsv(1, 0).h, 0, 1e-9);
  near('pointToHsv: вниз h', api.pointToHsv(0, 1).h, 90, 1e-9);
  near('pointToHsv: влево h', api.pointToHsv(-1, 0).h, 180, 1e-9);
  near('pointToHsv: вверх h', api.pointToHsv(0, -1).h, 270, 1e-9);
  near('pointToHsv: радиус за краем', api.pointToHsv(3, 4).s, 1, 1e-12);
  near('pointToHsv: центр s', api.pointToHsv(0, 0).s, 0, 1e-12);

  var point = api.wheelPoint(210, 0.8);
  var back = api.pointToHsv(point.x, point.y);
  near('wheelPoint/pointToHsv: h', back.h, 210, 1e-6);
  near('wheelPoint/pointToHsv: s', back.s, 0.8, 1e-12);
}

function testTokenRegistry(env) {
  var api = env.api;
  var theme = api.create(null);

  same('tokens() = дефолты', theme.tokens(), EXPECTED_DEFAULTS);
  same('get ink', theme.get('ink'), '#f2e5cc');
  same('get accent', theme.get('accent'), '#c89bf0');
  same('get live', theme.get('live'), '#ffb454');
  same('get surface', theme.get('surface'), '#171009');
  same('get surfaceAlt', theme.get('surfaceAlt'), '#1d150d');
  same('get hairline', theme.get('hairline'), '#f2e5cc');
  same('get danger', theme.get('danger'), '#ffb454');
  same('get ok', theme.get('ok'), '#ffb454');
  same('get мусора', theme.get('nope'), null);

  /* Значения подобраны так, чтобы проходить контраст: тёмные грунты
     остаются тёмными, текст и фокус — светлыми, accentInk — тёмной. */
  function registryValue(token) {
    if (token === 'accentInk') { return '#111111'; }
    if (token === 'surface' || token === 'surfaceAlt' || token === 'surfaceDeep') {
      return '#101010';
    }
    return '#dddddd';
  }

  var list = api.tokenList();
  var index;
  for (index = 0; index < list.length; index++) {
    if (!list[index].immutable) {
      truthy('set ' + list[index].key,
        theme.set(list[index].key, registryValue(list[index].key)));
      same('get после set ' + list[index].key,
        theme.get(list[index].key), registryValue(list[index].key));
      truthy('reset ' + list[index].key, theme.reset(list[index].key));
      same('reset вернул дефолт ' + list[index].key,
        theme.get(list[index].key), EXPECTED_DEFAULTS[list[index].key]);
    }
  }

  falsy('set неизвестного', theme.set('nope', '#123456'));
  falsy('set битого hex', theme.set('ink', 'red'));
  falsy('set null', theme.set('ink', null));
  falsy('reset неизвестного', theme.reset('nope'));
  truthy('reset не-токена не падает', !theme.reset(null));

  truthy('set live', theme.set('live', '#112233'));
  var map = theme.tokens();
  same('tokens() видит override', map.live, '#112233');
  map.live = '#ffffff';
  same('tokens() — копия', theme.get('live'), '#112233');

  var other = api.create(null);
  same('движки независимы', other.get('live'), '#ffb454');
}

function testImmutable(env) {
  var api = env.api;
  var theme = api.create(null);

  truthy('soot в списке', api.isImmutable('soot'));
  falsy('ink не неизменяем', api.isImmutable('ink'));
  falsy('set soot', theme.set('soot', '#123456'));
  same('soot после set', theme.get('soot'), '#000000');
  falsy('reset soot', theme.reset('soot'));
  same('soot после reset', theme.get('soot'), '#000000');

  same('scope с soot: применены live и accent',
    theme.setScopeOverride('ch:x', {
      soot: '#123456',
      live: '#112233',
      accent: '#d0c0ff'
    }), 2);
  same('scope soot не изменился', theme.resolve('ch:x').soot, '#000000');
  same('scope live применён', theme.resolve('ch:x').live, '#112233');
  same('scope accent применён', theme.resolve('ch:x').accent, '#d0c0ff');
  same('scope accent с плохим контрастом',
    theme.setScopeOverride('ch:x', { accent: '#334455' }), -1);
  same('scope accent цел', theme.resolve('ch:x').accent, '#d0c0ff');

  truthy('preset применяется', theme.applyPreset('moss'));
  same('preset не трогает soot', theme.get('soot'), '#000000');

  var result = theme.importJSON('{"v":1,"tokens":{"soot":"#123456"}}');
  truthy('import с soot принят', result.ok);
  same('import soot не применён', theme.get('soot'), '#000000');
  same('import soot не попал в экспорт',
    JSON.parse(theme.exportJSON()).tokens.soot, undefined);

  same('scope после import',
    theme.setScopeOverride('ch:x', { live: '#445566', accent: '#d0c0ff' }), 2);
  var css = theme.stylesheet();
  contains('CSS: soot чёрный', css, '.orb-soot{color:#000000}');
  contains('CSS: фон soot чёрный', css, '.orb-bg-soot{background-color:#000000}');
  contains('CSS: scope soot чёрный',
    css, '.orb-scope-ch-x .orb-soot{color:#000000}');
  contains('CSS: scope live применён',
    css, '.orb-scope-ch-x .orb-live{color:#445566}');
  contains('CSS: scope accent применён',
    css, '.orb-scope-ch-x .orb-accent{color:#d0c0ff}');
}

function testScopes(env) {
  var api = env.api;
  var theme = api.create(null);

  same('битый scope: без префикса', theme.setScopeOverride('ntv', { ink: '#123456' }), -1);
  same('битый scope: пустой id', theme.setScopeOverride('ch:', { ink: '#123456' }), -1);
  same('битый scope: чужой вид', theme.setScopeOverride('user:x', { ink: '#123456' }), -1);
  same('битый scope: не строка', theme.setScopeOverride(42, { ink: '#123456' }), -1);
  same('битая карта scope: не объект',
    theme.setScopeOverride('ch:ntv', 'nope'), -1);
  same('битая карта scope: массив',
    theme.setScopeOverride('ch:ntv', ['#123456']), -1);

  same('scope: две пары', theme.setScopeOverride('ch:ntv', {
    live: '#112233',
    ink: '#dddddd'
  }), 2);
  var stored = theme.getScopeOverride('ch:ntv');
  same('scope: live', stored.live, '#112233');
  same('scope: ink', stored.ink, '#dddddd');
  stored.live = '#ffffff';
  same('scope: копия', theme.getScopeOverride('ch:ntv').live, '#112233');
  same('scope: ключи', theme.scopeKeys(), ['ch:ntv']);

  same('scope: только soot не меняет',
    theme.setScopeOverride('ch:ntv', { soot: '#123456' }), 0);
  same('scope: accent с плохим контрастом',
    theme.setScopeOverride('ch:ntv', { accent: '#123456' }), -1);
  same('scope: старые пары целы',
    theme.getScopeOverride('ch:ntv').live, '#112233');
  same('scope: accent принят',
    theme.setScopeOverride('ch:ntv', {
      accent: '#d0c0ff',
      live: '#112233',
      ink: '#dddddd'
    }), 3);
  same('scope: accent сохранён',
    theme.getScopeOverride('ch:ntv').accent, '#d0c0ff');

  same('scope: мусор и soot пропущены',
    theme.setScopeOverride('ch:garbage', {
      soot: '#123456',
      nope: '#123456',
      ink: 'red',
      live: '#aabbcc'
    }), 1);
  same('scope: валидная пара применена',
    theme.getScopeOverride('ch:garbage').live, '#aabbcc');
  same('scope: мусор не сохранён',
    theme.getScopeOverride('ch:garbage').ink, undefined);

  same('scope: пустая карта очищает',
    theme.setScopeOverride('ch:garbage', {}), 0);
  same('scope: очищен', theme.getScopeOverride('ch:garbage'), null);
  falsy('clear несуществующего', theme.clearScopeOverride('ch:garbage'));
  truthy('clear существующего', theme.clearScopeOverride('ch:ntv'));
  falsy('clear повторно', theme.clearScopeOverride('ch:ntv'));

  truthy('папка канала задана', theme.setChannelFolder('ntv', 'news'));
  same('папка канала', theme.getChannelFolder('ntv'), 'news');
  truthy('папка канала перезаписана', theme.setChannelFolder('ntv', 'sport'));
  same('папка канала 2', theme.getChannelFolder('ntv'), 'sport');
  truthy('папка канала убрана', theme.setChannelFolder('ntv', ''));
  same('папка канала пуста', theme.getChannelFolder('ntv'), '');
  falsy('пустой channel id', theme.setChannelFolder('', 'news'));
  same('getChannelFolder мусора', theme.getChannelFolder('nope'), '');

  same('tokenClass inkDim', api.tokenClass('inkDim'), 'orb-ink-dim');
  same('tokenClass surfaceAlt', api.tokenClass('surfaceAlt'), 'orb-surface-alt');
  same('tokenClass accentInk', api.tokenClass('accentInk'), 'orb-accent-ink');
  same('tokenClass мусора', api.tokenClass('nope'), '');
  same('scopeClass ch:ntv', api.scopeClass('ch:ntv'), 'orb-scope-ch-ntv');
  same('scopeClass folder', api.scopeClass('folder:News'), 'orb-scope-folder-news');
  same('scopeClass пробел', api.scopeClass('ch:My Channel'),
    'orb-scope-ch-my_0020_channel');
  same('scopeClass не-ASCII', api.scopeClass('ch:НТВ'),
    'orb-scope-ch-_041d__0422__0412_');
  same('scopeClass мусора', api.scopeClass('nope'), '');
  check(/^[a-z0-9_-]+$/.test(api.scopeClass('ch:Привет мир!')),
    'scopeClass: только валидные CSS-символы');
}

function testPrecedence(env) {
  var api = env.api;
  var theme = api.create(null);

  truthy('global live', theme.set('live', '#111111'));
  truthy('global accent', theme.set('accent', '#c8b0ff'));
  same('folder live', theme.setScopeOverride('folder:news', {
    live: '#222222',
    ink: '#dddddd',
    accent: '#d0c0ff'
  }), 3);
  same('channel live', theme.setScopeOverride('ch:ntv', {
    live: '#333333',
    accent: '#e0d0ff'
  }), 2);
  truthy('ntv в news', theme.setChannelFolder('ntv', 'news'));

  var channel = theme.resolve('ch:ntv');
  same('канал > папка (live)', channel.live, '#333333');
  same('канал > папка (accent)', channel.accent, '#e0d0ff');
  same('папка добирает ink', channel.ink, '#dddddd');
  same('канал: warn из глобала', channel.warn, '#ffb454');

  truthy('other в news', theme.setChannelFolder('other', 'news'));
  same('канал без override берёт папку',
    theme.resolve('ch:other').live, '#222222');
  same('канал без override: accent папки',
    theme.resolve('ch:other').accent, '#d0c0ff');
  same('канал без override: ink папки',
    theme.resolve('ch:other').ink, '#dddddd');

  same('канал без папки берёт глобал',
    theme.resolve('ch:plain').live, '#111111');
  same('канал без папки: accent глобала',
    theme.resolve('ch:plain').accent, '#c8b0ff');
  same('папка берёт глобал по остальным',
    theme.resolve('folder:news').warn, '#ffb454');
  same('папка: live', theme.resolve('folder:news').live, '#222222');
  same('папка: accent', theme.resolve('folder:news').accent, '#d0c0ff');

  same('явный родитель работает',
    theme.resolve('ch:other', 'folder:news').live, '#222222');
  same('явный битый родитель не берёт сохранённую папку',
    theme.resolve('ch:other', 'bogus:x').live, '#111111');
  same('резолв без scope — глобал', theme.resolve(null).live, '#111111');
  same('резолв битого scope — глобал',
    theme.resolve('bogus:x').live, '#111111');

  var copy = theme.resolve('ch:ntv');
  copy.live = '#ffffff';
  copy.accent = '#ffffff';
  same('resolve — копия live', theme.resolve('ch:ntv').live, '#333333');
  same('resolve — копия accent', theme.resolve('ch:ntv').accent, '#e0d0ff');

  truthy('папка канала сменена', theme.setChannelFolder('other', 'sport'));
  same('новая папка без override — глобал',
    theme.resolve('ch:other').live, '#111111');
}

function testPersistence(source) {
  var env = makeEnv(source);
  var api = env.api;
  var storage = makeStorage();
  var theme = api.create(storage);

  truthy('set live', theme.set('live', '#112233'));
  same('scope', theme.setScopeOverride('folder:news', {
    ink: '#dddddd',
    accent: '#d0c0ff'
  }), 2);
  truthy('channel folder', theme.setChannelFolder('ntv', 'news'));

  var payload = JSON.parse(storage.data[api.STORAGE_KEY]);
  same('payload: версия', payload.v, 1);
  same('payload: live', payload.tokens.live, '#112233');
  same('payload: scope', payload.scopes['folder:news'].ink, '#dddddd');
  same('payload: scoped accent', payload.scopes['folder:news'].accent, '#d0c0ff');
  same('payload: folder', payload.folders.ntv, 'news');

  var reloaded = api.create(storage);
  same('reload live', reloaded.get('live'), '#112233');
  same('reload scope', reloaded.getScopeOverride('folder:news').ink, '#dddddd');
  same('reload scoped accent',
    reloaded.getScopeOverride('folder:news').accent, '#d0c0ff');
  same('reload folder', reloaded.getChannelFolder('ntv'), 'news');

  var corrupt = makeStorage();
  corrupt.data[api.STORAGE_KEY] = '{битый';
  same('битый JSON — дефолт', api.create(corrupt).get('live'), '#ffb454');

  var wrongVersion = makeStorage();
  wrongVersion.data[api.STORAGE_KEY] =
    '{"v":2,"tokens":{"live":"#112233"}}';
  same('чужая версия — дефолт', api.create(wrongVersion).get('live'), '#ffb454');

  var dirty = makeStorage();
  dirty.data[api.STORAGE_KEY] = JSON.stringify({
    v: 1,
    tokens: { live: 'nope', ink: '#123456', soot: '#ffffff' },
    scopes: {
      bogus: { ink: '#ffffff' },
      'ch:x': { accent: '#334455', live: '#556677' }
    },
    folders: { a: '' }
  });
  var dirtyTheme = api.create(dirty);
  same('грязный storage: live', dirtyTheme.get('live'), '#ffb454');
  same('грязный storage: ink', dirtyTheme.get('ink'), '#123456');
  same('грязный storage: soot', dirtyTheme.get('soot'), '#000000');
  same('грязный storage: scope live', dirtyTheme.getScopeOverride('ch:x').live,
    '#556677');
  same('грязный storage: scoped accent сохранён',
    dirtyTheme.getScopeOverride('ch:x').accent, '#334455');
  falsy('грязный storage: загрузка не судит контраст', dirtyTheme.validate().ok);
  same('грязный storage: мусорный scope', dirtyTheme.getScopeOverride('bogus'), null);
  same('грязный storage: папка', dirtyTheme.getChannelFolder('a'), '');

  var broken = {
    getItem: function () { throw new Error('getItem'); },
    setItem: function () { throw new Error('setItem'); },
    removeItem: function () { throw new Error('removeItem'); }
  };
  var brokenTheme = api.create(broken);
  truthy('сломанный storage: set работает', brokenTheme.set('live', '#112233'));
  same('сломанный storage: get работает', brokenTheme.get('live'), '#112233');

  var memory = api.create(null);
  truthy('без storage: set работает', memory.set('ink', '#dddddd'));
  same('без storage: get работает', memory.get('ink'), '#dddddd');
}

function testStylesheet(env) {
  var api = env.api;
  var theme = api.create(null);

  var css = theme.stylesheet();
  contains('CSS: ink', css, '.orb-ink{color:#f2e5cc}');
  contains('CSS: bg ink', css, '.orb-bg-ink{background-color:#f2e5cc}');
  contains('CSS: bd ink', css, '.orb-bd-ink{border-color:#f2e5cc}');
  contains('CSS: surface-alt', css, '.orb-bg-surface-alt{background-color:#1d150d}');
  contains('CSS: hairline-dim', css, '.orb-bd-hairline-dim{border-color:#5a4a36}');
  contains('CSS: accent', css, '.orb-accent{color:#c89bf0}');
  contains('CSS: live', css, '.orb-live{color:#ffb454}');
  contains('CSS: danger', css, '.orb-danger{color:#ffb454}');
  contains('CSS: ok', css, '.orb-ok{color:#ffb454}');
  notContains('CSS: без CSS-переменных', css, 'var(');

  var rules = css.match(/\.orb-(?:bg-|bd-)?[a-z-]+\{/g) || [];
  same('CSS: 15 токенов x 3 правила', rules.length, 45);

  truthy('set live', theme.set('live', '#112233'));
  same('scope folder', theme.setScopeOverride('folder:news', {
    live: '#445566',
    ink: '#dddddd',
    accent: '#d0c0ff'
  }), 3);
  same('scope channel', theme.setScopeOverride('ch:ntv', {
    live: '#99aabb',
    accent: '#e0d0ff'
  }), 2);
  truthy('ntv -> news', theme.setChannelFolder('ntv', 'news'));

  css = theme.stylesheet();
  contains('CSS: глобальный live', css, '.orb-live{color:#112233}');
  contains('CSS: папка live',
    css, '.orb-scope-folder-news .orb-live{color:#445566}');
  contains('CSS: канал live',
    css, '.orb-scope-ch-ntv .orb-live{color:#99aabb}');
  contains('CSS: папка accent',
    css, '.orb-scope-folder-news .orb-accent{color:#d0c0ff}');
  contains('CSS: канал accent',
    css, '.orb-scope-ch-ntv .orb-accent{color:#e0d0ff}');
  contains('CSS: канал наследует ink папки',
    css, '.orb-scope-ch-ntv .orb-ink{color:#dddddd}');
  contains('CSS: папка ink',
    css, '.orb-scope-folder-news .orb-ink{color:#dddddd}');

  var folderAt = css.indexOf('.orb-scope-folder-news .orb-live{');
  var channelAt = css.indexOf('.orb-scope-ch-ntv .orb-live{');
  truthy('CSS: папка и канал есть', folderAt >= 0 && channelAt >= 0);
  check(folderAt < channelAt, 'CSS: правила папок раньше каналов',
    'folder=' + folderAt + ' channel=' + channelAt);

  rules = css.match(/\.orb-(?:bg-|bd-)?[a-z-]+\{/g) || [];
  same('CSS: 3 scope-группы по 45', rules.length, 45 * 3);

  var direct = api.buildStylesheet(
    { live: '#010203' },
    { 'folder:z': { ink: '#040506' }, 'ch:a': { live: '#070809', accent: '#0a0b0c' } },
    { a: 'z' }
  );
  contains('buildStylesheet: глобал', direct, '.orb-live{color:#010203}');
  contains('buildStylesheet: папка', direct, '.orb-scope-folder-z .orb-ink{color:#040506}');
  contains('buildStylesheet: канал', direct, '.orb-scope-ch-a .orb-live{color:#070809}');
  contains('buildStylesheet: scoped accent',
    direct, '.orb-scope-ch-a .orb-accent{color:#0a0b0c}');
  notContains('buildStylesheet: без var', direct, 'var(');
  check(direct.charAt(direct.length - 1) === '\n',
    'buildStylesheet: заканчивается переводом строки');
}

function testApply(env) {
  var api = env.api;
  var doc = env.doc;
  var theme = api.create(null);

  truthy('apply', theme.apply(doc));
  same('один style', doc.head.children.length, 1);
  same('id style', doc.head.children[0].id, 'orbit-theme');
  same('type style', doc.head.children[0].type, 'text/css');

  var styleEl = doc.head.children[0];
  contains('style содержит CSS', styleCss(styleEl), '.orb-accent{color:#c89bf0}');
  same('style: insertRule наполнил sheet', styleEl.sheet.cssRules.length, 45);
  same('style: текст не переписывался', styleEl.textContent, '');

  truthy('set live', theme.set('live', '#112233'));
  contains('style авто-обновился', styleCss(styleEl), '.orb-live{color:#112233}');
  same('style: правила заменены, не удвоены',
    styleEl.sheet.cssRules.length, 45);

  truthy('apply повторно', theme.apply(doc));
  same('style не дублируется', doc.head.children.length, 1);
  same('style: без дублей правил',
    doc.head.children[0].sheet.cssRules.length, 45);

  truthy('detach', theme.detach(doc));
  same('style удалён', doc.head.children.length, 0);
  falsy('detach повторно', theme.detach(doc));
  same('состояние после detach', theme.get('live'), '#112233');

  var noHead = { createElement: function () { return null; } };
  falsy('apply без head', theme.apply(noHead));

  function textDoc() {
    var target = {
      head: {
        children: [],
        appendChild: function (element) {
          element.parentNode = this;
          this.children.push(element);
        }
      },
      createElement: function (tag) {
        return {
          tagName: tag,
          id: '',
          type: '',
          textContent: '',
          parentNode: null,
          sheet: null
        };
      },
      getElementById: function () { return null; }
    };
    return target;
  }

  var plainDoc = textDoc();
  truthy('apply: fallback без sheet', theme.apply(plainDoc));
  contains('fallback пишет текст', plainDoc.head.children[0].textContent,
    '.orb-live{color:#112233}');

  var throwingDoc = textDoc();
  throwingDoc.createElement = function (tag) {
    return {
      tagName: tag,
      id: '',
      type: '',
      textContent: '',
      parentNode: null,
      sheet: {
        cssRules: [],
        insertRule: function () { throw new Error('insertRule'); },
        deleteRule: function () {}
      }
    };
  };
  truthy('apply: fallback при ошибке insertRule', theme.apply(throwingDoc));
  contains('ошибка insertRule -> текст',
    throwingDoc.head.children[0].textContent, '.orb-live{color:#112233}');

  truthy('apply без аргумента', theme.apply());
  same('style в document окна', env.win.document.head.children.length, 1);
  truthy('detach без аргумента', theme.detach());
  same('style убран из окна', env.win.document.head.children.length, 0);
}

/* Статические css/*.css содержат литерал акцента; движок обязан
   клонировать такие правила с подставленным цветом темы. */
function testAccentClones(env) {
  var doc = env.doc;
  var theme = env.api.create(null);
  var staticSheet = {
    cssRules: [
      { cssText: '.hbtn.is-focused{background-color:rgb(200, 155, 240)}' },
      { cssText: '.ld-key.is-focused{color:#C89BF0}' },
      { cssText: '.plain{color:#ffffff}' }
    ]
  };
  doc.styleSheets = [staticSheet];
  truthy('акцент: apply со статическими листами', theme.apply(doc));
  var styleEl = doc.head.children[0];
  var css = styleCss(styleEl);
  notContains('акцент: по умолчанию клонов нет', css, '.hbtn.is-focused');
  same('акцент: по умолчанию 45 правил', styleEl.sheet.cssRules.length, 45);

  truthy('акцент: set accent', theme.set('accent', '#86c5e8'));
  css = styleCss(styleEl);
  contains('акцент: rgb-форма перекрашена', css,
    '.hbtn.is-focused{background-color:rgb(134, 197, 232)}');
  contains('акцент: hex-форма перекрашена', css,
    '.ld-key.is-focused{color:#86c5e8}');
  notContains('акцент: чужие правила не клонируются', css, '.plain');
  same('акцент: токены не потеряны', css.indexOf('.orb-accent{color:#86c5e8}') >= 0,
    true);
}

function testPresets(env) {
  var api = env.api;
  var theme = api.create(null);

  truthy('preset moss', theme.applyPreset('moss'));
  same('moss accent', theme.get('accent'), '#a9c97e');
  same('moss soot', theme.get('soot'), '#000000');
  same('moss live из дефолта', theme.get('live'), '#ffb454');

  same('scope перед пресетом', theme.setScopeOverride('ch:x', { live: '#123456' }), 1);
  truthy('preset night-print', theme.applyPreset('night-print'));
  same('night-print вернул accent', theme.get('accent'), '#c89bf0');
  same('пресет не трогает scope', theme.getScopeOverride('ch:x').live, '#123456');

  falsy('неизвестный preset', theme.applyPreset('nope'));
  falsy('preset не строка', theme.applyPreset(null));

  var ids = ['night-print', 'bone', 'moss', 'cyanotype', 'ember'];
  var index;
  for (index = 0; index < ids.length; index++) {
    truthy('preset ' + ids[index], theme.applyPreset(ids[index]));
    same('preset soot ' + ids[index], theme.get('soot'), '#000000');
    var list = api.tokenList();
    var tokenIndex;
    var ok = true;
    for (tokenIndex = 0; tokenIndex < list.length; tokenIndex++) {
      if (api.normalizeHex(theme.get(list[tokenIndex].key)) === '') { ok = false; }
    }
    truthy('preset hex валиден ' + ids[index], ok);
  }
}

function testImportExport(env) {
  var api = env.api;
  var theme = api.create(null);

  truthy('set live', theme.set('live', '#112233'));
  same('scope', theme.setScopeOverride('ch:ntv', {
    live: '#445566',
    accent: '#d0c0ff'
  }), 2);
  truthy('folder', theme.setChannelFolder('ntv', 'news'));

  var text = theme.exportJSON();
  var parsed = JSON.parse(text);
  same('export: версия', parsed.v, 1);
  same('export: live', parsed.tokens.live, '#112233');
  same('export: scope', parsed.scopes['ch:ntv'].live, '#445566');
  same('export: scoped accent', parsed.scopes['ch:ntv'].accent, '#d0c0ff');
  same('export: folder', parsed.folders.ntv, 'news');

  var fresh = api.create(null);
  var result = fresh.importJSON(text);
  truthy('import: ok', result.ok);
  same('import: tokens count', result.tokens, 1);
  same('import: scopes count', result.scopes, 2);
  same('import: folders count', result.folders, 1);
  same('import: live', fresh.get('live'), '#112233');
  same('import: scope', fresh.getScopeOverride('ch:ntv').live, '#445566');
  same('import: scoped accent', fresh.getScopeOverride('ch:ntv').accent, '#d0c0ff');
  same('import: folder', fresh.getChannelFolder('ntv'), 'news');

  truthy('import заменяет', fresh.set('ink', '#abcdef'));
  var empty = fresh.importJSON('{"v":1,"tokens":{}}');
  truthy('import пустой ok', empty.ok);
  same('import вернул ink', fresh.get('ink'), '#f2e5cc');
  same('import убрал scope', fresh.getScopeOverride('ch:ntv'), null);
  same('import убрал folder', fresh.getChannelFolder('ntv'), '');

  var guard = api.create(null);
  truthy('guard live', guard.set('live', '#111111'));
  var bad = [
    ['пустая строка', ''],
    ['битый JSON', '{'],
    ['массив', '[]'],
    ['чужая версия', '{"v":2,"tokens":{}}'],
    ['битый токен', '{"v":1,"tokens":{"accent":"nope"}}'],
    ['битый scope', '{"v":1,"scopes":{"bogus":{}}}'],
    ['битая папка', '{"v":1,"folders":{"ntv":""}}']
  ];
  var index;
  for (index = 0; index < bad.length; index++) {
    falsy('import отклонён: ' + bad[index][0], guard.importJSON(bad[index][1]).ok);
    same('import атомарен: ' + bad[index][0], guard.get('live'), '#111111');
  }

  var contrastBad = guard.importJSON('{"v":1,"tokens":{"ink":"#123456"}}');
  falsy('import: контраст отклонён', contrastBad.ok);
  same('import: причина контраст', contrastBad.error, 'contrast');
  truthy('import: есть причины',
    !!contrastBad.failures && contrastBad.failures.length > 0);
  same('import: контраст атомарен', guard.get('live'), '#111111');
  truthy('import: force принимает контраст',
    guard.importJSON('{"v":1,"tokens":{"ink":"#123456"}}', true).ok);
  same('import: force применил', guard.get('ink'), '#123456');

  var scopedBad = guard.importJSON(
    '{"v":1,"tokens":{},"scopes":{"ch:x":{"accent":"#112233"}}}'
  );
  falsy('import: scoped accent с плохим контрастом отклонён', scopedBad.ok);
  same('import: scoped accent причина', scopedBad.error, 'contrast');
  truthy('import: scoped accent force',
    guard.importJSON(
      '{"v":1,"tokens":{},"scopes":{"ch:x":{"accent":"#112233"}}}',
      true
    ).ok);

  var scopedOk = guard.importJSON(
    '{"v":1,"tokens":{},"scopes":{"ch:x":{"accent":"#d0c0ff","live":"#445566"}}}'
  );
  truthy('import: scoped accent принят', scopedOk.ok);
  same('import: scoped accent count', scopedOk.scopes, 2);
  same('import: scoped accent', guard.getScopeOverride('ch:x').accent, '#d0c0ff');
  same('import: scoped live', guard.getScopeOverride('ch:x').live, '#445566');

  var unknown = guard.importJSON('{"v":1,"tokens":{"nope":"#123456"},"scopes":{},"folders":{}}');
  truthy('import: неизвестный токен принят', unknown.ok);
  same('import: неизвестный токен count', unknown.tokens, 0);

  var imm = guard.importJSON('{"v":1,"tokens":{"soot":"#123456"}}');
  truthy('import: soot принят', imm.ok);
  same('import: soot count', imm.tokens, 0);
  same('import: soot цел', guard.get('soot'), '#000000');
}

function testSubscribe(env) {
  var api = env.api;
  var theme = api.create(null);
  var seen = 0;
  var off = theme.subscribe(function () { seen++; });

  truthy('set', theme.set('live', '#112233'));
  same('подписка: set', seen, 1);
  same('scope', theme.setScopeOverride('ch:x', { live: '#445566' }), 1);
  same('подписка: scope', seen, 2);
  truthy('preset', theme.applyPreset('moss'));
  same('подписка: preset', seen, 3);
  truthy('import', theme.importJSON('{"v":1,"tokens":{}}').ok);
  same('подписка: import', seen, 4);

  same('scope перед resetAll', theme.setScopeOverride('ch:x', { live: '#123456' }), 1);
  truthy('папка перед resetAll', theme.setChannelFolder('ntv', 'news'));
  truthy('resetAll', theme.resetAll());
  same('подписка: resetAll', seen, 7);
  same('resetAll убрал scope', theme.getScopeOverride('ch:x'), null);
  same('resetAll убрал папку', theme.getChannelFolder('ntv'), '');

  off();
  truthy('set после off', theme.set('ink', '#dddddd'));
  same('подписка: off', seen, 7);

  var after = 0;
  theme.subscribe(function () { throw new Error('booom'); });
  theme.subscribe(function () { after++; });
  truthy('set с падающим подписчиком', theme.set('ink', '#cccccc'));
  same('второй подписчик жив', after, 1);

  falsy('subscribe мусора возвращает функцию', !theme.subscribe(null));
}

function testContrast(env) {
  var api = env.api;
  var theme = api.create(null);

  same('CONTRAST: пороги', api.CONTRAST, { body: 4.5, focus: 3 });
  same('SCOPE_LOCKED пуст',
    api.SCOPE_LOCKED && api.SCOPE_LOCKED.length, 0);

  truthy('contrastReport: дефолты проходят', api.contrastReport({}).ok);
  truthy('contrastReport: soot не подменить',
    api.contrastReport({ soot: '#ffffff' }).ok);

  var report = api.contrastReport({ ink: '#123456' });
  falsy('contrastReport: тёмная краска', report.ok);
  same('contrastReport: 4 пары тела', report.failures.length, 4);
  same('contrastReport: первая пара',
    report.failures.length > 0 ?
      report.failures[0].kind + ':' + report.failures[0].fg + '/' +
        report.failures[0].bg : 'none', 'body:ink/soot');
  near('contrastReport: порог тела',
    report.failures.length > 0 ? report.failures[0].min : 0, 4.5, 1e-12);

  var focus = api.contrastReport({ accent: '#112233' });
  falsy('contrastReport: тёмный фокус', focus.ok);
  same('contrastReport: 3 нарушения', focus.failures.length, 3);
  same('contrastReport: kind фокуса',
    focus.failures.length > 2 ? focus.failures[2].kind : 'none', 'focus');
  near('contrastReport: порог фокуса',
    focus.failures.length > 2 ? focus.failures[2].min : 0, 3, 1e-12);

  var checkBad = theme.canSet('ink', '#123456');
  falsy('canSet: тёмная краска', checkBad.ok);
  truthy('canSet: причины', checkBad.failures.length > 0);
  same('canSet: состояние цело', theme.get('ink'), '#f2e5cc');
  truthy('canSet: светлая краска', theme.canSet('ink', '#dddddd').ok);
  same('canSet: без причин', theme.canSet('ink', '#dddddd').failures, []);
  same('canSet: неизменяемый', theme.canSet('soot', '#ffffff').error, 'immutable');
  same('canSet: чужой токен', theme.canSet('nope', '#ffffff').error, 'token');
  same('canSet: битый hex', theme.canSet('ink', 'red').error, 'hex');

  var events = 0;
  theme.subscribe(function () { events++; });
  falsy('set: контраст отклонён', theme.set('ink', '#123456'));
  same('set: отклонение не шлёт событие', events, 0);
  same('set: состояние цело', theme.get('ink'), '#f2e5cc');
  truthy('set: force принимает', theme.set('ink', '#123456', true));
  same('set: force применил', theme.get('ink'), '#123456');
  falsy('validate: нарушение видно', theme.validate().ok);
  truthy('set: исправление разрешено', theme.set('ink', '#dddddd'));
  truthy('validate: исправлено', theme.validate().ok);

  var checkScope = theme.canSetScope('ch:x', { ink: '#123456' });
  falsy('canSetScope: тёмная краска', checkScope.ok);
  same('canSetScope: scope в причине',
    checkScope.failures.length > 0 ? checkScope.failures[0].scope : 'none', 'ch:x');
  same('setScopeOverride: контраст отклонён',
    theme.setScopeOverride('ch:x', { ink: '#123456' }), -1);
  same('setScopeOverride: состояние цело', theme.getScopeOverride('ch:x'), null);

  same('scope: accent с плохим контрастом',
    theme.setScopeOverride('ch:x', { accent: '#112233' }), -1);
  truthy('canSetScope: accent причины',
    theme.canSetScope('ch:x', { accent: '#112233' }).failures.length > 0);
  same('scope folder: accent с плохим контрастом',
    theme.setScopeOverride('folder:news', { accent: '#112233' }), -1);
  same('scope folder: accent принят',
    theme.setScopeOverride('folder:news', { accent: '#d0c0ff' }), 1);
  same('scoped folder accent применён',
    theme.resolve('folder:news').accent, '#d0c0ff');
  same('scope: тёмный фокус при светлом accentInk',
    theme.setScopeOverride('ch:z', {
      accent: '#112233',
      accentInk: '#ffffff'
    }), -1);
  same('scope: accent принят',
    theme.setScopeOverride('ch:x', { accent: '#d0c0ff' }), 1);
  same('scoped accent применён', theme.resolve('ch:x').accent, '#d0c0ff');
  same('scope: только soot не меняет',
    theme.setScopeOverride('ch:x', { soot: '#123456' }), 0);
  same('scoped accent цел', theme.resolve('ch:x').accent, '#d0c0ff');
  same('scope: валидная карта принята',
    theme.setScopeOverride('ch:x', { ink: '#dddddd' }), 1);
  truthy('validate scope ок', theme.validate('ch:x').ok);
  same('validate: битый scope', theme.validate('bogus').error, 'scope');

  same('scope: force контраст',
    theme.setScopeOverride('ch:y', { ink: '#123456' }, true), 1);
  falsy('validate: грязный scope виден', theme.validate().ok);
  same('validate: scope в отчёте',
    theme.validate().failures.length > 0 ?
      theme.validate().failures[0].scope : 'none', 'ch:y');
  truthy('clear грязного scope', theme.clearScopeOverride('ch:y'));
  truthy('validate: после clear', theme.validate().ok);

  truthy('accent global', theme.set('accent', '#c8b0ff'));
  same('scope с accent и live',
    theme.setScopeOverride('ch:x', {
      accent: '#e0d0ff',
      live: '#445566'
    }), 2);
  same('scoped accent применён', theme.resolve('ch:x').accent, '#e0d0ff');
  same('scoped live применён', theme.resolve('ch:x').live, '#445566');

  var presets = api.create(null);
  same('preset: scope ink 808080',
    presets.setScopeOverride('ch:x', { ink: '#808080' }), 1);
  falsy('preset: контраст отклонён', presets.applyPreset('bone'));
  same('preset: состояние цело', presets.get('ink'), '#f2e5cc');
  truthy('preset: force принимает', presets.applyPreset('bone', true));
  same('preset: force применил', presets.get('ink'), '#fff8ea');

  var recover = api.create(null);
  truthy('recover: force тёмная краска', recover.set('ink', '#123456', true));
  truthy('recover: несвязанная правка разрешена',
    recover.set('live', '#112233'));
  truthy('recover: возврат краски разрешён', recover.set('ink', '#dddddd'));
  truthy('recover: чисто', recover.validate().ok);
}

function testWheel(env) {
  var api = env.api;

  var wheel = api.createColorWheel({ size: 64, h: 120, s: 0.5, v: 0.5 });
  same('wheel: size', wheel.size, 64);
  same('wheel: h', wheel.hsv().h, 120);
  near('wheel: s', wheel.hsv().s, 0.5, 1e-12);
  near('wheel: v', wheel.hsv().v, 0.5, 1e-12);
  same('wheel: hex', wheel.hex(), api.hsvToHex(120, 0.5, 0.5));
  same('wheel: size clamp низ', api.createColorWheel({ size: 5 }).size, 32);
  same('wheel: size clamp верх', api.createColorWheel({ size: 5000 }).size, 1024);

  truthy('RIGHT', wheel.key(api.WHEEL_KEYS.RIGHT));
  near('RIGHT +4', wheel.hsv().h, 124, 1e-9);
  truthy('LEFT', wheel.key(api.WHEEL_KEYS.LEFT));
  near('LEFT -4', wheel.hsv().h, 120, 1e-9);
  truthy('UP', wheel.key(api.WHEEL_KEYS.UP));
  near('UP +0.04', wheel.hsv().s, 0.54, 1e-9);
  truthy('DOWN', wheel.key(api.WHEEL_KEYS.DOWN));
  near('DOWN -0.04', wheel.hsv().s, 0.5, 1e-9);
  truthy('CH+', wheel.key(api.WHEEL_KEYS.CHANNEL_UP));
  near('CH+ value', wheel.hsv().v, 0.54, 1e-9);
  truthy('CH-', wheel.key(api.WHEEL_KEYS.CHANNEL_DOWN));
  near('CH- value', wheel.hsv().v, 0.5, 1e-9);

  wheel.setSaturation(0.98);
  wheel.key(api.WHEEL_KEYS.UP);
  wheel.key(api.WHEEL_KEYS.UP);
  near('saturation clamp', wheel.hsv().s, 1, 1e-12);
  wheel.setSaturation(0.02);
  wheel.key(api.WHEEL_KEYS.DOWN);
  near('saturation clamp 0', wheel.hsv().s, 0, 1e-12);
  wheel.setValue(0.98);
  wheel.key(api.WHEEL_KEYS.CHANNEL_UP);
  near('value clamp', wheel.hsv().v, 1, 1e-12);
  wheel.setValue(0.02);
  wheel.key(api.WHEEL_KEYS.CHANNEL_DOWN);
  near('value clamp 0', wheel.hsv().v, 0, 1e-12);

  wheel.setHue(2);
  wheel.key(api.WHEEL_KEYS.LEFT);
  near('hue wrap', wheel.hsv().h, 358, 1e-9);

  same('wheel: неизвестная клавиша', wheel.key(999), false);

  var picked = null;
  var cancelled = 0;
  var changes = [];
  var picker = api.createColorWheel({
    h: 210,
    s: 0.7,
    v: 0.8,
    onChange: function (hex) { changes.push(hex); },
    onPick: function (hex, hsv) { picked = { hex: hex, hsv: hsv }; },
    onCancel: function () { cancelled++; }
  });

  truthy('OK', picker.key(api.WHEEL_KEYS.ENTER));
  truthy('onPick вызван', !!picked);
  same('onPick hex', picked.hex, api.hsvToHex(210, 0.7, 0.8));
  near('onPick h', picked.hsv.h, 210, 1e-12);
  near('onPick s', picked.hsv.s, 0.7, 1e-12);
  near('onPick v', picked.hsv.v, 0.8, 1e-12);
  truthy('BACK', picker.key(api.WHEEL_KEYS.BACK));
  same('onCancel вызван', cancelled, 1);
  truthy('ESC', picker.key(api.WHEEL_KEYS.ESC));
  truthy('BACKSPACE', picker.key(api.WHEEL_KEYS.BACKSPACE));
  same('onCancel трижды', cancelled, 3);

  same('onChange: старт', changes.length, 0);
  picker.setHue(0);
  same('onChange: setHue', changes.length, 1);
  same('onChange: hex', changes[0], api.hsvToHex(0, 0.7, 0.8));
  picker.setHsv(240, 1, 1, true);
  same('onChange: silent', changes.length, 1);
  picker.setSaturation(0.5);
  picker.setValue(0.5);
  same('onChange: setSaturation/setValue', changes.length, 3);

  falsy('draw без canvas', api.createColorWheel({}).draw());

  var canvas = env.doc.createElement('canvas');
  canvas.width = 48;
  canvas.height = 48;
  var valueCanvas = env.doc.createElement('canvas');
  valueCanvas.width = 56;
  valueCanvas.height = 48;
  var drawn = api.createColorWheel({
    size: 48,
    canvas: canvas,
    valueCanvas: valueCanvas,
    h: 0,
    s: 0,
    v: 0.5
  });
  truthy('draw', drawn.draw());
  truthy('draw: ImageData', canvas._log.imageData > 0);
  truthy('draw: putImageData', canvas._log.put > 0);
  truthy('draw: маркер', canvas._log.strokes >= 2);
  truthy('draw: затемнение value', canvas._log.clips > 0);
  truthy('draw: градиент value', valueCanvas._log.gradients > 0);
  same('draw: два addColorStop', valueCanvas._log.stops, 2);

  drawn.draw();
  same('draw: база закеширована', canvas._log.imageData, 1);

  var arcs = canvas._log.arcs;
  var lastArc = arcs[0];
  near('маркер s=0: x центра', lastArc.x, 24, 0.01);
  near('маркер s=0: y центра', lastArc.y, 24, 0.01);

  var arcCount = canvas._log.arcs.length;
  drawn.key(api.WHEEL_KEYS.RIGHT);
  truthy('key перерисовал колесо', canvas._log.arcs.length > arcCount);
  near('key сдвинул маркер', drawn.hsv().h, 4, 1e-9);

  var noContext = {
    width: 32,
    height: 32,
    getContext: function () { return null; }
  };
  falsy('draw без 2d-контекста',
    api.createColorWheel({ canvas: noContext }).draw());

  var container = {
    children: [],
    appendChild: function (element) {
      element.parentNode = container;
      container.children.push(element);
    }
  };
  var mounted = api.createColorWheel({ size: 48 });
  truthy('mount', mounted.mount(container, env.doc));
  same('mount: два canvas', container.children.length, 2);
  same('mount: класс колеса', container.children[0].className, 'orb-wheel-canvas');
  same('mount: размер', container.children[0].width, 48);
  same('mount: класс value', container.children[1].className, 'orb-wheel-value');
  truthy('mount: нарисовано', container.children[0]._log.put > 0);
  falsy('mount без контейнера', mounted.mount(null, env.doc));
}

function testEs5(source) {
  check(source.indexOf('=>') < 0, 'ES5: нет стрелок');
  check(!/(^|[^\w$])(let|const)\s+[A-Za-z_$]/.test(source), 'ES5: нет let/const');
  check(!/\bclass\s+[A-Za-z_$]/.test(source), 'ES5: нет class');
  check(source.indexOf('`') < 0, 'ES5: нет шаблонных строк');
  check(!/\bPromise\b/.test(source), 'ES5: нет Promise');
  check(!/\bnew\s+Map\b/.test(source), 'ES5: нет Map');
  check(!/\bnew\s+Set\b/.test(source), 'ES5: нет Set');
  check(source.indexOf('Object.assign') < 0, 'ES5: нет Object.assign');
  check(source.indexOf('Number.isFinite') < 0, 'ES5: нет Number.isFinite');
  check(source.indexOf('Array.from') < 0, 'ES5: нет Array.from');
}

/* ---------------------------------------------------------------
   Набор
   --------------------------------------------------------------- */

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];

  var env = makeEnv(source);
  testModuleShape(env);
  testColorMath(env);
  testTokenRegistry(env);
  testImmutable(env);
  testScopes(env);
  testPrecedence(env);
  testPersistence(source);
  testStylesheet(env);
  testApply(env);
  testAccentClones(env);
  testPresets(env);
  testImportExport(env);
  testSubscribe(env);
  testContrast(env);
  testWheel(env);
  testEs5(source);

  return {
    passed: passed,
    failed: failed,
    checks: checks,
    failures: failures.slice(0)
  };
}

function printSummary(result) {
  console.log('');
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', total: ' + result.checks);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * Саботаж: каждая мутация — одна точечная правка исходника. Если после неё
 * набор остался зелёным, значит проверки не проверяют это место.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'soot перестал быть чёрным',
    search: "    { key: 'soot', label: 'Сажа', group: 'ground', role: 'Земля, видео, letterbox, OLED', default: '#000000', immutable: true },",
    replace: "    { key: 'soot', label: 'Сажа', group: 'ground', role: 'Земля, видео, letterbox, OLED', default: '#111111', immutable: true },"
  },
  {
    name: 'set разрешает soot',
    search: "        if (!isToken(token) || isImmutable(token)) { return false; }\n        hex = normalizeHex(value);",
    replace: "        if (!isToken(token)) { return false; }\n        hex = normalizeHex(value);"
  },
  {
    name: 'reset разрешает soot',
    search: "        if (!isToken(token) || isImmutable(token)) { return false; }\n        if (hasOwn(state.tokens, token)) { delete state.tokens[token]; }",
    replace: "        if (!isToken(token)) { return false; }\n        if (hasOwn(state.tokens, token)) { delete state.tokens[token]; }"
  },
  {
    name: 'папка не применяется',
    search: "    if (parent && scopes && hasOwn(scopes, parent.key)) {\n      applyScopeTokens(out, scopes[parent.key]);\n    }",
    replace: "    if (false && parent && scopes && hasOwn(scopes, parent.key)) {\n      applyScopeTokens(out, scopes[parent.key]);\n    }"
  },
  {
    name: 'папка побеждает канал',
    search: "    if (scopes && hasOwn(scopes, parsed.key)) {\n      applyScopeTokens(out, scopes[parsed.key]);\n    }\n\n    out.soot = DEFAULTS.soot;",
    replace: "    if (scopes && hasOwn(scopes, parsed.key)) {\n      applyScopeTokens(out, scopes[parsed.key]);\n    }\n    if (parent && scopes && hasOwn(scopes, parent.key)) {\n      applyScopeTokens(out, scopes[parent.key]);\n    }\n\n    out.soot = DEFAULTS.soot;"
  },
  {
    name: 'класс токена без kebab-case',
    search: "      if (ch >= 'A' && ch <= 'Z') {\n        out = out + '-' + String.fromCharCode(ch.charCodeAt(0) + 32);",
    replace: "      if (false) {\n        out = out + '-' + String.fromCharCode(ch.charCodeAt(0) + 32);"
  },
  {
    name: 'scope id не кодируется',
    search: "      if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '-') {\n        out = out + ch;",
    replace: "      if (true) {\n        out = out + ch;"
  },
  {
    name: 'scope-правила не генерируются',
    search: "      appendTokenRules(\n        lines,\n        resolveState(overrides, scopes, folders, key),\n        '.' + scopeClass(key) + ' '\n      );",
    replace: "      void 0;"
  },
  {
    name: 'apply дублирует style',
    search: "        if (typeof target.getElementById === 'function') {\n          try {\n            el = target.getElementById(STYLE_ID);",
    replace: "        if (false) {\n          try {\n            el = target.getElementById(STYLE_ID);"
  },
  {
    name: 'apply не пишет CSS',
    search: "        writeSheet(el, target);\n        styleEl = el;",
    replace: "        void 0;\n        styleEl = el;"
  },
  {
    name: 'insertRule больше не используется',
    search: "      if (sheet && typeof sheet.insertRule === 'function' &&",
    replace: "      if (false && typeof sheet.insertRule === 'function' &&"
  },
  {
    name: 'storage не сохраняет',
    search: "        storage.setItem(key, api.exportJSON());",
    replace: "        void 0;"
  },
  {
    name: 'папка канала не сохраняется',
    search: "        if (changed) { commit(); }",
    replace: "        if (false) { commit(); }"
  },
  {
    name: 'загрузка игнорирует токены',
    search: "      entry = sanitizeHexMap(parsed.tokens, false);\n      if (entry.ok) { state.tokens = entry.map; }",
    replace: "      entry = sanitizeHexMap(parsed.tokens, false);\n      if (false) { state.tokens = entry.map; }"
  },
  {
    name: 'загрузка не проверяет версию',
    search: "      if (!parsed || typeof parsed !== 'object' || isArray(parsed) ||\n          parsed.v !== SCHEMA) {\n        return;\n      }",
    replace: "      if (!parsed || typeof parsed !== 'object' || isArray(parsed)) {\n        return;\n      }"
  },
  {
    name: 'импорт не проверяет версию',
    search: "        if (parsed.v !== SCHEMA) {\n          return { ok: false, error: 'version' };\n        }",
    replace: "        if (false) {\n          return { ok: false, error: 'version' };\n        }"
  },
  {
    name: 'импорт пропускает битое значение',
    search: "      if (!hex) {\n        if (strict) { return { ok: false, error: 'value:' + key }; }\n        continue;\n      }",
    replace: "      if (!hex) {\n        if (false) { return { ok: false, error: 'value:' + key }; }\n        continue;\n      }"
  },
  {
    name: 'последний сектор HSV врёт',
    search: "    } else {\n      red = chroma;\n      blue = x;\n    }",
    replace: "    } else {\n      red = chroma;\n      blue = 0;\n    }"
  },
  {
    name: 'тон не нормализуется в 0..360',
    search: "    hue = hue % 360;\n    if (hue < 0) { hue = hue + 360; }",
    replace: "    hue = hue % 360;"
  },
  {
    name: 'clamp01 не ограничивает',
    search: "  function clamp01(value) {\n    return clampNumber(value, 0, 1);\n  }",
    replace: "  function clamp01(value) {\n    return Number(value);\n  }"
  },
  {
    name: 'OK не забирает цвет',
    search: "      case WHEEL_KEYS.ENTER:\n        this.pick();\n        return true;",
    replace: "      case WHEEL_KEYS.ENTER:\n        this.hex();\n        return true;"
  },
  {
    name: 'RIGHT крутит тон назад',
    search: "      case WHEEL_KEYS.RIGHT:\n        this.setHue(this.h + WHEEL_STEPS.hue);",
    replace: "      case WHEEL_KEYS.RIGHT:\n        this.setHue(this.h - WHEEL_STEPS.hue);"
  },
  {
    name: 'CH+ не меняет яркость',
    search: "      case WHEEL_KEYS.CHANNEL_UP:\n        this.setValue(this.v + WHEEL_STEPS.value);\n        return true;",
    replace: "      case -1:\n        this.setValue(this.v + WHEEL_STEPS.value);\n        return true;"
  },
  {
    name: 'пресет не очищает старые override',
    search: "        preset = PRESETS[name];\n        next = makeMap();",
    replace: "        preset = PRESETS[name];"
  },
  {
    name: 'resetAll не чистит scopes',
    search: "        state.tokens = makeMap();\n        state.scopes = makeMap();\n        state.folders = makeMap();",
    replace: "        state.tokens = makeMap();\n        state.folders = makeMap();"
  },
  {
    name: 'яркость WCAG считается неверно',
    search: "    return 0.2126 * luminanceChannel(rgb.r) +",
    replace: "    return 0.7126 * luminanceChannel(rgb.r) +"
  },
  {
    name: 'sanitize scope отбрасывает accent',
    search: "      if (!isToken(key) || isImmutable(key)) { continue; }\n      hex = normalizeHex(map[key]);\n      if (!hex) {",
    replace: "      if (!isToken(key) || isImmutable(key) || key === 'accent') { continue; }\n      hex = normalizeHex(map[key]);\n      if (!hex) {"
  },
  {
    name: 'resolve отбрасывает scoped accent',
    search: "      if (!isToken(key) || isImmutable(key)) { continue; }\n      hex = normalizeHex(map[key]);\n      if (hex) { out[key] = hex; }",
    replace: "      if (!isToken(key) || isImmutable(key) || key === 'accent') { continue; }\n      hex = normalizeHex(map[key]);\n      if (hex) { out[key] = hex; }"
  },
  {
    name: 'колесо не перерисовывается после клавиши',
    search: "    if (!silent) { this.emitChange(); }\n    if (this.canvas) { this.draw(); }",
    replace: "    if (!silent) { this.emitChange(); }"
  },
  {
    name: 'set игнорирует контраст',
    search: "        );\n        if (fresh.length > 0 && force !== true) { return false; }\n        state.tokens = next;",
    replace: "        );\n        if (false) { return false; }\n        state.tokens = next;"
  },
  {
    name: 'preset игнорирует контраст',
    search: "        /* пресет не должен молча ухудшать контраст */\n        if (fresh.length > 0 && force !== true) { return false; }",
    replace: "        /* пресет не должен молча ухудшать контраст */\n        if (false) { return false; }"
  },
  {
    name: 'scope игнорирует контраст',
    search: "        if (fresh.length > 0 && force !== true) { return -1; }",
    replace: "        if (false) { return -1; }"
  },
  {
    name: 'import игнорирует контраст',
    search: "        if (fresh.length > 0 && force !== true) {\n          return { ok: false, error: 'contrast', failures: fresh };\n        }",
    replace: "        if (false) {\n          return { ok: false, error: 'contrast', failures: fresh };\n        }"
  },
  {
    name: 'порог тела отключён',
    search: "      if (ratio < BODY_MIN) {\n        failures.push({\n          kind: 'body',",
    replace: "      if (ratio < 0) {\n        failures.push({\n          kind: 'body',"
  },
  {
    name: 'порог фокуса отключён',
    search: "      if (ratio < FOCUS_MIN) {\n        failures.push({\n          kind: 'focus',",
    replace: "      if (ratio < 0) {\n        failures.push({\n          kind: 'focus',"
  },
  {
    name: 'scope не помечает нарушение',
    search: "        report.failures[inner].scope = keys[index];",
    replace: "        void 0;"
  },
  {
    name: 'старые нарушения блокируют правку',
    search: "      if (!hasOwn(seen, failureKey(after[index]))) {",
    replace: "      if (true) {"
  },
  {
    name: 'canSet всегда разрешает',
    search: "        return { ok: fresh.length === 0, failures: fresh };",
    replace: "        return { ok: true, failures: fresh };"
  },
  {
    name: 'contrastReport игнорирует override',
    search: "    return validateResolved(globalTokens(overrides));",
    replace: "    return validateResolved(globalTokens());"
  },
  {
    name: 'SCOPE_LOCKED снова запирает accent',
    search: "    SCOPE_LOCKED: [],",
    replace: "    SCOPE_LOCKED: ['accent'],"
  },
  {
    name: 'scope теряет accent при разрешении',
    search: "    if (scopes && hasOwn(scopes, parsed.key)) {\n      applyScopeTokens(out, scopes[parsed.key]);\n    }\n\n    out.soot = DEFAULTS.soot;",
    replace: "    if (scopes && hasOwn(scopes, parsed.key)) {\n      applyScopeTokens(out, scopes[parsed.key]);\n    }\n\n    out.accent = DEFAULTS.accent;\n    out.soot = DEFAULTS.soot;"
  },
  {
    name: 'scope-карты не проверяются на контраст',
    search: "    for (index = 0; index < keys.length; index++) {\n      report = validateResolved(",
    replace: "    for (index = 0; index < 0; index++) {\n      report = validateResolved("
  },
  {
    name: 'клоны статических правил не пишутся',
    search: "    if (!doc || !sheet || !accent || accent === DEFAULTS.accent) { return; }",
    replace: "    if (true) { return; }"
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
  var summary = runSuite(source);
  printSummary(summary);
  console.log('RESULT: ' + (summary.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(summary.failed === 0 ? 0 : 1);
}
