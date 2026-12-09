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
    themeTarget: '',      /* 'global' | 'ch' | 'folder' — что правит колесо */
    themeScope: '',       /* scope-ключ выбранной цели редактора */
    customEditorOpen: false,
    brandEditorOpen: false,
    customEditId: '',     /* id правимого своего канала ('' — добавление) */
    customErrorKey: '',   /* i18n-ключ последней ошибки формы */
    brandChannelId: '',   /* канал, которому правим имя/иконку */
    brandIcon: undefined, /* undefined — не трогали, null — сброс */
    brandGridStart: 0,
    brandGridCount: 0,
    brandSaveIdx: 0,
    brandCancelIdx: 0,
    pendingSeek: 0,
    uiHidden: false,
    pointerActive: false,
    loading: false,
    failUrl: '',
    guideOpen: false,
    searchOpen: false,
    favoritesOnly: false,
    /* папка, которой отфильтрована панель каналов ('all' — весь ростер) */
    folderFilter: 'all',
    /* редактор акцента открыт: коды пульта уходят колесу цвета */
    themeEditorOpen: false,
    /* URL, который реально отдан медиастеку: резолверу нужен точный адрес */
    playUrl: '',
    /* адреса, уже отданные в этом проходе отказов (резолвер + alt/mp4) */
    tried: null,
    epg: null,
    epgUrl: '',
    playlistText: '',
    guideReturn: 'player',
    guideModel: null,
    override: null,
    trayHover: '',
    timers: {
      banner: 0, watchdog: 0, toast: 0, splash: 0, ui: 0,
      reminders: 0, epg: 0, stall: 0, pointer: 0, tw: 0, spinner: 0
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

  /* Интеграционные модули. Все создаются лениво и переживают
     перерисовки: один экземпляр на приложение (см. FOLDERS.md §1). */
  var FOLDERS = null;      /* js/folders.js — папки, категории, сортировка */
  var BRANDING = null;     /* js/branding.js — имена и иконки каналов */
  var THEME = null;        /* js/theme.js — токены «ночной печати» */
  var RESOLVER = null;     /* js/resolver.js — очередь потоков */
  var CUSTOM = null;       /* js/customchannels.js — свои каналы */
  var HOME = null;         /* js/landing.js — главный экран */
  var WHEEL = null;        /* колесо цвета открытого редактора */
  var themeBusy = false;   /* защита от рекурсии theme.subscribe */
  var railThemeClass = '';   /* .orb-scope-* на контейнере ряда */
  var playerThemeClass = ''; /* .orb-scope-* на контейнере плеера */
  /* Что сейчас лежит в #rail: слой папок или карточки каналов и для какого
     фильтра. openPanel сверяет это с состоянием, чтобы не пересобирать
     3000 карточек ради смены слоя/папки. */
  var railFolderLayer = false;
  var railFilter = '';

  /* Редакторы: поля, на которых живёт платформенная клавиатура, и
     сетка иконок брендинга (колонок ровно столько же, сколько в CSS). */
  var EDITOR_FIELD_IDS = ['custom-name', 'custom-url', 'custom-cat', 'brand-name'];
  var BRAND_COLS = 10;
  var CUSTOM_ERROR_KEYS = {
    'name-required': 'custom.error.nameRequired',
    'name-invalid': 'custom.error.nameInvalid',
    'name-too-long': 'custom.error.nameTooLong',
    'url-required': 'custom.error.urlRequired',
    'url-invalid': 'custom.error.urlInvalid',
    'url-too-long': 'custom.error.urlTooLong',
    'category-invalid': 'custom.error.categoryInvalid',
    'category-too-long': 'custom.error.categoryTooLong',
    'icon-invalid': 'custom.error.iconInvalid',
    'icon-too-long': 'custom.error.iconTooLong',
    'limit': 'custom.error.limit',
    'patch': 'custom.error.patch',
    'not-found': 'custom.error.notFound'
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

  /* Кодек и аудио нужны роутингу движка (см. engineFor): HEVC и MP2
     декодирует только нативная трубка webOS 3.0, MSE/hls.js их не
     воспроизводят. Пустая строка = не заявлено; такие записи ведут себя
     как раньше (H.264 + AAC для MSE-каналов, нативный путь для остальных). */
  function codecName(value) {
    var text = (typeof value === 'string') ? value.toLowerCase() : '';
    text = text.replace(/^[\s]+|[\s]+$/g, '');
    if (text === 'h265' || text === 'h.265' || text === 'hev1' || text === 'hvc1') { return 'hevc'; }
    if (text === 'h264' || text === 'h.264' || text === 'avc1') { return 'h264'; }
    if (text === 'mpeg1layer2' || text === 'layer2') { return 'mp2'; }
    return text;
  }

  /* Подпись кодека для меню качества: «H.264», «HEVC», «AAC», «MP2». */
  function codecLabel(codec) {
    var name = codecName(codec);
    if (name === 'h264') { return 'H.264'; }
    if (name === 'hevc') { return 'HEVC'; }
    if (name === 'aac') { return 'AAC'; }
    if (name === 'mp2') { return 'MP2'; }
    if (name === 'ac3') { return 'AC-3'; }
    return name ? name.toUpperCase() : '';
  }

  /* MIME-кодек из CODECS="avc1.640028,mp4a.40.2" -> короткое имя. */
  function codecFromMime(value) {
    var text = String(value || '').toLowerCase();
    if (text.indexOf('hvc1') === 0 || text.indexOf('hev1') === 0) { return 'hevc'; }
    if (text.indexOf('avc1') === 0 || text.indexOf('avc3') === 0) { return 'h264'; }
    if (text.indexOf('mp4a') === 0) { return 'aac'; }
    if (text.indexOf('mp2') === 0 || text.indexOf('mpeg') === 0) { return 'mp2'; }
    if (text.indexOf('ac-3') === 0 || text.indexOf('ec-3') === 0) { return 'ac3'; }
    return '';
  }

  /* кбит/с из конфига: число или строка; мусор -> 0 (не заявлено). */
  function bitrateKbps(value) {
    var n = (typeof value === 'number') ? value : parseFloat(value);
    if (!isFinite(n) || n <= 0) { return 0; }
    return Math.round(n);
  }

  /* Битрейт в кбит/с -> «3,2 Мбит/с» / «192 кбит/с». */
  function bitrateText(kbps) {
    var n = (typeof kbps === 'number') ? kbps : parseFloat(kbps);
    if (!isFinite(n) || n <= 0) { return ''; }
    if (n >= 1000) {
      var value = Math.round(n / 100) / 10;
      return String(value).replace('.', ',') + ' Мбит/с';
    }
    return Math.round(n) + ' кбит/с';
  }

  /* Половина строки метаданных: кодек + битрейт. Битрейт печатаем
     только когда он реально опубликован (у muxed TS отдельного
     аудио-битрейта нет — тогда только «AAC»). Совсем нет данных —
     прочерк; цифру не выдумываем. */
  function metaPart(codec, kbps) {
    var label = codecLabel(codec);
    var rate = bitrateText(kbps);
    if (label && rate) { return label + ' ' + rate; }
    if (label) { return label; }
    if (rate) { return rate; }
    return '—';
  }

  /* variants: { '2160': { codec: 'hevc', audio: 'aac', vbr: 9000, abr: 192 } } —
     кодек и битрейт конкретного качества. Ключи приводим к числовой
     строке, чтобы '2160' и 2160 из JSON вели себя одинаково. */
  function normalizeVariants(raw) {
    var out = {};
    var key;
    var item;
    var q;
    if (!raw || typeof raw !== 'object') { return out; }
    for (key in raw) {
      if (!Object.prototype.hasOwnProperty.call(raw, key)) { continue; }
      item = raw[key];
      if (!item || typeof item !== 'object') { continue; }
      q = parseInt(key, 10);
      if (!isFinite(q) || q <= 0) { continue; }
      out[String(q)] = {
        codec: codecName(item.codec),
        audio: codecName(item.audio),
        vbr: bitrateKbps(item.vbr),
        abr: bitrateKbps(item.abr)
      };
    }
    return out;
  }

  /* Приводим запись из js/channels.js к внутреннему виду.
     Всё, чего нет, заменяется безопасными значениями — плеер не падает
     ни на отсутствующем логотипе, ни на отсутствующем потоке. */
  function normalizeChannel(raw, i) {
    var src = raw || {};
    var name = (typeof src.name === 'string' && src.name.length)
      ? src.name : tr('channel.fallbackName', { n: i + 1 });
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
      /* категория папок (js/folders.js): whitelist расширен, иначе
         assignCategory не увидит явную категорию импортированного ростера */
      category: typeof src.category === 'string' ? src.category : '',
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
      codec: codecName(src.codec),
      audio: codecName(src.audio),
      vbr: bitrateKbps(src.vbr),
      abr: bitrateKbps(src.abr),
      variants: normalizeVariants(src.variants),
      /* мастер-плейлист только для чтения метаданных (битрейты вариантов);
         играем по-прежнему streams[quality], а не этот URL */
      metaUrl: typeof src.metaUrl === 'string' ? src.metaUrl : '',
      xtream: (src.xtream && typeof src.xtream === 'object') ? src.xtream : null
    };
  }

  /* Нормализованное имя для сравнения записей: регистр, ё и пунктуация
     не должны плодить «дубли» одного канала из конфига и импорта. */
  function normToken(value) {
    return String(value === null || typeof value === 'undefined' ? '' : value)
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^0-9a-zа-я]+/g, ' ')
      .replace(/^[\s]+|[\s]+$/g, '');
  }

  function channelIdentity(entry) {
    if (!entry || typeof entry !== 'object') { return ''; }
    var name = normToken(entry.name);
    var cat = normToken(entry.category || entry.group);
    return (name || cat) ? (name + '|' + cat) : '';
  }

  function copyRawEntry(src) {
    var out = {};
    var key;
    var i;
    for (key in src) {
      if (Object.prototype.hasOwnProperty.call(src, key)) { out[key] = src[key]; }
    }
    out.alt = [];
    if (src.alt && typeof src.alt.length === 'number') {
      for (i = 0; i < src.alt.length; i++) {
        if (typeof src.alt[i] === 'string' && src.alt[i].length) { out.alt.push(src.alt[i]); }
      }
    }
    out.streams = {};
    if (src.streams && typeof src.streams === 'object') {
      for (key in src.streams) {
        if (Object.prototype.hasOwnProperty.call(src.streams, key) &&
            typeof src.streams[key] === 'string' && src.streams[key].length) {
          out.streams[key] = src.streams[key];
        }
      }
    }
    return out;
  }

  /* window.ORBIT_CHANNEL_STREAMS — резервные адреса импортированных
     каналов. Дописываем их в alt (не в streams: качество этих адресов
     не заявлено, подменять им основной поток нельзя). */
  function mergeStreamCandidates(entry) {
    var map = window.ORBIT_CHANNEL_STREAMS;
    var list = (map && entry && entry.id) ? map[entry.id] : null;
    var seen = {};
    var key;
    var i;
    var item;
    var url;
    if (!list || typeof list.length !== 'number') { return entry; }
    for (key in entry.streams) {
      if (Object.prototype.hasOwnProperty.call(entry.streams, key)) {
        seen['#' + entry.streams[key]] = true;
      }
    }
    for (i = 0; i < entry.alt.length; i++) { seen['#' + entry.alt[i]] = true; }
    for (i = 0; i < list.length; i++) {
      item = list[i];
      url = (item && typeof item === 'object') ? item.url : item;
      if (typeof url !== 'string' || !url.length) { continue; }
      if (seen['#' + url]) { continue; }
      seen['#' + url] = true;
      entry.alt.push(url);
    }
    return entry;
  }

  /* Ростер = конфиг + импорт + свои каналы. Дубли режем по id и по
     нормализованному имени с категорией; исходные записи не мутируем. */
  function rawRoster() {
    var groups = [window.ORBIT_CHANNELS || [], window.ORBIT_CHANNELS_EXTRA || []];
    var custom = customChannelsApi();
    var out = [];
    var ids = {};
    var idents = {};
    var gi;
    var i;
    var src;
    var entry;
    var id;
    var ident;
    var customUrl;
    if (custom && hasFn(custom, 'entries')) { groups.push(custom.entries()); }
    for (gi = 0; gi < groups.length; gi++) {
      if (!groups[gi] || typeof groups[gi].length !== 'number') { continue; }
      for (i = 0; i < groups[gi].length; i++) {
        src = groups[gi][i];
        if (!src || typeof src !== 'object') { continue; }
        id = typeof src.id === 'string' ? src.id : '';
        if (id && ids['#' + id]) { continue; }
        ident = channelIdentity(src);
        if (ident && idents['#' + ident]) { continue; }
        entry = mergeStreamCandidates(copyRawEntry(src));
        /* Свои каналы приходят без engine. HLS-адрес играем через MSE:
           нативный <video src="….m3u8"> на webOS 3.0 мастер-плейлист не
           открывает (MEDIA_ERR_SRC_NOT_SUPPORTED), а hls.js разбирает его
           сам. Остальные адреса остаются нативному пути. */
        if (id && id.indexOf('custom:') === 0 && !entry.engine) {
          customUrl = entry.streams && entry.streams['0'];
          if (typeof customUrl === 'string' && /\.m3u8(\?|$)/i.test(customUrl)) {
            entry.engine = 'mse';
          }
        }
        if (id) { ids['#' + id] = true; }
        if (ident) { idents['#' + ident] = true; }
        out.push(entry);
      }
    }
    return out;
  }

  function initChannels() {
    var raw = rawRoster();
    var out = [];
    var i;
    var folders;
    var resolver;
    for (i = 0; i < raw.length; i++) {
      if (!raw[i].num || raw[i].num <= 0) { raw[i].num = i + 1; }
      out.push(normalizeChannel(raw[i], i));
    }
    S.channels = out;
    if (S.channel >= out.length) { S.channel = 0; }
    folders = foldersApi();
    if (folders && hasFn(folders, 'setChannels')) { folders.setChannels(out); }
    resolver = resolverApi();
    if (resolver && hasFn(resolver, 'ingest')) { resolver.ingest(out); }
  }

  function currentChannel() {
    return S.channels[S.channel] || null;
  }

  /* ------------------------------------------------------------
     3.1. интеграционные модули
     ------------------------------------------------------------ */

  /* i18n: app.js уже держит локальную t в toast(), поэтому tr. */
  function tr(key, params) {
    var api = window.OrbitI18n;
    return (api && typeof api.t === 'function') ? api.t(key, params) : key;
  }

  /* Один экземпляр папок на сессию; избранное — ТО ЖЕ хранилище, что
     у приложения, иначе кэши расходятся (FOLDERS.md §1). */
  function foldersApi() {
    if (FOLDERS) { return FOLDERS; }
    if (!hasFn(window.OrbitFolders, 'create')) { return null; }
    var fav = favoritesStore();
    FOLDERS = window.OrbitFolders.create(safeStorage(), fav ? { favorites: fav } : {});
    if (hasFn(FOLDERS, 'setChannels')) { FOLDERS.setChannels(S.channels); }
    return FOLDERS;
  }

  function brandingApi() {
    if (BRANDING) { return BRANDING; }
    if (!hasFn(window.OrbitBranding, 'create')) { return null; }
    BRANDING = window.OrbitBranding.create(safeStorage());
    return BRANDING;
  }

  /* Имя канала для карточки, шапки, баннера и поиска. clean:false —
     подпись обязана совпадать с конфигом; своё имя важнее всего. */
  function viewName(ch) {
    var api = brandingApi();
    var view;
    if (!ch) { return ''; }
    if (!api) { return ch.name || ch.id || ''; }
    view = api.resolve(ch, { clean: false });
    return (view && view.name) ? view.name : (ch.name || ch.id || '');
  }

  function themeApi() {
    if (THEME) { return THEME; }
    if (!hasFn(window.OrbitTheme, 'create')) { return null; }
    THEME = window.OrbitTheme.create(safeStorage());
    if (hasFn(THEME, 'apply')) { THEME.apply(document); }
    if (hasFn(THEME, 'subscribe')) { THEME.subscribe(onThemeChanged); }
    return THEME;
  }

  function onThemeChanged() {
    if (themeBusy) { return; }
    themeBusy = true;
    try {
      linkChannelFolders();
      syncSettings();
      /* карточки несут инлайновые краску/акцент из resolve(): после
         смены темы их надо пересобрать, иначе ряд остаётся старым */
      refreshRail();
      syncThemeScopes();
    } finally {
      themeBusy = false;
    }
  }

  /* Токены канала с учётом каскада папка → канал. */
  function themeMapFor(ch) {
    var theme = themeApi();
    var map;
    if (!theme || !ch) { return null; }
    map = hasFn(theme, 'resolve') ? theme.resolve('ch:' + ch.id) : null;
    return map || null;
  }

  /* Папка-категория канала — то же id, которым js/folders.js группирует
     ряд и которым theme.setChannelFolder связывает канал с папкой. */
  function channelFolderId(ch) {
    var folders = foldersApi();
    var cat;
    if (!folders || !ch) { return ''; }
    cat = hasFn(folders, 'assignCategory') ? folders.assignCategory(ch) : (ch.category || '');
    return cat || '';
  }

  /* Акцент выбранной цели: resolve() уже держит каскад
     канал > папка > глобальный. */
  function resolvedAccent(theme, scope) {
    var map;
    if (!theme) { return '#C89BF0'; }
    if (scope && hasFn(theme, 'resolve')) {
      map = theme.resolve(scope);
      if (map && map.accent) { return map.accent; }
    }
    return hasFn(theme, 'get') ? theme.get('accent') : '#C89BF0';
  }

  /* .orb-scope-ch-* / .orb-scope-folder-* на контейнерах: ряд показывает
     текущую папку (или канал в режиме «все»), плеер — играющий канал.
     Классы дают сгенерированным .orb-* правилам движка область действия;
     точечная перекраска карточек идёт инлайном из resolve() в renderRail. */
  function syncThemeScopes() {
    var theme = themeApi();
    var ch = currentChannel();
    var rail = $('rail');
    var player = $('screen-player');
    var railCls = '';
    var playerCls = '';
    var folder = S.folderFilter || '';
    /* Папка-категория живёт в теме под ключом категории, а не сырым
       'cat:<key>': override'ы папок (theme.setChannelFolder) пишутся
       именно по assignCategory(). */
    var folderKey = folder.slice(0, 4).toLowerCase() === 'cat:' ? folder.slice(4) : '';
    if (theme && hasFn(theme, 'scopeClass')) {
      if (folderKey) {
        railCls = theme.scopeClass('folder:' + folderKey);
      } else if (folder && folder !== 'all' && folder !== 'favorites') {
        railCls = theme.scopeClass('folder:' + folder);
      } else if (ch) {
        railCls = theme.scopeClass('ch:' + ch.id);
      }
      if (ch) { playerCls = theme.scopeClass('ch:' + ch.id); }
    }
    if (rail) {
      if (railThemeClass) { removeClass(rail, railThemeClass); }
      if (railCls) { addClass(rail, railCls); }
    }
    if (player) {
      if (playerThemeClass) { removeClass(player, playerThemeClass); }
      if (playerCls) { addClass(player, playerCls); }
    }
    railThemeClass = railCls;
    playerThemeClass = playerCls;
  }

  /* Акцент фокуса красится инлайном: сгенерированные .orb-* классы
     уступают по специфичности .card.is-focused, а пер-канальные
     override обязаны побеждать. */
  function paintFocusAccent(el) {
    var theme = themeApi();
    var at;
    var ch;
    var map;
    var accent;
    var ink;
    var num;
    if (!theme || !el || !hasClass(el, 'card')) { return; }
    at = parseInt(el.getAttribute('data-ch'), 10);
    ch = S.channels[at];
    if (!ch) { return; }
    map = themeMapFor(ch) || {};
    accent = map.accent || theme.get('accent');
    ink = map.accentInk || theme.get('accentInk');
    el.style.borderColor = accent;
    num = el.querySelector ? el.querySelector('.card-num') : null;
    if (num) {
      num.style.backgroundColor = accent;
      num.style.color = ink;
    }
  }

  function unpaintFocusAccent(el) {
    var num;
    if (!el || !el.style) { return; }
    if (hasClass(el, 'card')) {
      el.style.borderColor = '';
      num = el.querySelector ? el.querySelector('.card-num') : null;
      if (num) {
        num.style.backgroundColor = '';
        num.style.color = '';
      }
    }
  }

  /* Связываем канал с папкой-категорией только там, где у папки есть
     override: иначе theme.setChannelFolder переписывал бы стилевой лист
     на каждый из сотен каналов при старте. */
  function linkChannelFolders() {
    var theme = themeApi();
    var folders = foldersApi();
    var keys;
    var active = {};
    var any = false;
    var i;
    var key;
    var cat;
    var ch;
    if (!theme || !folders || !hasFn(theme, 'scopeKeys')) { return; }
    keys = theme.scopeKeys() || [];
    for (i = 0; i < keys.length; i++) {
      key = String(keys[i] || '');
      if (key.indexOf('folder:') === 0 && key.length > 7) {
        active[key.substring(7)] = true;
        any = true;
      }
    }
    if (!any) { return; }
    for (i = 0; i < S.channels.length; i++) {
      ch = S.channels[i];
      cat = hasFn(folders, 'assignCategory') ? folders.assignCategory(ch) : (ch.category || '');
      if (cat && active[cat]) {
        if (theme.getChannelFolder(ch.id) !== cat) { theme.setChannelFolder(ch.id, cat); }
      } else if (theme.getChannelFolder(ch.id)) {
        theme.setChannelFolder(ch.id, '');
      }
    }
  }

  function resolverApi() {
    if (RESOLVER) { return RESOLVER; }
    if (!hasFn(window.OrbitResolver, 'create')) { return null; }
    RESOLVER = window.OrbitResolver.create(safeStorage(), {
      key: 'orbit.resolver.v1',
      /* XHR-пробы на телевизоре режет CORS, а на живом отказе зритель
         не должен ждать таймаут: очередь учится на реальном playback
         (markPlaybackFailed) и отдаёт следующий адрес сразу. */
      probeMode: 'none',
      trustOkMs: 300000
    });
    return RESOLVER;
  }

  function customChannelsApi() {
    if (CUSTOM) { return CUSTOM; }
    if (!hasFn(window.OrbitCustomChannels, 'create')) { return null; }
    CUSTOM = window.OrbitCustomChannels.create(safeStorage(), {});
    return CUSTOM;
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
    if (size > 40) { size = 40; }
    if (size < 30) { size = 30; }
    return size;
  }

  /* Верхний уровень панели: «все» и не избранное — это слой папок.
     Фильтр избранного и папки-категории/свои папки показывают каналы. */
  function panelFolderLayer() {
    return S.folderFilter === 'all' && !S.favoritesOnly;
  }

  /* Фильтр, которым собран текущий ряд: избранное — самостоятельный
     вид, иначе id папки/категории. По нему openPanel понимает, что ряд
     устарел, даже если слой (карточки) формально тот же. */
  function railViewKey() {
    return S.favoritesOnly ? 'favorites' : (S.folderFilter || 'all');
  }

  /* Имя системной папки на языке интерфейса: модель отдаёт русские метки,
     а t() при отсутствии ключа возвращает сам ключ — сравниваем и падаем
     на метку модели, чтобы английская сборка не показывала «folders.all». */
  function folderDisplayName(key, fallback) {
    var value = tr(key);
    return (typeof value === 'string' && value && value !== key) ? value : fallback;
  }

  /* Непустые категории как папки панели: [{id, key, name, count}].
     Живой запрос к js/folders.js на каждый рендер: ростер меняется
     импортом/Xtream/своими каналами, и кэш между рендерами протух бы.
     categoryFolders() — новый API; groupedChannels({folder:'all'}) —
     фолбэк для сборок без него. */
  function categoryFolderEntries() {
    var folders = foldersApi();
    var out = [];
    var list;
    var group;
    var key;
    var i;
    if (!folders) { return out; }
    if (hasFn(folders, 'categoryFolders')) {
      list = folders.categoryFolders() || [];
      for (i = 0; i < list.length; i++) {
        group = list[i];
        if (!group || !group.count) { continue; }
        key = group.key || '';
        if (!key) {
          key = String(group.id || '');
          key = key.slice(0, 4).toLowerCase() === 'cat:' ? key.slice(4) : '';
        }
        if (!key) { continue; }
        out.push({
          id: 'cat:' + key,
          key: key,
          name: folderDisplayName('folders.cat.' + key, group.name ||
            (hasFn(folders, 'categoryLabel') ? folders.categoryLabel(key) : key)),
          count: group.count
        });
      }
      return out;
    }
    if (!hasFn(folders, 'groupedChannels')) { return out; }
    list = folders.groupedChannels({ folder: 'all' }) || [];
    for (i = 0; i < list.length; i++) {
      group = list[i];
      if (!group || !group.key || !group.channels || !group.channels.length) { continue; }
      out.push({
        id: 'cat:' + group.key,
        key: group.key,
        name: folderDisplayName('folders.cat.' + group.key, group.title ||
          (hasFn(folders, 'categoryLabel')
            ? folders.categoryLabel(group.key) : group.key)),
        count: group.channels.length
      });
    }
    return out;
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

  /* Порядок карусели: папка/категория (js/folders.js), внутри —
     сортировка папок; при выключенных папках — исходный ростер. */
  function railOrder() {
    var out = [];
    var folders = foldersApi();
    var folder = S.favoritesOnly ? 'favorites' : (S.folderFilter || 'all');
    var map;
    var groups;
    var i;
    var gi;
    var ci;
    var at;
    var id;
    if (folders && hasFn(folders, 'groupedChannels')) {
      map = Object.create ? Object.create(null) : {};
      for (i = 0; i < S.channels.length; i++) {
        id = '#' + S.channels[i].id;
        if (!Object.prototype.hasOwnProperty.call(map, id)) { map[id] = i; }
      }
      groups = folders.groupedChannels({ folder: folder });
      for (gi = 0; gi < groups.length; gi++) {
        for (ci = 0; ci < groups[gi].channels.length; ci++) {
          at = map['#' + groups[gi].channels[ci].id];
          if (typeof at === 'number') { out.push(at); }
        }
      }
      /* пустая папка — это пустая панель, а не «все каналы» */
      if (out.length) { return out; }
      if (folder !== 'all') { return out; }
    }
    for (i = 0; i < S.channels.length; i++) { out.push(i); }
    return out;
  }

  function renderRail(forceLayer) {
    var rail = $('rail');
    var entries;
    if (!rail) { return; }
    emptyNode(rail);

    /* Верхний уровень панели — папки-категории. Пока панель закрыта,
       ряд остаётся канальным: лендинг/тесты читают его как карусель, а
       открытие панели всё равно сверяет слой (openPanel) и перерисует.
       forceLayer — openPanel уже знает, что слой меняется. Если модель не
       даёт ни одной непустой категории (нет js/folders.js), честно падаем
       на прежний ряд каналов, а не в пустую панель. */
    entries = (forceLayer === true || S.screen === 'panel') && panelFolderLayer()
      ? categoryFolderEntries() : [];
    if (entries.length) {
      renderFolderRail(rail, entries);
      railFolderLayer = true;
      finishRail(entries.length);
      return;
    }
    railFolderLayer = false;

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
    var order = railOrder();
    var brand = brandingApi();
    var theme = themeApi();
    var i, ch, card, inner, txt, num, img, star, glyph;
    var at;
    var view;
    var custom;
    var logo;
    var scope;
    var inkMap;
    for (i = 0; i < order.length; i++) {
      at = order[i];
      ch = S.channels[at];
      if (!ch) { continue; }
      if (onlyFav && !favIds['#' + ch.id]) { continue; }
      shown++;

      card = document.createElement('div');
      card.className = 'card fz-channels';
      if (theme && hasFn(theme, 'scopeClass')) {
        scope = theme.scopeClass('ch:' + ch.id);
        if (scope) { card.className += ' ' + scope; }
      }
      card.setAttribute('data-ch', String(at));

      inner = document.createElement('div');
      inner.className = 'card-in';
      inner.style.backgroundColor = ch.background;

      view = brand ? brand.resolve(ch, { clean: false }) : null;
      custom = (brand && hasFn(brand, 'get')) ? brand.get(ch.id) : null;
      logo = '';
      if (custom && custom.icon && custom.icon.kind === 'png' && custom.icon.src) {
        logo = custom.icon.src;
      } else if (ch.logo) {
        logo = ch.logo;
      } else if (view && view.icon && view.icon.kind === 'logo' && view.icon.src) {
        logo = view.icon.src;
      }

      if (logo) {
        img = document.createElement('img');
        img.className = 'card-logo';
        img.setAttribute('alt', '');
        /* 3000 каналов Xtream = 3000 запросов логотипов на каждый рендер
           карусели. Грузим только окно вокруг фокуса; без src карточка
           показывает название текстом (штатный фолбэк). */
        img.setAttribute('data-logo', logo);
        if (shown <= RAIL_LOGO_HEAD) { img.src = logo; }
        bindLogo(img, card);
        inner.appendChild(img);
      }

      /* название — это текст, а не разметка; видно, пока логотипа нет */
      txt = document.createElement('div');
      txt.className = 'card-txt';
      txt.style.fontSize = cardFontSize(viewName(ch)) + 'px';
      if (theme && hasFn(theme, 'resolve')) {
        inkMap = themeMapFor(ch);
        if (inkMap && inkMap.ink) { txt.style.color = inkMap.ink; }
      }
      txt.textContent = viewName(ch);
      inner.appendChild(txt);

      /* своя эмодзи-иконка (js/branding.js) заменяет только текст:
         название остаётся в .card-txt для тестов и доступности */
      if (!logo && custom && custom.icon && custom.icon.kind === 'emoji' && custom.icon.char) {
        addClass(card, 'has-glyph');
        glyph = document.createElement('div');
        glyph.className = 'card-glyph';
        glyph.textContent = custom.icon.char;
        inner.appendChild(glyph);
      }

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

    finishRail(shown);
  }

  /* Папка-категория на полке: тот же билет 300x360, что и .card (метрики
     не трогаем — карусель и scrollRail считают по CARD_W/CARD_GAP), но
     вместо логотипа — имя категории и счётчик на «корешке». data-folder —
     единственный признак действия в activate(); зона channels собирается
     по fz-channels, как у карточек. */
  function renderFolderRail(rail, entries) {
    var theme = themeApi();
    var i, entry, card, inner, txt, count, scope;
    for (i = 0; i < entries.length; i++) {
      entry = entries[i];

      card = document.createElement('div');
      card.className = 'card is-folder fz-channels';
      if (theme && hasFn(theme, 'scopeClass')) {
        scope = theme.scopeClass('folder:' + entry.key);
        if (scope) { card.className += ' ' + scope; }
      }
      card.setAttribute('data-folder', entry.id);

      inner = document.createElement('div');
      inner.className = 'card-in';

      txt = document.createElement('div');
      txt.className = 'card-txt';
      txt.style.fontSize = cardFontSize(entry.name) + 'px';
      txt.textContent = entry.name;
      inner.appendChild(txt);

      /* счётчик — на «корешке» билета, как номер канала */
      count = document.createElement('div');
      count.className = 'card-num card-folder-count';
      count.textContent = String(entry.count);

      card.appendChild(inner);
      card.appendChild(count);
      rail.appendChild(card);
    }
  }

  /* Общий хвост рендера ряда: окно логотипов, пустое состояние, лендинг.
     shown — сколько элементов реально легло в #rail (карточки или папки). */
  function finishRail(shown) {
    var emptySub = $('panel-empty-sub');
    railFilter = railViewKey();
    /* первые RAIL_LOGO_HEAD карточек уже получили src при сборке */
    railLogoFrom = shown ? 0 : -1;
    railLogoTo = shown ? Math.min(shown - 1, RAIL_LOGO_HEAD - 1) : -1;

    if (emptySub) {
      if (S.favoritesOnly) {
        emptySub.textContent = 'в избранном пусто — нажмите зелёную кнопку на канале';
      } else if (S.folderFilter && S.folderFilter !== 'all') {
        emptySub.textContent = 'в папке пусто — выберите другую папку';
      } else {
        emptySub.textContent = 'плейлист не загружен или пуст';
      }
    }
    /* слой папок с непустыми тайлами — это не «нет каналов»: shown считает
       и папки, поэтому заглушка включается только на действительно пустом
       ряду (пустой ростер/пустая папка/пустое избранное) */
    toggleClass($('panel-empty'), 'is-on', shown === 0);
    refreshHome();
  }

  /* Пересобрать ряд, сохранив фокус панели: карточки пересоздаются,
     и класс .is-focused теряется вместе со старыми узлами. Без этого
     фоновое обновление EPG/плейлиста оставляло панель без кольца. */
  function refreshRail() {
    var keepCh = null;
    var keepFolder = null;
    if (S.screen === 'panel') {
      var current = (Z.channels || [])[S.idx.channels || 0];
      if (current) {
        keepCh = current.getAttribute('data-ch');
        keepFolder = current.getAttribute('data-folder');
      }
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
    /* слой папок: кольцо остаётся на той же папке после перерисовки */
    if (pos < 0 && keepFolder !== null) {
      for (i = 0; i < list.length; i++) {
        if (list[i].getAttribute('data-folder') === keepFolder) { pos = i; break; }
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

  /* Скрытая ветка (hidden у самого элемента или предка) не может быть
     целью фокуса: панель timewarp живёт в плеере постоянно, но видима
     только на паузе — её кнопки не должны ловить стрелки. */
  function hiddenBranch(el) {
    var node = el;
    while (node && node.nodeType === 1) {
      if (node.hidden === true) { return true; }
      node = node.parentNode;
    }
    return false;
  }

  function focusableNow(el) {
    if (hiddenBranch(el)) { return false; }
    var section = screenOf(el);
    if (!section) { return true; }        /* накладка уровня #stage */
    return hasClass(section, 'is-active');
  }

  function rebuildZones() {
    var names = ['header', 'player', 'quality', 'tw', 'channels', 'panelbar', 'settings',
      'error', 'searchbar', 'searchinput', 'search', 'custom', 'brand'];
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
      unpaintFocusAccent(focused[i]);
      removeClass(focused[i], 'is-focused');
    }
  }

  function setFocus(zone, idx) {
    var list = Z[zone] || [];
    if (!list.length) { return false; }

    if (typeof idx !== 'number' || isNaN(idx)) { idx = S.idx[zone] || 0; }
    if (idx < 0) { idx = 0; }
    if (idx > list.length - 1) { idx = list.length - 1; }

    var before = list[S.idx[zone] || 0];
    clearFocusRing();

    S.zone = zone;
    S.idx[zone] = idx;
    addClass(list[idx], 'is-focused');
    /* акцент каскада папка → канал на карточке в фокусе */
    paintFocusAccent(list[idx]);
    /* оттиск печатается только при реальной смене элемента */
    if (window.OrbitAnim && before !== list[idx]) {
      window.OrbitAnim.animate(list[idx], 'focusScale');
    }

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

  function trayVisible(which) {
    var el = $(which + '-tray');
    return !!(el && hasClass(el, 'is-on'));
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
    var prev = S.screen;
    S.screen = name;
    removeClass($('screen-splash'), 'is-active');
    removeClass($('screen-player'), 'is-active');
    removeClass($('screen-panel'), 'is-active');
    removeClass($('screen-home'), 'is-active');
    addClass($('screen-' + name), 'is-active');

    /* Уход/возврат живого канала: мини-плеер или пауза решает
       js/pipmode.js (PLAYER-BEHAVIOR.md §5.2). Делаем это до
       syncTimewarp/rebuildZones, чтобы возврат не мигнул полосой буфера. */
    if (prev === 'player' && name !== 'player') {
      leavePlayerForMenu();
    } else if (name === 'player' && prev !== 'player' && prev !== 'splash') {
      returnToPlayerFromMenu();
    }

    /* панель timewarp принадлежит плееру: на панели каналов её нет */
    syncTimewarp();
    /* зоны зависят от активного экрана — пересобираем после переключения */
    rebuildZones();
    if (name !== 'splash' && window.OrbitAnim) {
      window.OrbitAnim.animate($('screen-' + name), 'screenFade');
    }
    showUi();
  }

  /* Уход с плеера: модуль сам решает пауза или мини-плеер. */
  function leavePlayerForMenu() {
    if (!window.OrbitPip) { return; }
    var r = window.OrbitPip.leavePlayer({ errorMode: S.errorMode });
    /* Модуль поставил поток на паузу в обход togglePlay(): синхронизируем
       состояние и сторож, иначе кнопка PLAY покажет «пауза», а watchdog
       уведёт «молчащий» поток на резерв. */
    if (r && r.action === 'paused') {
      S.paused = true;
      clearTimeout(S.timers.watchdog);
      clearStallWatch();
      setSpinner(false);
      markPlayButton();
    }
  }

  /* Возврат на плеер: восстановить звук и, если меню само поставило паузу,
     продолжить эфир без лишнего тоста. */
  function returnToPlayerFromMenu() {
    if (!window.OrbitPip) { return; }
    var r = window.OrbitPip.returnToPlayer();
    if (!r || !r.pausedByMenu) { return; }
    var v = videoEl();
    if (!v || !S.paused) { return; }
    try { v.play(); } catch (e) { note(e); }
    S.paused = false;
    if (!S.playing) { armWatchdog(); }
    markPlayButton();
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
    /* Ряд мог быть собран для другого слоя (карточки каналов, пока панель
       была закрыта). Сверяем слой дешёвой проверкой и пересобираем ряд
       только при реальной смене: renderRail на 3000 каналах — секунды. */
    if (railFolderLayer !== panelFolderLayer() || railFilter !== railViewKey()) {
      renderRail(true);
    }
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

  /* «Плейлист» — ряд каналов на панели; отдельная точка входа, чтобы
     «Дом» мог уйти на лендинг, не меняя маршрут списка. */
  function openPlaylist() {
    openPanel();
  }

  /* ------------------------------------------------------------
     6.1. главный экран (js/landing.js)
     ------------------------------------------------------------ */

  function playById(id) {
    var i;
    for (i = 0; i < S.channels.length; i++) {
      if (S.channels[i].id === id) { selectChannel(i); goPlayer(); return; }
    }
  }

  function homeFolders() {
    var f = foldersApi();
    var out = [];
    var smart;
    var custom;
    var cats;
    var i;
    var folder;
    if (!f) { return out; }
    smart = hasFn(f, 'getSmartFolders') ? f.getSmartFolders() : [];
    custom = hasFn(f, 'getFolders') ? f.getFolders() : [];
    for (i = 0; i < smart.length; i++) {
      folder = smart[i];
      out.push({
        id: folder.id,
        name: folderDisplayName('folders.' + folder.id, folder.name),
        count: (folder.members && typeof folder.members.length === 'number')
          ? folder.members.length : (folder.count || 0)
      });
    }
    /* Категории — папки по умолчанию: сразу после умных, до своих.
       Счётчики из того же живого запроса, что и тайлы панели. */
    cats = categoryFolderEntries();
    for (i = 0; i < cats.length; i++) {
      out.push({ id: cats[i].id, name: cats[i].name, count: cats[i].count });
    }
    for (i = 0; i < custom.length; i++) {
      folder = custom[i];
      out.push({
        id: folder.id,
        name: folder.name,
        count: (folder.members && typeof folder.members.length === 'number')
          ? folder.members.length : (folder.count || 0)
      });
    }
    return out;
  }

  function buildHome() {
    var api = window.OrbitLanding;
    var ch = currentChannel();
    if (!api || !hasFn(api, 'mount') || HOME) { return HOME; }
    HOME = api.mount($('landing-root'), {
      channels: S.channels,
      folders: homeFolders(),
      favorites: favoritesStore(),
      epg: S.epg,
      continueWatching: ch ? ch.id : '',
      now: Date.now(),
      motion: {
        enter: function () {
          if (window.OrbitAnim) {
            window.OrbitAnim.stagger(qsa('#landing-root .ld-row'), 'landingReveal', 50);
          }
        },
        focus: function () {
          var el = document.querySelector('#landing-root .is-focused');
          if (el && window.OrbitAnim) { window.OrbitAnim.animate(el, 'focusScale'); }
        },
        action: function () {}
      },
      actions: {
        play: function (action) {
          if (action && action.channel) { playById(action.channel.id); }
        },
        folder: function (action) {
          openFolder(action && action.folder ? action.folder.id : 'all');
        },
        search: function () { openSearch(); },
        guide: function () { openGuide(); },
        settings: function () { openSettings(); },
        exit: function () { openPlaylist(); }
      }
    });
    return HOME;
  }

  function refreshHome() {
    var ch = currentChannel();
    if (!HOME || !hasFn(HOME, 'refresh')) { return; }
    HOME.refresh({
      channels: S.channels,
      folders: homeFolders(),
      favorites: favoritesStore(),
      epg: S.epg,
      continueWatching: ch ? ch.id : '',
      now: Date.now()
    });
  }

  function openHome() {
    if (S.errorMode) { return; }
    if (S.guideOpen) { closeGuide(); }
    if (S.searchOpen) { closeSearch(); }
    closeSettings();
    closeQuality();
    buildHome();
    refreshHome();
    showScreen('home');
  }

  /* Папка с лендинга/тайла: фильтруем панель и открываем её. Ряд собран
     под ЦЕЛЕВОЙ слой (forceLayer), поэтому openPanel не пересобирает его
     второй раз; зоны перестроит showScreen внутри openPanel. */
  function openFolder(id) {
    S.folderFilter = id || 'all';
    S.favoritesOnly = (S.folderFilter === 'favorites');
    syncFavoritesButton();
    syncThemeScopes();
    renderRail(true);
    openPanel();
  }

  /* Вернуть кольцо на конкретный тайл папки после перерисовки ряда.
     Молча false, если тайла нет (ростер или набор категорий сменился):
     тогда остаётся фокус, который выставил openPanel. */
  function focusFolderTile(folderId) {
    var list = Z.channels || [];
    var i;
    if (!folderId) { return false; }
    for (i = 0; i < list.length; i++) {
      if (list[i].getAttribute('data-folder') === folderId) {
        if (!setFocus('channels', i)) { return false; }
        scrollRail(true);
        return true;
      }
    }
    return false;
  }

  function openQuality() {
    if (S.errorMode) { return; }
    var ch = currentChannel();
    if (ch && !hasReadableQuality(ch)) {
      /* Один поток без читаемого качества: 480/720/1080 в меню — выдумка,
         выбор ничего не переключит. Честно говорим, кто задаёт качество. */
      toast(tr('quality.setByProvider'));
      return;
    }
    S.trayHover = '';
    if (ch) { probeMasterMeta(ch); }
    markQuality();
    showTray('quality', true);
    if (window.OrbitAnim) {
      window.OrbitAnim.animate($('quality-tray'), 'traySlide', { direction: 'right' });
    }
    /* фокус — на фактическое качество канала: у MSE-канала с сохранённым
       предпочтением 2160 «текущая» пилюля — 1080, а не погашенная 2160 */
    setFocus('quality', qualityIndex(effectiveQuality(ch)));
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
    if (window.OrbitAnim) {
      window.OrbitAnim.animate($('settings-tray'), 'traySlide', { direction: 'left' });
    }
    rebuildZones();
    setFocus('settings', 0);
    syncSettings();
  }

  function closeSettings() {
    showTray('settings', false);
  }

  /* ---- редактор акцента: колесо HSV из js/theme.js ---- */

  /* Подпись редактора акцента: зависит от цели и локали. */
  function themeNoteText() {
    var ch = currentChannel();
    var cat;
    if (S.themeTarget === 'ch' && ch) {
      return tr('theme.noteChannel', { name: viewName(ch) });
    }
    if (S.themeTarget === 'folder') {
      cat = channelFolderId(ch);
      if (cat) { return tr('theme.noteFolder', { folder: cat }); }
    }
    return tr('theme.noteGlobal');
  }

  function openThemeEditor(target) {
    var theme = themeApi();
    var host = $('theme-wheel');
    var ch;
    var cat;
    var scope = '';
    var start;
    var hsv;
    var note;
    if (!theme || !host || !hasFn(window.OrbitTheme, 'createColorWheel')) {
      toast(tr('error.moduleMissing', { module: 'js/theme.js' }));
      return;
    }
    if (target !== 'ch' && target !== 'folder') { target = 'global'; }
    ch = currentChannel();
    if (target === 'ch' || target === 'folder') {
      if (!ch) {
        toast(tr('toast.selectChannelFirst'));
        return;
      }
    }
    if (target === 'ch') { scope = 'ch:' + ch.id; }
    if (target === 'folder') {
      cat = channelFolderId(ch);
      if (!cat) {
        toast(tr('toast.noChannelFolder'));
        return;
      }
      scope = 'folder:' + cat;
    }
    closeQuality();
    closeSettings();
    start = resolvedAccent(theme, scope);
    hsv = window.OrbitTheme.hexToHsv(start);
    emptyNode(host);
    S.themeTarget = target;
    S.themeScope = scope;
    note = $('theme-editor-note');
    if (note) { note.textContent = themeNoteText(); }
    WHEEL = window.OrbitTheme.createColorWheel({
      size: 360,
      h: hsv.h,
      s: hsv.s,
      v: hsv.v,
      onChange: function (hex) {
        var el = $('theme-wheel-hex');
        if (el) { el.textContent = hex; }
      },
      onPick: function (hex) { pickAccent(hex); },
      onCancel: function () { closeThemeEditor(); }
    });
    WHEEL.mount(host, document);
    var hexEl = $('theme-wheel-hex');
    if (hexEl) { hexEl.textContent = start; }
    S.themeEditorOpen = true;
    addClass($('theme-editor'), 'is-on');
  }

  /* Колесо правит ту цель, из какой строки его открыли. Акцент — обычный
     токен: для канала/папки пара проверяется canSetScope и пишется
     setScopeOverride, глобальный — canSet/set. soot не трогаем никогда. */
  function pickAccent(hex) {
    var theme = themeApi();
    var can;
    var applied;
    var scope = S.themeScope || '';
    if (!theme) { return; }
    if (scope) {
      if (!hasFn(theme, 'canSetScope') || !hasFn(theme, 'setScopeOverride')) {
        toast(tr('error.moduleMissing', { module: 'js/theme.js' }));
        return;
      }
      can = theme.canSetScope(scope, { accent: hex });
      if (!can || can.ok === false) {
        toast(tr('theme.contrast'));
        return;
      }
      applied = theme.setScopeOverride(scope, { accent: hex });
      if (applied < 0) {
        toast(tr('theme.contrast'));
        return;
      }
    } else {
      /* пары контраста проверяет движок: заведомо нечитаемый акцент
         не должен попасть в тему даже по ошибке пульта */
      can = hasFn(theme, 'canSet') ? theme.canSet('accent', hex) : { ok: true };
      if (!can || can.ok === false) {
        toast(tr('theme.contrast'));
        return;
      }
      theme.set('accent', hex);
    }
    if (hasFn(theme, 'apply')) { theme.apply(document); }
    closeThemeEditor();
    syncSettings();
  }

  function closeThemeEditor() {
    if (!S.themeEditorOpen) { return; }
    S.themeEditorOpen = false;
    S.themeTarget = '';
    S.themeScope = '';
    WHEEL = null;
    removeClass($('theme-editor'), 'is-on');
    var host = $('theme-wheel');
    if (host) { emptyNode(host); }
    if (S.screen === 'player') { setFocus('player', S.idx.player); }
  }

  /* ------------------------------------------------------------
     6.1 редакторы: свой канал и имя/иконка канала
     ------------------------------------------------------------ */

  function setFieldValue(id, value) {
    var el = $(id);
    if (el) { el.value = value; }
  }

  function fieldValue(id) {
    var el = $(id);
    return el ? el.value : '';
  }

  function focusEditorField(id) {
    var el = $(id);
    if (el && typeof el.focus === 'function') {
      try { el.focus(); } catch (e) { note(e); }
    }
  }

  function blurEditorFields() {
    var i;
    var el;
    for (i = 0; i < EDITOR_FIELD_IDS.length; i++) {
      el = $(EDITOR_FIELD_IDS[i]);
      if (el && typeof el.blur === 'function') {
        try { el.blur(); } catch (e) { note(e); }
      }
    }
  }

  /* Пока целью события остаётся INPUT, remote.js отдаёт стрелки полю;
     чтобы выйти из поля в зону, его надо действительно размыть. */
  function blurIfEditorField() {
    var active = document.activeElement;
    var i;
    if (!active) { return; }
    for (i = 0; i < EDITOR_FIELD_IDS.length; i++) {
      if (active === $(EDITOR_FIELD_IDS[i])) {
        blurEditorFields();
        return;
      }
    }
  }

  function closeEditors() {
    if (S.themeEditorOpen) { closeThemeEditor(); }
    closeCustomEditor();
    closeBrandEditor();
  }

  /* Любой модальный редактор перекрывает служебные клавиши пульта:
     канал не должен переключаться за открытой формой. */
  function editorOpen() {
    return !!(S.themeEditorOpen || S.customEditorOpen || S.brandEditorOpen);
  }

  function customErrorKey(code) {
    var key = code ? CUSTOM_ERROR_KEYS[code] : '';
    return key || 'custom.error.generic';
  }

  function showCustomError(key) {
    var el = $('custom-error');
    S.customErrorKey = key || '';
    if (!el) { return; }
    el.textContent = key ? tr(key) : '';
    toggleClass(el, 'is-on', !!key);
  }

  function applyCustomLimits() {
    var api = window.OrbitCustomChannels;
    var limits = (api && api.limits) ? api.limits : {};
    var pairs = [
      ['custom-name', limits.name || 64],
      ['custom-url', limits.url || 2048],
      ['custom-cat', limits.category || 48]
    ];
    var i;
    var el;
    for (i = 0; i < pairs.length; i++) {
      el = $(pairs[i][0]);
      if (el) { el.setAttribute('maxlength', String(pairs[i][1])); }
    }
  }

  function renderCustomList() {
    var api = customChannelsApi();
    var box = $('custom-list');
    var list;
    var i;
    var item;
    var row;
    var btn;
    var del;
    if (!box) { return; }
    emptyNode(box);
    list = (api && hasFn(api, 'list')) ? api.list() : [];
    if (!list.length) {
      var empty = document.createElement('div');
      empty.className = 'ce-list-empty';
      empty.textContent = tr('custom.listEmpty');
      box.appendChild(empty);
      return;
    }
    for (i = 0; i < list.length; i++) {
      item = list[i];
      row = document.createElement('div');
      row.className = 'ce-row';
      btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ce-item fz-custom';
      btn.setAttribute('data-custom-id', item.id);
      btn.textContent = item.name + '  ·  ' + item.url;
      row.appendChild(btn);
      del = document.createElement('button');
      del.type = 'button';
      del.className = 'ce-del fz-custom';
      del.setAttribute('data-custom-del', item.id);
      del.setAttribute('aria-label', tr('custom.delete') + ' ' + item.name);
      del.textContent = tr('custom.delete');
      row.appendChild(del);
      box.appendChild(row);
    }
  }

  function openCustomEditor() {
    var api = customChannelsApi();
    var host = $('custom-editor');
    if (S.errorMode) { return; }
    if (!api || !host) {
      toast(tr('error.moduleMissing', { module: 'js/customchannels.js' }));
      return;
    }
    if (S.guideOpen) { closeGuide(); }
    if (S.searchOpen) { closeSearch(); }
    closeSettings();
    closeQuality();
    S.customEditorOpen = true;
    S.customEditId = '';
    S.customErrorKey = '';
    applyCustomLimits();
    setFieldValue('custom-name', '');
    setFieldValue('custom-url', '');
    setFieldValue('custom-cat', '');
    showCustomError('');
    renderCustomList();
    addClass(host, 'is-on');
    rebuildZones();
    setFocus('custom', 0);
    focusEditorField('custom-name');
  }

  function closeCustomEditor() {
    if (!S.customEditorOpen) { return; }
    S.customEditorOpen = false;
    S.customEditId = '';
    S.customErrorKey = '';
    removeClass($('custom-editor'), 'is-on');
    blurEditorFields();
    rebuildZones();
    focusAfterOverlay();
  }

  function prefillCustom(id) {
    var api = customChannelsApi();
    var item = (api && hasFn(api, 'get')) ? api.get(id) : null;
    if (!item) { return; }
    S.customEditId = item.id;
    setFieldValue('custom-name', item.name || '');
    setFieldValue('custom-url', item.url || '');
    setFieldValue('custom-cat', item.category || '');
    showCustomError('');
    focusEditorField('custom-name');
  }

  /* После add/edit/remove ростер пересобирается целиком: записи модуля
     попадают в rawRoster(), поэтому канал сразу выбирается по id. */
  function afterCustomRosterChange() {
    initChannels();
    renderRail();
    renderCustomList();
    rebuildZones();
    refreshHome();
    /* ростер мог укоротиться (удаление последнего канала) — шапка не должна
       показывать исчезнувший канал */
    updateHeader(currentChannel());
    syncThemeScopes();
    setFocus('custom', 0);
  }

  function saveCustom() {
    var api = customChannelsApi();
    var wasEdit = !!S.customEditId;
    var res;
    var name = fieldValue('custom-name');
    var url = fieldValue('custom-url');
    var category = fieldValue('custom-cat');
    if (!api) {
      showCustomError('custom.error.generic');
      return;
    }
    res = wasEdit ?
      api.edit(S.customEditId, { name: name, url: url, category: category }) :
      api.add({ name: name, url: url, category: category });
    if (!res || res.ok !== true) {
      showCustomError(customErrorKey(res ? res.error : ''));
      return;
    }
    S.customEditId = '';
    showCustomError('');
    setFieldValue('custom-name', '');
    setFieldValue('custom-url', '');
    setFieldValue('custom-cat', '');
    afterCustomRosterChange();
    toast(tr(wasEdit ? 'custom.saved' : 'custom.added'));
  }

  function deleteCustom(id) {
    var api = customChannelsApi();
    if (!api || !hasFn(api, 'remove') || !api.remove(id)) {
      showCustomError('custom.error.notFound');
      return;
    }
    if (S.customEditId === id) {
      S.customEditId = '';
      setFieldValue('custom-name', '');
      setFieldValue('custom-url', '');
      setFieldValue('custom-cat', '');
    }
    showCustomError('');
    afterCustomRosterChange();
    toast(tr('custom.deleted'));
  }

  function customAct() {
    var list = Z.custom || [];
    var el = list[S.idx.custom || 0];
    var id;
    if (!el) { return; }
    id = el.getAttribute('data-custom-del');
    if (id) { deleteCustom(id); return; }
    id = el.getAttribute('data-custom-id');
    if (id) { prefillCustom(id); return; }
    if (el.id === 'custom-save') { saveCustom(); return; }
    if (el.id === 'custom-cancel') { closeCustomEditor(); return; }
    if (el.id === 'custom-name' || el.id === 'custom-url' || el.id === 'custom-cat') {
      focusEditorField(el.id);
    }
  }

  function navCustom(dir) {
    blurIfEditorField();
    stepIndex('custom', (dir === 'up' || dir === 'left') ? -1 : 1);
  }

  /* ---- имя и иконка канала ---- */

  function brandStoredIcon() {
    var brand = brandingApi();
    var entry;
    if (!brand || !S.brandChannelId || !hasFn(brand, 'get')) { return null; }
    entry = brand.get(S.brandChannelId);
    return (entry && entry.icon) ? entry.icon : null;
  }

  function markBrandCurrent() {
    var host = $('brand-icons');
    var tiles;
    var want;
    var i;
    var tile;
    var kind;
    if (!host) { return; }
    want = (S.brandIcon === undefined) ? brandStoredIcon() : S.brandIcon;
    tiles = qsa('.brand-tile', host);
    for (i = 0; i < tiles.length; i++) {
      tile = tiles[i];
      kind = tile.getAttribute('data-brand-kind');
      if (want === null || want === undefined) {
        toggleClass(tile, 'is-current', kind === 'reset');
      } else if (kind === 'png') {
        toggleClass(tile, 'is-current',
          want.kind === 'png' && want.src === tile.getAttribute('data-brand-src'));
      } else if (kind === 'emoji') {
        toggleClass(tile, 'is-current',
          want.kind === 'emoji' && want.char === tile.getAttribute('data-brand-char'));
      } else {
        removeClass(tile, 'is-current');
      }
    }
  }

  function brandTile(kind, attr, value, text) {
    var tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'brand-tile fz-brand';
    tile.setAttribute('data-brand-kind', kind);
    if (attr) { tile.setAttribute(attr, value); }
    if (text) { tile.textContent = text; }
    return tile;
  }

  function renderBrandIcons() {
    var host = $('brand-icons');
    var api = window.OrbitBranding || {};
    var pack = api.iconPack || [];
    var groups = api.emojiGroups || [];
    var group;
    var item;
    var tile;
    var img;
    var title;
    var i;
    var j;
    if (!host) { return; }
    emptyNode(host);
    title = document.createElement('div');
    title.className = 'brand-group-title';
    title.textContent = tr('brand.pack');
    host.appendChild(title);
    tile = brandTile('reset', null, null, tr('brand.reset'));
    addClass(tile, 'is-reset');
    host.appendChild(tile);
    for (i = 0; i < pack.length; i++) {
      tile = brandTile('png', 'data-brand-src', pack[i].src, '');
      tile.setAttribute('aria-label',
        tr('brand.iconAria', { label: pack[i].label || pack[i].id || '' }));
      img = document.createElement('img');
      img.setAttribute('src', pack[i].src);
      img.setAttribute('alt', '');
      tile.appendChild(img);
      host.appendChild(tile);
    }
    title = document.createElement('div');
    title.className = 'brand-group-title';
    title.textContent = tr('brand.emoji');
    host.appendChild(title);
    for (i = 0; i < groups.length; i++) {
      group = groups[i];
      if (!group || !group.items) { continue; }
      for (j = 0; j < group.items.length; j++) {
        item = group.items[j];
        if (!item || !item.char) { continue; }
        tile = brandTile('emoji', 'data-brand-char', item.char, item.char);
        tile.setAttribute('aria-label',
          tr('brand.iconAria', { label: item.label || item.char }));
        host.appendChild(tile);
      }
    }
    markBrandCurrent();
  }

  function computeBrandGrid() {
    var list = Z.brand || [];
    var start = -1;
    var count = 0;
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i].getAttribute && list[i].getAttribute('data-brand-kind') !== null) {
        if (start < 0) { start = i; }
        count++;
      }
    }
    S.brandGridStart = start < 0 ? 0 : start;
    S.brandGridCount = count;
    S.brandSaveIdx = 0;
    S.brandCancelIdx = 0;
    for (i = 0; i < list.length; i++) {
      if (list[i].id === 'brand-save') { S.brandSaveIdx = i; }
      if (list[i].id === 'brand-cancel') { S.brandCancelIdx = i; }
    }
  }

  function openBrandEditor() {
    var brand = brandingApi();
    var host = $('brand-editor');
    var ch = currentChannel();
    var entry;
    var view;
    var nameEl;
    if (S.errorMode) { return; }
    if (!brand || !host) {
      toast(tr('error.moduleMissing', { module: 'js/branding.js' }));
      return;
    }
    if (!ch) {
      toast(tr('toast.selectChannelFirst'));
      return;
    }
    if (S.guideOpen) { closeGuide(); }
    if (S.searchOpen) { closeSearch(); }
    closeSettings();
    closeQuality();
    S.brandEditorOpen = true;
    S.brandChannelId = ch.id;
    S.brandIcon = undefined;
    entry = hasFn(brand, 'get') ? brand.get(ch.id) : null;
    view = hasFn(brand, 'resolve') ? brand.resolve(ch) : null;
    nameEl = $('brand-name');
    if (nameEl) {
      nameEl.value = (entry && entry.name) ? entry.name :
        ((view && view.name) ? view.name : (ch.name || ch.id));
    }
    renderBrandIcons();
    addClass(host, 'is-on');
    rebuildZones();
    computeBrandGrid();
    setFocus('brand', 0);
    focusEditorField('brand-name');
  }

  function closeBrandEditor() {
    if (!S.brandEditorOpen) { return; }
    S.brandEditorOpen = false;
    S.brandChannelId = '';
    S.brandIcon = undefined;
    S.brandGridStart = 0;
    S.brandGridCount = 0;
    removeClass($('brand-editor'), 'is-on');
    blurEditorFields();
    rebuildZones();
    focusAfterOverlay();
  }

  function selectBrandTile(el) {
    var kind = el.getAttribute('data-brand-kind');
    if (kind === 'reset') {
      S.brandIcon = null;
    } else if (kind === 'png') {
      S.brandIcon = { kind: 'png', src: el.getAttribute('data-brand-src') };
    } else if (kind === 'emoji') {
      S.brandIcon = { kind: 'emoji', char: el.getAttribute('data-brand-char') };
    } else {
      return;
    }
    markBrandCurrent();
  }

  function saveBrand() {
    var brand = brandingApi();
    var id = S.brandChannelId;
    var name = fieldValue('brand-name');
    var ch;
    var bannerName;
    if (!brand || !id) { return; }
    if (hasFn(brand, 'setName')) { brand.setName(id, name); }
    if (S.brandIcon !== undefined && hasFn(brand, 'setIcon')) {
      if (S.brandIcon === null) {
        if (hasFn(brand, 'clearIcon')) { brand.clearIcon(id); }
      } else if (S.brandIcon.kind === 'png') {
        brand.setIcon(id, { kind: 'png', src: S.brandIcon.src });
      } else if (S.brandIcon.kind === 'emoji') {
        brand.setIcon(id, { kind: 'emoji', char: S.brandIcon.char });
      }
    }
    ch = currentChannel();
    renderRail();
    rebuildZones();
    updateHeader(ch);
    /* баннер не перезапускаем (это был бы ложный «переход»), но имя в нём
       должно быть уже новым, если он ещё висит на экране */
    bannerName = $('banner-name');
    if (bannerName && ch) { bannerName.textContent = viewName(ch); }
    refreshHome();
    syncThemeScopes();
    toast(tr('brand.saved'));
    closeBrandEditor();
  }

  function brandAct() {
    var list = Z.brand || [];
    var el = list[S.idx.brand || 0];
    if (!el) { return; }
    if (el.getAttribute && el.getAttribute('data-brand-kind') !== null) {
      selectBrandTile(el);
      return;
    }
    if (el.id === 'brand-save') { saveBrand(); return; }
    if (el.id === 'brand-cancel') { closeBrandEditor(); return; }
    if (el.id === 'brand-name') { focusEditorField('brand-name'); }
  }

  function navBrand(dir) {
    var list = Z.brand || [];
    var idx = S.idx.brand || 0;
    var el = list[idx];
    var start = S.brandGridStart;
    var count = S.brandGridCount;
    var pos;
    var row;
    var col;
    blurIfEditorField();
    if (!el) { return; }
    if (el.getAttribute && el.getAttribute('data-brand-kind') !== null &&
        count > 0 && idx >= start && idx < start + count) {
      pos = idx - start;
      row = Math.floor(pos / BRAND_COLS);
      col = pos % BRAND_COLS;
      if (dir === 'left') {
        setFocus('brand', col > 0 ? idx - 1 : 0);
        return;
      }
      if (dir === 'right') {
        setFocus('brand', pos + 1 < count ? idx + 1 : S.brandSaveIdx);
        return;
      }
      if (dir === 'up') {
        setFocus('brand', row > 0 ? idx - BRAND_COLS : 0);
        return;
      }
      setFocus('brand', pos + BRAND_COLS < count ? idx + BRAND_COLS : S.brandSaveIdx);
      return;
    }
    if (el.id === 'brand-name') {
      if (dir === 'up') { setFocus('brand', S.brandCancelIdx); return; }
      setFocus('brand', count > 0 ? start : S.brandSaveIdx);
      return;
    }
    if (el.id === 'brand-cancel') {
      if (dir === 'down') { setFocus('brand', 0); return; }
      setFocus('brand', S.brandSaveIdx);
      return;
    }
    if (dir === 'up') {
      setFocus('brand', count > 0 ? start + count - 1 : 0);
      return;
    }
    if (dir === 'down') {
      setFocus('brand', S.brandCancelIdx);
      return;
    }
    setFocus('brand', S.brandSaveIdx);
  }

  /* Клавиши редактора и масок обязан увидеть раньше OrbitRemote:
     remote.js слушает document во всплывающей фазе. */
  function swallowKey(e) {
    if (!e) { return; }
    if (e.preventDefault) { e.preventDefault(); }
    if (e.stopPropagation) { e.stopPropagation(); }
    if (e.stopImmediatePropagation) { e.stopImmediatePropagation(); }
  }

  function bindCaptureKeys() {
    document.addEventListener('keydown', function (e) {
      var code = (e && typeof e.keyCode === 'number') ? e.keyCode : (e ? e.which : 0);
      var black;
      if (S.themeEditorOpen && WHEEL && hasFn(WHEEL, 'key') && WHEEL.key(code)) {
        swallowKey(e);
        return;
      }
      black = window.OrbitBlackout;
      /* пока открыт редактор, стрелки/OK/BACK принадлежат форме, а не
         маскам: иначе blackout съедал бы навигацию модальной накладки */
      if (black && !editorOpen() && hasFn(black, 'isEditing') && black.isEditing() &&
          hasFn(black, 'key') && black.key(e)) {
        swallowKey(e);
      }
    }, true);
  }

  /* ------------------------------------------------------------
     7. качество
     ------------------------------------------------------------ */

  function qualityIndex(q) {
    if (q === 480) { return 0; }
    if (q === 720) { return 1; }
    if (q === 2160) { return 3; }
    return 2;
  }

  /* '0' (playlist.UNKNOWN_QUALITY) — поток без читаемого качества: в шапке
     это AUTO, а не 1080p из предпочтения зрителя. */
  function qualityText(value) {
    var q = parseInt(value, 10);
    return (isFinite(q) && q > 0) ? (q + 'p') : tr('quality.auto');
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

  /* Кодек конкретного качества: метаданные варианта важнее метаданных
     канала; пустое поле — «не заявлено». */
  function variantInfo(ch, quality) {
    var info = { codec: '', audio: '', vbr: 0, abr: 0 };
    var key;
    var item;
    if (!ch || typeof ch !== 'object') { return info; }
    if (typeof ch.codec === 'string') { info.codec = codecName(ch.codec); }
    if (typeof ch.audio === 'string') { info.audio = codecName(ch.audio); }
    info.vbr = bitrateKbps(ch.vbr);
    info.abr = bitrateKbps(ch.abr);
    key = String(parseInt(quality, 10));
    item = ch.variants && typeof ch.variants === 'object' ? ch.variants[key] : null;
    if (item && typeof item === 'object') {
      if (typeof item.codec === 'string' && item.codec) { info.codec = codecName(item.codec); }
      if (typeof item.audio === 'string' && item.audio) { info.audio = codecName(item.audio); }
      if (item.vbr > 0) { info.vbr = bitrateKbps(item.vbr); }
      if (item.abr > 0) { info.abr = bitrateKbps(item.abr); }
    }
    return info;
  }

  /* ---- метаданные качества: живой hls.js, мастер-плейлист, конфиг ---- */

  /* Уровень hls.js (levels()) или mediaInfo() от media-core -> короткие
     имена и кбит/с. Поддерживаем оба вида: массив уровней и готовый
     объект { video: {codec, bitrate, height}, audio: {codec, bitrate} }.
     Старая сборка без методов просто не даёт данных — вернётся null. */
  function levelMetaFrom(data, quality) {
    var q = parseInt(quality, 10);
    var out = { codec: '', audio: '', vbr: 0, abr: 0 };
    var list = null;
    var item;
    var i;
    var j;
    var parts;
    var codec;
    var br;
    var abr;
    if (!data) { return null; }
    if (Object.prototype.toString.call(data) === '[object Array]') {
      list = data;
    } else if (typeof data === 'object') {
      if (Object.prototype.toString.call(data.levels) === '[object Array]') {
        list = data.levels;
      } else if (data.video && typeof data.video === 'object') {
        return levelMetaFrom({ levels: [{
          height: (typeof data.video.height === 'number') ? data.video.height : q,
          bitrate: data.video.bitrate,
          codec: data.video.codec,
          audioCodec: data.audio && data.audio.codec,
          audioBitrate: data.audio && data.audio.bitrate
        }] }, quality);
      } else if (data.codec || data.bitrate) {
        return levelMetaFrom({ levels: [data] }, quality);
      } else {
        return null;
      }
    } else {
      return null;
    }
    if (!list || !list.length) { return null; }

    for (i = 0; i < list.length; i++) {
      item = list[i];
      if (!item || typeof item !== 'object') { continue; }
      /* уровень ищем по высоте; запись без высоты считаем единственной */
      if (q > 0 && typeof item.height === 'number' && item.height > 0 && item.height !== q) {
        continue;
      }
      br = (typeof item.bitrate === 'number') ? item.bitrate : parseFloat(item.bitrate);
      if (isFinite(br) && br > 0) {
        out.vbr = (br > 100000) ? Math.round(br / 1000) : Math.round(br);
      }
      if (typeof item.codec === 'string' && item.codec) {
        codec = String(item.codec);
        out.codec = codecFromMime(codec) || codecName(codec);
      } else if (typeof item.videoCodec === 'string' && item.videoCodec) {
        /* levels() media-core: videoCodec = 'avc1.640028' / 'hvc1...' */
        out.codec = codecFromMime(item.videoCodec) || codecName(item.videoCodec);
      } else if (item.attrs && typeof item.attrs.CODECS === 'string') {
        parts = item.attrs.CODECS.split(',');
        for (j = 0; j < parts.length; j++) {
          codec = codecFromMime(parts[j]);
          if (!codec) { continue; }
          if (codec === 'aac' || codec === 'mp2' || codec === 'ac3') {
            if (!out.audio) { out.audio = codec; }
          } else if (!out.codec) {
            out.codec = codec;
          }
        }
      }
      if (!out.audio && typeof item.audioCodec === 'string' && item.audioCodec) {
        out.audio = codecFromMime(item.audioCodec) || codecName(item.audioCodec);
      }
      abr = (typeof item.audioBitrate === 'number') ? item.audioBitrate : parseFloat(item.audioBitrate);
      if (isFinite(abr) && abr > 0) {
        out.abr = (abr > 100000) ? Math.round(abr / 1000) : Math.round(abr);
      }
      return out;
    }
    return null;
  }

  /* Мастер-плейлист: варианты по RESOLUTION + CODECS. AVERAGE-BANDWIDTH
     (при отсутствии — BANDWIDTH) это полоса варианта видео+звук;
     отдельного видео-битрейта HLS не публикует, разбивку не выдумываем. */
  var MASTER_META = {};        /* url -> { '2160': {codec,audio,vbr,abr} } | null */
  var MASTER_PENDING = {};

  function masterMetaUrl(ch) {
    if (!ch || typeof ch !== 'object') { return ''; }
    return (typeof ch.metaUrl === 'string') ? ch.metaUrl : '';
  }

  function parseMasterPlaylist(text) {
    var out = {};
    var lines;
    var i;
    var j;
    var line;
    var attrs;
    var res;
    var bw;
    var codecs;
    var parts;
    var q;
    var vcodec;
    var acodec;
    var c;
    var item;
    if (typeof text !== 'string' || text.indexOf('#EXT-X-STREAM-INF') < 0) { return out; }
    lines = text.split(/\r?\n/);
    for (i = 0; i < lines.length; i++) {
      line = lines[i].replace(/^[\s]+|[\s]+$/g, '');
      if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) { continue; }
      attrs = line.slice('#EXT-X-STREAM-INF:'.length);
      res = /(?:^|,)RESOLUTION=(\d+)x(\d+)/i.exec(attrs);
      if (!res) { continue; }
      q = parseInt(res[2], 10);
      if (!isFinite(q) || q <= 0) { continue; }
      item = out[String(q)];
      if (item && item.vbr > 0) { continue; }   /* уже есть вариант с полосой */
      vcodec = '';
      acodec = '';
      codecs = /(?:^|,)CODECS="([^"]+)"/i.exec(attrs);
      if (codecs) {
        parts = codecs[1].split(',');
        for (j = 0; j < parts.length; j++) {
          c = codecFromMime(parts[j]);
          if (!c) { continue; }
          if (c === 'aac' || c === 'mp2' || c === 'ac3') {
            if (!acodec) { acodec = c; }
          } else if (!vcodec) {
            vcodec = c;
          }
        }
      }
      /* AVERAGE-BANDWIDTH точнее пиковой: hlsprobe/SOTA используют её */
      bw = /(?:^|,)AVERAGE-BANDWIDTH=(\d+)/i.exec(attrs);
      if (!bw) { bw = /(?:^|,)BANDWIDTH=(\d+)/i.exec(attrs); }
      out[String(q)] = {
        codec: vcodec,
        audio: acodec,
        vbr: bw ? Math.round(parseInt(bw[1], 10) / 1000) : 0,
        abr: 0
      };
    }
    return out;
  }

  /* CORS решает: XHR на чужой хост разрешён только с ACAO. Отказ/таймаут
     кэшируем как null — повторно не долбим и не задерживаем меню. */
  function probeMasterMeta(ch) {
    var url = masterMetaUrl(ch);
    var xhr;
    var settled = false;
    if (!url || MASTER_META[url] || MASTER_PENDING[url]) { return; }
    if (typeof XMLHttpRequest !== 'function') { return; }
    MASTER_PENDING[url] = true;

    function finish(ok, text) {
      if (settled) { return; }
      settled = true;
      delete MASTER_PENDING[url];
      MASTER_META[url] = ok ? parseMasterPlaylist(text || '') : null;
      if (ok) { markQuality(); }
    }

    xhr = new XMLHttpRequest();
    xhr.open('GET', url, true);
    xhr.timeout = 8000;
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) { return; }
      if (xhr.status >= 200 && xhr.status < 300) { finish(true, xhr.responseText || ''); }
      else { finish(false, ''); }
    };
    xhr.ontimeout = function () { finish(false, ''); };
    xhr.onerror = function () { finish(false, ''); };
    try { xhr.send(); } catch (e) { note(e); finish(false, ''); }
  }

  function masterMetaFor(ch, quality) {
    var url = masterMetaUrl(ch);
    var item;
    if (!url || !MASTER_META[url]) { return null; }
    item = MASTER_META[url][String(parseInt(quality, 10))];
    return (item && typeof item === 'object') ? item : null;
  }

  /* Свод метаданных варианта: поля из конфига важнее живого hls.js,
     живой уровень важнее мастер-плейлиста. Каждое поле заполняется
     отдельно — известный кодек не теряется из-за неизвестного битрейта. */
  function qualityMeta(ch, quality) {
    var info = variantInfo(ch, quality);
    var pools = [];
    var item;
    var i;
    var live = null;
    var p = twPlayer();
    if (p) {
      try {
        if (hasFn(p, 'levels')) { live = p.levels(); }
        else if (hasFn(p, 'mediaInfo')) { live = p.mediaInfo(); }
      } catch (e) { note(e); live = null; }
    }
    pools.push(levelMetaFrom(live, quality));
    pools.push(masterMetaFor(ch, quality));
    for (i = 0; i < pools.length; i++) {
      item = pools[i];
      if (!item) { continue; }
      if (!info.codec && item.codec) { info.codec = codecName(item.codec); }
      if (!info.audio && item.audio) { info.audio = codecName(item.audio); }
      if (!info.vbr && item.vbr > 0) { info.vbr = item.vbr; }
      if (!info.abr && item.abr > 0) { info.abr = item.abr; }
    }
    return info;
  }

  /* Строка меню: «H.264 3,2 Мбит/с · AAC 192 кбит/с», неизвестное — «—». */
  function qualityMetaText(ch, quality) {
    var info = qualityMeta(ch, quality);
    return metaPart(info.codec, info.vbr) + ' · ' + metaPart(info.audio, info.abr);
  }

  /* Какой движок обязан играть это качество. HEVC и MP2 — только нативная
     трубка; 2160p на этом ТВ существует только как HEVC, поэтому MSE его
     тоже не получает. MSE остаётся только для H.264+AAC до 1080p. */
  function engineFor(ch, quality) {
    var info;
    var q;
    if (!ch || typeof ch !== 'object') { return 'native'; }
    info = variantInfo(ch, quality);
    if (info.codec === 'hevc' || info.audio === 'mp2') { return 'native'; }
    if (info.codec && info.codec !== 'h264') { return 'native'; }
    if (info.audio && info.audio !== 'aac') { return 'native'; }
    q = parseInt(quality, 10);
    if (isFinite(q) && q > 1080) { return 'native'; }
    if (typeof ch.engine === 'string' && ch.engine.toLowerCase() === 'mse') { return 'mse'; }
    return 'native';
  }

  /* 2160p предлагаем только там, где есть нативный HEVC-вариант. */
  function qualityAllowed(ch, q) {
    var value = parseInt(q, 10);
    if (!isFinite(value) || value <= 1080) { return true; }
    if (value !== 2160) { return false; }
    if (!ch) { return false; }
    return variantInfo(ch, value).codec === 'hevc' && engineFor(ch, value) === 'native';
  }

  /* Запрошенное зрителем качество с поправкой на канал: MSE-канал не
     поднимается выше 1080p, а 2160p остаётся только у нативного HEVC. */
  function effectiveQuality(ch) {
    var q = S.quality;
    if (!ch || !(q > 1080)) { return q; }
    return qualityAllowed(ch, q) ? q : 1080;
  }

  function markQuality() {
    var ch = currentChannel();
    var autoOnly = !!ch && !hasReadableQuality(ch);
    var current = effectiveQuality(ch);
    var pills = qsa('#quality-tray .q-pill');
    for (var i = 0; i < pills.length; i++) {
      var q = parseInt(pills[i].getAttribute('data-quality'), 10);
      /* У AUTO-канала ни одна пилюля не «текущая»: предпочтение 1080p —
         не качество его единственного потока. */
      toggleClass(pills[i], 'is-current', !autoOnly && q === current);
      /* Качество, которого у канала нет: резолвер увёл бы на другой поток.
         У текущего предпочтения «недоступно» не показываем — иначе на одной
         пилюле висят и is-current, и is-off. */
      var off = !!ch && !qualityOffered(ch, q);
      if (!autoOnly && q === current) { off = false; }
      toggleClass(pills[i], 'is-off', off);
      /* кодек и битрейт варианта: конфиг -> hls.js -> мастер-плейлист */
      var meta = qsa('.q-meta', pills[i])[0];
      if (meta) { meta.textContent = qualityMetaText(ch, q); }
    }
  }

  function qualityOffered(ch, q) {
    if (!qualityAllowed(ch, q)) { return false; }
    var res = resolveUrl(ch, q);
    return !!(res && res.url && !res.fellTo);
  }

  function setQuality(q) {
    var ch = currentChannel();
    var want = parseInt(q, 10);
    if (!isFinite(want)) { return; }
    /* 2160p — только нативный HEVC; у MSE-канала выше 1080p потолок.
       Прямой вызов в обход меню не должен увести MSE на HEVC-поток. */
    if (!qualityAllowed(ch, want)) { want = 1080; }
    if (want === S.quality) { return; }

    var before = ch ? resolveUrl(ch, S.quality) : null;
    var after = ch ? resolveUrl(ch, want) : null;
    /* 0 — поток без читаемого качества: не подменяем его запрошенным q,
       иначе бейдж и тост печатают «1080p» для AUTO-потока. */
    var actual = (after && typeof after.quality === 'number' && isFinite(after.quality))
      ? after.quality : want;

    S.quality = want;
    store.set('orbit.quality', want);
    markQuality();
    syncSettings();

    if (S.screen === 'player') {
      if (S.override) {
        /* Архив — фиксированный URL с качеством провайдера: не подменяем
           его прямым эфиром, иначе баннер и поток разъезжаются. */
        $('badge-quality').textContent = want + 'p';
        toast(tr('quality.archiveByProvider'));
        return;
      }
      /* Сначала сравниваем РЕЗОЛВНУТЫЕ адреса: если оба качества ведут на
         один поток, перезапускать его нельзя (чёрный кадр/спиннер). Бейдж
         показываем фактическое качество резолвера, а не запрошенное. */
      if (before && after && before.url === after.url) {
        updateHeader(ch, actual);
        toast(tr('quality.singleStream', { quality: qualityText(actual) }));
        return;
      }
      playCurrent(true);
      return;
    }
    $('badge-quality').textContent = want + 'p';
  }

  /* ------------------------------------------------------------
     8. плеер
     ------------------------------------------------------------ */

  /* Спиннер не должен мигать на каждом коротком подвисании: hls.js
     перезапускает пайплайн примерно через 500 мс после ошибки кадра,
     и waiting успевает показать значок, хотя картинка возвращается
     сама. Показ откладываем, а скрытие снимает и отложенный показ. */
  var SPINNER_DELAY_MS = 600;

  function setSpinner(visible) {
    if (!visible) { clearTimeout(S.timers.spinner); }
    toggleClass($('spinner'), 'is-on', !!visible);
  }

  function armSpinner() {
    clearTimeout(S.timers.spinner);
    S.timers.spinner = setTimeout(function () { setSpinner(true); }, SPINNER_DELAY_MS);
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
      showError(tr('error.noChannel'));
      return;
    }

    /* новый проход — чистый список испробованных адресов */
    S.tried = null;
    var r = resolverApi();
    var rid = r ? r.idFor(ch.id) : '';
    if (rid && hasFn(r, 'begin')) { r.begin(rid); }

    var res = resolveUrl(ch, effectiveQuality(ch));
    if (!res || !res.url) {
      stopMse();
      setSpinner(false);
      showError(tr('error.noStream'));
      updateBanner(ch, effectiveQuality(ch));
      return;
    }

    S.attempt = 0;
    /* Движок решает КОНКРЕТНЫЙ вариант, а не канал: HEVC/MP2/2160p
       обязаны идти нативным путём даже в записи с engine: 'mse'. */
    if (!S.override && engineFor(ch, res.quality) === 'mse') {
      /* hls.js кормит MediaSource сам; keepTime для live модуль
         игнорирует — новый MediaSource начинает новую шкалу времени. */
      playMse(res.url, keepTime ? currentTime() : 0);
    } else {
      loadUrl(res.url, keepTime ? currentTime() : 0);
    }
    /* res.quality может быть 0 (AUTO) — не подменяем его предпочтением. */
    updateBanner(ch, res.quality || effectiveQuality(ch));
    updateHeader(ch, res.quality);
  }

  function loadUrl(url, seekTo) {
    var v = videoEl();
    if (!v) { return; }

    /* резолверу и markPlaybackOk нужен точный адрес, отданный медиастеку */
    S.playUrl = url;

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

  /* Ошибки hls.js раскладываем по уже существующему UX:
     fatal сети/медиа — в очередь резервов и карточку «Сигнал потерян»;
     отсутствие движка/MSE — сразу карточка с настоящей причиной. */
  function mseHooks() {
    return {
      onFatal: function (info) {
        note('mse fatal: ' + ((info && (info.details || info.type)) || ''));
        if (info && (info.type === 'engine' || info.type === 'unsupported')) {
          showError(info.message || tr('error.mseEngine'));
          return;
        }
        onMediaFail();
      },
      onNonFatal: function (info) {
        note('mse: ' + ((info && (info.details || info.type)) || ''));
      },
      onRecover: function (info) {
        if (info && info.kind === 'network') { toast(tr('status.restoring')); }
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
    stopTwWatch();
    if (!MSE) { return; }
    try { MSE.destroy(); } catch (e) { note(e); }
    /* destroyed-инстанс больше не active(): панель timewarp обязана уйти
       вместе с MSE, иначе её кнопки останутся над нативным потоком. */
    syncTimewarp();
  }

  function playMse(url, seekTo) {
    var api = mseApi();
    if (!api) {
      showError(tr('error.moduleMissing', { module: 'js/mseplayer.js' }));
      return;
    }
    if (typeof api.supported === 'function' && !api.supported()) {
      showError(tr('error.mseUnavailable'));
      return;
    }
    var player = mseInstance();
    if (!player) {
      showError(tr('error.mseEngine'));
      return;
    }

    hideError();
    setSpinner(true);
    clearStallWatch();
    S.playUrl = url;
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
    startTwWatch();
  }

  /* ------------------------------------------------------------
     8b. timewarp живого MSE-эфира
     ------------------------------------------------------------
     Панель появляется только на паузе живого MSE-канала и только
     когда сам движок отдаёт canTimewarp(): перематывать можно лишь
     внутри реально буферизованного окна (~2 мин). Нативные каналы
     панель не получает — перемотку платформенного буфера не подделываем.

     Каждый метод контроллера проверяется отдельно: сборка со старым
     js/mseplayer.js (без timewarp) обязана работать как раньше. */

  var TW_STEP = 10;          /* секунд на кнопку −10 / +10 */
  var TW_TICK_MS = 500;      /* обновление полосы и отставания */
  var TW_LIVE_EDGE = 2;      /* отставание <= 2 c — считаем «в эфире» */

  function twPlayer() {
    if (!MSE || !hasFn(MSE, 'active') || !MSE.active()) { return null; }
    return MSE;
  }

  function twCapable() {
    var p = twPlayer();
    if (!p || !hasFn(p, 'canTimewarp')) { return false; }
    try { return !!p.canTimewarp(); } catch (e) { note(e); return false; }
  }

  function twNum(value) {
    var n = (typeof value === 'number') ? value : parseFloat(value);
    return isFinite(n) ? n : NaN;
  }

  /* Буфер контроллера в безопасном виде: недостающие поля выводим из
     границ, мусор и пустой buffered превращаем в null. */
  function twBuffer() {
    var p = twPlayer();
    if (!p || !hasFn(p, 'buffer')) { return null; }
    var raw = null;
    try { raw = p.buffer(); } catch (e) { note(e); return null; }
    if (!raw || typeof raw !== 'object') { return null; }
    var start = twNum(raw.start);
    var end = twNum(raw.end);
    var current = twNum(raw.current);
    if (!isFinite(start) || !isFinite(end) || end <= start) { return null; }
    if (!isFinite(current)) { current = start; }
    if (current < start) { current = start; }
    if (current > end) { current = end; }
    var span = twNum(raw.span);
    if (!isFinite(span) || span <= 0) { span = end - start; }
    var ahead = twNum(raw.ahead);
    if (!isFinite(ahead)) { ahead = Math.max(0, end - current); }
    return { start: start, end: end, current: current, ahead: ahead, span: span };
  }

  function twClock(seconds) {
    var total = Math.max(0, Math.round(seconds));
    var h = Math.floor(total / 3600);
    var m = Math.floor((total % 3600) / 60);
    var s = total % 60;
    if (h > 0) { return h + ':' + pad2(m) + ':' + pad2(s); }
    return m + ':' + pad2(s);
  }

  /* Панель живёт только на паузе живого MSE: на ходу она закрывала бы
     картинку, а нативные каналы не умеют перематывать платформенный буфер. */
  function twVisible() {
    return S.screen === 'player' && !S.errorMode && !!S.paused && twCapable();
  }

  function renderTimewarp() {
    var bar = $('tw-bar');
    if (!bar || bar.hidden) { return; }
    var fill = $('tw-fill');
    var knob = $('tw-knob');
    var read = $('tw-readout');
    var live = $('tw-live');
    var b = twBuffer();
    if (!b) {
      if (read) { read.textContent = 'LIVE'; }
      if (fill) { fill.style.width = '0%'; }
      if (knob) { knob.style.left = '0%'; }
      if (live) { removeClass(live, 'is-live'); }
      return;
    }
    var span = Math.max(b.span, 1);
    var pos = (b.current - b.start) / span;
    if (pos < 0) { pos = 0; }
    if (pos > 1) { pos = 1; }
    var pct = (Math.round(pos * 1000) / 10) + '%';
    if (fill) { fill.style.width = pct; }
    if (knob) { knob.style.left = pct; }
    var atLive = b.ahead <= TW_LIVE_EDGE;
    if (read) {
      read.textContent = atLive ? 'LIVE' : ('−' + twClock(b.ahead) + ' · ' + twClock(b.span));
    }
    if (live) { toggleClass(live, 'is-live', atLive); }
  }

  /* Видимость панели — единственное место, где она включается/гасится.
     Скрытие пересобирает зоны, иначе фокус остаётся на невидимых
     кнопках (навигация «умирает»). */
  function syncTimewarp() {
    var bar = $('tw-bar');
    if (!bar) { return; }
    var show = twVisible();
    var was = !bar.hidden;
    bar.hidden = !show;
    if (show) { renderTimewarp(); }
    if (show !== was) {
      rebuildZones();
      if (!show && S.zone === 'tw') { setFocus('player', S.idx.player); }
    }
  }

  function startTwWatch() {
    stopTwWatch();
    syncTimewarp();
    S.timers.tw = setInterval(syncTimewarp, TW_TICK_MS);
  }

  function stopTwWatch() {
    clearInterval(S.timers.tw);
    S.timers.tw = 0;
  }

  /* −10 / +10 c с зажимом в буфер. На краях честно говорим, где мы:
     «начало буфера» / «прямой эфир». */
  function timewarpSeek(delta) {
    var p = twPlayer();
    var b = twBuffer();
    if (!p || !b || !hasFn(p, 'seekTo')) { return; }
    var target = b.current + delta;
    var min = b.start;
    var max = b.end - 0.5;
    if (max < min) { max = min; }
    if (target < min) { target = min; }
    if (target > max) { target = max; }
    if (Math.abs(target - b.current) < 0.25) {
      toast(delta < 0 ? tr('toast.bufferStart') : tr('toast.live'));
      return;
    }
    var ok = false;
    try { ok = p.seekTo(target); } catch (e) { note(e); ok = false; }
    if (ok === false) { toast(tr('toast.timewarpUnavailable')); return; }
    syncTimewarp();
  }

  function timewarpGoLive() {
    var p = twPlayer();
    if (!p) { return; }
    var b = twBuffer();
    var ok = false;
    try {
      if (hasFn(p, 'goLive')) { ok = p.goLive(); }
      else if (hasFn(p, 'seekTo') && b) { ok = p.seekTo(b.end); }
    } catch (e) { note(e); ok = false; }
    if (ok === false) { toast(tr('toast.liveUnavailable')); return; }
    if (S.paused) {
      togglePlay();            /* resume() контроллера; панель скроется */
    } else {
      syncTimewarp();
    }
    toast(tr('toast.live'));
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
      showError(tr('error.archiveUnavailable'));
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
    if (!ch) { showError(tr('error.noChannel')); return; }

    /* Резолвер идёт первым, alt/mp4 — последней линией. Пока живых
       попыток не было (attempt === 0), очередь отдаёт следующий адрес
       синхронно; после её исчерпания работает старый список. */
    var r = resolverApi();
    var rid = (r && !S.attempt) ? r.idFor(ch.id) : '';
    if (r && rid && hasFn(r, 'next')) {
      var failedUrl = S.playUrl || url;
      if (failedUrl) {
        r.markPlaybackFailed(rid, failedUrl);
        markTried(failedUrl);
      }
      var token = S.channel;
      var guard = 0;
      /* next может вернуть адрес, уже отказавший в этом проходе (у него
         есть один повтор для «плохих» кандидатов) — такой пропускаем. */
      var stepNext = function () {
        guard++;
        if (guard > 8) { playLegacyFallback(ch); return; }
        r.next(rid, function (error, pick) {
          /* зритель мог переключить канал, пока очередь думала */
          if (S.channel !== token || S.override || S.errorMode) { return; }
          if (!error && pick && pick.url) {
            if (wasTried(pick.url)) { stepNext(); return; }
            markTried(pick.url);
            toast(tr('status.tryingBackup'));
            if (engineFor(ch, pick.quality) === 'mse') {
              playMse(pick.url, 0);
            } else {
              loadUrl(pick.url);
            }
            return;
          }
          playLegacyFallback(ch);
        });
      };
      stepNext();
      return;
    }
    playLegacyFallback(ch);
  }

  function markTried(url) {
    if (typeof url !== 'string' || !url.length) { return; }
    if (!S.tried) { S.tried = Object.create ? Object.create(null) : {}; }
    S.tried['#' + url] = true;
  }

  function wasTried(url) {
    return !!(S.tried && S.tried['#' + url]);
  }

  /* Старая очередь alt → mp4, но без повтора адресов, которые уже
     отдал резолвер: иначе mp4 пробовался бы дважды. */
  function playLegacyFallback(ch) {
    var next = null;
    var guard = 0;
    while (guard < 32) {
      guard++;
      S.attempt = (S.attempt || 0) + 1;
      next = fallbackFor(ch, S.attempt);
      if (!next) { break; }
      if (!wasTried(next.url)) { break; }
      next = null;
    }
    if (next && !wasTried(next.url)) {
      markTried(next.url);
      toast(next.label);
      loadUrl(next.url);
      return;
    }
    showError(tr('error.streamNotResponding'));
  }

  /* Очередь резервов: по одному все адреса alt в объявленном порядке,
     затем mp4-фолбэк, затем честная карточка «сигнал потерян». */
  function fallbackFor(ch, attempt) {
    var alts = (ch && ch.alt) ? ch.alt : [];
    if (attempt >= 1 && attempt <= alts.length) {
      return { url: alts[attempt - 1], label: tr('status.tryingBackup') };
    }
    if (attempt === alts.length + 1) {
      var mp4 = mp4Fallback(ch);
      if (mp4) { return { url: mp4, label: tr('status.tryingMp4') }; }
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
    /* Контроллер MSE (если живой) получает pause/resume сам: у него
       requestPlay с обработкой отказа и своей паузой. Нативный путь и
       старые сборки без методов идут напрямую в <video>. */
    var ctl = twPlayer();

    if (S.paused) {
      if (ctl && hasFn(ctl, 'resume')) {
        try { ctl.resume(); } catch (e) { note(e); try { v.play(); } catch (e1) { note(e1); } }
      } else {
        try { v.play(); } catch (e2) { note(e2); }
      }
      S.paused = false;
      /* возобновили загрузку до первого кадра — сторож снова нужен */
      if (!S.playing) { armWatchdog(); }
    } else {
      if (ctl && hasFn(ctl, 'pause')) {
        try { ctl.pause(); } catch (e3) { note(e3); try { v.pause(); } catch (e4) { note(e4); } }
      } else {
        try { v.pause(); } catch (e5) { note(e5); }
      }
      S.paused = true;
      clearTimeout(S.timers.watchdog);
      clearStallWatch();
      setSpinner(false);
    }
    markPlayButton();
    syncTimewarp();
    toast(tr(S.paused ? 'media.pause' : 'media.play'));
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
    btn.setAttribute('aria-label', tr(S.paused ? 'media.play' : 'media.pause'));
  }

  function updateHeader(ch, usedQuality) {
    var el = $('hdr-channel');
    if (el) { el.textContent = ch ? viewName(ch) : ''; }
    /* Бейдж показывает фактическое качество резолвера, если оно известно:
       при fellTo запрошенные 1080p на экране были бы ложью. 0 — поток без
       читаемого качества, его печатаем как AUTO. Без usedQuality (старт,
       архив) резолвим текущий канал сами. */
    var q = usedQuality;
    if (typeof q !== 'number' || !isFinite(q)) {
      var res = ch ? resolveUrl(ch, effectiveQuality(ch)) : null;
      q = res ? res.quality : effectiveQuality(ch);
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
    if (window.OrbitAnim) { window.OrbitAnim.animate($('banner'), 'bannerIn'); }
    clearTimeout(S.timers.banner);
    S.timers.banner = setTimeout(function () {
      removeClass($('banner'), 'is-on');
    }, 3800);
  }

  function updateBanner(ch, usedQuality) {
    if (!ch) { return; }
    var sub = tr('status.onAir');
    /* Заголовок без now — устаревшее название передачи (гэп в EPG или
       потерянное сопоставление в epglive); его нельзя печатать как «сейчас». */
    if (ch.epg && ch.epg.now && ch.epg.now.start && ch.epg.now.stop) {
      sub = clockText(ch.epg.now.start) + '–' + clockText(ch.epg.now.stop);
      if (ch.epg.title) { sub += ' · ' + ch.epg.title; }
    }
    if (usedQuality && usedQuality !== effectiveQuality(ch)) {
      sub += ' · ' + usedQuality + 'p';
    }
    bannerShow(ch.num, viewName(ch), sub);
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
    if (!v) { return tr('error.techNoVideo'); }
    var code = (v.error && v.error.code) || 0;
    var url = String(v.currentSrc || v.src || '');
    /* без user:pass@: Xtream/M3U-адреса несут креды, их нельзя печатать
       на телевизоре */
    var host = url.replace(/^[a-z]+:\/\//i, '').split('/')[0].replace(/^[^@/]*@/, '');
    /* У MSE в src лежит blob:, печатать его бессмысленно — честно
       показываем, что поток ведёт hls.js, а не нативный HLS. */
    var mseOn = !!(MSE && hasFn(MSE, 'active') && MSE.active());
    var parts = [];
    parts.push(code ? (MEDIA_ERR[code] || ('ERR ' + code)) : tr('error.techNoCode'));
    parts.push(mseOn ? 'MSE/hls.js' : (host || tr('error.techNoUrl')));
    parts.push('rs=' + v.readyState + ' ns=' + v.networkState);
    return parts.join(' · ');
  }

  function showError(reason) {
    /* Ошибка модальна: закрываем накладки, чтобы карточка не оказалась
       под гидом/поиском и стрелки не умирали в чужой зоне. */
    if (S.guideOpen) { closeGuide(); }
    if (S.searchOpen) { closeSearch(); }
    closeEditors();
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
    /* мини-плеер обязан умереть вместе с потоком: следующий канал
       не должен унаследовать половинную громкость и transform */
    if (window.OrbitPip) { window.OrbitPip.abort(); }
    $('err-reason').textContent = reason || tr('error.defaultReason');
    var tech = $('err-tech');
    if (tech) { tech.textContent = mediaDiag(); }
    addClass($('error-card'), 'is-on');
    S.errorMode = true;
    syncTimewarp();              /* ошибка прячет панель timewarp */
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
    /* явный повтор снимает мёртвые статусы, но сохраняет pin зрителя */
    var r = resolverApi();
    var ch = currentChannel();
    var rid = (r && ch) ? r.idFor(ch.id) : '';
    if (rid && hasFn(r, 'reset')) { r.reset(rid); }
    playCurrent(false);
  }

  function toast(msg) {
    var t = $('toast');
    if (!t) { return; }
    t.textContent = msg;
    addClass(t, 'is-on');
    if (window.OrbitAnim) { window.OrbitAnim.animate(t, 'toastIn'); }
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
      /* кадр пошёл: запоминаем рабочий адрес для очереди и «недавних» */
      var okCh = currentChannel();
      var okR = resolverApi();
      var okRid = (okR && okCh) ? okR.idFor(okCh.id) : '';
      if (okRid && S.playUrl && hasFn(okR, 'markPlaybackOk')) {
        okR.markPlaybackOk(okRid, S.playUrl);
      }
      var okF = foldersApi();
      if (okF && okCh && hasFn(okF, 'touch')) { okF.touch(okCh.id); }
      /* зритель поставил паузу, пока шёл первый кадр — не снимаем её */
      if (S.paused) {
        try { v.pause(); } catch (e2) { note(e2); }
        return;
      }
      armUiHide();
    });

    on(v, 'waiting', function () {
      showUi();
      if (!S.paused) { armSpinner(); armStallWatch(); }
    });
    on(v, 'stalled', function () {
      showUi();
      if (!S.paused) { armSpinner(); armStallWatch(); }
    });
    /* Время идёт — поток жив: сторож зависания не нужен, а спиннер,
       оставшийся от внутреннего перезапуска hls.js (событие playing
       после него не приходит), обязан исчезнуть. Это единственное
       место, где «буферизация» опровергается самим медиастеком. */
    on(v, 'timeupdate', function () {
      if (!S.paused) { clearStallWatch(); setSpinner(false); }
    });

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
      /* У MSE-канала ошибку самого видеоэлемента чинит js/mseplayer.js
         (VIDEO_RETRIES: полный перезапуск hls); карточку показывает
         только его onFatal. Иначе нативный обработчик опережает
         восстановление и рисует «поток не отвечает» поверх живого
         перезапущенного эфира. */
      var api = mseApi();
      var ch = currentChannel();
      if (api && typeof api.handles === 'function' && api.handles(ch)) {
        note('video.error у MSE-канала — восстановление на стороне hls.js');
        return;
      }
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
    if (!W.enabled) { return tr('network.off'); }
    if (!W.connected) { return tr('network.noInternet'); }
    return tr('network.connected', { level: W.level });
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
    toast(tr(S.muted ? 'sound.off' : 'sound.on'));
  }

  function renderMute() {
    var btn = $('btn-mute');
    if (!btn) { return; }
    setIcon(btn, S.muted ? 'mute' : 'volume');
    btn.setAttribute('aria-label', tr(S.muted ? 'sound.enable' : 'sound.disable'));
    btn.setAttribute('title', tr(S.muted ? 'sound.off' : 'sound.on'));
  }

  function setAnimations(on_) {
    S.animations = !!on_;
    store.set('orbit.anim', S.animations ? '1' : '0');
    toggleClass(document.documentElement, 'no-anim', !S.animations);
    /* js/anim.js держит собственный флаг: html.no-anim гасит CSS,
       enable() гасит и запланированные таймеры движений */
    if (window.OrbitAnim) { window.OrbitAnim.enable(S.animations); }
    syncSettings();
  }

  /* Защита OLED: сдвиг пикселей и авто-затемнение живут в js/oled.js;
     здесь только переключатель и его сохранение. */
  function setOled(on_) {
    S.oled = !!on_;
    store.set('orbit.oled', S.oled ? '1' : '0');
    if (window.OrbitOled) { window.OrbitOled.setEnabled(S.oled); }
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
      if (what === 'anim') { cell.textContent = S.animations ? tr('common.on') : tr('common.off'); }
      /* строка настроек показывает то, что реально играет: предпочтение
         2160 на MSE-канале прижимается к 1080 */
      if (what === 'quality') {
        cell.textContent = effectiveQuality(currentChannel()) + 'p';
      }
      if (what === 'oled') { cell.textContent = S.oled ? tr('common.on') : tr('common.off'); }
      if (what === 'lang') {
        cell.textContent = localeName();
      }
      if (what === 'accent') {
        var theme = themeApi();
        cell.textContent = (theme && hasFn(theme, 'get')) ? theme.get('accent') : '#C89BF0';
      }
      /* у канала/папки показываем только собственный override: «—» значит
         наследуется (каскад канал > папка > глобальный) */
      if (what === 'accent-ch') {
        var themeCh = themeApi();
        var chNow = currentChannel();
        var ownCh = '';
        var ovCh;
        if (themeCh && chNow && hasFn(themeCh, 'getScopeOverride')) {
          ovCh = themeCh.getScopeOverride('ch:' + chNow.id);
          ownCh = (ovCh && ovCh.accent) ? ovCh.accent : '';
        }
        cell.textContent = chNow ? (ownCh || '—') : '—';
      }
      if (what === 'accent-folder') {
        var themeF = themeApi();
        var catF = channelFolderId(currentChannel());
        var ownF = '';
        var ovF;
        if (themeF && catF && hasFn(themeF, 'getScopeOverride')) {
          ovF = themeF.getScopeOverride('folder:' + catF);
          ownF = (ovF && ovF.accent) ? ovF.accent : '';
        }
        cell.textContent = catF ? (ownF || '—') : '—';
      }
      if (what === 'blackout') {
        var black = window.OrbitBlackout;
        cell.textContent = (black && black.isEnabled()) ? tr('common.on') : tr('common.off');
      }
      if (what === 'blackout-edit') {
        var bedit = window.OrbitBlackout;
        cell.textContent = (bedit && bedit.isEditing()) ? tr('common.exit') : tr('common.enter');
      }
    }
  }

  function localeName() {
    var api = window.OrbitI18n;
    var list;
    var i;
    var code;
    if (!api) { return 'Русский'; }
    list = hasFn(api, 'available') ? api.available() : [];
    code = hasFn(api, 'locale') ? api.locale() : '';
    for (i = 0; i < list.length; i++) {
      if (list[i].code === code) { return list[i].nativeName || list[i].name || code; }
    }
    return code || 'Русский';
  }

  function cycleLocale() {
    var api = window.OrbitI18n;
    var list;
    var i;
    var at = 0;
    var next;
    if (!api || S.errorMode) { return; }
    list = hasFn(api, 'available') ? api.available() : [];
    if (!list.length) { return; }
    for (i = 0; i < list.length; i++) {
      if (list[i].code === api.locale()) { at = i; }
    }
    next = list[(at + 1) % list.length];
    api.setLocale(next.code);
    if (hasFn(api, 'apply')) { api.apply(document); }
    syncSettings();
    toast(tr('settings.languageChanged', { language: next.nativeName || next.code }));
  }

  /* ------------------------------------------------------------
     11. действия фокуса
     ------------------------------------------------------------ */

  /* OK внутри накладки настроек: строка определяется data-setting. */
  function settingsAct(el) {
    if (!el) { return; }
    var what = el.getAttribute('data-setting');
    if (what === 'anim') { setAnimations(!S.animations); return; }
    if (what === 'oled') { setOled(!S.oled); return; }
    if (what === 'lang') { cycleLocale(); return; }
    if (what === 'accent') { openThemeEditor('global'); return; }
    if (what === 'accent-ch') { openThemeEditor('ch'); return; }
    if (what === 'accent-folder') { openThemeEditor('folder'); return; }
    if (what === 'custom-add') { openCustomEditor(); return; }
    if (what === 'branding') { openBrandEditor(); return; }
    if (what === 'blackout') {
      if (!window.OrbitBlackout) {
        toast(tr('error.moduleMissing', { module: 'js/blackout.js' }));
        return;
      }
      window.OrbitBlackout.setEnabled(!window.OrbitBlackout.isEnabled());
      syncSettings();
      return;
    }
    if (what === 'blackout-edit') {
      var black = window.OrbitBlackout;
      if (!black) {
        toast(tr('error.moduleMissing', { module: 'js/blackout.js' }));
        return;
      }
      if (black.isEditing()) {
        black.setEditing(false);
        syncSettings();
        return;
      }
      if (!black.isEnabled()) {
        /* редактор существует только поверх включённых меток */
        black.setEnabled(true);
      }
      if (!black.setEditing(true)) {
        toast(tr('toast.selectChannelFirst'));
        syncSettings();
        return;
      }
      closeSettings();
      goPlayer();
      syncSettings();
      return;
    }
    if (what === 'quality') {
      /* провайдер задаёт качество (один поток без читаемого ключа):
         меню строить не из чего — честно говорим и оставляем настройки
         открытыми, иначе строка «Качество» выглядит как пустышка */
      var qch = currentChannel();
      if (qch && !hasReadableQuality(qch)) {
        toast(tr('quality.setByProvider'));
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

  function act() {
    /* Редакторы — модальные накладки уровня сцены: пока открыт любой,
       OK работает только в его зоне. */
    if (S.customEditorOpen) { customAct(); return; }
    if (S.brandEditorOpen) { brandAct(); return; }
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

    /* Настройки — накладка уровня сцены: она висит поверх ЛЮБОГО экрана,
       включая «Главную». Поэтому зона настроек проверяется до ветвления
       по экранам — иначе OK на «Главной» уходил в лендинг и параметр не
       выбирался. trayVisible — второй признак: S.zone может остаться
       'settings' после закрытия, и мёртвая зона не должна ловить OK. */
    if (S.zone === 'settings' && trayVisible('settings')) {
      settingsAct(Z.settings[S.idx.settings || 0]);
      return;
    }

    if (S.screen === 'home') {
      if (HOME) { HOME.activate(); }
      return;
    }

    var zone = S.zone;
    var idx = S.idx[zone] || 0;
    var list = Z[zone] || [];
    var el = list[idx];
    if (!el) { return; }

    if (zone === 'tw') {
      if (el.id === 'tw-back') { timewarpSeek(-TW_STEP); return; }
      if (el.id === 'tw-fwd') { timewarpSeek(TW_STEP); return; }
      if (el.id === 'tw-live') { timewarpGoLive(); return; }
      /* OK на полосе — пауза/плей, как на центральной кнопке */
      if (el.id === 'tw-seek') { togglePlay(); return; }
      return;
    }

    if (zone === 'player') {
      if (el.id === 'ctl-play') { togglePlay(); return; }
      if (el.id === 'ctl-list') { openPlaylist(); return; }
      openHome();                /* ctl-home — главный экран */
      return;
    }

    if (zone === 'header') {
      if (el.id === 'badge-quality') { openQuality(); return; }
      if (el.id === 'btn-mute') { toggleMute(); return; }
      if (el.id === 'panel-close') { quitFromHeader(); return; }
      return;
    }

    if (zone === 'quality') {
      var q = parseInt(el.getAttribute('data-quality'), 10);
      /* is-off — качество, которого у канала нет: резолвер увёл бы на
         другой поток, поэтому выбор не применяем */
      if (hasClass(el, 'is-off')) {
        toast(tr('quality.unavailable', { quality: q + 'p' }));
        return;
      }
      setQuality(q);
      closeQuality();
      setFocus('player', S.idx.player);
      return;
    }

    if (zone === 'channels') {
      /* Папка-категория: OK раскрывает её в панели, а не запускает канал.
         Отдельная ветка до data-ch: у тайла его нет, parseInt дал бы NaN. */
      var folderId = el.getAttribute('data-folder');
      if (folderId) { openFolder(folderId); return; }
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
  }

  function selectChannel(i) {
    if (isNaN(i) || i < 0 || i >= S.channels.length) { return; }
    var ch;
    var r;
    var rid;
    S.override = null;
    S.channel = i;
    store.set('orbit.channel', i);
    S.tried = null;
    ch = S.channels[i];
    /* новый проход очереди: begin снимает только отметки «уже выдан»,
       историю проб и last-good не трогает (RESOLVER.md §8.3) */
    r = resolverApi();
    rid = (r && ch) ? r.idFor(ch.id) : '';
    if (rid && hasFn(r, 'begin')) { r.begin(rid); }
    /* маски логотипов принадлежат конкретному каналу */
    if (ch && window.OrbitBlackout) { window.OrbitBlackout.setChannel(ch.id); }
    syncThemeScopes();
    var pos = channelDomIndex(i);
    S.idx.channels = pos < 0 ? 0 : pos;
    playCurrent(false);
    /* подтверждённая смена канала печатает линейку (не движение фокуса) */
    if (window.OrbitAnim) { window.OrbitAnim.animate($('channel-wipe'), 'channelWipe'); }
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
    var under;
    /* «Главная» держит собственное кольцо фокуса: зоны плеера на ней
       невидимы, поэтому кольцо возвращает перерисовка лендинга. */
    if (S.screen === 'home') {
      S.zone = 'home';
      refreshHome();
      return;
    }
    /* Смена языка под лотком настроек оставила ряд панели на старых
       подписях папок: пересобираем до возврата кольца. */
    if (S.screen === 'panel' && railFilter !== railViewKey()) {
      refreshRail();
    }
    under = zoneUnderOverlay();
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
    if (S.customEditorOpen) { navCustom(dir); return; }
    if (S.brandEditorOpen) { navBrand(dir); return; }
    /* Накладки обрабатываются раньше режима ошибки — так же, как в act()
       и goBack(); иначе стрелки в открытом гиде/поиске умирали. */
    if (S.guideOpen) {
      if (GUIDE) { GUIDE.move(dir); }
      return;
    }
    if (S.searchOpen) { navSearch(dir); return; }

    var zone = S.zone;
    var idx = S.idx[zone] || 0;

    /* Настройки — накладка поверх ЛЮБОГО экрана, включая «Главную»,
       поэтому обрабатываются до ветвления по экранам. */
    if (zone === 'settings' && trayVisible('settings')) {
      if (dir === 'up') { stepIndex('settings', -1); return; }
      if (dir === 'down') { stepIndex('settings', 1); return; }
      if (dir === 'left' || dir === 'right') {
        closeSettings();
        focusAfterOverlay();
        return;
      }
      return;
    }

    /* главный экран сам держит цепочку зон и зажимы на краях */
    if (S.screen === 'home') {
      if (HOME) { HOME.move(dir); }
      return;
    }

    /* В режиме ошибки стрелки не двигают фокус: OK повторяет поток,
       BACK перезагружает его (см. act/goBack). */
    if (S.errorMode) { return; }

    if (S.screen === 'player') {

      /* Панель timewarp: горизонтально по кнопкам, вверх — шапка,
         вниз — нижняя панель плеера. */
      if (zone === 'tw') {
        if (dir === 'left') { stepIndex('tw', -1); return; }
        if (dir === 'right') { stepIndex('tw', 1); return; }
        if (dir === 'up') { setFocus('header', 0); return; }
        if (dir === 'down') { setFocus('player', S.idx.player); return; }
        return;
      }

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
        if (dir === 'up') {
          /* На паузе UP ведёт в видимую панель timewarp (к полосе буфера),
             иначе — в шапку, как раньше. */
          if (Z.tw && Z.tw.length && setFocus('tw', 1)) { return; }
          setFocus('header', 0); return;
        }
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
    /* BACK закрывает редактор и ничего больше не трогает */
    if (S.customEditorOpen) { closeCustomEditor(); return; }
    if (S.brandEditorOpen) { closeBrandEditor(); return; }
    if (S.guideOpen) { closeGuide(); return; }
    if (S.searchOpen) { closeSearch(); return; }

    /* Накладка настроек закрывается первой: она висит и над «Главной»,
       где иначе BACK уходил в лендинг и не закрывал меню. */
    if (S.zone === 'settings' && trayVisible('settings')) {
      closeSettings();
      focusAfterOverlay();
      return;
    }

    /* BACK на главной отдаёт action exit (обработчик ведёт в плейлист) */
    if (S.screen === 'home') {
      if (HOME) { HOME.back(); }
      else { openPlaylist(); }
      return;
    }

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

    if (S.zone === 'tw') {
      setFocus('player', S.idx.player);
      return;
    }

    if (S.zone === 'quality') {
      closeQuality();
      setFocus('player', S.idx.player);
      return;
    }

    /* BACK внутри папки-категории возвращает на слой папок, а не в плеер:
       панель остаётся открытой, кольцо — на тайле только что закрытой
       папки (openPanel сам ставит позицию 0: у слоя папок нет data-ch) */
    if (S.screen === 'panel' &&
        String(S.folderFilter || '').slice(0, 4).toLowerCase() === 'cat:') {
      var exitedFolder = S.folderFilter;
      openFolder('all');
      focusFolderTile(exitedFolder);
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
    /* Один маршрут выхода: js/pipmode.js сам перебирает platform.exit →
       Luna close → window.close и снимает мини-плеер. */
    if (window.OrbitPip && hasFn(window.OrbitPip, 'quitApp')) {
      if (window.OrbitPip.quitApp() === 'none') {
        toast(tr('toast.exitHint'));
      }
      return;
    }
    try {
      window.close();
      return;
    } catch (e) {
      note(e);
    }
    if (window.webOS && typeof window.webOS.platformBack === 'function') {
      try { window.webOS.platformBack(); return; } catch (e2) { note(e2); }
    }
    toast(tr('toast.exitHint'));
  }

  /* Крестик панели закрывает приложение, а не возвращает в плеер. */
  function quitFromHeader() {
    if (!window.OrbitPip) { exitApp(); return; }
    if (window.OrbitPip.quitApp() === 'none') {
      toast(tr('toast.exitHint'));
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
      togglePlay: act_(function () { if (editorOpen()) { return; } togglePlay(); }),
      play: act_(function () { if (editorOpen()) { return; } playMedia(); }),
      pause: act_(function () { if (editorOpen()) { return; } pauseMedia(); }),
      channelUp: act_(function () { if (editorOpen()) { return; } channelStep(1); }),
      channelDown: act_(function () { if (editorOpen()) { return; } channelStep(-1); }),
      mute: act_(function () { if (editorOpen()) { return; } toggleMute(); }),
      red: act_(function () { if (editorOpen()) { return; } openSearch(); }),
      green: act_(function () {
        if (editorOpen()) { return; }
        if (S.guideOpen) { addGuideReminder(); }
        else { toggleFavoriteCurrent(); }
      }),
      blue: act_(function () { if (editorOpen()) { return; } openSettings(); }),
      info: act_(function () { if (editorOpen()) { return; } openGuide(); })
    });
  }

  /* ------------------------------------------------------------
     14. заставка
     ------------------------------------------------------------ */

  function finishSplash() {
    if (S.screen !== 'splash') { return; }
    clearTimeout(S.timers.splash);
    /* Главный экран (index.html TV-1a, js/landing.js) — точка входа после
       заставки. Прежний переход сразу в плеер обходил лендинг: он собирался,
       но на запуске не показывался никогда. Канал стартует выбором карточки
       или «Продолжить просмотр»; поток грузим только по выбору, чтобы
       заставка не соревновалась за сеть с эфиром. */
    openHome();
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
        name: e.name || tr('channel.fallbackName', { n: S.channels.length + 1 }),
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
      if (done) { done(tr('error.moduleMissing', { module: 'js/playlist.js' }), 0); }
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
    } else {
      refreshHome();
    }
    toast(on_
      ? tr('toast.favoriteAdded', { name: viewName(channel) })
      : tr('toast.favoriteRemoved', { name: viewName(channel) }));
  }

  function toggleFavoriteCurrent() {
    var ch = (S.screen === 'panel' && S.zone === 'channels') ? focusedChannel() : null;
    toggleFavorite(ch || currentChannel());
  }

  function toggleFavoritesFilter() {
    var fav = favoritesStore();
    if (!fav) {
      toast(tr('error.moduleMissing', { module: 'js/favorites.js' }));
      return;
    }
    S.favoritesOnly = !S.favoritesOnly;
    /* «Только избранное» — самостоятельный фильтр, а не папка:
       при включении и снятии возвращаемся к полному ростеру */
    S.folderFilter = 'all';
    syncFavoritesButton();
    syncThemeScopes();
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
    toast(S.favoritesOnly
      ? tr('toast.favoritesOnly', { n: fav.count() })
      : tr('toast.allChannels'));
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
      name.textContent = viewName(ch);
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
        empty.textContent = tr('search.prompt');
        addClass(empty, 'is-on');
      } else if (!results.length) {
        empty.textContent = tr('search.empty');
        addClass(empty, 'is-on');
      } else {
        removeClass(empty, 'is-on');
      }
    }
  }

  function openSearch() {
    if (S.errorMode) { return; }
    if (!searchApi()) {
      toast(tr('error.moduleMissing', { module: 'js/search.js' }));
      return;
    }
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
    if (!guide) {
      toast(tr('error.moduleMissing', { module: 'js/guide.js' }));
      return;
    }
    if (S.searchOpen) { closeSearch(); }
    closeSettings();
    closeQuality();
    S.guideReturn = (S.screen === 'panel') ? 'panel' : 'player';
    S.guideOpen = true;
    removeClass($('stage'), 'ui-off');
    var programmes = (S.epg && S.epg.programmes) ? S.epg.programmes : [];
    S.guideModel = guide.show(S.channels, programmes, Date.now());
    if (!programmes.length) {
      toast(S.epgUrl ? tr('toast.epgLoading') : tr('toast.epgMissing'));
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
      toast(tr('toast.startsAt', { time: clockText(p.start) }));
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
        toast(tr('toast.archiveUnavailable'));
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
        clockText(p.start) + '–' + clockText(p.stop) + ' · ' + (p.title || tr('status.archive')));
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
    if (!cell || !cell.programme) { toast(tr('toast.noProgramme')); return; }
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
      toast(tr('toast.programmePassed'));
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
    toast(tr('toast.reminderSet', { name: cell.programme.title || viewName(channel) }));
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
        message = tr('toast.reminderSoon', {
          title: due[0].programme.title || due[0].channelName,
          channel: due[0].channelName
        });
      } else {
        message = tr('toast.remindersSummary', {
          n: due.length,
          title: due[0].programme.title || due[0].channelName
        }) + ' ' + tr('toast.remindersMore', { n: due.length - 1 });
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
    refreshHome();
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
        toast(tr('toast.xtreamError'));
        return;
      }
      if (res.serverInfo && typeof res.serverInfo.offsetMinutes === 'number') {
        XT_CREDS.offsetMinutes = res.serverInfo.offsetMinutes;
      }
      var added = addPreparedChannels(res.channels || []);
      if (added) {
        toast(tr('toast.xtreamAdded', { n: added }));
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

  function onLocaleChanged() {
    var api = window.OrbitI18n;
    var tn;
    if (api && hasFn(api, 'apply')) { api.apply(document); }
    syncSettings();
    renderMute();
    markPlayButton();
    markQuality();
    updateHeader(currentChannel());
    refreshHome();
    /* Имена папок приходят из модели, а не из data-i18n: после смены языка
       ряд панели надо пересобрать. Под открытым лотком настроек фокус
       принадлежит настройкам — откладываем до закрытия (focusAfterOverlay). */
    if (S.screen === 'panel' && !(S.zone === 'settings' && trayVisible('settings'))) {
      refreshRail();
    } else if (S.screen === 'panel') {
      railFilter = '';
    }
    /* открытые редакторы: динамические подписи не живут в data-i18n,
       их надо переписать вручную и пересобрать зоны под новый текст */
    if (S.themeEditorOpen) {
      tn = $('theme-editor-note');
      if (tn) { tn.textContent = themeNoteText(); }
    }
    if (S.customEditorOpen) {
      showCustomError(S.customErrorKey);
      renderCustomList();
      rebuildZones();
      setFocus('custom', S.idx.custom || 0);
    }
    if (S.brandEditorOpen) {
      renderBrandIcons();
      rebuildZones();
      computeBrandGrid();
      setFocus('brand', S.idx.brand || 0);
    }
  }

  function boot() {
    /* Слушатель i18n должен существовать до followPlatform: его ответ
       приходит асинхронно и перерисовывает уже собранный экран. */
    if (window.OrbitI18n) {
      if (hasFn(window.OrbitI18n, 'onChange')) { window.OrbitI18n.onChange(onLocaleChanged); }
      if (hasFn(window.OrbitI18n, 'init')) { window.OrbitI18n.init(); }
    }
    S.quality = parseInt(store.get('orbit.quality', '1080'), 10);
    /* сохранённое значение может быть чем угодно (старая версия, чужой
       ключ): принимаем только три реальных качества */
    if (S.quality !== 480 && S.quality !== 720 && S.quality !== 1080 && S.quality !== 2160) {
      S.quality = 1080;
    }
    S.animations = store.get('orbit.anim', '1') !== '0';
    S.oled = store.get('orbit.oled', '1') !== '0';
    S.muted = store.get('orbit.muted', '0') === '1';
    S.channel = parseInt(store.get('orbit.channel', '0'), 10);
    if (isNaN(S.channel) || S.channel < 0) { S.channel = 0; }

    /* тема и папки — до первого рендера: карточки получают scope-классы,
       панель сразу строится по категориям */
    themeApi();
    foldersApi();
    brandingApi();

    initChannels();
    if (S.channel >= S.channels.length) { S.channel = 0; }

    renderRail();
    rebuildZones();
    buildHome();

    /* маски логотипов: модуль обычно смонтирован на DOMContentLoaded,
       но повторный mount безопасен (BLACKOUT.md §6.1) */
    if (window.OrbitBlackout) {
      if (hasFn(window.OrbitBlackout, 'isMounted') && !window.OrbitBlackout.isMounted()) {
        window.OrbitBlackout.mount();
      }
      var bch = currentChannel();
      if (bch) { window.OrbitBlackout.setChannel(bch.id); }
    }
    syncThemeScopes();

    if (window.OrbitI18n && hasFn(window.OrbitI18n, 'apply')) {
      window.OrbitI18n.apply(document);
    }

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
    if (window.OrbitOled) { window.OrbitOled.setEnabled(S.oled); }
    syncSettings();
    fitStage();
    on(window, 'resize', fitStage);

    bindVideo();
    bindKeys();
    bindCaptureKeys();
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
        if (err) { toast(tr('toast.playlistError', { error: err })); return; }
        if (n) { toast(tr('toast.playlistAdded', { n: n })); }
      });
    }
    bindPointer();

    /* Язык платформы — только если зритель ещё не выбирал свой:
       followPlatform сам подавляет запрос после ручного выбора. */
    if (window.OrbitI18n && hasFn(window.OrbitI18n, 'followPlatform')) {
      window.OrbitI18n.followPlatform(true);
    }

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
    playById: playById,
    openHome: openHome,
    openFolder: openFolder,
    setQuality: function (q) { setQuality(q); },
    setAnimations: function (v) { setAnimations(v); },
    setOled: function (v) { setOled(v); },
    toggleMute: toggleMute,
    openPanel: openPanel,
    goPlayer: goPlayer,
    openQuality: openQuality,
    closeQuality: closeQuality,
    openSettings: openSettings,
    openCustomEditor: openCustomEditor,
    openBrandEditor: openBrandEditor,
    closeEditors: closeEditors,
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
    folders: function () { return foldersApi(); },
    branding: function () { return brandingApi(); },
    theme: function () { return themeApi(); },
    landing: function () { return HOME; },
    customChannels: function () { return customChannelsApi(); },
    /* Резолвер: статус и pin для будущей панели потоков (RESOLVER.md §8.6).
       Индекс — позиция в S.channels, как у selectChannel. */
    resolver: function () { return resolverApi(); },
    resolverStatus: function (i) {
      var r = resolverApi();
      var ch = S.channels[i];
      return (r && ch) ? r.get(r.idFor(ch.id)) : null;
    },
    resolverStreams: function (i) {
      var r = resolverApi();
      var ch = S.channels[i];
      return (r && ch) ? r.listStreams(r.idFor(ch.id)) : [];
    },
    resolverPin: function (i, url) {
      var r = resolverApi();
      var ch = S.channels[i];
      return (r && ch) ? r.selectStream(r.idFor(ch.id), url) : false;
    },
    resolverUnpin: function (i) {
      var r = resolverApi();
      var ch = S.channels[i];
      return (r && ch) ? r.clearPin(r.idFor(ch.id)) : false;
    },
    resolverReset: function (i) {
      var r = resolverApi();
      var ch = S.channels[i];
      return (r && ch) ? r.reset(r.idFor(ch.id)) : false;
    },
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
    fallbackFor: fallbackFor,
    /* движок и метаданные качества — для меню и тестов */
    engineFor: engineFor,
    variantInfo: variantInfo,
    qualityAllowed: qualityAllowed,
    effectiveQuality: effectiveQuality,
    qualityMetaText: function (q) { return qualityMetaText(currentChannel(), q); },
    levelMetaFrom: levelMetaFrom,
    parseMasterPlaylist: parseMasterPlaylist,
    /* timewarp: состояние панели для тестов/E2E */
    timewarp: function () {
      return {
        capable: twCapable(),
        visible: twVisible(),
        buffer: twBuffer(),
        paused: !!S.paused
      };
    },
    timewarpSeek: timewarpSeek,
    timewarpGoLive: timewarpGoLive
  };

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    setTimeout(boot, 0);
  } else {
    on(document, 'DOMContentLoaded', boot);
  }

}());
