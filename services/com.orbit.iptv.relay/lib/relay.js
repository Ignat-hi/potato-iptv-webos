/*
 * Orbit IPTV relay service -- loopback HTTP relay.
 *
 * ES5 only (Node 0.12.2 on webOS 3.x).
 *
 * The relay listens on 127.0.0.1 only and exposes:
 *   GET /ping
 *   GET /s/<token>/u/<base64url(absolute upstream URL)>
 *
 * A session carries the upstream headers (User-Agent, Referer, cookies if
 * the caller passes them). Playlists are fetched, rewritten and returned as
 * text; everything else (segments, keys, init maps) is streamed through
 * byte-for-byte. Because the media element requests loopback URLs, the
 * browser never sees the upstream CORS/header problem.
 *
 * Keep-alive is the caller's job: the core creates an ActivityManager
 * activity while the relay runs. An idle timer stops the relay if the app
 * dies without calling relay.stop.
 */
/* eslint-env node */
'use strict';

var http = require('http');
var url = require('url');
var crypto = require('crypto');

var hls = require('./hls');
var upstream = require('./upstream');

var DEFAULT_IDLE_MS = 30 * 60 * 1000;
var DEFAULT_PLAYLIST_MAX_BYTES = 2 * 1024 * 1024;
var DEFAULT_UPSTREAM_TIMEOUT_MS = 20000;
var TOKEN_RE = /^[A-Za-z0-9_-]{8,64}$/;

var PASS_HEADERS = [
  'content-type',
  'content-length',
  'content-range',
  'accept-ranges',
  'last-modified',
  'etag',
  'cache-control',
  'expires'
];

function now() {
  return Date.now();
}

function createRelay(options) {
  var opts = options || {};
  var log = typeof opts.log === 'function' ? opts.log : function () {};
  var onStop = typeof opts.onStop === 'function' ? opts.onStop : function () {};
  var idleTimeoutMs = opts.idleTimeoutMs || DEFAULT_IDLE_MS;
  var playlistMaxBytes = opts.playlistMaxBytes || DEFAULT_PLAYLIST_MAX_BYTES;
  var upstreamTimeoutMs = opts.upstreamTimeoutMs || DEFAULT_UPSTREAM_TIMEOUT_MS;

  var server = null;
  var host = '127.0.0.1';
  var port = 0;
  var sessions = {};
  var sockets = [];
  var startedAt = 0;
  var requests = 0;
  var bytesOut = 0;
  var idleTimer = null;

  function resetIdle() {
    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    if (!server) {
      return;
    }
    idleTimer = setTimeout(function () {
      log('relay idle for ' + Math.round(idleTimeoutMs / 1000) + ' s; stopping');
      stop(function () {});
    }, idleTimeoutMs);
  }

  function fallbackToken() {
    var text = '';
    var i;
    for (i = 0; i < 24; i++) {
      text += Math.floor(Math.random() * 16).toString(16);
    }
    return text;
  }

  function makeToken(cb) {
    try {
      crypto.randomBytes(12, function (err, buf) {
        if (err || !buf) {
          cb(fallbackToken());
          return;
        }
        cb(buf.toString('hex'));
      });
    } catch (err) {
      cb(fallbackToken());
    }
  }

  function buildSessionHeaders(input) {
    var headers = upstream.normalizeHeaders(input.headers);
    if (typeof input.userAgent === 'string' && input.userAgent) {
      headers['user-agent'] = input.userAgent;
    }
    if (typeof input.referrer === 'string' && input.referrer) {
      headers.referer = input.referrer;
    }
    if (!headers['user-agent']) {
      headers['user-agent'] = 'OrbitIPTV/0.2 (+webOS)';
    }
    headers['accept-encoding'] = 'identity';
    return headers;
  }

  function wrapUrl(session, target) {
    return 'http://' + host + ':' + port + '/s/' + session.token +
      '/u/' + hls.toBase64Url(target);
  }

  function addSession(input, cb) {
    var provided = typeof input.token === 'string' && TOKEN_RE.test(input.token)
      ? input.token
      : null;

    function finish(token) {
      if (sessions[token]) {
        cb(new Error('relay token already in use'));
        return;
      }
      var session = {
        token: token,
        headers: buildSessionHeaders(input),
        createdAt: now(),
        lastUsed: now(),
        requests: 0,
        bytesOut: 0
      };
      sessions[token] = session;
      cb(null, session);
    }

    if (provided) {
      finish(provided);
      return;
    }
    makeToken(function (generated) {
      var unique = generated;
      while (sessions[unique]) {
        unique = fallbackToken();
      }
      finish(unique);
    });
  }

  function sendJson(res, status, body, headOnly) {
    var buf = upstream.bufferFrom(JSON.stringify(body), 'utf8');
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(buf.length),
      'cache-control': 'no-store',
      'access-control-allow-origin': '*'
    });
    if (headOnly) {
      res.end();
      return;
    }
    res.end(buf);
  }

  function streamThrough(session, upstreamRes, status, req, res) {
    var headers = {};
    var i;
    var key;

    for (i = 0; i < PASS_HEADERS.length; i++) {
      key = PASS_HEADERS[i];
      if (upstreamRes.headers[key] !== undefined) {
        headers[key] = upstreamRes.headers[key];
      }
    }
    headers['access-control-allow-origin'] = '*';
    res.writeHead(status, headers);

    if (req.method === 'HEAD') {
      upstreamRes.resume();
      res.end();
      return;
    }

    upstreamRes.on('data', function (chunk) {
      session.bytesOut += chunk.length;
      bytesOut += chunk.length;
    });
    upstreamRes.on('error', function () {
      try {
        res.destroy();
      } catch (err) {
        /* client already gone */
      }
    });
    res.on('close', function () {
      try {
        if (typeof upstreamRes.destroy === 'function') {
          upstreamRes.destroy();
        } else if (upstreamRes.socket) {
          upstreamRes.socket.destroy();
        }
      } catch (err) {
        /* already closed */
      }
    });
    upstreamRes.pipe(res);
  }

  function handlePlaylist(session, upstreamRes, status, req, res) {
    upstream.readBody(upstreamRes, playlistMaxBytes, function (err, chunks, wireBytes, truncated) {
      var raw;
      var decodeErr;
      if (err) {
        sendJson(res, 502, { ok: false, error: String(err.message || err) }, req.method === 'HEAD');
        return;
      }
      if (truncated) {
        sendJson(res, 502, { ok: false, error: 'playlist exceeds ' + playlistMaxBytes + ' bytes' },
          req.method === 'HEAD');
        return;
      }
      raw = chunks.length ? Buffer.concat(chunks) : upstream.bufferFrom('', 'utf8');
      upstream.decodeBody(raw, upstreamRes.headers['content-encoding'], function (decErr, decoded) {
        var text;
        var out;
        var outHeaders;
        decodeErr = decErr;
        if (decodeErr) {
          sendJson(res, 502, { ok: false, error: 'playlist decode failed: ' + decodeErr.message },
            req.method === 'HEAD');
          return;
        }
        text = decoded.toString('utf8');
        if (!hls.isPlaylistText(text)) {
          outHeaders = {
            'content-type': upstreamRes.headers['content-type'] || 'application/octet-stream',
            'content-length': String(decoded.length),
            'access-control-allow-origin': '*'
          };
          res.writeHead(status, outHeaders);
          if (req.method === 'HEAD') {
            res.end();
          } else {
            res.end(decoded);
          }
          return;
        }
        out = upstream.bufferFrom(hls.rewritePlaylist(text, upstreamRes.orbitFinalUrl, function (absolute) {
          return wrapUrl(session, absolute);
        }), 'utf8');
        session.bytesOut += out.length;
        bytesOut += out.length;
        outHeaders = {
          'content-type': 'application/vnd.apple.mpegurl',
          'content-length': String(out.length),
          'cache-control': 'no-cache',
          'access-control-allow-origin': '*'
        };
        log('playlist ' + status + ' ' + wireBytes + ' -> ' + out.length + ' bytes');
        res.writeHead(status, outHeaders);
        if (req.method === 'HEAD') {
          res.end();
        } else {
          res.end(out);
        }
      });
    });
  }

  function proxy(session, target, req, res) {
    var headers = upstream.mergeHeaders(session.headers, {
      range: req.headers.range,
      'if-none-match': req.headers['if-none-match'],
      'if-modified-since': req.headers['if-modified-since']
    });
    headers['accept-encoding'] = 'identity';

    upstream.open(target, {
      method: 'GET',
      headers: headers,
      timeoutMs: upstreamTimeoutMs,
      maxRedirects: 5
    }, function (err, upstreamRes) {
      var status;
      var contentType;
      var playlist;
      if (err) {
        sendJson(res, 502, { ok: false, error: String(err.message || err) },
          req.method === 'HEAD');
        return;
      }
      status = upstreamRes.statusCode;
      contentType = upstreamRes.headers['content-type'] || '';
      playlist = status >= 200 && status < 300 &&
        hls.looksLikePlaylist(contentType, upstreamRes.orbitFinalUrl || target);
      if (playlist) {
        handlePlaylist(session, upstreamRes, status, req, res);
        return;
      }
      streamThrough(session, upstreamRes, status, req, res);
    });
  }

  function handleRequest(req, res) {
    var parsed;
    var pathname;
    var parts;
    var token;
    var session;
    var target;

    requests += 1;
    resetIdle();

    try {
      parsed = url.parse(req.url || '/', true);
    } catch (parseErr) {
      sendJson(res, 400, { ok: false, error: 'bad url' });
      return;
    }
    pathname = parsed.pathname || '/';

    if (pathname === '/ping') {
      sendJson(res, 200, {
        ok: true,
        service: 'com.orbit.iptv.relay',
        port: port,
        uptimeMs: startedAt ? now() - startedAt : 0
      }, req.method === 'HEAD');
      return;
    }

    parts = pathname.split('/');
    if (parts.length !== 5 || parts[1] !== 's' || parts[3] !== 'u') {
      sendJson(res, 404, { ok: false, error: 'not found' });
      return;
    }
    token = parts[2];
    session = sessions[token];
    if (!session) {
      sendJson(res, 404, { ok: false, error: 'unknown session' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'method not allowed' });
      return;
    }
    try {
      target = hls.fromBase64Url(parts[4]);
    } catch (decodeErr) {
      target = '';
    }
    if (!hls.isHttpUrl(target)) {
      sendJson(res, 400, { ok: false, error: 'bad target' });
      return;
    }
    session.requests += 1;
    session.lastUsed = now();
    proxy(session, target, req, res);
  }

  function ensureServer(input, cb) {
    var requestedPort;
    var requestedHost;
    var settled = false;
    var candidate;

    if (server) {
      cb(null);
      return;
    }

    requestedPort = input.port === undefined ? 0 : parseInt(input.port, 10);
    requestedHost = typeof input.host === 'string' && input.host
      ? input.host
      : '127.0.0.1';

    if (!isFinite(requestedPort) || requestedPort < 0 || requestedPort > 65535) {
      cb(new Error('invalid port'));
      return;
    }
    if (requestedHost !== '127.0.0.1' && requestedHost !== 'localhost' &&
        requestedHost !== '::1') {
      cb(new Error('relay binds loopback only'));
      return;
    }

    try {
      candidate = http.createServer(function (req, res) {
        handleRequest(req, res);
      });
    } catch (err) {
      cb(err);
      return;
    }

    candidate.on('connection', function (socket) {
      sockets.push(socket);
      socket.on('close', function () {
        var index = sockets.indexOf(socket);
        if (index >= 0) {
          sockets.splice(index, 1);
        }
      });
    });
    candidate.on('clientError', function (err, socket) {
      try {
        socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
      } catch (socketErr) {
        /* already closed */
      }
    });
    candidate.on('error', function (err) {
      if (!settled) {
        settled = true;
        try {
          candidate.close();
        } catch (closeErr) {
          /* not listening */
        }
        cb(err);
        return;
      }
      log('relay server error: ' + String(err.message || err));
    });
    candidate.listen(requestedPort, requestedHost, function () {
      if (settled) {
        return;
      }
      settled = true;
      server = candidate;
      host = requestedHost;
      port = candidate.address().port;
      startedAt = now();
      resetIdle();
      log('relay listening on ' + host + ':' + port);
      cb(null);
    });
  }

  function start(input, cb) {
    var value = input || {};
    ensureServer(value, function (err) {
      if (err) {
        cb(err);
        return;
      }
      addSession(value, function (sessionErr, session) {
        var info;
        if (sessionErr) {
          cb(sessionErr);
          return;
        }
        resetIdle();
        info = {
          ok: true,
          running: true,
          host: host,
          port: port,
          token: session.token,
          base: 'http://' + host + ':' + port
        };
        if (typeof value.url === 'string' && value.url) {
          info.relayUrl = wrapUrl(session, value.url);
          info.target = value.url;
        }
        cb(null, info);
      });
    });
  }

  function closeSession(token, cb) {
    var done = typeof cb === 'function' ? cb : function () {};
    if (!token || !sessions[token]) {
      done(null, false);
      return;
    }
    delete sessions[token];
    if (Object.keys(sessions).length === 0) {
      stop(function () {
        done(null, true);
      });
      return;
    }
    resetIdle();
    done(null, true);
  }

  function stop(cb) {
    var done = typeof cb === 'function' ? cb : function () {};
    var current = server;
    var i;
    var closed = false;

    if (idleTimer) {
      clearTimeout(idleTimer);
      idleTimer = null;
    }
    sessions = {};
    if (!current) {
      onStop();
      done();
      return;
    }
    server = null;
    port = 0;
    startedAt = 0;

    function finishStop() {
      if (closed) {
        return;
      }
      closed = true;
      onStop();
      done();
    }

    try {
      current.close(finishStop);
    } catch (err) {
      finishStop();
      return;
    }
    /* server.close() waits for keep-alive sockets; drop them. */
    for (i = sockets.length - 1; i >= 0; i--) {
      try {
        sockets[i].destroy();
      } catch (err) {
        /* already closed */
      }
    }
    sockets = [];
  }

  function status() {
    var tokens = Object.keys(sessions);
    var list = [];
    var i;
    for (i = 0; i < tokens.length; i++) {
      list.push({
        token: tokens[i],
        createdAt: sessions[tokens[i]].createdAt,
        requests: sessions[tokens[i]].requests,
        bytesOut: sessions[tokens[i]].bytesOut
      });
    }
    return {
      running: !!server,
      host: host,
      port: port,
      uptimeMs: server && startedAt ? now() - startedAt : 0,
      requests: requests,
      bytesOut: bytesOut,
      sessions: list
    };
  }

  function wrap(token, target) {
    if (!server || !token || !sessions[token]) {
      return null;
    }
    if (!hls.isHttpUrl(target)) {
      return null;
    }
    return wrapUrl(sessions[token], target);
  }

  return {
    start: start,
    stop: stop,
    status: status,
    wrap: wrap,
    closeSession: closeSession,
    isRunning: function () {
      return !!server;
    }
  };
}

module.exports = {
  create: createRelay
};
