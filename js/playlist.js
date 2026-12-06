/*
 * js/playlist.js — Orbit IPTV: M3U parsing and stream resolution.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * CHANNEL MODEL (every field is always present after normalizeChannel):
 *
 *   {
 *     id:         'ntv',                          // stable slug, unique inside one parseM3U list
 *     num:        1,                              // 1-based position in the parsed list
 *     name:       'НТВ (HD)',                     // display title, never ''
 *     logo:       'https://iptvx.one/picons/ntv.png',              // '' when no tvg-logo
 *     group:      'Общественные',                                  // '' when no group-title
 *     background: 'assets/backgrounds/ntv.jpg',                    // '' until js/channels.js sets it
 *     streams:    { '1080': 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8',   // quality -> URL
 *                   '720':  'https://cdn.ntv.ru/ntv0_foreign/mono.m3u8' },
 *     mp4:        'https://example.com/movie.mp4',                 // '' when no direct file
 *
 *     // catch-up and M3U extensions (always present, safe defaults)
 *     tvgId:      'ntv',                          // raw tvg-id, '' when absent
 *     tvgName:    'НТВ HD',                       // raw tvg-name, '' when absent
 *     tvgChno:    1,                              // tvg-chno as int >= 0, 0 = not set
 *     tvgRec:     7,                              // tvg-rec archive days, 0 = none
 *     catchup:    'append',                       // catch-up type, lowercase, '' = none
 *     catchupSource: '?utc={utc}&lutc={lutc}',    // catchup-source template/suffix
 *     catchupDays: 7,                             // catchup-days window, 0 = none
 *     catchupEnable: '0',                         // catchup-enable, '' = not set
 *     catchupTime: 86400,                         // catchup-time SECONDS, 0 = none
 *     catchupCorrection: -150,                    // MINUTES added to archive times
 *     timeshift:  '3',                            // timeshift attribute as written
 *     userAgent:  'VLC/3.0.20',                   // #EXTVLCOPT:http-user-agent
 *     referrer:   'https://provider.example/'     // #EXTVLCOPT:http-referrer
 *   }
 *
 * catchup-correction is written by providers in HOURS (lennylxx, ottplay-core:
 * "hours added to every time in the URL", e.g. -2.5); the channel model keeps
 * it in minutes so half-hours stay integral. A junk value becomes 0. tvgChno,
 * tvgRec, catchupDays and catchupTime are ints >= 0: junk or negative input
 * becomes 0.
 * timeshift is kept as text because providers use it both for archive days
 * and, rarely, for signed hour offsets.
 *
 * Stream keys are decimal strings. '1080', '720' and '480' are the qualities the
 * UI asks for; any other number a list may use (e.g. '240') is kept as its own
 * key. The key '0' holds a stream whose quality cannot be read from the title or
 * the URL ("AUTO").
 *
 * normalizeChannel(raw, index) accepts an optional raw.quality hint (720 or
 * '720') for a raw.url; the hint wins over the title and the URL when the stream
 * key is chosen. Its id is a slug of raw.id, else of the name; two calls with the
 * same name derive the same id, so uniqueness across a list is the caller's job
 * (parseM3U assigns unique ids to the rows it returns).
 *
 * resolveStream(channel, quality) picks, in this order: the exact quality, the
 * closest (highest) quality below the request, then the closest (lowest) quality
 * above the request so a 480p request on a 720p/1080p channel plays 720p instead
 * of burning 1080p bandwidth. When nothing matches a numeric request the '0'
 * stream is used. fellTo is true whenever the used key is not the requested one.
 * A channel with no usable stream resolves to null; nothing in this file throws.
 *
 * parseM3U(text) accepts CRLF or LF, strips a UTF-8 BOM, ignores blank lines and
 * '#' comments, and reads '#' + EXTINF attributes (tvg-id, tvg-logo, group-title,
 * tvg-name, tvg-chno, tvg-rec, catchup, catchup-type, catchup-source,
 * catchup-days, catchup-enable, catchup-time, catchup-correction, timeshift)
 * quoted with ' or " in any order.
 * The display title is everything after the first comma that is outside quotes,
 * so titles may contain commas. #EXTGRP:<group> fills the group of the pending
 * channel when it has no group-title. #EXTVLCOPT:http-user-agent=... and
 * #EXTVLCOPT:http-referrer=... (also http-referer) belong to the next channel:
 * they are read before or after its #EXTINF and cleared once it is stored.
 * A URL line with no preceding #EXTINF becomes a channel named after the URL
 * file name without its extension. Lines that cannot be understood are skipped.
 *
 * Exact duplicate rows (same tvg-id, name, URL and readable quality) are kept
 * once. Rows that share a tvg-id and each carry a distinct readable quality are
 * folded into one channel: its streams map quality -> URL and its url keeps the
 * first row's address. Every row gets a stable id: the tvg-id slug, else the name
 * slug, made unique inside the list with a -2, -3 suffix.
 *
 * A Kodi-style URL suffix ("http://h/live.ts|User-Agent=VLC/3.0&Referer=...")
 * is not part of the address: it is split off, User-Agent and Referer/referrer
 * become the channel's userAgent/referrer, and every other suffix option is
 * dropped, so video.src never receives the '|' tail.
 *
 * fallbackMp4(channel) returns the channel's direct .mp4 URL or null.
 * describeChannelForBanner(channel, quality) returns the banner strings:
 *   { number: '1', name: 'НТВ (HD)', qualityLabel: '1080p', subtitle: 'Общественные' }
 * qualityLabel is 'OFFLINE' when no stream resolves; a numeric quality prints as
 * '<n>p' (1080p, 720p, 240p...), and 'AUTO' only when the used stream has no
 * readable quality. subtitle adds ' · авто <label>' when the requested quality
 * was not available.
 */
(function (root) {
  'use strict';

  var UNKNOWN_QUALITY = '0';
  var QUALITY_LABELS = { '1080': '1080p', '720': '720p', '480': '480p' };
  var URL_PATTERN = /^(?:https?|rtmpe?|rtsp|udp|rtp|mmsh?|icy|plugin|file):/i;
  var MP4_PATTERN = /\.mp4(?:[?#]|$)/i;
  var QUALITY_HINT = /(?:^|[^0-9])(1080|720|480)(?:[^0-9]|$)/;
  var ATTRIBUTE_KEY_CHAR = /[A-Za-z0-9_.\-]/;
  var SPACE_CHAR = /\s/;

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

  // Counts (tvg-chno, tvg-rec, catchup-days) are ints >= 0; junk and negative
  // input mean "not set".
  function toCount(value) {
    var number = parseInt(toText(value), 10);
    if (isNaN(number) || number < 0) {
      return 0;
    }
    return number;
  }

  // Providers write catchup-correction in hours (lennylxx catchup-url.ts,
  // ottplay-core Archive.kt: "hours added to every time in the URL", e.g.
  // -2.5). The model keeps minutes so half-hours survive as integers.
  function toCorrectionMinutes(value) {
    var hours = parseFloat(toText(value).replace(',', '.'));
    if (isNaN(hours) || !isFinite(hours)) {
      return 0;
    }
    return Math.round(hours * 60);
  }

  function normalizeCatchup(value) {
    return trimText(value).toLowerCase();
  }

  // Kodi-style URL suffix: "http://host/live.ts|User-Agent=VLC&Referer=http://x/".
  // The suffix is not part of the URL (video.src must never see it); known
  // options are lifted into userAgent/referrer, every other option is dropped.
  function splitUrlOptions(value) {
    var text = trimText(value);
    var result = { url: text, userAgent: '', referrer: '' };
    var pipe = text.indexOf('|');
    var options;
    var index;
    var equals;
    var key;
    var optionValue;
    if (pipe < 0) {
      return result;
    }
    result.url = trimText(text.slice(0, pipe));
    options = text.slice(pipe + 1).split('&');
    for (index = 0; index < options.length; index++) {
      equals = options[index].indexOf('=');
      if (equals < 0) {
        continue;
      }
      key = trimText(options[index].slice(0, equals)).toLowerCase();
      optionValue = trimText(options[index].slice(equals + 1));
      if (optionValue.length >= 2 &&
          ((optionValue.charAt(0) === '"' && optionValue.charAt(optionValue.length - 1) === '"') ||
            (optionValue.charAt(0) === "'" && optionValue.charAt(optionValue.length - 1) === "'"))) {
        optionValue = optionValue.slice(1, optionValue.length - 1);
      }
      if (key === 'user-agent' || key === 'useragent' || key === 'ua') {
        result.userAgent = optionValue;
      } else if (key === 'referer' || key === 'referrer') {
        result.referrer = optionValue;
      }
    }
    return result;
  }

  // Only absolute, playable URLs are accepted; anything else is treated as absent.
  // A Kodi-style option suffix is stripped here too, so no caller can hand
  // "...live.ts|User-Agent=..." to video.src.
  function usableUrl(value) {
    var url = splitUrlOptions(value).url;
    if (!url || !URL_PATTERN.test(url)) {
      return '';
    }
    return url;
  }

  // trimText already strips U+FEFF from the first line; this handles the three
  // Latin-1 bytes an ISO-8859-1 decode leaves in front of a UTF-8 BOM.
  function stripBom(text) {
    if (text.slice(0, 3) === '\u00EF\u00BB\u00BF') {
      return text.slice(3);
    }
    return text;
  }

  function slugify(value) {
    return trimText(value)
      .toLowerCase()
      .replace(/[^a-z0-9\u0400-\u04FF]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  function fileNameChannelName(url) {
    var clean = toText(url).replace(/[?#].*$/, '');
    var slash = clean.lastIndexOf('/');
    var base = slash < 0 ? clean : clean.slice(slash + 1);
    var dot = base.lastIndexOf('.');
    if (dot > 0) {
      base = base.slice(0, dot);
    }
    base = base.replace(/[_+]+/g, ' ');
    return trimText(base);
  }

  // Attribute scanner: one left-to-right pass over the attribute region, so a
  // hostile #EXTINF with a long run of key characters costs O(n). The previous
  // greedy regex was O(n^2) there: it consumed the whole key run, backtracked
  // looking for '=' at every position, and then retried from every start.
  // Keys are [A-Za-z0-9_.-]+; a value is "double", 'single' or bare. A quote
  // opens a quoted value only at the start of the value, so an apostrophe in a
  // bare value (tvg-id=it's) stays inside that value.
  function parseAttributes(text) {
    var attributes = {};
    var body = toText(text);
    var length = body.length;
    var index = 0;
    var keyStart;
    var key;
    var valueStart;
    var value;
    var close;
    var character;
    while (index < length) {
      character = body.charAt(index);
      if (SPACE_CHAR.test(character)) {
        index++;
        continue;
      }
      keyStart = index;
      while (index < length && ATTRIBUTE_KEY_CHAR.test(body.charAt(index))) {
        index++;
      }
      if (index === keyStart) {
        index++;
        continue;
      }
      key = body.slice(keyStart, index).toLowerCase();
      while (index < length && SPACE_CHAR.test(body.charAt(index))) {
        index++;
      }
      if (body.charAt(index) !== '=') {
        continue;
      }
      index++;
      while (index < length && SPACE_CHAR.test(body.charAt(index))) {
        index++;
      }
      character = body.charAt(index);
      if (character === '"' || character === "'") {
        close = body.indexOf(character, index + 1);
        if (close < 0) {
          value = body.slice(index + 1);
          index = length;
        } else {
          value = body.slice(index + 1, close);
          index = close + 1;
        }
      } else {
        valueStart = index;
        while (index < length && !SPACE_CHAR.test(body.charAt(index))) {
          index++;
        }
        value = body.slice(valueStart, index);
      }
      attributes[key] = value;
    }
    return attributes;
  }

  // Splits the part after "#EXTINF:" into "attributes" and "title".
  // The first comma outside a quoted value ends the attribute block; everything
  // after it (commas included) is the title. A quote opens a quoted value only
  // right after '=' (spaces allowed), so an apostrophe inside a bare value such
  // as tvg-id=it's does not start a quote and swallow the title.
  function splitExtinf(body) {
    var length = body.length;
    var index = 0;
    var quote = '';
    var waitingForValue = false;
    var inBareValue = false;
    var character;
    while (index < length) {
      character = body.charAt(index);
      if (quote) {
        if (character === quote) {
          quote = '';
        }
        index++;
        continue;
      }
      if (waitingForValue) {
        if (SPACE_CHAR.test(character)) {
          index++;
          continue;
        }
        waitingForValue = false;
        if (character === ',') {
          return { attributes: body.slice(0, index), title: body.slice(index + 1) };
        }
        if (character === '"' || character === "'") {
          quote = character;
          index++;
          continue;
        }
        inBareValue = true;
        index++;
        continue;
      }
      if (inBareValue) {
        if (character === ',') {
          return { attributes: body.slice(0, index), title: body.slice(index + 1) };
        }
        if (SPACE_CHAR.test(character)) {
          inBareValue = false;
        }
        index++;
        continue;
      }
      if (character === '=') {
        waitingForValue = true;
        index++;
        continue;
      }
      if (character === ',') {
        return { attributes: body.slice(0, index), title: body.slice(index + 1) };
      }
      index++;
    }
    return { attributes: body, title: '' };
  }

  function readExtinf(line) {
    var colon = line.indexOf(':');
    var body = colon < 0 ? '' : line.slice(colon + 1);
    var parts = splitExtinf(body);
    var attributes = parseAttributes(parts.attributes);
    var title = trimText(parts.title);
    var catchup = attributes['catchup'];
    if (catchup === undefined || catchup === '') {
      catchup = attributes['catchup-type'];
    }
    if (!title) {
      title = trimText(attributes['tvg-name']);
    }
    return {
      name: title,
      logo: trimText(attributes['tvg-logo']),
      group: trimText(attributes['group-title']),
      tvgId: trimText(attributes['tvg-id']),
      tvgName: trimText(attributes['tvg-name']),
      tvgChno: toCount(attributes['tvg-chno']),
      tvgRec: toCount(attributes['tvg-rec']),
      catchup: normalizeCatchup(catchup),
      catchupSource: trimText(attributes['catchup-source']),
      catchupDays: toCount(attributes['catchup-days']),
      /* catchup-enable="0" гасит архив даже при объявленных атрибутах,
         catchup-time задаёт окно в секундах (js/catchup.js). */
      catchupEnable: normalizeCatchup(attributes['catchup-enable']),
      catchupTime: toCount(attributes['catchup-time']),
      catchupCorrection: toCorrectionMinutes(attributes['catchup-correction']),
      timeshift: trimText(attributes['timeshift'])
    };
  }

  // #EXTVLCOPT:http-user-agent=... / #EXTVLCOPT:http-referrer=...
  function readExtvlcopt(line) {
    var body = line.slice('#EXTVLCOPT'.length);
    if (body.charAt(0) === ':') {
      body = body.slice(1);
    }
    var equals = body.indexOf('=');
    if (equals < 0) {
      return null;
    }
    return {
      key: trimText(body.slice(0, equals)).toLowerCase(),
      value: trimText(body.slice(equals + 1))
    };
  }

  // #EXTGRP:<group>
  function readExtgrp(line) {
    var body = line.slice('#EXTGRP'.length);
    if (body.charAt(0) === ':') {
      body = body.slice(1);
    }
    return trimText(body);
  }

  function channelFromPending(pending, url, options) {
    var source = pending || {};
    return {
      name: source.name || fileNameChannelName(url),
      url: url,
      logo: source.logo || '',
      group: source.group || '',
      tvgId: source.tvgId || '',
      tvgName: source.tvgName || '',
      tvgChno: source.tvgChno || 0,
      tvgRec: source.tvgRec || 0,
      catchup: source.catchup || '',
      catchupSource: source.catchupSource || '',
      catchupDays: source.catchupDays || 0,
      catchupEnable: source.catchupEnable || '',
      catchupTime: source.catchupTime || 0,
      catchupCorrection: source.catchupCorrection || 0,
      timeshift: source.timeshift || '',
      userAgent: options.userAgent,
      referrer: options.referrer
    };
  }

  // Quality a row advertises: from its title first, then from its URL.
  function rowQuality(row) {
    return detectQuality(row.name) || detectQuality(row.url) || UNKNOWN_QUALITY;
  }

  // A row is an exact duplicate only when tvg-id, name, URL and readable quality
  // all match. Same-id rows with a different quality or URL survive: they are
  // the multi-quality form folded by mergeQualityRows.
  function dedupeChannels(rows) {
    var result = [];
    var seen = {};
    var index;
    var row;
    var key;
    for (index = 0; index < rows.length; index++) {
      row = rows[index];
      key = row.tvgId + '\u0001' + row.name + '\u0001' + row.url + '\u0001' + rowQuality(row);
      if (hasOwn(seen, key)) {
        continue;
      }
      seen[key] = true;
      result.push(row);
    }
    return result;
  }

  function copyChannel(row) {
    var copy = {};
    var key;
    for (key in row) {
      if (hasOwn(row, key)) {
        copy[key] = row[key];
      }
    }
    return copy;
  }

  // Rows that share a tvg-id and each advertise a distinct readable quality are
  // one channel with several streams (sample.m3u: "one #EXTINF row per quality").
  // Folding is all-or-nothing per tvg-id: when any row of the group has no
  // readable quality or repeats one, every row of it stays a channel of its own,
  // so nothing is dropped. The merged channel keeps the first row's fields; its
  // streams map every quality to its URL.
  function mergeQualityRows(rows) {
    var groups = {};
    var result = [];
    var index;
    var row;
    var group;
    var quality;
    var key;
    var merged;
    for (index = 0; index < rows.length; index++) {
      row = rows[index];
      if (!row.tvgId) {
        continue;
      }
      if (!hasOwn(groups, row.tvgId)) {
        groups[row.tvgId] = { count: 0, merge: true, streams: {}, first: index };
      }
      group = groups[row.tvgId];
      group.count++;
      quality = rowQuality(row);
      if (quality === UNKNOWN_QUALITY || hasOwn(group.streams, quality)) {
        group.merge = false;
      } else {
        group.streams[quality] = row.url;
      }
    }
    for (key in groups) {
      if (hasOwn(groups, key) && groups[key].count < 2) {
        groups[key].merge = false;
      }
    }
    for (index = 0; index < rows.length; index++) {
      row = rows[index];
      if (!row.tvgId) {
        result.push(row);
        continue;
      }
      group = groups[row.tvgId];
      if (!group.merge) {
        result.push(row);
        continue;
      }
      if (group.first === index) {
        merged = copyChannel(row);
        merged.streams = group.streams;
        result.push(merged);
      }
    }
    return result;
  }

  // Stable ids: tvg-id slug first, then the name slug, made unique inside this
  // list with a -2, -3 suffix. The same playlist therefore yields the same ids on
  // every load (the app-side 'pl'+counter scheme shifted them on reload).
  function assignChannelIds(rows) {
    var used = {};
    var index;
    var row;
    var base;
    var candidate;
    var suffix;
    for (index = 0; index < rows.length; index++) {
      row = rows[index];
      base = slugify(row.tvgId) || slugify(row.name) || ('channel-' + (index + 1));
      candidate = base;
      suffix = 2;
      while (hasOwn(used, candidate)) {
        candidate = base + '-' + suffix;
        suffix++;
      }
      used[candidate] = true;
      row.id = candidate;
    }
    return rows;
  }

  function finishRows(rows) {
    return assignChannelIds(mergeQualityRows(dedupeChannels(rows)));
  }

  function parseM3U(text) {
    var rows = [];
    var lines;
    var pending = null;
    var options = { userAgent: '', referrer: '' };
    var urlInfo;
    var index;
    try {
      if (typeof text !== 'string' || !text) {
        return rows;
      }
      lines = stripBom(text).split(/\r\n|\r|\n/);
      for (index = 0; index < lines.length; index++) {
        try {
          var line = trimText(lines[index]);
          if (!line) {
            continue;
          }
          if (line.charAt(0) === '#') {
            if (line.slice(0, 7).toUpperCase() === '#EXTINF') {
              pending = readExtinf(line);
            } else if (line.slice(0, 10).toUpperCase() === '#EXTVLCOPT') {
              var option = readExtvlcopt(line);
              if (option) {
                if (option.key === 'http-user-agent') {
                  options.userAgent = option.value;
                } else if (option.key === 'http-referrer' || option.key === 'http-referer') {
                  options.referrer = option.value;
                }
              }
            } else if (line.slice(0, 7).toUpperCase() === '#EXTGRP') {
              var group = readExtgrp(line);
              if (pending && !pending.group && group) {
                pending.group = group;
              }
            }
            continue;
          }
          urlInfo = splitUrlOptions(line);
          if (urlInfo.url && URL_PATTERN.test(urlInfo.url)) {
            rows.push(channelFromPending(pending, urlInfo.url, {
              userAgent: urlInfo.userAgent || options.userAgent,
              referrer: urlInfo.referrer || options.referrer
            }));
            pending = null;
            options.userAgent = '';
            options.referrer = '';
          }
        } catch (lineError) {
          pending = null;
        }
      }
    } catch (parseError) {
      return finishRows(rows);
    }
    return finishRows(rows);
  }

  function detectQuality(value) {
    var match = QUALITY_HINT.exec(toText(value));
    if (!match) {
      return '';
    }
    return match[1];
  }

  function qualityKey(value) {
    if (value === null || value === undefined || value === '') {
      return '';
    }
    var text = trimText(value);
    if (!/^[0-9]+$/.test(text)) {
      return '';
    }
    return String(parseInt(text, 10));
  }

  function qualityNumber(value) {
    var key = qualityKey(value);
    if (!key) {
      return 0;
    }
    return parseInt(key, 10);
  }

  function normalizeStreams(source) {
    var streams = {};
    var declared = source.streams;
    var key;
    var url;
    var quality;
    if (declared && typeof declared === 'object') {
      for (key in declared) {
        if (!hasOwn(declared, key)) {
          continue;
        }
        url = usableUrl(declared[key]);
        if (!url) {
          continue;
        }
        quality = qualityKey(key);
        if (!quality) {
          quality = UNKNOWN_QUALITY;
        }
        if (!hasOwn(streams, quality)) {
          streams[quality] = url;
        }
      }
    }
    url = usableUrl(source.url);
    if (url) {
      quality = qualityKey(source.quality) ||
        detectQuality(source.name) ||
        detectQuality(url) ||
        UNKNOWN_QUALITY;
      if (!hasOwn(streams, quality)) {
        streams[quality] = url;
      }
    }
    return streams;
  }

  function normalizeChannel(raw, idx) {
    var source = (raw && typeof raw === 'object') ? raw : {};
    var num = toInt(source.num, toInt(idx, 0) + 1);
    if (num <= 0) {
      num = toInt(idx, 0) + 1;
    }
    var name = trimText(source.name) || 'Channel';
    var id = trimText(source.id) || slugify(name) || 'channel-' + num;
    var logo = trimText(source.logo);
    var group = trimText(source.group);
    var background = trimText(source.background);
    var streams = normalizeStreams(source);
    var mp4 = usableUrl(source.mp4);
    var tvgId = trimText(source.tvgId);
    var tvgName = trimText(source.tvgName);
    var tvgChno = toCount(source.tvgChno);
    var tvgRec = toCount(source.tvgRec);
    var catchup = normalizeCatchup(source.catchup);
    var catchupSource = trimText(source.catchupSource);
    var catchupDays = toCount(source.catchupDays);
    var catchupEnable = normalizeCatchup(source.catchupEnable);
    var catchupTime = toCount(source.catchupTime);
    var catchupCorrection = toInt(source.catchupCorrection, 0);
    var timeshift = trimText(source.timeshift);
    var userAgent = trimText(source.userAgent);
    var referrer = trimText(source.referrer);
    if (!mp4) {
      var key;
      for (key in streams) {
        if (hasOwn(streams, key) && MP4_PATTERN.test(streams[key])) {
          mp4 = streams[key];
          break;
        }
      }
    }
    return {
      id: id,
      num: num,
      name: name,
      logo: logo,
      group: group,
      background: background,
      streams: streams,
      mp4: mp4,
      tvgId: tvgId,
      tvgName: tvgName,
      tvgChno: tvgChno,
      tvgRec: tvgRec,
      catchup: catchup,
      catchupSource: catchupSource,
      catchupDays: catchupDays,
      catchupEnable: catchupEnable,
      catchupTime: catchupTime,
      catchupCorrection: catchupCorrection,
      timeshift: timeshift,
      userAgent: userAgent,
      referrer: referrer
    };
  }

  function resolveStream(channel, quality) {
    var numbered = [];
    var unknown = [];
    var requested;
    var key;
    var url;
    var value;
    var index;
    try {
      if (!channel || typeof channel !== 'object') {
        return null;
      }
      var streams = channel.streams;
      if (!streams || typeof streams !== 'object') {
        return null;
      }
      url = usableUrl(channel.url);
      if (url) {
        value = qualityKey(channel.quality) || detectQuality(channel.name) || detectQuality(url) || UNKNOWN_QUALITY;
        if (value === UNKNOWN_QUALITY) {
          unknown.push({ quality: 0, url: url });
        } else {
          numbered.push({ quality: parseInt(value, 10), url: url });
        }
      }
      for (key in streams) {
        if (!hasOwn(streams, key)) {
          continue;
        }
        url = usableUrl(streams[key]);
        if (!url) {
          continue;
        }
        value = qualityKey(key);
        if (!value || value === UNKNOWN_QUALITY) {
          unknown.push({ quality: 0, url: url });
        } else {
          numbered.push({ quality: parseInt(value, 10), url: url });
        }
      }
      if (!numbered.length && !unknown.length) {
        return null;
      }
      numbered.sort(function (a, b) {
        return b.quality - a.quality;
      });
      requested = qualityNumber(quality);
      if (requested > 0) {
        for (index = 0; index < numbered.length; index++) {
          if (numbered[index].quality === requested) {
            return { url: numbered[index].url, quality: requested, fellTo: false };
          }
        }
        for (index = 0; index < numbered.length; index++) {
          if (numbered[index].quality < requested) {
            return { url: numbered[index].url, quality: numbered[index].quality, fellTo: true };
          }
        }
        for (index = numbered.length - 1; index >= 0; index--) {
          if (numbered[index].quality > requested) {
            return { url: numbered[index].url, quality: numbered[index].quality, fellTo: true };
          }
        }
      }
      if (numbered.length) {
        return { url: numbered[0].url, quality: numbered[0].quality, fellTo: requested > 0 };
      }
      return { url: unknown[0].url, quality: 0, fellTo: requested > 0 };
    } catch (resolveError) {
      return null;
    }
  }

  function fallbackMp4(channel) {
    if (!channel || typeof channel !== 'object') {
      return null;
    }
    var url = usableUrl(channel.mp4);
    return url || null;
  }

  // '1080p' / '720p' / '480p' keep their map entries; any other numeric quality
  // (a provider's 240p stream, a 480 -> 240 fallback) prints as '<n>p'. 'AUTO'
  // is reserved for the '0' key: a stream with no readable quality.
  function qualityLabelFor(value) {
    var key = qualityKey(value);
    if (!key || key === UNKNOWN_QUALITY) {
      return 'AUTO';
    }
    if (hasOwn(QUALITY_LABELS, key)) {
      return QUALITY_LABELS[key];
    }
    return key + 'p';
  }

  function describeChannelForBanner(channel, quality) {
    var source = (channel && typeof channel === 'object') ? channel : {};
    var resolved = resolveStream(source, quality);
    var name = trimText(source.name) || 'Channel';
    var group = trimText(source.group);
    var requested = qualityNumber(quality);
    var label = resolved ? qualityLabelFor(resolved.quality) : 'OFFLINE';
    var subtitle = group || 'Без группы';
    if (resolved && resolved.fellTo && requested > 0) {
      subtitle = subtitle + (label === 'AUTO' ? ' · авто' : ' · авто ' + label);
    }
    if (!resolved && fallbackMp4(source)) {
      subtitle = subtitle + ' · MP4';
    }
    return {
      number: String(toInt(source.num, 0)),
      name: name,
      qualityLabel: label,
      subtitle: subtitle
    };
  }

  root.OrbitPlaylist = {
    parseM3U: parseM3U,
    normalizeChannel: normalizeChannel,
    resolveStream: resolveStream,
    fallbackMp4: fallbackMp4,
    describeChannelForBanner: describeChannelForBanner
  };
}(typeof window !== 'undefined' ? window : this));
