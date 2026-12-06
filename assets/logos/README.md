# Channel logos

Local channel logos used by the launcher, served from the app bundle (no network access at runtime).

## File naming convention

One file per channel, named after the channel ID:

```
assets/logos/<channelId>.<ext>
```

* `<channelId>` is the `id` field of the channel object in `js/channels.js` — the same string, lowercase,
  no spaces, no transliteration of the display name. Example: the channel object whose `id` is `ntv`
  uses `assets/logos/ntv.png`.
* `<ext>` is one of `png`, `svg`, `jpg`. The channel's `logo` field in `js/channels.js` must name the
  same file: the app loads that exact path and does not try other extensions.
* Exactly one file per channel ID. Do not add `ntv.png` *and* `ntv.svg`: pick the better source.

## What the app loads

The launcher does **not** probe extensions. For a channel card it requests exactly one URL — the
string in the channel's `logo` field (`js/channels.js`) — and then:

1. if the image loads, the card shows it;
2. if the file is missing or fails to decode, the image element is hidden and the channel's NAME is
   rendered as text on the card.

There is therefore no `png -> svg -> jpg` chain: a failed `.png` is not retried as `.svg`, and the
text fallback is the normal, intended result for a channel without a logo file — a missing logo is
never an error and never shows a placeholder image.

## Demo channels

`demo1`, `demo2` and `demo3` (see `js/channels.js`) intentionally have **no** logo files and must keep
using the text fallback. Do not create `demo1.png`, `demo2.png`, `demo3.png` (or `.svg` / `.jpg`) and do
not invent artwork for them: they are sample entries, not real broadcasters.

## Current channel list

The `ntv` entry is currently disabled in `js/channels.js`: the webOS media element cannot fetch
the stream from `cdn.ntv.ru` directly. As of 2026-12-07 all five archived stream URLs answer 200
(206 with `Range`) to the exact TV profile, and an in-page XHR also gets 200, yet `<video>`
still stalls silently after `loadstart` (`readyState 0`, `networkState 2`, no error; a 404
playlist looks identical). A LAN byte relay (`tools/companion`) was verified to play it
(`readyState 4`, 60 s buffered). `ntv.png` is kept so the entry can be restored with a relay;
it remains the naming example used above.

## Guidelines for new logos

* **Format:** PNG preferred (truecolour or indexed, 8-bit). SVG is accepted only if it is clean vector
  that renders correctly in the TV browser — LG webOS 3.0 is Chromium 38, so avoid SVG features added
  after SVG 1.1 and always ship an explicit `viewBox`.
* **Size:** square, 512 x 512 target; never below 256 x 256. Do not ship above 512 px: every decoded
  logo costs roughly `width * height * 4` bytes of TV memory, and the cards render far smaller.
* **Background:** transparent preferred. A logo whose own mark is a filled square (like NTV) keeps its
  background — it is part of the artwork, not padding.
* **Weight:** keep each file in the low tens of KB; the whole set is loaded from the app package.
* **Authenticity:** download the real broadcaster logo from a source that states its licence. Never draw,
  approximate or reconstruct a logo by hand, and never hotlink: the TV has no reliable network access for
  assets.

## Downloaded files

| File | Source (file page) | Direct URL fetched | Licence | Fetch date (UTC) |
| --- | --- | --- | --- | --- |
| `ntv.png` | https://commons.wikimedia.org/wiki/File:NTV_logo_2003.svg | `https://thumb.wikimedia.org/wikipedia/commons/thumb/1/1a/NTV_logo_2003.svg/960px-NTV_logo_2003.svg.png` (authoritative: `https://upload.wikimedia.org/wikipedia/commons/1/1a/NTV_logo_2003.svg`) | Public domain (Wikimedia Commons `LicenseShortName` = "Public domain", `Copyrighted` = false) — **trademarked**: the mark remains a trademark of its owner, which is not a copyright claim | 2026-11-26 |

### Provenance of `ntv.png`

* Logo of the Russian television channel NTV (НТВ), version of 2003 — still the mark in use.
* Upstream is the vector `NTV_logo_2003.svg` (200 x 200 user units, one path, `#39a82a` field with the
  white `НТВ` wordmark; the file itself has no `viewBox`, only `width`/`height`, which is why it was not
  shipped as `ntv.svg` — without a `viewBox` the drawing does not scale inside a larger card box).
* Rendered by Wikimedia at 960 x 960 px, then downscaled once to 512 x 512 with PIL/LANCZOS and saved as
  an optimised PNG. No retouching, cropping or recolouring was applied.

## Attribution

The NTV logo is in the public domain per Wikimedia Commons but remains a trademark of its owner. It is
bundled here solely to identify the channel in the launcher's channel list.
