/*
 * js/landing.js — Orbit IPTV: главный экран (landing / home).
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, one global, no dependencies.
 *
 * Направление «НОЧНАЯ ПЕЧАТЬ»: это первая полоса эфирной газеты.
 * Номер канала — язык навигации: часы, номер последнего канала и номера
 * билетов набраны дисплейной гарнитурой крупнее всего остального.
 * Логотипов здесь нет намеренно — на главной работают цифры и иерархия,
 * а плашки каналов остаются на панели каналов.
 *
 * API (window.OrbitLanding):
 *
 *   mount(container, deps) -> instance | null
 *       container — пустой DOM-элемент (обычно #landing-root внутри
 *                   #screen-home). Без элемента возвращается null.
 *       deps — всё необязательное:
 *         channels         — массив каналов [{ id, num, name, group,
 *                            folderId?, epgId?, tvgId?, epg?, last? }]
 *                            либо объект с list()/channels/items.
 *         folders          — массив папок [{ id, name, count? }] либо
 *                            объект с list(). Пусто — плитки строятся по
 *                            group каналов (категории).
 *         favorites        — массив id (или объектов с id) либо хранилище
 *                            с list() (например OrbitFavorites).
 *         epg              — { channels, programmes } либо массив программ
 *                            [{ channel, start, stop, title }]. Готовый
 *                            channel.epg.now важнее общей модели.
 *         continueWatching — id/объект последнего канала.
 *         lastChannelId    — id последнего канала, если continueWatching нет.
 *         now              — число/Date/функция; часы и «сейчас».
 *         tickMs           — тик часов, по умолчанию 30000; 0 выключает.
 *         theme            — строка или { name, className }: только маркер
 *                            data-theme для рантайм-стилей темы. Сами цвета
 *                            рисует css/landing.css; тема-движок владеет
 *                            рантайм-стилем и накладывает свои правила на
 *                            [data-theme].
 *         motion           — { enter(root), focus(focus), action(action) }:
 *                            необязательные хуки анимационной линии. Время
 *                            и кривые принадлежат js/anim.js; падение хука
 *                            не ломает экран.
 *         actions          — карта обработчиков по типу действия:
 *                            play/folder/search/guide/settings/exit.
 *         onAction         — общий приёмник действия, если в actions нет
 *                            обработчика этого типа.
 *         onChange         — (focus) при смене фокуса; на mount не зовётся.
 *         setInterval / clearInterval — тестовые швы для часов.
 *
 *       Экземпляр:
 *         el            — корневой .landing
 *         key(event)    — true, если клавиша обработана. 37/38/39/40 — фокус,
 *                         13 — активация, 461/27/8 — выход. Остальные false.
 *         move(dir)     — 'left'|'right'|'up'|'down' -> focus|null
 *         activate()    — action|null (и отдаёт его в actions/onAction)
 *         back()        — action exit (и отдаёт его)
 *         focus()       — { zone, index, id } | null
 *         refresh(patch)— частичное обновление deps; фокус сохраняется по id
 *         setNow(ms)    — обновить часы и прогресс без перестройки
 *         destroy()     — снять таймер и убрать разметку
 *
 *   Зоны: quick (3 клавиши), hero (последний канал), favorites, folders,
 *   channels. Пустые зоны пропускаются стрелками вверх/вниз. Влево/вправо —
 *   внутри зоны с зажимом на краях. BACK отдаёт { type: 'exit' }.
 *   Действия — простые объекты; модуль не знает OrbitApp:
 *     { type:'play', zone, index, id, channel:{ id, num, name, group } }
 *     { type:'folder', zone, index, id, folder:{ id, name, count } }
 *     { type:'search'|'guide'|'settings' }
 *     { type:'exit' }
 *
 * Проверки: node tests/landing.test.js ./js/landing.js [путь-к-jsdom]
 * Саботаж:  node tests/landing.test.js ./js/landing.js --self-test
 */
(function (root) {
  'use strict';

  var KEY = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    BACK: 461,
    ESC: 27,
    BACKSPACE: 8
  };

  var ZONES = ['quick', 'hero', 'favorites', 'folders', 'channels'];

  /* Геометрия рядов обязана совпадать с css/landing.css:
     билет 176+16, папка 240+16, чип 236+16; окно ряда — 1792 px. */
  var VISIBLE = { favorites: 9, folders: 7, channels: 7 };
  var STEP = { favorites: 192, folders: 256, channels: 252 };

  var CHANNEL_LIMIT = 12;
  var DEFAULT_TICK_MS = 30000;

  var QUICK_ACTIONS = [
    { type: 'search', label: 'Поиск' },
    { type: 'guide', label: 'Гид' },
    { type: 'settings', label: 'Настройки' }
  ];

  /* Запасной русский словарь. Экран берёт строки из window.OrbitI18n
     (js/locales/*.js) по ключам landing.*; этот словарь отвечает, когда
     движка нет (юнит-тесты, аварийная сборка) или в языке ещё нет ключа.
     Плюральные записи — {one, few, many}, как в js/i18n.js для ru. */
  var FALLBACK_STRINGS = {
    'landing.title': 'ГЛАВНАЯ',
    'landing.aria': 'Главная',
    'landing.quick.search': 'Поиск',
    'landing.quick.guide': 'Гид',
    'landing.quick.settings': 'Настройки',
    'landing.hero.emptyTitle': 'Нет последнего канала',
    'landing.hero.emptySub': 'Выберите канал в списке — он появится здесь.',
    'landing.onAir': 'В эфире',
    'landing.liveNow': 'Прямой эфир',
    'landing.liveChannel': 'Живой канал',
    'landing.watch': 'Смотреть',
    'landing.channelFallback': 'Канал {num}',
    'landing.stat.channels': { one: 'канал', few: 'канала', many: 'каналов' },
    'landing.stat.folders': { one: 'папка', few: 'папки', many: 'папок' },
    'landing.stat.favorites': 'в избранном',
    'landing.row.favorites': 'Избранное',
    'landing.row.folders': 'Папки',
    'landing.row.channels': 'Сейчас в эфире',
    'landing.empty.favorites.title': 'НЕТ ИЗБРАННЫХ',
    'landing.empty.favorites.sub': 'Зелёная кнопка на канале добавит его сюда.',
    'landing.empty.folders.title': 'НЕТ ПАПОК',
    'landing.empty.folders.sub': 'Группы каналов появятся, когда загрузится плейлист.',
    'landing.empty.channels.title': 'НЕТ КАНАЛОВ',
    'landing.empty.channels.sub': 'Загрузите плейлист в настройках.',
    'landing.empty.generic.title': 'ПУСТО',
    'landing.hint.arrows': 'Стрелки — выбор',
    'landing.hint.ok': 'OK — открыть',
    'landing.hint.back': 'BACK — выход',
    'landing.date': '{weekday}, {day} {month}',
    'landing.weekday0': 'воскресенье',
    'landing.weekday1': 'понедельник',
    'landing.weekday2': 'вторник',
    'landing.weekday3': 'среда',
    'landing.weekday4': 'четверг',
    'landing.weekday5': 'пятница',
    'landing.weekday6': 'суббота',
    'landing.month0': 'января',
    'landing.month1': 'февраля',
    'landing.month2': 'марта',
    'landing.month3': 'апреля',
    'landing.month4': 'мая',
    'landing.month5': 'июня',
    'landing.month6': 'июля',
    'landing.month7': 'августа',
    'landing.month8': 'сентября',
    'landing.month9': 'октября',
    'landing.month10': 'ноября',
    'landing.month11': 'декабря'
  };

  /* ------------------------------------------------------------
     мелкие помощники (ES5)
     ------------------------------------------------------------ */

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function isFunction(value) {
    return typeof value === 'function';
  }

  function trimText(value) {
    var text, start, end, code;
    if (typeof value !== 'string') {
      return '';
    }
    text = value;
    start = 0;
    end = text.length;
    while (start < end) {
      code = text.charCodeAt(start);
      if (code > 32 && code !== 0xFEFF && code !== 0x00A0) {
        break;
      }
      start++;
    }
    while (end > start) {
      code = text.charCodeAt(end - 1);
      if (code > 32 && code !== 0xFEFF && code !== 0x00A0) {
        break;
      }
      end--;
    }
    return text.slice(start, end);
  }

  function toText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value);
  }

  function toNumber(value, fallback) {
    var result;
    if (typeof value === 'number') {
      result = value;
    } else if (value && typeof value.getTime === 'function') {
      result = value.getTime();
    } else if (typeof value === 'string' && trimText(value) !== '') {
      result = parseFloat(value);
    } else {
      return fallback;
    }
    if (typeof result === 'number' && isFinite(result)) {
      return result;
    }
    return fallback;
  }

  function toKey(value) {
    if (typeof value === 'string') {
      return trimText(value);
    }
    if (typeof value === 'number' && isFinite(value)) {
      return String(value);
    }
    return '';
  }

  function pad2(value) {
    if (value < 10) {
      return '0' + value;
    }
    return String(value);
  }

  function padNumber(value) {
    var num = Math.floor(toNumber(value, 0));
    if (num < 0) {
      num = 0;
    }
    return num < 10 ? '0' + num : String(num);
  }

  function clampIndex(value, min, max) {
    var num = toNumber(value, min);
    if (num < min) {
      return min;
    }
    if (num > max) {
      return max;
    }
    return Math.floor(num);
  }

  function indexOfValue(list, value) {
    var i;
    for (i = 0; i < list.length; i++) {
      if (list[i] === value) {
        return i;
      }
    }
    return -1;
  }

  function pushUnique(list, value) {
    if (!value || indexOfValue(list, value) >= 0) {
      return;
    }
    list.push(value);
  }

  function addClass(el, cls) {
    if (!el) {
      return;
    }
    if (el.classList) {
      el.classList.add(cls);
      return;
    }
    if ((' ' + el.className + ' ').indexOf(' ' + cls + ' ') < 0) {
      el.className = trimText(el.className + ' ' + cls);
    }
  }

  function removeClass(el, cls) {
    var parts, out, i;
    if (!el) {
      return;
    }
    if (el.classList) {
      el.classList.remove(cls);
      return;
    }
    parts = toText(el.className).split(/\s+/);
    out = [];
    for (i = 0; i < parts.length; i++) {
      if (parts[i] && parts[i] !== cls) {
        out.push(parts[i]);
      }
    }
    el.className = out.join(' ');
  }

  function emptyNode(el) {
    if (!el) {
      return;
    }
    while (el.firstChild) {
      el.removeChild(el.firstChild);
    }
  }

  function makeEl(doc, tag, cls) {
    var el = doc.createElement(tag);
    if (cls) {
      el.className = cls;
    }
    return el;
  }

  function textEl(doc, tag, cls, text) {
    var el = makeEl(doc, tag, cls);
    el.appendChild(doc.createTextNode(toText(text)));
    return el;
  }

  function eventCode(event) {
    if (!event || typeof event !== 'object') {
      return 0;
    }
    if (typeof event.keyCode === 'number') {
      return event.keyCode;
    }
    if (typeof event.which === 'number') {
      return event.which;
    }
    return 0;
  }

  /* 1 канал, 2 канала, 5 каналов, 11 каналов, 21 канал. */
  function plural(count, one, few, many) {
    var value = Math.abs(Math.floor(toNumber(count, 0)));
    var mod10 = value % 10;
    var mod100 = value % 100;
    if (mod10 === 1 && mod100 !== 11) {
      return one;
    }
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) {
      return few;
    }
    return many;
  }

  /* Строка из запасного словаря: {name} подставляется из params,
     числовой params — это {n}, как в OrbitI18n.t. */
  function fallbackText(key, params) {
    var entry = hasOwn(FALLBACK_STRINGS, key) ? FALLBACK_STRINGS[key] : '';
    var options = {};
    if (typeof params === 'number') {
      options = { n: params };
    } else if (params && typeof params === 'object') {
      options = params;
    }
    if (entry && typeof entry === 'object') {
      entry = plural(options.n, entry.one, entry.few, entry.many);
    }
    if (typeof entry !== 'string') {
      return key;
    }
    return entry.replace(/\{([a-zA-Z0-9_]+)\}/g, function (match, name) {
      return hasOwn(options, name) ? String(options[name]) : match;
    });
  }

  function formatClock(ms) {
    var date = new Date(ms);
    if (!isFinite(date.getTime())) {
      return '--:--';
    }
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  /* Порядок частей даты различается по языкам: шаблон landing.date
     собирает их (ru/en/kk — «weekday, day month», zh — «month day日»). */
  function formatDate(ms, tr) {
    var date = new Date(ms);
    if (!isFinite(date.getTime())) {
      return '';
    }
    return tr('landing.date', {
      weekday: tr('landing.weekday' + date.getDay()),
      day: date.getDate(),
      month: tr('landing.month' + date.getMonth())
    });
  }

  /* ------------------------------------------------------------
     нормализация входных данных: любая зависимость может быть
     мусором, отсутствовать или быть функцией — экран не падает
     ------------------------------------------------------------ */

  function toList(value, depth) {
    var level = toNumber(depth, 0);
    var produced;
    if (level > 3) {
      return [];
    }
    if (isArray(value)) {
      return value;
    }
    if (isFunction(value)) {
      try {
        produced = value();
      } catch (error) {
        return [];
      }
      return toList(produced, level + 1);
    }
    if (value && typeof value === 'object') {
      if (isArray(value.list)) {
        return value.list;
      }
      if (isFunction(value.list)) {
        return toList(value.list, level + 1);
      }
      if (isArray(value.channels)) {
        return value.channels;
      }
      if (isArray(value.items)) {
        return value.items;
      }
    }
    return [];
  }

  function normalizeChannel(raw, index, tr) {
    var src = raw;
    var num = toNumber(src.num, NaN);
    var id, name, group, folderId, epg, epgId, keys;
    if (isNaN(num) || num <= 0) {
      num = index + 1;
    }
    id = toKey(src.id);
    if (!id) {
      id = 'ch' + (index + 1);
    }
    name = trimText(src.name);
    if (!name) {
      name = tr('landing.channelFallback', { num: num });
    }
    group = trimText(src.group);
    folderId = toKey(src.folderId) || toKey(src.folder);
    epg = (src.epg && typeof src.epg === 'object') ? src.epg : null;
    epgId = trimText(src.epgId) || trimText(src.tvgId) ||
      trimText(epg && epg.channelId) || id;
    keys = [];
    pushUnique(keys, epgId);
    pushUnique(keys, trimText(src.tvgId));
    pushUnique(keys, trimText(epg && epg.channelId));
    pushUnique(keys, id);
    return {
      id: id,
      num: num,
      name: name,
      group: group,
      folderId: folderId,
      order: index,
      raw: src,
      epg: epg,
      epgKeys: keys,
      now: null,
      last: src.last === true || src.current === true
    };
  }

  function favoriteIds(value) {
    var list = toList(value);
    var ids = [];
    var i, item, id;
    for (i = 0; i < list.length; i++) {
      item = list[i];
      id = '';
      if (typeof item === 'string') {
        id = trimText(item);
      } else if (typeof item === 'number' && isFinite(item)) {
        id = String(item);
      } else if (item && typeof item === 'object') {
        id = toKey(item.id) || toKey(item.channelId);
      }
      if (id) {
        pushUnique(ids, id);
      }
    }
    return ids;
  }

  function countChannelsForFolder(channels, id, name) {
    var total = 0;
    var i, channel, group;
    for (i = 0; i < channels.length; i++) {
      channel = channels[i];
      group = channel.group;
      if (channel.folderId && (channel.folderId === id || channel.folderId === name)) {
        total++;
        continue;
      }
      if (group && (group === id || group === name)) {
        total++;
      }
    }
    return total;
  }

  function foldersFromGroups(channels) {
    var order = [];
    var counts = {};
    var out = [];
    var i, group, key;
    for (i = 0; i < channels.length; i++) {
      group = channels[i].group;
      if (!group) {
        continue;
      }
      key = '#' + group;
      if (!hasOwn(counts, key)) {
        order.push(group);
        counts[key] = 0;
      }
      counts[key]++;
    }
    for (i = 0; i < order.length; i++) {
      group = order[i];
      out.push({ id: group, name: group, count: counts['#' + group] });
    }
    return out;
  }

  function normalizeFolders(value, channels) {
    var list = toList(value);
    var out = [];
    var i, src, id, name, count;
    for (i = 0; i < list.length; i++) {
      src = list[i];
      if (!src || typeof src !== 'object') {
        continue;
      }
      name = trimText(src.name) || trimText(src.title);
      if (!name) {
        continue;
      }
      id = toKey(src.id) || name;
      count = toNumber(src.count, NaN);
      if (isNaN(count)) {
        count = countChannelsForFolder(channels, id, name);
      }
      if (count < 0) {
        count = 0;
      }
      out.push({ id: id, name: name, count: count });
    }
    if (!out.length) {
      out = foldersFromGroups(channels);
    }
    return out;
  }

  function topChannels(channels, limit) {
    var copy = channels.slice(0);
    copy.sort(function (left, right) {
      if (left.num !== right.num) {
        return left.num - right.num;
      }
      return left.order - right.order;
    });
    if (copy.length > limit) {
      copy.length = limit;
    }
    return copy;
  }

  function findChannel(channels, id) {
    var i;
    for (i = 0; i < channels.length; i++) {
      if (channels[i].id === id) {
        return channels[i];
      }
    }
    return null;
  }

  function resolveContinue(value, channels, lastId) {
    var wanted = '';
    var i;
    if (isFunction(value)) {
      try {
        value = value();
      } catch (error) {
        value = null;
      }
    }
    if (typeof value === 'string') {
      wanted = trimText(value);
    } else if (typeof value === 'number' && isFinite(value)) {
      wanted = String(value);
    } else if (value && typeof value === 'object') {
      wanted = toKey(value.channelId) || toKey(value.id) ||
        toKey(value.channel && value.channel.id);
    }
    if (!wanted) {
      wanted = toKey(lastId);
    }
    if (wanted) {
      return findChannel(channels, wanted);
    }
    for (i = 0; i < channels.length; i++) {
      if (channels[i].last) {
        return channels[i];
      }
    }
    return null;
  }

  function buildEpgIndex(epg) {
    var source = null;
    var programmes = [];
    var index = {};
    var i, p, key, start, stop, title;
    if (isFunction(epg)) {
      try {
        source = epg();
      } catch (error) {
        source = null;
      }
    } else {
      source = epg;
    }
    if (isArray(source)) {
      programmes = source;
    } else if (source && typeof source === 'object' && isArray(source.programmes)) {
      programmes = source.programmes;
    }
    for (i = 0; i < programmes.length; i++) {
      p = programmes[i];
      if (!p || typeof p !== 'object') {
        continue;
      }
      key = trimText(p.channel);
      start = toNumber(p.start, NaN);
      stop = toNumber(p.stop, NaN);
      title = trimText(p.title);
      if (!key || !title || isNaN(start) || isNaN(stop) || stop <= start) {
        continue;
      }
      if (!hasOwn(index, '#' + key)) {
        index['#' + key] = [];
      }
      index['#' + key].push({ title: title, start: start, stop: stop });
    }
    return index;
  }

  function programmeAt(list, now) {
    var best = null;
    var i, p;
    if (!list) {
      return null;
    }
    for (i = 0; i < list.length; i++) {
      p = list[i];
      if (p.start <= now && now < p.stop) {
        if (!best || p.start > best.start) {
          best = p;
        }
      }
    }
    return best;
  }

  function resolveNow(channel, epgIndex, now) {
    var epg = channel.epg;
    var candidate, title, i, key, list, found;
    if (epg) {
      candidate = epg.now;
      if (candidate && typeof candidate === 'object') {
        title = trimText(candidate.title);
        if (title) {
          return {
            title: title,
            start: toNumber(candidate.start, NaN),
            stop: toNumber(candidate.stop, NaN)
          };
        }
      }
      title = trimText(epg.title);
      if (title) {
        return { title: title, start: NaN, stop: NaN };
      }
    }
    for (i = 0; i < channel.epgKeys.length; i++) {
      key = channel.epgKeys[i];
      if (!key) {
        continue;
      }
      list = epgIndex['#' + key];
      if (!list) {
        continue;
      }
      found = programmeAt(list, now);
      if (found) {
        return found;
      }
    }
    return null;
  }

  function buildModel(deps, now, tr) {
    var source = deps || {};
    var rawChannels = toList(source.channels);
    var channels = [];
    var favorites = [];
    var i, ch, ids, epgIndex;
    for (i = 0; i < rawChannels.length; i++) {
      if (!rawChannels[i] || typeof rawChannels[i] !== 'object') {
        continue;
      }
      channels.push(normalizeChannel(rawChannels[i], channels.length, tr));
    }
    epgIndex = buildEpgIndex(source.epg);
    for (i = 0; i < channels.length; i++) {
      channels[i].now = resolveNow(channels[i], epgIndex, now);
    }
    ids = favoriteIds(source.favorites);
    for (i = 0; i < ids.length; i++) {
      ch = findChannel(channels, ids[i]);
      if (ch) {
        favorites.push(ch);
      }
    }
    return {
      now: now,
      channels: channels,
      favorites: favorites,
      folders: normalizeFolders(source.folders, channels),
      top: topChannels(channels, CHANNEL_LIMIT),
      hero: resolveContinue(source.continueWatching, channels, source.lastChannelId)
    };
  }

  /* ------------------------------------------------------------
     экземпляр экрана
     ------------------------------------------------------------ */

  function mount(containerNode, options) {
    if (!containerNode || typeof containerNode.appendChild !== 'function') {
      return null;
    }
    var doc = containerNode.ownerDocument;
    if (!doc || typeof doc.createElement !== 'function') {
      return null;
    }

    var deps = (options && typeof options === 'object') ? options : {};
    var rootEl = null;
    var model = null;
    var focus = null;
    var focusedEl = null;
    var zoneEls = { quick: [], hero: [], favorites: [], folders: [], channels: [] };
    var zoneRoots = {};
    var railEls = {};
    var railStart = { favorites: 0, folders: 0, channels: 0 };
    var clockEl = null;
    var dateEl = null;
    var progressEl = null;
    var progressFillEl = null;
    var timer = 0;
    var destroyed = false;
    var themeClasses = [];

    /* ---------- локаль ---------- */

    /* deps.t — тестовый шов; в приложении строка идёт из OrbitI18n,
       а ключ, которого в языке нет, падает в запасной русский словарь:
       экран никогда не печатает «landing.*» вместо текста. */
    function tr(key, params) {
      var value = '';
      if (isFunction(deps.t)) {
        value = deps.t(key, params);
      } else if (root.OrbitI18n && isFunction(root.OrbitI18n.t)) {
        value = root.OrbitI18n.t(key, params);
      }
      if (typeof value === 'string' && value && value !== key) {
        return value;
      }
      return fallbackText(key, params);
    }

    /* ---------- часы и «сейчас» ---------- */

    function nowMs() {
      var source = deps.now;
      var value;
      var time;
      if (isFunction(source)) {
        try {
          value = source();
        } catch (error) {
          value = null;
        }
      } else {
        value = source;
      }
      time = toNumber(value, NaN);
      if (isNaN(time)) {
        time = new Date().getTime();
      }
      return time;
    }

    function timerWindow() {
      return doc && doc.defaultView ? doc.defaultView : null;
    }

    function tick() {
      setNow(nowMs());
    }

    function startTimer() {
      var ms = toNumber(deps.tickMs, DEFAULT_TICK_MS);
      var win;
      stopTimer();
      if (!(ms > 0)) {
        return;
      }
      win = timerWindow();
      try {
        if (isFunction(deps.setInterval)) {
          timer = deps.setInterval(tick, ms);
        } else if (win && isFunction(win.setInterval)) {
          timer = win.setInterval(tick, ms);
        }
      } catch (error) {
        timer = 0;
      }
    }

    function stopTimer() {
      var win;
      if (!timer) {
        return;
      }
      win = timerWindow();
      try {
        if (isFunction(deps.clearInterval)) {
          deps.clearInterval(timer);
        } else if (win && isFunction(win.clearInterval)) {
          win.clearInterval(timer);
        }
      } catch (error) {
        /* таймер уже мог быть снят вместе с документом */
      }
      timer = 0;
    }

    function setNow(value) {
      var time;
      if (destroyed) {
        return;
      }
      time = toNumber(value, NaN);
      if (isNaN(time)) {
        time = nowMs();
      }
      if (model) {
        model.now = time;
      }
      if (clockEl) {
        clockEl.textContent = formatClock(time);
      }
      if (dateEl) {
        dateEl.textContent = formatDate(time, tr);
      }
      updateProgress(time);
    }

    /* ---------- тема и анимационные хуки ---------- */

    function themeName() {
      var source = deps.theme;
      if (source && typeof source === 'object') {
        return trimText(source.name) || toKey(source.id);
      }
      return trimText(source);
    }

    function clearThemeClasses() {
      var i;
      for (i = 0; i < themeClasses.length; i++) {
        removeClass(rootEl, themeClasses[i]);
      }
      themeClasses = [];
    }

    function addThemeClass(name) {
      if (!name) {
        return;
      }
      addClass(rootEl, name);
      themeClasses.push(name);
    }

    function applyTheme() {
      var name = themeName();
      var extra, parts, i, token;
      clearThemeClasses();
      if (name) {
        rootEl.setAttribute('data-theme', name);
        token = name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '');
        if (token) {
          addThemeClass('ld-theme-' + token);
        }
      } else {
        rootEl.removeAttribute('data-theme');
      }
      extra = (deps.theme && typeof deps.theme === 'object') ? deps.theme.className : '';
      if (typeof extra === 'string') {
        parts = extra.split(/\s+/);
        for (i = 0; i < parts.length; i++) {
          token = trimText(parts[i]);
          if (token && /^[A-Za-z0-9_-]+$/.test(token)) {
            addThemeClass(token);
          }
        }
      }
    }

    function motionHook(name, argument) {
      var motion = deps.motion;
      var handler;
      if (!motion || typeof motion !== 'object') {
        return;
      }
      handler = motion[name];
      if (!isFunction(handler)) {
        return;
      }
      try {
        handler(argument);
      } catch (error) {
        /* анимация не имеет права ломать пульт */
      }
    }

    /* ---------- фокус ---------- */

    function focusSnapshot() {
      var list, el;
      if (!focus) {
        return null;
      }
      list = zoneEls[focus.zone] || [];
      el = list[focus.index];
      return {
        zone: focus.zone,
        index: focus.index,
        id: el ? toText(el.getAttribute('data-id')) : ''
      };
    }

    function samePoint(left, right) {
      return !!left && !!right && left.zone === right.zone &&
        left.index === right.index && left.id === right.id;
    }

    function emitChange(payload) {
      if (!isFunction(deps.onChange)) {
        return;
      }
      try {
        deps.onChange(payload);
      } catch (error) {
        /* колбэк интеграции не ломает пульт */
      }
    }

    function markZone(zone) {
      var name;
      for (name in zoneRoots) {
        if (!hasOwn(zoneRoots, name)) {
          continue;
        }
        if (name === zone) {
          addClass(zoneRoots[name], 'is-active');
        } else {
          removeClass(zoneRoots[name], 'is-active');
        }
      }
    }

    function updateRail(zone, pos) {
      var rail = railEls[zone];
      var visible = VISIBLE[zone] || 1;
      var step = STEP[zone] || 0;
      var total = (zoneEls[zone] || []).length;
      var start = railStart[zone] || 0;
      var maxStart = total - visible;
      if (!rail) {
        return;
      }
      if (pos < start) {
        start = pos;
      } else if (pos > start + visible - 1) {
        start = pos - visible + 1;
      }
      if (maxStart < 0) {
        maxStart = 0;
      }
      if (start > maxStart) {
        start = maxStart;
      }
      if (start < 0) {
        start = 0;
      }
      railStart[zone] = start;
      rail.style.transform = 'translate3d(' + (-start * step) + 'px, 0, 0)';
    }

    function applyFocus(zone, index, silent) {
      var list = zoneEls[zone] || [];
      var pos, next, previous, snapshot, changed;
      if (!list.length) {
        return false;
      }
      pos = clampIndex(index, 0, list.length - 1);
      next = list[pos];
      previous = focusSnapshot();
      snapshot = {
        zone: zone,
        index: pos,
        id: toText(next.getAttribute('data-id'))
      };
      if (focusedEl) {
        removeClass(focusedEl, 'is-focused');
      }
      addClass(next, 'is-focused');
      focusedEl = next;
      focus = { zone: zone, index: pos };
      markZone(zone);
      if (railEls[zone]) {
        updateRail(zone, pos);
      }
      changed = !samePoint(previous, snapshot);
      if (changed && !silent) {
        emitChange(snapshot);
        motionHook('focus', snapshot);
      }
      return true;
    }

    function pickInitial() {
      var order = ['hero', 'channels', 'favorites', 'folders', 'quick'];
      var i;
      for (i = 0; i < order.length; i++) {
        if (zoneEls[order[i]].length) {
          return { zone: order[i], index: 0 };
        }
      }
      return null;
    }

    function nextZone(zone, direction) {
      var start = indexOfValue(ZONES, zone);
      var i;
      if (start < 0) {
        return '';
      }
      for (i = start + direction; i >= 0 && i < ZONES.length; i += direction) {
        if (zoneEls[ZONES[i]].length) {
          return ZONES[i];
        }
      }
      return '';
    }

    function move(dir) {
      var zone, list, pos, next, target, targetList;
      if (destroyed || !focus) {
        return null;
      }
      zone = focus.zone;
      list = zoneEls[zone] || [];
      pos = focus.index;
      if (dir === 'left' || dir === 'right') {
        next = clampIndex(pos + (dir === 'right' ? 1 : -1), 0, list.length - 1);
        if (next !== pos) {
          applyFocus(zone, next, false);
        }
        return focusSnapshot();
      }
      if (dir === 'up' || dir === 'down') {
        target = nextZone(zone, dir === 'up' ? -1 : 1);
        if (!target) {
          return focusSnapshot();
        }
        targetList = zoneEls[target];
        next = clampIndex(pos, 0, targetList.length - 1);
        applyFocus(target, next, false);
        return focusSnapshot();
      }
      return focusSnapshot();
    }

    function playAction(channel, zone, index) {
      return {
        type: 'play',
        zone: zone,
        index: index,
        id: channel.id,
        channel: {
          id: channel.id,
          num: channel.num,
          name: channel.name,
          group: channel.group
        }
      };
    }

    function actionFor(zone, index) {
      var quick, folder, channel;
      if (zone === 'quick') {
        quick = QUICK_ACTIONS[index];
        return quick ? { type: quick.type } : null;
      }
      if (zone === 'hero') {
        return model.hero ? playAction(model.hero, 'hero', 0) : null;
      }
      if (zone === 'favorites') {
        channel = model.favorites[index];
        return channel ? playAction(channel, 'favorites', index) : null;
      }
      if (zone === 'folders') {
        folder = model.folders[index];
        if (!folder) {
          return null;
        }
        return {
          type: 'folder',
          zone: 'folders',
          index: index,
          id: folder.id,
          folder: { id: folder.id, name: folder.name, count: folder.count }
        };
      }
      if (zone === 'channels') {
        channel = model.top[index];
        return channel ? playAction(channel, 'channels', index) : null;
      }
      return null;
    }

    function dispatch(action) {
      var actions = deps.actions;
      var handler = null;
      var handled = false;
      if (actions && typeof actions === 'object') {
        handler = actions[action.type];
        if (isFunction(handler)) {
          handled = true;
          try {
            handler(action);
          } catch (error) {
            /* обработчик интеграции не ломает пульт */
          }
        }
      }
      if (!handled && isFunction(deps.onAction)) {
        try {
          deps.onAction(action);
        } catch (error) {
          /* общий приёмник тоже не имеет права уронить экран */
        }
      }
      motionHook('action', action);
    }

    function activate() {
      var action;
      if (destroyed || !focus) {
        return null;
      }
      action = actionFor(focus.zone, focus.index);
      if (!action) {
        return null;
      }
      dispatch(action);
      return action;
    }

    function back() {
      var action;
      if (destroyed) {
        return null;
      }
      action = { type: 'exit' };
      dispatch(action);
      return action;
    }

    function key(event) {
      var code;
      if (destroyed) {
        return false;
      }
      code = eventCode(event);
      if (!code) {
        return false;
      }
      if (code === KEY.LEFT) {
        move('left');
        return true;
      }
      if (code === KEY.RIGHT) {
        move('right');
        return true;
      }
      if (code === KEY.UP) {
        move('up');
        return true;
      }
      if (code === KEY.DOWN) {
        move('down');
        return true;
      }
      if (code === KEY.ENTER) {
        activate();
        return true;
      }
      if (code === KEY.BACK || code === KEY.ESC || code === KEY.BACKSPACE) {
        back();
        return true;
      }
      return false;
    }

    /* ---------- разметка ---------- */

    function buildMast() {
      var mast = makeEl(doc, 'div', 'ld-mast');
      var quick = makeEl(doc, 'div', 'ld-quick');
      var i, keyEl;
      clockEl = textEl(doc, 'div', 'ld-clock', formatClock(model.now));
      dateEl = textEl(doc, 'div', 'ld-date', formatDate(model.now, tr));
      mast.appendChild(clockEl);
      mast.appendChild(dateEl);
      mast.appendChild(makeEl(doc, 'div', 'ld-mast-vrule'));
      mast.appendChild(textEl(doc, 'div', 'ld-title', tr('landing.title')));
      zoneRoots.quick = quick;
      for (i = 0; i < QUICK_ACTIONS.length; i++) {
        keyEl = makeEl(doc, 'div', 'ld-key');
        keyEl.setAttribute('data-zone', 'quick');
        keyEl.setAttribute('data-index', String(i));
        keyEl.setAttribute('data-id', QUICK_ACTIONS[i].type);
        keyEl.appendChild(textEl(doc, 'span', 'ld-key-label',
          tr('landing.quick.' + QUICK_ACTIONS[i].type)));
        quick.appendChild(keyEl);
        zoneEls.quick.push(keyEl);
      }
      mast.appendChild(quick);
      return mast;
    }

    function progressPct(value) {
      var programme = (model && model.hero) ? model.hero.now : null;
      var start, stop, pct;
      if (!programme) {
        return -1;
      }
      start = toNumber(programme.start, NaN);
      stop = toNumber(programme.stop, NaN);
      if (isNaN(start) || isNaN(stop) || stop <= start) {
        return -1;
      }
      pct = ((value - start) * 100) / (stop - start);
      if (pct < 0) {
        pct = 0;
      }
      if (pct > 100) {
        pct = 100;
      }
      return Math.round(pct);
    }

    function updateProgress(value) {
      var pct;
      if (!progressEl) {
        return;
      }
      pct = progressPct(value);
      if (pct < 0) {
        addClass(progressEl, 'is-off');
        return;
      }
      removeClass(progressEl, 'is-off');
      if (progressFillEl) {
        progressFillEl.style.width = pct + '%';
      }
    }

    function buildHero() {
      var band = makeEl(doc, 'div', 'ld-hero');
      var card = makeEl(doc, 'div', 'ld-hero-card');
      var channel = model.hero;
      var stub, body, live, timeText;
      if (channel) {
        card.setAttribute('data-zone', 'hero');
        card.setAttribute('data-index', '0');
        card.setAttribute('data-id', channel.id);
        stub = makeEl(doc, 'span', 'ld-hero-stub');
        stub.appendChild(textEl(doc, 'span', 'ld-hero-num', padNumber(channel.num)));
        card.appendChild(stub);
        body = makeEl(doc, 'span', 'ld-hero-body');
        body.appendChild(textEl(doc, 'span', 'ld-hero-name', channel.name));
        live = makeEl(doc, 'span', 'ld-hero-live');
        live.appendChild(makeEl(doc, 'span', 'ld-live-dot'));
        live.appendChild(doc.createTextNode(tr('landing.onAir')));
        card.appendChild(live);
        body.appendChild(textEl(doc, 'span', 'ld-hero-now',
          channel.now ? channel.now.title : tr('landing.liveNow')));
        if (channel.now && isFinite(channel.now.start) && isFinite(channel.now.stop)) {
          timeText = formatClock(channel.now.start) + '–' + formatClock(channel.now.stop);
        } else if (channel.group) {
          timeText = channel.group;
        } else {
          timeText = tr('landing.liveChannel');
        }
        body.appendChild(textEl(doc, 'span', 'ld-hero-time', timeText));
        body.appendChild(textEl(doc, 'span', 'ld-hero-stamp', tr('landing.watch')));
        card.appendChild(body);
        progressEl = makeEl(doc, 'span', 'ld-progress');
        progressFillEl = makeEl(doc, 'span', 'ld-progress-fill');
        progressEl.appendChild(progressFillEl);
        card.appendChild(progressEl);
        zoneEls.hero.push(card);
      } else {
        card.className = 'ld-hero-card is-empty';
        card.appendChild(textEl(doc, 'span', 'ld-hero-empty-title',
          tr('landing.hero.emptyTitle')));
        card.appendChild(textEl(doc, 'span', 'ld-hero-empty-sub',
          tr('landing.hero.emptySub')));
      }
      band.appendChild(card);
      band.appendChild(buildStats());
      updateProgress(model.now);
      return band;
    }

    function buildStats() {
      var box = makeEl(doc, 'div', 'ld-stats');
      var rows = [
        {
          num: model.channels.length,
          label: tr('landing.stat.channels', model.channels.length)
        },
        {
          num: model.folders.length,
          label: tr('landing.stat.folders', model.folders.length)
        },
        { num: model.favorites.length, label: tr('landing.stat.favorites') }
      ];
      var i, row;
      for (i = 0; i < rows.length; i++) {
        row = makeEl(doc, 'div', 'ld-stat');
        row.appendChild(textEl(doc, 'span', 'ld-stat-num', String(rows[i].num)));
        row.appendChild(textEl(doc, 'span', 'ld-stat-label', rows[i].label));
        box.appendChild(row);
      }
      return box;
    }

    function buildTicket(channel, index) {
      var el = makeEl(doc, 'div', 'ld-ticket');
      el.setAttribute('data-zone', 'favorites');
      el.setAttribute('data-index', String(index));
      el.setAttribute('data-id', channel.id);
      el.appendChild(textEl(doc, 'span', 'ld-ticket-num', padNumber(channel.num)));
      el.appendChild(textEl(doc, 'span', 'ld-ticket-name', channel.name));
      return el;
    }

    function buildFolder(folder, index) {
      var el = makeEl(doc, 'div', 'ld-folder');
      el.setAttribute('data-zone', 'folders');
      el.setAttribute('data-index', String(index));
      el.setAttribute('data-id', folder.id);
      el.appendChild(textEl(doc, 'span', 'ld-folder-count', String(folder.count)));
      el.appendChild(textEl(doc, 'span', 'ld-folder-name', folder.name));
      return el;
    }

    function buildChip(channel, index) {
      var el = makeEl(doc, 'div', 'ld-chip');
      var nowText;
      el.setAttribute('data-zone', 'channels');
      el.setAttribute('data-index', String(index));
      el.setAttribute('data-id', channel.id);
      el.appendChild(textEl(doc, 'span', 'ld-chip-num', padNumber(channel.num)));
      el.appendChild(textEl(doc, 'span', 'ld-chip-name', channel.name));
      nowText = channel.now ? channel.now.title
        : (channel.group || tr('landing.liveNow'));
      el.appendChild(textEl(doc, 'span', 'ld-chip-now', nowText));
      return el;
    }

    function buildEmpty(zone) {
      var known = zone === 'favorites' || zone === 'folders' ||
        zone === 'channels';
      var base = 'landing.empty.' + (known ? zone : 'generic');
      var subKey = base + '.sub';
      var sub = tr(subKey);
      var box = makeEl(doc, 'div', 'ld-empty');
      box.appendChild(textEl(doc, 'span', 'ld-empty-title', tr(base + '.title')));
      /* ключа подписи может не быть — тогда строки-заглушки не будет */
      if (sub && sub !== subKey) {
        box.appendChild(textEl(doc, 'span', 'ld-empty-sub', sub));
      }
      return box;
    }

    function buildRow(zone, label, items, kind) {
      var row = makeEl(doc, 'div', 'ld-row ld-row-' + zone);
      var head = makeEl(doc, 'div', 'ld-row-head');
      var viewport = makeEl(doc, 'div', 'ld-viewport');
      var rail, i, itemEl;
      row.setAttribute('data-row', zone);
      zoneRoots[zone] = row;
      head.appendChild(textEl(doc, 'span', 'ld-row-label', label));
      head.appendChild(makeEl(doc, 'span', 'ld-row-rule'));
      row.appendChild(head);
      if (!items.length) {
        viewport.appendChild(buildEmpty(zone));
        row.appendChild(viewport);
        return row;
      }
      rail = makeEl(doc, 'div', 'ld-rail');
      for (i = 0; i < items.length; i++) {
        if (kind === 'ticket') {
          itemEl = buildTicket(items[i], i);
        } else if (kind === 'folder') {
          itemEl = buildFolder(items[i], i);
        } else {
          itemEl = buildChip(items[i], i);
        }
        rail.appendChild(itemEl);
        zoneEls[zone].push(itemEl);
      }
      viewport.appendChild(rail);
      row.appendChild(viewport);
      railEls[zone] = rail;
      return row;
    }

    function buildFooter() {
      var foot = makeEl(doc, 'div', 'ld-foot');
      var hint = makeEl(doc, 'span', 'ld-hint');
      hint.appendChild(textEl(doc, 'span', 'ld-hint-item', tr('landing.hint.arrows')));
      hint.appendChild(textEl(doc, 'span', 'ld-hint-item', tr('landing.hint.ok')));
      hint.appendChild(textEl(doc, 'span', 'ld-hint-item', tr('landing.hint.back')));
      foot.appendChild(hint);
      foot.appendChild(textEl(doc, 'span', 'ld-foot-brand', 'POTATO IPTV'));
      return foot;
    }

    function appendRules() {
      rootEl.appendChild(makeEl(doc, 'div', 'ld-rule ld-rule-mast'));
      rootEl.appendChild(makeEl(doc, 'div', 'ld-rule ld-rule-foot'));
    }

    function render() {
      var initial;
      emptyNode(rootEl);
      applyTheme();
      model = buildModel(deps, nowMs(), tr);
      zoneEls = { quick: [], hero: [], favorites: [], folders: [], channels: [] };
      zoneRoots = {};
      railEls = {};
      railStart = { favorites: 0, folders: 0, channels: 0 };
      clockEl = null;
      dateEl = null;
      progressEl = null;
      progressFillEl = null;
      focus = null;
      focusedEl = null;
      rootEl.appendChild(buildMast());
      rootEl.appendChild(buildHero());
      rootEl.appendChild(buildRow('favorites', tr('landing.row.favorites'),
        model.favorites, 'ticket'));
      rootEl.appendChild(buildRow('folders', tr('landing.row.folders'),
        model.folders, 'folder'));
      rootEl.appendChild(buildRow('channels', tr('landing.row.channels'),
        model.top, 'chip'));
      rootEl.appendChild(buildFooter());
      appendRules();
      initial = pickInitial();
      if (initial) {
        applyFocus(initial.zone, initial.index, true);
      }
    }

    function indexOfId(list, id) {
      var i;
      if (!id) {
        return -1;
      }
      for (i = 0; i < list.length; i++) {
        if (toText(list[i].getAttribute('data-id')) === id) {
          return i;
        }
      }
      return -1;
    }

    function restoreFocus(previous) {
      var list, pos, current;
      if (!previous) {
        return;
      }
      list = zoneEls[previous.zone] || [];
      if (list.length) {
        pos = indexOfId(list, previous.id);
        if (pos < 0) {
          pos = clampIndex(previous.index, 0, list.length - 1);
        }
        applyFocus(previous.zone, pos, true);
        current = focusSnapshot();
        if (current && !samePoint(current, previous)) {
          emitChange(current);
        }
        return;
      }
      current = focusSnapshot();
      if (current && !samePoint(current, previous)) {
        emitChange(current);
      }
    }

    function refresh(patch) {
      var previous, name;
      if (destroyed) {
        return null;
      }
      if (patch && typeof patch === 'object') {
        for (name in patch) {
          if (hasOwn(patch, name)) {
            deps[name] = patch[name];
          }
        }
      }
      previous = focusSnapshot();
      render();
      restoreFocus(previous);
      startTimer();
      return focusSnapshot();
    }

    function destroy() {
      if (destroyed) {
        return;
      }
      destroyed = true;
      stopTimer();
      if (rootEl && rootEl.parentNode) {
        rootEl.parentNode.removeChild(rootEl);
      }
      focus = null;
      focusedEl = null;
      model = null;
      zoneEls = {};
      zoneRoots = {};
      railEls = {};
      clockEl = null;
      dateEl = null;
      progressEl = null;
      progressFillEl = null;
    }

    /* ---------- запуск ---------- */

    rootEl = makeEl(doc, 'div', 'landing');
    rootEl.setAttribute('role', 'main');
    rootEl.setAttribute('aria-label', tr('landing.aria'));
    rootEl.setAttribute('data-screen', 'landing');
    containerNode.appendChild(rootEl);
    render();
    startTimer();
    motionHook('enter', rootEl);

    return {
      el: rootEl,
      key: key,
      move: move,
      activate: activate,
      back: back,
      focus: focusSnapshot,
      refresh: refresh,
      setNow: setNow,
      destroy: destroy
    };
  }

  root.OrbitLanding = {
    mount: mount
  };
}(typeof window !== 'undefined' ? window : this));
