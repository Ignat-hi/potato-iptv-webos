/* ============================================================
   js/keys.js — Orbit IPTV: remote key handling, OK-hold, screen stack.
   Target: LG webOS 3.0 (Chromium 38). Strict ES5, one global, no dependencies.

   Ported from APL-TV, app/js/nav.js (14,751 B), commit
   56127944fb38f2f57a63ef5299f2ffd2561054df (main), MIT:
   https://github.com/Knikt/APL-TV

   Original copyright and licence text:

     MIT License

     Copyright (c) 2026 Knikt (Gero Corp.)

     Permission is hereby granted, free of charge, to any person obtaining a copy
     of this software and associated documentation files (the "Software"), to deal
     in the Software without restriction, including without limitation the rights
     to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
     copies of the Software, and to permit persons to whom the Software is
     furnished to do so, subject to the following conditions:

     The above copyright notice and this permission notice shall be included in all
     copies or substantial portions of the Software.

     THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
     IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
     FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
     AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
     LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
     OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
     SOFTWARE.

   MODIFIED for Orbit IPTV by the Potato IPTV port (2026-12-07). Changes:
   app-specific TV.sound / TV.lift / TV.calm / TV.later / TV.mark / TV.perf /
   TV.DEV hooks removed; the global window listeners became pure
   handleKeyDown(e) / handleKeyUp(e) plus an optional attach(doc); clock and
   timer seams added for tests; the 2 s channel-number digit buffer added;
   reset() and popNav() without an argument added. See
   docs/research/port-notices/keys.md for the full notice.

   API (window.OrbitKeys):

     KEY            { LEFT:37, UP:38, RIGHT:39, DOWN:40, ENTER:13,
                      RETURN:461, ESC:27, BACKSPACE:8 }
     TIMING         { ARROW_HOLD_MS:450, ARROW_EVERY_MS:95,
                      REPRESS_GAP_MS:20, HOLD_MIN_MS:250, LONG_MS:600,
                      GAP_MS:45, SWALLOW_MS:450, DIGIT_TIMEOUT_MS:2000 }

     digit(code)            -> 0..9, or -1; top row 48..57, numpad 96..105
     isBack(code)           -> true for 461 / 27 / 8
     counts(e)              -> true when this keydown deserves an action
     isHeld(now?)           -> same key held longer than 450 ms
     pushNav(screen)        -> screen to the top of the stack
     popNav(screen?)        -> remove that screen; no argument removes the top
     topNav()               -> top screen or null
     handleKeyDown(e)       -> true when consumed (the event is prevented)
     handleKeyUp(e)         -> true when consumed
     attach(doc)            -> detach function; installs keydown/keyup, applies
                               the INPUT/TEXTAREA guard, dispatches to topNav()
     swallowEnter()         -> drop the OK that closes the system keyboard
     createDigits(options)  -> channel-number buffer with a 2 s timeout:
                               feed(code, now?) -> string of digits, or null
                               value() -> number or null
                               peek()  -> string
                               flush() -> number or null, clears without expiry
                               clear()
                               options: { timeoutMs, onExpire(value, digits),
                                          now, setTimeout, clearTimeout }
     reset()                -> clear counters, the hold and the screen stack
     Nav                    -> geometric focus helper for small sets:
                               new Nav({ onFocus, onSelect, onBack, onEdge,
                                         onKey, onLongPress, canHold, cross })
                               setTiles(tiles, keep?), current(), focus(i),
                               blur(), refocus(), neighbour(dir), move(dir),
                               ok(), key(code, e), longOk(), canHold()
     setClock(fn) / setTimers(set, clear) -> test seams, not needed by the app

   Screen contract (a screen is pushed with pushNav): key(code, e) and,
   optionally, ok(), longOk(), canHold(), onHoldStart(). Only the top screen
   receives keys. ENTER bypasses counts(); a screen with longOk() and a
   passing canHold() gets holdStart on ENTER down, ok() on short release and
   longOk() after 600 ms.

   Checks:  node js/keys.js --self-test
   ============================================================ */
(function (root) {
  'use strict';

  var KEY = {
    LEFT: 37,
    UP: 38,
    RIGHT: 39,
    DOWN: 40,
    ENTER: 13,
    RETURN: 461,
    ESC: 27,
    BACKSPACE: 8
  };

  /* APL-TV nav.js constants, kept verbatim. */
  var ARROW_HOLD_MS = 450;   /* a held arrow acts only after this long */
  var ARROW_EVERY_MS = 95;   /* held-arrow step interval */
  var REPRESS_GAP_MS = 20;   /* keyup->keydown gap of the remote's double event */
  var HOLD_MIN_MS = 250;     /* a "repeat" this young is a new deliberate press */
  var LONG_MS = 600;         /* OK held this long = longOk() */
  var GAP_MS = 45;           /* keyup wait before a short OK is committed */
  var SWALLOW_MS = 450;      /* swallow window after the system keyboard closes */
  var DIGIT_TIMEOUT_MS = 2000; /* channel-number entry: 2 s per number */

  var lastKey = 0;
  var pressedAt = 0;
  var actedAt = 0;
  var releasedAt = 0;
  var downAt = 0;
  var keyDown = false;
  var upAt = 0;
  var seenKeyUp = false;
  var swallowEnter = 0;
  var hold = null;
  var stack = [];

  /* Clock and timer seams. The module defaults to the real ones; the
     self-test and embedders may replace them. */
  var defaultNow = function () { return Date.now(); };
  var nowMs = defaultNow;
  var setTimer = function (fn, ms) { return setTimeout(fn, ms); };
  var clearTimer = function (id) { clearTimeout(id); };

  function isArrow(c) {
    return c >= KEY.LEFT && c <= KEY.DOWN;
  }

  function isBack(c) {
    return c === KEY.RETURN || c === KEY.ESC || c === KEY.BACKSPACE;
  }

  function digit(c) {
    if (c >= 48 && c <= 57) { return c - 48; }
    if (c >= 96 && c <= 105) { return c - 96; }
    return -1;
  }

  function codeOf(e) {
    return (e && (e.keyCode || e.which)) || 0;
  }

  /* One press = one action. LG remotes send repeats and "released, pressed"
     pairs on a single slightly long press; those only count after 450 ms,
     at a steady pace, and only for the arrows. */
  function counts(e) {
    var code = codeOf(e);
    var now = (e && e.timeStamp) || nowMs();
    var repeat = code === lastKey && (e.repeat || now - releasedAt < REPRESS_GAP_MS);
    if (repeat && !e.repeat && now - pressedAt < HOLD_MIN_MS) { repeat = false; }
    keyDown = true;
    if (!repeat) {
      lastKey = code;
      pressedAt = now;
      actedAt = now;
      downAt = nowMs();
      return true;
    }
    if (!isArrow(code) || now - pressedAt < ARROW_HOLD_MS || now - actedAt < ARROW_EVERY_MS) {
      return false;
    }
    actedAt = now;
    return true;
  }

  /* Held = the same key kept down for more than 450 ms, with a 60 ms grace
     after release. Wall clock only: event timeStamp counts from page start. */
  function isHeld(now) {
    var t = (typeof now === 'number') ? now : nowMs();
    return (keyDown || t - upAt < 60) && t - downAt > ARROW_HOLD_MS;
  }

  function prevent(e) {
    if (!e) { return; }
    if (e.preventDefault) { e.preventDefault(); }
    e.returnValue = false;
  }

  function okShort(scr) {
    if (!scr) { return; }
    if (typeof scr.ok === 'function') { scr.ok(); }
    else if (typeof scr.key === 'function') { scr.key(KEY.ENTER); }
  }

  /* ---------- OK held ---------- */
  function holdStart(scr) {
    if (!scr) { return; }
    if (hold) {
      hold.rep = true;
      if (hold.release) { clearTimer(hold.release); hold.release = null; }
      if (nowMs() - hold.at >= HOLD_MIN_MS) { holdFire(); }
      return;
    }
    var h = { scr: scr, rep: false, release: null, at: nowMs(), timer: 0 };
    hold = h;
    if (typeof scr.onHoldStart === 'function') { scr.onHoldStart(); }
    h.timer = setTimer(function () {
      if (hold !== h) { return; }
      if (h.release && !h.rep) { return; }
      if (!h.rep && !seenKeyUp) { hold = null; okShort(h.scr); return; }
      holdFire();
    }, LONG_MS);
  }

  function holdFire() {
    var h = hold;
    if (!h) { return false; }
    clearTimer(h.timer);
    if (h.release) { clearTimer(h.release); }
    hold = null;
    if (topNav() !== h.scr) { return false; }
    swallowEnter = nowMs();
    if (typeof h.scr.longOk === 'function') { h.scr.longOk(); }
    return true;
  }

  function holdEnd() {
    var h = hold;
    if (!h) { return false; }
    clearTimer(h.timer);
    if (h.release) { clearTimer(h.release); }
    hold = null;
    if (topNav() !== h.scr) { return false; }
    okShort(h.scr);
    return true;
  }

  /* ---------- screen stack ---------- */
  function topNav() {
    return stack[stack.length - 1] || null;
  }

  function pushNav(s) {
    var i = stack.indexOf(s);
    if (i !== -1) { stack.splice(i, 1); }
    stack.push(s);
    return s;
  }

  function popNav(s) {
    if (typeof s === 'undefined') {
      if (!stack.length) { return false; }
      stack.pop();
      return true;
    }
    var i = stack.indexOf(s);
    if (i === -1) { return false; }
    stack.splice(i, 1);
    return true;
  }

  /* The OK that closed the TV's own keyboard is not an OK for the page
     behind it. */
  function swallowEnterNow() {
    swallowEnter = nowMs();
  }

  /* ---------- key pipeline ---------- */
  function handleKeyDown(e) {
    if (!e) { return false; }
    var code = codeOf(e);
    if (code !== KEY.ENTER && !counts(e)) {
      prevent(e);
      return true;
    }
    if (code === KEY.ENTER && swallowEnter) {
      if (nowMs() - swallowEnter < SWALLOW_MS) {
        swallowEnter = nowMs();
        prevent(e);
        return true;
      }
      swallowEnter = 0;
    }
    var s = topNav();
    if (!s) { return false; }
    prevent(e);
    if (code === KEY.ENTER) {
      var canHold = (typeof s.canHold === 'function') ? s.canHold() : true;
      if (typeof s.longOk === 'function' && canHold) {
        holdStart(s);
        return true;
      }
      if (!e.repeat) { okShort(s); }
      return true;
    }
    if (typeof s.key === 'function') { s.key(code, e); }
    return true;
  }

  function handleKeyUp(e) {
    if (!e) { return false; }
    var code = codeOf(e);
    var now = e.timeStamp || nowMs();
    if (code === lastKey) {
      releasedAt = now;
      keyDown = false;
      upAt = nowMs();
    }
    if (code !== KEY.ENTER) { return false; }
    seenKeyUp = true;
    if (swallowEnter && nowMs() - swallowEnter < SWALLOW_MS) {
      swallowEnter = nowMs();
      return true;
    }
    swallowEnter = 0;
    if (hold) {
      var h = hold;
      if (h.release) { clearTimer(h.release); }
      h.release = setTimer(function () {
        if (hold === h) { holdEnd(); }
      }, GAP_MS);
    }
    return false;
  }

  function attach(doc) {
    var target = doc || (typeof document !== 'undefined' ? document : null);
    if (!target || typeof target.addEventListener !== 'function') { return null; }
    function onDown(e) {
      var ae = target.activeElement;
      if (ae && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA')) { return; }
      handleKeyDown(e);
    }
    function onUp(e) {
      handleKeyUp(e);
    }
    target.addEventListener('keydown', onDown, false);
    target.addEventListener('keyup', onUp, false);
    return function () {
      if (typeof target.removeEventListener === 'function') {
        target.removeEventListener('keydown', onDown, false);
        target.removeEventListener('keyup', onUp, false);
      }
    };
  }

  /* ---------- geometric focus for small sets ---------- */
  function Nav(opts) {
    opts = opts || {};
    this.tiles = [];
    this.index = -1;
    this.onFocus = opts.onFocus || function () {};
    this.onSelect = opts.onSelect || function () {};
    this.onBack = opts.onBack || function () {};
    this.onEdge = opts.onEdge || function () {};
    this.onKey = opts.onKey || null;
    this.onLongPress = opts.onLongPress || null;
    this.cross = typeof opts.cross === 'number' ? opts.cross : 3;
    if (this.onLongPress) {
      var self = this;
      this.longOk = function () {
        if (self.current()) { self.onLongPress(self.index, self.current()); }
      };
      this.canHold = opts.canHold ? function () { return opts.canHold(self.index); } : null;
    }
  }

  Nav.prototype.setTiles = function (tiles, keep) {
    var prev = this.current();
    if (prev && prev.classList) { prev.classList.remove('is-focused'); }
    this.tiles = tiles || [];
    var i = typeof keep === 'number' ? keep :
      (keep && this.index >= 0 ? Math.min(this.index, this.tiles.length - 1) : 0);
    this.index = -1;
    if (this.tiles.length) {
      this.focus(Math.max(0, Math.min(i, this.tiles.length - 1)));
    }
  };

  Nav.prototype.current = function () {
    return this.tiles[this.index] || null;
  };

  Nav.prototype.focus = function (i) {
    if (i < 0 || i >= this.tiles.length) { return; }
    var prev = this.tiles[this.index];
    if (prev && prev.classList) { prev.classList.remove('is-focused'); }
    this.index = i;
    var el = this.tiles[i];
    if (!el) { return; }
    if (el.classList) { el.classList.add('is-focused'); }
    this.onFocus(i, el);
  };

  Nav.prototype.blur = function () {
    var c = this.current();
    if (c && c.classList) { c.classList.remove('is-focused'); }
  };

  Nav.prototype.refocus = function () {
    var c = this.current();
    if (c) {
      if (c.classList) { c.classList.add('is-focused'); }
      this.onFocus(this.index, c);
    }
  };

  function box(el) {
    if (!el || typeof el.getBoundingClientRect !== 'function') { return null; }
    var r = el.getBoundingClientRect();
    return {
      l: r.left,
      r: r.right,
      t: r.top,
      b: r.bottom,
      x: r.left + r.width / 2,
      y: r.top + r.height / 2
    };
  }

  function gap(p, a, b) {
    return p < a ? a - p : (p > b ? p - b : 0);
  }

  Nav.prototype.neighbour = function (dir) {
    var from = this.current();
    if (!from) { return -1; }
    var a = box(from);
    if (!a) { return -1; }
    var best = -1;
    var bestScore = Infinity;
    for (var i = 0; i < this.tiles.length; i += 1) {
      if (i === this.index) { continue; }
      var c = box(this.tiles[i]);
      if (!c) { continue; }
      var dx = c.x - a.x;
      var dy = c.y - a.y;
      var ok = false;
      var primary = 0;
      var cross = 0;
      switch (dir) {
        case 'left':
          ok = dx < -4;
          primary = -dx;
          cross = gap(a.y, c.t, c.b) * this.cross + Math.abs(dy) * 0.3;
          break;
        case 'right':
          ok = dx > 4;
          primary = dx;
          cross = gap(a.y, c.t, c.b) * this.cross + Math.abs(dy) * 0.3;
          break;
        case 'up':
          ok = dy < -4;
          primary = -dy;
          cross = gap(a.x, c.l, c.r) * this.cross + Math.abs(dx) * 0.3;
          break;
        case 'down':
          ok = dy > 4;
          primary = dy;
          cross = gap(a.x, c.l, c.r) * this.cross + Math.abs(dx) * 0.3;
          break;
        default:
          ok = false;
      }
      if (!ok) { continue; }
      var score = primary + cross;
      if (score < bestScore) {
        bestScore = score;
        best = i;
      }
    }
    return best;
  };

  Nav.prototype.move = function (dir) {
    var n = this.neighbour(dir);
    if (n !== -1) {
      this.focus(n);
      return true;
    }
    this.onEdge(dir);
    return false;
  };

  Nav.prototype.ok = function () {
    if (this.current()) { this.onSelect(this.index, this.current()); }
  };

  Nav.prototype.key = function (code, e) {
    if (this.onKey && this.onKey(code, e) === true) { return; }
    switch (code) {
      case KEY.LEFT: this.move('left'); break;
      case KEY.RIGHT: this.move('right'); break;
      case KEY.UP: this.move('up'); break;
      case KEY.DOWN: this.move('down'); break;
      default: if (isBack(code)) { this.onBack(); }
    }
  };

  /* ---------- channel-number digit buffer ---------- */
  function createDigits(options) {
    var opts = (options && typeof options === 'object') ? options : {};
    var timeout = (typeof opts.timeoutMs === 'number' && isFinite(opts.timeoutMs) &&
      opts.timeoutMs > 0) ? opts.timeoutMs : DIGIT_TIMEOUT_MS;
    var clock = (typeof opts.now === 'function') ? opts.now : nowMs;
    var arm = (typeof opts.setTimeout === 'function') ? opts.setTimeout : setTimer;
    var disarm = (typeof opts.clearTimeout === 'function') ? opts.clearTimeout : clearTimer;
    var onExpire = (typeof opts.onExpire === 'function') ? opts.onExpire : null;
    var digits = '';
    var lastAt = 0;
    var timer = null;

    function cancel() {
      if (timer !== null) {
        disarm(timer);
        timer = null;
      }
    }

    function value() {
      return digits === '' ? null : parseInt(digits, 10);
    }

    function expire() {
      timer = null;
      var v = value();
      var d = digits;
      digits = '';
      lastAt = 0;
      if (onExpire && d !== '') { onExpire(v, d); }
    }

    function feed(code, at) {
      var d = digit(code);
      if (d < 0) { return null; }
      var t = (typeof at === 'number' && isFinite(at)) ? at : clock();
      if (digits !== '' && t - lastAt >= timeout) {
        cancel();
        digits = '';
      }
      digits += String(d);
      lastAt = t;
      cancel();
      timer = arm(expire, timeout);
      return digits;
    }

    function flush() {
      cancel();
      var v = value();
      digits = '';
      lastAt = 0;
      return v;
    }

    function clear() {
      cancel();
      digits = '';
      lastAt = 0;
    }

    return {
      timeoutMs: timeout,
      feed: feed,
      value: value,
      peek: function () { return digits; },
      flush: flush,
      clear: clear
    };
  }

  function reset() {
    lastKey = 0;
    pressedAt = 0;
    actedAt = 0;
    releasedAt = 0;
    downAt = 0;
    keyDown = false;
    upAt = 0;
    seenKeyUp = false;
    swallowEnter = 0;
    if (hold) {
      clearTimer(hold.timer);
      if (hold.release) { clearTimer(hold.release); }
      hold = null;
    }
    stack.length = 0;
  }

  function setClock(fn) {
    nowMs = (typeof fn === 'function') ? fn : defaultNow;
  }

  function setTimers(set, clear) {
    setTimer = (typeof set === 'function') ? set :
      function (fn, ms) { return setTimeout(fn, ms); };
    clearTimer = (typeof clear === 'function') ? clear :
      function (id) { clearTimeout(id); };
  }

  var OrbitKeys = {
    KEY: KEY,
    TIMING: {
      ARROW_HOLD_MS: ARROW_HOLD_MS,
      ARROW_EVERY_MS: ARROW_EVERY_MS,
      REPRESS_GAP_MS: REPRESS_GAP_MS,
      HOLD_MIN_MS: HOLD_MIN_MS,
      LONG_MS: LONG_MS,
      GAP_MS: GAP_MS,
      SWALLOW_MS: SWALLOW_MS,
      DIGIT_TIMEOUT_MS: DIGIT_TIMEOUT_MS
    },
    digit: digit,
    isBack: isBack,
    counts: counts,
    isHeld: isHeld,
    pushNav: pushNav,
    popNav: popNav,
    topNav: topNav,
    handleKeyDown: handleKeyDown,
    handleKeyUp: handleKeyUp,
    attach: attach,
    swallowEnter: swallowEnterNow,
    createDigits: createDigits,
    reset: reset,
    setClock: setClock,
    setTimers: setTimers,
    Nav: Nav
  };

  root.OrbitKeys = OrbitKeys;

  /* ============================================================
     Self-test: node js/keys.js --self-test
     Pure: fake events, fake clock, fake timers, fake document.
     ============================================================ */

  var stChecks = 0;
  var stPassed = 0;
  var stFailed = 0;
  var stFailures = [];
  var stClock = null;

  function check(label, ok, detail) {
    stChecks += 1;
    if (ok) {
      stPassed += 1;
      return true;
    }
    stFailed += 1;
    stFailures.push(label + (detail ? ' -> ' + detail : ''));
    return false;
  }

  function same(label, actual, expected) {
    var a = JSON.stringify(actual);
    var e = JSON.stringify(expected);
    return check(label, a === e, 'expected ' + e + ', got ' + a);
  }

  function truthy(label, value) {
    return check(label, !!value, 'got ' + JSON.stringify(value));
  }

  function FakeClock(start) {
    this.now = typeof start === 'number' ? start : 1000;
    this.seq = 0;
    this.timers = [];
  }

  FakeClock.prototype.setTimeout = function (fn, ms) {
    this.seq += 1;
    this.timers.push({ id: this.seq, at: this.now + ms, fn: fn });
    return this.seq;
  };

  FakeClock.prototype.clearTimeout = function (id) {
    for (var i = 0; i < this.timers.length; i += 1) {
      if (this.timers[i].id === id) {
        this.timers.splice(i, 1);
        return;
      }
    }
  };

  FakeClock.prototype.advance = function (ms) {
    var target = this.now + ms;
    for (;;) {
      var best = null;
      var i;
      for (i = 0; i < this.timers.length; i += 1) {
        var t = this.timers[i];
        if (t.at <= target && (!best || t.at < best.at ||
          (t.at === best.at && t.id < best.id))) {
          best = t;
        }
      }
      if (!best) { break; }
      for (i = 0; i < this.timers.length; i += 1) {
        if (this.timers[i] === best) {
          this.timers.splice(i, 1);
          break;
        }
      }
      this.now = best.at;
      best.fn();
    }
    this.now = target;
  };

  FakeClock.prototype.count = function () {
    return this.timers.length;
  };

  function setup(start) {
    stClock = new FakeClock(start);
    setClock(function () { return stClock.now; });
    setTimers(function (fn, ms) { return stClock.setTimeout(fn, ms); },
      function (id) { stClock.clearTimeout(id); });
    reset();
  }

  function keyEvent(code, ts, repeat) {
    return {
      keyCode: code,
      which: code,
      timeStamp: typeof ts === 'number' ? ts : 0,
      repeat: !!repeat,
      returnValue: true,
      prevented: false,
      preventDefault: function () { this.prevented = true; }
    };
  }

  function makeScreen(name, options) {
    var opts = options || {};
    var scr = { name: name, calls: [] };
    scr.key = function (code) { scr.calls.push('key:' + code); };
    if (opts.ok !== false) { scr.ok = function () { scr.calls.push('ok'); }; }
    if (opts.long) { scr.longOk = function () { scr.calls.push('long'); }; }
    if (opts.holdStart) { scr.onHoldStart = function () { scr.calls.push('holdStart'); }; }
    if (opts.canHold) { scr.canHold = opts.canHold; }
    return scr;
  }

  function calls(scr) {
    return scr.calls.join(',');
  }

  function makeTile(id, left, top, width, height) {
    var tile = {
      id: id,
      classes: {},
      getBoundingClientRect: function () {
        return {
          left: left,
          top: top,
          width: width,
          height: height,
          right: left + width,
          bottom: top + height
        };
      },
      classList: {
        add: function (name) { tile.classes[name] = true; },
        remove: function (name) { delete tile.classes[name]; }
      },
      has: function (name) { return tile.classes[name] === true; }
    };
    return tile;
  }

  function makeDoc() {
    var listeners = {};
    return {
      activeElement: null,
      addEventListener: function (type, fn) { listeners[type] = fn; },
      removeEventListener: function (type, fn) {
        if (listeners[type] === fn) { delete listeners[type]; }
      },
      has: function (type) { return typeof listeners[type] === 'function'; },
      fire: function (type, event) {
        if (listeners[type]) { listeners[type](event); }
      }
    };
  }

  function testApi() {
    setup(1000);
    truthy('module exposes OrbitKeys', typeof OrbitKeys === 'object' && OrbitKeys !== null);
    var methods = ['counts', 'isHeld', 'pushNav', 'popNav', 'topNav',
      'handleKeyDown', 'handleKeyUp', 'attach', 'swallowEnter', 'reset',
      'createDigits', 'setClock', 'setTimers'];
    var i;
    for (i = 0; i < methods.length; i += 1) {
      check('OrbitKeys.' + methods[i] + ' is a function',
        typeof OrbitKeys[methods[i]] === 'function');
    }
    check('OrbitKeys.Nav is a constructor', typeof OrbitKeys.Nav === 'function');
    same('KEY.LEFT', OrbitKeys.KEY.LEFT, 37);
    same('KEY.UP', OrbitKeys.KEY.UP, 38);
    same('KEY.RIGHT', OrbitKeys.KEY.RIGHT, 39);
    same('KEY.DOWN', OrbitKeys.KEY.DOWN, 40);
    same('KEY.ENTER', OrbitKeys.KEY.ENTER, 13);
    same('KEY.RETURN', OrbitKeys.KEY.RETURN, 461);
    same('KEY.ESC', OrbitKeys.KEY.ESC, 27);
    same('KEY.BACKSPACE', OrbitKeys.KEY.BACKSPACE, 8);
    same('TIMING.ARROW_HOLD_MS', OrbitKeys.TIMING.ARROW_HOLD_MS, 450);
    same('TIMING.ARROW_EVERY_MS', OrbitKeys.TIMING.ARROW_EVERY_MS, 95);
    same('TIMING.REPRESS_GAP_MS', OrbitKeys.TIMING.REPRESS_GAP_MS, 20);
    same('TIMING.HOLD_MIN_MS', OrbitKeys.TIMING.HOLD_MIN_MS, 250);
    same('TIMING.LONG_MS', OrbitKeys.TIMING.LONG_MS, 600);
    same('TIMING.GAP_MS', OrbitKeys.TIMING.GAP_MS, 45);
    same('TIMING.SWALLOW_MS', OrbitKeys.TIMING.SWALLOW_MS, 450);
    same('TIMING.DIGIT_TIMEOUT_MS', OrbitKeys.TIMING.DIGIT_TIMEOUT_MS, 2000);
  }

  function testDigit() {
    setup(1000);
    same('digit(48) is 0', OrbitKeys.digit(48), 0);
    same('digit(49) is 1', OrbitKeys.digit(49), 1);
    same('digit(57) is 9', OrbitKeys.digit(57), 9);
    same('digit(96) is 0 (numpad)', OrbitKeys.digit(96), 0);
    same('digit(105) is 9 (numpad)', OrbitKeys.digit(105), 9);
    same('digit(13) is -1', OrbitKeys.digit(13), -1);
    same('digit(47) is -1', OrbitKeys.digit(47), -1);
    same('digit(58) is -1', OrbitKeys.digit(58), -1);
    same('digit(95) is -1', OrbitKeys.digit(95), -1);
    same('digit(106) is -1', OrbitKeys.digit(106), -1);
  }

  function testIsBack() {
    setup(1000);
    truthy('461 is BACK', OrbitKeys.isBack(461));
    truthy('27 is BACK', OrbitKeys.isBack(27));
    truthy('8 is BACK', OrbitKeys.isBack(8));
    check('13 is not BACK', !OrbitKeys.isBack(13));
    check('37 is not BACK', !OrbitKeys.isBack(37));
    check('0 is not BACK', !OrbitKeys.isBack(0));
  }

  function testCounts() {
    setup(1000);
    check('first arrow counts', counts(keyEvent(37, 1000)));

    setup(1000);
    check('press counts', counts(keyEvent(37, 1000)));
    handleKeyUp(keyEvent(37, 1300));
    check('released-pressed pair suppressed after 250 ms', !counts(keyEvent(37, 1310)));

    setup(1000);
    check('double tap: first press', counts(keyEvent(37, 1000)));
    handleKeyUp(keyEvent(37, 1040));
    check('double tap: second press within 250 ms counts', counts(keyEvent(37, 1050)));

    setup(1000);
    check('repeat: initial press', counts(keyEvent(38, 1000)));
    check('repeat at 200 ms filtered', !counts(keyEvent(38, 1200, true)));
    check('repeat at 450 ms counts', counts(keyEvent(38, 1450, true)));
    check('repeat at +50 ms filtered', !counts(keyEvent(38, 1500, true)));
    check('repeat at +94 ms filtered', !counts(keyEvent(38, 1539, true)));
    check('repeat at +95 ms counts', counts(keyEvent(38, 1545, true)));

    setup(1000);
    check('channel up press counts', counts(keyEvent(33, 1000)));
    check('channel up repeat filtered', !counts(keyEvent(33, 1600, true)));

    setup(1000);
    check('left press', counts(keyEvent(37, 1000)));
    handleKeyUp(keyEvent(37, 1050));
    check('different key counts immediately', counts(keyEvent(39, 1055)));

    setup(1000);
    check('long hold press', counts(keyEvent(37, 1000)));
    handleKeyUp(keyEvent(37, 1400));
    check('glitch re-press before 450 ms filtered', !counts(keyEvent(37, 1410)));
    check('re-press after the 20 ms glitch window counts', counts(keyEvent(37, 1440)));

    setup(1000);
    check('which fallback counts', counts({ keyCode: 0, which: 40, timeStamp: 1000 }));
  }

  function testIsHeld() {
    setup(1000);
    check('not held before any key', !isHeld(2000));
    counts(keyEvent(37, 1000));
    check('not held at 400 ms', !isHeld(1400));
    check('held past 450 ms', isHeld(1451));
    stClock.now = 1500;
    handleKeyUp(keyEvent(37, 1500));
    check('held within 60 ms of release', isHeld(1540));
    check('not held 60 ms after release', !isHeld(1560));
  }

  function testHandleKeyDown() {
    var event;
    var a;
    var b;
    var i;

    setup(1000);
    a = makeScreen('a');
    pushNav(a);
    event = keyEvent(37, 1000);
    check('arrow dispatched to top screen', handleKeyDown(event));
    same('screen received key 37', calls(a), 'key:37');
    check('dispatched key is prevented', event.prevented === true);
    same('returnValue cleared', event.returnValue, false);

    setup(1000);
    event = keyEvent(37, 1000);
    check('no screen: not consumed', !handleKeyDown(event));
    check('no screen: not prevented', event.prevented === false);

    setup(1000);
    a = makeScreen('a');
    b = makeScreen('b');
    pushNav(a);
    pushNav(b);
    handleKeyDown(keyEvent(40, 1000));
    same('only the top screen gets keys', calls(b), 'key:40');
    same('lower screen untouched', calls(a), '');
    popNav(b);
    handleKeyDown(keyEvent(39, 2000));
    same('after pop the lower screen gets keys', calls(a), 'key:39');
    same('popped screen got nothing else', calls(b), 'key:40');

    setup(1000);
    a = makeScreen('a');
    b = makeScreen('b');
    pushNav(a);
    pushNav(b);
    pushNav(a);
    check('pushNav moves an existing screen to the top', topNav() === a);
    popNav();
    check('popNav without an argument drops the top', topNav() === b);
    popNav(b);
    popNav(b);
    check('stack is empty after popping', topNav() === null);

    setup(1000);
    a = makeScreen('a');
    pushNav(a);
    handleKeyDown(keyEvent(37, 1000));
    handleKeyUp(keyEvent(37, 1300));
    event = keyEvent(37, 1310);
    check('suppressed repeat is consumed', handleKeyDown(event));
    check('suppressed repeat is prevented', event.prevented === true);
    same('suppressed repeat does not reach the screen', calls(a), 'key:37');

    setup(1000);
    a = makeScreen('a', { ok: false });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    same('OK falls back to key(ENTER) without ok()', calls(a), 'key:13');

    setup(1000);
    a = makeScreen('a');
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    same('short OK calls ok()', calls(a), 'ok');
    handleKeyDown(keyEvent(13, 1010, true));
    same('repeated OK does not call ok() twice', calls(a), 'ok');

    setup(1000);
    a = makeScreen('a', { long: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    same('OK down starts the hold instead of acting', calls(a), '');
    check('hold timer is armed', stClock.count() === 1);
    stClock.now = 1300;
    handleKeyUp(keyEvent(13, 1300));
    stClock.advance(44);
    same('no short OK before GAP_MS', calls(a), '');
    stClock.advance(1);
    same('short OK fires after GAP_MS', calls(a), 'ok');

    setup(1000);
    a = makeScreen('a', { long: true, holdStart: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    same('onHoldStart runs when the hold begins', calls(a), 'holdStart');

    setup(1000);
    a = makeScreen('a', { long: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    stClock.now = 1100;
    handleKeyUp(keyEvent(13, 1100));
    stClock.advance(45);
    same('seed short press', calls(a), 'ok');
    stClock.now = 2000;
    handleKeyDown(keyEvent(13, 2000));
    stClock.advance(599);
    same('long OK does not fire before 600 ms', calls(a), 'ok');
    stClock.advance(1);
    same('long OK fires at 600 ms', calls(a), 'ok,long');
    stClock.now = 2700;
    check('keyup after a long OK is swallowed', handleKeyUp(keyEvent(13, 2700)));

    setup(1000);
    a = makeScreen('a', { long: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    stClock.advance(600);
    same('first-ever held OK without a keyup falls back to short', calls(a), 'ok');

    setup(1000);
    a = makeScreen('a', { long: true, canHold: function () { return false; } });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    same('canHold() false goes straight to ok()', calls(a), 'ok');

    setup(1000);
    a = makeScreen('a', { long: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    stClock.now = 1300;
    handleKeyDown(keyEvent(13, 1300, true));
    same('a second OK 250 ms into the hold fires longOk', calls(a), 'long');

    setup(1000);
    a = makeScreen('a', { long: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    stClock.now = 1100;
    handleKeyUp(keyEvent(13, 1100));
    stClock.now = 1120;
    handleKeyDown(keyEvent(13, 1120, true));
    stClock.advance(200);
    same('quick second OK cancels the short release', calls(a), '');
    stClock.advance(280);
    same('and the hold fires at 600 ms', calls(a), 'long');

    setup(1000);
    a = makeScreen('a', { long: true });
    b = makeScreen('b', { long: true });
    handleKeyUp(keyEvent(13, 900)); /* seed seenKeyUp: a real remote does send it */
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    pushNav(b);
    stClock.advance(600);
    same('hold is ignored when its screen left the top', calls(a), '');
    same('the new top screen got nothing', calls(b), '');

    setup(1000);
    a = makeScreen('a', { long: true });
    b = makeScreen('b', { long: true });
    pushNav(a);
    handleKeyDown(keyEvent(13, 1000));
    stClock.now = 1100;
    handleKeyUp(keyEvent(13, 1100));
    pushNav(b);
    stClock.advance(45);
    same('short release is ignored when its screen left the top', calls(a), '');

    setup(1000);
    a = makeScreen('a');
    pushNav(a);
    swallowEnterNow();
    event = keyEvent(13, 1100);
    check('swallowed OK is consumed', handleKeyDown(event));
    check('swallowed OK is prevented', event.prevented === true);
    same('swallowed OK is not dispatched', calls(a), '');
    stClock.now = 1551;
    event = keyEvent(13, 1551);
    check('OK after the swallow window is consumed normally', handleKeyDown(event));
    same('OK after the swallow window is dispatched', calls(a), 'ok');

    setup(1000);
    a = makeScreen('a');
    pushNav(a);
    swallowEnterNow();
    stClock.now = 1050;
    check('keyup inside the swallow window is consumed', handleKeyUp(keyEvent(13, 1050)));
    stClock.now = 1501;
    handleKeyDown(keyEvent(13, 1501));
    same('OK after a swallowed keyup is dispatched once the window passes', calls(a), 'ok');

    setup(1000);
    a = makeScreen('a');
    pushNav(a);
    handleKeyDown(keyEvent(49, 1000));
    same('digit keys reach the screen', calls(a), 'key:49');

    setup(1000);
    var nav = new OrbitKeys.Nav({});
    var grid = [makeTile('n0', 0, 0, 100, 100), makeTile('n1', 160, 0, 100, 100)];
    nav.setTiles(grid);
    pushNav(nav);
    handleKeyDown(keyEvent(39, 1000));
    check('a Nav can be pushed as a screen', nav.index === 1);

    /* silence an unused-variable style nag on old linters */
    i = 0;
    check('self-test loop index initialised', i === 0);
  }

  function testNav() {
    setup(1000);
    var grid = [
      makeTile('t0', 0, 0, 180, 100),
      makeTile('t1', 200, 0, 180, 100),
      makeTile('t2', 400, 0, 180, 100),
      makeTile('t3', 0, 120, 180, 100),
      makeTile('t4', 200, 120, 180, 100),
      makeTile('t5', 400, 120, 180, 100)
    ];
    var focusLog = [];
    var edgeLog = [];
    var nav = new OrbitKeys.Nav({
      onFocus: function (index, tile) { focusLog.push(index + ':' + tile.id); },
      onEdge: function (dir) { edgeLog.push(dir); }
    });
    nav.setTiles(grid);
    check('setTiles focuses the first tile', nav.index === 0 && nav.current() === grid[0]);
    check('first tile carries the focus hook', grid[0].has('is-focused'));
    same('onFocus ran for the first tile', focusLog[0], '0:t0');
    same('neighbour right', nav.neighbour('right'), 1);
    check('move right returns true', nav.move('right') === true);
    check('focus moved', nav.index === 1 && grid[1].has('is-focused'));
    check('old focus hook removed', grid[0].has('is-focused') === false);
    nav.move('right');
    check('second right step', nav.index === 2);
    check('move right at the edge returns false', nav.move('right') === false);
    same('onEdge got right', edgeLog[edgeLog.length - 1], 'right');
    nav.focus(2);
    check('down from the top-right tile', nav.move('down') === true && nav.index === 5);
    check('left from the bottom-right tile', nav.move('left') === true && nav.index === 4);
    nav.focus(0);
    same('down from the top-left tile', nav.neighbour('down'), 3);
    same('no neighbour up', nav.neighbour('up'), -1);
    same('no neighbour left', nav.neighbour('left'), -1);
    check('move up at the edge returns false', nav.move('up') === false);

    var crossTiles = [
      makeTile('a', 0, 0, 100, 100),
      makeTile('d', 160, 0, 100, 100),
      makeTile('e', 120, 100, 100, 100)
    ];
    var crossNav = new OrbitKeys.Nav({});
    crossNav.setTiles(crossTiles);
    same('cross-axis gap outweighs a 40 px primary gain', crossNav.neighbour('right'), 1);

    var intercepted = [];
    var keyNav = new OrbitKeys.Nav({
      onKey: function (code) { intercepted.push(code); return code === 37; }
    });
    keyNav.setTiles(grid.slice(0, 2));
    keyNav.key(37, keyEvent(37, 1000));
    check('onKey true stops navigation', keyNav.index === 0);
    keyNav.key(39, keyEvent(39, 1000));
    check('onKey false lets navigation run', keyNav.index === 1);
    same('onKey saw both codes', intercepted.join(','), '37,39');

    var backCount = 0;
    var backNav = new OrbitKeys.Nav({ onBack: function () { backCount += 1; } });
    backNav.key(461, keyEvent(461, 1000));
    same('BACK calls onBack', backCount, 1);

    var selected = [];
    var selNav = new OrbitKeys.Nav({
      onSelect: function (index, tile) { selected.push(index + ':' + tile.id); }
    });
    selNav.setTiles(grid);
    selNav.ok();
    same('ok() selects the current tile', selected.join(','), '0:t0');

    nav.blur();
    check('blur removes the focus hook', grid[nav.index].has('is-focused') === false);
    focusLog.length = 0;
    nav.refocus();
    check('refocus restores the focus hook', grid[nav.index].has('is-focused') === true);
    same('refocus reports focus again', focusLog.length, 1);

    nav.focus(0);
    nav.focus(-1);
    check('focus(-1) is ignored', nav.index === 0);
    nav.focus(99);
    check('focus(99) is ignored', nav.index === 0);

    nav.setTiles(grid);
    nav.focus(3);
    nav.setTiles(grid.slice(0, 2), true);
    check('setTiles keep clamps the old index', nav.index === 1);
    nav.setTiles(grid, 4);
    check('setTiles numeric keep focuses that index', nav.index === 4);
    nav.setTiles(grid);
    check('setTiles default focuses the first tile', nav.index === 0);

    var longLog = [];
    var longNav = new OrbitKeys.Nav({
      onLongPress: function (index, tile) { longLog.push(index + ':' + tile.id); },
      canHold: function (index) { return index !== 0; }
    });
    longNav.setTiles(grid.slice(0, 2));
    check('onLongPress installs longOk', typeof longNav.longOk === 'function');
    check('canHold is a function', typeof longNav.canHold === 'function');
    check('canHold(0) is false', longNav.canHold() === false);
    longNav.longOk();
    same('longOk reports the current tile', longLog.join(','), '0:t0');
    longNav.focus(1);
    check('canHold(1) is true', longNav.canHold() === true);
    longNav.longOk();
    same('longOk follows focus', longLog.join(','), '0:t0,1:t1');
    var emptyNav = new OrbitKeys.Nav({ onLongPress: function () {} });
    var longThrew = false;
    try {
      emptyNav.longOk();
    } catch (e) {
      longThrew = true;
    }
    check('longOk without a current tile does not throw', !longThrew);
    check('plain Nav has no longOk', typeof nav.longOk === 'undefined');
    check('plain Nav has no canHold', typeof nav.canHold === 'undefined');

    var junkNav = new OrbitKeys.Nav({});
    var junk = {};
    junkNav.setTiles([grid[0], junk]);
    var junkThrew = false;
    try {
      junkNav.move('right');
      junkNav.focus(1);
      junkNav.neighbour('right');
    } catch (e2) {
      junkThrew = true;
    }
    check('tiles without geometry are skipped, not fatal', !junkThrew);
    check('junk tile can be current', junkNav.current() === junk);
  }

  function testDigits() {
    setup(1000);
    var expired = [];
    var buffer = createDigits({
      onExpire: function (value, digits) { expired.push(value + ':' + digits); }
    });
    stClock.now = 1000;
    same('feed 1', buffer.feed(49), '1');
    stClock.now = 1100;
    same('feed 2', buffer.feed(50), '12');
    same('value parses the buffer', buffer.value(), 12);
    same('peek returns the raw digits', buffer.peek(), '12');
    stClock.advance(1999);
    same('buffer survives 1999 ms', buffer.value(), 12);
    stClock.advance(1);
    same('buffer expires at 2000 ms', buffer.value(), null);
    same('onExpire got the number and digits', expired.join(','), '12:12');
    same('default timeout is 2000 ms', buffer.timeoutMs, 2000);

    stClock.now = 4000;
    buffer.feed(51);
    same('flush returns the number', buffer.flush(), 3);
    same('flush clears the buffer', buffer.value(), null);
    stClock.advance(5000);
    same('flush cancels the expiry timer', expired.length, 1);

    stClock.now = 10000;
    buffer.feed(54);
    buffer.clear();
    same('clear empties the buffer', buffer.value(), null);
    stClock.advance(5000);
    same('clear cancels the expiry timer', expired.length, 1);

    var gapBuffer = createDigits({});
    same('gap: first digit', gapBuffer.feed(49, 1000), '1');
    same('gap: appended within 2 s', gapBuffer.feed(50, 2999), '12');
    same('gap: resets after 2 s', gapBuffer.feed(51, 5000), '3');
    same('gap: non-digit ignored', gapBuffer.feed(13, 5000), null);
    same('gap: buffer unchanged by non-digit', gapBuffer.peek(), '3');
    same('gap: numpad 0', gapBuffer.feed(96, 5000), '30');
    same('gap: numpad 9', gapBuffer.feed(105, 5060), '309');
    same('gap: value after numpad', gapBuffer.value(), 309);
    gapBuffer.flush();

    var fastBuffer = createDigits({ timeoutMs: 500 });
    same('custom timeout: first digit', fastBuffer.feed(49, 1000), '1');
    same('custom timeout: appended at 499 ms', fastBuffer.feed(50, 1499), '12');
    same('custom timeout: resets at 501 ms', fastBuffer.feed(51, 2000), '3');
    fastBuffer.clear();

    var left = createDigits({});
    var right = createDigits({});
    left.feed(49, 1000);
    right.feed(57, 1000);
    same('buffers are independent', left.peek() + right.peek(), '19');
    left.clear();
    right.clear();
  }

  function testAttach() {
    setup(1000);
    check('attach without a document returns null', OrbitKeys.attach(null) === null);
    check('attach ignores objects without addEventListener', OrbitKeys.attach({}) === null);

    var screenA = makeScreen('a');
    pushNav(screenA);
    var doc = makeDoc();
    var detach = OrbitKeys.attach(doc);
    check('attach returns a detach function', typeof detach === 'function');
    check('attach installs keydown', doc.has('keydown'));
    check('attach installs keyup', doc.has('keyup'));
    doc.fire('keydown', keyEvent(37, 1000));
    same('attached listener dispatches to the screen', calls(screenA), 'key:37');
    doc.activeElement = { tagName: 'INPUT' };
    doc.fire('keydown', keyEvent(39, 1100));
    same('INPUT guard drops keys', calls(screenA), 'key:37');
    doc.activeElement = { tagName: 'TEXTAREA' };
    doc.fire('keydown', keyEvent(40, 1200));
    same('TEXTAREA guard drops keys', calls(screenA), 'key:37');
    doc.activeElement = null;
    doc.fire('keydown', keyEvent(40, 1300));
    same('keys flow again when the field loses focus', calls(screenA), 'key:37,key:40');
    var upThrew = false;
    try {
      doc.fire('keyup', keyEvent(40, 1300));
    } catch (e) {
      upThrew = true;
    }
    check('keyup listener does not throw', !upThrew);
    detach();
    check('detach removes keydown', doc.has('keydown') === false);
    check('detach removes keyup', doc.has('keyup') === false);
  }

  function testReset() {
    setup(1000);
    var screenA = makeScreen('a', { long: true });
    pushNav(screenA);
    handleKeyDown(keyEvent(13, 1000));
    stClock.now = 1100;
    handleKeyUp(keyEvent(13, 1100));
    stClock.advance(45);
    same('seed: short ok', calls(screenA), 'ok');
    handleKeyDown(keyEvent(13, 3000));
    check('hold timer armed before reset', stClock.count() > 0);
    swallowEnterNow();
    pushNav(makeScreen('b'));
    reset();
    check('reset clears the screen stack', topNav() === null);
    check('reset clears the hold timer', stClock.count() === 0);
    stClock.advance(600);
    same('reset prevents a late longOk', calls(screenA), 'ok');
    check('reset clears the held flag', isHeld(4000) === false);
    var shortScreen = makeScreen('s');
    pushNav(shortScreen);
    stClock.now = 5000;
    handleKeyDown(keyEvent(13, 5000));
    same('reset clears the swallow window', calls(shortScreen), 'ok');
    var longScreen = makeScreen('l', { long: true });
    pushNav(longScreen);
    stClock.now = 6000;
    handleKeyDown(keyEvent(13, 6000));
    stClock.advance(600);
    same('reset clears the seenKeyUp latch', calls(longScreen), 'ok');
  }

  function runSelfTest() {
    stChecks = 0;
    stPassed = 0;
    stFailed = 0;
    stFailures = [];
    testApi();
    testDigit();
    testIsBack();
    testCounts();
    testIsHeld();
    testHandleKeyDown();
    testNav();
    testDigits();
    testAttach();
    testReset();
    var i;
    for (i = 0; i < stFailures.length; i += 1) {
      console.log('  FAIL ' + stFailures[i]);
    }
    console.log('passed: ' + stPassed + ', failed: ' + stFailed +
      ', checks: ' + stChecks);
    console.log('RESULT: ' + (stFailed === 0 ? 'PASS' : 'FAIL'));
    process.exit(stFailed === 0 ? 0 : 1);
  }

  if (typeof process !== 'undefined' && process && process.argv &&
      process.argv.indexOf('--self-test') !== -1) {
    runSelfTest();
  }

}(typeof window !== 'undefined' ? window : this));
