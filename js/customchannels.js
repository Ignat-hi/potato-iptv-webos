/* ============================================================
   Orbit IPTV — пользовательские каналы

   Пользователь добавляет канал вручную: имя, HTTP(S)-адрес потока,
   необязательные категория и иконка. Модуль хранит их в localStorage
   (версионированная схема) и отдаёт «виртуальными» записями ростера
   с id custom:<n> — их можно склеить с window.ORBIT_CHANNELS до
   initChannels(), и приложение покажет их как обычные каналы.

   API
   ---
     window.OrbitCustomChannels.create(storage, options) -> instance

       storage  — { getItem(key), setItem(key, value), removeItem(key) }
                  или null; ошибки хранилища не бросаются.
       options  — { key: 'orbit.customchannels.v1', max: 100 }

     instance:
       list()            -> [{id, name, url, category, icon}] копии,
                            в порядке создания
       get(id)           -> канал | null
       add({name, url, category, icon})
                         -> {ok:true, channel} | {ok:false, error}
       edit(id, patch)   -> {ok:true, channel} | {ok:false, error}
       remove(id)        -> boolean
       clear()           -> number  (сколько удалено; nextId не сбрасывается)
       count()           -> number
       entries()         -> записи ростера для initChannels()
       entryFor(id)      -> запись ростера | null

   Ошибки валидации (error): name-required, name-invalid, name-too-long,
   url-required, url-invalid, url-too-long, category-invalid,
   category-too-long, icon-invalid, icon-too-long, limit, patch, not-found.

   Схема хранения: {"v":1,"nextId":3,"channels":[{id,name,url,category,icon}]}.
   id — 'custom:<n>', n монотонно растёт и НИКОГДА не переиспользуется:
   избранное и резолвер могут ссылаться на удалённый id, и новый канал
   не должен занять чужое имя.

   ES5: только var/function, Chromium 38, без Promise/fetch.
   ============================================================ */

(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.customchannels.v1';
  var DEFAULT_MAX = 100;
  var MAX_NAME = 64;
  var MAX_URL = 2048;
  var MAX_CATEGORY = 48;
  var MAX_ICON = 512;

  var ID_PATTERN = /^custom:[1-9][0-9]*$/;
  var URL_PATTERN = /^https?:\/\/\S+$/i;

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function clean(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  /* Управляющие символы в имени/категории/иконке/URL ломают UI и
     лог: отвергаем их без регэкспа с управляющими диапазонами. */
  function hasControl(value) {
    var index;
    var code;
    for (index = 0; index < value.length; index++) {
      code = value.charCodeAt(index);
      if (code < 32 || code === 127) {
        return true;
      }
    }
    return false;
  }

  function toPositiveInt(value, fallback) {
    var number = (typeof value === 'number') ? value : parseInt(value, 10);
    if (typeof number !== 'number' || !isFinite(number) || number < 1) {
      return fallback;
    }
    return Math.floor(number);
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

  function writeRaw(storage, key, value) {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    try {
      storage.setItem(key, value);
      return true;
    } catch (error) {
      return false;
    }
  }

  function validateName(value) {
    var name = clean(value);
    if (!name) {
      return { ok: false, error: 'name-required' };
    }
    if (hasControl(name)) {
      return { ok: false, error: 'name-invalid' };
    }
    if (name.length > MAX_NAME) {
      return { ok: false, error: 'name-too-long' };
    }
    return { ok: true, value: name };
  }

  function validateUrl(value) {
    var url = clean(value);
    if (!url) {
      return { ok: false, error: 'url-required' };
    }
    if (url.length > MAX_URL) {
      return { ok: false, error: 'url-too-long' };
    }
    if (!URL_PATTERN.test(url) || hasControl(url)) {
      return { ok: false, error: 'url-invalid' };
    }
    return { ok: true, value: url };
  }

  function validateCategory(value) {
    var category = clean(value);
    if (!category) {
      return { ok: true, value: '' };
    }
    if (hasControl(category)) {
      return { ok: false, error: 'category-invalid' };
    }
    if (category.length > MAX_CATEGORY) {
      return { ok: false, error: 'category-too-long' };
    }
    return { ok: true, value: category };
  }

  function validateIcon(value) {
    var icon = clean(value);
    if (!icon) {
      return { ok: true, value: '' };
    }
    if (hasControl(icon)) {
      return { ok: false, error: 'icon-invalid' };
    }
    if (icon.length > MAX_ICON) {
      return { ok: false, error: 'icon-too-long' };
    }
    return { ok: true, value: icon };
  }

  function copy(channel) {
    return {
      id: channel.id,
      name: channel.name,
      url: channel.url,
      category: channel.category,
      icon: channel.icon
    };
  }

  function loadChannels(storage, key, max) {
    var empty = { channels: [], nextId: 1 };
    var raw = readRaw(storage, key);
    var data;
    var rows;
    var out = [];
    var seen = {};
    var maxId = 0;
    var index;
    var record;
    var id;
    var name;
    var url;
    var category;
    var icon;
    var number;
    if (raw === null || raw === '') {
      return empty;
    }
    try {
      data = JSON.parse(raw);
    } catch (parseError) {
      return empty;
    }
    if (!data || typeof data !== 'object' || data.v !== SCHEMA) {
      return empty;
    }
    rows = isArray(data.channels) ? data.channels : [];
    for (index = 0; index < rows.length && out.length < max; index++) {
      record = rows[index];
      if (!record || typeof record !== 'object') {
        continue;
      }
      id = record.id;
      if (typeof id !== 'string' || !ID_PATTERN.test(id) || seen[id]) {
        continue;
      }
      name = validateName(record.name);
      if (!name.ok) {
        continue;
      }
      url = validateUrl(record.url);
      if (!url.ok) {
        continue;
      }
      category = validateCategory(record.category);
      if (!category.ok) {
        continue;
      }
      icon = validateIcon(record.icon);
      if (!icon.ok) {
        continue;
      }
      seen[id] = true;
      out.push({
        id: id,
        name: name.value,
        url: url.value,
        category: category.value,
        icon: icon.value
      });
      number = parseInt(id.slice(7), 10);
      if (isFinite(number) && number > maxId) {
        maxId = number;
      }
    }
    return {
      channels: out,
      nextId: Math.max(toPositiveInt(data.nextId, 1), maxId + 1)
    };
  }

  function create(storage, options) {
    var opts = options || {};
    var key = (typeof opts.key === 'string' && opts.key.length) ? opts.key : DEFAULT_KEY;
    var max = toPositiveInt(opts.max, DEFAULT_MAX);
    var loaded = loadChannels(storage, key, max);
    var channels = loaded.channels;
    var nextId = loaded.nextId;

    function save() {
      writeRaw(storage, key, JSON.stringify({
        v: SCHEMA,
        nextId: nextId,
        channels: channels
      }));
    }

    function indexOf(id) {
      var index;
      for (index = 0; index < channels.length; index++) {
        if (channels[index].id === id) {
          return index;
        }
      }
      return -1;
    }

    function list() {
      var out = [];
      var index;
      for (index = 0; index < channels.length; index++) {
        out.push(copy(channels[index]));
      }
      return out;
    }

    function get(id) {
      var index = indexOf(clean(id));
      return index < 0 ? null : copy(channels[index]);
    }

    function add(input) {
      var source = (input && typeof input === 'object') ? input : {};
      var name = validateName(source.name);
      var url;
      var category;
      var icon;
      var channel;
      if (!name.ok) {
        return name;
      }
      url = validateUrl(source.url);
      if (!url.ok) {
        return url;
      }
      category = validateCategory(source.category);
      if (!category.ok) {
        return category;
      }
      icon = validateIcon(source.icon);
      if (!icon.ok) {
        return icon;
      }
      if (channels.length >= max) {
        return { ok: false, error: 'limit' };
      }
      channel = {
        id: 'custom:' + nextId,
        name: name.value,
        url: url.value,
        category: category.value,
        icon: icon.value
      };
      nextId = nextId + 1;
      channels.push(channel);
      save();
      return { ok: true, channel: copy(channel) };
    }

    function edit(id, patch) {
      var index = indexOf(clean(id));
      var current;
      var next;
      var name;
      var url;
      var category;
      var icon;
      if (index < 0) {
        return { ok: false, error: 'not-found' };
      }
      if (!patch || typeof patch !== 'object') {
        return { ok: false, error: 'patch' };
      }
      current = channels[index];
      next = copy(current);
      if (hasOwn(patch, 'name')) {
        name = validateName(patch.name);
        if (!name.ok) {
          return name;
        }
        next.name = name.value;
      }
      if (hasOwn(patch, 'url')) {
        url = validateUrl(patch.url);
        if (!url.ok) {
          return url;
        }
        next.url = url.value;
      }
      if (hasOwn(patch, 'category')) {
        category = validateCategory(patch.category);
        if (!category.ok) {
          return category;
        }
        next.category = category.value;
      }
      if (hasOwn(patch, 'icon')) {
        icon = validateIcon(patch.icon);
        if (!icon.ok) {
          return icon;
        }
        next.icon = icon.value;
      }
      channels[index] = next;
      save();
      return { ok: true, channel: copy(next) };
    }

    function remove(id) {
      var index = indexOf(clean(id));
      if (index < 0) {
        return false;
      }
      channels.splice(index, 1);
      save();
      return true;
    }

    function clear() {
      var count = channels.length;
      if (!count) {
        return 0;
      }
      channels = [];
      save();
      return count;
    }

    function count() {
      return channels.length;
    }

    function entryFor(id) {
      var channel = get(id);
      if (!channel) {
        return null;
      }
      return {
        id: channel.id,
        num: 0,
        name: channel.name,
        group: channel.category,
        logo: channel.icon,
        background: '#171009',
        streams: { '0': channel.url },
        alt: [],
        mp4: '',
        epg: null
      };
    }

    function entries() {
      var out = [];
      var index;
      var entry;
      for (index = 0; index < channels.length; index++) {
        entry = entryFor(channels[index].id);
        if (entry) {
          out.push(entry);
        }
      }
      return out;
    }

    return {
      list: list,
      get: get,
      add: add,
      edit: edit,
      remove: remove,
      clear: clear,
      count: count,
      entries: entries,
      entryFor: entryFor
    };
  }

  root.OrbitCustomChannels = {
    version: '1.0',
    schemaVersion: SCHEMA,
    limits: {
      name: MAX_NAME,
      url: MAX_URL,
      category: MAX_CATEGORY,
      icon: MAX_ICON
    },
    create: create
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.OrbitCustomChannels;
  }
}(typeof window !== 'undefined' ? window : this));
