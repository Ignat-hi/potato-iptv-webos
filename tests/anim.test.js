/*
 * tests/anim.test.js — js/anim.js + css/anim.css without a browser.
 *
 * Запуск:  node tests/anim.test.js ./js/anim.js
 * Саботаж: node tests/anim.test.js ./js/anim.js --self-test
 *          (каждый мутант обязан уронить хотя бы одну проверку)
 *
 * Окружение поддельное: document с documentElement, элементы с
 * classList и style, управляемые таймеры с виртуальным временем.
 * Сети и jsdom нет.
 *
 * Покрыто: форма API и токены времени, enable/isEnabled и зеркало
 * html.no-anim (включая внешнюю установку класса), добавление и
 * снятие классов у всех семи движений, направления traySlide и
 * channelWipe, точное время колбэка (120/200/320 и opts.duration),
 * восстановление inline-длительности, безопасность при отсутствии
 * элемента/classList/имени и при выключенных анимациях, перезапуск
 * на том же элементе, stagger (порядок, шаг 0, пустой список, null),
 * cancel/cancelAll (класс снят, колбэк не зовётся), отмена
 * отложенного старта stagger, ES5-синтаксис и контракт css/anim.css
 * (классы, токены, отсутствие CSS-переменных/grid/gap/infinite).
 */

'use strict';

var fs = require('fs');
var path = require('path');
var vm = require('vm');

var ARGS = process.argv.slice(2);
var SELF_TEST = ARGS.indexOf('--self-test') >= 0;
var MODULE_ARG = './js/anim.js';
var argIndex;
for (argIndex = 0; argIndex < ARGS.length; argIndex++) {
  if (ARGS[argIndex].charAt(0) !== '-') {
    MODULE_ARG = ARGS[argIndex];
    break;
  }
}
var MODULE_PATH = path.resolve(MODULE_ARG);
var ROOT = path.resolve(__dirname, '..');
var CSS_PATH = path.join(ROOT, 'css', 'anim.css');
var VERBOSE = !SELF_TEST;

var checks = 0;
var passed = 0;
var failed = 0;
var failures = [];

function pad(value) {
  return value < 10 ? '0' + value : String(value);
}

function check(ok, label, detail) {
  checks = checks + 1;
  if (ok) {
    passed = passed + 1;
    if (VERBOSE) { console.log('PASS ' + pad(checks) + ' ' + label); }
  } else {
    failed = failed + 1;
    failures.push(label + (detail ? ' -> ' + detail : ''));
    if (VERBOSE) { console.log('FAIL ' + pad(checks) + ' ' + label + (detail ? ' -> ' + detail : '')); }
  }
  return ok;
}

function same(label, actual, expected) {
  var a = JSON.stringify(actual);
  var e = JSON.stringify(expected);
  return check(a === e, label, 'expected ' + e + ', got ' + a);
}

function truthy(label, value) {
  return check(!!value, label, 'got ' + JSON.stringify(value));
}

function contains(label, haystack, needle) {
  return check(String(haystack).indexOf(needle) >= 0, label,
    'нет ' + JSON.stringify(needle) + ' в ' + JSON.stringify(String(haystack)));
}

/* ---------------------------------------------------------------
   Поддельные элементы, document и таймеры
   --------------------------------------------------------------- */

function makeElement(id) {
  var classes = {};
  var el = {
    id: id,
    offsetWidth: 100,
    className: '',
    style: {},
    classList: {
      add: function (name) {
        if (!classes[name]) {
          classes[name] = true;
          el.className = names().join(' ');
        }
      },
      remove: function (name) {
        if (classes[name]) {
          delete classes[name];
          el.className = names().join(' ');
        }
      },
      contains: function (name) {
        return !!classes[name];
      }
    }
  };

  function names() {
    var out = [];
    var key;
    for (key in classes) {
      if (Object.prototype.hasOwnProperty.call(classes, key)) { out.push(key); }
    }
    return out;
  }

  return el;
}

function has(el, name) {
  return !!(el && el.classList && el.classList.contains(name));
}

function makeEnv(source, options) {
  var opts = options || {};
  var clock = { now: 0, seq: 0, timers: [] };
  var root = makeElement('html');
  var i;

  if (opts.rootClasses) {
    for (i = 0; i < opts.rootClasses.length; i++) {
      root.classList.add(opts.rootClasses[i]);
    }
  }

  function setTimer(fn, ms) {
    var delay = (typeof ms === 'number' && ms > 0) ? ms : 0;
    clock.seq++;
    var timer = { id: clock.seq, due: clock.now + delay, fn: fn, alive: true };
    clock.timers.push(timer);
    return timer.id;
  }

  function clearTimer(id) {
    var j;
    for (j = 0; j < clock.timers.length; j++) {
      if (clock.timers[j].id === id) { clock.timers[j].alive = false; }
    }
  }

  var documentStub = { documentElement: root, readyState: 'complete' };
  var win = {
    document: documentStub,
    setTimeout: setTimer,
    clearTimeout: clearTimer
  };

  vm.runInNewContext(source, {
    window: win,
    document: documentStub,
    console: { log: function () {} }
  }, { filename: MODULE_PATH });

  return { api: win.OrbitAnim, win: win, doc: documentStub, root: root, clock: clock };
}

/* Виртуальное время: срабатывают только таймеры с due <= цели,
   в порядке срока, при равенстве — по id. Новые таймеры, поставленные
   колбэком внутри окна, тоже успевают сработать. */
function advance(clock, ms) {
  var target = clock.now + (ms || 0);
  var guard = 0;

  while (true) {
    var best = null;
    var i;
    for (i = 0; i < clock.timers.length; i++) {
      var timer = clock.timers[i];
      if (!timer.alive || timer.due > target) { continue; }
      if (!best || timer.due < best.due ||
          (timer.due === best.due && timer.id < best.id)) {
        best = timer;
      }
    }
    if (!best) { break; }
    guard++;
    if (guard > 2000) { throw new Error('timer loop'); }
    clock.now = best.due;
    best.alive = false;
    best.fn();
  }

  clock.now = target;
}

function pendingTimers(clock) {
  var total = 0;
  var i;
  for (i = 0; i < clock.timers.length; i++) {
    if (clock.timers[i].alive) { total++; }
  }
  return total;
}

function makeCounter() {
  var rec = { calls: 0 };
  rec.fn = function () { rec.calls++; };
  return rec;
}

/* ---------------------------------------------------------------
   Проверки
   --------------------------------------------------------------- */

function testModuleShape(source) {
  var env = makeEnv(source);
  var api = env.api;

  truthy('OrbitAnim загружен', api && typeof api === 'object');
  same('enable — функция', typeof api.enable, 'function');
  same('isEnabled — функция', typeof api.isEnabled, 'function');
  same('animate — функция', typeof api.animate, 'function');
  same('stagger — функция', typeof api.stagger, 'function');
  same('cancel — функция', typeof api.cancel, 'function');
  same('cancelAll — функция', typeof api.cancelAll, 'function');
  same('running — функция', typeof api.running, 'function');

  same('токен fast', api.timings.fast, 120);
  same('токен base', api.timings.base, 200);
  same('токен slow', api.timings.slow, 320);

  var names = ['screenFade', 'traySlide', 'focusScale', 'bannerIn',
    'toastIn', 'landingReveal', 'channelWipe'];
  var i;
  for (i = 0; i < names.length; i++) {
    truthy('движение ' + names[i] + ' описано', api.motions[names[i]]);
    check(/^orbit-anim-[a-z-]+$/.test(api.motions[names[i]].className),
      names[i] + ': класс в пространстве orbit-anim-',
      api.motions[names[i]].className);
  }
  same('screenFade — base', api.motions.screenFade.ms, 200);
  same('toastIn — fast', api.motions.toastIn.ms, 120);
  same('landingReveal — slow', api.motions.landingReveal.ms, 320);
  same('channelWipe — slow', api.motions.channelWipe.ms, 320);
  same('traySlide по умолчанию справа', api.motions.traySlide.direction, 'right');
  same('channelWipe по умолчанию слева', api.motions.channelWipe.direction, 'left');
}

function testEnable(source) {
  var env = makeEnv(source);
  same('по умолчанию включены', env.api.isEnabled(), true);
  same('html.no-anim нет', has(env.root, 'no-anim'), false);

  env.api.enable(false);
  same('enable(false) -> isEnabled false', env.api.isEnabled(), false);
  same('enable(false) ставит html.no-anim', has(env.root, 'no-anim'), true);

  env.api.enable(false);
  same('повторный enable(false) идемпотентен', has(env.root, 'no-anim'), true);

  env.api.enable(true);
  same('enable(true) -> isEnabled true', env.api.isEnabled(), true);
  same('enable(true) снимает html.no-anim', has(env.root, 'no-anim'), false);

  var preset = makeEnv(source, { rootClasses: ['no-anim'] });
  same('сохранённое «Выкл» читается при загрузке', preset.api.isEnabled(), false);
}

function testMotionClasses(source) {
  var env = makeEnv(source);
  var expectations = [
    ['screenFade', 'orbit-anim-screen-fade', null],
    ['traySlide', 'orbit-anim-tray-slide', 'orbit-anim-from-right'],
    ['focusScale', 'orbit-anim-focus-scale', null],
    ['bannerIn', 'orbit-anim-banner-in', null],
    ['toastIn', 'orbit-anim-toast-in', null],
    ['landingReveal', 'orbit-anim-landing-reveal', null],
    ['channelWipe', 'orbit-anim-channel-wipe', 'orbit-anim-from-left']
  ];
  var i;

  for (i = 0; i < expectations.length; i++) {
    var name = expectations[i][0];
    var el = makeElement(name);
    var ok = env.api.animate(el, name);
    same(name + ': animate -> true', ok, true);
    same(name + ': класс на элементе', has(el, expectations[i][1]), true);
    if (expectations[i][2]) {
      same(name + ': класс направления', has(el, expectations[i][2]), true);
    } else {
      same(name + ': направление не нужно',
        has(el, 'orbit-anim-from-left') || has(el, 'orbit-anim-from-right'), false);
    }
  }

  same('семь движений считаются', env.api.running(), 7);
  advance(env.clock, 119);
  same('t=119: все семь живы', env.api.running(), 7);
  advance(env.clock, 1);
  same('t=120: два fast-движения завершились', env.api.running(), 5);
  advance(env.clock, 80);
  same('t=200: три base-движения завершились', env.api.running(), 2);
  advance(env.clock, 120);
  same('t=320: slow-движения завершились', env.api.running(), 0);

  for (i = 0; i < expectations.length; i++) {
    var doneEl = makeEnv(source);
    var testEl = makeElement('done-' + expectations[i][0]);
    doneEl.api.animate(testEl, expectations[i][0]);
    advance(doneEl.clock, 320);
    same(expectations[i][0] + ': класс снят', has(testEl, expectations[i][1]), false);
    same(expectations[i][0] + ': класс направления снят',
      has(testEl, 'orbit-anim-from-left') || has(testEl, 'orbit-anim-from-right'), false);
  }

  var left = makeEnv(source);
  var leftEl = makeElement('left-tray');
  left.api.animate(leftEl, 'traySlide', { direction: 'left' });
  same('traySlide direction=left', has(leftEl, 'orbit-anim-from-left'), true);
  same('traySlide direction=left не ставит right', has(leftEl, 'orbit-anim-from-right'), false);

  var right = makeEnv(source);
  var rightEl = makeElement('right-wipe');
  right.api.animate(rightEl, 'channelWipe', { direction: 'right' });
  same('channelWipe direction=right', has(rightEl, 'orbit-anim-from-right'), true);
  same('channelWipe direction=right не ставит left', has(rightEl, 'orbit-anim-from-left'), false);
}

function testCallbackTiming(source) {
  var env = makeEnv(source);
  var el = makeElement('screen');
  var done = makeCounter();
  var ok = env.api.animate(el, 'screenFade', done.fn);

  same('animate запустил движение', ok, true);
  same('класс стоит сразу', has(el, 'orbit-anim-screen-fade'), true);
  same('взведён один таймер', pendingTimers(env.clock), 1);
  same('до финиша running = 1', env.api.running(), 1);

  advance(env.clock, 199);
  same('199 ms: колбэк ещё не зван', done.calls, 0);
  same('199 ms: класс ещё стоит', has(el, 'orbit-anim-screen-fade'), true);

  advance(env.clock, 1);
  same('200 ms: колбэк зван один раз', done.calls, 1);
  same('200 ms: класс снят до колбэка', has(el, 'orbit-anim-screen-fade'), false);
  same('200 ms: running = 0', env.api.running(), 0);
  same('200 ms: таймеров не осталось', pendingTimers(env.clock), 0);

  advance(env.clock, 1000);
  same('позже колбэк не повторяется', done.calls, 1);

  /* opts.duration перекрывает токен и ставит inline-длительность,
     затем возвращает прежнее значение. */
  var slowEl = makeElement('toast');
  slowEl.style.animationDuration = '400ms';
  slowEl.style.webkitAnimationDuration = '400ms';
  var slowDone = makeCounter();
  env.api.animate(slowEl, 'toastIn', { duration: 500, done: slowDone.fn });
  same('override: inline animation-duration', slowEl.style.animationDuration, '500ms');
  same('override: inline -webkit- длительность', slowEl.style.webkitAnimationDuration, '500ms');
  advance(env.clock, 499);
  same('override: 499 ms — ещё тихо', slowDone.calls, 0);
  advance(env.clock, 1);
  same('override: 500 ms — колбэк', slowDone.calls, 1);
  same('override: прежняя длительность восстановлена',
    slowEl.style.animationDuration, '400ms');
  same('override: прежняя -webkit- длительность восстановлена',
    slowEl.style.webkitAnimationDuration, '400ms');
}

function testGuards(source) {
  var env = makeEnv(source);
  var done = makeCounter();

  same('null-элемент -> false', env.api.animate(null, 'screenFade', done.fn), false);
  same('null-элемент: колбэк отложен', done.calls, 0);
  advance(env.clock, 0);
  same('null-элемент: колбэк всё равно зван', done.calls, 1);

  var el = makeElement('unknown');
  var unknownDone = makeCounter();
  same('неизвестное имя -> false', env.api.animate(el, 'doesNotExist', unknownDone.fn), false);
  same('неизвестное имя: класс не ставится', el.className, '');
  advance(env.clock, 0);
  same('неизвестное имя: колбэк зван', unknownDone.calls, 1);

  env.api.enable(false);
  var offEl = makeElement('off');
  var offDone = makeCounter();
  same('выключено -> false', env.api.animate(offEl, 'screenFade', offDone.fn), false);
  same('выключено: класса нет', offEl.className, '');
  same('выключено: колбэк не синхронный', offDone.calls, 0);
  advance(env.clock, 0);
  same('выключено: колбэк на следующем тике', offDone.calls, 1);
  advance(env.clock, 1000);
  same('выключено: движения не было', offEl.className, '');
  same('выключено: колбэк не повторяется', offDone.calls, 1);

  var bare = makeEnv(source);
  var bareEl = { offsetWidth: 1, style: {} };
  var bareDone = makeCounter();
  var bareOk;
  try {
    bareOk = bare.api.animate(bareEl, 'focusScale', bareDone.fn);
    advance(bare.clock, 120);
    same('элемент без classList: движение запустилось', bareOk, true);
    same('элемент без classList: колбэк зван', bareDone.calls, 1);
  } catch (error) {
    check(false, 'элемент без classList не роняет модуль', error.message);
  }
}

function testRestart(source) {
  var env = makeEnv(source);
  var el = makeElement('card');
  var first = makeCounter();
  var second = makeCounter();

  env.api.animate(el, 'screenFade', first.fn);
  advance(env.clock, 100);
  env.api.animate(el, 'toastIn', second.fn);

  same('перезапуск: старый класс снят', has(el, 'orbit-anim-screen-fade'), false);
  same('перезапуск: новый класс стоит', has(el, 'orbit-anim-toast-in'), true);
  same('перезапуск: старый колбэк отброшен', first.calls, 0);
  same('перезапуск: один активный таймер', pendingTimers(env.clock), 1);

  advance(env.clock, 119);
  same('перезапуск: новый колбэк ещё ждёт', second.calls, 0);
  advance(env.clock, 1);
  same('перезапуск: новый колбэк зван', second.calls, 1);
  advance(env.clock, 1000);
  same('перезапуск: старый колбэк так и не зван', first.calls, 0);
  same('перезапуск: класс снят', has(el, 'orbit-anim-toast-in'), false);
}

function testStagger(source) {
  var env = makeEnv(source);
  var a = makeElement('a');
  var b = makeElement('b');
  var c = makeElement('c');
  var done = makeCounter();
  var ok = env.api.stagger([a, b, c], 'landingReveal', 80, done.fn);

  same('stagger запустился', ok, true);
  same('t=0: первый класс', has(a, 'orbit-anim-landing-reveal'), true);
  same('t=0: второй ждёт', has(b, 'orbit-anim-landing-reveal'), false);
  same('t=0: третий ждёт', has(c, 'orbit-anim-landing-reveal'), false);
  same('t=0: running = 3 (1 активный + 2 ожидания)', env.api.running(), 3);

  advance(env.clock, 79);
  same('t=79: второй ещё ждёт', has(b, 'orbit-anim-landing-reveal'), false);
  advance(env.clock, 1);
  same('t=80: второй стартовал', has(b, 'orbit-anim-landing-reveal'), true);
  same('t=80: первый ещё активен', has(a, 'orbit-anim-landing-reveal'), true);

  advance(env.clock, 80);
  same('t=160: третий стартовал', has(c, 'orbit-anim-landing-reveal'), true);
  same('t=160: running по-прежнему 3', env.api.running(), 3);

  advance(env.clock, 159);
  same('t=319: общий колбэк не зван', done.calls, 0);
  advance(env.clock, 1);
  same('t=320: первый финишировал', has(a, 'orbit-anim-landing-reveal'), false);
  same('t=320: общий колбэк ещё не зван', done.calls, 0);

  advance(env.clock, 159);
  same('t=479: общий колбэк всё ещё ждёт', done.calls, 0);
  advance(env.clock, 1);
  same('t=480: общий колбэк зван один раз', done.calls, 1);
  same('t=480: все классы сняты',
    has(a, 'orbit-anim-landing-reveal') || has(b, 'orbit-anim-landing-reveal') ||
    has(c, 'orbit-anim-landing-reveal'), false);
  same('t=480: running = 0', env.api.running(), 0);
  same('t=480: таймеров нет', pendingTimers(env.clock), 0);

  /* Шаг 0: все стартуют на ближайшем тике, колбэк — после самой длинной. */
  var zero = makeEnv(source);
  var z1 = makeElement('z1');
  var z2 = makeElement('z2');
  var zeroDone = makeCounter();
  zero.api.stagger([z1, z2], 'toastIn', 0, zeroDone.fn);
  same('шаг 0: второй ещё на тике 0', has(z2, 'orbit-anim-toast-in'), false);
  advance(zero.clock, 0);
  same('шаг 0: оба класса стоят',
    has(z1, 'orbit-anim-toast-in') && has(z2, 'orbit-anim-toast-in'), true);
  advance(zero.clock, 119);
  same('шаг 0: колбэк ещё ждёт', zeroDone.calls, 0);
  advance(zero.clock, 1);
  same('шаг 0: колбэк зван', zeroDone.calls, 1);

  /* Пустой список и null-элементы не вешают вызывающего. */
  var empty = makeEnv(source);
  var emptyDone = makeCounter();
  same('пустой stagger -> false', empty.api.stagger([], 'landingReveal', 40, emptyDone.fn), false);
  advance(empty.clock, 0);
  same('пустой stagger: колбэк на следующем тике', emptyDone.calls, 1);

  var gaps = makeEnv(source);
  var only = makeElement('only');
  var gapsDone = makeCounter();
  gaps.api.stagger([null, only, null], 'toastIn', 100, gapsDone.fn);
  same('null-элементы пропущены, единственный стартует сразу',
    has(only, 'orbit-anim-toast-in'), true);
  advance(gaps.clock, 120);
  same('null-элементы: колбэк зван', gapsDone.calls, 1);

  var off = makeEnv(source);
  off.api.enable(false);
  var offA = makeElement('off-a');
  var offB = makeElement('off-b');
  var offDone = makeCounter();
  same('выключенный stagger -> false',
    off.api.stagger([offA, offB], 'landingReveal', 40, offDone.fn), false);
  same('выключенный stagger: классов нет',
    offA.className === '' && offB.className === '', true);
  advance(off.clock, 0);
  same('выключенный stagger: колбэк зван', offDone.calls, 1);
}

function testCancel(source) {
  var env = makeEnv(source);
  var el = makeElement('cancel-me');
  var done = makeCounter();

  env.api.animate(el, 'screenFade', done.fn);
  advance(env.clock, 50);
  same('cancel -> true', env.api.cancel(el), true);
  same('cancel: класс снят', has(el, 'orbit-anim-screen-fade'), false);
  same('cancel: running = 0', env.api.running(), 0);
  same('cancel: таймер погашен', pendingTimers(env.clock), 0);
  advance(env.clock, 1000);
  same('cancel: колбэк не зван', done.calls, 0);
  same('повторный cancel -> false', env.api.cancel(el), false);
  same('cancel(null) -> false', env.api.cancel(null), false);
  same('cancel чужого элемента -> false', env.api.cancel(makeElement('stranger')), false);

  /* Отмена ожидающего участника отменяет всю последовательность. */
  var seq = makeEnv(source);
  var a = makeElement('seq-a');
  var b = makeElement('seq-b');
  var seqDone = makeCounter();
  seq.api.stagger([a, b], 'landingReveal', 100, seqDone.fn);
  advance(seq.clock, 0);
  same('последовательность: первый стартовал', has(a, 'orbit-anim-landing-reveal'), true);
  same('последовательность: cancel(b) -> true', seq.api.cancel(b), true);
  advance(seq.clock, 100);
  same('последовательность: отменённый b не стартовал',
    has(b, 'orbit-anim-landing-reveal'), false);
  advance(seq.clock, 1000);
  same('последовательность: a завершился', has(a, 'orbit-anim-landing-reveal'), false);
  same('последовательность: общий колбэк не зван', seqDone.calls, 0);
  same('последовательность: running = 0', seq.api.running(), 0);
}

function testCancelAll(source) {
  var env = makeEnv(source);
  var first = makeElement('first');
  var second = makeElement('second');
  var d1 = makeCounter();
  var d2 = makeCounter();

  env.api.animate(first, 'screenFade', d1.fn);
  env.api.animate(second, 'bannerIn', d2.fn);
  advance(env.clock, 100);
  env.api.cancelAll();

  same('cancelAll: первый класс снят', has(first, 'orbit-anim-screen-fade'), false);
  same('cancelAll: второй класс снят', has(second, 'orbit-anim-banner-in'), false);
  same('cancelAll: running = 0', env.api.running(), 0);
  same('cancelAll: таймеров нет', pendingTimers(env.clock), 0);
  advance(env.clock, 1000);
  same('cancelAll: колбэки не званы', d1.calls + d2.calls, 0);
}

function testEnableCancels(source) {
  var env = makeEnv(source);
  var el = makeElement('running');
  var done = makeCounter();

  env.api.animate(el, 'screenFade', done.fn);
  env.api.enable(false);
  same('enable(false): класс снят', has(el, 'orbit-anim-screen-fade'), false);
  same('enable(false): running = 0', env.api.running(), 0);
  same('enable(false): таймеров нет', pendingTimers(env.clock), 0);
  advance(env.clock, 1000);
  same('enable(false): колбэк не зван', done.calls, 0);
}

function testExternalNoAnim(source) {
  var env = makeEnv(source);
  var el = makeElement('external');
  var done = makeCounter();

  env.root.classList.add('no-anim');
  same('внешний no-anim: animate -> false',
    env.api.animate(el, 'screenFade', done.fn), false);
  same('внешний no-anim: класса нет', el.className, '');
  advance(env.clock, 0);
  same('внешний no-anim: колбэк зван', done.calls, 1);

  env.root.classList.remove('no-anim');
  same('класс снят: animate снова работает',
    env.api.animate(el, 'screenFade'), true);
  same('класс снят: класс стоит', has(el, 'orbit-anim-screen-fade'), true);
  advance(env.clock, 200);
  same('класс снят: движение завершилось', has(el, 'orbit-anim-screen-fade'), false);
}

function testSourceHygiene(source) {
  check(source.indexOf('=>') < 0, 'ES5: нет стрелок');
  check(!/(^|[^\w$])(let|const)\s+[A-Za-z_$]/.test(source), 'ES5: нет let/const');
  check(!/\bclass\s+[A-Za-z_$][\w$]*\s*\{/.test(source), 'ES5: нет class');
  check(source.indexOf('`') < 0, 'ES5: нет шаблонных строк');
  check(!/\bPromise\b/.test(source), 'ES5: нет Promise');
  check(source.indexOf('setInterval') < 0, 'нет setInterval: движение конечно');
  check(!/\brequestAnimationFrame\s*\(/.test(source),
    'нет rAF: завершение детерминировано таймером');
  check(!/addEventListener\s*\(\s*['"]transitionend/.test(source),
    'transitionend не подписан: чужая transition не завершает движение');
}

function testCssContract(source) {
  var env = makeEnv(source);
  var api = env.api;

  if (!fs.existsSync(CSS_PATH)) {
    check(false, 'css/anim.css существует', CSS_PATH);
    return;
  }
  var css = fs.readFileSync(CSS_PATH, 'utf8');
  var code = css.replace(/\/\*[\s\S]*?\*\//g, '');
  var i;

  contains('css: есть fast 120ms', css, '120ms');
  contains('css: есть base 200ms', css, '200ms');
  contains('css: есть slow 320ms', css, '320ms');
  check(css.indexOf('@-webkit-keyframes') >= 0, 'css: есть -webkit-keyframes');
  check(css.indexOf('@keyframes') >= 0, 'css: есть @keyframes');
  check(code.indexOf('infinite') < 0, 'css: нет бесконечных анимаций');
  check(!/var\s*\(\s*--/.test(code), 'css: нет CSS-переменных');
  check(code.indexOf('backdrop-filter') < 0, 'css: нет backdrop-filter');
  check(!/display\s*:\s*grid/.test(code), 'css: нет grid');
  check(!/(^|[^-])\bgap\s*:/.test(code), 'css: нет gap');

  var names = ['screenFade', 'traySlide', 'focusScale', 'bannerIn',
    'toastIn', 'landingReveal', 'channelWipe'];
  for (i = 0; i < names.length; i++) {
    contains('css: правило для ' + names[i], css, api.motions[names[i]].className);
  }
  contains('css: направление left', css, 'orbit-anim-from-left');
  contains('css: направление right', css, 'orbit-anim-from-right');
  contains('css: html.no-anim гасит движение', css, 'html.no-anim .orbit-anim-screen-fade');
}

function runSuite(source) {
  checks = 0;
  passed = 0;
  failed = 0;
  failures = [];
  testModuleShape(source);
  testEnable(source);
  testMotionClasses(source);
  testCallbackTiming(source);
  testGuards(source);
  testRestart(source);
  testStagger(source);
  testCancel(source);
  testCancelAll(source);
  testEnableCancels(source);
  testExternalNoAnim(source);
  testSourceHygiene(source);
  testCssContract(source);
  return { passed: passed, failed: failed, checks: checks, failures: failures };
}

function printSummary(result) {
  var index;
  for (index = 0; index < result.failures.length; index++) {
    console.log('  ' + result.failures[index]);
  }
  console.log('passed: ' + result.passed + ', failed: ' + result.failed +
    ', checks: ' + result.checks);
}

/* ---------------------------------------------------------------
   Саботаж: каждый мутант обязан уронить хотя бы одну проверку.
   --------------------------------------------------------------- */

var MUTATIONS = [
  {
    name: 'анимация запускается при выключенных анимациях',
    search: '    if (!el || !motion || !effectiveEnabled()) {\n' +
            '      if (done) { later(done, 0); }\n' +
            '      return false;\n' +
            '    }',
    replace: '    if (!el || !motion) {\n' +
             '      return false;\n' +
             '    }'
  },
  {
    name: 'null-элемент не отсекается в animate',
    search: '    if (!el || !motion || !effectiveEnabled()) {\n' +
            '      if (done) { later(done, 0); }\n' +
            '      return false;\n' +
            '    }',
    replace: '    if (!motion || !effectiveEnabled()) {\n' +
             '      if (done) { later(done, 0); }\n' +
             '      return false;\n' +
             '    }'
  },
  {
    name: 'колбэк никогда не вызывается',
    search: '    rec.timer = later(function () { finish(rec); }, duration);',
    replace: '    rec.timer = later(function () { void rec; }, duration);'
  },
  {
    name: 'класс движения не добавляется',
    search: '    addClass(el, motion.className);',
    replace: "    addClass(el, 'orbit-anim-unknown');"
  },
  {
    name: 'класс движения не снимается после финиша',
    search: '    removeClass(rec.el, rec.motion.className);',
    replace: "    removeClass(rec.el, 'orbit-anim-unknown');"
  },
  {
    name: 'cancel не гасит таймер',
    search: '    dropTimer(rec.timer);',
    replace: '    rec.timer = rec.timer;'
  },
  {
    name: 'enable(false) не отменяет текущие движения',
    search: '    if (!next) { cancelAll(); }',
    replace: '    if (false) { cancelAll(); }'
  },
  {
    name: 'enable(false) не ставит html.no-anim',
    search: "    setRootClass('no-anim', !next);",
    replace: "    setRootClass('no-anim', false);"
  },
  {
    name: 'внешний html.no-anim игнорируется',
    search: "    return enabled && !hasClass(rootEl(), 'no-anim');",
    replace: '    return enabled;'
  },
  {
    name: 'направление движения всегда right',
    search: "    return dir === 'left' ? FROM_LEFT : FROM_RIGHT;",
    replace: '    return FROM_RIGHT;'
  },
  {
    name: 'stagger игнорирует шаг',
    search: '      startRecord.timer = later(fire, index * step);',
    replace: '      startRecord.timer = later(fire, 0);'
  },
  {
    name: 'stagger зовёт done после первого элемента',
    search: '      if (group.remaining === 0) {',
    replace: '      if (group.remaining >= 0) {'
  },
  {
    name: 'stagger никогда не завершается',
    search: '      group.remaining--;',
    replace: '      group.remaining = group.remaining;'
  },
  {
    name: 'cancel не отменяет отложенный старт stagger',
    search: '          cancelGroup(groups[i]);\n' +
            '          touched = true;',
    replace: '          removeGroup(groups[i]);\n' +
             '          touched = true;'
  },
  {
    name: 'opts.duration игнорируется',
    search: '    var ms = obj ? obj.duration : null;',
    replace: '    var ms = null;'
  },
  {
    name: 'встроенная длительность не восстанавливается',
    search: '    rec.el.style.animationDuration = rec.prevDuration;',
    replace: "    rec.el.style.animationDuration = '';"
  },
  {
    name: 'running() не считает ожидающие старты stagger',
    search: '      total += groups[i].starts.length;',
    replace: '      total += 0;'
  },
  {
    name: 'пустой stagger не зовёт callback',
    search: '    if (!motion || !members.length || !effectiveEnabled()) {\n' +
            '      if (done) { later(done, 0); }\n' +
            '      return false;\n' +
            '    }',
    replace: '    if (!motion || !effectiveEnabled()) {\n' +
             '      if (done) { later(done, 0); }\n' +
             '      return false;\n' +
             '    }'
  },
  {
    name: 'элемент без classList роняет addClass',
    search: '    if (el && el.classList) { el.classList.add(name); }',
    replace: '    el.classList.add(name);'
  }
];

function selfTest(source) {
  var ok = true;
  var base = runSuite(source);
  console.log('SELF-TEST baseline: ' + base.passed + ' passed, ' + base.failed +
    ' failed, ' + base.checks + ' checks');
  if (base.failed !== 0) { ok = false; }

  var index;
  for (index = 0; index < MUTATIONS.length; index++) {
    var mutation = MUTATIONS[index];
    var occurrences = source.split(mutation.search).length - 1;
    if (occurrences !== 1) {
      console.log('SABOTAGE FAIL: ' + mutation.name +
        ' (mutation target occurs ' + occurrences + ' times)');
      ok = false;
      continue;
    }
    var mutated = source.replace(mutation.search, mutation.replace);
    var result;
    try {
      result = runSuite(mutated);
    } catch (error) {
      console.log('SABOTAGE PASS: ' + mutation.name +
        ' (suite throws: ' + error.message + ')');
      continue;
    }
    var caught = result.failed > 0;
    console.log('SABOTAGE ' + (caught ? 'PASS' : 'FAIL') + ': ' + mutation.name +
      ' (' + result.failed + ' FAIL)');
    if (caught) {
      console.log('    e.g. ' + result.failures.slice(0, 2).join('; '));
    } else {
      ok = false;
    }
  }

  console.log('');
  console.log('RESULT: ' + (ok ? 'PASS' : 'FAIL'));
  process.exit(ok ? 0 : 1);
}

/* --- запуск --------------------------------------------------------------- */
var source = fs.readFileSync(MODULE_PATH, 'utf8');

if (SELF_TEST) {
  selfTest(source);
} else {
  var result = runSuite(source);
  printSummary(result);
  console.log('RESULT: ' + (result.failed === 0 ? 'PASS' : 'FAIL'));
  process.exit(result.failed === 0 ? 0 : 1);
}
