# Port notice — `js/deadlist.js`

## Source

- Repository: `ohmybahgosh/TiviBro`
- Commit: `0e82414977acaef020df826748797ff6543e67e4` (`main`)
- File: `app/js/deadlist.js` (8,911 bytes)
- Retrieved: 2026-12-07

## Licence

MIT License

Copyright (c) 2026 OhMyBahGosh

The full MIT text is reproduced in the header of `js/deadlist.js`.
This port is a modified work, not a verbatim copy.

## Behaviour carried over

- Per-channel failure streaks, keyed per playlist by a stable channel key
  (never by display name). Two failed tries inside three days mark a channel
  "not playing lately"; the first success clears the streak and the mark.
- Provider-wide HTTP answers (401, 403, 407, 418, 429, 456, 458 and 5xx) do
  not create channel marks, so one outage cannot mark every channel.
- Per-playlist outage signal: five or more unique channels failed with a
  provider HTTP status and at most one in five played (`plays * 4 <= fails`)
  raises at most one warning per 24 hours.
- At most 300 marked channels per playlist, evicting the oldest last failure.

## Changes for Orbit IPTV

- ES5 module, one global `window.OrbitDeadlist`, no DOM, no Store/UI/Library/
  saveSettings dependencies.
- Injectable localStorage-compatible storage, injectable clock (`options.now`
  or the per-call `now` argument), injectable limits/cap.
- One versioned storage key `orbit.deadlist.v1`:
  `{"v":1,"playlists":{...},"warned":{...}}`; corrupt/foreign data is
  discarded silently. Maps use a null prototype, so keys such as `__proto__`
  are ordinary data.
- Provider-outage counters are kept per instance/session like the source;
  only the warning timestamp is persisted with the marks.
- Public API: `create`, `noteFail`, `noteSuccess`, `isDead`, `playlistHealth`,
  `purge`, `onChange`; the same methods exist on the default singleton.
- Integration is left to `js/app.js` (`onMediaFail()`, the `playing` event,
  card/guide badge); this module draws nothing.

## Tests

- `node tests/deadlist.test.js ./js/deadlist.js` — 167 checks, PASS.
- `node tests/deadlist.test.js ./js/deadlist.js --self-test` — 31 sabotage
  mutations, each must fail at least one check, PASS.
- `node js/deadlist.js --self-test` — same suite and sabotage pass, PASS.
- `npx es-check es5 js/deadlist.js` — ES5 parse, PASS.
