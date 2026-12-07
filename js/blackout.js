/* ============================================================
   Potato IPTV — logo blackout (js/blackout.js)
   ------------------------------------------------------------
   Защита OLED от выгорания статичных логотипов каналов: поверх
   видео лежат сплошные чёрные прямоугольники (#000000, без
   прозрачности и размытия). На OLED такой пиксель выключен, поэтому
   логотип под ним не светит и не стареет.

   Это дополнение к js/oled.js, а не дубль: pixel shift двигает всю
   сцену, auto-dim гасит статичные экраны, а blackout убирает
   конкретный статичный объект внутри живого видео.

   Геометрия — нормализованные координаты 0..1 относительно бокса
   #video-wrap (того же, что занимает <video>), начало — левый
   верхний угол. Прямоугольники хранятся по каналу, ключ — channel.id
   из js/channels.js, и переживают перезапуск в localStorage
   `orbit.blackout` (версия схемы 1).

   Редактор: режимы select -> move -> resize. Стрелки выбирают,
   двигают или меняют размер; OK переключает режим; красная кнопка
   добавляет прямоугольник, зелёная — следующий угловой пресет,
   жёлтая (и Delete) — удаляет; BACK выходит. Ручки и рамки видны
   только в редакторе и не попадают в воспроизведение.

   ES5 only, Chromium 38: var/function, никаких CSS-переменных,
   стрелок, Promise и classList-полифилов.
   ============================================================ */

(function (global) {
  'use strict';

  var doc = global.document;

  var SCHEMA_VERSION = 1;
  var STORAGE_KEY = 'orbit.blackout';
  var MAX_RECTS = 8;
  var MIN_W = 0.02;            /* 38 px по ширине кадра 1920 */
  var MIN_H = 0.02;            /* 22 px по высоте кадра 1080 */
  var DEFAULT_W = 0.14;
  var DEFAULT_H = 0.10;
  var STEP = 0.01;             /* один шаг стрелки = 1% кадра */

  /* порядок добавления: частый верхний правый угол идёт первым */
  var ADD_ORDER = ['tr', 'tl', 'br', 'bl'];
  /* порядок обхода углов для зелёной кнопки — по часовой стрелке */
  var CORNER_ORDER = ['tl', 'tr', 'br', 'bl'];
  var PRESETS = {
    tl: { x: 0.02, y: 0.02, w: DEFAULT_W, h: DEFAULT_H },
    tr: { x: 0.84, y: 0.02, w: DEFAULT_W, h: DEFAULT_H },
    br: { x: 0.84, y: 0.88, w: DEFAULT_W, h: DEFAULT_H },
    bl: { x: 0.02, y: 0.88, w: DEFAULT_W, h: DEFAULT_H }
  };

  var state = {
    enabled: true,
    channel: null,
    editing: false,
    mode: 'off',               /* off | select | move | resize */
    selected: -1,
    channels: Object.create(null),
    mounted: false,
    layer: null
  };

  /* ------------------------------------------------------------
     мелкие помощники
     ------------------------------------------------------------ */

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function hasOwn(obj, key) {
    return Object.prototype.hasOwnProperty.call(obj, key);
  }

  function isNum(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function clampNum(value, low, high) {
    if (value < low) { return low; }
    if (value > high) { return high; }
    return value;
  }

  /* 4 знака после запятой: проценты в CSS не расползаются */
  function quant(value) {
    return Math.round(value * 10000) / 10000;
  }

  function copyRect(rect) {
    return { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
  }

  function isRect(value) {
    if (!value || typeof value !== 'object' || isArray(value)) { return false; }
    return isNum(value.x) && isNum(value.y) && isNum(value.w) && isNum(value.h);
  }

  function clampRect(rect) {
    var w = quant(clampNum(rect.w, MIN_W, 1));
    var h = quant(clampNum(rect.h, MIN_H, 1));
    var x = quant(clampNum(rect.x, 0, 1 - w));
    var y = quant(clampNum(rect.y, 0, 1 - h));
    return { x: x, y: y, w: w, h: h };
  }

  function pct(value) {
    return parseFloat((value * 100).toFixed(4)) + '%';
  }

  function setClass(el, cls, on_) {
    if (!el || !el.classList) { return; }
    if (on_) {
      if (!el.classList.contains(cls)) { el.classList.add(cls); }
    } else {
      if (el.classList.contains(cls)) { el.classList.remove(cls); }
    }
  }

  function prevent(event) {
    if (!event) { return; }
    if (typeof event.preventDefault === 'function') { event.preventDefault(); }
    event.returnValue = false;
  }

  /* ------------------------------------------------------------
     данные канала
     ------------------------------------------------------------ */

  function listFor(id) {
    if (!id) { return []; }
    var list = state.channels[id];
    return isArray(list) ? list : [];
  }

  function ensureList(id) {
    var list = state.channels[id];
    if (!isArray(list)) {
      list = [];
      state.channels[id] = list;
    }
    return list;
  }

  function storeList(id, list) {
    if (!id) { return; }
    if (list.length) {
      state.channels[id] = list;
    } else {
      delete state.channels[id];
    }
  }

  function sanitizeList(rawList) {
    var out = [];
    if (!isArray(rawList)) { return out; }
    var i;
    for (i = 0; i < rawList.length && out.length < MAX_RECTS; i++) {
      if (isRect(rawList[i])) { out.push(clampRect(rawList[i])); }
    }
    return out;
  }

  function clampSelection() {
    var list = listFor(state.channel);
    if (!list.length) {
      state.selected = -1;
      return;
    }
    if (state.selected < 0 || state.selected >= list.length) {
      state.selected = 0;
    }
  }

  /* ------------------------------------------------------------
     хранение: версия схемы, терпимость к битым данным
     ------------------------------------------------------------ */

  function getStorage() {
    var store = null;
    try {
      store = global.localStorage;
    } catch (error) {
      return null;
    }
    if (!store) { return null; }
    if (typeof store.getItem !== 'function' || typeof store.setItem !== 'function') {
      return null;
    }
    return store;
  }

  function snapshot() {
    var out = { version: SCHEMA_VERSION, enabled: state.enabled, channels: {} };
    var ids = Object.keys(state.channels).sort();
    var i;
    for (i = 0; i < ids.length; i++) {
      var list = state.channels[ids[i]];
      if (!isArray(list) || !list.length) { continue; }
      var copy = [];
      var j;
      for (j = 0; j < list.length; j++) { copy.push(copyRect(list[j])); }
      out.channels[ids[i]] = copy;
    }
    return out;
  }

  function save() {
    var store = getStorage();
    if (!store) { return false; }
    try {
      store.setItem(STORAGE_KEY, JSON.stringify(snapshot()));
      return true;
    } catch (error) {
      return false;
    }
  }

  function isChannelId(id) {
    if (typeof id !== 'string' || !id.length || id.length > 128) { return false; }
    if (id === '__proto__' || id === 'constructor' || id === 'prototype') { return false; }
    return true;
  }

  function parseConfig(raw) {
    if (!raw || typeof raw !== 'object' || isArray(raw)) {
      return { ok: false, error: 'config must be an object' };
    }
    if (raw.version !== SCHEMA_VERSION) {
      return { ok: false, error: 'unsupported version' };
    }
    var enabled = (typeof raw.enabled === 'boolean') ? raw.enabled : true;
    var bag = Object.create(null);
    if (raw.channels !== undefined) {
      if (!raw.channels || typeof raw.channels !== 'object' || isArray(raw.channels)) {
        return { ok: false, error: 'channels must be an object' };
      }
      var ids = Object.keys(raw.channels);
      var i;
      for (i = 0; i < ids.length; i++) {
        var id = ids[i];
        if (!isChannelId(id)) { continue; }
        var rawList = raw.channels[id];
        if (!isArray(rawList)) { continue; }
        var list = sanitizeList(rawList);
        if (list.length) { bag[id] = list; }
      }
    }
    return { ok: true, enabled: enabled, channels: bag };
  }

  function load() {
    var store = getStorage();
    var raw = null;
    if (store) {
      try { raw = store.getItem(STORAGE_KEY); } catch (error) { raw = null; }
    }
    var parsed = null;
    if (raw) {
      try { parsed = JSON.parse(raw); } catch (error) { parsed = null; }
    }
    var result = parseConfig(parsed);
    if (!result.ok) {
      state.channels = Object.create(null);
      state.enabled = true;
      state.editing = false;
      state.mode = 'off';
      state.selected = -1;
      render();
      return false;
    }
    state.channels = result.channels;
    state.enabled = result.enabled;
    if (!state.enabled) {
      state.editing = false;
      state.mode = 'off';
      state.selected = -1;
    } else {
      if (state.editing) { state.mode = 'select'; }
      clampSelection();
    }
    render();
    return true;
  }

  /* ------------------------------------------------------------
     канал и общие переключатели
     ------------------------------------------------------------ */

  function setChannel(id) {
    var next = null;
    if (typeof id === 'number' && isFinite(id)) {
      next = String(id);
    } else if (typeof id === 'string' && id.length) {
      next = id;
    }
    if (next === state.channel) { return next; }
    state.channel = next;
    if (state.editing) {
      if (!next) {
        state.editing = false;
        state.mode = 'off';
        state.selected = -1;
      } else {
        state.mode = 'select';
        state.selected = listFor(next).length ? 0 : -1;
      }
    } else {
      clampSelection();
    }
    render();
    return next;
  }

  function setEnabled(on_) {
    state.enabled = !!on_;
    if (!state.enabled) {
      state.editing = false;
      state.mode = 'off';
      state.selected = -1;
    }
    save();
    render();
    return state.enabled;
  }

  function setEditing(on_) {
    if (!on_) {
      if (state.editing) {
        state.editing = false;
        state.mode = 'off';
        state.selected = -1;
        render();
      }
      return true;
    }
    if (state.editing) { return true; }
    if (!state.enabled || !state.channel) { return false; }
    state.editing = true;
    state.mode = 'select';
    state.selected = listFor(state.channel).length ? 0 : -1;
    render();
    return true;
  }

  function toggleEditing() {
    return setEditing(!state.editing);
  }

  function rects() {
    var list = listFor(state.channel);
    var out = [];
    var i;
    for (i = 0; i < list.length; i++) { out.push(copyRect(list[i])); }
    return out;
  }

  function setRects(list) {
    if (!state.channel || !isArray(list)) { return -1; }
    var clean = sanitizeList(list);
    storeList(state.channel, clean);
    clampSelection();
    if (state.editing && !clean.length) { state.mode = 'select'; }
    save();
    render();
    return clean.length;
  }

  function clearChannel() {
    if (!state.channel) { return false; }
    var had = listFor(state.channel).length > 0;
    if (!had) { return false; }
    delete state.channels[state.channel];
    state.selected = -1;
    if (state.editing) { state.mode = 'select'; }
    save();
    render();
    return true;
  }

  function reset() {
    state.channels = Object.create(null);
    state.enabled = true;
    state.editing = false;
    state.mode = 'off';
    state.selected = -1;
    save();
    render();
    return true;
  }

  /* ------------------------------------------------------------
     выбор, добавление, движение, размер, удаление
     ------------------------------------------------------------ */

  function selectNext(delta) {
    var list = listFor(state.channel);
    var count = list.length;
    if (!count || !isNum(delta) || delta === 0) {
      if (!count) { state.selected = -1; }
      return false;
    }
    var step = delta > 0 ? 1 : -1;
    var next;
    if (state.selected < 0) {
      next = step > 0 ? 0 : count - 1;
    } else {
      next = ((state.selected + step) % count + count) % count;
    }
    if (next === state.selected) { return false; }
    state.selected = next;
    render();
    return true;
  }

  function add(preset) {
    if (!state.channel) { return false; }
    var list = ensureList(state.channel);
    if (list.length >= MAX_RECTS) { return false; }
    var rect;
    if (typeof preset === 'string') {
      if (!hasOwn(PRESETS, preset)) { return false; }
      rect = clampRect(PRESETS[preset]);
    } else if (isRect(preset)) {
      rect = clampRect(preset);
    } else if (preset === undefined) {
      var key = ADD_ORDER[list.length % ADD_ORDER.length];
      rect = clampRect(PRESETS[key]);
    } else {
      return false;
    }
    list.push(rect);
    state.selected = list.length - 1;
    save();
    render();
    return true;
  }

  function remove() {
    if (!state.channel) { return false; }
    var list = listFor(state.channel);
    if (state.selected < 0 || state.selected >= list.length) { return false; }
    list.splice(state.selected, 1);
    storeList(state.channel, list);
    if (state.selected >= list.length) { state.selected = list.length - 1; }
    if (!list.length) {
      state.selected = -1;
      if (state.editing) { state.mode = 'select'; }
    }
    save();
    render();
    return true;
  }

  function move(dx, dy) {
    if (!state.channel || state.selected < 0) { return false; }
    if (!isNum(dx) || !isNum(dy)) { return false; }
    var list = listFor(state.channel);
    var rect = list[state.selected];
    if (!rect) { return false; }
    var x = quant(clampNum(rect.x + dx, 0, 1 - rect.w));
    var y = quant(clampNum(rect.y + dy, 0, 1 - rect.h));
    if (x === rect.x && y === rect.y) { return false; }
    rect.x = x;
    rect.y = y;
    save();
    render();
    return true;
  }

  function resize(dw, dh) {
    if (!state.channel || state.selected < 0) { return false; }
    if (!isNum(dw) || !isNum(dh)) { return false; }
    var list = listFor(state.channel);
    var rect = list[state.selected];
    if (!rect) { return false; }
    var w = quant(clampNum(rect.w + dw, MIN_W, 1 - rect.x));
    var h = quant(clampNum(rect.h + dh, MIN_H, 1 - rect.y));
    if (w === rect.w && h === rect.h) { return false; }
    rect.w = w;
    rect.h = h;
    save();
    render();
    return true;
  }

  function applyPreset(key) {
    if (!state.channel || state.selected < 0) { return false; }
    if (typeof key !== 'string' || !hasOwn(PRESETS, key)) { return false; }
    var list = listFor(state.channel);
    var rect = list[state.selected];
    if (!rect) { return false; }
    list[state.selected] = clampRect(PRESETS[key]);
    save();
    render();
    return true;
  }

  function nearestPreset(rect) {
    var cx = rect.x + rect.w / 2;
    var cy = rect.y + rect.h / 2;
    var best = CORNER_ORDER[0];
    var bestDist = Infinity;
    var i;
    for (i = 0; i < CORNER_ORDER.length; i++) {
      var p = PRESETS[CORNER_ORDER[i]];
      var dx = (p.x + p.w / 2) - cx;
      var dy = (p.y + p.h / 2) - cy;
      var dist = dx * dx + dy * dy;
      if (dist < bestDist) {
        bestDist = dist;
        best = CORNER_ORDER[i];
      }
    }
    return best;
  }

  function applyNextPreset() {
    if (!state.channel || state.selected < 0) { return false; }
    var list = listFor(state.channel);
    var rect = list[state.selected];
    if (!rect) { return false; }
    var current = nearestPreset(rect);
    var index = 0;
    var i;
    for (i = 0; i < CORNER_ORDER.length; i++) {
      if (CORNER_ORDER[i] === current) { index = i; }
    }
    return applyPreset(CORNER_ORDER[(index + 1) % CORNER_ORDER.length]);
  }

  function cycleMode() {
    if (!state.editing) { return false; }
    if (state.mode === 'select') {
      if (state.selected < 0) { return false; }
      state.mode = 'move';
    } else if (state.mode === 'move') {
      state.mode = 'resize';
    } else {
      state.mode = 'select';
    }
    render();
    return true;
  }

  /* ------------------------------------------------------------
     редактор: клавиши пульта
     ------------------------------------------------------------ */

  function key(event) {
    if (!state.editing || !event) { return false; }
    var code = event.keyCode || event.which;
    if (!code) { return false; }

    if (code === 37 || code === 38 || code === 39 || code === 40) {
      var dx = 0;
      var dy = 0;
      if (code === 37) { dx = -STEP; }
      if (code === 39) { dx = STEP; }
      if (code === 38) { dy = -STEP; }
      if (code === 40) { dy = STEP; }
      if (state.mode === 'select') {
        selectNext(code === 37 || code === 38 ? -1 : 1);
      } else if (state.mode === 'move') {
        move(dx, dy);
      } else {
        resize(dx, dy);
      }
      prevent(event);
      return true;
    }

    if (code === 13) {
      if (state.mode === 'select') {
        if (state.selected < 0) {
          if (add()) {
            state.mode = 'move';
            render();
          }
        } else {
          state.mode = 'move';
          render();
        }
      } else if (state.mode === 'move') {
        state.mode = 'resize';
        render();
      } else {
        state.mode = 'select';
        render();
      }
      prevent(event);
      return true;
    }

    if (code === 403) {
      add();
      prevent(event);
      return true;
    }
    if (code === 404) {
      applyNextPreset();
      prevent(event);
      return true;
    }
    if (code === 405 || code === 46) {
      remove();
      prevent(event);
      return true;
    }
    if (code === 406) {
      cycleMode();
      prevent(event);
      return true;
    }
    if (code === 8 || code === 461 || code === 27) {
      setEditing(false);
      prevent(event);
      return true;
    }
    return false;
  }

  /* ------------------------------------------------------------
     DOM: слой внутри #video-wrap, выше <video> и ниже хрома
     ------------------------------------------------------------ */

  function addHandle(parent, corner) {
    var handle = doc.createElement('span');
    handle.className = 'blackout-handle blackout-handle-' + corner;
    handle.setAttribute('aria-hidden', 'true');
    parent.appendChild(handle);
  }

  function drawRect(layer, rect, index) {
    var node = doc.createElement('div');
    var selected = state.editing && index === state.selected;
    node.className = 'blackout-rect' + (selected ? ' is-selected' : '');
    node.setAttribute('data-index', String(index));
    node.style.left = pct(rect.x);
    node.style.top = pct(rect.y);
    node.style.width = pct(rect.w);
    node.style.height = pct(rect.h);
    if (selected) {
      addHandle(node, 'nw');
      addHandle(node, 'ne');
      addHandle(node, 'sw');
      addHandle(node, 'se');
    }
    layer.appendChild(node);
  }

  function hudText(total) {
    var where = state.selected >= 0 ? (state.selected + 1) + '/' + total : '0/' + total;
    if (state.mode === 'move') {
      return 'двигать ' + where + ' · стрелки · OK — размер · BACK — выйти';
    }
    if (state.mode === 'resize') {
      return 'размер ' + where + ' · стрелки · OK — готово · BACK — выйти';
    }
    return 'правка ' + where + ' · стрелки — выбор · OK — двигать · ' +
      'красная — добавить · зелёная — угол · жёлтая — убрать';
  }

  function drawHud(layer, total) {
    var hud = doc.createElement('div');
    hud.className = 'blackout-hud';
    hud.textContent = hudText(total);
    layer.appendChild(hud);
  }

  function render() {
    if (!state.mounted || !state.layer || !doc) { return; }
    var layer = state.layer;
    while (layer.firstChild) { layer.removeChild(layer.firstChild); }
    var list = listFor(state.channel);
    var show = state.enabled && !!state.channel && (list.length > 0 || state.editing);
    setClass(layer, 'is-on', show);
    setClass(layer, 'is-editing', show && state.editing);
    if (!show) { return; }
    var i;
    for (i = 0; i < list.length; i++) { drawRect(layer, list[i], i); }
    if (state.editing) { drawHud(layer, list.length); }
  }

  function resolveHost(container) {
    if (!doc) { return null; }
    var host = null;
    if (typeof container === 'string') {
      host = doc.getElementById(container);
    } else if (container) {
      host = container;
    }
    /* без явного контейнера — стандартный бокс видео */
    if (!host && (container === undefined || container === null)) {
      host = doc.getElementById('video-wrap');
    }
    if (!host || !host.appendChild) { return null; }
    return host;
  }

  function mount(container) {
    if (!doc) { return false; }
    var host = resolveHost(container);
    if (!host) { return false; }
    var layer = doc.getElementById('blackout-layer');
    if (!layer) {
      layer = doc.createElement('div');
      layer.id = 'blackout-layer';
    }
    layer.className = 'blackout';
    layer.setAttribute('aria-hidden', 'true');
    if (layer.parentNode !== host) { host.appendChild(layer); }
    state.layer = layer;
    state.mounted = true;
    render();
    return true;
  }

  function unmount() {
    if (state.layer && state.layer.parentNode) {
      state.layer.parentNode.removeChild(state.layer);
    }
    state.layer = null;
    state.mounted = false;
    state.editing = false;
    state.mode = 'off';
    state.selected = -1;
    return true;
  }

  /* ------------------------------------------------------------
     импорт / экспорт
     ------------------------------------------------------------ */

  function exportJSON() {
    return JSON.stringify(snapshot());
  }

  function importJSON(text) {
    if (typeof text !== 'string') {
      return { ok: false, error: 'expected a JSON string' };
    }
    var raw = null;
    try { raw = JSON.parse(text); } catch (error) {
      return { ok: false, error: 'invalid JSON' };
    }
    var parsed = parseConfig(raw);
    if (!parsed.ok) { return parsed; }
    state.channels = parsed.channels;
    state.enabled = parsed.enabled;
    if (!state.enabled) {
      state.editing = false;
      state.mode = 'off';
      state.selected = -1;
    } else {
      if (state.editing) { state.mode = 'select'; }
      clampSelection();
    }
    save();
    render();
    var total = 0;
    var ids = Object.keys(state.channels);
    var i;
    for (i = 0; i < ids.length; i++) { total += state.channels[ids[i]].length; }
    return { ok: true, channels: ids.length, rects: total };
  }

  /* ------------------------------------------------------------
     публичный API
     ------------------------------------------------------------ */

  global.OrbitBlackout = {
    version: SCHEMA_VERSION,
    storageKey: STORAGE_KEY,
    maxRects: MAX_RECTS,
    minSize: { w: MIN_W, h: MIN_H },
    step: STEP,

    mount: mount,
    unmount: unmount,
    isMounted: function () { return state.mounted; },

    setChannel: setChannel,
    channel: function () { return state.channel; },

    setEnabled: setEnabled,
    isEnabled: function () { return state.enabled; },

    setEditing: setEditing,
    toggleEditing: toggleEditing,
    isEditing: function () { return state.editing; },
    mode: function () { return state.mode; },
    selectedIndex: function () { return state.selected; },

    key: key,
    handleKey: key,

    add: add,
    remove: remove,
    selectNext: selectNext,
    move: move,
    resize: resize,
    applyPreset: applyPreset,
    applyNextPreset: applyNextPreset,

    rects: rects,
    setRects: setRects,
    clearChannel: clearChannel,
    presets: function () {
      return {
        tl: copyRect(PRESETS.tl),
        tr: copyRect(PRESETS.tr),
        br: copyRect(PRESETS.br),
        bl: copyRect(PRESETS.bl)
      };
    },

    exportJSON: exportJSON,
    importJSON: importJSON,

    save: save,
    load: load,
    reset: reset
  };

  load();

  /* автозапуск на реальной странице; тесты зовут mount() сами */
  if (doc) {
    if (doc.readyState === 'loading') {
      doc.addEventListener('DOMContentLoaded', function () { mount(); }, false);
    } else {
      mount();
    }
  }

}(window));
