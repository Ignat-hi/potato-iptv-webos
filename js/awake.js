/*
 * js/awake.js — Orbit IPTV: hold off the TV's screensaver while something plays.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, one global, no timers.
 *
 * Ported from ohmybahgosh/TiviBro app/js/awake.js (9,392 bytes, MIT),
 * commit 0e82414977acaef020df826748797ff6543e67e4:
 *   https://github.com/ohmybahgosh/TiviBro/blob/0e82414977acaef020df826748797ff6543e67e4/app/js/awake.js
 *
 * MIT License
 *
 * Copyright (c) 2026 OhMyBahGosh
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
 * Modified for Orbit IPTV: ES5 module instead of a browser global; Android
 * Platform.keepAwake, TiviBro's own Saver, logging and the JSON bridge are
 * dropped. The luna calls go through an injectable transport so the module
 * also runs in Node tests; state, clock and visibility are injectable too.
 *
 * Behaviour (same service protocol as Kodi/Moonlight on webOS):
 *   subscribe luna://com.webos.service.tvpower/power/registerScreenSaverRequest
 *             { subscribe: true, clientName }
 *   the TV sends a question carrying a timestamp; answer
 *   request   luna://com.webos.service.tvpower/power/responseScreenSaverRequest
 *             { clientName, ack, timestamp }
 *   ack:false holds the screensaver off, ack:true lets it start.
 *
 *   Hold off while the player is playing, loading or buffering.  Let it start
 *   when paused, when document.hidden (app in the background), and after two
 *   grace periods: 90 s since playback last was active, 3 min since the last
 *   remote/pointer input.  A paused player does not use the playback grace,
 *   but the input grace still applies.  "Already registered" (a previous page
 *   of the same app still holds the name) retries once under a page-unique
 *   clientName.  Without OrbitLuna / PalmServiceBridge the module does nothing.
 *
 * API (window.OrbitAwake):
 *   create(options) -> instance
 *       options = {
 *         transport: { request(uri, params, cb), subscribe(uri, params, cb) },
 *         state: object | function () -> object,
 *         now: function () -> epochMs | epochMs,
 *         hidden: boolean | function () -> boolean,
 *         clientName: string, playGraceMs: number, inputGraceMs: number
 *       }
 *       state fields read: { playing, loading, buffering, paused, lastInput }.
 *       lastInput is an epoch ms timestamp (0 means "no input yet").
 *       Defaults: transport window.OrbitLuna, state window.OrbitApp.state,
 *       now Date.now, hidden document.hidden, clientName 'orbit.awake'.
 *   start(state) -> boolean     register; state may replace the configured one
 *   stop()                      cancel the subscription and reset
 *   tick() -> boolean           cheap, timer-free re-evaluation; true = hold
 *   touch(when)                 record a remote/pointer input (epoch ms)
 *   status() -> { state, why, clientName, registered, playedAt, inputAt,
 *                 refused, allowed, lastAsk, lastAck }
 *   busy(state), wait(state, hidden, now, played, input, [graces]) are pure
 *   helpers; the singleton start/stop/tick/touch/status delegate to create().
 *
 * Tests:  node js/awake.js --self-test
 *         (fake transport + fake clock; each sabotage mutation must fail)
 */
(function (root) {
  'use strict';

  var REGISTER_URI = 'luna://com.webos.service.tvpower/power/registerScreenSaverRequest';
  var RESPONSE_URI = 'luna://com.webos.service.tvpower/power/responseScreenSaverRequest';
  var BASE_NAME = 'orbit.awake';
  var PLAY_GRACE_MS = 90000;
  var INPUT_GRACE_MS = 180000;

  function isFunction(value) {
    return typeof value === 'function';
  }

  function isTime(value) {
    return typeof value === 'number' && isFinite(value);
  }

  /* Should the player be treated as active?  Paused wins over any stale
     playing/loading flag the app may still carry. */
  function busy(player) {
    if (!player || player.paused) {
      return false;
    }
    return !!(player.playing || player.loading || player.buffering);
  }

  /* The answer.  true = hold the screensaver off.  paused drops the playback
     grace (the user asked for the pause) but keeps the input grace: presses
     from the phone app reach the page but not the TV's idle timer. */
  function wait(player, hidden, now, played, input, playGrace, inputGrace) {
    if (hidden) {
      return false;
    }
    if (busy(player)) {
      return true;
    }
    var paused = !!(player && player.paused);
    if (!paused && played > 0 && now - played < playGrace) {
      return true;
    }
    if (input > 0 && now - input < inputGrace) {
      return true;
    }
    return false;
  }

  function parseMessage(raw) {
    var data;
    if (!raw) {
      return null;
    }
    if (typeof raw === 'object') {
      return raw;
    }
    if (typeof raw !== 'string') {
      return null;
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return null;
    }
    if (!data || typeof data !== 'object') {
      return null;
    }
    return data;
  }

  function fixedState(value) {
    return function () {
      return value;
    };
  }

  function create(options) {
    var opts = options || {};
    var playGraceMs = (isTime(opts.playGraceMs) && opts.playGraceMs >= 0) ?
      opts.playGraceMs : PLAY_GRACE_MS;
    var inputGraceMs = (isTime(opts.inputGraceMs) && opts.inputGraceMs >= 0) ?
      opts.inputGraceMs : INPUT_GRACE_MS;
    var stateSource = opts.state || null;
    var clockSource = opts.now;
    var hiddenSource = opts.hidden;
    var injected = opts.transport || null;
    var started = false;
    var phase = 'off';
    var why = '';
    var clientName = BASE_NAME;
    var retried = false;
    var transport = null;
    var subscription = null;
    var attempt = 0;
    var playedAt = 0;
    var inputAt = 0;
    var refused = 0;
    var allowed = 0;
    var lastAsk = 0;
    var lastAck = null;

    if (stateSource && !isFunction(stateSource) && typeof stateSource === 'object') {
      stateSource = fixedState(stateSource);
    }

    function clock() {
      var value;
      if (isFunction(clockSource)) {
        try {
          value = clockSource();
        } catch (error) {
          value = null;
        }
        if (isTime(value)) {
          return value;
        }
      } else if (isTime(clockSource)) {
        return clockSource;
      }
      return Date.now();
    }

    function readState() {
      var value = null;
      if (stateSource) {
        try {
          value = stateSource();
        } catch (error) {
          value = null;
        }
      } else if (root.OrbitApp && root.OrbitApp.state) {
        value = root.OrbitApp.state;
      }
      if (!value || typeof value !== 'object') {
        return null;
      }
      return value;
    }

    function hiddenNow() {
      if (isFunction(hiddenSource)) {
        try {
          return !!hiddenSource();
        } catch (error) {
          return false;
        }
      }
      if (typeof hiddenSource === 'boolean') {
        return hiddenSource;
      }
      return !!(root.document && root.document.hidden);
    }

    function readInput(stateValue) {
      var value = stateValue && stateValue.lastInput;
      if (isTime(value) && value > 0 && value > inputAt) {
        inputAt = value;
      }
    }

    function uniqueName() {
      var stamp = Math.floor(Math.abs(clock()) % 1000000);
      return BASE_NAME + '.' + stamp.toString(36);
    }

    function resolveTransport() {
      var luna;
      if (injected) {
        return injected;
      }
      luna = root.OrbitLuna;
      if (!luna || !isFunction(luna.request) || !isFunction(luna.subscribe)) {
        return null;
      }
      if (luna.available === false) {
        return null;
      }
      return {
        request: function (uri, params, callback) {
          return luna.request(uri, params, callback);
        },
        /* OrbitLuna reports subscription refusals through onFail; forward them
           to the same handler so "already registered" can be retried. */
        subscribe: function (uri, params, callback) {
          return luna.subscribe(uri, params, callback, function (error) {
            callback(error);
          });
        }
      };
    }

    function respond(timestamp, ack) {
      if (!transport || !isFunction(transport.request)) {
        return false;
      }
      try {
        transport.request(RESPONSE_URI, {
          clientName: clientName,
          ack: ack,
          timestamp: timestamp
        }, function () {
          /* the reply needs no follow-up */
        });
        return true;
      } catch (error) {
        return false;
      }
    }

    function onFailure(data) {
      var text = (data && data.errorText != null) ? String(data.errorText) :
        ((data && data.errorCode != null) ? String(data.errorCode) : 'refused');
      attempt++;
      if (!retried && /already registered/i.test(text)) {
        retried = true;
        clientName = uniqueName();
        subscription = null;
        register();
        return;
      }
      phase = 'refused';
      why = text;
    }

    function onMessage(raw, myAttempt) {
      var data;
      var stateValue;
      var now;
      var hidden;
      var holdOff;
      if (myAttempt !== attempt) {
        return;
      }
      data = parseMessage(raw);
      if (!data) {
        return;
      }
      if (data.returnValue === false) {
        onFailure(data);
        return;
      }
      phase = 'on';
      why = '';
      if (data.timestamp == null) {
        return;
      }
      now = clock();
      lastAsk = now;
      stateValue = readState();
      hidden = hiddenNow();
      if (busy(stateValue)) {
        playedAt = now;
      }
      readInput(stateValue);
      holdOff = wait(stateValue, hidden, now, playedAt, inputAt, playGraceMs, inputGraceMs);
      if (holdOff) {
        refused++;
      } else {
        allowed++;
      }
      lastAck = !holdOff;
      respond(data.timestamp, !holdOff);
    }

    function register() {
      var resolved;
      var myAttempt;
      var handle = null;
      if (subscription) {
        return true;
      }
      resolved = resolveTransport();
      if (!resolved) {
        transport = null;
        phase = 'unavailable';
        return false;
      }
      transport = resolved;
      phase = 'starting';
      attempt++;
      myAttempt = attempt;
      try {
        handle = resolved.subscribe(REGISTER_URI, {
          subscribe: true,
          clientName: clientName
        }, function (raw) {
          onMessage(raw, myAttempt);
        });
      } catch (error) {
        if (myAttempt === attempt) {
          phase = 'refused';
          why = (error && error.message) ? String(error.message) : 'subscribe failed';
          transport = null;
          subscription = null;
        }
        return false;
      }
      if (myAttempt !== attempt) {
        /* A synchronous "already registered" callback re-registered while
           subscribe() was still on the stack; drop this stale handle. */
        if (handle && isFunction(handle.cancel)) {
          try {
            handle.cancel();
          } catch (error) {
            /* the service already closed it */
          }
        }
        return true;
      }
      subscription = handle || {};
      return true;
    }

    function start(source) {
      if (source !== undefined) {
        if (isFunction(source)) {
          stateSource = source;
        } else if (source && typeof source === 'object') {
          stateSource = fixedState(source);
        }
      }
      if (started) {
        if (!subscription && (phase === 'unavailable' || phase === 'off')) {
          return register();
        }
        return !!subscription;
      }
      started = true;
      phase = 'off';
      why = '';
      clientName = BASE_NAME;
      retried = false;
      transport = null;
      subscription = null;
      attempt = 0;
      playedAt = 0;
      inputAt = 0;
      refused = 0;
      allowed = 0;
      lastAsk = 0;
      lastAck = null;
      return register();
    }

    function stop() {
      var handle = subscription;
      started = false;
      attempt++;
      subscription = null;
      transport = null;
      if (handle && isFunction(handle.cancel)) {
        try {
          handle.cancel();
        } catch (error) {
          /* the service already closed it */
        }
      }
      phase = 'off';
      why = '';
      clientName = BASE_NAME;
      retried = false;
      playedAt = 0;
      inputAt = 0;
      refused = 0;
      allowed = 0;
      lastAsk = 0;
      lastAck = null;
    }

    function tick() {
      var now = clock();
      var stateValue = readState();
      if (busy(stateValue)) {
        playedAt = now;
      }
      readInput(stateValue);
      if (started && !subscription && (phase === 'unavailable' || phase === 'off')) {
        register();
      }
      return wait(stateValue, hiddenNow(), now, playedAt, inputAt, playGraceMs, inputGraceMs);
    }

    function touch(when) {
      var now = isTime(when) ? when : clock();
      inputAt = now;
      return now;
    }

    function status() {
      return {
        state: phase,
        why: why,
        clientName: clientName,
        registered: !!subscription,
        playedAt: playedAt,
        inputAt: inputAt,
        refused: refused,
        allowed: allowed,
        lastAsk: lastAsk,
        lastAck: lastAck
      };
    }

    return {
      start: start,
      stop: stop,
      tick: tick,
      touch: touch,
      status: status
    };
  }

  var singleton = create({});

  root.OrbitAwake = {
    create: create,
    start: function (state) {
      return singleton.start(state);
    },
    stop: function () {
      singleton.stop();
    },
    tick: function () {
      return singleton.tick();
    },
    touch: function (when) {
      return singleton.touch(when);
    },
    status: function () {
      return singleton.status();
    },
    busy: busy,
    wait: function (player, hidden, now, played, input) {
      return wait(player, hidden, now, played, input, PLAY_GRACE_MS, INPUT_GRACE_MS);
    }
  };

  /* ==========================================================================
     Self-test.  Node only: the browser sees no module/require, and the vm
     sandbox deliberately has no setInterval/setTimeout, proving tick is
     timer-free.  Run: node js/awake.js --self-test
     ========================================================================== */

  var passed = 0;
  var failed = 0;
  var checks = 0;
  var failures = [];
  var VERBOSE = true;
  var nodeVm = null;

  function check(ok, label, detail) {
    checks++;
    if (ok) {
      passed++;
      if (VERBOSE) {
        console.log('PASS ' + checks + ' ' + label);
      }
    } else {
      failed++;
      failures.push(label + (detail ? ' -> ' + detail : ''));
      if (VERBOSE) {
        console.log('FAIL ' + checks + ' ' + label + (detail ? ' -> ' + detail : ''));
      }
    }
    return ok;
  }

  function same(label, actual, expected) {
    var a = JSON.stringify(actual);
    var e = JSON.stringify(expected);
    return check(a === e, label, 'expected ' + e + ', got ' + a);
  }

  function truthy(label, value, detail) {
    return check(!!value, label, detail || ('got ' + JSON.stringify(value)));
  }

  function makeFakeClock(value) {
    var box = { value: value };
    box.now = function () {
      return box.value;
    };
    return box;
  }

  function makeFakePlayer() {
    return {
      playing: false,
      loading: false,
      buffering: false,
      paused: false,
      lastInput: 0
    };
  }

  function makeFakeTransport() {
    var transport = {
      requests: [],
      subscriptions: [],
      request: function (uri, params, callback) {
        transport.requests.push({ uri: uri, params: params });
        if (callback) {
          callback({ returnValue: true });
        }
      },
      subscribe: function (uri, params, callback) {
        var entry = {
          uri: uri,
          params: params,
          callback: callback,
          cancelled: false
        };
        entry.handle = {
          cancel: function () {
            entry.cancelled = true;
          }
        };
        transport.subscriptions.push(entry);
        return entry.handle;
      },
      ask: function (index, message) {
        if (!transport.subscriptions[index]) {
          return false;
        }
        transport.subscriptions[index].callback(message);
        return true;
      }
    };
    return transport;
  }

  function lastRequest(transport) {
    return transport.requests.length ?
      transport.requests[transport.requests.length - 1] : null;
  }

  function ackOf(transport) {
    var request = lastRequest(transport);
    return request ? request.params.ack : null;
  }

  function makeRig(api, at) {
    var transport = makeFakeTransport();
    var clock = makeFakeClock(at);
    var player = makeFakePlayer();
    var visibility = { hidden: false };
    var instance = api.create({
      transport: transport,
      state: player,
      now: clock.now,
      hidden: function () {
        return visibility.hidden;
      }
    });
    return {
      transport: transport,
      clock: clock,
      player: player,
      visibility: visibility,
      instance: instance,
      start: function () {
        return instance.start();
      },
      ask: function (timestamp) {
        transport.ask(0, { returnValue: true, timestamp: timestamp });
        return lastRequest(transport);
      },
      ack: function () {
        return ackOf(transport);
      }
    };
  }

  function loadModule(source, extraWindow) {
    var sandbox = { window: extraWindow || {}, console: console };
    nodeVm.runInNewContext(source, sandbox, { filename: 'js/awake.js' });
    return { api: sandbox.window.OrbitAwake, window: sandbox.window };
  }

  function runSuite(load) {
    passed = 0;
    failed = 0;
    checks = 0;
    failures = [];

    var rig = makeRig(load().api, 1000000);
    truthy('OrbitAwake.create exists', typeof load().api.create === 'function');
    truthy('OrbitAwake.start exists', typeof load().api.start === 'function');
    truthy('OrbitAwake.stop exists', typeof load().api.stop === 'function');
    truthy('OrbitAwake.tick exists', typeof load().api.tick === 'function');
    truthy('instance exposes start/stop/tick/status',
      typeof rig.instance.start === 'function' &&
      typeof rig.instance.stop === 'function' &&
      typeof rig.instance.tick === 'function' &&
      typeof rig.instance.status === 'function');

    /* --- pure predicates -------------------------------------------------- */
    var api = load().api;
    same('busy(null) is false', api.busy(null), false);
    same('busy(playing) is true', api.busy({ playing: true }), true);
    same('busy(loading) is true', api.busy({ loading: true }), true);
    same('busy(buffering) is true', api.busy({ buffering: true }), true);
    same('busy(paused) is false', api.busy({ playing: true, paused: true }), false);
    same('wait(hidden) is false', api.wait({ playing: true }, true, 1000, 0, 0), false);
    same('wait(playing) is true', api.wait({ playing: true }, false, 1000, 0, 0), true);
    same('wait(played 89.999 s ago) is true',
      api.wait(null, false, 90000, 1, 0), true);
    same('wait(played 90 s ago) is false',
      api.wait(null, false, 90001, 1, 0), false);
    same('wait(input 179.999 s ago) is true',
      api.wait(null, false, 180000, 0, 1), true);
    same('wait(input 180 s ago) is false',
      api.wait(null, false, 180001, 0, 1), false);

    /* --- registration ----------------------------------------------------- */
    rig = makeRig(load().api, 1000000);
    same('start registers', rig.start(), true);
    same('one subscription', rig.transport.subscriptions.length, 1);
    var sub = rig.transport.subscriptions[0];
    same('registration uri', sub.uri,
      'luna://com.webos.service.tvpower/power/registerScreenSaverRequest');
    same('registration subscribes', sub.params.subscribe, true);
    same('initial clientName', sub.params.clientName, 'orbit.awake');
    same('phase is starting before an ack', rig.instance.status().state, 'starting');

    /* --- ack matrix ------------------------------------------------------- */
    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.playing = true;
    rig.ask(1000);
    same('playing -> ack false', rig.ack(), false);
    var reply = lastRequest(rig.transport);
    same('reply uri', reply.uri,
      'luna://com.webos.service.tvpower/power/responseScreenSaverRequest');
    same('reply clientName', reply.params.clientName, 'orbit.awake');
    same('reply timestamp is echoed', reply.params.timestamp, 1000);
    same('reply ack is a boolean', typeof reply.params.ack, 'boolean');

    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.loading = true;
    rig.ask(1001);
    same('loading -> ack false', rig.ack(), false);

    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.buffering = true;
    rig.ask(1002);
    same('buffering -> ack false', rig.ack(), false);

    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.playing = true;
    rig.ask(1003);
    rig.player.playing = false;
    rig.player.paused = true;
    rig.clock.value = 5000;
    rig.ask(1004);
    same('paused -> ack true (playback grace dropped)', rig.ack(), true);

    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.playing = true;
    rig.visibility.hidden = true;
    rig.ask(1005);
    same('hidden while playing -> ack true', rig.ack(), true);

    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.playing = true;
    rig.ask(1000000);
    same('playing at t -> ack false', rig.ack(), false);
    rig.player.playing = false;
    rig.clock.value = 1089999;
    rig.ask(1000001);
    same('89.999 s after playback -> ack false', rig.ack(), false);
    rig.clock.value = 1090000;
    rig.ask(1000002);
    same('90 s after playback -> ack true', rig.ack(), true);

    rig = makeRig(load().api, 2000000);
    rig.start();
    rig.player.lastInput = 2000000;
    rig.ask(2000000);
    same('input 0 s ago -> ack false', rig.ack(), false);
    rig.clock.value = 2179999;
    rig.ask(2000001);
    same('input 179.999 s ago -> ack false', rig.ack(), false);
    rig.clock.value = 2180000;
    rig.ask(2000002);
    same('input 180 s ago -> ack true', rig.ack(), true);

    /* --- subscription message parsing ------------------------------------ */
    rig = makeRig(load().api, 1000000);
    rig.start();
    var before = rig.transport.requests.length;
    rig.transport.ask(0, JSON.stringify({ returnValue: true, timestamp: 7000 }));
    same('JSON string question is parsed', rig.transport.requests.length, before + 1);
    same('JSON string timestamp is echoed',
      lastRequest(rig.transport) ? lastRequest(rig.transport).params.timestamp : null,
      7000);
    same('message without timestamp is not a question',
      (function () {
        var count = rig.transport.requests.length;
        rig.transport.ask(0, { returnValue: true });
        return rig.transport.requests.length === count;
      }()), true);
    same('malformed message is ignored',
      (function () {
        var count = rig.transport.requests.length;
        rig.transport.ask(0, '{not json');
        return rig.transport.requests.length === count;
      }()), true);
    same('subscription success moves phase to on', rig.instance.status().state, 'on');

    /* --- already registered ---------------------------------------------- */
    rig = makeRig(load().api, 1234567);
    rig.start();
    same('first registration uses the base name',
      rig.transport.subscriptions[0].params.clientName, 'orbit.awake');
    rig.transport.ask(0, { returnValue: false, errorText: 'Already registered' });
    same('already registered re-registers once', rig.transport.subscriptions.length, 2);
    var expectedName = 'orbit.awake.' +
      Math.floor(1234567 % 1000000).toString(36);
    same('retry uses a page-unique name',
      rig.transport.subscriptions[1].params.clientName, expectedName);
    truthy('page-unique name has the expected shape',
      new RegExp('^orbit\\.awake\\.[0-9a-z]+$').test(expectedName), expectedName);
    same('status keeps the retry name', rig.instance.status().clientName, expectedName);
    rig.transport.ask(1, { returnValue: true, timestamp: 9000 });
    same('reply after retry uses the retry name',
      lastRequest(rig.transport).params.clientName, expectedName);
    same('stale subscription is ignored',
      (function () {
        var count = rig.transport.requests.length;
        rig.transport.ask(0, { returnValue: true, timestamp: 9001 });
        return rig.transport.requests.length === count;
      }()), true);
    rig.transport.ask(1, { returnValue: false, errorText: 'Already registered' });
    same('a second already-registered does not loop',
      rig.transport.subscriptions.length, 2);
    same('a second already-registered refuses', rig.instance.status().state, 'refused');

    /* --- no bridge -------------------------------------------------------- */
    var bare = load();
    var bareThrew = '';
    var bareStart = null;
    try {
      bareStart = bare.api.start();
    } catch (error) {
      bareThrew = String(error);
    }
    same('missing OrbitLuna does not throw', bareThrew, '');
    same('missing OrbitLuna start is false', bareStart, false);
    same('missing OrbitLuna phase is unavailable',
      bare.api.status().state, 'unavailable');
    same('missing OrbitLuna tick is false', bare.api.tick(), false);

    var blockedLunaCalls = 0;
    var unavailable = load({
      OrbitLuna: {
        available: false,
        request: function () { blockedLunaCalls++; },
        subscribe: function () { blockedLunaCalls++; }
      }
    });
    same('unavailable bridge start is false', unavailable.api.start(), false);
    same('unavailable bridge makes no luna call', blockedLunaCalls, 0);
    same('unavailable bridge phase', unavailable.api.status().state, 'unavailable');

    var throwing = load().api.create({
      transport: {
        request: function () {},
        subscribe: function () {
          throw new Error('denied');
        }
      },
      state: makeFakePlayer(),
      now: 1
    });
    var throwThrew = '';
    var throwStart = null;
    try {
      throwStart = throwing.start();
    } catch (error) {
      throwThrew = String(error);
    }
    same('throwing transport does not throw', throwThrew, '');
    same('throwing transport start is false', throwStart, false);
    same('throwing transport phase is refused', throwing.status().state, 'refused');
    same('throwing transport why is kept', throwing.status().why, 'denied');

    /* --- default transport: window.OrbitLuna passthrough ------------------ */
    var lunaCalls = { subscribe: 0, request: 0 };
    var lunaSubs = [];
    var lunaRequests = [];
    var liveLuna = {
      request: function (uri, params, callback) {
        lunaCalls.request++;
        lunaRequests.push({ uri: uri, params: params });
        if (callback) {
          callback({ returnValue: true });
        }
      },
      subscribe: function (uri, params, onData, onFail) {
        lunaCalls.subscribe++;
        lunaSubs.push({ uri: uri, params: params, onData: onData, onFail: onFail });
        return { cancel: function () {} };
      }
    };
    var live = load({ OrbitLuna: liveLuna });
    same('default transport registers through OrbitLuna', live.api.start(), true);
    same('OrbitLuna.subscribe called once', lunaCalls.subscribe, 1);
    same('default transport subscription uri', lunaSubs[0].uri,
      'luna://com.webos.service.tvpower/power/registerScreenSaverRequest');
    same('default transport passes subscribe/clientName',
      [lunaSubs[0].params.subscribe, lunaSubs[0].params.clientName], [true, 'orbit.awake']);
    lunaSubs[0].onData({ returnValue: true, timestamp: 12345 });
    same('default transport answers through OrbitLuna.request',
      [lunaCalls.request, lunaRequests[0].uri, lunaRequests[0].params.timestamp,
        lunaRequests[0].params.ack],
      [1, 'luna://com.webos.service.tvpower/power/responseScreenSaverRequest', 12345, true]);
    same('OrbitLuna onFail is wired', typeof lunaSubs[0].onFail, 'function');
    if (typeof lunaSubs[0].onFail === 'function') {
      lunaSubs[0].onFail({ returnValue: false, errorText: 'Already registered' });
    }
    same('OrbitLuna onFail refusal is forwarded and retried', lunaCalls.subscribe, 2);
    truthy('OrbitLuna retry name is page-unique',
      !!lunaSubs[1] && lunaSubs[1].params.clientName !== 'orbit.awake');

    var lateSubscribeCalls = 0;
    var lateLuna = {
      available: false,
      request: function () {},
      subscribe: function () {
        lateSubscribeCalls++;
        return { cancel: function () {} };
      }
    };
    var late = load({ OrbitLuna: lateLuna });
    same('late bridge: start is unavailable', late.api.start(), false);
    same('late bridge: no subscription while unavailable', lateSubscribeCalls, 0);
    lateLuna.available = true;
    late.api.tick();
    same('late bridge: tick retries registration', lateSubscribeCalls, 1);

    var refusedRig = makeRig(load().api, 1000000);
    refusedRig.start();
    refusedRig.transport.ask(0, { returnValue: false, errorText: 'not allowed' });
    same('other refusal is not retried', refusedRig.transport.subscriptions.length, 1);
    same('other refusal sets refused', refusedRig.instance.status().state, 'refused');

    /* --- timer-free tick -------------------------------------------------- */
    rig = makeRig(load().api, 500000);
    rig.start();
    rig.player.playing = true;
    same('tick while playing holds', rig.instance.tick(), true);
    same('tick records playback activity', rig.instance.status().playedAt, 500000);
    rig.player.playing = false;
    rig.clock.value = 589999;
    same('tick within playback grace holds', rig.instance.tick(), true);
    rig.clock.value = 590000;
    same('tick after playback grace lets go', rig.instance.tick(), false);

    rig = makeRig(load().api, 500000);
    rig.start();
    rig.instance.touch(500000);
    rig.clock.value = 679999;
    same('touch keeps holding for 179.999 s', rig.instance.tick(), true);
    rig.clock.value = 680000;
    same('touch stops holding after 180 s', rig.instance.tick(), false);

    rig = makeRig(load().api, 500000);
    rig.start();
    rig.player.playing = true;
    rig.instance.tick();
    rig.player.playing = false;
    rig.player.paused = true;
    rig.clock.value = 501000;
    same('paused tick lets go immediately', rig.instance.tick(), false);
    same('paused tick does not refresh playback activity',
      rig.instance.status().playedAt, 500000);

    rig = makeRig(load().api, 500000);
    rig.start();
    rig.player.lastInput = 500000;
    rig.clock.value = 505000;
    same('tick reads state.lastInput', rig.instance.tick(), true);
    same('tick stores state.lastInput', rig.instance.status().inputAt, 500000);

    /* --- stop and counters ------------------------------------------------ */
    rig = makeRig(load().api, 1000000);
    rig.start();
    var handleEntry = rig.transport.subscriptions[0];
    rig.instance.stop();
    same('stop cancels the subscription', handleEntry.cancelled, true);
    same('stop resets the phase', rig.instance.status().state, 'off');
    same('stopped tick does not re-register',
      (function () {
        var count = rig.transport.subscriptions.length;
        rig.instance.tick();
        return rig.transport.subscriptions.length === count;
      }()), true);
    same('restart after stop uses the base name',
      (function () {
        rig.start();
        return rig.transport.subscriptions[rig.transport.subscriptions.length - 1]
          .params.clientName;
      }()), 'orbit.awake');

    rig = makeRig(load().api, 1000000);
    rig.start();
    rig.player.playing = true;
    rig.ask(1000);
    same('hold-off increments refused', rig.instance.status().refused, 1);
    rig.player.playing = false;
    rig.clock.value = 1090000;
    rig.ask(1001);
    same('allow increments allowed', rig.instance.status().allowed, 1);
    same('lastAck records true', rig.instance.status().lastAck, true);
    same('lastAsk records the clock', rig.instance.status().lastAsk, 1090000);

    return {
      passed: passed,
      failed: failed,
      checks: checks,
      failures: failures.slice(0)
    };
  }

  var MUTATIONS = [
    {
      name: 'paused no longer cancels busy',
      search: '    if (!player || player.paused) {',
      replace: '    if (!player) {'
    },
    {
      name: 'loading is not busy',
      search: '    return !!(player.playing || player.loading || player.buffering);',
      replace: '    return !!(player.playing || player.buffering);'
    },
    {
      name: 'buffering is not busy',
      search: '    return !!(player.playing || player.loading || player.buffering);',
      replace: '    return !!(player.playing || player.loading);'
    },
    {
      name: 'hidden is ignored',
      search: '    if (hidden) {\n      return false;\n    }',
      replace: '    if (false) {\n      return false;\n    }'
    },
    {
      name: 'paused keeps the playback grace',
      search: '    if (!paused && played > 0 && now - played < playGrace) {',
      replace: '    if (played > 0 && now - played < playGrace) {'
    },
    {
      name: 'playback grace boundary is inclusive',
      search: 'now - played < playGrace',
      replace: 'now - played <= playGrace'
    },
    {
      name: 'input grace boundary is inclusive',
      search: 'now - input < inputGrace',
      replace: 'now - input <= inputGrace'
    },
    {
      name: 'ack is inverted',
      search: '      respond(data.timestamp, !holdOff);',
      replace: '      respond(data.timestamp, holdOff);'
    },
    {
      name: 'timestamp is not echoed',
      search: '          timestamp: timestamp',
      replace: '          timestamp: 0'
    },
    {
      name: 'registration does not subscribe',
      search: '          subscribe: true,',
      replace: '          subscribe: false,'
    },
    {
      name: 'retry name is not unique',
      search: '        clientName = uniqueName();',
      replace: '        clientName = BASE_NAME;'
    },
    {
      name: 'already-registered retries forever',
      search: '      if (!retried && /already registered/i.test(text)) {',
      replace: '      if (/already registered/i.test(text)) {'
    },
    {
      name: 'stale subscription messages are accepted',
      search: '      if (myAttempt !== attempt) {\n        return;\n      }',
      replace: '      if (false) {\n        return;\n      }'
    },
    {
      name: 'tick does not record playback activity',
      search: '      var stateValue = readState();\n      if (busy(stateValue)) {\n        playedAt = now;\n      }',
      replace: '      var stateValue = readState();\n      if (false) {\n        playedAt = now;\n      }'
    },
    {
      name: 'state.lastInput is ignored',
      search: '      if (isTime(value) && value > 0 && value > inputAt) {',
      replace: '      if (false) {'
    },
    {
      name: 'stop does not cancel',
      search: '      subscription = null;\n      transport = null;\n' +
        '      if (handle && isFunction(handle.cancel)) {',
      replace: '      subscription = null;\n      transport = null;\n' +
        '      if (false) {'
    },
    {
      name: 'string messages are not parsed',
      search: '    if (typeof raw !== \'string\') {\n      return null;\n    }',
      replace: '    if (typeof raw !== \'string\') {\n      return null;\n    }\n    return null;'
    },
    {
      name: 'unavailable bridge is still subscribed',
      search: '      if (luna.available === false) {\n        return null;\n      }',
      replace: '      if (false) {\n        return null;\n      }'
    },
    {
      name: 'reply uses the base name instead of the registered one',
      search: '        transport.request(RESPONSE_URI, {\n          clientName: clientName,',
      replace: '        transport.request(RESPONSE_URI, {\n          clientName: BASE_NAME,'
    },
    {
      name: 'OrbitLuna onFail is not forwarded',
      search: '          return luna.subscribe(uri, params, callback, function (error) {\n' +
        '            callback(error);\n' +
        '          });',
      replace: '          return luna.subscribe(uri, params, callback);'
    },
    {
      name: 'tick does not retry a late bridge',
      search: '      if (started && !subscription && (phase === \'unavailable\' || phase === \'off\')) {',
      replace: '      if (false) {'
    }
  ];

  function selfTest(sourcePath) {
    var fsModule = require('fs');
    nodeVm = require('vm');
    var source = fsModule.readFileSync(sourcePath, 'utf8');
    /* Mutation targets live in the module, above the self-test marker.  The
       MUTATIONS array itself contains those target strings, so occurrences
       are counted in the module part only. */
    var testMarker = source.indexOf('     Self-test.');
    var modulePart = testMarker >= 0 ? source.substring(0, testMarker) : source;

    function loaderFor(text) {
      return function (extraWindow) {
        return loadModule(text, extraWindow);
      };
    }

    var baseline = runSuite(loaderFor(source));
    var ok = baseline.failed === 0;
    console.log('');
    console.log('SELF-TEST baseline: ' + baseline.passed + ' passed, ' +
      baseline.failed + ' failed, ' + baseline.checks + ' checks');
    var index;
    var mutation;
    var occurrences;
    var mutated;
    var result;
    var caught;
    for (index = 0; index < MUTATIONS.length; index++) {
      mutation = MUTATIONS[index];
      occurrences = modulePart.split(mutation.search).length - 1;
      if (occurrences !== 1) {
        console.log('SABOTAGE FAIL: ' + mutation.name +
          ' (target occurs ' + occurrences + ' times)');
        ok = false;
        continue;
      }
      mutated = source.replace(mutation.search, mutation.replace);
      try {
        VERBOSE = false;
        result = runSuite(loaderFor(mutated));
      } catch (error) {
        VERBOSE = true;
        console.log('SABOTAGE PASS: ' + mutation.name +
          ' (module throws: ' + error.message + ')');
        continue;
      }
      VERBOSE = true;
      caught = result.failed > 0;
      console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' +
        mutation.name + ' (' + result.failed + ' FAIL)');
      if (!caught) {
        ok = false;
      }
    }
    console.log('');
    console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
    if (baseline.failed !== 0) {
      for (index = 0; index < baseline.failures.length; index++) {
        console.log('  ' + baseline.failures[index]);
      }
    }
    process.exit(ok ? 0 : 1);
  }

  if (typeof module !== 'undefined' && module.exports && typeof require === 'function' &&
      require.main === module && typeof process !== 'undefined' &&
      process.argv.indexOf('--self-test') >= 0) {
    module.exports = root.OrbitAwake;
    selfTest(__filename);
  } else if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.OrbitAwake;
  }

}(typeof window !== 'undefined' ? window : this));
