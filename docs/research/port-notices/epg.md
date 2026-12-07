# Port notices — js/epg.js (rich XMLTV metadata, per-source offset)

Ported in the `porter-epg` lane (2026-12-07). Both upstream files are TypeScript /
browser-worker code; the port is a strict-ES5 translation adapted to the local
XMLTV parser. `js/epg.js` is a **modified** file relative to both upstreams.

## ohmybahgosh/TiviBro — MIT

- Repository: https://github.com/ohmybahgosh/TiviBro
- Revision: `main` @ `0e82414977acaef020df826748797ff6543e67e4`
- Source: `app/js/epg.js`
- Ported: `progFlag()` (lines 77–103), `ts()` / `unesc()` (459–472),
  `withSub()` (474–489).
- Local changes: worker/minified-injection constraints removed; the compact
  letter flag string (`m2001!^~S2 E5`) is replaced by object fields
  `subTitle`, `episode`, `isNew`, `isLive`, `isPremiere`, `isRepeat`;
  `episode-num system="xmltv_ns"` also accepts a season-only or
  episode-only value (empty parts); `isRepeat` is the plain presence of
  `<previously-shown>` instead of the sports-only replay bit; the
  description-derived "S04 E07" fallback is not ported. Everything is ES5
  (`var`/`function` only).

Full MIT licence text (as shipped by the repository):

```text
MIT License

Copyright (c) 2026 OhMyBahGosh

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## lennylxx/webos-iptv-player — Apache-2.0

- Repository: https://github.com/lennylxx/webos-iptv-player
- Revision: `main` @ `da0497183e7949eaa5bb7b90b79c0d6db22c175e`
- Sources: `src/utils/epg-offset.ts` (`formatEpgOffset`),
  `src/services/epg-service.ts` (`offsetMs`, per-source `offsetMinutes`,
  `applyChannelOffset()`, `shiftProgrammes()`: a fixed-minute shift applied to
  programme start/stop before window/now-next use).
- Ported to `js/epg.js` as: `parseOffsetMinutes`, `sourceOffset` /
  `setSourceOffset` / `clearSourceOffsets`, `requestedOffset`, `formatOffset`,
  and the offset application inside `parseProgrammes()` before
  `overlapsWindow()` / `perChannel`.
- Local changes: TypeScript → strict ES5; the channel-override layer and the
  derived per-channel lists are not ported (only the source-wide offset);
  the label uses Russian units (`+2 ч`, `-30 мин`, `0`) instead of i18n keys;
  the in-memory source map is keyed by the trimmed source URL with a `#`
  prefix (the same `__proto__` guard as `channelIds`). The Xtream archive
  offset in `js/xtream.js` is untouched.

Copyright and licence header retained at the top of `js/epg.js`:

```text
Copyright 2026 lennylxx

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.
```

Full Apache License 2.0 text: `licenses/Apache-2.0.txt` (already shipped in the
`.ipk`).

## Cache integration (local code, no upstream copy)

`js/epglive.js` was extended in a second patch (not ported code): cache schema
v2 stores the rich fields as optional trailing elements
(`[channel, start, stop, title, subTitle, episode, flags]`, flags
`1=new, 2=live, 4=premiere, 8=repeat`), stores the source offset as `o`, and
folds `offsetMinutes` into the cache key. Schema-v1 caches are rejected and
their `orbit.epg.v1.*` keys are swept together with the new
`orbit.epg.v2.*` ones. The existing window filter and
`MAX_CACHE_PROGRAMMES` cap are unchanged.

## Follow-up for the integration step

`THIRD_PARTY_NOTICES.md` still lists TiviBro under “MIT — только изучение, код
не копировался” and does not mention `src/utils/epg-offset.ts` /
`epg-service.ts` for `js/epg.js`. That file is outside this lane's edit scope;
the integration step must move TiviBro to the ported-code section, add the
offset sources to the lennylxx entry, and cite this notice.
