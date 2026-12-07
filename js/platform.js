/*
 * Copyright (c) 2012-2025 LG Electronics
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * ---------------------------------------------------------------------------
 * js/platform.js — Orbit IPTV: webOS platform helpers.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, one global, no dependencies.
 *
 * Origin: ES5 port of four files from enactjs/enact (Apache-2.0),
 * master @ 882f16220af7eb13b0d883010edf522d48c39000:
 *   packages/webos/platform/platform.js
 *   packages/webos/application/application.js   (platformBack only)
 *   packages/webos/keyboard/keyboard.js
 *   packages/webos/lastInputType/lastInputType.js
 * Modified: modern syntax (const/arrow/??/optional chaining/spread) rewritten
 * as strict ES5; ES modules replaced with a single window.OrbitPlatform
 * global; platformBack extended with the window.webOS and window.PalmSystem
 * fallbacks and a final window.close(); lastInputType talks to an injectable
 * callback transport instead of the promise-based LS2Request wrapper.
 * Details: docs/research/port-notices/platform.md; full licence text:
 * licenses/Apache-2.0.txt.
 *
 * API (window.OrbitPlatform):
 *
 *   detect(ua?) -> {
 *     webos: Boolean,          // UA matched a Web0S token
 *     tv?: true,               // UA contains SmartTV
 *     open?: true,             // non-TV branch, deviceInfo has platformVersion*
 *     unknown?: true,          // non-TV branch, no usable deviceInfo / no system
 *     version?: Number,        // 3, 4, 5, 6, 22, 23, 24, 25, 26 (Enact table)
 *     chrome?: Number          // Chrome major from the UA
 *   }
 *       detect()        uses window.navigator.userAgent and caches the result.
 *       detect('...')   parses the given UA, bypasses and does not touch cache.
 *       A UA with "Web0S;" but an unlisted Chrome major yields webos + chrome,
 *       no version (Enact's generic fallback). A UA without "Web0S;" is
 *       webos:false.
 *
 *   version -> Number | undefined
 *       Getter for detect().version. 3 on the E6V (Chrome 38).
 *
 *   isWebOS3() -> Boolean
 *       true only when the platform is webOS and version === 3.
 *
 *   platformBack() -> Boolean
 *       Emulates the remote BACK-to-exit action. Tries, in order:
 *       window.webOSSystem.platformBack -> window.webOS.platformBack ->
 *       window.PalmSystem.platformBack -> window.close(). A missing or
 *       throwing method falls through to the next one; nothing is thrown
 *       out of this function. Returns true if one of the four was invoked,
 *       false if none exists or the only candidate threw.
 *
 *   isKeyboardVisible() -> Boolean
 *       webOSSystem.isKeyboardVisible (PalmSystem fallback). false when the
 *       property or the system object is absent.
 *
 *   getLastInputType(callback, luna?) -> handle | null
 *       Subscribes to luna://com.webos.surfacemanager/getLastInputType
 *       (Enact sets subscribe:true). `callback(type, data)` is called on
 *       every service update with type = data.lastInputType (or
 *       data.inputType); on failure, absent service, absent bridge or an
 *       unusable response it is called once with (null, dataOrNull) and the
 *       caller keeps its own fallback. `luna` defaults to window.OrbitLuna
 *       and may be any object with subscribe(uri, params, onData, onFail) or
 *       request(...); the transport's handle (with cancel(), usually) is
 *       returned. The Surface Manager method is private and its availability
 *       on webOS 3.0 is UNVERIFIED — see the notice file. This function
 *       never throws; a consumer callback that throws is swallowed.
 *
 * Tests: node js/platform.js --self-test
 */
(function (root) {
  'use strict';

  var SURFACE_MANAGER_URI = 'luna://com.webos.surfacemanager/getLastInputType';

  /* Enact platform.js table: Chrome major shipped by each webOS TV release. */
  var WEBOS_VERSIONS = [
    {chrome: 38, version: 3},
    {chrome: 53, version: 4},
    {chrome: 68, version: 5},
    {chrome: 79, version: 6},
    {chrome: 87, version: 22},
    {chrome: 94, version: 23},
    {chrome: 108, version: 24},
    {chrome: 120, version: 25},
    {chrome: 132, version: 26}
  ];

  /* Ordered like Enact's `platforms` array: exact table first, then a
     generic Chrome capture, then a bare Web0S token. */
  var PLATFORM_MATCHERS = [];
  (function () {
    var index, entry;
    for (index = 0; index < WEBOS_VERSIONS.length; index++) {
      entry = WEBOS_VERSIONS[index];
      PLATFORM_MATCHERS.push({
        regex: new RegExp('Web0S;.*Chrome/' + entry.chrome),
        version: entry.version,
        chrome: entry.chrome
      });
    }
    PLATFORM_MATCHERS.push({regex: /Web0S;.*Chrome\/(\d+)/});
    PLATFORM_MATCHERS.push({regex: /Web0S;/});
  }());

  /* Builds one independent API instance around a window-like object. The
     factory exists so the self-test can exercise platformBack/transport
     combinations with fake globals without touching the real window. */
  function createPlatform(scope) {
    var self = scope || {};
    var cached = null;

    function note(error) {
      if (self.ORBIT_DEBUG && self.console && error) {
        self.console.log('orbit:', error);
      }
    }

    function safeGet(owner, name) {
      try {
        return owner ? owner[name] : null;
      } catch (error) {
        note(error);
        return null;
      }
    }

    /* webOSSystem first, PalmSystem as the webOS 3.0-era fallback. */
    function system() {
      var found = safeGet(self, 'webOSSystem');
      if (found) {
        return found;
      }
      return safeGet(self, 'PalmSystem');
    }

    function parseUserAgent(userAgent) {
      var ua = typeof userAgent === 'string' ? userAgent : '';
      var info = {webos: false};
      var device;
      var legacy;
      var index;
      var matcher;
      var match;

      if (ua.indexOf('SmartTV') > -1) {
        info.tv = true;
      } else {
        device = system();
        if (!device) {
          info.unknown = true;
        } else {
          /* Enact probes deviceInfo on the non-SmartTV (open webOS) branch
             and calls stageReady() there; both are optional and guarded. */
          try {
            legacy = JSON.parse(device.deviceInfo || '{}');
            if (legacy &&
                typeof legacy.platformVersionMajor !== 'undefined' &&
                typeof legacy.platformVersionMinor !== 'undefined') {
              info.open = true;
            } else {
              info.unknown = true;
            }
          } catch (error) {
            info.open = true;
          }
          try {
            if (typeof device.stageReady === 'function') {
              device.stageReady();
            }
          } catch (error2) {
            note(error2);
          }
        }
      }

      for (index = 0; index < PLATFORM_MATCHERS.length; index++) {
        matcher = PLATFORM_MATCHERS[index];
        match = matcher.regex.exec(ua);
        if (match) {
          info.webos = true;
          if (matcher.version) {
            info.version = matcher.version;
          }
          if (matcher.chrome) {
            info.chrome = matcher.chrome;
          } else if (match[1]) {
            info.chrome = Number(match[1]);
          }
          break;
        }
      }

      return info;
    }

    function detect(userAgent) {
      var ua = '';
      if (typeof userAgent === 'string') {
        return parseUserAgent(userAgent);
      }
      if (cached) {
        return cached;
      }
      if (!system()) {
        return {webos: false, unknown: true};
      }
      try {
        if (self.navigator && typeof self.navigator.userAgent === 'string') {
          ua = self.navigator.userAgent;
        }
      } catch (error) {
        note(error);
      }
      cached = parseUserAgent(ua);
      return cached;
    }

    function isWebOS3() {
      var info = detect();
      return info.webos === true && info.version === 3;
    }

    function callPlatformBack(owner) {
      var method;
      if (!owner) {
        return false;
      }
      try {
        method = owner.platformBack;
      } catch (error) {
        note(error);
        return false;
      }
      if (typeof method !== 'function') {
        return false;
      }
      try {
        method.call(owner);
        return true;
      } catch (error2) {
        note(error2);
        return false;
      }
    }

    function platformBack() {
      if (callPlatformBack(safeGet(self, 'webOSSystem'))) {
        return true;
      }
      if (callPlatformBack(safeGet(self, 'webOS'))) {
        return true;
      }
      if (callPlatformBack(safeGet(self, 'PalmSystem'))) {
        return true;
      }
      var close = safeGet(self, 'close');
      if (typeof close === 'function') {
        try {
          close.call(self);
          return true;
        } catch (error) {
          note(error);
        }
      }
      return false;
    }

    function isKeyboardVisible() {
      var device = system();
      if (!device) {
        return false;
      }
      try {
        return !!device.isKeyboardVisible;
      } catch (error) {
        note(error);
        return false;
      }
    }

    function extractInputType(data) {
      if (!data) {
        return null;
      }
      if (typeof data === 'string') {
        return data.length ? data : null;
      }
      try {
        if (typeof data.lastInputType === 'string' && data.lastInputType) {
          return data.lastInputType;
        }
        if (typeof data.inputType === 'string' && data.inputType) {
          return data.inputType;
        }
      } catch (error) {
        note(error);
      }
      return null;
    }

    function deliver(callback, type, data) {
      if (!callback) {
        return;
      }
      try {
        callback(type, data);
      } catch (error) {
        note(error);
      }
    }

    function getLastInputType(callback, luna) {
      var cb = typeof callback === 'function' ? callback : null;
      var transport = luna || safeGet(self, 'OrbitLuna');
      var params = {subscribe: true};
      var failureDelivered = false;

      function onData(data) {
        var type;
        if (data && data.returnValue === false) {
          onFailure(data);
          return;
        }
        type = extractInputType(data);
        if (type) {
          deliver(cb, type, data);
        } else {
          deliver(cb, null, data);
        }
      }

      function onFailure(data) {
        if (failureDelivered) {
          return;
        }
        failureDelivered = true;
        deliver(cb, null, data || null);
      }

      if (!transport) {
        onFailure(null);
        return null;
      }

      try {
        if (typeof transport.subscribe === 'function') {
          return transport.subscribe(SURFACE_MANAGER_URI, params, onData, onFailure) || null;
        }
        if (typeof transport.request === 'function') {
          return transport.request(SURFACE_MANAGER_URI, params, onData, onFailure) || null;
        }
      } catch (error) {
        note(error);
      }

      onFailure(null);
      return null;
    }

    var api = {
      detect: detect,
      isWebOS3: isWebOS3,
      platformBack: platformBack,
      isKeyboardVisible: isKeyboardVisible,
      getLastInputType: getLastInputType
    };

    /* `version` stays live: detect() is cached per instance, so a getter
       costs one call and never re-parses the UA. */
    if (typeof Object.defineProperty === 'function') {
      try {
        Object.defineProperty(api, 'version', {
          enumerable: true,
          configurable: true,
          get: function () {
            return detect().version;
          }
        });
      } catch (error3) {
        api.version = detect().version;
      }
    } else {
      api.version = detect().version;
    }

    return api;
  }

  /* ---------------------------------------------------------------
     Self-test. `node js/platform.js --self-test` runs quietly and sets
     exit code 1 on failures; `node js/platform.js` prints every check.
     The harness uses createPlatform() with fake scopes, so it needs no
     filesystem, vm or network and stays strict ES5.
     --------------------------------------------------------------- */

  function pad(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function runSelfTest(verbose) {
    var checks = 0;
    var passed = 0;
    var failed = 0;

    function check(ok, label, detail) {
      checks = checks + 1;
      if (ok) {
        passed = passed + 1;
        if (verbose) {
          console.log('PASS ' + pad(checks) + ' ' + label);
        }
      } else {
        failed = failed + 1;
        console.log('FAIL ' + pad(checks) + ' ' + label +
          (detail ? ' -> ' + detail : ''));
      }
      return ok;
    }

    function same(label, actual, expected) {
      var actualText = JSON.stringify(actual);
      var expectedText = JSON.stringify(expected);
      return check(actualText === expectedText, label,
        'expected ' + expectedText + ', got ' + actualText);
    }

    function makeBackScope(options) {
      var calls = [];
      var scope = {};
      function recorder(name) {
        return function () {
          calls.push(name);
          return true;
        };
      }
      if (options.system) {
        scope.webOSSystem = {platformBack: recorder('webOSSystem')};
      }
      if (options.webos) {
        scope.webOS = {platformBack: recorder('webOS')};
      }
      if (options.palm) {
        scope.PalmSystem = {platformBack: recorder('PalmSystem')};
      }
      if (options.close === 'throw') {
        scope.close = function () {
          calls.push('close');
          throw new Error('close blocked');
        };
      } else if (options.close !== false) {
        scope.close = function () {
          calls.push('close');
        };
      }
      return {scope: scope, calls: calls};
    }

    function makeTransport(kind) {
      var log = {
        uri: null,
        params: null,
        onData: null,
        onFail: null,
        calls: 0,
        cancelled: false
      };
      var transport = {};
      function record(uri, params, onData, onFail) {
        log.calls = log.calls + 1;
        log.uri = uri;
        log.params = params;
        log.onData = onData;
        log.onFail = onFail;
        return {
          cancel: function () {
            log.cancelled = true;
          }
        };
      }
      if (kind === 'subscribe' || kind === 'both') {
        transport.subscribe = record;
      }
      if (kind === 'request') {
        transport.request = record;
      }
      if (kind === 'both') {
        transport.request = function () {
          throw new Error('request must not be used when subscribe exists');
        };
      }
      if (kind === 'throwing') {
        transport.subscribe = function () {
          throw new Error('no service');
        };
      }
      return {transport: transport, log: log};
    }

    var UA_HEAD = 'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) ';
    var UA_TAIL = ' Safari/537.36 WebAppManager';
    var VERSION_CASES = [
      {chrome: 38, version: 3, build: '38.0.2125.122'},
      {chrome: 53, version: 4, build: '53.0.2785.34'},
      {chrome: 68, version: 5, build: '68.0.3440.106'},
      {chrome: 79, version: 6, build: '79.0.3945.79'},
      {chrome: 87, version: 22, build: '87.0.4280.88'},
      {chrome: 94, version: 23, build: '94.0.4606.128'},
      {chrome: 108, version: 24, build: '108.0.5359.211'},
      {chrome: 120, version: 25, build: '120.0.6099.270'},
      {chrome: 132, version: 26, build: '132.0.6834.159'}
    ];
    var index;
    var api;
    var info;
    var fixture;
    var expected;
    var bit;
    var transport;
    var calls;

    function uaFor(build) {
      return UA_HEAD + 'Chrome/' + build + UA_TAIL;
    }

    function scopeFor(ua) {
      return {navigator: {userAgent: ua}, webOSSystem: {}};
    }

    /* --- UA table: every Enact entry, through detect() and the getter --- */
    for (index = 0; index < VERSION_CASES.length; index++) {
      (function (entry) {
        var ua = uaFor(entry.build);
        var local = createPlatform(scopeFor(ua));
        var parsed = local.detect();

        same('UA Chrome ' + entry.chrome + ' -> version ' + entry.version,
          parsed.version, entry.version);
        same('UA Chrome ' + entry.chrome + ' -> chrome field',
          parsed.chrome, entry.chrome);
        check(parsed.webos === true,
          'UA Chrome ' + entry.chrome + ' -> webos true');
        check(parsed.tv === true,
          'UA Chrome ' + entry.chrome + ' -> tv true');
        same('detect(ua) bypasses window for Chrome ' + entry.chrome,
          local.detect(ua).version, entry.version);
        same('version getter Chrome ' + entry.chrome,
          local.version, entry.version);
        same('isWebOS3 Chrome ' + entry.chrome,
          local.isWebOS3(), entry.version === 3);
      }(VERSION_CASES[index]));
    }

    /* --- UA fallbacks and cache behaviour --- */
    info = createPlatform({}).detect(
      'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/140.0.7000.1 Safari/537.36 WebAppManager'
    );
    same('unknown Chrome: webos', info.webos, true);
    same('unknown Chrome: chrome', info.chrome, 140);
    check(typeof info.version === 'undefined',
      'unknown Chrome has no webOS version');

    info = createPlatform({}).detect(
      'Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36'
    );
    same('Web0S without Chrome: webos', info.webos, true);
    check(typeof info.chrome === 'undefined',
      'Web0S without Chrome has no chrome field');
    check(typeof info.version === 'undefined',
      'Web0S without Chrome has no version');

    info = createPlatform({}).detect(
      'Mozilla/5.0 (Linux; Android 9; SmartTV) AppleWebKit/537.36'
    );
    same('SmartTV without Web0S: webos false', info.webos, false);
    same('SmartTV without Web0S: tv true', info.tv, true);

    info = createPlatform({}).detect(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ' +
      '(KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
    );
    same('desktop Chrome: webos false', info.webos, false);
    check(typeof info.version === 'undefined',
      'desktop Chrome has no version');
    same('desktop Chrome: unknown marker', info.unknown, true);

    same('detect() without any webOS object',
      createPlatform({}).detect(), {webos: false, unknown: true});

    api = createPlatform(scopeFor(uaFor('38.0.2125.122')));
    same('cached version before explicit parse', api.version, 3);
    same('detect(ua) bypasses cache',
      api.detect(uaFor('132.0.6834.159')).version, 26);
    same('cache not poisoned by detect(ua)', api.version, 3);
    check(api.detect() === api.detect(),
      'detect() returns the cached object');
    same('detect(null) falls back to window',
      createPlatform(scopeFor(uaFor('53.0.2785.34'))).detect(null).version, 4);

    info = createPlatform({webOSSystem: {}}).detect('');
    same('empty UA with system: webos false', info.webos, false);
    same('empty UA with system: unknown', info.unknown, true);

    /* --- platformBack: all 8 present/absent combinations --- */
    for (bit = 0; bit < 8; bit++) {
      fixture = makeBackScope({
        system: !!(bit & 1),
        webos: !!(bit & 2),
        palm: !!(bit & 4)
      });
      expected = (bit & 1) ? 'webOSSystem'
        : (bit & 2) ? 'webOS'
          : (bit & 4) ? 'PalmSystem' : 'close';
      api = createPlatform(fixture.scope);
      check(api.platformBack() === true,
        'platformBack combo ' + bit + ' returns true');
      same('platformBack combo ' + bit + ' chain order',
        fixture.calls, [expected]);
    }

    fixture = makeBackScope({close: false});
    same('platformBack with nothing available returns false',
      createPlatform(fixture.scope).platformBack(), false);
    same('platformBack with nothing available calls nothing',
      fixture.calls, []);

    fixture = makeBackScope({close: 'throw'});
    same('throwing close returns false',
      createPlatform(fixture.scope).platformBack(), false);
    same('throwing close is still attempted', fixture.calls, ['close']);

    calls = [];
    api = createPlatform({
      webOSSystem: {
        platformBack: function () {
          calls.push('system');
          throw new Error('not supported');
        }
      },
      webOS: {
        platformBack: function () {
          calls.push('webOS');
        }
      },
      close: function () {
        calls.push('close');
      }
    });
    same('throwing webOSSystem falls through to webOS',
      api.platformBack(), true);
    same('throwing webOSSystem chain', calls, ['system', 'webOS']);

    calls = [];
    api = createPlatform({
      webOSSystem: {platformBack: 'not a function'},
      PalmSystem: {
        platformBack: function () {
          calls.push('palm');
        }
      },
      close: function () {
        calls.push('close');
      }
    });
    same('non-function platformBack is skipped', api.platformBack(), true);
    same('non-function platformBack chain', calls, ['palm']);

    calls = [];
    api = createPlatform({
      webOS: {
        platformBack: function () {
          calls.push('webOS');
        }
      },
      close: function () {
        calls.push('close');
      }
    });
    same('PalmSystem absence does not block webOS', api.platformBack(), true);
    same('PalmSystem absence chain', calls, ['webOS']);

    var getterThrew = false;
    var throwingOwner = {};
    Object.defineProperty(throwingOwner, 'webOSSystem', {
      get: function () {
        getterThrew = true;
        throw new Error('getter');
      }
    });
    throwingOwner.webOS = {
      platformBack: function () {}
    };
    api = createPlatform(throwingOwner);
    same('throwing webOSSystem getter falls through',
      api.platformBack(), true);
    check(getterThrew, 'throwing webOSSystem getter was read once');

    var thisBound = false;
    var owner = {
      platformBack: function () {
        thisBound = this === owner;
      }
    };
    api = createPlatform({webOSSystem: owner});
    api.platformBack();
    check(thisBound, 'platformBack is called with its owner as this');

    api = createPlatform({
      webOSSystem: {
        platformBack: function () {
          return false;
        }
      }
    });
    same('platformBack return value of the method is ignored',
      api.platformBack(), true);

    /* --- isKeyboardVisible --- */
    same('keyboard visible true',
      createPlatform({webOSSystem: {isKeyboardVisible: true}})
        .isKeyboardVisible(), true);
    same('keyboard visible false',
      createPlatform({webOSSystem: {isKeyboardVisible: false}})
        .isKeyboardVisible(), false);
    same('keyboard property absent -> false',
      createPlatform({webOSSystem: {}}).isKeyboardVisible(), false);
    same('keyboard PalmSystem fallback',
      createPlatform({PalmSystem: {isKeyboardVisible: true}})
        .isKeyboardVisible(), true);
    same('keyboard without system -> false',
      createPlatform({}).isKeyboardVisible(), false);
    var keyboardOwner = {};
    Object.defineProperty(keyboardOwner, 'isKeyboardVisible', {
      get: function () {
        throw new Error('keyboard getter');
      }
    });
    same('keyboard throwing getter -> false',
      createPlatform({webOSSystem: keyboardOwner}).isKeyboardVisible(), false);

    /* --- getLastInputType: success and updates --- */
    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    var handle = api.getLastInputType(function (type, data) {
      calls.push([type, data]);
    }, transport.transport);
    check(handle !== null, 'getLastInputType returns the transport handle');
    same('getLastInputType service URI', transport.log.uri,
      'luna://com.webos.surfacemanager/getLastInputType');
    same('getLastInputType subscribes', transport.log.params,
      {subscribe: true});
    check(typeof transport.log.onData === 'function',
      'getLastInputType wires onData');
    check(typeof transport.log.onFail === 'function',
      'getLastInputType wires onFail');

    var remoteData = {returnValue: true, lastInputType: 'remote'};
    transport.log.onData(remoteData);
    same('last input type success', calls[0][0], 'remote');
    check(calls[0][1] === remoteData,
      'service payload is passed through unchanged');
    transport.log.onData({returnValue: true, lastInputType: 'mouse'});
    same('subscription update', calls[1][0], 'mouse');
    same('two updates -> two callbacks', calls.length, 2);

    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    transport.log.onData({returnValue: true, inputType: 'keyboard'});
    same('inputType field fallback', calls, ['keyboard']);

    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    transport.log.onData('remote');
    same('string payload is treated as the type', calls, ['remote']);

    /* --- getLastInputType: absent service / broken responses --- */
    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type, data) {
      calls.push([type, data]);
    }, transport.transport);
    transport.log.onFail({returnValue: false, errorCode: -1, errorText: 'no service'});
    same('absent service -> null type', calls[0][0], null);
    same('absent service -> error payload', calls[0][1].errorCode, -1);
    transport.log.onFail({returnValue: false, errorCode: -1});
    same('failure is delivered once', calls.length, 1);

    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    transport.log.onData({returnValue: false, errorCode: -1});
    same('returnValue false in onData -> null', calls, [null]);
    transport.log.onFail({returnValue: false, errorCode: -1});
    same('returnValue false settles the failure', calls.length, 1);

    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    transport.log.onData({returnValue: true});
    same('response without a type -> null', calls, [null]);

    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    transport.log.onData({returnValue: true, lastInputType: 42});
    same('non-string type is rejected', calls, [null]);

    /* --- getLastInputType: no bridge / bad transport --- */
    calls = [];
    api = createPlatform({});
    var noBridgeHandle = api.getLastInputType(function (type) {
      calls.push(type);
    });
    same('no bridge returns null', noBridgeHandle, null);
    same('no bridge calls back with null', calls, [null]);

    transport = makeTransport('subscribe');
    calls = [];
    api = createPlatform({OrbitLuna: transport.transport});
    var defaultHandle = api.getLastInputType(function (type) {
      calls.push(type);
    });
    check(defaultHandle !== null, 'window.OrbitLuna is the default transport');
    same('default transport URI', transport.log.uri,
      'luna://com.webos.surfacemanager/getLastInputType');
    transport.log.onData({returnValue: true, lastInputType: 'remote'});
    same('default transport success', calls, ['remote']);

    transport = makeTransport('request');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    same('request-only transport is used', transport.log.calls, 1);
    same('request-only transport subscribes too',
      transport.log.params, {subscribe: true});
    check(typeof transport.log.onData === 'function',
      'request-only transport wires onData');
    if (typeof transport.log.onData === 'function') {
      transport.log.onData({returnValue: true, lastInputType: 'remote'});
    }
    same('request-only success', calls, ['remote']);

    transport = makeTransport('both');
    calls = [];
    api = createPlatform({});
    api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    same('subscribe wins over request', transport.log.calls, 1);

    transport = makeTransport('none');
    calls = [];
    api = createPlatform({});
    var noneHandle = api.getLastInputType(function (type) {
      calls.push(type);
    }, transport.transport);
    same('transport without methods returns null', noneHandle, null);
    same('transport without methods calls back with null', calls, [null]);

    transport = makeTransport('throwing');
    calls = [];
    api = createPlatform({});
    var throwHandle;
    var threw = false;
    try {
      throwHandle = api.getLastInputType(function (type) {
        calls.push(type);
      }, transport.transport);
    } catch (error) {
      threw = true;
    }
    check(!threw, 'throwing transport does not escape getLastInputType');
    same('throwing transport returns null', throwHandle, null);
    same('throwing transport calls back with null', calls, [null]);

    transport = makeTransport('subscribe');
    api = createPlatform({});
    var consumerThrew = false;
    var consumerHandle = api.getLastInputType(function () {
      throw new Error('consumer bug');
    }, transport.transport);
    try {
      transport.log.onData({returnValue: true, lastInputType: 'remote'});
    } catch (error2) {
      consumerThrew = true;
    }
    check(!consumerThrew, 'throwing consumer callback is swallowed');
    check(consumerHandle !== null, 'consumer handle survives callback throw');

    transport = makeTransport('subscribe');
    api = createPlatform({});
    var silentHandle = api.getLastInputType(null, transport.transport);
    check(silentHandle !== null, 'missing callback still subscribes');
    transport.log.onData({returnValue: true, lastInputType: 'remote'});
    check(true, 'missing callback does not throw on delivery');

    transport = makeTransport('subscribe');
    api = createPlatform({});
    var cancelHandle = api.getLastInputType(function () {}, transport.transport);
    check(transport.log.cancelled === false, 'handle not cancelled early');
    cancelHandle.cancel();
    check(transport.log.cancelled === true, 'handle cancel reaches transport');

    /* --- summary --- */
    console.log('passed: ' + passed + ', failed: ' + failed +
      ', checks: ' + checks);
    console.log(failed ? 'RESULT: FAIL' : 'RESULT: PASS');
    if (failed && typeof process !== 'undefined' && process) {
      process.exitCode = 1;
    }
    return failed === 0;
  }

  root.OrbitPlatform = createPlatform(root);

  /* Run only when this file is the Node entry point: a test runner that
     require()s the module with its own --self-test flag must not trigger
     this harness. */
  if (typeof process !== 'undefined' && process && process.argv &&
      typeof require === 'function' && typeof module !== 'undefined' &&
      require.main === module) {
    var verbose = true;
    var argIndex;
    for (argIndex = 0; argIndex < process.argv.length; argIndex++) {
      if (process.argv[argIndex] === '--self-test') {
        verbose = false;
      }
    }
    runSelfTest(verbose);
  }
}(typeof window !== 'undefined' ? window : this));
