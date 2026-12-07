/*
 * js/deadlist.js — Orbit IPTV: persistent "not playing lately" channel marks
 * and per-playlist provider-outage detection.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no DOM.
 *
 * Ported from TiviBro app/js/deadlist.js
 *   https://github.com/ohmybahgosh/TiviBro
 *   commit 0e82414977acaef020df826748797ff6543e67e4
 *
 * Copyright (c) 2026 OhMyBahGosh
 *
 * MIT License
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in
 * all copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
 * FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS
 * IN THE SOFTWARE.
 *
 * This port is modified for Orbit IPTV: no Store/UI/Library/DOM dependencies,
 * storage and clock are injectable, the mark is persisted under one versioned
 * key, and the module never draws UI. Integration hooks stay in js/app.js.
 * Port notice: docs/research/port-notices/deadlist.md.
 *
 * API (window.OrbitDeadlist):
 *
 *   create(storage, options) -> instance
 *       storage  — localStorage-compatible { getItem(key), setItem(key, value),
 *                  removeItem(key) }; null or broken storage = memory only.
 *       options  — {
 *                    key: 'orbit.deadlist.v1',
 *                    now: function () { return epochMs; } | epochMs,
 *                    cap: 300,          // max marked channels per playlist
 *                    recentMs: 259200000, // 3 days
 *                    streak: 2,         // failed tries that make a mark
 *                    minFails: 5,       // provider-outage channel threshold
 *                    warnMs: 86400000   // once-a-day warning throttle
 *                  }
 *
 *   instance:
 *     noteFail(key, status, now, playlistId) -> boolean   dead after this call
 *         status is the provider's HTTP code, or 0/undefined when the media
 *         element failed without one. Provider-wide answers (401, 403, 407,
 *         418, 429, 456, 458 and 5xx) never count towards a channel mark; they
 *         do count towards the playlist outage counters, which is how an
 *         outage is recognised. key must be a stable string (slug, id, URL
 *         hash), never the display name. playlistId may be omitted ('').
 *     noteSuccess(key, now, playlistId) -> boolean        was dead before
 *         First success clears the streak and the mark; it also records the
 *         channel as playing for the outage counters.
 *     isDead(key, now, playlistId) -> boolean
 *     playlistHealth(playlistId, now, peek) -> {
 *         playlistId, fails, plays, codes, bad, warn, lastWarn
 *       }
 *         fails/plays are unique channel counts for this app session, like
 *         the source. bad = fails >= minFails && plays * 4 <= fails.
 *         warn is true at most once per warnMs; a non-peek call that returns
 *         warn=true records the warning time. peek=true only reports.
 *         codes = [{ status: 404, count: 3, name: 'Not Found' }], most
 *         frequent first.
 *     purge(now, playlistId) -> number
 *         Drops streak entries whose last failure is older than recentMs.
 *         With playlistId only that playlist is touched. Returns how many
 *         entries were removed. Recent marks are kept.
 *     onChange(fn) -> function unsubscribe
 *         fn(channelKey) runs when a mark appears or clears.
 *
 * The default singleton (OrbitDeadlist.noteFail and friends) uses
 * window.localStorage and Date.now. Mark streaks persist across restarts;
 * provider-outage counters are per instance/session, matching the source,
 * so a stale outage is not reported days later.
 *
 * Storage: {"v":1,"playlists":{"<playlist>":{"<key>":[failCount,lastFailAt]}},
 *           "warned":{"<playlist>":lastWarnAt}}
 * Broken JSON, a foreign schema version, wrong shapes and junk entries are
 * discarded silently. Storage exceptions never escape. Entries above cap are
 * trimmed oldest-first on load and after every new failure.
 *
 * Tests:  node tests/deadlist.test.js ./js/deadlist.js
 *         node tests/deadlist.test.js ./js/deadlist.js --self-test
 *         node js/deadlist.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.deadlist.v1';
  var STREAK = 2;
  var RECENT_MS = 3 * 24 * 3600 * 1000;
  var CAP = 300;
  var MIN_FAILS = 5;
  var WARN_MS = 24 * 3600 * 1000;

  var STATUS_NAMES = {
    401: 'Unauthorized',
    403: 'Forbidden',
    404: 'Not Found',
    407: 'Proxy Authentication Required',
    410: 'Gone',
    418: 'Teapot',
    429: 'Too Many Requests',
    451: 'Unavailable here',
    456: 'Unavailable',
    458: 'Unavailable',
    500: 'Server error',
    502: 'Bad Gateway',
    503: 'Unavailable',
    504: 'Gateway Timeout',
    520: 'Unknown error',
    521: 'Server down',
    522: 'Timed out',
    523: 'Unreachable',
    524: 'Timed out'
  };

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function isTime(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function hasOwn(object, name) {
    return Object.prototype.hasOwnProperty.call(object, name);
  }

  /* Only strings survive: a channel key is a stable slug/id/hash, never a
     number, object or display name. Empty keys are rejected by the callers. */
  function toId(value) {
    if (typeof value !== 'string') {
      return '';
    }
    return value.trim();
  }

  /* The source used "+http || 0": numeric strings work, junk becomes 0. */
  function toStatus(value) {
    var number;
    if (typeof value === 'number') {
      number = value;
    } else {
      number = Number(value);
    }
    return isFinite(number) ? number : 0;
  }

  /* Answers about the provider, not this channel: a login it refuses, a
     proxy demand, rate limiting, or a server-side outage. Marking every
     channel during one outage would be worse than no mark at all. */
  function providerWide(status) {
    return status === 401 || status === 403 || status === 407 ||
      status === 418 || status === 429 || status === 456 ||
      status === 458 || status >= 500;
  }

  /* Null-prototype maps keep hostile keys ("__proto__", "constructor")
     ordinary data instead of touching Object.prototype. */
  function makeMap() {
    return Object.create ? Object.create(null) : {};
  }

  function emptyState() {
    return { v: SCHEMA, playlists: makeMap(), warned: makeMap() };
  }

  function countKeys(object) {
    var count = 0;
    var name;
    for (name in object) {
      if (hasOwn(object, name)) {
        count = count + 1;
      }
    }
    return count;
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

  /* Oldest last-failure entries leave first. Returns true when something
     was dropped, so callers can tell whether the persisted shape changed. */
  function trimToCap(list, cap) {
    var keys = [];
    var name;
    var index;
    for (name in list) {
      if (hasOwn(list, name)) {
        keys.push(name);
      }
    }
    if (keys.length <= cap) {
      return false;
    }
    keys.sort(function (left, right) {
      return list[left][1] - list[right][1];
    });
    for (index = 0; index < keys.length - cap; index++) {
      delete list[keys[index]];
    }
    return true;
  }

  function loadState(storage, key, cap) {
    var state = emptyState();
    var raw = readRaw(storage, key);
    var data;
    var playlists;
    var warned;
    var playlistId;
    var list;
    var target;
    var channelKey;
    var entry;
    var normalizedKey;
    var value;
    if (raw === null || raw === '') {
      return state;
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return state;
    }
    if (!data || typeof data !== 'object' || isArray(data)) {
      return state;
    }
    if (data.v !== SCHEMA) {
      return state;
    }
    playlists = data.playlists;
    if (playlists && typeof playlists === 'object' && !isArray(playlists)) {
      for (playlistId in playlists) {
        if (!hasOwn(playlists, playlistId)) {
          continue;
        }
        list = playlists[playlistId];
        if (!list || typeof list !== 'object' || isArray(list)) {
          continue;
        }
        target = makeMap();
        for (channelKey in list) {
          if (!hasOwn(list, channelKey)) {
            continue;
          }
          entry = list[channelKey];
          if (!isArray(entry) || entry.length < 2) {
            continue;
          }
          if (!isTime(entry[0]) || entry[0] < 1 || !isTime(entry[1])) {
            continue;
          }
          normalizedKey = toId(channelKey);
          if (!normalizedKey) {
            continue;
          }
          target[normalizedKey] = [Math.floor(entry[0]), entry[1]];
        }
        trimToCap(target, cap);
        if (countKeys(target) > 0) {
          state.playlists[toId(playlistId)] = target;
        }
      }
    }
    warned = data.warned;
    if (warned && typeof warned === 'object' && !isArray(warned)) {
      for (playlistId in warned) {
        if (!hasOwn(warned, playlistId)) {
          continue;
        }
        value = warned[playlistId];
        if (isTime(value) && value > 0) {
          state.warned[toId(playlistId)] = value;
        }
      }
    }
    return state;
  }

  function positiveInteger(value, fallback) {
    return (isTime(value) && value >= 1) ? Math.floor(value) : fallback;
  }

  function nonNegative(value, fallback) {
    return (isTime(value) && value >= 0) ? value : fallback;
  }

  function create(storage, options) {
    var opts = options || {};
    var key = (typeof opts.key === 'string' && opts.key.length) ? opts.key : DEFAULT_KEY;
    var cap = positiveInteger(opts.cap, CAP);
    var recentMs = nonNegative(opts.recentMs, RECENT_MS);
    var streakLimit = positiveInteger(opts.streak, STREAK);
    var minFails = positiveInteger(opts.minFails, MIN_FAILS);
    var warnMs = nonNegative(opts.warnMs, WARN_MS);
    var clock = null;
    var state = loadState(storage, key, cap);
    var health = makeMap();
    var listeners = [];

    if (typeof opts.now === 'function') {
      clock = opts.now;
    } else if (isTime(opts.now)) {
      clock = (function (fixed) {
        return function () {
          return fixed;
        };
      }(opts.now));
    }

    function currentTime(value) {
      var fromClock;
      if (isTime(value)) {
        return value;
      }
      if (clock) {
        try {
          fromClock = clock();
          if (isTime(fromClock)) {
            return fromClock;
          }
        } catch (error) {
          /* fall through to Date.now */
        }
      }
      return Date.now();
    }

    function save() {
      writeRaw(storage, key, JSON.stringify(state));
    }

    function notify(channelKey) {
      var index;
      for (index = 0; index < listeners.length; index++) {
        try {
          listeners[index](channelKey);
        } catch (error) {
          /* a listener must never break marking */
        }
      }
    }

    function healthFor(playlistId) {
      if (!hasOwn(health, playlistId)) {
        health[playlistId] = {
          fails: makeMap(),
          failOrder: [],
          ok: makeMap(),
          okOrder: []
        };
      }
      return health[playlistId];
    }

    function removeFromOrder(order, channelKey) {
      var index;
      for (index = 0; index < order.length; index++) {
        if (order[index] === channelKey) {
          order.splice(index, 1);
          return;
        }
      }
    }

    function bumpCounter(map, order, channelKey, value) {
      if (!hasOwn(map, channelKey)) {
        order.push(channelKey);
        if (order.length > cap) {
          var oldest = order.shift();
          if (hasOwn(map, oldest)) {
            delete map[oldest];
          }
        }
      }
      map[channelKey] = value;
    }

    function markedEntry(entry, nowMs) {
      return !!(entry && entry[0] >= streakLimit && nowMs - entry[1] < recentMs);
    }

    function noteFail(channelKey, status, nowValue, playlistId) {
      var normalizedKey = toId(channelKey);
      var normalizedPlaylist = toId(playlistId);
      var nowMs;
      var code;
      var list;
      var entry;
      var wasDead = false;
      var isDeadNow = false;
      var counters;
      if (!normalizedKey) {
        return false;
      }
      nowMs = currentTime(nowValue);
      code = toStatus(status);

      if (!providerWide(code)) {
        if (!hasOwn(state.playlists, normalizedPlaylist)) {
          state.playlists[normalizedPlaylist] = makeMap();
        }
        list = state.playlists[normalizedPlaylist];
        entry = hasOwn(list, normalizedKey) ? list[normalizedKey] : null;
        wasDead = markedEntry(entry, nowMs);
        /* Failures days apart are not a streak: start again. */
        if (entry && nowMs - entry[1] < recentMs) {
          entry = [entry[0] + 1, nowMs];
        } else {
          entry = [1, nowMs];
        }
        list[normalizedKey] = entry;
        trimToCap(list, cap);
        save();
        isDeadNow = markedEntry(entry, nowMs);
      } else {
        list = hasOwn(state.playlists, normalizedPlaylist) ?
          state.playlists[normalizedPlaylist] : null;
        entry = (list && hasOwn(list, normalizedKey)) ? list[normalizedKey] : null;
        isDeadNow = markedEntry(entry, nowMs);
      }

      /* Provider-outage counters: only real HTTP answers, one per channel,
         and a channel that played is not counted as failed again. */
      counters = healthFor(normalizedPlaylist);
      if (code && !hasOwn(counters.ok, normalizedKey)) {
        bumpCounter(counters.fails, counters.failOrder, normalizedKey, code);
      }

      if (isDeadNow && !wasDead) {
        notify(normalizedKey);
      }
      return isDeadNow;
    }

    function noteSuccess(channelKey, nowValue, playlistId) {
      var normalizedKey = toId(channelKey);
      var normalizedPlaylist = toId(playlistId);
      var nowMs;
      var counters;
      var list;
      var wasDead = false;
      if (!normalizedKey) {
        return false;
      }
      nowMs = currentTime(nowValue);
      counters = healthFor(normalizedPlaylist);
      bumpCounter(counters.ok, counters.okOrder, normalizedKey, 1);
      if (hasOwn(counters.fails, normalizedKey)) {
        delete counters.fails[normalizedKey];
        removeFromOrder(counters.failOrder, normalizedKey);
      }
      if (hasOwn(state.playlists, normalizedPlaylist)) {
        list = state.playlists[normalizedPlaylist];
        if (hasOwn(list, normalizedKey)) {
          wasDead = markedEntry(list[normalizedKey], nowMs);
          delete list[normalizedKey];
          save();
        }
      }
      if (wasDead) {
        notify(normalizedKey);
      }
      return wasDead;
    }

    function isDead(channelKey, nowValue, playlistId) {
      var normalizedKey = toId(channelKey);
      var normalizedPlaylist = toId(playlistId);
      var list;
      if (!normalizedKey || !hasOwn(state.playlists, normalizedPlaylist)) {
        return false;
      }
      list = state.playlists[normalizedPlaylist];
      return hasOwn(list, normalizedKey) ?
        markedEntry(list[normalizedKey], currentTime(nowValue)) : false;
    }

    function sortedCodes(fails) {
      var counts = makeMap();
      var rows = [];
      var name;
      var index;
      var row;
      var code;
      for (name in fails) {
        if (hasOwn(fails, name)) {
          code = fails[name];
          counts[code] = (counts[code] || 0) + 1;
        }
      }
      for (code in counts) {
        if (hasOwn(counts, code)) {
          rows.push({ status: Number(code), count: counts[code] });
        }
      }
      rows.sort(function (left, right) {
        if (left.count !== right.count) {
          return right.count - left.count;
        }
        return left.status - right.status;
      });
      for (index = 0; index < rows.length; index++) {
        row = rows[index];
        row.name = (hasOwn(STATUS_NAMES, String(row.status)) ?
          STATUS_NAMES[String(row.status)] : '');
      }
      return rows;
    }

    function playlistHealth(playlistId, nowValue, peek) {
      var normalizedPlaylist = toId(playlistId);
      var nowMs = currentTime(nowValue);
      var counters = hasOwn(health, normalizedPlaylist) ?
        health[normalizedPlaylist] : null;
      var fails = counters ? countKeys(counters.fails) : 0;
      var plays = counters ? countKeys(counters.ok) : 0;
      var bad = fails >= minFails && plays * 4 <= fails;
      var lastWarn = hasOwn(state.warned, normalizedPlaylist) ?
        state.warned[normalizedPlaylist] : 0;
      var warn = bad && (lastWarn === 0 || nowMs - lastWarn >= warnMs);
      if (warn && peek !== true) {
        state.warned[normalizedPlaylist] = nowMs;
        save();
      }
      return {
        playlistId: normalizedPlaylist,
        fails: fails,
        plays: plays,
        codes: counters ? sortedCodes(counters.fails) : [],
        bad: bad,
        warn: warn,
        lastWarn: lastWarn
      };
    }

    function purge(nowValue, playlistId) {
      var nowMs = currentTime(nowValue);
      var only = (typeof playlistId === 'undefined' || playlistId === null) ?
        null : toId(playlistId);
      var removed = 0;
      var playlist;
      var list;
      var keys;
      var index;
      var channelKey;
      for (playlist in state.playlists) {
        if (!hasOwn(state.playlists, playlist)) {
          continue;
        }
        if (only !== null && playlist !== only) {
          continue;
        }
        list = state.playlists[playlist];
        keys = [];
        for (channelKey in list) {
          if (hasOwn(list, channelKey)) {
            keys.push(channelKey);
          }
        }
        for (index = 0; index < keys.length; index++) {
          channelKey = keys[index];
          if (!isTime(list[channelKey][1]) || nowMs - list[channelKey][1] >= recentMs) {
            delete list[channelKey];
            removed = removed + 1;
          }
        }
        if (countKeys(list) === 0) {
          delete state.playlists[playlist];
        }
      }
      if (removed > 0) {
        save();
      }
      return removed;
    }

    function onChange(callback) {
      var removed = false;
      var index;
      if (typeof callback !== 'function') {
        return function () {};
      }
      listeners.push(callback);
      return function () {
        if (removed) {
          return;
        }
        removed = true;
        for (index = 0; index < listeners.length; index++) {
          if (listeners[index] === callback) {
            listeners.splice(index, 1);
            return;
          }
        }
      };
    }

    return {
      noteFail: noteFail,
      noteSuccess: noteSuccess,
      isDead: isDead,
      playlistHealth: playlistHealth,
      purge: purge,
      onChange: onChange
    };
  }

  function defaultStorage() {
    try {
      if (root && root.localStorage) {
        return root.localStorage;
      }
    } catch (error) {
      /* privacy mode or a denied storage object */
    }
    return null;
  }

  var fallback = create(defaultStorage(), null);
  var api = {
    create: create,
    noteFail: function (channelKey, status, nowValue, playlistId) {
      return fallback.noteFail(channelKey, status, nowValue, playlistId);
    },
    noteSuccess: function (channelKey, nowValue, playlistId) {
      return fallback.noteSuccess(channelKey, nowValue, playlistId);
    },
    isDead: function (channelKey, nowValue, playlistId) {
      return fallback.isDead(channelKey, nowValue, playlistId);
    },
    playlistHealth: function (playlistId, nowValue, peek) {
      return fallback.playlistHealth(playlistId, nowValue, peek);
    },
    purge: function (nowValue, playlistId) {
      return fallback.purge(nowValue, playlistId);
    },
    onChange: function (callback) {
      return fallback.onChange(callback);
    },
    STREAK: STREAK,
    RECENT_MS: RECENT_MS,
    CAP: CAP,
    MIN_FAILS: MIN_FAILS,
    WARN_MS: WARN_MS
  };

  root.OrbitDeadlist = api;

  if (typeof module !== 'undefined' && module && module.exports) {
    module.exports = api;
  }

  /* Node-only convenience: "node js/deadlist.js --self-test" runs the full
     suite from tests/deadlist.test.js, including its sabotage pass. */
  if (typeof process !== 'undefined' && process && process.argv &&
      typeof require === 'function' &&
      process.argv.indexOf('--self-test') >= 0) {
    process.argv.splice(2, 0, __filename);
    require('../tests/deadlist.test.js');
  }
}(typeof window !== 'undefined' ? window : this));
