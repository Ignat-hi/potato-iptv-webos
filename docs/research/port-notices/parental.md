# Port notice — parental PIN and content filter

## Source

- Repository: `ohmybahgosh/TiviBro`
- Commit: `0e82414977acaef020df826748797ff6543e67e4` (`main`)
- Files:
  - `app/js/parental.js` (3,824 bytes) — 4-digit PIN gate
  - `app/js/filter.js` (5,983 bytes) — adult / hidden content filter
- Licence: MIT, `Copyright (c) 2026 OhMyBahGosh` (verified against the
  repository `LICENSE` at the same commit)

## Port

- Local file: `js/parental.js`
- Single global: `window.OrbitParental` (CommonJS export for Node tests only)
- The TiviBro copyright line and the full MIT text are reproduced in the
  header of `js/parental.js`.

### Modifications

- Removed all coupling to TiviBro globals (`Store`, `U`, `UI`, `I18n`, `Profiles`,
  `Library`, `Log`) and to the DOM. Configuration and the channel data are
  supplied by the caller.
- Replaced the upstream `U.hash` call with a local salted djb2, 32-bit,
  non-cryptographic hash. The module and its header document that this is a TV
  convenience lock, not a security boundary.
- Added injectable storage (`getItem`/`setItem`) and clock (`now`), both through
  the exported `setOptions`, plus an isolated-instance factory (`_create`) used
  by the self-test.
- Reworked persistent state into one versioned document
  (`orbit.parental.v1`, schema `v: 1`) with silent recovery from corrupt JSON,
  foreign schema versions, wrong types and storage exceptions.
- Kept the upstream multilingual `ADULT` regex verbatim, including its
  `"Adult Swim"` negative lookahead. Kept whole-word user-word matching,
  exact-name hidden channel/group lists and the "nothing is deleted" model.
- Added the channel-hiding view helper (`isHidden`/`isVisible` by channel
  key/id, channel name and group name) that upstream kept in
  `app/js/library.js`; hidden keys are stored in the same versioned document.
- Added `needsPin(kind)` for the upstream `scope(kind)` rule, `clearPin`, and
  `lock`, plus defensive copies from `options()`.
- Ported behaviour is exercised by an embedded self-test with fake storage and
  a fake clock:
  `node js/parental.js --self-test` (199 checks plus 16 sabotage mutations).

## Licence text

```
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
