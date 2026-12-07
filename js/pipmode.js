/* ============================================================
   Potato IPTV — player behaviour: leave-the-player modes, corner
   mini-player (PIP) and app quit semantics (js/pipmode.js)
   ------------------------------------------------------------
   ES5 only, Chromium 38, no dependencies, one global: OrbitPip.

   Что делает модуль
   -----------------
   1. Решает, что происходит с живым каналом, когда зритель уходит
      с экрана плеера в меню (панель каналов, лендинг, гид — решает
      вызывающий код):
        leaveBehavior = 'pause'  — поток ставится на паузу;
        leaveBehavior = 'pip'    — тот же #video-wrap сжимается в угол
                                   поверх меню и звучит на -50 %.
      Второго <video> не создаётся никогда: мини-плеер — это
      transform того же элемента. Настройка переживает перезапуск
      (localStorage orbit.leave).

   2. quitApp() — семантика выхода из приложения для крестика панели:
        OrbitPlatform.exit()  ->  Luna applicationManager/close  ->
        window.close()`.
      Функция возвращает имя сработавшей стратегии, чтобы app.js мог
      показать подсказку, если не сработала ни одна.

   3. Анимация: уход в угол — 240 ms cubic-bezier, возврат — родной
      кроссфейд экрана (.screen, 180 ms). Никаких бесконечных
      анимаций, только transform.

   Состояния (см. docs/design/PLAYER-BEHAVIOR.md)
   ---------------------------------------------
        attached --leavePlayer()--> away (paused | pip)
        away     --returnToPlayer()--> attached (звук восстановлен)
        away     --abort()--------> attached (без намерения продолжить)

   Границы
   -------
   - PIP включается только для играющего потока: пауза, карточка
     ошибки и отсутствие <video> оставляют экран как есть.
   - Громкость: base запоминается один раз, applied = base * 0.5;
     повторный уход не делит её ещё раз. muted не трогаем: если звук
     выключен, мини-плеер тоже молчит; на возврате base возвращается.
   - Если разметки (#screen-player / #video-wrap) нет, PIP честно
     деградирует в паузу (reason: 'no-elements').
   - На нативном видеоплейне webOS некоторых прошивок видео живёт
     в отдельном слое и может не масштабироваться CSS-transform'ом.
     Это ограничение железа, не модуля: документированный фолбэк —
     переключить поведение на 'pause'. MSE-путь (hls.js/MediaSource)
     масштабируется как обычный DOM-слой.

   API
   ---
     OrbitPip.create(options) -> controller (для тестов и встраивания)
     controller.leavePlayer({errorMode}) -> результат ухода
     controller.returnToPlayer()          -> результат возврата
     controller.abort()                   -> аварийный возврат
     controller.behavior() / setBehavior('pause'|'pip')
     controller.corner() / setCorner('br'|'bl'|'tr'|'tl')
     controller.geometry()                -> раскладка мини-плеера
     controller.isPipActive()             -> Boolean
     controller.quitApp({...})            -> 'platform.exit'|'luna.close'|
                                             'window.close'|'none'

   Те же методы есть на самом OrbitPip — они работают с реальными
   window/document и создаются лениво.

   Настройки (localStorage): orbit.leave, orbit.pip.corner.
   ============================================================ */

(function (global) {
  'use strict';

  var BEHAVIOR_KEY = 'orbit.leave';
  var CORNER_KEY = 'orbit.pip.corner';

  var STYLE_ID = 'orbit-pip-style';
  var PIP_CLASS = 'orbit-pip';
  var SCREEN_ID = 'screen-player';
  var WRAP_ID = 'video-wrap';
  var VIDEO_ID = 'video';

  /* Дизайн-бокс #stage: 1920x1080, JS масштабирует его под окно,
     поэтому геометрия мини-плеера задана в этих же координатах. */
  var STAGE_W = 1920;
  var STAGE_H = 1080;
  var PIP_WIDTH = 480;       /* 1920 / 4 -> scale 0.25 */
  var PIP_MARGIN = 48;       /* safe-area отступ, дизайн-px */
  var PIP_RATIO = 0.5;       /* ровно -50 % громкости */
  var PIP_FADE_MS = 240;     /* длительность ухода в угол */

  var CLOSE_URI = 'luna://com.webos.applicationManager/close';
  var APP_ID = 'com.orbit.iptv';

  var CORNERS = {br: true, bl: true, tr: true, tl: true};

  /* Стили инжектируются один раз: css/style.css не редактируется
     (файл принадлежит другой полосе), а класс должен жить ровно
     столько, сколько длится мини-плеер. z-index 4 выше панели
     (2), ниже карточки ошибки (24), лотков (40) и OLED-затемнения
     (45) — мини-плеер не перекрывает ни одну модальную поверхность. */
  var STYLE_TEXT =
    '#screen-player.' + PIP_CLASS + '{' +
      'opacity:1;visibility:visible;z-index:4;background:transparent;' +
      'pointer-events:none;-webkit-transition:none;transition:none}' +
    '#screen-player.' + PIP_CLASS + ' .hdr,' +
    '#screen-player.' + PIP_CLASS + ' .ctlbar,' +
    '#screen-player.' + PIP_CLASS + ' .hdiv,' +
    '#screen-player.' + PIP_CLASS + ' .tray,' +
    '#screen-player.' + PIP_CLASS + ' .twbar{display:none}' +
    '#screen-player.' + PIP_CLASS + ' #video-wrap{' +
      '-webkit-transform-origin:0 0;transform-origin:0 0;' +
      '-webkit-transition:-webkit-transform ' + PIP_FADE_MS + 'ms cubic-bezier(0.2,0.7,0.3,1);' +
      'transition:transform ' + PIP_FADE_MS + 'ms cubic-bezier(0.2,0.7,0.3,1);' +
      'box-shadow:0 0 0 8px rgba(242,229,204,0.22)}';

  /* ------------------------------------------------------------
     мелкие помощники (ES5, без Array.forEach — он есть в Chromium 38,
     но модуль держим на минимуме зависимостей от DOM)
     ------------------------------------------------------------ */

  function hasOwn(object, key) {
    return !!object && Object.prototype.hasOwnProperty.call(object, key);
  }

  function note(win, error) {
    if (error && win && win.ORBIT_DEBUG && win.console &&
        typeof win.console.log === 'function') {
      win.console.log('orbit:', error);
    }
    return null;
  }

  function clamp01(value) {
    if (typeof value !== 'number' || !isFinite(value)) { return 0; }
    if (value < 0) { return 0; }
    if (value > 1) { return 1; }
    return value;
  }

  /* Громкость элемента. Нет видео — считаем дефолт HTMLMediaElement. */
  function mediaVolume(video) {
    if (!video || typeof video.volume !== 'number') { return 1; }
    return clamp01(video.volume);
  }

  function safeStorage(win) {
    try {
      return (win && win.localStorage) ? win.localStorage : null;
    } catch (error) {
      return note(win, error);
    }
  }

  function readItem(storage, key) {
    if (!storage || typeof storage.getItem !== 'function') { return null; }
    try {
      return storage.getItem(key);
    } catch (error) {
      return null;
    }
  }

  function writeItem(storage, key, value) {
    if (!storage || typeof storage.setItem !== 'function') { return false; }
    try {
      storage.setItem(key, String(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function elementById(doc, id) {
    if (!doc || typeof doc.getElementById !== 'function') { return null; }
    try {
      return doc.getElementById(id);
    } catch (error) {
      return null;
    }
  }

  function hasClass(el, name) {
    return !!(el && el.classList &&
      typeof el.classList.contains === 'function' &&
      el.classList.contains(name));
  }

  function addClass(el, name) {
    if (!el || !el.classList || typeof el.classList.add !== 'function') { return; }
    if (!hasClass(el, name)) { el.classList.add(name); }
  }

  function removeClass(el, name) {
    if (!el || !el.classList || typeof el.classList.remove !== 'function') { return; }
    if (hasClass(el, name)) { el.classList.remove(name); }
  }

  /* Чтение layout-свойства заставляет браузер пересчитать стили.
     Без этого переход из полного экрана в угол мог не запуститься:
     класс и transform ставятся в одном кадре. */
  function flushLayout(el) {
    if (el && typeof el.offsetWidth === 'number') { return el.offsetWidth; }
    return 0;
  }

  function transformText(box) {
    return 'translate3d(' + box.x + 'px, ' + box.y + 'px, 0) scale(' + box.scale + ')';
  }

  /* ------------------------------------------------------------
     выход из приложения
     ------------------------------------------------------------ */

  function closeWindow(win) {
    if (!win || typeof win.close !== 'function') { return false; }
    try {
      win.close();
      return true;
    } catch (error) {
      note(win, error);
      return false;
    }
  }

  function lunaReady(luna) {
    if (!luna || typeof luna.request !== 'function') { return false; }
    try {
      /* OrbitLuna.available — живой getter: мост мог появиться позже. */
      return luna.available !== false;
    } catch (error) {
      return false;
    }
  }

  /* Стратегии именно в этом порядке (требование оператора):
       1. OrbitPlatform.exit(), если прошивка/порт её предоставляет;
       2. Luna applicationManager/close, если есть рабочий мост;
       3. window.close() — документированный LG путь.
     Возвращает имя стратегии, которая реально была вызвана. Если
     Luna приняла запрос, но сервис ответил отказом, асинхронный
     onFail всё равно уводит в window.close(). */
  function quitApp(options) {
    var opts = options || {};
    var win = opts.window || global;
    var platform = hasOwn(opts, 'platform') ? opts.platform : (win && win.OrbitPlatform);
    var luna = hasOwn(opts, 'luna') ? opts.luna : (win && win.OrbitLuna);
    var appId = (typeof opts.appId === 'string' && opts.appId) ? opts.appId : APP_ID;

    if (platform && typeof platform.exit === 'function') {
      try {
        if (platform.exit() !== false) { return 'platform.exit'; }
      } catch (error) {
        note(win, error);
      }
    }

    if (lunaReady(luna)) {
      var syncFail = false;
      var handle = null;
      try {
        handle = luna.request(CLOSE_URI, {id: appId},
          function () { /* сервис принял закрытие — приложение уходит */ },
          function () { syncFail = true; closeWindow(win); });
      } catch (error2) {
        note(win, error2);
        handle = null;
      }
      if (syncFail) { return 'window.close'; }
      if (handle) { return 'luna.close'; }
    }

    return closeWindow(win) ? 'window.close' : 'none';
  }

  /* ------------------------------------------------------------
     контроллер
     ------------------------------------------------------------ */

  function create(options) {
    var opts = options || {};
    var win = opts.window || global || {};
    var doc = opts.document || (win ? win.document : null) || null;
    var storage = hasOwn(opts, 'storage') ? opts.storage : safeStorage(win);

    /* Явно выставленное значение важнее хранилища: setBehavior должен
       работать и на телевизоре, где localStorage молча отказал. */
    var chosenBehavior = '';
    var chosenCorner = '';

    var width = (typeof opts.width === 'number' && isFinite(opts.width) && opts.width > 0)
      ? Math.round(opts.width) : PIP_WIDTH;
    var margin = (typeof opts.margin === 'number' && isFinite(opts.margin) && opts.margin >= 0)
      ? Math.round(opts.margin) : PIP_MARGIN;

    var state = {
      pip: false,
      pausedByMenu: false,
      hasBase: false,
      baseVolume: 1
    };

    function videoEl() {
      if (hasOwn(opts, 'video')) { return opts.video; }
      return elementById(doc, VIDEO_ID);
    }

    function screenEl() {
      if (hasOwn(opts, 'screen')) { return opts.screen; }
      return elementById(doc, SCREEN_ID);
    }

    function wrapEl() {
      if (hasOwn(opts, 'wrap')) { return opts.wrap; }
      return elementById(doc, WRAP_ID);
    }

    /* ---------- настройки ---------- */

    function behavior() {
      if (chosenBehavior) { return chosenBehavior; }
      var raw = readItem(storage, BEHAVIOR_KEY);
      return (raw === 'pip') ? 'pip' : 'pause';
    }

    function setBehavior(value) {
      if (value !== 'pause' && value !== 'pip') { return behavior(); }
      chosenBehavior = value;
      writeItem(storage, BEHAVIOR_KEY, value);
      return value;
    }

    function corner() {
      if (chosenCorner) { return chosenCorner; }
      var raw = readItem(storage, CORNER_KEY);
      return hasOwn(CORNERS, raw) ? raw : 'br';
    }

    function setCorner(value) {
      if (!hasOwn(CORNERS, value)) { return corner(); }
      chosenCorner = value;
      writeItem(storage, CORNER_KEY, value);
      return value;
    }

    /* Раскладка в координатах #stage. Мини-плеер — ровно четверть
       ширины сцены (480x270), отступ safe-area 48 px с каждой стороны
       от выбранного угла. */
    function geometry() {
      var boxWidth = width;
      var boxHeight = Math.round(boxWidth * STAGE_H / STAGE_W);
      var where = corner();
      var x;
      var y;

      if (where === 'bl' || where === 'tl') {
        x = margin;
      } else {
        x = STAGE_W - boxWidth - margin;
      }
      if (where === 'tr' || where === 'tl') {
        y = margin;
      } else {
        y = STAGE_H - boxHeight - margin;
      }
      if (x < 0) { x = 0; }
      if (y < 0) { y = 0; }

      return {
        corner: where,
        x: x,
        y: y,
        width: boxWidth,
        height: boxHeight,
        scale: boxWidth / STAGE_W,
        margin: margin
      };
    }

    /* ---------- DOM ---------- */

    function injectStyle() {
      if (!doc || typeof doc.createElement !== 'function') { return false; }
      if (elementById(doc, STYLE_ID)) { return true; }
      var head = doc.head;
      if (!head && typeof doc.getElementsByTagName === 'function') {
        head = doc.getElementsByTagName('head')[0];
      }
      if (!head || typeof head.appendChild !== 'function') { return false; }
      var el = doc.createElement('style');
      el.id = STYLE_ID;
      el.type = 'text/css';
      el.textContent = STYLE_TEXT;
      head.appendChild(el);
      return true;
    }

    function applyPip(box) {
      var screen = screenEl();
      var wrap = wrapEl();
      injectStyle();
      addClass(screen, PIP_CLASS);
      if (wrap && wrap.style) {
        flushLayout(screen);
        var value = transformText(box);
        wrap.style.webkitTransformOrigin = '0 0';
        wrap.style.transformOrigin = '0 0';
        wrap.style.webkitTransform = value;
        wrap.style.transform = value;
      }
    }

    function clearPip() {
      var screen = screenEl();
      var wrap = wrapEl();
      removeClass(screen, PIP_CLASS);
      if (wrap && wrap.style) {
        wrap.style.webkitTransform = '';
        wrap.style.transform = '';
        wrap.style.webkitTransformOrigin = '';
        wrap.style.transformOrigin = '';
      }
    }

    function setVolume(video, value) {
      if (!video) { return false; }
      try {
        video.volume = clamp01(value);
        return true;
      } catch (error) {
        return note(win, error);
      }
    }

    function restoreBaseVolume(video) {
      var base = state.hasBase ? state.baseVolume : mediaVolume(video);
      setVolume(video, base);
      return base;
    }

    /* ---------- переходы ---------- */

    function pauseForMenu(video, result) {
      if (!video) {
        result.reason = 'no-video';
        return result;
      }
      try {
        video.pause();
      } catch (error) {
        note(win, error);
      }
      state.pausedByMenu = true;
      result.action = 'paused';
      result.pausedByMenu = true;
      result.volume = {base: mediaVolume(video), applied: mediaVolume(video)};
      return result;
    }

    function leavePlayer(extra) {
      var call = extra || {};
      var video = videoEl();
      var result = {
        behavior: behavior(),
        action: 'none',
        reason: '',
        wasPlaying: false,
        pausedByMenu: false,
        volume: {base: mediaVolume(video), applied: mediaVolume(video)},
        pip: false,
        geometry: null
      };

      if (!video) {
        result.reason = 'no-video';
        return result;
      }
      /* Карточка ошибки модальна: мёртвый поток не показываем в углу. */
      if (call.errorMode) {
        result.reason = 'error';
        return result;
      }
      if (video.paused || video.ended) {
        result.reason = 'not-playing';
        return result;
      }
      result.wasPlaying = true;

      /* Пока видео стояло в углу, настройку могли переключить на паузу:
         сначала возвращаем звук и полный кадр, затем честно пауза. */
      if (state.pip && result.behavior !== 'pip') {
        clearPip();
        restoreBaseVolume(video);
        state.pip = false;
        state.hasBase = false;
      }

      if (result.behavior === 'pip') {
        if (!screenEl() || !wrapEl()) {
          result.behavior = 'pause';
          result.reason = 'no-elements';
          return pauseForMenu(video, result);
        }
        result.geometry = geometry();
        if (!state.pip) {
          var base = mediaVolume(video);
          state.baseVolume = base;
          state.hasBase = true;
          setVolume(video, base * PIP_RATIO);
          state.pip = true;
        }
        state.pausedByMenu = false;
        applyPip(result.geometry);
        result.action = 'pip';
        result.pip = true;
        result.pausedByMenu = false;
        result.volume = {base: state.baseVolume, applied: mediaVolume(video)};
        return result;
      }

      return pauseForMenu(video, result);
    }

    function returnToPlayer() {
      var video = videoEl();
      var wasPip = state.pip;
      var wasPaused = state.pausedByMenu;
      var result = {
        restored: false,
        wasPip: wasPip,
        pausedByMenu: wasPaused,
        volume: mediaVolume(video)
      };

      if (state.pip) { clearPip(); }
      if (state.hasBase) {
        setVolume(video, state.baseVolume);
        result.restored = true;
      }
      state.pip = false;
      state.hasBase = false;
      state.pausedByMenu = false;
      result.volume = mediaVolume(video);
      if (wasPip) { result.restored = true; }
      return result;
    }

    function abort() {
      var result = returnToPlayer();
      result.pausedByMenu = false;
      result.aborted = true;
      return result;
    }

    return {
      behavior: behavior,
      setBehavior: setBehavior,
      corner: corner,
      setCorner: setCorner,
      geometry: geometry,
      leavePlayer: leavePlayer,
      returnToPlayer: returnToPlayer,
      abort: abort,
      isPipActive: function () { return state.pip; },
      quitApp: function (extra) {
        var copy = {};
        var key;
        if (extra) {
          for (key in extra) {
            if (hasOwn(extra, key)) { copy[key] = extra[key]; }
          }
        }
        if (!hasOwn(copy, 'window')) { copy.window = win; }
        return quitApp(copy);
      },
      keys: {behavior: BEHAVIOR_KEY, corner: CORNER_KEY},
      defaults: {
        corner: 'br',
        width: PIP_WIDTH,
        margin: PIP_MARGIN,
        ratio: PIP_RATIO,
        fadeMs: PIP_FADE_MS
      }
    };
  }

  /* ------------------------------------------------------------
     ленивый экземпляр для реального приложения
     ------------------------------------------------------------ */

  var singleton = null;

  function instance() {
    if (!singleton) {
      singleton = create({
        window: global,
        document: global ? global.document : null
      });
    }
    return singleton;
  }

  var OrbitPip = {
    create: create,
    quitApp: quitApp,
    behavior: function () { return instance().behavior(); },
    setBehavior: function (value) { return instance().setBehavior(value); },
    corner: function () { return instance().corner(); },
    setCorner: function (value) { return instance().setCorner(value); },
    geometry: function () { return instance().geometry(); },
    leavePlayer: function (options) { return instance().leavePlayer(options); },
    returnToPlayer: function () { return instance().returnToPlayer(); },
    abort: function () { return instance().abort(); },
    isPipActive: function () { return instance().isPipActive(); },
    keys: {behavior: BEHAVIOR_KEY, corner: CORNER_KEY},
    defaults: {
      corner: 'br',
      width: PIP_WIDTH,
      margin: PIP_MARGIN,
      ratio: PIP_RATIO,
      fadeMs: PIP_FADE_MS
    },
    closeUri: CLOSE_URI,
    appId: APP_ID
  };

  global.OrbitPip = OrbitPip;

}(window));
