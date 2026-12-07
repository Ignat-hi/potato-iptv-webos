/*
 * js/epglive.js — Orbit IPTV: загрузка XMLTV, кеш и «сейчас/далее» для каналов.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 * DOM не нужен на этапе загрузки модуля: localStorage и XMLHttpRequest
 * читаются только при вызове create()/refresh().
 *
 * API (window.OrbitEpgLive):
 *
 *   chooseUrl(m3uText, explicitUrl) -> string
 *       Явный http(s)-адрес важнее M3U; иначе первый url-tvg/x-tvg-url
 *       из шапки M3U; иначе ''. Если в списке есть обычный XML и .gz,
 *       предпочитается обычный: .gz напрямую через XHR не читается.
 *
 *   cacheKey(url, offsetMinutes) -> string
 *       Короткий стабильный ключ localStorage для адреса EPG и сдвига
 *       источника (минуты; без аргумента — 0). Смена сдвига меняет ключ,
 *       поэтому старые времена не переживают настройку.
 *
 *   isFresh(meta, now, ttlMs) -> boolean
 *       meta.savedAt не в будущем и возраст строго меньше ttlMs.
 *
 *   isGzipUrl(url) -> boolean
 *       ТОЛЬКО путь адреса (без ?query/#hash) оканчивается на .gz.
 *       Query не смотрим: LAN-прокси отдаёт уже распакованное тело, хотя
 *       target в параметре кончается на .gz. XHR не распаковывает тело .gz.
 *
 *   applyToChannels(channels, epg, now) -> number
 *       Для каждого канала находит id (tvg-id, затем display-name; при
 *       XMLTV без <channel> — по id программ) и кладёт channel.epg =
 *       { title, now, next, channelId }. title — название текущей передачи;
 *       если её нет, сохраняется прежний channel.epg.title. Программы и
 *       каналы индексируются один раз: O(channels + programmes), а не
 *       O(channels * programmes). Возвращает число сопоставленных каналов.
 *       Ничего не бросает.
 *
 *   serialize(epg, meta) -> string
 *       Компактный JSON кеша (схема v2, программы — массивы). Если в meta
 *       заданы from/to (epoch ms или Date), в кеш попадают только программы,
 *       пересекающиеся с окном. meta.offsetMinutes пишется в кеш и входит
 *       в ключ; rich-поля (subTitle, episode, isNew/isLive/isPremiere/
 *       isRepeat) добавляются к программе только когда они есть.
 *
 *   parseCache(json) -> { version, savedAt, offsetMinutes, channels,
 *                         programmes } | null
 *       Разбор и валидация кеша. URL в кеше не хранится (креды Xtream).
 *       Битый JSON, чужая версия схемы (v1 отвергается), отсутствие
 *       обязательных полей или array-like вместо массивов -> null.
 *       Кривые элементы пропускаются.
 *
 *   create(options) -> { refresh, apply, status, clearCache }
 *       options: m3uText, url, request(url, cb(err, text)), storage,
 *                now (функция или число), ttlMs, windowBeforeMs,
 *                windowAfterMs, limit, perChannel, anchor, lang, timeoutMs,
 *                offsetMinutes, onUpdate(epg, meta).
 *       offsetMinutes — сдвиг времени источника; явное значение важнее карты
 *       OrbitEpg.setSourceOffset(url). Сдвиг передаётся в parseXmltv и входит
 *       в ключ кеша, поэтому его изменение перечитывает источник.
 *       По умолчанию: request — XHR (завершение по onload/onerror/ontimeout),
 *       storage — window.localStorage (в try/catch), now — Date.now,
 *       ttl — 1 час, окно — [-6ч, +24ч], timeoutMs — 2 минуты.
 *       perChannel ограничивает число программ на канал (0 — без ограничения):
 *       глобальный limit режет документ по порядку, и дальние каналы остаются
 *       без «сейчас/далее». anchor (число, Date или функция, возвращающая
 *       число/Date) — опорное время perChannel: программы look-back'а его не
 *       расходуют; без anchor лимит считается по порядку документа.
 *
 *       refresh(done) -> { ok, count, error, fromCache }
 *           1) свежий кеш из storage -> сразу fromCache: true, без сети;
 *           2) иначе request(url) -> OrbitEpg.parseXmltv(text, окно/limit/lang)
 *              -> отфильтрованное окно в storage -> onUpdate -> done.
 *           При ошибке сети/парсинга данные в памяти сохраняются; если в этом
 *           refresh был принят старый кеш, он отдаётся в onUpdate с meta.error,
 *           а fromCache результата отражает происхождение данных.
 *           Старый кеш не затирает более свежие данные в памяти, а результат
 *           новой ошибки не понижает их до кеша.
 *           Ошибки: 'no-url', 'gzip-unsupported', 'no-parser',
 *           'empty-response', 'parse-empty' (в окне нет программ — в том числе
 *           XMLTV только с <channel>), 'request-failed', текст ошибки request,
 *           'timeout'/'network'/'http-N'/'aborted'/'no-xhr' от штатного XHR,
 *           'refresh-failed', 'superseded' (refresh вытеснен более новым или
 *           clearCache). done вызывается ровно один раз.
 *
 *       apply(channels) -> число сопоставленных (0, пока данных нет).
 *       status() -> { url, key, offsetMinutes, hasData, fromCache, savedAt,
 *                     channels, programmes, loading, cached, error };
 *                     url — БЕЗ кредов (userinfo и username/password в query
 *                     заменены на ***), channels/programmes — размеры текущего
 *                     EPG, cached — данные подтверждены storage (успешная
 *                     запись или чтение кеша), error — последняя ошибка
 *                     (сбрасывается при успехе).
 *       clearCache() -> true; удаляет кеш, отменяет незавершённый refresh
 *                    (его done получает 'superseded') и сбрасывает данные.
 *
 * Формат кеша v2 (только нужное окно, короткие массивы):
 *   { "v": 2, "savedAt": <ms>, "o": <offsetMinutes>,
 *     "channels":   [ ["id", ["display name", ...]], ... ],
 *     "programmes": [ ["channel", start, stop, "title",
 *                      "subTitle", "episode", flags], ... ] }
 *   subTitle/episode/flags добавляются только если непусты, поэтому обычная
 *   программа остаётся массивом из 4 элементов. flags: 1=new, 2=live,
 *   4=premiere, 8=repeat. URL намеренно не пишется; desc/category/icon не
 *   сохраняются. При переполнении (> MAX_CACHE_PROGRAMMES) программы
 *   детерминированно урезаются по каналам, а не отбрасываются. Ключ
 *   включает offsetMinutes; кеши схемы v1 больше не читаются и выметаются
 *   вместе со старым префиксом.
 *
 * Проверки: node tests/epglive.test.js ./js/epglive.js ./js/epg.js
 * Саботаж:  node tests/epglive.test.js ./js/epglive.js ./js/epg.js --self-test
 */
(function (root) {
  'use strict';

  var CACHE_VERSION = 2;
  var CACHE_PREFIX = 'orbit.epg.v2.';
  /* Старый префикс: v1-кеши не читаются, но их ключи должны выметаться. */
  var LEGACY_CACHE_PREFIX = 'orbit.epg.v1.';
  var HTTP_PATTERN = /^https?:\/\//i;
  var SECRET_PARAM_PATTERN = /^(?:username|user|password|pass|login|auth|token|api_key|apikey)$/i;
  var DEFAULT_TTL_MS = 3600000;             /* 1 час */
  var DEFAULT_WINDOW_BEFORE_MS = 21600000;  /* 6 часов назад */
  var DEFAULT_WINDOW_AFTER_MS = 86400000;   /* 24 часа вперёд */
  var DEFAULT_LIMIT = 3000;
  /* Больше этого числа программ не сериализуем в localStorage: строка
     на десятки мегабайт валит квоту и подвешивает ТВ на пустом месте.
     Вместо пропуска кеша детерминированно урезаем набор по каналам. */
  var MAX_CACHE_PROGRAMMES = 20000;
  var MAX_CACHE_CHANNELS = 50000;
  var MAX_CACHE_PROGRAMMES_READ = MAX_CACHE_PROGRAMMES * 2;
  /* Таймаут XHR — это ОБЩЕЕ время запроса, а не простой: XMLTV на 10-50 МБ
     по слабому каналу не успевает за 20 секунд. */
  var DEFAULT_TIMEOUT_MS = 120000;

  function toText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value);
  }

  function trimText(value) {
    return toText(value).replace(/^[\s\uFEFF\u00A0]+|[\s\uFEFF\u00A0]+$/g, '');
  }

  function isFiniteNumber(value) {
    return typeof value === 'number' && isFinite(value);
  }

  function isArrayLike(value) {
    return !!value && typeof value === 'object' && typeof value.length === 'number';
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function toTime(value) {
    if (isFiniteNumber(value)) {
      return value;
    }
    if (value && typeof value.getTime === 'function') {
      var time = value.getTime();
      return isFinite(time) ? time : null;
    }
    return null;
  }

  function nonNegative(value, fallback) {
    if (!isFiniteNumber(value) || value < 0) {
      return fallback;
    }
    return value;
  }

  /* Сдвиг — целые минуты, как в OrbitEpg.parseXmltv: настройки шагают по
     30 минут, а дробь сделала бы ключ кеша нестабильным. */
  function offsetMinutesOf(value) {
    var number = value;
    if (typeof number === 'string') {
      number = trimText(number) === '' ? NaN : Number(number);
    }
    if (!isFiniteNumber(number)) {
      return 0;
    }
    return Math.round(number);
  }

  /* Битовая упаковка rich-флагов в кеше: 1=new, 2=live, 4=premiere, 8=repeat. */
  function programmeFlags(item) {
    var flags = 0;
    if (item.isNew) { flags += 1; }
    if (item.isLive) { flags += 2; }
    if (item.isPremiere) { flags += 4; }
    if (item.isRepeat) { flags += 8; }
    return flags;
  }

  function epgApi() {
    return (root && root.OrbitEpg) ? root.OrbitEpg : null;
  }

  function errorText(error) {
    if (typeof error === 'string' && error) {
      return error;
    }
    if (error && typeof error.message === 'string' && error.message) {
      return error.message;
    }
    return 'request-failed';
  }

  function defaultNow() {
    if (typeof Date.now === 'function') {
      return Date.now();
    }
    return new Date().getTime();
  }

  /* djb2: короткий ключ без коллизий на реальных адресах EPG. */
  function hashText(text) {
    var hash = 5381;
    var index;
    for (index = 0; index < text.length; index++) {
      hash = (((hash << 5) + hash) ^ text.charCodeAt(index)) >>> 0;
    }
    return hash.toString(36);
  }

  /* Убирает учётные данные из адреса: status() и onUpdate видит приложение,
     а URL Xtream содержит username/password и в query, и в userinfo. */
  function redactUrl(value) {
    var text = trimText(value);
    if (!text) {
      return '';
    }
    var match = text.match(/^([a-z][a-z0-9+.-]*:\/\/)([^/?#]*)([\s\S]*)$/i);
    if (match) {
      var authority = match[2];
      var at = authority.lastIndexOf('@');
      if (at >= 0) {
        authority = '***@' + authority.slice(at + 1);
      }
      text = match[1] + authority + match[3];
    }
    var query = text.indexOf('?');
    if (query >= 0) {
      var head = text.slice(0, query + 1);
      var tail = text.slice(query + 1);
      var hash = tail.indexOf('#');
      var fragment = '';
      if (hash >= 0) {
        fragment = tail.slice(hash);
        tail = tail.slice(0, hash);
      }
      var parts = tail.split('&');
      var index;
      var equals;
      for (index = 0; index < parts.length; index++) {
        equals = parts[index].indexOf('=');
        if (equals > 0 && SECRET_PARAM_PATTERN.test(parts[index].slice(0, equals))) {
          parts[index] = parts[index].slice(0, equals) + '=***';
        }
      }
      text = head + parts.join('&') + fragment;
    }
    return text;
  }

  function chooseUrl(m3uText, explicitUrl) {
    var explicit = trimText(explicitUrl);
    if (explicit && HTTP_PATTERN.test(explicit)) {
      return explicit;
    }
    var api = epgApi();
    if (!api || typeof api.parseUrlTvg !== 'function') {
      return '';
    }
    try {
      var parsed = api.parseUrlTvg(m3uText);
      if (!parsed) {
        return '';
      }
      var urls = isArrayLike(parsed.urls) ? parsed.urls : [];
      var index;
      var candidate;
      /* url-tvg может перечислять несколько источников; .gz напрямую через
         XHR не читается, поэтому сначала ищем обычный XML, и только если
         его нет — берём первый (например, .gz через LAN-прокси). */
      for (index = 0; index < urls.length; index++) {
        candidate = trimText(urls[index]);
        if (candidate && HTTP_PATTERN.test(candidate) && !isGzipUrl(candidate)) {
          return candidate;
        }
      }
      for (index = 0; index < urls.length; index++) {
        candidate = trimText(urls[index]);
        if (candidate && HTTP_PATTERN.test(candidate)) {
          return candidate;
        }
      }
    } catch (error) {
      return '';
    }
    return '';
  }

  function cacheKey(url, offsetMinutes) {
    return CACHE_PREFIX + hashText(trimText(url) + '|' + offsetMinutesOf(offsetMinutes));
  }

  function isFresh(meta, now, ttlMs) {
    try {
      if (!meta || typeof meta !== 'object') {
        return false;
      }
      var savedAt = meta.savedAt;
      var at = Number(now);
      var ttl = Number(ttlMs);
      if (typeof savedAt !== 'number' || !isFinite(savedAt)) {
        return false;
      }
      if (!isFinite(at) || !isFinite(ttl)) {
        return false;
      }
      if (ttl <= 0) {
        return false;
      }
      var age = at - savedAt;
      if (age < 0) {
        return false;
      }
      return age < ttl;
    } catch (error) {
      return false;
    }
  }

  function isGzipUrl(url) {
    var text = trimText(url);
    if (!text) {
      return false;
    }
    var hash = text.indexOf('#');
    if (hash >= 0) {
      text = text.slice(0, hash);
    }
    var query = text.indexOf('?');
    if (query >= 0) {
      text = text.slice(0, query);
    }
    return /\.gz$/i.test(text);
  }

  function overlapsWindow(start, stop, from, to) {
    if (to !== null && start >= to) {
      return false;
    }
    if (from !== null) {
      if (stop > from) {
        return true;
      }
      if (stop === start && start >= from) {
        return true;
      }
      return false;
    }
    return true;
  }

  function serialize(epg, meta) {
    try {
      if (!epg || typeof epg !== 'object') {
        return '';
      }
      var info = (meta && typeof meta === 'object') ? meta : {};
      var from = toTime(info.from);
      var to = toTime(info.to);
      var savedAt = toTime(info.savedAt);
      if (savedAt === null) {
        savedAt = 0;
      }
      var offsetMinutes = offsetMinutesOf(info.offsetMinutes);
      var channels = [];
      var programmes = [];
      var list = isArrayLike(epg.channels) ? epg.channels : [];
      var index;
      for (index = 0; index < list.length; index++) {
        var channel = list[index];
        if (!channel || typeof channel !== 'object') {
          continue;
        }
        var id = trimText(channel.id);
        if (!id) {
          continue;
        }
        var names = [];
        var rawNames = isArrayLike(channel.names) ? channel.names : [];
        var nameIndex;
        for (nameIndex = 0; nameIndex < rawNames.length; nameIndex++) {
          var name = trimText(rawNames[nameIndex]);
          if (name) {
            names.push(name);
          }
        }
        channels.push([id, names]);
      }
      var source = isArrayLike(epg.programmes) ? epg.programmes : [];
      for (index = 0; index < source.length; index++) {
        var item = source[index];
        if (!item || typeof item !== 'object') {
          continue;
        }
        var channelId = trimText(item.channel);
        var start = toTime(item.start);
        var stop = toTime(item.stop);
        if (!channelId || start === null) {
          continue;
        }
        if (stop === null || stop < start) {
          stop = start;
        }
        if (!overlapsWindow(start, stop, from, to)) {
          continue;
        }
        /* Rich-поля — хвостом и только когда они есть: обычная программа
           остаётся массивом из 4 элементов и не раздувает квоту. */
        var subTitle = trimText(item.subTitle);
        var episode = trimText(item.episode);
        var flags = programmeFlags(item);
        var entry = [channelId, start, stop, trimText(item.title)];
        if (subTitle || episode || flags) {
          entry.push(subTitle);
          if (episode || flags) {
            entry.push(episode);
            if (flags) {
              entry.push(flags);
            }
          }
        }
        programmes.push(entry);
      }
      /* URL в кеш не пишем: у Xtream в xmltv.php лежат username/password,
         а localStorage на телевизоре переживает приложение. Ключ кеша —
         хеш URL, креды в нём не видны. */
      return JSON.stringify({
        v: CACHE_VERSION,
        savedAt: savedAt,
        o: offsetMinutes,
        channels: channels,
        programmes: programmes
      });
    } catch (error) {
      return '';
    }
  }

  function parseCache(json) {
    try {
      if (typeof json !== 'string' || !json) {
        return null;
      }
      var raw = JSON.parse(json);
      if (!raw || typeof raw !== 'object') {
        return null;
      }
      if (raw.v !== CACHE_VERSION) {
        return null;
      }
      if (!isFiniteNumber(raw.savedAt)) {
        return null;
      }
      var offsetMinutes = offsetMinutesOf(raw.o);
      /* Только настоящие массивы: array-like с length:1e9 повесил бы
         разбор (и загрузку ТВ) на миллиард итераций. */
      if (!Array.isArray(raw.channels) || !Array.isArray(raw.programmes)) {
        return null;
      }
      if (raw.channels.length > MAX_CACHE_CHANNELS ||
          raw.programmes.length > MAX_CACHE_PROGRAMMES_READ) {
        return null;
      }
      var channels = [];
      var programmes = [];
      var index;
      var nameIndex;
      for (index = 0; index < raw.channels.length; index++) {
        var entry = raw.channels[index];
        if (!Array.isArray(entry) || typeof entry[0] !== 'string') {
          continue;
        }
        var id = trimText(entry[0]);
        if (!id) {
          continue;
        }
        var names = [];
        var rawNames = Array.isArray(entry[1]) ? entry[1] : [];
        for (nameIndex = 0; nameIndex < rawNames.length; nameIndex++) {
          var name = trimText(rawNames[nameIndex]);
          if (name) {
            names.push(name);
          }
        }
        channels.push({ id: id, names: names });
      }
      for (index = 0; index < raw.programmes.length; index++) {
        var item = raw.programmes[index];
        if (!Array.isArray(item) || item.length < 3 || typeof item[0] !== 'string') {
          continue;
        }
        var channelId = trimText(item[0]);
        var start = toTime(item[1]);
        var stop = toTime(item[2]);
        if (!channelId || start === null || stop === null) {
          continue;
        }
        if (stop < start) {
          stop = start;
        }
        var flags = (isFiniteNumber(item[6]) && item[6] >= 0 && item[6] <= 15) ?
          Math.floor(item[6]) : 0;
        programmes.push({
          channel: channelId,
          start: start,
          stop: stop,
          title: typeof item[3] === 'string' ? trimText(item[3]) : '',
          subTitle: typeof item[4] === 'string' ? trimText(item[4]) : '',
          episode: typeof item[5] === 'string' ? trimText(item[5]) : '',
          isNew: (flags & 1) !== 0,
          isLive: (flags & 2) !== 0,
          isPremiere: (flags & 4) !== 0,
          isRepeat: (flags & 8) !== 0
        });
      }
      return {
        version: CACHE_VERSION,
        savedAt: raw.savedAt,
        offsetMinutes: offsetMinutes,
        channels: channels,
        programmes: programmes
      };
    } catch (error) {
      return null;
    }
  }

  /* Детерминированный отбор программ для кеша: при переполнении каждому
     каналу достаётся ровная доля бюджета (сначала квота, потом по кругу),
     иначе первые каналы документа съедали весь лимит. */
  function capProgrammes(programmes, max) {
    if (!isArrayLike(programmes) || max <= 0 || programmes.length <= max) {
      return programmes;
    }
    var groups = {};
    var order = [];
    var position;
    var item;
    var channelId;
    var key;
    for (position = 0; position < programmes.length; position++) {
      item = programmes[position];
      channelId = (item && typeof item === 'object') ? trimText(item.channel) : '';
      if (!channelId) {
        continue;
      }
      key = '#' + channelId;
      if (!hasOwn(groups, key)) {
        groups[key] = [];
        order.push(key);
      }
      groups[key].push(position);
    }
    var selected = {};
    var used = 0;
    var taken = [];
    var groupIndex;
    var list;
    if (order.length) {
      var quota = Math.floor(max / order.length);
      if (quota < 1) {
        quota = 1;
      }
      for (groupIndex = 0; groupIndex < order.length; groupIndex++) {
        list = groups[order[groupIndex]];
        taken[groupIndex] = 0;
        while (taken[groupIndex] < list.length && taken[groupIndex] < quota && used < max) {
          selected[list[taken[groupIndex]]] = true;
          taken[groupIndex] = taken[groupIndex] + 1;
          used = used + 1;
        }
      }
      var progressed = true;
      while (used < max && progressed) {
        progressed = false;
        for (groupIndex = 0; groupIndex < order.length && used < max; groupIndex++) {
          list = groups[order[groupIndex]];
          if (taken[groupIndex] < list.length) {
            selected[list[taken[groupIndex]]] = true;
            taken[groupIndex] = taken[groupIndex] + 1;
            used = used + 1;
            progressed = true;
          }
        }
      }
    }
    var capped = [];
    for (position = 0; position < programmes.length && capped.length < max; position++) {
      if (hasOwn(selected, position)) {
        capped.push(programmes[position]);
      }
    }
    return capped;
  }

  /* Зеркало OrbitEpg.matchChannelId: exact tvg-id, затем регистронезависимый,
     затем display-name по нормализованному ключу. Индекс строится один раз,
     поэтому общий проход O(channels + programmes), а не O(channels * known). */
  function normalizeKey(value) {
    return trimText(value).toLowerCase().replace(/[^a-z0-9\u0400-\u04FF]+/g, '');
  }

  function buildChannelIndex(known) {
    var index = { exact: {}, lower: {}, names: {} };
    var position;
    var entry;
    var id;
    var key;
    var names;
    var nameIndex;
    for (position = 0; position < known.length; position++) {
      entry = known[position];
      if (!entry || typeof entry !== 'object') {
        continue;
      }
      id = trimText(entry.id);
      if (!id) {
        continue;
      }
      key = '#' + id;
      if (!hasOwn(index.exact, key)) {
        index.exact[key] = id;
      }
      key = '#' + id.toLowerCase();
      if (!hasOwn(index.lower, key)) {
        index.lower[key] = id;
      }
      names = isArrayLike(entry.names) ? entry.names : [];
      for (nameIndex = 0; nameIndex < names.length; nameIndex++) {
        key = normalizeKey(names[nameIndex]);
        if (key) {
          key = '#' + key;
          if (!hasOwn(index.names, key)) {
            index.names[key] = id;
          }
        }
      }
    }
    return index;
  }

  function matchIndexedChannel(channel, index) {
    var source = (channel && typeof channel === 'object') ? channel : {};
    var tvgId = trimText(source.tvgId);
    var key;
    if (tvgId) {
      key = '#' + tvgId;
      if (hasOwn(index.exact, key)) {
        return index.exact[key];
      }
      key = '#' + tvgId.toLowerCase();
      if (hasOwn(index.lower, key)) {
        return index.lower[key];
      }
    }
    key = normalizeKey(source.name);
    if (key) {
      key = '#' + key;
      if (hasOwn(index.names, key)) {
        return index.names[key];
      }
    }
    return '';
  }

  function buildProgrammeIndex(programmes) {
    var index = {};
    var position;
    var item;
    var channelId;
    var key;
    for (position = 0; position < programmes.length; position++) {
      item = programmes[position];
      if (!item || typeof item !== 'object') {
        continue;
      }
      channelId = trimText(item.channel);
      if (!channelId) {
        continue;
      }
      key = '#' + channelId;
      if (!hasOwn(index, key)) {
        index[key] = [];
      }
      index[key].push(item);
    }
    return index;
  }

  function applyToChannels(channels, epg, now) {
    var matched = 0;
    try {
      var api = epgApi();
      if (!api || typeof api.nowNext !== 'function') {
        return 0;
      }
      if (!isArrayLike(channels)) {
        return 0;
      }
      var source = (epg && typeof epg === 'object') ? epg : {};
      var known = isArrayLike(source.channels) ? source.channels : [];
      var programmes = isArrayLike(source.programmes) ? source.programmes : [];
      var when = toTime(now);
      if (when === null) {
        when = defaultNow();
      }
      /* Индексы строятся один раз: раньше на каждый канал шёл линейный
         перебор всех программ и всех XMLTV-каналов (O(channels*programmes)). */
      var channelIndex = buildChannelIndex(known);
      var programmeIndex = buildProgrammeIndex(programmes);
      var position;
      var channel;
      var previousTitle;
      var matchedId;
      var fallbackId;
      var list;
      var pair;
      var current;
      var following;
      var liveTitle;
      for (position = 0; position < channels.length; position++) {
        channel = channels[position];
        if (!channel || typeof channel !== 'object') {
          continue;
        }
        previousTitle = '';
        if (channel.epg && typeof channel.epg === 'object' &&
            typeof channel.epg.title === 'string') {
          previousTitle = channel.epg.title;
        }
        matchedId = matchIndexedChannel(channel, channelIndex);
        if (!matchedId) {
          /* XMLTV без <channel> (DTD допускает channel*): сопоставляем
             tvg-id/ id канала напрямую с id программ. */
          fallbackId = trimText(channel.tvgId);
          if (!fallbackId || !hasOwn(programmeIndex, '#' + fallbackId)) {
            fallbackId = trimText(channel.id);
            if (!fallbackId || !hasOwn(programmeIndex, '#' + fallbackId)) {
              fallbackId = '';
            }
          }
          matchedId = fallbackId;
        }
        liveTitle = '';
        current = null;
        following = null;
        if (matchedId) {
          matched = matched + 1;
          list = hasOwn(programmeIndex, '#' + matchedId) ?
            programmeIndex['#' + matchedId] : [];
          try {
            pair = api.nowNext(list, when);
            if (pair) {
              current = pair.now || null;
              following = pair.next || null;
            }
          } catch (programmeError) {
            current = null;
            following = null;
          }
          if (current && typeof current.title === 'string' && current.title) {
            liveTitle = current.title;
          }
        }
        channel.epg = {
          title: liveTitle || previousTitle,
          now: current,
          next: following,
          channelId: matchedId
        };
      }
    } catch (error) {
      return matched;
    }
    return matched;
  }

  function safeStorage() {
    try {
      if (root && root.localStorage) {
        return root.localStorage;
      }
    } catch (error) {
      return null;
    }
    return null;
  }

  function defaultRequest(url, callback, timeoutMs) {
    var finished = false;
    function finish(error, text) {
      if (finished) {
        return;
      }
      finished = true;
      callback(error, text);
    }
    var limit = (isFiniteNumber(timeoutMs) && timeoutMs >= 0) ?
      timeoutMs : DEFAULT_TIMEOUT_MS;
    var xhr;
    try {
      if (typeof XMLHttpRequest === 'undefined') {
        finish('no-xhr', '');
        return;
      }
      xhr = new XMLHttpRequest();
      xhr.open('GET', url, true);
      if ('timeout' in xhr) {
        xhr.timeout = limit;
      }
      /* Завершение — по событиям, а не по readystatechange: при таймауте
         readyState=4/status=0 приходит раньше события timeout, и статус 0
         превращался в 'network' (документированный 'timeout' был недостижим). */
      xhr.onload = function () {
        if (xhr.status >= 200 && xhr.status < 300) {
          finish(null, xhr.responseText);
        } else if (xhr.status === 0) {
          finish('network', '');
        } else {
          finish('http-' + xhr.status, '');
        }
      };
      xhr.onerror = function () { finish('network', ''); };
      xhr.ontimeout = function () { finish('timeout', ''); };
      xhr.onabort = function () { finish('aborted', ''); };
      xhr.send();
    } catch (error) {
      finish('request-failed', '');
    }
  }

  function create(options) {
    var config = (options && typeof options === 'object') ? options : {};
    var url = chooseUrl(config.m3uText, config.url);
    var request = (typeof config.request === 'function') ? config.request : defaultRequest;
    var storage = (config.storage === undefined) ? safeStorage() : config.storage;
    var nowSource = config.now;
    var ttlMs = nonNegative(config.ttlMs, DEFAULT_TTL_MS);
    var windowBeforeMs = nonNegative(config.windowBeforeMs, DEFAULT_WINDOW_BEFORE_MS);
    var windowAfterMs = nonNegative(config.windowAfterMs, DEFAULT_WINDOW_AFTER_MS);
    var timeoutMs = nonNegative(config.timeoutMs, DEFAULT_TIMEOUT_MS);
    var limit = nonNegative(config.limit, DEFAULT_LIMIT);
    if (limit > 0) {
      limit = Math.floor(limit);
    }
    var perChannel = nonNegative(config.perChannel, 0);
    if (perChannel > 0) {
      perChannel = Math.floor(perChannel);
    }
    var lang = trimText(config.lang).toLowerCase();
    /* Сдвиг источника: явный option важнее карты OrbitEpg.setSourceOffset(url).
       Пересчитывается на каждый refresh, чтобы смена карты сменила ключ кеша
       и перечитала программу, а не отдала старые времена из storage. */
    var fixedOffset = (config.offsetMinutes !== undefined && config.offsetMinutes !== null) ?
      offsetMinutesOf(config.offsetMinutes) : null;
    function currentOffset() {
      if (fixedOffset !== null) {
        return fixedOffset;
      }
      var api = epgApi();
      if (api && typeof api.sourceOffset === 'function') {
        return offsetMinutesOf(api.sourceOffset(url));
      }
      return 0;
    }
    /* Опорное время для perChannel (epoch ms, Date или функция): без него
       6-часовой look-back съедает бюджет, и now/next остаются пустыми.
       Функция пересчитывается на каждый разбор: число, снятое один раз при
       create, через 6 часов снова отдало бы бюджет look-back'у. */
    var anchorSource = config.anchor;
    var onUpdate = (typeof config.onUpdate === 'function') ? config.onUpdate : null;

    var state = {
      epg: { channels: [], programmes: [] },
      meta: { savedAt: 0, url: url },
      hasData: false,
      fromCache: false,
      loading: false,
      cached: false,
      lastError: ''
    };
    /* Номер поколения: ответ старого refresh после нового (или clearCache)
       не должен ни менять состояние, ни слать onUpdate. */
    var runId = 0;
    var inFlight = 0;
    var activeRun = null;

    function nowMs() {
      try {
        var value = (typeof nowSource === 'function') ? nowSource() : nowSource;
        if (isFiniteNumber(value)) {
          return value;
        }
      } catch (error) {
        return defaultNow();
      }
      return defaultNow();
    }

    function notify(meta, fromCache, reason) {
      if (!onUpdate) {
        return;
      }
      try {
        onUpdate(state.epg, {
          savedAt: meta.savedAt,
          url: redactUrl(meta.url),
          offsetMinutes: offsetMinutesOf(meta.offsetMinutes),
          fromCache: !!fromCache,
          error: reason || ''
        });
      } catch (error) {
        /* колбэк приложения не должен ломать загрузку */
      }
    }

    function readStored(offsetMinutes) {
      if (!storage || typeof storage.getItem !== 'function') {
        return null;
      }
      try {
        var raw = storage.getItem(cacheKey(url, offsetMinutes));
        if (!raw || typeof raw !== 'string') {
          return null;
        }
        var cache = parseCache(raw);
        /* Ключ уже содержит сдвиг, но кеш обязан подтвердить его сам:
           иначе подмена/коллизия отдала бы времена из чужого пояса. */
        if (cache && cache.offsetMinutes !== offsetMinutes) {
          return null;
        }
        /* Пустой кеш (0 программ) не считается данными: он бы отдал пустой
           EPG и заблокировал сеть на весь TTL. */
        if (cache && !cache.programmes.length) {
          return null;
        }
        return cache;
      } catch (error) {
        return null;
      }
    }

    function sweepStored(keepKey) {
      if (!storage || typeof storage.removeItem !== 'function') {
        return;
      }
      try {
        if (typeof storage.length !== 'number' || typeof storage.key !== 'function') {
          return;
        }
        var doomed = [];
        var count = storage.length;
        var position;
        var key;
        for (position = 0; position < count; position++) {
          key = storage.key(position);
          if (typeof key === 'string' && key !== keepKey &&
              (key.indexOf(CACHE_PREFIX) === 0 ||
                key.indexOf(LEGACY_CACHE_PREFIX) === 0)) {
            doomed.push(key);
          }
        }
        for (position = 0; position < doomed.length; position++) {
          storage.removeItem(doomed[position]);
        }
      } catch (error) {
        /* уборка кеша не должна ломать запись */
      }
    }

    function writeStored(epg, meta) {
      if (!storage || typeof storage.setItem !== 'function') {
        return false;
      }
      try {
        var json = serialize({
          channels: epg.channels,
          programmes: capProgrammes(epg.programmes, MAX_CACHE_PROGRAMMES)
        }, meta);
        if (!json) {
          return false;
        }
        var key = cacheKey(url, meta && meta.offsetMinutes);
        try {
          storage.setItem(key, json);
          return true;
        } catch (quotaError) {
          /* Квота: старые URL/версии не должны занимать её вечно —
             убираем чужие ключи, освобождаем свой и пробуем ещё раз. */
          sweepStored(key);
          if (typeof storage.removeItem === 'function') {
            try {
              storage.removeItem(key);
            } catch (removeError) {
              /* игнорируем: ниже повторная запись всё равно в try/catch */
            }
          }
          try {
            storage.setItem(key, json);
            return true;
          } catch (retryError) {
            return false;
          }
        }
      } catch (error) {
        return false;
      }
    }

    function adoptCache(cache) {
      state.epg = { channels: cache.channels, programmes: cache.programmes };
      state.meta = {
        savedAt: cache.savedAt,
        url: url,
        offsetMinutes: cache.offsetMinutes
      };
      state.hasData = true;
      state.fromCache = true;
      state.cached = true;
    }

    function refresh(done) {
      var myRun = runId + 1;
      runId = myRun;
      var settled = false;
      var responded = false;
      var counted = false;

      function current() {
        return myRun === runId;
      }

      function release() {
        if (counted) {
          counted = false;
          inFlight = inFlight > 0 ? inFlight - 1 : 0;
        }
        state.loading = inFlight > 0;
        if (activeRun && activeRun.id === myRun) {
          activeRun = null;
        }
      }

      function settle(result) {
        if (settled) {
          return;
        }
        settled = true;
        release();
        if (typeof done === 'function') {
          try {
            done(result);
          } catch (error) {
            /* ошибка обработчика не должна всплывать наружу */
          }
        }
      }

      function supersede() {
        /* Вытесненный refresh завершается сразу и не трогает состояние. */
        settle({
          ok: false,
          count: 0,
          error: 'superseded',
          fromCache: false,
          superseded: true
        });
      }

      function fail(message, adopted) {
        if (!current()) {
          supersede();
          return;
        }
        state.lastError = message;
        if (adopted && state.hasData) {
          /* Старый кеш — единственные данные: отдаём его приложению,
             иначе offline-старт после TTL остаётся без EPG. */
          notify(state.meta, state.fromCache, message);
        }
        settle({
          ok: false,
          count: 0,
          error: message,
          fromCache: state.fromCache
        });
      }

      if (activeRun) {
        activeRun.supersede();
      }
      try {
        var stamp = nowMs();
        var offsetMinutes = currentOffset();
        var cache = readStored(offsetMinutes);
        var adopted = false;
        /* Старый кеш не должен затирать более свежие данные в памяти. */
        if (cache && (!state.hasData || cache.savedAt >= state.meta.savedAt)) {
          adoptCache(cache);
          adopted = true;
        }
        if (adopted && isFresh({ savedAt: cache.savedAt }, stamp, ttlMs)) {
          state.lastError = '';
          notify(state.meta, true);
          settle({
            ok: true,
            count: state.epg.programmes.length,
            error: '',
            fromCache: true
          });
          return;
        }
        if (!url) {
          fail('no-url', adopted);
          return;
        }
        if (isGzipUrl(url)) {
          fail('gzip-unsupported', adopted);
          return;
        }
        var api = epgApi();
        if (!api || typeof api.parseXmltv !== 'function') {
          fail('no-parser', adopted);
          return;
        }
        counted = true;
        inFlight = inFlight + 1;
        state.loading = true;
        activeRun = { id: myRun, supersede: supersede };

        var respond = function (error, text) {
          if (settled || responded) {
            return;
          }
          responded = true;
          if (!current()) {
            supersede();
            return;
          }
          if (error) {
            fail(errorText(error), adopted);
            return;
          }
          if (typeof text !== 'string' || !text) {
            fail('empty-response', adopted);
            return;
          }
          var responseStamp = nowMs();
          var anchorValue = anchorSource;
          if (typeof anchorSource === 'function') {
            try {
              anchorValue = anchorSource();
            } catch (anchorError) {
              anchorValue = undefined;
            }
          }
          var parsed = null;
          try {
            parsed = api.parseXmltv(text, {
              from: responseStamp - windowBeforeMs,
              to: responseStamp + windowAfterMs,
              limit: limit,
              perChannel: perChannel,
              anchor: anchorValue,
              lang: lang,
              offsetMinutes: offsetMinutes
            });
          } catch (parseError) {
            parsed = null;
          }
          var parsedChannels = (parsed && isArrayLike(parsed.channels)) ? parsed.channels : [];
          var parsedProgrammes = (parsed && isArrayLike(parsed.programmes)) ? parsed.programmes : [];
          /* XMLTV только с <channel> (0 программ) — не успех: иначе пустой
             кеш затирал бы рабочий EPG на весь TTL. */
          if (!parsedProgrammes.length) {
            fail('parse-empty', adopted);
            return;
          }
          var epg = { channels: parsedChannels, programmes: parsedProgrammes };
          var meta = {
            savedAt: responseStamp,
            url: url,
            offsetMinutes: offsetMinutes,
            from: responseStamp - windowBeforeMs,
            to: responseStamp + windowAfterMs
          };
          state.epg = epg;
          state.meta = {
            savedAt: responseStamp,
            url: url,
            offsetMinutes: offsetMinutes
          };
          state.hasData = true;
          state.fromCache = false;
          state.lastError = '';
          state.cached = writeStored(epg, meta);
          notify(state.meta, false);
          settle({
            ok: true,
            count: parsedProgrammes.length,
            error: '',
            fromCache: false
          });
        };

        try {
          request(url, respond, timeoutMs);
        } catch (requestError) {
          respond('request-failed', '');
        }
      } catch (outerError) {
        fail('refresh-failed', false);
      }
    }

    function apply(channels) {
      if (!state.hasData) {
        return 0;
      }
      try {
        return applyToChannels(channels, state.epg, nowMs());
      } catch (error) {
        return 0;
      }
    }

    function status() {
      var offsetMinutes = currentOffset();
      return {
        url: redactUrl(url),
        key: cacheKey(url, offsetMinutes),
        offsetMinutes: offsetMinutes,
        hasData: state.hasData,
        fromCache: state.fromCache,
        savedAt: state.meta.savedAt,
        channels: state.epg.channels.length,
        programmes: state.epg.programmes.length,
        loading: state.loading,
        cached: state.cached,
        error: state.lastError
      };
    }

    function clearCache() {
      runId = runId + 1;
      if (activeRun) {
        activeRun.supersede();
      }
      try {
        if (storage && typeof storage.removeItem === 'function') {
          storage.removeItem(cacheKey(url, currentOffset()));
          storage.removeItem(LEGACY_CACHE_PREFIX + hashText(trimText(url)));
        }
      } catch (error) {
        /* удаление кеша не должно ломать приложение */
      }
      state.epg = { channels: [], programmes: [] };
      state.meta = { savedAt: 0, url: url, offsetMinutes: currentOffset() };
      state.hasData = false;
      state.fromCache = false;
      state.cached = false;
      state.lastError = '';
      return true;
    }

    return {
      refresh: refresh,
      apply: apply,
      status: status,
      clearCache: clearCache
    };
  }

  root.OrbitEpgLive = {
    chooseUrl: chooseUrl,
    cacheKey: cacheKey,
    isFresh: isFresh,
    isGzipUrl: isGzipUrl,
    applyToChannels: applyToChannels,
    serialize: serialize,
    parseCache: parseCache,
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
