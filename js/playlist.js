/*
 * js/playlist.js — Orbit IPTV: M3U parsing and stream resolution.
 * Target: LG webOS 3.0 (Chromium 38). Strict ES5, single global, no dependencies.
 *
 * CHANNEL MODEL (every field is always present after normalizeChannel):
 *
 *   {
 *     id:         'ntv',                          // stable slug, unique per channel
 *     num:        1,                              // 1-based position in the parsed list
 *     name:       'НТВ (HD)',                     // display title, never ''
 *     logo:       'https://iptvx.one/picons/ntv.png',              // '' when no tvg-logo
 *     group:      'Общественные',                                  // '' when no group-title
 *     background: 'assets/backgrounds/ntv.jpg',                    // '' until js/channels.js sets it
 *     streams:    { '1080': 'http://cdn2.ntv.ru/ntv0_hd/playlist.m3u8',   // quality -> URL
 *                   '720':  'https://cdn.ntv.ru/ntv0_foreign/mono.m3u8' },
 *     mp4:        'https://example.com/movie.mp4'                  // '' when no direct file
 *   }
 *
 * Stream keys are decimal strings. '1080', '720' and '480' are the qualities the
 * UI asks for; any other number a list may use (e.g. '240') is kept as its own
 * key. The key '0' holds a stream whose quality cannot be read from the title or
 * the URL ("AUTO").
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
 * tvg-name) quoted with ' or " in any order. The display title is everything
 * after the first comma that is outside quotes, so titles may contain commas.
 * A URL line with no preceding #EXTINF becomes a channel named after the URL
 * file name without its extension. Lines that cannot be understood are skipped.
 *
 * fallbackMp4(channel) returns the channel's direct .mp4 URL or null.
 * describeChannelForBanner(channel, quality) returns the banner strings:
 *   { number: '1', name: 'НТВ (HD)', qualityLabel: '1080p', subtitle: 'Общественные' }
 * qualityLabel is 'OFFLINE' when no stream resolves and 'AUTO' when the used
 * stream carries no readable quality; subtitle adds ' · авто <label>' when the
 * requested quality was not available.
 */
(function (root) {
  'use strict';

  var UNKNOWN_QUALITY = '0';
  var QUALITY_LABELS = { '1080': '1080p', '720': '720p', '480': '480p' };
  var URL_PATTERN = /^(?:https?|rtmpe?|rtsp|udp|rtp|mmsh?|icy|plugin|file):/i;
  var MP4_PATTERN = /\.mp4(?:[?#]|$)/i;
  var QUALITY_HINT = /(?:^|[^0-9])(1080|720|480)(?:[^0-9]|$)/;
  var ATTRIBUTE_PATTERN = /([A-Za-z0-9_.\-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g;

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

  // Only absolute, playable URLs are accepted; anything else is treated as absent.
  function usableUrl(value) {
    var url = trimText(value);
    if (!url || !URL_PATTERN.test(url)) {
      return '';
    }
    return url;
  }

  function stripBom(text) {
    if (text.charAt(0) === '\uFEFF') {
      return text.slice(1);
    }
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

  function parseAttributes(text) {
    var attributes = {};
    var match;
    ATTRIBUTE_PATTERN.lastIndex = 0;
    while ((match = ATTRIBUTE_PATTERN.exec(toText(text))) !== null) {
      var key = match[1].toLowerCase();
      var value = '';
      if (match[2] !== undefined) {
        value = match[2];
      } else if (match[3] !== undefined) {
        value = match[3];
      } else {
        value = match[4];
      }
      attributes[key] = value;
    }
    return attributes;
  }

  // Splits the part after "#EXTINF:" into "attributes" and "title".
  // The first comma outside quotes ends the attribute block; everything after it
  // (commas included) is the title.
  function splitExtinf(body) {
    var quote = '';
    var index;
    var character;
    for (index = 0; index < body.length; index++) {
      character = body.charAt(index);
      if (quote) {
        if (character === quote) {
          quote = '';
        }
      } else if (character === '"' || character === "'") {
        quote = character;
      } else if (character === ',') {
        return { attributes: body.slice(0, index), title: body.slice(index + 1) };
      }
    }
    return { attributes: body, title: '' };
  }

  function readExtinf(line) {
    var colon = line.indexOf(':');
    var body = colon < 0 ? '' : line.slice(colon + 1);
    var parts = splitExtinf(body);
    var attributes = parseAttributes(parts.attributes);
    var title = trimText(parts.title);
    if (!title) {
      title = trimText(attributes['tvg-name']);
    }
    return {
      name: title,
      logo: trimText(attributes['tvg-logo']),
      group: trimText(attributes['group-title']),
      tvgId: trimText(attributes['tvg-id'])
    };
  }

  function parseM3U(text) {
    var channels = [];
    var lines;
    var pending = null;
    var index;
    try {
      if (typeof text !== 'string' || !text) {
        return channels;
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
            }
            continue;
          }
          if (URL_PATTERN.test(line)) {
            if (pending) {
              channels.push({
                name: pending.name || fileNameChannelName(line),
                url: line,
                logo: pending.logo,
                group: pending.group,
                tvgId: pending.tvgId
              });
            } else {
              channels.push({
                name: fileNameChannelName(line),
                url: line,
                logo: '',
                group: '',
                tvgId: ''
              });
            }
            pending = null;
          }
        } catch (lineError) {
          pending = null;
        }
      }
    } catch (parseError) {
      return channels;
    }
    return channels;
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
      mp4: mp4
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

  function qualityLabelFor(value) {
    if (hasOwn(QUALITY_LABELS, String(value))) {
      return QUALITY_LABELS[String(value)];
    }
    return 'AUTO';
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
