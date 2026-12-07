/*
 * js/i18n.js — Orbit IPTV: локализация интерфейса.
 *
 * ES5, Chromium 38 (webOS 3.0). Без сетевых запросов и асинхронных
 * примитивов: языковые таблицы — обычные <script>, которые кладут
 * window.ORBIT_LOCALE_<CODE> и, если движок уже загружен, зовут
 * OrbitI18n.register(). Файлы можно подключать в любом порядке
 * относительно друг друга, но до app.js.
 *
 * Контракт:
 *   OrbitI18n.t(key, params)        строка; {name} подставляется из params.
 *                                   params может быть числом — это {n: число}.
 *                                   Нет ключа ни в одном языке — возвращается
 *                                   сам ключ (и пишется в missing()).
 *   OrbitI18n.setLocale(code, opts) переключение; opts.persist === false
 *                                   отключает запись в localStorage.
 *   OrbitI18n.locale()              активный код ('ru' по умолчанию).
 *   OrbitI18n.available()           [{code, name, nativeName, htmlLang, dir}]
 *                                   в порядке регистрации.
 *   OrbitI18n.apply(root)           заполняет textContent у [data-i18n]
 *                                   и атрибуты у [data-i18n-attr];
 *                                   возвращает число обновлённых элементов.
 *   OrbitI18n.followPlatform(watch) стартовая локаль из
 *                                   luna://com.webos.settingsservice
 *                                   (localeInfo); watch=true — подписка.
 *                                   Явный выбор зрителя важнее системы.
 *   OrbitI18n.onChange(fn)          fn(code, previous) после переключения.
 *   OrbitI18n.has(key)              ключ есть в цепочке?
 *   OrbitI18n.missing()             ключи, которых не нашлось (для отладки).
 *   OrbitI18n.debug(on)             включает/warn'ы о пропусках.
 *
 * Цепочка поиска: запрошенный язык -> ru -> en. Плюральные формы:
 * ru — one/few/many, en/kk — one/other, zh — одна форма (other).
 * Отсутствующий перевод пишется в консоль только при включённой отладке.
 */
(function (root) {
  'use strict';

  var STORAGE_KEY = 'orbit.locale';
  var DEFAULT_LOCALE = 'ru';
  var FALLBACK = ['ru', 'en'];
  var CANDIDATES = ['ru', 'en', 'kk', 'zh'];
  var SCAN = '[data-i18n], [data-i18n-attr]';
  var PLACEHOLDER = /\{([a-zA-Z0-9_]+)\}/g;

  var tables = {};
  var order = [];
  var current = '';
  var started = false;
  var listeners = [];
  var missingKeys = [];
  var missingSeen = {};
  var debugOn = !!(root && root.ORBIT_I18N_DEBUG);

  /* ---------- утилиты ---------- */

  /* Обрезаем пробелы, NBSP и BOM: значения из localStorage и HTML
     приходят с ними. Без регулярки, чтобы в исходнике не было
     невидимых символов. */
  function isSpace(character) {
    var code = character.charCodeAt(0);
    return character === ' ' || character === '\t' || character === '\n' ||
      character === '\r' || character === '\f' || character === '\v' ||
      code === 0xA0 || code === 0xFEFF;
  }

  function trim(value) {
    var text = String(value);
    var start = 0;
    var end = text.length;
    while (start < end && isSpace(text.charAt(start))) { start++; }
    while (end > start && isSpace(text.charAt(end - 1))) { end--; }
    return text.slice(start, end);
  }

  function has(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function warn(message) {
    if (root && root.console && root.console.warn) {
      root.console.warn('[OrbitI18n] ' + message);
    }
  }

  function skip(error) {
    if (debugOn) {
      warn(error && error.message ? error.message : String(error));
    }
  }

  function report(message) {
    if (root && root.console && root.console.log) {
      root.console.log('[OrbitI18n] ' + message);
    }
  }

  /* 'ru-RU', 'zh_Hans', ' KK ' -> 'ru', 'zh', 'kk'. Регион не нужен:
     таблицы у нас на язык, а не на локаль. */
  function normalizeCode(code) {
    if (typeof code !== 'string') { return ''; }
    var value = trim(code).toLowerCase();
    if (!value) { return ''; }
    value = value.replace(/_/g, '-');
    var dash = value.indexOf('-');
    if (dash > 0) { value = value.slice(0, dash); }
    return value;
  }

  function normalizePayload(code, payload) {
    if (!payload || typeof payload !== 'object') { return null; }
    var strings = (payload.strings && typeof payload.strings === 'object')
      ? payload.strings
      : payload;
    var meta = (payload.meta && typeof payload.meta === 'object') ? payload.meta : {};
    return {
      meta: {
        code: meta.code || code,
        name: meta.name || code,
        nativeName: meta.nativeName || meta.name || code,
        htmlLang: meta.htmlLang || code,
        dir: meta.dir === 'rtl' ? 'rtl' : 'ltr'
      },
      strings: strings
    };
  }

  /* ---------- реестр языков ---------- */

  function register(code, payload) {
    var key = normalizeCode(code);
    var table = normalizePayload(key, payload);
    if (!key || !table) { return false; }
    if (!has(tables, key)) { order.push(key); }
    tables[key] = table;
    return true;
  }

  /* Языковой файл мог выполниться раньше движка: при старте подбираем
     уже лежащие в window таблицы. Уже зарегистрированные не трогаем. */
  function adoptGlobals() {
    var index;
    var name;
    var payload;
    for (index = 0; index < CANDIDATES.length; index++) {
      name = 'ORBIT_LOCALE_' + CANDIDATES[index].toUpperCase();
      payload = root ? root[name] : null;
      if (payload && !has(tables, CANDIDATES[index])) {
        register(CANDIDATES[index], payload);
      }
    }
  }

  function readStore() {
    try {
      return root && root.localStorage ? root.localStorage.getItem(STORAGE_KEY) : null;
    } catch (error) {
      skip(error);
      return null;
    }
  }

  function writeStore(code) {
    try {
      if (root && root.localStorage) {
        root.localStorage.setItem(STORAGE_KEY, code);
      }
      return true;
    } catch (error) {
      skip(error);
      return false;
    }
  }

  /* Оба явных источника читаются в одном месте: initialLocale и
     followPlatform должны видеть одно и то же решение зрителя. */
  function explicitChoice() {
    return {
      forced: normalizeCode(root ? root.ORBIT_LOCALE_START : ''),
      stored: normalizeCode(readStore())
    };
  }

  function initialLocale() {
    var choice = explicitChoice();
    if (choice.forced && has(tables, choice.forced)) { return choice.forced; }
    if (choice.stored && has(tables, choice.stored)) { return choice.stored; }
    if (has(tables, DEFAULT_LOCALE)) { return DEFAULT_LOCALE; }
    return order.length ? order[0] : DEFAULT_LOCALE;
  }

  function syncDocument() {
    var doc = root ? root.document : null;
    var element = doc ? doc.documentElement : null;
    var table = tables[current];
    var lang = (table && table.meta.htmlLang) ? table.meta.htmlLang : current;
    if (!element) { return; }
    element.lang = lang;
    element.setAttribute('data-locale', current);
  }

  function start() {
    if (started) { return; }
    started = true;
    adoptGlobals();
    current = initialLocale();
    syncDocument();
  }

  /* ---------- системная локаль webOS ---------- */

  /* Явный выбор зрителя (или QA-переопределение) важнее системной
     локали. Нераспознанный сохранённый код выбором не считается:
     старый мусор в localStorage не должен блокировать localeInfo. */
  function hasExplicitLocale() {
    var choice = explicitChoice();
    return !!((choice.forced && has(tables, choice.forced)) ||
      (choice.stored && has(tables, choice.stored)));
  }

  /* localeInfo приходит в разных обёртках: getSystemSettings кладёт его
     в settings, подписка может прислать верхним уровнем. */
  function pickLocaleTag(response) {
    if (!response || typeof response !== 'object') { return ''; }
    var candidates = [
      response.settings && response.settings.localeInfo,
      response.localeInfo
    ];
    var index;
    var info;
    for (index = 0; index < candidates.length; index++) {
      info = candidates[index];
      if (!info || typeof info !== 'object') { continue; }
      if (info.locales && typeof info.locales.ui === 'string') {
        return info.locales.ui;
      }
      if (typeof info.locale === 'string') { return info.locale; }
    }
    if (response.locales && typeof response.locales.ui === 'string') {
      return response.locales.ui;
    }
    return '';
  }

  function applyPlatformTag(tag) {
    var code = normalizeCode(tag);
    if (!code || !has(tables, code)) { return ''; }
    /* Системная локаль — значение по умолчанию, а не выбор зрителя:
       в localStorage её не пишем, иначе следующий boot не отличит
       одно от другого. */
    setLocale(code, { persist: false });
    return code;
  }

  /* getSystemSettings('localeInfo') — единственный правильный источник
     стартового языка на webOS (navigator.language — догадка). watch
     включает подписку, чтобы смена языка в настройках ТВ доходила без
     перезапуска приложения. Без webOS (браузер/тесты) — false. */
  function followPlatform(watch) {
    start();
    if (!root || !root.webOS || !root.webOS.service ||
        typeof root.webOS.service.request !== 'function') {
      return false;
    }
    if (hasExplicitLocale()) { return false; }
    var baseline = current;
    var wantsWatch = watch === true;
    try {
      root.webOS.service.request('luna://com.webos.settingsservice', {
        method: 'getSystemSettings',
        parameters: { keys: ['localeInfo'] },
        subscribe: wantsWatch,
        onSuccess: function (response) {
          if (hasExplicitLocale()) { return; }
          if (!wantsWatch && current !== baseline) { return; }
          applyPlatformTag(pickLocaleTag(response));
        },
        onFailure: function (error) {
          skip(error);
        }
      });
    } catch (error) {
      skip(error);
      return false;
    }
    return true;
  }

  /* ---------- поиск и подстановка ---------- */

  function chainFor(code) {
    var chain = [code];
    var index;
    for (index = 0; index < FALLBACK.length; index++) {
      if (FALLBACK[index] !== code && has(tables, FALLBACK[index])) {
        chain.push(FALLBACK[index]);
      }
    }
    return chain;
  }

  function lookup(key) {
    var chain = chainFor(current);
    var index;
    var table;
    for (index = 0; index < chain.length; index++) {
      table = tables[chain[index]];
      if (table && has(table.strings, key)) {
        return { value: table.strings[key], code: chain[index] };
      }
    }
    return null;
  }

  function slavicForm(count) {
    var mod10 = count % 10;
    var mod100 = count % 100;
    if (mod10 === 1 && mod100 !== 11) { return 'one'; }
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) { return 'few'; }
    return 'many';
  }

  function pickForm(code, count) {
    if (code === 'ru') { return slavicForm(count); }
    if (code === 'en' || code === 'kk') { return count === 1 ? 'one' : 'other'; }
    return 'other';
  }

  /* Форму выбираем по языку, в котором строка НАЙДЕНА: если русская
     строка подставлена в китайский интерфейс, согласование остаётся
     русским. */
  function pluralText(code, forms, number) {
    var count = Number(number);
    var form = isFinite(count) ? pickForm(code, count) : 'other';
    if (typeof forms[form] === 'string') { return forms[form]; }
    if (typeof forms.other === 'string') { return forms.other; }
    /* Без числа форма не определена. Для ru общей считается many
       («Плейлист: +{n} каналов»), для en/kk/zh сработает other выше. */
    if (typeof forms.many === 'string') { return forms.many; }
    if (typeof forms.one === 'string') { return forms.one; }
    return '';
  }

  function interpolate(template, params) {
    return template.replace(PLACEHOLDER, function (match, name) {
      if (has(params, name)) { return String(params[name]); }
      return match;
    });
  }

  function noteMissing(key) {
    if (!has(missingSeen, key)) {
      missingSeen[key] = true;
      missingKeys.push(key);
    }
    if (debugOn) { warn('missing key: ' + key + ' (' + current + ')'); }
  }

  function t(key, params) {
    start();
    if (typeof key !== 'string' || !key) { return ''; }
    var options;
    if (typeof params === 'number') {
      options = { n: params };
    } else {
      options = (params && typeof params === 'object') ? params : {};
    }
    var found = lookup(key);
    var value = found ? found.value : null;
    if (found && value && typeof value === 'object') {
      value = pluralText(found.code, value, options.n);
    }
    if (typeof value !== 'string' || !value) {
      noteMissing(key);
      return key;
    }
    return interpolate(value, options);
  }

  /* ---------- DOM ---------- */

  function applyAttributes(node, spec, fallbackKey) {
    var pairs = spec.split(';');
    var changed = false;
    var index;
    var pair;
    var colon;
    var name;
    var key;
    for (index = 0; index < pairs.length; index++) {
      pair = trim(pairs[index]);
      if (!pair) { continue; }
      colon = pair.indexOf(':');
      if (colon < 0) {
        name = pair;
        key = fallbackKey;
      } else {
        name = trim(pair.slice(0, colon));
        key = trim(pair.slice(colon + 1));
      }
      if (!name || !key) { continue; }
      node.setAttribute(name, t(key));
      changed = true;
    }
    return changed;
  }

  function applyNode(node) {
    var changed = false;
    var key = node.getAttribute('data-i18n');
    if (key) {
      node.textContent = t(key);
      changed = true;
    }
    var spec = node.getAttribute('data-i18n-attr');
    if (spec && applyAttributes(node, spec, key)) { changed = true; }
    return changed ? 1 : 0;
  }

  function apply(target) {
    start();
    var scope = target || (root ? root.document : null);
    if (!scope || typeof scope.querySelectorAll !== 'function') { return 0; }
    var nodes = scope.querySelectorAll(SCAN);
    var touched = 0;
    var index;
    for (index = 0; index < nodes.length; index++) {
      touched += applyNode(nodes[index]);
    }
    return touched;
  }

  /* ---------- переключение ---------- */

  function notify(code, previous) {
    var snapshot = listeners.slice(0);
    var index;
    for (index = 0; index < snapshot.length; index++) {
      try {
        snapshot[index](code, previous);
      } catch (error) {
        skip(error);
      }
    }
  }

  function setLocale(code, options) {
    start();
    var next = normalizeCode(code);
    if (!next || !has(tables, next)) { return false; }
    var previous = current;
    var persist = !options || options.persist !== false;
    current = next;
    if (persist) { writeStore(next); }
    syncDocument();
    if (previous !== next) { notify(next, previous); }
    return true;
  }

  function onChange(listener) {
    if (typeof listener !== 'function') { return null; }
    listeners.push(listener);
    return listener;
  }

  function offChange(listener) {
    var index;
    for (index = 0; index < listeners.length; index++) {
      if (listeners[index] === listener) {
        listeners.splice(index, 1);
        return true;
      }
    }
    return false;
  }

  /* ---------- диагностика ---------- */

  function available() {
    start();
    var list = [];
    var index;
    var table;
    for (index = 0; index < order.length; index++) {
      table = tables[order[index]];
      if (!table) { continue; }
      list.push({
        code: order[index],
        name: table.meta.name,
        nativeName: table.meta.nativeName,
        htmlLang: table.meta.htmlLang,
        dir: table.meta.dir
      });
    }
    return list;
  }

  function hasKey(key) {
    start();
    return !!lookup(key);
  }

  function missing() {
    return missingKeys.slice(0);
  }

  function debug(on) {
    debugOn = !!on;
    if (debugOn) {
      report('debug on, locale=' + (current || DEFAULT_LOCALE) + ', locales=' + order.length);
    }
  }

  function locale() {
    start();
    return current;
  }

  root.OrbitI18n = {
    t: t,
    apply: apply,
    locale: locale,
    setLocale: setLocale,
    available: available,
    register: register,
    followPlatform: followPlatform,
    has: hasKey,
    missing: missing,
    onChange: onChange,
    offChange: offChange,
    debug: debug,
    init: function () { start(); return current; },
    storageKey: STORAGE_KEY,
    defaultLocale: DEFAULT_LOCALE
  };
}(typeof window !== 'undefined' ? window : this));
