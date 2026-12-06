/*
 * js/guide.js — Orbit IPTV: сетка телепрограммы (EPG guide grid).
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, one global, no dependencies.
 *
 * API (window.OrbitGuide):
 *
 *   buildModel(channels, programmes, opts) -> model
 *       channels  — [{ id, name }]; канал также может быть строкой.
 *                   Для сопоставления берётся
 *                   epgId -> tvgId -> epg.channelId -> id.
 *       programmes — [{ channel, start, stop, title }] (результат OrbitEpg).
 *       opts      — { now, hours: 6, slotMinutes: 30 }.
 *       Возвращает:
 *         { start, end, slotMs, hours,
 *           rows: [ { channelId, channelName,
 *                     cells: [ { programme|null, start, stop, title,
 *                                leftPct, widthPct, isLive } ] } ] }
 *       Окно начинается с границы слота (floor по slotMinutes), ячейки —
 *       фиксированные слоты по slotMinutes, программы привязываются к слоту
 *       при пересечении и обрезаются окном (за его пределами не рисуются).
 *       Канал без программ тоже получает ряд: все ячейки пустые.
 *
 *   moveFocus(model, focus, dir) -> { row, col }
 *       dir: 'left' | 'right' | 'up' | 'down'. Фокус не встаёт на пустую
 *       ячейку: left/right перескакивают пустые слоты в сторону движения,
 *       up/down выбирают ближайшую непустую ячейку целевого ряда. Если в
 *       целевом ряду программ нет — фокус остаётся на месте. Края
 *       зажимаются, а не заворачиваются.
 *
 *   focusFromTime(model, row, ms) -> { row, col }
 *   timeAt(model, col) -> epoch ms (начало колонки)
 *   formatClock(ms) -> 'HH:MM' (локальное время телевизора)
 *   formatRange(start, stop) -> 'HH:MM–HH:MM'
 *
 *   create(element, options) -> controller
 *       options: { hours, slotMinutes, tickMs, onPlay(channel, cell),
 *                  onMove(focus, channel, cell), onClose() }.
 *       controller: { show(channels, programmes, now), hide(), isOpen(),
 *                     move(dir), activate(), refresh(now[, programmes]),
 *                     setNow(now), focus(), channel() }.
 *       setNow двигает часы и линию «сейчас» без перестройки сетки
 *       (контроллер также тикает сам раз в tickMs, по умолчанию 30 с;
 *       tickMs: 0 выключает автотик).
 *       channel() — канал фокусного ряда; приложение не должно кэшировать
 *       его отдельно, после тихого refresh ряд может смениться.
 *       Разметка: .guide > .guide-head + .guide-times + .guide-body
 *       (.guide-row > .guide-channel + .guide-track > .guide-cell),
 *       .guide-now-layer — сосед .guide-body (не прокручивается вместе
 *       с рядами), .guide-now внутри него, пустое состояние .guide-empty.
 *       Стили — css/guide.css (подключается отдельным <link>).
 *
 * Проверки: node tests/guide.test.js ./js/guide.js [путь-к-jsdom]
 * Саботаж:  node tests/guide.test.js ./js/guide.js --self-test
 */
(function (root) {
  'use strict';

  var DEFAULT_HOURS = 6;
  var DEFAULT_SLOT_MINUTES = 30;
  var MIN_HOURS = 1;
  var MAX_HOURS = 24;
  var MIN_SLOT_MINUTES = 1;
  var MAX_SLOT_MINUTES = 240;
  var MS_PER_MINUTE = 60000;
  var MS_PER_HOUR = 3600000;
  var DASH = '–';
  var MIDDLE_DOT = '·';
  /* Геометрия ряда: css/guide.css задаёт height 84px, а зазор 8px создаёт
     абсолютный top = row * ROW_STEP (margin в CSS не участвует).
     .guide-body имеет фиксированную высоту, поэтому фокус на нижних рядах
     должен прокручивать его вручную (overflow: hidden без скроллбара). */
  var ROW_HEIGHT = 84;
  var ROW_STEP = 92;
  var DEFAULT_TICK_MS = 30000;
  var FALLBACK_VIEWPORT = 918; /* 1080 - 162 (top .guide-body) */

  function trimText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value).replace(/^[\s\uFEFF\u00A0]+|[\s\uFEFF\u00A0]+$/g, '');
  }

  function toText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value);
  }

  function toNumber(value, fallback) {
    var result;
    if (typeof value === 'number') {
      result = value;
    } else if (value && typeof value.getTime === 'function') {
      result = value.getTime();
    } else if (typeof value === 'string' && trimText(value) !== '') {
      result = parseFloat(value);
    } else {
      return fallback;
    }
    if (typeof result === 'number' && isFinite(result)) {
      return result;
    }
    return fallback;
  }

  function pad2(value) {
    if (value < 10) {
      return '0' + value;
    }
    return String(value);
  }

  /* Локальное время телевизора: пульт и сетка живут в часовом поясе зрителя. */
  function formatClock(ms) {
    var value = toNumber(ms, NaN);
    if (isNaN(value)) {
      return '--:--';
    }
    var date = new Date(value);
    /* finite, но вне диапазона Date (|ms| > 8.64e15) даёт Invalid Date */
    if (!isFinite(date.getTime())) {
      return '--:--';
    }
    return pad2(date.getHours()) + ':' + pad2(date.getMinutes());
  }

  function formatRange(start, stop) {
    var from = toNumber(start, NaN);
    var to = toNumber(stop, NaN);
    if (isNaN(from) || isNaN(to)) {
      return '';
    }
    return formatClock(from) + DASH + formatClock(to);
  }

  function normalizeOptions(options) {
    var source = (options && typeof options === 'object') ? options : {};
    var now = toNumber(source.now, new Date().getTime());
    var hours = toNumber(source.hours, DEFAULT_HOURS);
    if (hours < MIN_HOURS) { hours = MIN_HOURS; }
    if (hours > MAX_HOURS) { hours = MAX_HOURS; }
    var slotMinutes = toNumber(source.slotMinutes, DEFAULT_SLOT_MINUTES);
    if (slotMinutes < MIN_SLOT_MINUTES) { slotMinutes = MIN_SLOT_MINUTES; }
    if (slotMinutes > MAX_SLOT_MINUTES) { slotMinutes = MAX_SLOT_MINUTES; }
    return { now: now, hours: hours, slotMinutes: slotMinutes };
  }

  /* Канал может быть записью каталога или простой строкой id.
     epgId/tvgId позволяют сопоставить каталог с id из XMLTV. */
  function channelIdOf(channel) {
    if (typeof channel === 'string') {
      return trimText(channel);
    }
    if (!channel || typeof channel !== 'object') {
      return '';
    }
    var epgId = trimText(channel.epgId);
    if (epgId) { return epgId; }
    var tvgId = trimText(channel.tvgId);
    if (tvgId) { return tvgId; }
    if (channel.epg && typeof channel.epg === 'object') {
      var epgChannelId = trimText(channel.epg.channelId);
      if (epgChannelId) { return epgChannelId; }
    }
    return trimText(channel.id);
  }

  function channelNameOf(channel, index) {
    if (typeof channel === 'string') {
      return channel;
    }
    if (channel && typeof channel === 'object') {
      var name = trimText(channel.name);
      if (name) { return name; }
    }
    var id = channelIdOf(channel);
    if (id) { return id; }
    return 'Канал ' + (index + 1);
  }

  /* Группируем программы по каналу один раз: без индекса построение сетки
     было O(каналы x программы), и 3000x3000 пар строк вешали телевизор. */
  function indexProgrammes(programmes) {
    var index = {};
    var i;
    var item;
    var key;
    for (i = 0; i < programmes.length; i++) {
      item = programmes[i];
      if (!item || typeof item !== 'object') { continue; }
      key = '#' + trimText(item.channel);
      if (key === '#') { continue; }
      if (!index[key]) { index[key] = []; }
      index[key].push(item);
    }
    return index;
  }

  /* Программы канала, пересекающиеся с окном. Времена остаются исходными:
     обрезка происходит на уровне слотов, а не данных (catch-up и баннер
     должны видеть настоящие start/stop). */
  function collectProgrammes(programmeIndex, channelId, start, end) {
    var out = [];
    var list = programmeIndex['#' + channelId] || [];
    var index;
    var item;
    var itemStart;
    var itemStop;
    for (index = 0; index < list.length; index++) {
      item = list[index];
      itemStart = toNumber(item.start, NaN);
      itemStop = toNumber(item.stop, NaN);
      if (isNaN(itemStart) || isNaN(itemStop) || itemStop <= itemStart) { continue; }
      if (itemStart >= end || itemStop <= start) { continue; }
      out.push(item);
    }
    out.sort(function (a, b) {
      var diff = toNumber(a.start, 0) - toNumber(b.start, 0);
      if (diff !== 0) { return diff; }
      return toNumber(a.stop, 0) - toNumber(b.stop, 0);
    });
    return out;
  }

  /* Слот может пересекать несколько программ (мусорный EPG, наложения).
     Побеждает более позднее начало — как в OrbitEpg.nowNext.
     Времена нормализуем: toNumber принимает Date и числовые строки, иначе
     две разные Date с равным start не срабатывают по ===, а строки разной
     длины сравниваются лексикографически ('999' > '1000'). */
  function pickProgramme(list, slotStart, slotStop) {
    var best = null;
    var bestStart = NaN;
    var bestStop = NaN;
    var index;
    var item;
    var itemStart;
    var itemStop;
    for (index = 0; index < list.length; index++) {
      item = list[index];
      itemStart = toNumber(item.start, NaN);
      itemStop = toNumber(item.stop, NaN);
      if (isNaN(itemStart) || isNaN(itemStop)) { continue; }
      if (itemStart < slotStop && itemStop > slotStart) {
        if (!best || itemStart > bestStart ||
            (itemStart === bestStart && itemStop > bestStop)) {
          best = item;
          bestStart = itemStart;
          bestStop = itemStop;
        }
      }
    }
    return best;
  }

  /* end в buildCells не нужен: cols * slotMs ровно покрывает окно,
     поэтому cellStop последнего слота уже равен end. */
  function buildCells(list, start, slotMs, cols, now) {
    var cells = [];
    var col;
    var cellStart;
    var cellStop;
    var picked;
    var cell;
    for (col = 0; col < cols; col++) {
      cellStart = start + col * slotMs;
      cellStop = cellStart + slotMs;
      picked = pickProgramme(list, cellStart, cellStop);
      cell = {
        programme: picked,
        start: cellStart,
        stop: cellStop,
        title: picked ? toText(picked.title) : '',
        leftPct: (col * 100) / cols,
        widthPct: 100 / cols,
        isLive: false
      };
      if (picked) {
        cell.isLive = picked.start <= now && now < picked.stop;
      }
      cells.push(cell);
    }
    return cells;
  }

  function buildModel(channels, programmes, opts) {
    var options = normalizeOptions(opts);
    var now = options.now;
    var slotMs = options.slotMinutes * MS_PER_MINUTE;
    var cols = Math.round((options.hours * MS_PER_HOUR) / slotMs);
    if (cols < 1) { cols = 1; }
    var start = Math.floor(now / slotMs) * slotMs;
    var end = start + cols * slotMs;
    var model = {
      start: start,
      end: end,
      slotMs: slotMs,
      hours: (end - start) / MS_PER_HOUR,
      rows: []
    };
    var channelList = (channels && typeof channels.length === 'number') ? channels : [];
    var programmeList = (programmes && typeof programmes.length === 'number') ? programmes : [];
    var programmeIndex = indexProgrammes(programmeList);
    var index;
    var channel;
    var channelId;
    var own;
    var cells;
    for (index = 0; index < channelList.length; index++) {
      channel = channelList[index];
      channelId = channelIdOf(channel);
      own = collectProgrammes(programmeIndex, channelId, start, end);
      cells = buildCells(own, start, slotMs, cols, now);
      model.rows.push({
        channelId: channelId,
        channelName: channelNameOf(channel, index),
        cells: cells
      });
    }
    return model;
  }

  function cellAt(model, row, col) {
    if (!model || !model.rows) { return null; }
    if (row < 0 || row >= model.rows.length) { return null; }
    var cells = model.rows[row].cells || [];
    if (col < 0 || col >= cells.length) { return null; }
    return cells[col];
  }

  function clampIndex(value, min, max) {
    if (value < min) { return min; }
    if (value > max) { return max; }
    return value;
  }

  function normalizeFocus(model, focus) {
    var rows = (model && model.rows) ? model.rows : [];
    if (!rows.length) { return null; }
    var row = Math.floor(toNumber(focus && focus.row, 0));
    row = clampIndex(row, 0, rows.length - 1);
    var cells = rows[row].cells || [];
    var column = Math.floor(toNumber(focus && focus.col, 0));
    column = clampIndex(column, 0, Math.max(0, cells.length - 1));
    return { row: row, col: column };
  }

  /* Ближайшая непустая ячейка ряда; при равном расстоянии побеждает левая. */
  function nearestInRow(cells, col) {
    if (!cells || !cells.length) { return -1; }
    var target = clampIndex(Math.floor(toNumber(col, 0)), 0, cells.length - 1);
    var distance;
    var left;
    var right;
    for (distance = 0; distance < cells.length; distance++) {
      left = target - distance;
      if (left >= 0 && cells[left] && cells[left].programme) { return left; }
      if (distance > 0) {
        right = target + distance;
        if (right < cells.length && cells[right] && cells[right].programme) { return right; }
      }
    }
    return -1;
  }

  function scanRow(cells, from, step) {
    var col = from;
    while (col >= 0 && col < cells.length) {
      if (cells[col] && cells[col].programme) { return col; }
      col += step;
    }
    return -1;
  }

  function moveFocus(model, focus, dir) {
    var current = normalizeFocus(model, focus);
    if (!current) { return null; }
    var rows = model.rows;
    var row = current.row;
    var col = current.col;
    var cells = rows[row].cells || [];
    var target = null;
    var nextCol;
    if (dir === 'left') {
      if (col <= 0) { return current; }
      nextCol = scanRow(cells, col - 1, -1);
      if (nextCol >= 0) { target = { row: row, col: nextCol }; }
    } else if (dir === 'right') {
      if (col >= cells.length - 1) { return current; }
      nextCol = scanRow(cells, col + 1, 1);
      if (nextCol >= 0) { target = { row: row, col: nextCol }; }
    } else if (dir === 'up') {
      if (row <= 0) { return current; }
      nextCol = nearestInRow(rows[row - 1].cells, col);
      if (nextCol >= 0) { target = { row: row - 1, col: nextCol }; }
    } else if (dir === 'down') {
      if (row >= rows.length - 1) { return current; }
      nextCol = nearestInRow(rows[row + 1].cells, col);
      if (nextCol >= 0) { target = { row: row + 1, col: nextCol }; }
    } else {
      return current;
    }
    return target || current;
  }

  function focusFromTime(model, row, ms) {
    var rows = (model && model.rows) ? model.rows : [];
    if (!rows.length || !isFinite(model.start) || !isFinite(model.slotMs) || model.slotMs <= 0) {
      return null;
    }
    var rowIndex = Math.floor(toNumber(row, 0));
    rowIndex = clampIndex(rowIndex, 0, rows.length - 1);
    var cells = rows[rowIndex].cells || [];
    var time = toNumber(ms, model.start);
    var col = Math.floor((time - model.start) / model.slotMs);
    col = clampIndex(col, 0, Math.max(0, cells.length - 1));
    return { row: rowIndex, col: col };
  }

  function timeAt(model, col) {
    /* end обязателен: без него cols = NaN, и clampIndex перестаёт зажимать
       колонку. Окно обязано быть непустым. */
    if (!model || !isFinite(model.start) || !isFinite(model.end) ||
        !isFinite(model.slotMs) || model.slotMs <= 0 || model.end <= model.start) {
      return null;
    }
    var cols = Math.max(1, Math.round((model.end - model.start) / model.slotMs));
    var index = Math.floor(toNumber(col, 0));
    index = clampIndex(index, 0, cols - 1);
    return model.start + index * model.slotMs;
  }

  /* ------------------------------------------------------------------
     DOM-контроллер
     ------------------------------------------------------------------ */

  function addClass(el, name) {
    if (!el || !el.classList || el.classList.contains(name)) { return; }
    el.classList.add(name);
  }

  function removeClass(el, name) {
    if (!el || !el.classList || !el.classList.contains(name)) { return; }
    el.classList.remove(name);
  }

  function emptyNode(el) {
    if (!el) { return; }
    while (el.firstChild) { el.removeChild(el.firstChild); }
  }

  function makeEl(doc, className, text) {
    var node = doc.createElement('div');
    node.className = className;
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function create(element, options) {
    var opts = (options && typeof options === 'object') ? options : {};
    var doc = (element && element.ownerDocument) ? element.ownerDocument : null;
    var open = false;
    var model = null;
    var channels = [];
    var programmes = [];
    var currentNow = 0;
    var focus = null;
    var cellEls = [];
    var bodyEl = null;
    var clockEl = null;
    var nowEl = null;
    var tickMs = toNumber(opts.tickMs, DEFAULT_TICK_MS);
    var tickTimer = null;

    if (element) { addClass(element, 'guide'); }

    function rowChannel(rowIndex) {
      return (rowIndex >= 0 && rowIndex < channels.length) ? channels[rowIndex] : null;
    }

    function cellElement(target) {
      if (!target || !cellEls[target.row]) { return null; }
      return cellEls[target.row][target.col] || null;
    }

    /* Часы и линия «сейчас» тикают сами, пока гид открыт: полный refresh
       строит десятки тысяч ячеек и для минутного шага слишком дорог. */
    function stopTick() {
      if (tickTimer !== null) {
        root.clearInterval(tickTimer);
        tickTimer = null;
      }
    }

    function startTick() {
      stopTick();
      if (!(tickMs > 0) || typeof root.setInterval !== 'function') { return; }
      tickTimer = root.setInterval(function () {
        if (open) { setNow(new Date().getTime()); }
      }, tickMs);
    }

    function clearFocusClasses() {
      if (!element || typeof element.querySelectorAll !== 'function') { return; }
      var nodes = element.querySelectorAll('.guide-cell.is-focused');
      var index;
      for (index = 0; index < nodes.length; index++) {
        removeClass(nodes[index], 'is-focused');
      }
    }

    /* .guide-body не имеет скроллбара: при фокусе ниже видимой области
       прокручиваем его сами, иначе каналы за пределами экрана недостижимы. */
    function ensureRowVisible(rowIndex) {
      if (!bodyEl) { return; }
      var viewport = bodyEl.clientHeight > 0 ? bodyEl.clientHeight : FALLBACK_VIEWPORT;
      var top = rowIndex * ROW_STEP;
      var bottom = top + ROW_HEIGHT;
      var scroll = bodyEl.scrollTop || 0;
      if (top < scroll) {
        bodyEl.scrollTop = top;
      } else if (bottom > scroll + viewport) {
        bodyEl.scrollTop = bottom - viewport;
      }
    }

    function applyFocus(target, silent) {
      clearFocusClasses();
      if (!target) {
        focus = null;
        return;
      }
      focus = { row: target.row, col: target.col };
      ensureRowVisible(focus.row);
      /* прокрутка могла уйти за отрисованное окно — дорисовываем ряды,
         иначе у фокуса не окажется DOM-ячейки */
      renderWindow(false);
      var el = cellElement(focus);
      if (el) { addClass(el, 'is-focused'); }
      if (!silent && typeof opts.onMove === 'function') {
        opts.onMove({ row: focus.row, col: focus.col },
          rowChannel(focus.row),
          cellAt(model, focus.row, focus.col));
      }
    }

    function initialFocus(currentModel, now) {
      if (!currentModel || !currentModel.rows.length) { return null; }
      var anchor = focusFromTime(currentModel, 0, now);
      if (!anchor) { return null; }
      var rowIndex;
      var col;
      for (rowIndex = 0; rowIndex < currentModel.rows.length; rowIndex++) {
        col = nearestInRow(currentModel.rows[rowIndex].cells, anchor.col);
        if (col >= 0) { return { row: rowIndex, col: col }; }
      }
      return null;
    }

    function cellIsLive(cell) {
      var programme = cell.programme;
      return !!programme && programme.start <= currentNow && currentNow < programme.stop;
    }

    function updateClock() {
      if (!clockEl || !model) { return; }
      clockEl.textContent = formatRange(model.start, model.end) + ' ' +
        MIDDLE_DOT + ' ' + formatClock(currentNow);
    }

    function updateNowMarker() {
      if (!nowEl || !model) { return; }
      var span = model.end - model.start;
      var nowPct = span > 0 ? ((currentNow - model.start) * 100) / span : 0;
      /* setNow может увести время за окно — тогда маркер прячется */
      if (nowPct < 0 || nowPct >= 100) {
        nowEl.style.display = 'none';
        return;
      }
      nowEl.style.display = '';
      nowEl.style.left = nowPct + '%';
    }

    /* «Живая» полоса рисуется только у первой ячейки передачи в окне,
       иначе она повторяется на каждой получасовой границе программы. */
    function refreshLiveClasses() {
      if (!model) { return; }
      var rowIndex;
      var colIndex;
      var row;
      var cells;
      var cell;
      var el;
      var live;
      for (rowIndex = renderedFirst; rowIndex <= renderedLast; rowIndex++) {
        row = model.rows[rowIndex];
        if (!row || !cellEls[rowIndex]) { continue; }
        cells = row.cells;
        for (colIndex = 0; colIndex < cells.length; colIndex++) {
          cell = cells[colIndex];
          el = cellEls[rowIndex][colIndex];
          if (!el) { continue; }
          live = cellIsLive(cell);
          cell.isLive = live;
          if (live && (colIndex === 0 ||
              cells[colIndex - 1].programme !== cell.programme)) {
            addClass(el, 'is-live');
          } else {
            removeClass(el, 'is-live');
          }
        }
      }
    }

    function setNow(now) {
      if (!open || !model) { return null; }
      currentNow = toNumber(now, new Date().getTime());
      updateClock();
      updateNowMarker();
      refreshLiveClasses();
      return currentNow;
    }

    function renderHead(currentModel) {
      var head = makeEl(doc, 'guide-head');
      head.appendChild(makeEl(doc, 'guide-title', 'ТЕЛЕПРОГРАММА'));
      clockEl = makeEl(doc, 'guide-clock',
        formatRange(currentModel.start, currentModel.end) + ' ' + MIDDLE_DOT + ' ' + formatClock(currentNow));
      head.appendChild(clockEl);
      element.appendChild(head);
    }

    function renderTimes(currentModel) {
      var cols = currentModel.rows.length ? currentModel.rows[0].cells.length : 0;
      if (cols < 1) { return; }
      var wrap = makeEl(doc, 'guide-times');
      var col;
      var label;
      for (col = 0; col < cols; col++) {
        label = makeEl(doc, 'guide-time', formatClock(timeAt(currentModel, col)));
        label.style.left = ((col * 100) / cols) + '%';
        wrap.appendChild(label);
      }
      element.appendChild(wrap);
    }

    /* В DOM держим только видимые ряды (+2 запаса сверху и снизу):
       сетка на 3000 каналов иначе строила 36 000 абсолютно
       позиционированных ячеек и подвешивала Chromium 38 на секунды. */
    var WINDOW_BUFFER = 2;
    var renderedFirst = -1;
    var renderedLast = -2;

    function bodyViewport() {
      return bodyEl && bodyEl.clientHeight > 0 ? bodyEl.clientHeight : FALLBACK_VIEWPORT;
    }

    function renderBody() {
      var body = makeEl(doc, 'guide-body');
      bodyEl = body;
      cellEls = [];
      renderedFirst = -1;
      renderedLast = -2;
      element.appendChild(body);
      renderWindow(true);
    }

    /* Линия «сейчас» — сосед .guide-body, а не его ребёнок: внутри
       прокручиваемого тела она уезжала вместе с рядами за экран. */
    function renderNowLayer(currentModel) {
      var span = currentModel.end - currentModel.start;
      var nowPct = span > 0 ? ((currentNow - currentModel.start) * 100) / span : 0;
      var nowLayer = makeEl(doc, 'guide-now-layer');
      nowEl = makeEl(doc, 'guide-now');
      if (nowPct < 0 || nowPct >= 100) {
        nowEl.style.display = 'none';
      } else {
        nowEl.style.left = nowPct + '%';
      }
      nowLayer.appendChild(nowEl);
      element.appendChild(nowLayer);
    }

    function renderWindow(force) {
      if (!bodyEl || !model || !model.rows.length) { return; }
      var total = model.rows.length;
      var scroll = bodyEl.scrollTop || 0;
      var first = Math.floor(scroll / ROW_STEP) - WINDOW_BUFFER;
      var last = Math.ceil((scroll + bodyViewport()) / ROW_STEP) + WINDOW_BUFFER;
      if (first < 0) { first = 0; }
      if (last > total - 1) { last = total - 1; }
      if (!force && first === renderedFirst && last === renderedLast) { return; }
      renderedFirst = first;
      renderedLast = last;

      emptyNode(bodyEl);
      /* распорка задаёт полную высоту прокрутки: абсолютные ряды сами её
         не создают, а без неё scrollTop обрезался бы по видимому окну */
      var space = makeEl(doc, 'guide-space');
      space.style.height = (total * ROW_STEP) + 'px';
      bodyEl.appendChild(space);

      var rowIndex;
      var colIndex;
      var row;
      var rowEl;
      var channelEl;
      var trackEl;
      var cell;
      var cellEl;
      var textEl;
      cellEls = [];
      for (rowIndex = first; rowIndex <= last; rowIndex++) {
        row = model.rows[rowIndex];
        rowEl = makeEl(doc, 'guide-row');
        rowEl.style.position = 'absolute';
        rowEl.style.left = '0px';
        rowEl.style.top = (rowIndex * ROW_STEP) + 'px';
        rowEl.setAttribute('data-row', String(rowIndex));
        channelEl = makeEl(doc, 'guide-channel', row.channelName);
        channelEl.setAttribute('data-channel', row.channelId);
        /* полное имя во всплывающей подсказке: колонка обрезает его многоточием */
        channelEl.setAttribute('title', row.channelName);
        trackEl = makeEl(doc, 'guide-track');
        cellEls[rowIndex] = [];
        for (colIndex = 0; colIndex < row.cells.length; colIndex++) {
          cell = row.cells[colIndex];
          cellEl = makeEl(doc, 'guide-cell');
          cellEl.style.left = cell.leftPct + '%';
          cellEl.style.width = cell.widthPct + '%';
          cellEl.setAttribute('data-row', String(rowIndex));
          cellEl.setAttribute('data-col', String(colIndex));
          cellEl.setAttribute('data-channel', row.channelId);
          if (cell.programme) {
            addClass(cellEl, 'has-programme');
            cell.isLive = cellIsLive(cell);
            /* полоса «live» — только на первой ячейке передачи в окне */
            if (cell.isLive && (colIndex === 0 ||
                row.cells[colIndex - 1].programme !== cell.programme)) {
              addClass(cellEl, 'is-live');
            }
            cellEl.setAttribute('title',
              cell.title + ' ' + MIDDLE_DOT + ' ' + formatRange(cell.programme.start, cell.programme.stop));
            textEl = makeEl(doc, 'guide-cell-title', cell.title);
            cellEl.appendChild(textEl);
          } else {
            cell.isLive = false;
            addClass(cellEl, 'is-empty');
          }
          cellEls[rowIndex][colIndex] = cellEl;
          trackEl.appendChild(cellEl);
        }
        rowEl.appendChild(channelEl);
        rowEl.appendChild(trackEl);
        bodyEl.appendChild(rowEl);
      }
    }

    function render() {
      if (!element || !doc) { return; }
      emptyNode(element);
      cellEls = [];
      bodyEl = null;
      clockEl = null;
      nowEl = null;
      renderedFirst = -1;
      renderedLast = -2;
      if (!model) { return; }
      renderHead(model);
      var hasProgramme = false;
      var rowIndex;
      var colIndex;
      for (rowIndex = 0; rowIndex < model.rows.length && !hasProgramme; rowIndex++) {
        for (colIndex = 0; colIndex < model.rows[rowIndex].cells.length; colIndex++) {
          if (model.rows[rowIndex].cells[colIndex].programme) {
            hasProgramme = true;
            break;
          }
        }
      }
      if (hasProgramme) {
        renderTimes(model);
        renderBody();
        renderNowLayer(model);
      } else {
        var emptyEl = makeEl(doc, 'guide-empty is-on');
        emptyEl.appendChild(makeEl(doc, 'guide-empty-title', 'НЕТ ПРОГРАММ'));
        emptyEl.appendChild(makeEl(doc, 'guide-empty-sub', 'Данные телепрограммы не загружены'));
        element.appendChild(emptyEl);
      }
    }

    function show(channelList, programmeList, now) {
      channels = (channelList && typeof channelList.length === 'number') ? channelList : [];
      programmes = (programmeList && typeof programmeList.length === 'number') ? programmeList : [];
      currentNow = toNumber(now, new Date().getTime());
      model = buildModel(channels, programmes, {
        now: currentNow,
        hours: opts.hours,
        slotMinutes: opts.slotMinutes
      });
      open = true;
      if (element) { addClass(element, 'is-open'); }
      render();
      applyFocus(initialFocus(model, currentNow), true);
      startTick();
      return model;
    }

    function hide() {
      if (!open) { return false; }
      clearFocusClasses();
      stopTick();
      focus = null;
      open = false;
      /* отпускаем модель и списки: закрытый гид не должен держать
         десятки тысяч ячеек и предыдущее поколение EPG в памяти */
      model = null;
      channels = [];
      programmes = [];
      cellEls = [];
      clockEl = null;
      nowEl = null;
      if (element) { removeClass(element, 'is-open'); }
      if (typeof opts.onClose === 'function') { opts.onClose(); }
      return true;
    }

    function isOpen() {
      return open;
    }

    /* На сетке без единой программы focus === null: moveFocus «нормализовал»
       бы null в {0,0} и сфабриковал фокус на пустой ячейке с onMove. */
    function move(dir) {
      if (!open || !model || !focus) { return null; }
      var next = moveFocus(model, focus, dir);
      if (!next) { return null; }
      var changed = next.row !== focus.row || next.col !== focus.col;
      if (changed) { applyFocus(next, false); }
      return focus ? { row: focus.row, col: focus.col } : null;
    }

    function activate() {
      if (!open || !model || !focus) { return false; }
      var cell = cellAt(model, focus.row, focus.col);
      if (!cell || !cell.programme) { return false; }
      var channel = rowChannel(focus.row);
      if (typeof opts.onPlay === 'function') {
        opts.onPlay(channel, cell);
      }
      return true;
    }

    /* programmeList — свежие программы из загрузчика EPG: show() запоминает
       массив, а applyEpg заменяет его новым объектом, и refresh без
       аргумента остался бы на старом (пустом) списке. */
    function refresh(now, programmeList) {
      if (!model) { return null; }
      if (programmeList && typeof programmeList.length === 'number') {
        programmes = programmeList;
      }
      currentNow = toNumber(now, new Date().getTime());
      var previous = focus;
      model = buildModel(channels, programmes, {
        now: currentNow,
        hours: opts.hours,
        slotMinutes: opts.slotMinutes
      });
      render();
      var next = null;
      if (previous && model.rows.length) {
        var rowIndex = clampIndex(previous.row, 0, model.rows.length - 1);
        var col = nearestInRow(model.rows[rowIndex].cells, previous.col);
        if (col >= 0) { next = { row: rowIndex, col: col }; }
      }
      if (!next) { next = initialFocus(model, currentNow); }
      applyFocus(next, true);
      return model;
    }

    function focusInfo() {
      return focus ? { row: focus.row, col: focus.col } : null;
    }

    /* Канал фокусного ряда. Приложение обязано спрашивать его здесь:
       тихий refresh может перенести фокус в другой ряд, и сохранённый
       ранее канал окажется чужим для выбранной передачи. */
    function focusedChannel() {
      return focus ? rowChannel(focus.row) : null;
    }

    return {
      show: show,
      hide: hide,
      isOpen: isOpen,
      move: move,
      activate: activate,
      refresh: refresh,
      setNow: setNow,
      focus: focusInfo,
      channel: focusedChannel
    };
  }

  root.OrbitGuide = {
    buildModel: buildModel,
    moveFocus: moveFocus,
    focusFromTime: focusFromTime,
    timeAt: timeAt,
    formatClock: formatClock,
    formatRange: formatRange,
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
