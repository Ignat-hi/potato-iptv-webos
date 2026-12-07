/*
 * js/parental.js — Orbit IPTV: parental PIN + content filter (DOM-free).
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, no DOM, no dependencies.
 *
 * Ported from ohmybahgosh/TiviBro @ 0e82414977acaef020df826748797ff6543e67e4
 *   app/js/parental.js   (3,824 bytes) — 4-digit PIN gate
 *   app/js/filter.js     (5,983 bytes) — adult / hidden content filter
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
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * SECURITY NOTE — this is a TV convenience lock, not a security boundary.
 * The PIN is stored as a short, salted, non-cryptographic hash (djb2, 32 bit).
 * It stops a child with the remote; it does not stop anyone with access to the
 * device, localStorage or the app bundle. It guards nothing but the scopes
 * below and protects no recordings, no streams and no network.
 *
 * API (window.OrbitParental):
 *
 *   setPin(pin)            -> boolean. Accepts exactly four digits (string or
 *                            number); stores the hash, resets the session and
 *                            any lockout. Caller must verify an existing PIN
 *                            first when changing one.
 *   checkPin(pin)          -> boolean. Counts a wrong attempt; the 5th wrong
 *                            attempt (maxFails) starts a 30 s lockout (lockoutMs)
 *                            during which correct PINs are refused too.
 *                            Success clears the counter; with stayUnlocked on
 *                            it also opens the session.
 *   clearPin()             -> boolean. Removes the PIN. Caller must verify the
 *                            current PIN first.
 *   needsPin(kind)         -> boolean. True when a PIN is set, the session is
 *                            not unlocked and the scope covers kind
 *                            ('settings' | 'channels'; undefined = any).
 *   isLocked()             -> boolean. True while the wrong-attempt lockout runs.
 *   lockRemaining()        -> integer seconds left in the lockout (0 if open).
 *   unlock() / lock()      -> session gate without / with a PIN check. Session
 *                            state only, never persisted.
 *   isAdult(name, group)   -> boolean. Built-in multilingual adult regex (when
 *                            the adult option is on), user words, hidden channel
 *                            and group names. "Adult Swim" does NOT match.
 *   isHidden(channelOrKey) -> boolean. Explicit hide by channel key/id, channel
 *                            name or group name. Accepts a channel object or a
 *                            key string.
 *   isVisible(channel)     -> boolean. Not hidden AND not adult-filtered. This
 *                            is the predicate for list / guide / search; use it
 *                            on a filtered view and keep the full list intact.
 *   setOptions(patch)      -> options snapshot. Merges configuration. Accepts
 *                            storage (getItem/setItem), now (clock function),
 *                            key, scope, stayUnlocked, adult, words,
 *                            hiddenChannels (aliases: chans), hiddenGroups
 *                            (aliases: groups), hiddenKeys, maxFails, lockoutMs.
 *   options()              -> fresh snapshot with copies of every list.
 *
 * Channel shape accepted by isVisible/isHidden:
 *   { id | key | k, name | n, group | g, adult }
 * Local js/app.js channels use id/name/group; the k/n/g aliases ease ports.
 *
 * Versioned storage (default key 'orbit.parental.v1'):
 *   {"v":1,"pin":"<8 hex>","scope":"both","stay":false,"adult":false,
 *    "words":[],"chans":[],"groups":[],"hiddenKeys":[]}
 * Corrupt JSON, a foreign schema version, wrong types and exceptions thrown by
 * storage are all recovered silently: the module starts from safe defaults and
 * keeps working in memory even when storage is absent or read-only.
 *
 * Filter semantics:
 *   - adult option gates the built-in multilingual regex. The words, hidden
 *     channel names and hidden group names apply regardless of that option.
 *   - hidden channel names match the whole channel name (case-insensitive);
 *     hidden group names match the whole group name. Hidden keys match the
 *     channel id/key exactly (trimmed).
 *   - hiding is OR-ed: a channel is hidden if its own key/name matches or its
 *     group matches. Removing a group from hiddenGroups restores its channels
 *     unless the channel itself is still hidden by key or name.
 *   - nothing is deleted or rewritten in the caller's data. isVisible is a
 *     predicate; dropping options restores every channel on the next render.
 *
 * Self-test (fake storage + fake clock, plus one sabotage per behaviour):
 *   node js/parental.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.parental.v1';
  var PIN_RE = /^\d{4}$/;
  var DEFAULT_MAX_FAILS = 5;
  var DEFAULT_LOCKOUT_MS = 30000;

  /* Built-in adult words, several languages, verbatim from TiviBro filter.js.
     Its negative lookahead is what keeps "Adult Swim" visible. */
  var ADULT = /\b(?:adults?(?!\s*swim)|adultes?|adultos?|adulti|xxx+|porn\w*|er[oó]ti[ckq]\w*|sexy|playboy|hustler|brazzers|penthouse|dorcel|redlight|vivid\s*(?:tv|red|hd)|private\s*(?:tv|hd|spice)|hot\s*club|venus\s*tv|blue\s*hustler|for\s*adults|para\s*adultos|per\s*adulti|pour\s*adultes)\b|(?:^|[^\w])(?:18\s*\+|\+\s*18)(?![\w])|эрот|для\s*взрослых|成人/i;

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function isObject(value) {
    return !!value && typeof value === 'object' && !isArray(value);
  }

  function textOf(value) {
    if (typeof value === 'string') { return value; }
    if (value === null || value === undefined) { return ''; }
    return String(value);
  }

  function trimText(value) {
    return String(value).replace(/^\s+|\s+$/g, '');
  }

  function caseKey(value) {
    return trimText(value).toLowerCase();
  }

  function escapeRegExp(value) {
    return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /* Salted djb2, 32 bit. Non-cryptographic on purpose: see the note above. */
  function pinHash(pin) {
    var text = 'orbit:parental:pin:' + String(pin);
    var h = 5381;
    var i;
    for (i = 0; i < text.length; i++) {
      h = ((h << 5) + h + text.charCodeAt(i)) >>> 0;
    }
    return ('0000000' + h.toString(16)).slice(-8);
  }

  function normalizeStorage(candidate) {
    if (!candidate || typeof candidate !== 'object') { return null; }
    if (typeof candidate.getItem !== 'function') { return null; }
    if (typeof candidate.setItem !== 'function') { return null; }
    return candidate;
  }

  function defaultStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage &&
          typeof window.localStorage.getItem === 'function') {
        return window.localStorage;
      }
    } catch (e) {}
    return null;
  }

  function defaultNow() {
    return Date.now();
  }

  function emptyState() {
    return {
      v: SCHEMA,
      pin: '',
      scope: 'both',
      stay: false,
      adult: false,
      words: [],
      chans: [],
      groups: [],
      hiddenKeys: []
    };
  }

  function sanitizeScope(value) {
    return (value === 'settings' || value === 'channels') ? value : 'both';
  }

  function cleanNames(value) {
    var out = [];
    var seen = {};
    var i, text, key;
    if (!isArray(value)) { return out; }
    for (i = 0; i < value.length; i++) {
      if (typeof value[i] !== 'string') { continue; }
      text = trimText(value[i]);
      if (!text) { continue; }
      key = '%' + caseKey(text);
      if (seen[key] === true) { continue; }
      seen[key] = true;
      out.push(text);
    }
    return out;
  }

  function cleanKeys(value) {
    var out = [];
    var seen = {};
    var i, text, key;
    if (!isArray(value)) { return out; }
    for (i = 0; i < value.length; i++) {
      if (typeof value[i] !== 'string') { continue; }
      text = trimText(value[i]);
      if (!text) { continue; }
      key = '%' + text;
      if (seen[key] === true) { continue; }
      seen[key] = true;
      out.push(text);
    }
    return out;
  }

  function sanitizeState(raw) {
    var state = emptyState();
    if (!isObject(raw)) { return state; }
    if (raw.v !== SCHEMA) return state;
    if (typeof raw.pin === 'string' && /^[0-9a-f]{8}$/.test(raw.pin)) {
      state.pin = raw.pin;
    }
    state.scope = sanitizeScope(raw.scope);
    state.stay = raw.stay === true;
    state.adult = raw.adult === true;
    state.words = cleanNames(raw.words);
    state.chans = cleanNames(raw.chans);
    state.groups = cleanNames(raw.groups);
    state.hiddenKeys = cleanKeys(raw.hiddenKeys);
    return state;
  }

  function loadState(storage, key) {
    var raw = null;
    var parsed;
    if (!storage) { return emptyState(); }
    try {
      raw = storage.getItem(key);
    } catch (e) {
      return emptyState();
    }
    if (typeof raw !== 'string' || !raw) { return emptyState(); }
    try { parsed = JSON.parse(raw); } catch (e2) { return emptyState(); }
    return sanitizeState(parsed);
  }

  function persist(storage, key, state) {
    if (!storage) { return false; }
    try {
      storage.setItem(key, JSON.stringify(state));
      return true;
    } catch (e) {
      return false;
    }
  }

  function buildMatcher(state) {
    var wordRe = null;
    var parts = [];
    var chans = {};
    var groups = {};
    var keys = {};
    var i;
    for (i = 0; i < state.words.length; i++) {
      parts.push(escapeRegExp(state.words[i]));
    }
    if (parts.length) {
      wordRe = new RegExp('(?:^|[^\\w])(?:' + parts.join('|') + ')(?![\\w])', 'i');
    }
    for (i = 0; i < state.chans.length; i++) {
      chans['%' + caseKey(state.chans[i])] = true;
    }
    for (i = 0; i < state.groups.length; i++) {
      groups['%' + caseKey(state.groups[i])] = true;
    }
    for (i = 0; i < state.hiddenKeys.length; i++) {
      keys['%' + trimText(state.hiddenKeys[i])] = true;
    }
    return { wordRe: wordRe, chans: chans, groups: groups, keys: keys };
  }

  function keyOf(channel) {
    if (!channel || typeof channel !== 'object') { return ''; }
    if (typeof channel.key === 'string') { return trimText(channel.key); }
    if (typeof channel.id === 'string') { return trimText(channel.id); }
    if (typeof channel.k === 'string') { return trimText(channel.k); }
    return '';
  }

  function nameOf(channel) {
    if (!channel || typeof channel !== 'object') { return ''; }
    if (typeof channel.name === 'string') { return channel.name; }
    if (typeof channel.n === 'string') { return channel.n; }
    return '';
  }

  function groupOf(channel) {
    if (!channel || typeof channel !== 'object') { return ''; }
    if (typeof channel.group === 'string') { return channel.group; }
    if (typeof channel.g === 'string') { return channel.g; }
    return '';
  }

  function createApi(storage, nowFn) {
    var opts = {
      storage: normalizeStorage(storage),
      now: typeof nowFn === 'function' ? nowFn : defaultNow,
      key: DEFAULT_KEY,
      maxFails: DEFAULT_MAX_FAILS,
      lockoutMs: DEFAULT_LOCKOUT_MS
    };
    var state = loadState(opts.storage, opts.key);
    var unlocked = false;
    var fails = 0;
    var lockUntil = 0;
    var cache = null;

    function safeNow() {
      var t;
      try { t = opts.now(); } catch (e) { t = defaultNow(); }
      if (typeof t !== 'number' || !isFinite(t)) { t = defaultNow(); }
      return t;
    }

    function save() {
      state.v = SCHEMA;
      persist(opts.storage, opts.key, state);
      cache = null;
    }

    function matcher() {
      if (!cache) { cache = buildMatcher(state); }
      return cache;
    }

    function matchesWord(re, text) {
      return !!re && re.test(text);
    }

    function hiddenName(name) {
      var n = trimText(textOf(name));
      if (!n) { return false; }
      return matcher().chans['%' + caseKey(n)] === true;
    }

    function hiddenGroup(group) {
      var g = trimText(textOf(group));
      if (!g) { return false; }
      return matcher().groups['%' + caseKey(g)] === true;
    }

    function hiddenKey(key) {
      var k = trimText(textOf(key));
      if (!k) { return false; }
      return matcher().keys['%' + k] === true;
    }

    function isAdultName(name) {
      var n = textOf(name);
      if (!n) { return false; }
      var m = matcher();
      if (state.adult && ADULT.test(n)) { return true; }
      if (matchesWord(m.wordRe, n)) return true;
      if (hiddenName(n)) { return true; }
      return false;
    }

    function isAdultGroup(group) {
      var g = textOf(group);
      if (!g) { return false; }
      var m = matcher();
      if (state.adult && ADULT.test(g)) { return true; }
      if (matchesWord(m.wordRe, g)) return true;
      if (hiddenGroup(g)) { return true; }
      return false;
    }

    function isAdult(name, group) {
      if (isAdultName(name)) { return true; }
      if (group === undefined || group === null || group === '') { return false; }
      return isAdultGroup(group);
    }

    function isHidden(target) {
      if (typeof target === 'string') { return hiddenKey(target); }
      if (!target || typeof target !== 'object') { return false; }
      var k = keyOf(target);
      if (k && hiddenKey(k)) { return true; }
      var n = nameOf(target);
      if (n && hiddenName(n)) { return true; }
      var g = groupOf(target);
      if (g && hiddenGroup(g)) { return true; }
      return false;
    }

    function isVisible(channel) {
      if (typeof channel === 'string') {
        return !hiddenKey(channel) && !isAdultName(channel);
      }
      if (!channel || typeof channel !== 'object') { return true; }
      if (isHidden(channel)) { return false; }
      if (state.adult && (channel.adult === true || channel.isAdult === true)) {
        return false;
      }
      return !isAdultName(nameOf(channel)) && !isAdultGroup(groupOf(channel));
    }

    function setPin(pin) {
      var value = typeof pin === 'string' ? pin : (typeof pin === 'number' ? String(pin) : '');
      if (!PIN_RE.test(value)) { return false; }
      state.pin = pinHash(value);
      save();
      unlocked = false;
      fails = 0;
      lockUntil = 0;
      return true;
    }

    function clearPin() {
      state.pin = '';
      save();
      unlocked = false;
      fails = 0;
      lockUntil = 0;
      return true;
    }

    function checkPin(pin) {
      if (!state.pin) { return true; }
      if (isLocked()) { return false; }
      var value = typeof pin === 'string' ? pin :
        (typeof pin === 'number' ? String(pin) : '');
      if (pinHash(value) === state.pin) {
        fails = 0;
        if (state.stay) unlocked = true;
        return true;
      }
      fails++;
      if (fails >= opts.maxFails) {
        lockUntil = safeNow() + opts.lockoutMs;
        fails = 0;
      }
      return false;
    }

    function isLocked() {
      return !!state.pin && safeNow() < lockUntil;
    }

    function lockRemaining() {
      if (!isLocked()) { return 0; }
      return Math.ceil((lockUntil - safeNow()) / 1000);
    }

    function unlock() {
      unlocked = true;
      return true;
    }

    function lock() {
      unlocked = false;
      return false;
    }

    function needsPin(kind) {
      if (!state.pin) { return false; }
      if (unlocked) { return false; }
      if (kind === undefined || kind === null) { return true; }
      return state.scope === 'both' || state.scope === kind;
    }

    function options() {
      return {
        key: opts.key,
        scope: state.scope,
        stayUnlocked: state.stay === true,
        adult: !!state.adult,
        words: state.words.slice(),
        hiddenChannels: state.chans.slice(),
        hiddenGroups: state.groups.slice(),
        hiddenKeys: state.hiddenKeys.slice(),
        pinSet: !!state.pin,
        maxFails: opts.maxFails,
        lockoutMs: opts.lockoutMs
      };
    }

    function setOptions(patch) {
      if (!isObject(patch)) { return options(); }
      var reload = false;
      var changed = false;
      var next;

      if (hasOwn(patch, 'storage')) {
        next = normalizeStorage(patch.storage);
        if (next !== opts.storage) {
          opts.storage = next;
          reload = true;
        }
      }
      if (hasOwn(patch, 'key')) {
        next = typeof patch.key === 'string' ? trimText(patch.key) : '';
        if (!next) { next = DEFAULT_KEY; }
        if (next !== opts.key) {
          opts.key = next;
          reload = true;
        }
      }
      if (hasOwn(patch, 'now')) {
        opts.now = typeof patch.now === 'function' ? patch.now : defaultNow;
      }
      if (reload) {
        state = loadState(opts.storage, opts.key);
        cache = null;
        unlocked = false;
        fails = 0;
        lockUntil = 0;
      }
      if (hasOwn(patch, 'scope')) {
        next = sanitizeScope(patch.scope);
        if (next !== state.scope) {
          state.scope = next;
          changed = true;
        }
      }
      if (hasOwn(patch, 'stayUnlocked') || hasOwn(patch, 'stay')) {
        next = hasOwn(patch, 'stayUnlocked') ? !!patch.stayUnlocked : !!patch.stay;
        if (next !== state.stay) {
          state.stay = next;
          changed = true;
        }
      }
      if (hasOwn(patch, 'adult')) {
        if (!!patch.adult !== state.adult) {
          state.adult = !!patch.adult;
          changed = true;
        }
      }
      if (hasOwn(patch, 'words')) {
        state.words = cleanNames(patch.words);
        changed = true;
      }
      if (hasOwn(patch, 'hiddenChannels') || hasOwn(patch, 'chans')) {
        state.chans = cleanNames(hasOwn(patch, 'hiddenChannels') ? patch.hiddenChannels : patch.chans);
        changed = true;
      }
      if (hasOwn(patch, 'hiddenGroups') || hasOwn(patch, 'groups')) {
        state.groups = cleanNames(hasOwn(patch, 'hiddenGroups') ? patch.hiddenGroups : patch.groups);
        changed = true;
      }
      if (hasOwn(patch, 'hiddenKeys')) {
        state.hiddenKeys = cleanKeys(patch.hiddenKeys);
        changed = true;
      }
      if (hasOwn(patch, 'maxFails')) {
        next = Math.floor(Number(patch.maxFails));
        opts.maxFails = (isFinite(next) && next >= 1) ? next : DEFAULT_MAX_FAILS;
      }
      if (hasOwn(patch, 'lockoutMs')) {
        next = Number(patch.lockoutMs);
        opts.lockoutMs = (isFinite(next) && next >= 0) ? next : DEFAULT_LOCKOUT_MS;
      }
      if (changed) { save(); }
      return options();
    }

    return {
      setPin: setPin,
      checkPin: checkPin,
      clearPin: clearPin,
      needsPin: needsPin,
      isLocked: isLocked,
      lockRemaining: lockRemaining,
      unlock: unlock,
      lock: lock,
      isAdult: isAdult,
      isHidden: isHidden,
      isVisible: isVisible,
      setOptions: setOptions,
      options: options
    };
  }

  var api = createApi(defaultStorage(), defaultNow);
  if (root) { root.OrbitParental = api; }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    module.exports._create = createApi;
  }

  /* ------------------------------------------------------------
     Self-test: fake storage + fake clock. --self-test also runs one
     sabotage per behaviour and requires every one to break a check.
     ------------------------------------------------------------ */

  function isSelfTestRun() {
    if (typeof process === 'undefined' || !process.argv) { return false; }
    if (process.argv.indexOf('--self-test') < 0) { return false; }
    if (typeof require !== 'undefined' && require.main && require.main !== module) {
      return false;
    }
    return true;
  }

  function makeStore(initial) {
    var data = {};
    var key;
    if (initial) {
      for (key in initial) {
        if (hasOwn(initial, key)) { data[key] = initial[key]; }
      }
    }
    return {
      getItem: function (name) {
        return hasOwn(data, name) ? data[name] : null;
      },
      setItem: function (name, value) {
        data[name] = String(value);
      },
      removeItem: function (name) {
        delete data[name];
      }
    };
  }

  function makeClock(start) {
    var t = typeof start === 'number' ? start : 1700000000000;
    return {
      now: function () { return t; },
      advance: function (ms) { t = t + ms; }
    };
  }

  function runChecks(create) {
    var checks = 0;
    var failures = [];
    var KEY = 'orbit.parental.v1';

    function ok(condition, label) {
      checks++;
      if (!condition) { failures.push(label); }
    }

    function scenario(label, fn) {
      try {
        fn();
      } catch (e) {
        checks++;
        failures.push(label + ' threw: ' + (e && e.message ? e.message : String(e)));
      }
    }

    function visibleList(api, list) {
      var out = [];
      var i;
      for (i = 0; i < list.length; i++) {
        if (api.isVisible(list[i])) { out.push(list[i]); }
      }
      return out;
    }

    scenario('pin validation', function () {
      var api = create(makeStore(), makeClock().now);
      ok(api.options().pinSet === false, 'pin starts unset');
      ok(api.needsPin('settings') === false, 'no pin gates nothing');
      ok(api.checkPin('0000') === true, 'checkPin is open when no pin is set');
      ok(api.setPin('123') === false, 'rejects three digits');
      ok(api.setPin('12a4') === false, 'rejects non-digits');
      ok(api.setPin('') === false, 'rejects empty pin');
      ok(api.setPin('12345') === false, 'rejects five digits');
      ok(api.setPin('0123') === true, 'accepts four digits with a leading zero');
      ok(api.options().pinSet === true, 'pin reported as set');
      ok(api.needsPin('settings') === true, 'settings gated');
      ok(api.needsPin('channels') === true, 'channels gated');
      ok(api.checkPin('0123') === true, 'correct pin accepted');
      ok(api.checkPin(1234) === false, 'wrong pin rejected');
    });

    scenario('pin hash storage', function () {
      var store = makeStore();
      var api = create(store, makeClock().now);
      ok(api.setPin('0123') === true, 'pin set');
      var raw = store.getItem(KEY);
      ok(typeof raw === 'string' && raw.length > 0, 'state written');
      var doc = JSON.parse(raw);
      ok(doc.v === 1, 'storage carries schema version 1');
      ok(doc.pin !== '0123', 'pin is not stored as plaintext');
      ok(raw.indexOf('"pin":"0123"') < 0, 'raw json holds no plaintext pin');
      ok(/^[0-9a-f]{8}$/.test(doc.pin), 'pin is an 8-char hex hash');
    });

    scenario('lockout after five wrong attempts', function () {
      var clock = makeClock(1000000);
      var api = create(makeStore(), clock.now);
      api.setPin('1234');
      var i;
      for (i = 0; i < 4; i++) { api.checkPin('0000'); }
      ok(api.isLocked() === false, 'not locked after four wrong attempts');
      ok(api.lockRemaining() === 0, 'no lock time before the fifth');
      api.checkPin('0000');
      ok(api.isLocked() === true, 'locked on the fifth wrong attempt');
      ok(api.lockRemaining() === 30, '30 seconds remaining');
      ok(api.checkPin('1234') === false, 'correct pin refused during lockout');
      clock.advance(29000);
      ok(api.isLocked() === true, 'still locked at 29 s');
      ok(api.lockRemaining() === 1, '1 second remaining at 29 s');
      api.checkPin('0000');
      ok(api.lockRemaining() === 1, 'a wrong attempt during lockout does not extend it');
      clock.advance(1000);
      ok(api.isLocked() === false, 'lockout ends at 30 s');
      ok(api.checkPin('1234') === true, 'correct pin accepted after lockout');
    });

    scenario('success resets the failure counter', function () {
      var api = create(makeStore(), makeClock().now);
      api.setPin('1234');
      var i;
      for (i = 0; i < 4; i++) { api.checkPin('0000'); }
      ok(api.checkPin('1234') === true, 'correct pin accepted');
      for (i = 0; i < 4; i++) { api.checkPin('0000'); }
      ok(api.isLocked() === false, 'four fresh wrong attempts do not lock');
      api.checkPin('0000');
      ok(api.isLocked() === true, 'fifth fresh wrong attempt locks');
    });

    scenario('scope settings/channels', function () {
      var api = create(makeStore(), makeClock().now);
      api.setPin('1234');
      api.setOptions({ scope: 'settings' });
      ok(api.options().scope === 'settings', 'scope persisted in options');
      ok(api.needsPin('settings') === true, 'settings gated');
      ok(api.needsPin('channels') === false, 'channels not gated');
      ok(api.needsPin() === true, 'no kind still gated');
      ok(api.checkPin('1234') === true, 'pin accepted');
      ok(api.needsPin('settings') === true, 'without stay the session stays locked');
      api.unlock();
      ok(api.needsPin('settings') === false, 'unlock opens the session');
      api.lock();
      ok(api.needsPin('settings') === true, 'lock closes the session');
      api.setOptions({ scope: 'channels' });
      ok(api.needsPin('settings') === false, 'settings no longer gated');
      ok(api.needsPin('channels') === true, 'channels gated');
      api.setOptions({ scope: 'both' });
      ok(api.needsPin('settings') === true, 'both gated: settings');
      ok(api.needsPin('channels') === true, 'both gated: channels');
      api.setOptions({ scope: 'bogus' });
      ok(api.options().scope === 'both', 'bad scope falls back to both');
    });

    scenario('stay unlocked', function () {
      var store = makeStore();
      var clock = makeClock();
      var api = create(store, clock.now);
      api.setOptions({ stayUnlocked: true });
      api.setPin('1234');
      ok(api.needsPin('settings') === true, 'gated before the pin');
      ok(api.checkPin('1234') === true, 'pin accepted');
      ok(api.needsPin('settings') === false, 'stay unlocks the session');
      var api2 = create(store, clock.now);
      ok(api2.options().stayUnlocked === true, 'stay setting persisted');
      ok(api2.needsPin('settings') === true, 'session unlock is not persisted');

      var api3 = create(makeStore(), clock.now);
      api3.setPin('1234');
      ok(api3.checkPin('1234') === true, 'pin accepted without stay');
      ok(api3.needsPin('settings') === true, 'without stay each entry asks again');
    });

    scenario('storage corruption recovery', function () {
      var store = makeStore();
      store.setItem(KEY, 'not json at all');
      var api = create(store, makeClock().now);
      ok(api.options().pinSet === false, 'invalid json starts clean');
      ok(api.setPin('1234') === true, 'module works after invalid json');
      var rewritten = JSON.parse(store.getItem(KEY));
      ok(rewritten.v === 1, 'recovery rewrites a valid document');
      var api2 = create(store, makeClock().now);
      ok(api2.options().pinSet === true, 'rewritten document loads');
      ok(api2.checkPin('1234') === true, 'rewritten pin checks out');

      var versioned = makeStore();
      versioned.setItem(KEY, JSON.stringify({ v: 2, adult: true, words: ['x'] }));
      var api3 = create(versioned, makeClock().now);
      ok(api3.options().adult === false, 'foreign schema version is discarded');
      ok(api3.options().words.length === 0, 'foreign words are discarded');

      var arrayStore = makeStore();
      arrayStore.setItem(KEY, '[1,2,3]');
      var api4 = create(arrayStore, makeClock().now);
      ok(api4.options().pinSet === false, 'array document is discarded');
      ok(api4.setPin('1234') === true, 'array document recovers');

      var typed = makeStore();
      typed.setItem(KEY, JSON.stringify({
        v: 1,
        scope: 'weird',
        words: 'no',
        chans: [1, 'ok', null],
        groups: { a: 1 },
        hiddenKeys: [2, 'k', 'k'],
        adult: 'yes',
        stay: 'yes'
      }));
      var api5 = create(typed, makeClock().now);
      var o = api5.options();
      ok(o.scope === 'both', 'bad scope sanitized');
      ok(o.adult === false, 'non-boolean adult sanitized');
      ok(o.stayUnlocked === false, 'non-boolean stay sanitized');
      ok(o.words.length === 0, 'non-array words sanitized');
      ok(o.hiddenChannels.length === 1 && o.hiddenChannels[0] === 'ok', 'channel names sanitized');
      ok(o.hiddenGroups.length === 0, 'non-array groups sanitized');
      ok(o.hiddenKeys.length === 1 && o.hiddenKeys[0] === 'k', 'keys sanitized and deduped');

      var plainPin = makeStore();
      plainPin.setItem(KEY, JSON.stringify({ v: 1, pin: '1234' }));
      var api6 = create(plainPin, makeClock().now);
      ok(api6.options().pinSet === false, 'plaintext pin in storage is discarded');
      ok(api6.checkPin('1234') === true, 'discarded pin cannot lock the module');
    });

    scenario('hostile storage', function () {
      var hostile = {
        getItem: function () { throw new Error('blocked'); },
        setItem: function () { throw new Error('blocked'); },
        removeItem: function () { throw new Error('blocked'); }
      };
      var api = create(hostile, makeClock().now);
      ok(api.options().pinSet === false, 'throwing getItem starts clean');
      ok(api.setPin('1234') === true, 'setPin works without writable storage');
      ok(api.checkPin('1234') === true, 'in-memory pin works');
      ok(api.options().pinSet === true, 'state kept in memory');
    });

    scenario('adult regex hits', function () {
      var api = create(makeStore(), makeClock().now);
      api.setOptions({ adult: true });
      var hits = [
        'Adult', 'Adults HD', 'Adultos', 'Adultes', 'Adulti', 'XXX', 'Porn HD',
        'Erotic', 'Erotica 2', 'Sexy', 'Playboy TV', 'Hustler', 'Brazzers',
        'Penthouse', 'Dorcel TV', 'Redlight', 'Vivid TV', 'Vivid Red',
        'Private TV', 'Private Spice', 'Hot Club', 'Venus TV', 'Blue Hustler',
        'For Adults', 'Para Adultos', 'Per Adulti', 'Pour Adultes', '18+', '+18',
        'Эротика', 'Для взрослых', '成人'
      ];
      var i;
      for (i = 0; i < hits.length; i++) {
        ok(api.isAdult(hits[i]) === true, 'adult hit: ' + hits[i]);
      }
      ok(api.isAdult('Porn HD', 'News') === true, 'adult hit through the name');
      ok(api.isAdult('News', 'Adultos') === true, 'adult hit through the group');
      api.setOptions({ adult: false });
      ok(api.isAdult('Porn HD') === false, 'adult off restores adult-named channel');
      ok(api.isVisible({ id: 'p', name: 'Porn HD', group: 'Info' }) === true,
        'adult off makes the channel visible again');
    });

    scenario('adult swim is not adult', function () {
      var api = create(makeStore(), makeClock().now);
      api.setOptions({ adult: true });
      ok(api.isAdult('Adult Swim') === false, 'Adult Swim does not match');
      ok(api.isAdult('Adult Swim HD') === false, 'Adult Swim HD does not match');
      ok(api.isAdult('ADULT SWIM') === false, 'Adult Swim is case-insensitive safe');
      ok(api.isAdult('Adult Swim 2') === false, 'Adult Swim 2 does not match');
      ok(api.isAdult('Adulting') === false, 'Adulting does not match');
      ok(api.isAdult('Adult') === true, 'plain Adult still matches');
      ok(api.isAdult('Adult Swim', 'Adult') === true, 'adult group still matches');
      var names = [
        'Discovery Channel', 'National Geographic', 'Cartoon Network',
        'Nickelodeon', 'Кино', 'Спорт', 'Матч ТВ', 'НТВ', 'TV 1000',
        'Studio 18', 'Private Practice', 'Vivid Entertainment', 'Swim'
      ];
      var i;
      for (i = 0; i < names.length; i++) {
        ok(api.isAdult(names[i]) === false, 'not adult: ' + names[i]);
      }
      ok(api.isVisible({ id: 'as', name: 'Adult Swim', group: 'Kids' }) === true,
        'Adult Swim stays visible');
    });

    scenario('user words', function () {
      var api = create(makeStore(), makeClock().now);
      api.setOptions({ words: ['kino', 'Спорт', 'a.b'] });
      ok(api.isAdult('Kino Plus') === true, 'english word matches');
      ok(api.isAdult('Kinopoisk') === false, 'word does not match inside another word');
      ok(api.isAdult('Матч Спорт') === true, 'russian word matches');
      ok(api.isAdult('Спорт1') === false, 'russian word respects the trailing boundary');
      ok(api.isAdult('Спорт HD') === true, 'russian word followed by space matches');
      ok(api.isAdult('a.b TV') === true, 'regex characters are escaped and match literally');
      ok(api.isAdult('axb TV') === false, 'escaped dot does not act as a wildcard');
      ok(api.isAdult('Discovery', 'Спорт HD') === true, 'user word matches a group');
      var o = api.setOptions({ words: [' x ', 'x', ''] });
      ok(o.words.length === 1 && o.words[0] === 'x', 'words are trimmed and deduped');
      ok(api.isAdult('X Files') === true, 'trimmed single-letter word matches');
      ok(api.isAdult('Xylophone') === false, 'single-letter word respects boundaries');
    });

    scenario('hidden channel and group names', function () {
      var api = create(makeStore(), makeClock().now);
      api.setOptions({ hiddenChannels: ['Secret Room'], hiddenGroups: ['Adults'] });
      ok(api.isAdult('Secret Room') === true, 'hidden channel name matches');
      ok(api.isVisible({ id: 'a', name: 'Secret Room' }) === false,
        'hidden channel name is invisible');
      ok(api.isVisible({ id: 'b', name: 'News', group: 'Info' }) === true,
        'unrelated channel stays visible');
      ok(api.isVisible({ id: 'c', name: 'Discovery', group: 'Adults' }) === false,
        'hidden group hides its channels');
      ok(api.isVisible({ id: 'c2', name: 'Discovery', group: 'adults' }) === false,
        'group match is case-insensitive');
      ok(api.isAdult('Discovery', 'Adults') === true, 'hidden group matches in isAdult');
      api.setOptions({ hiddenChannels: [] });
      ok(api.isVisible({ id: 'a', name: 'Secret Room' }) === true,
        'removing a hidden name restores the channel');
      ok(api.isVisible({ id: 'c', name: 'Discovery', group: 'Adults' }) === false,
        'the group stays hidden');
    });

    scenario('hidden key and group precedence', function () {
      var api = create(makeStore(), makeClock().now);
      api.setOptions({ hiddenKeys: ['ch7'], hiddenGroups: ['News'] });
      ok(api.isHidden('ch7') === true, 'key string is hidden');
      ok(api.isVisible({ id: 'ch7', name: 'News', group: 'Info' }) === false,
        'hidden key hides the channel');
      ok(api.isVisible({ id: 'ch8', name: 'News', group: 'News' }) === false,
        'hidden group hides the channel');
      ok(api.isVisible({ id: 'ch9', name: 'News', group: 'Info' }) === true,
        'neither rule hits the third channel');
      ok(api.isVisible({ k: 'ch7', n: 'News', g: 'Info' }) === false,
        'TiviBro field aliases k/n/g work');
      api.setOptions({ hiddenGroups: [] });
      ok(api.isVisible({ id: 'ch8', name: 'News', group: 'News' }) === true,
        'removing the group restores its channels');
      ok(api.isVisible({ id: 'ch7', name: 'News', group: 'Info' }) === false,
        'the individual key hide survives group removal');
      api.setOptions({ hiddenKeys: [] });
      ok(api.isVisible({ id: 'ch7', name: 'News', group: 'Info' }) === true,
        'removing the key restores the channel');
    });

    scenario('loosening the filter restores everything', function () {
      var api = create(makeStore(), makeClock().now);
      var list = [
        { id: '1', name: 'Porn HD', group: 'Adult' },
        { id: '2', name: 'News', group: 'Info' }
      ];
      var snapshot = JSON.stringify(list);
      api.setOptions({ adult: true });
      ok(visibleList(api, list).length === 1, 'adult filter hides one channel');
      ok(api.isVisible({ id: '3', name: 'Doc', adult: true }) === false,
        'provider adult flag hides while the adult filter is on');
      api.setOptions({ adult: false });
      ok(visibleList(api, list).length === 2, 'loosening restores both channels');
      ok(api.isVisible({ id: '3', name: 'Doc', adult: true }) === true,
        'provider adult flag is inert when the filter is off');
      ok(JSON.stringify(list) === snapshot, 'the caller list is never mutated');
    });

    scenario('options round-trip and persistence', function () {
      var store = makeStore();
      var clock = makeClock();
      var api = create(store, clock.now);
      var o = api.setOptions({
        adult: true,
        scope: 'channels',
        stayUnlocked: true,
        words: ['x'],
        hiddenChannels: ['Chan'],
        hiddenGroups: ['Grp'],
        hiddenKeys: ['k1'],
        maxFails: 3,
        lockoutMs: 1000
      });
      ok(o.adult === true, 'options adult round-trips');
      ok(o.scope === 'channels', 'options scope round-trips');
      ok(o.stayUnlocked === true, 'options stayUnlocked round-trips');
      ok(o.words.length === 1 && o.words[0] === 'x', 'options words round-trip');
      ok(o.hiddenChannels.length === 1 && o.hiddenChannels[0] === 'Chan',
        'options hiddenChannels round-trip');
      ok(o.hiddenGroups.length === 1 && o.hiddenGroups[0] === 'Grp',
        'options hiddenGroups round-trip');
      ok(o.hiddenKeys.length === 1 && o.hiddenKeys[0] === 'k1',
        'options hiddenKeys round-trip');
      ok(o.maxFails === 3, 'options maxFails round-trips');
      ok(o.lockoutMs === 1000, 'options lockoutMs round-trips');
      ok(o.pinSet === false, 'options pinSet reports no pin');
      o.words.push('mutated');
      o.hiddenKeys.push('mutated');
      ok(api.options().words.length === 1, 'options returns a defensive words copy');
      ok(api.options().hiddenKeys.length === 1, 'options returns a defensive keys copy');
      var api2 = create(store, clock.now);
      var o2 = api2.options();
      ok(o2.adult === true, 'adult persisted');
      ok(o2.scope === 'channels', 'scope persisted');
      ok(o2.stayUnlocked === true, 'stayUnlocked persisted');
      ok(o2.words.length === 1 && o2.words[0] === 'x', 'words persisted');
      ok(o2.hiddenChannels[0] === 'Chan', 'hidden channels persisted');
      ok(o2.hiddenGroups[0] === 'Grp', 'hidden groups persisted');
      ok(o2.hiddenKeys[0] === 'k1', 'hidden keys persisted');
    });

    scenario('storage switch and aliases', function () {
      var storeA = makeStore();
      var storeB = makeStore();
      var clock = makeClock();
      var apiA = create(storeA, clock.now);
      ok(apiA.setPin('1234') === true, 'pin set in storage A');
      ok(create(storeB, clock.now).options().pinSet === false, 'storage B is empty');
      var switched = apiA.setOptions({ storage: storeB });
      ok(switched.pinSet === false, 'switching storage reloads that storage');
      ok(apiA.checkPin('1234') === true, 'no pin in storage B');
      switched = apiA.setOptions({ storage: storeA });
      ok(switched.pinSet === true, 'switching back reloads the pin');
      var aliased = apiA.setOptions({ chans: ['C'], groups: ['G'] });
      ok(aliased.hiddenChannels.length === 1 && aliased.hiddenChannels[0] === 'C',
        'chans alias maps to hiddenChannels');
      ok(aliased.hiddenGroups.length === 1 && aliased.hiddenGroups[0] === 'G',
        'groups alias maps to hiddenGroups');
    });

    scenario('clock injection through setOptions', function () {
      var store = makeStore();
      var clock = makeClock(5000000);
      var api = create(store, null);
      api.setOptions({ now: clock.now });
      api.setPin('1234');
      var i;
      for (i = 0; i < 5; i++) { api.checkPin('0000'); }
      ok(api.isLocked() === true, 'fake clock sees the lockout');
      ok(api.lockRemaining() === 30, 'fake clock reports 30 s');
      clock.advance(30000);
      ok(api.isLocked() === false, 'fake clock advances past the lockout');
      ok(api.checkPin('1234') === true, 'pin accepted after fake-clock lockout');
    });

    scenario('clear pin', function () {
      var api = create(makeStore(), makeClock().now);
      api.setPin('1234');
      ok(api.clearPin() === true, 'clearPin succeeds');
      ok(api.options().pinSet === false, 'pin reported cleared');
      ok(api.needsPin('settings') === false, 'cleared pin gates nothing');
      ok(api.checkPin('0000') === true, 'checkPin is open again');
      ok(api.setPin('4321') === true, 'a new pin can be set again');
      ok(api.checkPin('4321') === true, 'the new pin works');
    });

    return { checks: checks, failures: failures };
  }

  function runSelfTest() {
    var fs = require('fs');
    var vm = require('vm');
    var source = fs.readFileSync(__filename, 'utf8');
    var result = runChecks(createApi);
    var ok = true;
    var i;
    for (i = 0; i < result.failures.length; i++) {
      console.log('FAIL ' + result.failures[i]);
    }
    console.log('checks: ' + (result.checks - result.failures.length) + '/' + result.checks + ' passed');
    if (result.failures.length) { ok = false; }

    var sabotages = [
      {
        name: 'pin stored as plaintext',
        needle: 'state.pin = pinHash(value);',
        replacement: 'state.pin = value;'
      },
      {
        name: 'lockout threshold',
        needle: 'if (fails >= opts.maxFails) {',
        replacement: 'if (fails > opts.maxFails) {'
      },
      {
        name: 'lockout duration',
        needle: 'lockUntil = safeNow() + opts.lockoutMs;',
        replacement: 'lockUntil = safeNow() + 1000;'
      },
      {
        name: 'json parse recovery',
        needle: '} catch (e2) { return emptyState(); }',
        replacement: '} catch (e2) { throw e2; }'
      },
      {
        name: 'schema version check',
        needle: 'if (raw.v !== SCHEMA) return state;',
        replacement: 'if (false) return state;'
      },
      {
        name: 'adult swim guard',
        needle: '(?!\\s*swim)',
        replacement: ''
      },
      {
        name: 'russian adult word',
        needle: '|эрот|',
        replacement: '|erotika|'
      },
      {
        name: 'english adult word',
        needle: '|sexy|',
        replacement: '|sexyqq|'
      },
      {
        name: 'user words',
        needle: 'if (matchesWord(m.wordRe, n)) return true;',
        replacement: 'if (false) return true;'
      },
      {
        name: 'hidden channel names',
        needle: "return matcher().chans['%' + caseKey(n)] === true;",
        replacement: 'return false;'
      },
      {
        name: 'hidden group names',
        needle: "return matcher().groups['%' + caseKey(g)] === true;",
        replacement: 'return false;'
      },
      {
        name: 'hidden channel keys',
        needle: "return matcher().keys['%' + k] === true;",
        replacement: 'return false;'
      },
      {
        name: 'options adult flag',
        needle: 'adult: !!state.adult,',
        replacement: 'adult: false,'
      },
      {
        name: 'pin scope',
        needle: "return state.scope === 'both' || state.scope === kind;",
        replacement: 'return true;'
      },
      {
        name: 'stay unlocked',
        needle: 'if (state.stay) unlocked = true;',
        replacement: 'unlocked = true;'
      },
      {
        name: 'settings persistence',
        needle: 'persist(opts.storage, opts.key, state);',
        replacement: 'persist(null, opts.key, state);'
      }
    ];

    function factoryFor(mutantApi) {
      return function (storage, now) {
        return mutantApi._create(storage, now);
      };
    }

    for (i = 0; i < sabotages.length; i++) {
      var item = sabotages[i];
      var mutantSource = source.replace(item.needle, item.replacement);
      if (mutantSource === source) {
        console.log('FAIL sabotage "' + item.name + '": pattern not found');
        ok = false;
        continue;
      }
      var sandbox = {
        window: {},
        module: { exports: {} },
        exports: {},
        console: { log: function () {}, error: function () {} }
      };
      var mutantApi = null;
      try {
        vm.runInNewContext(mutantSource, sandbox, { filename: 'parental-sabotage.js' });
        mutantApi = sandbox.module.exports;
      } catch (e) {
        console.log('FAIL sabotage "' + item.name + '": mutant threw on load');
        ok = false;
        continue;
      }
      if (!mutantApi || typeof mutantApi._create !== 'function') {
        console.log('FAIL sabotage "' + item.name + '": mutant has no factory');
        ok = false;
        continue;
      }
      var mutantResult = runChecks(factoryFor(mutantApi));
      if (mutantResult.failures.length) {
        console.log('PASS sabotage "' + item.name + '" killed by: ' + mutantResult.failures[0]);
      } else {
        console.log('FAIL sabotage "' + item.name + '": survived all ' +
          mutantResult.checks + ' checks');
        ok = false;
      }
    }

    console.log(ok ? 'SELF-TEST PASS' : 'SELF-TEST FAIL');
    if (!ok) { process.exit(1); }
  }

  if (isSelfTestRun()) {
    runSelfTest();
  }
}(typeof window !== 'undefined' ? window : null));
