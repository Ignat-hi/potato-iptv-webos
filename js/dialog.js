/*
 * MIT License
 *
 * Copyright (c) 2017 HbbTV Association
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 *
 * ---------------------------------------------------------------------------
 * js/dialog.js — Orbit IPTV: универсальный модальный диалог для ТВ.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, один глобал, без зависимостей.
 *
 * Происхождение: порт src/dialog.js из HbbTV-Association/ReferenceApplication
 * (master @ af21ed24a20b1d221623c109d087ceae6057cc78, MIT License).
 * Файл ИЗМЕНЁН относительно оригинала: jQuery и addClass-хак убраны, DOM
 * собирается через createElement/textContent; убраны часы, логотип, вариант
 * basicInfoDialog и анимация прокрутки; клавиатура не читается модулем —
 * приложение передаёт действия в handleKey(); навигация up/down заворачивается
 * по кругу; фокус — класс .is-focused, отметка — .is-checked; размеры
 * css/dialog.css пересчитаны 1280×720 -> 1920×1080 (1.5x), палитра — токены
 * проекта. Подробности и текст лицензии: docs/research/port-notices/dialog.md.
 *
 * API (window.OrbitDialog):
 *
 *   open(config) -> true
 *   open(title, subtext, buttons, callback, checked, focused, className, chained)
 *       Открывает диалог; предыдущий, если был, получает onClose и заменяется.
 *       config / объект инициализации (первый объектный аргумент перекрывает
 *       позиционные):
 *         title      — string, заголовок;
 *         subtext    — string, пояснение;
 *         buttons    — array строк; пусто/нет -> ['OK'] (диалог-оповещение);
 *         callback   — function(index), выбранный индекс;
 *         checkmarks — boolean, рисовать ли отметки, по умолчанию true;
 *         checked    — number, индекс отмеченной кнопки (зажимается), по умолч. 0;
 *         focused    — number, начальный фокус (зажимается), по умолчанию 0;
 *         className  — string, дополнительный класс на #dialog;
 *         chained    — boolean, не закрывать после OK, если callback не открыл
 *                      следующий диалог;
 *         onClose    — function(), ровно один раз при закрытии/замене или
 *                      после chained-подтверждения (диалог при этом остаётся).
 *
 *   close() -> boolean
 *       Закрывает открытый диалог (onClose, без callback). false, если закрыт.
 *
 *   isOpen() -> boolean
 *
 *   handleKey(action) -> boolean
 *       Модуль не подписывается на пульт: действие передаёт маршрутизатор
 *       приложения. true — действие обработано и его нельзя отдавать дальше.
 *         'up' | 'down'                — фокус по кнопкам, по кругу;
 *         'ok' | 'enter' | 'select'    — callback(focused), затем закрытие
 *                                        (chained: см. выше);
 *         'back' | 'close' | 'escape'  — закрыть без callback;
 *         'left' | 'right'             — проглотить, фокус не меняется;
 *         остальное                    — false.
 *
 * Проверки: node tests/dialog.test.js ./js/dialog.js [путь-к-jsdom]
 * Саботаж:  node tests/dialog.test.js ./js/dialog.js --self-test
 */
(function (root) {
  'use strict';

  var POSITIONAL = ['title', 'subtext', 'buttons', 'callback',
    'checked', 'focused', 'className', 'chained'];
  var CONFIG_KEYS = ['title', 'subtext', 'buttons', 'callback', 'checkmarks',
    'checked', 'focused', 'className', 'chained', 'onClose'];
  var DEFAULT_LABEL = 'OK';

  var current = null;
  var dom = null;

  /* -------------------------------------------------------------------------
   * модель: всё, что можно проверить без DOM
   * ---------------------------------------------------------------------- */

  function clampIndex(value, count) {
    var number = typeof value === 'number' ? value : parseInt(value, 10);
    if (!isFinite(number)) { number = 0; }
    number = Math.floor(number);
    if (number < 0) { number = 0; }
    if (number > count - 1) { number = count - 1; }
    return number;
  }

  function buttonLabel(value) {
    if (typeof value === 'string') { return value; }
    if (value && typeof value.label === 'string') { return value.label; }
    if (value === null || value === undefined) { return ''; }
    return String(value);
  }

  function normalizeButtons(value) {
    var buttons = [];
    var index;
    if (Array.isArray(value)) {
      for (index = 0; index < value.length; index++) {
        buttons.push(buttonLabel(value[index]));
      }
    }
    if (!buttons.length) { buttons.push(DEFAULT_LABEL); }
    return buttons;
  }

  function textValue(value) {
    if (typeof value === 'string') { return value; }
    if (value === null || value === undefined) { return ''; }
    return String(value);
  }

  function copyOptions(source, target) {
    var index;
    var key;
    for (index = 0; index < CONFIG_KEYS.length; index++) {
      key = CONFIG_KEYS[index];
      if (Object.prototype.hasOwnProperty.call(source, key)) {
        target[key] = source[key];
      }
    }
  }

  /* Позиционные аргументы как в showDialog() оригинала; первый объект
     (не массив) считается объектом инициализации и перекрывает их. */
  function buildConfig(args) {
    var config = {};
    var merged = false;
    var index;
    var arg;
    for (index = 0; index < args.length; index++) {
      arg = args[index];
      if (arg && typeof arg === 'object' && !Array.isArray(arg) && !merged) {
        copyOptions(arg, config);
        merged = true;
        continue;
      }
      if (index < POSITIONAL.length) {
        config[POSITIONAL[index]] = arg;
      }
    }
    return config;
  }

  function createModel(config) {
    var buttons = normalizeButtons(config.buttons);
    var count = buttons.length;
    return {
      title: textValue(config.title),
      subtext: textValue(config.subtext),
      buttons: buttons,
      checkmarks: config.checkmarks === undefined ? true : !!config.checkmarks,
      checked: clampIndex(config.checked, count),
      focused: clampIndex(config.focused, count),
      className: typeof config.className === 'string' ? config.className : '',
      chained: config.chained === true,
      callback: typeof config.callback === 'function' ? config.callback : null,
      onClose: typeof config.onClose === 'function' ? config.onClose : null,
      open: true,
      closed: false
    };
  }

  function moveFocus(model, delta) {
    var count = model.buttons.length;
    if (count < 1) { return; }
    var next = (model.focused + delta) % count;
    if (next < 0) { next += count; }
    model.focused = next;
    if (dom) { applyFocus(model, dom); }
  }

  function fireOnClose(model) {
    var handler = model.onClose;
    model.onClose = null;
    if (handler) { handler(); }
  }

  function finish(model) {
    if (!model || model.closed) { return; }
    model.closed = true;
    model.open = false;
    if (current === model) {
      current = null;
      hideDom();
    }
    fireOnClose(model);
  }

  function choose(model) {
    var chosen = model.focused;
    if (model.callback) { model.callback(chosen); }
    if (model.chained && current === model) {
      /* Цепочка: callback сам покажет следующий диалог. Если не показал,
         диалог остаётся на экране (закрывается BACK). onClose — один раз. */
      fireOnClose(model);
      return;
    }
    finish(model);
  }

  /* -------------------------------------------------------------------------
   * DOM
   * ---------------------------------------------------------------------- */

  function getDocument() {
    return root && root.document ? root.document : null;
  }

  function hasClass(element, name) {
    if (!element) { return false; }
    if (element.classList && element.classList.contains) {
      return element.classList.contains(name);
    }
    return (' ' + (element.className || '') + ' ').indexOf(' ' + name + ' ') !== -1;
  }

  function addClass(element, name) {
    if (!element || !name || hasClass(element, name)) { return; }
    if (element.classList && element.classList.add) {
      element.classList.add(name);
    } else {
      element.className = element.className ? element.className + ' ' + name : name;
    }
  }

  function removeClass(element, name) {
    if (!element || !name || !hasClass(element, name)) { return; }
    if (element.classList && element.classList.remove) {
      element.classList.remove(name);
    } else {
      element.className = (' ' + element.className + ' ')
        .replace(' ' + name + ' ', ' ')
        .replace(/^\s+|\s+$/g, '');
    }
  }

  function makeEl(document, tag, className, text) {
    var node = document.createElement(tag);
    if (className) { node.className = className; }
    if (text !== undefined) { node.textContent = text; }
    return node;
  }

  function clearChildren(element) {
    while (element.firstChild) {
      element.removeChild(element.firstChild);
    }
  }

  function ensureDom(document) {
    if (dom && dom.root && dom.root.parentNode) { return dom; }

    var rootEl = document.getElementById('dialog');
    if (!rootEl) {
      rootEl = document.createElement('div');
      rootEl.id = 'dialog';
    }
    clearChildren(rootEl);
    rootEl.className = 'hide';
    rootEl.setAttribute('role', 'dialog');
    rootEl.setAttribute('aria-modal', 'true');
    rootEl.setAttribute('aria-hidden', 'true');

    var controls = makeEl(document, 'div', 'dialogControls');
    var titleEl = makeEl(document, 'div', 'dialogTitle');
    var textEl = makeEl(document, 'div', 'dialogText');
    var viewport = makeEl(document, 'div', 'dialogViewport');
    var upArrow = makeEl(document, 'div', 'dialog_arrow hide');
    var wrapper = makeEl(document, 'div', 'wrapper');
    var buttonsEl = makeEl(document, 'div', '');
    var downArrow = makeEl(document, 'div', 'dialog_arrow hide');

    upArrow.id = 'dialog_up_arrow';
    wrapper.id = 'dialogWrapper';
    buttonsEl.id = 'dialogButtons';
    downArrow.id = 'dialog_down_arrow';

    wrapper.appendChild(buttonsEl);
    viewport.appendChild(upArrow);
    viewport.appendChild(wrapper);
    viewport.appendChild(downArrow);
    controls.appendChild(titleEl);
    controls.appendChild(textEl);
    controls.appendChild(viewport);
    rootEl.appendChild(controls);

    var host = document.getElementById('stage') || document.body ||
      document.documentElement;
    host.appendChild(rootEl);

    dom = {
      root: rootEl,
      controls: controls,
      title: titleEl,
      text: textEl,
      viewport: viewport,
      wrapper: wrapper,
      buttons: buttonsEl,
      up: upArrow,
      down: downArrow,
      buttonEls: []
    };
    return dom;
  }

  function updateArrows(view) {
    if (!view || !view.wrapper) { return; }
    var wrapper = view.wrapper;
    var top = wrapper.scrollTop || 0;
    var height = wrapper.offsetHeight || 0;
    var full = wrapper.scrollHeight || 0;
    if (top > 0) {
      removeClass(view.up, 'hide');
    } else {
      addClass(view.up, 'hide');
    }
    if (height > 0 && top + height < full - 1) {
      removeClass(view.down, 'hide');
    } else {
      addClass(view.down, 'hide');
    }
  }

  function scrollFocusedIntoView(model, view) {
    var button = view.buttonEls[model.focused];
    var wrapper = view.wrapper;
    if (!button || !wrapper) { return; }
    var top = button.offsetTop || 0;
    var height = button.offsetHeight || 0;
    var scrollTop = wrapper.scrollTop || 0;
    var viewport = wrapper.offsetHeight || 0;
    if (top < scrollTop) {
      wrapper.scrollTop = top;
    } else if (viewport > 0 && top + height > scrollTop + viewport) {
      wrapper.scrollTop = top + height - viewport;
    }
  }

  function applyFocus(model, view) {
    var index;
    for (index = 0; index < view.buttonEls.length; index++) {
      removeClass(view.buttonEls[index], 'is-focused');
    }
    if (view.buttonEls[model.focused]) {
      addClass(view.buttonEls[model.focused], 'is-focused');
    }
    scrollFocusedIntoView(model, view);
    updateArrows(view);
  }

  function render(model) {
    var document = getDocument();
    if (!document) { return; }
    var view = ensureDom(document);
    var index;
    var buttonEl;
    var labelEl;

    view.title.textContent = model.title;
    view.text.textContent = model.subtext;
    clearChildren(view.buttons);
    view.buttonEls = [];

    for (index = 0; index < model.buttons.length; index++) {
      buttonEl = makeEl(document, 'div', 'dialogButton');
      buttonEl.setAttribute('role', 'button');
      labelEl = makeEl(document, 'span', 'dialogLabel', model.buttons[index]);
      buttonEl.appendChild(labelEl);
      if (model.checkmarks) {
        buttonEl.appendChild(makeEl(document, 'div', 'checkmark'));
      }
      if (index === model.checked) {
        addClass(buttonEl, 'is-checked');
      }
      view.buttons.appendChild(buttonEl);
      view.buttonEls.push(buttonEl);
    }

    view.root.className = '';
    addClass(view.root, 'show');
    if (model.className) { addClass(view.root, model.className); }
    view.root.setAttribute('aria-label', model.title || model.subtext || '');
    view.root.setAttribute('aria-hidden', 'false');
    applyFocus(model, view);
  }

  function hideDom() {
    if (!dom) { return; }
    clearChildren(dom.buttons);
    dom.buttonEls = [];
    dom.title.textContent = '';
    dom.text.textContent = '';
    dom.root.className = 'hide';
    dom.root.setAttribute('aria-hidden', 'true');
    dom.root.setAttribute('aria-label', '');
  }

  /* -------------------------------------------------------------------------
   * публичный API
   * ---------------------------------------------------------------------- */

  function open() {
    var config = buildConfig(arguments);
    var model = createModel(config);
    var previous = current;

    if (previous && !previous.closed) {
      previous.closed = true;
      previous.open = false;
      current = null;
      fireOnClose(previous);
    }

    current = model;
    render(model);
    return true;
  }

  function close() {
    if (!current) { return false; }
    finish(current);
    return true;
  }

  function isOpen() {
    return !!(current && current.open && !current.closed);
  }

  function handleKey(action) {
    if (!current) { return false; }
    var name = typeof action === 'string' ? action.toLowerCase() : '';
    if (name === 'up') {
      moveFocus(current, -1);
      return true;
    }
    if (name === 'down') {
      moveFocus(current, 1);
      return true;
    }
    if (name === 'left' || name === 'right') {
      return true;
    }
    if (name === 'ok' || name === 'enter' || name === 'select') {
      choose(current);
      return true;
    }
    if (name === 'back' || name === 'close' || name === 'escape') {
      finish(current);
      return true;
    }
    return false;
  }

  root.OrbitDialog = {
    open: open,
    close: close,
    isOpen: isOpen,
    handleKey: handleKey
  };

}(typeof window !== 'undefined' ? window : this));
