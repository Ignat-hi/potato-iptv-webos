#!/usr/bin/env node
/**
 * tools/check_streams.js — живая проверка всех потоков из js/channels.js.
 *
 * Зачем: нативный загрузчик HLS на webOS 3.0 может отказаться от манифеста,
 * и тогда телевизор показывает «СИГНАЛ ПОТЕРЯН» с MEDIA_ERR_SRC_NOT_SUPPORTED
 * (rs=0, ns=3 — то есть не загрузился сам плейлист). Проверяем по сети то,
 * чего не видно в коде:
 *   - отдаётся ли манифест с Content-Encoding: gzip (нативный загрузчик его
 *     не распаковывает — такой адрес для TV негоден) — в том числе внутри
 *     master-цепочки;
 *   - есть ли #EXTM3U, это master или media, есть ли TARGETDURATION,
 *     сегменты и варианты, сколько их;
 *   - живы ли варианты master-плейлиста (404, HTML, gzip — приговор);
 *   - совместим ли плейлист с HLS v3 в webOS 3.0: #EXT-X-VERSION > 3,
 *     #EXT-X-MEDIA любого TYPE, #EXT-X-MAP/.m4s, #EXT-X-I-FRAME-STREAM-INF
 *     и #EXT-X-INDEPENDENT-SEGMENTS движок не тянет; master-плейлист
 *     ненадёжен сам по себе (в эмуляторе ошибка 3/4) — по умолчанию это
 *     приговор, с --allow-master — предупреждение;
 *   - есть ли Access-Control-Allow-Origin (у рабочих демо-потоков он есть,
 *     у CDN НТВ его нет — это подозреваемый №1).
 *
 * Конфигурация читается честной оценкой: js/channels.js выполняется в vm с
 * подставным window, результат берётся из window.ORBIT_CHANNELS. Текстовый
 * разбор исходника не используется: он тянул в проверку адреса из
 * комментариев и хвостовых настроек (ORBIT_XTREAM, ORBIT_EPG_URL и т.п.).
 *
 * Запуск:
 *   node tools/check_streams.js [опции]
 *
 * Опции:
 *   --channels=PATH    файл конфигурации (по умолчанию <repo>/js/channels.js)
 *   --retries=N        повторы при сетевой ошибке, 5xx и 429 (0..10, по умолчанию 0)
 *   --timeout=MS       жёсткий предел одного запроса, мс (1000..120000, по умолчанию 20000)
 *   --max-variants=N   сколько вариантов master проверять (1..32, по умолчанию 8)
 *   --first-variant    проверять только первый вариант master
 *   --allow-master     master допустим: предупреждение вместо приговора
 *   --allow-private    разрешить приватные адреса в цепочках (redirect/вариант)
 *   --help
 *
 * Код выхода:
 *   0 — все проверенные адреса пригодны (цепочки вариантов тоже);
 *   1 — найден хотя бы один непригодный адрес;
 *   2 — сбой самой проверки: конфигурация не загрузилась, неверные аргументы,
 *       внутреннее исключение.
 */

'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const http = require('http');
const https = require('https');
const zlib = require('zlib');

const ROOT = path.join(__dirname, '..');
const DEFAULT_CHANNELS = path.join(ROOT, 'js', 'channels.js');
const UA = 'Mozilla/5.0 (Web0S; Linux/SmartTV)';
const DEFAULT_TIMEOUT = 20000;
const MAX_BYTES = 4 * 1024 * 1024;       /* тело манифеста */
const MAX_INFLATED = 8 * 1024 * 1024;    /* распакованный gzip */
const MAX_REDIRECTS = 4;                 /* 301/302/303/307/308 подряд */
const MAX_CHAIN_DEPTH = 3;               /* master -> master -> master, дальше стоп */
const DEFAULT_MAX_VARIANTS = 8;
const REDIRECT_STATUS = { 301: true, 302: true, 303: true, 307: true, 308: true };
const MASTER_REASON = 'master: на webOS 3.0 ненадёжен (в эмуляторе ошибка 3/4); используйте media-плейлист';

/* ---------------------------------------------------------------------------
 * Аргументы командной строки
 * ------------------------------------------------------------------------ */

function intArg(value, flag, min, max) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new Error(`${flag}: нужно целое число ${min}..${max}, получено «${value}»`);
  }
  return number;
}

function parseArgs(argv) {
  const opts = {
    channelsPath: DEFAULT_CHANNELS,
    retries: 0,
    timeout: DEFAULT_TIMEOUT,
    maxVariants: DEFAULT_MAX_VARIANTS,
    firstVariant: false,
    allowMaster: false,
    allowPrivate: false,
    help: false,
  };
  /* readValue is intentionally per-iteration: it closes over this
     iteration's `value` and advances the shared `i` lazily. */
  /* jshint -W083 */
  for (let i = 0; i < argv.length; i += 1) {
    let arg = argv[i];
    let value = null;
    const eq = arg.indexOf('=');
    if (eq > 0) {
      value = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const readValue = () => (value !== null ? value : argv[++i]);
    switch (arg) {
      case '--channels':
        opts.channelsPath = readValue();
        if (!opts.channelsPath) { throw new Error('--channels: нужен путь к файлу'); }
        break;
      case '--retries':
        opts.retries = intArg(readValue(), '--retries', 0, 10);
        break;
      case '--timeout':
        opts.timeout = intArg(readValue(), '--timeout', 1000, 120000);
        break;
      case '--max-variants':
        opts.maxVariants = intArg(readValue(), '--max-variants', 1, 32);
        break;
      case '--first-variant':
        opts.firstVariant = true;
        break;
      case '--allow-master':
        opts.allowMaster = true;
        break;
      case '--allow-private':
        opts.allowPrivate = true;
        break;
      case '--help':
      case '-h':
        opts.help = true;
        break;
      default:
        throw new Error(`неизвестный аргумент: ${argv[i]}`);
    }
  }
  return opts;
}

function printHelp() {
  console.log([
    'node tools/check_streams.js [опции]',
    '',
    '  --channels=PATH    файл конфигурации (по умолчанию js/channels.js)',
    '  --retries=N        повторы при сетевой ошибке, 5xx и 429 (0..10, по умолчанию 0)',
    '  --timeout=MS       жёсткий предел одного запроса, мс (по умолчанию 20000)',
    '  --max-variants=N   сколько вариантов master проверять (по умолчанию 8)',
    '  --first-variant    проверять только первый вариант master',
    '  --allow-master     master допустим: предупреждение вместо приговора',
    '  --allow-private    разрешить приватные адреса в цепочках',
    '  --help',
    '',
    'Код выхода: 0 — всё пригодно, 1 — есть непригодные адреса,',
    '            2 — сбой самой проверки (конфигурация/аргументы/исключение).',
  ].join('\n'));
}

/* ---------------------------------------------------------------------------
 * Конфигурация: выполняем js/channels.js в vm и читаем window.ORBIT_CHANNELS
 * ------------------------------------------------------------------------ */

function readChannels(filePath) {
  const source = fs.readFileSync(filePath, 'utf8');
  const sandbox = { window: /** @type {any} */ ({}) };
  /* timeout страхует от случайного вечного цикла в конфигурации */
  vm.runInNewContext(source, sandbox, { filename: filePath, timeout: 5000 });
  const list = sandbox.window && sandbox.window.ORBIT_CHANNELS;
  if (!Array.isArray(list)) {
    throw new Error('в файле нет window.ORBIT_CHANNELS (массив)');
  }
  return list.filter((channel) => channel && typeof channel === 'object');
}

/* Явно перечисляем только боевые поля записи: streams, alt и mp4.
   Хвостовые настройки (ORBIT_XTREAM, ORBIT_EPG_URL, ...) в проверку не
   попадают, потому что читаем не текст, а готовый массив. */
function channelTargets(channel) {
  const targets = [];
  if (channel.streams && typeof channel.streams === 'object') {
    const qualities = Object.keys(channel.streams);
    for (let i = 0; i < qualities.length; i += 1) {
      const url = channel.streams[qualities[i]];
      if (typeof url === 'string' && url) {
        targets.push({ url, note: qualities[i] });
      }
    }
  }
  if (Array.isArray(channel.alt)) {
    for (let i = 0; i < channel.alt.length; i += 1) {
      if (typeof channel.alt[i] === 'string' && channel.alt[i]) {
        targets.push({ url: channel.alt[i], note: `резерв ${i + 1}` });
      }
    }
  }
  if (typeof channel.mp4 === 'string' && channel.mp4) {
    targets.push({ url: channel.mp4, note: 'mp4', mp4: true });
  }
  return targets;
}

/* ---------------------------------------------------------------------------
 * HTTP-запрос: редиректы, жёсткий дедлайн, обрыв тела, потолок размера
 * ------------------------------------------------------------------------ */

function isPrivateHost(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) { return true; }
  if (host === 'localhost' || host === '::1' || host === '::') { return true; }
  if (host.indexOf(':') >= 0) {
    /* IPv6: unique local fc00::/7 и link-local fe80::/10 */
    return /^(fc|fd|fe8|fe9|fea|feb)/.test(host);
  }
  if (/\.local$/.test(host)) { return true; }
  const parts = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!parts) { return false; }
  const a = Number(parts[1]);
  const b = Number(parts[2]);
  return a === 0 || a === 10 || a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224;
}

/* Политика для цепочки: стартовый адрес из конфигурации доверенный, а
   redirect/вариант с приватным хостом разрешаем только внутри того же
   приватного хоста, что и стартовый (LAN-Xtream), либо с --allow-private. */
function privatePolicy(parsed, seedUrlText, opts) {
  if (opts.allowPrivate) { return null; }
  if (!isPrivateHost(parsed.hostname)) { return null; }
  let seedHost = '';
  try { seedHost = new URL(seedUrlText).hostname; } catch (err) { seedHost = ''; }
  if (seedHost && isPrivateHost(seedHost) && seedHost === parsed.hostname) { return null; }
  return `приватный адрес ${parsed.hostname} в цепочке (разрешает --allow-private)`;
}

function buildResponse(res, chunks) {
  let body = Buffer.concat(chunks);
  const encoding = String(res.headers['content-encoding'] || '').toLowerCase();
  const rawGzip = body.length > 1 && body[0] === 0x1f && body[1] === 0x8b;
  const gzip = encoding.indexOf('gzip') >= 0 || rawGzip;
  let gunzipFailed = false;
  if (gzip) {
    try {
      body = zlib.gunzipSync(body, { maxOutputLength: MAX_INFLATED });
    } catch (err) {
      gunzipFailed = true;
      body = Buffer.alloc(0);
    }
  }
  let text = body.toString('utf8');
  const bom = text.length > 0 && text.charCodeAt(0) === 0xfeff;
  if (bom) { text = text.slice(1); }
  return {
    status: res.statusCode || 0,
    headers: res.headers,
    text,
    gzip,
    gunzipFailed,
    bom,
    finalUrl: '',
    redirects: [],
  };
}

function requestOnce(url, opts) {
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    let req = null;

    function finish(value) {
      if (settled) { return; }
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(value);
    }

    let parsed;
    try {
      parsed = new URL(url);
    } catch (err) {
      finish({ error: `невалидный URL: ${err.message}`, retryable: false });
      return;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      finish({ error: `протокол ${parsed.protocol} не http(s)`, retryable: false });
      return;
    }
    const transport = parsed.protocol === 'https:' ? https : http;

    /* Жёсткий дедлайн на весь запрос: socket timeout ловит только простой
       сокета, а зависшее TLS-рукопожатие/DNS не ловит. */
    timer = setTimeout(() => {
      finish({ error: `жёсткий таймаут ${opts.timeout} мс` });
      try { req.destroy(); } catch (ignore) { /* уже закрыт */ }
    }, opts.timeout);

    function handleResponse(res) {
      const status = res.statusCode || 0;
      if (REDIRECT_STATUS[status]) {
        /* тело редиректа не нужно; глушим ошибки дренажа */
        res.on('error', () => {});
        res.resume();
        if (!res.headers.location) {
          finish({ error: `HTTP ${status} без Location` });
          return;
        }
        finish({ redirect: { status, location: String(res.headers.location) } });
        return;
      }

      const chunks = [];
      let size = 0;
      res.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          finish({ error: `тело больше ${MAX_BYTES} байт`, retryable: false });
          res.destroy();
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => {
        if (!res.complete) { finish({ error: 'ответ оборван (res.complete=false)' }); return; }
        finish({ response: buildResponse(res, chunks) });
      });
      /* Обрыв посреди тела: 'end' не придёт, 'error' может не прийти.
         Раньше промис не резолвился вообще, и чекер молча выходил с 0. */
      res.on('aborted', () => { finish({ error: 'соединение оборвано (aborted)' }); });
      res.on('error', (err) => { finish({ error: `ответ: ${err.name}: ${err.message}` }); });
      res.on('close', () => {
        if (!settled && !res.complete) { finish({ error: 'соединение закрыто до конца тела' }); }
      });
    }

    try {
      req = transport.get(parsed, {
        agent: false,
        headers: { 'User-Agent': UA, 'Accept-Encoding': 'identity', Connection: 'close' },
        timeout: opts.timeout,
      }, (res) => {
        try { handleResponse(res); } catch (err) { finish({ error: `обработка ответа: ${err.message}` }); }
      });
    } catch (err) {
      finish({ error: `запрос не создан: ${err.name}: ${err.message}` });
      return;
    }
    req.on('error', (err) => { finish({ error: `${err.name}: ${err.message}` }); });
    req.on('timeout', () => {
      finish({ error: 'таймаут сокета' });
      try { req.destroy(); } catch (ignore) { /* уже закрыт */ }
    });
  });
}

/* Один URL с переходами по 301/302/303/307/308. Схема и приватность
   перепроверяются на каждом переходе; итоговый URL возвращается наружу. */
async function fetchFollow(rawUrl, opts, seedUrlText, checkFirst) {
  let current = rawUrl;
  const redirects = [];
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    let parsed;
    try {
      parsed = new URL(current, seedUrlText);
    } catch (err) {
      return { error: `невалидный URL «${current}»: ${err.message}`, redirects, retryable: false };
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { error: `протокол ${parsed.protocol} не http(s)`, redirects, retryable: false };
    }
    if (hop > 0 || checkFirst) {
      const denied = privatePolicy(parsed, seedUrlText, opts);
      if (denied) { return { error: denied, redirects, retryable: false }; }
    }
    const result = await requestOnce(parsed.href, opts);
    if (result.error) {
      return { error: result.error, redirects, retryable: result.retryable !== false };
    }
    if (result.redirect) {
      let next;
      try {
        next = new URL(result.redirect.location, parsed).href;
      } catch (err) {
        return { error: `битый Location «${result.redirect.location}»`, redirects, retryable: false };
      }
      redirects.push({ status: result.redirect.status, from: parsed.href, to: next });
      current = next;
      continue;
    }
    const response = result.response;
    response.finalUrl = parsed.href;
    response.redirects = redirects;
    return response;
  }
  return { error: `больше ${MAX_REDIRECTS} редиректов подряд`, redirects, retryable: false };
}

async function fetchWithRetries(rawUrl, opts, seedUrlText, checkFirst) {
  const tries = opts.retries + 1;
  let result = null;
  for (let attempt = 1; attempt <= tries; attempt += 1) {
    result = await fetchFollow(rawUrl, opts, seedUrlText, checkFirst);
    const transient = result.retryable !== false &&
      (Boolean(result.error) || result.status === 429 ||
        (result.status >= 500 && result.status <= 599));
    if (!transient || attempt === tries) {
      result.attempts = attempt;
      return result;
    }
  }
  result.attempts = tries;
  return result;
}

/* ---------------------------------------------------------------------------
 * Разбор плейлиста
 * ------------------------------------------------------------------------ */

function parsePlaylist(text) {
  const lines = text.split(/\r?\n/);
  const uris = [];
  const mediaTypes = [];
  let master = false;
  let streamInfCount = 0;
  let version = 0;
  let targetDuration = 0;
  let extinfCount = 0;
  let totalDuration = 0;
  let hasMap = false;
  let hasIframe = false;
  let hasIndependent = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) { continue; }
    if (line.charAt(0) === '#') {
      if (line.indexOf('#EXT-X-I-FRAME-STREAM-INF') === 0) {
        hasIframe = true;
      } else if (line.indexOf('#EXT-X-STREAM-INF') === 0) {
        master = true;
        streamInfCount += 1;
      } else if (line.indexOf('#EXT-X-MEDIA:') === 0 || line === '#EXT-X-MEDIA') {
        const type = /TYPE=([A-Za-z0-9-]+)/.exec(line);
        mediaTypes.push(type ? type[1].toUpperCase() : 'UNKNOWN');
      } else if (line.indexOf('#EXT-X-VERSION:') === 0) {
        const value = parseInt(line.slice(line.indexOf(':') + 1), 10);
        if (isFinite(value) && value > version) { version = value; }
      } else if (line.indexOf('#EXT-X-MAP:') === 0) {
        hasMap = true;
      } else if (line.indexOf('#EXT-X-INDEPENDENT-SEGMENTS') === 0) {
        hasIndependent = true;
      } else if (line.indexOf('#EXT-X-TARGETDURATION') === 0) {
        const value = parseInt(line.slice(line.indexOf(':') + 1), 10);
        if (isFinite(value) && value > 0) { targetDuration = value; }
      } else if (line.indexOf('#EXTINF') === 0) {
        extinfCount += 1;
        const duration = parseFloat(line.slice(line.indexOf(':') + 1).split(',')[0]);
        if (isFinite(duration) && duration > 0) { totalDuration += duration; }
      }
      continue;
    }
    uris.push(line);
  }
  const m4sCount = uris.filter((uri) => /\.m4s([?#]|$)/i.test(uri)).length;
  return {
    master, streamInfCount, version, targetDuration, extinfCount, totalDuration,
    hasMap, hasIframe, hasIndependent, mediaTypes, m4sCount, uris,
  };
}

/* Правила совместимости webOS 3.0 (HLS v3, QtWebEngine 5.2.1): всё, что
   перечислено, движок либо не понимает, либо понимает неверно. */
function webosProblems(playlist) {
  const problems = [];
  if (playlist.version > 3) {
    problems.push(`#EXT-X-VERSION:${playlist.version} — webOS 3.0 понимает только HLS v3 (RFC 8216 §7)`);
  }
  if (playlist.mediaTypes.length) {
    const types = [];
    for (let i = 0; i < playlist.mediaTypes.length; i += 1) {
      if (types.indexOf(playlist.mediaTypes[i]) < 0) { types.push(playlist.mediaTypes[i]); }
    }
    problems.push(`#EXT-X-MEDIA (${types.join('/')}) — alternate-дорожки webOS 3.0 не поддерживает (до 3.5)`);
  }
  if (playlist.hasMap) {
    problems.push('#EXT-X-MAP — fMP4-инициализация, webOS 3.0 не поддерживает');
  }
  if (playlist.m4sCount) {
    problems.push(`сегменты .m4s (${playlist.m4sCount}) — fMP4, webOS 3.0 не поддерживает`);
  }
  if (playlist.hasIframe) {
    problems.push('#EXT-X-I-FRAME-STREAM-INF — I-frame-плейлисты webOS 3.0 не поддерживает');
  }
  if (playlist.hasIndependent) {
    problems.push('#EXT-X-INDEPENDENT-SEGMENTS — webOS 3.0 не поддерживает');
  }
  return problems;
}

function windowLabel(seconds) {
  return seconds > 0 ? `${Math.round(seconds)} с` : 'н/д';
}

function corsLabel(headers) {
  const value = headers && headers['access-control-allow-origin'];
  return value ? String(value) : 'НЕТ';
}

/* ---------------------------------------------------------------------------
 * Оценка одного адреса (с рекурсией по master-цепочке)
 * ------------------------------------------------------------------------ */

const evalCache = new Map();

async function evaluate(rawUrl, seedUrlText, depth, opts) {
  const key = `${seedUrlText}|${depth}|${rawUrl}`;
  if (evalCache.has(key)) { return evalCache.get(key); }
  const promise = evaluateUncached(rawUrl, seedUrlText, depth, opts);
  evalCache.set(key, promise);
  return promise;
}

async function evaluateUncached(rawUrl, seedUrlText, depth, opts) {
  const out = {
    url: rawUrl,
    finalUrl: rawUrl,
    status: 0,
    ok: false,
    kind: 'unknown',
    details: [],
    warnings: [],
    brief: '',
    variants: [],
    gzip: false,
    bom: false,
    redirects: [],
    attempts: 1,
  };

  const res = await fetchWithRetries(rawUrl, opts, seedUrlText, depth > 0);
  out.attempts = res.attempts || 1;
  out.redirects = res.redirects || [];
  if (res.error) {
    out.details.push(res.error);
    out.brief = res.error;
    return out;
  }
  out.status = res.status;
  out.finalUrl = res.finalUrl || rawUrl;
  out.gzip = Boolean(res.gzip);
  out.bom = Boolean(res.bom);
  if (res.status !== 200) {
    out.details.push(`HTTP ${res.status}`);
    out.brief = `HTTP ${res.status}`;
    return out;
  }
  if (res.gunzipFailed) {
    out.details.push('gzip-тело не распаковалось');
    out.brief = 'gzip не распаковался';
    return out;
  }

  const text = res.text || '';
  if (!text) {
    out.details.push('пустой ответ');
    out.brief = 'пустой ответ';
    return out;
  }
  /* gzip — приговор независимо от содержимого: нативный загрузчик TV его
     не распаковывает и до плейлиста не добирается. */
  if (res.gzip) {
    out.details.push('Content-Encoding: gzip — нативный загрузчик TV не распакует');
    out.brief = 'gzip';
    return out;
  }
  if (res.bom) {
    out.details.push('BOM в начале файла (RFC 8216 §4.1: MUST NOT)');
    out.brief = 'BOM';
    return out;
  }
  if (text.indexOf('#EXTM3U') !== 0) {
    const type = String((res.headers && res.headers['content-type']) || '-');
    out.details.push(`не HLS: нет #EXTM3U в начале (content-type ${type})`);
    out.brief = 'не HLS';
    return out;
  }

  const playlist = parsePlaylist(text);
  const cors = corsLabel(res.headers);

  if (!playlist.master) {
    out.kind = 'media';
    const problems = [];
    if (!playlist.targetDuration) {
      problems.push('нет #EXT-X-TARGETDURATION (RFC 8216 §4.3.3.1)');
    }
    if (!playlist.extinfCount) { problems.push('нет #EXTINF'); }
    if (!playlist.uris.length) { problems.push('0 сегментов'); }
    if (problems.length) {
      out.details.push(`media: ${problems.join('; ')}`);
      out.details.push(`CORS ${cors}`);
      out.brief = `media: ${problems.join('; ')}`;
      return out;
    }
    const compat = webosProblems(playlist);
    if (compat.length) {
      out.details.push(`несовместимо с webOS 3.0: ${compat.join('; ')}`);
      out.details.push(`CORS ${cors}`);
      out.brief = `webOS 3.0: ${compat.join('; ')}`;
      return out;
    }
    out.ok = true;
    out.details.push(`media, сегментов ${playlist.uris.length}, окно ${windowLabel(playlist.totalDuration)}`);
    out.details.push(`CORS ${cors}`);
    out.brief = `media, сегментов ${playlist.uris.length}, окно ${windowLabel(playlist.totalDuration)}`;
    return out;
  }

  /* master */
  out.kind = 'master';
  const compat = webosProblems(playlist);
  let masterUnfit = false;
  out.details.push(`master, вариантов ${playlist.uris.length}`);
  out.details.push(`CORS ${cors}`);
  if (opts.allowMaster) {
    /* Правило master-плейлиста послаблено явным флагом: движок на нём
       падает (эмулятор: ошибка 3/4), но проверяем дальше и предупреждаем. */
    out.warnings.push(MASTER_REASON);
  } else {
    out.details.push(MASTER_REASON);
    masterUnfit = true;
  }
  /* Теговые правила жёсткие даже с --allow-master: такой master ломается
     не на выборе варианта, а сразу на разборе манифеста. */
  if (compat.length) {
    out.details.push(`несовместимо с webOS 3.0: ${compat.join('; ')}`);
    masterUnfit = true;
  }
  if (!playlist.uris.length) {
    out.details.push('в master нет ни одного варианта URI (RFC 8216 §4.3.4.2)');
    out.brief = 'master без вариантов';
    return out;
  }
  if (playlist.streamInfCount > playlist.uris.length) {
    out.details.push(`у ${playlist.streamInfCount - playlist.uris.length} тегов #EXT-X-STREAM-INF нет URI (RFC 8216 §4.3.4.2)`);
    out.brief = 'master: тег без URI';
    return out;
  }
  if (depth >= MAX_CHAIN_DEPTH) {
    out.ok = !masterUnfit;
    out.details.push(`вложенный master на глубине ${depth}: варианты не раскрывались`);
    out.brief = `master, вариантов ${playlist.uris.length} (глубина)` +
      (masterUnfit ? ', непригоден для webOS 3.0' : '');
    return out;
  }

  const chosen = opts.firstVariant
    ? playlist.uris.slice(0, 1)
    : playlist.uris.slice(0, opts.maxVariants);
  if (chosen.length < playlist.uris.length) {
    out.details.push(`проверено вариантов: ${chosen.length} из ${playlist.uris.length}`);
  }

  let failed = 0;
  for (let index = 0; index < chosen.length; index += 1) {
    const uriText = chosen[index];
    let childUrl;
    try {
      childUrl = new URL(uriText, out.finalUrl).href;
    } catch (err) {
      out.variants.push({ uri: uriText, ok: false, brief: 'невалидный URL варианта', gzip: false, warnings: 0 });
      failed += 1;
      continue;
    }
    const child = await evaluate(childUrl, seedUrlText, depth + 1, opts);
    const redirectNote = child.redirects.length ? `, редиректов ${child.redirects.length}` : '';
    out.variants.push({
      uri: uriText,
      ok: child.ok,
      brief: child.brief + redirectNote,
      gzip: child.gzip,
      status: child.status,
      warnings: child.warnings.length,
    });
    if (!child.ok) { failed += 1; }
  }
  out.ok = !masterUnfit && failed === 0;
  out.brief = `master, вариантов ${playlist.uris.length}` +
    (masterUnfit ? ', непригоден для webOS 3.0' : '') +
    (failed ? `, непригодных ${failed} из ${chosen.length}` : '');
  if (failed) {
    out.details.push(`непригодных вариантов: ${failed} из ${chosen.length}`);
  }
  return out;
}

/* ---------------------------------------------------------------------------
 * Вывод
 * ------------------------------------------------------------------------ */

function isPlaceholder(url) {
  /* Единственный шаблон, который реально встречается, — '...' из
     закомментированного примера FX. Хвостовая точка FQDN — валидный адрес. */
  return url.indexOf('...') >= 0;
}

function printVerdict(verdict) {
  console.log(`  ${verdict.ok ? 'OK  ' : 'ПЛОХ'} ${verdict.url}`);
  for (let i = 0; i < verdict.details.length; i += 1) {
    console.log(`       ${verdict.details[i]}`);
  }
  if (verdict.redirects.length) {
    const chainText = verdict.redirects.map((hop) => `${hop.status}: ${hop.to}`).join(' -> ');
    console.log(`       редиректы: ${chainText}`);
  }
  if (verdict.finalUrl && verdict.finalUrl !== verdict.url) {
    console.log(`       итоговый URL: ${verdict.finalUrl}`);
  }
  if (verdict.attempts > 1) {
    console.log(`       попыток: ${verdict.attempts}`);
  }
  let gzipVariants = 0;
  let warnings = verdict.warnings.length;
  for (let i = 0; i < verdict.warnings.length; i += 1) {
    console.log(`       ПРЕДУПРЕЖДЕНИЕ: ${verdict.warnings[i]}`);
  }
  for (let i = 0; i < verdict.variants.length; i += 1) {
    const child = verdict.variants[i];
    const childWarnings = child.warnings || 0;
    const flag = (child.gzip ? ' [gzip]' : '') +
      (childWarnings ? ' [предупреждение]' : '');
    console.log(`       вариант ${i + 1}: ${child.ok ? 'ок  ' : 'ПЛОХ'} ${child.brief}${flag}`);
    if (child.gzip) { gzipVariants += 1; }
    warnings += childWarnings;
  }
  return { gzipVariants, warnings };
}

/* ---------------------------------------------------------------------------
 * main
 * ------------------------------------------------------------------------ */

async function main(argv) {
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    console.error(err && err.message ? err.message : String(err));
    console.error('подсказка: node tools/check_streams.js --help');
    return 2;
  }
  if (opts.help) {
    printHelp();
    return 0;
  }

  let channels;
  try {
    channels = readChannels(opts.channelsPath);
  } catch (err) {
    console.error(`не удалось загрузить ${opts.channelsPath}: ` +
      (err && err.message ? err.message : String(err)));
    return 2;
  }
  if (!channels.length) {
    console.error(`${opts.channelsPath}: window.ORBIT_CHANNELS пуст`);
    return 2;
  }

  let total = 0;
  let bad = 0;
  let gzipWarnings = 0;
  let warnings = 0;
  let skipped = 0;
  const checked = new Map();

  for (let channelIndex = 0; channelIndex < channels.length; channelIndex += 1) {
    const channel = channels[channelIndex];
    const id = typeof channel.id === 'string' && channel.id ? channel.id : `#${channelIndex + 1}`;
    const name = typeof channel.name === 'string' && channel.name ? channel.name : id;
    console.log(`\n${id} — ${name}`);

    const targets = channelTargets(channel);
    if (!targets.length) {
      console.log('  (нет адресов)');
      continue;
    }

    for (let targetIndex = 0; targetIndex < targets.length; targetIndex += 1) {
      const target = targets[targetIndex];
      const url = target.url;
      if (isPlaceholder(url)) {
        console.log(`  шаблон в примере, пропущен  ${url}`);
        skipped += 1;
        continue;
      }
      /* mp4-фолбэк — по полю ch.mp4 и по расширению с [?#]; суффикс #t=1
         тоже считается фолбэком (js/playlist.js:75). */
      if (target.mp4 || /\.(mp4|m4v)([?#]|$)/i.test(url)) {
        console.log(`  mp4-фолбэк (не HLS), пропущен  ${url}`);
        continue;
      }

      const previous = checked.get(url);
      if (previous) {
        console.log(`  = повтор, уже проверен: ${previous.ok ? 'OK' : 'ПЛОХ'}  ${url}`);
        continue;
      }

      total += 1;
      const verdict = await evaluate(url, url, 0, opts);
      checked.set(url, verdict);
      if (!verdict.ok) { bad += 1; }
      const counts = printVerdict(verdict);
      gzipWarnings += counts.gzipVariants;
      warnings += counts.warnings;
    }
  }

  console.log(`\nитого: ${total} адресов, непригодных для телевизора: ${bad}`);
  if (warnings) {
    console.log(`предупреждений: ${warnings}`);
  }
  if (gzipWarnings) {
    console.log(`gzip-манифестов в вариантах: ${gzipWarnings}`);
  }
  if (skipped) {
    console.log(`пропущено шаблонов: ${skipped}`);
  }
  return bad ? 1 : 0;
}

main(process.argv.slice(2)).then((code) => {
  process.exitCode = code;
}, (err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exitCode = 2;
});

/* Код 2 — сбой самой проверки, а не приговор потоку: исключение в любом
   асинхронном обработчике не должно выглядеть как «непригодный адрес» (1)
   или, хуже, как успех (0). */
process.on('uncaughtException', (err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(2);
});
process.on('unhandledRejection', (err) => {
  console.error(err && err.stack ? err.stack : String(err));
  process.exit(2);
});
