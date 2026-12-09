/*
 * js/theme.js — Orbit IPTV: темизация «НОЧНАЯ ПЕЧАТЬ».
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, один глобал, без зависимостей.
 *
 * Направление (docs/DESIGN.md) не заменяется, а параметризуется:
 * тёплый чёрный грунт, костяная краска, сирень фокуса, янтарь эфира.
 * Шесть исторических токенов сохраняют роли:
 *
 *   soot   -> soot       #000000  земля, видео, letterbox, OLED (НЕИЗМЕНЯЕМ)
 *   peat   -> surface    #171009  поверхности
 *   flesh  -> ink        #F2E5CC  основной текст
 *   husk   -> inkDim     #9C876D  вторичный текст
 *   sprout -> accent     #C89BF0  фокус/выбор
 *   tally  -> live       #FFB454  «сейчас в эфире»
 *
 * API (window.OrbitTheme):
 *
 *   create(storage, options) -> instance
 *       storage — { getItem, setItem, removeItem } или null (только память);
 *       options — { key: 'orbit.theme.v1' }.
 *
 *   instance:
 *     get(token)                  -> hex (всегда #000000 для soot)
 *     set(token, hex, force?)     -> boolean; soot/битый hex/контраст — false
 *     canSet(token, hex)          -> {ok, failures}; error: token|immutable|hex
 *     reset(token)                -> boolean; вернуть токен к дефолту
 *     resetAll()                  -> boolean; дефолты, без scope-ов и папок
 *     tokens()                    -> { token: hex } — глобальная карта
 *     validate(scope?)            -> {ok, failures} по контрасту (error: scope)
 *     applyPreset(name, force?)   -> boolean; меняет только глобальные токены
 *     setScopeOverride(scope,map,force?) -> число пар, -1 для битого scope/контраста
 *     canSetScope(scope, map)     -> {ok, failures, count}; error: scope|tokens
 *     getScopeOverride(scope)     -> копия карты или null
 *     clearScopeOverride(scope)   -> boolean
 *     scopeKeys()                 -> ['folder:...', 'ch:...'] в порядке каскада
 *     setChannelFolder(ch, folder)-> boolean; folder '' убирает связь
 *     getChannelFolder(ch)        -> id папки или ''
 *     resolve(scope, parent?)     -> полная карта: global -> folder -> ch
 *     scopeClass(scope)           -> 'orb-scope-ch-ntv' или ''
 *     stylesheet()                -> сгенерированный CSS (без CSS-переменных)
 *     apply(document)             -> boolean; <style id="orbit-theme"> в head
 *     detach(document)            -> boolean; убрать <style>, состояние цело
 *     exportJSON()                -> строка {v,tokens,scopes,folders}
 *     importJSON(text, force?)    -> {ok:true,...} | {ok:false,error}
 *     subscribe(fn)               -> функция отписки
 *     snapshot()                  -> {tokens,overrides,scopes,folders}
 *     version, storageKey
 *
 *   Контраст проверяется при редактировании: тело 4.5:1
 *   (ink/inkDim на soot/surface/surfaceAlt/surfaceDeep, accentInk на accent),
 *   фокус 3:1 (accent на soot/surface). set/applyPreset/importJSON и
 *   setScopeOverride отвергают нарушение, пока не передан force=true.
 *   canSet/canSetScope/validate показывают причины без изменения состояния.
 *
 *   Scope-ключи: 'ch:<id>' и 'folder:<id>'. Приоритет: канал > папка > глобал.
 *   accent (фокус) тоже переопределяется в папке/канале; каждый разрешённый
 *   scope обязан пройти фокусный порог 3:1 (ROADMAP §9).
 *   Папка канала задаётся setChannelFolder(); resolve(scope, parentScope)
 *   позволяет передать папку явно.
 *
 *   Чистая математика (тестируется без DOM):
 *     normalizeHex, hexToRgb, rgbToHex, rgbToHsv, hsvToRgb,
 *     hexToHsv, hsvToHex, relativeLuminance, contrastRatio,
 *     tokenClass, scopeClass, wheelPoint, pointToHsv.
 *
 *   CSS (генерируется в <style> через CSSStyleSheet.insertRule,
 *   никаких var(--)):
 *     .orb-<token>       { color }
 *     .orb-bg-<token>    { background-color }
 *     .orb-bd-<token>    { border-color }
 *     .orb-scope-ch-x .orb-<token>  и .orb-scope-folder-y .orb-<token>
 *   Правила папок идут раньше правил каналов: при равной специфичности
 *   канал побеждает и в случае вложенных scope-контейнеров.
 *
 *   Колесо (window.OrbitColorWheel === OrbitTheme.ColorWheel):
 *     new OrbitTheme.ColorWheel({ size, h, s, v, canvas, valueCanvas,
 *                                 onChange, onPick, onCancel, document })
 *     setHsv/setHue/setSaturation/setValue, hsv(), hex(), key(code),
 *     pick(), cancel(), draw(), mount(container, document?)
 *     Стрелки: LEFT/RIGHT — тон, UP/DOWN — насыщенность,
 *     CH+ / CH- (33/34) — яркость, OK (13) — взять, BACK (461/27/8) — отмена.
 *
 * Хранение: ключ 'orbit.theme.v1', схема {"v":1,"tokens":{...},
 * "scopes":{...},"folders":{...}}. Битый JSON, чужая версия и мусорные
 * значения молча игнорируются; ошибки storage не бросаются.
 *
 * Проверки: node tests/theme.test.js ./js/theme.js
 * Саботаж:  node tests/theme.test.js ./js/theme.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.theme.v1';
  var STYLE_ID = 'orbit-theme';
  var TWO_PI = Math.PI * 2;
  var MAX_SCOPE_ID = 120;

  /* ============================================================
     Мелкие помощники (ES5, без прототипных методов у user-данных)
     ============================================================ */

  function makeMap() {
    return Object.create(null);
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function copyMap(map) {
    var out = makeMap();
    var key;
    if (!map) { return out; }
    for (key in map) {
      if (hasOwn(map, key)) { out[key] = map[key]; }
    }
    return out;
  }

  function copyScopes(scopes) {
    var out = makeMap();
    var key;
    if (!scopes) { return out; }
    for (key in scopes) {
      if (hasOwn(scopes, key)) { out[key] = copyMap(scopes[key]); }
    }
    return out;
  }

  function clampNumber(value, min, max) {
    var number = Number(value);
    if (!isFinite(number)) { return min; }
    if (number < min) { return min; }
    if (number > max) { return max; }
    return number;
  }

  function clamp01(value) {
    return clampNumber(value, 0, 1);
  }

  function toSize(value, fallback) {
    var number = Math.round(Number(value));
    if (!isFinite(number)) { return fallback; }
    if (number < 32) { return 32; }
    if (number > 1024) { return 1024; }
    return number;
  }

  function nowText(value) {
    return typeof value === 'string' ? value : '';
  }

  /* ============================================================
     Цветовая математика
     ============================================================ */

  function normalizeHex(value) {
    var text;
    if (typeof value !== 'string') { return ''; }
    text = value.trim();
    if (text.charAt(0) === '#') { text = text.substring(1); }
    if (text.length === 3) {
      if (!/^[0-9a-fA-F]{3}$/.test(text)) { return ''; }
      text = text.charAt(0) + text.charAt(0) +
        text.charAt(1) + text.charAt(1) +
        text.charAt(2) + text.charAt(2);
    }
    if (!/^[0-9a-fA-F]{6}$/.test(text)) { return ''; }
    return '#' + text.toLowerCase();
  }

  function hexToRgb(value) {
    var hex = normalizeHex(value);
    if (!hex) { return null; }
    return {
      r: parseInt(hex.substring(1, 3), 16),
      g: parseInt(hex.substring(3, 5), 16),
      b: parseInt(hex.substring(5, 7), 16)
    };
  }

  function toHexChannel(value) {
    var number = Math.round(Number(value));
    var text;
    if (!isFinite(number)) { number = 0; }
    if (number < 0) { number = 0; }
    if (number > 255) { number = 255; }
    text = number.toString(16);
    return text.length < 2 ? '0' + text : text;
  }

  function rgbToHex(r, g, b) {
    return '#' + toHexChannel(r) + toHexChannel(g) + toHexChannel(b);
  }

  function toByte(value) {
    var number = Number(value);
    if (!isFinite(number)) { return 0; }
    if (number < 0) { return 0; }
    if (number > 255) { return 255; }
    return number;
  }

  function normalizeHue(value) {
    var hue = Number(value);
    if (!isFinite(hue)) { return 0; }
    hue = hue % 360;
    if (hue < 0) { hue = hue + 360; }
    return hue;
  }

  function rgbToHsv(r, g, b) {
    var red = toByte(r);
    var green = toByte(g);
    var blue = toByte(b);
    var max = Math.max(red, green, blue);
    var min = Math.min(red, green, blue);
    var delta = max - min;
    var hue = 0;
    var sat = 0;
    var val = max / 255;

    if (delta > 0) {
      sat = delta / max;
      if (max === red) {
        hue = ((green - blue) / delta) % 6;
      } else if (max === green) {
        hue = (blue - red) / delta + 2;
      } else {
        hue = (red - green) / delta + 4;
      }
      hue = hue * 60;
      if (hue < 0) { hue = hue + 360; }
    }

    return { h: hue, s: sat, v: val };
  }

  function hsvToRgb(h, s, v) {
    var hue = normalizeHue(h);
    var sat = clamp01(s);
    var val = clamp01(v);
    var chroma = val * sat;
    var sector = hue / 60;
    var x = chroma * (1 - Math.abs((sector % 2) - 1));
    var m = val - chroma;
    var red = 0;
    var green = 0;
    var blue = 0;

    if (sector < 1) {
      red = chroma;
      green = x;
    } else if (sector < 2) {
      red = x;
      green = chroma;
    } else if (sector < 3) {
      green = chroma;
      blue = x;
    } else if (sector < 4) {
      green = x;
      blue = chroma;
    } else if (sector < 5) {
      red = x;
      blue = chroma;
    } else {
      red = chroma;
      blue = x;
    }

    return {
      r: Math.round((red + m) * 255),
      g: Math.round((green + m) * 255),
      b: Math.round((blue + m) * 255)
    };
  }

  function hexToHsv(value) {
    var rgb = hexToRgb(value);
    if (!rgb) { return null; }
    return rgbToHsv(rgb.r, rgb.g, rgb.b);
  }

  function hsvToHex(h, s, v) {
    var rgb = hsvToRgb(h, s, v);
    return rgbToHex(rgb.r, rgb.g, rgb.b);
  }

  function luminanceChannel(value) {
    var channel = value / 255;
    if (channel <= 0.04045) { return channel / 12.92; }
    return Math.pow((channel + 0.055) / 1.055, 2.4);
  }

  function relativeLuminance(value) {
    var rgb = hexToRgb(value);
    if (!rgb) { return -1; }
    return 0.2126 * luminanceChannel(rgb.r) +
      0.7152 * luminanceChannel(rgb.g) +
      0.0722 * luminanceChannel(rgb.b);
  }

  function contrastRatio(first, second) {
    var a = relativeLuminance(first);
    var b = relativeLuminance(second);
    var swap;
    if (a < 0 || b < 0) { return 0; }
    if (a < b) {
      swap = a;
      a = b;
      b = swap;
    }
    return (a + 0.05) / (b + 0.05);
  }

  /* ------------------------------------------------------------
     Контракт контраста (ROADMAP §9): тело 4.5:1, фокус 3:1.
     Пары — только те, что реально встречаются в интерфейсе:
     текст на всех грунтах и текст внутри фокуса; сам фокус
     (accent) обязан читаться и на soot, и на surface.
     ------------------------------------------------------------ */
  var BODY_MIN = 4.5;
  var FOCUS_MIN = 3;

  var BODY_PAIRS = [
    ['ink', 'soot'],
    ['ink', 'surface'],
    ['ink', 'surfaceAlt'],
    ['ink', 'surfaceDeep'],
    ['inkDim', 'soot'],
    ['inkDim', 'surface'],
    ['inkDim', 'surfaceAlt'],
    ['inkDim', 'surfaceDeep'],
    ['accentInk', 'accent']
  ];

  var FOCUS_PAIRS = [
    ['accent', 'soot'],
    ['accent', 'surface']
  ];

  function round2(value) {
    return Math.round(value * 100) / 100;
  }

  function validateResolved(map) {
    var failures = [];
    var index;
    var pair;
    var ratio;
    for (index = 0; index < BODY_PAIRS.length; index++) {
      pair = BODY_PAIRS[index];
      ratio = contrastRatio(map[pair[0]], map[pair[1]]);
      if (ratio < BODY_MIN) {
        failures.push({
          kind: 'body',
          fg: pair[0],
          bg: pair[1],
          ratio: round2(ratio),
          min: BODY_MIN
        });
      }
    }
    for (index = 0; index < FOCUS_PAIRS.length; index++) {
      pair = FOCUS_PAIRS[index];
      ratio = contrastRatio(map[pair[0]], map[pair[1]]);
      if (ratio < FOCUS_MIN) {
        failures.push({
          kind: 'focus',
          fg: pair[0],
          bg: pair[1],
          ratio: round2(ratio),
          min: FOCUS_MIN
        });
      }
    }
    return { ok: failures.length === 0, failures: failures };
  }

  /* Публичная проверка карты override-ов (неполной): недостающие
     токены берутся из дефолтов, soot всегда #000000. */
  function contrastReport(overrides) {
    return validateResolved(globalTokens(overrides));
  }

  /* ============================================================
     Реестр токенов
     ------------------------------------------------------------
     soot неизменяем: «solid black stays solid black». Это земля,
     видео, letterbox и OLED-чёрный, а также будущая маска логотипов.
     Никакой set/scope/preset/import его не трогает.
     ============================================================ */

  var TOKENS = [
    { key: 'soot', label: 'Сажа', group: 'ground', role: 'Земля, видео, letterbox, OLED', default: '#000000', immutable: true },
    { key: 'surface', label: 'Поверхность', group: 'surface', role: 'Билеты, панели, штампы', default: '#171009' },
    { key: 'surfaceAlt', label: 'Поверхность +', group: 'surface', role: 'Приподнятые строки, клавиши', default: '#1D150D' },
    { key: 'surfaceDeep', label: 'Поверхность −', group: 'surface', role: 'Колодцы, пустые ячейки', default: '#120C07' },
    { key: 'ink', label: 'Краска', group: 'ink', role: 'Основной текст и иконки', default: '#F2E5CC' },
    { key: 'inkDim', label: 'Краска вторичная', group: 'ink', role: 'Метаданные, группы', default: '#9C876D' },
    { key: 'inkFaint', label: 'Краска тихая', group: 'ink', role: 'Третичный и отключённый текст', default: '#6B5A44' },
    { key: 'accentInk', label: 'Краска на акценте', group: 'accent', role: 'Текст внутри фокуса', default: '#000000' },
    { key: 'hairline', label: 'Линейка', group: 'line', role: 'Печатные кремовые правила', default: '#F2E5CC' },
    { key: 'hairlineDim', label: 'Линейка тихая', group: 'line', role: 'Тихие рамки и перфорация', default: '#5A4A36' },
    { key: 'accent', label: 'Росток', group: 'accent', role: 'Фокус, выбор, оттиск', default: '#C89BF0' },
    { key: 'live', label: 'Эфир', group: 'state', role: '«Сейчас», live-линейка', default: '#FFB454' },
    { key: 'warn', label: 'Внимание', group: 'state', role: 'Предупреждение, кромка тоста', default: '#FFB454' },
    { key: 'danger', label: 'Опасность', group: 'state', role: 'Разрушительное действие, ошибка', default: '#FFB454' },
    { key: 'ok', label: 'Готово', group: 'state', role: 'Успех, подтверждение', default: '#FFB454' }
  ];

  var DEFAULTS = makeMap();
  var TOKEN_BY_KEY = makeMap();
  var IMMUTABLE = makeMap();
  var IMMUTABLE_LIST = [];
  var tokenIndex;
  var tokenKey;

  for (tokenIndex = 0; tokenIndex < TOKENS.length; tokenIndex++) {
    tokenKey = TOKENS[tokenIndex].key;
    DEFAULTS[tokenKey] = normalizeHex(TOKENS[tokenIndex].default) ||
      TOKENS[tokenIndex].default;
    TOKEN_BY_KEY[tokenKey] = TOKENS[tokenIndex];
    if (TOKENS[tokenIndex].immutable) {
      IMMUTABLE[tokenKey] = true;
      IMMUTABLE_LIST.push(tokenKey);
    }
  }

  function isToken(token) {
    return typeof token === 'string' && hasOwn(TOKEN_BY_KEY, token);
  }

  function isImmutable(token) {
    return typeof token === 'string' && hasOwn(IMMUTABLE, token);
  }

  function tokenList() {
    var list = [];
    var index;
    var source;
    var item;
    for (index = 0; index < TOKENS.length; index++) {
      source = TOKENS[index];
      item = {
        key: source.key,
        label: source.label,
        group: source.group,
        role: source.role,
        default: normalizeHex(source.default) || source.default,
        immutable: !!source.immutable,
        className: tokenClass(source.key)
      };
      list.push(item);
    }
    return list;
  }

  function cssTokenName(token) {
    var out = '';
    var index;
    var ch;
    if (!isToken(token)) { return ''; }
    for (index = 0; index < token.length; index++) {
      ch = token.charAt(index);
      if (ch >= 'A' && ch <= 'Z') {
        out = out + '-' + String.fromCharCode(ch.charCodeAt(0) + 32);
      } else {
        out = out + ch;
      }
    }
    return out;
  }

  function tokenClass(token) {
    var name = cssTokenName(token);
    return name ? 'orb-' + name : '';
  }

  /* ============================================================
     Scope-ключи и безопасные CSS-имена
     ============================================================ */

  var SCOPE_KINDS = { ch: true, folder: true };

  function parseScope(value) {
    var text;
    var colon;
    var kind;
    var id;
    if (typeof value !== 'string') { return null; }
    text = value.trim();
    colon = text.indexOf(':');
    if (colon <= 0) { return null; }
    kind = text.substring(0, colon);
    id = text.substring(colon + 1).trim();
    if (!hasOwn(SCOPE_KINDS, kind) || !id || id.length > MAX_SCOPE_ID) {
      return null;
    }
    return { kind: kind, id: id, key: kind + ':' + id };
  }

  function padCode(code) {
    var text = code.toString(16);
    while (text.length < 4) { text = '0' + text; }
    return text;
  }

  /* Только [a-z0-9-]; всё остальное, включая '_' и не-ASCII,
     кодируется как _hhhh_ на код-юнит. Имя остаётся валидным
     CSS-идентификатором и не зависит от locale. */
  function encodeScopeId(id) {
    var out = '';
    var index;
    var ch;
    var code;
    for (index = 0; index < id.length; index++) {
      ch = id.charAt(index);
      code = id.charCodeAt(index);
      if (ch >= 'A' && ch <= 'Z') {
        ch = String.fromCharCode(code + 32);
      }
      if ((ch >= 'a' && ch <= 'z') || (ch >= '0' && ch <= '9') || ch === '-') {
        out = out + ch;
      } else {
        out = out + '_' + padCode(code) + '_';
      }
    }
    return out;
  }

  function scopeClass(scopeKey) {
    var parsed = parseScope(scopeKey);
    if (!parsed) { return ''; }
    return 'orb-scope-' + parsed.kind + '-' + encodeScopeId(parsed.id);
  }

  /* ============================================================
     Пресеты: меняют только глобальные токены, никогда soot
     ============================================================ */

  var PRESET_IDS = ['night-print', 'bone', 'moss', 'cyanotype', 'ember'];

  var PRESETS = {
    'night-print': {
      label: 'Ночная печать',
      tokens: {}
    },
    bone: {
      label: 'Кость',
      tokens: {
        ink: '#FFF8EA',
        inkDim: '#C3B199',
        inkFaint: '#8A7A63',
        surface: '#1D150D',
        surfaceAlt: '#22170C',
        accent: '#E8D9BC'
      }
    },
    moss: {
      label: 'Мох',
      tokens: {
        accent: '#A9C97E',
        ok: '#C6E39A'
      }
    },
    cyanotype: {
      label: 'Цианотипия',
      tokens: {
        accent: '#86C5E8',
        inkDim: '#8FA6B0'
      }
    },
    ember: {
      label: 'Угли',
      tokens: {
        accent: '#F2A65A',
        live: '#FF8A5C',
        warn: '#FFB454',
        danger: '#FF6B4A'
      }
    }
  };

  function presetList() {
    var list = [];
    var index;
    var id;
    var preset;
    for (index = 0; index < PRESET_IDS.length; index++) {
      id = PRESET_IDS[index];
      preset = PRESETS[id];
      list.push({
        id: id,
        label: preset.label,
        tokens: copyMap(preset.tokens)
      });
    }
    return list;
  }

  /* ============================================================
     Санитайзеры состояния
     ------------------------------------------------------------
     strict=true — импорт: битое значение или чужая структура
     отвергают файл целиком. strict=false — загрузка из storage:
     мусор пропускается, рабочие пары остаются.
     ============================================================ */

  function sanitizeHexMap(map, strict) {
    var out = makeMap();
    var count = 0;
    var provided = 0;
    var key;
    var hex;
    if (map === undefined || map === null) {
      return { ok: true, map: out, count: 0, provided: 0 };
    }
    if (typeof map !== 'object' || isArray(map)) {
      return { ok: false, error: 'tokens' };
    }
    for (key in map) {
      if (!hasOwn(map, key)) { continue; }
      provided++;
      if (!isToken(key) || isImmutable(key)) { continue; }
      hex = normalizeHex(map[key]);
      if (!hex) {
        if (strict) { return { ok: false, error: 'value:' + key }; }
        continue;
      }
      out[key] = hex;
      count++;
    }
    return { ok: true, map: out, count: count, provided: provided };
  }

  function sanitizeScopes(map, strict) {
    var out = makeMap();
    var count = 0;
    var key;
    var parsed;
    var entry;
    if (map === undefined || map === null) {
      return { ok: true, map: out, count: 0 };
    }
    if (typeof map !== 'object' || isArray(map)) {
      return { ok: false, error: 'scopes' };
    }
    for (key in map) {
      if (!hasOwn(map, key)) { continue; }
      parsed = parseScope(key);
      if (!parsed) {
        if (strict) { return { ok: false, error: 'scope:' + key }; }
        continue;
      }
      entry = sanitizeHexMap(map[key], strict);
      if (!entry.ok) {
        if (strict) { return { ok: false, error: 'scope:' + key }; }
        continue;
      }
      if (entry.count > 0) {
        out[parsed.key] = entry.map;
        count = count + entry.count;
      }
    }
    return { ok: true, map: out, count: count };
  }

  function sanitizeFolders(map, strict) {
    var out = makeMap();
    var count = 0;
    var key;
    var folder;
    if (map === undefined || map === null) {
      return { ok: true, map: out, count: 0 };
    }
    if (typeof map !== 'object' || isArray(map)) {
      return { ok: false, error: 'folders' };
    }
    for (key in map) {
      if (!hasOwn(map, key)) { continue; }
      if (typeof key !== 'string' || !key.trim()) {
        if (strict) { return { ok: false, error: 'folder-channel' }; }
        continue;
      }
      folder = nowText(map[key]).trim();
      if (!folder) {
        if (strict) { return { ok: false, error: 'folder-id' }; }
        continue;
      }
      out[key.trim()] = folder;
      count++;
    }
    return { ok: true, map: out, count: count };
  }

  /* ============================================================
     Разрешение токенов и сборка CSS
     ============================================================ */

  function globalTokens(overrides) {
    var out = makeMap();
    var index;
    var key;
    var hex;
    for (index = 0; index < TOKENS.length; index++) {
      key = TOKENS[index].key;
      out[key] = DEFAULTS[key];
    }
    if (overrides && typeof overrides === 'object') {
      for (key in overrides) {
        if (!hasOwn(overrides, key)) { continue; }
        if (!isToken(key) || isImmutable(key)) { continue; }
        hex = normalizeHex(overrides[key]);
        if (hex) { out[key] = hex; }
      }
    }
    out.soot = DEFAULTS.soot;
    return out;
  }

  function applyScopeTokens(out, map) {
    var key;
    var hex;
    if (!map || typeof map !== 'object') { return; }
    for (key in map) {
      if (!hasOwn(map, key)) { continue; }
      if (!isToken(key) || isImmutable(key)) { continue; }
      hex = normalizeHex(map[key]);
      if (hex) { out[key] = hex; }
    }
  }

  function resolveState(overrides, scopes, folders, scopeKey, parentScopeKey) {
    var out = globalTokens(overrides);
    var parsed = parseScope(scopeKey);
    var parent = null;
    var folderId;
    var explicitParent;

    if (!parsed) { return out; }

    if (parsed.kind === 'ch') {
      if (parentScopeKey !== undefined && parentScopeKey !== null) {
        explicitParent = parseScope(parentScopeKey);
        if (explicitParent && explicitParent.kind === 'folder') {
          parent = explicitParent;
        }
      } else if (folders && hasOwn(folders, parsed.id)) {
        folderId = nowText(folders[parsed.id]).trim();
        if (folderId) {
          parent = { kind: 'folder', id: folderId, key: 'folder:' + folderId };
        }
      }
    }

    if (parent && scopes && hasOwn(scopes, parent.key)) {
      applyScopeTokens(out, scopes[parent.key]);
    }
    if (scopes && hasOwn(scopes, parsed.key)) {
      applyScopeTokens(out, scopes[parsed.key]);
    }

    out.soot = DEFAULTS.soot;
    return out;
  }

  /* Полный список нарушений контраста в состоянии: глобальные пары
     плюс каждая scope-карта, разрешённая по каскаду. Нарушение из
     scope-а помечается полем scope, чтобы редактор мог показать,
     какой канал/папка его вносит. */
  function collectFailures(tokens, scopes, folders) {
    var failures = [];
    var keys = sortedScopeKeys(scopes);
    var report;
    var index;
    var inner;
    report = validateResolved(globalTokens(tokens));
    for (index = 0; index < report.failures.length; index++) {
      failures.push(report.failures[index]);
    }
    for (index = 0; index < keys.length; index++) {
      report = validateResolved(
        resolveState(tokens, scopes, folders, keys[index])
      );
      for (inner = 0; inner < report.failures.length; inner++) {
        report.failures[inner].scope = keys[index];
        failures.push(report.failures[inner]);
      }
    }
    return failures;
  }

  /* Нарушение, которое уже было до правки, не блокирует следующую:
     иначе однажды импортированная с force тема стала бы неисправимой. */
  function failureKey(item) {
    return (item.scope ? item.scope : '') + '|' + item.kind +
      '|' + item.fg + '|' + item.bg;
  }

  function newFailures(before, after) {
    var seen = makeMap();
    var fresh = [];
    var index;
    for (index = 0; index < before.length; index++) {
      seen[failureKey(before[index])] = true;
    }
    for (index = 0; index < after.length; index++) {
      if (!hasOwn(seen, failureKey(after[index]))) {
        fresh.push(after[index]);
      }
    }
    return fresh;
  }

  function scopeRank(scopeKey) {
    var parsed = parseScope(scopeKey);
    if (!parsed) { return '2' + scopeKey; }
    return parsed.kind === 'folder' ? '0' + scopeKey : '1' + scopeKey;
  }

  function sortedScopeKeys(scopes) {
    var keys = [];
    var key;
    if (!scopes) { return keys; }
    for (key in scopes) {
      if (hasOwn(scopes, key) && parseScope(key)) { keys.push(key); }
    }
    keys.sort(function (first, second) {
      var a = scopeRank(first);
      var b = scopeRank(second);
      if (a < b) { return -1; }
      if (a > b) { return 1; }
      return 0;
    });
    return keys;
  }

  function appendTokenRules(lines, resolved, prefix) {
    var index;
    var key;
    var name;
    for (index = 0; index < TOKENS.length; index++) {
      key = TOKENS[index].key;
      name = cssTokenName(key);
      lines.push(prefix + '.orb-' + name + '{color:' + resolved[key] + '}');
      lines.push(prefix + '.orb-bg-' + name + '{background-color:' + resolved[key] + '}');
      lines.push(prefix + '.orb-bd-' + name + '{border-color:' + resolved[key] + '}');
    }
  }

  /* Список правил без комментария: ровно то, что уходит в insertRule.
     Порядок источников: глобал -> папки -> каналы; внутри группы —
     порядок TOKENS (состояния last), поэтому каскад совпадает с
     документированным «канал > папка > глобал». */
  function buildRuleList(overrides, scopes, folders) {
    var lines = [];
    var keys;
    var index;
    var key;

    appendTokenRules(lines, globalTokens(overrides), '');

    keys = sortedScopeKeys(scopes);
    for (index = 0; index < keys.length; index++) {
      key = keys[index];
      appendTokenRules(
        lines,
        resolveState(overrides, scopes, folders, key),
        '.' + scopeClass(key) + ' '
      );
    }

    return lines;
  }

  function buildStylesheet(overrides, scopes, folders) {
    var lines = ['/* ' + STYLE_ID + ' v' + SCHEMA + ' — generated; do not edit */'];
    var rules = buildRuleList(overrides, scopes, folders);
    var index;

    for (index = 0; index < rules.length; index++) {
      lines.push(rules[index]);
    }
    return lines.join('\n') + '\n';
  }

  /* ============================================================
     Перекраска статических стилей
     ============================================================ */

  /* css/*.css писались до появления темы и жёстко содержат цвет акцента
     (#C89BF0): фокус нижней панели, выбранные строки, заголовки. Классы
     .orb-* до этих правил не дотягиваются, поэтому правила с литералом
     акцента клонируются в сгенерированный лист (он лежит в head
     последним) с подставленным текущим акцентом: специфичность та же,
     порядок документа — «наш» последний. */

  var ACCENT_CACHE = { doc: null, count: -1, texts: [] };

  /* CSSOM отдаёт цвет как rgb(200, 155, 240) даже если в исходнике был
     hex; поддерживаем обе формы и rgba с альфой. */
  function hasDefaultAccent(text) {
    var lower = String(text).toLowerCase();
    if (lower.indexOf(DEFAULTS.accent) >= 0) { return true; }
    return /rgba?\(\s*200\s*,\s*155\s*,\s*240\s*[,)]/.test(lower);
  }

  function accentSwap(text, accent) {
    var rgb = hexToRgb(accent);
    var out;
    if (!rgb) { return text; }
    out = String(text).replace(/#c89bf0/gi, accent);
    return out.replace(
      /rgba?\(\s*200\s*,\s*155\s*,\s*240\s*(,\s*[0-9.]+)?\s*\)/gi,
      function (match, alpha) {
        if (alpha) {
          return 'rgba(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + alpha + ')';
        }
        return 'rgb(' + rgb.r + ', ' + rgb.g + ', ' + rgb.b + ')';
      }
    );
  }

  /* Тексты только тех правил, где встречается акцент по умолчанию.
     Кэш экономит обход cssRules при каждом движении колеса цвета:
     статические листы за время жизни экрана не меняются. */
  function accentRuleTexts(doc, ownSheet) {
    var sheets = doc && doc.styleSheets;
    var count = (sheets && typeof sheets.length === 'number') ? sheets.length : 0;
    var texts = [];
    var index;
    var ruleIndex;
    var sheet;
    var rules;
    var rule;
    var text;
    if (!count) { return texts; }
    if (ACCENT_CACHE.doc === doc && ACCENT_CACHE.count === count) {
      return ACCENT_CACHE.texts;
    }
    for (index = 0; index < count; index++) {
      sheet = sheets[index];
      if (!sheet || sheet === ownSheet) { continue; }
      try {
        rules = sheet.cssRules;
      } catch (error) {
        rules = null;      /* чужой origin листа не читается — пропускаем */
      }
      if (!rules || typeof rules.length !== 'number') { continue; }
      for (ruleIndex = 0; ruleIndex < rules.length; ruleIndex++) {
        rule = rules[ruleIndex];
        if (!rule || typeof rule.cssText !== 'string') { continue; }
        text = rule.cssText;
        if (hasDefaultAccent(text)) { texts.push(text); }
      }
    }
    ACCENT_CACHE.doc = doc;
    ACCENT_CACHE.count = count;
    ACCENT_CACHE.texts = texts;
    return texts;
  }

  function appendAccentClones(sheet, doc, ownSheet, accent) {
    var texts;
    var index;
    var cloned;
    if (!doc || !sheet || !accent || accent === DEFAULTS.accent) { return; }
    texts = accentRuleTexts(doc, ownSheet);
    for (index = 0; index < texts.length; index++) {
      cloned = accentSwap(texts[index], accent);
      if (cloned === texts[index]) { continue; }
      try {
        sheet.insertRule(cloned, sheet.cssRules.length);
      } catch (error) {
        /* экзотическое правило не имеет права уронить тему */
      }
    }
  }

  /* ============================================================
     Движок
     ============================================================ */

  function readRaw(storage, key) {
    if (!storage || typeof storage.getItem !== 'function') { return null; }
    try {
      var raw = storage.getItem(key);
      return typeof raw === 'string' ? raw : null;
    } catch (error) {
      return null;
    }
  }

  function create(storage, options) {
    var config = options || {};
    var key = typeof config.key === 'string' && config.key ?
      config.key : DEFAULT_KEY;
    var state = {
      tokens: makeMap(),
      scopes: makeMap(),
      folders: makeMap()
    };
    var subscribers = [];
    var styleEl = null;
    var styleDoc = null;

    function save() {
      if (!storage || typeof storage.setItem !== 'function') { return; }
      try {
        storage.setItem(key, api.exportJSON());
      } catch (error) {
        /* квота/запрет storage: состояние в памяти остаётся рабочим */
      }
    }

    function clearSheet(sheet) {
      while (sheet.cssRules.length > 0) {
        sheet.deleteRule(sheet.cssRules.length - 1);
      }
    }

    /* Основной путь — CSSOM: один собственный <style>, правила через
       insertRule. Текстовый stylesheet() остаётся для экспорта/тестов
       и как fallback для окружений без styleEl.sheet (старые движки,
       фейковый DOM). */
    function writeSheet(el, doc) {
      var sheet = el.sheet;
      var rules;
      var index;
      var accent;
      if (sheet && typeof sheet.insertRule === 'function' &&
          typeof sheet.deleteRule === 'function' &&
          sheet.cssRules && typeof sheet.cssRules.length === 'number') {
        rules = buildRuleList(state.tokens, state.scopes, state.folders);
        try {
          clearSheet(sheet);
          for (index = 0; index < rules.length; index++) {
            sheet.insertRule(rules[index], sheet.cssRules.length);
          }
          /* статические css/*.css с литералом акцента — поверх токенов */
          accent = globalTokens(state.tokens).accent;
          appendAccentClones(sheet, doc || styleDoc, sheet, accent);
          return true;
        } catch (error) {
          try {
            clearSheet(sheet);
          } catch (clearError) {
            /* лист уже частично очищен; ниже перезапишем текстом */
          }
        }
      }
      el.textContent = api.stylesheet();
      return false;
    }

    function refresh() {
      if (!styleEl) { return false; }
      writeSheet(styleEl, styleDoc);
      return true;
    }

    function emit() {
      var list = subscribers.slice(0);
      var index;
      for (index = 0; index < list.length; index++) {
        try {
          list[index](api);
        } catch (error) {
          /* подписчик не должен ломать запись темы */
        }
      }
    }

    function commit() {
      save();
      refresh();
      emit();
    }

    function load() {
      var raw = readRaw(storage, key);
      var parsed;
      var entry;
      if (!raw) { return; }
      try {
        parsed = JSON.parse(raw);
      } catch (error) {
        return;
      }
      if (!parsed || typeof parsed !== 'object' || isArray(parsed) ||
          parsed.v !== SCHEMA) {
        return;
      }
      entry = sanitizeHexMap(parsed.tokens, false);
      if (entry.ok) { state.tokens = entry.map; }
      entry = sanitizeScopes(parsed.scopes, false);
      if (entry.ok) { state.scopes = entry.map; }
      entry = sanitizeFolders(parsed.folders, false);
      if (entry.ok) { state.folders = entry.map; }
    }

    function tokensWith(token, hex) {
      var next = copyMap(state.tokens);
      if (hex === DEFAULTS[token]) {
        delete next[token];
      } else {
        next[token] = hex;
      }
      return next;
    }

    function scopeCandidate(scopeKey, map) {
      var parsed = parseScope(scopeKey);
      var entry;
      if (!parsed) { return { ok: false, error: 'scope' }; }
      entry = sanitizeHexMap(map, false);
      if (!entry.ok) { return { ok: false, error: entry.error || 'tokens' }; }
      return {
        ok: true,
        parsed: parsed,
        map: entry.map,
        count: entry.count,
        provided: entry.provided
      };
    }

    function scopesWith(cand) {
      var next = copyScopes(state.scopes);
      if (cand.count > 0) {
        next[cand.parsed.key] = cand.map;
      } else if (cand.provided === 0 && hasOwn(next, cand.parsed.key)) {
        delete next[cand.parsed.key];
      }
      return next;
    }

    function stateFailures() {
      return collectFailures(state.tokens, state.scopes, state.folders);
    }

    var api = {
      version: SCHEMA,
      storageKey: key,

      get: function (token) {
        if (!isToken(token)) { return null; }
        if (isImmutable(token)) { return DEFAULTS[token]; }
        return hasOwn(state.tokens, token) ? state.tokens[token] : DEFAULTS[token];
      },

      set: function (token, value, force) {
        var hex;
        var next;
        var fresh;
        if (!isToken(token) || isImmutable(token)) { return false; }
        hex = normalizeHex(value);
        if (!hex) { return false; }
        next = tokensWith(token, hex);
        fresh = newFailures(
          stateFailures(),
          collectFailures(next, state.scopes, state.folders)
        );
        if (fresh.length > 0 && force !== true) { return false; }
        state.tokens = next;
        commit();
        return true;
      },

      canSet: function (token, value) {
        var hex;
        var fresh;
        if (!isToken(token)) {
          return { ok: false, error: 'token', failures: [] };
        }
        if (isImmutable(token)) {
          return { ok: false, error: 'immutable', failures: [] };
        }
        hex = normalizeHex(value);
        if (!hex) { return { ok: false, error: 'hex', failures: [] }; }
        fresh = newFailures(
          stateFailures(),
          collectFailures(tokensWith(token, hex), state.scopes,
            state.folders)
        );
        return { ok: fresh.length === 0, failures: fresh };
      },

      validate: function (scopeKey) {
        var parsed;
        var report;
        var failures;
        if (scopeKey === undefined || scopeKey === null) {
          failures = stateFailures();
          return { ok: failures.length === 0, failures: failures };
        }
        parsed = parseScope(scopeKey);
        if (!parsed) {
          return { ok: false, error: 'scope', failures: [] };
        }
        report = validateResolved(
          resolveState(state.tokens, state.scopes, state.folders, parsed.key)
        );
        return { ok: report.ok, failures: report.failures };
      },

      reset: function (token) {
        if (!isToken(token) || isImmutable(token)) { return false; }
        if (hasOwn(state.tokens, token)) { delete state.tokens[token]; }
        commit();
        return true;
      },

      resetAll: function () {
        state.tokens = makeMap();
        state.scopes = makeMap();
        state.folders = makeMap();
        commit();
        return true;
      },

      tokens: function () {
        return globalTokens(state.tokens);
      },

      applyPreset: function (name, force) {
        var preset;
        var token;
        var hex;
        var next;
        var fresh;
        if (typeof name !== 'string' || !hasOwn(PRESETS, name)) { return false; }
        preset = PRESETS[name];
        next = makeMap();
        for (token in preset.tokens) {
          if (!hasOwn(preset.tokens, token)) { continue; }
          if (!isToken(token) || isImmutable(token)) { continue; }
          hex = normalizeHex(preset.tokens[token]);
          if (hex && hex !== DEFAULTS[token]) { next[token] = hex; }
        }
        fresh = newFailures(
          stateFailures(),
          collectFailures(next, state.scopes, state.folders)
        );
        /* пресет не должен молча ухудшать контраст */
        if (fresh.length > 0 && force !== true) { return false; }
        state.tokens = next;
        commit();
        return true;
      },

      setScopeOverride: function (scopeKey, map, force) {
        var cand = scopeCandidate(scopeKey, map);
        var next;
        var fresh;
        if (!cand.ok) { return -1; }
        next = scopesWith(cand);
        fresh = newFailures(
          stateFailures(),
          collectFailures(state.tokens, next, state.folders)
        );
        if (fresh.length > 0 && force !== true) { return -1; }
        state.scopes = next;
        commit();
        return cand.count;
      },

      canSetScope: function (scopeKey, map) {
        var cand = scopeCandidate(scopeKey, map);
        var fresh;
        if (!cand.ok) {
          return { ok: false, error: cand.error, failures: [], count: 0 };
        }
        fresh = newFailures(
          stateFailures(),
          collectFailures(state.tokens, scopesWith(cand), state.folders)
        );
        return { ok: fresh.length === 0, failures: fresh, count: cand.count };
      },

      getScopeOverride: function (scopeKey) {
        var parsed = parseScope(scopeKey);
        if (!parsed || !hasOwn(state.scopes, parsed.key)) { return null; }
        return copyMap(state.scopes[parsed.key]);
      },

      clearScopeOverride: function (scopeKey) {
        var parsed = parseScope(scopeKey);
        if (!parsed || !hasOwn(state.scopes, parsed.key)) { return false; }
        delete state.scopes[parsed.key];
        commit();
        return true;
      },

      scopeKeys: function () {
        return sortedScopeKeys(state.scopes);
      },

      setChannelFolder: function (channelId, folderId) {
        var id = nowText(channelId).trim();
        var folder = nowText(folderId).trim();
        var changed = false;
        if (!id) { return false; }
        if (!folder) {
          if (hasOwn(state.folders, id)) {
            delete state.folders[id];
            changed = true;
          }
        } else if (state.folders[id] !== folder) {
          state.folders[id] = folder;
          changed = true;
        }
        if (changed) { commit(); }
        return true;
      },

      getChannelFolder: function (channelId) {
        var id = nowText(channelId).trim();
        if (!id || !hasOwn(state.folders, id)) { return ''; }
        return state.folders[id];
      },

      resolve: function (scopeKey, parentScopeKey) {
        return resolveState(
          state.tokens,
          state.scopes,
          state.folders,
          scopeKey,
          parentScopeKey
        );
      },

      scopeClass: scopeClass,

      stylesheet: function () {
        return buildStylesheet(state.tokens, state.scopes, state.folders);
      },

      apply: function (doc) {
        var target = doc || root.document;
        var el = null;
        if (!target || !target.head || typeof target.createElement !== 'function') {
          return false;
        }
        if (typeof target.getElementById === 'function') {
          try {
            el = target.getElementById(STYLE_ID);
          } catch (error) {
            el = null;
          }
        }
        if (!el) {
          el = target.createElement('style');
          el.id = STYLE_ID;
          el.type = 'text/css';
          target.head.appendChild(el);
        }
        writeSheet(el, target);
        styleEl = el;
        styleDoc = target;
        return true;
      },

      detach: function (doc) {
        var target = doc || styleDoc;
        var el = styleEl;
        var removed = false;
        if (!el && target && typeof target.getElementById === 'function') {
          try {
            el = target.getElementById(STYLE_ID);
          } catch (error) {
            el = null;
          }
        }
        if (el && el.parentNode &&
            typeof el.parentNode.removeChild === 'function') {
          el.parentNode.removeChild(el);
          removed = true;
        }
        styleEl = null;
        styleDoc = null;
        return removed;
      },

      exportJSON: function () {
        return JSON.stringify({
          v: SCHEMA,
          tokens: state.tokens,
          scopes: state.scopes,
          folders: state.folders
        });
      },

      importJSON: function (text, force) {
        var parsed;
        var tokensResult;
        var scopesResult;
        var foldersResult;
        var fresh;
        if (typeof text !== 'string' || !text.trim()) {
          return { ok: false, error: 'empty' };
        }
        try {
          parsed = JSON.parse(text);
        } catch (error) {
          return { ok: false, error: 'json' };
        }
        if (!parsed || typeof parsed !== 'object' || isArray(parsed)) {
          return { ok: false, error: 'shape' };
        }
        if (parsed.v !== SCHEMA) {
          return { ok: false, error: 'version' };
        }
        tokensResult = sanitizeHexMap(parsed.tokens, true);
        if (!tokensResult.ok) { return tokensResult; }
        scopesResult = sanitizeScopes(parsed.scopes, true);
        if (!scopesResult.ok) { return scopesResult; }
        foldersResult = sanitizeFolders(parsed.folders, true);
        if (!foldersResult.ok) { return foldersResult; }

        fresh = newFailures(
          stateFailures(),
          collectFailures(tokensResult.map, scopesResult.map,
            foldersResult.map)
        );
        if (fresh.length > 0 && force !== true) {
          return { ok: false, error: 'contrast', failures: fresh };
        }

        state.tokens = tokensResult.map;
        state.scopes = scopesResult.map;
        state.folders = foldersResult.map;
        commit();
        return {
          ok: true,
          tokens: tokensResult.count,
          scopes: scopesResult.count,
          folders: foldersResult.count
        };
      },

      subscribe: function (fn) {
        if (typeof fn !== 'function') { return function () {}; }
        subscribers.push(fn);
        return function () {
          var index;
          for (index = 0; index < subscribers.length; index++) {
            if (subscribers[index] === fn) {
              subscribers.splice(index, 1);
              return;
            }
          }
        };
      },

      snapshot: function () {
        return {
          tokens: globalTokens(state.tokens),
          overrides: copyMap(state.tokens),
          scopes: copyScopes(state.scopes),
          folders: copyMap(state.folders)
        };
      }
    };

    load();
    return api;
  }

  /* ============================================================
     Колесо цвета
     ============================================================ */

  var WHEEL_KEYS = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    BACK: 461,
    ESC: 27,
    BACKSPACE: 8,
    CHANNEL_UP: 33,
    CHANNEL_DOWN: 34
  };

  var WHEEL_STEPS = {
    hue: 4,
    sat: 0.04,
    value: 0.04
  };

  function wheelPoint(h, s) {
    var angle = normalizeHue(h) * Math.PI / 180;
    var radius = clamp01(s);
    return {
      x: Math.cos(angle) * radius,
      y: Math.sin(angle) * radius
    };
  }

  function pointToHsv(x, y) {
    var dx = Number(x);
    var dy = Number(y);
    var radius;
    var angle;
    if (!isFinite(dx)) { dx = 0; }
    if (!isFinite(dy)) { dy = 0; }
    radius = Math.sqrt(dx * dx + dy * dy);
    if (radius > 1) { radius = 1; }
    angle = Math.atan2(dy, dx) * 180 / Math.PI;
    if (angle < 0) { angle = angle + 360; }
    return { h: angle, s: radius };
  }

  function ColorWheel(options) {
    var config = options || {};
    if (!(this instanceof ColorWheel)) {
      return new ColorWheel(config);
    }
    this.size = toSize(config.size, 260);
    this.h = config.h === undefined || config.h === null ?
      0 : normalizeHue(config.h);
    this.s = config.s === undefined || config.s === null ?
      1 : clamp01(config.s);
    this.v = config.v === undefined || config.v === null ?
      1 : clamp01(config.v);
    this.onChange = typeof config.onChange === 'function' ?
      config.onChange : null;
    this.onPick = typeof config.onPick === 'function' ? config.onPick : null;
    this.onCancel = typeof config.onCancel === 'function' ?
      config.onCancel : null;
    this.canvas = config.canvas || null;
    this.valueCanvas = config.valueCanvas || null;
    this._doc = config.document || null;
    this._ctx = null;
    this._base = null;
    this._baseW = 0;
    this._baseH = 0;
  }

  ColorWheel.prototype.document = function () {
    if (this._doc) { return this._doc; }
    if (this.canvas && this.canvas.ownerDocument) {
      return this.canvas.ownerDocument;
    }
    return root.document || null;
  };

  ColorWheel.prototype.hsv = function () {
    return { h: this.h, s: this.s, v: this.v };
  };

  ColorWheel.prototype.hex = function () {
    return hsvToHex(this.h, this.s, this.v);
  };

  ColorWheel.prototype.emitChange = function () {
    var hex = this.hex();
    var snapshot = this.hsv();
    if (this.onChange) {
      try {
        this.onChange(hex, snapshot);
      } catch (error) {
        /* колбэк хозяина не должен ломать пульт */
      }
    }
    return hex;
  };

  ColorWheel.prototype.setHsv = function (h, s, v, silent) {
    if (h !== undefined && h !== null) { this.h = normalizeHue(h); }
    if (s !== undefined && s !== null) { this.s = clamp01(s); }
    if (v !== undefined && v !== null) { this.v = clamp01(v); }
    if (!silent) { this.emitChange(); }
    if (this.canvas) { this.draw(); }
    return this;
  };

  ColorWheel.prototype.setHue = function (h) {
    this.setHsv(h);
    return this;
  };

  ColorWheel.prototype.setSaturation = function (s) {
    this.setHsv(undefined, s);
    return this;
  };

  ColorWheel.prototype.setValue = function (v) {
    this.setHsv(undefined, undefined, v);
    return this;
  };

  ColorWheel.prototype.pick = function () {
    var hex = this.hex();
    var snapshot = this.hsv();
    if (this.onPick) {
      try {
        this.onPick(hex, snapshot);
      } catch (error) {
        /* колбэк хозяина */
      }
    }
    return hex;
  };

  ColorWheel.prototype.cancel = function () {
    if (this.onCancel) {
      try {
        this.onCancel();
      } catch (error) {
        /* колбэк хозяина */
      }
    }
    return true;
  };

  ColorWheel.prototype.key = function (code) {
    switch (code) {
      case WHEEL_KEYS.LEFT:
        this.setHue(this.h - WHEEL_STEPS.hue);
        return true;
      case WHEEL_KEYS.RIGHT:
        this.setHue(this.h + WHEEL_STEPS.hue);
        return true;
      case WHEEL_KEYS.UP:
        this.setSaturation(this.s + WHEEL_STEPS.sat);
        return true;
      case WHEEL_KEYS.DOWN:
        this.setSaturation(this.s - WHEEL_STEPS.sat);
        return true;
      case WHEEL_KEYS.CHANNEL_UP:
        this.setValue(this.v + WHEEL_STEPS.value);
        return true;
      case WHEEL_KEYS.CHANNEL_DOWN:
        this.setValue(this.v - WHEEL_STEPS.value);
        return true;
      case WHEEL_KEYS.ENTER:
        this.pick();
        return true;
      case WHEEL_KEYS.BACK:
      case WHEEL_KEYS.ESC:
      case WHEEL_KEYS.BACKSPACE:
        this.cancel();
        return true;
      default:
        return false;
    }
  };

  ColorWheel.prototype.context = function () {
    if (!this.canvas || typeof this.canvas.getContext !== 'function') {
      return null;
    }
    if (!this._ctx) {
      this._ctx = this.canvas.getContext('2d');
    }
    return this._ctx;
  };

  ColorWheel.prototype.baseImage = function (width, height, ctx) {
    var image;
    var data;
    var x;
    var y;
    var index;
    var cx;
    var cy;
    var radius;
    var dx;
    var dy;
    var dist;
    var hue;
    var sat;
    var rgb;
    var alpha;

    if (this._base && this._baseW === width && this._baseH === height) {
      return this._base;
    }
    if (!ctx || typeof ctx.createImageData !== 'function') { return null; }
    try {
      image = ctx.createImageData(width, height);
    } catch (error) {
      return null;
    }
    if (!image || !image.data) { return null; }

    data = image.data;
    cx = width / 2;
    cy = height / 2;
    radius = Math.min(width, height) / 2;

    for (y = 0; y < height; y++) {
      dy = y + 0.5 - cy;
      for (x = 0; x < width; x++) {
        dx = x + 0.5 - cx;
        dist = Math.sqrt(dx * dx + dy * dy);
        index = (y * width + x) * 4;
        if (dist > radius + 0.5) {
          data[index] = 0;
          data[index + 1] = 0;
          data[index + 2] = 0;
          data[index + 3] = 0;
          continue;
        }
        hue = Math.atan2(dy, dx) * 180 / Math.PI;
        if (hue < 0) { hue = hue + 360; }
        sat = dist / radius;
        if (sat > 1) { sat = 1; }
        rgb = hsvToRgb(hue, sat, 1);
        alpha = radius - dist + 0.5;
        if (alpha < 0) { alpha = 0; }
        if (alpha > 1) { alpha = 1; }
        data[index] = rgb.r;
        data[index + 1] = rgb.g;
        data[index + 2] = rgb.b;
        data[index + 3] = Math.round(alpha * 255);
      }
    }

    this._base = image;
    this._baseW = width;
    this._baseH = height;
    return image;
  };

  ColorWheel.prototype.paintMarker = function (ctx, width, height) {
    var point = wheelPoint(this.h, this.s);
    var radius = Math.min(width, height) / 2;
    var x = width / 2 + point.x * radius;
    var y = height / 2 + point.y * radius;
    var marker = Math.max(5, Math.round(Math.min(width, height) * 0.035));

    if (!ctx.beginPath || !ctx.arc || !ctx.stroke) { return; }
    ctx.beginPath();
    ctx.arc(x, y, marker, 0, TWO_PI, false);
    ctx.lineWidth = marker;
    ctx.strokeStyle = '#000000';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, marker - 2, 0, TWO_PI, false);
    ctx.lineWidth = Math.max(2, marker - 5);
    ctx.strokeStyle = '#F2E5CC';
    ctx.stroke();
  };

  ColorWheel.prototype.paintValue = function () {
    var canvas = this.valueCanvas;
    var ctx;
    var width;
    var height;
    var gradient;
    var y;
    if (!canvas || typeof canvas.getContext !== 'function') { return false; }
    ctx = canvas.getContext('2d');
    if (!ctx) { return false; }
    width = canvas.width || 64;
    height = canvas.height || this.size;

    if (ctx.createLinearGradient && ctx.fillRect) {
      gradient = ctx.createLinearGradient(0, 0, 0, height);
      if (gradient && gradient.addColorStop) {
        gradient.addColorStop(0, hsvToHex(this.h, this.s, 1));
        gradient.addColorStop(1, '#000000');
        ctx.fillStyle = gradient;
        ctx.fillRect(0, 0, width, height);
      }
    }

    if (ctx.fillRect) {
      y = (1 - this.v) * (height - 1);
      ctx.fillStyle = '#F2E5CC';
      ctx.fillRect(0, y - 2, width, 4);
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, y - 1, width, 2);
    }
    return true;
  };

  ColorWheel.prototype.draw = function () {
    var canvas = this.canvas;
    var ctx;
    var width;
    var height;
    var image;

    if (!canvas) { return false; }
    ctx = this.context();
    if (!ctx) { return false; }
    width = canvas.width || this.size;
    height = canvas.height || this.size;

    image = this.baseImage(width, height, ctx);
    if (image && ctx.putImageData) {
      ctx.putImageData(image, 0, 0);
    } else if (ctx.clearRect) {
      ctx.clearRect(0, 0, width, height);
    }

    if (this.v < 1 && ctx.save && ctx.beginPath && ctx.arc &&
        ctx.clip && ctx.fillRect && ctx.restore) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(width / 2, height / 2, Math.min(width, height) / 2, 0, TWO_PI, false);
      ctx.clip();
      ctx.globalAlpha = 1 - this.v;
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    this.paintMarker(ctx, width, height);
    this.paintValue();
    return true;
  };

  ColorWheel.prototype.mount = function (container, doc) {
    var target = doc || this.document();
    var wheel;
    var value;

    if (!target || !container ||
        typeof target.createElement !== 'function' ||
        typeof container.appendChild !== 'function') {
      return false;
    }

    wheel = target.createElement('canvas');
    wheel.width = this.size;
    wheel.height = this.size;
    wheel.className = 'orb-wheel-canvas';
    container.appendChild(wheel);
    this.canvas = wheel;
    this._ctx = null;

    value = target.createElement('canvas');
    value.width = 56;
    value.height = this.size;
    value.className = 'orb-wheel-value';
    container.appendChild(value);
    this.valueCanvas = value;

    this.draw();
    return true;
  };

  function createColorWheel(options) {
    return new ColorWheel(options);
  }

  /* ============================================================
     Экспорт
     ============================================================ */

  root.OrbitTheme = {
    VERSION: SCHEMA,
    STORAGE_KEY: DEFAULT_KEY,
    STYLE_ID: STYLE_ID,
    TOKENS: tokenList(),
    DEFAULTS: copyMap(DEFAULTS),
    IMMUTABLE: IMMUTABLE_LIST.slice(0),
    /* Историческое имя: список токенов, запертых для scope-ов. Пуст —
       accent переопределяется в папке и канале; soot защищён IMMUTABLE. */
    SCOPE_LOCKED: [],
    CONTRAST: { body: BODY_MIN, focus: FOCUS_MIN },
    PRESETS: presetList(),

    tokenList: tokenList,
    presetList: presetList,

    normalizeHex: normalizeHex,
    hexToRgb: hexToRgb,
    rgbToHex: rgbToHex,
    rgbToHsv: rgbToHsv,
    hsvToRgb: hsvToRgb,
    hexToHsv: hexToHsv,
    hsvToHex: hsvToHex,
    relativeLuminance: relativeLuminance,
    contrastRatio: contrastRatio,
    contrastReport: contrastReport,

    isToken: isToken,
    isImmutable: isImmutable,
    tokenClass: tokenClass,
    scopeClass: scopeClass,
    buildStylesheet: buildStylesheet,

    create: create,

    ColorWheel: ColorWheel,
    createColorWheel: createColorWheel,
    wheelPoint: wheelPoint,
    pointToHsv: pointToHsv,
    WHEEL_KEYS: WHEEL_KEYS,
    WHEEL_STEPS: WHEEL_STEPS
  };

  root.OrbitColorWheel = ColorWheel;
}(typeof window !== 'undefined' ? window : this));
