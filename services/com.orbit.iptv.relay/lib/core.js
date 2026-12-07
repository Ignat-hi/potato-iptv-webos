/*
 * Orbit IPTV relay service -- Luna command layer.
 *
 * ES5 only (Node 0.12.2 on webOS 3.x).
 *
 * Commands registered on luna://com.orbit.iptv.relay:
 *   ping          -- liveness
 *   fetch         -- fetch a URL from Node (no browser CORS), base64 body
 *   probe         -- HEAD/GET reachability + content-type
 *   relay.start   -- start the loopback relay (or add a session to it)
 *   relay.stop    -- stop the relay, or close one session with {token}
 *   relay.status  -- relay state, sessions, counters
 *   relay.wrap    -- wrap one absolute URL for the relay
 *
 * The core is transport-agnostic: attach(service) expects the webos-service
 * API (register(name, handler), activityManager). Tests pass a mock service.
 *
 * Keep-alive: relay.start creates an ActivityManager activity so the
 * 5-second idle timer does not kill the service while the media element is
 * playing. relay.stop (or the relay's idle timeout) completes it.
 */
/* eslint-env node */
'use strict';

var upstream = require('./upstream');
var relayFactory = require('./relay');

var SERVICE_NAME = 'com.orbit.iptv.relay';
var SERVICE_VERSION = '0.1.0';
/* Seconds. The activity is the real keep-alive; this only softens the
   window between relay.start and activityManager.create completing. */
var IDLE_TIMEOUT_SECONDS = 120;

function payloadOf(message) {
  if (message && typeof message.payload === 'object' && message.payload) {
    return message.payload;
  }
  return {};
}

function textOf(value) {
  return typeof value === 'string' ? value.replace(/^\s+|\s+$/g, '') : '';
}

function respond(message, body) {
  if (message && typeof message.respond === 'function') {
    message.respond(body);
  }
}

function respondError(message, text, code) {
  respond(message, {
    returnValue: false,
    errorCode: typeof code === 'number' ? code : -1,
    errorText: text
  });
}

function create(options) {
  var opts = options || {};
  var log = typeof opts.log === 'function' ? opts.log : function (message) {
    try {
      console.log('[orbit-relay] ' + message);
    } catch (err) {
      /* console may be unavailable in a jailed service */
    }
  };

  var state = {
    service: null,
    activity: null,
    activityPending: false,
    subscriptions: {},
    relay: null
  };

  state.relay = opts.relay || relayFactory.create({
    log: log,
    onStop: function () {
      releaseActivity();
    }
  });

  function ensureActivity() {
    var manager;
    if (state.activity || state.activityPending || !state.service) {
      return;
    }
    manager = state.service.activityManager;
    if (!manager || typeof manager.create !== 'function') {
      return;
    }
    state.activityPending = true;
    try {
      manager.create('orbitRelay', function (activity) {
        state.activityPending = false;
        state.activity = activity || null;
        if (state.activity && !state.relay.isRunning()) {
          releaseActivity();
        }
      });
    } catch (err) {
      state.activityPending = false;
      log('activityManager.create failed: ' + String(err.message || err));
    }
  }

  function releaseActivity() {
    var activity = state.activity;
    var manager = state.service && state.service.activityManager;
    state.activity = null;
    if (!activity || !manager || typeof manager.complete !== 'function') {
      return;
    }
    try {
      manager.complete(activity, function () {
        log('activity completed');
      });
    } catch (err) {
      log('activityManager.complete failed: ' + String(err.message || err));
    }
  }

  function countSubscriptions() {
    return Object.keys(state.subscriptions).length;
  }

  function commandPing(message) {
    respond(message, {
      returnValue: true,
      service: SERVICE_NAME,
      version: SERVICE_VERSION,
      time: Date.now()
    });
  }

  function commandFetch(message) {
    var payload = payloadOf(message);
    var target = textOf(payload.url);
    if (!target) {
      respondError(message, 'url is required');
      return;
    }
    upstream.fetch({
      url: target,
      method: textOf(payload.method) || 'GET',
      headers: payload.headers,
      body: typeof payload.body === 'string' ? payload.body : undefined,
      maxBytes: payload.maxBytes,
      timeoutMs: payload.timeoutMs,
      wantText: payload.text === true
    }, function (err, result) {
      if (err) {
        respond(message, {
          returnValue: true,
          ok: false,
          errorText: String(err.message || err),
          errorCode: err.code || ''
        });
        return;
      }
      result.returnValue = true;
      result.ok = true;
      respond(message, result);
    });
  }

  function commandProbe(message) {
    var payload = payloadOf(message);
    var target = textOf(payload.url);
    if (!target) {
      respondError(message, 'url is required');
      return;
    }
    upstream.probe({
      url: target,
      headers: payload.headers,
      timeoutMs: payload.timeoutMs
    }, function (err, result) {
      if (err) {
        respond(message, {
          returnValue: true,
          ok: false,
          reachable: false,
          errorText: String(err.message || err)
        });
        return;
      }
      result.returnValue = true;
      respond(message, result);
    });
  }

  function commandRelayStart(message) {
    var payload = payloadOf(message);
    var input = {
      port: payload.port,
      host: payload.host,
      token: payload.token,
      headers: payload.headers,
      userAgent: payload.userAgent,
      referrer: payload.referrer,
      url: payload.url
    };
    state.relay.start(input, function (err, info) {
      if (err) {
        respondError(message, String(err.message || err));
        return;
      }
      ensureActivity();
      if (message && message.isSubscription) {
        state.subscriptions[String(message.uniqueToken || ('sub' + Date.now()))] = true;
      }
      info.returnValue = true;
      info.subscription = !!(message && message.isSubscription);
      info.subscribers = countSubscriptions();
      respond(message, info);
    });
  }

  function commandRelayStop(message) {
    var payload = payloadOf(message);
    var token = textOf(payload.token);
    if (token) {
      state.relay.closeSession(token, function (err, closed) {
        if (err) {
          respondError(message, String(err.message || err));
          return;
        }
        if (!closed) {
          respondError(message, 'unknown relay session');
          return;
        }
        if (!state.relay.isRunning()) {
          state.subscriptions = {};
          releaseActivity();
        }
        respond(message, {
          returnValue: true,
          ok: true,
          stopped: !state.relay.isRunning()
        });
      });
      return;
    }
    state.relay.stop(function () {
      state.subscriptions = {};
      releaseActivity();
      respond(message, {
        returnValue: true,
        ok: true,
        stopped: true
      });
    });
  }

  function commandRelayStatus(message) {
    var info = state.relay.status();
    info.returnValue = true;
    info.ok = true;
    info.subscribers = countSubscriptions();
    respond(message, info);
  }

  function commandRelayWrap(message) {
    var payload = payloadOf(message);
    var target = textOf(payload.url);
    var token = textOf(payload.token);
    var sessions;
    var relayUrl;
    if (!target) {
      respondError(message, 'url is required');
      return;
    }
    if (!token) {
      sessions = state.relay.status().sessions;
      if (sessions.length === 1) {
        token = sessions[0].token;
      }
    }
    relayUrl = state.relay.wrap(token, target);
    if (!relayUrl) {
      respondError(message, 'relay is not running or the session is unknown');
      return;
    }
    respond(message, {
      returnValue: true,
      ok: true,
      token: token,
      target: target,
      relayUrl: relayUrl
    });
  }

  function onCancelSubscription(message) {
    var key = String(message && message.uniqueToken || '');
    if (key && state.subscriptions[key]) {
      delete state.subscriptions[key];
    }
    log('relay.start subscription cancelled');
  }

  function registerCommand(service, name, onRequest, onCancel) {
    var emitter = null;
    try {
      emitter = service.register(name, onRequest);
    } catch (err) {
      log('register ' + name + ' failed: ' + String(err.message || err));
      return;
    }
    if (emitter && typeof emitter.on === 'function' && onCancel) {
      try {
        emitter.on('cancel', onCancel);
      } catch (err) {
        log('cancel handler for ' + name + ' failed: ' + String(err.message || err));
      }
    }
  }

  function attach(service) {
    if (!service || typeof service.register !== 'function') {
      throw new Error('attach requires a webos-service instance');
    }
    state.service = service;
    try {
      if (service.activityManager) {
        service.activityManager.idleTimeout = IDLE_TIMEOUT_SECONDS;
      }
    } catch (err) {
      log('setting activityManager.idleTimeout failed: ' + String(err.message || err));
    }

    registerCommand(service, 'ping', commandPing);
    registerCommand(service, 'fetch', commandFetch);
    registerCommand(service, 'probe', commandProbe);
    registerCommand(service, 'relay.start', commandRelayStart, onCancelSubscription);
    registerCommand(service, 'relay.stop', commandRelayStop);
    registerCommand(service, 'relay.status', commandRelayStatus);
    registerCommand(service, 'relay.wrap', commandRelayWrap);

    return api;
  }

  var api = {
    attach: attach,
    relay: function () {
      return state.relay;
    },
    subscriptions: countSubscriptions,
    debugState: function () {
      return {
        subscriptions: countSubscriptions(),
        activity: !!state.activity,
        activityPending: state.activityPending
      };
    },
    dispose: function (cb) {
      state.relay.stop(function () {
        state.subscriptions = {};
        releaseActivity();
        if (typeof cb === 'function') {
          cb();
        }
      });
    }
  };

  return api;
}

module.exports = {
  create: create,
  attach: function (service, options) {
    return create(options).attach(service);
  }
};
