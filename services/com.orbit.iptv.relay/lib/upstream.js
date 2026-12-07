/*
 * Orbit IPTV relay service -- upstream HTTP client.
 *
 * ES5 only: this file runs on the webOS TV 3.x service runtime (Node 0.12.2).
 * Do not use let/const/arrow functions/Promise/template literals.
 *
 * What it does:
 *   - GET/HEAD/POST through http/https with arbitrary caller headers;
 *   - follows up to maxRedirects 3xx responses;
 *   - enforces one overall deadline for connect + headers + body;
 *   - caps the body at maxBytes and reports truncation;
 *   - decodes gzip/deflate bodies when the server sends them anyway
 *     (requests are normally made with Accept-Encoding: identity);
 *   - base64-encodes the body for the Luna reply.
 *
 * Exports: open, fetch, probe, readBody, decodeBody, normalizeHeaders,
 * mergeHeaders, isTextual, clamp, bufferFrom.
 */
/* eslint-env node */
'use strict';

var http = require('http');
var https = require('https');
var url = require('url');
var zlib = require('zlib');

var DEFAULT_TIMEOUT_MS = 15000;
var DEFAULT_MAX_BYTES = 1024 * 1024;
var MAX_FETCH_BYTES = 8 * 1024 * 1024;
var DEFAULT_MAX_REDIRECTS = 5;
var TEXT_LIMIT = 512 * 1024;
var MIN_TIMEOUT_MS = 100;
var MAX_TIMEOUT_MS = 120000;

var TEXTUAL_RE = new RegExp(
  '^(text/|application/(json|xml|x-mpegurl|vnd\\.apple\\.mpegurl|' +
  'javascript|x-www-form-urlencoded))',
  'i'
);

/* Buffer.from appeared in Node 5.10; webOS 3.x has Node 0.12. */
function bufferFrom(data, encoding) {
  if (typeof Buffer.from === 'function') {
    return Buffer.from(data, encoding);
  }
  return new Buffer(data, encoding);
}

function normalizeHeaders(headers) {
  var out = {};
  var key;
  if (!headers || typeof headers !== 'object') {
    return out;
  }
  for (key in headers) {
    if (Object.prototype.hasOwnProperty.call(headers, key) &&
        typeof headers[key] === 'string' &&
        key.length > 0) {
      out[String(key).toLowerCase()] = headers[key];
    }
  }
  return out;
}

function mergeHeaders(base, extra) {
  var out = normalizeHeaders(base);
  var more = normalizeHeaders(extra);
  var key;
  for (key in more) {
    if (Object.prototype.hasOwnProperty.call(more, key) && more[key] !== '') {
      out[key] = more[key];
    }
  }
  return out;
}

function clamp(value, min, max) {
  var number = parseInt(value, 10);
  if (!isFinite(number)) {
    return min;
  }
  if (number < min) {
    return min;
  }
  if (number > max) {
    return max;
  }
  return number;
}

function isRedirect(status) {
  return status === 301 || status === 302 || status === 303 ||
    status === 307 || status === 308;
}

/* Stop reading and free the socket; works on Node 0.12 (no res.destroy). */
function dropResponse(res) {
  try {
    if (typeof res.destroy === 'function') {
      res.destroy();
    } else if (res.socket && typeof res.socket.destroy === 'function') {
      res.socket.destroy();
    } else {
      res.resume();
    }
  } catch (err) {
    /* the socket may already be gone */
  }
}

/*
 * One request, no redirect handling. Returns the ClientRequest synchronously
 * so the caller can abort it on timeout, even before a response arrives.
 * cb(err, res, resolvedTarget).
 */
function openOnce(target, options, cb) {
  var parsed;
  var mod;
  var headers;
  var body;
  var called = false;
  var req;

  function finish(err, res) {
    if (called) {
      return;
    }
    called = true;
    cb(err, res, target);
  }

  try {
    parsed = url.parse(target);
  } catch (err) {
    finish(err);
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    finish(new Error('unsupported protocol: ' + (parsed.protocol || 'none')));
    return null;
  }
  if (!parsed.hostname) {
    finish(new Error('missing host in URL'));
    return null;
  }

  headers = normalizeHeaders(options.headers);
  body = options.body;
  if (typeof body === 'string') {
    headers['content-length'] = String(bufferFrom(body, 'utf8').length);
  } else {
    body = null;
    delete headers['content-length'];
  }

  mod = parsed.protocol === 'https:' ? https : http;

  try {
    req = mod.request({
      protocol: parsed.protocol,
      hostname: parsed.hostname,
      port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
      path: parsed.path || '/',
      method: options.method || 'GET',
      headers: headers
    }, function (res) {
      finish(null, res);
    });
  } catch (err) {
    finish(err);
    return null;
  }

  req.on('error', function (err) {
    finish(err);
  });

  try {
    req.end(body);
  } catch (err) {
    finish(err);
  }

  return req;
}

/*
 * Request with redirects and one deadline covering everything.
 * cb(err, res, finalUrl). The caller owns res and must consume/drop it.
 */
function open(target, options, cb) {
  var opts = options || {};
  var timeoutMs = clamp(
    opts.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : opts.timeoutMs,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS
  );
  var maxRedirects = clamp(
    opts.maxRedirects === undefined ? DEFAULT_MAX_REDIRECTS : opts.maxRedirects,
    0,
    10
  );
  var headers = normalizeHeaders(opts.headers);
  var method = opts.method || 'GET';
  var body = typeof opts.body === 'string' ? opts.body : null;
  var settled = false;
  var currentReq = null;
  var timer = null;

  function cleanup() {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  }

  function fail(err) {
    if (settled) {
      return;
    }
    settled = true;
    cleanup();
    if (currentReq) {
      try {
        currentReq.abort();
      } catch (abortErr) {
        /* already finished */
      }
    }
    cb(err);
  }

  function succeed(res, finalUrl) {
    if (settled) {
      dropResponse(res);
      return;
    }
    settled = true;
    cleanup();
    res.orbitFinalUrl = finalUrl;
    cb(null, res, finalUrl);
  }

  function attempt(current, redirects, attemptMethod, attemptBody) {
    var req = openOnce(current, {
      method: attemptMethod,
      headers: headers,
      body: attemptBody
    }, function (err, res, resolvedUrl) {
      var status;
      var nextMethod;
      var nextBody;
      var next;

      if (err) {
        fail(err);
        return;
      }
      status = res.statusCode;
      if (isRedirect(status) && res.headers.location &&
          redirects < maxRedirects) {
        next = url.resolve(resolvedUrl || current, res.headers.location);
        nextMethod = attemptMethod;
        nextBody = attemptBody;
        if (status === 303 ||
            ((status === 301 || status === 302) && attemptMethod === 'POST')) {
          nextMethod = 'GET';
          nextBody = null;
        }
        dropResponse(res);
        attempt(next, redirects + 1, nextMethod, nextBody);
        return;
      }
      succeed(res, resolvedUrl || current);
    });
    if (req && !settled) {
      currentReq = req;
    }
  }

  timer = setTimeout(function () {
    fail(new Error('request timed out after ' + timeoutMs + ' ms'));
  }, timeoutMs);

  attempt(target, 0, method, body);
}

/*
 * Read the response body, capped at maxBytes. Calls back with
 * (err, chunks, wireBytes, truncated). Safe on error/abort races.
 */
function readBody(res, maxBytes, cb) {
  var chunks = [];
  var total = 0;
  var truncated = false;
  var settled = false;
  var limit = clamp(
    maxBytes === undefined ? DEFAULT_MAX_BYTES : maxBytes,
    0,
    MAX_FETCH_BYTES
  );

  function finish(err) {
    if (settled) {
      return;
    }
    settled = true;
    cb(err || null, chunks, total, truncated);
  }

  res.on('data', function (chunk) {
    var remain;
    if (settled) {
      return;
    }
    remain = limit - total;
    if (remain <= 0) {
      truncated = true;
      dropResponse(res);
      finish(null);
      return;
    }
    if (chunk.length > remain) {
      chunks.push(chunk.slice(0, remain));
      total = limit;
      truncated = true;
      dropResponse(res);
      finish(null);
      return;
    }
    chunks.push(chunk);
    total += chunk.length;
  });
  res.on('end', function () {
    finish(null);
  });
  res.on('error', function (err) {
    finish(err);
  });
  res.on('aborted', function () {
    finish(null);
  });
}

/* gzip/deflate -> raw. Unknown encodings (e.g. br on old Node) stay raw. */
function decodeBody(raw, encoding, cb) {
  var value = String(encoding || '').toLowerCase();
  if (!raw.length || value === '' || value === 'identity') {
    cb(null, raw);
    return;
  }
  if (value.indexOf('gzip') < 0 && value.indexOf('deflate') < 0) {
    cb(null, raw);
    return;
  }
  zlib.unzip(raw, function (err, decoded) {
    if (err || !decoded) {
      cb(err || new Error('empty decode result'));
      return;
    }
    cb(null, decoded);
  });
}

function isTextual(contentType) {
  return TEXTUAL_RE.test(String(contentType || ''));
}

/*
 * Full fetch into memory.
 * cb(err, {status, statusText, headers, finalUrl, wireBytes, bytes,
 *          truncated, body(base64), text?}).
 */
function fetch(opts, cb) {
  var options = opts || {};
  var target = String(options.url || '');
  var method = String(options.method || 'GET').toUpperCase();
  var timeoutMs;
  var maxBytes;

  if (!target) {
    cb(new Error('url is required'));
    return;
  }
  timeoutMs = clamp(
    options.timeoutMs === undefined ? DEFAULT_TIMEOUT_MS : options.timeoutMs,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS
  );
  maxBytes = clamp(
    options.maxBytes === undefined ? DEFAULT_MAX_BYTES : options.maxBytes,
    0,
    MAX_FETCH_BYTES
  );

  open(target, {
    method: method,
    headers: normalizeHeaders(options.headers),
    body: options.body,
    timeoutMs: timeoutMs,
    maxRedirects: options.maxRedirects
  }, function (err, res, finalUrl) {
    var status;
    var responseHeaders;
    if (err) {
      cb(err);
      return;
    }
    status = res.statusCode;
    responseHeaders = res.headers || {};

    readBody(res, maxBytes, function (readErr, chunks, wireBytes, truncated) {
      var raw;
      if (readErr) {
        cb(readErr);
        return;
      }
      raw = chunks.length ? Buffer.concat(chunks) : bufferFrom('', 'utf8');
      decodeBody(raw, responseHeaders['content-encoding'], function (decodeErr, body) {
        var result = {
          status: status,
          statusText: res.statusMessage || '',
          headers: responseHeaders,
          finalUrl: finalUrl || target,
          wireBytes: wireBytes,
          bytes: body.length,
          truncated: truncated,
          body: body.toString('base64')
        };
        if (decodeErr) {
          result.decodeError = String(decodeErr.message || decodeErr);
          result.bytes = raw.length;
          result.body = raw.toString('base64');
        } else if (options.wantText || isTextual(responseHeaders['content-type'])) {
          if (body.length <= TEXT_LIMIT) {
            result.text = body.toString('utf8');
          }
        }
        cb(null, result);
      });
    });
  });
}

/*
 * Reachability probe. HEAD first; on any 4xx/5xx or network error, retry
 * with GET + Range: bytes=0-1023. Only headers are read.
 * cb(null, {ok, reachable, status, statusText, contentType, contentLength,
 *           finalUrl, method, attempts:[...]}) or cb(err) for bad input.
 */
function probe(opts, cb) {
  var options = opts || {};
  var target = String(options.url || '');
  var timeoutMs;
  var headers;
  var attempts = [];

  if (!target) {
    cb(new Error('url is required'));
    return;
  }
  timeoutMs = clamp(
    options.timeoutMs === undefined ? 30000 : options.timeoutMs,
    MIN_TIMEOUT_MS,
    MAX_TIMEOUT_MS
  );
  headers = normalizeHeaders(options.headers);

  function resultFrom(method, res, finalUrl) {
    var status = res.statusCode;
    var result = {
      ok: status >= 200 && status < 400,
      reachable: status > 0,
      status: status,
      statusText: res.statusMessage || '',
      contentType: res.headers['content-type'] || '',
      contentLength: res.headers['content-length'] || '',
      finalUrl: finalUrl || target,
      method: method,
      attempts: attempts
    };
    dropResponse(res);
    cb(null, result);
  }

  function tryGet() {
    open(target, {
      method: 'GET',
      headers: mergeHeaders(headers, { range: 'bytes=0-1023' }),
      timeoutMs: timeoutMs
    }, function (err, res, finalUrl) {
      if (err) {
        attempts.push({ method: 'GET', error: String(err.message || err) });
        cb(null, {
          ok: false,
          reachable: false,
          status: 0,
          statusText: '',
          contentType: '',
          contentLength: '',
          finalUrl: target,
          method: 'GET',
          attempts: attempts
        });
        return;
      }
      attempts.push({ method: 'GET', status: res.statusCode });
      resultFrom('GET', res, finalUrl);
    });
  }

  open(target, {
    method: 'HEAD',
    headers: headers,
    timeoutMs: timeoutMs
  }, function (err, res, finalUrl) {
    if (err) {
      attempts.push({ method: 'HEAD', error: String(err.message || err) });
      tryGet();
      return;
    }
    attempts.push({ method: 'HEAD', status: res.statusCode });
    if (res.statusCode >= 200 && res.statusCode < 400) {
      resultFrom('HEAD', res, finalUrl);
      return;
    }
    dropResponse(res);
    tryGet();
  });
}

module.exports = {
  open: open,
  fetch: fetch,
  probe: probe,
  readBody: readBody,
  decodeBody: decodeBody,
  normalizeHeaders: normalizeHeaders,
  mergeHeaders: mergeHeaders,
  isTextual: isTextual,
  clamp: clamp,
  bufferFrom: bufferFrom
};
