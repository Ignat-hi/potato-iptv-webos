# Port notice — js/awake.js (webOS screensaver hold-off)

- Source repository: `ohmybahgosh/TiviBro`
- Source file: `app/js/awake.js` (9,392 bytes)
- Commit: `0e82414977acaef020df826748797ff6543e67e4` (branch `main`, verified 2026-12-07)
- Licence: MIT, `Copyright (c) 2026 OhMyBahGosh`
- Ported into: `js/awake.js` (new file), 2026-12-07
- Upstream URL:
  `https://github.com/ohmybahgosh/TiviBro/blob/0e82414977acaef020df826748797ff6543e67e4/app/js/awake.js`

The upstream copyright line and the complete MIT licence text are reproduced in
the header of `js/awake.js`.

## Behaviour kept

- Registers with
  `luna://com.webos.service.tvpower/power/registerScreenSaverRequest`
  using `{ subscribe: true, clientName }`.
- Treats every subscription message carrying a non-null `timestamp` as the
  TV's screensaver question and answers
  `luna://com.webos.service.tvpower/power/responseScreenSaverRequest`
  with `{ clientName, ack, timestamp }`; the timestamp is echoed.
- `ack: false` while the player is playing, loading or buffering.
- `ack: true` when paused, when `document.hidden` is set, and after the two
  grace periods: 90 s since playback was last active, 180 s since the last
  input. A paused player drops the playback grace but keeps the input grace,
  as upstream did.
- "Already registered" (`/already registered/i` on `errorText`) retries once
  under a page-unique name, `orbit.awake.<base36 of the clock>`.
- No answer while no bridge is available; no exception and no log output.

## Deliberate changes

- ES5 module (`var`/`function` only) exposing `window.OrbitAwake`; no timers.
- The luna bridge is an injectable transport
  `{ request(uri, params, cb), subscribe(uri, params, cb) }`, defaulting to
  `window.OrbitLuna`. The default wrapper forwards `OrbitLuna.subscribe`'s
  `onFail` into the same handler, so a refused subscription can trigger the
  page-unique retry.
- State, clock, visibility and grace lengths are injectable through
  `OrbitAwake.create(options)`; the default state getter reads
  `window.OrbitApp.state` (`js/app.js:2841`), i.e. the app's `S` object.
- `tick()` is an external, timer-free re-evaluation that records playback
  activity and returns the current hold decision; `touch(when)` records input.
- Dropped: Android `Platform.keepAwake` branch, TiviBro's own `Saver`
  integration, `Log` calls, JSON `PalmServiceBridge` handling (the transport
  owns it), and the `Player`/`playerNow()` object coupling.

## Integration anchors

- State read per question/tick: `S.playing`, `S.loading`, `S.buffering`
  (optional), `S.paused`, `S.lastInput` (epoch ms; 0 = never).
- Visibility: `document.hidden` is read live unless `hidden` is injected.
- `S.lastInput` does not exist in `js/app.js` yet. Either set it from the
  `act_()` remote wrapper (`js/app.js:1830`) and pointer handlers, or call
  `window.OrbitAwake.touch()` from those paths.
- Load `js/awake.js` before `js/app.js` (after `js/luna.js` is fine; the
  transport is resolved lazily) and call `window.OrbitAwake.start()` once at
  boot, after `window.OrbitApp` exists (the state getter is lazy, so an early
  call is harmless). Call `tick()` from player state changes if a precise
  stop time is wanted; the question handler already samples state.
- Browser/emulator: no `OrbitLuna` or `available === false` leaves the module
  in phase `unavailable` and silent; `tick()` retries if the bridge appears
  later.

## Device verification (LG OLED55E6V, webOS 3.0, firmware 05.70.45)

1. Does `registerScreenSaverRequest` accept a homebrew app and return a
   subscription success (`returnValue: true`) on this firmware?
2. What is the exact question shape — is the field named `timestamp`, is it a
   number, and does a message without it exist?
3. Does `responseScreenSaverRequest` with `{ clientName, ack, timestamp }`
   actually hold the screensaver off (`ack:false`) and release it (`ack:true`)?
4. What is the `errorText` when a previous page still holds the client name —
   does it contain "already registered", and does the page-unique retry work?
5. Does `document.hidden` become true when the app is sent to the background
   on webOS 3.0, and does the TV then still ask?
