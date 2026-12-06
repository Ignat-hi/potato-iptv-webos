/*
 * js/favorites.js — Orbit IPTV: избранные каналы.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * API (window.OrbitFavorites):
 *
 *   create(storage, options) -> instance
 *       storage  — { getItem(key), setItem(key, value), removeItem(key) };
 *                  null или сломанный storage — список живёт только в памяти.
 *       options  — { key: 'orbit.favorites.v1', limit: 500 }.
 *
 *   instance:
 *     list()          -> ['ntv', ...]  копия id в порядке добавления
 *                                      (самые старые первыми)
 *     has(id)         -> boolean
 *     count()         -> number
 *     add(id)         -> boolean  true, если id в избранном после вызова
 *     remove(id)      -> boolean  true, если id был и удалён
 *     toggle(id)      -> boolean  true, если id стал избранным
 *     clear()         -> number   сколько id удалено
 *     prune(validIds) -> ['old']  удалённые id; validIds — массив id
 *                                 или карта { id: true }; элементы массива
 *                                 и ключи карты нормализуются как id,
 *                                 пустые и мусорные пропускаются
 *
 * id — непустая строка. По краям срезается String.prototype.trim()
 * (ES5, Chromium 38): ASCII-пробелы, TAB, VT, FF, NBSP, BOM, LS/PS и
 * прочие Zs. Числа, null, объекты и прочий мусор отвергаются:
 * add/remove/toggle возвращают false, list не меняется.
 *
 * Хранение: {"v":1,"ids":["ntv","fx"]}. При загрузке молча лечатся битый
 * JSON, чужая версия схемы, не-строки, дубликаты и переполнение лимита
 * (остаются самые новые id). Лимит: при добавлении сверх limit вытесняется
 * самый старый id — add не отказывает, если id принят; нечисловой,
 * неположительный или не конечный limit заменяется на 500. clear() сначала
 * пишет пустой список, затем удаляет ключ (без removeItem — пишет пустую
 * строку, если может). prune пишет хранилище только когда что-то удалил.
 * Ошибки storage (квота, запрет доступа, исключение в getItem/setItem/
 * removeItem) не бросаются: состояние в памяти остаётся рабочим, запись
 * просто не происходит.
 *
 * Проверки: node tests/favorites.test.js ./js/favorites.js
 * Саботаж:  node tests/favorites.test.js ./js/favorites.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.favorites.v1';
  var DEFAULT_LIMIT = 500;

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  /* String.prototype.trim() — ES5 (Chromium 38) и срезает все ES5-пробелы:
     ASCII, TAB, VT, FF, NBSP, BOM, LS/PS и прочие Zs. */
  function toId(value) {
    if (typeof value !== 'string') {
      return '';
    }
    return value.trim();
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

  /* storage на телевизоре может быть недоступен целиком */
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

  function dropKey(storage, key) {
    if (!storage) {
      return;
    }
    try {
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(key);
      } else if (typeof storage.setItem === 'function') {
        storage.setItem(key, '');
      }
    } catch (error) {
      /* квота или запрещённый storage: ключ останется, память уже чиста */
    }
  }

  function normalizeList(value, limit) {
    var out = [];
    var index;
    var id;
    if (!isArray(value)) {
      return out;
    }
    for (index = 0; index < value.length; index++) {
      id = toId(value[index]);
      if (id && indexOfId(out, id) < 0) {
        out.push(id);
      }
      while (out.length > limit) {
        out.shift();
      }
    }
    return out;
  }

  function loadList(storage, key, limit) {
    var raw = readRaw(storage, key);
    var data;
    if (raw === null || raw === '') {
      return [];
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return [];
    }
    if (!data || typeof data !== 'object') {
      return [];
    }
    if (data.v !== SCHEMA) {
      return [];
    }
    return normalizeList(data.ids, limit);
  }

  function saveList(storage, key, ids) {
    return writeRaw(storage, key, JSON.stringify({ v: SCHEMA, ids: ids }));
  }

  function create(storage, options) {
    var opts = options || {};
    var key = (typeof opts.key === 'string' && opts.key.length) ? opts.key : DEFAULT_KEY;
    var limit = (typeof opts.limit === 'number' && isFinite(opts.limit) && opts.limit >= 1)
      ? Math.floor(opts.limit)
      : DEFAULT_LIMIT;
    var ids = loadList(storage, key, limit);

    function save() {
      saveList(storage, key, ids);
    }

    function list() {
      return ids.slice(0);
    }

    function has(id) {
      var normalized = toId(id);
      return normalized !== '' && indexOfId(ids, normalized) >= 0;
    }

    function count() {
      return ids.length;
    }

    function add(id) {
      var normalized = toId(id);
      if (!normalized) {
        return false;
      }
      if (indexOfId(ids, normalized) >= 0) {
        return true;
      }
      ids.push(normalized);
      while (ids.length > limit) {
        ids.shift();
      }
      save();
      return true;
    }

    function remove(id) {
      var normalized = toId(id);
      var index;
      if (!normalized) {
        return false;
      }
      index = indexOfId(ids, normalized);
      if (index < 0) {
        return false;
      }
      ids.splice(index, 1);
      save();
      return true;
    }

    function toggle(id) {
      var normalized = toId(id);
      if (!normalized) {
        return false;
      }
      if (indexOfId(ids, normalized) >= 0) {
        remove(normalized);
        return false;
      }
      add(normalized);
      return true;
    }

    function clear() {
      var removed = ids.length;
      ids = [];
      save();
      dropKey(storage, key);
      return removed;
    }

    function prune(validIds) {
      var lookup = Object.create(null);
      var removed = [];
      var kept = [];
      var index;
      var id;
      var normalized;
      if (!validIds || typeof validIds !== 'object') {
        return removed;
      }
      if (isArray(validIds)) {
        for (index = 0; index < validIds.length; index++) {
          id = toId(validIds[index]);
          if (id) {
            lookup[id] = true;
          }
        }
      } else {
        for (id in validIds) {
          if (hasOwn(validIds, id)) {
            normalized = toId(id);
            if (normalized) {
              lookup[normalized] = true;
            }
          }
        }
      }
      for (index = 0; index < ids.length; index++) {
        if (hasOwn(lookup, ids[index])) {
          kept.push(ids[index]);
        } else {
          removed.push(ids[index]);
        }
      }
      if (removed.length) {
        ids = kept;
        save();
      }
      return removed;
    }

    return {
      list: list,
      has: has,
      count: count,
      add: add,
      remove: remove,
      toggle: toggle,
      clear: clear,
      prune: prune
    };
  }

  root.OrbitFavorites = {
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
