/* ============================================================
   Orbit IPTV — HLS через MediaSource Extensions (hls.js)

   Зачем этот модуль
   -----------------
   Нативный <video> webOS 3.0 тихо зависает на прямом fetch к
   cdn.ntv.ru (loadstart, readyState 0, error нет). Но MediaSource
   и XHR из самой страницы работают: hls.js 0.14.17 (ES5-UMD)
   качает плейлист и сегменты через XHR и кормит их в MSE. Это
   проверено на телевизоре: MANIFEST_PARSED, readyState 4,
   currentTime растёт, 528 декодированных кадров, ноль ошибок.

   Модуль ничего не грузит при старте приложения: hls.min.js
   подключается <script>-тегом только при первом MSE-канале и
   ровно один раз (single-flight). Нативный путь (<video src>)
   этот файл не трогает вовсе. js/prefetch.js подключается так же
   лениво и один раз, уже после старта hls.js; его отсутствие или
   ошибка ничего не меняют в воспроизведении.

   API
   ---
     OrbitMsePlayer.handles(channel)  -> true, если channel.engine === 'mse'
     OrbitMsePlayer.supported()       -> есть ли MediaSource + H.264/AAC
     OrbitMsePlayer.create(video, hooks) -> контроллер канала

   Контроллер:
     play(url, { startTime: секунды })  перезапускает hls с нуля
     stop()                             гасит hls, контроллер жив
     destroy()                          полный teardown (смена канала/выход)
     active()                           есть ли живой hls-инстанс
     url()                              текущий адрес ('' после teardown)
     pause()                            пауза эфира, boolean
     resume()                           продолжить, boolean
     isPaused()                         video.paused (true без элемента)
     seekTo(seconds)                    перемотка с зажимом в буфер, boolean
     goLive()                           скачок к краю буфера, boolean
     buffer()                           {start,end,current,ahead,span} | null
     canTimewarp()                      буферизованный span >= 10 c
     levels()                           лестница качеств hls.js ([] без hls)
     mediaInfo()                        текущий уровень и аудиодорожки

   Качество (roadmap §19)
   ----------------------
   levels() отдаёт по уровню {index,width,height,bitrate,videoCodec,
   audioCodec,audioBitrate,name,current}. bitrate — бит/с из
   AVERAGE-BANDWIDTH или BANDWIDTH; videoCodec/audioCodec — из
   level.videoCodec/level.audioCodec, иначе разбирается attrs.CODECS.
   audioBitrate заполняется только тогда, когда есть отдельная
   аудиодорожка (EXT-X-MEDIA) и манифест реально назвал её битрейт;
   у muxed TS такого поля нет, и модуль число не придумывает (null).
   mediaInfo() -> {currentLevel,autoLevel,audioTrack,audioTracks}, где
   audioTrack = {index,name,lang,codec,bitrate} | null. Без hls:
   levels() -> [], mediaInfo() -> {-1,false,null,[]}.

   Буфер и память
   --------------
   maxMaxBufferLength 120 c и maxBufferSize 80e6 — запас под ~2 мин
   отставания от эфира (roadmap §6); liveBackBufferLength тоже 120 c,
   иначе hls.js 0.14 держит уже проигранное с Infinity и память
   растёт без границы. webOS 3.0 держит декодированные
   кадры в MediaSource, поэтому 120 c на 8 Мбит/с — это порядка
   100+ МБ; 80e6 в hls.js 0.14 работает как оценка битрейта в
   формуле потолка, а не жёсткий счётчик байт. Любая mediaError
   (включая bufferAppendError — нехватку памяти) один раз ужимает
   потолки до проверенных 40 c / 40e6, выключает prefetch и чистит
   его кэш: следующие перезапуски идут с дешёвым конфигом, а не
   падают. Сетевые и video.error-перезапуски сохраняют прежнюю
   логику (NETWORK_RETRIES=2, VIDEO_RETRIES=8).

   Предзагрузка (js/prefetch.js)
   -----------------------------
   После старта hls.js модуль одним <script> подключает
   js/prefetch.js. Если появился window.OrbitPrefetch:
     - на LEVEL_UPDATED URL сегментов плейлиста уходят в
       OrbitPrefetch.add(); дедупликация, 4 соединения и байтовый
       потолок кэша — внутри prefetch.js;
     - в config hls.js ставится fLoader. Вендор (0.14.17) читает
       config.fLoader и config.pLoader как конструкторы загрузчика
       (проверено в js/vendor/hls.min.js), а штатный XHR-загрузчик
       лежит в Hls.DefaultConfig.loader. Кэш-hit отдаётся
       асинхронно (setTimeout 0) с синтетическим stats; промах,
       исключение prefetch или отсутствие DefaultConfig.loader
       целиком уходят в штатный загрузчик. Поэтому MSE-путь не
       меняется, даже если prefetch сломан.
   Пока hls.js качает сегмент (fLoader) или плейлист (pLoader),
   prefetch держит hold() и не запускает новые XHR: 4 предзагрузки
   плюс запрос hls.js укладываются в 6 сокетов Chromium 38 и не
   отбирают полосу у воспроизведения. Удержание снимается на
   onSuccess/onError/onTimeout/abort.
   Ограничения: окно 120 c вперёд для VOD (равно буферному окну
   roadmap §6), весь живой window плейлиста, не больше 64 URL за
   событие, кэш 24 МБ. Байтовый потолок может связать раньше 120 c
   на высоком битрейте — осознанно: кэш делит heap с MSE-буфером.
   После деградации до 40 c/40 МБ prefetch выключается целиком
   (сильнее, чем горизонт 40 c) и остаётся выключенным до destroy():
   память важнее предзагрузки, но следующий канал снова получает
   полный конфиг.

   hooks (все необязательные):
     onFatal(info)      — hls.js сдался, скрипт не загрузился или MSE нет;
                          info = { type, details, reason, message }
     onNonFatal(info)   — hls.js сообщил о некритичной ошибке
     onRecover(info)    — модуль сам лечит поток: { kind:'network'|'media'|'video',
                          attempt, delay, details }
     onPlayRejected(info) — video.play() отклонён (autoplay/декодер)

   Ошибки
   ------
   Сетевой fatal лечится перезапуском hls с нарастающей паузой
   (2 попытки), медиа-fatal — recoverMediaError() (1 попытка).
   Только после этого зовётся onFatal: приложение показывает свою
   карточку «Сигнал потерян» и кнопку «ПОВТОРИТЬ», а не спиннер
   навсегда.

   ES5: только var/function, Chromium 38, без async/await.
   ============================================================ */

(function (root) {
  'use strict';

  var VENDOR_URL = 'js/vendor/hls.min.js';
  var PREFETCH_URL = 'js/prefetch.js';
  var HLS_VERSION = '0.14.17';
  /* Ровно та строка, которую проверяли на телевизоре:
     MediaSource.isTypeSupported(...) === true. */
  var MSE_CODEC = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
  var SCRIPT_TIMEOUT_MS = 20000;
  var NETWORK_RETRIES = 2;
  var NETWORK_BACKOFF_MS = 1000;
  var MEDIA_RETRIES = 1;
  /* Ошибка самого медиаэлемента (MEDIA_ERR_DECODE и родня) лечится
     пересозданием hls: recoverMediaError() чинит только SourceBuffer
     этого инстанса, а после сбоя декодера элемент отдаёт мусор.
     Запас с большим числом попыток: эмулятор LG 3.0 отдаёт
     MEDIA_ERR_DECODE примерно раз в минуту 1080p-эфира, и каждый
     перезапуск — это секундная пауза, а не мёртвая карточка.
     VIDEO_HEALTHY_SECONDS: сессия, которая реально показала эфир
     дольше этого порога, считается здоровой и обнуляет все счётчики
     попыток. Без этого платформенный сбой декодера раз в минуту
     выжигал восемь перезапусков за ~9 минут и ронял живой поток в
     карточку «Сигнал потерян»; ранний отказ (битый поток) по-прежнему
     исчерпывает бюджет и честно уходит в резервы. */
  var VIDEO_RETRIES = 8;
  var VIDEO_RESTART_MS = 500;
  var VIDEO_HEALTHY_SECONDS = 30;

  /* Потолки буфера: ~2 минуты отставания от эфира (roadmap §6).
     Проверенная на устройстве база — 40 c / 40e6; к ней модуль
     откатывается при mediaError, а не к падению. */
  var BUFFER_LIMIT_SECONDS = 120;
  var BUFFER_LIMIT_BYTES = 80000000;
  var BUFFER_FALLBACK_SECONDS = 40;
  var BUFFER_FALLBACK_BYTES = 40000000;

  /* Timewarp включается, когда в буфере есть хотя бы 10 c. */
  var TIMEWARP_MIN_SPAN = 10;

  /* Предзагрузка: 4 соединения (roadmap §7), кэш 24 МБ — это
     примерно минута 3-мегабитного эфира. Больше держать опасно:
     те же кадры уже лежат в MSE-буфере, кэш — только «следующая
     порция», которую hls.js ещё не запросил. */
  var PREFETCH_PARALLEL = 4;
  var PREFETCH_CACHE_BYTES = 24000000;
  /* Горизонт равен буферному окну 120 c (roadmap §6/§7): глубже
     предзагрузка не нужна и только дублирует MSE-буфер. */
  var PREFETCH_AHEAD_SECONDS = 120;
  var PREFETCH_MAX_URLS = 64;

  /* Проверенная на устройстве конфигурация: без Web Worker
     (Chromium 38 его для hls.js не тянет) и без debug-лога. */
  var HLS_CONFIG = {
    enableWorker: false,
    debug: false,
    manifestLoadingRetryDelay: 1000,
    maxMaxBufferLength: BUFFER_LIMIT_SECONDS,
    maxBufferSize: BUFFER_LIMIT_BYTES,
    /* В 0.14 по умолчанию Infinity: уже проигранный буфер не
       вытесняется. Для timewarp держим ровно те же 120 c позади
       плейхеда, иначе память растёт без границы (roadmap §6). */
    liveBackBufferLength: BUFFER_LIMIT_SECONDS
  };

  /* Одна загрузка vendor-скрипта на всё приложение. Очередь
     ожидающих — массив колбэков; null = никто не ждёт. */
  var vendorQueue = null;

  /* Одна загрузка prefetch-скрипта на всё приложение. Таймаута нет:
     модуль необязательный, а висящий <script> на локальном файле
     безвреден; ошибка onerror снимает узел и будит ожидающих. */
  var prefetchLoad = null;

  function note(error) {
    if (root.ORBIT_DEBUG && root.console && error) {
      root.console.log('orbit mse:', error);
    }
  }

  function handles(channel) {
    return !!channel && channel.engine === 'mse';
  }

  function supported() {
    var MediaSourceImpl = root.MediaSource;
    if (!MediaSourceImpl) { return false; }
    if (typeof MediaSourceImpl.isTypeSupported !== 'function') { return true; }
    try {
      return !!MediaSourceImpl.isTypeSupported(MSE_CODEC);
    } catch (error) {
      note(error);
      return false;
    }
  }

  function loadVendor(callback) {
    if (root.Hls) { callback(null, root.Hls); return; }
    if (vendorQueue) { vendorQueue.push(callback); return; }

    var doc = root.document;
    if (!doc || typeof doc.createElement !== 'function' ||
        !doc.head || typeof doc.head.appendChild !== 'function') {
      callback(new Error('нет document для загрузки ' + VENDOR_URL));
      return;
    }

    var queue = vendorQueue = [callback];
    var script = doc.createElement('script');
    var finished = false;
    var timer = 0;

    function finish(error) {
      if (finished) { return; }
      finished = true;
      if (timer) { root.clearTimeout(timer); timer = 0; }
      vendorQueue = null;
      /* битый <script> не оставляем в DOM: повторная попытка должна
         создавать новый узел, а не находить старый */
      if (error && script.parentNode &&
          typeof script.parentNode.removeChild === 'function') {
        try { script.parentNode.removeChild(script); } catch (removeError) { note(removeError); }
      }
      var ctor = root.Hls || null;
      var i;
      for (i = 0; i < queue.length; i++) {
        try { queue[i](error || null, ctor); } catch (callbackError) { note(callbackError); }
      }
    }

    script.type = 'text/javascript';
    script.async = true;
    script.src = VENDOR_URL;
    script.onload = function () {
      finish(root.Hls ? null : new Error('hls.js загрузился, но window.Hls отсутствует'));
    };
    script.onerror = function () {
      finish(new Error('не удалось загрузить ' + VENDOR_URL));
    };
    timer = root.setTimeout(function () {
      finish(new Error('таймаут загрузки ' + VENDOR_URL));
    }, SCRIPT_TIMEOUT_MS);

    try {
      doc.head.appendChild(script);
    } catch (appendError) {
      note(appendError);
      finish(new Error('не удалось вставить ' + VENDOR_URL));
    }
  }

  /* Ленивая single-flight загрузка js/prefetch.js. Колбэк получает
     управление и при ошибке: вызывающая сторона просто остаётся без
     prefetch. */
  function loadPrefetch(callback) {
    if (root.OrbitPrefetch) { callback(); return; }
    if (prefetchLoad) { prefetchLoad.waiters.push(callback); return; }

    var doc = root.document;
    if (!doc || typeof doc.createElement !== 'function' ||
        !doc.head || typeof doc.head.appendChild !== 'function') {
      callback();
      return;
    }

    var state = prefetchLoad = { waiters: [callback], script: null, done: false };
    var script = doc.createElement('script');
    state.script = script;

    function finish() {
      if (state.done) { return; }
      state.done = true;
      prefetchLoad = null;
      if (!root.OrbitPrefetch && script.parentNode &&
          typeof script.parentNode.removeChild === 'function') {
        try { script.parentNode.removeChild(script); } catch (removeError) { note(removeError); }
      }
      var i;
      for (i = 0; i < state.waiters.length; i++) {
        try { state.waiters[i](); } catch (callbackError) { note(callbackError); }
      }
    }

    script.type = 'text/javascript';
    script.async = true;
    script.src = PREFETCH_URL;
    script.onload = finish;
    script.onerror = finish;

    try {
      doc.head.appendChild(script);
    } catch (appendError) {
      note(appendError);
      finish();
    }
  }

  function nowMs() {
    var perf = root.performance;
    if (perf && typeof perf.now === 'function') {
      try { return perf.now(); } catch (perfError) { note(perfError); }
    }
    return new Date().getTime();
  }

  /* Удержание prefetch на время сетевого запроса hls.js: пока
     счётчик hold() не снят, prefetch не запускает новые XHR.
     Снятие идемпотентно на уровне загрузчика — ровно один release
     на один hold, даже если вендор позовёт два колбэка. */
  function holdPrefetch(prefetchRef, loader) {
    if (!prefetchRef || loader.held) { return; }
    loader.held = true;
    try {
      if (typeof prefetchRef.hold === 'function') { prefetchRef.hold(); }
    } catch (holdError) { note(holdError); }
  }

  function releasePrefetch(prefetchRef, loader) {
    if (!loader.held) { return; }
    loader.held = false;
    try {
      if (prefetchRef && typeof prefetchRef.release === 'function') {
        prefetchRef.release();
      }
    } catch (releaseError) { note(releaseError); }
  }

  /* Оборачивает callbacks вендора, чтобы снять удержание на любом
     терминальном исходе: onSuccess, onError, onTimeout. Остальные
     поля (onProgress) копируются как есть. */
  function wrapLoaderCallbacks(callbacks, done) {
    var wrapped = {};
    var key;
    if (callbacks) {
      for (key in callbacks) {
        if (Object.prototype.hasOwnProperty.call(callbacks, key)) {
          wrapped[key] = callbacks[key];
        }
      }
    }
    wrapped.onSuccess = function (response, stats, context, networkDetails) {
      done();
      if (callbacks && typeof callbacks.onSuccess === 'function') {
        callbacks.onSuccess(response, stats, context, networkDetails);
      }
    };
    wrapped.onError = function (error, context, networkDetails) {
      done();
      if (callbacks && typeof callbacks.onError === 'function') {
        callbacks.onError(error, context, networkDetails);
      }
    };
    if (callbacks && typeof callbacks.onTimeout === 'function') {
      wrapped.onTimeout = function (stats, context, networkDetails) {
        done();
        callbacks.onTimeout(stats, context, networkDetails);
      };
    }
    return wrapped;
  }

  /* Кастомный fLoader для hls.js 0.14.17. Вендор создаёт его как
     new config.fLoader(config) на каждый сегмент и зовёт
     load(context, config, callbacks); контракт кэш-hit — тот же
     ответ {url, data}, что отдаёт штатный XhrLoader. На промахе
     работает штатный Hls.DefaultConfig.loader, поэтому таймауты,
     retry и abort остаются вендорными. */
  function makeFragmentLoader(prefetch) {
    function OrbitFragmentLoader(hlsConfig) {
      this.hlsConfig = hlsConfig || {};
      this.context = null;
      this.callbacks = null;
      this.timer = 0;
      this.aborted = false;
      this.held = false;
      this.inner = null;
    }

    OrbitFragmentLoader.prototype.load = function (context, config, callbacks) {
      var self = this;
      this.context = context;
      this.callbacks = callbacks;
      var url = (context && context.url) ? String(context.url) : '';
      var cached = null;

      try {
        cached = prefetch.take(url);
      } catch (takeError) {
        note(takeError);
        cached = null;
      }

      if (cached && typeof cached.byteLength === 'number' && cached.byteLength > 0) {
        this.timer = root.setTimeout(function () {
          self.timer = 0;
          if (self.aborted) { return; }
          var stamp = nowMs();
          try {
            callbacks.onSuccess({
              url: url,
              data: cached
            }, {
              trequest: stamp,
              tfirst: stamp,
              tload: stamp,
              loaded: cached.byteLength,
              total: cached.byteLength,
              retry: 0,
              chunkCount: 1
            }, context, null);
          } catch (successError) { note(successError); }
        }, 0);
        return;
      }

      var DefaultLoader = root.Hls && root.Hls.DefaultConfig &&
        root.Hls.DefaultConfig.loader;
      if (typeof DefaultLoader !== 'function') {
        try {
          callbacks.onError({ code: 0, text: 'prefetch: нет штатного загрузчика hls.js' },
            context, null);
        } catch (errorCallbackError) { note(errorCallbackError); }
        return;
      }

      holdPrefetch(prefetch, this);
      var wrapped = wrapLoaderCallbacks(callbacks, function () {
        releasePrefetch(prefetch, self);
      });
      try {
        this.inner = new DefaultLoader(this.hlsConfig);
        this.inner.load(context, config, wrapped);
      } catch (loadError) {
        releasePrefetch(prefetch, this);
        note(loadError);
        try {
          callbacks.onError({
            code: 0,
            text: String(loadError && loadError.message ? loadError.message : loadError)
          }, context, null);
        } catch (errorCallbackError2) { note(errorCallbackError2); }
      }
    };

    OrbitFragmentLoader.prototype.abort = function () {
      this.aborted = true;
      if (this.timer) {
        root.clearTimeout(this.timer);
        this.timer = 0;
      }
      releasePrefetch(prefetch, this);
      var inner = this.inner;
      this.inner = null;
      if (inner && typeof inner.abort === 'function') {
        try { inner.abort(); } catch (abortError) { note(abortError); }
      }
    };

    OrbitFragmentLoader.prototype.destroy = function () {
      this.abort();
      this.inner = null;
    };

    return OrbitFragmentLoader;
  }

  /* pLoader: тот же приём для плейлистов (MASTER/LEVEL/AUDIO/SUBTITLE).
     Кэша здесь нет; задача — держать prefetch, пока hls.js обновляет
     плейлист. Контракт вендора: new config.pLoader(config), затем
     load(context, config, callbacks). */
  function makePlaylistLoader(prefetch) {
    function OrbitPlaylistLoader(hlsConfig) {
      this.hlsConfig = hlsConfig || {};
      this.inner = null;
      this.held = false;
      this.aborted = false;
    }

    OrbitPlaylistLoader.prototype.load = function (context, config, callbacks) {
      var self = this;
      this.aborted = false;
      var DefaultLoader = root.Hls && root.Hls.DefaultConfig &&
        root.Hls.DefaultConfig.loader;
      if (typeof DefaultLoader !== 'function') {
        try {
          callbacks.onError({ code: 0, text: 'prefetch: нет штатного загрузчика hls.js' },
            context, null);
        } catch (errorCallbackError) { note(errorCallbackError); }
        return;
      }

      holdPrefetch(prefetch, this);
      var wrappedCallbacks = wrapLoaderCallbacks(callbacks, function () {
        releasePrefetch(prefetch, self);
      });
      try {
        this.inner = new DefaultLoader(this.hlsConfig);
        this.inner.load(context, config, wrappedCallbacks);
      } catch (loadError) {
        releasePrefetch(prefetch, this);
        note(loadError);
        try {
          callbacks.onError({
            code: 0,
            text: String(loadError && loadError.message ? loadError.message : loadError)
          }, context, null);
        } catch (errorCallbackError2) { note(errorCallbackError2); }
      }
    };

    OrbitPlaylistLoader.prototype.abort = function () {
      this.aborted = true;
      releasePrefetch(prefetch, this);
      var inner = this.inner;
      this.inner = null;
      if (inner && typeof inner.abort === 'function') {
        try { inner.abort(); } catch (abortError) { note(abortError); }
      }
    };

    OrbitPlaylistLoader.prototype.destroy = function () {
      this.abort();
      this.inner = null;
    };

    return OrbitPlaylistLoader;
  }

  /* Чтение TimeRanges с защитой от исключений: у пустого/битого
     объекта start(i) может бросить. */
  function rangeStart(buffered, index) {
    try {
      var value = buffered.start(index);
      return (typeof value === 'number' && isFinite(value)) ? value : null;
    } catch (error) {
      note(error);
      return null;
    }
  }

  function rangeEnd(buffered, index) {
    try {
      var value = buffered.end(index);
      return (typeof value === 'number' && isFinite(value)) ? value : null;
    } catch (error) {
      note(error);
      return null;
    }
  }

  /* Зажим целевой секунды в ближайший буферизованный диапазон.
     В дыре между диапазонами побеждает ближайшая граница; при
     равном расстоянии — конец предыдущего (не требует догрузки). */
  function clampToBuffered(buffered, target) {
    var best = null;
    var bestDistance = Infinity;
    var i;
    for (i = 0; i < buffered.length; i++) {
      var start = rangeStart(buffered, i);
      var end = rangeEnd(buffered, i);
      if (start === null || end === null || end < start) { continue; }
      if (target >= start && target <= end) { return target; }
      var candidate = target < start ? start : end;
      var distance = Math.abs(candidate - target);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    }
    return best;
  }

  /* Диапазон, который сейчас играет; если currentTime вне всех
     диапазонов — ближайший. */
  function pickBufferedRange(buffered, current) {
    var best = null;
    var bestDistance = Infinity;
    var i;
    for (i = 0; i < buffered.length; i++) {
      var start = rangeStart(buffered, i);
      var end = rangeEnd(buffered, i);
      if (start === null || end === null || end < start) { continue; }
      if (current >= start && current <= end) {
        return { start: start, end: end };
      }
      var distance = current < start ? start - current : current - end;
      if (distance < bestDistance) {
        bestDistance = distance;
        best = { start: start, end: end };
      }
    }
    return best;
  }

  /* --- метаданные качества (roadmap §19) ------------------------- */

  var AUDIO_CODEC_PREFIXES = ['mp4a', 'ac-3', 'ec-3', 'opus', 'flac',
    'dts', 'mp3', 'alac', 'vorbis'];
  var VIDEO_CODEC_PREFIXES = ['avc1', 'avc3', 'hvc1', 'hev1', 'vp8',
    'vp9', 'av01', 'mp4v', 'dvh1', 'dvhe'];

  function finiteNumber(value) {
    if (typeof value === 'number' && isFinite(value)) { return value; }
    if (typeof value === 'string' && value) {
      var parsed = parseInt(value, 10);
      if (isFinite(parsed)) { return parsed; }
    }
    return null;
  }

  function codecKind(codec) {
    var lower = String(codec).toLowerCase();
    var i;
    for (i = 0; i < AUDIO_CODEC_PREFIXES.length; i++) {
      if (lower.indexOf(AUDIO_CODEC_PREFIXES[i]) === 0) { return 'audio'; }
    }
    for (i = 0; i < VIDEO_CODEC_PREFIXES.length; i++) {
      if (lower.indexOf(VIDEO_CODEC_PREFIXES[i]) === 0) { return 'video'; }
    }
    return '';
  }

  /* Запасной разбор attrs.CODECS, если вендор не заполнил
     level.videoCodec/level.audioCodec (или уровень подделан тестом). */
  function codecFromAttrs(attrs, kind) {
    var raw = attrs && attrs.CODECS;
    if (typeof raw !== 'string' || !raw) { return null; }
    var parts = raw.split(/[ ,]+/);
    var i;
    for (i = 0; i < parts.length; i++) {
      if (parts[i] && codecKind(parts[i]) === kind) { return parts[i]; }
    }
    return null;
  }

  function create(video, hooks) {
    var h = hooks || {};
    var hls = null;
    var generation = 0;
    var destroyed = false;
    var currentUrl = '';
    var pendingSeek = 0;
    var networkAttempts = 0;
    var mediaAttempts = 0;
    var videoAttempts = 0;
    var retryTimer = 0;
    var videoBound = false;
    var prefetch = null;
    var prefetchRequested = false;
    var prefetchEnabled = true;
    var degraded = false;

    function notify(name, info) {
      var fn = h[name];
      if (typeof fn !== 'function') { return; }
      try { fn(info || {}); } catch (error) { note(error); }
    }

    /* currentLevel — уровень играющего буферизованного фрагмента
       (-1, пока такого нет); loadLevel — выбранный/загружаемый.
       Для трея до старта воспроизведения полезнее второй. */
    function currentLevelIndex() {
      if (!hls) { return -1; }
      var current = -1;
      try {
        if (typeof hls.currentLevel === 'number') { current = hls.currentLevel; }
      } catch (currentError) { note(currentError); }
      if (current >= 0) { return current; }
      try {
        if (typeof hls.loadLevel === 'number' && hls.loadLevel >= 0) {
          return hls.loadLevel;
        }
      } catch (loadLevelError) { note(loadLevelError); }
      return -1;
    }

    function audioTrackInfo(track, index) {
      if (!track) { return null; }
      var attrs = track.attrs || {};
      var codec = (typeof track.audioCodec === 'string' && track.audioCodec) ?
        track.audioCodec : codecFromAttrs(attrs, 'audio');
      var bitrate = finiteNumber(track.bitrate);
      if (bitrate === null) { bitrate = finiteNumber(attrs['AVERAGE-BANDWIDTH']); }
      if (bitrate === null) { bitrate = finiteNumber(attrs.BANDWIDTH); }
      return {
        index: index,
        name: (typeof track.name === 'string') ? track.name : '',
        lang: (typeof track.lang === 'string') ? track.lang : '',
        codec: codec,
        bitrate: bitrate
      };
    }

    function readAudioTracks() {
      var out = [];
      if (!hls) { return out; }
      var tracks = null;
      try { tracks = hls.audioTracks; } catch (tracksError) { note(tracksError); }
      if (!tracks || typeof tracks.length !== 'number') { return out; }
      var i;
      for (i = 0; i < tracks.length; i++) {
        var info = audioTrackInfo(tracks[i], i);
        if (info) { out.push(info); }
      }
      return out;
    }

    function selectedAudioTrack() {
      if (!hls) { return null; }
      var selected = -1;
      try {
        if (typeof hls.audioTrack === 'number') { selected = hls.audioTrack; }
      } catch (audioTrackError) { note(audioTrackError); }
      if (selected < 0) { return null; }
      var tracks = readAudioTracks();
      if (selected >= tracks.length) { return null; }
      return tracks[selected];
    }

    function levels() {
      var out = [];
      if (!hls) { return out; }
      var list = null;
      try { list = hls.levels; } catch (levelsError) { note(levelsError); return out; }
      if (!list || typeof list.length !== 'number') { return out; }

      var current = currentLevelIndex();
      /* Отдельная аудиодорожка — единственный источник audioBitrate:
         у muxed TS битрейта только аудио в манифесте нет. */
      var audio = selectedAudioTrack();
      var i;
      for (i = 0; i < list.length; i++) {
        var level = list[i] || {};
        var attrs = level.attrs || {};
        var width = finiteNumber(level.width);
        var height = finiteNumber(level.height);
        if (width === null || height === null) {
          var match = String(attrs.RESOLUTION || '').match(/^(\d+)x(\d+)$/);
          if (match) {
            if (width === null) { width = parseInt(match[1], 10); }
            if (height === null) { height = parseInt(match[2], 10); }
          }
        }
        var bitrate = finiteNumber(level.bitrate);
        if (bitrate === null) { bitrate = finiteNumber(attrs['AVERAGE-BANDWIDTH']); }
        if (bitrate === null) { bitrate = finiteNumber(attrs.BANDWIDTH); }

        var videoCodec = (typeof level.videoCodec === 'string' && level.videoCodec) ?
          level.videoCodec : codecFromAttrs(attrs, 'video');
        var audioCodec = (typeof level.audioCodec === 'string' && level.audioCodec) ?
          level.audioCodec : codecFromAttrs(attrs, 'audio');
        var audioBitrate = null;
        if (audio) {
          if (!audioCodec) { audioCodec = audio.codec; }
          audioBitrate = audio.bitrate;
        }

        out.push({
          index: i,
          width: width,
          height: height,
          bitrate: bitrate,
          videoCodec: videoCodec,
          audioCodec: audioCodec,
          audioBitrate: audioBitrate,
          name: (typeof level.name === 'string' && level.name) ? level.name : null,
          current: i === current
        });
      }
      return out;
    }

    function mediaInfo() {
      var autoLevel = false;
      if (hls) {
        try { autoLevel = !!hls.autoLevelEnabled; } catch (autoError) { note(autoError); }
      }
      /* Дорожки читаем один раз, чтобы audioTrack был тем же
         объектом, что и запись в audioTracks. */
      var tracks = readAudioTracks();
      var audioTrack = null;
      if (hls) {
        var selected = -1;
        try {
          if (typeof hls.audioTrack === 'number') { selected = hls.audioTrack; }
        } catch (audioTrackError) { note(audioTrackError); }
        if (selected >= 0 && selected < tracks.length) {
          audioTrack = tracks[selected];
        }
      }
      return {
        currentLevel: currentLevelIndex(),
        autoLevel: autoLevel,
        audioTrack: audioTrack,
        audioTracks: tracks
      };
    }

    function buildConfig() {
      var config = {
        enableWorker: HLS_CONFIG.enableWorker,
        debug: HLS_CONFIG.debug,
        manifestLoadingRetryDelay: HLS_CONFIG.manifestLoadingRetryDelay,
        maxMaxBufferLength: degraded ? BUFFER_FALLBACK_SECONDS : HLS_CONFIG.maxMaxBufferLength,
        maxBufferSize: degraded ? BUFFER_FALLBACK_BYTES : HLS_CONFIG.maxBufferSize,
        liveBackBufferLength: degraded ? BUFFER_FALLBACK_SECONDS :
          HLS_CONFIG.liveBackBufferLength
      };
      if (prefetch && prefetchEnabled && canCustomLoad()) {
        config.fLoader = makeFragmentLoader(prefetch);
        config.pLoader = makePlaylistLoader(prefetch);
      }
      return config;
    }

    function canCustomLoad() {
      var Ctor = root.Hls;
      return !!(Ctor && Ctor.DefaultConfig &&
        typeof Ctor.DefaultConfig.loader === 'function');
    }

    function createPrefetch() {
      if (!prefetchEnabled) { return null; }
      var factory = root.OrbitPrefetch;
      if (!factory || typeof factory.create !== 'function') { return null; }
      try {
        return factory.create({
          maxParallel: PREFETCH_PARALLEL,
          cacheBytes: PREFETCH_CACHE_BYTES
        });
      } catch (createError) {
        note(createError);
        return null;
      }
    }

    function installLoader() {
      if (!prefetch || !prefetchEnabled || !hls || !hls.config) { return; }
      if (!canCustomLoad()) { return; }
      if (!hls.config.fLoader) {
        hls.config.fLoader = makeFragmentLoader(prefetch);
      }
      if (!hls.config.pLoader) {
        hls.config.pLoader = makePlaylistLoader(prefetch);
      }
    }

    function ensurePrefetch() {
      if (prefetch || !prefetchEnabled) { return prefetch; }
      if (root.OrbitPrefetch) {
        prefetch = createPrefetch();
        installLoader();
        return prefetch;
      }
      if (!prefetchRequested) {
        prefetchRequested = true;
        loadPrefetch(function () {
          if (destroyed || !prefetchEnabled) { return; }
          prefetch = createPrefetch();
          installLoader();
        });
      }
      return prefetch;
    }

    function clearPrefetch() {
      if (!prefetch || typeof prefetch.clear !== 'function') { return; }
      try { prefetch.clear(); } catch (clearError) { note(clearError); }
    }

    /* Нехватка памяти/буфера: один раз ужимаем потолки до проверенных
       40 c / 40e6, выключаем prefetch и снимаем fLoader. Текущий
       инстанс продолжает играть, перезапуски строятся уже дешёвыми. */
    function degrade(details) {
      var first = !degraded;
      degraded = true;
      if (hls && hls.config) {
        if (hls.config.maxMaxBufferLength > BUFFER_FALLBACK_SECONDS) {
          hls.config.maxMaxBufferLength = BUFFER_FALLBACK_SECONDS;
        }
        if (hls.config.maxBufferSize > BUFFER_FALLBACK_BYTES) {
          hls.config.maxBufferSize = BUFFER_FALLBACK_BYTES;
        }
        if (hls.config.liveBackBufferLength > BUFFER_FALLBACK_SECONDS) {
          hls.config.liveBackBufferLength = BUFFER_FALLBACK_SECONDS;
        }
        hls.config.fLoader = null;
        hls.config.pLoader = null;
      }
      if (first) {
        prefetchEnabled = false;
        clearPrefetch();
        note('буфер ужат до 40 c / 40 MB: ' + (details || 'mediaError'));
      }
    }

    function feedPrefetch(data) {
      if (!prefetch || !prefetchEnabled || destroyed) { return; }
      var details = data && data.details;
      var fragments = details && details.fragments;
      if (!fragments || !fragments.length) { return; }

      var current = 0;
      if (video && typeof video.currentTime === 'number' && isFinite(video.currentTime)) {
        current = video.currentTime;
      }
      var live = !!details.live;
      var floor = current - 5;
      var horizon = current + PREFETCH_AHEAD_SECONDS;
      var i;
      var hasTimedStart = false;
      var start;

      for (i = 0; i < fragments.length; i++) {
        start = fragments[i] && fragments[i].start;
        if (typeof start === 'number' && isFinite(start) && start > 0) {
          hasTimedStart = true;
          break;
        }
      }

      var urls = [];
      for (i = 0; i < fragments.length && urls.length < PREFETCH_MAX_URLS; i++) {
        var frag = fragments[i];
        if (!frag || typeof frag.url !== 'string' || !frag.url) { continue; }
        start = frag.start;
        /* VOD: только окно вперёд; живой window и так короткий. */
        if (!live && hasTimedStart && typeof start === 'number' && isFinite(start) &&
            (start < floor || start > horizon)) {
          continue;
        }
        urls.push(frag.url);
      }
      if (!urls.length) { return; }
      try { prefetch.add(urls); } catch (addError) { note(addError); }
    }

    function onLevelUpdated(inst, myGeneration, data) {
      if (destroyed || inst !== hls || myGeneration !== generation) { return; }
      ensurePrefetch();
      feedPrefetch(data);
    }

    function onVideoError() {
      if (destroyed || !hls) { return; }
      var code = (video && video.error) ? video.error.code : 0;
      if (videoAttempts < VIDEO_RETRIES) {
        videoAttempts++;
        notify('onRecover', {
          kind: 'video',
          attempt: videoAttempts,
          delay: VIDEO_RESTART_MS,
          details: 'video.error code=' + code
        });
        restartForVideoError();
        return;
      }
      fatal({
        type: 'videoError',
        details: 'video.error code=' + code,
        message: 'медиаэлемент сообщил об ошибке'
      });
    }

    /* Полный перезапуск после сбоя элемента: старый hls гасим сразу,
       новый инстанс поднимаем с тем же currentUrl через паузу. */
    function restartForVideoError() {
      var myGeneration = generation;
      dropInstance();
      retryTimer = root.setTimeout(function () {
        retryTimer = 0;
        if (destroyed || myGeneration !== generation || !currentUrl) { return; }
        start();
      }, VIDEO_RESTART_MS);
    }

    /* Здоровая сессия (эфир идёт дольше VIDEO_HEALTHY_SECONDS) снимает
       усталость от прошлых попыток: один платформенный сбой декодера не
       должен копиться через минуту успешного показа. Ранние отказы порог
       не переходят и бюджет по-прежнему исчерпывают. */
    function onHealthyTick() {
      if (destroyed || !video) { return; }
      var t = video.currentTime;
      if (!(typeof t === 'number' && isFinite(t) && t >= VIDEO_HEALTHY_SECONDS)) { return; }
      networkAttempts = 0;
      mediaAttempts = 0;
      videoAttempts = 0;
    }

    function bindVideoError() {
      if (videoBound || !video || typeof video.addEventListener !== 'function') { return; }
      video.addEventListener('error', onVideoError, false);
      video.addEventListener('timeupdate', onHealthyTick, false);
      videoBound = true;
    }

    function unbindVideoError() {
      if (!videoBound || !video || typeof video.removeEventListener !== 'function') {
        videoBound = false;
        return;
      }
      video.removeEventListener('error', onVideoError, false);
      video.removeEventListener('timeupdate', onHealthyTick, false);
      videoBound = false;
    }

    function cancelRetry() {
      if (!retryTimer) { return; }
      root.clearTimeout(retryTimer);
      retryTimer = 0;
    }

    function dropInstance() {
      unbindVideoError();
      var inst = hls;
      hls = null;
      if (!inst) { return; }
      try { inst.destroy(); } catch (error) { note(error); }
    }

    function clearAll() {
      cancelRetry();
      dropInstance();
      clearPrefetch();
      currentUrl = '';
      pendingSeek = 0;
    }

    function fatal(info) {
      dropInstance();
      cancelRetry();
      clearPrefetch();
      currentUrl = '';
      pendingSeek = 0;
      notify('onFatal', info);
    }

    function requestPlay() {
      if (!video || typeof video.play !== 'function') { return false; }
      try {
        var playing = video.play();
        if (playing && typeof playing.then === 'function') {
          playing.then(null, function (reason) {
            notify('onPlayRejected', {
              type: 'playRejected',
              details: String(reason || ''),
              message: 'video.play() отклонён'
            });
          });
        }
        return true;
      } catch (playError) {
        note(playError);
        notify('onPlayRejected', {
          type: 'playRejected',
          details: String(playError && playError.message ? playError.message : playError),
          message: 'video.play() бросил исключение'
        });
        return false;
      }
    }

    function onParsed(inst, myGeneration) {
      if (destroyed || inst !== hls || myGeneration !== generation) { return; }
      var seek = pendingSeek;
      pendingSeek = 0;
      /* Live-плейлист (duration === Infinity) перезапускаем у края
         эфира: старый currentTime после нового MediaSource — дыра
         в буфере. Seek применяем только к VOD с конечной длительностью. */
      if (seek > 0 && isFinite(video.duration) && seek < video.duration) {
        try { video.currentTime = seek; } catch (seekError) { note(seekError); }
      }
      requestPlay();
    }

    function start() {
      var Ctor = root.Hls;
      if (typeof Ctor !== 'function') {
        fatal({ type: 'engine', details: 'window.Hls', message: 'hls.js не загрузился' });
        return;
      }
      ensurePrefetch();
      var config = buildConfig();
      var inst;
      try {
        inst = new Ctor(config);
      } catch (constructError) {
        fatal({
          type: 'engine',
          details: String(constructError && constructError.message ? constructError.message : constructError),
          message: 'hls.js не запустился'
        });
        return;
      }
      hls = inst;
      var myGeneration = generation;
      try {
        inst.on(Ctor.Events.ERROR, function (event, data) {
          onHlsError(inst, myGeneration, data);
        });
        inst.on(Ctor.Events.MANIFEST_PARSED, function () {
          onParsed(inst, myGeneration);
        });
        if (Ctor.Events.LEVEL_UPDATED) {
          inst.on(Ctor.Events.LEVEL_UPDATED, function (event, data) {
            onLevelUpdated(inst, myGeneration, data);
          });
        }
      } catch (wireError) {
        note(wireError);
      }
      bindVideoError();
      try {
        inst.attachMedia(video);
      } catch (attachError) {
        fatal({
          type: 'attach',
          details: String(attachError && attachError.message ? attachError.message : attachError),
          message: 'MSE не смог прикрепиться к video'
        });
        return;
      }
      try {
        inst.loadSource(currentUrl);
      } catch (sourceError) {
        fatal({
          type: 'source',
          details: String(sourceError && sourceError.message ? sourceError.message : sourceError),
          message: 'hls.js не принял адрес потока'
        });
      }
    }

    function scheduleNetworkRestart(data) {
      var delay = NETWORK_BACKOFF_MS * networkAttempts;
      var myGeneration = generation;
      /* Битый пайплайн гасим сразу, чтобы он не сыпал ошибками,
         пока идёт пауза перед чистой попыткой. */
      dropInstance();
      notify('onRecover', {
        kind: 'network',
        attempt: networkAttempts,
        delay: delay,
        details: (data && data.details) || ''
      });
      retryTimer = root.setTimeout(function () {
        retryTimer = 0;
        if (destroyed || myGeneration !== generation || !currentUrl) { return; }
        start();
      }, delay);
    }

    function onHlsError(inst, myGeneration, data) {
      if (destroyed || inst !== hls || myGeneration !== generation || !data) { return; }
      if (data.type === 'mediaError') { degrade(data.details || ''); }
      if (!data.fatal) {
        notify('onNonFatal', {
          type: data.type || 'other',
          details: data.details || '',
          reason: data.reason || ''
        });
        return;
      }
      if (data.type === 'networkError' && networkAttempts < NETWORK_RETRIES) {
        networkAttempts++;
        scheduleNetworkRestart(data);
        return;
      }
      if (data.type === 'mediaError' && mediaAttempts < MEDIA_RETRIES) {
        mediaAttempts++;
        try {
          inst.recoverMediaError();
          notify('onRecover', {
            kind: 'media',
            attempt: mediaAttempts,
            delay: 0,
            details: data.details || ''
          });
          return;
        } catch (recoverError) {
          note(recoverError);
        }
      }
      fatal({
        type: data.type || 'other',
        details: data.details || '',
        reason: data.reason || '',
        message: 'hls.js: ' + (data.details || data.type || 'fatal')
      });
    }

    function play(url, options) {
      var opts = options || {};
      var seek = (typeof opts.startTime === 'number' && isFinite(opts.startTime) &&
        opts.startTime > 0) ? opts.startTime : 0;

      if (!video) {
        notify('onFatal', {
          type: 'engine',
          details: 'video',
          message: 'нет элемента video'
        });
        return false;
      }
      if (!url) {
        notify('onFatal', {
          type: 'source',
          details: 'url',
          message: 'пустой адрес потока'
        });
        return false;
      }
      if (!supported()) {
        notify('onFatal', {
          type: 'unsupported',
          details: 'MediaSource',
          message: 'MediaSource или H.264/AAC недоступны на этом ТВ'
        });
        return false;
      }

      destroyed = false;
      generation++;
      cancelRetry();
      dropInstance();
      currentUrl = String(url);
      pendingSeek = seek;
      networkAttempts = 0;
      mediaAttempts = 0;
      videoAttempts = 0;

      if (root.Hls) { ensurePrefetch(); start(); return true; }

      var myGeneration = generation;
      loadVendor(function (error, ctor) {
        if (destroyed || myGeneration !== generation) { return; }
        if (error || !ctor) {
          fatal({
            type: 'engine',
            details: String(error && error.message ? error.message : 'window.Hls'),
            message: String(error && error.message ? error.message : 'hls.js не загрузился')
          });
          return;
        }
        start();
      });
      ensurePrefetch();
      return true;
    }

    function stop() {
      generation++;
      clearAll();
    }

    function destroy() {
      destroyed = true;
      generation++;
      clearAll();
      /* destroy — это смена канала/выход, а не retry того же потока:
         следующий канал снова получает 120 c и prefetch. */
      degraded = false;
      prefetchEnabled = true;
    }

    function active() { return !!hls; }

    function url() { return currentUrl; }

    function pause() {
      if (!video || typeof video.pause !== 'function') { return false; }
      try {
        video.pause();
        return true;
      } catch (pauseError) {
        note(pauseError);
        return false;
      }
    }

    function resume() {
      return requestPlay();
    }

    function isPaused() {
      if (!video) { return true; }
      return !!video.paused;
    }

    function seekTo(seconds) {
      if (!video) { return false; }
      var target = (typeof seconds === 'number') ? seconds : parseFloat(seconds);
      if (!isFinite(target)) { return false; }
      var buffered = video.buffered;
      if (!buffered || !buffered.length) { return false; }
      var clamped = clampToBuffered(buffered, target);
      if (clamped === null) { return false; }
      try {
        video.currentTime = clamped;
        return true;
      } catch (seekError) {
        note(seekError);
        return false;
      }
    }

    function goLive() {
      var info = buffer();
      if (!info) { return false; }
      var margin = Math.min(0.5, info.span / 2);
      var target = info.end - margin;
      if (target < info.start) { target = info.start; }
      return seekTo(target);
    }

    function buffer() {
      if (!video) { return null; }
      var buffered = video.buffered;
      if (!buffered || !buffered.length) { return null; }
      var current = 0;
      if (typeof video.currentTime === 'number' && isFinite(video.currentTime)) {
        current = video.currentTime;
      }
      var range = pickBufferedRange(buffered, current);
      if (!range) { return null; }
      var inside = current >= range.start && current <= range.end;
      return {
        start: range.start,
        end: range.end,
        current: current,
        ahead: inside ? Math.max(0, range.end - current) : 0,
        span: Math.max(0, range.end - range.start)
      };
    }

    function canTimewarp() {
      var info = buffer();
      return !!info && info.span >= TIMEWARP_MIN_SPAN;
    }

    return {
      play: play,
      stop: stop,
      destroy: destroy,
      active: active,
      url: url,
      pause: pause,
      resume: resume,
      isPaused: isPaused,
      seekTo: seekTo,
      goLive: goLive,
      buffer: buffer,
      canTimewarp: canTimewarp,
      levels: levels,
      mediaInfo: mediaInfo
    };
  }

  root.OrbitMsePlayer = {
    version: HLS_VERSION,
    vendorUrl: VENDOR_URL,
    prefetchUrl: PREFETCH_URL,
    codec: MSE_CODEC,
    handles: handles,
    supported: supported,
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
