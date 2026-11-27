/* ============================================================
   Orbit IPTV — application core (webOS 3.0, strict ES5)
   ------------------------------------------------------------
   Что здесь есть и работает:
     * заставка TV-0 -> плеер TV-2
     * плеер: HLS нативно, спиннер при загрузке/буферизации,
       пауза/плей, баннер канала, mp4-фолбэк, карточка «Сигнал потерян»
     * меню качества TV-3 (стрелка ВВЕРХ), галочка у текущего,
       сохранение предпочтения, бейдж в верхней строке
     * панель каналов TV-1 (стрелка ВНИЗ / кнопка плейлист), карусель
     * Wi-Fi индикатор из connectionmanager (0-4 дуги, крестик, live)
     * mute одним действием, настройка «Анимации: вкл/выкл»
     * управление пультом LG + мышь (hover = фокус, click = OK)
   ------------------------------------------------------------
   Зоны фокуса: header, player, quality, channels, panelbar,
                settings, error.  Переключение — S.zone + S.idx[zone].
   ============================================================ */

(function () {
  'use strict';

  /* ------------------------------------------------------------
     0. утилиты (ES5)
     ------------------------------------------------------------ */

  function $(id) { return document.getElementById(id); }

  function qsa(selector, root) {
    var node = root || document;
    var list = node.querySelectorAll(selector);
    var out = [];
    for (var i = 0; i < list.length; i++) { out.push(list[i]); }
    return out;
  }

  function addClass(el, cls) {
    if (el && !el.classList.contains(cls)) { el.classList.add(cls); }
  }
  function removeClass(el, cls) {
    if (el && el.classList.contains(cls)) { el.classList.remove(cls); }
  }

  function hasClass(el, cls) {
    return !!(el && el.classList && el.classList.contains(cls));
  }

  function toggleClass(el, cls, on_) {
    if (on_) { addClass(el, cls); } else { removeClass(el, cls); }
  }

  function on(el, ev, fn) {
    if (el) { el.addEventListener(ev, fn, false); }
  }

  /* Осознанно проглоченная ошибка: в старом WebKit вызов на уже
     отменённом/недоступном объекте — штатная ситуация. Пишем только
     под отладочным флагом, чтобы не засорять лог телевизора. */
  function note(err) {
    if (window.ORBIT_DEBUG && window.console && err) {
      window.console.log('orbit:', err);
    }
    return null;
  }

  /* localStorage на телевизоре может быть недоступен — не падаем */
  var store = {
    get: function (key, def) {
      try {
        var v = window.localStorage.getItem(key);
        return (v === null || typeof v === 'undefined') ? def : v;
      } catch (e) { note(e); return def; }
    },
    set: function (key, val) {
      try { window.localStorage.setItem(key, String(val)); } catch (e) { note(e); }
    }
  };

  function pad2(n) {
    var v = parseInt(n, 10);
    if (isNaN(v)) { return '00'; }
    return (v < 10 ? '0' : '') + v;
  }

  function safeColor(v) {
    return (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v)) ? v : '#141414';
  }

  /* ------------------------------------------------------------
     1. иконки (js/icons.js) — с минимальным встроенным фолбэком,
        чтобы интерфейс не остался без глифов, если файл не собран
     ------------------------------------------------------------ */

  var FALLBACK_ICONS = {
    home: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
    pause: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
    play: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 3 20 12 6 21 6 3"/></svg>',
    list: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="9" y1="6" x2="21" y2="6"/><line x1="9" y1="12" x2="21" y2="12"/><line x1="9" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/></svg>',
    close: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>',
    check: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>',
    settings: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6 1.65 1.65 0 0 0 10 3.09V3a2 2 0 0 1 4 0v.09A1.65 1.65 0 0 0 15 4.6a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>',
    volume: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>',
    mute: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>',
    refresh: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.12-9.36L23 10"/></svg>',
    wifiOff: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M8.5 16.5a5 5 0 0 1 7 0"/><path d="M5 12.9a10 10 0 0 1 5-2.7"/><path d="M15 10.2a10 10 0 0 1 4 2.7"/><path d="M2 8.8a15 15 0 0 1 4-2.6"/><path d="M18 6.2a15 15 0 0 1 4 2.6"/><line x1="12" y1="20" x2="12.01" y2="20"/></svg>'
  };

  function icon(name) {
    var set = window.OrbitIcons || FALLBACK_ICONS;
    if (set && typeof set[name] === 'string' && set[name].indexOf('<svg') === 0) { return set[name]; }
    return FALLBACK_ICONS[name] || '';
  }

  /* Иконка вставляется только как разобранный XML-узел: ни конфиг каналов,
     ни загруженный плейлист никогда не становятся HTML-разметкой. */
  function svgNode(markup) {
    if (!markup) { return null; }
    var doc = null;
    try {
      doc = new DOMParser().parseFromString(markup, 'image/svg+xml');
    } catch (e) {
      note(e);
      return null;
    }
    if (!doc || !doc.documentElement) { return null; }
    if (doc.getElementsByTagName('parsererror').length) { return null; }
    return document.importNode ? document.importNode(doc.documentElement, true) : doc.documentElement;
  }

  function emptyNode(el) {
    while (el && el.firstChild) { el.removeChild(el.firstChild); }
  }

  function setSvgMarkup(el, markup) {
    if (!el) { return; }
    emptyNode(el);
    var node = svgNode(markup);
    if (node) { el.appendChild(node); }
  }

  function setIcon(el, name) {
    var node = svgNode(icon(name)) || svgNode(FALLBACK_ICONS[name]);
    if (!el) { return; }
    emptyNode(el);
    if (node) { el.appendChild(node); }
  }

  /* Дуги Wi-Fi: 0..4 — строятся вручную, чтобы уровень не «прыгал»
     между иконками и крестик был честным состоянием radio off. */
  function wifiSvg(level, state) {
    var body = '<line x1="12" y1="20" x2="12.01" y2="20"/>';
    var arcs = [
      '<path d="M8.53 16.2a6 6 0 0 1 6.94 0"/>',
      '<path d="M5.2 12.7a11 11 0 0 1 13.6 0"/>',
      '<path d="M2.4 9.3a16 16 0 0 1 19.2 0"/>',
      '<path d="M0 6a21 21 0 0 1 24 0"/>'
    ];
    var i;
    if (state === 'off') { return icon('wifiOff'); }
    for (i = 0; i < level && i < arcs.length; i++) { body += arcs[i]; }
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="-1 2 26 20" width="24" height="24" ' +
      'fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" ' +
      'stroke-linejoin="round">' + body + '</svg>';
  }

  /* ------------------------------------------------------------
     2. состояние
     ------------------------------------------------------------ */

  var S = {
    screen: 'splash',
    zone: 'player',
    idx: {
      header: 0, player: 1, quality: 2,
      channels: 0, panelbar: 0, settings: 0, error: 0
    },
    channels: [],
    channel: 0,
    quality: 1080,
    animations: true,
    muted: false,
    paused: false,
    playing: false,
    attempt: 0,
    failing: false,
    errorMode: false,
    pendingSeek: 0,
    uiHidden: false,
    pointerActive: false,
    loading: false,
    failUrl: '',
    timers: { banner: 0, watchdog: 0, toast: 0, splash: 0, ui: 0 }
  };

  var Z = {
    header: [], player: [], quality: [],
    channels: [], panelbar: [], settings: [], error: []
  };

  var W = { connected: false, enabled: true, level: 0, kind: 'none', ssid: '' };

  var CARD_W = 300;         /* карточка (см. .card в style.css) */
  var CARD_GAP = 56;        /* .card + .card { margin-left } */
  var CARD_STEP = CARD_W + CARD_GAP;
  var RAIL_MARGIN = 88;     /* минимальный отступ ряда от края экрана */
  var STAGE_W = 1920;

  /* id приложения нужен, чтобы закрывать СЕБЯ (applicationManager/close)
     и чтобы выпускать luna-вызовы от правильного имени */
  var APP_ID = 'com.orbit.iptv';

  /* через сколько миллисекунд бездействия во время просмотра прячем
     шапку и нижнюю панель (клавиша или мышь возвращают их) */
  var UI_HIDE_MS = 4000;

  /* ------------------------------------------------------------
     3. каналы
     ------------------------------------------------------------ */

  function playlist() { return window.OrbitPlaylist || null; }

  /* Приводим запись из js/channels.js к внутреннему виду.
     Всё, чего нет, заменяется безопасными значениями — плеер не падает
     ни на отсутствующем логотипе, ни на отсутствующем потоке. */
  function normalizeChannel(raw, i) {
    var src = raw || {};
    var name = (typeof src.name === 'string' && src.name.length) ? src.name : ('Канал ' + (i + 1));
    var id = (typeof src.id === 'string' && src.id.length) ? src.id : ('ch' + (i + 1));
    var streams = {};
    var alt = [];
    var key;
    if (src.streams && typeof src.streams === 'object') {
      for (key in src.streams) {
        if (Object.prototype.hasOwnProperty.call(src.streams, key) &&
            typeof src.streams[key] === 'string' && src.streams[key].length) {
          streams[key] = src.streams[key];
        }
      }
    }
    if (src.alt && typeof src.alt.length === 'number') {
      for (key = 0; key < src.alt.length; key++) {
        if (typeof src.alt[key] === 'string' && src.alt[key].length) { alt.push(src.alt[key]); }
      }
    }
    return {
      id: id,
      num: (typeof src.num === 'number' && src.num > 0) ? src.num : (i + 1),
      name: name,
      group: typeof src.group === 'string' ? src.group : '',
      logo: typeof src.logo === 'string' ? src.logo : '',
      background: safeColor(src.background),
      streams: streams,
      alt: alt,
      mp4: typeof src.mp4 === 'string' ? src.mp4 : '',
      epg: (src.epg && typeof src.epg === 'object') ? src.epg : null
    };
  }

  function initChannels() {
    var raw = window.ORBIT_CHANNELS || [];
    var out = [];
    var i;
    for (i = 0; i < raw.length; i++) { out.push(normalizeChannel(raw[i], i)); }
    S.channels = out;
    if (S.channel >= out.length) { S.channel = 0; }
  }

  function currentChannel() {
    return S.channels[S.channel] || null;
  }

  /* ------------------------------------------------------------
     4. рендер карусели
     ------------------------------------------------------------ */

  /* Подпись канала не должна обрезаться: подбираем кегль по длине имени
     (аналог clamp(), но без CSS clamp и без CSS-переменных). */
  function cardFontSize(text) {
    var len = String(text || '').length;
    if (len < 1) { len = 1; }
    var size = Math.floor(208 / (len * 0.62));
    if (size > 46) { size = 46; }
    if (size < 24) { size = 24; }
    return size;
  }

  function renderRail() {
    var rail = $('rail');
    if (!rail) { return; }
    emptyNode(rail);

    var i, ch, card, inner, txt, num, img;
    for (i = 0; i < S.channels.length; i++) {
      ch = S.channels[i];

      card = document.createElement('div');
      card.className = 'card fz-channels';
      card.setAttribute('data-ch', String(i));

      inner = document.createElement('div');
      inner.className = 'card-in';
      inner.style.backgroundColor = ch.background;

      if (ch.logo) {
        img = document.createElement('img');
        img.className = 'card-logo';
        img.setAttribute('alt', '');
        img.src = ch.logo;
        bindLogo(img, card);
        inner.appendChild(img);
      }

      /* название — это текст, а не разметка; видно, пока логотипа нет */
      txt = document.createElement('div');
      txt.className = 'card-txt';
      txt.style.fontSize = cardFontSize(ch.name) + 'px';
      txt.textContent = ch.name;
      inner.appendChild(txt);

      num = document.createElement('div');
      num.className = 'card-num';
      num.textContent = pad2(ch.num);
      inner.appendChild(num);

      card.appendChild(inner);
      rail.appendChild(card);
    }

    toggleClass($('panel-empty'), 'is-on', S.channels.length === 0);
  }

  /* логотип включаем только когда он реально загрузился:
     иначе карточка показывает название текстом (штатный фолбэк) */
  function bindLogo(img, card) {
    on(img, 'load', function () { addClass(card, 'has-logo'); });
    on(img, 'error', function () {
      removeClass(card, 'has-logo');
      img.style.display = 'none';
    });
  }

  function scrollRail(instant) {
    var rail = $('rail');
    var cards = Z.channels;
    if (!rail || !cards.length) { return; }

    var n = cards.length;
    var total = n * CARD_W + (n - 1) * CARD_GAP;
    var x;

    if (total <= STAGE_W - RAIL_MARGIN * 2) {
      /* ряд целиком влезает на экран — центрируем ряд, а не отдельную
         карточку, иначе половина экрана остаётся пустой */
      x = (STAGE_W - total) / 2;
    } else {
      /* ряд длиннее экрана — ведём карусель за фокусом, но не даём ей
         уехать за края (первая/последняя карточка остаются у отступа) */
      x = (STAGE_W / 2) - (S.idx.channels * CARD_STEP + CARD_W / 2);
      var minX = STAGE_W - RAIL_MARGIN - total;
      if (x < minX) { x = minX; }
      if (x > RAIL_MARGIN) { x = RAIL_MARGIN; }
    }

    if (instant) {
      rail.style.transition = 'none';
      rail.style.webkitTransition = 'none';
    }
    rail.style.transform = 'translate3d(' + Math.round(x) + 'px,0,0)';
    rail.style.webkitTransform = 'translate3d(' + Math.round(x) + 'px,0,0)';

    if (instant) {
      /* принудительный reflow, чтобы transition применился в следующий раз */
      if (rail.offsetHeight) { rail.style.transition = ''; rail.style.webkitTransition = ''; }
    }
  }

  /* ------------------------------------------------------------
     5. зоны фокуса
     ------------------------------------------------------------ */

  /* Элемент принадлежит неактивному экрану? Зоны строятся по классам .fz-*,
     а такие классы есть в ОБОИХ экранах (шапка плеера и шапка панели).
     Без фильтра стрелка вверх на панели попадала на невидимый бейдж
     качества из экрана плеера, и до «закрыть»/«wi-fi» надо было
     проматывать фантомные кнопки. */
  function screenOf(el) {
    var node = el;
    while (node && node.nodeType === 1) {
      if (String(node.id).indexOf('screen-') === 0) { return node; }
      node = node.parentNode;
    }
    return null;
  }

  function focusableNow(el) {
    var section = screenOf(el);
    if (!section) { return true; }        /* накладка уровня #stage */
    return hasClass(section, 'is-active');
  }

  function rebuildZones() {
    var names = ['header', 'player', 'quality', 'channels', 'panelbar', 'settings', 'error'];
    var i, j, items, live;
    for (i = 0; i < names.length; i++) {
      items = qsa('.fz-' + names[i]);
      live = [];
      for (j = 0; j < items.length; j++) {
        if (!focusableNow(items[j])) { continue; }
        live.push(items[j]);
        bindMouse(items[j], names[i], live.length - 1);
      }
      Z[names[i]] = live;
    }
  }

  function bindMouse(el, zone, idx) {
    if (!el || el.getAttribute('data-mouse-bound') === '1') { return; }
    el.setAttribute('data-mouse-bound', '1');

    /* hover меняет фокус только если указатель реально двигали.
       Magic Remote шлёт mousemove даже без движения, а карусель ездит
       под курсором — с mouseenter фокус прыгал сам по себе. */
    on(el, 'mouseover', function () {
      if (!S.pointerActive) { return; }
      if (S.screen === 'splash') { return; }
      if (S.errorMode && zone !== 'error') { return; }
      showUi();
      if (zone === 'quality' || zone === 'settings') { showTray(zone, true); }
      if (zone === 'channels') { scrollRail(false); }
      setFocus(zone, idx);
    });

    on(el, 'click', function () {
      if (S.screen === 'splash') { return; }
      if (S.errorMode && zone !== 'error') { return; }
      showUi();
      setFocus(zone, idx);
      act();
    });
  }

  function setFocus(zone, idx) {
    var list = Z[zone] || [];
    if (!list.length) { return false; }

    if (typeof idx !== 'number' || isNaN(idx)) { idx = S.idx[zone] || 0; }
    if (idx < 0) { idx = 0; }
    if (idx > list.length - 1) { idx = list.length - 1; }

    var focused = qsa('.is-focused');
    for (var i = 0; i < focused.length; i++) { removeClass(focused[i], 'is-focused'); }

    S.zone = zone;
    S.idx[zone] = idx;
    addClass(list[idx], 'is-focused');

    showTray('quality', zone === 'quality');
    showTray('settings', zone === 'settings');
    return true;
  }

  function showTray(which, visible) {
    var el = $(which + '-tray');
    if (!el) { return; }
    toggleClass(el, 'is-on', !!visible);
  }

  /* ---------- автоскрытие шапки и нижней панели ----------
     Зритель смотрит канал — интерфейс не должен висеть поверх видео.
     Любая клавиша или движение указателя возвращают его. */

  function canHideUi() {
    if (S.screen !== 'player') { return false; }
    if (S.errorMode || S.paused || !S.playing) { return false; }
    if (S.zone === 'quality' || S.zone === 'settings') { return false; }
    if (hasClass($('quality-tray'), 'is-on')) { return false; }
    if (hasClass($('settings-tray'), 'is-on')) { return false; }
    return true;
  }

  function hideUi() {
    if (!canHideUi()) { return; }
    S.uiHidden = true;
    addClass($('stage'), 'ui-off');
    var focused = qsa('.is-focused');
    for (var i = 0; i < focused.length; i++) { removeClass(focused[i], 'is-focused'); }
  }

  function armUiHide() {
    clearTimeout(S.timers.ui);
    if (!canHideUi()) { return; }
    S.timers.ui = setTimeout(hideUi, UI_HIDE_MS);
  }

  function showUi() {
    if (S.uiHidden) {
      S.uiHidden = false;
      setFocus(S.zone, S.idx[S.zone] || 0);
    }
    removeClass($('stage'), 'ui-off');
    armUiHide();
  }

  /* ------------------------------------------------------------
     6. экраны
     ------------------------------------------------------------ */

  function showScreen(name) {
    S.screen = name;
    removeClass($('screen-splash'), 'is-active');
    removeClass($('screen-player'), 'is-active');
    removeClass($('screen-panel'), 'is-active');
    addClass($('screen-' + name), 'is-active');
    /* зоны зависят от активного экрана — пересобираем после переключения */
    rebuildZones();
    showUi();
  }

  function goPlayer() {
    showScreen('player');
    syncSettings();
    setFocus('player', S.idx.player);
  }

  function openPanel() {
    showScreen('panel');
    rebuildZones();
    /* если каналов нет — фокус уходит на шестерёнку, иначе он теряется
       и панель становится безвыходной кроме BACK */
    if (!setFocus('channels', S.channel)) { setFocus('panelbar', 0); }
    scrollRail(true);
  }

  function openQuality() {
    markQuality();
    showTray('quality', true);
    setFocus('quality', qualityIndex(S.quality));
  }

  function closeQuality() {
    showTray('quality', false);
  }

  function openSettings() {
    showTray('settings', true);
    rebuildZones();
    setFocus('settings', 0);
    syncSettings();
  }

  function closeSettings() {
    showTray('settings', false);
  }

  /* ------------------------------------------------------------
     7. качество
     ------------------------------------------------------------ */

  function qualityIndex(q) {
    if (q === 480) { return 0; }
    if (q === 720) { return 1; }
    return 2;
  }

  function markQuality() {
    var ch = currentChannel();
    var pills = qsa('#quality-tray .q-pill');
    for (var i = 0; i < pills.length; i++) {
      var q = parseInt(pills[i].getAttribute('data-quality'), 10);
      toggleClass(pills[i], 'is-current', q === S.quality);
      /* качество, которого у канала нет: резолвер увёл бы на другой поток */
      toggleClass(pills[i], 'is-off', !!ch && !qualityOffered(ch, q));
    }
  }

  function qualityOffered(ch, q) {
    var res = resolveUrl(ch, q);
    return !!(res && res.url && !res.fellTo);
  }

  function setQuality(q) {
    if (isNaN(q) || q === S.quality) { return; }

    var ch = currentChannel();
    var before = ch ? resolveUrl(ch, S.quality) : null;
    var after = ch ? resolveUrl(ch, q) : null;

    S.quality = q;
    store.set('orbit.quality', q);
    $('badge-quality').textContent = q + 'p';
    markQuality();
    syncSettings();

    if (S.screen === 'player') {
      playCurrent(true);
      /* честно говорим, что переключение ничего не меняет, вместо
         молчаливого «нажал — ничего не произошло» (демо-каналы
         отдают один и тот же URL на все качества) */
      if (before && after && before.url === after.url) {
        toast('У канала один поток — ' + q + 'p');
      }
    }
  }

  /* ------------------------------------------------------------
     8. плеер
     ------------------------------------------------------------ */

  function setSpinner(visible) {
    toggleClass($('spinner'), 'is-on', !!visible);
  }

  function videoEl() { return $('video'); }

  function resolveUrl(ch, quality) {
    var p = playlist();
    if (p && typeof p.resolveStream === 'function') {
      return p.resolveStream(ch, quality);
    }
    /* страховка на случай, если js/playlist.js не подключён */
    var keys = ['1080', '720', '480'];
    var best = null;
    var i, k;
    for (i = 0; i < keys.length; i++) {
      k = keys[i];
      if (ch.streams[k]) {
        if (parseInt(k, 10) === quality) { return { url: ch.streams[k], quality: parseInt(k, 10), fellTo: false }; }
        if (!best) { best = parseInt(k, 10); }
      }
    }
    if (best !== null) {
      return { url: ch.streams[String(best)], quality: best, fellTo: true };
    }
    return null;
  }

  function mp4Fallback(ch) {
    var p = playlist();
    if (p && typeof p.fallbackMp4 === 'function') {
      return p.fallbackMp4(ch, S.quality) || '';
    }
    return ch.mp4 || '';
  }

  function playCurrent(keepTime) {
    var ch = currentChannel();
    if (!ch) {
      showError('нет канала в списке');
      return;
    }

    var res = resolveUrl(ch, S.quality);
    if (!res || !res.url) {
      setSpinner(false);
      showError('у канала не задан поток');
      updateBanner(ch, S.quality);
      return;
    }

    S.attempt = 0;
    S.pendingSeek = keepTime ? currentTime() : 0;
    loadUrl(res.url);
    updateBanner(ch, res.quality || S.quality);
    updateHeader(ch);
  }

  function loadUrl(url) {
    var v = videoEl();
    if (!v) { return; }

    hideError();
    setSpinner(true);

    var hadSrc = !!(v.currentSrc || v.getAttribute('src'));

    try {
      v.pause();
      v.src = url;
      /* load() только при смене источника: на свежем элементе лишний вызов
         перезапускает пайплайн webOS и первый кадр может не прийти вовсе */
      if (hadSrc && typeof v.load === 'function') { v.load(); }
      var started = v.play();
      if (started && typeof started.then === 'function') {
        started.then(null, function () { note('play() отклонён медиастеком'); });
      }
    } catch (e) {
      note(e);
      S.playing = false;
      onMediaFail();
      return;
    }

    S.paused = false;
    S.playing = false;
    S.loading = true;
    markPlayButton();
    armWatchdog();
  }

  /* Сторож первого кадра.
     45 с вместо 25: у зарубежного CDN НТВ цель сегмента 21 с, и нативному
     HLS на webOS 3.0 нужно набрать буфер ИЗ НЕСКОЛЬКИХ сегментов, прежде чем
     показать кадр. Плюс любой признак жизни медиастека продлевает таймер —
     ловим только настоящую тишину, а не медленную загрузку. */
  var WATCHDOG_MS = 45000;

  function armWatchdog() {
    clearTimeout(S.timers.watchdog);
    S.timers.watchdog = setTimeout(function () {
      if (!S.playing) { onMediaFail(); }
    }, WATCHDOG_MS);
  }

  function onMediaFail() {
    var v = videoEl();
    var url = (v && (v.currentSrc || v.src)) || '';

    /* Дебаунс привязан к URL: иначе быстрый отказ резервного потока
       глушился тем же флагом и зритель смотрел на спиннер до сторожа. */
    if (S.failing && S.failUrl === url) { return; }
    S.failing = true;
    S.failUrl = url;
    S.loading = false;
    setTimeout(function () {
      if (S.failUrl === url) { S.failing = false; }
    }, 900);

    clearTimeout(S.timers.watchdog);
    var ch = currentChannel();
    if (!ch) { showError('нет канала в списке'); return; }

    S.attempt = (S.attempt || 0) + 1;

    var next = fallbackFor(ch, S.attempt);
    if (next) {
      toast(next.label);
      loadUrl(next.url);
      return;
    }

    showError('поток не отвечает');
  }

  /* Очередь резервов: сначала альтернативный CDN того же канала,
     потом mp4-фолбэк, потом честная карточка «сигнал потерян». */
  function fallbackFor(ch, attempt) {
    if (attempt === 1) {
      if (ch.alt && ch.alt.length) {
        return { url: ch.alt[0], label: 'Пробуем резервный поток' };
      }
      var mp4 = mp4Fallback(ch);
      if (mp4) { return { url: mp4, label: 'HLS недоступен — пробуем mp4' }; }
      return null;
    }
    if (attempt === 2 && ch.alt && ch.alt.length > 1) {
      return { url: ch.alt[1], label: 'Пробуем резервный поток' };
    }
    return null;
  }

  function currentTime() {
    var v = videoEl();
    if (!v) { return 0; }
    var t = v.currentTime;
    return (typeof t === 'number' && isFinite(t) && t > 0) ? t : 0;
  }

  function togglePlay() {
    var v = videoEl();
    if (!v) { return; }
    if (S.errorMode) { retry(); return; }

    if (S.paused) {
      try { v.play(); } catch (e) { note(e); }
      S.paused = false;
    } else {
      try { v.pause(); } catch (e2) { note(e2); }
      S.paused = true;
      setSpinner(false);
    }
    markPlayButton();
    toast(S.paused ? 'Пауза' : 'Плей');
  }

  function markPlayButton() {
    var btn = $('ctl-play');
    if (!btn) { return; }
    setIcon(btn, S.paused ? 'play' : 'pause');
    btn.setAttribute('aria-label', S.paused ? 'Плей' : 'Пауза');
  }

  function updateHeader(ch) {
    var el = $('hdr-channel');
    if (el) { el.textContent = ch ? ch.name : ''; }
    var badge = $('badge-quality');
    if (badge) { badge.textContent = S.quality + 'p'; }
  }

  function updateBanner(ch, usedQuality) {
    if (!ch) { return; }
    $('banner-num').textContent = pad2(ch.num);
    $('banner-name').textContent = ch.name;

    var sub = 'сейчас в эфире';
    if (ch.epg && ch.epg.title) { sub += ' · ' + ch.epg.title; }
    if (usedQuality && usedQuality !== S.quality) {
      sub += ' · ' + usedQuality + 'p';
    }
    var subEl = $('banner').getElementsByTagName('div');
    var i;
    for (i = 0; i < subEl.length; i++) {
      if (subEl[i].className === 'banner-sub') { subEl[i].textContent = sub; }
    }

    addClass($('banner'), 'is-on');
    clearTimeout(S.timers.banner);
    S.timers.banner = setTimeout(function () {
      removeClass($('banner'), 'is-on');
    }, 3800);
  }

  /* Человекочитаемый код ошибки медиастека.
     Без него на телевизоре не отличить «сеть не дошла» от «формат не понят»,
     а это два совершенно разных следующих шага. */
  var MEDIA_ERR = {
    1: 'MEDIA_ERR_ABORTED',
    2: 'MEDIA_ERR_NETWORK',
    3: 'MEDIA_ERR_DECODE',
    4: 'MEDIA_ERR_SRC_NOT_SUPPORTED'
  };

  function mediaDiag() {
    var v = videoEl();
    if (!v) { return 'элемента video нет'; }
    var code = (v.error && v.error.code) || 0;
    var url = String(v.currentSrc || v.src || '');
    var host = url.replace(/^[a-z]+:\/\//i, '').split('/')[0];
    var parts = [];
    parts.push(code ? (MEDIA_ERR[code] || ('ERR ' + code)) : 'код ошибки не выставлен');
    parts.push(host || 'URL не задан');
    parts.push('rs=' + v.readyState + ' ns=' + v.networkState);
    return parts.join(' · ');
  }

  function showError(reason) {
    setSpinner(false);
    $('err-reason').textContent = reason || 'поток недоступен';
    var tech = $('err-tech');
    if (tech) { tech.textContent = mediaDiag(); }
    addClass($('error-card'), 'is-on');
    S.errorMode = true;
    rebuildZones();
    setFocus('error', 0);
  }

  function hideError() {
    removeClass($('error-card'), 'is-on');
    S.errorMode = false;
    /* Фокус не должен остаться на кнопке «ПОВТОРИТЬ» уже скрытой карточки:
       иначе стрелки умирают (в nav() нет ветки для зоны error), а OK
       повторно перезапускает поток. */
    if (S.zone === 'error') {
      rebuildZones();
      setFocus('player', S.idx.player);
    }
  }

  function retry() {
    hideError();
    playCurrent(false);
  }

  function toast(msg) {
    var t = $('toast');
    if (!t) { return; }
    t.textContent = msg;
    addClass(t, 'is-on');
    clearTimeout(S.timers.toast);
    S.timers.toast = setTimeout(function () { removeClass(t, 'is-on'); }, 2200);
  }

  function bindVideo() {
    var v = videoEl();
    if (!v) { return; }

    on(v, 'playing', function () {
      S.playing = true;
      S.paused = false;
      S.loading = false;
      clearTimeout(S.timers.watchdog);
      setSpinner(false);
      markPlayButton();
      armUiHide();
      if (S.pendingSeek > 0) {
        try { v.currentTime = S.pendingSeek; } catch (e) { note(e); }
        S.pendingSeek = 0;
      }
    });

    on(v, 'waiting', function () { showUi(); if (!S.paused) { setSpinner(true); } });
    on(v, 'stalled', function () { showUi(); if (!S.paused) { setSpinner(true); } });

    /* Любой признак жизни медиастека продлевает ожидание первого кадра:
       на медленном канале загрузка идёт, но кадра ещё нет. */
    function mediaAlive() {
      if (!S.playing) { armWatchdog(); }
    }
    on(v, 'loadstart', mediaAlive);
    on(v, 'loadedmetadata', mediaAlive);
    on(v, 'progress', mediaAlive);
    on(v, 'canplay', mediaAlive);
    on(v, 'seeking', function () { setSpinner(true); });
    on(v, 'seeked', function () { if (!S.paused) { setSpinner(false); } });

    on(v, 'pause', function () {
      /* программный pause() из loadUrl не должен выглядеть как пауза зрителя */
      if (S.loading) { return; }
      S.paused = true;
      markPlayButton();
      showUi();
    });

    on(v, 'ended', function () {
      S.paused = true;
      markPlayButton();
    });

    on(v, 'error', function () {
      S.playing = false;
      onMediaFail();
    });
  }

  /* ------------------------------------------------------------
     9. Wi-Fi индикатор
     ------------------------------------------------------------ */

  function renderWifi() {
    var markup;
    if (!W.enabled || !W.connected) {
      markup = wifiSvg(0, 'off');
    } else {
      markup = wifiSvg(W.level, W.kind);
    }

    var a = $('btn-wifi');
    var b = $('panel-wifi');
    if (a) { setSvgMarkup(a, markup); a.setAttribute('title', wifiTitle()); }
    if (b) { setSvgMarkup(b, markup); b.setAttribute('title', wifiTitle()); }
  }

  function wifiTitle() {
    if (!W.enabled) { return 'Сеть выключена'; }
    if (!W.connected) { return 'Нет подключения к интернету'; }
    return 'Подключено · уровень ' + W.level + '/4';
  }

  /* Индикатор сети — ТОЛЬКО статус, без единого системного вызова.
     navigator.onLine есть в Chromium 38 и не требует ни luna, ни прав. */
  function startNetwork() {
    applyOnline((typeof navigator.onLine === 'boolean') ? navigator.onLine : true);
    on(window, 'online', function () { applyOnline(true); });
    on(window, 'offline', function () { applyOnline(false); });
  }

  function applyOnline(up) {
    W.enabled = true;
    W.kind = up ? 'wifi' : 'off';
    W.connected = !!up;
    W.level = up ? 4 : 0;
    W.ssid = '';
    renderWifi();
  }

  /* ------------------------------------------------------------
     10. mute / анимации / настройки
     ------------------------------------------------------------ */

  function toggleMute() {
    S.muted = !S.muted;
    var v = videoEl();
    if (v) {
      v.muted = S.muted;
      if (!S.muted && v.volume === 0) { v.volume = 1; }
    }
    store.set('orbit.muted', S.muted ? '1' : '0');
    renderMute();
    syncSettings();
    toast(S.muted ? 'Звук выключен' : 'Звук включён');
  }

  function renderMute() {
    var btn = $('btn-mute');
    if (!btn) { return; }
    setIcon(btn, S.muted ? 'mute' : 'volume');
    btn.setAttribute('aria-label', S.muted ? 'Включить звук' : 'Выключить звук');
    btn.setAttribute('title', S.muted ? 'Звук выключен' : 'Звук включён');
  }

  function setAnimations(on_) {
    S.animations = !!on_;
    store.set('orbit.anim', S.animations ? '1' : '0');
    toggleClass(document.documentElement, 'no-anim', !S.animations);
    syncSettings();
  }

  function syncSettings() {
    var rows = qsa('#settings-tray .q-pill');
    for (var i = 0; i < rows.length; i++) {
      var what = rows[i].getAttribute('data-setting');
      var val = rows[i].getElementsByTagName('span');
      var cell = null;
      var j;
      for (j = 0; j < val.length; j++) {
        if (val[j].className === 'q-value') { cell = val[j]; }
      }
      if (!cell) { continue; }
      if (what === 'anim') { cell.textContent = S.animations ? 'Вкл' : 'Выкл'; }
      if (what === 'quality') { cell.textContent = S.quality + 'p'; }
    }
  }

  /* ------------------------------------------------------------
     11. действия фокуса
     ------------------------------------------------------------ */

  function act() {
    var zone = S.zone;
    var idx = S.idx[zone] || 0;
    var list = Z[zone] || [];
    var el = list[idx];
    if (!el) { return; }

    if (zone === 'error') { retry(); return; }

    if (zone === 'player') {
      if (el.id === 'ctl-play') { togglePlay(); return; }
      openPanel();               /* дом и плейлист ведут в панель каналов */
      return;
    }

    if (zone === 'header') {
      if (el.id === 'badge-quality') { openQuality(); return; }
      if (el.id === 'btn-mute') { toggleMute(); return; }
      if (el.id === 'panel-close') { goPlayer(); return; }
      return;
    }

    if (zone === 'quality') {
      var q = parseInt(el.getAttribute('data-quality'), 10);
      setQuality(q);
      closeQuality();
      setFocus('player', S.idx.player);
      return;
    }

    if (zone === 'channels') {
      var target = parseInt(el.getAttribute('data-ch'), 10);
      selectChannel(target);
      goPlayer();
      return;
    }

    if (zone === 'panelbar') { openSettings(); return; }

    if (zone === 'settings') {
      var what = el.getAttribute('data-setting');
      if (what === 'anim') { setAnimations(!S.animations); return; }
      if (what === 'quality') {
        /* лоток качества живёт в экране плеера: из панели каналов сначала
           переходим туда, иначе setFocus('quality') упадёт на пустой зоне */
        var fromPanel = S.screen !== 'player';
        closeSettings();
        if (fromPanel) { goPlayer(); }
        openQuality();
        return;
      }
    }
  }

  function selectChannel(i) {
    if (isNaN(i) || i < 0 || i >= S.channels.length) { return; }
    S.channel = i;
    store.set('orbit.channel', i);
    S.idx.channels = i;
    playCurrent(false);
  }

  function channelStep(delta) {
    if (!S.channels.length) { return; }
    var next = S.channel + delta;
    if (next < 0) { next = S.channels.length - 1; }
    if (next >= S.channels.length) { next = 0; }
    selectChannel(next);
    if (S.screen !== 'player') { goPlayer(); }
  }

  /* ------------------------------------------------------------
     12. навигация
     ------------------------------------------------------------ */

  /* Куда вернуть фокус, когда закрывается накладка настроек */
  function zoneUnderOverlay() {
    return S.screen === 'panel' ? 'channels' : 'player';
  }

  /* Шаг по зоне с переходом через край: любая кнопка достижима
     в одном направлении, даже если она одна в зоне. */
  function stepIndex(zone, delta) {
    var list = Z[zone] || [];
    if (!list.length) { return; }
    var next = (S.idx[zone] || 0) + delta;
    if (next < 0) { next = list.length - 1; }
    if (next > list.length - 1) { next = 0; }
    setFocus(zone, next);
  }

  function nav(dir) {
    if (S.screen === 'splash') { finishSplash(); return; }
    if (S.errorMode) { return; }

    var zone = S.zone;
    var idx = S.idx[zone] || 0;

    /* Настройки — накладка поверх ЛЮБОГО экрана, поэтому обрабатываются
       до ветвления по экранам. */
    if (zone === 'settings') {
      if (dir === 'up') { stepIndex('settings', -1); return; }
      if (dir === 'down') { stepIndex('settings', 1); return; }
      if (dir === 'left' || dir === 'right') {
        var underSettings = zoneUnderOverlay();
        closeSettings();
        setFocus(underSettings, S.idx[underSettings]);
        return;
      }
      return;
    }

    if (S.screen === 'player') {

      if (zone === 'quality') {
        if (dir === 'left') { closeQuality(); setFocus('header', 0); return; }
        if (dir === 'up') { stepIndex('quality', -1); return; }
        if (dir === 'down') {
          if (idx + 1 < Z.quality.length) { setFocus('quality', idx + 1); }
          else { closeQuality(); setFocus('player', S.idx.player); }
          return;
        }
        return;
      }

      /* шапка: бейдж качества, Wi-Fi, звук. ВВЕРХ из шапки — лоток качества
         (достижимо и стрелками, а не только мышью) */
      if (zone === 'header') {
        if (dir === 'left') { stepIndex('header', -1); return; }
        if (dir === 'right') { stepIndex('header', 1); return; }
        if (dir === 'up') { openQuality(); return; }
        if (dir === 'down') { setFocus('player', S.idx.player); return; }
        return;
      }

      if (zone === 'player') {
        if (dir === 'left') { stepIndex('player', -1); return; }
        if (dir === 'right') { stepIndex('player', 1); return; }
        if (dir === 'up') { setFocus('header', 0); return; }
        if (dir === 'down') { openPanel(); return; }
        return;
      }
      return;
    }

    if (S.screen === 'panel') {

      if (zone === 'header') {
        if (dir === 'left') { stepIndex('header', -1); return; }
        if (dir === 'right') { stepIndex('header', 1); return; }
        if (dir === 'down') { setFocus('channels', S.idx.channels); return; }
        return;
      }

      if (zone === 'channels') {
        if (dir === 'left') { stepIndex('channels', -1); scrollRail(false); return; }
        if (dir === 'right') { stepIndex('channels', 1); scrollRail(false); return; }
        if (dir === 'up') { setFocus('header', 0); return; }
        if (dir === 'down') { setFocus('panelbar', 0); return; }
        return;
      }

      if (zone === 'panelbar') {
        if (dir === 'left' || dir === 'right') { stepIndex('panelbar', dir === 'left' ? -1 : 1); return; }
        if (dir === 'up') { setFocus('channels', S.idx.channels); return; }
        return;
      }
    }
  }

  function goBack() {
    if (S.screen === 'splash') { finishSplash(); return; }

    if (S.errorMode) { hideError(); goPlayer(); return; }

    if (S.zone === 'settings') {
      var under = zoneUnderOverlay();
      closeSettings();
      setFocus(under, S.idx[under]);
      return;
    }

    if (S.zone === 'quality') {
      closeQuality();
      setFocus('player', S.idx.player);
      return;
    }

    if (S.screen === 'panel') { goPlayer(); return; }

    if (S.zone !== 'header') { setFocus('header', 0); return; }

    /* Back из верхней строки — закрыть приложение средствами webOS */
    var luna = window.OrbitLuna;
    if (luna && luna.available) {
      luna.request('luna://com.webos.applicationManager/close', { id: APP_ID },
        function () {}, function () { toast('Выход: нажмите Back ещё раз'); });
    } else {
      toast('Back: выход (на ТВ закроет приложение)');
    }
  }

  /* ------------------------------------------------------------
     13. пульт и мышь
     ------------------------------------------------------------ */

  function bindKeys() {
    if (!window.OrbitRemote) { return; }

    /* любая клавиша — активность: возвращает автоскрытый интерфейс
       и перевзводит таймер. Клавиша при этом работает как обычно,
       без «слепого» съедания первого нажатия. */
    function act_(fn) {
      return function (e) {
        showUi();
        fn(e);
        /* состояние могло измениться (закрылся лоток/экран) — перевзводим таймер */
        armUiHide();
      };
    }

    window.OrbitRemote.bind({
      left: act_(function () { nav('left'); }),
      right: act_(function () { nav('right'); }),
      up: act_(function () { nav('up'); }),
      down: act_(function () { nav('down'); }),
      ok: act_(function () { act(); }),
      back: act_(function () { goBack(); }),
      togglePlay: act_(function () { togglePlay(); }),
      channelUp: act_(function () { channelStep(1); }),
      channelDown: act_(function () { channelStep(-1); }),
      mute: act_(function () { toggleMute(); }),
      blue: act_(function () { openSettings(); }),
      info: act_(function () {
        var ch = currentChannel();
        if (!ch) { return; }
        toast(pad2(ch.num) + ' · ' + ch.name + ' · ' + S.quality + 'p');
      })
    });
  }

  /* ------------------------------------------------------------
     14. заставка
     ------------------------------------------------------------ */

  function finishSplash() {
    if (S.screen !== 'splash') { return; }
    clearTimeout(S.timers.splash);
    goPlayer();
    /* поток грузим после заставки: иначе сплэш соревнуется за сеть
       и канал не успевает начаться к моменту показа плеера */
    if (!S.playing) { playCurrent(false); }
  }

  /* ------------------------------------------------------------
     15. масштаб под окно (на ТВ всегда 1:1)
     ------------------------------------------------------------ */

  function fitStage() {
    var w = window.innerWidth;
    var h = window.innerHeight;
    var scale = Math.min(w / 1920, h / 1080);
    var stage = $('stage');
    if (!stage) { return; }

    if (Math.abs(scale - 1) < 0.002) {
      stage.style.transform = '';
      stage.style.webkitTransform = '';
      stage.style.left = '0px';
      stage.style.top = '0px';
      return;
    }

    var tx = 'scale(' + scale + ')';
    stage.style.transform = tx;
    stage.style.webkitTransform = tx;
    stage.style.left = Math.round((w - 1920 * scale) / 2) + 'px';
    stage.style.top = Math.round((h - 1080 * scale) / 2) + 'px';
  }

  /* ------------------------------------------------------------
     16. плейлист по URL (расширение, работает уже сейчас)
     ------------------------------------------------------------ */

  function addChannelsFromPlaylist(list) {
    if (!list || !list.length) { return 0; }
    var known = {};
    var i;
    for (i = 0; i < S.channels.length; i++) { known[S.channels[i].id] = true; }

    var added = 0;
    for (i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || !e.url) { continue; }
      var id = 'pl' + added + '_' + (e.name || '').replace(/\W+/g, '').toLowerCase();
      if (known[id]) { continue; }
      S.channels.push(normalizeChannel({
        id: id,
        name: e.name || ('Канал ' + (S.channels.length + 1)),
        group: e.group || '',
        logo: e.logo || '',
        background: '#141414',
        streams: { '1080': e.url, '720': e.url, '480': e.url },
        mp4: ''
      }, S.channels.length));
      added++;
    }

    if (added) {
      renderRail();
      rebuildZones();
    }
    return added;
  }

  function loadPlaylistFromUrl(url, done) {
    var p = playlist();
    if (!p || typeof p.parseM3U !== 'function') {
      if (done) { done('js/playlist.js не загружен', 0); }
      return;
    }

    var xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      if (xhr.status >= 200 && xhr.status < 300) {
        var parsed = p.parseM3U(xhr.responseText || '');
        var n = addChannelsFromPlaylist(parsed);
        if (done) { done(null, n); }
      } else if (done) {
        done('HTTP ' + xhr.status, 0);
      }
    };
    try { xhr.send(null); } catch (e) { note(e); if (done) { done('запрос не отправлен', 0); } }
  }

  /* ------------------------------------------------------------
     17. старт
     ------------------------------------------------------------ */

  function boot() {
    S.quality = parseInt(store.get('orbit.quality', '1080'), 10);
    if (isNaN(S.quality)) { S.quality = 1080; }
    S.animations = store.get('orbit.anim', '1') !== '0';
    S.muted = store.get('orbit.muted', '0') === '1';
    S.channel = parseInt(store.get('orbit.channel', '0'), 10);
    if (isNaN(S.channel) || S.channel < 0) { S.channel = 0; }

    initChannels();
    if (S.channel >= S.channels.length) { S.channel = 0; }

    renderRail();
    rebuildZones();

    /* статичные иконки */
    var i;
    var qc = qsa('#quality-tray .q-check');
    for (i = 0; i < qc.length; i++) { setIcon(qc[i], 'check'); }

    setIcon($('ctl-home'), 'home');
    setIcon($('ctl-list'), 'list');
    setIcon($('panel-close'), 'close');
    setIcon($('btn-settings'), 'settings');
    var pills = qsa('#settings-tray .q-pill');
    for (i = 0; i < pills.length; i++) { addClass(pills[i], 'no-check'); }

    markPlayButton();
    renderMute();
    renderWifi();
    markQuality();
    updateHeader(currentChannel());
    setAnimations(S.animations);
    syncSettings();
    fitStage();
    on(window, 'resize', fitStage);

    bindVideo();
    bindKeys();
    startNetwork();

    var v = videoEl();
    if (v) { v.muted = S.muted; }

    showScreen('splash');

    S.timers.splash = setTimeout(finishSplash, 1900);
    on(document, 'keydown', function () {
      if (S.screen === 'splash') { finishSplash(); }
    });

    /* необязательный плейлист из конфига */
    if (window.ORBIT_DEFAULT_PLAYLIST_URL) {
      loadPlaylistFromUrl(window.ORBIT_DEFAULT_PLAYLIST_URL, function (err, n) {
        if (!err && n) { toast('Плейлист: +' + n + ' каналов'); }
      });
    }

    hideCursorLoop();
    bindPointer();

    if (window.ORBIT_DEBUG && window.console) {
      window.console.log('orbit iptv: каналов ' + S.channels.length +
        ', качество ' + S.quality + 'p, luna ' + (window.OrbitLuna && window.OrbitLuna.available));
    }
  }

  /* Magic Remote: hover меняет фокус только после реального движения
     указателя — иначе он «залипает» на элементов, над которыми случайно
     оказался курсор. Через 3 с без движения считаем, что управляют
     пультом, и мышь больше не перехватывает фокус. */
  function bindPointer() {
    var idle = 0;

    /* Любое событие пульта или мыши возвращает интерфейс и сбрасывает таймер,
       включая клавиши, не занятые навигацией (цифры, цветные). */
    on(document, 'keydown', function () { showUi(); });

    on(document, 'mousemove', function (e) {
      if (e && typeof e.screenX === 'number') {
        if (e.screenX !== idle) { idle = e.screenX; }
      }
      S.pointerActive = true;
      showUi();
      removeClass(document.body, 'hide-cursor');
      clearTimeout(S.timers.pointer);
      S.timers.pointer = setTimeout(function () {
        S.pointerActive = false;
        addClass(document.body, 'hide-cursor');
      }, 3000);
    });

    on(document, 'wheel', function () { S.pointerActive = true; showUi(); });
  }

  function hideCursorLoop() {
    var timer = 0;
    on(document, 'mousemove', function () {
      removeClass(document.body, 'hide-cursor');
      clearTimeout(timer);
      timer = setTimeout(function () { addClass(document.body, 'hide-cursor'); }, 4000);
    });
  }

  /* публичный API для расширения (FX, плейлисты, отладка) */
  window.OrbitApp = {
    state: S,
    channels: function () { return S.channels; },
    refresh: function () {
      initChannels();
      renderRail();
      rebuildZones();
      markQuality();
      markPlayButton();
      renderMute();
      renderWifi();
      updateHeader(currentChannel());
      goPlayer();
    },
    selectChannel: function (i) { selectChannel(i); goPlayer(); },
    setQuality: function (q) { setQuality(q); },
    setAnimations: function (v) { setAnimations(v); },
    toggleMute: toggleMute,
    openPanel: openPanel,
    goPlayer: goPlayer,
    openSettings: openSettings,
    loadPlaylistFromUrl: loadPlaylistFromUrl,
    retry: retry,
    /* для тестов: что реально попало в зоны фокуса текущего экрана */
    zones: function () {
      var out = {};
      var name;
      for (name in Z) {
        if (Object.prototype.hasOwnProperty.call(Z, name)) { out[name] = Z[name].length; }
      }
      return out;
    },
    /* для тестов/отладки: автоскрытие интерфейса дергается вручную */
    hideUi: hideUi,
    showUi: showUi,
    uiHideMs: UI_HIDE_MS,
    watchdogMs: WATCHDOG_MS
  };

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(boot, 0);
  } else {
    on(document, 'DOMContentLoaded', boot);
  }

}());
