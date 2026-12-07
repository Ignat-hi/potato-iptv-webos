/*
 * Copyright Brightcove, Inc. (videojs/m3u8-parser)
 * Copyright 2026 lennylxx (lennylxx/webos-iptv-player)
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
 * ES5-перевод и доработка для Potato IPTV. Файл ИЗМЕНЁН относительно
 * оригиналов:
 *   - videojs/m3u8-parser @ b0cbc6d9a565b5d0137c806aa6172350c5d339c4,
 *     src/parse-stream.js — attributeSeparator()/parseAttributes(), ветки
 *     #EXT-X-MAP, #EXT-X-STREAM-INF, #EXT-X-MEDIA, #EXT-X-VERSION;
 *     src/line-stream.js — построчное чтение;
 *   - lennylxx/webos-iptv-player @ da0497183e7949eaa5bb7b90b79c0d6db22c175e,
 *     src/utils/stream-info.ts — parseVariants(), реестр CODECS,
 *     resolutionBadge(); src/utils/video-quality.ts — qualityTiers(),
 *     tierIndex().
 * Отличия от оригиналов: TypeScript → strict ES5; класс Stream и
 * Stream-обёртки не портированы; добавлены проверки совместимости с нативным
 * HLS webOS 3.0 (#EXT-X-MAP/fMP4, .m4s, отдельные EXT-X-MEDIA audio-группы,
 * VERSION > 3), разрешение относительных URI, XHR-preflight с таймаутом,
 * кеш по ключу канала и встроенный самотест.
 * Полный текст лицензии — licenses/Apache-2.0.txt; уведомления —
 * THIRD_PARTY_NOTICES.md и docs/research/port-notices/hlsprobe.md.
 */

/*
 * js/hlsprobe.js — Orbit IPTV: preflight HLS-мастера и выбор варианта для
 * нативного <video> webOS 3.0 (Chromium 38). Strict ES5, один глобал,
 * без зависимостей.
 *
 * API (window.OrbitHlsProbe):
 *
 *   parseAttributes(text) -> { KEY: 'value' }
 *       Сканер атрибутов HLS: запятые внутри кавычек не разделяют пары.
 *
 *   parsePlaylist(text, baseUrl) -> manifest
 *       { kind: 'master'|'media'|'unknown', version, hls, map,
 *         mediaGroups: [...], variants: [...], extinfCount, segmentCount,
 *         hasM4s }
 *       Вариант: { index, uri, url, bandwidth, averageBandwidth, rate,
 *       width, height, frameRate, videoRange, audio, videoCodec, audioCodec,
 *       rejected, reason }. Варианты с AUDIO="...", без URI и с .m4s
 *       помечаются rejected сразу.
 *
 *   classify(text) -> 'master'|'media'|'unknown'
 *
 *   resolveUri(uri, baseUrl) -> string
 *       Абсолютные, корневые ('/x'), протокол-относительные ('//x') и
 *       относительные ('../x') URI; query/fragment сохраняются.
 *
 *   rankVariants(variants) -> [...]
 *       Только не-rejected, по убыванию AVERAGE-BANDWIDTH || BANDWIDTH,
 *       при равенстве — выше RESOLUTION, затем порядок в манифесте.
 *
 *   bestVariant(variants) -> variant|null
 *
 *   qualityTiers(variants) -> [ { index, width, height, bandwidth,
 *       averageBandwidth, rate, label, tier } ]
 *       Видео-варианты с ненулевым rate, по одному на rate, по возрастанию.
 *       Подпись/тир — resolutionBadge(); без RESOLUTION подписи нет.
 *
 *   tierIndex(rule, tiers) -> number
 *       rule: {kind:'lowest'} | {kind:'tier', height, bandwidth} |
 *       {kind:'highest'} (как в lennylxx: 'highest' -> -1).
 *
 *   resolutionBadge(height) -> { label, tier } | null
 *       null без RESOLUTION; 4K/1080p/720p/SD, тиры uhd/fhd/hd/sd.
 *
 *   validateMedia(text, url) -> { ok, reason, version, manifest }
 *       Причины отказа: 'not-hls', 'is-master', 'not-media', 'ext-x-map',
 *       'm4s', 'version' (VERSION > 3), 'no-segments'.
 *
 *   probe(url, options, callback) -> result
 *       options: {
 *         xhr(url, done) — инъекция для тестов; done(error, body, status,
 *                          finalUrl). По умолчанию XMLHttpRequest;
 *         timeout — мс на запрос, по умолчанию 8000;
 *         key — ключ кеша (обычно id канала); строка как cache — тоже ключ;
 *         cache: false — не читать и не писать кеш; объект с get/set —
 *                внешнее хранилище;
 *         force: true — перечитать, минуя кеш
 *       }
 *       callback получает result:
 *       { ok, url, kind, requestedUrl, finalUrl, version, variants,
 *         mediaGroups, media, tiers, best, reasons, error, fromCache }
 *       url непустой ТОЛЬКО у совместимого media-плейлиста: отклонённый
 *       манифест никогда не попадает в <video>. Для мастера пробуются
 *       варианты по убыванию rate, пока один не пройдёт validateMedia.
 *
 *   invalidate(key) / clearCache()
 *       Сброс кеша одного канала / всего кеша.
 *
 * Проверки: node js/hlsprobe.js --self-test
 * Саботаж:  node tests/hlsprobe.test.js ./js/hlsprobe.js --self-test
 */
(function (root) {
  'use strict';

  var DEFAULT_TIMEOUT = 8000;
  var MAX_VERSION = 3;

  var ABSOLUTE_URI = /^[a-z][a-z0-9+.-]*:/i;
  var SCHEME_PREFIX = /^([a-z][a-z0-9+.-]*:)\/\//i;
  var ORIGIN_PATTERN = /^([a-z][a-z0-9+.-]*:\/\/[^/?#]*)([^?#]*)(?:\?[^#]*)?(?:#.*)?$/i;
  var M4S_PATTERN = /\.m4s(?:[?#]|$)/i;
  var RESOLUTION_PATTERN = /(\d+)[xX](\d+)/;
  var ATTRIBUTE_LINE = /([^=]*)=(.*)/;
  var SPACE_EDGES = /^[\s\uFEFF\u00A0]+|[\s\uFEFF\u00A0]+$/g;
  var QUOTE_EDGES = /^['"](.*)['"]$/;

  /* Реестр CODECS из lennylxx stream-info.ts: ключ — первый dot-сегмент
     (RFC 6381), значение — вид дорожки и человекочитаемое имя. */
  var CODECS = {
    avc1: { kind: 'video', name: 'H.264' },
    avc3: { kind: 'video', name: 'H.264' },
    hvc1: { kind: 'video', name: 'HEVC' },
    hev1: { kind: 'video', name: 'HEVC' },
    hevc: { kind: 'video', name: 'HEVC' },
    dvh1: { kind: 'video', name: 'Dolby Vision' },
    dvhe: { kind: 'video', name: 'Dolby Vision' },
    dvav: { kind: 'video', name: 'Dolby Vision' },
    dva1: { kind: 'video', name: 'Dolby Vision' },
    dav1: { kind: 'video', name: 'Dolby Vision' },
    dvc1: { kind: 'video', name: 'Dolby Vision' },
    vvc1: { kind: 'video', name: 'VVC' },
    vvi1: { kind: 'video', name: 'VVC' },
    vp09: { kind: 'video', name: 'VP9' },
    vp9: { kind: 'video', name: 'VP9' },
    vp08: { kind: 'video', name: 'VP8' },
    vp8: { kind: 'video', name: 'VP8' },
    av01: { kind: 'video', name: 'AV1' },
    mp4v: { kind: 'video', name: 'MPEG-4' },
    mp4a: { kind: 'audio', name: 'AAC' },
    'ac-3': { kind: 'audio', name: 'Dolby Digital' },
    'ec-3': { kind: 'audio', name: 'Dolby Digital+' },
    'ac-4': { kind: 'audio', name: 'Dolby AC-4' },
    mlpa: { kind: 'audio', name: 'Dolby TrueHD' },
    opus: { kind: 'audio', name: 'Opus' },
    mp3: { kind: 'audio', name: 'MP3' },
    flac: { kind: 'audio', name: 'FLAC' },
    dtsc: { kind: 'audio', name: 'DTS' },
    dtse: { kind: 'audio', name: 'DTS' }
  };

  var memoryCache = {};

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
    return toText(value).replace(SPACE_EDGES, '');
  }

  function toInt(value, fallback) {
    var number = parseInt(toText(value), 10);
    if (isNaN(number) || !isFinite(number)) {
      return fallback;
    }
    return number;
  }

  function toFloat(value, fallback) {
    var number = parseFloat(toText(value));
    if (isNaN(number) || !isFinite(number)) {
      return fallback;
    }
    return number;
  }

  function splitLines(text) {
    var body = toText(text);
    if (body.slice(0, 3) === '\u00EF\u00BB\u00BF') {
      body = body.slice(3);
    }
    if (body.charCodeAt(0) === 0xFEFF) {
      body = body.slice(1);
    }
    return body.split(/\r\n|\r|\n/);
  }

  /* attributeSeparator()/parseAttributes() из m3u8-parser: значение в
     кавычках может содержать запятые, поэтому строка режется не по ',',
     а по парам key=value. Некорректный хвост без '=' просто пропускается
     (upstream на нём бросил бы TypeError). */
  function attributeSeparator() {
    var key = '[^=]*';
    var value = '"[^"]*"|[^,]*';
    var keyvalue = '(?:' + key + ')=(?:' + value + ')';
    return new RegExp('(?:^|,)(' + keyvalue + ')');
  }

  function parseAttributes(attributes) {
    var result = {};
    var body = toText(attributes);
    var attrs;
    var index;
    var attr;
    var parts;
    var key;
    var value;
    if (!body) {
      return result;
    }
    attrs = body.split(attributeSeparator());
    index = attrs.length;
    while (index--) {
      attr = attrs[index];
      if (attr === '') {
        continue;
      }
      parts = ATTRIBUTE_LINE.exec(attr);
      if (!parts) {
        continue;
      }
      key = trimText(parts[1]);
      value = trimText(parts[2]);
      value = value.replace(QUOTE_EDGES, '$1');
      if (key) {
        result[key] = value;
      }
    }
    return result;
  }

  function attributeValue(attributes, name) {
    var key;
    if (!attributes) {
      return '';
    }
    if (hasOwn(attributes, name)) {
      return attributes[name];
    }
    for (key in attributes) {
      if (hasOwn(attributes, key) && key.toUpperCase() === name.toUpperCase()) {
        return attributes[key];
      }
    }
    return '';
  }

  function fourcc(token) {
    return trimText(token).toLowerCase().split('.')[0];
  }

  function codecEntry(token) {
    var key = fourcc(token);
    if (!key || !hasOwn(CODECS, key)) {
      return null;
    }
    return CODECS[key];
  }

  function splitSuffix(value) {
    var text = toText(value);
    var query = text.indexOf('?');
    var hash = text.indexOf('#');
    var cut = -1;
    var result = { path: text, suffix: '' };
    if (query >= 0) {
      cut = query;
    }
    if (hash >= 0 && (cut < 0 || hash < cut)) {
      cut = hash;
    }
    if (cut >= 0) {
      result.path = text.slice(0, cut);
      result.suffix = text.slice(cut);
    }
    return result;
  }

  function normalizePath(path) {
    var leading = path.charAt(0) === '/';
    var trailing = path.length > 0 && path.charAt(path.length - 1) === '/';
    var parts = path.split('/');
    var stack = [];
    var index;
    var part;
    var result;
    for (index = 0; index < parts.length; index++) {
      part = parts[index];
      if (!part || part === '.') {
        continue;
      }
      if (part === '..') {
        if (stack.length) {
          stack.pop();
        }
        continue;
      }
      stack.push(part);
    }
    result = stack.join('/');
    if (leading) {
      result = '/' + result;
    }
    if (trailing && result.charAt(result.length - 1) !== '/') {
      result = result + '/';
    }
    return result;
  }

  // Относительный URI разрешается от каталога baseUrl; query и fragment
  // относительной части сохраняются, query базового адреса отбрасывается.
  function resolveUri(uri, baseUrl) {
    var text = trimText(uri);
    var base = trimText(baseUrl);
    var scheme = '';
    var originMatch;
    var origin = '';
    var path = '';
    var dir;
    var question;
    var pieces;
    var relative;
    var combined;
    if (!text) {
      return '';
    }
    if (ABSOLUTE_URI.test(text)) {
      return text;
    }
    if (!base) {
      return text;
    }
    if (text.slice(0, 2) === '//') {
      scheme = SCHEME_PREFIX.exec(base);
      return (scheme ? scheme[1] : 'http:') + text;
    }
    originMatch = ORIGIN_PATTERN.exec(base);
    if (originMatch) {
      origin = originMatch[1];
      path = originMatch[2] || '/';
    } else {
      path = base.replace(/#.*$/, '');
      question = path.indexOf('?');
      if (question >= 0) {
        path = path.slice(0, question);
      }
    }
    pieces = splitSuffix(text);
    relative = pieces.path;
    if (relative.charAt(0) === '/') {
      return origin + normalizePath(relative) + pieces.suffix;
    }
    dir = path;
    question = dir.lastIndexOf('/');
    if (question >= 0) {
      dir = dir.slice(0, question + 1);
    } else {
      dir = origin ? '/' : '';
    }
    combined = dir + relative;
    return origin + normalizePath(combined) + pieces.suffix;
  }

  function buildVariant(attributes) {
    var resolution = attributeValue(attributes, 'RESOLUTION');
    var match = RESOLUTION_PATTERN.exec(resolution);
    var bandwidth = toInt(attributeValue(attributes, 'BANDWIDTH'), 0);
    var averageBandwidth = toInt(attributeValue(attributes, 'AVERAGE-BANDWIDTH'), 0);
    var codecs = attributeValue(attributes, 'CODECS');
    var tokens = codecs ? codecs.split(',') : [];
    var videoCodec = '';
    var audioCodec = '';
    var entry;
    var index;
    var token;
    for (index = 0; index < tokens.length; index++) {
      token = trimText(tokens[index]);
      entry = codecEntry(token);
      if (!entry) {
        continue;
      }
      if (entry.kind === 'video' && !videoCodec) {
        videoCodec = token;
      } else if (entry.kind === 'audio' && !audioCodec) {
        audioCodec = token;
      }
    }
    if (bandwidth < 0) {
      bandwidth = 0;
    }
    if (averageBandwidth < 0) {
      averageBandwidth = 0;
    }
    return {
      index: 0,
      uri: '',
      url: '',
      bandwidth: bandwidth,
      averageBandwidth: averageBandwidth,
      rate: averageBandwidth || bandwidth,
      width: match ? toInt(match[1], 0) : 0,
      height: match ? toInt(match[2], 0) : 0,
      frameRate: toFloat(attributeValue(attributes, 'FRAME-RATE'), 0),
      videoRange: trimText(attributeValue(attributes, 'VIDEO-RANGE')).toUpperCase(),
      audio: trimText(attributeValue(attributes, 'AUDIO')),
      videoCodec: videoCodec,
      audioCodec: audioCodec,
      rejected: false,
      reason: ''
    };
  }

  function parseMediaGroup(attributes, baseUrl) {
    var uri = trimText(attributeValue(attributes, 'URI'));
    return {
      type: trimText(attributeValue(attributes, 'TYPE')).toUpperCase(),
      groupId: trimText(attributeValue(attributes, 'GROUP-ID')),
      name: trimText(attributeValue(attributes, 'NAME')),
      language: trimText(attributeValue(attributes, 'LANGUAGE')),
      isDefault: trimText(attributeValue(attributes, 'DEFAULT')).toUpperCase() === 'YES',
      autoselect: trimText(attributeValue(attributes, 'AUTOSELECT')).toUpperCase() === 'YES',
      channels: trimText(attributeValue(attributes, 'CHANNELS')),
      uri: uri,
      url: uri ? resolveUri(uri, baseUrl) : ''
    };
  }

  function finishVariant(manifest, pending, uri, baseUrl) {
    var variant = buildVariant(pending.attributes);
    variant.index = manifest.variants.length;
    variant.uri = trimText(uri);
    variant.url = variant.uri ? resolveUri(variant.uri, baseUrl) : '';
    if (!variant.uri) {
      variant.rejected = true;
      variant.reason = 'no-uri';
    } else if (variant.audio) {
      variant.rejected = true;
      variant.reason = 'ext-x-media';
    } else if (M4S_PATTERN.test(variant.url)) {
      variant.rejected = true;
      variant.reason = 'm4s';
    }
    manifest.variants.push(variant);
  }

  function parsePlaylist(text, baseUrl) {
    var manifest = {
      kind: 'unknown',
      version: 0,
      hls: false,
      map: null,
      mediaGroups: [],
      variants: [],
      extinfCount: 0,
      segmentCount: 0,
      hasM4s: false,
      hasStreamInf: false,
      hasExtinf: false,
      hasTarget: false
    };
    var base = trimText(baseUrl);
    var lines = splitLines(text);
    var pending = null;
    var index;
    var line;
    var upper;
    var colon;
    var attributes;
    for (index = 0; index < lines.length; index++) {
      line = trimText(lines[index]);
      if (!line) {
        continue;
      }
      if (line.charAt(0) !== '#') {
        if (pending) {
          finishVariant(manifest, pending, line, base);
          pending = null;
        } else {
          manifest.segmentCount++;
          if (M4S_PATTERN.test(line)) {
            manifest.hasM4s = true;
          }
        }
        continue;
      }
      upper = line.toUpperCase();
      if (upper.indexOf('#EXTM3U') === 0) {
        manifest.hls = true;
        continue;
      }
      if (upper.indexOf('#EXT-X-STREAM-INF:') === 0) {
        if (pending) {
          finishVariant(manifest, pending, '', base);
        }
        colon = line.indexOf(':');
        attributes = parseAttributes(line.slice(colon + 1));
        pending = { attributes: attributes };
        manifest.hasStreamInf = true;
        continue;
      }
      if (upper.indexOf('#EXT-X-MEDIA:') === 0) {
        colon = line.indexOf(':');
        attributes = parseAttributes(line.slice(colon + 1));
        manifest.mediaGroups.push(parseMediaGroup(attributes, base));
        continue;
      }
      if (upper.indexOf('#EXT-X-MAP:') === 0) {
        colon = line.indexOf(':');
        attributes = parseAttributes(line.slice(colon + 1));
        manifest.map = {
          uri: trimText(attributeValue(attributes, 'URI')),
          byterange: trimText(attributeValue(attributes, 'BYTERANGE')),
          url: ''
        };
        if (manifest.map.uri) {
          manifest.map.url = resolveUri(manifest.map.uri, base);
        }
        continue;
      }
      if (upper.indexOf('#EXT-X-VERSION:') === 0) {
        colon = line.indexOf(':');
        manifest.version = toInt(line.slice(colon + 1), 0);
        if (manifest.version < 0) {
          manifest.version = 0;
        }
        continue;
      }
      if (upper.indexOf('#EXTINF') === 0) {
        manifest.extinfCount++;
        manifest.hasExtinf = true;
        continue;
      }
      if (upper.indexOf('#EXT-X-TARGETDURATION:') === 0) {
        manifest.hasTarget = true;
      }
    }
    if (pending) {
      finishVariant(manifest, pending, '', base);
    }
    if (manifest.hasStreamInf) {
      manifest.kind = 'master';
    } else if (manifest.hasExtinf || manifest.hasTarget) {
      manifest.kind = 'media';
    }
    return manifest;
  }

  function classify(text) {
    return parsePlaylist(text, '').kind;
  }

  function variantRate(variant) {
    if (!variant) {
      return 0;
    }
    return variant.averageBandwidth || variant.bandwidth || 0;
  }

  function rankVariants(variants) {
    var ranked = [];
    var index;
    if (!variants || !variants.length) {
      return ranked;
    }
    for (index = 0; index < variants.length; index++) {
      if (variants[index] && !variants[index].rejected) {
        ranked.push(variants[index]);
      }
    }
    ranked.sort(function (a, b) {
      var diff = variantRate(b) - variantRate(a);
      if (diff) {
        return diff;
      }
      var heightDiff = (b.height || 0) - (a.height || 0);
      if (heightDiff) {
        return heightDiff;
      }
      return (a.index || 0) - (b.index || 0);
    });
    return ranked;
  }

  function bestVariant(variants) {
    var ranked = rankVariants(variants);
    return ranked.length ? ranked[0] : null;
  }

  // resolutionBadge() из lennylxx stream-info.ts. null — RESOLUTION нет,
  // и подпись не выдумывается; пороги: 2160/1080/720, ниже — SD.
  function resolutionBadge(height) {
    var value = toInt(height, 0);
    if (value <= 0) {
      return null;
    }
    if (value >= 2160) {
      return { label: '4K', tier: 'uhd' };
    }
    if (value >= 1080) {
      return { label: '1080p', tier: 'fhd' };
    }
    if (value >= 720) {
      return { label: '720p', tier: 'hd' };
    }
    return { label: 'SD', tier: 'sd' };
  }

  function hasVideo(variant) {
    return !!variant && (variant.height > 0 || !!variant.videoCodec);
  }

  // qualityTiers() из lennylxx video-quality.ts: видео-варианты с rate > 0,
  // один тир на rate, по возрастанию. Аудио-only вариант рядом с видео
  // отбрасывается (иначе чёрный экран), а без видео — остаётся.
  function qualityTiers(variants) {
    var list = variants || [];
    var anyVideo = false;
    var tiers = [];
    var index;
    var inner;
    var variant;
    var tier;
    var rate;
    var duplicate;
    var badge;
    for (index = 0; index < list.length; index++) {
      if (list[index] && !list[index].rejected && hasVideo(list[index])) {
        anyVideo = true;
        break;
      }
    }
    for (index = 0; index < list.length; index++) {
      variant = list[index];
      if (!variant || variant.rejected) {
        continue;
      }
      if (anyVideo && !hasVideo(variant)) {
        continue;
      }
      rate = variantRate(variant);
      if (rate <= 0) {
        continue;
      }
      duplicate = false;
      for (inner = 0; inner < tiers.length; inner++) {
        if (tiers[inner].rate === rate) {
          duplicate = true;
          break;
        }
      }
      if (duplicate) {
        continue;
      }
      badge = resolutionBadge(variant.height);
      tier = {
        index: tiers.length,
        width: variant.width || 0,
        height: variant.height || 0,
        bandwidth: variant.bandwidth || 0,
        averageBandwidth: variant.averageBandwidth || 0,
        rate: rate,
        label: badge ? badge.label : '',
        tier: badge ? badge.tier : ''
      };
      tiers.push(tier);
    }
    tiers.sort(function (a, b) {
      return a.rate - b.rate;
    });
    for (index = 0; index < tiers.length; index++) {
      tiers[index].index = index;
    }
    return tiers;
  }

  // tierIndex() из lennylxx video-quality.ts: точное совпадение BANDWIDTH,
  // затем ближайший BANDWIDTH в том же height, затем последний тир с
  // height <= rule.height, иначе 0. 'highest' upstream не разрешает -> -1.
  function tierIndex(rule, tiers) {
    var list = tiers || [];
    var kind = rule && rule.kind;
    var bandwidth = rule ? toInt(rule.bandwidth, 0) : 0;
    var height = rule ? toInt(rule.height, 0) : 0;
    var exact = -1;
    var best = -1;
    var index;
    var tier;
    if (!list.length) {
      return -1;
    }
    if (kind === 'lowest') {
      return 0;
    }
    if (kind !== 'tier') {
      return -1;
    }
    for (index = 0; index < list.length; index++) {
      if (list[index].bandwidth === bandwidth) {
        exact = index;
        break;
      }
    }
    if (exact >= 0) {
      return exact;
    }
    for (index = 0; index < list.length; index++) {
      tier = list[index];
      if (tier.height !== height) {
        continue;
      }
      if (best < 0 || Math.abs(tier.bandwidth - bandwidth) < Math.abs(list[best].bandwidth - bandwidth)) {
        best = index;
      }
    }
    if (best >= 0) {
      return best;
    }
    for (index = list.length - 1; index >= 0; index--) {
      if (list[index].height && list[index].height <= height) {
        return index;
      }
    }
    return 0;
  }

  // Причина отказа мастер-манифеста целиком (до выбора варианта).
  function masterReason(manifest) {
    if (manifest.map) {
      return 'ext-x-map';
    }
    if (manifest.hasM4s) {
      return 'm4s';
    }
    if (manifest.version > MAX_VERSION) {
      return 'version';
    }
    return '';
  }

  // Причина отказа media-плейлиста: именно этот набор проверок не даёт
  // отдать <video> то, что нативный стек webOS 3.0 не переварит.
  function mediaReason(manifest) {
    if (!manifest.hls) {
      return 'not-hls';
    }
    if (manifest.kind === 'master') {
      return 'is-master';
    }
    if (manifest.kind !== 'media') {
      return 'not-media';
    }
    if (manifest.map) {
      return 'ext-x-map';
    }
    if (manifest.hasM4s) {
      return 'm4s';
    }
    if (manifest.version > MAX_VERSION) {
      return 'version';
    }
    if (!manifest.extinfCount && !manifest.segmentCount) {
      return 'no-segments';
    }
    return '';
  }

  function validateMedia(text, url) {
    var manifest = parsePlaylist(text, url || '');
    var reason = mediaReason(manifest);
    return {
      ok: !reason,
      reason: reason,
      version: manifest.version,
      manifest: manifest
    };
  }

  function newResult(url) {
    return {
      ok: false,
      url: '',
      kind: 'unknown',
      requestedUrl: toText(url),
      finalUrl: toText(url),
      version: 0,
      variants: [],
      mediaGroups: [],
      media: [],
      tiers: [],
      best: null,
      reasons: [],
      error: '',
      fromCache: false
    };
  }

  function pushReason(result, reason) {
    var text = trimText(reason);
    var index;
    if (!text) {
      return;
    }
    for (index = 0; index < result.reasons.length; index++) {
      if (result.reasons[index] === text) {
        return;
      }
    }
    result.reasons.push(text);
  }

  function collectVariantReasons(result, variants) {
    var index;
    for (index = 0; index < variants.length; index++) {
      if (variants[index] && variants[index].reason) {
        pushReason(result, variants[index].reason);
      }
    }
  }

  function copyVariant(variant) {
    var copy = {};
    var key;
    for (key in variant) {
      if (hasOwn(variant, key)) {
        copy[key] = variant[key];
      }
    }
    return copy;
  }

  function copyResult(source) {
    var copy = {};
    var key;
    for (key in source) {
      if (hasOwn(source, key)) {
        copy[key] = source[key];
      }
    }
    copy.reasons = source.reasons ? source.reasons.slice() : [];
    copy.media = source.media ? source.media.slice() : [];
    copy.variants = source.variants ? source.variants.slice() : [];
    copy.mediaGroups = source.mediaGroups ? source.mediaGroups.slice() : [];
    copy.tiers = source.tiers ? source.tiers.slice() : [];
    return copy;
  }

  function cacheKeyFor(url, settings) {
    if (!settings || settings.cache === false) {
      return '';
    }
    if (typeof settings.key === 'string' && trimText(settings.key)) {
      return trimText(settings.key);
    }
    if (typeof settings.cache === 'string' && trimText(settings.cache)) {
      return trimText(settings.cache);
    }
    return trimText(url);
  }

  function readCache(key, settings) {
    var value;
    var store = settings && settings.cache;
    if (!key) {
      return null;
    }
    if (hasOwn(memoryCache, key)) {
      value = memoryCache[key];
      return (value && typeof value === 'object') ? value : null;
    }
    if (store && typeof store.get === 'function') {
      try {
        value = store.get(key);
      } catch (readError) {
        value = null;
      }
      if (value && typeof value === 'object') {
        return value;
      }
    }
    return null;
  }

  function writeCache(key, result, settings) {
    var store = settings && settings.cache;
    if (!key) {
      return;
    }
    memoryCache[key] = copyResult(result);
    if (store && typeof store.set === 'function') {
      try {
        store.set(key, copyResult(result));
      } catch (writeError) {
        /* внешнее хранилище не должно ломать preflight */
      }
    }
  }

  function invalidate(key) {
    var text = trimText(key);
    if (!text) {
      memoryCache = {};
      return;
    }
    if (hasOwn(memoryCache, text)) {
      delete memoryCache[text];
    }
  }

  function clearCache() {
    memoryCache = {};
  }

  function optionTimeout(settings) {
    var value = settings && settings.timeout;
    var number = typeof value === 'number' ? value : parseInt(toText(value), 10);
    if (!number || isNaN(number) || number < 1) {
      return DEFAULT_TIMEOUT;
    }
    return number;
  }

  function defaultXhr(url, callback, timeout) {
    var request;
    var finished = false;
    function finish(error, body, status, finalUrl) {
      if (finished) {
        return;
      }
      finished = true;
      callback(error, body, status || 0, finalUrl || url);
    }
    if (typeof XMLHttpRequest === 'undefined') {
      finish(new Error('xhr-unavailable'), '', 0, url);
      return;
    }
    try {
      request = new XMLHttpRequest();
      request.open('GET', url, true);
      request.timeout = timeout;
      request.onreadystatechange = function () {
        if (request.readyState !== 4) {
          return;
        }
        if (request.status >= 200 && request.status < 300) {
          finish(null, request.responseText || '', request.status, request.responseURL || url);
        } else {
          finish(new Error('http-' + request.status), request.responseText || '', request.status, request.responseURL || url);
        }
      };
      request.send(null);
    } catch (sendError) {
      finish(sendError, '', 0, url);
    }
  }

  function fetchText(url, settings, callback) {
    var handler = settings && settings.xhr;
    var timeout = optionTimeout(settings);
    var called = false;
    function done(error, body, status, finalUrl) {
      if (called) {
        return;
      }
      called = true;
      callback(error, body, status, finalUrl);
    }
    if (typeof handler === 'function') {
      try {
        handler(url, done, timeout);
      } catch (handlerError) {
        done(handlerError, '', 0, url);
      }
      return;
    }
    if (handler && typeof handler.get === 'function') {
      try {
        handler.get(url, done, timeout);
      } catch (handlerError2) {
        done(handlerError2, '', 0, url);
      }
      return;
    }
    defaultXhr(url, done, timeout);
  }

  function finishProbe(result, cacheKey, settings, callback) {
    result.ok = !!result.url;
    if (!result.ok) {
      result.url = '';
      if (!result.error && result.reasons.length) {
        result.error = result.reasons[0];
      }
    } else if (cacheKey && settings.cache !== false) {
      writeCache(cacheKey, result, settings);
    }
    if (callback) {
      callback(result);
    }
  }

  function probe(url, options, callback) {
    var settings = (options && typeof options === 'object') ? options : {};
    var done = typeof callback === 'function' ? callback :
      (typeof options === 'function' ? options : null);
    var entryUrl = trimText(url);
    var result = newResult(entryUrl);
    var cacheKey;
    var cached;
    if (!entryUrl) {
      result.error = 'empty-url';
      pushReason(result, 'empty-url');
      if (done) {
        done(result);
      }
      return result;
    }
    cacheKey = cacheKeyFor(entryUrl, settings);
    if (cacheKey && settings.force !== true && settings.cache !== false) {
      cached = readCache(cacheKey, settings);
      if (cached) {
        result = copyResult(cached);
        result.fromCache = true;
        if (done) {
          done(result);
        }
        return result;
      }
    }
    fetchText(entryUrl, settings, function (error, body, status, finalUrl) {
      var manifest;
      var reason;
      var ranked;
      var attempt;
      if (error) {
        result.error = 'network';
        pushReason(result, 'network');
        finishProbe(result, cacheKey, settings, done);
        return;
      }
      result.finalUrl = trimText(finalUrl) || entryUrl;
      manifest = parsePlaylist(body, result.finalUrl);
      result.kind = manifest.kind;
      result.version = manifest.version;
      result.variants = manifest.variants;
      result.mediaGroups = manifest.mediaGroups;
      if (manifest.kind === 'master') {
        reason = masterReason(manifest);
        if (reason) {
          result.error = reason;
          pushReason(result, reason);
          finishProbe(result, cacheKey, settings, done);
          return;
        }
        ranked = rankVariants(manifest.variants);
        if (!ranked.length) {
          collectVariantReasons(result, manifest.variants);
          result.error = 'no-variants';
          pushReason(result, 'no-variants');
          finishProbe(result, cacheKey, settings, done);
          return;
        }
        result.tiers = qualityTiers(manifest.variants);
        attempt = function (position) {
          var variant;
          var variantUrl;
          var mediaUrl;
          var mediaManifest;
          var mediaCheck;
          if (position >= ranked.length) {
            result.error = 'no-media';
            pushReason(result, 'no-media');
            finishProbe(result, cacheKey, settings, done);
            return;
          }
          variant = ranked[position];
          variantUrl = variant.url;
          fetchText(variantUrl, settings, function (variantError, variantBody, variantStatus, variantFinalUrl) {
            mediaUrl = trimText(variantFinalUrl) || variantUrl;
            if (variantError) {
              result.media.push({
                url: mediaUrl,
                ok: false,
                reason: 'network',
                status: variantStatus || 0,
                version: 0
              });
              pushReason(result, 'network');
              attempt(position + 1);
              return;
            }
            mediaManifest = parsePlaylist(variantBody, mediaUrl);
            mediaCheck = mediaReason(mediaManifest);
            result.media.push({
              url: mediaUrl,
              ok: !mediaCheck,
              reason: mediaCheck,
              status: variantStatus || 0,
              version: mediaManifest.version
            });
            if (mediaCheck) {
              pushReason(result, mediaCheck);
              attempt(position + 1);
              return;
            }
            result.url = mediaUrl;
            result.best = copyVariant(variant);
            result.best.url = mediaUrl;
            result.best.mediaUrl = mediaUrl;
            if (mediaManifest.version) {
              result.version = mediaManifest.version;
            }
            finishProbe(result, cacheKey, settings, done);
          });
        };
        attempt(0);
        return;
      }
      reason = mediaReason(manifest);
      if (reason) {
        result.error = reason;
        pushReason(result, reason);
        finishProbe(result, cacheKey, settings, done);
        return;
      }
      result.url = result.finalUrl;
      result.tiers = [];
      finishProbe(result, cacheKey, settings, done);
    });
    return result;
  }

  /* =======================================================================
   * Самотест: node js/hlsprobe.js --self-test
   * Фикстуры вшиты; xhr подменён синхронной функцией. Возвращает счётчики
   * и массив провалов (его использует tests/hlsprobe.test.js при саботаже).
   * ==================================================================== */
  function selfTest(options) {
    var quiet = !!(options && options.quiet);
    var passed = 0;
    var failed = 0;
    var checks = 0;
    var failures = [];

    function show(value) {
      if (typeof value === 'undefined') {
        return 'undefined';
      }
      if (typeof value === 'number' && isNaN(value)) {
        return 'NaN';
      }
      try {
        return JSON.stringify(value);
      } catch (error) {
        return String(value);
      }
    }

    function sameValue(a, b) {
      var key;
      var index;
      if (a === b) {
        return true;
      }
      if (typeof a === 'number' && typeof b === 'number' && isNaN(a) && isNaN(b)) {
        return true;
      }
      if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
        return false;
      }
      if (Object.prototype.toString.call(a) !== Object.prototype.toString.call(b)) {
        return false;
      }
      if (Object.prototype.toString.call(a) === '[object Array]') {
        if (a.length !== b.length) {
          return false;
        }
        for (index = 0; index < a.length; index++) {
          if (!sameValue(a[index], b[index])) {
            return false;
          }
        }
        return true;
      }
      for (key in a) {
        if (hasOwn(a, key) && (!hasOwn(b, key) || !sameValue(a[key], b[key]))) {
          return false;
        }
      }
      for (key in b) {
        if (hasOwn(b, key) && !hasOwn(a, key)) {
          return false;
        }
      }
      return true;
    }

    function report(label, ok, detail) {
      checks++;
      if (ok) {
        passed++;
        if (!quiet) {
          console.log('PASS ' + checks + ' ' + label);
        }
      } else {
        failed++;
        failures.push(label + (detail ? ' -> ' + detail : ''));
        if (!quiet) {
          console.log('FAIL ' + checks + ' ' + label + (detail ? ' -> ' + detail : ''));
        }
      }
    }

    function truthy(label, value, detail) {
      report(label, !!value, detail || ('got ' + show(value)));
    }

    function same(label, actual, expected) {
      report(label, sameValue(actual, expected),
        'expected ' + show(expected) + ', got ' + show(actual));
    }

    function syncXhr(routes, calls) {
      return function (url, done) {
        calls.push(url);
        if (hasOwn(routes, url)) {
          done(null, routes[url], 200, url);
        } else {
          done(new Error('http-404'), '', 404, url);
        }
      };
    }

    function runProbe(url, options) {
      var captured = null;
      probe(url, options, function (result) {
        captured = result;
      });
      return captured;
    }

    var MASTER_URL = 'http://cdn.example/hls/live/channel/master.m3u8';
    var MEDIA_LOW = 'http://cdn.example/hls/live/channel/low/index.m3u8';
    var MEDIA_HIGH = 'http://cdn.example/hls/live/high/index.m3u8?token=abc';
    var MASTER_OK = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=1280x720,CODECS="avc1.64001f,mp4a.40.2",FRAME-RATE=50.000,VIDEO-RANGE=SDR',
      'low/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=5400000,AVERAGE-BANDWIDTH=4800000,RESOLUTION=1920x1080,CODECS="avc1.640028,mp4a.40.2",FRAME-RATE=25.000',
      '../high/index.m3u8?token=abc'
    ].join('\n');
    var GOOD_MEDIA = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:6',
      '#EXT-X-MEDIA-SEQUENCE:1',
      '#EXTINF:6.000,',
      'seg1.ts',
      '#EXTINF:6.000,',
      'seg2.ts',
      '#EXT-X-ENDLIST'
    ].join('\n');
    var MAP_MEDIA = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:6',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXTINF:6.000,',
      'seg1.m4s',
      '#EXT-X-ENDLIST'
    ].join('\n');
    var M4S_MEDIA = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-TARGETDURATION:6',
      '#EXTINF:6.000,',
      'seg1.m4s'
    ].join('\n');
    var VERSION4_MEDIA = [
      '#EXTM3U',
      '#EXT-X-VERSION:4',
      '#EXT-X-TARGETDURATION:6',
      '#EXTINF:6.000,',
      'seg1.ts'
    ].join('\n');
    var MASTER_AVG = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=6000000,AVERAGE-BANDWIDTH=2000000,RESOLUTION=1280x720',
      'peak.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720',
      'steady.m3u8'
    ].join('\n');
    var MASTER_AUDIO = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud-en",NAME="English",DEFAULT=YES,AUTOSELECT=YES',
      '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,AUDIO="aud-en",CODECS="avc1.64001f,mp4a.40.2"',
      'audio/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=1280x720',
      'inline/index.m3u8'
    ].join('\n');
    var MASTER_AUDIO_ONLY = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud-en",NAME="English",DEFAULT=YES',
      '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1280x720,AUDIO="aud-en"',
      'audio/index.m3u8'
    ].join('\n');
    var MASTER_NO_URI = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720'
    ].join('\n');
    var MASTER_MAP = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-MAP:URI="init.mp4"',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720',
      'v.m3u8'
    ].join('\n');
    var MASTER_VERSION4 = [
      '#EXTM3U',
      '#EXT-X-VERSION:4',
      '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720',
      'v.m3u8'
    ].join('\n');
    var manifest;
    var ranked;
    var tiers;
    var calls;
    var routes;
    var result;
    var first;
    var second;
    var key;
    var custom;
    var parsed;

    /* --- 1. сканер атрибутов ------------------------------------------ */
    parsed = parseAttributes('BANDWIDTH=5000000,CODECS="avc1.640028,mp4a.40.2",RESOLUTION=1920x1080');
    same('attributes: three pairs survive quoted commas', parsed.RESOLUTION, '1920x1080');
    same('attributes: CODECS keeps its comma', parsed.CODECS, 'avc1.640028,mp4a.40.2');
    same('attributes: BANDWIDTH as written', parsed.BANDWIDTH, '5000000');
    same('attributes: empty input -> {}', parseAttributes(''), {});
    parsed = parseAttributes('NAME="A, B",GROUP-ID=aud');
    same('attributes: quoted comma in NAME', parsed.NAME, 'A, B');
    same('attributes: bare value after comma', parsed['GROUP-ID'], 'aud');
    same('attributeValue is case-insensitive', attributeValue({ bandwidth: '7' }, 'BANDWIDTH'), '7');
    truthy('attributes: an unclosed quote does not throw',
      typeof parseAttributes('CODECS="avc1,mp4a') === 'object');

    /* --- 2. разрешение URI -------------------------------------------- */
    same('resolveUri: absolute untouched',
      resolveUri('http://a/b.m3u8', 'http://x/y'), 'http://a/b.m3u8');
    same('resolveUri: protocol-relative',
      resolveUri('//cdn.example/z.m3u8', 'https://x/y'), 'https://cdn.example/z.m3u8');
    same('resolveUri: root-relative keeps origin',
      resolveUri('/root.m3u8', 'http://x/a/b/master.m3u8'), 'http://x/root.m3u8');
    same('resolveUri: sibling file drops base query',
      resolveUri('v.m3u8', 'http://x/a/b/master.m3u8?q=1'), 'http://x/a/b/v.m3u8');
    same('resolveUri: ../ climbs one directory',
      resolveUri('../v.m3u8?x=1', 'http://x/a/b/c/master.m3u8'), 'http://x/a/b/v.m3u8?x=1');
    same('resolveUri: ../../ clamps at the root',
      resolveUri('../../v.m3u8', 'http://x/a/b/c/master.m3u8'), 'http://x/a/v.m3u8');
    same('resolveUri: host-only base yields /v',
      resolveUri('v.m3u8', 'http://x'), 'http://x/v.m3u8');
    same('resolveUri: no base returns the reference', resolveUri('v.m3u8', ''), 'v.m3u8');
    same('resolveUri: empty reference', resolveUri('', 'http://x/y'), '');

    /* --- 3. мастер: поля, URL, ранжирование ---------------------------- */
    manifest = parsePlaylist(MASTER_OK, MASTER_URL);
    same('master: classified as master', manifest.kind, 'master');
    truthy('master: #EXTM3U seen', manifest.hls);
    same('master: VERSION 3', manifest.version, 3);
    same('master: two variants', manifest.variants.length, 2);
    same('master: low relative URI resolved', manifest.variants[0].url, MEDIA_LOW);
    same('master: ../ high URI resolved with query', manifest.variants[1].url, MEDIA_HIGH);
    same('master: low width', manifest.variants[0].width, 1280);
    same('master: low height', manifest.variants[0].height, 720);
    same('master: low frame rate', manifest.variants[0].frameRate, 50);
    same('master: low video codec', manifest.variants[0].videoCodec, 'avc1.64001f');
    same('master: low audio codec', manifest.variants[0].audioCodec, 'mp4a.40.2');
    same('master: low VIDEO-RANGE', manifest.variants[0].videoRange, 'SDR');
    same('master: high has no VIDEO-RANGE', manifest.variants[1].videoRange, '');
    same('master: low BANDWIDTH', manifest.variants[0].bandwidth, 900000);
    same('master: high AVERAGE-BANDWIDTH', manifest.variants[1].averageBandwidth, 4800000);
    same('master: high rate prefers average', manifest.variants[1].rate, 4800000);
    truthy('master: no variant rejected', !manifest.variants[0].rejected && !manifest.variants[1].rejected);
    ranked = rankVariants(manifest.variants);
    same('rank: two playable variants', ranked.length, 2);
    same('rank: highest rate first', ranked[0].url, MEDIA_HIGH);
    same('rank: lower rate second', ranked[1].url, MEDIA_LOW);
    same('bestVariant: highest rate', bestVariant(manifest.variants).url, MEDIA_HIGH);
    same('bestVariant: empty -> null', bestVariant([]), null);

    tiers = qualityTiers(manifest.variants);
    same('tiers: two rates', tiers.length, 2);
    same('tiers: ascending 720 first', tiers[0].height, 720);
    same('tiers: 720 rate', tiers[0].rate, 900000);
    same('tiers: 720 badge', tiers[0].label, '720p');
    same('tiers: 720 tier', tiers[0].tier, 'hd');
    same('tiers: 1080 badge', tiers[1].label, '1080p');
    same('tiers: 1080 tier', tiers[1].tier, 'fhd');
    same('badge: unknown height -> null', resolutionBadge(0), null);
    same('badge: 480 -> SD', resolutionBadge(480), { label: 'SD', tier: 'sd' });
    same('badge: 720 -> 720p', resolutionBadge(720), { label: '720p', tier: 'hd' });
    same('badge: 1080 -> 1080p', resolutionBadge(1080), { label: '1080p', tier: 'fhd' });
    same('badge: 2160 -> 4K', resolutionBadge(2160), { label: '4K', tier: 'uhd' });

    /* --- 4. тиры: дубли, аудио-only, нулевой rate ---------------------- */
    custom = [
      { width: 1280, height: 720, bandwidth: 1000000, averageBandwidth: 0, videoCodec: 'avc1', rejected: false },
      { width: 1280, height: 720, bandwidth: 1000000, averageBandwidth: 0, videoCodec: 'avc1', rejected: false }
    ];
    same('tiers: equal rates collapse to one', qualityTiers(custom).length, 1);
    custom = [
      { width: 1280, height: 720, bandwidth: 1000000, averageBandwidth: 0, videoCodec: 'avc1', rejected: false },
      { width: 0, height: 0, bandwidth: 64000, averageBandwidth: 0, videoCodec: '', rejected: false }
    ];
    same('tiers: audio-only beside video is dropped', qualityTiers(custom).length, 1);
    same('tiers: audio-only alone survives',
      qualityTiers([custom[1]]).length, 1);
    same('tiers: zero rate is dropped',
      qualityTiers([{ width: 1280, height: 720, bandwidth: 0, averageBandwidth: 0, videoCodec: 'avc1', rejected: false }]).length, 0);

    /* --- 5. tierIndex ------------------------------------------------- */
    same('tierIndex: lowest -> 0', tierIndex({ kind: 'lowest' }, tiers), 0);
    same('tierIndex: exact BANDWIDTH', tierIndex({ kind: 'tier', height: 1080, bandwidth: 5400000 }, tiers), 1);
    same('tierIndex: exact BANDWIDTH wins over height', tierIndex({ kind: 'tier', height: 720, bandwidth: 5400000 }, tiers), 1);
    same('tierIndex: nearest in the same height', tierIndex({ kind: 'tier', height: 1080, bandwidth: 4700000 }, tiers), 1);
    same('tierIndex: highest tier at or below height', tierIndex({ kind: 'tier', height: 900, bandwidth: 1 }, tiers), 0);
    same('tierIndex: above every height -> top tier', tierIndex({ kind: 'tier', height: 2000, bandwidth: 1 }, tiers), 1);
    same('tierIndex: no tiers -> -1', tierIndex({ kind: 'tier', height: 1080, bandwidth: 1 }, []), -1);
    same('tierIndex: highest is not resolvable -> -1', tierIndex({ kind: 'highest' }, tiers), -1);

    /* --- 6. AVERAGE-BANDWIDTH задаёт порядок --------------------------- */
    manifest = parsePlaylist(MASTER_AVG, 'http://avg.example/master.m3u8');
    ranked = rankVariants(manifest.variants);
    same('rank: average 2.5M beats peak 6M/average 2M', ranked[0].url, 'http://avg.example/steady.m3u8');
    same('rank: peak variant rate is the average', ranked[1].rate, 2000000);

    /* --- 7. EXT-X-MEDIA ------------------------------------------------- */
    manifest = parsePlaylist(MASTER_AUDIO, 'http://audio.example/master.m3u8');
    same('media: one EXT-X-MEDIA entry', manifest.mediaGroups.length, 1);
    same('media: TYPE', manifest.mediaGroups[0].type, 'AUDIO');
    same('media: GROUP-ID', manifest.mediaGroups[0].groupId, 'aud-en');
    same('media: NAME', manifest.mediaGroups[0].name, 'English');
    truthy('media: AUDIO variant rejected', manifest.variants[0].rejected);
    same('media: rejection reason', manifest.variants[0].reason, 'ext-x-media');
    truthy('media: inline variant survives', !manifest.variants[1].rejected);
    ranked = rankVariants(manifest.variants);
    same('media: only the inline variant is ranked', ranked.length, 1);
    same('media: inline URL', ranked[0].url, 'http://audio.example/inline/index.m3u8');

    /* --- 8. вариант без URI -------------------------------------------- */
    manifest = parsePlaylist(MASTER_NO_URI, 'http://x/master.m3u8');
    same('no-uri: one variant', manifest.variants.length, 1);
    truthy('no-uri: rejected', manifest.variants[0].rejected);
    same('no-uri: reason', manifest.variants[0].reason, 'no-uri');
    same('no-uri: nothing rankable', rankVariants(manifest.variants).length, 0);
    manifest = parsePlaylist('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=1000000\nchunk.m4s', 'http://x/master.m3u8');
    truthy('m4s: variant rejected', manifest.variants[0].rejected);
    same('m4s: variant reason', manifest.variants[0].reason, 'm4s');

    /* --- 9. validateMedia ---------------------------------------------- */
    same('media: good playlist accepted', validateMedia(GOOD_MEDIA, MEDIA_LOW).ok, true);
    same('media: good playlist version', validateMedia(GOOD_MEDIA, MEDIA_LOW).version, 3);
    same('media: EXT-X-MAP rejected', validateMedia(MAP_MEDIA, MEDIA_LOW).reason, 'ext-x-map');
    same('media: .m4s rejected', validateMedia(M4S_MEDIA, MEDIA_LOW).reason, 'm4s');
    same('media: VERSION 4 rejected', validateMedia(VERSION4_MEDIA, MEDIA_LOW).reason, 'version');
    same('media: a master body is not media', validateMedia(MASTER_OK, MASTER_URL).reason, 'is-master');
    same('media: garbage is not HLS', validateMedia('not a playlist', MEDIA_LOW).reason, 'not-hls');
    same('media: header without segments rejected',
      validateMedia('#EXTM3U\n#EXT-X-VERSION:3', MEDIA_LOW).reason, 'not-media');
    same('master: EXT-X-MAP rejected by probe rules', masterReason(parsePlaylist(MASTER_MAP, MASTER_URL)), 'ext-x-map');
    same('master: VERSION 4 rejected by probe rules', masterReason(parsePlaylist(MASTER_VERSION4, MASTER_URL)), 'version');

    /* --- 10. probe: мастер -> media ------------------------------------ */
    calls = [];
    routes = {};
    routes[MASTER_URL] = MASTER_OK;
    routes[MEDIA_LOW] = GOOD_MEDIA;
    routes[MEDIA_HIGH] = GOOD_MEDIA;
    result = runProbe(MASTER_URL, { xhr: syncXhr(routes, calls), timeout: 100, cache: false });
    truthy('probe: result captured synchronously', !!result);
    same('probe: ok', result.ok, true);
    same('probe: media URL chosen from the best variant', result.url, MEDIA_HIGH);
    same('probe: kind master', result.kind, 'master');
    same('probe: two variants exposed', result.variants.length, 2);
    same('probe: tiers exposed', result.tiers.length, 2);
    same('probe: best height', result.best.height, 1080);
    same('probe: requests are master then best', calls, [MASTER_URL, MEDIA_HIGH]);
    same('probe: media attempt recorded', result.media.length, 1);
    truthy('probe: media attempt accepted', result.media[0].ok);

    /* --- 11. probe: отказ лучшего варианта -> следующий ---------------- */
    calls = [];
    routes = {};
    routes[MASTER_URL] = MASTER_OK;
    routes[MEDIA_HIGH] = MAP_MEDIA;
    routes[MEDIA_LOW] = GOOD_MEDIA;
    result = runProbe(MASTER_URL, { xhr: syncXhr(routes, calls), timeout: 100, cache: false });
    same('probe fallback: ok on the second variant', result.ok, true);
    same('probe fallback: lower variant wins', result.url, MEDIA_LOW);
    same('probe fallback: two media attempts', result.media.length, 2);
    same('probe fallback: first attempt rejected', result.media[0].reason, 'ext-x-map');
    truthy('probe fallback: reason kept for diagnostics',
      result.reasons.indexOf('ext-x-map') >= 0);
    same('probe fallback: three requests', calls.length, 3);

    /* --- 12. probe: media напрямую и отказы ---------------------------- */
    calls = [];
    routes = {};
    routes[MEDIA_LOW] = GOOD_MEDIA;
    result = runProbe(MEDIA_LOW, { xhr: syncXhr(routes, calls), cache: false });
    same('probe media: ok', result.ok, true);
    same('probe media: URL unchanged', result.url, MEDIA_LOW);
    same('probe media: kind media', result.kind, 'media');
    same('probe media: one request', calls.length, 1);

    calls = [];
    routes = {};
    routes['http://x/map.m3u8'] = MAP_MEDIA;
    result = runProbe('http://x/map.m3u8', { xhr: syncXhr(routes, calls), cache: false });
    same('probe reject: ok false', result.ok, false);
    same('probe reject: no URL for <video>', result.url, '');
    same('probe reject: error ext-x-map', result.error, 'ext-x-map');
    same('probe reject: one request', calls.length, 1);

    /* --- 13. probe: сетевая ошибка, мусор, пустой URL ------------------ */
    calls = [];
    result = runProbe('http://x/offline.m3u8', { xhr: syncXhr({}, calls), cache: false });
    same('probe network: ok false', result.ok, false);
    same('probe network: error network', result.error, 'network');
    same('probe network: no URL', result.url, '');

    result = runProbe('http://x/throw.m3u8', {
      cache: false,
      xhr: function () {
        throw new Error('boom');
      }
    });
    same('probe throwing xhr: ok false', result.ok, false);
    same('probe throwing xhr: error network', result.error, 'network');

    calls = [];
    result = runProbe('', { xhr: syncXhr({}, calls), cache: false });
    same('probe empty: ok false', result.ok, false);
    same('probe empty: error empty-url', result.error, 'empty-url');
    same('probe empty: xhr never called', calls.length, 0);

    calls = [];
    routes = {};
    routes['http://x/garbage.m3u8'] = '<html>no</html>';
    result = runProbe('http://x/garbage.m3u8', { xhr: syncXhr(routes, calls), cache: false });
    same('probe garbage: error not-hls', result.error, 'not-hls');
    same('probe garbage: no URL', result.url, '');

    /* --- 14. probe: несовместимый мастер ------------------------------- */
    calls = [];
    routes = {};
    routes['http://x/v4.m3u8'] = MASTER_VERSION4;
    result = runProbe('http://x/v4.m3u8', { xhr: syncXhr(routes, calls), cache: false });
    same('probe master VERSION 4: rejected', result.error, 'version');
    same('probe master VERSION 4: only the master requested', calls.length, 1);
    same('probe master VERSION 4: no URL', result.url, '');

    calls = [];
    routes = {};
    routes['http://x/audio-only.m3u8'] = MASTER_AUDIO_ONLY;
    result = runProbe('http://x/audio-only.m3u8', { xhr: syncXhr(routes, calls), cache: false });
    same('probe audio-only: no playable variants', result.error, 'no-variants');
    truthy('probe audio-only: ext-x-media named', result.reasons.indexOf('ext-x-media') >= 0);
    same('probe audio-only: no URL', result.url, '');
    same('probe audio-only: only the master requested', calls.length, 1);

    /* --- 15. кеш ------------------------------------------------------- */
    calls = [];
    routes = {};
    routes[MASTER_URL] = MASTER_OK;
    routes[MEDIA_HIGH] = GOOD_MEDIA;
    routes[MEDIA_LOW] = GOOD_MEDIA;
    key = 'selftest-channel-cache';
    invalidate(key);
    first = runProbe(MASTER_URL, { key: key, xhr: syncXhr(routes, calls) });
    second = runProbe(MASTER_URL, { key: key, xhr: syncXhr(routes, calls) });
    same('cache: first probe fetched', first.ok, true);
    truthy('cache: second probe served from cache', second.fromCache);
    same('cache: two requests only', calls.length, 2);

    invalidate(key);
    result = runProbe(MASTER_URL, { key: key, xhr: syncXhr(routes, calls) });
    truthy('cache: invalidation forces a refetch', result.ok && !result.fromCache);
    same('cache: two more requests after invalidation', calls.length, 4);

    result = runProbe(MASTER_URL, { key: key, force: true, xhr: syncXhr(routes, calls) });
    truthy('cache: force bypasses the cache', !result.fromCache);
    same('cache: force refetched', calls.length, 6);

    result = runProbe(MASTER_URL, { key: key, cache: false, xhr: syncXhr(routes, calls) });
    truthy('cache: false bypasses the cache', !result.fromCache);
    same('cache: cache:false refetched', calls.length, 8);

    clearCache();
    result = runProbe(MASTER_URL, { key: key, xhr: syncXhr(routes, calls) });
    truthy('cache: clearCache forces a refetch', !result.fromCache);
    same('cache: clearCache refetched', calls.length, 10);
    invalidate(key);

    /* --- 16. мусорные манифесты не бросают ----------------------------- */
    same('parse: empty text -> unknown', parsePlaylist('', '').kind, 'unknown');
    same('parse: garbage -> unknown', parsePlaylist('garbage', '').kind, 'unknown');
    manifest = parsePlaylist('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=abc,RESOLUTION=1280x\nx.m3u8', 'http://x/master.m3u8');
    same('parse: bad BANDWIDTH -> 0', manifest.variants[0].bandwidth, 0);
    same('parse: bad RESOLUTION -> 0x0', [manifest.variants[0].width, manifest.variants[0].height], [0, 0]);

    if (!quiet) {
      console.log('');
      console.log('SELF-TEST: ' + passed + ' passed, ' + failed + ' failed, ' + checks + ' checks');
    }
    return {
      passed: passed,
      failed: failed,
      checks: checks,
      failures: failures
    };
  }

  var api = {
    parseAttributes: parseAttributes,
    parsePlaylist: parsePlaylist,
    classify: classify,
    resolveUri: resolveUri,
    rankVariants: rankVariants,
    bestVariant: bestVariant,
    variantRate: variantRate,
    qualityTiers: qualityTiers,
    tierIndex: tierIndex,
    resolutionBadge: resolutionBadge,
    validateMedia: validateMedia,
    probe: probe,
    invalidate: invalidate,
    clearCache: clearCache
  };

  root.OrbitHlsProbe = api;

  /* Node: экспорт для tests/hlsprobe.test.js и `node js/hlsprobe.js
     --self-test`. В браузере ветка не выполняется. */
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
    api.__selfTest = selfTest;
    if (typeof require !== 'undefined' && require.main === module &&
        typeof process !== 'undefined' && process.argv.indexOf('--self-test') >= 0) {
      var summary = selfTest({ quiet: false });
      console.log('RESULT: ' + (summary.failed === 0 ? 'PASS' : 'FAIL'));
      process.exit(summary.failed === 0 ? 0 : 1);
    }
  }
}(typeof window !== 'undefined' ? window : this));
