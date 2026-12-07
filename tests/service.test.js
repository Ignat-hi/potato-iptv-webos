/*
 * tests/service.test.js -- mock Luna-bus tests for the bundled JS service
 * services/com.orbit.iptv.relay.
 *
 * The service is ES5/Node 0.12 code; this harness runs on a normal Node and
 * never needs a TV. It provides:
 *   - a mock webos-service implementation (register/respond/activities);
 *   - local HTTP upstreams for fetch, redirects, gzip, truncation, timeout,
 *     HEAD-fallback probes, HLS playlists and TS segments;
 *   - end-to-end checks through the real Luna command handlers and the real
 *     loopback relay (no mocks below the command layer);
 *   - --self-test: copies the service to a temp dir, applies one sabotage
 *     mutation at a time, and requires the suite to fail for each one.
 *
 * Run:
 *   node tests/service.test.js
 *   node tests/service.test.js --self-test
 *   node tests/service.test.js --suite-only --module-root <dir>   (internal)
 */
'use strict';

var fs = require('fs');
var http = require('http');
var os = require('os');
var path = require('path');
var zlib = require('zlib');
var childProcess = require('child_process');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var SUITE_ONLY = ARGS.indexOf('--suite-only') >= 0;
var VERBOSE = !SUITE_ONLY;

var ROOT = path.resolve(__dirname, '..');
var SERVICE_ROOT = path.join(ROOT, 'services', 'com.orbit.iptv.relay');
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex] === '--module-root' && ARGS[argIndex + 1]) {
    SERVICE_ROOT = path.resolve(ARGS[argIndex + 1]);
  }
}

var checks = 0;
var passed = 0;
var failed = 0;
var failures = [];

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) {
      console.log('PASS ' + pad(checks) + ' ' + label);
    }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : ''));
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function contains(label, value, needle) {
  var text = String(value === undefined || value === null ? '' : value);
  return check(text.indexOf(needle) >= 0, label,
    'expected to contain ' + JSON.stringify(needle) + ', got ' + JSON.stringify(text));
}

/* ------------------------------------------------------------------ */
/* Modules under test                                                  */
/* ------------------------------------------------------------------ */

function loadModules() {
  return {
    upstream: require(path.join(SERVICE_ROOT, 'lib', 'upstream.js')),
    hls: require(path.join(SERVICE_ROOT, 'lib', 'hls.js')),
    relay: require(path.join(SERVICE_ROOT, 'lib', 'relay.js')),
    core: require(path.join(SERVICE_ROOT, 'lib', 'core.js'))
  };
}

var MODS = loadModules();

/* ------------------------------------------------------------------ */
/* Mock webos-service                                                  */
/* ------------------------------------------------------------------ */

function MockActivityManager() {
  this.created = [];
  this.completed = [];
  this.idleTimeout = 0;
}

MockActivityManager.prototype.create = function (name, cb) {
  var activity = { id: 'activity-' + (this.created.length + 1), name: name };
  this.created.push(activity);
  setTimeout(function () {
    cb(activity);
  }, 0);
};

MockActivityManager.prototype.complete = function (activity, cb) {
  this.completed.push(activity);
  if (typeof cb === 'function') {
    cb(activity);
  }
};

function MockService(name) {
  this.name = name;
  this.commands = {};
  this.activityManager = new MockActivityManager();
}

MockService.prototype.register = function (name, handler) {
  var command = this.commands[name];
  if (!command) {
    command = { request: null, cancel: null };
    this.commands[name] = command;
  }
  if (typeof handler === 'function') {
    command.request = handler;
  }
  return {
    on: function (event, fn) {
      if (event === 'request') {
        command.request = fn;
      } else if (event === 'cancel') {
        command.cancel = fn;
      }
      return this;
    }
  };
};

var tokenSeq = 0;

/*
 * callCommand(service, name, payload, opts, cb) -> handle
 * cb(null, firstResponse) or cb(error). opts: {subscribe, timeoutMs}.
 */
function callCommand(service, name, payload, opts, cb) {
  var command = service.commands[name];
  var settings = opts || {};
  var settled = false;
  var timer;
  var message;

  if (!command || typeof command.request !== 'function') {
    cb(new Error('command is not registered: ' + name));
    return null;
  }

  message = {
    payload: payload || {},
    isSubscription: !!settings.subscribe,
    uniqueToken: 'token-' + (++tokenSeq),
    respond: function (body) {
      if (settled) {
        return;
      }
      settled = true;
      clearTimeout(timer);
      cb(null, body);
    }
  };

  timer = setTimeout(function () {
    if (settled) {
      return;
    }
    settled = true;
    cb(new Error('no response from ' + name));
  }, settings.timeoutMs || 5000);

  command.request(message);

  return {
    message: message,
    cancel: function () {
      if (command.cancel) {
        command.cancel(message);
      }
    }
  };
}

function waitFor(predicate, timeoutMs, cb) {
  var started = Date.now();
  (function poll() {
    if (predicate()) {
      cb(null);
      return;
    }
    if (Date.now() - started > timeoutMs) {
      cb(new Error('condition was not met in ' + timeoutMs + ' ms'));
      return;
    }
    setTimeout(poll, 10);
  }());
}

/* ------------------------------------------------------------------ */
/* Local HTTP helpers                                                  */
/* ------------------------------------------------------------------ */

function httpGet(port, requestPath, cb) {
  var settled = false;
  var req = http.request({
    host: '127.0.0.1',
    port: port,
    path: requestPath,
    method: 'GET'
  }, function (res) {
    var chunks = [];
    res.on('data', function (chunk) {
      chunks.push(chunk);
    });
    res.on('end', function () {
      if (settled) {
        return;
      }
      settled = true;
      cb(null, {
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks)
      });
    });
  });
  req.on('error', function (err) {
    if (settled) {
      return;
    }
    settled = true;
    cb(err);
  });
  req.setTimeout(8000, function () {
    if (settled) {
      return;
    }
    settled = true;
    req.abort();
    cb(new Error('http client timeout'));
  });
  req.end();
}

function closedLoopbackPort(cb) {
  var server = http.createServer();
  server.listen(0, '127.0.0.1', function () {
    var port = server.address().port;
    server.close(function () {
      cb(port);
    });
  });
}

/* ------------------------------------------------------------------ */
/* Upstream test server                                                */
/* ------------------------------------------------------------------ */

var UPSTREAM = null;
var UPSTREAM_SOCKETS = [];
var CLOSED_PORT = 0;

function startUpstream(cb) {
  var big = Buffer.alloc(100 * 1024);
  var seg = Buffer.alloc(32 * 1024);
  var key = Buffer.alloc(16, 7);
  var gzipped = zlib.gzipSync(Buffer.from('{"ok":true}', 'utf8'));
  var masterText = '';
  var mediaText = '';
  var i;

  for (i = 0; i < big.length; i++) {
    big[i] = i % 251;
  }
  for (i = 0; i < seg.length; i++) {
    seg[i] = 0x47;
  }

  var server = http.createServer(function (req, res) {
    var pathname = String(req.url || '/').split('?')[0];
    var headers;

    UPSTREAM.requests.push({
      method: req.method,
      url: req.url,
      headers: req.headers
    });

    if (pathname === '/ok.txt') {
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('hello');
      return;
    }
    if (pathname === '/json.gz') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'content-encoding': 'gzip'
      });
      res.end(gzipped);
      return;
    }
    if (pathname === '/redirect') {
      res.writeHead(302, { location: '/ok.txt' });
      res.end();
      return;
    }
    if (pathname === '/redirect-chain') {
      res.writeHead(302, { location: '/redirect' });
      res.end();
      return;
    }
    if (pathname === '/notfound') {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('gone');
      return;
    }
    if (pathname === '/big') {
      res.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': String(big.length)
      });
      res.end(big);
      return;
    }
    if (pathname === '/slow') {
      /* intentionally never answers */
      return;
    }
    if (pathname === '/head405') {
      if (req.method === 'HEAD') {
        res.writeHead(405, { 'content-type': 'text/plain' });
        res.end();
      } else {
        res.writeHead(200, { 'content-type': 'video/mp2t' });
        res.end('x');
      }
      return;
    }
    if (pathname === '/head403') {
      if (req.method === 'HEAD') {
        res.writeHead(403, { 'content-type': 'text/plain' });
        res.end();
      } else {
        res.writeHead(200, { 'content-type': 'video/mp2t' });
        res.end('x');
      }
      return;
    }
    if (pathname === '/echo') {
      headers = JSON.stringify(req.headers);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(headers);
      return;
    }
    if (pathname === '/master.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end(masterText);
      return;
    }
    if (pathname === '/v720/index.m3u8') {
      res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
      res.end(mediaText);
      return;
    }
    if (pathname === '/key.bin') {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(key);
      return;
    }
    if (pathname === '/seg0.ts') {
      res.writeHead(200, {
        'content-type': 'video/mp2t',
        'content-length': String(seg.length)
      });
      res.end(seg);
      return;
    }
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('no route');
  });

  server.on('connection', function (socket) {
    UPSTREAM_SOCKETS.push(socket);
    socket.on('close', function () {
      var index = UPSTREAM_SOCKETS.indexOf(socket);
      if (index >= 0) {
        UPSTREAM_SOCKETS.splice(index, 1);
      }
    });
  });

  UPSTREAM = {
    server: server,
    port: 0,
    base: '',
    requests: [],
    big: big,
    seg: seg
  };

  server.listen(0, '127.0.0.1', function () {
    UPSTREAM.port = server.address().port;
    UPSTREAM.base = 'http://127.0.0.1:' + UPSTREAM.port;
    masterText =
      '#EXTM3U\n' +
      '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=1280x720\n' +
      'v720/index.m3u8\n';
    mediaText =
      '#EXTM3U\n' +
      '#EXT-X-VERSION:3\n' +
      '#EXT-X-TARGETDURATION:4\n' +
      '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n' +
      '#EXTINF:4,\n' +
      'seg0.ts\n' +
      '#EXTINF:4,\n' +
      UPSTREAM.base + '/seg0.ts?absolute=1\n' +
      '#EXT-X-ENDLIST\n';
    closedLoopbackPort(function (port) {
      CLOSED_PORT = port;
      cb(null);
    });
  });
}

function stopUpstream(cb) {
  var i;
  for (i = UPSTREAM_SOCKETS.length - 1; i >= 0; i--) {
    try {
      UPSTREAM_SOCKETS[i].destroy();
    } catch (err) {
      /* already closed */
    }
  }
  UPSTREAM_SOCKETS = [];
  if (!UPSTREAM || !UPSTREAM.server) {
    cb();
    return;
  }
  UPSTREAM.server.close(function () {
    cb();
  });
}

/* ------------------------------------------------------------------ */
/* Test registry and runner                                            */
/* ------------------------------------------------------------------ */

var tests = [];
var coreApi = null;
var service = null;

function test(name, fn) {
  tests.push({ name: name, fn: fn });
}

function runTests(done) {
  var index = 0;
  function next() {
    var item;
    var finished;
    var timer;
    if (index >= tests.length) {
      done();
      return;
    }
    item = tests[index++];
    finished = false;
    timer = setTimeout(function () {
      if (finished) {
        return;
      }
      finished = true;
      check(false, item.name, 'test timed out');
      next();
    }, 20000);

    if (item.fn.length === 0) {
      item.fn();
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      next();
      return;
    }

    item.fn(function () {
      if (finished) {
        return;
      }
      finished = true;
      clearTimeout(timer);
      next();
    });
  }
  next();
}

/* ------------------------------------------------------------------ */
/* Pure module tests                                                   */
/* ------------------------------------------------------------------ */

test('hls: base64url round-trip with +, / and padding', function () {
  var urls = [
    'http://example.com/a/b.m3u8?x=1&y=2',
    'https://cdn.example/seg/0.ts?token=a+b/c=',
    'http://h/é.m3u8'
  ];
  var i;
  for (i = 0; i < urls.length; i++) {
    var encoded = MODS.hls.toBase64Url(urls[i]);
    check(!/[+/=]/.test(encoded), 'hls: encoded URL has no + / =', encoded);
    same('hls: round-trip #' + (i + 1), MODS.hls.fromBase64Url(encoded), urls[i]);
  }
});

test('hls: resolveUri handles relative, absolute and non-http values', function (done) {
  var base = 'http://up/v720/index.m3u8';
  same('hls: relative', MODS.hls.resolveUri(base, 'seg0.ts'), 'http://up/v720/seg0.ts');
  same('hls: parent', MODS.hls.resolveUri(base, '../key.bin'), 'http://up/key.bin');
  same('hls: absolute', MODS.hls.resolveUri(base, 'http://other/x.ts'), 'http://other/x.ts');
  same('hls: fragment', MODS.hls.resolveUri(base, '#x'), '');
  same('hls: data URI', MODS.hls.resolveUri(base, 'data:text/plain;base64,AA'), '');
  same('hls: file URI', MODS.hls.resolveUri(base, 'file:///etc/passwd'), '');
  done();
});

test('hls: rewritePlaylist rewrites segments and URI attributes', function (done) {
  var input =
    '#EXTM3U\n' +
    '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\n' +
    '#EXT-X-MAP:URI="/init.mp4"\n' +
    '#EXTINF:4,\n' +
    'seg0.ts\n' +
    'http://other/abs.ts\n' +
    'data:text/plain;base64,AA\n' +
    '#EXT-X-ENDLIST\n';
  var output = MODS.hls.rewritePlaylist(input, 'http://up/v720/index.m3u8', function (absolute) {
    return 'R(' + absolute + ')';
  });
  contains('hls: key URI rewritten', output,
    'URI="R(http://up/v720/key.bin)"');
  contains('hls: map URI rewritten', output, 'URI="R(http://up/init.mp4)"');
  contains('hls: relative segment rewritten', output, 'R(http://up/v720/seg0.ts)');
  contains('hls: absolute segment rewritten', output, 'R(http://other/abs.ts)');
  contains('hls: data URI left alone', output, 'data:text/plain;base64,AA');
  contains('hls: EXTINF untouched', output, '#EXTINF:4,');
  contains('hls: ENDLIST untouched', output, '#EXT-X-ENDLIST');
  done();
});

test('hls: playlist detection', function (done) {
  same('hls: content type mpegurl', MODS.hls.looksLikePlaylist('application/vnd.apple.mpegurl', 'http://x/y'), true);
  same('hls: URL suffix', MODS.hls.looksLikePlaylist('', 'http://x/y.m3u8?q=1'), true);
  same('hls: segment is not playlist', MODS.hls.looksLikePlaylist('video/mp2t', 'http://x/y.ts'), false);
  same('hls: text with BOM', MODS.hls.isPlaylistText('﻿#EXTM3U\n'), true);
  same('hls: HTML is not playlist', MODS.hls.isPlaylistText('<html></html>'), false);
  done();
});

test('upstream: header normalization and merge', function (done) {
  var normalized = MODS.upstream.normalizeHeaders({
    'User-Agent': 'UA',
    Referer: 'R',
    'X-Number': 5,
    empty: '',
    '': 'dropped'
  });
  same('upstream: lower-cased header name', normalized['user-agent'], 'UA');
  same('upstream: referer kept', normalized.referer, 'R');
  same('upstream: non-string dropped', normalized['x-number'], undefined);
  same('upstream: empty name dropped', normalized[''], undefined);
  same('upstream: merge overrides', MODS.upstream.mergeHeaders(
    { 'user-agent': 'A', referer: 'B' },
    { referer: 'C', 'x-new': 'D' }
  ), { 'user-agent': 'A', referer: 'C', 'x-new': 'D' });
  done();
});

/* ------------------------------------------------------------------ */
/* Core fetch/probe tests                                             */
/* ------------------------------------------------------------------ */

test('fetch: returns status, headers, text and base64 body', function (done) {
  callCommand(service, 'fetch', { url: UPSTREAM.base + '/ok.txt' }, {}, function (err, r) {
    if (!check(!err, 'fetch: command answered', err && err.message)) {
      done();
      return;
    }
    same('fetch: returnValue', r.returnValue, true);
    same('fetch: ok', r.ok, true);
    same('fetch: status', r.status, 200);
    same('fetch: text', r.text, 'hello');
    same('fetch: body decodes', Buffer.from(r.body, 'base64').toString('utf8'), 'hello');
    contains('fetch: content-type', r.headers['content-type'], 'text/plain');
    same('fetch: finalUrl', r.finalUrl, UPSTREAM.base + '/ok.txt');
    done();
  });
});

test('fetch: injects caller User-Agent and Referer', function (done) {
  callCommand(service, 'fetch', {
    url: UPSTREAM.base + '/echo',
    headers: {
      'User-Agent': 'OrbitTest/1.0',
      Referer: 'http://ref.example/page'
    }
  }, {}, function (err, r) {
    var received;
    if (!check(!err, 'fetch headers: command answered', err && err.message)) {
      done();
      return;
    }
    try {
      received = JSON.parse(r.text);
    } catch (parseErr) {
      received = {};
    }
    same('fetch headers: UA forwarded', received['user-agent'], 'OrbitTest/1.0');
    same('fetch headers: Referer forwarded', received.referer, 'http://ref.example/page');
    done();
  });
});

test('fetch: decodes a gzip response body', function (done) {
  callCommand(service, 'fetch', { url: UPSTREAM.base + '/json.gz' }, {}, function (err, r) {
    if (!check(!err, 'fetch gzip: command answered', err && err.message)) {
      done();
      return;
    }
    same('fetch gzip: text decoded', r.text, '{"ok":true}');
    same('fetch gzip: no decodeError', r.decodeError, undefined);
    same('fetch gzip: wire content-encoding', r.headers['content-encoding'], 'gzip');
    done();
  });
});

test('fetch: follows a redirect chain and reports the final URL', function (done) {
  callCommand(service, 'fetch', { url: UPSTREAM.base + '/redirect-chain' }, {}, function (err, r) {
    if (!check(!err, 'fetch redirect: command answered', err && err.message)) {
      done();
      return;
    }
    same('fetch redirect: final status', r.status, 200);
    same('fetch redirect: final URL', r.finalUrl, UPSTREAM.base + '/ok.txt');
    same('fetch redirect: body', r.text, 'hello');
    done();
  });
});

test('fetch: a 404 is a completed request, not a transport error', function (done) {
  callCommand(service, 'fetch', { url: UPSTREAM.base + '/notfound' }, {}, function (err, r) {
    if (!check(!err, 'fetch 404: command answered', err && err.message)) {
      done();
      return;
    }
    same('fetch 404: ok', r.ok, true);
    same('fetch 404: status', r.status, 404);
    same('fetch 404: body', r.text, 'gone');
    done();
  });
});

test('fetch: truncates at maxBytes and reports it', function (done) {
  callCommand(service, 'fetch', {
    url: UPSTREAM.base + '/big',
    maxBytes: 1024
  }, {}, function (err, r) {
    if (!check(!err, 'fetch maxBytes: command answered', err && err.message)) {
      done();
      return;
    }
    same('fetch maxBytes: bytes', r.bytes, 1024);
    same('fetch maxBytes: wireBytes', r.wireBytes, 1024);
    same('fetch maxBytes: truncated', r.truncated, true);
    same('fetch maxBytes: base64 size', r.body.length, 1368);
    done();
  });
});

test('fetch: a slow upstream hits the deadline', function (done) {
  callCommand(service, 'fetch', {
    url: UPSTREAM.base + '/slow',
    timeoutMs: 300
  }, { timeoutMs: 4000 }, function (err, r) {
    if (!check(!err, 'fetch timeout: command answered', err && err.message)) {
      done();
      return;
    }
    same('fetch timeout: ok', r.ok, false);
    contains('fetch timeout: error text', r.errorText, 'timed out');
    done();
  });
});

test('fetch: rejects a missing URL and a non-http scheme', function (done) {
  callCommand(service, 'fetch', {}, {}, function (err, r) {
    var missingOk = !err && r.returnValue === false;
    check(missingOk, 'fetch: missing url is a method error');
    callCommand(service, 'fetch', { url: 'file:///etc/passwd' }, {}, function (err2, r2) {
      var schemeOk = !err2 && r2.ok === false;
      check(schemeOk, 'fetch: file:// rejected',
        err2 ? err2.message : 'ok=' + r2.ok);
      done();
    });
  });
});

test('probe: HEAD success reports content type', function (done) {
  callCommand(service, 'probe', { url: UPSTREAM.base + '/ok.txt' }, {}, function (err, r) {
    if (!check(!err, 'probe HEAD: command answered', err && err.message)) {
      done();
      return;
    }
    same('probe HEAD: ok', r.ok, true);
    same('probe HEAD: reachable', r.reachable, true);
    same('probe HEAD: status', r.status, 200);
    same('probe HEAD: method', r.method, 'HEAD');
    contains('probe HEAD: content type', r.contentType, 'text/plain');
    done();
  });
});

test('probe: falls back to GET when HEAD returns 405', function (done) {
  callCommand(service, 'probe', { url: UPSTREAM.base + '/head405' }, {}, function (err, r) {
    if (!check(!err, 'probe 405: command answered', err && err.message)) {
      done();
      return;
    }
    same('probe 405: method', r.method, 'GET');
    same('probe 405: status', r.status, 200);
    same('probe 405: content type', r.contentType, 'video/mp2t');
    same('probe 405: attempts', r.attempts.length, 2);
    same('probe 405: first attempt', r.attempts[0].status, 405);
    done();
  });
});

test('probe: falls back to GET when HEAD returns 403', function (done) {
  callCommand(service, 'probe', { url: UPSTREAM.base + '/head403' }, {}, function (err, r) {
    if (!check(!err, 'probe 403: command answered', err && err.message)) {
      done();
      return;
    }
    same('probe 403: method', r.method, 'GET');
    same('probe 403: ok', r.ok, true);
    done();
  });
});

test('probe: a closed port is not reachable', function (done) {
  callCommand(service, 'probe', {
    url: 'http://127.0.0.1:' + CLOSED_PORT + '/x',
    timeoutMs: 1500
  }, {}, function (err, r) {
    if (!check(!err, 'probe closed: command answered', err && err.message)) {
      done();
      return;
    }
    same('probe closed: ok', r.ok, false);
    same('probe closed: reachable', r.reachable, false);
    same('probe closed: status', r.status, 0);
    check(r.attempts.length >= 1, 'probe closed: attempts recorded', r.attempts.length);
    done();
  });
});

test('probe: rejects a missing URL', function (done) {
  callCommand(service, 'probe', {}, {}, function (err, r) {
    var ok = !err && r.returnValue === false;
    check(ok, 'probe: missing url is a method error');
    done();
  });
});

/* ------------------------------------------------------------------ */
/* Relay tests                                                        */
/* ------------------------------------------------------------------ */

var relayInfo = null;

function decodeWrapped(relayUrl, token) {
  var prefix = 'http://127.0.0.1:' + relayInfo.port + '/s/' + token + '/u/';
  if (relayUrl.indexOf(prefix) !== 0) {
    return null;
  }
  return MODS.hls.fromBase64Url(relayUrl.substring(prefix.length));
}

test('relay: start returns loopback port, token and base', function (done) {
  callCommand(service, 'relay.start', {
    userAgent: 'RelayUA/1.0',
    referrer: 'http://relay.example/',
    headers: { 'X-Orbit-Test': 'yes' }
  }, {}, function (err, r) {
    if (!check(!err, 'relay start: command answered', err && err.message)) {
      done();
      return;
    }
    relayInfo = r;
    same('relay start: returnValue', r.returnValue, true);
    same('relay start: running', r.running, true);
    same('relay start: host', r.host, '127.0.0.1');
    check(r.port > 0, 'relay start: port assigned', r.port);
    check(/^[A-Za-z0-9_-]{8,64}$/.test(r.token), 'relay start: token shape', r.token);
    same('relay start: base', r.base, 'http://127.0.0.1:' + r.port);
    done();
  });
});

test('relay: /ping answers on loopback', function (done) {
  httpGet(relayInfo.port, '/ping', function (err, res) {
    var body;
    if (!check(!err, 'relay ping: reachable', err && err.message)) {
      done();
      return;
    }
    try {
      body = JSON.parse(res.body.toString('utf8'));
    } catch (parseErr) {
      body = {};
    }
    same('relay ping: status', res.status, 200);
    same('relay ping: ok', body.ok, true);
    same('relay ping: port', body.port, relayInfo.port);
    done();
  });
});

test('relay.wrap: builds a /s/<token>/u/<b64> URL', function (done) {
  callCommand(service, 'relay.wrap', {
    url: UPSTREAM.base + '/v720/index.m3u8',
    token: relayInfo.token
  }, {}, function (err, r) {
    if (!check(!err, 'relay wrap: command answered', err && err.message)) {
      done();
      return;
    }
    var prefix = 'http://127.0.0.1:' + relayInfo.port + '/s/' + relayInfo.token + '/u/';
    check(r.relayUrl.indexOf(prefix) === 0, 'relay wrap: URL shape', r.relayUrl);
    same('relay wrap: decoded target',
      MODS.hls.fromBase64Url(r.relayUrl.substring(prefix.length)),
      UPSTREAM.base + '/v720/index.m3u8');
    done();
  });
});

test('relay: rewrites a media playlist through loopback', function (done) {
  var prefix = 'http://127.0.0.1:' + relayInfo.port + '/s/' + relayInfo.token + '/u/';
  var wrapped = prefix + MODS.hls.toBase64Url(UPSTREAM.base + '/v720/index.m3u8');
  httpGet(relayInfo.port, wrapped.substring(('http://127.0.0.1:' + relayInfo.port).length), function (err, res) {
    var text;
    var lines;
    var segments = [];
    var keyLine = '';
    var i;
    if (!check(!err, 'relay playlist: reachable', err && err.message)) {
      done();
      return;
    }
    same('relay playlist: status', res.status, 200);
    contains('relay playlist: content type', res.headers['content-type'], 'mpegurl');
    text = res.body.toString('utf8');
    lines = text.split('\n');
    for (i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('#EXT-X-KEY:') === 0) {
        keyLine = lines[i];
      } else if (lines[i] && lines[i].charAt(0) !== '#') {
        segments.push(lines[i]);
      }
    }
    check(keyLine.indexOf(prefix) >= 0, 'relay playlist: key URI goes through relay', keyLine);
    check(keyLine.indexOf('key.bin') < 0 && keyLine.indexOf(MODS.hls.toBase64Url(UPSTREAM.base + '/v720/key.bin')) >= 0,
      'relay playlist: key target encoded', keyLine);
    same('relay playlist: segment count', segments.length, 2);
    same('relay playlist: relative segment resolved',
      decodeWrapped(segments[0], relayInfo.token), UPSTREAM.base + '/v720/seg0.ts');
    same('relay playlist: absolute segment kept absolute',
      decodeWrapped(segments[1], relayInfo.token), UPSTREAM.base + '/seg0.ts?absolute=1');
    same('relay playlist: EXTINF preserved', lines[4], '#EXTINF:4,');
    same('relay playlist: ENDLIST preserved', lines[8], '#EXT-X-ENDLIST');
    done();
  });
});

test('relay: rewrites a master playlist variant', function (done) {
  var prefix = 'http://127.0.0.1:' + relayInfo.port + '/s/' + relayInfo.token + '/u/';
  var wrapped = prefix + MODS.hls.toBase64Url(UPSTREAM.base + '/master.m3u8');
  httpGet(relayInfo.port, wrapped.substring(('http://127.0.0.1:' + relayInfo.port).length), function (err, res) {
    var lines;
    var variant;
    if (!check(!err, 'relay master: reachable', err && err.message)) {
      done();
      return;
    }
    lines = res.body.toString('utf8').split('\n');
    variant = lines[2];
    same('relay master: variant resolved',
      decodeWrapped(variant, relayInfo.token), UPSTREAM.base + '/v720/index.m3u8');
    done();
  });
});

test('relay: streams segments byte-for-byte with session headers', function (done) {
  var prefix = 'http://127.0.0.1:' + relayInfo.port + '/s/' + relayInfo.token + '/u/';
  var wrapped = prefix + MODS.hls.toBase64Url(UPSTREAM.base + '/seg0.ts');
  httpGet(relayInfo.port, wrapped.substring(('http://127.0.0.1:' + relayInfo.port).length), function (err, res) {
    var entry = null;
    var i;
    if (!check(!err, 'relay segment: reachable', err && err.message)) {
      done();
      return;
    }
    same('relay segment: status', res.status, 200);
    same('relay segment: bytes match upstream', res.body.equals(UPSTREAM.seg), true);
    contains('relay segment: content type', res.headers['content-type'], 'video/mp2t');
    for (i = UPSTREAM.requests.length - 1; i >= 0; i--) {
      if (UPSTREAM.requests[i].url === '/seg0.ts') {
        entry = UPSTREAM.requests[i];
        break;
      }
    }
    if (!check(!!entry, 'relay segment: upstream request recorded')) {
      done();
      return;
    }
    same('relay segment: UA forwarded', entry.headers['user-agent'], 'RelayUA/1.0');
    same('relay segment: Referer forwarded', entry.headers.referer, 'http://relay.example/');
    same('relay segment: custom header forwarded', entry.headers['x-orbit-test'], 'yes');
    done();
  });
});

test('relay: unknown session, bad target and bad method are rejected', function (done) {
  httpGet(relayInfo.port, '/s/deadbeefdeadbeef/u/' + MODS.hls.toBase64Url(UPSTREAM.base + '/ok.txt'), function (err, res) {
    same('relay security: unknown session status', res && res.status, 404);
    httpGet(relayInfo.port, '/s/' + relayInfo.token + '/u/' + MODS.hls.toBase64Url('file:///etc/passwd'), function (err2, res2) {
      same('relay security: non-http target status', res2 && res2.status, 400);
      httpGet(relayInfo.port, '/nope', function (err3, res3) {
        same('relay security: unknown route status', res3 && res3.status, 404);
        done();
      });
    });
  });
});

test('relay: status counters and activity keep-alive', function (done) {
  callCommand(service, 'relay.status', {}, {}, function (err, r) {
    var activityReady;
    if (!check(!err, 'relay status: command answered', err && err.message)) {
      done();
      return;
    }
    same('relay status: running', r.running, true);
    same('relay status: session count', r.sessions.length, 1);
    check(r.sessions[0].requests >= 1, 'relay status: session requests counted', r.sessions[0].requests);
    check(r.requests >= 3, 'relay status: relay requests counted', r.requests);
    check(r.bytesOut > 0, 'relay status: bytes out counted', r.bytesOut);
    same('relay status: idleTimeout set', service.activityManager.idleTimeout, 120);
    waitFor(function () {
      return service.activityManager.created.length > 0;
    }, 2000, function (waitErr) {
      activityReady = !waitErr;
      check(activityReady, 'relay status: activity created', waitErr && waitErr.message);
      done();
    });
  });
});

test('relay: a subscription is tracked and cancel removes it', function (done) {
  var subscription = callCommand(service, 'relay.start', {
    userAgent: 'SubUA/1.0',
    url: UPSTREAM.base + '/v720/index.m3u8'
  }, { subscribe: true }, function (err, r) {
    var relayUrl;
    if (!check(!err, 'relay subscription: command answered', err && err.message)) {
      done();
      return;
    }
    relayUrl = r.relayUrl;
    same('relay subscription: subscriber counted', r.subscribers, 1);
    check(typeof relayUrl === 'string' && relayUrl.length > 0,
      'relay subscription: convenience URL returned', relayUrl);
    callCommand(service, 'relay.status', {}, {}, function (err2, status) {
      same('relay subscription: status sees subscriber', status.subscribers, 1);
      check(!!(service.commands['relay.start'].cancel),
        'relay subscription: cancel handler registered');
      /* an unknown token must not drop a live subscriber */
      service.commands['relay.start'].cancel({ uniqueToken: 'not-the-token' });
      callCommand(service, 'relay.status', {}, {}, function (err3, status2) {
        same('relay subscription: unknown cancel ignored', status2.subscribers, 1);
        if (subscription && subscription.cancel) {
          subscription.cancel();
        }
        callCommand(service, 'relay.status', {}, {}, function (err4, status3) {
          same('relay subscription: real cancel removes subscriber', status3.subscribers, 0);
          done();
        });
      });
    });
  });
});

test('relay.stop with a token closes only that session', function (done) {
  callCommand(service, 'relay.status', {}, {}, function (err, before) {
    var tokens = [];
    var i;
    for (i = 0; i < before.sessions.length; i++) {
      tokens.push(before.sessions[i].token);
    }
    callCommand(service, 'relay.stop', { token: tokens[tokens.length - 1] }, {}, function (err2, r) {
      if (!check(!err2, 'relay stop token: command answered', err2 && err2.message)) {
        done();
        return;
      }
      same('relay stop token: acknowledged', r.ok, true);
      same('relay stop token: server still running', r.stopped, false);
      callCommand(service, 'relay.status', {}, {}, function (err3, after) {
        same('relay stop token: one session removed', after.sessions.length, before.sessions.length - 1);
        done();
      });
    });
  });
});

test('relay.stop closes the server and completes the activity', function (done) {
  var port = relayInfo.port;
  callCommand(service, 'relay.stop', {}, {}, function (err, r) {
    if (!check(!err, 'relay stop: command answered', err && err.message)) {
      done();
      return;
    }
    same('relay stop: acknowledged', r.ok, true);
    same('relay stop: stopped', r.stopped, true);
    /* The mock answers synchronously; give the service a tick to finish
       destroying sockets before proving the port is really closed. */
    setTimeout(function () {
      httpGet(port, '/ping', function (connErr) {
        check(!!connErr, 'relay stop: port refuses connections', connErr && connErr.message);
        waitFor(function () {
          return service.activityManager.completed.length > 0;
        }, 2000, function (waitErr) {
          check(!waitErr, 'relay stop: activity completed', waitErr && waitErr.message);
          callCommand(service, 'relay.status', {}, {}, function (err2, status) {
            same('relay stop: status not running', status.running, false);
            same('relay stop: subscriptions cleared', status.subscribers, 0);
            done();
          });
        });
      });
    }, 50);
  });
});

/* ------------------------------------------------------------------ */
/* Runner                                                             */
/* ------------------------------------------------------------------ */

function report() {
  console.log('');
  console.log(checks + ' checks, ' + failed + ' failed');
  if (!VERBOSE && failed) {
    var i;
    for (i = 0; i < failures.length; i++) {
      console.log('  ' + failures[i]);
    }
  }
}

function runSuite() {
  startUpstream(function (err) {
    if (err) {
      check(false, 'upstream test server starts', err.message);
      report();
      process.exit(1);
      return;
    }
    service = new MockService('com.orbit.iptv.relay');
    coreApi = MODS.core.create({ log: function () {} });
    coreApi.attach(service);
    runTests(function () {
      coreApi.dispose(function () {
        stopUpstream(function () {
          report();
          process.exit(failed ? 1 : 0);
        });
      });
    });
  });
}

/* ------------------------------------------------------------------ */
/* Sabotage self-test                                                 */
/* ------------------------------------------------------------------ */

var MUTANTS = [
  {
    id: 'fetch-body-not-encoded',
    file: 'lib/upstream.js',
    from: 'body: body.toString(\'base64\')',
    to: 'body: \'\''
  },
  {
    id: 'caller-headers-dropped',
    file: 'lib/upstream.js',
    from: '  headers = normalizeHeaders(options.headers);\n  body = options.body;',
    to: '  headers = {};\n  body = options.body;'
  },
  {
    id: 'gzip-not-decoded',
    file: 'lib/upstream.js',
    from: 'if (value.indexOf(\'gzip\') < 0 && value.indexOf(\'deflate\') < 0) {',
    to: 'if (true) {'
  },
  {
    id: 'redirects-not-followed',
    file: 'lib/upstream.js',
    from: 'if (isRedirect(status) && res.headers.location &&',
    to: 'if (false && isRedirect(status) && res.headers.location &&'
  },
  {
    id: 'max-bytes-not-enforced',
    file: 'lib/upstream.js',
    from: 'if (chunk.length > remain) {',
    to: 'if (false) {'
  },
  {
    id: 'deadline-not-enforced',
    file: 'lib/upstream.js',
    from: 'fail(new Error(\'request timed out after \' + timeoutMs + \' ms\'));',
    to: 'void 0;'
  },
  {
    id: 'probe-never-retries',
    file: 'lib/upstream.js',
    from: 'if (res.statusCode >= 200 && res.statusCode < 400) {',
    to: 'if (true) {'
  },
  {
    id: 'playlist-not-rewritten',
    file: 'lib/hls.js',
    from: '  var lines = input.split(/\\r?\\n/);',
    to: '  return input;\n  var lines = input.split(/\\r?\\n/);'
  },
  {
    id: 'uri-attributes-not-rewritten',
    file: 'lib/hls.js',
    from: '          return \'URI="\' + wrap(resolved) + \'"\';',
    to: '          return whole;'
  },
  {
    id: 'unknown-session-accepted',
    file: 'lib/relay.js',
    from: '    session = sessions[token];',
    to: '    session = sessions[token] || sessions[Object.keys(sessions)[0]];'
  },
  {
    id: 'relay-stop-keeps-listening',
    file: 'lib/relay.js',
    from: '      current.close(finishStop);',
    to: '      finishStop();'
  },
  {
    id: 'activity-not-created',
    file: 'lib/core.js',
    from: '    if (state.activity || state.activityPending || !state.service) {',
    to: '    if (true) {'
  },
  {
    id: 'subscription-not-tracked',
    file: 'lib/core.js',
    from: '        state.subscriptions[String(message.uniqueToken || (\'sub\' + Date.now()))] = true;',
    to: '        void 0;'
  }
];

function copyDir(source, destination) {
  fs.mkdirSync(destination, { recursive: true });
  fs.readdirSync(source).forEach(function (name) {
    var from = path.join(source, name);
    var to = path.join(destination, name);
    var stat = fs.statSync(from);
    if (stat.isDirectory()) {
      copyDir(from, to);
    } else {
      fs.copyFileSync(from, to);
    }
  });
}

function applyMutation(text, mutant) {
  var occurrences = text.split(mutant.from).length - 1;
  if (occurrences !== 1) {
    return { error: 'pattern occurs ' + occurrences + ' times, expected 1' };
  }
  return { text: text.replace(mutant.from, mutant.to) };
}

function runMutant(tempRoot, mutant) {
  var dir = path.join(tempRoot, mutant.id);
  var file;
  var original;
  var result;
  var applied;

  copyDir(SERVICE_ROOT, dir);
  file = path.join(dir, mutant.file.replace(/\//g, path.sep));
  original = fs.readFileSync(file, 'utf8');
  applied = applyMutation(original, mutant);
  if (applied.error) {
    check(false, 'mutant ' + mutant.id + ': pattern found', applied.error);
    return false;
  }
  fs.writeFileSync(file, applied.text, 'utf8');

  result = childProcess.spawnSync(process.execPath, [
    __filename,
    '--suite-only',
    '--module-root',
    dir
  ], {
    timeout: 45000,
    encoding: 'utf8',
    windowsHide: true
  });

  if (result.error) {
    check(false, 'mutant ' + mutant.id + ': suite finished', result.error.message);
    return false;
  }
  if (result.status === 0) {
    check(false, 'mutant ' + mutant.id + ': killed by the suite',
      'suite passed with the mutation applied');
    return false;
  }
  check(true, 'mutant ' + mutant.id + ': killed by the suite');
  return true;
}

function selfTest() {
  var tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'orbit-service-mutants-'));
  var i;
  var allKilled = true;
  console.log('Sabotage self-test: ' + MUTANTS.length + ' mutants');
  try {
    for (i = 0; i < MUTANTS.length; i++) {
      if (!runMutant(tempRoot, MUTANTS[i])) {
        allKilled = false;
      }
    }
  } finally {
    try {
      fs.rmSync(tempRoot, { recursive: true, force: true });
    } catch (cleanupErr) {
      /* Windows may keep a handle briefly; harmless */
    }
  }
  console.log('');
  console.log(allKilled ? 'SELF-TEST PASS: every mutant was killed' : 'SELF-TEST FAIL');
  process.exit(allKilled ? 0 : 1);
}

if (SELF_TEST && !SUITE_ONLY) {
  selfTest();
} else {
  runSuite();
}
