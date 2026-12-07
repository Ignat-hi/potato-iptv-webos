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
     * Wi-Fi индикатор по navigator.onLine (4 дуги / крестик, live)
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
    if (el && el.classList && !el.classList.contains(cls)) { el.classList.add(cls); }
  }
  function removeClass(el, cls) {
    if (el && el.classList && el.classList.contains(cls)) { el.classList.remove(cls); }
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
    return (typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v)) ? v : '#171009';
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
    search: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><line x1="16.5" y1="16.5" x2="21" y2="21"/></svg>',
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
    guideOpen: false,
    searchOpen: false,
    favoritesOnly: false,
    epg: null,
    epgUrl: '',
    playlistText: '',
    guideReturn: 'player',
    guideModel: null,
    override: null,
    trayHover: '',
    timers: {
      banner: 0, watchdog: 0, toast: 0, splash: 0, ui: 0,
      reminders: 0, epg: 0, stall: 0, pointer: 0
    }
  };

  /* Экземпляры модулей создаются лениво: приложение должно работать,
     даже если какой-то из js-файлов не подключён в index.html. */
  var FAV = null;
  var REM = null;
  var EPGLIVE = null;
  var GUIDE = null;
  var XT_CREDS = null;
  /* Контроллер MSE-плеера (js/mseplayer.js). Создаётся при первом
     MSE-канале и переиспользуется между включениями. */
  var MSE = null;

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

  /* через сколько миллисекунд бездействия во время просмотра прячем
     шапку и нижнюю панель (клавиша или мышь возвращают их).
     5000 — как в README и css/style.css. */
  var UI_HIDE_MS = 5000;

  /* ------------------------------------------------------------
     3. каналы
     ------------------------------------------------------------ */

  function playlist() { return window.OrbitPlaylist || null; }

  function hasFn(object, name) {
    return !!object && typeof object[name] === 'function';
  }

  /* localStorage на webOS/file:// может бросать уже при чтении свойства */
  function safeStorage() {
    try { return window.localStorage; } catch (e) { return null; }
  }

  function favoritesStore() {
    if (FAV) { return FAV; }
    if (!hasFn(window.OrbitFavorites, 'create')) { return null; }
    FAV = window.OrbitFavorites.create(safeStorage(), {});
    return FAV;
  }

  function remindersStore() {
    if (REM) { return REM; }
    if (!hasFn(window.OrbitReminders, 'create')) { return null; }
    REM = window.OrbitReminders.create(safeStorage(), {});
    return REM;
  }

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
      epg: (src.epg && typeof src.epg === 'object') ? src.epg : null,
      epgId: typeof src.epgId === 'string' ? src.epgId : '',
      /* явно заданный в конфиге epgId не перетираем сопоставлением XMLTV */
      epgIdFixed: !!(typeof src.epgId === 'string' && src.epgId.length),
      tvgId: typeof src.tvgId === 'string' ? src.tvgId : '',
      tvgName: typeof src.tvgName === 'string' ? src.tvgName : '',
      tvgChno: (typeof src.tvgChno === 'number' && src.tvgChno > 0) ? src.tvgChno : 0,
      tvgRec: (typeof src.tvgRec === 'number' && src.tvgRec > 0) ? src.tvgRec : 0,
      catchup: typeof src.catchup === 'string' ? src.catchup : '',
      catchupSource: typeof src.catchupSource === 'string' ? src.catchupSource : '',
      catchupDays: (typeof src.catchupDays === 'number' && src.catchupDays > 0) ? src.catchupDays : 0,
      /* catchup-enable может выключить архив у канала, у которого атрибуты
         архив всё-таки объявляют; catchup-time задаёт окно в секундах.
         js/catchup.js читает оба поля — без них «0» и срок теряются. */
      catchupEnable: typeof src.catchupEnable === 'string' ? src.catchupEnable : '',
      catchupTime: (typeof src.catchupTime === 'number' && src.catchupTime > 0) ? src.catchupTime : 0,
      catchupCorrection: (typeof src.catchupCorrection === 'number' && isFinite(src.catchupCorrection))
        ? src.catchupCorrection : 0,
      timeshift: typeof src.timeshift === 'string' ? src.timeshift : '',
      userAgent: typeof src.userAgent === 'string' ? src.userAgent : '',
      referrer: typeof src.referrer === 'string' ? src.referrer : '',
      /* 'mse' — поток играет hls.js поверх MediaSource, а не нативный
         <video src>; пусто — обычный нативный HLS-путь. */
      engine: typeof src.engine === 'string' ? src.engine : '',
      xtream: (src.xtream && typeof src.xtream === 'object') ? src.xtream : null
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

  var RAIL_LOGO_HEAD = 12;
  var RAIL_LOGO_BEHIND = 8;
  var RAIL_LOGO_AHEAD = 24;

  /* Прошлое окно логотипов: при сдвиге фокуса пересканируем только
     объединение старого и нового окон, а не все 3000 карточек. */
  var railLogoFrom = -1;
  var railLogoTo = -1;

  /* Догружаем логотипы карточек в окне вокруг фокуса и выгружаем src
     у карточек, ушедших из окна: иначе 3000 каналов держат 3000 картинок
     в памяти к концу прокрутки. */
  function ensureRailLogos(fromPos, toPos) {
    var rail = $('rail');
    if (!rail || !rail.children) { return; }
    var n = rail.children.length;
    var from = fromPos < 0 ? 0 : fromPos;
    var to = toPos > n - 1 ? n - 1 : toPos;
    var scanFrom = from;
    var scanTo = to;
    var i;
    var img;
    if (railLogoFrom >= 0 && railLogoFrom < scanFrom) { scanFrom = railLogoFrom; }
    if (railLogoTo > scanTo) { scanTo = railLogoTo; }
    if (scanFrom < 0) { scanFrom = 0; }
    if (scanTo > n - 1) { scanTo = n - 1; }
    for (i = scanFrom; i <= scanTo; i++) {
      img = rail.children[i].getElementsByTagName('img')[0];
      if (!img) { continue; }
      if (i >= from && i <= to) {
        if (!img.getAttribute('src') && img.getAttribute('data-logo')) {
          img.src = img.getAttribute('data-logo');
        }
      } else if (img.getAttribute('src')) {
        img.removeAttribute('src');
      }
    }
    railLogoFrom = n ? from : -1;
    railLogoTo = n ? to : -1;
  }

  function renderRail() {
    var rail = $('rail');
    if (!rail) { return; }
    emptyNode(rail);

    var fav = favoritesStore();
    /* Хэш избранного собираем один раз: fav.has — линейный поиск по
       списку до 500 id, а вызывать его дважды на каждую из 3000 карточек
       значит квадратичный рендер. */
    var favIds = Object.create ? Object.create(null) : {};
    var favList = fav ? fav.list() : [];
    var fi;
    for (fi = 0; fi < favList.length; fi++) { favIds['#' + favList[fi]] = true; }
    var onlyFav = !!(S.favoritesOnly && fav);
    var shown = 0;
    var i, ch, card, inner, txt, num, img, star;
    for (i = 0; i < S.channels.length; i++) {
      ch = S.channels[i];
      if (onlyFav && !favIds['#' + ch.id]) { continue; }
      shown++;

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
        /* 3000 каналов Xtream = 3000 запросов логотипов на каждый рендер
           карусели. Грузим только окно вокруг фокуса; без src карточка
           показывает название текстом (штатный фолбэк). */
        img.setAttribute('data-logo', ch.logo);
        if (shown <= RAIL_LOGO_HEAD) { img.src = ch.logo; }
        bindLogo(img, card);
        inner.appendChild(img);
      }

      /* название — это текст, а не разметка; видно, пока логотипа нет */
      txt = document.createElement('div');
      txt.className = 'card-txt';
      txt.style.fontSize = cardFontSize(ch.name) + 'px';
      txt.textContent = ch.name;
      inner.appendChild(txt);

      if (fav && favIds['#' + ch.id]) {
        star = document.createElement('div');
        star.className = 'card-fav';
        star.textContent = '★';
        inner.appendChild(star);
      }

      /* номер живёт на «корешке» билета — отдельной полосе под логотипом;
         внутрь .card-in его не кладём: там overflow: hidden и место
         зарезервировано под логотип/название канала */
      num = document.createElement('div');
      num.className = 'card-num';
      num.textContent = pad2(ch.num);

      card.appendChild(inner);
      card.appendChild(num);
      rail.appendChild(card);
    }

    /* первые RAIL_LOGO_HEAD карточек уже получили src при сборке */
    railLogoFrom = shown ? 0 : -1;
    railLogoTo = shown ? Math.min(shown - 1, RAIL_LOGO_HEAD - 1) : -1;

    var emptySub = $('panel-empty-sub');
    if (emptySub) {
      emptySub.textContent = S.favoritesOnly
        ? 'в избранном пусто — нажмите зелёную кнопку на канале'
        : 'плейлист не загружен или пуст';
    }
    toggleClass($('panel-empty'), 'is-on', shown === 0);
  }

  /* Пересобрать ряд, сохранив фокус панели: карточки пересоздаются,
     и класс .is-focused теряется вместе со старыми узлами. Без этого
     фоновое обновление EPG/плейлиста оставляло панель без кольца. */
  function refreshRail() {
    var keepCh = null;
    if (S.screen === 'panel') {
      var current = (Z.channels || [])[S.idx.channels || 0];
      if (current) { keepCh = current.getAttribute('data-ch'); }
    }
    renderRail();
    rebuildZones();
    if (S.screen !== 'panel') { return; }
    var pos = -1;
    var list = Z.channels || [];
    var i;
    if (keepCh !== null) {
      for (i = 0; i < list.length; i++) {
        if (list[i].getAttribute('data-ch') === keepCh) { pos = i; break; }
      }
    }
    if (pos < 0) { pos = channelDomIndex(S.channel); }
    if (pos < 0) { pos = 0; }
    if (!setFocus('channels', pos)) { setFocus('panelbar', 0); }
    scrollRail(true);
  }

  /* логотип включаем только когда он реально загрузился:
     иначе карточка показывает название текстом (штатный фолбэк) */
  function bindLogo(img, card) {
    on(img, 'load', function () {
      /* повторная загрузка после временной ошибки обязана вернуть логотип:
         без сброса inline display карточка останется без имени (has-logo
         скрывает текст, а img по-прежнему display:none) */
      img.style.display = '';
      addClass(card, 'has-logo');
    });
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
    ensureRailLogos(S.idx.channels - RAIL_LOGO_BEHIND, S.idx.channels + RAIL_LOGO_AHEAD);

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
    var names = ['header', 'player', 'quality', 'channels', 'panelbar', 'settings', 'error',
      'searchbar', 'searchinput', 'search'];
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

  /* Позиция элемента в текущей зоне на момент события: bindMouse не должен
     запоминать индекс навсегда — после пересборки зоны он устаревает. */
  function zoneIndexOf(zone, el) {
    var list = Z[zone] || [];
    for (var i = 0; i < list.length; i++) {
      if (list[i] === el) { return i; }
    }
    return -1;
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
      var pos = zoneIndexOf(zone, el);
      if (pos < 0) { pos = idx; }
      if (zone === 'quality' || zone === 'settings') {
        S.trayHover = zone;
        showTray(zone, true);
      }
      setFocus(zone, pos);
      /* после setFocus: scrollRail считает позицию по новому S.idx */
      if (zone === 'channels') { scrollRail(false); }
    });

    on(el, 'click', function () {
      if (S.screen === 'splash') { return; }
      if (S.errorMode && zone !== 'error') { return; }
      showUi();
      var pos = zoneIndexOf(zone, el);
      if (pos < 0) { pos = idx; }
      setFocus(zone, pos);
      act();
      /* действие могло закрыть накладку — таймер скрытия взводим заново,
         как это делает клавиатурный обработчик act_ */
      armUiHide();
    });
  }

  /* Снять кольцо фокуса с элементов приложения, не трогая гид: у него
     собственный .guide-cell.is-focused, который сбрасывает только GUIDE. */
  function clearFocusRing() {
    var focused = qsa('.is-focused');
    for (var i = 0; i < focused.length; i++) {
      if (hasClass(focused[i], 'guide-cell')) { continue; }
      removeClass(focused[i], 'is-focused');
    }
  }

  function setFocus(zone, idx) {
    var list = Z[zone] || [];
    if (!list.length) { return false; }

    if (typeof idx !== 'number' || isNaN(idx)) { idx = S.idx[zone] || 0; }
    if (idx < 0) { idx = 0; }
    if (idx > list.length - 1) { idx = list.length - 1; }

    clearFocusRing();

    S.zone = zone;
    S.idx[zone] = idx;
    addClass(list[idx], 'is-focused');

    showTray('quality', zone === 'quality');
    showTray('settings', zone === 'settings');
    if (zone === 'search') { ensureSearchVisible(); }
    return true;
  }

  function showTray(which, visible) {
    var el = $(which + '-tray');
    if (!el) { return; }
    toggleClass(el, 'is-on', !!visible);
    if (!visible && S.trayHover === which) { S.trayHover = ''; }
  }

  /* ---------- автоскрытие шапки и нижней панели ----------
     Зритель смотрит канал — интерфейс не должен висеть поверх видео.
     Любая клавиша или движение указателя возвращают его. */

  function canHideUi() {
    if (S.screen !== 'player') { return false; }
    if (S.guideOpen || S.searchOpen) { return false; }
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
    clearFocusRing();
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
    /* В режиме ошибки карточка модальна: любой переход в плеер не должен
       снимать с неё фокус (иначе OK на мёртвой нижней панели). */
    if (S.errorMode) { setFocus('error', 0); return; }
    setFocus('player', S.idx.player);
  }

  function openPanel() {
    showScreen('panel');
    /* showScreen уже пересобрал зоны — второй rebuild только тратил время */
    /* S.channel — глобальный индекс, а зона каналов может быть отфильтрована
       избранным; фокус ставим по data-ch, иначе подсветится чужая карточка. */
    var pos = channelDomIndex(S.channel);
    if (pos < 0) { pos = 0; }
    /* если каналов нет — фокус уходит на шестерёнку, иначе он теряется
       и панель становится безвыходной кроме BACK */
    if (!setFocus('channels', pos)) { setFocus('panelbar', 0); }
    scrollRail(true);
  }

  function openQuality() {
    if (S.errorMode) { return; }
    var ch = currentChannel();
    if (ch && !hasReadableQuality(ch)) {
      /* Один поток без читаемого качества: 480/720/1080 в меню — выдумка,
         выбор ничего не переключит. Честно говорим, кто задаёт качество. */
      toast('Качество задаёт провайдер');
      return;
    }
    S.trayHover = '';
    markQuality();
    showTray('quality', true);
    setFocus('quality', qualityIndex(S.quality));
  }

  function closeQuality() {
    showTray('quality', false);
  }

  function openSettings() {
    if (S.errorMode) { return; }
    /* Настройки — накладка поверх любого экрана; как и openSearch/openGuide,
       сначала закрываем конкурирующие оверлеи, иначе лоток открывается
       невидимым под гидом/поиском и стрелки умирают. */
    if (S.guideOpen) { closeGuide(); }
    if (S.searchOpen) { closeSearch(); }
    closeQuality();
    S.trayHover = '';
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

  /* '0' (playlist.UNKNOWN_QUALITY) — поток без читаемого качества: в шапке
     это AUTO, а не 1080p из предпочтения зрителя. */
  function qualityText(value) {
    var q = parseInt(value, 10);
    return (isFinite(q) && q > 0) ? (q + 'p') : 'AUTO';
  }

  /* Есть ли у канала хоть один поток с числовым качеством: у канала с
     единственным потоком '0' меню 480/720/1080 только выдумывает выбор. */
  function hasReadableQuality(ch) {
    if (!ch || !ch.streams || typeof ch.streams !== 'object') { return false; }
    var key;
    var q;
    for (key in ch.streams) {
      if (!Object.prototype.hasOwnProperty.call(ch.streams, key)) { continue; }
      q = parseInt(key, 10);
      if (isFinite(q) && q > 0 &&
          typeof ch.streams[key] === 'string' && ch.streams[key].length) {
        return true;
      }
    }
    return false;
  }

  function markQuality() {
    var ch = currentChannel();
    var autoOnly = !!ch && !hasReadableQuality(ch);
    var pills = qsa('#quality-tray .q-pill');
    for (var i = 0; i < pills.length; i++) {
      var q = parseInt(pills[i].getAttribute('data-quality'), 10);
      /* У AUTO-канала ни одна пилюля не «текущая»: предпочтение 1080p —
         не качество его единственного потока. */
      toggleClass(pills[i], 'is-current', !autoOnly && q === S.quality);
      /* Качество, которого у канала нет: резолвер увёл бы на другой поток.
         У текущего предпочтения «недоступно» не показываем — иначе на одной
         пилюле висят и is-current, и is-off. */
      var off = !!ch && !qualityOffered(ch, q);
      if (!autoOnly && q === S.quality) { off = false; }
      toggleClass(pills[i], 'is-off', off);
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
    /* 0 — поток без читаемого качества: не подменяем его запрошенным q,
       иначе бейдж и тост печатают «1080p» для AUTO-потока. */
    var actual = (after && typeof after.quality === 'number' && isFinite(after.quality))
      ? after.quality : q;

    S.quality = q;
    store.set('orbit.quality', q);
    markQuality();
    syncSettings();

    if (S.screen === 'player') {
      if (S.override) {
        /* Архив — фиксированный URL с качеством провайдера: не подменяем
           его прямым эфиром, иначе баннер и поток разъезжаются. */
        $('badge-quality').textContent = q + 'p';
        toast('Качество архива задаёт провайдер');
        return;
      }
      /* Сначала сравниваем РЕЗОЛВНУТЫЕ адреса: если оба качества ведут на
         один поток, перезапускать его нельзя (чёрный кадр/спиннер). Бейдж
         показываем фактическое качество резолвера, а не запрошенное. */
      if (before && after && before.url === after.url) {
        updateHeader(ch, actual);
        toast('У канала один поток — ' + qualityText(actual));
        return;
      }
      playCurrent(true);
      return;
    }
    $('badge-quality').textContent = q + 'p';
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
      return p.fallbackMp4(ch) || '';
    }
    return ch.mp4 || '';
  }

  function playCurrent(keepTime) {
    var ch = currentChannel();
    if (!ch) {
      stopMse();
      showError('нет канала в списке');
      return;
    }

    var res = resolveUrl(ch, S.quality);
    if (!res || !res.url) {
      stopMse();
      setSpinner(false);
      showError('у канала не задан поток');
      updateBanner(ch, S.quality);
      return;
    }

    S.attempt = 0;
    if (!S.override && isMseChannel(ch)) {
      /* hls.js кормит MediaSource сам; keepTime для live модуль
         игнорирует — новый MediaSource начинает новую шкалу времени. */
      playMse(res.url, keepTime ? currentTime() : 0);
    } else {
      loadUrl(res.url, keepTime ? currentTime() : 0);
    }
    /* res.quality может быть 0 (AUTO) — не подменяем его предпочтением. */
    updateBanner(ch, res.quality || S.quality);
    updateHeader(ch, res.quality);
  }

  function loadUrl(url, seekTo) {
    var v = videoEl();
    if (!v) { return; }

    /* Нативный путь: живой MSE-инстанс обязан умереть, иначе hls.js
       и <video src> будут драться за один медиаэлемент. */
    stopMse();

    hideError();
    setSpinner(true);
    clearStallWatch();
    /* Новый load — новый эпизод отказа: старый дебаунс по URL не должен
       глушить быстрый повторный отказ (retry того же адреса). Внутри
       одной загрузки сравнение failUrl по-прежнему ловит дубли событий. */
    S.failing = false;
    S.failUrl = '';
    /* seek — явный аргумент загрузки, а не глобальное состояние: иначе
       поворот качества/архив/retry применяли чужую позицию. */
    S.pendingSeek = (typeof seekTo === 'number' && isFinite(seekTo) && seekTo > 0) ? seekTo : 0;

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

  /* ------------------------------------------------------------
     MSE-каналы: hls.js поверх MediaSource (js/mseplayer.js)
     ------------------------------------------------------------ */

  function mseApi() {
    return hasFn(window.OrbitMsePlayer, 'create') ? window.OrbitMsePlayer : null;
  }

  function isMseChannel(ch) {
    var api = mseApi();
    if (api && typeof api.handles === 'function') { return api.handles(ch); }
    return !!(ch && ch.engine === 'mse');
  }

  /* Ошибки hls.js раскладываем по уже существующему UX:
     fatal сети/медиа — в очередь резервов и карточку «Сигнал потерян»;
     отсутствие движка/MSE — сразу карточка с настоящей причиной. */
  function mseHooks() {
    return {
      onFatal: function (info) {
        note('mse fatal: ' + ((info && (info.details || info.type)) || ''));
        if (info && (info.type === 'engine' || info.type === 'unsupported')) {
          showError(info.message || 'MSE-движок недоступен');
          return;
        }
        onMediaFail();
      },
      onNonFatal: function (info) {
        note('mse: ' + ((info && (info.details || info.type)) || ''));
      },
      onRecover: function (info) {
        if (info && info.kind === 'network') { toast('Восстанавливаем поток…'); }
      },
      onPlayRejected: function (info) {
        note('mse play: ' + ((info && info.details) || ''));
      }
    };
  }

  /* Один контроллер на приложение: смена канала/качества зовёт
     play() заново, а не плодит hls-инстансы. */
  function mseInstance() {
    if (MSE) { return MSE; }
    var api = mseApi();
    var v = videoEl();
    if (!api || !v) { return null; }
    MSE = api.create(v, mseHooks());
    return MSE;
  }

  function stopMse() {
    if (!MSE) { return; }
    try { MSE.destroy(); } catch (e) { note(e); }
  }

  function playMse(url, seekTo) {
    var api = mseApi();
    if (!api) {
      showError('js/mseplayer.js не загружен');
      return;
    }
    if (typeof api.supported === 'function' && !api.supported()) {
      showError('MSE недоступен на этом ТВ');
      return;
    }
    var player = mseInstance();
    if (!player) {
      showError('MSE-движок недоступен');
      return;
    }

    hideError();
    setSpinner(true);
    clearStallWatch();
    S.failing = false;
    S.failUrl = '';
    /* Seek применяет сам модуль после MANIFEST_PARSED: у live-потока
       duration === Infinity, и старый currentTime в новый MediaSource
       не переносится — эфир продолжаем с края. */
    S.pendingSeek = 0;
    S.paused = false;
    S.playing = false;
    S.loading = true;
    markPlayButton();
    armWatchdog();

    var v = videoEl();
    if (v) {
      try { v.muted = S.muted; } catch (e) { note(e); }
      /* Старый нативный поток не должен звучать поверх НТВ, пока
         hls.js грузит плейлист и прикрепляет MediaSource. */
      try { v.pause(); } catch (e2) { note(e2); }
    }

    player.play(url, {
      startTime: (typeof seekTo === 'number' && isFinite(seekTo) && seekTo > 0) ? seekTo : 0
    });
  }

  /* Сторож первого кадра.
     45 с вместо 25: у зарубежного CDN НТВ цель сегмента 21 с, и нативному
     HLS на webOS 3.0 нужно набрать буфер ИЗ НЕСКОЛЬКИХ сегментов, прежде чем
     показать кадр. Плюс любой признак жизни медиастека продлевает таймер —
     ловим только настоящую тишину, а не медленную загрузку. */
  var WATCHDOG_MS = 45000;

  function armWatchdog() {
    clearTimeout(S.timers.watchdog);
    /* пауза зрителя во время загрузки — не повод уводить на резерв */
    if (S.paused || S.errorMode) { return; }
    S.timers.watchdog = setTimeout(function () {
      if (!S.playing && !S.paused) { onMediaFail(); }
    }, WATCHDOG_MS);
  }

  /* Сторож ПОСЛЕ первого кадра: событие waiting/stalled на живом HLS
     означает, что сегменты перестали приходить, но error не приходит.
     Без этого зритель смотрел на спиннер бесконечно. */
  var STALL_MS = 30000;

  function clearStallWatch() {
    clearTimeout(S.timers.stall);
    S.timers.stall = 0;
  }

  function armStallWatch() {
    clearStallWatch();
    if (S.paused || S.errorMode || !S.playing) { return; }
    S.timers.stall = setTimeout(function () {
      if (!S.paused && !S.errorMode) { onMediaFail(); }
    }, STALL_MS);
  }

  function onMediaFail() {
    clearStallWatch();
    var v = videoEl();
    var url = (v && (v.currentSrc || v.src)) || '';

    /* Архив/catch-up не имеет резервной цепочки канала: сразу честно
       показываем ошибку, иначе уйдём в чужой поток. */
    if (S.override) {
      clearTimeout(S.timers.watchdog);
      S.loading = false;
      showError('архив недоступен');
      return;
    }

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

  /* Очередь резервов: по одному все адреса alt в объявленном порядке,
     затем mp4-фолбэк, затем честная карточка «сигнал потерян». */
  function fallbackFor(ch, attempt) {
    var alts = (ch && ch.alt) ? ch.alt : [];
    if (attempt >= 1 && attempt <= alts.length) {
      return { url: alts[attempt - 1], label: 'Пробуем резервный поток' };
    }
    if (attempt === alts.length + 1) {
      var mp4 = mp4Fallback(ch);
      if (mp4) { return { url: mp4, label: 'HLS недоступен — пробуем mp4' }; }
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
      /* возобновили загрузку до первого кадра — сторож снова нужен */
      if (!S.playing) { armWatchdog(); }
    } else {
      try { v.pause(); } catch (e2) { note(e2); }
      S.paused = true;
      clearTimeout(S.timers.watchdog);
      clearStallWatch();
      setSpinner(false);
    }
    markPlayButton();
    toast(S.paused ? 'Пауза' : 'Плей');
  }

  /* Идемпотентные PLAY/PAUSE: отдельные коды пульта не должны «щёлкать»
     паузой, если она уже в нужном состоянии. */
  function playMedia() {
    var v = videoEl();
    if (!v) { return; }
    if (S.errorMode) { retry(); return; }
    if (S.paused) { togglePlay(); }
  }

  function pauseMedia() {
    var v = videoEl();
    if (!v) { return; }
    if (S.errorMode) { return; }
    if (!S.paused) { togglePlay(); }
  }

  function markPlayButton() {
    var btn = $('ctl-play');
    if (!btn) { return; }
    setIcon(btn, S.paused ? 'play' : 'pause');
    btn.setAttribute('aria-label', S.paused ? 'Плей' : 'Пауза');
  }

  function updateHeader(ch, usedQuality) {
    var el = $('hdr-channel');
    if (el) { el.textContent = ch ? ch.name : ''; }
    /* Бейдж показывает фактическое качество резолвера, если оно известно:
       при fellTo запрошенные 1080p на экране были бы ложью. 0 — поток без
       читаемого качества, его печатаем как AUTO. Без usedQuality (старт,
       архив) резолвим текущий канал сами. */
    var q = usedQuality;
    if (typeof q !== 'number' || !isFinite(q)) {
      var res = ch ? resolveUrl(ch, S.quality) : null;
      q = res ? res.quality : S.quality;
    }
    var badge = $('badge-quality');
    if (badge) { badge.textContent = qualityText(q); }
  }

  function clockText(ms) {
    var d = new Date(ms);
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function bannerShow(num, name, sub) {
    $('banner-num').textContent = pad2(num);
    $('banner-name').textContent = name;

    var subEl = qsa('.banner-sub', $('banner'))[0];
    if (subEl) { subEl.textContent = sub; }

    addClass($('banner'), 'is-on');
    clearTimeout(S.timers.banner);
    S.timers.banner = setTimeout(function () {
      removeClass($('banner'), 'is-on');
    }, 3800);
  }

  function updateBanner(ch, usedQuality) {
    if (!ch) { return; }
    var sub = 'сейчас в эфире';
    /* Заголовок без now — устаревшее название передачи (гэп в EPG или
       потерянное сопоставление в epglive); его нельзя печатать как «сейчас». */
    if (ch.epg && ch.epg.now && ch.epg.now.start && ch.epg.now.stop) {
      sub = clockText(ch.epg.now.start) + '–' + clockText(ch.epg.now.stop);
      if (ch.epg.title) { sub += ' · ' + ch.epg.title; }
    }
    if (usedQuality && usedQuality !== S.quality) {
      sub += ' · ' + usedQuality + 'p';
    }
    bannerShow(ch.num, ch.name, sub);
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
    /* без user:pass@: Xtream/M3U-адреса несут креды, их нельзя печатать
       на телевизоре */
    var host = url.replace(/^[a-z]+:\/\//i, '').split('/')[0].replace(/^[^@/]*@/, '');
    /* У MSE в src лежит blob:, печатать его бессмысленно — честно
       показываем, что поток ведёт hls.js, а не нативный HLS. */
    var mseOn = !!(MSE && hasFn(MSE, 'active') && MSE.active());
    var parts = [];
    parts.push(code ? (MEDIA_ERR[code] || ('ERR ' + code)) : 'код ошибки не выставлен');
    parts.push(mseOn ? 'MSE/hls.js' : (host || 'URL не задан'));
    parts.push('rs=' + v.readyState + ' ns=' + v.networkState);
    return parts.join(' · ');
  }

  function showError(reason) {
    /* Ошибка модальна: закрываем накладки, чтобы карточка не оказалась
       под гидом/поиском и стрелки не умирали в чужой зоне. */
    if (S.guideOpen) { closeGuide(); }
    if (S.searchOpen) { closeSearch(); }
    closeSettings();
    closeQuality();
    /* #error-card живёт на уровне сцены — переключать экран не нужно,
       карточка видна и на панели каналов. */
    setSpinner(false);
    clearTimeout(S.timers.watchdog);
    clearStallWatch();
    S.playing = false;
    S.loading = false;
    /* ошибка — не пауза зрителя, но звук предыдущего потока глушим */
    var v = videoEl();
    if (v) { try { v.pause(); } catch (e) { note(e); } }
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
    clearStallWatch();
    /* Фокус не должен остаться на кнопке «ПОВТОРИТЬ» уже скрытой карточки:
       иначе стрелки умирают (в nav() нет ветки для зоны error), а OK
       повторно перезапускает поток. */
    if (S.zone === 'error') {
      rebuildZones();
      /* карточка живёт на уровне сцены: ошибка могла случиться и на панели,
         тогда фокус возвращаем карточкам каналов, а не невидимому плееру */
      if (!setFocus('player', S.idx.player)) {
        if (!setFocus('channels', channelDomIndex(S.channel))) { setFocus('panelbar', 0); }
      }
    }
  }

  function retry() {
    hideError();
    /* Архив играет через S.override: повторять надо его, а не прямой эфир,
       иначе баннер архива остаётся, а в плеере оказывается другой поток. */
    if (S.override) {
      loadUrl(S.override.url);
      return;
    }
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
      S.loading = false;
      clearTimeout(S.timers.watchdog);
      clearStallWatch();
      if (S.pendingSeek > 0) {
        try { v.currentTime = S.pendingSeek; } catch (e) { note(e); }
        S.pendingSeek = 0;
      }
      markPlayButton();
      setSpinner(false);
      /* зритель поставил паузу, пока шёл первый кадр — не снимаем её */
      if (S.paused) {
        try { v.pause(); } catch (e2) { note(e2); }
        return;
      }
      armUiHide();
    });

    on(v, 'waiting', function () {
      showUi();
      if (!S.paused) { setSpinner(true); armStallWatch(); }
    });
    on(v, 'stalled', function () {
      showUi();
      if (!S.paused) { setSpinner(true); armStallWatch(); }
    });
    /* время идёт — буферизация жива, сторож зависания не нужен */
    on(v, 'timeupdate', function () { if (!S.paused) { clearStallWatch(); } });

    /* Любой признак жизни медиастека продлевает ожидание первого кадра:
       на медленном канале загрузка идёт, но кадра ещё нет. */
    function mediaAlive() {
      if (!S.playing && !S.paused) { armWatchdog(); }
    }
    on(v, 'loadstart', mediaAlive);
    on(v, 'loadedmetadata', mediaAlive);
    on(v, 'progress', mediaAlive);
    on(v, 'canplay', mediaAlive);
    on(v, 'seeking', function () { setSpinner(true); });
    on(v, 'seeked', function () { if (!S.paused) { setSpinner(false); } });

    on(v, 'pause', function () {
      /* программный pause() из loadUrl/showError не должен выглядеть
         как пауза зрителя */
      if (S.loading || S.errorMode) { return; }
      S.paused = true;
      clearTimeout(S.timers.watchdog);
      clearStallWatch();
      markPlayButton();
      showUi();
    });

    on(v, 'ended', function () {
      S.paused = true;
      clearTimeout(S.timers.watchdog);
      clearStallWatch();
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
    if (S.guideOpen) {
      if (GUIDE) { GUIDE.activate(); }
      return;
    }
    if (S.searchOpen) { activateSearch(); return; }

    /* Карточка ошибки — единственное действие в этом режиме: OK повторяет
       поток. Если фокус почему-то не на ней, сначала возвращаем его. */
    if (S.errorMode) {
      if (S.zone === 'error') { retry(); }
      else { setFocus('error', 0); }
      return;
    }

    var zone = S.zone;
    var idx = S.idx[zone] || 0;
    var list = Z[zone] || [];
    var el = list[idx];
    if (!el) { return; }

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
      /* is-off — качество, которого у канала нет: резолвер увёл бы на
         другой поток, поэтому выбор не применяем */
      if (hasClass(el, 'is-off')) {
        toast('Качество ' + q + 'p недоступно');
        return;
      }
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

    if (zone === 'panelbar') {
      /* в нижней панели четыре кнопки — каждая со своим действием */
      if (el.id === 'btn-favorites') { toggleFavoritesFilter(); return; }
      if (el.id === 'btn-guide') { openGuide(); return; }
      if (el.id === 'btn-search') { openSearch(); return; }
      openSettings();
      return;
    }

    if (zone === 'settings') {
      var what = el.getAttribute('data-setting');
      if (what === 'anim') { setAnimations(!S.animations); return; }
      if (what === 'quality') {
        /* провайдер задаёт качество (один поток без читаемого ключа):
           меню строить не из чего — честно говорим и оставляем настройки
           открытыми, иначе строка «Качество» выглядит как пустышка */
        var qch = currentChannel();
        if (qch && !hasReadableQuality(qch)) {
          toast('Качество задаёт провайдер');
          return;
        }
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
    S.override = null;
    S.channel = i;
    store.set('orbit.channel', i);
    var pos = channelDomIndex(i);
    S.idx.channels = pos < 0 ? 0 : pos;
    playCurrent(false);
  }

  function channelStep(delta) {
    if (S.guideOpen || S.searchOpen) { return; }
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

  /* Закрытие накладки не должно оставлять S.zone на невидимой зоне:
     если каналов нет (пустой плейлист/фильтр избранного), уходим на
     нижнюю панель, иначе приложение запирается. */
  function focusAfterOverlay() {
    var under = zoneUnderOverlay();
    if (setFocus(under, S.idx[under])) { return; }
    if (S.screen === 'panel' && setFocus('panelbar', 0)) { return; }
    setFocus('player', S.idx.player);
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
    /* Накладки обрабатываются раньше режима ошибки — так же, как в act()
       и goBack(); иначе стрелки в открытом гиде/поиске умирали. */
    if (S.guideOpen) {
      if (GUIDE) { GUIDE.move(dir); }
      return;
    }
    if (S.searchOpen) { navSearch(dir); return; }

    var zone = S.zone;
    var idx = S.idx[zone] || 0;

    /* Настройки — накладка поверх ЛЮБОГО экрана, поэтому обрабатываются
       до ветвления по экранам. */
    if (zone === 'settings') {
      if (dir === 'up') { stepIndex('settings', -1); return; }
      if (dir === 'down') { stepIndex('settings', 1); return; }
      if (dir === 'left' || dir === 'right') {
        closeSettings();
        focusAfterOverlay();
        return;
      }
      return;
    }

    /* В режиме ошибки стрелки не двигают фокус: OK повторяет поток,
       BACK перезагружает его (см. act/goBack). */
    if (S.errorMode) { return; }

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
    if (S.guideOpen) { closeGuide(); return; }
    if (S.searchOpen) { closeSearch(); return; }

    if (S.errorMode) {
      hideError();
      /* Выход из ошибки архива — назад в прямой эфир, иначе в плеере
         остаётся нерабочий архивный URL, а баннер врёт про эфир.
         Для обычного канала BACK перезагружает поток: «мёртвый» плеер
         без карточки — не выход. */
      if (S.override) { S.override = null; }
      playCurrent(false);
      return;
    }

    if (S.zone === 'settings') {
      closeSettings();
      focusAfterOverlay();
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
    exitApp();
  }

  /* LG Back Button guide: приложение закрывает себя через window.close().
     luna applicationManager/close не документирован (в публичном API есть
     только launch/getAppLoadStatus), а повторный Back уходил в тот же
     бесконечный вызов. platformBack — фолбэк для прошивок с webOSTV.js. */
  function exitApp() {
    try {
      window.close();
      return;
    } catch (e) {
      note(e);
    }
    if (window.webOS && typeof window.webOS.platformBack === 'function') {
      try { window.webOS.platformBack(); return; } catch (e2) { note(e2); }
    }
    toast('Выход: закройте приложение кнопкой Home');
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
        /* Заставка: любая клавиша только пропускает её. Иначе PLAY
           ставил паузу несуществующему эфиру, а RED открывал поиск,
           который после заставки оставался без навигации. */
        if (S.screen === 'splash') { finishSplash(); return; }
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
      play: act_(function () { playMedia(); }),
      pause: act_(function () { pauseMedia(); }),
      channelUp: act_(function () { channelStep(1); }),
      channelDown: act_(function () { channelStep(-1); }),
      mute: act_(function () { toggleMute(); }),
      red: act_(function () { openSearch(); }),
      green: act_(function () {
        if (S.guideOpen) { addGuideReminder(); }
        else { toggleFavoriteCurrent(); }
      }),
      blue: act_(function () { openSettings(); }),
      info: act_(function () { openGuide(); })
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

  function slugId(text, fallback) {
    var s = String(text || '').replace(/[^A-Za-z0-9Ѐ-ӿ]+/g, '-').toLowerCase();
    if (s.charAt(0) === '-') { s = s.slice(1); }
    if (s.length > 48) { s = s.slice(0, 48); }
    return s || fallback;
  }

  function urlHash(text) {
    var h = 5381;
    var s = String(text || '');
    for (var i = 0; i < s.length; i++) {
      h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    }
    return (h >>> 0).toString(36);
  }

  /* Стабильный id для канала из плейлиста: счётчик `added` зависел от
     порядка и повторной загрузки, из-за чего один и тот же канал получал
     новый id (дубликаты, чужие избранное/гид). */
  function playlistChannelId(entry) {
    /* Парсер уже присвоил каждой строке стабильный id, уникальный внутри
       списка (ntv, ntv-2, ntv-3). Именно он различает строки с общим
       tvg-id: вывод только из tvg-id давал им один id приложения, и
       дедупликация молча оставляла один канал из трёх. Префикс pl-
       отделяет плейлист от demo- и xt- id Xtream. id строки не режем по
       длине: укороченные длинные слаги могли снова совпасть. */
    if (entry && typeof entry.id === 'string' && entry.id) {
      var rowId = entry.id.replace(/[^A-Za-z0-9Ѐ-ӿ-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .toLowerCase();
      if (rowId) { return 'pl-' + rowId; }
    }
    var tag = entry.tvgId ? String(entry.tvgId) : '';
    if (tag) {
      return 'pl-' + slugId(tag, 'ch') + '-' + urlHash(tag).slice(0, 6);
    }
    return 'pl-' + urlHash(entry.url);
  }

  function addChannelsFromPlaylist(list) {
    if (!list || !list.length) { return 0; }
    var known = {};
    var i;
    for (i = 0; i < S.channels.length; i++) { known[S.channels[i].id] = true; }

    var added = 0;
    for (i = 0; i < list.length; i++) {
      var e = list[i];
      if (!e || !e.url) { continue; }
      var id = playlistChannelId(e);
      if (known[id]) { continue; }
      /* Слитые строки одного tvg-id (1080/720) приходят с картой streams:
         каждый ключ — свой адрес. Разворачивать их обратно в один url нельзя,
         иначе переключение качества перезапускает тот же поток. */
      var streams = {};
      var streamsFromRow = false;
      var sk;
      if (e.streams && typeof e.streams === 'object') {
        for (sk in e.streams) {
          if (Object.prototype.hasOwnProperty.call(e.streams, sk) &&
              typeof e.streams[sk] === 'string' && e.streams[sk].length) {
            streams[sk] = e.streams[sk];
            streamsFromRow = true;
          }
        }
      }
      if (!streamsFromRow) {
        streams = { '1080': e.url, '720': e.url, '480': e.url };
      }
      S.channels.push(normalizeChannel({
        id: id,
        name: e.name || ('Канал ' + (S.channels.length + 1)),
        group: e.group || '',
        logo: e.logo || '',
        background: '#171009',
        streams: streams,
        mp4: '',
        tvgId: e.tvgId || '',
        tvgName: e.tvgName || '',
        tvgChno: e.tvgChno || 0,
        tvgRec: e.tvgRec || 0,
        catchup: e.catchup || '',
        catchupSource: e.catchupSource || '',
        catchupDays: e.catchupDays || 0,
        catchupEnable: e.catchupEnable || '',
        catchupTime: e.catchupTime || 0,
        catchupCorrection: e.catchupCorrection || 0,
        timeshift: e.timeshift || '',
        userAgent: e.userAgent || '',
        referrer: e.referrer || ''
      }, S.channels.length));
      known[id] = true;
      added++;
    }

    if (added) {
      refreshRail();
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
    var settled = false;
    function finish(error, count) {
      if (settled) { return; }
      settled = true;
      if (done) { done(error, count); }
    }
    xhr.open('GET', url, true);
    /* без таймаута зависший сервер оставлял загрузку навсегда: ни ошибки,
       ни повторной попытки, только «сигнал потерян» на экране. 60 с — с
       запасом на большой M3U по медленному каналу ТВ. */
    xhr.timeout = 60000;
    xhr.ontimeout = function () { finish('таймаут плейлиста', 0); };
    xhr.onerror = function () { finish('сеть недоступна', 0); };
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      if (xhr.status >= 200 && xhr.status < 300) {
        var text = xhr.responseText || '';
        S.playlistText = text;
        var parsed = p.parseM3U(text);
        var n = addChannelsFromPlaylist(parsed);
        if (S.epg) { applyEpg(S.epg); }
        startEpg(text, window.ORBIT_EPG_URL || '');
        finish(null, n);
      } else {
        finish('HTTP ' + xhr.status, 0);
      }
    };
    try { xhr.send(null); } catch (e) { note(e); finish('запрос не отправлен', 0); }
  }

  /* ------------------------------------------------------------
     16.1 избранное
     ------------------------------------------------------------ */

  function channelIndex(channel) {
    if (!channel) { return -1; }
    for (var i = 0; i < S.channels.length; i++) {
      if (S.channels[i] === channel || S.channels[i].id === channel.id) { return i; }
    }
    return -1;
  }

  /* Глобальный индекс канала -> позиция карточки в текущей зоне каналов.
     При включённом фильтре избранного DOM-список короче глобального, и
     подставлять один индекс вместо другого нельзя: фокус уедет на чужую
     карточку, а OK включит не тот канал. */
  function channelDomIndex(globalIndex) {
    var list = Z.channels || [];
    for (var i = 0; i < list.length; i++) {
      if (parseInt(list[i].getAttribute('data-ch'), 10) === globalIndex) { return i; }
    }
    return -1;
  }

  /* Канал под кольцом фокуса в панели. Зелёная кнопка должна действовать
     на видимую карточку, а не на играющий канал: с открытой панелью они
     могут не совпадать. */
  function focusedChannel() {
    var el = (Z.channels || [])[S.idx.channels || 0];
    if (!el) { return null; }
    var idx = parseInt(el.getAttribute('data-ch'), 10);
    if (isNaN(idx) || idx < 0 || idx >= S.channels.length) { return null; }
    return S.channels[idx];
  }

  function syncFavoritesButton() {
    var btn = $('btn-favorites');
    if (btn) { toggleClass(btn, 'is-on', !!S.favoritesOnly); }
  }

  /* Обновить звезду на одной карточке, не пересоздавая весь ряд:
     toggleFavorite на 3000 каналов иначе занимал секунды. */
  function setCardFavorite(globalIndex, on_) {
    var rail = $('rail');
    if (!rail || !rail.children || globalIndex < 0) { return false; }
    var i, card, inner, star;
    for (i = 0; i < rail.children.length; i++) {
      card = rail.children[i];
      if (parseInt(card.getAttribute('data-ch'), 10) !== globalIndex) { continue; }
      inner = card.getElementsByTagName('div')[0];
      star = card.querySelector ? card.querySelector('.card-fav') : null;
      if (on_ && !star && inner) {
        star = document.createElement('div');
        star.className = 'card-fav';
        star.textContent = '★';
        inner.appendChild(star);
      } else if (!on_ && star && star.parentNode) {
        star.parentNode.removeChild(star);
      }
      return true;
    }
    return false;
  }

  function toggleFavorite(channel) {
    var fav = favoritesStore();
    if (!fav || !channel) { return; }
    var on_ = fav.toggle(channel.id);
    /* при включённом фильтре состав ряда меняется — нужен полный рендер;
       иначе достаточно поправить звезду, сохранив фокус панели */
    if (S.favoritesOnly || !setCardFavorite(channelIndex(channel), on_)) {
      refreshRail();
    }
    toast(on_ ? '★ ' + channel.name : 'Убрано: ' + channel.name);
  }

  function toggleFavoriteCurrent() {
    var ch = (S.screen === 'panel' && S.zone === 'channels') ? focusedChannel() : null;
    toggleFavorite(ch || currentChannel());
  }

  function toggleFavoritesFilter() {
    var fav = favoritesStore();
    if (!fav) { toast('js/favorites.js не загружен'); return; }
    S.favoritesOnly = !S.favoritesOnly;
    syncFavoritesButton();
    renderRail();
    rebuildZones();
    if (S.screen === 'panel') {
      /* S.idx.channels — позиция в старом (отфильтрованном) ряду; после
         смены фильтра она указывает на чужую карточку. Ставим фокус по
         глобальному индексу текущего канала. */
      var pos = channelDomIndex(S.channel);
      if (pos < 0) { pos = 0; }
      if (!setFocus('channels', pos)) { setFocus('panelbar', 0); }
      scrollRail(true);
    }
    toast(S.favoritesOnly ? 'Только избранное (' + fav.count() + ')' : 'Все каналы');
  }

  /* ------------------------------------------------------------
     16.2 поиск
     ------------------------------------------------------------ */

  function searchApi() { return window.OrbitSearch || null; }

  function focusSearchField() {
    var input = $('search-input');
    if (input && typeof input.focus === 'function') {
      try { input.focus(); } catch (e) { note(e); }
    }
  }

  function blurSearchField() {
    var input = $('search-input');
    if (input && typeof input.blur === 'function') {
      try { input.blur(); } catch (e) { note(e); }
    }
  }

  /* Держим сфокусированный результат в видимой области списка: CSS делает
     .search-results прокручиваемым окном (как карусель), а стрелки могут
     увести фокус на 9-й и далее результат. */
  function ensureSearchVisible() {
    var box = $('search-results');
    var list = Z.search || [];
    var el = list[S.idx.search || 0];
    if (!box || !el) { return; }
    var view = box.clientHeight || 0;
    if (view <= 0) { return; }
    var top = el.offsetTop || 0;
    var height = el.offsetHeight || 84;
    var scroll = box.scrollTop || 0;
    if (top < scroll) {
      box.scrollTop = top;
    } else if (top + height > scroll + view) {
      box.scrollTop = top + height - view;
    }
  }

  function renderSearchResults(query) {
    var box = $('search-results');
    if (!box) { return; }
    var empty = $('search-empty');
    emptyNode(box);

    var api = searchApi();
    var q = typeof query === 'string' ? query : '';
    var results = (api && q) ? api.searchChannels(S.channels, q, { limit: 40 }) : [];
    /* id -> глобальный индекс: channelIndex() на каждый результат — это
       40 линейных проходов по 3000 каналов на каждую букву. */
    var pos = Object.create ? Object.create(null) : {};
    var at;
    var i, res, ch, btn, name, group, time;
    for (i = 0; i < S.channels.length; i++) {
      at = '#' + S.channels[i].id;
      if (!Object.prototype.hasOwnProperty.call(pos, at)) { pos[at] = i; }
    }
    for (i = 0; i < results.length; i++) {
      res = results[i];
      ch = res.channel;
      btn = document.createElement('button');
      btn.className = 'search-item fz-search';
      btn.setAttribute('type', 'button');
      at = pos['#' + ch.id];
      btn.setAttribute('data-ch', String(typeof at === 'number' ? at : channelIndex(ch)));
      name = document.createElement('span');
      name.className = 'search-name';
      name.textContent = ch.name;
      btn.appendChild(name);
      group = document.createElement('span');
      group.className = 'search-group';
      group.textContent = ch.group || '';
      btn.appendChild(group);
      /* без now заголовок EPG устарел — не показываем его как текущий */
      if (ch.epg && ch.epg.now && ch.epg.title) {
        time = document.createElement('span');
        time.className = 'search-time';
        time.textContent = clockText(ch.epg.now.start) + ' · ' + ch.epg.title;
        btn.appendChild(time);
      }
      box.appendChild(btn);
    }

    /* после сужения списка старый индекс мог указывать за его конец:
       OK тогда не находил элемент и молча ничего не делал */
    var maxIdx = results.length - 1;
    if (maxIdx < 0) { maxIdx = 0; }
    if ((S.idx.search || 0) > maxIdx) { S.idx.search = maxIdx; }

    if (empty) {
      if (!q) {
        empty.textContent = 'ВВЕДИТЕ НАЗВАНИЕ';
        addClass(empty, 'is-on');
      } else if (!results.length) {
        empty.textContent = 'НИЧЕГО НЕ НАЙДЕНО';
        addClass(empty, 'is-on');
      } else {
        removeClass(empty, 'is-on');
      }
    }
  }

  function openSearch() {
    if (S.errorMode) { return; }
    if (!searchApi()) { toast('js/search.js не загружен'); return; }
    if (S.guideOpen) { closeGuide(); }
    closeSettings();
    closeQuality();
    S.searchOpen = true;
    S.idx.search = 0;
    addClass($('search-root'), 'is-on');
    removeClass($('stage'), 'ui-off');
    var input = $('search-input');
    if (input) { input.value = ''; }
    var box = $('search-results');
    if (box) { box.scrollTop = 0; }
    renderSearchResults('');
    rebuildZones();
    setFocus('searchinput', 0);
    focusSearchField();
  }

  function closeSearch() {
    if (!S.searchOpen) { return; }
    S.searchOpen = false;
    removeClass($('search-root'), 'is-on');
    blurSearchField();
    rebuildZones();
    if (S.screen === 'panel') {
      if (!setFocus('channels', S.idx.channels)) { setFocus('panelbar', 0); }
    } else {
      setFocus('player', S.idx.player);
    }
  }

  function activateSearch() {
    if (S.zone === 'searchbar') { closeSearch(); return; }
    if (S.zone === 'searchinput') { return; }
    if (S.zone === 'search') {
      var el = (Z.search || [])[S.idx.search || 0];
      if (!el) { return; }
      var target = parseInt(el.getAttribute('data-ch'), 10);
      if (isNaN(target) || target < 0) { return; }
      closeSearch();
      selectChannel(target);
      goPlayer();
    }
  }

  function navSearch(dir) {
    if (S.zone === 'searchbar') {
      if (dir === 'down' || dir === 'right') { setFocus('searchinput', 0); focusSearchField(); }
      else if (dir === 'left') { closeSearch(); }
      return;
    }
    if (S.zone === 'searchinput') {
      if (dir === 'down' && (Z.search || []).length) {
        setFocus('search', 0);
        /* без реального blur remote.js продолжает глотать стрелки,
           пока целью события остаётся INPUT */
        blurSearchField();
      } else if (dir === 'up') { setFocus('searchbar', 0); }
      return;
    }
    if (S.zone === 'search') {
      if (dir === 'up') {
        if ((S.idx.search || 0) > 0) { stepIndex('search', -1); }
        else { setFocus('searchinput', 0); focusSearchField(); }
        return;
      }
      if (dir === 'down') { stepIndex('search', 1); return; }
      if (dir === 'left') { closeSearch(); return; }
    }
  }

  function bindSearchInput() {
    var input = $('search-input');
    if (!input) { return; }
    on(input, 'input', function () {
      renderSearchResults(input.value);
      rebuildZones();
      if (!S.searchOpen) { return; }
      /* Рендер пересоздал список: возвращаем кольцо фокуса в соответствии
         с зоной, иначе OK активирует невидимый результат. */
      if (S.zone === 'search') {
        if (!(Z.search || []).length) { setFocus('searchinput', 0); }
        else { setFocus('search', S.idx.search || 0); }
      } else {
        setFocus('searchinput', 0);
      }
    });
    /* DOWN из строки — в результаты; остальное (BACKSPACE, стрелки
       редактирования) оставляем нативному полю ввода. Повторный DOWN
       приходит сюда же, пока цель события — INPUT, поэтому шагаем по
       списку через navSearch. */
    on(input, 'keydown', function (e) {
      if (!e) { return; }
      var code = e.keyCode || e.which;
      if (code === 40 && (Z.search || []).length) {
        if (e.preventDefault) { e.preventDefault(); }
        showUi();
        navSearch('down');
      }
    });
  }

  /* ------------------------------------------------------------
     16.3 телепрограмма
     ------------------------------------------------------------ */

  function guideApi() { return window.OrbitGuide || null; }

  function buildGuide() {
    var api = guideApi();
    if (!api || !hasFn(api, 'create')) { return null; }
    if (GUIDE) { return GUIDE; }
    GUIDE = api.create($('guide-root'), {
      hours: 6,
      slotMinutes: 30,
      onPlay: playGuideCell,
      onClose: function () { S.guideOpen = false; }
    });
    return GUIDE;
  }

  function openGuide() {
    if (S.errorMode) { return; }
    var guide = buildGuide();
    if (!guide) { toast('js/guide.js не загружен'); return; }
    if (S.searchOpen) { closeSearch(); }
    closeSettings();
    closeQuality();
    S.guideReturn = (S.screen === 'panel') ? 'panel' : 'player';
    S.guideOpen = true;
    removeClass($('stage'), 'ui-off');
    var programmes = (S.epg && S.epg.programmes) ? S.epg.programmes : [];
    S.guideModel = guide.show(S.channels, programmes, Date.now());
    if (!programmes.length) {
      toast(S.epgUrl ? 'EPG загружается…' : 'Нет EPG: задайте ORBIT_EPG_URL');
    }
  }

  function closeGuide() {
    if (!S.guideOpen) { return; }
    S.guideOpen = false;
    if (GUIDE) { GUIDE.hide(); }
    /* гид больше не держит модель у себя — не держим и мы: иначе сетка
       остаётся в памяти до следующего открытия */
    S.guideModel = null;
    if (S.guideReturn === 'panel') {
      /* showScreen уже пересобрал зоны под активную панель */
      showScreen('panel');
      if (!setFocus('channels', S.idx.channels)) { setFocus('panelbar', 0); }
      scrollRail(true);
    } else {
      goPlayer();
    }
  }

  function playGuideCell(channel, cell) {
    if (!cell || !cell.programme) { return; }
    var p = cell.programme;
    var now = Date.now();
    if (p.start > now) {
      toast('Начнётся в ' + clockText(p.start));
      return;
    }
    if (p.stop && now >= p.stop) {
      var url = '';
      if (hasFn(window.OrbitCatchup, 'build')) {
        url = window.OrbitCatchup.build(channel, p, { now: now });
      }
      if (!url && XT_CREDS && channel.xtream && channel.xtream.archive &&
          hasFn(window.OrbitXtream, 'archiveUrl')) {
        /* Панель Xtream строит timeshift по своим часам; сдвиг пояса узнаём
           из server_info и передаём сюда, иначе архив уезжает на часы. */
        url = window.OrbitXtream.archiveUrl(XT_CREDS, channel.xtream.streamId,
          p.start, Math.max(1, Math.round((p.stop - p.start) / 1000)), 'ts',
          XT_CREDS.offsetMinutes || 0);
      }
      if (!url) {
        toast('Архив для этой передачи недоступен');
        return;
      }
      /* Архив открыт с канала этого ряда: текущим каналом становится он,
         иначе панель, CH+/− и поиск продолжают целиться в прежний. */
      var archiveIndex = channelIndex(channel);
      if (archiveIndex >= 0) {
        S.channel = archiveIndex;
        store.set('orbit.channel', archiveIndex);
        var archivePos = channelDomIndex(archiveIndex);
        S.idx.channels = archivePos < 0 ? 0 : archivePos;
      }
      S.override = { url: url, title: p.title || '', channelId: channel.id };
      closeGuide();
      goPlayer();
      loadUrl(url);
      bannerShow(channel.num, channel.name,
        clockText(p.start) + '–' + clockText(p.stop) + ' · ' + (p.title || 'архив'));
      updateHeader(channel);
      return;
    }
    var index = channelIndex(channel);
    closeGuide();
    if (index >= 0) {
      selectChannel(index);
      goPlayer();
    }
  }

  function addGuideReminder() {
    var rem = remindersStore();
    if (!rem || !GUIDE || !S.guideOpen || !S.guideModel) { return; }
    var focus = hasFn(GUIDE, 'focus') ? GUIDE.focus() : null;
    if (!focus) { return; }
    var row = S.guideModel.rows[focus.row];
    if (!row) { return; }
    var cell = row.cells[focus.col];
    if (!cell || !cell.programme) { toast('Под курсором нет передачи'); return; }
    /* Канал спрашиваем у гида: тихий refresh может перенести фокус в
       другой ряд, и ряд из сохранённой модели оказался бы чужим. */
    var channel = hasFn(GUIDE, 'channel') ? GUIDE.channel() : null;
    if (!channel) {
      var i, ch;
      for (i = 0; i < S.channels.length; i++) {
        ch = S.channels[i];
        if (ch.id === row.channelId || ch.epgId === row.channelId || ch.tvgId === row.channelId) {
          channel = ch;
          break;
        }
      }
    }
    if (!channel) { channel = S.channels[focus.row] || null; }
    if (!channel) { return; }
    var now = Date.now();
    if (!cell.programme.stop || cell.programme.stop <= now) {
      toast('Передача уже прошла');
      return;
    }
    rem.add({
      channelId: channel.id,
      channelName: channel.name,
      programme: {
        start: cell.programme.start,
        stop: cell.programme.stop,
        title: cell.programme.title
      }
    });
    toast('Напоминание: ' + (cell.programme.title || channel.name));
  }

  function checkReminders() {
    var rem = remindersStore();
    if (!rem) { return; }
    var due = rem.due(Date.now());
    if (due.length) {
      /* Один tost-узел: несколько напоминаний подряд затирали друг друга,
         и показывалось только последнее. Показываем сводку и помечаем
         fired всё, что в неё вошло. */
      var message;
      if (due.length === 1) {
        message = 'Скоро: ' + (due[0].programme.title || due[0].channelName) +
          ' · ' + due[0].channelName;
      } else {
        message = 'Напоминания: ' + due.length + ' · ' +
          (due[0].programme.title || due[0].channelName) +
          ' и ещё ' + (due.length - 1);
      }
      toast(message);
      for (var i = 0; i < due.length; i++) { rem.markFired(due[i].id); }
    }
    rem.prune(Date.now());
  }

  function startReminders() {
    checkReminders();
    if (S.timers.reminders) { clearInterval(S.timers.reminders); }
    S.timers.reminders = setInterval(checkReminders, 30000);
  }

  /* ------------------------------------------------------------
     16.4 EPG: загрузка, кеш, «сейчас/далее»
     ------------------------------------------------------------ */

  function epgApi() { return window.OrbitEpgLive || null; }

  function markEpgIds() {
    var i, ch;
    for (i = 0; i < S.channels.length; i++) {
      ch = S.channels[i];
      /* Явно заданный в конфиге epgId не трогаем; сопоставленный — честно
         пересчитываем, иначе после потери канала в XMLTV остаётся старый id
         и гид показывает чужую сетку. */
      if (!ch.epgIdFixed) {
        ch.epgId = (ch.epg && ch.epg.channelId) ? ch.epg.channelId : '';
      }
    }
  }

  function applyEpg(epg) {
    if (!epg) { return; }
    S.epg = epg;
    /* Применяем именно переданную модель, а не состояние загрузчика:
       applyEpg вызывается и извне (Xtream, ручной XML, отладка), и тогда
       внутренняя модель EPGLIVE может быть другой. */
    if (hasFn(window.OrbitEpgLive, 'applyToChannels')) {
      window.OrbitEpgLive.applyToChannels(S.channels, epg, Date.now());
    }
    markEpgIds();
    /* Карточки карусели не показывают EPG — пересоздавать 3000 карточек
       на каждый часовой refresh нельзя: это и секунды работы, и потерянный
       фокус панели. Обновляем только баннер и открытый гид. */
    if (!S.override) { updateBanner(currentChannel(), S.quality); }
    if (S.guideOpen && GUIDE) {
      S.guideModel = GUIDE.refresh(Date.now(), epg.programmes);
    }
  }

  function refreshEpg() {
    if (!EPGLIVE) { return; }
    EPGLIVE.refresh(function (res) {
      if (res && !res.ok && res.error && res.error !== 'no-url') {
        note('EPG: ' + res.error);
      }
    });
  }

  function startEpg(m3uText, explicitUrl) {
    var api = epgApi();
    if (!hasFn(api, 'create')) { return; }
    var text = typeof m3uText === 'string' ? m3uText : (S.playlistText || '');
    var preferred = explicitUrl || window.ORBIT_EPG_URL || '';
    var url = hasFn(api, 'chooseUrl') ? api.chooseUrl(text, preferred) : preferred;
    if (!url) { return; }
    if (EPGLIVE && S.epgUrl === url) { return; }
    S.epgUrl = url;
    EPGLIVE = api.create({
      m3uText: text,
      url: url,
      /* Глобального лимита нет: он обрезал XMLTV по порядку документа, и
         дальние каналы оставались без «сейчас/далее». Ограничиваем на
         канал — этого хватает сетке на 6 часов и баннеру. */
      limit: 0,
      perChannel: 24,
      /* Опорное время для perChannel: без него 24 программы 6-часового
         look-back'а съедают лимит, и now/next остаются пустыми. Функция,
         а не число: часовые refresh'и живут на этом же экземпляре, и
         опорное время должно быть свежим при каждом разборе. */
      anchor: function () { return Date.now(); },
      lang: 'ru',
      onUpdate: function (epg) { applyEpg(epg); }
    });
    refreshEpg();
    if (S.timers.epg) { clearInterval(S.timers.epg); }
    S.timers.epg = setInterval(refreshEpg, 3600000);
  }

  /* ------------------------------------------------------------
     16.5 Xtream Codes
     ------------------------------------------------------------ */

  function addPreparedChannels(list) {
    if (!list || !list.length) { return 0; }
    var known = {};
    var i, entry, channel;
    for (i = 0; i < S.channels.length; i++) { known[S.channels[i].id] = true; }
    var added = 0;
    for (i = 0; i < list.length; i++) {
      entry = list[i];
      if (!entry || !entry.id || known[entry.id]) { continue; }
      if (!entry.tvgId && entry.xtream && entry.xtream.epgChannelId) {
        entry.tvgId = String(entry.xtream.epgChannelId);
      }
      channel = normalizeChannel(entry, S.channels.length);
      if (!channel.streams || !Object.keys(channel.streams).length) { continue; }
      S.channels.push(channel);
      known[channel.id] = true;
      added++;
    }
    if (added) {
      refreshRail();
    }
    return added;
  }

  function startXtream() {
    var config = window.ORBIT_XTREAM;
    var api = window.OrbitXtream;
    if (!config || !hasFn(api, 'create') || !hasFn(api, 'parseCredentials')) { return; }
    var creds = api.parseCredentials(config.url || '', config.username, config.password);
    if (!creds) { note('Xtream: не разобраны параметры'); return; }
    XT_CREDS = creds;
    var client = api.create({});
    client.loadLive(creds, function (res) {
      if (!res || !res.ok) {
        note('Xtream: ' + (res && res.error));
        /* сбой не должен быть виден только в отладочной консоли */
        toast('Xtream: не удалось загрузить каналы');
        return;
      }
      if (res.serverInfo && typeof res.serverInfo.offsetMinutes === 'number') {
        XT_CREDS.offsetMinutes = res.serverInfo.offsetMinutes;
      }
      var added = addPreparedChannels(res.channels || []);
      if (added) {
        toast('Xtream: +' + added + ' каналов');
        /* EPG мог загрузиться раньше списка каналов — применяем его к
           новым каналам сразу, не ожидая часового обновления. */
        if (S.epg) { applyEpg(S.epg); }
      }
      if (!S.epgUrl && hasFn(api, 'epgUrl')) {
        startEpg('', api.epgUrl(creds));
      }
    });
  }

  /* ------------------------------------------------------------
     17. старт
     ------------------------------------------------------------ */

  function boot() {
    S.quality = parseInt(store.get('orbit.quality', '1080'), 10);
    /* сохранённое значение может быть чем угодно (старая версия, чужой
       ключ): принимаем только три реальных качества */
    if (S.quality !== 480 && S.quality !== 720 && S.quality !== 1080) {
      S.quality = 1080;
    }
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
    setIcon($('btn-search'), 'search');
    setIcon($('btn-guide'), 'list');
    setIcon($('search-close'), 'close');
    syncFavoritesButton();
    bindSearchInput();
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
    startReminders();
    startXtream();
    /* ORBIT_EPG_URL важнее url-tvg из плейлиста; плейлист может добавить
       свой адрес позже, но явный конфиг всегда остаётся приоритетным. */
    startEpg(S.playlistText, window.ORBIT_EPG_URL || '');

    var v = videoEl();
    if (v) { v.muted = S.muted; }

    showScreen('splash');

    S.timers.splash = setTimeout(finishSplash, 1900);
    /* клавиши, которых нет в карте пульта, тоже пропускают заставку;
       обработчик снимает себя, как только заставка закончилась */
    function splashAnyKey() {
      if (S.screen !== 'splash') {
        document.removeEventListener('keydown', splashAnyKey, false);
        return;
      }
      finishSplash();
    }
    on(document, 'keydown', splashAnyKey);

    /* необязательный плейлист из конфига */
    if (window.ORBIT_DEFAULT_PLAYLIST_URL) {
      loadPlaylistFromUrl(window.ORBIT_DEFAULT_PLAYLIST_URL, function (err, n) {
        if (err) { toast('Плейлист: ' + err); return; }
        if (n) { toast('Плейлист: +' + n + ' каналов'); }
      });
    }
    bindPointer();

    if (window.ORBIT_DEBUG && window.console) {
      window.console.log('orbit iptv: каналов ' + S.channels.length +
        ', качество ' + S.quality + 'p, luna ' + (window.OrbitLuna && window.OrbitLuna.available));
    }
  }

  /* Единый таймер курсора: возвращает указатель в «активное» состояние
     и через 3 с без движения отдаёт фокус пульту. */
  function pointerPing() {
    S.pointerActive = true;
    removeClass(document.body, 'hide-cursor');
    clearTimeout(S.timers.pointer);
    S.timers.pointer = setTimeout(function () {
      S.pointerActive = false;
      addClass(document.body, 'hide-cursor');
    }, 3000);
  }

  function elContains(parent, child) {
    return !!(parent && child &&
      (parent === child || (parent.contains && parent.contains(child))));
  }

  /* Закрыть лоток, открытый наведением. Фокус, если он был в лотке,
     возвращаем на экран под ним — иначе он остаётся на невидимой зоне. */
  function closeHoverTray(which) {
    if (S.trayHover !== which) { return; }
    S.trayHover = '';
    showTray(which, false);
    if (S.zone !== which) { return; }
    if (which === 'quality') { setFocus('player', S.idx.player); }
    else { focusAfterOverlay(); }
  }

  function hoverTrayTargets(which) {
    var owner = $(which + '-tray');
    var trigger = which === 'quality' ? $('badge-quality') : $('btn-settings');
    return { owner: owner, trigger: trigger };
  }

  /* Magic Remote: hover меняет фокус только после реального движения
     указателя — иначе он «залипает» на элементов, над которыми случайно
     оказался курсор. Через 3 с без движения считаем, что управляют
     пультом, и мышь больше не перехватывает фокус. */
  function bindPointer() {
    var lastX = null;
    var lastY = null;

    /* Любое событие пульта или мыши возвращает интерфейс и сбрасывает таймер,
       включая клавиши, не занятые навигацией (цифры, цветные). */
    on(document, 'keydown', function () {
      /* клавиатура вернула управление — фантомные mousemove не должны
         перехватывать фокус, пока указатель реально не сдвинется */
      S.pointerActive = false;
      showUi();
    });

    on(document, 'mousemove', function (e) {
      var hasCoords = !!(e && typeof e.screenX === 'number' && typeof e.screenY === 'number');
      /* без координат (синтетическое событие) считаем движение реальным */
      var moved = !hasCoords || lastX === null ||
        e.screenX !== lastX || e.screenY !== lastY;
      if (hasCoords) { lastX = e.screenX; lastY = e.screenY; }
      if (moved) {
        pointerPing();
        showUi();
      } else {
        removeClass(document.body, 'hide-cursor');
      }
    });

    on(document, 'wheel', function () { pointerPing(); showUi(); });

    /* Лоток, открытый наведением, закрывается, когда указатель уходит
       с него/триггера: без этого он висел поверх видео и блокировал
       автоскрытие интерфейса. */
    on($('quality-tray'), 'mouseleave', function () { closeHoverTray('quality'); });
    on($('settings-tray'), 'mouseleave', function () { closeHoverTray('settings'); });

    function leaveTray(e) {
      if (!S.trayHover) { return; }
      var which = S.trayHover;
      var targets = hoverTrayTargets(which);
      var t = e && e.target;
      if (elContains(targets.owner, t) || (targets.trigger && t === targets.trigger)) { return; }
      closeHoverTray(which);
    }
    on(document, 'mouseover', leaveTray);
    on(document, 'click', leaveTray);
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
    openGuide: openGuide,
    closeGuide: closeGuide,
    openSearch: openSearch,
    closeSearch: closeSearch,
    toggleFavoriteCurrent: toggleFavoriteCurrent,
    toggleFavoritesFilter: toggleFavoritesFilter,
    applyEpg: function (epg) { applyEpg(epg); },
    startEpg: startEpg,
    favorites: function () { return favoritesStore(); },
    reminders: function () { return remindersStore(); },
    checkReminders: checkReminders,
    epg: function () { return S.epg; },
    epgStatus: function () { return EPGLIVE ? EPGLIVE.status() : null; },
    guide: function () { return GUIDE; },
    searchResults: function (q) { renderSearchResults(q); rebuildZones(); },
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
    watchdogMs: WATCHDOG_MS,
    /* для тестов: очередь резервных адресов канала */
    fallbackFor: fallbackFor
  };

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(boot, 0);
  } else {
    on(document, 'DOMContentLoaded', boot);
  }

}());
