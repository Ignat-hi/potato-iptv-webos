/* ============================================================
   Orbit IPTV — резолвер потоков (in-app autoresolver)

   Один канал в ростере может быть найден несколько раз: под разными
   именами («НТВ», «НТВ HD», «нтв (1080p)»), из разных источников
   (конфиг, M3U, Xtream, кастомные каналы). Резолвер:

     1) группирует записи в один канал по идентичности
        (нормализованное имя + нормализованная категория);
     2) собирает все URL канала в список кандидатов с приоритетом;
     3) последовательно проверяет кандидатов XHR-запросом плейлиста
        (#EXTM3U, таймаут) и запоминает результат каждого;
     4) отдаёт приложению следующий рабочий кандидат, запоминает
        last-good и закреплённый пользователем поток.

   ВАЖНО: проверяется только плейлист (манифест). Сегменты и декодер
   здесь не проверяются — это отдельная проверка на устройстве
   (см. docs/design/RESOLVER.md, раздел «Отложенная проверка»).

   API
   ---
     window.OrbitResolver.create(storage, options) -> instance

       storage  — { getItem(key), setItem(key, value), removeItem(key) }
                  или null; ошибки хранилища не бросаются.
       options  — {
         key: 'orbit.resolver.v1',
         probeTimeoutMs: 8000,    // 100..60000
         trustOkMs: 300000,       // 0..3600000: свежий ok отдаётся без
                                  //   повторного XHR (быстрый зеппинг)
         probeMode: 'xhr',        // 'xhr' | 'none' (только порядок,
                                  //   без сетевой проверки — для CORS)
         probe: function (url, done),   // подмена транспорта (тесты)
         XMLHttpRequest: constructor   // подмена XHR (тесты)
       }

     instance:
       ingest(roster)            -> {channels, candidates, skipped, ids}
       list()                    -> [группа]
       get(channelId)            -> группа | null
       idFor(appId)              -> channelId | ''
       listStreams(channelId)    -> [кандидат со статусом]
       next(channelId, done)     -> null; done(err, pick)
       begin(channelId)          -> boolean  (новый проход по каналам)
       selectStream(channelId, url) -> boolean  (закрепить поток)
       clearPin(channelId)       -> boolean
       lastGood(channelId)       -> url | ''
       markPlaybackOk(channelId, url)     -> boolean  (кадр пошёл)
       markPlaybackFailed(channelId, url) -> boolean  (воспроизведение сорвалось)
       reset(channelId?)         -> number  (сбросить результаты проверок)

   Статусы кандидата:
     untried  — ещё не проверялся;
     probing  — проверка идёт (только в памяти, не сохраняется);
     ok       — 2xx и тело начинается с #EXTM3U;
     http     — ответ пришёл, но статус не 2xx;
     timeout  — XHR не уложился в probeTimeoutMs;
     fail     — сеть/abort/исключение, либо отказ воспроизведения;
     invalid  — 2xx, но это не HLS-плейлист.

   Порядок кандидатов (priority): закреплённый пользователем, затем
   last-good, затем источник (stream/custom < alt < mp4), затем
   качество по убыванию, затем порядок объявления, затем URL.
   Слияние разных записей одного канала никогда не теряет кандидата:
   дедупликация идёт только по точному URL, статус сохраняется.

   ES5: только var/function, Chromium 38, без Promise/fetch.
   ============================================================ */

(function (root) {
  'use strict';

  var SCHEMA = 1;
  var DEFAULT_KEY = 'orbit.resolver.v1';
  var DEFAULT_TIMEOUT_MS = 8000;
  var MIN_TIMEOUT_MS = 100;
  var MAX_TIMEOUT_MS = 60000;
  var DEFAULT_TRUST_OK_MS = 300000;
  var MAX_TRUST_OK_MS = 3600000;
  var MAX_RECORDS = 512;
  var MAX_URL = 4096;

  var SOURCE_RANK = { stream: 0, custom: 0, alt: 1, mp4: 2 };
  var BAD_STATUS = { http: true, timeout: true, fail: true, invalid: true };
  var KNOWN_STATUS = {
    untried: true,
    probing: true,
    ok: true,
    http: true,
    timeout: true,
    fail: true,
    invalid: true
  };

  var HTTP_URL = /^https?:\/\/\S+$/i;
  var PLAYLIST_HEAD = '#EXTM3U';
  /* разделители имён: пробелы, пунктуация, скобки, тире; \s покрывает
     управляющие пробельные символы, остальные управляющие байты в именах
     каналов не встречаются */
  var SEPARATORS = /[\s\-_.,:;!?()[\]{}/\\|"'«»„“”+*#№–—]+/g;
  /* хвостовые метки качества, которые провайдеры лепят к имени */
  var QUALITY_TAIL = / (?:2160p|1080p|720p|576p|480p|2160i|1080i|720i|576i|480i|2160|1080|720|576|480|4k|8k|2k|fhd|uhd|hd|sd|hdr|hevc|h264|avc|mp2|ac3)$/;

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function text(value) {
    return typeof value === 'string' ? value.trim() : '';
  }

  function note(error) {
    if (root.ORBIT_DEBUG && root.console && error) {
      root.console.log('orbit resolver:', error);
    }
  }

  function now() {
    return (new Date()).getTime();
  }

  function clampInt(value, fallback, min, max) {
    var number = (typeof value === 'number') ? value : parseInt(value, 10);
    if (typeof number !== 'number' || !isFinite(number)) {
      return fallback;
    }
    number = Math.floor(number);
    if (number < min) { return min; }
    if (number > max) { return max; }
    return number;
  }

  function collapse(value) {
    return value.replace(SEPARATORS, ' ').replace(/ +/g, ' ').trim();
  }

  /* Имя для сравнения: регистр, ё/е, пунктуация, ведущий номер канала и
     хвостовые метки качества не должны создавать второй канал. */
  function normalizeName(value) {
    var raw = text(value);
    var out = collapse(raw.toLowerCase().replace(/ё/g, 'е'));
    out = out.replace(/^\d{1,4} /, '');
    var previous;
    do {
      previous = out;
      out = out.replace(QUALITY_TAIL, '');
    } while (out !== previous);
    if (!out) {
      out = collapse(raw.toLowerCase());
    }
    return out;
  }

  function normalizeCategory(value) {
    return collapse(text(value).toLowerCase().replace(/ё/g, 'е'));
  }

  function betterLabel(candidate, candidateNorm, best, bestNorm) {
    if (best === null) {
      return true;
    }
    if (candidateNorm.length !== bestNorm.length) {
      return candidateNorm.length < bestNorm.length;
    }
    if (candidateNorm !== bestNorm) {
      return candidateNorm < bestNorm;
    }
    if (candidate.length !== best.length) {
      return candidate.length < best.length;
    }
    return candidate < best;
  }

  /* Детерминированный выбор отображаемого имени/категории среди всех
     записей группы: короче нормализованная форма, затем лексикографически
     нормализованная, затем короче и лексикографически исходная. Правило
     не зависит от порядка ingest — «НТВ» всегда побеждает «НТВ HD». */
  function chooseLabel(labels, normalizer) {
    var best = null;
    var bestNorm = '';
    var index;
    var normalized;
    for (index = 0; index < labels.length; index++) {
      normalized = normalizer(labels[index]);
      if (betterLabel(labels[index], normalized, best, bestNorm)) {
        best = labels[index];
        bestNorm = normalized;
      }
    }
    return best === null ? '' : best;
  }

  function qualityOf(value) {
    var number = parseInt(value, 10);
    return (isFinite(number) && number > 0) ? number : 0;
  }

  function usableUrl(value) {
    var url = text(value);
    if (!url || url.length > MAX_URL || !HTTP_URL.test(url)) {
      return '';
    }
    return url;
  }

  /* Все HTTP(S)-кандидаты одной записи ростера. Ключи streams
     сортируются по качеству вниз: порядок перечисления объекта в ES5
     не гарантирован, а приоритет должен быть одинаковым всегда. */
  function collectCandidates(entry, custom) {
    var out = [];
    var order = 0;
    var streams = entry.streams;
    var keys = [];
    var key;
    var url;
    var index;
    var source = custom ? 'custom' : 'stream';
    if (streams && typeof streams === 'object') {
      for (key in streams) {
        if (hasOwn(streams, key)) {
          keys.push(key);
        }
      }
      keys.sort(function (a, b) {
        var qa = qualityOf(a);
        var qb = qualityOf(b);
        if (qa !== qb) {
          return qb - qa;
        }
        return a < b ? -1 : (a > b ? 1 : 0);
      });
      for (index = 0; index < keys.length; index++) {
        url = usableUrl(streams[keys[index]]);
        if (!url) {
          continue;
        }
        out.push({ url: url, quality: qualityOf(keys[index]), source: source, order: order++ });
      }
    }

    url = usableUrl(entry.url);
    if (url) {
      out.push({ url: url, quality: qualityOf(entry.quality), source: source, order: order++ });
    }

    if (isArray(entry.alt)) {
      for (index = 0; index < entry.alt.length; index++) {
        url = usableUrl(entry.alt[index]);
        if (!url) {
          continue;
        }
        out.push({ url: url, quality: 0, source: 'alt', order: order++ });
      }
    }

    url = usableUrl(entry.mp4);
    if (url) {
      out.push({ url: url, quality: 0, source: 'mp4', order: order++ });
    }

    return out;
  }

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

  function writeRaw(storage, key, textValue) {
    if (!storage || typeof storage.setItem !== 'function') {
      return false;
    }
    try {
      storage.setItem(key, textValue);
      return true;
    } catch (error) {
      return false;
    }
  }

  function loadState(storage, key) {
    var state = {};
    var raw = readRaw(storage, key);
    var data;
    var id;
    var record;
    var source;
    var candidates;
    var url;
    var entry;
    var count = 0;
    var status;
    if (raw === null || raw === '') {
      return state;
    }
    try {
      data = JSON.parse(raw);
    } catch (parseError) {
      return state;
    }
    if (!data || typeof data !== 'object' || data.v !== SCHEMA) {
      return state;
    }
    if (!data.channels || typeof data.channels !== 'object') {
      return state;
    }
    for (id in data.channels) {
      if (!hasOwn(data.channels, id)) {
        continue;
      }
      if (count >= MAX_RECORDS || id.length > 512) {
        break;
      }
      record = data.channels[id];
      if (!record || typeof record !== 'object') {
        continue;
      }
      candidates = {};
      source = record.candidates;
      if (source && typeof source === 'object') {
        for (url in source) {
          if (!hasOwn(source, url) || url.length > MAX_URL) {
            continue;
          }
          entry = source[url];
          if (!entry || typeof entry !== 'object') {
            continue;
          }
          status = typeof entry.s === 'string' ? entry.s : '';
          if (!KNOWN_STATUS[status] || status === 'untried' || status === 'probing') {
            continue;
          }
          candidates[url] = {
            s: status,
            h: (typeof entry.h === 'number' && isFinite(entry.h)) ? entry.h : 0,
            t: (typeof entry.t === 'number' && isFinite(entry.t) && entry.t > 0) ? entry.t : 0
          };
        }
      }
      state[id] = {
        lastGood: usableUrl(record.lastGood),
        pin: usableUrl(record.pin),
        candidates: candidates,
        u: (typeof record.u === 'number' && isFinite(record.u)) ? record.u : 0
      };
      count++;
    }
    return state;
  }

  function statusOfCandidate(value) {
    return (typeof value === 'string' && KNOWN_STATUS[value]) ? value : 'untried';
  }

  function isPlaylistBody(body) {
    if (typeof body !== 'string' || !body) {
      return false;
    }
    var value = body;
    if (value.charAt(0) === '\uFEFF') {
      value = value.slice(1);
    }
    value = value.replace(/^\s+/, '');
    if (value.slice(0, PLAYLIST_HEAD.length) !== PLAYLIST_HEAD) {
      return false;
    }
    return true;
  }

  function create(storage, options) {
    var opts = options || {};
    var key = (typeof opts.key === 'string' && opts.key.length) ? opts.key : DEFAULT_KEY;
    var probeTimeoutMs = clampInt(opts.probeTimeoutMs, DEFAULT_TIMEOUT_MS,
      MIN_TIMEOUT_MS, MAX_TIMEOUT_MS);
    var trustOkMs = clampInt(opts.trustOkMs, DEFAULT_TRUST_OK_MS, 0, MAX_TRUST_OK_MS);
    var probeMode = (opts.probeMode === 'none' || opts.probe === 'none') ? 'none' : 'xhr';
    var transport = (typeof opts.probe === 'function') ? opts.probe : null;
    var XhrConstructor = (typeof opts.XMLHttpRequest === 'function') ? opts.XMLHttpRequest : null;

    var state = loadState(storage, key);
    var groups = {};
    var groupList = [];
    var idMap = {};

    function save() {
      var keys = [];
      var id;
      var index;
      for (id in state) {
        if (hasOwn(state, id)) {
          keys.push(id);
        }
      }
      if (keys.length > MAX_RECORDS) {
        keys.sort(function (a, b) {
          var ua = state[a].u || 0;
          var ub = state[b].u || 0;
          return ua - ub;
        });
        for (index = 0; index < keys.length - MAX_RECORDS; index++) {
          delete state[keys[index]];
        }
      }
      writeRaw(storage, key, JSON.stringify({ v: SCHEMA, channels: state }));
    }

    function persistGroup(group) {
      var record = { lastGood: group.lastGood, pin: group.pin, candidates: {}, u: now() };
      var index;
      var candidate;
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        if (candidate.status !== 'untried' && candidate.status !== 'probing') {
          record.candidates[candidate.url] = {
            s: candidate.status,
            h: candidate.httpStatus,
            t: candidate.checkedAt
          };
        }
      }
      state[group.id] = record;
      save();
    }

    function sortCandidates(group) {
      var index;
      var candidate;
      group.candidates.sort(function (a, b) {
        var ap = a.url === group.pin;
        var bp = b.url === group.pin;
        if (ap !== bp) {
          return ap ? -1 : 1;
        }
        var ag = a.url === group.lastGood;
        var bg = b.url === group.lastGood;
        if (ag !== bg) {
          return ag ? -1 : 1;
        }
        var ra = SOURCE_RANK[a.source] || 0;
        var rb = SOURCE_RANK[b.source] || 0;
        if (ra !== rb) {
          return ra - rb;
        }
        if (a.quality !== b.quality) {
          return b.quality - a.quality;
        }
        if (a.order !== b.order) {
          return a.order - b.order;
        }
        return a.url < b.url ? -1 : (a.url > b.url ? 1 : 0);
      });
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        candidate.priority = index;
        candidate.pinned = candidate.url === group.pin;
        candidate.lastGood = candidate.url === group.lastGood;
      }
    }

    function addCandidate(group, item) {
      var existing = group.byUrl[item.url];
      if (existing) {
        /* точный дубль URL: не теряем кандидата, берём лучшие поля */
        if ((SOURCE_RANK[item.source] || 0) < (SOURCE_RANK[existing.source] || 0)) {
          existing.source = item.source;
        }
        if (item.quality > existing.quality) {
          existing.quality = item.quality;
        }
        if (item.order < existing.order) {
          existing.order = item.order;
        }
        return false;
      }
      var candidate = {
        url: item.url,
        quality: item.quality,
        source: item.source,
        order: item.order,
        priority: group.candidates.length,
        status: 'untried',
        httpStatus: 0,
        checkedAt: 0,
        attempted: false,
        pinned: false,
        lastGood: false
      };
      group.candidates.push(candidate);
      group.byUrl[item.url] = candidate;
      return true;
    }

    function applyRecord(group) {
      var record = state[group.id];
      var index;
      var candidate;
      var saved;
      if (!record) {
        return;
      }
      group.lastGood = record.lastGood || '';
      group.pin = record.pin || '';
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        saved = record.candidates[candidate.url];
        if (!saved) {
          continue;
        }
        candidate.status = statusOfCandidate(saved.s);
        candidate.httpStatus = (typeof saved.h === 'number') ? saved.h : 0;
        candidate.checkedAt = (typeof saved.t === 'number') ? saved.t : 0;
      }
      if (!group.byUrl[group.lastGood]) {
        group.lastGood = '';
      }
    }

    function clearAttempts(group) {
      var index;
      for (index = 0; index < group.candidates.length; index++) {
        group.candidates[index].attempted = false;
      }
    }

    function pickNext(group) {
      var index;
      var candidate;
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        if (!candidate.attempted && !BAD_STATUS[candidate.status]) {
          return candidate;
        }
      }
      /* все оставшиеся уже были плохими в прошлых проходах: один повтор */
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        if (!candidate.attempted) {
          return candidate;
        }
      }
      return null;
    }

    function pickSnapshot(group, candidate) {
      return {
        channelId: group.id,
        url: candidate.url,
        quality: candidate.quality,
        source: candidate.source,
        priority: candidate.priority,
        status: candidate.status === 'probing' ? 'untried' : candidate.status,
        httpStatus: candidate.httpStatus,
        pinned: candidate.url === group.pin,
        lastGood: candidate.url === group.lastGood
      };
    }

    function probeUrl(url, done) {
      var settled = false;

      function finish(status, httpStatus) {
        if (settled) {
          return;
        }
        settled = true;
        done({ status: status, httpStatus: httpStatus || 0 });
      }

      if (transport) {
        try {
          transport(url, function (result) {
            var status = 'fail';
            var http = 0;
            if (result && typeof result === 'object') {
              status = statusOfCandidate(result.status);
              if (status === 'untried' || status === 'probing') {
                status = 'fail';
              }
              http = (typeof result.httpStatus === 'number' && isFinite(result.httpStatus))
                ? result.httpStatus : 0;
            } else if (typeof result === 'string') {
              status = statusOfCandidate(result);
            }
            finish(status, http);
          });
        } catch (transportError) {
          note(transportError);
          finish('fail', 0);
        }
        return;
      }

      if (!HTTP_URL.test(url)) {
        finish('invalid', 0);
        return;
      }

      var XHR = XhrConstructor || root.XMLHttpRequest;
      if (typeof XHR !== 'function') {
        finish('fail', 0);
        return;
      }

      var xhr;
      try {
        xhr = new XHR();
      } catch (constructError) {
        note(constructError);
        finish('fail', 0);
        return;
      }

      xhr.onload = function () {
        var http = (typeof xhr.status === 'number') ? xhr.status : 0;
        if (http >= 200 && http < 300) {
          if (isPlaylistBody(xhr.responseText)) {
            finish('ok', http);
          } else {
            finish('invalid', http);
          }
        } else {
          finish('http', http);
        }
      };
      xhr.onerror = function () { finish('fail', 0); };
      xhr.ontimeout = function () { finish('timeout', 0); };
      xhr.onabort = function () { finish('fail', 0); };
      try {
        xhr.open('GET', url, true);
        xhr.timeout = probeTimeoutMs;
        xhr.send(null);
      } catch (sendError) {
        note(sendError);
        finish('fail', 0);
      }
    }

    function ingest(roster) {
      var rebuilt = {};
      var rebuiltList = [];
      var ids = {};
      var skipped = 0;
      var candidateCount = 0;
      var index;
      var entry;
      var appId;
      var custom;
      var candidates;
      var item;
      var rawName;
      var rawCategory;
      var normName;
      var normCategory;
      var groupId;
      var group;
      var i;

      if (!isArray(roster)) {
        groups = {};
        groupList = [];
        idMap = {};
        return { channels: 0, candidates: 0, skipped: 0, ids: {} };
      }

      for (index = 0; index < roster.length; index++) {
        entry = roster[index];
        if (!entry || typeof entry !== 'object') {
          skipped++;
          continue;
        }
        appId = text(entry.id);
        if (!appId) {
          appId = 'ch' + index;
        }
        custom = appId.indexOf('custom:') === 0;
        candidates = collectCandidates(entry, custom);
        if (!candidates.length) {
          skipped++;
          continue;
        }
        rawName = text(entry.name) || appId;
        rawCategory = text(entry.group) || text(entry.category);
        normName = normalizeName(rawName);
        if (!normName) {
          normName = '#' + normalizeName(appId);
        }
        if (!normName) {
          normName = '#channel';
        }
        normCategory = normalizeCategory(rawCategory);
        groupId = 'ch:' + normName + '|' + normCategory;
        group = rebuilt[groupId];
        if (!group) {
          group = {
            id: groupId,
            name: rawName,
            category: rawCategory,
            appIds: [],
            candidates: [],
            byUrl: {},
            names: [],
            categories: [],
            lastGood: '',
            pin: ''
          };
          rebuilt[groupId] = group;
          rebuiltList.push(group);
          if (!hasOwn(ids, appId)) {
            ids[appId] = groupId;
          }
        }
        if (!hasOwn(ids, appId)) {
          ids[appId] = groupId;
        }
        if (group.appIds.indexOf(appId) < 0) {
          group.appIds.push(appId);
        }
        group.names.push(rawName);
        if (rawCategory) {
          group.categories.push(rawCategory);
        }
        for (i = 0; i < candidates.length; i++) {
          item = candidates[i];
          if (addCandidate(group, item)) {
            candidateCount++;
          }
        }
      }

      for (index = 0; index < rebuiltList.length; index++) {
        group = rebuiltList[index];
        group.name = chooseLabel(group.names, normalizeName) || group.name;
        group.category = chooseLabel(group.categories, normalizeCategory) || group.category;
        applyRecord(group);
        sortCandidates(group);
        group.appIds.sort();
      }

      groups = rebuilt;
      groupList = rebuiltList;
      idMap = ids;
      return {
        channels: rebuiltList.length,
        candidates: candidateCount,
        skipped: skipped,
        ids: ids
      };
    }

    function groupSnapshot(group) {
      var ok = 0;
      var failed = 0;
      var index;
      var status;
      for (index = 0; index < group.candidates.length; index++) {
        status = group.candidates[index].status;
        if (status === 'ok') {
          ok++;
        } else if (BAD_STATUS[status]) {
          failed++;
        }
      }
      if (ok) {
        status = 'ok';
      } else if (failed && failed === group.candidates.length) {
        status = 'failed';
      } else {
        status = 'untried';
      }
      return {
        id: group.id,
        name: group.name,
        category: group.category,
        appIds: group.appIds.slice(0),
        candidates: group.candidates.length,
        ok: ok,
        failed: failed,
        status: status,
        lastGood: group.lastGood,
        pin: group.pin
      };
    }

    function list() {
      var out = [];
      var index;
      var sorted = groupList.slice(0);
      sorted.sort(function (a, b) {
        var an = normalizeName(a.name);
        var bn = normalizeName(b.name);
        if (an !== bn) {
          return an < bn ? -1 : 1;
        }
        var ac = normalizeCategory(a.category);
        var bc = normalizeCategory(b.category);
        if (ac !== bc) {
          return ac < bc ? -1 : 1;
        }
        return a.id < b.id ? -1 : (a.id > b.id ? 1 : 0);
      });
      for (index = 0; index < sorted.length; index++) {
        out.push(groupSnapshot(sorted[index]));
      }
      return out;
    }

    function get(channelId) {
      var group = groups[text(channelId)];
      return group ? groupSnapshot(group) : null;
    }

    function idFor(appId) {
      var id = text(appId);
      return hasOwn(idMap, id) ? idMap[id] : '';
    }

    function listStreams(channelId) {
      var group = groups[text(channelId)];
      var out = [];
      var index;
      var candidate;
      if (!group) {
        return out;
      }
      sortCandidates(group);
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        out.push({
          url: candidate.url,
          quality: candidate.quality,
          source: candidate.source,
          priority: candidate.priority,
          status: candidate.status,
          httpStatus: candidate.httpStatus,
          checkedAt: candidate.checkedAt,
          pinned: candidate.url === group.pin,
          lastGood: candidate.url === group.lastGood
        });
      }
      return out;
    }

    function begin(channelId) {
      var group = groups[text(channelId)];
      if (!group) {
        return false;
      }
      clearAttempts(group);
      return true;
    }

    function next(channelId, done) {
      var callback = (typeof done === 'function') ? done : function () {};
      var group = groups[text(channelId)];
      var delivered = false;

      function deliver(error, pick) {
        if (delivered) {
          return;
        }
        delivered = true;
        callback(error, pick);
      }

      if (!group) {
        deliver('unknown-channel', null);
        return null;
      }
      if (!group.candidates.length) {
        deliver('no-candidates', null);
        return null;
      }

      function step() {
        var candidate = pickNext(group);
        if (!candidate) {
          deliver('exhausted', null);
          return;
        }
        candidate.attempted = true;
        if (probeMode === 'none') {
          sortCandidates(group);
          deliver(null, pickSnapshot(group, candidate));
          return;
        }
        /* Свежий ok отдаём без повторного XHR: переключение канала не
           должно ждать сеть, а отказ воспроизведения поправит статус. */
        if (candidate.status === 'ok' && candidate.checkedAt > 0 &&
            (now() - candidate.checkedAt) < trustOkMs) {
          sortCandidates(group);
          deliver(null, pickSnapshot(group, candidate));
          return;
        }
        candidate.status = 'probing';
        probeUrl(candidate.url, function (result) {
          candidate.status = (result.status === 'ok') ? 'ok' : statusOfCandidate(result.status);
          if (candidate.status === 'untried' || candidate.status === 'probing') {
            candidate.status = 'fail';
          }
          candidate.httpStatus = result.httpStatus || 0;
          candidate.checkedAt = now();
          if (candidate.status === 'ok') {
            group.lastGood = candidate.url;
          }
          sortCandidates(group);
          if (candidate.status === 'ok') {
            persistGroup(group);
            deliver(null, pickSnapshot(group, candidate));
            return;
          }
          persistGroup(group);
          step();
        });
      }

      step();
      return null;
    }

    function selectStream(channelId, url) {
      var group = groups[text(channelId)];
      var target = text(url);
      if (!group || !target || !group.byUrl[target]) {
        return false;
      }
      group.pin = target;
      clearAttempts(group);
      sortCandidates(group);
      persistGroup(group);
      return true;
    }

    function clearPin(channelId) {
      var group = groups[text(channelId)];
      if (!group || !group.pin) {
        return false;
      }
      group.pin = '';
      sortCandidates(group);
      persistGroup(group);
      return true;
    }

    function lastGood(channelId) {
      var group = groups[text(channelId)];
      return group ? group.lastGood : '';
    }

    /* Кадр пошёл: даже в probeMode 'none' запоминаем рабочий поток,
       чтобы следующий заход начинался с него. */
    function markPlaybackOk(channelId, url) {
      var group = groups[text(channelId)];
      var target = text(url);
      if (!group || !target || !group.byUrl[target]) {
        return false;
      }
      group.lastGood = target;
      sortCandidates(group);
      persistGroup(group);
      return true;
    }

    function markPlaybackFailed(channelId, url) {
      var group = groups[text(channelId)];
      var target = text(url);
      var candidate;
      if (!group || !target) {
        return false;
      }
      candidate = group.byUrl[target];
      if (!candidate) {
        return false;
      }
      candidate.status = 'fail';
      candidate.httpStatus = 0;
      candidate.checkedAt = now();
      if (group.lastGood === target) {
        group.lastGood = '';
      }
      sortCandidates(group);
      persistGroup(group);
      return true;
    }

    function resetGroup(group) {
      var index;
      var candidate;
      group.lastGood = '';
      for (index = 0; index < group.candidates.length; index++) {
        candidate = group.candidates[index];
        candidate.status = 'untried';
        candidate.httpStatus = 0;
        candidate.checkedAt = 0;
        candidate.attempted = false;
      }
      sortCandidates(group);
    }

    function reset(channelId) {
      var id = text(channelId);
      var index;
      var recordId;
      var record;
      var count = 0;
      if (id) {
        if (!groups[id]) {
          return 0;
        }
        resetGroup(groups[id]);
        record = state[id];
        if (record) {
          record.candidates = {};
          record.lastGood = '';
          record.u = now();
        }
        save();
        return 1;
      }
      for (index = 0; index < groupList.length; index++) {
        resetGroup(groupList[index]);
        count++;
      }
      for (recordId in state) {
        if (!hasOwn(state, recordId)) {
          continue;
        }
        record = state[recordId];
        record.candidates = {};
        record.lastGood = '';
        record.u = now();
      }
      save();
      return count;
    }

    return {
      ingest: ingest,
      list: list,
      get: get,
      idFor: idFor,
      listStreams: listStreams,
      next: next,
      begin: begin,
      selectStream: selectStream,
      clearPin: clearPin,
      lastGood: lastGood,
      markPlaybackOk: markPlaybackOk,
      markPlaybackFailed: markPlaybackFailed,
      reset: reset
    };
  }

  root.OrbitResolver = {
    version: '1.0',
    schemaVersion: SCHEMA,
    create: create
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = root.OrbitResolver;
  }
}(typeof window !== 'undefined' ? window : this));
