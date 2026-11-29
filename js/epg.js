/*
 * js/epg.js — Orbit IPTV: XMLTV, EPG-источник из M3U и «сейчас/далее».
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * API (window.OrbitEpg):
 *
 *   parseUrlTvg(m3uText)
 *       -> { url: 'https://...', urls: ['https://...'] }
 *       Ищет в шапке M3U (#EXTM3U) атрибуты url-tvg и x-tvg-url;
 *       значение может содержать несколько адресов через запятую.
 *
 *   parseXmltv(xmlText, options)
 *       -> { channels: [ { id, names: [...] } ],
 *            programmes: [ { channel, start, stop, title, desc, category, icon } ] }
 *       start/stop — миллисекунды epoch. options:
 *         from, to    — границы окна (epoch ms или Date): остаются только
 *                       программы, пересекающиеся с [from, to);
 *         channelIds  — массив id: остаются только эти каналы;
 *         limit       — максимум программ (беречь память на ТВ);
 *         lang        — предпочитаемый язык <title>/<desc> (например 'ru').
 *       Ничего не бросает: на мусоре возвращает пустые массивы.
 *       Программа без stop (прямой эфир) получает stop = start.
 *
 *   parseXmltvDate('20261129120000 +0300') -> epoch ms | null
 *       Формат XMLTV: YYYYMMDDhhmmss, необязательные пробелы и ±HHMM.
 *       Без зоны время считается UTC.
 *
 *   matchChannelId(channel, epgChannels) -> 'ntv' | ''
 *       Сначала точное совпадение tvgId с id, потом без регистра, затем
 *       по display-name (нижний регистр, без пунктуации).
 *
 *   nowNext(programmes, now) -> { now: programme|null, next: programme|null }
 *       «Сейчас» — start <= now < stop; при пересечении побеждает более
 *       позднее начало. «Далее» — ближайшее start > now.
 *
 *   programmesFor(programmes, channelId) -> копия списка канала по времени.
 *
 *   decodeEntities(text) — &amp; &lt; &gt; &quot; &apos; и числовые ссылки
 *       (&#1053; и &#x41F;), включая суррогатные пары.
 *
 * Проверки: node tests/epg.test.js ./js/epg.js
 * Саботаж:  node tests/epg.test.js ./js/epg.js --self-test
 */
(function (root) {
  'use strict';

  var URL_PATTERN = /^https?:\/\//i;
  var ATTRIBUTE_PATTERN = /([A-Za-z_][A-Za-z0-9_.\-:]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  var SPACE_PATTERN = /[\s\u00A0]+/g;
  var ENTITY_PATTERN = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/gi;
  var CDATA_OPEN = '<![CDATA[';
  var CDATA_CLOSE = ']]>';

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

  function isSpaceCode(code) {
    return code === 32 || code === 9 || code === 10 || code === 13 || code === 160;
  }

  function collapse(text) {
    return trimText(toText(text).replace(SPACE_PATTERN, ' '));
  }

  // String.fromCodePoint is ES6; webOS 3.0 (Chromium 38) does not have it.
  function fromCodePoint(code) {
    if (code < 0 || code > 0x10FFFF) {
      return '';
    }
    if (code <= 0xFFFF) {
      return String.fromCharCode(code);
    }
    var adjusted = code - 0x10000;
    return String.fromCharCode(0xD800 + (adjusted >> 10), 0xDC00 + (adjusted & 0x3FF));
  }

  function decodeEntities(value) {
    var text = toText(value);
    if (text.indexOf('&') < 0) {
      return text;
    }
    return text.replace(ENTITY_PATTERN, function (whole, entity) {
      if (entity.charAt(0) === '#') {
        var hex = entity.charAt(1) === 'x' || entity.charAt(1) === 'X';
        var code = parseInt(entity.slice(hex ? 2 : 1), hex ? 16 : 10);
        if (isNaN(code) || code <= 0) {
          return whole;
        }
        return fromCodePoint(code) || whole;
      }
      switch (entity.toLowerCase()) {
        case 'amp':
          return '&';
        case 'lt':
          return '<';
        case 'gt':
          return '>';
        case 'quot':
          return '"';
        case 'apos':
          return "'";
        default:
          return whole;
      }
    });
  }

  function parseAttributes(tagText) {
    var attributes = {};
    var text = toText(tagText);
    var match;
    ATTRIBUTE_PATTERN.lastIndex = 0;
    while ((match = ATTRIBUTE_PATTERN.exec(text)) !== null) {
      var key = match[1].toLowerCase();
      var value = '';
      if (match[2] !== undefined) {
        value = match[2];
      } else if (match[3] !== undefined) {
        value = match[3];
      } else {
        value = match[4];
      }
      attributes[key] = decodeEntities(value);
    }
    return attributes;
  }

  function readDigits(text, start, length) {
    var result = 0;
    var index;
    var digit;
    for (index = 0; index < length; index++) {
      digit = text.charCodeAt(start + index) - 48;
      if (digit < 0 || digit > 9) {
        return -1;
      }
      result = result * 10 + digit;
    }
    return result;
  }

  function daysInMonth(year, month) {
    if (month === 2) {
      var leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
      return leap ? 29 : 28;
    }
    if (month === 4 || month === 6 || month === 9 || month === 11) {
      return 30;
    }
    return 31;
  }

  function parseXmltvDate(value) {
    var text = trimText(value);
    if (text.length < 14) {
      return null;
    }
    var year = readDigits(text, 0, 4);
    var month = readDigits(text, 4, 2);
    var day = readDigits(text, 6, 2);
    var hour = readDigits(text, 8, 2);
    var minute = readDigits(text, 10, 2);
    var second = readDigits(text, 12, 2);
    if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) ||
        hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return null;
    }
    var cursor = 14;
    while (cursor < text.length && isSpaceCode(text.charCodeAt(cursor))) {
      cursor++;
    }
    var offsetMinutes = 0;
    if (cursor < text.length) {
      var sign = text.charCodeAt(cursor);
      if ((sign !== 43 && sign !== 45) || cursor + 5 !== text.length) {
        return null;
      }
      var offsetHours = readDigits(text, cursor + 1, 2);
      var offsetMins = readDigits(text, cursor + 3, 2);
      if (offsetHours < 0 || offsetHours > 23 || offsetMins < 0 || offsetMins > 59) {
        return null;
      }
      offsetMinutes = (offsetHours * 60 + offsetMins) * (sign === 45 ? -1 : 1);
    }
    return Date.UTC(year, month - 1, day, hour, minute, second) - offsetMinutes * 60000;
  }

  // Возвращает индекс открывающего тега <name ...>, но не <namex и не </name>.
  function findOpeningTag(body, name, fromIndex) {
    var needle = '<' + name;
    var index = fromIndex < 0 ? 0 : fromIndex;
    while (true) {
      index = body.indexOf(needle, index);
      if (index < 0) {
        return -1;
      }
      var next = body.charAt(index + needle.length);
      if (next === '>' || next === '/' || isSpaceCode(body.charCodeAt(index + needle.length))) {
        return index;
      }
      index = index + needle.length;
    }
  }

  function elementContentText(content) {
    var text = toText(content);
    var start = 0;
    while (start < text.length && isSpaceCode(text.charCodeAt(start))) {
      start++;
    }
    if (text.slice(start, start + 9) === CDATA_OPEN) {
      var end = text.indexOf(CDATA_CLOSE, start + 9);
      var inner = end < 0 ? text.slice(start + 9) : text.slice(start + 9, end);
      return collapse(inner);
    }
    return collapse(decodeEntities(text));
  }

  function readElementText(body, name, lang) {
    var cursor = 0;
    var first = '';
    var hasFirst = false;
    var preferred = '';
    var hasPreferred = false;
    while (true) {
      var open = findOpeningTag(body, name, cursor);
      if (open < 0) {
        break;
      }
      var openEnd = body.indexOf('>', open);
      if (openEnd < 0) {
        break;
      }
      var close = body.indexOf('</' + name + '>', openEnd + 1);
      if (close < 0) {
        break;
      }
      var attributes = parseAttributes(body.slice(open, openEnd + 1));
      var text = elementContentText(body.slice(openEnd + 1, close));
      if (!hasFirst) {
        first = text;
        hasFirst = true;
      }
      if (lang && trimText(attributes.lang).toLowerCase() === lang) {
        preferred = text;
        hasPreferred = true;
        break;
      }
      cursor = close + 1;
    }
    if (lang && hasPreferred) { return preferred; }
    return hasFirst ? first : '';
  }

  function findIconSrc(body) {
    var open = findOpeningTag(body, 'icon', 0);
    if (open < 0) {
      return '';
    }
    var openEnd = body.indexOf('>', open);
    if (openEnd < 0) {
      return '';
    }
    var attributes = parseAttributes(body.slice(open, openEnd + 1));
    return trimText(attributes.src);
  }

  function parseChannels(text) {
    var channels = [];
    var cursor = 0;
    while (true) {
      var open = findOpeningTag(text, 'channel', cursor);
      if (open < 0) {
        break;
      }
      var openEnd = text.indexOf('>', open);
      if (openEnd < 0) {
        break;
      }
      var tag = text.slice(open, openEnd + 1);
      var selfClosing = /\/\s*>$/.test(tag);
      var close = openEnd + 1;
      if (!selfClosing) {
        close = text.indexOf('</channel>', openEnd + 1);
        if (close < 0) {
          break;
        }
      }
      var attributes = parseAttributes(tag);
      var id = trimText(attributes.id);
      if (id) {
        var body = selfClosing ? '' : text.slice(openEnd + 1, close);
        var names = [];
        var nameCursor = 0;
        while (true) {
          var nameOpen = findOpeningTag(body, 'display-name', nameCursor);
          if (nameOpen < 0) {
            break;
          }
          var nameOpenEnd = body.indexOf('>', nameOpen);
          if (nameOpenEnd < 0) {
            break;
          }
          var nameClose = body.indexOf('</display-name>', nameOpenEnd + 1);
          if (nameClose < 0) {
            break;
          }
          var label = elementContentText(body.slice(nameOpenEnd + 1, nameClose));
          if (label) {
            names.push(label);
          }
          nameCursor = nameClose + 1;
        }
        channels.push({ id: id, names: names });
      }
      cursor = close + 1;
    }
    return channels;
  }

  function toEpoch(value) {
    if (typeof value === 'number' && isFinite(value)) {
      return value;
    }
    if (value && typeof value.getTime === 'function') {
      var time = value.getTime();
      return isFinite(time) ? time : null;
    }
    return null;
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

  function parseProgrammes(text, settings) {
    var programmes = [];
    var from = toEpoch(settings.from);
    var to = toEpoch(settings.to);
    var channelIds = settings.channelIds;
    var limit = settings.limit;
    var lang = settings.lang;
    var cursor = 0;
    while (true) {
      var open = findOpeningTag(text, 'programme', cursor);
      if (open < 0) {
        break;
      }
      var openEnd = text.indexOf('>', open);
      if (openEnd < 0) {
        break;
      }
      var tag = text.slice(open, openEnd + 1);
      if (/\/\s*>$/.test(tag)) {
        cursor = openEnd + 1;
        continue;
      }
      var close = text.indexOf('</programme>', openEnd + 1);
      if (close < 0) {
        break;
      }
      var attributes = parseAttributes(tag);
      cursor = close + 1;
      var channel = trimText(attributes.channel);
      var start = parseXmltvDate(attributes.start);
      if (!channel || start === null) {
        continue;
      }
      var stop = attributes.stop !== undefined ? parseXmltvDate(attributes.stop) : null;
      if (stop === null || stop < start) {
        stop = start;
      }
      if (channelIds && !hasOwn(channelIds, channel)) {
        continue;
      }
      if (!overlapsWindow(start, stop, from, to)) {
        continue;
      }
      var body = text.slice(openEnd + 1, close);
      programmes.push({
        channel: channel,
        start: start,
        stop: stop,
        title: readElementText(body, 'title', lang),
        desc: readElementText(body, 'desc', lang),
        category: readElementText(body, 'category', lang),
        icon: findIconSrc(body)
      });
      if (limit && programmes.length >= limit) {
        break;
      }
    }
    return programmes;
  }

  function parseXmltv(xmlText, options) {
    var result = { channels: [], programmes: [] };
    try {
      if (typeof xmlText !== 'string' || !xmlText) {
        return result;
      }
      var opts = (options && typeof options === 'object') ? options : {};
      var channelIds = opts.channelIds;
      var idMap = null;
      var index;
      if (channelIds && typeof channelIds.length === 'number' && channelIds.length > 0) {
        idMap = {};
        for (index = 0; index < channelIds.length; index++) {
          idMap[toText(channelIds[index])] = true;
        }
      }
      var settings = {
        from: opts.from,
        to: opts.to,
        channelIds: idMap,
        limit: (typeof opts.limit === 'number' && opts.limit > 0) ? Math.floor(opts.limit) : 0,
        lang: trimText(opts.lang).toLowerCase()
      };
      result.channels = parseChannels(xmlText);
      result.programmes = parseProgrammes(xmlText, settings);
    } catch (error) {
      return result;
    }
    return result;
  }

  function parseUrlTvg(m3uText) {
    var result = { url: '', urls: [] };
    var text = toText(m3uText);
    if (!text) {
      return result;
    }
    var lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/);
    var seen = {};
    var index;
    var partIndex;
    var line;
    var attributes;
    var value;
    var parts;
    var url;
    for (index = 0; index < lines.length; index++) {
      line = trimText(lines[index]);
      if (!line) {
        continue;
      }
      if (line.charAt(0) !== '#') {
        break;
      }
      if (line.slice(0, 7).toUpperCase() !== '#EXTM3U') {
        continue;
      }
      attributes = parseAttributes(line.slice(7));
      value = attributes['url-tvg'];
      if (value === undefined) { value = attributes['x-tvg-url']; }
      if (!value) {
        continue;
      }
      parts = value.split(',');
      for (partIndex = 0; partIndex < parts.length; partIndex++) {
        url = trimText(parts[partIndex]);
        if (url && URL_PATTERN.test(url) && !hasOwn(seen, url)) {
          seen[url] = true;
          result.urls.push(url);
        }
      }
    }
    result.url = result.urls.length ? result.urls[0] : '';
    return result;
  }

  function normalizeKey(value) {
    return trimText(value).toLowerCase().replace(/[^a-z0-9\u0400-\u04FF]+/g, '');
  }

  function matchChannelId(channel, epgChannels) {
    var list = epgChannels || [];
    var source = (channel && typeof channel === 'object') ? channel : {};
    var tvgId = trimText(source.tvgId);
    var index;
    var inner;
    if (tvgId) {
      for (index = 0; index < list.length; index++) {
        if (list[index] && trimText(list[index].id) === tvgId) {
          return list[index].id;
        }
      }
      var lower = tvgId.toLowerCase();
      for (index = 0; index < list.length; index++) {
        if (list[index] && trimText(list[index].id).toLowerCase() === lower) {
          return list[index].id;
        }
      }
    }
    var name = normalizeKey(source.name);
    if (!name) {
      return '';
    }
    for (index = 0; index < list.length; index++) {
      var names = (list[index] && list[index].names) ? list[index].names : [];
      for (inner = 0; inner < names.length; inner++) {
        if (normalizeKey(names[inner]) === name) {
          return list[index].id;
        }
      }
    }
    return '';
  }

  function nowNext(programmes, now) {
    var result = { now: null, next: null };
    var list = (programmes && typeof programmes.length === 'number') ? programmes : [];
    var when = (typeof now === 'number' && isFinite(now)) ? now : new Date().getTime();
    var bestNow = null;
    var bestNowStart = 0;
    var bestNext = null;
    var bestNextStart = 0;
    var index;
    var item;
    var start;
    var stop;
    for (index = 0; index < list.length; index++) {
      item = list[index];
      if (!item) {
        continue;
      }
      start = Number(item.start);
      stop = Number(item.stop);
      if (!isFinite(start)) {
        continue;
      }
      if (isFinite(stop) && stop > start && start <= when && when < stop) {
        if (!bestNow || start > bestNowStart) {
          bestNow = item;
          bestNowStart = start;
        }
      }
      if (start > when && (!bestNext || start < bestNextStart)) {
        bestNext = item;
        bestNextStart = start;
      }
    }
    result.now = bestNow;
    result.next = bestNext;
    return result;
  }

  function programmesFor(programmes, channelId) {
    var out = [];
    var wanted = trimText(channelId);
    var list = programmes || [];
    var index;
    for (index = 0; index < list.length; index++) {
      if (list[index] && trimText(list[index].channel) === wanted) {
        out.push(list[index]);
      }
    }
    out.sort(function (a, b) {
      return a.start - b.start;
    });
    return out;
  }

  root.OrbitEpg = {
    parseUrlTvg: parseUrlTvg,
    parseXmltv: parseXmltv,
    parseXmltvDate: parseXmltvDate,
    matchChannelId: matchChannelId,
    nowNext: nowNext,
    programmesFor: programmesFor,
    decodeEntities: decodeEntities
  };
}(typeof window !== 'undefined' ? window : this));
