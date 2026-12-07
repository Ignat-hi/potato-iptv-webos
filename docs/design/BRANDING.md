# Branding — custom channel names and icons

Status: model, icon pack, tests and integration contract done (2026-12-07).
Lane: `ux-branding`. Files: `js/branding.js`, `tests/branding.test.js`,
`tools/make_channel_icons.py`, `assets/branding/` (11 PNG + README),
this document. `js/names.js`, `js/app.js`, `index.html`, CSS and the roster are
untouched by this lane.

## 1. Decision: `js/branding.js`, not an extension of `js/names.js`

`js/names.js` is a **stateless text-cleaning pipeline**: `clean(name, opts)` and
`compile(rules, opts)` turn a provider name into a display name, with an
embedded 329-check fixture corpus and a frozen public API (`OrbitNames`). It has
no storage, no per-channel state and no icon concept.

Branding is **persistent per-channel presentation state**. Bolting a storage
key, a path whitelist and an icon model onto `names.js` would change its
contract, mix two concerns in one global and risk its corpus. Instead:

- `js/names.js` is unchanged — its API and `node js/names.js --self-test`
  (329 checks) stay exactly as they were.
- `js/branding.js` owns custom names, icons and persistence. For the *fallback*
  channel name it calls `OrbitNames.clean()` lazily **if that module is
  loaded**, so the cleaner is consumed, not forked. Without `names.js`,
  branding still works on the raw roster name.

This is the documented “names.js is too narrow” branch of the plan.

## 2. Data model

Storage key: `orbit.branding.v1` (overridable through `create(storage, {key})`).

```json
{
  "v": 1,
  "channels": {
    "ntv": {
      "name": "НТВ HD",
      "icon": { "kind": "png", "src": "assets/branding/news.png" }
    },
    "demo1": {
      "name": "",
      "icon": { "kind": "emoji", "char": "📺" }
    }
  }
}
```

- `v` is the schema version, currently `1`. Any other version is ignored on
  load (the instance starts empty) and rewritten as `1` on the next write.
  A future migration must branch on `v`; it must not accept unknown versions.
- `channels` maps a channel `id` to `{name, icon}`. Entries with neither a name
  nor an icon are not persisted. A channel with both fields empty is deleted.
- `name` is `''` when the user has no custom name. The roster name then wins.
- `icon` is `null` or one of the two custom kinds in §4.
- Limits: 500 channels on load (`MAX_CHANNELS`), 40 code units per name
  (`NAME_MAX`), 16 per emoji, 160 per icon path.
- Unknown fields are ignored. Broken JSON, wrong shapes, foreign versions,
  invalid paths, invalid emoji and empty entries are dropped silently.
- Storage is injected (`create(storage)`); `create()` with no argument binds
  `window.localStorage` in a `try/catch`, and `create(null)` is memory-only.
  Every `getItem`/`setItem`/`removeItem` failure is swallowed: memory remains
  authoritative, the write is skipped, nothing throws.

## 3. Name resolution and normalization

| Order | Source | Behaviour |
|---|---|---|
| 1 | custom name | normalized; **never** re-cleaned |
| 2 | `channel.name` | normalized, then `OrbitNames.clean()` when loaded and `opts.clean !== false` |
| 3 | `channel.id` | normalized, capped at 40 |
| 4 | nothing | `name: ''`; the icon falls back to `#` |

Normalization (`OrbitNames.normalizeName` is not used here — this is the
branding-owned `OrbitBranding.normalizeName`):

- strings and finite numbers are accepted; everything else becomes `''`;
- non-whitespace C0/C1 control characters are removed;
- every run of ES5 whitespace (space, TAB, NBSP, LS/PS, BOM, ...) collapses to
  one space;
- outer whitespace is trimmed;
- the result is capped at 40 code units, a trailing space created by the cap is
  removed, and a surrogate pair is never split (emoji in names stay valid).

`resolve(channel, {clean:false})` disables only step 2's cleaner; a custom name
is always taken literally.

## 4. Icon model and resolution precedence

Custom icon kinds (what `setIcon` stores):

```js
{ kind: 'png',   src:  'assets/branding/tv.png' }  // bundled PNG
{ kind: 'emoji', char: '📺' }                                  // platform glyph
```

`resolve()` can additionally return the roster logo and the generated initial:

```js
{ kind: 'logo',    src:  'assets/logos/ntv.png' }  // channel.logo
{ kind: 'initial', char: 'N' }                     // generated mark
```

Precedence, in this exact order:

| Order | Tier | Condition | Result kind |
|---|---|---|---|
| 1 | custom PNG icon | stored `{kind:'png'}` with a valid path | `png` |
| 2 | bundled channel logo | `channel.logo` is a safe bundled path | `logo` |
| 3 | custom emoji icon | stored `{kind:'emoji'}` | `emoji` |
| 4 | generated initial | always | `initial` |

The ordering is literal and deliberate: a broadcaster's own station mark is
stronger branding than a generic emoji. A custom **PNG** is the explicit
override tier above the logo. Consequence: choosing an emoji for a channel that
already ships `channel.logo` (currently only `ntv`) stores the emoji but the
card keeps the logo; to replace a logo with a symbol, pick a PNG ticket mark.
If the operator later wants emoji above the logo, change the two `else if`
branches in `resolve()` and the precedence table/tests with it.

The initial is the first letter or digit of the resolved name (Latin, Latin-1,
Greek, Cyrillic; decorative prefixes are skipped), uppercased. If the name has
none, the id is scanned; if that also has none, the mark is `#`.

### Path validation

A custom icon path must be:

- a string, trimmed, length ≤ 160;
- prefixed **case-sensitively** with `assets/` (webOS serves a case-sensitive
  package);
- ending in `.png` (extension case-insensitive);
- made only of `[A-Za-z0-9_/.-]` — this rejects schemes, `?`, `#`, spaces,
  backslashes, percent-escapes and HTML metacharacters;
- free of `..` (no traversal).

`channel.logo` uses the same safe-path rule but also accepts `.svg`, `.jpg` and
`.jpeg`. Remote logos from M3U/Xtream (`https://…/ntv.png`) are **not** used by
the resolver; the existing `<img>` path in `app.js` continues to handle them.
Branding returns only bundled assets.

### Emoji validation and palette

Accepted emoji: a string, trimmed, 1–16 code units, at least one non-ASCII code
unit, no whitespace, no C0/C1 controls and no `< > " & '`. This admits VS16
(`❤️`) and ZWJ sequences while rejecting plain ASCII, markup and multi-glyph
strings with spaces.

`OrbitBranding.emojiGroups` is the quick-pick palette: 8 groups (`tv`, `news`,
`film`, `sport`, `music`, `kids`, `docs`, `other`), 4–7 items each, unique
characters, restricted to Emoji 1.0 / Unicode ≤ 8.0 so the Chromium 38 font
stack on webOS 3.0 does not show tofu. Labels are control-room vocabulary
(«Эфирный монитор», «Тэлли эфира», «Финишный флаг»), not generic category
names. Emoji are rendered by the platform font, so they **cannot** carry the
«НОЧНАЯ ПЕЧАТЬ» inks; they are the unbranded quick tier. The PNG pack is the
branded tier.

## 5. PNG icon pack

`assets/branding/` contains 11 original 128×128 RGBA PNGs. Each is
a printed ticket stub — peat field `#171009`, cream keyline `#F2E5CC`, two
ticket notches — carrying one bold broadcast/control-room glyph with a single
sprout `#C89BF0` or tally `#FFB454` accent:

| File | Mark |
|---|---|
| `tv.png` | on-air monitor with a tally lamp |
| `news.png` | newsprint sheet with a tally headline |
| `film.png` | clapperboard |
| `sport.png` | chequered finish flag |
| `music.png` | VU meter with a tally peak |
| `kids.png` | pinwheel |
| `docs.png` | film reel |
| `series.png` | stacked episode slates with a play triangle |
| `radio.png` | broadcast tower with signal arcs |
| `testcard.png` | test card / colour bars |
| `other.png` | printer's asterisk |

Specs: 128×128, 8-bit RGBA (PNG colour type 6), non-interlaced, filter 0,
transparent outside the stub, ~1–2 KB each (~14 KB total). Bold shapes and a
5 px keyline at this size keep the marks legible in a 10-foot UI.

Generated locally by `tools/make_channel_icons.py` using only the Python
standard library (no Pillow, no downloads): a 4× supersampled rasterizer and a
zlib/struct PNG writer. The script writes each icon to a temp file, verifies
dimensions/RGBA/filter bytes/transparent margins/coverage and cross-file
uniqueness, then atomically replaces the asset:

```powershell
python -I tools/make_channel_icons.py
python -I tools/make_channel_icons.py --check
python -I tools/make_channel_icons.py --sheet   # scratch QA sheet in _shots/
```

The pack is original project artwork, not third-party icon art and not a
broadcaster trademark. See `assets/branding/README.md`.

The picker does not scan the directory (webOS packages expose no file listing
to page JS). `js/branding.js` carries the manifest as `ICON_PACK`, exposed as
`OrbitBranding.iconPack` — 11 `{id, src, label}` records, one per file. The
baseline suite enforces the contract in both directions: every manifest `src`
must be an existing `assets/branding/*.png` that decodes as 128×128 RGBA
(8-bit, colour type 6), and the set of PNG filenames on disk must equal the
manifest set exactly. Adding or removing a mark therefore means updating the
generator's `ICONS`, the module manifest and the README together; a drift fails
the suite. `ICON_PACK` is defined beside `EMOJI_GROUPS` and uses the same
`{id, ..., label}` shape, so a picker can render both tiers from one loop.

## 6. API reference

```js
var branding = OrbitBranding.create(window.localStorage);
// or: OrbitBranding.create(null)   — memory only
// or: OrbitBranding.create(store, { key: 'orbit.branding.v1' })
```

Instance methods:

| Method | Result |
|---|---|
| `resolve(channel, opts)` | `{name, icon}`; no mutation of `channel` |
| `get(id)` | `{name, icon}` copy; unknown → `{name:'', icon:null}` |
| `has(id)` | `true` when an entry exists |
| `count()` | number of entries |
| `entries()` | `[{id, name, icon}]`, sorted by id, copies |
| `setName(id, value)` | `true` when a custom name is set after the call; an empty value clears and returns `false` |
| `setIcon(id, icon)` | `true` when a valid icon is set; `null`/`undefined` clears and returns `false`; an invalid icon returns `false` and keeps the previous one |
| `clearName(id)` | `true` when a name was removed (icon stays) |
| `clearIcon(id)` | `true` when an icon was removed (name stays) |
| `clear(id)` | `true` when the whole entry was removed |
| `reset()` | number of entries removed; drops the storage key |
| `prune(validIds)` | removed ids; `validIds` is an array or `{id: true}` map |

Module helpers: `version`, `schema`, `defaultKey`, `emojiGroups`, `iconPack`,
`normalizeName(value, max)`, `initialFor(name, fallback)`,
`isCustomIconPath(value)`, `isBundledPath(value)`, `isEmojiChar(value)`.
`emojiGroups` and `iconPack` are static snapshots built once at load (copies of
the internal tables, not live views); read them, do not mutate them.

Writes are skipped when nothing changes (same name, same icon, no-op prune).
Reads never write.

## 7. Integration contract (for the later `app.js` / panel / landing lane)

Prerequisites:

1. Add `<script src="js/names.js"></script>` **before**
   `<script src="js/branding.js"></script>` if cleaned roster names are wanted.
   Neither file is in `index.html` today; `branding.js` works without
   `names.js`, but then `channel.name` is shown raw.
2. Add the global `OrbitBranding` to `.eslintrc.json` and `.jshintrc` when the
   first consumer references it (this lane deliberately does not edit the lint
   configs while other lanes own them).

Create once, after the roster is known:

```js
var branding = OrbitBranding.create(window.localStorage);
```

Render a card / landing tile / banner:

```js
var view = branding.resolve(channel);      // -> {name, icon}
nameNode.textContent = view.name;          // textContent, never innerHTML

if (view.icon.kind === 'png' || view.icon.kind === 'logo') {
  img.src = view.icon.src;                 // bundled path only
  img.hidden = false;
  fallbackNode.hidden = true;
} else {
  fallbackNode.textContent = view.icon.char; // 'emoji' | 'initial'
  fallbackNode.hidden = false;
  img.hidden = true;
}
```

No DOM is touched by `branding.js`; the consumer owns the elements, `alt`
text, hiding and focus styling. `resolve()` is cheap (object lookup plus a
name normalization; the cleaner is called only when `names.js` is loaded) and
safe to call on every render/focus.

Editor flow (later settings panel):

- fill the emoji picker from `OrbitBranding.emojiGroups`;
- fill the PNG picker from `OrbitBranding.iconPack` (`{id, src, label}`) and
  store the chosen record's `src` as `{kind:'png', src:'assets/branding/<file>.png'}`;
  the list is bundled data, so the picker needs no directory scan or network;
- `setName(id, value)` / `setIcon(id, value)` on commit;
- `clearName(id)`, `clearIcon(id)`, `clear(id)` for the reset actions;
- after importing/replacing the roster, call `branding.prune(rosterIds)` so
  overrides for channels that no longer exist do not accumulate;
- a settings export/import can read `entries()` and replay `setName`/`setIcon`.

## 8. Verification

```powershell
node js/names.js --self-test
node tests/branding.test.js ./js/branding.js ./js/names.js
node tests/branding.test.js ./js/branding.js ./js/names.js --self-test
python -I tools/make_channel_icons.py --check
python -I tools/lint.py
```

Evidence at delivery: names self-test 329 checks / 0 failed; branding baseline
304 checks / 0 failed; 37 sabotage mutants, all caught (a mutation that leaves
the suite green is reported as a hole); icon generator verifies 11 files.
The full lint gate is reported in the lane report; at delivery time ESLint and
JSHint were red only on files owned by other in-progress lanes, while both
new JS files passed targeted runs (see the report for exact output).

## 9. Known limits

- Emoji appearance is owned by the platform font; the palette is curated for
  coverage, not for the app's inks. The PNG pack is the branded path.
- Custom images are bundled paths only. There is no file upload and no network
  fetch, so a user cannot point at an arbitrary URL (by design).
- The logo-above-emoji ordering is literal (§4); see the consequence note.
- `channel.logo` values that are remote URLs are ignored by `resolve()`; the
  existing card image path still renders them until integration switches to
  the resolver.
- 500-channel override ceiling is enough for the current roster and far above
  a realistic hand-curated set; it bounds a corrupted storage payload.
