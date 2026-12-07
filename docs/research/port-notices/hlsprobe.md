# Port notice — `js/hlsprobe.js`

Status: new file, Apache-2.0 portions translated to strict ES5 and modified for
Potato IPTV. Companion test: `tests/hlsprobe.test.js`.

## Upstream sources

### S1 — videojs/m3u8-parser

- Repository: `videojs/m3u8-parser`
- Revision: `b0cbc6d9a565b5d0137c806aa6172350c5d339c4` (`main` on 2026-12-07)
- Files used:
  - `src/parse-stream.js` — the forgiving attribute scanner
    (`attributeSeparator()`, `parseAttributes()`, ~lines 32–80) and the tag
    branches for `#EXT-X-MAP` (291), `#EXT-X-STREAM-INF` (312),
    `#EXT-X-MEDIA` (337), plus the `#EXT-X-VERSION` handling.
  - `src/line-stream.js` — the line-buffering idea; only the line split was
    reused, not the `Stream` class.
- Licence: Apache-2.0. Upstream LICENSE first line: `Copyright Brightcove, Inc`.

### S2 — lennylxx/webos-iptv-player

- Repository: `lennylxx/webos-iptv-player`
- Revision: `da0497183e7949eaa5bb7b90b79c0d6db22c175e` (`main` on 2026-12-07)
- Files used:
  - `src/utils/stream-info.ts` — `parseVariants()`, the `CODECS` registry,
    `fourcc()`/`classify()`, `resolutionBadge()`.
  - `src/utils/video-quality.ts` — `qualityTiers()`, `tierIndex()`, and the
    `rate()` helper (`AVERAGE-BANDWIDTH || BANDWIDTH`).
- Licence: Apache-2.0 (LICENSE text verified upstream). Copyright line in the
  ported files: `Copyright 2026 lennylxx`.

Both copyright lines and the standard Apache-2.0 notice are kept in the header
of `js/hlsprobe.js`; the file is marked as modified. The full licence text is
`licenses/Apache-2.0.txt`, which is already shipped in the `.ipk`.

## Modifications (Apache-2.0 §4(b) marking)

- TypeScript converted to strict ES5 (`var`, `function`, no classes, no
  `Set`, no `Array.prototype.find/some`, no optional chaining).
- The `Stream`/`LineStream` class hierarchy and the m3u8-parser `Parser`
  object were not ported; `parsePlaylist()` is a direct line scan.
- `parseAttributes()` keeps upstream's quoted-comma grammar and strips
  quotes, but skips a malformed `key=value` tail instead of throwing a
  `TypeError` on it.
- `parseVariants()` was extended with compatibility rejection for the native
  webOS 3.0 media element: variants with `AUDIO="..."` (separate
  `#EXT-X-MEDIA` audio groups), variants/playlists with `#EXT-X-MAP` (fMP4),
  `.m4s` segments, and `#EXT-X-VERSION` greater than 3 are marked rejected.
- Relative variant and media URIs are resolved against the manifest URL.
- New code not present upstream: `probe()` XHR preflight with an injectable
  `xhr`, timeout, per-channel cache with `invalidate()`/`clearCache()`,
  `validateMedia()`, and the in-file self-test.
- `resolutionBadge()` is unchanged in semantics: a height below 720 is
  labelled `SD`, and a variant without `RESOLUTION` gets no badge (`null`).
  No resolution is invented from a URL or a title.

## Upstream THIRD_PARTY_NOTICES.txt — applicable portions

`lennylxx/webos-iptv-player` ships `THIRD_PARTY_NOTICES.txt`. Its preamble:

> Third-party software and artwork
> webOS IPTV Player is licensed under Apache-2.0; see LICENSE.
> Third-party components retain their own copyrights and licenses.
> The following notices and the referenced licenses directory accompany the
> application distribution. Installed npm package versions are appended at build
> time from the packages actually used to produce that distribution.

The notices that follow cover Shaka Player (and its CML/CMCD and gl-matrix
portions), assjs / ass-compiler, fflate, iso-639-1, iso-639-2,
qrcode-generator, Twemoji, and the esbuild/TypeScript runtime helpers.

**None of those components is used by the two ported files.** `stream-info.ts`
imports only local project types and the project `t()` helper;
`video-quality.ts` imports only a local TypeScript type. No Shaka, subtitle,
compression, language-metadata, QR or emoji code was copied. Therefore no
portion of that third-party notice list is reproduced in `js/hlsprobe.js`;
only the first-party lennylxx copyright and the Apache-2.0 notice apply.

`videojs/m3u8-parser` has no separate NOTICE file at the pinned revision; its
LICENSE is the Apache-2.0 text with the Brightcove copyright line.

## THIRD_PARTY_NOTICES.md entry (for the file owner)

`THIRD_PARTY_NOTICES.md` is outside this lane's edit set. The Apache-2.0 section
should gain, under the existing lennylxx entry:

- `js/hlsprobe.js` — ES5-перевод и доработка `src/utils/stream-info.ts`
  (`parseVariants`, реестр `CODECS`, `resolutionBadge`) и
  `src/utils/video-quality.ts` (`qualityTiers`, `tierIndex`) из
  lennylxx/webos-iptv-player, а также `src/parse-stream.js`
  (`parseAttributes`/`attributeSeparator`, ветки `#EXT-X-MAP`,
  `#EXT-X-STREAM-INF`, `#EXT-X-MEDIA`) из videojs/m3u8-parser
  (Apache-2.0, Copyright Brightcove, Inc). Файл **изменён**: strict ES5,
  проверки совместимости с webOS 3.0, XHR-preflight и кеш. Полный текст
  лицензии — `licenses/Apache-2.0.txt`.

## Verification

```
node js/hlsprobe.js --self-test                          -> 146 checks, PASS
node tests/hlsprobe.test.js ./js/hlsprobe.js             -> 146 checks, PASS
node tests/hlsprobe.test.js ./js/hlsprobe.js --self-test -> 30 sabotage mutations, PASS
```

The sabotage list includes one mutation per compatibility gate, the attribute
scanner, ranking, URI resolution, tier math, cache read/write/invalidate, and
the "rejected URL is never returned" invariant.
