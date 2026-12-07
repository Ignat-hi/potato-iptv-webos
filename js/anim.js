/* ============================================================
   Potato IPTV — animation layer (js/anim.js)
   ------------------------------------------------------------
   One orchestrated moment per action, never decoration. The
   layer only toggles named classes; css/anim.css owns the
   keyframes. All motion is transform/opacity, one-shot, finite.
   Target: LG webOS 3.0 (Chromium 38). Strict ES5.

   Timing tokens (also mirrored in css/anim.css):
     fast  120 ms — focus tick, toast slip
     base  200 ms — screen fade, tray slide, banner ticket
     slow  320 ms — landing reveal, channel wipe

   API (window.OrbitAnim):
     enable(bool)            switch the layer; mirrors the existing
                             «Анимации» setting by toggling html.no-anim
     isEnabled()             internal state (does not read the DOM)
     animate(el, name, opts) class-driven motion on one element.
         opts: function (done) or {
           done:      function ()   called once after cleanup,
           duration:  ms            overrides the motion token,
           direction: 'left'|'right' for traySlide / channelWipe
         }
         Returns true when a motion started, false when the element is
         missing, the name is unknown, or animations are off.
         In every non-starting case the done callback still fires on
         the next tick, so caller flows never hang.
     stagger(list, name, stepMs, opts)
         one motion per element, stepMs apart, in list order.
         Same opts as animate; the done callback fires after the last
         element.
     cancel(el)              stop the motion on el (and the whole
                             stagger sequence it belongs to); its callback
                             is NOT called.
     cancelAll()             stop everything, callback-free.
     timings / motions / running()  read-only introspection for QA.

   Completion contract: the module removes the motion marker first, then
   calls done, so a callback may start the next motion on the same
   element. Callers must already hold the element's final state class
   (.is-active / .is-on / .is-focused) when they start a motion: the
   class is removed at the end and the element settles on that state.
   Callbacks are driven by a timer equal to the duration (deterministic,
   testable); transitionend is deliberately not used, so unrelated
   transitions on the same element cannot complete a motion early.

   No interval, no loop, no requestAnimationFrame: pending timers only.
   ============================================================ */

(function (global) {
  'use strict';

  var doc = global.document;

  var TIMINGS = {
    fast: 120,
    base: 200,
    slow: 320
  };

  /* Names, classes and default durations. css/anim.css must carry one
     rule per className with exactly the same duration. */
  var MOTIONS = {
    screenFade:    { className: 'orbit-anim-screen-fade',    ms: TIMINGS.base },
    traySlide:     { className: 'orbit-anim-tray-slide',     ms: TIMINGS.base, dir: 'right' },
    focusScale:    { className: 'orbit-anim-focus-scale',    ms: TIMINGS.fast },
    bannerIn:      { className: 'orbit-anim-banner-in',      ms: TIMINGS.base },
    toastIn:       { className: 'orbit-anim-toast-in',       ms: TIMINGS.fast },
    landingReveal: { className: 'orbit-anim-landing-reveal', ms: TIMINGS.slow },
    channelWipe:   { className: 'orbit-anim-channel-wipe',   ms: TIMINGS.slow, dir: 'left' }
  };

  var FROM_LEFT = 'orbit-anim-from-left';
  var FROM_RIGHT = 'orbit-anim-from-right';

  var enabled = true;
  /* Running motions: { el, motion, dirClass, timer, done, group,
     durationApplied, prevDuration, prevWebkitDuration }. */
  var active = [];
  /* Stagger sequences: { cancelled, remaining, starts: [{el, timer}] }. */
  var groups = [];

  /* ------------------------------------------------------------
     DOM helpers — every one is safe with a missing element.
     ------------------------------------------------------------ */

  function rootEl() {
    return (doc && doc.documentElement) ? doc.documentElement : null;
  }

  function hasClass(el, name) {
    return !!(el && el.classList && name && el.classList.contains(name));
  }

  function addClass(el, name) {
    if (!name || hasClass(el, name)) { return; }
    if (el && el.classList) { el.classList.add(name); }
  }

  function removeClass(el, name) {
    if (!name || !hasClass(el, name)) { return; }
    if (el && el.classList) { el.classList.remove(name); }
  }

  function setRootClass(name, on_) {
    var el = rootEl();
    if (!el) { return; }
    if (on_) { addClass(el, name); } else { removeClass(el, name); }
  }

  /* The app already disables CSS motion with html.no-anim. Reading the
     class here means the layer honours the «Анимации» setting even when
     app.js only toggles the class and does not call enable(). */
  function effectiveEnabled() {
    return enabled && !hasClass(rootEl(), 'no-anim');
  }

  function stripMotionClasses(el) {
    var name;
    for (name in MOTIONS) {
      if (Object.prototype.hasOwnProperty.call(MOTIONS, name)) {
        removeClass(el, MOTIONS[name].className);
      }
    }
    removeClass(el, FROM_LEFT);
    removeClass(el, FROM_RIGHT);
  }

  /* Reading offsetWidth flushes layout so a class removed and re-added
     in the same tick restarts its keyframes. */
  function reflow(el) {
    if (el && typeof el.offsetWidth === 'number') { return el.offsetWidth; }
    return 0;
  }

  /* ------------------------------------------------------------
     Timers — captured through the global so tests inject fake ones.
     A host without setTimeout completes synchronously, never hangs.
     ------------------------------------------------------------ */

  function later(fn, ms) {
    if (typeof global.setTimeout !== 'function') {
      fn();
      return 0;
    }
    return global.setTimeout(fn, ms);
  }

  function dropTimer(id) {
    if (id && typeof global.clearTimeout === 'function') {
      global.clearTimeout(id);
    }
  }

  /* ------------------------------------------------------------
     Option parsing
     ------------------------------------------------------------ */

  function optsObject(opts) {
    return (opts && typeof opts === 'object') ? opts : null;
  }

  function doneOf(opts) {
    if (typeof opts === 'function') { return opts; }
    var obj = optsObject(opts);
    if (obj && typeof obj.done === 'function') { return obj.done; }
    return null;
  }

  function durationOf(motion, opts) {
    var obj = optsObject(opts);
    var ms = obj ? obj.duration : null;
    if (typeof ms !== 'number' || !isFinite(ms) || ms <= 0) {
      return motion.ms;
    }
    return Math.round(ms);
  }

  function directionOf(motion, opts) {
    if (!motion.dir) { return null; }
    var obj = optsObject(opts);
    var dir = obj ? obj.direction : null;
    if (dir !== 'left' && dir !== 'right') { dir = motion.dir; }
    return dir === 'left' ? FROM_LEFT : FROM_RIGHT;
  }

  /* ------------------------------------------------------------
     Inline duration override — only when opts.duration differs from
     the motion token. Restored when the motion ends.
     ------------------------------------------------------------ */

  function applyDuration(el, ms) {
    var saved = { normal: '', webkit: '' };
    if (!el || !el.style) { return saved; }
    saved.normal = el.style.animationDuration || '';
    saved.webkit = el.style.webkitAnimationDuration || '';
    el.style.animationDuration = ms + 'ms';
    el.style.webkitAnimationDuration = ms + 'ms';
    return saved;
  }

  function restoreDuration(rec) {
    if (!rec.durationApplied || !rec.el || !rec.el.style) { return; }
    rec.el.style.animationDuration = rec.prevDuration;
    rec.el.style.webkitAnimationDuration = rec.prevWebkitDuration;
  }

  /* ------------------------------------------------------------
     Active motions
     ------------------------------------------------------------ */

  function detach(rec) {
    var index = active.indexOf(rec);
    if (index >= 0) { active.splice(index, 1); }
    dropTimer(rec.timer);
    rec.timer = 0;
    removeClass(rec.el, rec.motion.className);
    if (rec.dirClass) { removeClass(rec.el, rec.dirClass); }
    restoreDuration(rec);
  }

  function finish(rec) {
    detach(rec);
    if (typeof rec.done === 'function') { rec.done(); }
  }

  function start(el, name, duration, dirClass, done, group) {
    var motion = MOTIONS[name];
    var i;

    /* One motion per element: a new one silently replaces a running one
       (its callback is dropped, not called). */
    for (i = active.length - 1; i >= 0; i--) {
      if (active[i].el === el) {
        if (active[i].group) { cancelGroup(active[i].group); }
        detach(active[i]);
      }
    }

    stripMotionClasses(el);
    reflow(el);

    var rec = {
      el: el,
      motion: motion,
      dirClass: dirClass,
      timer: 0,
      done: done,
      group: group || null,
      durationApplied: false,
      prevDuration: '',
      prevWebkitDuration: ''
    };

    if (duration !== motion.ms) {
      var saved = applyDuration(el, duration);
      rec.durationApplied = true;
      rec.prevDuration = saved.normal;
      rec.prevWebkitDuration = saved.webkit;
    }

    active.push(rec);
    addClass(el, motion.className);
    if (dirClass) { addClass(el, dirClass); }

    rec.timer = later(function () { finish(rec); }, duration);
    return rec;
  }

  /* ------------------------------------------------------------
     Stagger groups
     ------------------------------------------------------------ */

  function dropStarts(group) {
    var i;
    for (i = 0; i < group.starts.length; i++) {
      dropTimer(group.starts[i].timer);
      group.starts[i].timer = 0;
    }
    group.starts = [];
  }

  function removeGroup(group) {
    var index = groups.indexOf(group);
    if (index >= 0) { groups.splice(index, 1); }
  }

  function cancelGroup(group) {
    group.cancelled = true;
    dropStarts(group);
    removeGroup(group);
  }

  /* One member of a stagger: wait index*step, then start its motion.
     Defined outside the loop so the closure is created once per member,
     not once per loop iteration. */
  function scheduleMember(group, index, el, name, duration, dirClass, step, done) {
    var startRecord = { el: el, timer: 0 };

    group.starts.push(startRecord);

    function memberDone() {
      if (group.cancelled) { return; }
      group.remaining--;
      if (group.remaining === 0) {
        removeGroup(group);
        if (done) { done(); }
      }
    }

    function fire() {
      var pendingIndex;
      startRecord.timer = 0;
      pendingIndex = group.starts.indexOf(startRecord);
      if (pendingIndex >= 0) { group.starts.splice(pendingIndex, 1); }
      if (group.cancelled) { return; }
      start(el, name, duration, dirClass, memberDone, group);
    }

    if (index === 0) {
      fire();
    } else {
      startRecord.timer = later(fire, index * step);
    }
  }

  /* ------------------------------------------------------------
     Public API
     ------------------------------------------------------------ */

  function enable(on_) {
    var next = !!on_;
    if (!next) { cancelAll(); }
    enabled = next;
    setRootClass('no-anim', !next);
  }

  function animate(el, name, opts) {
    var motion = MOTIONS[name];
    var done = doneOf(opts);

    if (!el || !motion || !effectiveEnabled()) {
      if (done) { later(done, 0); }
      return false;
    }

    start(el, name, durationOf(motion, opts), directionOf(motion, opts), done, null);
    return true;
  }

  function stagger(list, name, stepMs, opts) {
    var motion = MOTIONS[name];
    var done = doneOf(opts);
    var members = [];
    var step;
    var duration;
    var dirClass;
    var group;
    var i;

    if (list && typeof list.length === 'number') {
      for (i = 0; i < list.length; i++) {
        if (list[i]) { members.push(list[i]); }
      }
    }

    if (!motion || !members.length || !effectiveEnabled()) {
      if (done) { later(done, 0); }
      return false;
    }

    step = (typeof stepMs === 'number' && isFinite(stepMs) && stepMs > 0) ?
      Math.round(stepMs) : 0;
    duration = durationOf(motion, opts);
    dirClass = directionOf(motion, opts);
    group = { cancelled: false, remaining: members.length, starts: [] };
    groups.push(group);

    for (i = 0; i < members.length; i++) {
      scheduleMember(group, i, members[i], name, duration, dirClass, step, done);
    }
    return true;
  }

  function cancel(el) {
    if (!el) { return false; }
    var touched = false;
    var i;
    var j;

    for (i = active.length - 1; i >= 0; i--) {
      if (active[i].el === el) {
        if (active[i].group) { cancelGroup(active[i].group); }
        detach(active[i]);
        touched = true;
      }
    }

    /* A pending member cancels its whole sequence: a stagger that lost
       one element is no longer the moment it was planned as. */
    for (i = groups.length - 1; i >= 0; i--) {
      for (j = 0; j < groups[i].starts.length; j++) {
        if (groups[i].starts[j].el === el) {
          cancelGroup(groups[i]);
          touched = true;
          break;
        }
      }
    }
    return touched;
  }

  function cancelAll() {
    while (active.length) {
      detach(active[active.length - 1]);
    }
    while (groups.length) {
      cancelGroup(groups[groups.length - 1]);
    }
  }

  function running() {
    var total = active.length;
    var i;
    for (i = 0; i < groups.length; i++) {
      total += groups[i].starts.length;
    }
    return total;
  }

  /* ------------------------------------------------------------
     Export
     ------------------------------------------------------------ */

  var PUBLIC_MOTIONS = {};
  (function () {
    var name;
    for (name in MOTIONS) {
      if (Object.prototype.hasOwnProperty.call(MOTIONS, name)) {
        PUBLIC_MOTIONS[name] = {
          className: MOTIONS[name].className,
          ms: MOTIONS[name].ms,
          direction: MOTIONS[name].dir || null
        };
      }
    }
  }());

  enabled = !hasClass(rootEl(), 'no-anim');

  global.OrbitAnim = {
    enable: enable,
    isEnabled: function () { return enabled; },
    animate: animate,
    stagger: stagger,
    cancel: cancel,
    cancelAll: cancelAll,
    timings: TIMINGS,
    motions: PUBLIC_MOTIONS,
    running: running
  };
})(window);
