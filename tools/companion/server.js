/*
 * tools/companion/server.js — LAN-прокси для EPG и плейлистов Potato IPTV.
 *
 * Телевизор (webOS 3.0, Chromium 38) не умеет: читать чужой домен без CORS,
 * распаковывать gzip-тело, проходить digest-auth. Этот сервис крутится на
 * компьютере в той же сети и отдаёт уже готовый ответ:
 *
 *   GET|HEAD /health              -> { ok: true, version }
 *   GET      /proxy?url=<encoded> -> тело upstream, распакованное
 *   OPTIONS  /proxy               -> 204 (+ CORS, если разрешён)
 *   другой метод на известном пути-> 405 + Allow
 *   всё остальное                 -> 404
 *
 * Безопасные значения по умолчанию: bind 127.0.0.1, CORS выключен, пустой
 * allowlist запрещён (нужен --allow-hosts или явный --allow-any), опциональный
 * общий токен --token. Для телевизора: --host <LAN-IP|0.0.0.0>,
 * --allow-hosts ... и --allow-origins '*' (см. README).
 *
 * Ответы upstream: статус сохраняется (404/500 приходят как есть), тело
 * распаковывается (Content-Encoding или файл .gz по магическим байтам),
 * 200-е кешируются на 5 минут по умолчанию.
 *
 * Ошибки: 400 (нет/плохой url, хост не разрешён, нет allowlist),
 * 401 (нет/неверный токен), 502 (upstream/сеть/кодирование),
 * 503 (лимит одновременных запросов), 504 (таймаут), 413 (тело больше лимита).
 *
 * Требования: Node.js >= 18, только встроенные модули, без npm install.
 * Запуск: node tools/companion/server.js --allow-hosts epg.example.com
 */
'use strict';

var crypto = require('crypto');
var http = require('http');
var lib = require('./lib');

var VERSION = lib.VERSION;
var DEFAULT_PORT = 4567;
var DEFAULT_HOST = '127.0.0.1';
var DEFAULT_MAX_CONCURRENT = 4;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

/* Сравнение постоянного времени: длина и содержимое токена не утекают. */
function tokenMatches(expected, provided) {
  if (typeof provided !== 'string' || provided === '') { return false; }
  return crypto.timingSafeEqual(sha256(expected), sha256(provided));
}

/* ---------------------------------------------------------------------------
 * Ответы
 * ------------------------------------------------------------------------ */
function sendJson(api, res, status, payload, origin, extraHeaders) {
  var body = Buffer.from(JSON.stringify(payload), 'utf8');
  var headers = api.corsHeaders(origin);
  headers['Content-Type'] = 'application/json; charset=utf-8';
  headers['Content-Length'] = body.length;
  headers['Cache-Control'] = 'no-store';
  if (extraHeaders) {
    var extraKeys = Object.keys(extraHeaders);
    var index;
    for (index = 0; index < extraKeys.length; index++) {
      headers[extraKeys[index]] = extraHeaders[extraKeys[index]];
    }
  }
  res.writeHead(status, headers);
  res.end(body);
}

function sendMethodNotAllowed(api, res, origin, allow) {
  sendJson(api, res, 405, {
    error: 'method_not_allowed',
    message: 'method not allowed; allowed: ' + allow
  }, origin, { Allow: allow });
}

function sendOptions(api, res, origin) {
  res.writeHead(204, api.corsHeaders(origin));
  res.end();
}

function sendProxyResult(runtime, res, status, upstreamHeaders, body, cacheState, origin, transformed) {
  var headers = runtime.api.sanitizeUpstreamHeaders(upstreamHeaders, {
    origin: origin,
    transformed: transformed
  });
  if (!headers['content-type']) {
    headers['content-type'] = 'application/octet-stream';
  }
  /* RFC 9110 §8.6: Content-Length запрещён для 1xx и 204; для 304 он тоже
   * не нужен, тела нет. */
  var bodyless = status === 204 || status === 304 || (status >= 100 && status < 200);
  if (!bodyless) {
    headers['content-length'] = body.length;
  }
  if (status === 200) {
    if (!headers['cache-control']) {
      var ttl = runtime.cache ? runtime.cache.ttl : 0;
      headers['cache-control'] = ttl > 0 ? 'max-age=' + Math.floor(ttl / 1000) : 'no-store';
    }
  } else {
    headers['cache-control'] = 'no-store';
  }
  headers['x-companion-cache'] = cacheState;
  res.writeHead(status, headers);
  res.end(bodyless ? undefined : body);
}

function upstreamErrorStatus(error) {
  var code = error && error.code;
  if (code === 'timeout') { return 504; }
  if (code === 'too_large') { return 413; }
  if (code === 'bad_url' || code === 'bad_scheme') { return 400; }
  return 502;
}

/* Для лога: цель запроса с вырезанными кредами и экранированными
 * управляющими символами. Полный req.url не логируем никогда — в нём лежит
 * закодированный url с возможными username/password. */
function describeTarget(api, requestUrl) {
  var info = api.parseProxyUrl(requestUrl);
  var label = '';
  if (!info.error) {
    label = api.redactUrl(info.url);
  } else {
    var raw = '';
    try {
      raw = new URL(requestUrl, 'http://companion.invalid').searchParams.get('url') || '';
    } catch (error) {
      raw = '';
    }
    label = raw ? api.redactUrl(raw) : '';
  }
  return label ? api.escapeLogText(label, api.LOG_LABEL_MAX) : '';
}

function requestHasToken(req, requestUrl, token) {
  var provided = req.headers['x-companion-token'];
  if (typeof provided !== 'string' || provided === '') {
    provided = requestUrl.searchParams.get('token') || '';
  }
  return tokenMatches(token, provided);
}

/* ---------------------------------------------------------------------------
 * /proxy
 * ------------------------------------------------------------------------ */
function handleProxy(runtime, req, res, origin, info) {
  var api = runtime.api;
  var opts = runtime.opts;
  var allowHosts = typeof opts.allowHosts === 'string'
    ? opts.allowHosts.split(',')
    : (Array.isArray(opts.allowHosts) ? opts.allowHosts : []);

  if (!opts.allowAny && allowHosts.length === 0) {
    sendJson(api, res, 400, {
      error: 'host_not_allowed',
      message: 'no allowlist configured: pass --allow-hosts or --allow-any'
    }, origin);
    return;
  }
  if (!api.isAllowedHost(info.hostname, allowHosts)) {
    sendJson(api, res, 400, {
      error: 'host_not_allowed',
      message: 'host "' + info.hostname + '" is not in --allow-hosts'
    }, origin);
    return;
  }

  var key = api.cacheKey(info.url);
  if (runtime.cache) {
    var cached = api.cacheGet(runtime.cache, key, runtime.clock());
    if (cached) {
      sendProxyResult(runtime, res, cached.status, cached.headers, cached.body,
        'HIT', origin, cached.transformed);
      return;
    }
  }

  if (runtime.maxConcurrent > 0 && runtime.inFlight >= runtime.maxConcurrent) {
    sendJson(api, res, 503, {
      error: 'busy',
      message: 'too many concurrent upstream requests (limit ' + runtime.maxConcurrent + ')'
    }, origin);
    return;
  }

  var fetchOptions = {
    timeoutMs: typeof opts.timeoutMs === 'number' ? opts.timeoutMs : undefined,
    maxBytes: typeof opts.maxBytes === 'number' ? opts.maxBytes : undefined,
    maxRedirects: typeof opts.maxRedirects === 'number' ? opts.maxRedirects : undefined,
    allowHosts: allowHosts
  };
  runtime.inFlight += 1;
  api.fetchUpstream(info.url, fetchOptions, function (error, result) {
    runtime.inFlight -= 1;
    if (error) {
      sendJson(api, res, upstreamErrorStatus(error), {
        error: error.code || 'upstream_error',
        message: error.message
      }, origin);
      return;
    }
    if (runtime.cache && result.status === 200) {
      api.cacheSet(runtime.cache, key, {
        status: result.status,
        headers: result.headers,
        body: result.body,
        transformed: result.transformed
      }, runtime.clock());
    }
    sendProxyResult(runtime, res, result.status, result.headers, result.body,
      'MISS', origin, result.transformed);
  });
}

/* ---------------------------------------------------------------------------
 * Маршрутизация
 * ------------------------------------------------------------------------ */
function handleRequest(runtime, req, res) {
  var api = runtime.api;
  var started = Date.now();
  var route = '/';
  var targetLabel = '';

  res.on('finish', function () {
    if (!runtime.log) { return; }
    var line = '[companion] ' + req.method + ' ' + route + ' -> ' + res.statusCode +
      ' (' + (Date.now() - started) + ' ms)';
    if (targetLabel) { line += ' upstream=' + targetLabel; }
    runtime.log(line);
  });

  /* Клиент может оборвать соединение раньше upstream: без слушателя
   * поздняя запись в res уронила бы процесс. */
  res.on('error', function () {});
  req.on('error', function () {});

  req.resume(); /* у GET тела нет; входящий мусор не копим */

  var requestUrl;
  try {
    requestUrl = new URL(req.url, 'http://companion.invalid');
  } catch (error) {
    sendJson(api, res, 400, { error: 'bad_request', message: 'malformed request URL' });
    return;
  }
  route = requestUrl.pathname || '/';
  var origin = api.resolveCorsOrigin(runtime.opts.allowOrigins, req.headers.origin);

  /* OPTIONS — предполётный запрос браузера; он не несёт данных и не должен
   * требовать токен, иначе preflight не пройдёт. */
  if (runtime.opts.token && req.method !== 'OPTIONS' &&
      !requestHasToken(req, requestUrl, runtime.opts.token)) {
    sendJson(api, res, 401, {
      error: 'unauthorized',
      message: 'missing or invalid token (X-Companion-Token header or token query parameter)'
    }, origin);
    return;
  }

  if (route === '/health') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendMethodNotAllowed(api, res, origin, 'GET, HEAD');
      return;
    }
    sendJson(api, res, 200, { ok: true, version: VERSION }, origin);
    return;
  }

  if (route === '/proxy') {
    if (req.method === 'OPTIONS') {
      sendOptions(api, res, origin);
      return;
    }
    if (req.method !== 'GET') {
      sendMethodNotAllowed(api, res, origin, 'GET, OPTIONS');
      return;
    }
    var info = api.parseProxyUrl(req.url);
    targetLabel = describeTarget(api, req.url);
    if (info.error) {
      sendJson(api, res, info.status || 400, { error: info.error, message: info.message }, origin);
      return;
    }
    try {
      handleProxy(runtime, req, res, origin, info);
    } catch (error) {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendJson(api, res, 502, { error: 'proxy_error', message: error.message }, origin);
    }
    return;
  }

  sendJson(api, res, 404, { error: 'not_found', message: 'unknown route' }, origin);
}

/* ---------------------------------------------------------------------------
 * createServer(options)
 *   port, host            — значения по умолчанию для listen()
 *   allowHosts            — обязательный список, пустой допустим только с allowAny
 *   allowAny              — true = разрешить любой http/https хост (осознанно)
 *   allowOrigins          — [] = CORS выключен; '*' или список origin
 *   token                 — требует X-Companion-Token или ?token=
 *   cacheTtl, cacheMaxEntries, cache: false — кеш 200-х (cacheMaxEntries 0 = выкл.)
 *   timeoutMs, maxBytes, maxRedirects — лимиты upstream
 *   maxConcurrent         — одновременных upstream-запросов (0 = без лимита)
 *   logger(line)          — хук логов (null = молчать)
 *   now()                 — часы для TTL (подменяются в тестах)
 *   lib                   — слой чистых функций (подменяется в self-test)
 * ------------------------------------------------------------------------ */
function createServer(options) {
  var opts = options || {};
  var api = opts.lib || lib;
  var clock = typeof opts.now === 'function' ? opts.now : Date.now;
  var cache = opts.cache === false || opts.cacheMaxEntries === 0 ? null : api.createCache({
    ttl: opts.cacheTtl,
    maxEntries: opts.cacheMaxEntries
  });
  var runtime = {
    api: api,
    opts: opts,
    cache: cache,
    clock: clock,
    log: typeof opts.logger === 'function' ? opts.logger : null,
    maxConcurrent: typeof opts.maxConcurrent === 'number' && opts.maxConcurrent >= 0
      ? opts.maxConcurrent
      : DEFAULT_MAX_CONCURRENT,
    inFlight: 0
  };
  var sockets = new Set();
  var closed = false;

  var server = http.createServer(function (req, res) {
    handleRequest(runtime, req, res);
  });

  server.on('connection', function (socket) {
    sockets.add(socket);
    socket.on('close', function () {
      sockets.delete(socket);
    });
  });

  function listen(port, host, callback) {
    var listenPort = typeof port === 'number' ? port
      : (typeof opts.port === 'number' ? opts.port : 0);
    var listenHost = host || opts.host || DEFAULT_HOST;
    server.listen(listenPort, listenHost, callback);
    return server;
  }

  /* Закрывает сервер и активные сокеты, чтобы keep-alive соединения не
   * держали процесс (и тесты) после close(). Идемпотентно. */
  function close(callback) {
    var finished = false;
    function done(error) {
      if (finished) { return; }
      finished = true;
      if (callback) { callback(error); }
    }
    if (closed) {
      done(null);
      return;
    }
    closed = true;
    try {
      server.close(function (error) {
        if (error && error.code === 'ERR_SERVER_NOT_RUNNING') {
          done(null);
          return;
        }
        done(error || null);
      });
    } catch (error) {
      done(error);
      return;
    }
    if (typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    sockets.forEach(function (socket) {
      try {
        socket.destroy();
      } catch (error) {
        /* сокет уже закрыт */
      }
    });
    sockets.clear();
  }

  return {
    server: server,
    cache: cache,
    options: opts,
    listen: listen,
    close: close,
    address: function () { return server.address(); }
  };
}

/* ---------------------------------------------------------------------------
 * CLI
 * ------------------------------------------------------------------------ */
function defaultLogger(line) {
  console.log(line);
}

function needValue(argv, index, flag) {
  if (index >= argv.length) { throw new Error(flag + ' requires a value'); }
  return argv[index];
}

function toCount(value, flag) {
  var number = Number(value);
  if (!isFinite(number) || number < 0 || Math.floor(number) !== number) {
    throw new Error(flag + ' expects a non-negative integer, got "' + value + '"');
  }
  return number;
}

function parseOrigins(value) {
  var parts = String(value).split(',');
  var out = [];
  var index;
  for (index = 0; index < parts.length; index++) {
    var entry = parts[index].trim();
    if (!entry) { continue; }
    if (entry === '*') {
      out.push('*');
      continue;
    }
    if (entry === 'null') {
      /* file:// приложение телевизора присылает Origin: null */
      out.push('null');
      continue;
    }
    var origin;
    try {
      var parsed = new URL(entry);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('bad scheme');
      }
      origin = parsed.origin;
    } catch (error) {
      throw new Error('--allow-origins expects * or http(s) origins, got "' + entry + '"');
    }
    if (origin && out.indexOf(origin) < 0) { out.push(origin); }
  }
  if (out.length === 0) { throw new Error('--allow-origins is empty'); }
  return out;
}

function parseArgs(argv) {
  var options = {
    port: DEFAULT_PORT,
    host: DEFAULT_HOST,
    allowHosts: [],
    allowOrigins: [],
    logger: defaultLogger
  };
  var index;
  for (index = 0; index < argv.length; index++) {
    var arg = argv[index];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--port') {
      options.port = toCount(needValue(argv, ++index, '--port'), '--port');
      if (options.port > 65535) { throw new Error('--port must be 0..65535'); }
    } else if (arg === '--host') {
      options.host = needValue(argv, ++index, '--host');
    } else if (arg === '--allow-hosts') {
      var hosts = needValue(argv, ++index, '--allow-hosts').split(',');
      options.allowHosts = [];
      var hostIndex;
      for (hostIndex = 0; hostIndex < hosts.length; hostIndex++) {
        var trimmed = hosts[hostIndex].trim();
        if (trimmed) { options.allowHosts.push(trimmed); }
      }
    } else if (arg === '--allow-any') {
      options.allowAny = true;
    } else if (arg === '--allow-origins') {
      options.allowOrigins = parseOrigins(needValue(argv, ++index, '--allow-origins'));
    } else if (arg === '--token') {
      options.token = needValue(argv, ++index, '--token');
    } else if (arg === '--ttl-ms') {
      options.cacheTtl = toCount(needValue(argv, ++index, '--ttl-ms'), '--ttl-ms');
    } else if (arg === '--cache-entries') {
      options.cacheMaxEntries = toCount(needValue(argv, ++index, '--cache-entries'), '--cache-entries');
    } else if (arg === '--max-bytes') {
      options.maxBytes = toCount(needValue(argv, ++index, '--max-bytes'), '--max-bytes');
    } else if (arg === '--timeout-ms') {
      options.timeoutMs = toCount(needValue(argv, ++index, '--timeout-ms'), '--timeout-ms');
    } else if (arg === '--max-concurrent') {
      options.maxConcurrent = toCount(needValue(argv, ++index, '--max-concurrent'), '--max-concurrent');
    } else if (arg === '--quiet') {
      options.logger = null;
    } else {
      throw new Error('unknown argument: ' + arg);
    }
  }
  if (options.help) { return options; }
  if (options.allowAny && options.allowHosts.length > 0) {
    throw new Error('--allow-any cannot be combined with --allow-hosts');
  }
  if (!options.allowAny && options.allowHosts.length === 0) {
    throw new Error('--allow-hosts is empty: list allowed hosts or pass --allow-any');
  }
  if (options.cacheMaxEntries === 0) {
    options.cache = false;
  }
  if (typeof options.token === 'string' && options.token === '') {
    throw new Error('--token cannot be empty');
  }
  return options;
}

function printHelp() {
  console.log('Potato IPTV companion ' + VERSION);
  console.log('');
  console.log('Usage: node tools/companion/server.js [options]');
  console.log('');
  console.log('  --port N            listen port (default ' + DEFAULT_PORT + ')');
  console.log('  --host ADDR         bind address (default ' + DEFAULT_HOST + ')');
  console.log('  --allow-hosts LIST  comma-separated hostnames; required unless --allow-any');
  console.log('  --allow-any         permit every http/https host (LAN only, dangerous)');
  console.log('  --allow-origins L   CORS origins (comma-separated) or *; default: CORS off');
  console.log('  --token VALUE       require X-Companion-Token header or token= query');
  console.log('  --ttl-ms N          cache TTL for 200 responses (default 300000, 0 = off)');
  console.log('  --cache-entries N   max cached responses (default 16, 0 = disable cache)');
  console.log('  --max-bytes N       max upstream body size (default 67108864)');
  console.log('  --timeout-ms N      upstream timeout (default 15000)');
  console.log('  --max-concurrent N  concurrent upstream fetches (default 4, 0 = unlimited)');
  console.log('  --quiet             do not log requests');
  console.log('  --help, -h          show this help');
}

function main(argv) {
  var options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error('companion: ' + error.message);
    process.exitCode = 1;
    return;
  }
  if (options.help) {
    printHelp();
    return;
  }
  var companion = createServer(options);
  companion.server.on('error', function (error) {
    console.error('companion: ' + error.message);
    process.exitCode = 1;
  });
  companion.listen(options.port, options.host, function () {
    var address = companion.address();
    var port = address && typeof address === 'object' ? address.port : options.port;
    console.log('Potato IPTV companion ' + VERSION);
    console.log('listening on http://' + options.host + ':' + port);
    console.log('health : http://<this-host>:' + port + '/health');
    console.log('proxy  : http://<this-host>:' + port + '/proxy?url=<encoded-url>');
    if (options.allowAny) {
      console.log('allow-hosts: ANY (--allow-any)');
    } else {
      console.log('allow-hosts: ' + options.allowHosts.join(', '));
    }
    console.log('cors    : ' + (options.allowOrigins.length
      ? options.allowOrigins.join(', ')
      : 'disabled (pass --allow-origins to enable)'));
    console.log('token   : ' + (options.token ? 'required' : 'none (pass --token to require one)'));
  });
  function shutdown() {
    companion.close(function () {
      process.exit(0);
    });
  }
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

if (require.main === module) {
  main(process.argv.slice(2));
}

module.exports = {
  VERSION: VERSION,
  DEFAULT_PORT: DEFAULT_PORT,
  DEFAULT_HOST: DEFAULT_HOST,
  DEFAULT_MAX_CONCURRENT: DEFAULT_MAX_CONCURRENT,
  createServer: createServer,
  parseArgs: parseArgs
};
