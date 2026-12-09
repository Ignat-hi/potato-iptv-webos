/*
 * js/folders.js — Orbit IPTV: folders, categories and sort algorithms.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * The module is a pure model: it owns no DOM and no CSS. It turns the roster
 * (window.ORBIT_CHANNELS by default) into a folder/category/sort view for the
 * landing page and the channel panel. Integration contract: docs/design/FOLDERS.md.
 *
 * API (window.OrbitFolders):
 *
 *   create(storage, options) -> instance
 *       storage  — { getItem(key), setItem(key, value) }; null or a broken
 *                  storage keeps the state in memory only.
 *       options  — {
 *                    key: 'orbit.folders.v1',
 *                    favoritesKey: 'orbit.favorites.v1',
 *                    favorites: <existing OrbitFavorites instance>,
 *                    channels: <array or function() -> array>,
 *                    recentLimit: 50
 *                  }
 *       Pass the application's cached OrbitFavorites instance as
 *       options.favorites. Without it the module creates its own instance on
 *       the same storage key — same storage, but two caches; see FOLDERS.md.
 *
 *   defineSort(name, factory) -> boolean
 *       Module-level registry. A factory receives one context object and
 *       returns a comparator (a, b) -> number. Sort factories registered here
 *       are visible to every instance and survive a reload of the sort
 *       preference. Instances also have their own defineSort().
 *
 *   assignCategory(channel) -> string
 *       One of categories: news, sport, movies, series, music, kids, docs,
 *       regional, other. Deterministic, uses channel.category, channel.group,
 *       channel.region/country and name/id keywords; never mutates the channel.
 *
 *   categories -> ['news', 'sport', ...] (copy; mutating it changes nothing)
 *   categoryLabel(id) -> Russian UI label.
 *   getSortNames() -> built-in + globally registered sort names.
 *   version, defaultKey, favoritesKey — schema and storage-key constants.
 *
 * Instance:
 *   getFolders()                    custom folders, order ascending, copies
 *   getFolder(id)                   custom or smart folder copy, null if none
 *   getSmartFolders()               [all, favorites, recent]
 *   getSmartFolder(name)            { id, name, smart, order, members }
 *   createFolder(name)              -> folder copy or null
 *   renameFolder(id, name)          -> boolean
 *   deleteFolder(id)                -> boolean
 *   moveFolder(id, delta)           -> boolean; moveFolderUp/Down wrappers
 *   getMembers(folderId)            -> array of channel ids (copy)
 *   hasMember(folderId, channelId)  -> boolean
 *   addMember(folderId, channelId)  -> boolean
 *   removeMember(folderId, channelId) -> boolean
 *   moveMember(folderId, channelId, delta) -> boolean; Up/Down wrappers
 *   touch(channelId)                -> boolean (alias markWatched);
 *                                      moves the id to the front of Recent
 *   getRecent()                     -> array (copy)
 *   clearRecent()                   -> number removed
 *   getSort()                       -> current persisted sort name
 *   setSort(name)                   -> boolean
 *   getSortNames()                  -> instance + global sort names
 *   defineSort(name, factory)       -> boolean (instance-local override)
 *   sortedChannels({folder, sort, query}) -> array
 *   groupedChannels({folder, sort, query}) -> [{key, title, channels}]
 *   categoryFolders()               -> [{id, key, name, count}] (live counts)
 *   setChannels(array|function)     -> boolean
 *
 * Folder model: { id, name, order, members: [channelId] }. Ids are generated
 * as f1, f2, ... and stay stable; names are trimmed to 80 characters. Smart
 * folder ids (all, favorites, recent) are reserved. Membership is deduplicated
 * everywhere: add, load and sort never produce a duplicate id.
 *
 * Smart folders:
 *   all        every roster channel id, in roster order;
 *   favorites  OrbitFavorites.list() — the very same storage key, no fork;
 *   recent     last watched, newest first, maintained by touch().
 *   addMember()/removeMember() delegate for favorites and recent; all is
 *   read-only.
 *
 * Categories (fixed order; the order is also the default category sort and
 * the grouping order):
 *   news, sport, movies, series, music, kids, docs, regional, other.
 * assignCategory() precedence:
 *   1. channel.category, when it names one of the taxonomy buckets
 *      (English ids or Russian synonyms);
 *   2. channel.group keywords ("Новости" -> news, "Федеральные" -> news,
 *      "Документальные" -> docs, ...);
 *   3. channel.region (any non-empty value) or channel.country with a
 *      regional marker -> regional;
 *   4. name/id keywords (kids, sport, music, docs, movies, series, regional,
 *      news — in that precedence order);
 *   5. channel.country keywords;
 *   6. other.
 * Name/group matching lowercases, folds ё to е, strips punctuation and
 * matches stems ("новост", "спорт", "кино", "documentary", ...). Two-letter
 * Latin words (dw, rt, cnn, ...) match only as whole words.
 *
 * Category folders: the id form is cat:<key>, where <key> is one of the
 * categories. The whole id is matched case-insensitively and the key is
 * normalized to its canonical spelling ("CAT:News" -> "cat:news"). A known
 * key yields a spec { id: 'cat:<key>', smart: false, category: <key>,
 * members: [...] } whose members are computed live from assignCategory();
 * an unknown key or a malformed id ("cat:", "cat:nope") yields no spec, so
 * sortedChannels()/groupedChannels() return [] exactly like an unknown folder
 * id. Category folders are read-only: getMembers()/addMember() do not accept
 * them, and categoryFolders() lists the non-empty buckets as tiles.
 *
 * Sorts:
 *   number    channel.num, else roster index + 1; then name, then id;
 *   name      localeCompare (ru, base sensitivity) with a deterministic
 *             lower-case fallback, then number, then id;
 *   category  taxonomy rank, then number, then id;
 *   manual    folder membership order, then number, then id;
 *   recent    Recent order (newest first), then number, then id.
 * Sort is a stable merge sort: equal keys keep their input order. The source
 * array is copied first and is never mutated; the returned array is a new one.
 * Unknown sort names fall back to number. A factory that throws or returns a
 * non-function falls back to number, so one bad plugin cannot break the panel.
 *
 * Persistence: {"v":1,"seq":3,"folders":[...],"recent":[...],"sort":"number"}.
 * Parse is migration-safe: broken JSON, a foreign/missing schema version,
 * wrong shapes, duplicate folder ids, reserved ids and junk members reset or
 * are dropped without throwing. Limits: 50 folders, 500 members per folder,
 * 50 recent ids, 80 characters per name. Storage errors never throw.
 *
 * Checks: node tests/folders.test.js ./js/folders.js
 * Sabotage: node tests/folders.test.js ./js/folders.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.folders.v1';
  var FAVORITES_KEY = 'orbit.favorites.v1';
  var DEFAULT_RECENT_LIMIT = 50;
  var MAX_FOLDERS = 50;
  var MAX_MEMBERS = 500;
  var MAX_NAME = 80;
  var UNKNOWN_ORDER = 1000000000;
  var DEFAULT_SORT = 'number';

  var CATEGORIES = [
    'news', 'sport', 'movies', 'series', 'music',
    'kids', 'docs', 'regional', 'other'
  ];
  var CATEGORY_LABELS = {
    news: 'Новости',
    sport: 'Спорт',
    movies: 'Кино',
    series: 'Сериалы',
    music: 'Музыка',
    kids: 'Детям',
    docs: 'Документальные',
    regional: 'Региональные',
    other: 'Другое'
  };
  var CATEGORY_RANK = Object.create(null);
  var CATEGORY_PREFIX = 'cat:';

  var SMART_IDS = Object.create(null);
  var SMART_LABELS = {
    all: 'Все каналы',
    favorites: 'Избранное',
    recent: 'Недавние'
  };
  var SMART_ORDER = { all: -3, favorites: -2, recent: -1 };
  var SMART_LIST = ['all', 'favorites', 'recent'];

  SMART_IDS.all = true;
  SMART_IDS.favorites = true;
  SMART_IDS.recent = true;

  /* ---------------------------------------------------------------
     Small ES5 helpers
     --------------------------------------------------------------- */

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !isArray(value);
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function toId(value) {
    if (typeof value !== 'string') {
      return '';
    }
    return value.trim();
  }

  function toName(value) {
    if (typeof value !== 'string') {
      return '';
    }
    return value.trim().slice(0, MAX_NAME);
  }

  function indexOfId(list, id) {
    var index;
    for (index = 0; index < list.length; index++) {
      if (list[index] === id) {
        return index;
      }
    }
    return -1;
  }

  function readRaw(storage, key) {
    if (!storage || typeof storage.getItem !== 'function') {
      return null;
    }
    try {
      var raw = storage.getItem(key);
      return typeof raw === 'string' ? raw : null;
    } catch (error) {
      return null;
    }
  }

  function writeRaw(storage, key, text) {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    try {
      storage.setItem(key, text);
      return true;
    } catch (error) {
      return false;
    }
  }

  /* ---------------------------------------------------------------
     Category taxonomy
     --------------------------------------------------------------- */

  var CATEGORY_SYNONYMS = Object.create(null);
  CATEGORY_SYNONYMS.news = 'news';
  CATEGORY_SYNONYMS['новости'] = 'news';
  CATEGORY_SYNONYMS['новость'] = 'news';
  CATEGORY_SYNONYMS['новостной'] = 'news';
  CATEGORY_SYNONYMS['федеральные'] = 'news';
  CATEGORY_SYNONYMS['федеральный'] = 'news';
  CATEGORY_SYNONYMS.sport = 'sport';
  CATEGORY_SYNONYMS['спорт'] = 'sport';
  CATEGORY_SYNONYMS['спортивный'] = 'sport';
  CATEGORY_SYNONYMS['спортивные'] = 'sport';
  CATEGORY_SYNONYMS.movies = 'movies';
  CATEGORY_SYNONYMS.movie = 'movies';
  CATEGORY_SYNONYMS['кино'] = 'movies';
  CATEGORY_SYNONYMS['фильмы'] = 'movies';
  CATEGORY_SYNONYMS['фильм'] = 'movies';
  CATEGORY_SYNONYMS.series = 'series';
  CATEGORY_SYNONYMS['сериалы'] = 'series';
  CATEGORY_SYNONYMS['сериал'] = 'series';
  CATEGORY_SYNONYMS.music = 'music';
  CATEGORY_SYNONYMS['музыка'] = 'music';
  CATEGORY_SYNONYMS['музыкальный'] = 'music';
  CATEGORY_SYNONYMS.kids = 'kids';
  CATEGORY_SYNONYMS['детям'] = 'kids';
  CATEGORY_SYNONYMS['детские'] = 'kids';
  CATEGORY_SYNONYMS['детский'] = 'kids';
  CATEGORY_SYNONYMS['мультфильмы'] = 'kids';
  CATEGORY_SYNONYMS.docs = 'docs';
  CATEGORY_SYNONYMS.doc = 'docs';
  CATEGORY_SYNONYMS.documentary = 'docs';
  CATEGORY_SYNONYMS['документальные'] = 'docs';
  CATEGORY_SYNONYMS['документальный'] = 'docs';
  CATEGORY_SYNONYMS['познавательные'] = 'docs';
  CATEGORY_SYNONYMS.regional = 'regional';
  CATEGORY_SYNONYMS['региональные'] = 'regional';
  CATEGORY_SYNONYMS['региональный'] = 'regional';
  CATEGORY_SYNONYMS['местные'] = 'regional';
  CATEGORY_SYNONYMS.other = 'other';
  CATEGORY_SYNONYMS['другое'] = 'other';
  CATEGORY_SYNONYMS['прочее'] = 'other';
  CATEGORY_SYNONYMS['разное'] = 'other';

  /* Order matters: a name that mentions both "documentary" and "news"
     lands in docs, and "RT Documentary" is not stolen by the rt token. */
  var CATEGORY_KEYWORDS = [
    {
      id: 'kids',
      words: ['kids', 'kid', 'child', 'children', 'cartoon', 'детск', 'мульт',
        'nick', 'disney', 'boomerang', 'карусель']
    },
    {
      id: 'sport',
      words: ['sport', 'спорт', 'футбол', 'хоккей', 'match tv', 'matchtv',
        'red bull', 'redbull', 'nba', 'nfl', 'ufc', 'boxing', 'матч']
    },
    {
      id: 'music',
      words: ['music', 'музык', 'mtv', 'vh1', 'europa plus', 'радио']
    },
    {
      id: 'docs',
      words: ['documentary', 'документ', 'discovery', 'national geographic',
        'nat geo', 'natgeo', 'animal planet', 'history', 'nature', 'природа',
        'wildlife', 'животн', 'познават', 'наука']
    },
    {
      id: 'movies',
      words: ['movie', 'movies', 'cinema', 'кино', 'фильм', 'film', 'hbo',
        'star cinema', 'starz']
    },
    {
      id: 'series',
      words: ['series', 'сериал', 'soap']
    },
    {
      id: 'regional',
      words: ['regional', 'регион', 'област', 'краев', 'городск', 'местн',
        'local']
    },
    {
      id: 'news',
      words: ['news', 'новост', 'вести', 'euronews', 'al jazeera', 'france 24',
        'france24', 'bloomberg', 'cnbc', 'nhk', 'cgtn', 'cnn', 'bbc', 'nbc',
        'sky news', '24', 'dw', 'rt']
    }
  ];

  (function () {
    var index;
    for (index = 0; index < CATEGORIES.length; index++) {
      CATEGORY_RANK[CATEGORIES[index]] = index;
    }
  }());

  function normalizeText(value) {
    var text = typeof value === 'string' ? value.toLowerCase() : '';
    return text.replace(/ё/g, 'е');
  }

  /* Lowercase, fold ё, replace punctuation/underscores with spaces. */
  function normalizeSearch(value) {
    var text = normalizeText(value);
    text = text.replace(/[^0-9a-zа-я]+/g, ' ');
    return text.replace(/^ +| +$/g, '').replace(/ {2,}/g, ' ');
  }

  /* Whole-word match for 1-3 character tokens, substring match for longer
     stems. "rt" matches "RT DE" but not "start"; "новост" matches "Новости". */
  function keywordHit(text, keyword) {
    if (!text || !keyword) {
      return false;
    }
    if (keyword.length <= 3) {
      return (' ' + text + ' ').indexOf(' ' + keyword + ' ') >= 0;
    }
    return text.indexOf(keyword) >= 0;
  }

  function categoryFromText(text) {
    var entry;
    var words;
    var index;
    if (!text) {
      return '';
    }
    for (index = 0; index < CATEGORY_KEYWORDS.length; index++) {
      entry = CATEGORY_KEYWORDS[index];
      words = entry.words;
      for (var wordIndex = 0; wordIndex < words.length; wordIndex++) {
        if (keywordHit(text, words[wordIndex])) {
          return entry.id;
        }
      }
    }
    return '';
  }

  function normalizeCategoryId(value) {
    var text = normalizeSearch(value);
    if (text && hasOwn(CATEGORY_SYNONYMS, text)) {
      return CATEGORY_SYNONYMS[text];
    }
    return '';
  }

  function assignCategory(channel) {
    var explicit;
    var text;
    var result;
    if (!channel || typeof channel !== 'object') {
      return 'other';
    }
    explicit = normalizeCategoryId(channel.category);
    if (explicit) {
      return explicit;
    }
    text = normalizeSearch(channel.group);
    if (text) {
      if (keywordHit(text, 'федеральн')) {
        return 'news';
      }
      result = categoryFromText(text);
      if (result) {
        return result;
      }
    }
    if (typeof channel.region === 'string' && channel.region.trim()) {
      return 'regional';
    }
    text = normalizeSearch(channel.country);
    if (text && keywordHit(text, 'регион')) {
      return 'regional';
    }
    text = normalizeSearch((typeof channel.name === 'string' ? channel.name : '') +
      ' ' + (typeof channel.id === 'string' ? channel.id : ''));
    result = categoryFromText(text);
    if (result) {
      return result;
    }
    result = categoryFromText(normalizeSearch(channel.country));
    if (result) {
      return result;
    }
    return 'other';
  }

  function categoryLabel(id) {
    return hasOwn(CATEGORY_LABELS, id) ? CATEGORY_LABELS[id] : CATEGORY_LABELS.other;
  }

  /* "cat:News" / "CAT:news" -> "news"; anything else -> ''. */
  function categoryKeyFromId(lower) {
    var key;
    if (lower.slice(0, CATEGORY_PREFIX.length) !== CATEGORY_PREFIX) {
      return '';
    }
    key = lower.slice(CATEGORY_PREFIX.length);
    return hasOwn(CATEGORY_LABELS, key) ? key : '';
  }

  /* ---------------------------------------------------------------
     Stable merge sort. Sorts the array it is given (always a private copy)
     and keeps equal elements in input order.
     --------------------------------------------------------------- */

  function stableSort(list, compare) {
    var length = list.length;
    var buffer;
    var width;
    var start;
    var middle;
    var end;
    var left;
    var right;
    var out;
    var index;
    if (length < 2) {
      return list;
    }
    buffer = new Array(length);
    for (width = 1; width < length; width = width * 2) {
      for (start = 0; start < length; start = start + width * 2) {
        middle = Math.min(start + width, length);
        end = Math.min(start + width * 2, length);
        left = start;
        right = middle;
        out = start;
        while (left < middle && right < end) {
          if (compare(list[left], list[right]) <= 0) {
            buffer[out] = list[left];
            left++;
          } else {
            buffer[out] = list[right];
            right++;
          }
          out++;
        }
        while (left < middle) {
          buffer[out] = list[left];
          left++;
          out++;
        }
        while (right < end) {
          buffer[out] = list[right];
          right++;
          out++;
        }
      }
      for (index = 0; index < length; index++) {
        list[index] = buffer[index];
      }
    }
    return list;
  }

  function safeCompare(compare) {
    return function (a, b) {
      var result;
      try {
        result = compare(a, b);
      } catch (error) {
        return 0;
      }
      if (typeof result !== 'number' || result !== result) {
        return 0;
      }
      if (result < 0) {
        return -1;
      }
      if (result > 0) {
        return 1;
      }
      return 0;
    };
  }

  /* ---------------------------------------------------------------
     Channel helpers
     --------------------------------------------------------------- */

  function channelIdOf(channel) {
    return channel ? toId(channel.id) : '';
  }

  function channelName(channel) {
    if (channel && typeof channel.name === 'string' && channel.name.trim()) {
      return channel.name.trim();
    }
    return channelIdOf(channel);
  }

  function channelNumber(context, channel) {
    var id = channelIdOf(channel);
    if (id && hasOwn(context.numbers, id)) {
      return context.numbers[id];
    }
    return UNKNOWN_ORDER;
  }

  function memberOrder(context, channel) {
    var id = channelIdOf(channel);
    if (id && hasOwn(context.memberIndex, id)) {
      return context.memberIndex[id];
    }
    return UNKNOWN_ORDER;
  }

  function recentOrder(context, channel) {
    var id = channelIdOf(channel);
    if (id && hasOwn(context.recentIndex, id)) {
      return context.recentIndex[id];
    }
    return UNKNOWN_ORDER;
  }

  function categoryRankFor(context, channel) {
    var id = channelIdOf(channel);
    var category;
    if (id && hasOwn(context.categoryById, id)) {
      category = context.categoryById[id];
    } else {
      category = assignCategory(channel);
    }
    return hasOwn(CATEGORY_RANK, category) ? CATEGORY_RANK[category] : CATEGORY_RANK.other;
  }

  function compareText(left, right) {
    var a = typeof left === 'string' ? left : '';
    var b = typeof right === 'string' ? right : '';
    var result;
    if (a === b) {
      return 0;
    }
    if (typeof a.localeCompare === 'function') {
      try {
        result = a.localeCompare(b, 'ru', { sensitivity: 'base' });
      } catch (error) {
        try {
          result = a.localeCompare(b);
        } catch (secondError) {
          result = 0;
        }
      }
      if (typeof result === 'number' && result === result && result !== 0) {
        return result < 0 ? -1 : 1;
      }
    }
    a = a.toLowerCase();
    b = b.toLowerCase();
    if (a < b) {
      return -1;
    }
    if (a > b) {
      return 1;
    }
    return 0;
  }

  function tieBreak(context, a, b) {
    var an = channelNumber(context, a);
    var bn = channelNumber(context, b);
    var result;
    if (an !== bn) {
      return an < bn ? -1 : 1;
    }
    result = compareText(channelIdOf(a), channelIdOf(b));
    return result;
  }

  function mapFromList(list) {
    var map = Object.create(null);
    var index;
    for (index = 0; index < list.length; index++) {
      if (!hasOwn(map, list[index])) {
        map[list[index]] = index;
      }
    }
    return map;
  }

  /* ---------------------------------------------------------------
     Sort registry. Built-ins live in the shared registry; instances may
     override any name locally or add their own without leaking to others.
     --------------------------------------------------------------- */

  var sharedSorts = Object.create(null);
  var sharedSortOrder = [];

  function sortFactoryNumber(context) {
    return function (a, b) {
      var an = channelNumber(context, a);
      var bn = channelNumber(context, b);
      var result;
      if (an !== bn) {
        return an < bn ? -1 : 1;
      }
      result = compareText(channelName(a), channelName(b));
      if (result) {
        return result;
      }
      return compareText(channelIdOf(a), channelIdOf(b));
    };
  }

  function sortFactoryName(context) {
    return function (a, b) {
      var result = compareText(channelName(a), channelName(b));
      if (result) {
        return result;
      }
      return tieBreak(context, a, b);
    };
  }

  function sortFactoryCategory(context) {
    return function (a, b) {
      var ar = categoryRankFor(context, a);
      var br = categoryRankFor(context, b);
      if (ar !== br) {
        return ar < br ? -1 : 1;
      }
      return tieBreak(context, a, b);
    };
  }

  function sortFactoryManual(context) {
    return function (a, b) {
      var ai = memberOrder(context, a);
      var bi = memberOrder(context, b);
      if (ai !== bi) {
        return ai < bi ? -1 : 1;
      }
      return tieBreak(context, a, b);
    };
  }

  function sortFactoryRecent(context) {
    return function (a, b) {
      var ai = recentOrder(context, a);
      var bi = recentOrder(context, b);
      if (ai !== bi) {
        return ai < bi ? -1 : 1;
      }
      return tieBreak(context, a, b);
    };
  }

  function registerSharedSort(name, factory) {
    if (!hasOwn(sharedSorts, name)) {
      sharedSortOrder.push(name);
    }
    sharedSorts[name] = factory;
  }

  function normalizeSortName(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function defineSharedSort(name, factory) {
    var normalized = normalizeSortName(name);
    if (!normalized || typeof factory !== 'function') {
      return false;
    }
    registerSharedSort(normalized, factory);
    return true;
  }

  function sharedSortNames() {
    return sharedSortOrder.slice(0);
  }

  registerSharedSort('number', sortFactoryNumber);
  registerSharedSort('name', sortFactoryName);
  registerSharedSort('category', sortFactoryCategory);
  registerSharedSort('manual', sortFactoryManual);
  registerSharedSort('recent', sortFactoryRecent);

  /* ---------------------------------------------------------------
     Persistence
     --------------------------------------------------------------- */

  function defaultState() {
    return {
      seq: 1,
      folders: [],
      recent: [],
      sort: DEFAULT_SORT
    };
  }

  function normalizeList(value, limit) {
    var out = [];
    var index;
    var id;
    if (!isArray(value) || limit < 1) {
      return out;
    }
    for (index = 0; index < value.length; index++) {
      id = toId(value[index]);
      if (id && indexOfId(out, id) < 0) {
        out.push(id);
        if (out.length >= limit) {
          break;
        }
      }
    }
    return out;
  }

  function sortFoldersByOrder(list) {
    var decorated = [];
    var index;
    var entry;
    for (index = 0; index < list.length; index++) {
      entry = list[index];
      decorated.push({
        folder: entry,
        order: isFiniteNumber(entry.order) ? entry.order : index,
        index: index
      });
    }
    stableSort(decorated, function (a, b) {
      if (a.order !== b.order) {
        return a.order < b.order ? -1 : 1;
      }
      return a.index - b.index;
    });
    for (index = 0; index < decorated.length; index++) {
      decorated[index].folder.order = index;
    }
    return decorated.map(function (item) { return item.folder; });
  }

  function loadState(storage, key, recentLimit) {
    var raw = readRaw(storage, key);
    var data;
    var state;
    var rawFolders;
    var folders;
    var seen;
    var maxSeq;
    var index;
    var entry;
    var id;
    var name;
    var match;
    var parsed;
    if (raw === null || raw === '') {
      return defaultState();
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return defaultState();
    }
    if (!isObject(data) || data.v !== SCHEMA) {
      return defaultState();
    }
    state = defaultState();
    folders = [];
    seen = Object.create(null);
    rawFolders = isArray(data.folders) ? data.folders : [];
    for (index = 0; index < rawFolders.length; index++) {
      entry = rawFolders[index];
      if (!isObject(entry)) {
        continue;
      }
      id = toId(entry.id);
      if (!id || hasOwn(SMART_IDS, id.toLowerCase()) || hasOwn(seen, id)) {
        continue;
      }
      name = toName(entry.name);
      if (!name) {
        continue;
      }
      if (folders.length >= MAX_FOLDERS) {
        break;
      }
      seen[id] = true;
      folders.push({
        id: id,
        name: name,
        order: isFiniteNumber(entry.order) ? entry.order : folders.length,
        members: normalizeList(entry.members, MAX_MEMBERS)
      });
    }
    state.folders = sortFoldersByOrder(folders);
    state.recent = normalizeList(data.recent, recentLimit);
    if (typeof data.sort === 'string') {
      parsed = normalizeSortName(data.sort);
      if (parsed && hasOwn(sharedSorts, parsed)) {
        state.sort = parsed;
      }
    }
    maxSeq = 0;
    for (index = 0; index < state.folders.length; index++) {
      match = /^f(\d+)$/.exec(state.folders[index].id);
      if (match) {
        parsed = parseInt(match[1], 10);
        if (isFiniteNumber(parsed) && parsed > maxSeq) {
          maxSeq = parsed;
        }
      }
    }
    state.seq = 1;
    if (isFiniteNumber(data.seq) && data.seq >= 1) {
      state.seq = Math.floor(data.seq);
    }
    if (state.seq <= maxSeq) {
      state.seq = maxSeq + 1;
    }
    return state;
  }

  /* ---------------------------------------------------------------
     Instance factory
     --------------------------------------------------------------- */

  function isFavoritesApi(value) {
    return !!value &&
      typeof value.list === 'function' &&
      typeof value.has === 'function' &&
      typeof value.add === 'function' &&
      typeof value.remove === 'function';
  }

  function folderCopy(folder) {
    return {
      id: folder.id,
      name: folder.name,
      order: folder.order,
      members: folder.members.slice(0)
    };
  }

  function create(storage, options) {
    var opts = options || {};
    var key = (typeof opts.key === 'string' && opts.key.trim())
      ? opts.key.trim()
      : DEFAULT_KEY;
    var favoritesKey = (typeof opts.favoritesKey === 'string' && opts.favoritesKey.trim())
      ? opts.favoritesKey.trim()
      : FAVORITES_KEY;
    var recentLimit = (isFiniteNumber(opts.recentLimit) && opts.recentLimit >= 1)
      ? Math.floor(opts.recentLimit)
      : DEFAULT_RECENT_LIMIT;
    var channelSource = opts.channels;
    var localSorts = Object.create(null);
    var localSortOrder = [];
    var state = loadState(storage, key, recentLimit);
    var fav;

    if (typeof channelSource !== 'function' && !isArray(channelSource)) {
      channelSource = function () { return root.ORBIT_CHANNELS; };
    }

    if (isFavoritesApi(opts.favorites)) {
      fav = opts.favorites;
    } else if (root.OrbitFavorites && typeof root.OrbitFavorites.create === 'function') {
      try {
        fav = root.OrbitFavorites.create(storage, { key: favoritesKey });
      } catch (error) {
        fav = null;
      }
    }

    /* ----- persistence ------------------------------------------------ */

    function saveState() {
      writeRaw(storage, key, JSON.stringify({
        v: SCHEMA,
        seq: state.seq,
        folders: state.folders,
        recent: state.recent,
        sort: state.sort
      }));
    }

    /* ----- channel source --------------------------------------------- */

    function channelList() {
      var value;
      var out = [];
      var index;
      var item;
      var id;
      if (typeof channelSource === 'function') {
        try {
          value = channelSource();
        } catch (error) {
          value = [];
        }
      } else {
        value = channelSource;
      }
      if (!isArray(value)) {
        return out;
      }
      for (index = 0; index < value.length; index++) {
        item = value[index];
        if (!isObject(item)) {
          continue;
        }
        id = toId(item.id);
        if (!id) {
          continue;
        }
        out.push(item);
      }
      return out;
    }

    function allIds() {
      var list = channelList();
      var out = [];
      var seen = Object.create(null);
      var index;
      var id;
      for (index = 0; index < list.length; index++) {
        id = channelIdOf(list[index]);
        if (!hasOwn(seen, id)) {
          seen[id] = true;
          out.push(id);
        }
      }
      return out;
    }

    /* Channel ids whose live assignCategory() is the given key, in roster
       order, deduplicated like allIds(). Recomputed on every call: category
       buckets must follow setChannels() and the source function. */
    function categoryMemberIds(key) {
      var list = channelList();
      var out = [];
      var seen = Object.create(null);
      var index;
      var item;
      var id;
      for (index = 0; index < list.length; index++) {
        item = list[index];
        id = channelIdOf(item);
        if (hasOwn(seen, id) || assignCategory(item) !== key) {
          continue;
        }
        seen[id] = true;
        out.push(id);
      }
      return out;
    }

    function buildNumberMap(list) {
      var map = Object.create(null);
      var index;
      var id;
      var num;
      for (index = 0; index < list.length; index++) {
        id = channelIdOf(list[index]);
        if (!id || hasOwn(map, id)) {
          continue;
        }
        num = list[index].num;
        map[id] = isFiniteNumber(num) ? num : index + 1;
      }
      return map;
    }

    /* ----- favorites delegation --------------------------------------- */

    function favoriteList() {
      var list;
      if (!fav) {
        return [];
      }
      try {
        list = fav.list();
      } catch (error) {
        return [];
      }
      return isArray(list) ? list.slice(0) : [];
    }

    function favoriteHas(id) {
      if (!fav) {
        return false;
      }
      try {
        return fav.has(id);
      } catch (error) {
        return false;
      }
    }

    function favoriteAdd(id) {
      if (!fav) {
        return false;
      }
      try {
        return fav.add(id);
      } catch (error) {
        return false;
      }
    }

    function favoriteRemove(id) {
      if (!fav) {
        return false;
      }
      try {
        return fav.remove(id);
      } catch (error) {
        return false;
      }
    }

    /* ----- folder lookup ---------------------------------------------- */

    function findFolderIndex(id) {
      var index;
      for (index = 0; index < state.folders.length; index++) {
        if (state.folders[index].id === id) {
          return index;
        }
      }
      return -1;
    }

    function findFolder(id) {
      var index = findFolderIndex(id);
      return index < 0 ? null : state.folders[index];
    }

    function reindexFolders() {
      var index;
      for (index = 0; index < state.folders.length; index++) {
        state.folders[index].order = index;
      }
    }

    function nextFolderId() {
      var id;
      do {
        id = 'f' + state.seq;
        state.seq = state.seq + 1;
      } while (hasOwn(SMART_IDS, id) || findFolder(id));
      return id;
    }

    /* ----- folder CRUD ------------------------------------------------ */

    function getFolders() {
      var out = [];
      var index;
      for (index = 0; index < state.folders.length; index++) {
        out.push(folderCopy(state.folders[index]));
      }
      return out;
    }

    function smartFolderCopy(id) {
      return {
        id: id,
        name: SMART_LABELS[id],
        smart: true,
        order: SMART_ORDER[id],
        members: getMembers(id)
      };
    }

    function getSmartFolder(name) {
      var id = toId(name).toLowerCase();
      if (!hasOwn(SMART_IDS, id)) {
        return null;
      }
      return smartFolderCopy(id);
    }

    function getSmartFolders() {
      var out = [];
      var index;
      for (index = 0; index < SMART_LIST.length; index++) {
        out.push(smartFolderCopy(SMART_LIST[index]));
      }
      return out;
    }

    function getFolder(id) {
      var normalized = toId(id);
      var lower = normalized.toLowerCase();
      var folder;
      if (hasOwn(SMART_IDS, lower)) {
        return getSmartFolder(lower);
      }
      folder = findFolder(normalized);
      return folder ? folderCopy(folder) : null;
    }

    function createFolder(name) {
      var folder;
      var normalized = toName(name);
      if (!normalized || state.folders.length >= MAX_FOLDERS) {
        return null;
      }
      folder = {
        id: nextFolderId(),
        name: normalized,
        order: state.folders.length,
        members: []
      };
      state.folders.push(folder);
      reindexFolders();
      saveState();
      return folderCopy(folder);
    }

    function renameFolder(id, name) {
      var folder = findFolder(toId(id));
      var normalized = toName(name);
      if (!folder || !normalized) {
        return false;
      }
      if (folder.name !== normalized) {
        folder.name = normalized;
        saveState();
      }
      return true;
    }

    function deleteFolder(id) {
      var normalized = toId(id);
      var index = findFolderIndex(normalized);
      if (index < 0) {
        return false;
      }
      state.folders.splice(index, 1);
      reindexFolders();
      saveState();
      return true;
    }

    function moveFolder(id, delta) {
      var normalized = toId(id);
      var index = findFolderIndex(normalized);
      var target;
      var folder;
      if (index < 0 || !isFiniteNumber(delta) ||
          delta !== Math.floor(delta) || delta === 0) {
        return false;
      }
      target = index + delta;
      if (target < 0) {
        target = 0;
      }
      if (target > state.folders.length - 1) {
        target = state.folders.length - 1;
      }
      if (target === index) {
        return false;
      }
      folder = state.folders.splice(index, 1)[0];
      state.folders.splice(target, 0, folder);
      reindexFolders();
      saveState();
      return true;
    }

    function moveFolderUp(id) {
      return moveFolder(id, -1);
    }

    function moveFolderDown(id) {
      return moveFolder(id, 1);
    }

    /* ----- membership ------------------------------------------------- */

    function getMembers(folderId) {
      var id = toId(folderId).toLowerCase();
      var folder;
      if (id === 'all') {
        return allIds();
      }
      if (id === 'favorites') {
        return favoriteList();
      }
      if (id === 'recent') {
        return state.recent.slice(0);
      }
      folder = findFolder(toId(folderId));
      return folder ? folder.members.slice(0) : [];
    }

    function hasMember(folderId, channelId) {
      var id = toId(channelId);
      var folderIdNormalized = toId(folderId).toLowerCase();
      var folder;
      if (!id) {
        return false;
      }
      if (folderIdNormalized === 'all') {
        return indexOfId(allIds(), id) >= 0;
      }
      if (folderIdNormalized === 'favorites') {
        return favoriteHas(id);
      }
      if (folderIdNormalized === 'recent') {
        return indexOfId(state.recent, id) >= 0;
      }
      folder = findFolder(toId(folderId));
      return folder ? indexOfId(folder.members, id) >= 0 : false;
    }

    function addMember(folderId, channelId) {
      var id = toId(channelId);
      var normalized = toId(folderId).toLowerCase();
      var folder;
      if (!id) {
        return false;
      }
      if (normalized === 'favorites') {
        return favoriteAdd(id);
      }
      if (normalized === 'recent') {
        return touch(id);
      }
      if (normalized === 'all') {
        return false;
      }
      folder = findFolder(toId(folderId));
      if (!folder) {
        return false;
      }
      if (indexOfId(folder.members, id) >= 0) {
        return true;
      }
      if (folder.members.length >= MAX_MEMBERS) {
        return false;
      }
      folder.members.push(id);
      saveState();
      return true;
    }

    function removeMember(folderId, channelId) {
      var id = toId(channelId);
      var normalized = toId(folderId).toLowerCase();
      var folder;
      var index;
      if (!id) {
        return false;
      }
      if (normalized === 'favorites') {
        return favoriteRemove(id);
      }
      if (normalized === 'recent') {
        index = indexOfId(state.recent, id);
        if (index < 0) {
          return false;
        }
        state.recent.splice(index, 1);
        saveState();
        return true;
      }
      if (normalized === 'all') {
        return false;
      }
      folder = findFolder(toId(folderId));
      if (!folder) {
        return false;
      }
      index = indexOfId(folder.members, id);
      if (index < 0) {
        return false;
      }
      folder.members.splice(index, 1);
      saveState();
      return true;
    }

    function moveMember(folderId, channelId, delta) {
      var id = toId(channelId);
      var folder = findFolder(toId(folderId));
      var index;
      var target;
      var moved;
      if (!folder || !id || !isFiniteNumber(delta) ||
          delta !== Math.floor(delta) || delta === 0) {
        return false;
      }
      index = indexOfId(folder.members, id);
      if (index < 0) {
        return false;
      }
      target = index + delta;
      if (target < 0) {
        target = 0;
      }
      if (target > folder.members.length - 1) {
        target = folder.members.length - 1;
      }
      if (target === index) {
        return false;
      }
      moved = folder.members.splice(index, 1)[0];
      folder.members.splice(target, 0, moved);
      saveState();
      return true;
    }

    function moveMemberUp(folderId, channelId) {
      return moveMember(folderId, channelId, -1);
    }

    function moveMemberDown(folderId, channelId) {
      return moveMember(folderId, channelId, 1);
    }

    /* ----- recent ----------------------------------------------------- */

    function touch(channelId) {
      var id = toId(channelId);
      var index;
      if (!id) {
        return false;
      }
      index = indexOfId(state.recent, id);
      if (index === 0) {
        return true;
      }
      if (index > 0) {
        state.recent.splice(index, 1);
      }
      state.recent.unshift(id);
      while (state.recent.length > recentLimit) {
        state.recent.pop();
      }
      saveState();
      return true;
    }

    function getRecent() {
      return state.recent.slice(0);
    }

    function clearRecent() {
      var removed = state.recent.length;
      if (!removed) {
        return 0;
      }
      state.recent = [];
      saveState();
      return removed;
    }

    /* ----- sort registry ---------------------------------------------- */

    function findFactory(name) {
      if (hasOwn(localSorts, name)) {
        return localSorts[name];
      }
      if (hasOwn(sharedSorts, name)) {
        return sharedSorts[name];
      }
      return null;
    }

    function defineSort(name, factory) {
      var normalized = normalizeSortName(name);
      if (!normalized || typeof factory !== 'function') {
        return false;
      }
      if (!hasOwn(localSorts, normalized)) {
        localSortOrder.push(normalized);
      }
      localSorts[normalized] = factory;
      return true;
    }

    function getSortNames() {
      var names = localSortOrder.slice(0);
      var index;
      for (index = 0; index < sharedSortOrder.length; index++) {
        if (indexOfId(names, sharedSortOrder[index]) < 0) {
          names.push(sharedSortOrder[index]);
        }
      }
      return names;
    }

    function getSort() {
      return state.sort;
    }

    function setSort(name) {
      var normalized = normalizeSortName(name);
      if (!normalized || !findFactory(normalized)) {
        return false;
      }
      if (state.sort !== normalized) {
        state.sort = normalized;
        saveState();
      }
      return true;
    }

    function resolveSortName(requested) {
      var normalized = normalizeSortName(requested);
      if (normalized) {
        return findFactory(normalized) ? normalized : DEFAULT_SORT;
      }
      return findFactory(state.sort) ? state.sort : DEFAULT_SORT;
    }

    /* ----- sorted views ------------------------------------------------ */

    function folderSpec(folderId) {
      var id = toId(folderId);
      var lower = id.toLowerCase();
      var category;
      var folder;
      if (!id || lower === 'all') {
        return { id: 'all', smart: true, members: allIds() };
      }
      if (lower === 'favorites') {
        return { id: 'favorites', smart: true, members: favoriteList() };
      }
      if (lower === 'recent') {
        return { id: 'recent', smart: true, members: state.recent.slice(0) };
      }
      category = categoryKeyFromId(lower);
      if (category) {
        return {
          id: CATEGORY_PREFIX + category,
          smart: false,
          category: category,
          members: categoryMemberIds(category)
        };
      }
      folder = findFolder(id);
      if (!folder) {
        return null;
      }
      return {
        id: folder.id,
        smart: false,
        folder: folderCopy(folder),
        members: folder.members.slice(0)
      };
    }

    function searchText(channel) {
      return normalizeSearch((typeof channel.name === 'string' ? channel.name : '') +
        ' ' + channelIdOf(channel) +
        ' ' + (typeof channel.group === 'string' ? channel.group : ''));
    }

    function makeComparator(sortName, spec, numbers, categoryById) {
      var factory = findFactory(sortName) || sortFactoryNumber;
      var context = {
        sort: sortName,
        folderId: spec.id,
        smart: spec.smart,
        folder: spec.folder || null,
        members: spec.members.slice(0),
        memberIndex: mapFromList(spec.members),
        recent: state.recent.slice(0),
        recentIndex: mapFromList(state.recent),
        numbers: numbers,
        categoryById: categoryById,
        categories: CATEGORIES.slice(0)
      };
      var compare = null;
      try {
        compare = factory(context);
      } catch (error) {
        compare = null;
      }
      if (typeof compare !== 'function') {
        compare = sortFactoryNumber(context);
      }
      return safeCompare(compare);
    }

    function sortedChannels(viewOptions) {
      var view = viewOptions || {};
      var spec = folderSpec(view.folder);
      var raw;
      var numbers;
      var allowed = null;
      var query;
      var list = [];
      var categoryById = Object.create(null);
      var index;
      var item;
      var id;
      var sortName;
      if (!spec) {
        return [];
      }
      raw = channelList();
      numbers = buildNumberMap(raw);
      if (spec.id !== 'all') {
        allowed = mapFromList(spec.members);
      }
      query = normalizeSearch(view.query);
      for (index = 0; index < raw.length; index++) {
        item = raw[index];
        id = channelIdOf(item);
        if (allowed && !hasOwn(allowed, id)) {
          continue;
        }
        if (query && searchText(item).indexOf(query) < 0) {
          continue;
        }
        if (!hasOwn(categoryById, id)) {
          categoryById[id] = assignCategory(item);
        }
        list.push(item);
      }
      sortName = resolveSortName(view.sort);
      stableSort(list, makeComparator(sortName, spec, numbers, categoryById));
      return list;
    }

    function groupedChannels(viewOptions) {
      var view = viewOptions || {};
      var list = sortedChannels(view);
      var buckets = Object.create(null);
      var groups = [];
      var index;
      var category;
      for (index = 0; index < list.length; index++) {
        category = assignCategory(list[index]);
        if (!buckets[category]) {
          buckets[category] = [];
        }
        buckets[category].push(list[index]);
      }
      for (index = 0; index < CATEGORIES.length; index++) {
        category = CATEGORIES[index];
        if (buckets[category] && buckets[category].length) {
          groups.push({
            key: category,
            title: categoryLabel(category),
            channels: buckets[category]
          });
        }
      }
      return groups;
    }

    /* Non-empty category buckets in taxonomy order, live from the roster:
       [{ id: 'cat:news', key: 'news', name: 'Новости', count: 3 }, ...].
       Counts are recomputed on every call, like category folder membership.
       Ids are deduplicated exactly like categoryMemberIds/allIds: a repeated
       roster id must not make count disagree with the filtered bucket size. */
    function categoryFolders() {
      var list = channelList();
      var counts = Object.create(null);
      var seen = Object.create(null);
      var out = [];
      var index;
      var key;
      var id;
      for (index = 0; index < list.length; index++) {
        id = channelIdOf(list[index]);
        if (hasOwn(seen, id)) { continue; }
        seen[id] = true;
        key = assignCategory(list[index]);
        if (!hasOwn(counts, key)) {
          counts[key] = 0;
        }
        counts[key] = counts[key] + 1;
      }
      for (index = 0; index < CATEGORIES.length; index++) {
        key = CATEGORIES[index];
        if (counts[key]) {
          out.push({
            id: CATEGORY_PREFIX + key,
            key: key,
            name: categoryLabel(key),
            count: counts[key]
          });
        }
      }
      return out;
    }

    function setChannels(source) {
      if (typeof source === 'function' || isArray(source)) {
        channelSource = source;
        return true;
      }
      return false;
    }

    return {
      version: SCHEMA,
      key: key,
      categories: CATEGORIES.slice(0),
      assignCategory: assignCategory,
      categoryLabel: categoryLabel,
      getFolders: getFolders,
      getFolder: getFolder,
      getSmartFolder: getSmartFolder,
      getSmartFolders: getSmartFolders,
      createFolder: createFolder,
      renameFolder: renameFolder,
      deleteFolder: deleteFolder,
      moveFolder: moveFolder,
      moveFolderUp: moveFolderUp,
      moveFolderDown: moveFolderDown,
      getMembers: getMembers,
      hasMember: hasMember,
      addMember: addMember,
      removeMember: removeMember,
      moveMember: moveMember,
      moveMemberUp: moveMemberUp,
      moveMemberDown: moveMemberDown,
      touch: touch,
      markWatched: touch,
      getRecent: getRecent,
      clearRecent: clearRecent,
      getSort: getSort,
      setSort: setSort,
      getSortNames: getSortNames,
      defineSort: defineSort,
      sortedChannels: sortedChannels,
      groupedChannels: groupedChannels,
      categoryFolders: categoryFolders,
      setChannels: setChannels
    };
  }

  root.OrbitFolders = {
    version: SCHEMA,
    defaultKey: DEFAULT_KEY,
    favoritesKey: FAVORITES_KEY,
    categories: CATEGORIES.slice(0),
    categoryLabel: categoryLabel,
    assignCategory: assignCategory,
    create: create,
    defineSort: defineSharedSort,
    getSortNames: sharedSortNames
  };
}(typeof window !== 'undefined' ? window : this));
