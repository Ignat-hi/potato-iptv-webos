/*
 * Orbit IPTV relay service -- HLS playlist URL rewriting.
 *
 * ES5 only (Node 0.12.2 on webOS 3.x).
 *
 * The relay serves a playlist at
 *   http://127.0.0.1:<port>/s/<token>/u/<base64url(absolute upstream URL)>
 * Every URI inside the playlist is resolved against the playlist's final
 * upstream URL and turned into another relay URL. That keeps relative
 * segment names working even though the playlist itself is now on loopback.
 *
 * Rewritten:
 *   - every non-comment, non-empty line (segment or variant playlist URI);
 *   - URI="..." attributes of tags: EXT-X-KEY, EXT-X-MAP, EXT-X-MEDIA,
 *     EXT-X-SESSION-KEY, EXT-X-SESSION-DATA, EXT-X-I-FRAME-STREAM-INF,
 *     EXT-X-RENDITION-REPORT, EXT-X-PRELOAD-HINT.
 * Left alone:
 *   - data:, skd:, urn:, file: and other non-http(s) URIs.
 */
/* eslint-env node */
'use strict';

var url = require('url');

function bufferFrom(data, encoding) {
  if (typeof Buffer.from === 'function') {
    return Buffer.from(data, encoding);
  }
  return new Buffer(data, encoding);
}

function trimText(value) {
  return String(value === undefined || value === null ? '' : value)
    .replace(/^\s+|\s+$/g, '');
}

function toBase64Url(text) {
  return bufferFrom(String(text), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(text) {
  var value = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
  while (value.length % 4 !== 0) {
    value += '=';
  }
  return bufferFrom(value, 'base64').toString('utf8');
}

function isHttpUrl(value) {
  return /^https?:\/\//i.test(String(value || ''));
}

/* Resolve one URI reference against the playlist URL. Returns '' when the
   value is empty, a fragment, or a non-http scheme we must not route. */
function resolveUri(baseUrl, value) {
  var text = trimText(value);
  var absolute;
  if (!text || text.charAt(0) === '#') {
    return '';
  }
  if (/^(data|skd|urn|file|blob|about):/i.test(text)) {
    return '';
  }
  try {
    absolute = url.resolve(baseUrl, text);
  } catch (err) {
    return '';
  }
  return isHttpUrl(absolute) ? absolute : '';
}

/*
 * rewritePlaylist(text, baseUrl, wrap) -> string
 * wrap(absoluteUrl) must return the relay URL for that absolute URL.
 */
function rewritePlaylist(text, baseUrl, wrap) {
  var input = String(text === undefined || text === null ? '' : text)
    .replace(/^\uFEFF/, '');
  var lines = input.split(/\r?\n/);
  var out = [];
  var i;
  var line;
  var absolute;

  for (i = 0; i < lines.length; i++) {
    line = lines[i];
    if (!line) {
      out.push(line);
      continue;
    }
    if (line.charAt(0) === '#') {
      out.push(line.replace(/\bURI=(?:"([^"]*)"|'([^']*)')/g,
        function (whole, doubleQuoted, singleQuoted) {
          var value = doubleQuoted === undefined ? singleQuoted : doubleQuoted;
          var resolved = resolveUri(baseUrl, value);
          if (!resolved) {
            return whole;
          }
          return 'URI="' + wrap(resolved) + '"';
        }));
      continue;
    }
    absolute = resolveUri(baseUrl, line);
    out.push(absolute ? wrap(absolute) : line);
  }

  return out.join('\n');
}

function isPlaylistUrl(target) {
  var parsed;
  var pathname;
  try {
    parsed = url.parse(String(target || ''));
  } catch (err) {
    return false;
  }
  pathname = String(parsed.pathname || '').toLowerCase();
  return /\.m3u8?$/.test(pathname);
}

function looksLikePlaylist(contentType, target) {
  var type = String(contentType || '').toLowerCase();
  if (type.indexOf('mpegurl') >= 0 || type.indexOf('vnd.apple') >= 0) {
    return true;
  }
  return isPlaylistUrl(target);
}

function isPlaylistText(text) {
  var value = String(text === undefined || text === null ? '' : text)
    .replace(/^\uFEFF/, '')
    .replace(/^\s+/, '');
  return value.indexOf('#EXTM3U') === 0;
}

module.exports = {
  toBase64Url: toBase64Url,
  fromBase64Url: fromBase64Url,
  resolveUri: resolveUri,
  rewritePlaylist: rewritePlaylist,
  looksLikePlaylist: looksLikePlaylist,
  isPlaylistText: isPlaylistText,
  isHttpUrl: isHttpUrl,
  bufferFrom: bufferFrom
};
