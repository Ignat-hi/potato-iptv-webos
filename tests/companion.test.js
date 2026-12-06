/*
 * tests/companion.test.js — проверка tools/companion без зависимостей.
 * Запуск:  node tests/companion.test.js
 * Саботаж: node tests/companion.test.js --self-test
 *          (порча tools/companion/lib.js или server.js по одному месту за
 *           раз; каждая мутация ОБЯЗАНА уронить хотя бы одну проверку)
 *
 * Сеть не нужна: upstream и прокси поднимаются на 127.0.0.1 со случайными
 * портами. Каждая проверка печатает PASS/FAIL, код выхода 1 при любом FAIL.
 * У клиентских запросов есть собственный дедлайн: зависший прокси обязан
 * провалить проверку, а не подвесить набор.
 */
'use strict';

var fs = require('fs');
var http = require('http');
var path = require('path');
var vm = require('vm');
var zlib = require('zlib');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var LIB_PATH = path.resolve(__dirname, '..', 'tools', 'companion', 'lib.js');
var SERVER_PATH = path.resolve(__dirname, '..', 'tools', 'companion', 'server.js');

var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    LIB_PATH = path.resolve(ARGS[argIndex]);
    break;
  }
}

var libModule = require(LIB_PATH);
var serverModule = require(SERVER_PATH);

var VERBOSE = !SELF_TEST;
var passed = 0;
var failed = 0;
var checks = 0;
var failures = [];

function resetCounters() {
  passed = 0;
  failed = 0;
  checks = 0;
  failures = [];
}

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) { console.log('PASS ' + pad(checks) + ' ' + label); }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) {
      console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : ''));
    }
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function contains(label, haystack, needle) {
  var text = String(haystack === null || haystack === undefined ? '' : haystack);
  return check(text.indexOf(needle) >= 0, label, 'missing ' + JSON.stringify(needle));
}

function bufferEquals(left, right) {
  var a = Buffer.isBuffer(left) ? left : Buffer.from(String(left));
  var b = Buffer.isBuffer(right) ? right : Buffer.from(String(right));
  return a.length === b.length && a.compare(b) === 0;
}

function summary() {
  return { passed: passed, failed: failed, checks: checks, failures: failures.slice(0) };
}

function printSummary(result) {
  console.log('');
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', total: ' + result.checks);
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
}

/* ---------------------------------------------------------------------------
 * Загрузка исходников в песочницу vm — для self-test с мутациями.
 * server.js получает require('./lib') в подменённом виде, остальные модули —
 * обычный require.
 * ------------------------------------------------------------------------ */
function loadLibFromSource(source) {
  var sandbox = {
    module: { exports: {} },
    exports: null,
    require: require,
    Buffer: Buffer,
    URL: URL,
    URLSearchParams: URLSearchParams,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    console: console,
    process: process
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(source, sandbox, { filename: LIB_PATH });
  return sandbox.module.exports;
}

function loadServerFromSource(source, libExport) {
  var sandbox = {
    module: { exports: {} },
    exports: null,
    require: function (id) {
      if (id === './lib') { return libExport; }
      return require(id);
    },
    Buffer: Buffer,
    URL: URL,
    URLSearchParams: URLSearchParams,
    setTimeout: setTimeout,
    clearTimeout: clearTimeout,
    console: console,
    process: process,
    __dirname: path.dirname(SERVER_PATH)
  };
  sandbox.exports = sandbox.module.exports;
  vm.runInNewContext(source, sandbox, { filename: SERVER_PATH });
  return sandbox.module.exports;
}

/* ---------------------------------------------------------------------------
 * Сеть: локальный upstream, HTTP-клиент и прокси на эфемерных портах.
 * ------------------------------------------------------------------------ */
var GZIP_TEXT = 'gzip payload — распаковано';
var DEFLATE_TEXT = 'deflate payload';
var RAW_DEFLATE_TEXT = 'raw deflate payload';
var XML_PAYLOAD = '<?xml version="1.0" encoding="UTF-8"?><tv><channel id="ch"/></tv>';

function startUpstream() {
  return new Promise(function (resolve, reject) {
    var state = {
      hits: Object.create(null),
      counter: 0,
      server: null,
      port: 0
    };

    state.server = http.createServer(function (req, res) {
      var parsed;
      try {
        parsed = new URL(req.url, 'http://127.0.0.1');
      } catch (error) {
        res.writeHead(400, { 'Content-Type': 'text/plain' });
        res.end('bad request');
        return;
      }
      var route = parsed.pathname;
      state.hits[route] = (state.hits[route] || 0) + 1;

      if (route === '/plain') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'ETag': '"v1"',
          'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT'
        });
        res.end('hello plain');
        return;
      }
      if (route === '/cc') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Cache-Control': 'public, max-age=60'
        });
        res.end('cache directives');
        return;
      }
      if (route === '/gzip') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'gzip',
          'ETag': '"gz1"',
          'Last-Modified': 'Wed, 01 Jan 2025 00:00:00 GMT'
        });
        res.end(zlib.gzipSync(Buffer.from(GZIP_TEXT, 'utf8')));
        return;
      }
      if (route === '/deflate') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'deflate'
        });
        res.end(zlib.deflateSync(Buffer.from(DEFLATE_TEXT, 'utf8')));
        return;
      }
      if (route === '/deflate-raw') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'deflate'
        });
        res.end(zlib.deflateRawSync(Buffer.from(RAW_DEFLATE_TEXT, 'utf8')));
        return;
      }
      if (route === '/corrupt-gzip') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'gzip'
        });
        res.end('not gzip at all');
        return;
      }
      if (route === '/br') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'br'
        });
        res.end('pretend-brotli-bytes');
        return;
      }
      if (route === '/gzip-bomb') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'gzip'
        });
        res.end(zlib.gzipSync(Buffer.alloc(65536, 0x61)));
        return;
      }
      if (route === '/deflate-bomb') {
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Encoding': 'deflate'
        });
        res.end(zlib.deflateSync(Buffer.alloc(65536, 0x61)));
        return;
      }
      if (route === '/epg.xml.gz') {
        /* Так отдают статические .xml.gz: файл сжат, Content-Encoding нет. */
        res.writeHead(200, {
          'Content-Type': 'application/gzip',
          'ETag': '"gzfile"'
        });
        res.end(zlib.gzipSync(Buffer.from(XML_PAYLOAD, 'utf8')));
        return;
      }
      if (route === '/redirect') {
        res.writeHead(302, { 'Location': '/plain' });
        res.end();
        return;
      }
      if (route === '/redirect2') {
        res.writeHead(302, { 'Location': '/redirect' });
        res.end();
        return;
      }
      if (route === '/redirect-loop') {
        res.writeHead(302, { 'Location': '/redirect-loop' });
        res.end();
        return;
      }
      if (route === '/redirect-other-host') {
        /* Разные имена, один и тот же 127.0.0.1: allowlist по hostname
           должен отклонить переход, хотя порт и адрес те же. */
        res.writeHead(302, { 'Location': 'http://localhost:' + state.port + '/plain' });
        res.end();
        return;
      }
      if (route === '/redirect-ftp') {
        res.writeHead(302, { 'Location': 'ftp://example.com/x' });
        res.end();
        return;
      }
      if (route === '/status204') {
        res.writeHead(204);
        res.end();
        return;
      }
      if (route === '/status404') {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('missing page');
        return;
      }
      if (route === '/status500') {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('boom');
        return;
      }
      if (route === '/big') {
        res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
        res.end(Buffer.alloc(65536, 0x78));
        return;
      }
      if (route === '/slow') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.write('slow');
        /* конец не отправляем: проверяем таймаут */
        return;
      }
      if (route === '/counter') {
        state.counter = state.counter + 1;
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('hit ' + state.counter);
        return;
      }
      if (route === '/echo') {
        var params = {};
        parsed.searchParams.forEach(function (value, key) {
          params[key] = value;
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(params));
        return;
      }
      if (route === '/no-type') {
        res.writeHead(200);
        res.end('no type');
        return;
      }
      if (route === '/auth') {
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(String(req.headers.authorization || ''));
        return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('unknown fixture');
    });

    state.server.on('error', reject);
    state.server.listen(0, '127.0.0.1', function () {
      state.port = state.server.address().port;
      resolve(state);
    });
  });
}

function httpRequest(port, requestPath, options) {
  var opts = options || {};
  var deadline = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : 5000;
  return new Promise(function (resolve, reject) {
    var settled = false;
    var timer = setTimeout(function () {
      if (settled) { return; }
      settled = true;
      try {
        req.destroy();
      } catch (error) {
        /* сокет уже закрыт */
      }
      reject(new Error('client timeout after ' + deadline + ' ms: ' + requestPath));
    }, deadline);
    if (timer.unref) { timer.unref(); }
    var req = http.request({
      host: '127.0.0.1',
      port: port,
      path: requestPath,
      method: opts.method || 'GET',
      headers: opts.headers || {},
      agent: false
    }, function (res) {
      var chunks = [];
      res.on('data', function (chunk) { chunks.push(chunk); });
      res.on('end', function () {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        resolve({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks)
        });
      });
      res.on('error', function (error) {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        reject(error);
      });
    });
    req.on('error', function (error) {
      if (settled) { return; }
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    req.end(opts.body || null);
  });
}

/* Ожидание промиса с дедлайном: зависание превращается в sentinel, а не в
 * вечно висящий набор. */
function settle(promise, ms) {
  var deadline = typeof ms === 'number' ? ms : 5000;
  return new Promise(function (resolve) {
    var finished = false;
    var timer = setTimeout(function () {
      if (finished) { return; }
      finished = true;
      resolve({ timedOut: true });
    }, deadline);
    if (timer.unref) { timer.unref(); }
    promise.then(function (value) {
      if (finished) { return; }
      finished = true;
      clearTimeout(timer);
      resolve(value);
    }, function (error) {
      if (finished) { return; }
      finished = true;
      clearTimeout(timer);
      resolve({ threw: error });
    });
  });
}

function closeHttpServer(server) {
  return new Promise(function (resolve) {
    if (!server) {
      resolve();
      return;
    }
    var settled = false;
    var guard = setTimeout(function () {
      if (!settled) {
        settled = true;
        resolve();
      }
    }, 2000);
    if (guard.unref) { guard.unref(); }
    function finish() {
      if (settled) { return; }
      settled = true;
      clearTimeout(guard);
      resolve();
    }
    try {
      if (typeof server.closeAllConnections === 'function') {
        server.closeAllConnections();
      }
      server.close(function () { finish(); });
    } catch (error) {
      finish();
    }
  });
}

function closeCompanion(companion) {
  return new Promise(function (resolve, reject) {
    companion.close(function (error) {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

function startProxy(api, serverApi, overrides) {
  return new Promise(function (resolve, reject) {
    var logs = [];
    var clock = { value: 1000000 };
    var options = {
      port: 0,
      host: '127.0.0.1',
      allowHosts: ['127.0.0.1'],
      allowOrigins: ['*'],
      cacheTtl: 300000,
      cacheMaxEntries: 10,
      maxBytes: 8 * 1024,
      timeoutMs: 250,
      maxRedirects: 3,
      lib: api,
      now: function () { return clock.value; },
      logger: function (line) { logs.push(line); }
    };
    var overrideKeys = Object.keys(overrides || {});
    var index;
    for (index = 0; index < overrideKeys.length; index++) {
      options[overrideKeys[index]] = overrides[overrideKeys[index]];
    }
    var companion = serverApi.createServer(options);
    companion.server.on('error', reject);
    companion.listen(0, '127.0.0.1', function () {
      resolve({
        companion: companion,
        port: companion.address().port,
        logs: logs,
        clock: clock
      });
    });
  });
}

async function withProxy(api, serverApi, overrides, fn) {
  var proxy = await startProxy(api, serverApi, overrides);
  try {
    await fn(proxy);
  } finally {
    await closeCompanion(proxy.companion);
  }
}

function sleep(ms) {
  return new Promise(function (resolve) { setTimeout(resolve, ms); });
}

async function closedPort() {
  var server = http.createServer(function (req, res) { res.end('x'); });
  await new Promise(function (resolve, reject) {
    server.on('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  var port = server.address().port;
  await closeHttpServer(server);
  return port;
}

function targetUrl(port, requestPath) {
  return 'http://127.0.0.1:' + port + requestPath;
}

function proxyPath(target) {
  return '/proxy?url=' + encodeURIComponent(target);
}

function getProxy(proxy, target) {
  return httpRequest(proxy.port, proxyPath(target));
}

function fetchOnce(api, url, options) {
  return new Promise(function (resolve) {
    api.fetchUpstream(url, options || {}, function (error, value) {
      resolve({ error: error || null, value: value || null });
    });
  });
}

function jsonBody(response) {
  try {
    return JSON.parse(response.body.toString('utf8'));
  } catch (error) {
    return null;
  }
}

/* ---------------------------------------------------------------------------
 * Чистые функции lib.js.
 * ------------------------------------------------------------------------ */
function unitChecks(api) {
  /* parseProxyUrl */
  var parsed = api.parseProxyUrl('/proxy?url=' + encodeURIComponent('https://epg.example/e.xml.gz'));
  same('parseProxyUrl decodes an https target', parsed.url, 'https://epg.example/e.xml.gz');
  same('parseProxyUrl returns the canonical hostname', parsed.hostname, 'epg.example');

  parsed = api.parseProxyUrl('/proxy?url=http://plain.example/a.m3u');
  same('parseProxyUrl accepts an unencoded http target', parsed.url, 'http://plain.example/a.m3u');

  parsed = api.parseProxyUrl('http://companion.invalid/proxy?url=' +
    encodeURIComponent('http://abs.example/x'));
  same('parseProxyUrl accepts absolute-form request URL', parsed.url, 'http://abs.example/x');

  parsed = api.parseProxyUrl('/proxy?url=' + encodeURIComponent('  http://trim.example/e.xml  '));
  same('parseProxyUrl trims the target', parsed.url, 'http://trim.example/e.xml');

  parsed = api.parseProxyUrl('/proxy?url=' +
    encodeURIComponent('http://user:pass@auth.example/e.xml'));
  contains('parseProxyUrl keeps credentials for basic auth', parsed.url, 'user:pass@');
  same('parseProxyUrl exposes the credential-free hostname', parsed.hostname, 'auth.example');

  parsed = api.parseProxyUrl('/proxy?url=' +
    encodeURIComponent('http://пример.рф/e.xml'));
  same('parseProxyUrl punycodes an IDN target', parsed.hostname, 'xn--e1afmkfd.xn--p1ai');

  same('parseProxyUrl missing url -> missing_url',
    api.parseProxyUrl('/proxy').error, 'missing_url');
  same('parseProxyUrl missing url -> status 400',
    api.parseProxyUrl('/proxy').status, 400);
  same('parseProxyUrl empty url -> missing_url',
    api.parseProxyUrl('/proxy?url=').error, 'missing_url');
  same('parseProxyUrl /health -> missing_url',
    api.parseProxyUrl('/health').error, 'missing_url');
  same('parseProxyUrl null input -> missing_url',
    api.parseProxyUrl(null).error, 'missing_url');
  same('parseProxyUrl object input -> missing_url',
    api.parseProxyUrl({}).error, 'missing_url');
  same('parseProxyUrl ftp -> bad_scheme',
    api.parseProxyUrl('/proxy?url=' + encodeURIComponent('ftp://example.com/x')).error,
    'bad_scheme');
  same('parseProxyUrl javascript -> bad_scheme',
    api.parseProxyUrl('/proxy?url=' + encodeURIComponent('javascript:alert(1)')).error,
    'bad_scheme');
  same('parseProxyUrl file -> bad_scheme',
    api.parseProxyUrl('/proxy?url=' + encodeURIComponent('file:///etc/passwd')).error,
    'bad_scheme');
  same('parseProxyUrl hostless http -> bad_url',
    api.parseProxyUrl('/proxy?url=' + encodeURIComponent('http://')).error, 'bad_url');
  same('parseProxyUrl request over limit -> url_too_long',
    api.parseProxyUrl('/proxy?url=' + 'x'.repeat(api.MAX_URL_LENGTH)).error, 'url_too_long');

  /* isAllowedHost */
  check(api.isAllowedHost('anything.example', []) === true,
    'isAllowedHost empty list allows everything');
  check(api.isAllowedHost('anything.example', null) === true,
    'isAllowedHost null list allows everything');
  check(api.isAllowedHost('example.com', ['example.com']) === true,
    'isAllowedHost exact match');
  check(api.isAllowedHost('epg.example.com', ['example.com']) === true,
    'isAllowedHost subdomain match');
  check(api.isAllowedHost('evilexample.com', ['example.com']) === false,
    'isAllowedHost rejects lookalike suffix');
  check(api.isAllowedHost('example.com.evil.com', ['example.com']) === false,
    'isAllowedHost rejects host containing the entry');
  check(api.isAllowedHost('EPG.Example.COM', ['example.com']) === true,
    'isAllowedHost is case-insensitive');
  check(api.isAllowedHost('a.example.com', ['*.example.com']) === true,
    'isAllowedHost wildcard matches subdomain');
  check(api.isAllowedHost('example.com', ['*.example.com']) === false,
    'isAllowedHost wildcard excludes the bare host');
  check(api.isAllowedHost('example.com', ['https://example.com/path']) === true,
    'isAllowedHost normalizes an entry with scheme');
  check(api.isAllowedHost('example.com', ['example.com.']) === true,
    'isAllowedHost ignores a trailing dot');
  check(api.isAllowedHost('example.com', 'example.com, other.test') === true,
    'isAllowedHost accepts a comma-separated string');
  check(api.isAllowedHost('[::1]', ['::1']) === true,
    'isAllowedHost normalizes IPv6 brackets');
  check(api.isAllowedHost('', ['example.com']) === false,
    'isAllowedHost rejects an empty host against a list');
  check(api.isAllowedHost('xn--e1afmkfd.xn--p1ai', ['пример.рф']) === true,
    'isAllowedHost punycodes an IDN entry');
  check(api.isAllowedHost('www.xn--e1afmkfd.xn--p1ai', ['пример.рф']) === true,
    'isAllowedHost matches IDN subdomains');
  check(api.isAllowedHost('www.xn--e1afmkfd.xn--p1ai', ['*.пример.рф']) === true,
    'isAllowedHost punycodes a wildcard IDN entry');
  check(api.isAllowedHost('xn--e1afmkfd.xn--p1ai', ['*.пример.рф']) === false,
    'isAllowedHost wildcard IDN excludes the bare host');
  check(api.isAllowedHost('example.com', ['example.com:8080']) === true,
    'isAllowedHost ignores a port in the entry');
  check(api.isAllowedHost('127.0.0.1', ['127.0.0.1:4567']) === true,
    'isAllowedHost ignores a port on an IPv4 entry');
  check(api.isAllowedHost('::1', ['[::1]:4567']) === true,
    'isAllowedHost ignores a port on an IPv6 entry');

  /* decompress */
  var gzipBytes = zlib.gzipSync(Buffer.from(GZIP_TEXT, 'utf8'));
  same('decompress gzip round-trip',
    api.decompress(gzipBytes, 'gzip').toString('utf8'), GZIP_TEXT);
  same('decompress deflate round-trip',
    api.decompress(zlib.deflateSync(Buffer.from(DEFLATE_TEXT, 'utf8')), 'deflate').toString('utf8'),
    DEFLATE_TEXT);
  same('decompress raw deflate fallback',
    api.decompress(zlib.deflateRawSync(Buffer.from(RAW_DEFLATE_TEXT, 'utf8')), 'deflate')
      .toString('utf8'),
    RAW_DEFLATE_TEXT);
  same('decompress understands uppercase GZIP token',
    api.decompress(gzipBytes, 'GZIP').toString('utf8'), GZIP_TEXT);
  check(bufferEquals(api.decompress(Buffer.from('plain bytes'), 'br'), Buffer.from('plain bytes')),
    'decompress unknown encoding passes bytes through');
  check(bufferEquals(api.decompress(Buffer.from('plain bytes')), Buffer.from('plain bytes')),
    'decompress missing encoding passes bytes through');
  check(bufferEquals(api.decompress(Buffer.from('not gzip'), 'gzip'), Buffer.from('not gzip')),
    'decompress corrupt gzip passes bytes through');
  var bombThrew = null;
  try {
    api.decompress(zlib.gzipSync(Buffer.alloc(4096, 0x61)), 'gzip', 64);
  } catch (error) {
    bombThrew = error;
  }
  check(bombThrew && bombThrew.code === 'ERR_BUFFER_TOO_LARGE',
    'decompress enforces maxOutputLength',
    'got ' + (bombThrew && bombThrew.code));
  var deflateBombThrew = null;
  try {
    api.decompress(zlib.deflateSync(Buffer.alloc(4096, 0x61)), 'deflate', 64);
  } catch (error) {
    deflateBombThrew = error;
  }
  check(deflateBombThrew && deflateBombThrew.code === 'ERR_BUFFER_TOO_LARGE',
    'decompress bounds a deflate bomb',
    'got ' + (deflateBombThrew && deflateBombThrew.code));
  var rawBombThrew = null;
  try {
    api.decompress(zlib.deflateRawSync(Buffer.alloc(4096, 0x61)), 'deflate', 64);
  } catch (error) {
    rawBombThrew = error;
  }
  check(rawBombThrew && rawBombThrew.code === 'ERR_BUFFER_TOO_LARGE',
    'decompress bounds a raw deflate bomb',
    'got ' + (rawBombThrew && rawBombThrew.code));

  /* cacheKey: креды входят в ключ хешем */
  var anonymousKey = api.cacheKey('http://example.com/a');
  var credentialedKey = api.cacheKey('http://user:pass@example.com/a');
  check(anonymousKey !== credentialedKey,
    'cacheKey separates credentialed and anonymous URLs');
  same('cacheKey keeps a plain URL stable', anonymousKey, 'http://example.com/a');
  same('cacheKey is stable for the same credentials',
    api.cacheKey('http://user:pass@example.com/a#frag'), credentialedKey);
  check(api.cacheKey('http://user:other@example.com/a') !== credentialedKey,
    'cacheKey differs for different credentials');
  check(credentialedKey.indexOf('pass') < 0 && credentialedKey.indexOf('user') < 0,
    'cacheKey does not expose credentials in clear text');
  var normalizedKey = api.cacheKey('HTTP://User:Pass@Example.COM:80/a?b=1#frag');
  check(normalizedKey.indexOf('http://example.com/a?b=1') === 0,
    'cacheKey normalizes scheme, host, port and fragment');
  same('cacheKey keeps the query',
    api.cacheKey('https://e.example/x?a=1&b=2'), 'https://e.example/x?a=1&b=2');
  check(api.cacheKey('https://e.example/x?a=1') !== api.cacheKey('https://e.example/x?a=2'),
    'cacheKey differs for different queries');
  same('cacheKey returns junk input unchanged',
    api.cacheKey('not a url'), 'not a url');
  same('cacheKey strips only the fragment',
    api.cacheKey('https://e.example/x#y'), 'https://e.example/x');

  /* createCache / cacheGet / cacheSet */
  var cache = api.createCache({});
  same('cache default ttl is 5 minutes', cache.ttl, 300000);
  same('cache default entry limit', cache.maxEntries, 16);
  same('cacheGet missing key -> null', api.cacheGet(cache, 'nope', 0), null);

  var ttlCache = api.createCache({ ttl: 100, maxEntries: 2 });
  api.cacheSet(ttlCache, 'k', { body: 'v' }, 1000);
  same('cacheGet returns a stored value', api.cacheGet(ttlCache, 'k', 1099).body, 'v');
  same('cacheGet expires exactly at ttl', api.cacheGet(ttlCache, 'k', 1100), null);

  var lruCache = api.createCache({ ttl: 1000, maxEntries: 2 });
  api.cacheSet(lruCache, 'a', 'A', 0);
  api.cacheSet(lruCache, 'b', 'B', 0);
  api.cacheGet(lruCache, 'a', 1);
  api.cacheSet(lruCache, 'c', 'C', 2);
  same('cache evicts the least recently used entry', api.cacheGet(lruCache, 'b', 3), null);
  same('cache keeps the recently used entry', api.cacheGet(lruCache, 'a', 3), 'A');

  var limitCache = api.createCache({ ttl: 1000, maxEntries: 2 });
  api.cacheSet(limitCache, 'a', 'A', 0);
  api.cacheSet(limitCache, 'b', 'B', 0);
  api.cacheSet(limitCache, 'c', 'C', 0);
  same('cache enforces the entry limit', limitCache.entries.size, 2);

  var zeroCache = api.createCache({ ttl: 1000, maxEntries: 2 });
  api.cacheSet(zeroCache, 'k', 'v', 0, 0);
  same('cacheSet with ttl 0 does not store', api.cacheGet(zeroCache, 'k', 0), null);

  /* corsHeaders / resolveCorsOrigin: по умолчанию CORS выключен */
  same('corsHeaders without an origin returns no headers',
    Object.keys(api.corsHeaders()).length, 0);
  var cors = api.corsHeaders('*');
  same('corsHeaders allows any origin when asked',
    cors['Access-Control-Allow-Origin'], '*');
  contains('corsHeaders allows GET', cors['Access-Control-Allow-Methods'], 'GET');
  contains('corsHeaders allows OPTIONS', cors['Access-Control-Allow-Methods'], 'OPTIONS');
  contains('corsHeaders allows Content-Type', cors['Access-Control-Allow-Headers'], 'Content-Type');
  contains('corsHeaders allows the companion token header',
    cors['Access-Control-Allow-Headers'], 'X-Companion-Token');
  contains('corsHeaders exposes ETag', cors['Access-Control-Expose-Headers'], 'ETag');
  same('corsHeaders omits Vary for a wildcard', cors['Vary'], undefined);
  var specificCors = api.corsHeaders('http://tv.example');
  same('corsHeaders echoes a specific origin',
    specificCors['Access-Control-Allow-Origin'], 'http://tv.example');
  same('corsHeaders sets Vary for a specific origin', specificCors['Vary'], 'Origin');
  same('resolveCorsOrigin default is empty', api.resolveCorsOrigin([], 'http://a'), '');
  same('resolveCorsOrigin null rule is empty', api.resolveCorsOrigin(null, 'http://a'), '');
  same('resolveCorsOrigin wildcard always matches', api.resolveCorsOrigin(['*'], undefined), '*');
  same('resolveCorsOrigin echoes an allowed origin',
    api.resolveCorsOrigin(['http://tv.example'], 'http://tv.example'), 'http://tv.example');
  same('resolveCorsOrigin rejects a foreign origin',
    api.resolveCorsOrigin(['http://tv.example'], 'http://evil.example'), '');
  same('resolveCorsOrigin without a request origin stays empty',
    api.resolveCorsOrigin(['http://tv.example'], undefined), '');

  /* sanitizeUpstreamHeaders */
  var upstreamFixture = {
    'content-type': 'application/xml; charset=utf-8',
    'cache-control': 'public, max-age=60',
    'expires': 'Wed, 01 Jan 2025 00:01:00 GMT',
    'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
    'etag': '"abc"',
    'content-encoding': 'gzip',
    'content-length': '123',
    'set-cookie': ['a=1'],
    'transfer-encoding': 'chunked',
    'connection': 'close'
  };
  var sanitized = api.sanitizeUpstreamHeaders(upstreamFixture, { origin: '*' });
  same('sanitize keeps content-type', sanitized['content-type'],
    'application/xml; charset=utf-8');
  same('sanitize keeps cache-control', sanitized['cache-control'], 'public, max-age=60');
  same('sanitize keeps expires', sanitized['expires'], 'Wed, 01 Jan 2025 00:01:00 GMT');
  same('sanitize keeps last-modified', sanitized['last-modified'],
    'Wed, 01 Jan 2025 00:00:00 GMT');
  same('sanitize keeps etag', sanitized['etag'], '"abc"');
  same('sanitize drops content-encoding', sanitized['content-encoding'], undefined);
  same('sanitize drops set-cookie', sanitized['set-cookie'], undefined);
  same('sanitize drops transfer-encoding', sanitized['transfer-encoding'], undefined);
  same('sanitize drops content-length', sanitized['content-length'], undefined);
  same('sanitize adds CORS origin', sanitized['Access-Control-Allow-Origin'], '*');
  same('sanitize does not mutate the input', upstreamFixture['set-cookie'], ['a=1']);
  var noCors = api.sanitizeUpstreamHeaders({ 'content-type': 'text/plain' });
  same('sanitize without an origin adds no CORS',
    noCors['Access-Control-Allow-Origin'], undefined);
  var transformedHeaders = api.sanitizeUpstreamHeaders(upstreamFixture,
    { origin: '*', transformed: true });
  same('sanitize drops etag for a transformed body', transformedHeaders['etag'], undefined);
  same('sanitize drops last-modified for a transformed body',
    transformedHeaders['last-modified'], undefined);
  same('sanitize keeps cache-control for a transformed body',
    transformedHeaders['cache-control'], 'public, max-age=60');
  var mixedCase = api.sanitizeUpstreamHeaders({ 'Content-Type': 'text/plain', 'ETag': '"m"' });
  same('sanitize handles mixed-case header names',
    [mixedCase['content-type'], mixedCase['etag']], ['text/plain', '"m"']);

  /* redactUrl */
  var redacted = api.redactUrl('http://user:secret@example.com/e.xml?x=1');
  check(redacted.indexOf('secret') < 0, 'redactUrl hides the userinfo password');
  contains('redactUrl masks userinfo with ***', redacted, '***:***@');

  redacted = api.redactUrl('https://e.example/x?password=hunter2&a=1');
  check(redacted.indexOf('hunter2') < 0, 'redactUrl hides a password query value');
  contains('redactUrl keeps the password key', redacted, 'password=***');

  redacted = api.redactUrl('https://e.example/x?username=bob&token=tok123');
  check(redacted.indexOf('bob') < 0 && redacted.indexOf('tok123') < 0,
    'redactUrl hides username and token query values');
  contains('redactUrl keeps non-secret query values',
    api.redactUrl('https://e.example/x?a=1'), 'a=1');
  same('redactUrl leaves a clean URL untouched',
    api.redactUrl('https://e.example/x?a=1'), 'https://e.example/x?a=1');
  contains('redactUrl masks credentials in an unparsable string',
    api.redactUrl('http://user:pass@[bad'), '//***:***@');

  /* escapeLogText */
  same('escapeLogText escapes CR and LF',
    api.escapeLogText('a\r\nb'), 'a\\u000d\\u000ab');
  same('escapeLogText escapes other control characters',
    api.escapeLogText('a\u0000b'), 'a\\u0000b');
  same('escapeLogText leaves printable text alone',
    api.escapeLogText('ok label', 50), 'ok label');
  same('escapeLogText caps the label',
    api.escapeLogText('x'.repeat(400), 10), 'xxxxxxxxxx...');
}

/* ---------------------------------------------------------------------------
 * CLI: parseArgs и безопасные значения по умолчанию.
 * ------------------------------------------------------------------------ */
function argsChecks(serverApi) {
  check(typeof serverApi.parseArgs === 'function', 'server exports parseArgs');
  if (typeof serverApi.parseArgs !== 'function') { return; }
  var parse = serverApi.parseArgs;

  var defaults = parse(['--allow-hosts', '127.0.0.1']);
  same('parseArgs default port', defaults.port, 4567);
  same('parseArgs default host is loopback', defaults.host, '127.0.0.1');
  same('parseArgs keeps --allow-hosts', defaults.allowHosts, ['127.0.0.1']);
  same('parseArgs default CORS is off', defaults.allowOrigins, []);
  same('parseArgs default token is unset', defaults.token, undefined);
  same('parseArgs default logger is a function', typeof defaults.logger, 'function');

  var missingList = null;
  try { parse([]); } catch (error) { missingList = error; }
  check(missingList && String(missingList.message).indexOf('--allow-any') >= 0,
    'parseArgs rejects an empty allowlist',
    missingList && missingList.message);

  var explicitEmpty = null;
  try { parse(['--allow-hosts', ' , ']); } catch (error) { explicitEmpty = error; }
  check(!!explicitEmpty, 'parseArgs rejects an explicitly empty allowlist');

  var allowAny = parse(['--allow-any']);
  same('parseArgs --allow-any permits an empty allowlist', allowAny.allowAny, true);

  var both = null;
  try { parse(['--allow-any', '--allow-hosts', 'a.example']); } catch (error) { both = error; }
  check(!!both, 'parseArgs rejects --allow-any together with --allow-hosts');

  var noCache = parse(['--allow-any', '--cache-entries', '0']);
  same('parseArgs --cache-entries 0 disables the cache', noCache.cache, false);

  var zeroTtl = parse(['--allow-any', '--ttl-ms', '0']);
  same('parseArgs --ttl-ms 0 is accepted', zeroTtl.cacheTtl, 0);

  var quiet = parse(['--allow-any', '--quiet']);
  same('parseArgs --quiet disables the logger', quiet.logger, null);

  var help = parse(['--help']);
  same('parseArgs --help sets help', help.help, true);

  var hosts = parse(['--allow-hosts', 'a.example, b.example']);
  same('parseArgs splits --allow-hosts', hosts.allowHosts, ['a.example', 'b.example']);

  var origins = parse(['--allow-any', '--allow-origins', '*']);
  same('parseArgs --allow-origins wildcard', origins.allowOrigins, ['*']);

  var originList = parse(['--allow-any', '--allow-origins', 'http://tv.local:4567/, null']);
  same('parseArgs normalizes CORS origins',
    originList.allowOrigins, ['http://tv.local:4567', 'null']);

  var badOrigin = null;
  try { parse(['--allow-any', '--allow-origins', 'not an origin']); } catch (error) { badOrigin = error; }
  check(!!badOrigin, 'parseArgs rejects a malformed origin');

  var token = parse(['--allow-any', '--token', 'sekret']);
  same('parseArgs --token', token.token, 'sekret');

  var emptyToken = null;
  try { parse(['--allow-any', '--token', '']); } catch (error) { emptyToken = error; }
  check(!!emptyToken, 'parseArgs rejects an empty token');

  var concurrency = parse(['--allow-any', '--max-concurrent', '2']);
  same('parseArgs --max-concurrent', concurrency.maxConcurrent, 2);

  var portAndHost = parse(['--allow-any', '--port', '0', '--host', '0.0.0.0']);
  same('parseArgs --port 0', portAndHost.port, 0);
  same('parseArgs --host', portAndHost.host, '0.0.0.0');

  var unknown = null;
  try { parse(['--allow-any', '--nope']); } catch (error) { unknown = error; }
  check(!!unknown, 'parseArgs rejects an unknown flag');

  var missingValue = null;
  try { parse(['--allow-any', '--token']); } catch (error) { missingValue = error; }
  check(!!missingValue, 'parseArgs rejects a missing value');

  var badPort = null;
  try { parse(['--allow-any', '--port', 'abc']); } catch (error) { badPort = error; }
  check(!!badPort, 'parseArgs rejects a bad port');
}

/* ---------------------------------------------------------------------------
 * fetchUpstream напрямую (нужен локальный upstream).
 * ------------------------------------------------------------------------ */
async function fetchChecks(api, upstream) {
  var result = await fetchOnce(api, targetUrl(upstream.port, '/plain'));
  check(!result.error, 'fetchUpstream plain has no error',
    result.error && result.error.message);
  check(result.value && result.value.status === 200, 'fetchUpstream plain status 200');
  same('fetchUpstream plain body',
    result.value && result.value.body.toString('utf8'), 'hello plain');
  same('fetchUpstream keeps upstream headers',
    result.value && result.value.headers['etag'], '"v1"');
  same('fetchUpstream marks an untransformed body',
    result.value && result.value.transformed, false);

  result = await fetchOnce(api, targetUrl(upstream.port, '/gzip'));
  same('fetchUpstream decompresses gzip',
    result.value && result.value.body.toString('utf8'), GZIP_TEXT);
  same('fetchUpstream marks a decompressed body',
    result.value && result.value.transformed, true);

  result = await fetchOnce(api, targetUrl(upstream.port, '/epg.xml.gz'));
  same('fetchUpstream sniffs .xml.gz without Content-Encoding',
    result.value && result.value.body.toString('utf8'), XML_PAYLOAD);
  contains('fetchUpstream rewrites gzip content-type for .xml.gz',
    result.value && result.value.headers['content-type'], 'application/xml');

  result = await fetchOnce(api, targetUrl(upstream.port, '/redirect2'), { maxRedirects: 3 });
  check(!result.error && result.value && result.value.status === 200,
    'fetchUpstream follows two redirects');

  result = await fetchOnce(api, targetUrl(upstream.port, '/redirect-loop'), { maxRedirects: 3 });
  check(result.error && result.error.code === 'too_many_redirects',
    'fetchUpstream caps redirects', result.error && result.error.code);

  result = await fetchOnce(api, targetUrl(upstream.port, '/redirect-other-host'),
    { maxRedirects: 3, allowHosts: ['127.0.0.1'] });
  check(result.error && result.error.code === 'bad_redirect',
    'redirect target is re-checked against the allowlist', result.error && result.error.code);

  result = await fetchOnce(api, targetUrl(upstream.port, '/redirect-ftp'), { maxRedirects: 3 });
  check(result.error && result.error.code === 'bad_redirect',
    'a redirect to a non-http scheme is a bad_redirect', result.error && result.error.code);

  result = await fetchOnce(api, targetUrl(upstream.port, '/status404'));
  check(!result.error && result.value && result.value.status === 404,
    'fetchUpstream passes upstream 404 through as status');

  result = await fetchOnce(api, targetUrl(upstream.port, '/status204'));
  check(!result.error && result.value && result.value.status === 204,
    'fetchUpstream passes upstream 204 through as status');

  result = await fetchOnce(api, targetUrl(upstream.port, '/br'));
  check(result.error && result.error.code === 'bad_encoding',
    'fetchUpstream rejects an unsupported Content-Encoding', result.error && result.error.code);

  result = await fetchOnce(api, targetUrl(upstream.port, '/gzip-bomb'), { maxBytes: 2048 });
  check(result.error && result.error.code === 'too_large',
    'fetchUpstream bounds a gzip bomb', result.error && result.error.code);

  result = await fetchOnce(api, targetUrl(upstream.port, '/deflate-bomb'), { maxBytes: 2048 });
  check(result.error && result.error.code === 'too_large',
    'fetchUpstream bounds a deflate bomb', result.error && result.error.code);

  result = await fetchOnce(api, targetUrl(upstream.port, '/big'), { maxBytes: 1024 });
  check(result.error && result.error.code === 'too_large',
    'fetchUpstream enforces maxBytes', result.error && result.error.code);

  result = await fetchOnce(api, 'ftp://example.com/x');
  check(result.error && result.error.code === 'bad_scheme',
    'fetchUpstream rejects non-http schemes');

  result = await fetchOnce(api, 'not a url');
  check(result.error && result.error.code === 'bad_url',
    'fetchUpstream rejects malformed URLs');

  var deadPort = await closedPort();
  result = await fetchOnce(api, 'http://127.0.0.1:' + deadPort + '/x', { timeoutMs: 3000 });
  check(result.error && result.error.code === 'network',
    'fetchUpstream reports connection refused as network',
    result.error && result.error.code);

  /* Таймаут: если таймер убрать, промис не разрешится, а settle вернёт
   * sentinel — проверка упадёт, набор не зависнет. */
  var timeoutCalls = 0;
  var slowPromise = new Promise(function (resolve) {
    api.fetchUpstream(targetUrl(upstream.port, '/slow'),
      { timeoutMs: 100, maxBytes: 4096 }, function (error) {
        timeoutCalls = timeoutCalls + 1;
        resolve({ error: error || null });
      });
  });
  var timeoutResult = await settle(slowPromise, 2000);
  check(!timeoutResult.timedOut,
    'fetchUpstream timeout fires without a client deadline',
    timeoutResult.timedOut ? 'callback never fired' : '');
  check(timeoutResult.error && timeoutResult.error.code === 'timeout',
    'fetchUpstream timeout error code',
    timeoutResult.timedOut ? 'no callback' : (timeoutResult.error && timeoutResult.error.code));
  same('fetchUpstream callback fired once on timeout', timeoutCalls, 1);
  await sleep(180);
  same('fetchUpstream does not call back again after timeout', timeoutCalls, 1);
}

/* ---------------------------------------------------------------------------
 * HTTP-интеграция прокси.
 * ------------------------------------------------------------------------ */
async function integrationChecks(api, upstream, proxy) {
  /* /health */
  var health = await httpRequest(proxy.port, '/health');
  same('health status 200', health.status, 200);
  same('health CORS origin', health.headers['access-control-allow-origin'], '*');
  contains('health JSON content-type', health.headers['content-type'], 'application/json');
  var healthJson = jsonBody(health);
  same('health body ok=true', healthJson && healthJson.ok, true);
  check(healthJson && typeof healthJson.version === 'string' && healthJson.version.length > 0,
    'health body carries a version');

  var headHealth = await httpRequest(proxy.port, '/health', { method: 'HEAD' });
  same('HEAD /health -> 200', headHealth.status, 200);
  same('HEAD /health has no body', headHealth.body.length, 0);
  contains('HEAD /health keeps the JSON content-type',
    headHealth.headers['content-type'], 'application/json');

  var postHealth = await httpRequest(proxy.port, '/health', { method: 'POST' });
  same('POST /health -> 405', postHealth.status, 405);
  contains('405 /health carries Allow: GET', postHealth.headers['allow'] || '', 'GET');

  /* /plain */
  var plain = await getProxy(proxy, targetUrl(upstream.port, '/plain'));
  same('proxy plain status 200', plain.status, 200);
  same('proxy plain body', plain.body.toString('utf8'), 'hello plain');
  same('proxy forwards content-type', plain.headers['content-type'],
    'text/plain; charset=utf-8');
  same('proxy forwards last-modified', plain.headers['last-modified'],
    'Wed, 01 Jan 2025 00:00:00 GMT');
  same('proxy forwards etag for an untransformed body', plain.headers['etag'], '"v1"');
  same('proxy adds CORS origin', plain.headers['access-control-allow-origin'], '*');
  same('proxy marks a first response MISS', plain.headers['x-companion-cache'], 'MISS');
  same('proxy drops content-encoding', plain.headers['content-encoding'], undefined);
  same('proxy sets the decompressed content-length',
    Number(plain.headers['content-length']), plain.body.length);
  same('proxy synthesizes cache-control from the cache TTL',
    plain.headers['cache-control'], 'max-age=300');

  var cc = await getProxy(proxy, targetUrl(upstream.port, '/cc'));
  same('proxy forwards upstream cache-control',
    cc.headers['cache-control'], 'public, max-age=60');

  /* gzip / deflate / raw deflate */
  var gzipped = await getProxy(proxy, targetUrl(upstream.port, '/gzip'));
  same('proxy gunzips Content-Encoding: gzip',
    gzipped.body.toString('utf8'), GZIP_TEXT);
  same('proxy does not relay content-encoding: gzip',
    gzipped.headers['content-encoding'], undefined);
  same('proxy keeps the content-type of a gzipped body',
    gzipped.headers['content-type'], 'text/plain; charset=utf-8');
  same('proxy drops etag for a decompressed body', gzipped.headers['etag'], undefined);
  same('proxy drops last-modified for a decompressed body',
    gzipped.headers['last-modified'], undefined);

  var deflated = await getProxy(proxy, targetUrl(upstream.port, '/deflate'));
  same('proxy inflates Content-Encoding: deflate',
    deflated.body.toString('utf8'), DEFLATE_TEXT);
  same('proxy does not relay content-encoding: deflate',
    deflated.headers['content-encoding'], undefined);

  var rawDeflated = await getProxy(proxy, targetUrl(upstream.port, '/deflate-raw'));
  same('proxy inflates raw deflate',
    rawDeflated.body.toString('utf8'), RAW_DEFLATE_TEXT);

  var corrupt = await getProxy(proxy, targetUrl(upstream.port, '/corrupt-gzip'));
  same('proxy passes a corrupt gzip body through unchanged',
    corrupt.body.toString('utf8'), 'not gzip at all');

  var brotli = await getProxy(proxy, targetUrl(upstream.port, '/br'));
  same('unsupported Content-Encoding -> 502', brotli.status, 502);
  same('unsupported encoding error code',
    jsonBody(brotli) && jsonBody(brotli).error, 'bad_encoding');

  /* gzip/deflate bombs: сжатое тело маленькое, распакованное — больше лимита */
  var gzipBomb = await getProxy(proxy, targetUrl(upstream.port, '/gzip-bomb'));
  same('gzip bomb is rejected with 413', gzipBomb.status, 413);
  same('gzip bomb error code', jsonBody(gzipBomb) && jsonBody(gzipBomb).error, 'too_large');
  var deflateBomb = await getProxy(proxy, targetUrl(upstream.port, '/deflate-bomb'));
  same('deflate bomb is rejected with 413', deflateBomb.status, 413);
  same('deflate bomb error code',
    jsonBody(deflateBomb) && jsonBody(deflateBomb).error, 'too_large');

  /* .xml.gz без Content-Encoding — главный сценарий EPG */
  var epg = await getProxy(proxy, targetUrl(upstream.port, '/epg.xml.gz'));
  same('proxy unpacks a .xml.gz file body', epg.body.toString('utf8'), XML_PAYLOAD);
  contains('proxy serves a .xml.gz as XML', epg.headers['content-type'], 'application/xml');
  same('proxy drops content-encoding for sniffed gzip',
    epg.headers['content-encoding'], undefined);
  same('proxy drops etag for a sniffed gzip file', epg.headers['etag'], undefined);

  /* redirects */
  var redirected = await getProxy(proxy, targetUrl(upstream.port, '/redirect'));
  same('proxy follows a relative redirect', redirected.status, 200);
  same('proxy returns the redirect target body',
    redirected.body.toString('utf8'), 'hello plain');

  var chained = await getProxy(proxy, targetUrl(upstream.port, '/redirect2'));
  same('proxy follows a redirect chain', chained.status, 200);

  var looped = await getProxy(proxy, targetUrl(upstream.port, '/redirect-loop'));
  same('proxy reports a redirect loop as 502', looped.status, 502);
  var loopJson = jsonBody(looped);
  same('redirect loop error code', loopJson && loopJson.error, 'too_many_redirects');
  same('redirect loop response keeps CORS',
    looped.headers['access-control-allow-origin'], '*');

  var crossHost = await getProxy(proxy, targetUrl(upstream.port, '/redirect-other-host'));
  same('proxy rejects a redirect to a host outside the allowlist', crossHost.status, 502);
  same('cross-host redirect error code',
    jsonBody(crossHost) && jsonBody(crossHost).error, 'bad_redirect');

  var ftpRedirect = await getProxy(proxy, targetUrl(upstream.port, '/redirect-ftp'));
  same('proxy rejects a redirect to ftp as 502', ftpRedirect.status, 502);
  same('redirect to ftp is reported as bad_redirect',
    jsonBody(ftpRedirect) && jsonBody(ftpRedirect).error, 'bad_redirect');

  /* upstream status passthrough */
  var notFound = await getProxy(proxy, targetUrl(upstream.port, '/status404'));
  same('proxy passes upstream 404 through', notFound.status, 404);
  same('proxy passes the 404 body through', notFound.body.toString('utf8'), 'missing page');
  same('proxy marks a non-200 as MISS', notFound.headers['x-companion-cache'], 'MISS');
  same('non-200 responses are marked no-store', notFound.headers['cache-control'], 'no-store');

  var serverError = await getProxy(proxy, targetUrl(upstream.port, '/status500'));
  same('proxy passes upstream 500 through', serverError.status, 500);

  var noContent = await getProxy(proxy, targetUrl(upstream.port, '/status204'));
  same('proxy passes upstream 204 through', noContent.status, 204);
  same('204 response has no content-length', noContent.headers['content-length'], undefined);
  same('204 response has no body', noContent.body.length, 0);

  /* request errors */
  var missing = await httpRequest(proxy.port, '/proxy');
  same('proxy without url -> 400', missing.status, 400);
  var missingJson = jsonBody(missing);
  same('proxy without url error code', missingJson && missingJson.error, 'missing_url');
  same('400 response keeps CORS', missing.headers['access-control-allow-origin'], '*');

  var badScheme = await getProxy(proxy, 'ftp://example.com/e.xml');
  same('proxy rejects a non-http target', badScheme.status, 400);
  var badSchemeJson = jsonBody(badScheme);
  same('proxy bad scheme error code', badSchemeJson && badSchemeJson.error, 'bad_scheme');

  var forbidden = await getProxy(proxy, 'http://localhost:' + upstream.port + '/plain');
  same('proxy rejects a host outside allow-hosts', forbidden.status, 400);
  var forbiddenJson = jsonBody(forbidden);
  same('proxy host_not_allowed error code',
    forbiddenJson && forbiddenJson.error, 'host_not_allowed');

  var deadPort = await closedPort();
  var refused = await getProxy(proxy, targetUrl(deadPort, '/x'));
  same('proxy maps a refused upstream to 502', refused.status, 502);
  var refusedJson = jsonBody(refused);
  same('proxy network error code', refusedJson && refusedJson.error, 'network');
  same('502 response keeps CORS', refused.headers['access-control-allow-origin'], '*');

  var timedOut = await settle(getProxy(proxy, targetUrl(upstream.port, '/slow')), 3000);
  same('proxy maps a slow upstream to 504', timedOut.status, 504);
  var timeoutJson = timedOut.timedOut ? null : jsonBody(timedOut);
  same('proxy timeout error code', timeoutJson && timeoutJson.error, 'timeout');
  same('504 response keeps CORS', timedOut.headers && timedOut.headers['access-control-allow-origin'], '*');

  var tooBig = await getProxy(proxy, targetUrl(upstream.port, '/big'));
  same('proxy maps an oversized body to 413', tooBig.status, 413);
  var tooBigJson = jsonBody(tooBig);
  same('proxy too_large error code', tooBigJson && tooBigJson.error, 'too_large');

  /* OPTIONS и маршрутизация */
  var options = await httpRequest(proxy.port, '/proxy', { method: 'OPTIONS' });
  same('OPTIONS /proxy -> 204', options.status, 204);
  same('OPTIONS /proxy CORS origin', options.headers['access-control-allow-origin'], '*');
  contains('OPTIONS /proxy allows GET',
    options.headers['access-control-allow-methods'] || '', 'GET');
  same('OPTIONS /proxy has no body', options.body.length, 0);
  same('OPTIONS /proxy has no content-length',
    options.headers['content-length'], undefined);

  var unknown = await httpRequest(proxy.port, '/nope');
  same('unknown route -> 404', unknown.status, 404);
  same('unknown route keeps CORS', unknown.headers['access-control-allow-origin'], '*');

  var post = await httpRequest(proxy.port, '/proxy?url=' +
    encodeURIComponent(targetUrl(upstream.port, '/plain')), { method: 'POST' });
  same('POST /proxy -> 405', post.status, 405);
  contains('405 /proxy carries Allow: OPTIONS', post.headers['allow'] || '', 'OPTIONS');
  same('405 /proxy error code', jsonBody(post) && jsonBody(post).error, 'method_not_allowed');

  /* кеш: MISS -> HIT -> TTL -> MISS (часы подменены, без sleep) */
  var counterTarget = targetUrl(upstream.port, '/counter');
  var counter1 = await getProxy(proxy, counterTarget);
  same('cache first request is MISS', counter1.headers['x-companion-cache'], 'MISS');
  same('cache first body', counter1.body.toString('utf8'), 'hit 1');

  var counter2 = await getProxy(proxy, counterTarget);
  same('cache second request is HIT', counter2.headers['x-companion-cache'], 'HIT');
  same('cache HIT serves the stored body', counter2.body.toString('utf8'), 'hit 1');
  same('cache HIT does not hit upstream again', upstream.hits['/counter'], 1);

  proxy.clock.value = proxy.clock.value + 299999;
  var counter3 = await getProxy(proxy, counterTarget);
  same('cache entry is still fresh one ms before ttl',
    counter3.headers['x-companion-cache'], 'HIT');

  proxy.clock.value = proxy.clock.value + 1;
  var counter4 = await getProxy(proxy, counterTarget);
  same('cache entry expires at ttl', counter4.headers['x-companion-cache'], 'MISS');
  same('cache expired entry refetches upstream',
    counter4.body.toString('utf8'), 'hit 2');
  same('cache upstream hit count after expiry', upstream.hits['/counter'], 2);

  var before404 = upstream.hits['/status404'];
  await getProxy(proxy, targetUrl(upstream.port, '/status404'));
  await getProxy(proxy, targetUrl(upstream.port, '/status404'));
  same('non-200 responses are not cached', upstream.hits['/status404'], before404 + 2);

  /* прочее */
  var noType = await getProxy(proxy, targetUrl(upstream.port, '/no-type'));
  same('proxy defaults content-type to octet-stream',
    noType.headers['content-type'], 'application/octet-stream');

  var echo = await getProxy(proxy, targetUrl(upstream.port, '/echo?x=1&y=two'));
  var echoJson = jsonBody(echo);
  same('proxy preserves the target query', echoJson, { x: '1', y: 'two' });

  /* Basic-auth и ключ кеша: креды не должны делить запись с анонимом */
  var authCredentialed = 'http://user:pass@127.0.0.1:' + upstream.port + '/auth';
  var basicAuth = await getProxy(proxy, authCredentialed);
  same('proxy forwards Basic auth from the target URL',
    basicAuth.body.toString('utf8'), 'Basic dXNlcjpwYXNz');
  same('credentialed response is cached under its own key',
    basicAuth.headers['x-companion-cache'], 'MISS');
  var basicAuthHit = await getProxy(proxy, authCredentialed);
  same('credentialed response HITs for the same credentials',
    basicAuthHit.headers['x-companion-cache'], 'HIT');
  var anonymousAuth = await getProxy(proxy, 'http://127.0.0.1:' + upstream.port + '/auth');
  same('anonymous request does not reuse the credentialed entry',
    anonymousAuth.headers['x-companion-cache'], 'MISS');
  same('anonymous request gets the anonymous upstream body',
    anonymousAuth.body.toString('utf8'), '');

  /* логи не должны содержать секретов */
  var secretTarget = 'http://user:supersecret@127.0.0.1:' + upstream.port +
    '/plain?password=hunter2&keep=1';
  var secretResponse = await getProxy(proxy, secretTarget);
  same('credentialed target still proxies', secretResponse.status, 200);
  var logText = proxy.logs.join('\n');
  check(logText.indexOf('supersecret') < 0, 'logger hides the userinfo password');
  check(logText.indexOf('hunter2') < 0, 'logger hides the password query value');
  contains('logger shows the masked marker', logText, '***');
  contains('logger records the upstream target', logText, 'upstream=');
  contains('logger records the response status', logText, '-> 200');

  /* CR/LF в отклонённом target URL не должны рвать строку лога */
  var controlTarget = 'http://[bad\r\n[companion] GET /health -> 200 (0 ms)';
  var controlResponse = await httpRequest(proxy.port, proxyPath(controlTarget));
  same('a control-character target is rejected', controlResponse.status, 400);
  var controlLogs = proxy.logs.filter(function (line) {
    return line.indexOf('upstream=') >= 0;
  });
  var controlLog = controlLogs[controlLogs.length - 1] || '';
  check(controlLog.indexOf('\r') < 0 && controlLog.indexOf('\n') < 0,
    'logger escapes CR/LF in the target label', JSON.stringify(controlLog));
  contains('logger shows the escaped CR', controlLog, '\\u000d');
  contains('logger shows the escaped LF', controlLog, '\\u000a');

  var longTarget = 'http://[bad' + 'a'.repeat(4000);
  var longResponse = await httpRequest(proxy.port, proxyPath(longTarget));
  same('a long invalid target is rejected', longResponse.status, 400);
  var longLogs = proxy.logs.filter(function (line) {
    return line.indexOf('upstream=') >= 0;
  });
  var longLog = longLogs[longLogs.length - 1] || '';
  check(longLog.length <= 400, 'logger caps the target label length',
    'length ' + longLog.length);

  /* close() не вешает процесс и закрывает порт */
  var closeError = null;
  try {
    await closeCompanion(proxy.companion);
  } catch (error) {
    closeError = error;
  }
  same('close() resolves without an error', closeError, null);
  var refusedAfterClose = false;
  try {
    await httpRequest(proxy.port, '/health');
  } catch (error) {
    refusedAfterClose = true;
  }
  check(refusedAfterClose, 'close() stops accepting connections');
}

/* ---------------------------------------------------------------------------
 * Опции сервера, требующие отдельного экземпляра прокси.
 * ------------------------------------------------------------------------ */
async function serverOptionChecks(api, serverApi, upstream) {
  /* CORS по умолчанию выключен */
  await withProxy(api, serverApi, { allowOrigins: [] }, async function (proxy) {
    var health = await httpRequest(proxy.port, '/health');
    same('default CORS is off on /health',
      health.headers['access-control-allow-origin'], undefined);
    var plain = await getProxy(proxy, targetUrl(upstream.port, '/plain'));
    same('default CORS is off on /proxy',
      plain.headers['access-control-allow-origin'], undefined);
    var options = await httpRequest(proxy.port, '/proxy', { method: 'OPTIONS' });
    same('OPTIONS /proxy works without CORS', options.status, 204);
    same('OPTIONS /proxy has no CORS by default',
      options.headers['access-control-allow-origin'], undefined);
  });

  /* Конкретный origin */
  await withProxy(api, serverApi, { allowOrigins: ['http://tv.example'] }, async function (proxy) {
    var allowed = await httpRequest(proxy.port, '/health',
      { headers: { Origin: 'http://tv.example' } });
    same('CORS echoes an allowlisted origin',
      allowed.headers['access-control-allow-origin'], 'http://tv.example');
    same('CORS sets Vary for a specific origin', allowed.headers['vary'], 'Origin');
    var foreign = await httpRequest(proxy.port, '/health',
      { headers: { Origin: 'http://evil.example' } });
    same('CORS ignores a foreign origin',
      foreign.headers['access-control-allow-origin'], undefined);
  });

  /* Общий токен */
  await withProxy(api, serverApi, { token: 'sekret' }, async function (proxy) {
    var denied = await httpRequest(proxy.port, '/health');
    same('token-protected /health -> 401', denied.status, 401);
    same('401 error code', jsonBody(denied) && jsonBody(denied).error, 'unauthorized');
    var headerOk = await httpRequest(proxy.port, '/health',
      { headers: { 'X-Companion-Token': 'sekret' } });
    same('token header authorizes', headerOk.status, 200);
    var wrong = await httpRequest(proxy.port, '/health',
      { headers: { 'X-Companion-Token': 'nope' } });
    same('wrong token -> 401', wrong.status, 401);
    var proxied = await httpRequest(proxy.port,
      proxyPath(targetUrl(upstream.port, '/plain')) + '&token=sekret');
    same('token query authorizes /proxy', proxied.status, 200);
    var preflight = await httpRequest(proxy.port, '/proxy', { method: 'OPTIONS' });
    same('OPTIONS bypasses the token check', preflight.status, 204);
  });

  /* Пустой allowlist без allowAny — рабочий сервер обязан отказать */
  await withProxy(api, serverApi, { allowHosts: [], allowAny: false }, async function (proxy) {
    var response = await getProxy(proxy, targetUrl(upstream.port, '/plain'));
    same('runtime empty allowlist -> 400', response.status, 400);
    var body = jsonBody(response);
    same('runtime empty allowlist error code', body && body.error, 'host_not_allowed');
    contains('runtime empty allowlist points at --allow-any',
      body && body.message, '--allow-any');
  });

  /* Явный --allow-any */
  await withProxy(api, serverApi, { allowHosts: [], allowAny: true }, async function (proxy) {
    var response = await getProxy(proxy, targetUrl(upstream.port, '/plain'));
    same('allowAny proxies the loopback fixture', response.status, 200);
  });

  /* cache: false */
  await withProxy(api, serverApi, { cache: false }, async function (proxy) {
    same('cache: false disables the cache object', proxy.companion.cache, null);
    var before = upstream.hits['/counter'] || 0;
    var first = await getProxy(proxy, targetUrl(upstream.port, '/counter'));
    var second = await getProxy(proxy, targetUrl(upstream.port, '/counter'));
    same('cache: false first request MISS', first.headers['x-companion-cache'], 'MISS');
    same('cache: false second request MISS', second.headers['x-companion-cache'], 'MISS');
    same('cache: false refetches upstream', upstream.hits['/counter'], before + 2);
  });

  /* --cache-entries 0 = выключить кеш */
  await withProxy(api, serverApi, { cacheMaxEntries: 0 }, async function (proxy) {
    same('cacheMaxEntries 0 disables the cache', proxy.companion.cache, null);
  });

  /* Лимит одновременных запросов */
  await withProxy(api, serverApi, { maxConcurrent: 1 }, async function (proxy) {
    var first = getProxy(proxy, targetUrl(upstream.port, '/slow'));
    await sleep(60);
    var second = await settle(getProxy(proxy, targetUrl(upstream.port, '/slow')), 3000);
    same('second concurrent fetch is rejected with 503', second.status, 503);
    same('busy error code', second.timedOut ? null : (jsonBody(second) || {}).error, 'busy');
    var firstDone = await settle(first, 3000);
    same('the first fetch still times out normally', firstDone.status, 504);
    var recovered = await getProxy(proxy, targetUrl(upstream.port, '/plain'));
    same('concurrency slot is released after the fetch', recovered.status, 200);
  });

  /* close() до listen() */
  var idle = serverApi.createServer({ cache: false });
  var idleError = null;
  try {
    await closeCompanion(idle);
  } catch (error) {
    idleError = error;
  }
  same('close() before listen() resolves without an error', idleError, null);
}

/* ---------------------------------------------------------------------------
 * Набор целиком.
 * ------------------------------------------------------------------------ */
async function runSuite(api, serverApi) {
  resetCounters();
  unitChecks(api);
  argsChecks(serverApi);

  var upstream = await startUpstream();
  var proxy = await startProxy(api, serverApi);
  try {
    await fetchChecks(api, upstream);
    await integrationChecks(api, upstream, proxy);
    await serverOptionChecks(api, serverApi, upstream);
  } finally {
    await closeCompanion(proxy.companion);
    await closeHttpServer(upstream.server);
  }
  return summary();
}

/* ---------------------------------------------------------------------------
 * Саботаж: одна точечная правка lib.js или server.js. Каждая мутация
 * обязана уронить хотя бы одну проверку (failed > 0), иначе тест не
 * проверяет это место. Падение набора исключением — это тоже провал
 * саботаж-проверки, а не успех: сломанный загрузчик не должен выглядеть
 * как поймавшая мутация.
 * ------------------------------------------------------------------------ */
var MUTATIONS = [
  {
    name: 'gzip decompression disabled',
    target: 'lib',
    search: "if (kind === 'gzip') {",
    replace: 'if (false) {'
  },
  {
    name: 'CORS origin value corrupted',
    target: 'lib',
    search: "'Access-Control-Allow-Origin': origin,",
    replace: "'Access-Control-Allow-Origin': 'https://wrong.example',"
  },
  {
    name: 'CORS enabled by default',
    target: 'lib',
    search: "if (!list || list.length === 0) { return ''; }",
    replace: "if (!list || list.length === 0) { return '*'; }"
  },
  {
    name: 'allowlist always accepts',
    target: 'lib',
    search: 'if (!list || list.length === 0) { return true; }',
    replace: 'if (true) { return true; }'
  },
  {
    name: 'cache TTL ignored',
    target: 'lib',
    search: 'if (entry.expiresAt <= now) {',
    replace: 'if (false) {'
  },
  {
    name: 'cache key drops credentials',
    target: 'lib',
    search: 'return parsed.href + auth;',
    replace: 'return parsed.href;'
  },
  {
    name: 'redirects not followed',
    target: 'lib',
    search: 'if (REDIRECT_STATUS[status] && response.headers.location) {',
    replace: 'if (false) {'
  },
  {
    name: 'redirect scheme reported as bad_scheme',
    target: 'lib',
    search: "finish(makeError('bad_redirect', 'redirect target is not http:// or https://'));",
    replace: "finish(makeError('bad_scheme', 'redirect target is not http:// or https://'));"
  },
  {
    name: 'upstream size limit disabled',
    target: 'lib',
    search: 'if (total > maxBytes) {',
    replace: 'if (false) {'
  },
  {
    name: 'sanitizer drops cache-control/etag',
    target: 'lib',
    search: "var PASS_HEADERS = ['content-type', 'cache-control', 'expires', 'last-modified', 'etag'];",
    replace: "var PASS_HEADERS = ['content-type'];"
  },
  {
    name: 'transformed bodies keep etag',
    target: 'lib',
    search: 'if (transformed && (name === \'etag\' || name === \'last-modified\')) { continue; }',
    replace: 'if (false) { continue; }'
  },
  {
    name: 'query secrets not redacted',
    target: 'lib',
    search: 'if (MASKED_QUERY.indexOf(key.toLowerCase()) >= 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'log control characters not escaped',
    target: 'lib',
    search: 'if (code < 0x20 || code === 0x7f) {',
    replace: 'if (false) {'
  },
  {
    name: 'IDN allowlist entry not punycoded',
    target: 'lib',
    search: 'entry = normalizeHost(toAsciiHost(entry));',
    replace: 'entry = normalizeHost(entry);'
  },
  {
    name: 'unknown Content-Encoding accepted',
    target: 'lib',
    search: "if (encoding && kind === '' && !isIdentityEncoding(encoding)) {",
    replace: 'if (false) {'
  },
  {
    name: 'decompression output unbounded',
    target: 'lib',
    search: 'options = { maxOutputLength: maxBytes };',
    replace: 'options = {};'
  },
  {
    name: 'upstream timeout disabled',
    target: 'lib',
    search: '}, timeoutMs);',
    replace: '}, 3600000);'
  },
  {
    name: 'redirect allowlist is not re-checked',
    target: 'lib',
    search: 'if (opts.allowHosts && opts.allowHosts.length &&',
    replace: 'if (false && opts.allowHosts && opts.allowHosts.length &&'
  },
  {
    name: 'runtime empty allowlist accepted',
    target: 'server',
    search: 'if (!opts.allowAny && allowHosts.length === 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'token check skipped',
    target: 'server',
    search: 'if (runtime.opts.token && req.method !== \'OPTIONS\' &&',
    replace: 'if (false && runtime.opts.token && req.method !== \'OPTIONS\' &&'
  },
  {
    name: 'HEAD /health not supported',
    target: 'server',
    search: "if (req.method !== 'GET' && req.method !== 'HEAD') {",
    replace: "if (req.method !== 'GET') {"
  },
  {
    name: '405 downgraded to 404',
    target: 'server',
    search: "sendMethodNotAllowed(api, res, origin, 'GET, HEAD');",
    replace: "sendJson(api, res, 404, { error: 'not_found' }, origin);"
  },
  {
    name: 'Content-Length leaked onto 204',
    target: 'server',
    search: 'if (!bodyless) {',
    replace: 'if (true) {'
  },
  {
    name: 'cache-control not synthesized',
    target: 'server',
    search: "if (!headers['cache-control']) {",
    replace: 'if (false) {'
  },
  {
    name: 'redirect allowlist not forwarded to fetch',
    target: 'server',
    search: 'allowHosts: allowHosts',
    replace: 'allowHosts: []'
  },
  {
    name: 'timeout option not forwarded to fetch',
    target: 'server',
    search: 'timeoutMs: typeof opts.timeoutMs === \'number\' ? opts.timeoutMs : undefined,',
    replace: 'timeoutMs: undefined,'
  },
  {
    name: 'concurrency cap disabled',
    target: 'server',
    search: 'if (runtime.maxConcurrent > 0 && runtime.inFlight >= runtime.maxConcurrent) {',
    replace: 'if (false) {'
  },
  {
    name: 'cacheMaxEntries 0 ignored',
    target: 'server',
    search: 'if (options.cacheMaxEntries === 0) {',
    replace: 'if (false) {'
  },
  {
    name: 'parseArgs empty allowlist accepted',
    target: 'server',
    search: 'if (!options.allowAny && options.allowHosts.length === 0) {',
    replace: 'if (false) {'
  }
];

async function selfTest() {
  var libSource = fs.readFileSync(LIB_PATH, 'utf8');
  var serverSource = fs.readFileSync(SERVER_PATH, 'utf8');
  var ok = true;

  var baseline;
  try {
    baseline = await runSuite(loadLibFromSource(libSource),
      loadServerFromSource(serverSource, libModule));
  } catch (error) {
    console.log('SELF-TEST baseline crashed: ' + (error && error.stack ? error.stack : error));
    process.exit(1);
    return;
  }
  console.log('SELF-TEST baseline: ' + baseline.passed + ' passed, ' + baseline.failed +
    ' failed, ' + baseline.checks + ' checks');
  if (baseline.failed !== 0 || baseline.checks < 100) {
    ok = false;
    var failureIndex;
    for (failureIndex = 0; failureIndex < baseline.failures.length; failureIndex++) {
      console.log('  baseline ' + baseline.failures[failureIndex]);
    }
  }

  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var targetSource = mutation.target === 'server' ? serverSource : libSource;
    var occurrences = targetSource.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = targetSource.replace(mutation.search, mutation.replace);
    var result;
    try {
      if (mutation.target === 'server') {
        result = await runSuite(libModule, loadServerFromSource(mutated, libModule));
      } else {
        var mutatedLib = loadLibFromSource(mutated);
        result = await runSuite(mutatedLib, loadServerFromSource(serverSource, mutatedLib));
      }
    } catch (error) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (suite crashed: ' + (error && error.message ? error.message : error) + ')');
      ok = false;
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (!caught) { ok = false; }
  }

  console.log('');
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* --- запуск --------------------------------------------------------------- */
if (SELF_TEST) {
  selfTest();
} else {
  runSuite(libModule, serverModule).then(function (result) {
    printSummary(result);
    console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
    process.exit(result.failed === 0 ? 0 : 1);
  }).catch(function (error) {
    console.error('SUITE ERROR: ' + (error && error.stack ? error.stack : error));
    process.exit(1);
  });
}
