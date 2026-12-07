/* ============================================================
   Orbit IPTV — параллельная предзагрузка сегментов (roadmap §7)

   jdownloader-стиль: не больше 4 одновременных XHR на arraybuffer,
   очередь FIFO, байтовый потолок кэша, статистика. Модуль ничего не
   знает про hls.js; его кормит js/mseplayer.js (LEVEL_UPDATED), а
   забирает готовые буферы кастомный fLoader. Вне MSE модуль можно
   использовать отдельно: add(urls) / take(url) / stats() / clear().

   API
   ---
     window.OrbitPrefetch.create({
       maxParallel: 4,          // жёстко зажат в 1..4
       cacheBytes: 24000000,    // потолок FIFO-кэша, байт
       maxQueue: 128,           // потолок ожидающей очереди
       timeoutMs: 20000         // таймаут одного XHR
     }) -> контроллер

   Контроллер:
     add(url | [url, ...]) -> сколько URL принято
     take(url)             -> ArrayBuffer из кэша или null; URL,
                              который уже качается, отменяется —
                              вызывающий (hls.js) скачает его сам
     stats()               -> {queued, active, done, bytes}
     clear()               -> отменить всё, обнулить кэш и счётчики
     hold()                -> приостановить запуск новых XHR
     release()             -> снять одно удержание; на нуле — pump()

   Гарантии
   --------
   - Одновременно не больше maxParallel (<= 4) XHR.
   - Пока счётчик hold() больше нуля, новые XHR не стартуют; уже
     активные (не больше 4) докачиваются. Так prefetch уступает
     hls.js общие 6 сокетов Chromium 38 и не отбирает полосу у
     воспроизведения. clear() сбрасывает удержания в ноль.
   - Кэш не растёт выше cacheBytes: старые записи вытесняются FIFO.
   - Очередь не растёт выше maxQueue; повторы URL не ставятся
     повторно (карта seen ограничена последними 512 URL).
   - Ошибка/таймаут/abort освобождают слот; ничего не кэшируется.
   - После clear() контроллер снова пригоден к работе.

   ES5: только var/function, Chromium 38, без промисов и fetch.
   ============================================================ */

(function (root) {
  'use strict';

  var MAX_PARALLEL = 4;
  var DEFAULT_PARALLEL = 4;
  var DEFAULT_CACHE_BYTES = 24000000;
  var DEFAULT_QUEUE = 128;
  var DEFAULT_TIMEOUT_MS = 20000;
  var SEEN_LIMIT = 512;

  function clampInt(value, fallback, min, max) {
    var number = (typeof value === 'number') ? value : parseInt(value, 10);
    if (typeof number !== 'number' || !isFinite(number)) { return fallback; }
    number = Math.floor(number);
    if (number < min) { return min; }
    if (number > max) { return max; }
    return number;
  }

  function note(error) {
    if (root.ORBIT_DEBUG && root.console && error) {
      root.console.log('orbit prefetch:', error);
    }
  }

  function create(options) {
    var opts = options || {};
    var maxParallel = clampInt(opts.maxParallel, DEFAULT_PARALLEL, 1, MAX_PARALLEL);
    var cacheBytes = (typeof opts.cacheBytes === 'number' && isFinite(opts.cacheBytes) &&
      opts.cacheBytes > 0) ? Math.floor(opts.cacheBytes) : DEFAULT_CACHE_BYTES;
    var maxQueue = clampInt(opts.maxQueue, DEFAULT_QUEUE, 1, 1024);
    var timeoutMs = clampInt(opts.timeoutMs, DEFAULT_TIMEOUT_MS, 1, 300000);

    var queued = [];
    var queuedSet = {};
    var active = {};
    var activeCount = 0;
    var cache = [];
    var cacheMap = {};
    var bytes = 0;
    var doneCount = 0;
    var seen = {};
    var seenOrder = [];
    var holds = 0;

    function remember(url) {
      if (seen[url]) { return; }
      seen[url] = true;
      seenOrder.push(url);
      while (seenOrder.length > SEEN_LIMIT) {
        var oldest = seenOrder.shift();
        delete seen[oldest];
      }
    }

    function pump() {
      if (holds > 0) { return; }
      while (activeCount < maxParallel && queued.length) {
        startFetch(queued.shift());
      }
    }

    function hold() {
      holds++;
    }

    function releaseHold() {
      if (holds > 0) { holds--; }
      if (holds === 0) { pump(); }
    }

    function startFetch(url) {
      delete queuedSet[url];
      var XHR = root.XMLHttpRequest;
      if (typeof XHR !== 'function') {
        /* без XHR модуль неработоспособен, но не должен бросать */
        return;
      }
      var xhr;
      try {
        xhr = new XHR();
      } catch (constructError) {
        note(constructError);
        return;
      }
      var record = { url: url, xhr: xhr };
      active[url] = record;
      activeCount++;

      xhr.onload = function () { finish(record, true); };
      xhr.onerror = function () { finish(record, false); };
      xhr.ontimeout = function () { finish(record, false); };
      xhr.onabort = function () { finish(record, false); };

      try {
        xhr.open('GET', url, true);
        xhr.responseType = 'arraybuffer';
        xhr.timeout = timeoutMs;
        xhr.send();
      } catch (sendError) {
        note(sendError);
        finish(record, false);
      }
    }

    function finish(record, ok) {
      if (!record || active[record.url] !== record) { return; }
      delete active[record.url];
      activeCount--;

      var buffer = null;
      if (ok) {
        var xhr = record.xhr;
        var status = xhr.status;
        if (status >= 200 && status < 300 && xhr.response &&
            typeof xhr.response.byteLength === 'number' && xhr.response.byteLength > 0) {
          buffer = xhr.response;
        }
      }
      if (buffer) {
        store(record.url, buffer);
        doneCount++;
      }
      pump();
    }

    function store(url, buffer) {
      var size = buffer.byteLength;
      if (size > cacheBytes) { return; }
      var entry = { url: url, buffer: buffer, bytes: size };
      cache.push(entry);
      cacheMap[url] = entry;
      bytes += size;
      while (bytes > cacheBytes && cache.length) {
        var old = cache.shift();
        if (cacheMap[old.url] === old) { delete cacheMap[old.url]; }
        bytes -= old.bytes;
      }
    }

    function abortRecord(record) {
      if (!record || active[record.url] !== record) { return false; }
      delete active[record.url];
      activeCount--;
      try { record.xhr.abort(); } catch (abortError) { note(abortError); }
      return true;
    }

    function take(url) {
      if (typeof url !== 'string' || !url) { return null; }

      var entry = cacheMap[url];
      if (entry) {
        delete cacheMap[url];
        bytes -= entry.bytes;
        var index = cache.indexOf(entry);
        if (index >= 0) { cache.splice(index, 1); }
        return entry.buffer;
      }

      var record = active[url];
      if (record) {
        /* hls.js сам запросил этот сегмент: отдаём ему загрузку,
           чтобы не качать дважды */
        abortRecord(record);
        pump();
        return null;
      }

      if (queuedSet[url]) {
        delete queuedSet[url];
        var position = queued.indexOf(url);
        if (position >= 0) { queued.splice(position, 1); }
      }
      return null;
    }

    function add(urls) {
      if (!urls) { return 0; }
      var list = (typeof urls === 'string') ? [urls] : urls;
      if (!list || typeof list.length !== 'number') { return 0; }
      var added = 0;
      var i;
      for (i = 0; i < list.length; i++) {
        var url = list[i];
        if (typeof url !== 'string' || !url) { continue; }
        if (cacheMap[url] || active[url] || queuedSet[url] || seen[url]) { continue; }
        if (queued.length >= maxQueue) { continue; }
        remember(url);
        queued.push(url);
        queuedSet[url] = true;
        added++;
      }
      pump();
      return added;
    }

    function stats() {
      return {
        queued: queued.length,
        active: activeCount,
        done: doneCount,
        bytes: bytes
      };
    }

    function clear() {
      var key;
      var doomed = [];
      for (key in active) {
        if (Object.prototype.hasOwnProperty.call(active, key)) {
          doomed.push(active[key]);
        }
      }
      var i;
      for (i = 0; i < doomed.length; i++) { abortRecord(doomed[i]); }
      queued = [];
      queuedSet = {};
      cache = [];
      cacheMap = {};
      bytes = 0;
      doneCount = 0;
      seen = {};
      seenOrder = [];
      holds = 0;
    }

    return {
      add: add,
      take: take,
      stats: stats,
      clear: clear,
      hold: hold,
      release: releaseHold
    };
  }

  root.OrbitPrefetch = {
    version: '1.0',
    maxParallel: MAX_PARALLEL,
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
