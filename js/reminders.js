/*
 * js/reminders.js — Orbit IPTV: напоминания о программах EPG.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * API (window.OrbitReminders):
 *
 *   create(storage, options) -> instance
 *       storage  — { getItem(key), setItem(key, value), removeItem(key) };
 *                  null или сломанный storage — список живёт только в памяти.
 *       options  — {
 *                    key: 'orbit.reminders.v1',
 *                    now: function () { return epochMs; } | epochMs,  // часы (тесты)
 *                    earlyMs: 60000,                        // за сколько до start
 *                    keepMs: 86400000                       // сколько хранить после stop
 *                  }
 *
 *   instance:
 *     add({ channelId, channelName, programme }) -> reminder | null
 *     remove(id)     -> boolean
 *     list()         -> [reminder]  копии; по возрастанию start, при равенстве — по id
 *     due(now)       -> [reminder]  копии: start - earlyMs <= now < stop и ещё не fired
 *     markFired(id)  -> boolean     идемпотентно
 *     prune(now)     -> [id]        удалённые: fired или now - stop > keepMs
 *     clear()        -> number      сколько удалено
 *
 *   reminder = {
 *     id: 'ntv@1764417600000',       // channelId + '@' + programme.start
 *     channelId: 'ntv',
 *     channelName: 'НТВ',
 *     programme: { start: epochMs, stop: epochMs, title: '...' },
 *     fired: false
 *   }
 *
 * id стабилен: channelId после trim + '@' + programme.start; повторный add
 * с тем же channelId и start заменяет запись (новое название, имя канала и
 * сброшенный fired), а не дублирует её. channelId и id в add/remove/
 * markFired нормализуются String.prototype.trim() (ES5, Chromium 38: все
 * ES5-пробелы — TAB/VT/FF/NBSP/BOM/LS/PS и Zs); пустой channelId
 * отвергается. programme.start/stop — только конечные числа epoch ms,
 * stop >= start; у программы нулевой длины окно due — [start - earlyMs,
 * start). При загрузке fired — только литерал true (1, 'true' и прочие
 * truthy дают false).
 *
 * now в due/prune — конечное число epoch ms; NaN, Infinity и не-числа
 * игнорируются. Источник времени по порядку: options.now (функция или
 * фиксированное число), затем Date.now — если часов нет, они бросают или
 * возвращают не-число.
 *
 * add(), list() и due() возвращают глубокие копии: правка результата не
 * меняет состояние и хранилище.
 *
 * Хранение: {"v":1,"reminders":[...]}. Битый JSON, чужая версия схемы,
 * не-массив reminders и невалидные записи молча отбрасываются; дубликаты
 * id схлопываются (побеждает последняя запись), после загрузки список
 * сортируется. Ошибки storage (квота, запрет доступа, исключения) не
 * бросаются: состояние в памяти остаётся рабочим, запись просто не
 * происходит. clear() сначала пишет пустой список, затем удаляет ключ
 * (без removeItem — пишет пустую строку, если может). prune пишет
 * хранилище только когда что-то удалил. Нечисловые, отрицательные и
 * не конечные earlyMs/keepMs заменяются на 60000 / 86400000; пустой или
 * нестроковый key — на DEFAULT_KEY.
 *
 * Проверки: node tests/reminders.test.js ./js/reminders.js
 * Саботаж:  node tests/reminders.test.js ./js/reminders.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.reminders.v1';
  var DEFAULT_EARLY_MS = 60000;
  var DEFAULT_KEEP_MS = 86400000;

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  /* String.prototype.trim() — ES5 (Chromium 38) и срезает все ES5-пробелы:
     ASCII, TAB, VT, FF, NBSP, BOM, LS/PS и прочие Zs. */
  function toId(value) {
    if (typeof value !== 'string') {
      return '';
    }
    return value.trim();
  }

  function isTime(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function normalizeProgramme(programme) {
    if (!programme || typeof programme !== 'object' || isArray(programme)) {
      return null;
    }
    if (!isTime(programme.start) || !isTime(programme.stop)) {
      return null;
    }
    if (programme.stop < programme.start) {
      return null;
    }
    return {
      start: programme.start,
      stop: programme.stop,
      title: typeof programme.title === 'string' ? programme.title : ''
    };
  }

  function reminderId(channelId, start) {
    return channelId + '@' + start;
  }

  function indexById(items, id) {
    var index;
    for (index = 0; index < items.length; index++) {
      if (items[index].id === id) {
        return index;
      }
    }
    return -1;
  }

  function compareReminders(left, right) {
    if (left.programme.start !== right.programme.start) {
      return left.programme.start - right.programme.start;
    }
    if (left.id < right.id) {
      return -1;
    }
    if (left.id > right.id) {
      return 1;
    }
    return 0;
  }

  function makeReminder(channelId, channelName, programme, fired) {
    return {
      id: reminderId(channelId, programme.start),
      channelId: channelId,
      channelName: channelName,
      programme: programme,
      fired: fired === true
    };
  }

  function cloneReminder(reminder) {
    return {
      id: reminder.id,
      channelId: reminder.channelId,
      channelName: reminder.channelName,
      programme: {
        start: reminder.programme.start,
        stop: reminder.programme.stop,
        title: reminder.programme.title
      },
      fired: reminder.fired
    };
  }

  /* storage на телевизоре может быть недоступен целиком */
  function readRaw(storage, key) {
    if (!storage || typeof storage.getItem !== 'function') {
      return null;
    }
    try {
      var raw = storage.getItem(key);
      return typeof raw === 'string' ? raw : null;
    } catch (error) {
      return null;
    }
  }

  function writeRaw(storage, key, text) {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    try {
      storage.setItem(key, text);
      return true;
    } catch (error) {
      return false;
    }
  }

  function dropKey(storage, key) {
    if (!storage) {
      return;
    }
    try {
      if (typeof storage.removeItem === 'function') {
        storage.removeItem(key);
      } else if (typeof storage.setItem === 'function') {
        storage.setItem(key, '');
      }
    } catch (error) {
      /* квота или запрещённый storage: ключ останется, память уже чиста */
    }
  }

  function loadItems(storage, key) {
    var raw = readRaw(storage, key);
    var out = [];
    var data;
    var index;
    var entry;
    var channelId;
    var programme;
    var reminder;
    var existing;
    if (raw === null || raw === '') {
      return out;
    }
    try {
      data = JSON.parse(raw);
    } catch (error) {
      return out;
    }
    if (!data || typeof data !== 'object' || isArray(data)) {
      return out;
    }
    if (data.v !== SCHEMA || !isArray(data.reminders)) {
      return out;
    }
    for (index = 0; index < data.reminders.length; index++) {
      entry = data.reminders[index];
      if (!entry || typeof entry !== 'object' || isArray(entry)) {
        continue;
      }
      channelId = toId(entry.channelId);
      programme = normalizeProgramme(entry.programme);
      if (!channelId || !programme) {
        continue;
      }
      reminder = makeReminder(channelId,
        typeof entry.channelName === 'string' ? entry.channelName : '',
        programme, entry.fired);
      existing = indexById(out, reminder.id);
      if (existing >= 0) {
        out[existing] = reminder;
      } else {
        out.push(reminder);
      }
    }
    out.sort(compareReminders);
    return out;
  }

  function create(storage, options) {
    var opts = options || {};
    var key = (typeof opts.key === 'string' && opts.key.length) ? opts.key : DEFAULT_KEY;
    var earlyMs = (isTime(opts.earlyMs) && opts.earlyMs >= 0) ? opts.earlyMs : DEFAULT_EARLY_MS;
    var keepMs = (isTime(opts.keepMs) && opts.keepMs >= 0) ? opts.keepMs : DEFAULT_KEEP_MS;
    var clock = null;
    var items = loadItems(storage, key);
    if (typeof opts.now === 'function') {
      clock = opts.now;
    } else if (isTime(opts.now)) {
      clock = function () {
        return opts.now;
      };
    }

    function nowMs() {
      var value = null;
      if (clock) {
        try {
          value = clock();
        } catch (error) {
          value = null;
        }
        if (isTime(value)) {
          return value;
        }
      }
      return Date.now();
    }

    function save() {
      writeRaw(storage, key, JSON.stringify({ v: SCHEMA, reminders: items }));
    }

    function add(input) {
      var channelId;
      var programme;
      var channelName;
      var reminder;
      var index;
      if (!input || typeof input !== 'object' || isArray(input)) {
        return null;
      }
      channelId = toId(input.channelId);
      programme = normalizeProgramme(input.programme);
      if (!channelId || !programme) {
        return null;
      }
      channelName = typeof input.channelName === 'string' ? input.channelName : '';
      reminder = makeReminder(channelId, channelName, programme, false);
      index = indexById(items, reminder.id);
      if (index >= 0) {
        items[index] = reminder;
      } else {
        items.push(reminder);
      }
      items.sort(compareReminders);
      save();
      return cloneReminder(reminder);
    }

    function remove(id) {
      var normalized = toId(id);
      var index;
      if (!normalized) {
        return false;
      }
      index = indexById(items, normalized);
      if (index < 0) {
        return false;
      }
      items.splice(index, 1);
      save();
      return true;
    }

    function list() {
      var out = [];
      var index;
      for (index = 0; index < items.length; index++) {
        out.push(cloneReminder(items[index]));
      }
      return out;
    }

    function due(now) {
      var when = isTime(now) ? now : nowMs();
      var out = [];
      var index;
      var reminder;
      var from;
      for (index = 0; index < items.length; index++) {
        reminder = items[index];
        if (reminder.fired) {
          continue;
        }
        from = reminder.programme.start - earlyMs;
        if (from <= when && when < reminder.programme.stop) {
          out.push(cloneReminder(reminder));
        }
      }
      return out;
    }

    function markFired(id) {
      var normalized = toId(id);
      var index;
      var reminder;
      if (!normalized) {
        return false;
      }
      index = indexById(items, normalized);
      if (index < 0) {
        return false;
      }
      reminder = items[index];
      if (!reminder.fired) {
        reminder.fired = true;
        save();
      }
      return true;
    }

    function prune(now) {
      var when = isTime(now) ? now : nowMs();
      var kept = [];
      var removed = [];
      var index;
      var reminder;
      for (index = 0; index < items.length; index++) {
        reminder = items[index];
        if (reminder.fired || when - reminder.programme.stop > keepMs) {
          removed.push(reminder.id);
        } else {
          kept.push(reminder);
        }
      }
      if (removed.length) {
        items = kept;
        save();
      }
      return removed;
    }

    function clear() {
      var removed = items.length;
      items = [];
      save();
      dropKey(storage, key);
      return removed;
    }

    return {
      add: add,
      remove: remove,
      list: list,
      due: due,
      markFired: markFired,
      prune: prune,
      clear: clear
    };
  }

  root.OrbitReminders = {
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
