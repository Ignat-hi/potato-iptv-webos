/*
 * Copyright 2026 lennylxx
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * ---------------------------------------------------------------------------
 * Portions of this file are an ES5 translation, modified for this project, of
 * helper functions from lennylxx/webos-iptv-player/src/parsers/xmltv-parser.ts
 * (Apache-2.0): isSpace, decodeEntities, readDigits, daysInMonth,
 * parseTimestamp.
 *
 * Portions are also an ES5 translation, modified for this project, of:
 *   - ohmybahgosh/TiviBro/app/js/epg.js (MIT, Copyright (c) 2026 OhMyBahGosh):
 *     progFlag (rich programme flags, lines 77-103), ts()/unesc() (459-472)
 *     and withSub() (474-489);
 *   - lennylxx/webos-iptv-player/src/utils/epg-offset.ts and
 *     src/services/epg-service.ts (Apache-2.0, Copyright 2026 lennylxx):
 *     the offset label and the per-source time offset applied to start/stop.
 * The rest of the file is original Potato IPTV code.
 * Full license texts: licenses/Apache-2.0.txt; the MIT notice and the exact
 * upstream SHAs: docs/research/port-notices/epg.md. See THIRD_PARTY_NOTICES.md.
 */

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
 *         channelIds  — массив id: остаются только эти каналы (пустой — все);
 *         limit       — максимум программ; 0/не задан — без глобального лимита;
 *         perChannel  — максимум программ на канал; 0/не задан — без лимита;
 *         anchor      — опорное время (epoch ms или Date) для perChannel:
 *                       программы, закончившиеся не позже anchor (look-back
 *                       окна), лимит не расходуют, а передача в эфире в момент
 *                       anchor остаётся всегда. Без anchor лимит считается по
 *                       всему окну, как раньше;
 *         lang        — предпочитаемый язык <title>/<desc> (например 'ru');
 *                       сравниваются основные подтеги: 'ru' == 'ru-RU';
 *         offsetMinutes — сдвиг времени источника в минутах (плюс — позже,
 *                       минус — раньше). Прибавляется к start/stop после
 *                       parseXmltvDate() и до фильтра по окну и perChannel,
 *                       чтобы «сейчас/далее» жили в реальном времени;
 *         sourceUrl   — адрес источника; если offsetMinutes не задан, сдвиг
 *                       берётся из options.offsets[sourceUrl] или из карты
 *                       setSourceOffset();
 *         offsets     — карта { 'адрес источника': минуты }.
 *       Программа получает rich-поля subTitle, episode, isNew, isLive,
 *       isPremiere, isRepeat (порт TiviBro progFlag/withSub).
 *       Ничего не бросает: на мусоре возвращает пустые массивы.
 *       Программа без stop (прямой эфир) получает stop = start.
 *
 *   parseXmltvDate('20261129120000 +0300') -> epoch ms | null
 *       Формат XMLTV: YYYYMMDDhhmmss, необязательные пробелы и ±HHMM;
 *       допускаются усечённые даты YYYY, YYYYMM, YYYYMMDD, ... (недостающие
 *       поля — 1 для месяца/дня, 0 для времени). Без зоны время — UTC.
 *
 *   matchChannelId(channel, epgChannels) -> 'ntv' | ''
 *       Сначала точное совпадение tvgId с id, потом без регистра, затем
 *       по display-name и tvg-name (нижний регистр, без пунктуации).
 *
 *   nowNext(programmes, now) -> { now: programme|null, next: programme|null }
 *       «Сейчас» — start <= now < stop; при пересечении побеждает более
 *       позднее начало. «Далее» — ближайшее start > now.
 *
 *   programmesFor(programmes, channelId) -> копия списка канала по времени.
 *
 *   setSourceOffset(url, minutes) / sourceOffset(url) / clearSourceOffsets()
 *       Небольшая карта «источник -> сдвиг в минутах» в памяти. parseXmltv
 *       читает её, когда передан sourceUrl и нет явного offsetMinutes.
 *
 *   formatOffset(minutes) -> '+2 ч' | '-30 мин' | '0'
 *       Подпись сдвига для настроек.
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

  /* TiviBro withSub(): a game's sides in the sub-title ("A at B") are worth
     merging only when the title names a sport and the sub-title looks like a
     fixture, not a synopsis. */
  var GAME_TITLE_PATTERN = /football|basketball|hockey|baseball|soccer|\bncaa|\bnfl\b|\bnba\b|\bnhl\b|\bmlb\b|\bmls\b/i;
  var GAME_SUBTITLE_PATTERN = /\s(?:at|vs\.?|v\.?|versus)\s|@/i;
  var NS_PART_PATTERN = /^(\d+)/;
  var ONSHOWN_EPISODE_PATTERN = /S\s*(\d{1,4})\s*[.:-]?\s*E\s*(\d{1,5})/i;
  var PLAIN_EPISODE_PATTERN = /^(?:E|Ep\.?\s*)?(\d{1,5})$/i;
  var NEW_PATTERN = /<new\b/i;
  var LIVE_PATTERN = /<live\b/i;
  var PREMIERE_PATTERN = /<premiere\b/i;
  var PREVIOUSLY_SHOWN_PATTERN = /<previously-shown\b/i;

  /* Источник -> сдвиг в минутах; ключи с '#' — чтобы '__proto__' из адреса
     оставался обычным ключом, как в channelIds. */
  var sourceOffsets = {};

  /* 'ru-RU' и 'ru_RU' совпадают с предпочтительным основным подтегом 'ru'. */
  function primaryLang(value) {
    var text = trimText(value).toLowerCase();
    var cut = text.search(/[_-]/);
    return cut < 0 ? text : text.slice(0, cut);
  }

  function isSelfClosingTag(tagText) {
    return /\/\s*>$/.test(tagText);
  }

  /* Конец тега: '>' внутри кавычек атрибута (channel="a>b") не считается. */
  function findTagEnd(text, start) {
    var quote = 0;
    var cursor;
    var code;
    for (cursor = start; cursor < text.length; cursor++) {
      code = text.charCodeAt(cursor);
      if (quote) {
        if (code === quote) {
          quote = 0;
        }
      } else if (code === 34 || code === 39) {
        quote = code;
      } else if (code === 62) {
        return cursor;
      }
    }
    return -1;
  }

  /* XML-комментарии — не элементы: вырезаем их, не задевая CDATA. */
  function stripComments(text) {
    var out = '';
    var index = 0;
    while (index < text.length) {
      var comment = text.indexOf('<!--', index);
      if (comment < 0) {
        out += text.slice(index);
        break;
      }
      var cdata = text.indexOf(CDATA_OPEN, index);
      if (cdata >= 0 && cdata < comment) {
        var cdataEnd = text.indexOf(CDATA_CLOSE, cdata + CDATA_OPEN.length);
        if (cdataEnd < 0) {
          out += text.slice(index);
          break;
        }
        out += text.slice(index, cdataEnd + CDATA_CLOSE.length);
        index = cdataEnd + CDATA_CLOSE.length;
        continue;
      }
      out += text.slice(index, comment);
      var commentEnd = text.indexOf('-->', comment + 4);
      if (commentEnd < 0) {
        break;
      }
      index = commentEnd + 3;
    }
    return out;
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

  /* \u0421\u0434\u0432\u0438\u0433 \u2014 \u0446\u0435\u043B\u044B\u0435 \u043C\u0438\u043D\u0443\u0442\u044B: \u043D\u0430\u0441\u0442\u0440\u043E\u0439\u043A\u0438 \u0448\u0430\u0433\u0430\u044E\u0442 \u043F\u043E 30 \u043C\u0438\u043D\u0443\u0442, \u0430 \u0434\u0440\u043E\u0431\u043D\u044B\u0439 \u0441\u0434\u0432\u0438\u0433
     \u0441\u0434\u0435\u043B\u0430\u043B \u0431\u044B \u043A\u043B\u044E\u0447 \u043A\u0435\u0448\u0430 \u0438 \u043F\u043E\u0434\u043F\u0438\u0441\u044C \u043D\u0435\u0441\u0442\u0430\u0431\u0438\u043B\u044C\u043D\u044B\u043C\u0438. */
  function parseOffsetMinutes(value) {
    var number = value;
    if (typeof number === 'string') {
      number = trimText(number) === '' ? NaN : Number(number);
    }
    if (typeof number !== 'number' || !isFinite(number)) {
      return 0;
    }
    return Math.round(number);
  }

  function offsetKey(url) {
    return '#' + trimText(url);
  }

  function sourceOffset(url) {
    var key = offsetKey(url);
    if (key === '#') {
      return 0;
    }
    return hasOwn(sourceOffsets, key) ? sourceOffsets[key] : 0;
  }

  function setSourceOffset(url, minutes) {
    if (!trimText(url)) {
      return false;
    }
    sourceOffsets[offsetKey(url)] = parseOffsetMinutes(minutes);
    return true;
  }

  function clearSourceOffsets() {
    sourceOffsets = {};
  }

  /* \u042F\u0432\u043D\u044B\u0439 offsetMinutes \u0432\u0430\u0436\u043D\u0435\u0435 \u043A\u0430\u0440\u0442\u044B: 0 \u2014 \u0442\u043E\u0436\u0435 \u044F\u0432\u043D\u043E\u0435 \u00AB\u0431\u0435\u0437 \u0441\u0434\u0432\u0438\u0433\u0430\u00BB. */
  function requestedOffset(opts) {
    if (opts.offsetMinutes !== undefined && opts.offsetMinutes !== null) {
      return parseOffsetMinutes(opts.offsetMinutes);
    }
    var url = trimText(opts.sourceUrl);
    if (!url) {
      return 0;
    }
    if (opts.offsets && typeof opts.offsets === 'object' && hasOwn(opts.offsets, url)) {
      return parseOffsetMinutes(opts.offsets[url]);
    }
    return sourceOffset(url);
  }

  function formatOffset(value) {
    var minutes = parseOffsetMinutes(value);
    if (!minutes) {
      return '0';
    }
    var sign = minutes > 0 ? '+' : '-';
    var absolute = Math.abs(minutes);
    var hours = Math.floor(absolute / 60);
    var rest = absolute % 60;
    var text = '';
    if (hours) {
      text = hours + ' \u0447';
    }
    if (rest) {
      text += (text ? ' ' : '') + rest + ' \u043C\u0438\u043D';
    }
    return sign + text;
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
    /* xmltv.dtd разрешает усечённые даты: YYYY, YYYYMM, YYYYMMDD, ... */
    var digits = 0;
    while (digits < text.length) {
      var code = text.charCodeAt(digits);
      if (code < 48 || code > 57) {
        break;
      }
      digits++;
    }
    if (digits !== 4 && digits !== 6 && digits !== 8 && digits !== 10 && digits !== 12 && digits !== 14) {
      return null;
    }
    var year = readDigits(text, 0, 4);
    var month = digits >= 6 ? readDigits(text, 4, 2) : 1;
    var day = digits >= 8 ? readDigits(text, 6, 2) : 1;
    var hour = digits >= 10 ? readDigits(text, 8, 2) : 0;
    var minute = digits >= 12 ? readDigits(text, 10, 2) : 0;
    var second = digits >= 14 ? readDigits(text, 12, 2) : 0;
    if (year < 1 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month) ||
        hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) {
      return null;
    }
    var cursor = digits;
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
    var epoch = Date.UTC(year, month - 1, day, hour, minute, second);
    if (year < 100) {
      /* Date.UTC отображает годы 0-99 в 1900-1999; возвращаем настоящий
         год до сдвига на часовой пояс, иначе переход через Новый год
         (31.12 21:30Z для 01.01 00:30+0300) уедет на год. */
      var corrected = new Date(epoch);
      corrected.setUTCFullYear(year);
      epoch = corrected.getTime();
    }
    return epoch - offsetMinutes * 60000;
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

  /* Текст элемента = обычный текст (со сущностями) + содержимое CDATA,
     склеенные по порядку; разметка CDATA в результат не попадает. */
  function elementContentText(content) {
    var text = toText(content);
    var out = '';
    var index = 0;
    while (index < text.length) {
      var open = text.indexOf(CDATA_OPEN, index);
      if (open < 0) {
        out += decodeEntities(text.slice(index));
        break;
      }
      out += decodeEntities(text.slice(index, open));
      var end = text.indexOf(CDATA_CLOSE, open + CDATA_OPEN.length);
      if (end < 0) {
        out += text.slice(open + CDATA_OPEN.length);
        break;
      }
      out += text.slice(open + CDATA_OPEN.length, end);
      index = end + CDATA_CLOSE.length;
    }
    return collapse(out);
  }

  function readElementText(body, name, lang) {
    var cursor = 0;
    var first = '';
    var hasFirst = false;
    var preferred = '';
    var hasPreferred = false;
    var closeTag = '</' + name + '>';
    while (true) {
      var open = findOpeningTag(body, name, cursor);
      if (open < 0) {
        break;
      }
      var openEnd = findTagEnd(body, open);
      if (openEnd < 0) {
        break;
      }
      var tag = body.slice(open, openEnd + 1);
      if (isSelfClosingTag(tag)) {
        cursor = openEnd + 1;
        continue;
      }
      var close = body.indexOf(closeTag, openEnd + 1);
      if (close < 0) {
        break;
      }
      var attributes = parseAttributes(tag);
      var text = elementContentText(body.slice(openEnd + 1, close));
      if (!hasFirst) {
        first = text;
        hasFirst = true;
      }
      var elementLang = attributes.lang !== undefined ? attributes.lang : attributes['xml:lang'];
      if (lang && primaryLang(elementLang) === lang) {
        preferred = text;
        hasPreferred = true;
        break;
      }
      cursor = close + 1;
    }
    if (lang && hasPreferred) { return preferred; }
    return hasFirst ? first : '';
  }

  /* icon внутри rating/star-rating — иконка рейтинга, а не передачи:
     берём только прямой дочерний <icon> программы. */
  function hasOpenBlock(body, name, position) {
    var lastOpen = body.lastIndexOf('<' + name, position);
    if (lastOpen < 0) {
      return false;
    }
    var lastClose = body.lastIndexOf('</' + name + '>', position);
    return lastClose < lastOpen;
  }

  function insideRatingBlock(body, position) {
    return hasOpenBlock(body, 'rating', position) || hasOpenBlock(body, 'star-rating', position);
  }

  function findIconSrc(body) {
    var cursor = 0;
    while (true) {
      var open = findOpeningTag(body, 'icon', cursor);
      if (open < 0) {
        return '';
      }
      var openEnd = findTagEnd(body, open);
      if (openEnd < 0) {
        return '';
      }
      if (!insideRatingBlock(body, open)) {
        var attributes = parseAttributes(body.slice(open, openEnd + 1));
        var src = trimText(attributes.src);
        if (src) {
          return src;
        }
      }
      cursor = openEnd + 1;
    }
  }

  /* TiviBro withSub(): "College Football" + "Dartmouth at Princeton" ->
     "College Football: Dartmouth at Princeton", keeping a trailing "[HD]". */
  function mergeSubTitle(title, subTitle) {
    if (!title || !subTitle || !GAME_TITLE_PATTERN.test(title)) {
      return title;
    }
    if (subTitle.length > 80 || !GAME_SUBTITLE_PATTERN.test(' ' + subTitle + ' ')) {
      return title;
    }
    if (title.indexOf(subTitle) >= 0) {
      return title;
    }
    var parts = /^([\s\S]*?)(\s*\[[^\]]*\]\s*)?$/.exec(title);
    return parts[1] + ': ' + subTitle + (parts[2] || '');
  }

  function episodePart(text) {
    var match = NS_PART_PATTERN.exec(trimText(text));
    return match ? parseInt(match[1], 10) : -1;
  }

  /* xmltv_ns: "season.episode.part", zero-based, части могут быть пустыми. */
  function episodeFromNs(text) {
    var parts = trimText(text).split('.');
    var season = episodePart(parts.length > 0 ? parts[0] : '');
    var episode = episodePart(parts.length > 1 ? parts[1] : '');
    if (season < 0) {
      return episode < 0 ? '' : 'E' + (episode + 1);
    }
    return 'S' + (season + 1) + (episode < 0 ? '' : ' E' + (episode + 1));
  }

  function episodeFromOnscreen(text) {
    var separated = ONSHOWN_EPISODE_PATTERN.exec(text);
    if (separated) {
      return 'S' + parseInt(separated[1], 10) + ' E' + parseInt(separated[2], 10);
    }
    var plain = PLAIN_EPISODE_PATTERN.exec(trimText(text));
    return plain ? 'E' + parseInt(plain[1], 10) : '';
  }

  function readEpisodeNumbers(body) {
    var numbers = [];
    var cursor = 0;
    var closeTag = '</episode-num>';
    while (true) {
      var open = findOpeningTag(body, 'episode-num', cursor);
      if (open < 0) {
        break;
      }
      var openEnd = findTagEnd(body, open);
      if (openEnd < 0) {
        break;
      }
      var tag = body.slice(open, openEnd + 1);
      if (isSelfClosingTag(tag)) {
        cursor = openEnd + 1;
        continue;
      }
      var close = body.indexOf(closeTag, openEnd + 1);
      if (close < 0) {
        break;
      }
      numbers.push({
        system: trimText(parseAttributes(tag).system).toLowerCase(),
        text: elementContentText(body.slice(openEnd + 1, close))
      });
      cursor = close + 1;
    }
    return numbers;
  }

  /* onscreen читается первым, как в TiviBro: он ближе к тому, что видит
     пользователь; xmltv_ns — запасной вариант. */
  function parseEpisode(body) {
    var numbers = readEpisodeNumbers(body);
    var index;
    var value;
    for (index = 0; index < numbers.length; index++) {
      if (numbers[index].system === 'onscreen') {
        value = episodeFromOnscreen(numbers[index].text);
        if (value) {
          return value;
        }
      }
    }
    for (index = 0; index < numbers.length; index++) {
      if (numbers[index].system === 'xmltv_ns') {
        value = episodeFromNs(numbers[index].text);
        if (value) {
          return value;
        }
      }
    }
    return '';
  }

  function parseChannels(text) {
    var channels = [];
    var cursor = 0;
    var channelClose = '</channel>';
    var nameCloseTag = '</display-name>';
    while (true) {
      var open = findOpeningTag(text, 'channel', cursor);
      if (open < 0) {
        break;
      }
      var openEnd = findTagEnd(text, open);
      if (openEnd < 0) {
        break;
      }
      var tag = text.slice(open, openEnd + 1);
      var selfClosing = isSelfClosingTag(tag);
      var close = openEnd + 1;
      if (!selfClosing) {
        close = text.indexOf(channelClose, openEnd + 1);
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
          var nameOpenEnd = findTagEnd(body, nameOpen);
          if (nameOpenEnd < 0) {
            break;
          }
          var nameTag = body.slice(nameOpen, nameOpenEnd + 1);
          if (isSelfClosingTag(nameTag)) {
            nameCursor = nameOpenEnd + 1;
            continue;
          }
          var nameClose = body.indexOf(nameCloseTag, nameOpenEnd + 1);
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
    var perChannel = settings.perChannel;
    var anchor = settings.anchor;
    var counts = {};
    var lang = settings.lang;
    var offsetMs = (settings.offsetMinutes || 0) * 60000;
    var cursor = 0;
    var programmeClose = '</programme>';
    while (true) {
      var open = findOpeningTag(text, 'programme', cursor);
      if (open < 0) {
        break;
      }
      var openEnd = findTagEnd(text, open);
      if (openEnd < 0) {
        break;
      }
      var tag = text.slice(open, openEnd + 1);
      if (isSelfClosingTag(tag)) {
        cursor = openEnd + 1;
        continue;
      }
      var close = text.indexOf(programmeClose, openEnd + 1);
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
      /* Сдвиг источника — до окна и perChannel: иначе «сейчас/далее» и
         бюджет передач считаются по чужому часовому поясу. */
      if (offsetMs) {
        start += offsetMs;
        if (stop !== null) {
          stop += offsetMs;
        }
      }
      if (stop === null || stop < start) {
        stop = start;
      }
      if (channelIds && !hasOwn(channelIds, '#' + channel)) {
        continue;
      }
      if (!overlapsWindow(start, stop, from, to)) {
        continue;
      }
      /* Ограничение на канал, а не на документ: иначе первые каналы
         съедают весь бюджет, и дальше телепрограммы нет вовсе.
         С anchor программы, закончившиеся до опорного времени (look-back
         окна), лимит не расходуют, иначе 6-часовой хвост съедает now/next;
         передача в эфире в момент anchor остаётся даже сверх лимита. */
      if (perChannel) {
        var countKey = '#' + channel;
        var seen = counts[countKey] || 0;
        var eligible = anchor === null || stop > anchor;
        var airing = anchor !== null && start <= anchor && anchor < stop;
        if (eligible) {
          if (seen >= perChannel && !airing) {
            continue;
          }
          counts[countKey] = seen + 1;
        }
      }
      var body = text.slice(openEnd + 1, close);
      var subTitle = readElementText(body, 'sub-title', lang);
      programmes.push({
        channel: channel,
        start: start,
        stop: stop,
        title: mergeSubTitle(readElementText(body, 'title', lang), subTitle),
        subTitle: subTitle,
        desc: readElementText(body, 'desc', lang),
        category: readElementText(body, 'category', lang),
        icon: findIconSrc(body),
        episode: parseEpisode(body),
        isNew: NEW_PATTERN.test(body),
        isLive: LIVE_PATTERN.test(body),
        isPremiere: PREMIERE_PATTERN.test(body),
        isRepeat: PREVIOUSLY_SHOWN_PATTERN.test(body)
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
          var key = '#' + trimText(channelIds[index]);
          idMap[key] = true;
        }
      }
      var settings = {
        from: opts.from,
        to: opts.to,
        anchor: toEpoch(opts.anchor),
        channelIds: idMap,
        limit: (typeof opts.limit === 'number' && opts.limit > 0) ?
          Math.max(1, Math.floor(opts.limit)) : 0,
        perChannel: (typeof opts.perChannel === 'number' && opts.perChannel > 0) ?
          Math.max(1, Math.floor(opts.perChannel)) : 0,
        lang: primaryLang(opts.lang),
        offsetMinutes: requestedOffset(opts)
      };
      var xml = xmlText.indexOf('<!--') < 0 ? xmlText : stripComments(xmlText);
      result.channels = parseChannels(xml);
      result.programmes = parseProgrammes(xml, settings);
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
    /* trimText strips U+FEFF on every line, so the extra replace is redundant. */
    var lines = text.split(/\r\n|\r|\n/);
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
    var candidates = [normalizeKey(source.name), normalizeKey(source.tvgName)];
    var candidateIndex;
    for (candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
      var name = candidates[candidateIndex];
      if (!name) {
        continue;
      }
      for (index = 0; index < list.length; index++) {
        var names = (list[index] && list[index].names) ? list[index].names : [];
        for (inner = 0; inner < names.length; inner++) {
          if (normalizeKey(names[inner]) === name) {
            return list[index].id;
          }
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
      /* Number(null) === 0: без этой проверки программа без start
         притворяется передачей, начавшейся в эпохе. */
      if (item.start === null || item.start === undefined || item.start === '') {
        continue;
      }
      start = Number(item.start);
      stop = (item.stop === null || item.stop === undefined || item.stop === '') ?
        NaN : Number(item.stop);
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
    setSourceOffset: setSourceOffset,
    sourceOffset: sourceOffset,
    clearSourceOffsets: clearSourceOffsets,
    formatOffset: formatOffset,
    decodeEntities: decodeEntities
  };

  if (typeof module !== 'undefined' && module && module.exports) {
    module.exports = root.OrbitEpg;
  }

  /* Node-only convenience: `node js/epg.js --self-test` runs the full suite
     from tests/epg.test.js, including its sabotage pass. A browser has no
     module/require/process and never enters here. */
  if (typeof process !== 'undefined' && process && process.argv &&
      typeof require === 'function' &&
      process.argv.indexOf('--self-test') >= 0) {
    process.argv.splice(2, 0, __filename);
    require('../tests/epg.test.js');
  }
}(typeof window !== 'undefined' ? window : this));
