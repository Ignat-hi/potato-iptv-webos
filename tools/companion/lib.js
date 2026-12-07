/*
 * tools/companion/lib.js — чистые функции компаньон-прокси Potato IPTV.
 *
 * Зачем: Chromium 38 на webOS 3.0 не умеет CORS-обход, не распаковывает
 * gzip-тело и не понимает digest-auth. LAN-помощник рядом с телевизором
 * забирает upstream сам и отдаёт клиенту уже распакованный ответ с CORS.
 *
 * Требования: Node.js >= 18, только встроенные модули (crypto, http, https,
 * zlib). npm-зависимостей нет — файл запускается как есть. Стиль
 * var/function выбран для единообразия с остальным репозиторием; клиент
 * webOS этот файл не загружает и ES5-ограничение на него не распространяется.
 *
 * Контракты:
 *   parseProxyUrl(reqUrl)        -> { url, hostname } | { error, status, message }
 *   isAllowedHost(host, list)    -> boolean (пустой список = разрешено всё;
 *                                   политика «запрещено без списка» — в server.js)
 *   decompress(buf, encoding, n) -> Buffer (неизвестное кодирование = как есть)
 *   encodingKind(encoding)       -> 'gzip' | 'deflate' | ''
 *   cacheKey(url)                -> string (креды входят хешем, не открытым текстом)
 *   createCache(opts)            -> cache
 *   cacheGet(cache, key, now)    -> value | null
 *   cacheSet(cache, key, value, now)
 *   corsHeaders(origin)          -> object (пустой origin = без CORS)
 *   resolveCorsOrigin(list, o)   -> '' | '*' | origin
 *   sanitizeUpstreamHeaders(h,o) -> object (безопасные заголовки + CORS)
 *   redactUrl(value)             -> string (креды заменены на ***)
 *   escapeLogText(value, max)    -> string (управляющие символы экранированы)
 *   fetchUpstream(url, opts, cb) -> cb(err, { status, headers, body, transformed })
 *                                   ровно один раз
 */
'use strict';

var crypto = require('crypto');
var http = require('http');
var https = require('https');
var zlib = require('zlib');

var VERSION = '0.2.0';
var MAX_URL_LENGTH = 8192;
var DEFAULT_MAX_BYTES = 64 * 1024 * 1024;
var DEFAULT_TIMEOUT_MS = 15000;
var DEFAULT_MAX_REDIRECTS = 3;
var DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000;
var DEFAULT_CACHE_MAX_ENTRIES = 16;
var LOG_LABEL_MAX = 300;

/* Единственные заголовки upstream, которые безопасно отдать браузеру.
 * content-length не входит: после распаковки он другой, его ставит сервер.
 * content-encoding не входит никогда: тело уже распаковано.
 * etag/last-modified отбрасываются для преобразованного тела (см. sanitize). */
var PASS_HEADERS = ['content-type', 'cache-control', 'expires', 'last-modified', 'etag'];

/* Параметры query, значения которых нельзя писать в лог. */
var MASKED_QUERY = ['username', 'user', 'password', 'pass', 'token', 'api_key', 'apikey', 'api-key'];

var REDIRECT_STATUS = { 301: true, 302: true, 303: true, 307: true, 308: true };

function makeError(code, message) {
  var error = new Error(message || code);
  error.code = code;
  return error;
}

function proxyUrlError(code, message) {
  return { error: code, status: 400, message: message };
}

/* ---------------------------------------------------------------------------
 * Разбор входящего запроса /proxy?url=<encoded>
 * ------------------------------------------------------------------------ */
function parseProxyUrl(requestUrl) {
  if (typeof requestUrl !== 'string' || requestUrl.length === 0) {
    return proxyUrlError('missing_url', 'query parameter "url" is required');
  }
  if (requestUrl.length > MAX_URL_LENGTH) {
    return proxyUrlError('url_too_long', 'request URL exceeds ' + MAX_URL_LENGTH + ' characters');
  }
  var parsed;
  try {
    parsed = new URL(requestUrl, 'http://companion.invalid');
  } catch (error) {
    return proxyUrlError('bad_request', 'request URL is not a valid URL');
  }
  var raw = parsed.searchParams.get('url');
  if (raw === null || raw.trim() === '') {
    return proxyUrlError('missing_url', 'query parameter "url" is required');
  }
  raw = raw.trim();
  if (raw.length > MAX_URL_LENGTH) {
    return proxyUrlError('url_too_long', 'target URL exceeds ' + MAX_URL_LENGTH + ' characters');
  }
  var target;
  try {
    target = new URL(raw);
  } catch (error) {
    return proxyUrlError('bad_url', 'target is not a valid absolute URL');
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') {
    return proxyUrlError('bad_scheme', 'only http:// and https:// targets are allowed');
  }
  if (!target.hostname) {
    return proxyUrlError('bad_url', 'target URL has no host');
  }
  return { url: target.href, hostname: target.hostname };
}

/* ---------------------------------------------------------------------------
 * Allowlist хостов: пустой список разрешает всё — политика «без списка
 * нельзя» проверяется в server.js, чтобы чистые функции оставались простыми.
 * Запись example.com разрешает и сам хост, и поддомены; *.example.com —
 * только поддомены. Порт в записи игнорируется, сравниваются hostname.
 * Unicode-записи (пример.рф) приводятся к punycode, как в URL.hostname.
 * ------------------------------------------------------------------------ */
function normalizeHost(value) {
  var host = String(value === null || value === undefined ? '' : value).trim().toLowerCase();
  if (host === '') { return ''; }
  if (host.charAt(0) === '[') {
    var close = host.indexOf(']');
    if (close > 0) { host = host.slice(1, close); }
  } else if (host.split(':').length === 2) {
    host = host.split(':')[0];
  }
  while (host.length > 1 && host.charAt(host.length - 1) === '.') {
    host = host.slice(0, -1);
  }
  return host;
}

function toAsciiHost(host) {
  /* eslint-disable-next-line no-control-regex -- binary-IDN guard */
  if (/^[\x00-\x7f]*$/.test(host)) { return host; }
  try {
    return new URL('http://' + host + '/').hostname;
  } catch (error) {
    return host;
  }
}

function isAllowedHost(host, allowHosts) {
  var list = allowHosts;
  if (typeof list === 'string') { list = list.split(','); }
  if (!list || list.length === 0) { return true; }
  var target = normalizeHost(host);
  if (target === '') { return false; }
  var index;
  for (index = 0; index < list.length; index++) {
    var entry = String(list[index] === null || list[index] === undefined ? '' : list[index])
      .trim().toLowerCase();
    if (entry === '') { continue; }
    if (entry.indexOf('://') >= 0) {
      try {
        entry = new URL(entry).hostname;
      } catch (error) {
        continue;
      }
    }
    var subdomainsOnly = entry.slice(0, 2) === '*.';
    if (subdomainsOnly) { entry = entry.slice(2); }
    entry = normalizeHost(toAsciiHost(entry));
    if (entry === '') { continue; }
    if (target === entry) {
      if (!subdomainsOnly) { return true; }
      continue;
    }
    if (target.length > entry.length &&
        target.slice(-(entry.length + 1)) === '.' + entry) {
      return true;
    }
  }
  return false;
}

/* ---------------------------------------------------------------------------
 * Распаковка. encoding — значение Content-Encoding (может быть списком).
 * Неизвестное/пустое кодирование и битые данные возвращаются как есть:
 * чистый helper не теряет тело из-за чужой ошибки в заголовке. Прокси
 * (fetchUpstream) отдельно отвечает 502 на неподдерживаемое кодирование.
 * maxBytes ограничивает распакованный размер (защита от gzip-бомбы).
 * ------------------------------------------------------------------------ */
function encodingTokens(encoding) {
  if (!encoding || typeof encoding !== 'string') { return []; }
  var parts = encoding.toLowerCase().split(',');
  var out = [];
  var index;
  for (index = 0; index < parts.length; index++) {
    var token = parts[index].trim();
    if (token) { out.push(token); }
  }
  return out;
}

function isIdentityEncoding(encoding) {
  var tokens = encodingTokens(encoding);
  var index;
  for (index = 0; index < tokens.length; index++) {
    if (tokens[index] !== 'identity') { return false; }
  }
  return true;
}

function encodingKind(encoding) {
  var tokens = encodingTokens(encoding);
  var meaningful = [];
  var index;
  for (index = 0; index < tokens.length; index++) {
    if (tokens[index] !== 'identity') { meaningful.push(tokens[index]); }
  }
  if (meaningful.length !== 1) { return ''; }
  if (meaningful[0] === 'gzip' || meaningful[0] === 'x-gzip') { return 'gzip'; }
  if (meaningful[0] === 'deflate') { return 'deflate'; }
  return '';
}

function isZlibDataError(error) {
  return !!error && (error.code === 'Z_DATA_ERROR' || error.code === 'Z_BUF_ERROR');
}

function inflateOrRaw(input, options) {
  try {
    return zlib.inflateSync(input, options);
  } catch (error) {
    if (!isZlibDataError(error)) { throw error; }
    try {
      return zlib.inflateRawSync(input, options);
    } catch (rawError) {
      if (isZlibDataError(rawError)) { return input; }
      throw rawError;
    }
  }
}

function decompress(buffer, encoding, maxBytes) {
  var input = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || []);
  var kind = encodingKind(encoding);
  var options;
  if (typeof maxBytes === 'number' && maxBytes > 0) {
    options = { maxOutputLength: maxBytes };
  }
  if (kind === 'gzip') {
    try {
      return zlib.gunzipSync(input, options);
    } catch (error) {
      if (isZlibDataError(error)) { return input; }
      throw error;
    }
  }
  if (kind === 'deflate') {
    return inflateOrRaw(input, options);
  }
  return input;
}

function isGzipBuffer(buffer) {
  return !!buffer && buffer.length >= 2 && buffer[0] === 0x1f && buffer[1] === 0x8b;
}

/* Файл .xml.gz отдают без Content-Encoding (это тело файла, а не сжатие
 * канала). Распознаём его по расширению или content-type и магическим байтам. */
function shouldSniffGzip(parsedUrl, headers) {
  if (headers && headers['content-encoding']) { return false; }
  var type = String((headers && headers['content-type']) || '').toLowerCase();
  if (type.indexOf('gzip') >= 0) { return true; }
  var pathname = String((parsedUrl && parsedUrl.pathname) || '').toLowerCase();
  return /\.gz$/.test(pathname) || /\.gzip$/.test(pathname);
}

function decompressedContentType(pathname, originalType) {
  var path = String(pathname || '').toLowerCase();
  if (/\.xml\.gz$/.test(path)) { return 'application/xml; charset=utf-8'; }
  if (/\.m3u8?\.gz$/.test(path)) { return 'audio/x-mpegurl; charset=utf-8'; }
  var type = String(originalType || '').toLowerCase();
  if (type.indexOf('gzip') >= 0) { return 'application/octet-stream'; }
  return originalType || 'application/octet-stream';
}

/* ---------------------------------------------------------------------------
 * Кеш: TTL + лимит записей, вытеснение самых старых (LRU по обращению).
 * ------------------------------------------------------------------------ */
function createCache(options) {
  var opts = options || {};
  return {
    ttl: typeof opts.ttl === 'number' && opts.ttl >= 0 ? opts.ttl : DEFAULT_CACHE_TTL_MS,
    maxEntries: typeof opts.maxEntries === 'number' && opts.maxEntries > 0
      ? opts.maxEntries
      : DEFAULT_CACHE_MAX_ENTRIES,
    entries: new Map()
  };
}

function cacheGet(cache, key, now) {
  var entry = cache.entries.get(key);
  if (!entry) { return null; }
  if (entry.expiresAt <= now) {
    cache.entries.delete(key);
    return null;
  }
  cache.entries.delete(key);
  cache.entries.set(key, entry);
  return entry.value;
}

function cacheSet(cache, key, value, now, ttl) {
  var lifetime = typeof ttl === 'number' ? ttl : cache.ttl;
  if (lifetime <= 0) {
    cache.entries.delete(key);
    return;
  }
  cache.entries.delete(key);
  cache.entries.set(key, { value: value, expiresAt: now + lifetime });
  while (cache.entries.size > cache.maxEntries) {
    var oldest = cache.entries.keys().next();
    if (oldest.done) { break; }
    cache.entries.delete(oldest.value);
  }
}

/* Креды входят в ключ хешем: ответ для user:pass@host не должен
 * обслуживать анонимный запрос к host (и наоборот). Открытый пароль
 * в ключе не храним. */
function credentialHash(username, password) {
  return crypto.createHash('sha256')
    .update(String(username) + ':' + String(password), 'utf8')
    .digest('hex')
    .slice(0, 16);
}

function cacheKey(url) {
  var parsed;
  try {
    parsed = new URL(url);
  } catch (error) {
    return String(url === null || url === undefined ? '' : url);
  }
  var auth = '';
  if (parsed.username !== '' || parsed.password !== '') {
    auth = ' #auth=' + credentialHash(parsed.username, parsed.password);
  }
  parsed.hash = '';
  parsed.username = '';
  parsed.password = '';
  return parsed.href + auth;
}

/* ---------------------------------------------------------------------------
 * Заголовки ответа и CORS.
 * CORS выключен по умолчанию: origin приходит из resolveCorsOrigin, пустая
 * строка означает «не отдавать CORS-заголовки вовсе».
 * ------------------------------------------------------------------------ */
function resolveCorsOrigin(allowOrigins, requestOrigin) {
  var list = allowOrigins;
  if (typeof list === 'string') { list = list.split(','); }
  if (!list || list.length === 0) { return ''; }
  var index;
  for (index = 0; index < list.length; index++) {
    var wildcard = String(list[index] === null || list[index] === undefined ? '' : list[index]).trim();
    if (wildcard === '*') { return '*'; }
  }
  var origin = String(requestOrigin || '');
  if (!origin) { return ''; }
  for (index = 0; index < list.length; index++) {
    var entry = String(list[index] === null || list[index] === undefined ? '' : list[index]).trim();
    if (entry && entry === origin) { return origin; }
  }
  return '';
}

function corsHeaders(origin) {
  if (!origin) { return {}; }
  var headers = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, X-Companion-Token',
    'Access-Control-Expose-Headers': 'Content-Type, Content-Length, Last-Modified, ETag, X-Companion-Cache',
    'Access-Control-Max-Age': '600'
  };
  if (origin !== '*') { headers.Vary = 'Origin'; }
  return headers;
}

function headerValue(headers, name) {
  if (headers[name] !== undefined) { return headers[name]; }
  var keys = Object.keys(headers);
  var index;
  for (index = 0; index < keys.length; index++) {
    if (keys[index].toLowerCase() === name) { return headers[keys[index]]; }
  }
  return undefined;
}

/* options.origin — значение ACAO ('' = без CORS); options.transformed —
 * тело было распаковано, поэтому etag/last-modified исходного (сжатого)
 * представления к нему не относятся (RFC 9110 §8.8.3 / RFC 9111 §4.1). */
function sanitizeUpstreamHeaders(headers, options) {
  var source = headers || {};
  var opts = options || {};
  var transformed = !!opts.transformed;
  var out = {};
  var index;
  for (index = 0; index < PASS_HEADERS.length; index++) {
    var name = PASS_HEADERS[index];
    if (transformed && (name === 'etag' || name === 'last-modified')) { continue; }
    var value = headerValue(source, name);
    if (value !== undefined) { out[name] = value; }
  }
  var cors = corsHeaders(typeof opts.origin === 'string' ? opts.origin : '');
  var corsKeys = Object.keys(cors);
  for (index = 0; index < corsKeys.length; index++) {
    out[corsKeys[index]] = cors[corsKeys[index]];
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * Редактирование секретов для логов: userinfo и username/password/token
 * в query. Возвращает исходную строку, если менять нечего.
 * ------------------------------------------------------------------------ */
function redactUrl(value) {
  var text = String(value === null || value === undefined ? '' : value);
  var parsed;
  try {
    parsed = new URL(text, 'http://companion.invalid');
  } catch (error) {
    return text.replace(/\/\/[^/@\s]+:[^/@\s]+@/g, '//***:***@');
  }
  var changed = false;
  if (parsed.username !== '' || parsed.password !== '') {
    if (parsed.username !== '') { parsed.username = '***'; }
    if (parsed.password !== '') { parsed.password = '***'; }
    changed = true;
  }
  var maskKeys = [];
  parsed.searchParams.forEach(function (paramValue, key) {
    if (MASKED_QUERY.indexOf(key.toLowerCase()) >= 0) { maskKeys.push(key); }
  });
  var index;
  for (index = 0; index < maskKeys.length; index++) {
    parsed.searchParams.set(maskKeys[index], '***');
    changed = true;
  }
  if (!changed) { return text; }
  return parsed.href;
}

/* Управляющие символы (CR/LF) в отклонённом target URL не должны рвать
 * строку лога и подделывать соседние записи. Длинная метка обрезается. */
function escapeLogText(value, maxLength) {
  var text = String(value === null || value === undefined ? '' : value);
  var limit = typeof maxLength === 'number' && maxLength > 0 ? maxLength : LOG_LABEL_MAX;
  var out = '';
  var truncated = false;
  var index;
  for (index = 0; index < text.length; index++) {
    if (out.length >= limit) {
      truncated = true;
      break;
    }
    var code = text.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) {
      out += '\\u' + ('0000' + code.toString(16)).slice(-4);
    } else {
      out += text.charAt(index);
    }
  }
  if (truncated) { out = out.slice(0, limit) + '...'; }
  return out;
}

/* ---------------------------------------------------------------------------
 * fetchUpstream — один GET с редиректами, таймаутом, лимитом и распаковкой.
 * cb вызывается ровно один раз. Ошибки:
 *   bad_url | bad_scheme | network | timeout | too_many_redirects |
 *   bad_redirect | too_large | decompress | bad_encoding
 * HTTP-статусы upstream (404/500/...) ошибкой не считаются.
 * ------------------------------------------------------------------------ */
function copyHeaders(headers) {
  var out = {};
  var keys = Object.keys(headers || {});
  var index;
  for (index = 0; index < keys.length; index++) { out[keys[index]] = headers[keys[index]]; }
  return out;
}

function fetchUpstream(targetUrl, options, callback) {
  if (typeof callback !== 'function') {
    throw new TypeError('fetchUpstream requires a callback');
  }
  var opts = options || {};
  var maxRedirects = typeof opts.maxRedirects === 'number' ? opts.maxRedirects : DEFAULT_MAX_REDIRECTS;
  var timeoutMs = typeof opts.timeoutMs === 'number' ? opts.timeoutMs : DEFAULT_TIMEOUT_MS;
  var maxBytes = typeof opts.maxBytes === 'number' ? opts.maxBytes : DEFAULT_MAX_BYTES;
  var done = false;
  var timer = null;
  var currentRequest = null;

  function finish(error, result) {
    if (done) { return; }
    done = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    if (error && currentRequest) {
      try {
        currentRequest.destroy();
      } catch (destroyError) {
        /* сокет уже закрыт */
      }
    }
    callback(error, result);
  }

  if (typeof targetUrl !== 'string' || targetUrl.length === 0) {
    finish(makeError('bad_url', 'target URL is empty'));
    return;
  }

  timer = setTimeout(function () {
    finish(makeError('timeout', 'upstream did not answer within ' + timeoutMs + ' ms'));
  }, timeoutMs);
  if (timer && typeof timer.unref === 'function') { timer.unref(); }

  function handleResponse(parsed, response, redirectsLeft) {
    var status = response.statusCode || 0;
    if (REDIRECT_STATUS[status] && response.headers.location) {
      /* Тело редиректа не читаем: гасим его и не даём ошибке сокета
       * всплыть без слушателя. */
      response.on('error', function () {});
      response.resume();
      if (redirectsLeft <= 0) {
        finish(makeError('too_many_redirects', 'more than ' + maxRedirects + ' redirects'));
        return;
      }
      var next;
      try {
        next = new URL(response.headers.location, parsed).href;
      } catch (error) {
        finish(makeError('bad_redirect', 'upstream returned an invalid Location header'));
        return;
      }
      attempt(next, redirectsLeft - 1, true);
      return;
    }

    var chunks = [];
    var total = 0;
    response.on('data', function (chunk) {
      total += chunk.length;
      if (total > maxBytes) {
        finish(makeError('too_large', 'upstream body exceeds ' + maxBytes + ' bytes'));
        response.destroy();
        return;
      }
      chunks.push(chunk);
    });
    response.on('end', function () {
      var raw = Buffer.concat(chunks);
      var headers = response.headers;
      var encoding = headers['content-encoding'];
      var sniffed = false;
      if (!encoding && shouldSniffGzip(parsed, headers) && isGzipBuffer(raw)) {
        encoding = 'gzip';
        sniffed = true;
      }
      var kind = encodingKind(encoding);
      /* br/zstd/неизвестный или составной Content-Encoding распаковать нечем;
       * отдать клиенту сжатые байты с вырезанным заголовком нельзя. */
      if (encoding && kind === '' && !isIdentityEncoding(encoding)) {
        finish(makeError('bad_encoding',
          'unsupported Content-Encoding: "' + String(encoding).slice(0, 64) + '"'));
        return;
      }
      var body;
      try {
        body = decompress(raw, encoding, maxBytes);
      } catch (error) {
        if (error && error.code === 'ERR_BUFFER_TOO_LARGE') {
          finish(makeError('too_large', 'decompressed body exceeds ' + maxBytes + ' bytes'));
        } else {
          finish(makeError('decompress', 'upstream body could not be decompressed'));
        }
        return;
      }
      var transformed = body !== raw;
      if (sniffed && transformed) {
        headers = copyHeaders(headers);
        headers['content-type'] = decompressedContentType(parsed.pathname, headers['content-type']);
      }
      finish(null, {
        status: status,
        headers: headers,
        body: body,
        transformed: transformed
      });
    });
    response.on('error', function (error) {
      finish(makeError('network', error.message));
    });
  }

  function attempt(urlText, redirectsLeft, isRedirect) {
    var parsed;
    try {
      parsed = new URL(urlText);
    } catch (error) {
      finish(makeError('bad_url', 'target is not a valid absolute URL'));
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      if (isRedirect) {
        finish(makeError('bad_redirect', 'redirect target is not http:// or https://'));
      } else {
        finish(makeError('bad_scheme', 'only http:// and https:// targets are allowed'));
      }
      return;
    }
    /* allowlist проверяется на КАЖДОМ переходе: иначе разрешённый хост
       может редиректом увести прокси на внутренний адрес (SSRF). */
    if (opts.allowHosts && opts.allowHosts.length &&
        !isAllowedHost(parsed.hostname, opts.allowHosts)) {
      finish(makeError('bad_redirect', 'redirect target host is not allowed'));
      return;
    }
    var transport = parsed.protocol === 'https:' ? https : http;
    var headers = {
      'accept-encoding': 'gzip, deflate',
      'user-agent': 'PotatoCompanion/' + VERSION
    };
    var request;
    try {
      request = transport.request(parsed, { method: 'GET', headers: headers, agent: false },
        function (response) {
          handleResponse(parsed, response, redirectsLeft);
        });
    } catch (error) {
      finish(makeError('network', error.message));
      return;
    }
    currentRequest = request;
    request.on('error', function (error) {
      finish(makeError('network', error.message));
    });
    request.end();
  }

  attempt(targetUrl, maxRedirects, false);
}

module.exports = {
  VERSION: VERSION,
  MAX_URL_LENGTH: MAX_URL_LENGTH,
  DEFAULT_MAX_BYTES: DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS: DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_REDIRECTS: DEFAULT_MAX_REDIRECTS,
  DEFAULT_CACHE_TTL_MS: DEFAULT_CACHE_TTL_MS,
  DEFAULT_CACHE_MAX_ENTRIES: DEFAULT_CACHE_MAX_ENTRIES,
  LOG_LABEL_MAX: LOG_LABEL_MAX,
  parseProxyUrl: parseProxyUrl,
  isAllowedHost: isAllowedHost,
  decompress: decompress,
  encodingKind: encodingKind,
  isIdentityEncoding: isIdentityEncoding,
  cacheKey: cacheKey,
  createCache: createCache,
  cacheGet: cacheGet,
  cacheSet: cacheSet,
  corsHeaders: corsHeaders,
  resolveCorsOrigin: resolveCorsOrigin,
  sanitizeUpstreamHeaders: sanitizeUpstreamHeaders,
  redactUrl: redactUrl,
  escapeLogText: escapeLogText,
  fetchUpstream: fetchUpstream
};
