/* ============================================================
   Potato IPTV — OLED care (js/oled.js)
   ------------------------------------------------------------
   Три защиты панели, как в телевизорах LG OLED:

   1. PIXEL SHIFT. Всё содержимое сцены (интерфейс и видео) живёт
      в одном слое #oled-shift. Раз в 2 минуты слой переезжает на
      2 px по квадратному циклу из 8 позиций. Сдвиг целочисленный,
      с медленным переходом 2.5 s — с дивана незаметен, но статичные
      логотипы каналов и элементы интерфейса не выжигают одну и ту
      же точку матрицы. Ориентиры: LG Screen Shift двигает картинку
      на 1–2 px каждые несколько минут; Philips Pixel Shift — до
      8 px; Screenly рекомендует цикл 2–4 px раз в 5 минут.
      Смещение намеренно маленькое: 1920x1080 апскейлится на 4K,
      поэтому 2 CSS px = 4 px матрицы.

   2. AUTO-DIM. Когда на экране статичная картинка (меню, гид,
      поиск, пауза, ошибка) и пульт не трогали:
        90 s  — затемнение 28%
        5 min — затемнение 55%
      Любая клавиша/мышь возвращает яркость за 0.35 s.

   3. SCREEN OFF. Через 20 минут бездействия на статичном экране
      слой становится полностью чёрным (чёрный пиксель OLED не
      светит — это и есть защита). Любая клавиша будит экран.
      Во время воспроизведения видео авто-димминг не работает:
      живая картинка не выгорает, а гасить её во время просмотра
      нельзя. Pixel shift при этом работает всегда.

   Модуль ничего не знает о логике приложения: экран определяется
   по классу .is-active, воспроизведение — по <video>. Настройка
   «Защита OLED» в app.js вызывает OrbitOled.setEnabled(false/true).
   ES5 only, Chromium 38: никаких CSS-переменных и стрелок.
   ============================================================ */

(function (global) {
  'use strict';

  var doc = global.document;

  /* квадратный цикл: 8 позиций, максимум ±2 px */
  var SHIFT_OFFSETS = [
    [0, 0], [2, 0], [2, 2], [0, 2],
    [-2, 2], [-2, 0], [-2, -2], [0, -2]
  ];
  var SHIFT_INTERVAL_MS = 120000;   /* 2 минуты */
  var TICK_MS = 5000;               /* проверка раз в 5 s — дёшево */
  var DIM_SOFT_MS = 90000;          /* 90 s  -> 28% */
  var DIM_DEEP_MS = 300000;         /* 5 min -> 55% */
  var SCREEN_OFF_MS = 1200000;      /* 20 min -> чёрный экран */

  var state = {
    enabled: true,
    started: false,
    level: 0,          /* 0 нет, 1 мягкое, 2 глубокое, 3 выключен */
    step: 0,
    lastShift: 0,
    lastActivity: 0
  };

  var wrapper = null;
  var dim = null;

  function now() {
    return (typeof Date.now === 'function') ? Date.now() : new Date().getTime();
  }

  function setClass(el, cls, on_) {
    if (!el || !el.classList) { return; }
    if (on_) {
      if (!el.classList.contains(cls)) { el.classList.add(cls); }
    } else {
      if (el.classList.contains(cls)) { el.classList.remove(cls); }
    }
  }

  /* ------------------------------------------------------------
     Слои. Все дети #stage переезжают в #oled-shift (один слой,
     который двигается целиком). #oled-dim — отдельный ребёнок
     #stage с бо́льшим z-index, поэтому затемняет и сдвинутый слой,
     и края, открывшиеся после сдвига.
     ------------------------------------------------------------ */
  function buildLayers() {
    var stage = doc.getElementById('stage');
    if (!stage) { return false; }

    wrapper = doc.getElementById('oled-shift');
    if (!wrapper) {
      wrapper = doc.createElement('div');
      wrapper.id = 'oled-shift';
      wrapper.className = 'oled-shift';
      while (stage.firstChild) {
        wrapper.appendChild(stage.firstChild);
      }
      stage.appendChild(wrapper);
    }

    dim = doc.getElementById('oled-dim');
    if (!dim) {
      dim = doc.createElement('div');
      dim.id = 'oled-dim';
      dim.className = 'oled-dim';
      dim.setAttribute('aria-hidden', 'true');
      var hint = doc.createElement('div');
      hint.className = 'oled-hint';
      hint.textContent = 'нажмите любую кнопку';
      dim.appendChild(hint);
      stage.appendChild(dim);
    }
    return true;
  }

  function moveTo(x, y) {
    if (!wrapper || !wrapper.style) { return; }
    var t = 'translate3d(' + x + 'px,' + y + 'px,0)';
    wrapper.style.webkitTransform = t;
    wrapper.style.transform = t;
  }

  function shiftNext() {
    state.step = (state.step + 1) % SHIFT_OFFSETS.length;
    var p = SHIFT_OFFSETS[state.step];
    moveTo(p[0], p[1]);
    state.lastShift = now();
  }

  function videoIsPlaying() {
    var v = doc.getElementById('video');
    var player = doc.getElementById('screen-player');
    if (!v || !player) { return false; }
    if (!player.classList || !player.classList.contains('is-active')) { return false; }
    if (v.paused || v.ended) { return false; }
    return v.readyState >= 2;
  }

  function applyLevel(level) {
    state.level = level;
    if (!dim || !dim.classList) { return; }
    setClass(dim, 'is-dim', level >= 1 && level < 3);
    setClass(dim, 'is-deep', level === 2);
    setClass(dim, 'is-off', level === 3);
  }

  function markActivity() {
    state.lastActivity = now();
    if (state.level !== 0) { applyLevel(0); }
  }

  function tick() {
    if (!state.enabled) { return; }
    var t = now();

    if (t - state.lastShift >= SHIFT_INTERVAL_MS) { shiftNext(); }

    /* живое видео — это активность: не диммируем картинку и не
       считаем её «простоем», иначе пауза после долгого просмотра
       мгновенно гасила бы экран */
    if (videoIsPlaying()) {
      state.lastActivity = t;
      if (state.level !== 0) { applyLevel(0); }
      return;
    }

    var idle = t - state.lastActivity;
    var level = 0;
    if (idle >= SCREEN_OFF_MS) { level = 3; }
    else if (idle >= DIM_DEEP_MS) { level = 2; }
    else if (idle >= DIM_SOFT_MS) { level = 1; }
    if (level !== state.level) { applyLevel(level); }
  }

  function setEnabled(on_) {
    state.enabled = !!on_;
    if (!state.enabled) {
      state.step = 0;
      state.level = 0;
      moveTo(0, 0);
      applyLevel(0);
    } else {
      state.lastShift = now();
      state.lastActivity = now();
    }
  }

  function start() {
    if (state.started) { return; }
    if (!buildLayers()) { return; }
    state.started = true;
    state.lastActivity = now();
    state.lastShift = now();

    /* capture=true: видим клавишу раньше обработчиков приложения,
       но не останавливаем её (никакого stopPropagation) */
    doc.addEventListener('keydown', markActivity, true);
    doc.addEventListener('mousedown', markActivity, false);
    doc.addEventListener('mousemove', markActivity, false);
    doc.addEventListener('wheel', markActivity, false);
    doc.addEventListener('visibilitychange', function () {
      if (!doc.hidden) { markActivity(); }
    }, false);

    global.setInterval(tick, TICK_MS);
  }

  global.OrbitOled = {
    setEnabled: setEnabled,
    isEnabled: function () { return state.enabled; },
    level: function () { return state.level; },
    simulateActivity: markActivity,
    /* QA: сдвинуть слой немедленно, не дожидаясь двух минут */
    shiftNow: function () {
      if (state.enabled && state.started) { shiftNext(); }
    },
    /* QA: притвориться, что пульт не трогали ms миллисекунд */
    simulateIdle: function (ms) {
      var v = parseInt(ms, 10);
      if (isNaN(v) || v < 0) { v = 0; }
      state.lastActivity = now() - v;
      if (state.started) { tick(); }
    },
    offset: function () {
      var p = SHIFT_OFFSETS[state.step];
      return [p[0], p[1]];
    },
    timings: {
      shiftMs: SHIFT_INTERVAL_MS,
      dimSoftMs: DIM_SOFT_MS,
      dimDeepMs: DIM_DEEP_MS,
      screenOffMs: SCREEN_OFF_MS,
      tickMs: TICK_MS
    }
  };

  if (doc.readyState === 'loading') {
    doc.addEventListener('DOMContentLoaded', start, false);
  } else {
    start();
  }
})(window);
