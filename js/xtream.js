/*
 * js/xtream.js — Orbit IPTV: клиент Xtream Codes (live-каналы, короткое EPG, архив).
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, один глобал, без зависимостей.
 * Сеть — только через внедряемый request; при загрузке модуль не трогает DOM,
 * XMLHttpRequest и JSON-глобалы (тесты грузят его в vm с одним window:{}).
 *
 * API (window.OrbitXtream):
 *
 *   parseCredentials(input, username, password)
 *       -> { protocol, host, port, username, password, path } | null
 *       Принимает 'http(s)://host[:port][/path]', ссылку на get.php /
 *       player_api.php / panel_api.php / xmltv.php (query-параметры
 *       username/password читаются), форму 'user:pass@host' (в том числе
 *       без схемы и с '//'), IPv6 в скобках и голый 'host:port' (тогда
 *       protocol = 'http'). Заведомо не-http схемы (mailto:, file:, data:,
 *       ftp:, ws: и т.п.) -> null; IPv6 без скобок -> null (не угадываем,
 *       где кончается адрес и начинается порт). Хвост '/get.php' и подобные
 *       имена файлов отбрасываются, остальной путь сохраняется (панель под
 *       /iptv). Явные username/password важнее query, query — важнее
 *       userinfo. Нераспознанный ввод -> null. Пустые учётные данные не
 *       ошибка: их проверяет панель.
 *
 *   apiUrl(creds, action, extra)
 *       player_api.php?username=..&password=..[&action=..][&key=value]
 *       extra — объект; null/undefined/объекты пропускаются; всё кодируется
 *       encodeURIComponent. Без creds.host -> ''.
 *
 *   epgUrl(creds)            xmltv.php?username=..&password=..
 *   streamUrl(creds, streamId, ext)
 *       ['/live/<user>/<pass>/<id>.<ext>']; ext по умолчанию 'm3u8'
 *       (нативный HLS webOS); 'ts' — если панель не отдаёт HLS.
 *   archiveUrl(creds, streamId, startMs, durationSec, ext, offsetMinutes)
 *       ['/timeshift/<user>/<pass>/<минуты>/<YYYY-MM-DD:HH-MM>/<id>.<ext>'].
 *       Время — UTC, сдвинутое на offsetMinutes (часовой пояс панели, если
 *       он известен из server_info; по умолчанию 0). Длительность округляется
 *       вверх до минут, минимум 1. ext по умолчанию 'ts' — так архив отдаёт
 *       большинство панелей; 'm3u8' передаётся явно.
 *
 *   parseCategories(json) -> [{ id, name, parentId }]
 *   parseStreams(json)    -> [{ streamId, name, logo, categoryId,
 *                               archive, archiveDays, epgChannelId }]
 *       Принимают массив, обёртку с ключом categories/streams/epg_listings
 *       или JSON-строку. Поля читаются терпимо (строка/число/true), запись
 *       без id отбрасывается, мусор -> [].
 *
 *   parseServerInfo(json) -> { offsetMinutes, timezone, now } | null
 *       server_info из player_api.php: сдвиг панели в минутах к востоку от
 *       UTC (time_now как местное время минус timestamp_now; старые панели
 *       без timestamp_now читаются по timestamp). Неизвестный сдвиг -> null;
 *       timezone и now (time_now как epoch ms) отдаются как есть.
 *
 *   parseShortEpg(json, offsetMinutes) -> [{ id, title, start, stop, description }]
 *       start/stop — epoch ms (Xtream присылает Unix-секунды или
 *       миллисекунды в start_timestamp/stop_timestamp; они важнее строки).
 *       Строка 'YYYY-MM-DD HH:MM:SS' — местное время панели: пересчитывается
 *       в UTC по offsetMinutes (минуты к востоку от UTC, как у
 *       parseServerInfo); без известного сдвига -> null, чтобы не поставить
 *       передачу на чужие часы. title/description Xtream часто отдаёт в
 *       base64; decodeBase64 декодирует UTF-8 без atob и при малейшем
 *       сомнении возвращает исходную строку (обычный текст, битый base64,
 *       не-UTF-8).
 *
 *   toChannels(streams, categories, creds, ext, altExts)
 *       -> массив в форме js/channels.js:
 *          { id: 'xt-<streamId>', name, group, logo, background: '#141414',
 *            streams: { '0': streamUrl(creds, streamId, ext) }, alt: [...], mp4: '',
 *            xtream: { streamId, archive, archiveDays, epgChannelId } }
 *       Ключ '0' — качество потока неизвестно (AUTO в js/playlist.js): Xtream
 *       не отдаёт качество live-потока. ext — формат из
 *       allowed_output_formats (по умолчанию 'm3u8'); altExts — остальные
 *       разрешённые форматы, они кладутся в alt как резервные адреса.
 *       id стабилен и уникален (повтор stream_id отбрасывается); без creds
 *       streams пустой. num не выставляется — его даёт js/app.js по позиции.
 *
 *   create(options) -> { loadLive, loadShortEpg }
 *       options.request(url, done) — done(error, bodyText) ровно один раз;
 *       по умолчанию XHR с таймаутом (onload/onerror/ontimeout; readyState 4
 *       со status 0 не считается завершением, иначе таймаут врал бы 'network').
 *       options.now() -> epoch ms — метка cache-buster '&_=' в запросах
 *       к player_api (по умолчанию Date).
 *       loadLive(creds, done):
 *           done({ ok, channels, categories, serverInfo, error }) — один раз.
 *           serverInfo — результат parseServerInfo (или null). user_info.auth
 *           0/'0' или status Disabled/Banned/Expired -> ok:false,
 *           error 'auth failed' (иначе пустой плейлист выглядел бы нормой).
 *           Живые адреса строятся по user_info.allowed_output_formats:
 *           m3u8, если разрешён, иначе ts, иначе первый разрешённый; прочие
 *           разрешённые форматы уходят в alt. Сбой каталога категорий не
 *           фатален (группы станут ''), сбой списка каналов/JSON/формата ->
 *           ok:false, channels:[].
 *       loadShortEpg(creds, streamId, done):
 *           done({ ok, programmes, error }) — один раз. Для строкового
 *           времени панели читает creds.offsetMinutes (js/app.js кладёт туда
 *           сдвиг из loadLive), иначе такие передачи получают start:null.
 *           В js/app.js пока не вызывается (экспериментальный API).
 *       Сетевые ошибки и битый JSON не бросаются наружу.
 *
 * Проверки: node tests/xtream.test.js ./js/xtream.js
 * Саботаж:  node tests/xtream.test.js ./js/xtream.js --self-test
 */
(function (root) {
  'use strict';

  var SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.\-]*):\/\//;
  /* Схемы без '//', которые нельзя принять за user:pass@host. Список, а не
     любое слово с двоеточием: 'bob:pw@example.com' — документированная форма. */
  var FORBIDDEN_SCHEME_PATTERN =
    /^(?:mailto|file|data|javascript|ftp|ftps|sftp|ws|wss|rtmp|rtmps|rtmpe|rtsp|mms|mmst|mmsh|udp|rtp|icy|plugin|about|chrome|tel|sms|news):/i;
  var ENDPOINT_PATTERN = /\/(?:get|player_api|panel_api|xmltv)\.php$/i;
  var WALL_PATTERN = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/;
  var B64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  var B64_INDEX = {};
  var REQUEST_TIMEOUT_MS = 25000;
  var DEFAULT_LIVE_EXT = 'm3u8';
  var DEFAULT_ARCHIVE_EXT = 'ts';
  var MAX_EPOCH_MS = 8.64e15;
  var UNKNOWN_QUALITY = '0';
  var alphabetIndex;

  for (alphabetIndex = 0; alphabetIndex < B64_ALPHABET.length; alphabetIndex++) {
    B64_INDEX[B64_ALPHABET.charAt(alphabetIndex)] = alphabetIndex;
  }

  function hasOwn(object, key) {
    return Object.prototype.hasOwnProperty.call(object, key);
  }

  function toText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    return String(value);
  }

  function trimText(value) {
    return toText(value).replace(/^[\s\uFEFF\u00A0]+|[\s\uFEFF\u00A0]+$/g, '');
  }

  function toInt(value, fallback) {
    var number = parseInt(toText(value), 10);
    if (isNaN(number)) {
      return fallback;
    }
    return number;
  }

  function isArray(value) {
    return Object.prototype.toString.call(value) === '[object Array]';
  }

  function pad2(value) {
    return value < 10 ? '0' + value : String(value);
  }

  function decodeUrlText(value) {
    var text = toText(value).replace(/\+/g, ' ');
    try {
      return decodeURIComponent(text);
    } catch (error) {
      return text;
    }
  }

  /* -------------------------------------------------------------------------
   * Base64 -> UTF-8 без atob (ES5, Chromium 38).
   * Декодер строгий: только канонический алфавит, корректные padding и
   * нулевые хвостовые биты. Любое сомнение — исходная строка, чтобы обычный
   * текст никогда не превратился в мусор.
   * ---------------------------------------------------------------------- */

  function base64Bytes(value) {
    var text = toText(value).replace(/[\s]+/g, '');
    var index;
    var character;
    if (!text || !/^[A-Za-z0-9+\/]*={0,2}$/.test(text)) {
      return null;
    }
    var padAt = text.indexOf('=');
    var data = padAt < 0 ? text : text.slice(0, padAt);
    var padding = text.length - data.length;
    if (!data) {
      return null;
    }
    var remainder = data.length % 4;
    if (remainder === 1) {
      return null;
    }
    if (padding > 0) {
      if (text.length % 4 !== 0) {
        return null;
      }
      if (padding !== (4 - remainder) % 4) {
        return null;
      }
    }
    var bytes = [];
    var buffer = 0;
    var bits = 0;
    for (index = 0; index < data.length; index++) {
      character = data.charAt(index);
      if (!hasOwn(B64_INDEX, character)) {
        return null;
      }
      buffer = ((buffer << 6) | B64_INDEX[character]) & 0xFFFFFF;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((buffer >> bits) & 0xFF);
      }
    }
    if (bits > 0 && (buffer & ((1 << bits) - 1)) !== 0) {
      return null;
    }
    if (!bytes.length) {
      return null;
    }
    return bytes;
  }

  function utf8FromBytes(bytes) {
    var text = '';
    var index = 0;
    var code;
    var needed;
    var minimum;
    var inner;
    var follow;
    while (index < bytes.length) {
      var first = bytes[index];
      index++;
      if (first < 0x80) {
        code = first;
        needed = 0;
        minimum = 0;
      } else if ((first & 0xE0) === 0xC0) {
        code = first & 0x1F;
        needed = 1;
        minimum = 0x80;
      } else if ((first & 0xF0) === 0xE0) {
        code = first & 0x0F;
        needed = 2;
        minimum = 0x800;
      } else if ((first & 0xF8) === 0xF0) {
        code = first & 0x07;
        needed = 3;
        minimum = 0x10000;
      } else {
        return null;
      }
      if (index + needed > bytes.length) {
        return null;
      }
      for (inner = 0; inner < needed; inner++) {
        follow = bytes[index];
        index++;
        if ((follow & 0xC0) !== 0x80) {
          return null;
        }
        code = (code << 6) | (follow & 0x3F);
      }
      if (code < minimum || code > 0x10FFFF) {
        return null;
      }
      if (code >= 0xD800 && code <= 0xDFFF) {
        return null;
      }
      if (code <= 0xFFFF) {
        text += String.fromCharCode(code);
      } else {
        var adjusted = code - 0x10000;
        text += String.fromCharCode(0xD800 + (adjusted >> 10), 0xDC00 + (adjusted & 0x3FF));
      }
    }
    return text;
  }

  function looksLikeText(value) {
    var index;
    var code;
    for (index = 0; index < value.length; index++) {
      code = value.charCodeAt(index);
      if (code < 0x20 && code !== 9 && code !== 10 && code !== 13) {
        return false;
      }
      if (code === 0x7F) {
        return false;
      }
    }
    return true;
  }

  function decodeBase64(value) {
    var original = toText(value);
    if (!original) {
      return '';
    }
    var bytes = base64Bytes(original);
    if (!bytes) return original;
    var text = utf8FromBytes(bytes);
    if (text === null) return original;
    if (!looksLikeText(text)) return original;
    if (text.charAt(0) === '\uFEFF') {
      text = text.slice(1);
    }
    if (!text) return original;
    return text;
  }

  /* -------------------------------------------------------------------------
   * Учётные данные и адреса.
   * ---------------------------------------------------------------------- */

  function queryValue(query, name) {
    var text = toText(query);
    if (!text) {
      return '';
    }
    var match = new RegExp('(?:^|&)' + name + '=([^&]*)', 'i').exec(text);
    if (!match) {
      return '';
    }
    return decodeUrlText(match[1]);
  }

  function parseCredentials(input, username, password) {
    if (typeof input !== 'string') {
      return null;
    }
    var text = trimText(input).replace(/[\s\u00A0]+/g, '');
    if (!text) {
      return null;
    }
    var scheme = '';
    var match = SCHEME_PATTERN.exec(text);
    if (match) {
      scheme = match[1].toLowerCase();
      if (scheme !== 'http' && scheme !== 'https') {
        return null;
      }
      text = text.slice(match[0].length);
    } else {
      if (text.slice(0, 2) === '//') {
        text = text.slice(2);
      }
      if (FORBIDDEN_SCHEME_PATTERN.test(text)) {
        return null;
      }
      scheme = 'http';
    }
    var boundary = text.length;
    var slashAt = text.indexOf('/');
    var questionAt = text.indexOf('?');
    var hashAt = text.indexOf('#');
    if (slashAt >= 0 && slashAt < boundary) {
      boundary = slashAt;
    }
    if (questionAt >= 0 && questionAt < boundary) {
      boundary = questionAt;
    }
    if (hashAt >= 0 && hashAt < boundary) {
      boundary = hashAt;
    }
    var authority = text.slice(0, boundary);
    var pathAndQuery = text.slice(boundary);
    if (!authority) {
      return null;
    }
    var at = authority.lastIndexOf('@');
    var info = '';
    if (at >= 0) {
      info = authority.slice(0, at);
      authority = authority.slice(at + 1);
    }
    var host = '';
    var portText = '';
    if (authority.charAt(0) === '[') {
      var close = authority.indexOf(']');
      if (close < 0) {
        return null;
      }
      host = authority.slice(1, close);
      var suffix = authority.slice(close + 1);
      if (suffix) {
        if (suffix.charAt(0) !== ':') {
          return null;
        }
        portText = suffix.slice(1);
      }
    } else {
      var lastColon = authority.lastIndexOf(':');
      if (lastColon >= 0) {
        host = authority.slice(0, lastColon);
        portText = authority.slice(lastColon + 1);
      } else {
        host = authority;
      }
      /* Двоеточие в host после отделения порта — это IPv6 без скобок
         ('2001:db8::1'): где кончается адрес, не угадываем. */
      if (host.indexOf(':') >= 0) {
        return null;
      }
    }
    host = host.toLowerCase();
    if (!host) {
      return null;
    }
    if (/[\/\\?#@\[\]\s]/.test(host)) {
      return null;
    }
    if (host.indexOf(':') >= 0 && !/^[0-9a-f:.]+$/.test(host)) {
      return null;
    }
    var port = scheme === 'https' ? 443 : 80;
    if (portText) {
      if (!/^\d+$/.test(portText)) {
        return null;
      }
      port = parseInt(portText, 10);
      if (port < 1 || port > 65535) {
        return null;
      }
    }
    var hash = pathAndQuery.indexOf('#');
    if (hash >= 0) {
      pathAndQuery = pathAndQuery.slice(0, hash);
    }
    var question = pathAndQuery.indexOf('?');
    var path = question < 0 ? pathAndQuery : pathAndQuery.slice(0, question);
    var query = question < 0 ? '' : pathAndQuery.slice(question + 1);
    path = path.replace(/\/+$/, '');
    path = path.replace(ENDPOINT_PATTERN, '').replace(/\/+$/, '');
    if (path && path.charAt(0) !== '/') {
      return null;
    }
    var infoUser = '';
    var infoPass = '';
    if (info) {
      var infoColon = info.indexOf(':');
      if (infoColon < 0) {
        infoUser = decodeUrlText(info);
      } else {
        infoUser = decodeUrlText(info.slice(0, infoColon));
        infoPass = decodeUrlText(info.slice(infoColon + 1));
      }
    }
    var user;
    var pass;
    if (username === undefined || username === null) {
      user = queryValue(query, 'username');
      if (!user) {
        user = infoUser;
      }
    } else {
      user = toText(username);
    }
    if (password === undefined || password === null) {
      pass = queryValue(query, 'password');
      if (!pass) {
        pass = infoPass;
      }
    } else {
      pass = toText(password);
    }
    return {
      protocol: scheme,
      host: host,
      port: port,
      username: user,
      password: pass,
      path: path
    };
  }

  function normalizePath(value) {
    var path = trimText(value);
    if (!path) {
      return '';
    }
    var hash = path.indexOf('#');
    if (hash >= 0) {
      path = path.slice(0, hash);
    }
    var question = path.indexOf('?');
    if (question >= 0) {
      path = path.slice(0, question);
    }
    if (path.indexOf('/') !== 0) {
      path = '/' + path;
    }
    path = path.replace(/\/+$/, '');
    return path;
  }

  function baseUrl(creds) {
    if (!creds || typeof creds !== 'object') {
      return '';
    }
    var protocol = trimText(creds.protocol).toLowerCase();
    if (protocol !== 'http' && protocol !== 'https') {
      protocol = 'http';
    }
    var host = trimText(creds.host).toLowerCase();
    if (!host || /[\/\\?#@\s]/.test(host)) {
      return '';
    }
    var shown = host;
    if (shown.indexOf(':') >= 0) {
      if (!/^[0-9a-f:.]+$/.test(shown)) {
        return '';
      }
      shown = '[' + shown + ']';
    }
    var port = toInt(creds.port, 0);
    var defaultPort = protocol === 'https' ? 443 : 80;
    var portPart = (port > 0 && port !== defaultPort) ? ':' + port : '';
    return protocol + '://' + shown + portPart + normalizePath(creds.path);
  }

  function userOf(creds) {
    return (creds && typeof creds === 'object') ? toText(creds.username) : '';
  }

  function passOf(creds) {
    return (creds && typeof creds === 'object') ? toText(creds.password) : '';
  }

  function idText(value) {
    if (value === null || value === undefined) {
      return '';
    }
    if (typeof value === 'number') {
      if (!isFinite(value)) {
        return '';
      }
      return String(value);
    }
    return trimText(value);
  }

  function extension(value, fallback) {
    var text = trimText(value).replace(/^\.+/, '');
    if (!/^[A-Za-z0-9]+$/.test(text)) {
      return fallback;
    }
    return text.toLowerCase();
  }

  function apiUrl(creds, action, extra) {
    var base = baseUrl(creds);
    if (!base) {
      return '';
    }
    var url = base + '/player_api.php?username=' + encodeURIComponent(userOf(creds)) +
      '&password=' + encodeURIComponent(passOf(creds));
    var act = trimText(action);
    if (act) {
      url += '&action=' + encodeURIComponent(act);
    }
    if (extra && typeof extra === 'object') {
      for (var key in extra) {
        if (!hasOwn(extra, key)) {
          continue;
        }
        var value = extra[key];
        if (value === null || value === undefined || typeof value === 'object') {
          continue;
        }
        url += '&' + encodeURIComponent(key) + '=' + encodeURIComponent(toText(value));
      }
    }
    return url;
  }

  function epgUrl(creds) {
    var base = baseUrl(creds);
    if (!base) {
      return '';
    }
    return base + '/xmltv.php?username=' + encodeURIComponent(userOf(creds)) +
      '&password=' + encodeURIComponent(passOf(creds));
  }

  function streamUrl(creds, streamId, ext) {
    var base = baseUrl(creds);
    var id = idText(streamId);
    if (!base || !id) {
      return '';
    }
    return base + '/live/' + encodeURIComponent(userOf(creds)) + '/' +
      encodeURIComponent(passOf(creds)) + '/' + encodeURIComponent(id) + '.' +
      extension(ext, DEFAULT_LIVE_EXT);
  }

  function formatArchiveStart(startMs, offsetMinutes) {
    var shifted = new Date(startMs + offsetMinutes * 60000);
    return shifted.getUTCFullYear() + '-' + pad2(shifted.getUTCMonth() + 1) + '-' +
      pad2(shifted.getUTCDate()) + ':' + pad2(shifted.getUTCHours()) + '-' +
      pad2(shifted.getUTCMinutes());
  }

  function epochMs(value) {
    var time = null;
    if (typeof value === 'number') {
      time = value;
    } else if (value && typeof value.getTime === 'function') {
      time = value.getTime();
    }
    /* Date представляет ±8.64e15 ms; всё за границей — NaN-время в URL. */
    if (time === null || !isFinite(time) || Math.abs(time) > MAX_EPOCH_MS) {
      return null;
    }
    return time;
  }

  function archiveUrl(creds, streamId, startMs, durationSec, ext, offsetMinutes) {
    var base = baseUrl(creds);
    var id = idText(streamId);
    var start = epochMs(startMs);
    if (!base || !id || start === null) {
      return '';
    }
    var duration = Number(durationSec);
    var minutes = 1;
    if (isFinite(duration) && duration > 0) {
      minutes = Math.ceil(duration / 60);
    }
    if (minutes < 1) {
      minutes = 1;
    }
    var offset = Number(offsetMinutes);
    if (!isFinite(offset)) {
      offset = 0;
    }
    return base + '/timeshift/' + encodeURIComponent(userOf(creds)) + '/' +
      encodeURIComponent(passOf(creds)) + '/' + minutes + '/' +
      formatArchiveStart(start, offset) + '/' + encodeURIComponent(id) + '.' +
      extension(ext, DEFAULT_ARCHIVE_EXT);
  }

  /* -------------------------------------------------------------------------
   * Парсеры ответов player_api.php.
   * ---------------------------------------------------------------------- */

  function listFrom(value, key) {
    var data = value;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch (error) {
        return null;
      }
    }
    if (isArray(data)) {
      return data;
    }
    if (data && typeof data === 'object' && isArray(data[key])) {
      return data[key];
    }
    return null;
  }

  function parseCategories(json) {
    var list = listFrom(json, 'categories');
    var out = [];
    var index;
    var item;
    var id;
    if (!list) {
      return out;
    }
    for (index = 0; index < list.length; index++) {
      item = list[index];
      if (!item || typeof item !== 'object') {
        continue;
      }
      id = trimText(item.category_id);
      if (!id) {
        continue;
      }
      out.push({
        id: id,
        name: trimText(item.category_name),
        parentId: trimText(item.parent_id)
      });
    }
    return out;
  }

  function parseStreams(json) {
    var list = listFrom(json, 'streams');
    var out = [];
    var index;
    var item;
    var streamId;
    var archiveFlag;
    var days;
    if (!list) {
      return out;
    }
    for (index = 0; index < list.length; index++) {
      item = list[index];
      if (!item || typeof item !== 'object') {
        continue;
      }
      streamId = trimText(item.stream_id);
      if (!streamId) {
        continue;
      }
      archiveFlag = item.tv_archive;
      days = toInt(item.tv_archive_duration, 0);
      if (days < 0) days = 0;
      out.push({
        streamId: streamId,
        name: trimText(item.name),
        logo: trimText(item.stream_icon),
        categoryId: trimText(item.category_id),
        archive: archiveFlag === true || archiveFlag === 1 || archiveFlag === '1',
        archiveDays: days,
        epgChannelId: trimText(item.epg_channel_id)
      });
    }
    return out;
  }

  function wallClockMs(value) {
    var match = WALL_PATTERN.exec(trimText(value));
    if (!match) {
      return null;
    }
    var year = parseInt(match[1], 10);
    var month = parseInt(match[2], 10);
    var day = parseInt(match[3], 10);
    var hour = parseInt(match[4], 10);
    var minute = parseInt(match[5], 10);
    var second = match[6] ? parseInt(match[6], 10) : 0;
    if (month < 1 || month > 12 || day < 1 || day > 31 ||
        hour > 23 || minute > 59 || second > 59) {
      return null;
    }
    var time = Date.UTC(year, month - 1, day, hour, minute, second);
    var check = new Date(time);
    if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 ||
        check.getUTCDate() !== day) {
      return null;
    }
    return time;
  }

  function knownOffset(value) {
    if (typeof value !== 'number' && typeof value !== 'string') {
      return null;
    }
    if (typeof value === 'string' && !trimText(value)) {
      return null;
    }
    var number = Number(value);
    if (!isFinite(number) || number < -14 * 60 || number > 14 * 60) {
      return null;
    }
    return number;
  }

  function listingTime(item, stampKey, textKey, offsetMinutes) {
    var stamp = item[stampKey];
    if (stamp !== null && stamp !== undefined && stamp !== '') {
      var number = Number(stamp);
      if (isFinite(number) && number > 0) {
        return number < 1e12 ? number * 1000 : number;
      }
    }
    var wall = wallClockMs(item[textKey]);
    if (wall === null || offsetMinutes === null) {
      return null;
    }
    /* Строка панели — её местное время; в UTC переводим сдвигом пояса. */
    return wall - offsetMinutes * 60000;
  }

  /* server_info из player_api.php: панель живёт в своём поясе, и timeshift
     ждёт локальное время сервера. Сдвиг считаем по time_now (как UTC) минус
     timestamp_now (документированное поле; timestamp — фолбэк старых панелей),
     без Intl и без угадывания по названию зоны. */
  function parseServerInfo(json) {
    var value = json;
    if (typeof value === 'string') {
      try {
        value = JSON.parse(value);
      } catch (parseError) {
        return null;
      }
    }
    if (!value || typeof value !== 'object') {
      return null;
    }
    var info = (value.server_info && typeof value.server_info === 'object') ?
      value.server_info : value;
    var timezone = trimText(info.timezone);
    var local = wallClockMs(info.time_now);
    var stamp = Number(info.timestamp_now);
    if (!(isFinite(stamp) && stamp > 0)) {
      stamp = Number(info.timestamp);
    }
    var offset = null;
    if (local !== null && isFinite(stamp) && stamp > 0) {
      var utc = stamp < 1e12 ? stamp * 1000 : stamp;
      var minutes = Math.round((local - utc) / 60000);
      if (minutes >= -14 * 60 && minutes <= 14 * 60) {
        offset = minutes;
      }
    }
    return { offsetMinutes: offset, timezone: timezone, now: local };
  }

  function parseShortEpg(json, offsetMinutes) {
    var list = listFrom(json, 'epg_listings');
    var offset = knownOffset(offsetMinutes);
    var out = [];
    var index;
    var item;
    if (!list) {
      return out;
    }
    for (index = 0; index < list.length; index++) {
      item = list[index];
      if (!item || typeof item !== 'object') {
        continue;
      }
      out.push({
        id: trimText(item.id),
        title: decodeBase64(item.title),
        start: listingTime(item, 'start_timestamp', 'start', offset),
        stop: listingTime(item, 'stop_timestamp', 'end', offset),
        description: decodeBase64(item.description)
      });
    }
    return out;
  }

  /* -------------------------------------------------------------------------
   * Учётная запись и форматы из голого player_api.php.
   * ---------------------------------------------------------------------- */

  function accountUser(json) {
    var data = json;
    if (typeof data === 'string') {
      try {
        data = JSON.parse(data);
      } catch (parseError) {
        return null;
      }
    }
    if (!data || typeof data !== 'object') {
      return null;
    }
    return (data.user_info && typeof data.user_info === 'object') ? data.user_info : null;
  }

  /* Неверные учётные данные Xtream отдаёт HTTP 200 с user_info.auth = 0;
     без этой проверки пустой список каналов выглядел бы как рабочий аккаунт. */
  function accountFailure(json) {
    var user = accountUser(json);
    if (!user) {
      return '';
    }
    var auth = user.auth;
    if (auth === 0 || auth === '0' || auth === false) {
      return 'auth failed';
    }
    var status = trimText(user.status).toLowerCase();
    if (status === 'disabled' || status === 'banned' || status === 'expired') {
      return 'auth failed';
    }
    return '';
  }

  function allowedFormats(json) {
    var user = accountUser(json);
    if (!user || !isArray(user.allowed_output_formats)) {
      return null;
    }
    var out = [];
    var index;
    var format;
    for (index = 0; index < user.allowed_output_formats.length; index++) {
      format = extension(user.allowed_output_formats[index], '');
      if (format && out.indexOf(format) < 0) {
        out.push(format);
      }
    }
    return out.length ? out : null;
  }

  /* Панель разрешает несколько форматов вывода. Для live предпочитаем
     нативный HLS, затем ts; всё остальное разрешённое — резерв в alt. */
  function chooseFormats(formats) {
    var live = '';
    var alts = [];
    var index;
    if (!formats || !formats.length) {
      return { live: DEFAULT_LIVE_EXT, alts: alts };
    }
    for (index = 0; index < formats.length; index++) {
      if (formats[index] === 'm3u8') {
        live = 'm3u8';
        break;
      }
    }
    if (!live) {
      for (index = 0; index < formats.length; index++) {
        if (formats[index] === 'ts') {
          live = 'ts';
          break;
        }
      }
    }
    if (!live) {
      live = formats[0];
    }
    for (index = 0; index < formats.length; index++) {
      if (formats[index] !== live) {
        alts.push(formats[index]);
      }
    }
    return { live: live, alts: alts };
  }

  /* -------------------------------------------------------------------------
   * Модель канала js/channels.js.
   * ---------------------------------------------------------------------- */

  function toChannels(streams, categories, creds, ext, altExts) {
    var list = isArray(streams) ? streams : [];
    var catList = isArray(categories) ? categories : [];
    var altFormats = isArray(altExts) ? altExts : [];
    /* Object.create(null): id категории/потока — произвольная строка панели,
       и '__proto__' не должен ломать карту имён и дедупликацию. */
    var names = Object.create(null);
    var index;
    var cat;
    var catId;
    for (index = 0; index < catList.length; index++) {
      cat = catList[index];
      if (!cat || typeof cat !== 'object') {
        continue;
      }
      catId = trimText(cat.id);
      if (!catId) {
        continue;
      }
      names[catId] = trimText(cat.name);
    }
    var out = [];
    var seen = Object.create(null);
    for (index = 0; index < list.length; index++) {
      var stream = list[index];
      if (!stream || typeof stream !== 'object') {
        continue;
      }
      var id = trimText(stream.streamId);
      if (!id) {
        continue;
      }
      if (hasOwn(seen, id)) continue;
      seen[id] = true;
      var categoryId = trimText(stream.categoryId);
      var days = toInt(stream.archiveDays, 0);
      days = days < 0 ? 0 : days;
      var url = creds ? streamUrl(creds, id, ext) : '';
      var streamsMap = {};
      if (url) {
        streamsMap[UNKNOWN_QUALITY] = url;
      }
      var alt = [];
      var altIndex;
      var altUrl;
      if (url) {
        for (altIndex = 0; altIndex < altFormats.length; altIndex++) {
          altUrl = streamUrl(creds, id, altFormats[altIndex]);
          if (altUrl && altUrl !== url && alt.indexOf(altUrl) < 0) {
            alt.push(altUrl);
          }
        }
      }
      out.push({
        id: 'xt-' + id,
        name: trimText(stream.name),
        group: hasOwn(names, categoryId) ? names[categoryId] : '',
        logo: trimText(stream.logo),
        background: '#141414',
        streams: streamsMap,
        alt: alt,
        mp4: '',
        xtream: {
          streamId: id,
          archive: !!stream.archive,
          archiveDays: days,
          epgChannelId: trimText(stream.epgChannelId)
        }
      });
    }
    return out;
  }

  /* -------------------------------------------------------------------------
   * Сетевой клиент.
   * ---------------------------------------------------------------------- */

  function xhrRequest(url, done) {
    var finished = false;
    function finish(error, body) {
      if (finished) {
        return;
      }
      finished = true;
      if (typeof done === 'function') {
        done(error, body);
      }
    }
    var xhr;
    if (!root || typeof root.XMLHttpRequest !== 'function') {
      finish('request failed', '');
      return;
    }
    try {
      xhr = new root.XMLHttpRequest();
    } catch (createError) {
      finish('request failed', '');
      return;
    }
    try {
      xhr.open('GET', url, true);
      xhr.timeout = REQUEST_TIMEOUT_MS;
      /* Завершение — только событиями. onreadystatechange при таймауте
         приходит с readyState 4 и status 0 раньше ontimeout, и ошибка
         врала бы 'network' (WHATWG XHR request-error steps). */
      xhr.onload = function () {
        var status = 0;
        var body = '';
        try {
          status = xhr.status;
          body = xhr.responseText || '';
        } catch (loadError) {
          status = 0;
          body = '';
        }
        if (status >= 200 && status < 300) {
          finish(null, body);
        } else if (status === 0) {
          finish('network', '');
        } else {
          finish('HTTP ' + status, body);
        }
      };
      xhr.onerror = function () {
        finish('network', '');
      };
      xhr.ontimeout = function () {
        finish('timeout', '');
      };
      xhr.onabort = function () {
        finish('network', '');
      };
      xhr.send(null);
    } catch (sendError) {
      finish('request failed', '');
    }
  }

  function create(options) {
    var config = (options && typeof options === 'object') ? options : {};
    var request = (typeof config.request === 'function') ? config.request : xhrRequest;
    var clock = (typeof config.now === 'function') ? config.now : function () {
      return new Date().getTime();
    };

    function stamp() {
      var value = 0;
      try {
        value = Number(clock());
      } catch (clockError) {
        value = 0;
      }
      if (!isFinite(value)) {
        value = 0;
      }
      return value;
    }

    function fetchJson(url, done) {
      var finished = false;
      function finish(error, value) {
        if (finished) {
          return;
        }
        finished = true;
        done(error, value);
      }
      try {
        request(url, function (error, body) {
          if (finished) {
            return;
          }
          if (error) { finish(toText(error) || 'request failed', null); return; }
          var value;
          try {
            value = JSON.parse(toText(body));
          } catch (parseError) {
            finish('invalid json', null);
            return;
          }
          finish(null, value);
        });
      } catch (sendError) {
        finish('request failed', null);
      }
    }

    function loadLive(creds, done) {
      var emitted = false;
      function emit(result) {
        if (emitted) {
          return;
        }
        emitted = true;
        if (typeof done === 'function') {
          done(result);
        }
      }
      if (!baseUrl(creds)) {
        emit({ ok: false, channels: [], categories: [], error: 'bad url' });
        return;
      }
      var categories = [];
      var streams = [];
      var serverInfo = null;
      var failure = '';
      var authFailure = '';
      var liveFormat = DEFAULT_LIVE_EXT;
      var altFormats = [];
      var pending = 3;
      function step() {
        if (pending > 0) {
          return;
        }
        /* Отказ авторизации важнее любой сетевой ошибки соседних запросов. */
        var errorText = authFailure || failure;
        var channels = errorText ? [] : toChannels(streams, categories, creds, liveFormat, altFormats);
        emit({
          ok: !errorText,
          channels: channels,
          categories: categories,
          serverInfo: serverInfo,
          error: errorText
        });
      }
      fetchJson(apiUrl(creds, 'get_live_categories', { _: stamp() }), function (error, value) {
        if (!error) {
          categories = parseCategories(value);
        }
        pending = pending - 1;
        step();
      });
      fetchJson(apiUrl(creds, 'get_live_streams', { _: stamp() }), function (error, value) {
        if (error) {
          failure = toText(error) || 'request failed';
        } else {
          var list = listFrom(value, 'streams');
          if (list) {
            streams = parseStreams(list);
          } else {
            failure = 'unexpected response';
          }
        }
        pending = pending - 1;
        step();
      });
      /* Голый player_api.php отдаёт user_info и server_info — без него архив
         Xtream строится по UTC и на панели UTC+3 просит не тот час, а
         auth:0 выглядит как пустой плейлист. Сбой запроса не фатален. */
      fetchJson(apiUrl(creds, '', { _: stamp() }), function (error, value) {
        if (!error) {
          serverInfo = parseServerInfo(value);
          authFailure = accountFailure(value);
          var format = chooseFormats(allowedFormats(value));
          liveFormat = format.live;
          altFormats = format.alts;
        }
        pending = pending - 1;
        step();
      });
    }

    function loadShortEpg(creds, streamId, done) {
      var emitted = false;
      function emit(result) {
        if (emitted) {
          return;
        }
        emitted = true;
        if (typeof done === 'function') {
          done(result);
        }
      }
      if (!baseUrl(creds)) {
        emit({ ok: false, programmes: [], error: 'bad url' });
        return;
      }
      var id = idText(streamId);
      if (!id) {
        emit({ ok: false, programmes: [], error: 'bad stream id' });
        return;
      }
      var url = apiUrl(creds, 'get_short_epg', { stream_id: id, _: stamp() });
      fetchJson(url, function (error, value) {
        if (error) {
          emit({ ok: false, programmes: [], error: toText(error) || 'request failed' });
          return;
        }
        var list = listFrom(value, 'epg_listings');
        if (!list) {
          emit({ ok: false, programmes: [], error: 'unexpected response' });
          return;
        }
        /* Сдвиг пояса панели js/app.js кладёт в creds из loadLive. */
        emit({ ok: true, programmes: parseShortEpg(list, creds.offsetMinutes), error: '' });
      });
    }

    return {
      loadLive: loadLive,
      loadShortEpg: loadShortEpg
    };
  }

  root.OrbitXtream = {
    parseCredentials: parseCredentials,
    apiUrl: apiUrl,
    epgUrl: epgUrl,
    streamUrl: streamUrl,
    archiveUrl: archiveUrl,
    parseCategories: parseCategories,
    parseStreams: parseStreams,
    parseShortEpg: parseShortEpg,
    parseServerInfo: parseServerInfo,
    decodeBase64: decodeBase64,
    toChannels: toChannels,
    create: create
  };
}(typeof window !== 'undefined' ? window : this));
