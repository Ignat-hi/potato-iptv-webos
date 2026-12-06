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
 * js/catchup.js — Orbit IPTV: catch-up (архив) URL из атрибутов M3U.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, один глобал, без зависимостей.
 *
 * Происхождение: ES5-перевод и доработка файла
 * lennylxx/webos-iptv-player/src/utils/catchup-url.ts (Apache-2.0).
 * Файл изменён относительно оригинала: ES5 вместо TypeScript, добавлены
 * Xtream-переменные xc/xtream, catchup-time и catchup-enable,
 * ${start-*}/${end-*}, строгие проверки available().
 * Полный текст лицензии — licenses/Apache-2.0.txt, сведения —
 * THIRD_PARTY_NOTICES.md.
 *
 * API (window.OrbitCatchup):
 *
 *   available(channel) -> boolean
 *       Есть ли у канала архив, который этот модуль умеет построить.
 *       Канал с catchup-source, содержащим '/', считается шаблоном (default);
 *       источник без '/' не является URL — у default и правил он
 *       игнорируется (как в lennylxx catchup-formats.md). Канал с
 *       catchup-days / catchup-time / catchup-enable="1" / tvg-rec /
 *       положительным timeshift без типа и источника получает режим shift
 *       (как в lennylxx и ottplay-core).
 *       catchup-enable="0" выключает архив, даже объявленный атрибутами.
 *       catchup="vod" без источника доступен: URL строится из catchup-id
 *       конкретной программы. Режимы Xtream (xc/xtream) без источника
 *       недоступны — для них нужен аккаунт Xtream, это вне модуля.
 *       true только там, где у build есть http(s)-база: источник или live
 *       URL — http(s), у flussonic — playable-файл. Конкретная программа
 *       всё ещё может не дать URL (нет catchup-id, неизвестная переменная).
 *
 *   mode(channel) -> string
 *       Нормализованный режим: 'append', 'default', 'shift', 'archive',
 *       'timeshift', 'vod', 'flussonic-hls', 'flussonic-dash',
 *       'flussonic-ts' или '' (архива нет / режим неизвестен без источника).
 *       catchup="fs" — псевдоним flussonic-ts; catchup="flussonic" выбирает
 *       hls/dash/ts по расширению последней части URL. Если у правила
 *       (shift/archive/timeshift/flussonic*) есть catchup-source с переменной
 *       в фигурных скобках, источник считается полным шаблоном -> 'default'.
 *       Неизвестный тип с источником -> 'default', без источника -> ''.
 *       catchup="xc"/"xtream" с источником -> 'default' (Xtream-переменные
 *       раскрывает build), без источника -> ''.
 *
 *   build(channel, programme, opts) -> string
 *       URL архива или '' (нет программы, нет режима, результат не является
 *       абсолютным URL или содержит нераскрытые {переменные}).
 *       programme = { start, stop } в epoch ms; stop < start или отсутствие
 *       stop считается нулевой длительностью. opts:
 *         now        — epoch ms для ${lutc}/${now}/${timestamp} (по умолчанию
 *                      текущее время);
 *         correction — минуты, ЗАМЕНЯЮТ channel.catchupCorrection;
 *         timeshift  — минуты, ДОБАВЛЯЮТСЯ к поправке (знаковые).
 *       Поправка применяется ко всем временам URL, включая lutc, как в
 *       lennylxx catchup-url.ts ("hours added to every time the URL carries").
 *       Xtream (catchup="xc"/"xtream") с catchup-source раскрывает его
 *       переменные по правилам Xtream: {start} — время панели
 *       'YYYY-MM-DD:HH-MM' (channel.catchupTimeOffsetMinutes — сдвиг пояса),
 *       {duration} — минуты; {utc}/{utcend} — секунды, {channel-id} —
 *       URL-кодированный tvg-id/name. Прочие переменные остаются и
 *       отклоняются проверкой URL. Ничего не бросает.
 *
 *   formatStamp(ms, utc) -> 'YYYYMMDDhhmmss'
 *       utc=true — поля UTC, иначе локальное время телевизора. Мусор -> ''.
 *
 *   durationSec(start, stop) -> целые секунды, 0 при stop <= start и мусоре.
 *
 *   applyTemplate(template, channel, programme, opts) -> string
 *       Раскрывает переменные без проверки URL (для отладки и тестов).
 *       Неизвестные переменные остаются как написаны; мусор -> ''.
 *
 * Переменные (одинарные {name} и ${name}, имена без регистра, кроме
 * однобуквенных частей даты):
 *   ${start}/${utc}, ${end}/${utcend} — начало/конец программы, секунды Unix;
 *   ${lutc}/${now}/${timestamp}/${current_utc} — «сейчас», секунды Unix;
 *   ${duration} — длина, секунды; ${duration:60} — делить на 60 (нечисловой
 *   делитель считается 1, как в lennylxx);
 *   ${durmin} — длина в минутах; ${offset} — секунды от начала до now;
 *   ${start_iso}/${end_iso}/${now_iso} — UTC ISO 'YYYY-MM-DDTHH:MM:SSZ';
 *   {Y}{m}{d}{H}{M}{S} — части локального времени начала;
 *   ${start-year} ... ${end-sec} — те же части начала/конца;
 *   ${start:YmdHMS}, ${utc:-5m}, ${end:+1h} — формат или сдвиг аргумента;
 *   {{shift:start:-5m}} / {{shift:end:+10m}} — сдвиг начала/конца для всех
 *   переменных (duration пересчитывается), директива удаляется из URL;
 *   {catchup-id} — programme.catchupId как есть; {channel-id} — tvg-id
 *   (или name) в URL-кодировке. Аргумент у {catchup-id}/{channel-id}
 *   запрещён: переменная остаётся как написана — как в lennylxx.
 *
 * Поля канала: catchup, catchupSource, catchupDays, catchupTime (секунды),
 * catchupEnable ('0'/'1'), catchupCorrection (минуты), timeshift, tvgRec,
 * tvgId, name. Дни архива: max(catchup-days, catchup-time), иначе timeshift,
 * иначе tvg-rec (lennylxx catchup-formats.md, "Attributes"). Нулевое
 * значение считается отсутствующим: нормализованный канал не хранит факт
 * присутствия атрибута.
 *
 * Проверки: node tests/catchup.test.js ./js/catchup.js
 * Саботаж:  node tests/catchup.test.js ./js/catchup.js --self-test
 */
(function (root) {
  'use strict';

  var VARIABLE = /\$?\{([A-Za-z_][A-Za-z0-9_-]*)(?::([^{}]*))?\}/g;
  var SHIFT_DIRECTIVE = /\{\{shift:(start|end):([+-]?[0-9]+[mhd]?)\}\}/gi;
  var OFFSET_PATTERN = /^([+-]?)([0-9]+)([mhd]?)$/;
  var DIVIDER_PATTERN = /^[0-9]+$/;
  /* Только http(s): catchup-source приходит из чужого плейлиста, и
     javascript:/data: в src медиаэлемента — не архив, а мусор. */
  var URL_SCHEME = /^https?:\/\//i;
  var HLS_SUFFIX = /\.m3u8$/i;
  var DASH_SUFFIX = /\.mpd$/i;
  var TS_SUFFIX = /\.ts$/i;
  var DATE_LETTERS = 'YmdHMS';
  var PART_LETTERS = { year: 'Y', mon: 'm', day: 'd', hour: 'H', min: 'M', sec: 'S' };
  var UNKNOWN_STREAM = '0';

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
    return toText(value).replace(/^\s+|\s+$/g, '');
  }

  function numberOrNull(value) {
    if (typeof value === 'number' && isFinite(value)) {
      return value;
    }
    return null;
  }

  function isChannel(value) {
    return !!value && typeof value === 'object';
  }

  function pad(value, size) {
    var text = String(value);
    while (text.length < size) {
      text = '0' + text;
    }
    return text;
  }

  function localPart(milliseconds, letter) {
    var date = new Date(milliseconds);
    switch (letter) {
      case 'Y':
        return pad(date.getFullYear(), 4);
      case 'm':
        return pad(date.getMonth() + 1, 2);
      case 'd':
        return pad(date.getDate(), 2);
      case 'H':
        return pad(date.getHours(), 2);
      case 'M':
        return pad(date.getMinutes(), 2);
      default:
        return pad(date.getSeconds(), 2);
    }
  }

  function formatLocal(milliseconds, format) {
    var out = '';
    var index;
    var character;
    for (index = 0; index < format.length; index++) {
      character = format.charAt(index);
      if (DATE_LETTERS.indexOf(character) >= 0) {
        out = out + localPart(milliseconds, character);
      } else {
        out = out + character;
      }
    }
    return out;
  }

  function isoStamp(milliseconds) {
    var date = new Date(milliseconds);
    var year = date.getUTCFullYear();
    if (!isFinite(year)) {
      return '';
    }
    return pad(year, 4) + '-' + pad(date.getUTCMonth() + 1, 2) + '-' +
      pad(date.getUTCDate(), 2) + 'T' + pad(date.getUTCHours(), 2) + ':' +
      pad(date.getUTCMinutes(), 2) + ':' + pad(date.getUTCSeconds(), 2) + 'Z';
  }

  function formatStamp(milliseconds, utc) {
    var value = numberOrNull(milliseconds);
    if (value === null) {
      return '';
    }
    var date = new Date(value);
    var year = utc ? date.getUTCFullYear() : date.getFullYear();
    var month = utc ? date.getUTCMonth() : date.getMonth();
    var day = utc ? date.getUTCDate() : date.getDate();
    var hour = utc ? date.getUTCHours() : date.getHours();
    var minute = utc ? date.getUTCMinutes() : date.getMinutes();
    var second = utc ? date.getUTCSeconds() : date.getSeconds();
    if (!isFinite(year) || !isFinite(month) || !isFinite(day) ||
        !isFinite(hour) || !isFinite(minute) || !isFinite(second)) {
      return '';
    }
    var stamp = pad(year, 4) + pad(month + 1, 2) + pad(day, 2) +
      pad(hour, 2) + pad(minute, 2) + pad(second, 2);
    return stamp;
  }

  function durationSec(start, stop) {
    var from = numberOrNull(start);
    var to = numberOrNull(stop);
    if (from === null || to === null || to <= from) {
      return 0;
    }
    return Math.floor((to - from) / 1000);
  }

  // Live URL of the channel: prefer channel.url (parseM3U output), otherwise
  // the '0' stream ("AUTO"), otherwise the highest numeric quality, otherwise
  // the first non-empty stream (normalizeChannel output has no url field).
  function liveUrl(channel) {
    if (!isChannel(channel)) {
      return '';
    }
    var direct = trimText(channel.url);
    if (direct) {
      return direct;
    }
    var streams = channel.streams;
    if (!streams || typeof streams !== 'object') {
      return '';
    }
    var unknown = '';
    var bestUrl = '';
    var bestQuality = -1;
    var firstUrl = '';
    var key;
    var url;
    for (key in streams) {
      if (!hasOwn(streams, key)) {
        continue;
      }
      url = trimText(streams[key]);
      if (!url) {
        continue;
      }
      if (!firstUrl) {
        firstUrl = url;
      }
      if (key === UNKNOWN_STREAM && !unknown) {
        unknown = url;
      }
      if (/^[0-9]+$/.test(key)) {
        var quality = parseInt(key, 10);
        if (quality > bestQuality) {
          bestQuality = quality;
          bestUrl = url;
        }
      }
    }
    if (unknown) {
      return unknown;
    }
    if (bestUrl) {
      return bestUrl;
    }
    return firstUrl;
  }

  function nonNegativeInt(value) {
    var number = parseInt(toText(value), 10);
    if (isNaN(number) || number < 0) {
      return 0;
    }
    return number;
  }

  // Archive window, in days: catchup-days and catchup-time (seconds) give it,
  // the larger of the two when both are set; without either, timeshift fills
  // in, and without that tvg-rec (lennylxx catchup-formats.md, "Attributes").
  function archiveDays(channel) {
    if (!isChannel(channel)) {
      return 0;
    }
    var days = nonNegativeInt(channel.catchupDays);
    var seconds = nonNegativeInt(channel.catchupTime);
    if (seconds > 0) {
      var timed = Math.ceil(seconds / 86400);
      if (timed > days) {
        days = timed;
      }
    }
    if (days > 0) {
      return days;
    }
    var shift = nonNegativeInt(channel.timeshift);
    if (shift > 0) {
      return shift;
    }
    return nonNegativeInt(channel.tvgRec);
  }

  // catchup-enable="0" removes the channel's archive even when its attributes
  // declare one; "1" gives an archive to a channel with no attributes.
  function catchupDisabled(channel) {
    return trimText(channel.catchupEnable) === '0';
  }

  function catchupEnabled(channel) {
    return trimText(channel.catchupEnable) === '1';
  }

  // lennylxx catchup-formats.md: "A catchup-source without / is ignored
  // except by append and vod" — a bare word cannot be an archive URL.
  function usableSource(channel) {
    var source = trimText(channel.catchupSource);
    return source.indexOf('/') >= 0 ? source : '';
  }

  function splitUrl(url) {
    var text = toText(url);
    var hashAt = text.indexOf('#');
    var hash = hashAt >= 0 ? text.slice(hashAt) : '';
    var rest = hashAt >= 0 ? text.slice(0, hashAt) : text;
    var queryAt = rest.indexOf('?');
    return {
      path: queryAt >= 0 ? rest.slice(0, queryAt) : rest,
      query: queryAt >= 0 ? rest.slice(queryAt) : '',
      hash: hash
    };
  }

  function lastSegment(url) {
    var path = splitUrl(url).path;
    return path.slice(path.lastIndexOf('/') + 1).toLowerCase();
  }

  function flussonicKind(url) {
    var last = lastSegment(url);
    if (DASH_SUFFIX.test(last)) {
      return 'flussonic-dash';
    }
    if (TS_SUFFIX.test(last) || last === 'mpegts') {
      return 'flussonic-ts';
    }
    if (HLS_SUFFIX.test(last)) {
      return 'flussonic-hls';
    }
    return '';
  }

  function addQuery(url, params) {
    var parts = splitUrl(url);
    var query = parts.query;
    if (!query) {
      query = '?';
    } else if (query !== '?' && !/&$/.test(query)) {
      query = query + '&';
    }
    return parts.path + query + params + parts.hash;
  }

  // append mode: catchup-source is a suffix of the live URL. A leading '?' or
  // '&' is adjusted to the live URL's own query, and the fragment is kept
  // (lennylxx catchup-url.ts appendSuffix).
  function appendSuffix(url, suffix) {
    var first = suffix.charAt(0);
    if (first !== '?' && first !== '&') {
      return url + suffix;
    }
    var parts = splitUrl(url);
    var body = suffix.slice(1);
    var base = parts.path + parts.query;
    if (!parts.query) {
      return base + '?' + body + parts.hash;
    }
    if (parts.query === '?' || /&$/.test(parts.query)) {
      return base + body + parts.hash;
    }
    return base + '&' + body + parts.hash;
  }

  // Rewrites the last path part. A host-only base ('http://mpegts', whose
  // host text is what made flussonicKind accept it) has no directory: the
  // archive file is appended to the path instead of replacing the host.
  function replaceLastSegment(url, nameFor) {
    var parts = splitUrl(url);
    var scheme = parts.path.indexOf('://');
    var hostEnd = scheme >= 0 ? parts.path.indexOf('/', scheme + 3) : 0;
    if (hostEnd < 0) {
      return parts.path + '/' + nameFor('') + parts.query + parts.hash;
    }
    var slash = parts.path.lastIndexOf('/');
    var directory = parts.path.slice(0, slash + 1);
    return directory + nameFor(parts.path.slice(slash + 1)) + parts.query + parts.hash;
  }

  function hlsArchiveName(last) {
    var stem = HLS_SUFFIX.test(last) ? last.slice(0, -5) : '';
    return (stem || 'index') + '-{utc}-{duration}.m3u8';
  }

  function declaredMode(channel) {
    if (!isChannel(channel) || catchupDisabled(channel)) {
      return '';
    }
    var kind = trimText(channel.catchup).toLowerCase();
    var source = trimText(channel.catchupSource);
    var usable = usableSource(channel);
    if (!kind) {
      if (usable) {
        return 'default';
      }
      if (archiveDays(channel) > 0 || catchupEnabled(channel)) {
        return 'shift';
      }
      return '';
    }
    if (kind === 'fs') {
      kind = 'flussonic-ts';
    }
    if (kind === 'xc' || kind === 'xtream') {
      return usable ? 'default' : '';
    }
    if (kind === 'append') {
      return 'append';
    }
    if (kind === 'vod') {
      return 'vod';
    }
    if (kind === 'default') {
      return usable ? 'default' : 'shift';
    }
    if (kind === 'shift' || kind === 'archive' || kind === 'timeshift' ||
        kind === 'flussonic' || kind === 'flussonic-hls' ||
        kind === 'flussonic-dash' || kind === 'flussonic-ts') {
      if (usable && usable.indexOf('{') >= 0) {
        return 'default';
      }
      if (kind === 'flussonic') {
        return flussonicKind(usable || liveUrl(channel));
      }
      return kind;
    }
    return source ? 'default' : '';
  }

  // True only where build() has an http(s) base to work from: the source or
  // live URL is http(s) and, for templates, a real URL. A programme can still
  // fail (no catchup-id, an unknown variable). 'vod' gets its URL from the
  // programme's id, so the channel alone is enough.
  function available(channel) {
    try {
      if (!isChannel(channel)) {
        return false;
      }
      var normalized = declaredMode(channel);
      var source = trimText(channel.catchupSource);
      var usable = usableSource(channel);
      var live = liveUrl(channel);
      var base = URL_SCHEME.test(usable || live);
      if (normalized === 'default') {
        return URL_SCHEME.test(usable);
      }
      if (normalized === 'vod') {
        return true;
      }
      if (normalized === 'append') {
        return source !== '' && URL_SCHEME.test(live);
      }
      if (normalized === 'shift' || normalized === 'archive' || normalized === 'timeshift') {
        return base;
      }
      if (normalized === 'flussonic-hls' || normalized === 'flussonic-dash' ||
          normalized === 'flussonic-ts') {
        return base && flussonicKind(usable || live) !== '';
      }
      return false;
    } catch (error) {
      return false;
    }
  }

  function mode(channel) {
    try {
      return declaredMode(channel);
    } catch (error) {
      return '';
    }
  }

  function offsetMs(argument) {
    var match = OFFSET_PATTERN.exec(toText(argument));
    if (!match) {
      return null;
    }
    var unit = 1000;
    if (match[3] === 'm') {
      unit = 60000;
    } else if (match[3] === 'h') {
      unit = 3600000;
    } else if (match[3] === 'd') {
      unit = 86400000;
    }
    var value = parseInt(match[2], 10) * unit;
    if (match[1] === '-') {
      return -value;
    }
    return value;
  }

  // A zero or non-integer divider counts as 1 (lennylxx catchup-formats.md).
  function dividedValue(milliseconds, argument) {
    var seconds = Math.floor(milliseconds / 1000);
    var divisor = 1;
    if (argument !== undefined && DIVIDER_PATTERN.test(argument)) {
      divisor = parseInt(argument, 10);
    }
    if (divisor < 1) {
      divisor = 1;
    }
    return String(Math.floor(seconds / divisor));
  }

  function timeValue(argument, milliseconds) {
    var time = milliseconds;
    var format = null;
    if (argument !== undefined) {
      var shift = offsetMs(argument);
      if (shift !== null) {
        time = time + shift;
      } else if (argument === '') {
        return null;
      } else {
        format = argument;
      }
    }
    if (format !== null) {
      return formatLocal(time, format);
    }
    return String(Math.floor(time / 1000));
  }

  function isoValue(argument, milliseconds) {
    var time = milliseconds;
    if (argument !== undefined) {
      var shift = offsetMs(argument);
      if (shift === null) {
        return null;
      }
      time = time + shift;
    }
    return isoStamp(time);
  }

  function catchupIdText(programme) {
    var id = trimText(programme.catchupId);
    return id || null;
  }

  function channelIdText(channel) {
    var id = trimText(channel.tvgId);
    if (!id) {
      id = trimText(channel.name);
    }
    if (!id) {
      return null;
    }
    try {
      return encodeURIComponent(id);
    } catch (error) {
      return null;
    }
  }

  // Xtream's own catchup-source variables (lennylxx player.ts resolveStreamUrl,
  // xtream-url.ts formatXtreamCatchupStart): {start} is the provider's
  // wall-clock time 'YYYY-MM-DD:HH-MM' and {duration} is minutes.
  function xtreamStamp(milliseconds, offsetMinutes) {
    var offset = numberOrNull(offsetMinutes);
    if (offset === null) {
      offset = 0;
    }
    var date = new Date(milliseconds + offset * 60000);
    var year = date.getUTCFullYear();
    if (!isFinite(year)) {
      return '';
    }
    return pad(year, 4) + '-' + pad(date.getUTCMonth() + 1, 2) + '-' +
      pad(date.getUTCDate(), 2) + ':' + pad(date.getUTCHours(), 2) + '-' +
      pad(date.getUTCMinutes(), 2);
  }

  function expandXtreamTemplate(template, channel, span) {
    var start = span.start;
    var stop = span.stop;
    var minutes = Math.max(1, Math.ceil((stop - start) / 60000));
    return template.replace(VARIABLE, function (whole, rawName, argument) {
      if (rawName.length === 1) {
        return whole;
      }
      var name = rawName.toLowerCase();
      var value = null;
      if (name === 'start') {
        value = argument === undefined
          ? xtreamStamp(start, channel && channel.catchupTimeOffsetMinutes) : null;
      } else if (name === 'duration') {
        value = argument === undefined ? String(minutes) : null;
      } else if (name === 'utc') {
        value = timeValue(argument, start);
      } else if (name === 'utcend') {
        value = timeValue(argument, stop);
      } else if (name === 'channel-id') {
        value = argument === undefined ? channelIdText(channel) : null;
      }
      if (value === null) {
        return whole;
      }
      return value;
    });
  }

  function variableValue(whole, rawName, argument, channel, programme, start, stop, now) {
    if (rawName.length === 1) {
      if (argument === undefined && whole.charAt(0) === '{' &&
          DATE_LETTERS.indexOf(rawName) >= 0) {
        return localPart(start, rawName);
      }
      return whole;
    }
    var name = rawName.toLowerCase();
    var value = null;
    if (name === 'start' || name === 'utc') {
      value = timeValue(argument, start);
    } else if (name === 'end' || name === 'utcend') {
      value = timeValue(argument, stop);
    } else if (name === 'lutc' || name === 'now' || name === 'timestamp' ||
        name === 'current_utc') {
      value = timeValue(argument, now);
    } else if (name === 'start_iso') {
      value = isoValue(argument, start);
    } else if (name === 'end_iso') {
      value = isoValue(argument, stop);
    } else if (name === 'now_iso') {
      value = isoValue(argument, now);
    } else if (name === 'duration') {
      value = dividedValue(Math.max(0, stop - start), argument);
    } else if (name === 'durmin') {
      value = argument === undefined ? String(Math.floor(Math.max(0, stop - start) / 60000)) : null;
    } else if (name === 'offset') {
      value = dividedValue(Math.max(0, now - start), argument);
    } else if (name === 'catchup-id') {
      value = argument === undefined ? catchupIdText(programme) : null;
    } else if (name === 'channel-id') {
      value = argument === undefined ? channelIdText(channel) : null;
    } else {
      var part = /^(start|end)-(year|mon|day|hour|min|sec)$/.exec(name);
      if (part) {
        var partShift = argument === undefined ? 0 : offsetMs(argument);
        if (partShift !== null) {
          value = localPart((part[1] === 'start' ? start : stop) + partShift,
            PART_LETTERS[part[2]]);
        }
      }
    }
    if (value === null) {
      return whole;
    }
    return value;
  }

  function expandTemplate(template, channel, span, programme) {
    var start = span.start;
    var stop = span.stop;
    var now = span.now;
    var shifted = false;
    var text = template.replace(SHIFT_DIRECTIVE, function (whole, which, argument) {
      if (!shifted) {
        shifted = true;
        var delta = offsetMs(argument);
        if (delta === null) {
          delta = 0;
        }
        if (which.toLowerCase() === 'start') {
          start = start + delta;
        } else {
          stop = stop + delta;
        }
      }
      return '';
    });
    return text.replace(VARIABLE, function (whole, rawName, argument) {
      return variableValue(whole, rawName, argument, channel, programme, start, stop, now);
    });
  }

  function correctedWindow(channel, opts, start, stop) {
    var options = (opts && typeof opts === 'object') ? opts : {};
    var minutes = null;
    var override = numberOrNull(options.correction);
    if (override !== null) {
      minutes = override;
    } else {
      minutes = isChannel(channel) ? numberOrNull(channel.catchupCorrection) : null;
      if (minutes === null) {
        minutes = 0;
      }
    }
    var extra = numberOrNull(options.timeshift);
    if (extra !== null) {
      minutes = minutes + extra;
    }
    var shift = minutes * 60000;
    var now = numberOrNull(options.now);
    if (now === null) {
      now = new Date().getTime();
    }
    return { start: start + shift, stop: stop + shift, now: now + shift };
  }

  function programmeWindow(programme) {
    var source = (programme && typeof programme === 'object') ? programme : {};
    var start = numberOrNull(source.start);
    if (start === null) {
      return null;
    }
    var stop = numberOrNull(source.stop);
    if (stop === null || stop < start) {
      stop = start;
    }
    return { start: start, stop: stop, source: source };
  }

  function applyTemplate(template, channel, programme, opts) {
    try {
      var text = toText(template);
      if (!text) {
        return '';
      }
      var span = programmeWindow(programme);
      if (!span) {
        return '';
      }
      var corrected = correctedWindow(channel, opts, span.start, span.stop);
      return expandTemplate(text, isChannel(channel) ? channel : {}, corrected, span.source);
    } catch (error) {
      return '';
    }
  }

  function build(channel, programme, opts) {
    try {
      if (!isChannel(channel)) {
        return '';
      }
      var span = programmeWindow(programme);
      if (!span) {
        return '';
      }
      var normalized = declaredMode(channel);
      if (!normalized) {
        return '';
      }
      var kind = trimText(channel.catchup).toLowerCase();
      var xtream = kind === 'xc' || kind === 'xtream';
      var source = trimText(channel.catchupSource);
      var usable = usableSource(channel);
      var live = liveUrl(channel);
      var base = usable || live;
      var template = '';
      if (normalized === 'default') {
        template = source;
      } else if (normalized === 'vod') {
        template = source || trimText(span.source.catchupId);
      } else if (normalized === 'append') {
        if (!source || !live) {
          return '';
        }
        template = appendSuffix(live, source);
      } else if (normalized === 'shift') {
        if (!base) {
          return '';
        }
        template = addQuery(base, 'utc={utc}&lutc={lutc}');
      } else if (normalized === 'archive') {
        if (!base) {
          return '';
        }
        template = addQuery(base, 'archive={utc}&archive_end={utcend}');
      } else if (normalized === 'timeshift') {
        if (!base) {
          return '';
        }
        template = addQuery(base, 'timeshift={utc}&timenow={lutc}');
      } else if (normalized === 'flussonic-hls') {
        if (!base || !flussonicKind(base)) {
          return '';
        }
        template = replaceLastSegment(base, hlsArchiveName);
      } else if (normalized === 'flussonic-dash') {
        if (!base || !flussonicKind(base)) {
          return '';
        }
        template = replaceLastSegment(base, function () {
          return 'archive-{utc}-{duration}.mpd';
        });
      } else if (normalized === 'flussonic-ts') {
        if (!base || !flussonicKind(base)) {
          return '';
        }
        template = replaceLastSegment(base, function () {
          return 'archive-{utc}-{duration}.ts';
        });
      } else {
        return '';
      }
      if (!template) {
        return '';
      }
      var corrected = correctedWindow(channel, opts, span.start, span.stop);
      var expanded = xtream
        ? expandXtreamTemplate(template, channel, corrected)
        : expandTemplate(template, channel, corrected, span.source);
      var url = trimText(expanded);
      if (!URL_SCHEME.test(url) || url.indexOf('{') >= 0 || url.indexOf('}') >= 0) {
        return '';
      }
      return url;
    } catch (error) {
      return '';
    }
  }

  root.OrbitCatchup = {
    available: available,
    mode: mode,
    build: build,
    formatStamp: formatStamp,
    durationSec: durationSec,
    applyTemplate: applyTemplate
  };
}(typeof window !== 'undefined' ? window : this));
