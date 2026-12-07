# Port notice — js/names.js (TiviBro channel-name cleaner)

Date: 2026-12-07
Status: ported as a new module, self-tested; not yet wired into the app.

## Source

| | |
|---|---|
| Repository | https://github.com/ohmybahgosh/TiviBro |
| File | `app/js/names.js` (16,325 bytes) |
| Revision | `main` @ `0e82414977acaef020df826748797ff6543e67e4` |
| Licence | MIT (LICENSE text verified) |
| Ported to | `js/names.js` (new file, 34,094 bytes) |

## Licence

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

The same copyright line and MIT text are kept verbatim in the header of
`js/names.js`, as the licence requires.

## What was changed

- Store/I18n coupling removed. `Store.playlist.names` is no longer read; the
  caller passes a configuration object to `clean(name, opts)` or
  `compile(rules, opts)`. The module has no globals other than
  `window.OrbitNames`.
- ES6 `Map` memo replaced with a bounded plain-object memo (2000 entries).
- The `u`-flag emoji regex (with `\u{1F000}-\u{1FAFF}`) replaced with an ES5
  alternative over the same code points, spelled as surrogate pairs:
  `D83C/DC00-DFFF`, `D83D/DC00-DFFF`, `D83E/DC00-DEFF`. The BMP symbol ranges,
  ZWJ, VS16 and keycap code points are unchanged.
- Group cleaning (`cleanGroup`, `cleanGroupWith`, `gprefixes`, `gsuffixes`) and
  the idle/empty predicates (`idle()`, `empty()`, `hideIdle()`) are not ported;
  they depend on other TiviBro modules or belong to a separate feature. The
  `idle` cleaning rule itself is ported.
- A public API was added (`window.OrbitNames`) with `clean`, `compile`,
  `defaultRules`, `makeConfig`, `ruleList` and `version`.
- A 131-name self-test corpus (every rule class, safety, user lists, escaping,
  Cyrillic, emoji, idempotence) is embedded and runnable with
  `node js/names.js --self-test`.
- Non-string input is hardened instead of throwing: a finite number becomes its
  text, any other non-string becomes `''`.
- User prefix/suffix lists may also be passed as one comma-separated string
  (`"ZZZ |,XX "`); arrays remain the primary form.

## Behaviour preserved

- Four rules on by default: country/region prefixes, category/package prefixes,
  quality/format suffixes, decorative symbols.
- Five rules off by default: time-zone feeds, short bracketed tags, free-service
  prefixes, country codes/names at the end, idle status notes.
- Prefix rules require a separator or brackets, so `USA Network` and `UK Gold`
  survive; quality tags require whitespace or a separator in front, so `WHD`
  and `TSN4` survive.
- Decorative-symbol removal keeps a space except before punctuation
  (`2026™: Pitch` -> `2026: Pitch`).
- Safety: any step that would leave an empty or numeric-only name is undone,
  and a final result without a real character falls back to the trimmed input.
  `USA |`, `|UK| 123` and `1080 1080` are returned unchanged.
- Untouched names are only trimmed; changed names are collapsed and stripped of
  leading/trailing separators.
- User prefixes/suffixes are literal and case-insensitive; regex
  metacharacters (`A+B`, `C++`, `(x)*`, `$`, `.`) are never compiled.

## Documented divergence from upstream

`compile(cfg)` honours `enabled: false` and returns the input unchanged.
Upstream `compile()` ignored `enabled` (only its `cleanerFor()`/`cleanWith()`
path honoured it). This port applies the upstream public-path semantics to both
entry points.

## Verification

- `node js/names.js --self-test` -> `names self-test: 329 checks, 0 failed`,
  exit 0. The corpus has 131 fixtures; every fixture is cleaned and then
  cleaned again (idempotence).
- Differential fuzz against the pinned upstream module: 24,000 generated names
  across 6 configurations (default, feeds+brackets, services+countryEnd+idle,
  all rules on, all four default rules off, user prefix/suffix lists), zero
  output mismatches and zero non-idempotent results.
- Sabotage: 19 of 19 mutations make the self-test fail (each of the 9 rules,
  the `ok()` safety guard, both tidy passes, user prefix matching, user suffix
  matching, literal-vs-regex prefix matching, the leading/trailing star matcher,
  the D83E emoji range, the punctuation gap rule and `enabled: false`).
- ES5 scan: no arrows, `let`/`const`, `class`, template literals, `Promise`,
  `fetch`, `Map`, `Set`, `Array.from`, `String.includes`, `Object.assign`,
  `for-of` or `\u{...}` escapes. Loaded in a VM with only `window` defined:
  `window.OrbitNames` is present and cleans names correctly.
- `python -I tools/lint.py` -> exit 0: ESLint, JSHint, Ruff and Pylint all
  clean. The emoji joiners (VS16, ZWJ, keycap combiner) are matched as separate
  regex alternatives because ESLint's `no-misleading-character-class` forbids
  them inside a character class.

## Integration anchors (not changed by this port)

1. `js/app.js:268` `normalizeChannel(raw, i)` — add a `displayName` field to the
   object returned at `js/app.js:288-323` (the raw `name` is set at line 291):
   `displayName: OrbitNames.clean(name, settings.names)`. Keep `name` raw for
   stream/EPG identity and for the EPG matcher's first pass.
2. `js/app.js:1948` `addChannelsFromPlaylist(list)` — it already funnels every
   playlist row through `normalizeChannel()` at `js/app.js:1978` with
   `name: e.name` at line 1980, so the `displayName` above covers M3U and
   Xtream rows without touching this function.
3. `js/epg.js:687` `matchChannelId(channel, epgChannels)` — keep the current
   raw exact match (candidates array at `js/epg.js:706`), then add a second
   pass using cleaned names: `normalizeKey(OrbitNames.clean(source.name, cfg))`
   and `normalizeKey(OrbitNames.clean(names[inner], cfg))`. The second pass must
   run only after the raw pass fails, so an exact `tvg-id`/raw-name match keeps
   priority.
4. `index.html:197` loads `js/app.js`; add `<script src="js/names.js"></script>`
   before it (for example next to `js/luna.js` at line 194). The module is a
   plain ES5 global script and has no load-order dependency.
5. `THIRD_PARTY_NOTICES.md:46-49` currently lists TiviBro under "MIT — only
   studied, code not copied". That statement is now stale: `js/names.js` is
   copied and modified MIT code. The integrator must move the entry to the
   section that records included MIT code (this lane was not allowed to edit
   that file).

## Configuration for a future settings page

```js
var cfg = OrbitNames.makeConfig();      // { enabled, rules, prefixes, suffixes }
cfg.rules.services = true;              // one switch
cfg.prefixes = ['ZZZ |', 'PKG '];       // literal, case-insensitive
var cleanName = OrbitNames.compile(cfg); // compile once, reuse for a list
```

`OrbitNames.ruleList` carries `{ id, label, on, examples, note }` for every
switch, in display order. `OrbitNames.defaultRules` is a copy of the default
switches and is safe to store or display.
