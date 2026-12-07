# Port notice — APL-TV `app/js/nav.js` → `js/keys.js`

Date: 2026-12-07
Lane: porter-keys (Potato IPTV / Orbit IPTV)
Upstream repository: <https://github.com/Knikt/APL-TV>
Upstream file: `app/js/nav.js` (14,751 bytes)
Upstream commit: `56127944fb38f2f57a63ef5299f2ffd2561054df` (default branch `main`)
Retrieved: 2026-12-07 via `raw.githubusercontent.com` (through the local HTTP proxy);
the byte size matches the one recorded in `docs/research/oss-port-scan-b.md` §2.1.

## Licence

The GitHub API licence badge for this repository reports `NOASSERTION`, but the
repository's `LICENSE` file is the MIT licence, as verified from its text:

```
MIT License

Copyright (c) 2026 Knikt (Gero Corp.)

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

APL TV is a media player. It ships with no channels, playlists or provider,
and its authors are not responsible for the content users choose to play.

Third-party names, logos and artwork belong to their respective owners and are
not covered by this license. The SF Pro fonts and the interface sounds are not
part of this repository.
```

The MIT permission text and the `Copyright (c) 2026 Knikt (Gero Corp.)` line are
kept verbatim in the file header of `js/keys.js`, which also carries a `MODIFIED`
statement as required by the licence.

## What was ported

From `app/js/nav.js`:

- `counts(e)` — one press = one action: suppression of the remote's
  "released, pressed" double keydown (`REPRESS_GAP_MS`), the 250 ms
  new-deliberate-press floor (`HOLD_MIN_MS`), the 450 ms arrow hold floor
  (`ARROW_HOLD_MS`) and the ~95 ms held-arrow pace (`ARROW_EVERY_MS`).
- `TV.isHeld()` — the same key held longer than 450 ms, with the 60 ms
  post-release grace.
- The OK-hold machine: `holdStart` / `holdFire` / `holdEnd`, `LONG_MS = 600`,
  `GAP_MS = 45`, the "no keyup ever seen" short-press fallback, the repeated
  OK that promotes to a long press, and the `swallowEnter` window that drops
  the OK closing the system keyboard.
- The screen stack `pushNav` / `popNav` / `topNav`, where only the top screen
  receives keys through `key(code, e)`, `ok()`, `longOk()`, `canHold()`,
  `onHoldStart()`.
- The geometric `Nav` helper: `getBoundingClientRect()` centres, per-direction
  filter, `gap() * cross + |delta| * 0.3` scoring, `onLongPress`, `onEdge`,
  `setTiles`, `focus`, `blur`, `refocus`, `neighbour`, `move`, `ok`, `key`.
- `TV.digit()` — keyCode to digit for the top row (48..57) and the numpad
  (96..105).

## Modifications (marked in `js/keys.js`)

- Removed the app-specific hooks `TV.sound.select/tick/edge/back`, `TV.lift`,
  `TV.calm`, `TV.later`, `TV.mark`, `TV.perf`, `TV.DEV`, plus the global
  "click a tile" mouse handler and `TV.addHotkey` / `TV.onAnyKey`.
- Replaced the two global window listeners with pure `handleKeyDown(e)` /
  `handleKeyUp(e)` functions and an optional `attach(doc)` that installs them
  together with the INPUT/TEXTAREA guard.
- Added `reset()` and `popNav()` without an argument for teardown.
- Added `setClock(fn)` / `setTimers(set, clear)` test seams so the timing
  machine can be verified without real waits.
- Added the local channel-number entry helper `createDigits(options)` (digit
  buffer, 2 s timeout, expiry callback), as specified by
  `docs/research/oss-port-scan-b.md` §4.1; APL-TV only supplies `TV.digit()`.
- Restructured the file as an ES5 module exposing the single global
  `window.OrbitKeys`; names otherwise follow the upstream functions.

## Verification

- `node js/keys.js --self-test` — 203 checks, `RESULT: PASS`, exit 0.
- 20 sabotage mutations (pacing constants, dedupe logic, hold machine, swallow
  window, digit range, digit timeout, Nav scoring/intercept, stack, attach
  guard, reset) each produce a failing self-test and exit 1.
- Loads in a browser-like `vm` context with only `window` defined.
