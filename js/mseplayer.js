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
   этот файл не трогает вовсе.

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

   hooks (все необязательные):
     onFatal(info)      — hls.js сдался, скрипт не загрузился или MSE нет;
                          info = { type, details, reason, message }
     onNonFatal(info)   — hls.js сообщил о некритичной ошибке
     onRecover(info)    — модуль сам лечит поток: { kind:'network'|'media',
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
  var HLS_VERSION = '0.14.17';
  /* Ровно та строка, которую проверяли на телевизоре:
     MediaSource.isTypeSupported(...) === true. */
  var MSE_CODEC = 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"';
  var SCRIPT_TIMEOUT_MS = 20000;
  var NETWORK_RETRIES = 2;
  var NETWORK_BACKOFF_MS = 1000;
  var MEDIA_RETRIES = 1;

  /* Проверенная на устройстве конфигурация: без Web Worker
     (Chromium 38 его для hls.js не тянет) и без debug-лога. */
  var HLS_CONFIG = {
    enableWorker: false,
    debug: false,
    manifestLoadingRetryDelay: 1000
  };

  /* Одна загрузка vendor-скрипта на всё приложение. Очередь
     ожидающих — массив колбэков; null = никто не ждёт. */
  var vendorQueue = null;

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

  function create(video, hooks) {
    var h = hooks || {};
    var hls = null;
    var generation = 0;
    var destroyed = false;
    var currentUrl = '';
    var pendingSeek = 0;
    var networkAttempts = 0;
    var mediaAttempts = 0;
    var retryTimer = 0;
    var videoBound = false;

    function notify(name, info) {
      var fn = h[name];
      if (typeof fn !== 'function') { return; }
      try { fn(info || {}); } catch (error) { note(error); }
    }

    function onVideoError() {
      fatal({
        type: 'videoError',
        details: 'video.error',
        message: 'медиаэлемент сообщил об ошибке'
      });
    }

    function bindVideoError() {
      if (videoBound || !video || typeof video.addEventListener !== 'function') { return; }
      video.addEventListener('error', onVideoError, false);
      videoBound = true;
    }

    function unbindVideoError() {
      if (!videoBound || !video || typeof video.removeEventListener !== 'function') {
        videoBound = false;
        return;
      }
      video.removeEventListener('error', onVideoError, false);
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
      currentUrl = '';
      pendingSeek = 0;
    }

    function fatal(info) {
      dropInstance();
      cancelRetry();
      currentUrl = '';
      pendingSeek = 0;
      notify('onFatal', info);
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
      if (!video || typeof video.play !== 'function') { return; }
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
      } catch (playError) {
        note(playError);
        notify('onPlayRejected', {
          type: 'playRejected',
          details: String(playError && playError.message ? playError.message : playError),
          message: 'video.play() бросил исключение'
        });
      }
    }

    function start() {
      var Ctor = root.Hls;
      if (typeof Ctor !== 'function') {
        fatal({ type: 'engine', details: 'window.Hls', message: 'hls.js не загрузился' });
        return;
      }
      var inst;
      try {
        inst = new Ctor(HLS_CONFIG);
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

      if (root.Hls) { start(); return true; }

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
    }

    function active() { return !!hls; }

    function url() { return currentUrl; }

    return {
      play: play,
      stop: stop,
      destroy: destroy,
      active: active,
      url: url
    };
  }

  root.OrbitMsePlayer = {
    version: HLS_VERSION,
    vendorUrl: VENDOR_URL,
    codec: MSE_CODEC,
    handles: handles,
    supported: supported,
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
