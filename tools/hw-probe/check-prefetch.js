#!/usr/bin/env node
/*
 * tools/hw-probe/check-prefetch.js — host-side evidence for roadmap §7.
 *
 * Скачивает один и тот же набор сегментов публичного тестового HLS-потока
 * сначала одним соединением, потом четырьмя, и печатает время, байты и
 * фактический максимум одновременных запросов. Это проверка сети и самой
 * идеи 4 соединений, а не js/prefetch.js (его поведение проверяет
 * tests/prefetch.test.js на фейковом XHR).
 *
 * Запуск:
 *   node tools/hw-probe/check-prefetch.js
 *   node tools/hw-probe/check-prefetch.js --segments 8 --url https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8
 *
 * Только публичные тестовые потоки. Продакшн-стримы не трогать.
 * Все команды ограничены: таймаут на запрос + общий сторож 120 с.
 */

'use strict';

var http = require('http');
var https = require('https');

var DEFAULT_URL = 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8';
var MAX_SEGMENTS = 16;
var WATCHDOG_MS = 120000;

function usage() {
  console.log('usage: node tools/hw-probe/check-prefetch.js [--url URL] [--segments N] [--timeout MS]');
  console.log('  default: ' + DEFAULT_URL);
}

function parseArgs(argv) {
  var options = { url: DEFAULT_URL, segments: 8, timeoutMs: 15000 };
  var i;
  for (i = 0; i < argv.length; i++) {
    var arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--url') {
      i++;
      if (!argv[i]) { throw new Error('--url без значения'); }
      options.url = argv[i];
    } else if (arg === '--segments') {
      i++;
      options.segments = parseInt(argv[i], 10);
    } else if (arg === '--timeout') {
      i++;
      options.timeoutMs = parseInt(argv[i], 10);
    } else {
      throw new Error('неизвестный аргумент: ' + arg);
    }
  }
  if (!isFinite(options.segments) || options.segments < 2) { options.segments = 2; }
  if (options.segments > MAX_SEGMENTS) { options.segments = MAX_SEGMENTS; }
  if (!isFinite(options.timeoutMs) || options.timeoutMs < 1000) { options.timeoutMs = 1000; }
  if (options.timeoutMs > 60000) { options.timeoutMs = 60000; }
  if (!/^https?:\/\//.test(options.url)) { throw new Error('URL должен быть http(s): ' + options.url); }
  return options;
}

function requestBuffer(url, options, redirectsLeft, callback) {
  var parsed = new URL(url);
  var lib = parsed.protocol === 'https:' ? https : http;
  var requestOptions = {
    timeout: options.timeoutMs,
    headers: { 'User-Agent': 'orbit-prefetch-check/1.0' }
  };
  if (options.agent) { requestOptions.agent = options.agent; }

  var req = lib.get(url, requestOptions, function (res) {
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && redirectsLeft > 0) {
      res.resume();
      requestBuffer(new URL(res.headers.location, url).toString(), options, redirectsLeft - 1, callback);
      return;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      res.resume();
      callback(new Error('HTTP ' + res.statusCode + ': ' + url));
      return;
    }
    var chunks = [];
    var total = 0;
    res.on('data', function (chunk) {
      total += chunk.length;
      chunks.push(chunk);
    });
    res.on('end', function () { callback(null, Buffer.concat(chunks), total); });
    res.on('error', callback);
  });
  req.on('timeout', function () { req.destroy(new Error('timeout: ' + url)); });
  req.on('error', callback);
}

function parseMaster(text, baseUrl) {
  var lines = text.split(/\r?\n/);
  var best = null;
  var i;
  for (i = 0; i < lines.length; i++) {
    var line = lines[i].trim();
    if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) { continue; }
    var match = /BANDWIDTH=(\d+)/.exec(line);
    var bandwidth = match ? parseInt(match[1], 10) : Number.MAX_SAFE_INTEGER;
    var j = i + 1;
    while (j < lines.length) {
      var candidate = lines[j].trim();
      if (candidate && candidate.charAt(0) !== '#') { break; }
      j++;
    }
    if (j >= lines.length) { continue; }
    if (best === null || bandwidth < best.bandwidth) {
      best = { bandwidth: bandwidth, url: new URL(lines[j].trim(), baseUrl).toString() };
    }
  }
  return best;
}

function parseSegments(text, baseUrl, limit) {
  var lines = text.split(/\r?\n/);
  var urls = [];
  var seen = {};
  var i;
  for (i = 0; i < lines.length && urls.length < limit; i++) {
    var line = lines[i].trim();
    if (!line || line.charAt(0) === '#') { continue; }
    var absolute = new URL(line, baseUrl).toString();
    if (seen[absolute]) { continue; }
    seen[absolute] = true;
    urls.push(absolute);
  }
  return urls;
}

function measure(urls, parallel, options, callback) {
  var AgentCtor = urls[0].indexOf('https:') === 0 ? https.Agent : http.Agent;
  var agent = new AgentCtor({ keepAlive: true, maxSockets: parallel });
  var started = Date.now();
  var next = 0;
  var done = 0;
  var inFlight = 0;
  var maxInFlight = 0;
  var bytes = 0;
  var error = null;
  var finished = false;

  function finishIfDone() {
    if (finished) { return; }
    if (done < urls.length && !(error && inFlight === 0)) { return; }
    finished = true;
    agent.destroy();
    callback(error, {
      parallel: parallel,
      segments: urls.length,
      completed: done,
      bytes: bytes,
      elapsedMs: Date.now() - started,
      maxInFlight: maxInFlight
    });
  }

  function launchOne(url) {
    inFlight++;
    if (inFlight > maxInFlight) { maxInFlight = inFlight; }
    requestBuffer(url, { timeoutMs: options.timeoutMs, agent: agent }, 3,
      function (requestError, buffer, size) {
        inFlight--;
        done++;
        if (requestError) {
          if (!error) { error = requestError; }
        } else {
          bytes += (typeof size === 'number' ? size : buffer.length);
        }
        finishIfDone();
        if (!error) { launch(); }
      });
  }

  function launch() {
    while (!error && inFlight < parallel && next < urls.length) {
      var url = urls[next];
      next++;
      launchOne(url);
    }
  }

  launch();
}

function printRun(label, result) {
  var seconds = result.elapsedMs / 1000;
  var rate = seconds > 0 ? (result.bytes / 1024 / 1024 / seconds) : 0;
  console.log(label + ': segments=' + result.segments + '/' + result.completed +
    ' bytes=' + result.bytes +
    ' elapsed=' + seconds.toFixed(2) + 's' +
    ' max_in_flight=' + result.maxInFlight +
    ' rate=' + rate.toFixed(2) + ' MiB/s');
}

function run(mediaUrl, text, options, watchdog) {
  var segments = parseSegments(text, mediaUrl, options.segments);
  if (segments.length < 2) {
    throw new Error('в плейлисте меньше двух сегментов: ' + segments.length);
  }
  console.log('media playlist: ' + mediaUrl);
  console.log('segments: ' + segments.length + ', first: ' + segments[0]);
  console.log('');

  measure(segments, 1, options, function (singleError, single) {
    if (singleError) { finishRun(singleError, watchdog); return; }
    printRun('one connection', single);

    measure(segments, 4, options, function (parallelError, parallel) {
      if (parallelError) { finishRun(parallelError, watchdog); return; }
      printRun('four connections', parallel);

      var speedup = parallel.elapsedMs > 0 ? (single.elapsedMs / parallel.elapsedMs) : 0;
      console.log('');
      console.log('speedup: ' + speedup.toFixed(2) + 'x');
      console.log('EVIDENCE max_in_flight=' + parallel.maxInFlight + ' limit=4');

      var problems = [];
      if (single.completed !== segments.length) { problems.push('1-conn: завершено ' + single.completed); }
      if (parallel.completed !== segments.length) { problems.push('4-conn: завершено ' + parallel.completed); }
      if (parallel.maxInFlight > 4) { problems.push('4-conn: превышен лимит ' + parallel.maxInFlight); }
      if (parallel.maxInFlight < 2) { problems.push('4-conn: параллелизм не наблюдался'); }
      if (single.bytes <= 0 || parallel.bytes <= 0) { problems.push('нулевые байты'); }

      if (problems.length) {
        console.log('RESULT: FAIL');
        var i;
        for (i = 0; i < problems.length; i++) { console.log('  - ' + problems[i]); }
        finishRun(null, watchdog, 1);
        return;
      }
      console.log('RESULT: PASS');
      finishRun(null, watchdog, 0);
    });
  });
}

function finishRun(error, watchdog, code) {
  if (watchdog) { clearTimeout(watchdog); }
  if (error) {
    console.log('RESULT: FAIL');
    console.log('  - ' + (error && error.message ? error.message : error));
    process.exit(1);
    return;
  }
  process.exit(typeof code === 'number' ? code : 0);
}

function fetchPlaylist(url, options, callback) {
  requestBuffer(url, options, 3, function (error, buffer) {
    if (error) { callback(error); return; }
    callback(null, buffer.toString('utf8'));
  });
}

function main() {
  var options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (argumentError) {
    console.log(String(argumentError && argumentError.message ? argumentError.message : argumentError));
    usage();
    process.exit(1);
    return;
  }
  if (options.help) { usage(); process.exit(0); return; }

  var watchdog = setTimeout(function () {
    console.log('RESULT: FAIL');
    console.log('  - сторож: ' + WATCHDOG_MS + ' мс истекли');
    process.exit(2);
  }, WATCHDOG_MS);
  watchdog.unref();

  fetchPlaylist(options.url, options, function (masterError, masterText) {
    if (masterError) { finishRun(masterError, watchdog); return; }
    if (masterText.indexOf('#EXT-X-STREAM-INF') < 0) {
      run(options.url, masterText, options, watchdog);
      return;
    }
    var variant = parseMaster(masterText, options.url);
    if (!variant) { finishRun(new Error('в master-плейлисте нет вариантов'), watchdog); return; }
    console.log('master: ' + options.url);
    console.log('variant: ' + variant.bandwidth + ' bps ' + variant.url);
    fetchPlaylist(variant.url, options, function (mediaError, mediaText) {
      if (mediaError) { finishRun(mediaError, watchdog); return; }
      run(variant.url, mediaText, options, watchdog);
    });
  });
}

main();
