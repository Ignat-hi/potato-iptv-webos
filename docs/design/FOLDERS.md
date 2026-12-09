# Folders, categories and sorting — model + mount contract

Date: 2026-12-07. Lane: ux-folders. Module: `js/folders.js`. Tests:
`tests/folders.test.js`. This document is the contract for the landing page and
the channel panel; both are integrated later by the lead lane, which owns
`index.html` / `js/app.js` / `css/style.css`.

`js/folders.js` is a **pure model**. It creates no DOM, no CSS, no timers and no
network requests. The UI renders from the data described here and keeps the
visual language of `docs/DESIGN.md` («НОЧНАЯ ПЕЧАТЬ»): folder tiles and group
headers use the same tokens (`peat` surface, `flesh` ink, `sprout` focus,
`tally` live, `husk` metadata), one accent per element, no template cards and
no decorative numbering.

---

## 1. Load order and the single instance

`js/folders.js` must load after `js/favorites.js` and `js/channels.js`:

```html
<script src="js/favorites.js"></script>
<script src="js/channels.js"></script>
<script src="js/folders.js"></script>
<script src="js/app.js"></script>
```

Create exactly **one** instance per application and keep it for the session:

```js
/* app.js integration, after favoritesStore() has produced FAV */
var folders = window.OrbitFolders.create(safeStorage(), {
  favorites: FAV                    /* the SAME OrbitFavorites instance */
});
```

Rules:

- `safeStorage()` is the existing guarded `window.localStorage` accessor
  (`js/app.js` already has one; it may return `null`). A null or throwing
  storage is supported: the model keeps working in memory.
- **Pass the app's cached favorites instance.** `js/favorites.js` caches its
  list in memory. If `js/folders.js` creates a second instance on the same key,
  the two caches diverge until reload. Without `options.favorites` the module
  still uses the correct key (`orbit.favorites.v1`) and reads it at creation,
  but it will not observe later writes made by another instance.
- Do not create per-screen instances. Landing, panel, search and settings all
  read the same object.
- `options.channels` is optional. Default is `window.ORBIT_CHANNELS`. If the
  roster is replaced later (playlist import, Xtream), call
  `folders.setChannels(newArray)` or `folders.setChannels(function () { ... })`.
  The module never mutates or copies the roster records; views return the
  original channel objects.

---

## 2. Data model

```js
Folder = {
  id: 'f1',             /* stable, generated as f1, f2, ...; never reused */
  name: 'Кино',         /* trimmed, max 80 characters */
  order: 0,             /* 0..n-1, index in the custom-folder list */
  members: ['ntv']      /* channel ids, deduplicated, manual order */
}

SmartFolder = {
  id: 'favorites',      /* all | favorites | recent */
  name: 'Избранное',
  smart: true,
  order: -2,            /* all -3, favorites -2, recent -1 */
  members: ['ntv']      /* ids, read live */
}
```

- Smart ids `all`, `favorites`, `recent` are reserved; a custom folder can
  never take them.
- Membership is a set: `addMember()` never duplicates, loading drops duplicate
  ids, and `sortedChannels()` never yields a duplicate caused by membership.
- Limits: 50 folders, 500 members per folder, 50 recent ids, 80 characters per
  name. `createFolder()` returns `null` past the folder limit; `addMember()`
  returns `false` past the member limit.

Storage schema (`orbit.folders.v1`):

```json
{
  "v": 1,
  "seq": 3,
  "folders": [{"id": "f1", "name": "Кино", "order": 0, "members": ["ntv"]}],
  "recent": ["ntv", "demo1"],
  "sort": "number"
}
```

`seq` makes folder ids monotonic. Parsing is migration-safe: broken JSON, a
foreign/missing `v`, wrong shapes, duplicate/reserved folder ids and junk
members reset or are dropped without throwing. Folder `order` is renumbered
`0..n-1` on load. Unknown persisted sort names fall back to `number`.

`js/favorites.js` keeps its own key `orbit.favorites.v1` and schema
`{"v":1,"ids":[...]}`. `js/folders.js` never writes that key. Smart folder
`favorites` is literally `OrbitFavorites.list()`.

---

## 3. Category taxonomy

Fixed order, used for grouping, the `category` sort and the group headers:

| id | Russian label | Default heuristic |
|---|---|---|
| `news` | Новости | group «Новости», «Федеральные»; name/id news, вести, euronews, al jazeera, france 24/24, bloomberg, cnbc, nhk, cgtn, cnn, bbc, nbc, sky news, dw, rt |
| `sport` | Спорт | sport/спорт/футбол/хоккей, match tv, red bull, nba, nfl, ufc, boxing, матч |
| `movies` | Кино | movie(s), cinema, кино, фильм, film, hbo, star cinema, starz |
| `series` | Сериалы | series, сериал, soap |
| `music` | Музыка | music, музык, mtv, vh1, europa plus, радио |
| `kids` | Детям | kids, child(ren), cartoon, детск, мульт, nick, disney, boomerang, карусель |
| `docs` | Документальные | documentary, документ, discovery, national geographic, nat geo, animal planet, history, nature/природа, wildlife, животн, познават, наука |
| `regional` | Региональные | regional, регион, област, краев, городск, местн, local; `channel.region`; country with a regional marker |
| `other` | Другое | fallback |

Precedence in `assignCategory(channel)`:

1. `channel.category` if it names a bucket (English id or Russian synonym);
2. `channel.group` keywords; «Федеральные» is explicitly `news`;
3. non-empty `channel.region`, or a regional marker in `channel.country`;
4. `channel.name` + `channel.id` keywords, in the keyword-table order above
   (kids → sport → music → docs → movies → series → regional → news);
5. `channel.country` keywords;
6. `other`.

Matching is deterministic and mutates nothing: lower-case, `ё` folded to `е`,
punctuation/underscore to spaces, stems matched as substrings; 1–3 character
Latin tokens (`dw`, `rt`, `cnn`, ...) only match whole words. `channel.category`
wins over group and name, so a playlist's explicit genre is never overridden.

The table is data in `js/folders.js` (`CATEGORY_KEYWORDS`); extend it there, not
in `app.js`. `OrbitFolders.categories` is a copy; `categoryLabel(id)` returns
the Russian label.

### 3.1 Category folders (virtual)

Every taxonomy bucket is also addressable as a read-only virtual folder with the
id `cat:<key>` (e.g. `cat:news`). Matching is trimmed and case-insensitive
(`CAT:News` normalizes to `cat:news`); an unknown key (`cat:`, `cat:nope`) is an
unknown folder, so `sortedChannels` returns `[]` exactly as for any bad id.

- `folderSpec('cat:<key>')` yields a non-smart spec with `category: <key>` and
  the live member ids of that category; the existing sort/view path is reused.
- `sortedChannels({folder:'cat:<key>', sort?, query?})` returns only channels
  whose `assignCategory()` is that key, sorted by the current sort.
- `groupedChannels({folder:'cat:<key>'})` returns zero or one group.
- `categoryFolders()` lists non-empty buckets in taxonomy order as
  `{ id:'cat:<key>', key, name: categoryLabel(key), count }`, recomputed from
  the current roster on every call.
- Category folders are virtual: `getFolder`/`getMembers`/`hasMember` and the
  membership mutators do not recognize them; the UI reads `categoryFolders()`.

---

## 4. Sort registry

Built-ins:

| name | order |
|---|---|
| `number` | `channel.num`, else roster index + 1; then name, then id |
| `name` | `localeCompare` with `'ru'` and `{sensitivity:'base'}`; deterministic lower-case fallback; then number, then id |
| `category` | taxonomy rank; then number, then id |
| `manual` | the selected folder's membership order; then number, then id |
| `recent` | Recent order, newest first; then number, then id |

Guarantees:

- **Stable.** A stable merge sort; equal keys keep their input order. A custom
  comparator returning `0` for every pair must preserve roster/folder order.
- **No source mutation.** The source array is never sorted in place; every call
  builds and returns a new array. Channel records are shared references and
  must be treated as read-only by the UI.
- **Failure-safe.** An unknown sort name falls back to `number`. A factory that
  throws or returns a non-function falls back to `number`. A comparator that
  throws or returns `NaN` is treated as equality, so the panel still renders.

### Adding a sort

```js
/* Global: every instance sees it, and a persisted choice survives reload. */
window.OrbitFolders.defineSort('quality', function (context) {
  /* context: see below */
  return function (a, b) {
    var qa = bestQuality(a);   /* the host supplies its own helpers */
    var qb = bestQuality(b);
    return qa === qb ? 0 : (qa < qb ? -1 : 1);
  };
});

/* Instance-local: only this object, not persisted across reloads. */
folders.defineSort('my-sort', function (context) { /* ... */ });
```

Factory context:

```js
{
  sort: 'manual',                 /* resolved sort name */
  folderId: 'f1',                 /* 'all' | 'favorites' | 'recent' | custom id */
  smart: false,                   /* true for the three smart folders */
  folder: { id, name, order, members }, /* copy for a custom folder, else null */
  members: ['ntv'],               /* ids visible in this view, in membership order */
  memberIndex: { ntv: 0 },        /* id -> index in members */
  recent: ['ntv'],                /* recent ids, newest first */
  recentIndex: { ntv: 0 },
  numbers: { ntv: 4 },            /* id -> effective channel number */
  categoryById: { ntv: 'news' },  /* precomputed for this view */
  categories: ['news', 'sport', ...]
}
```

Register a global custom sort **before** `OrbitFolders.create()` if the saved
`sort` preference must be restored: the loader only accepts sort names known to
the global registry at creation time. `getSortNames()` returns instance-local
names first, then the global registry (built-ins first).

---

## 5. Views and the mount contract

### 5.1 Landing page (folder tiles)

```js
var smart = folders.getSmartFolders();   /* [all, favorites, recent] */
var custom = folders.getFolders();       /* order 0..n-1 */
```

- Render tiles in this order: All, Favorites, Recent, then custom folders.
  `smart` is `true` for the first three. A tile shows `folder.name` and
  `folder.members.length` (live count; favorites and recent update by
  themselves).
- Folder tile focus/selection is UI state; the model only answers `folder.id`.
- Empty custom list: show the New Folder action only; never a placeholder card.
- Per-folder colors from the theme lane are a separate model; `js/folders.js`
  stores no colors.

### 5.2 Channel panel (grouped list)

```js
var groups = folders.groupedChannels({
  folder: currentFolderId,   /* 'all' by default, or a smart/custom id */
  sort: sortName,            /* optional; current sort when omitted */
  query: searchQuery         /* optional; case-insensitive substring */
});
```

`groupedChannels()` returns only non-empty groups, in taxonomy order:

```js
[{ key: 'news', title: 'Новости', channels: [channelRecord, ...] }, ...]
```

- Default view: `folder: 'all'`, sort `number`. Channels inside each group are
  ordered by channel number, then name. Group headers use
  `title`/`key`; do not renumber or cap them.
- `sortedChannels(options)` returns the same flat array without grouping; use
  it when the panel is not sectioned (e.g. a custom folder in list mode).
- `folder` omitted/`''`/`'all'` means the whole roster. An unknown folder id
  returns `[]` — never silently falls back to all channels.
- `query` filters on name + id + group, case-insensitive, Cyrillic included.
  Empty/non-string means no filter.
- Channel records are the roster objects. Resolve the app's channel index by
  `channel.id`, never by array position in the view. Do not mutate records.
- Empty folder or no query hits: the panel shows its empty state; the caller
  distinguishes `[]` from a missing folder.

### 5.3 Favorites

Use the existing `js/favorites.js` instance for every toggle (`FAV.toggle`,
`FAV.add`, `FAV.remove`, the star button, the favorites-only filter). The smart
folder reads it live:

```js
folders.getSmartFolder('favorites').members  /* == FAV.list() */
folders.hasMember('favorites', id)           /* == FAV.has(id) */
folders.addMember('favorites', id)           /* delegates to FAV.add(id) */
```

Do not create a parallel favorites list and do not write
`orbit.folders.v1` for favorites. If there is no `js/favorites.js`, the smart
folder is empty and membership writes return `false`; nothing throws.

### 5.4 Recent

On a successful playback start (the same place the app persists
`orbit.channel`), call:

```js
folders.touch(channel.id);   /* alias: markWatched */
```

It moves the id to the front, removes duplicates, caps at 50 and persists.
Recent is a smart folder and can also be read as
`folders.getSmartFolder('recent').members` or
`folders.sortedChannels({folder: 'recent', sort: 'recent'})`. `clearRecent()`
returns how many ids were removed.

### 5.5 Sort menu and reordering

- Menu entries come from `folders.getSortNames()`; show Russian labels in the
  UI (the model exposes English ids only), e.g. number — «По номеру», name —
  «По имени», category — «По категории», manual — «Вручную», recent —
  «Недавние».
- Selecting a sort: `folders.setSort(name)`. It returns `false` for unknown
  names and persists the choice. The next `groupedChannels()` /
  `sortedChannels()` call without an explicit `sort` uses it.
- Folder reorder: `moveFolder(id, delta)` (or `moveFolderUp/Down`); orders are
  renumbered and persisted. Returns `false` at an edge.
- Manual member reorder: `moveMember(folderId, channelId, delta)` (or
  `moveMemberUp/Down`). This is the `manual` sort order. Smart folders are not
  manually reorderable; favorites order is add-order.

### 5.6 Suggested event wiring

| UI event | call |
|---|---|
| landing open | `getSmartFolders()`, `getFolders()` |
| folder tile OK | set `currentFolderId`, then `groupedChannels({folder})` |
| search keystroke | `groupedChannels({folder: currentFolderId, query})` |
| star pressed | existing `FAV.toggle(id)`; refresh the panel’s star state |
| playback started | `touch(id)` |
| sort chosen | `setSort(name)`, re-render |
| folder drag/arrow | `moveFolder(id, delta)` / `moveMember(...)` |
| roster replaced | `setChannels(newRoster)` |

No debounce is required: the roster is small and all calls are synchronous,
in-memory array work (stable merge sort, no DOM, no storage writes except on
mutations).

### 5.7 Category folders in the UI (landed 2026-12-08)

- The channel panel's default view (`folderFilter === 'all'`, favorites off)
  renders one tile per `categoryFolders()` entry: `.card.is-folder` with
  `data-folder="cat:<key>"`, the category name and its live count on the
  ticket stub. Tiles stay in the `channels` zone, so D-pad/pointer navigation
  and `scrollRail` are unchanged.
- OK on a tile enters `sortedChannels({folder: 'cat:<key>'})`; BACK returns to
  the folder layer with the ring on the tile just exited. A second BACK leaves
  the panel. Empty categories are not rendered.
- The landing «Папки» row order is smart folders → category folders → custom
  folders; a smart `all` opens the folder layer, a category opens its filtered
  panel.
- Category folders are read-only: membership actions on `cat:` ids are
  refused, and the theme scope for a category is `folder:<key>` (not the raw
  `cat:<key>` id), so existing per-folder accents apply.

---

## 6. API summary

Module: `version`, `defaultKey`, `favoritesKey`, `categories`,
`categoryLabel(id)`, `assignCategory(channel)`, `create(storage, options)`,
`defineSort(name, factory)`, `getSortNames()`.

Instance: `getFolders`, `getFolder`, `getSmartFolders`, `getSmartFolder`,
`createFolder`, `renameFolder`, `deleteFolder`, `moveFolder`,
`moveFolderUp/Down`, `getMembers`, `hasMember`, `addMember`, `removeMember`,
`moveMember`, `moveMemberUp/Down`, `touch`/`markWatched`, `getRecent`,
`clearRecent`, `getSort`, `setSort`, `getSortNames`, `defineSort`,
`sortedChannels`, `groupedChannels`, `categoryFolders`, `setChannels`,
`assignCategory`, `categoryLabel`, plus data copies `categories`, `version`,
`key`.

Return conventions: mutating methods return `true`/`false`; `createFolder`
returns the folder copy or `null`; `getFolder`/`getSmartFolder` return a copy
or `null`; list methods return new arrays. Storage errors are swallowed:
state stays correct in memory and the write is simply skipped.

---

## 7. Verification

From the repository root:

```
node tests/folders.test.js ./js/folders.js
node tests/folders.test.js ./js/folders.js --self-test
python -I tools/lint.py
```

The normal run checks 287 assertions: CRUD, defaults, category fixtures and the
real `js/channels.js` roster, every built-in sort, custom sorts and their
fallback, stability, source-array immutability, favorites interop against the
real `orbit.favorites.v1` key, persistence round-trip, schema sanitization,
storage failures, and the `cat:<key>` virtual category folders (including
duplicate roster ids not inflating a tile's count). `--self-test` applies 38
one-line mutations (unstable merge, internal arrays returned, category loss,
favorites-key collision, membership duplication, missing writes, stale category
counts, unknown category accepted, duplicate-id overcount, ...); every mutant
must fail at least one check.
