#!/usr/bin/env python3
"""Build js/channels.extra.js from probed channel evidence.

Inputs (all read-only):

* dist/autofinder/verified.json — 226 probe records; only ok records with
  tier green / native_only / amber are considered;
* docs/research/research-*-report.md — the eight lane reports. They are used
  only to recover the channel name and honest quality for a probed URL. The
  "#N" ordinals in autofinder names are NOT used: the reports were edited
  after the probe run, so ordinals shifted; a URL match is stable.
* tools/channels/extra-candidates.json — the fresh research pass; its
  candidates carry their own probe evidence and category hints. Missing file
  is not an error (the pass is optional).
* js/channels.js — the 18 existing entries; they are excluded by channel
  identity and by URL host+path.

Outputs:

* js/channels.extra.js — ES5 roster extension and resolver seed map;
* docs/research/channels-import.md — counts, exclusions, dedupe decisions.

No URL is invented: every emitted address is a probed media URL from the
evidence. Output is deterministic: no timestamps, sorted groups, stable ids.

Run:
    python -I tools/channels/import_channels.py
    python -I tools/channels/import_channels.py --check
"""

import argparse
import json
import os
import re
import sys
from collections import Counter
from urllib.parse import urlsplit

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_VERIFIED = os.path.join(ROOT, "dist", "autofinder", "verified.json")
DEFAULT_DOCS = os.path.join(ROOT, "docs", "research")
DEFAULT_CHANNELS = os.path.join(ROOT, "js", "channels.js")
DEFAULT_EXTRA = os.path.join(ROOT, "tools", "channels", "extra-candidates.json")
DEFAULT_JS_OUT = os.path.join(ROOT, "js", "channels.extra.js")
DEFAULT_MD_OUT = os.path.join(ROOT, "docs", "research", "channels-import.md")

TIER_RANK = {"green": 0, "native_only": 1, "amber": 2}
CATEGORY_ORDER = ("news", "sport", "movies", "series", "music", "kids",
                  "docs", "regional", "other")
CATEGORY_GROUP = {
    "news": "Новости",
    "sport": "Спорт",
    "movies": "Кино",
    "series": "Сериалы",
    "music": "Музыка",
    "kids": "Детям",
    "docs": "Документальные",
    "regional": "Региональные",
    "other": "Разное",
}
SOURCE_RANK = {"docs": 0, "discover": 1, "extra": 2, "seeds": 3}

URL_RE = re.compile(r"https?://[^\s`|<>)\]]+")
RESOLUTION_RE = re.compile(r"(\d{3,4})\s*[x×]\s*(\d{3,4})", re.I)
QUALITY_RE = re.compile(r"(?:^|[^0-9])(\d{3,4})\s*p(?:[^0-9]|$)", re.I)
TRAILING_QUALITY_RE = re.compile(
    r"\s+(?:2160|1440|1080|720|576|540|480|360|240)\s*p?$", re.I)
TRAILING_BITRATE_RE = re.compile(r"\s+\d{3,4}\s*k$", re.I)
TRAILING_HD_RE = re.compile(r"\s+(?:HD|SD|FHD|UHD)$", re.I)
NOSCRIPT_RE = re.compile(r"^(?:research-[a-z0-9-]+|autofinder)\s*#\d+$", re.I)
REPORT_RE = re.compile(r"^research-.*-report\.md$")
SEPARATOR_RE = re.compile(r"^[:\-\s|]+$")
TIER_CELL_RE = re.compile(r"^(?:green|amber|red|native_only)\s*(?:\(|$)", re.I)
STATUS_CELL_RE = re.compile(
    r"(→|https?://|\bv\d+(?:\.\d+)?\b|\bHTTP\b|\b[25]\d\d\b|Mbps|Мбит|"
    r"token|подпис|медиаплейлист|\bmaster\b|\bmedia\b|\bTS\b|0x47)", re.I)
CODEC_CELL_RE = re.compile(r"^(?:H\.?26\d|HEVC|AAC|MP2|MPEG).*$", re.I)
MASKED_RE = re.compile(r"(\*\*\*|REDACTED|<tok>|<redacted>)", re.I)
BLOCKED_PATH_RE = re.compile(r"(?:^|/)(?:blocked|rtk_block)(?:/|$)", re.I)
GENERIC_NAME_RE = re.compile(r"^(?:Rutube genetta|autofinder|research-)", re.I)
DESCRIPTIVE_PAREN_RE = re.compile(
    r"\s*\([^()]*?(?:official|public edge|KlowdTV|PBS-hosted|broadcaster|"
    r"iptv-org|simulcast|KZ edge|no-SCTE|DVR|not 24/7)[^()]*\)\s*$", re.I)
QUALITY_PAREN_RE = re.compile(
    r"\s*\((?:2160|1440|1080|720|576|540|480|360|240)\s*p?\)\s*$", re.I)
BRACKET_RE = re.compile(r"\s*\[[^\]]*\]\s*$")
COMMA_DESCRIPTOR_RE = re.compile(
    r"\s*,\s*(?:Rutube simulcast|официальный|official|iptv-org)\s*$", re.I)
WORD_BOUNDARY = r"0-9A-Za-zА-Яа-яЁё°%"
HEADER_CELLS = frozenset((
    "#", "№", "channel", "name", "url", "tier", "quality", "evidence",
    "resolution", "codec", "media", "status", "статус", "канал", "каналы",
    "проверка", "playlist", "playlist / codec", "что проверено", "источник",
    "source", "примечание", "notes",
))

# Canonical identities: (key, display, normalized aliases, surface aliases).
# Only names actually observed in the evidence are listed. The table exists
# so one channel cannot enter twice under a Russian and a Latin spelling.
IDENTITIES = (
    ("ntv", "НТВ", ("ntv", "нтв"), ("НТВ", "NTV")),
    ("russia-1", "Россия 1", ("россия1", "russia1"),
     ("Россия 1", "Россия-1", "Russia 1")),
    ("russia-24", "Россия 24", ("россия24", "russia24"),
     ("Россия 24", "Russia 24")),
    ("russia-k", "Россия К", ("россияк", "russiak", "культура", "kultura"),
     ("Россия К", "Россия-К", "Russia K", "Культура", "Культура / Россия-К")),
    ("zvezda", "Звезда", ("звезда", "zvezda"), ("Звезда", "Zvezda")),
    ("mir", "Мир", ("мир", "mir"), ("Мир", "Mir")),
    ("mir-24", "Мир 24", ("мир24", "mir24"), ("Мир 24", "Mir 24")),
    ("karusel", "Карусель", ("карусель", "karusel", "carousel"),
     ("Карусель", "Karusel", "Carousel")),
    ("perviy", "Первый канал", ("первыйканал", "perviykanal", "channelone",
                                "1tv", "первый"),
     ("Первый канал", "Channel One")),
    ("tvc", "ТВ Центр", ("твцентр", "tvcentr", "tvc"),
     ("ТВ Центр", "TV Centr")),
    ("ren-tv", "РЕН ТВ", ("рентв", "rentv"), ("РЕН ТВ", "REN TV")),
    ("sts", "СТС", ("стс", "sts"), ("СТС", "STS")),
    ("tnt", "ТНТ", ("тнт", "tnt"), ("ТНТ", "TNT")),
    ("tv-3", "ТВ-3", ("тв3", "tv3"), ("ТВ-3", "TV-3")),
    ("pyatnitsa", "Пятница", ("пятница", "pyatnitsa"),
     ("Пятница", "Pyatnitsa")),
    ("muz-tv", "Муз-ТВ", ("музтв", "muztv"), ("Муз-ТВ", "Muz-TV")),
    ("rbk", "РБК", ("рбк", "rbk"), ("РБК", "RBC")),
    ("dozhd", "Дождь", ("дождь", "dozhd", "tvrain"),
     ("Дождь", "Dozhd", "TV Rain")),
    ("u", "Ю", ("ю", "u"), ("Ю", "U")),
    ("otr", "ОТР", ("отр", "otr"), ("ОТР", "OTR")),
    ("spas", "Спас", ("спас", "spas"), ("Спас", "Spas")),
    ("vesti-fm", "Вести FM", ("вестиfm", "vestifm"),
     ("Вести FM", "Vesti FM")),
    ("radio-rossii", "Радио России", ("радиороссии", "radiorossii"),
     ("Радио России", "Radio Rossii")),
    ("mma", "MMA TV.com", ("mma", "mmatv", "mmatvcom"),
     ("MMA TV.com", "MMA TV")),
    ("2x2", "2x2", ("2x2",), ("2x2",)),
    ("360", "360°", ("360", "360°", "360tv"), ("360", "360°", "360° News")),
    ("rt-news", "RT (RT News)", ("rt", "rtnews", "rtrtnews"),
     ("RT (RT News)", "RT News")),
    ("3abn", "3ABN Russia", ("3abn", "3abnrussia"),
     ("3ABN Russia", "3ABN")),
    ("red", ".red", ("red",), (".red",)),
    ("trt-world", "TRT World", ("trt", "trtworld"),
     ("TRT World",)),
    # Existing roster channels: identity only, never imported.
    ("dw-en", "DW English", ("dw", "dwenglish", "dwen"),
     ("DW English", "DW")),
    ("france24-en", "France 24", ("france24", "france24english", "france24en"),
     ("France 24", "France 24 English")),
    ("aljazeera-en", "Al Jazeera English", ("aljazeera", "aljazeeraenglish",
                                            "aje"),
     ("Al Jazeera English", "Al Jazeera")),
    ("bloomberg", "Bloomberg TV", ("bloomberg", "bloombergtv",
                                   "bloombergtvus", "bloombergtveu",
                                   "bloombergtvliveevent"),
     ("Bloomberg TV", "Bloomberg TV US", "Bloomberg TV EU",
      "Bloomberg TV Live Event")),
    ("cgtn-en", "CGTN English", ("cgtn", "cgtnenglish",
                                 "cgtnviarakutenamagi"),
     ("CGTN English", "CGTN", "CGTN via Rakuten/Amagi")),
    ("cnbc-uk", "CNBC UK", ("cnbc", "cnbcuk"), ("CNBC UK", "CNBC")),
    ("nhk-world", "NHK World-Japan", ("nhk", "nhkworld", "nhkworldjapan"),
     ("NHK World-Japan", "NHK World")),
    ("redbull-tv", "Red Bull TV", ("redbull", "redbulltv"),
     ("Red Bull TV",)),
    ("rt-doc", "RT Documentary", ("rtdoc", "rtdocumentary",
                                  "rtdocumentaryenglish"),
     ("RT Documentary", "RT Documentary English")),
    ("rt-de", "RT DE", ("rtde", "rtdeutsch"), ("RT DE", "RT Deutsch")),
    ("euronews-en", "Euronews English", ("euronews", "euronewsenglish"),
     ("Euronews English", "Euronews")),
    ("demo-bbb", "DEMO BBB", ("demobbb", "demobbbmaster"),
     ("DEMO BBB", "DEMO BBB master")),
    ("demo-bipbop", "DEMO BIPBOP", ("demobipbop",), ("DEMO BIPBOP",)),
    ("demo-tos", "DEMO TOS", ("demotos",), ("DEMO TOS",)),
)

EXISTING_KEY_NAMES = ("ntv", "dw-en", "france24-en", "aljazeera-en",
                      "bloomberg", "cgtn-en", "cnbc-uk", "nhk-world",
                      "redbull-tv", "rt-doc", "rt-de", "euronews-en",
                      "demo-bbb", "demo-bipbop", "demo-tos")

# Categories that cannot be read from a keyword: explicit, evidence-backed.
CATEGORY_BY_KEY = {
    "russia-24": "news",
    "mir-24": "news",
    "rbk": "news",
    "dozhd": "news",
    "rt-news": "news",
    "360": "news",
    "360news": "news",
    "moskva24": "news",
    "7info": "news",
    "100%news": "news",
    "24horasspain": "news",
    "24horascatalunya": "news",
    "24horaschile": "news",
    "247canaldenoticias": "news",
    "6tvtelugu": "news",
    "10tv": "news",
    "13siamthai": "news",
    "9plusnews": "news",
    "mma": "sport",
    "red": "movies",
    "tnt": "series",
    "sts": "series",
    "tv-3": "series",
    "pyatnitsa": "series",
    "2x2": "series",
    "u": "series",
    "muz-tv": "music",
    "vesti-fm": "music",
    "radio-rossii": "music",
    "karusel": "kids",
    "russia-k": "docs",
    "pervijkrymskiy": "regional",
    "crimea24": "regional",
    "millet": "regional",
    "abazatv": "regional",
    "afontovo": "regional",
    "86": "regional",
    "aisttv": "regional",
    "perviy": "other",
    "russia-1": "other",
    "tvc": "other",
    "zvezda": "other",
    "mir": "other",
    "otr": "other",
    "ren-tv": "other",
    "spas": "other",
    "3abn": "other",
}

CATEGORY_RULES = (
    ("sport", r"(?:^|[^a-zа-я])(?:sport|спорт|football|футбол|mma|ufc|boxing)"),
    ("kids", r"(?:^|[^a-zа-я])(?:kids|дет|карусел|carousel|cartoon|мульт)"),
    ("music", r"(?:^|[^a-zа-я])(?:music|муз|radio|радио|fm)"),
    ("movies", r"(?:^|[^a-zа-я])(?:movie|movies|кино|film|cinema)"),
    ("series", r"(?:^|[^a-zа-я])(?:series|сериал|serial)"),
    ("docs", r"(?:^|[^a-zа-я])(?:doc|docs|documentary|документ|culture|"
             r"культур|science|наука)"),
    ("news", r"(?:^|[^a-zа-я])(?:news|новост|info|24)"),
    ("regional", r"(?:^|[^a-zа-я])(?:regional|регион|област|краев|crimea|"
                 r"крым|abaza|millet)"),
)

def use_utf8_output():
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            try:
                reconfigure(encoding="utf-8", errors="replace")
            except ValueError:
                pass


def channel_key(name):
    """Identity key: casefold, ё -> е, punctuation removed, degree kept."""
    text = str(name or "").casefold().replace("ё", "е")
    text = text.replace("+", " plus ")
    text = re.sub(r"[^0-9a-zа-я°%]+", "", text)
    return text or "channel"


# Built after channel_key is defined.
def _build_identities():
    by_key = {}
    by_alias = {}
    for key, display, aliases, texts in IDENTITIES:
        identity = {"key": key, "display": display, "texts": tuple(texts)}
        by_key[key] = identity
        for alias in (display, key) + tuple(aliases) + tuple(texts):
            by_alias[channel_key(alias)] = identity
    return by_key, by_alias


IDENTITY_BY_KEY, IDENTITY_BY_ALIAS = _build_identities()


def canonical_identity(name):
    """Return (identity key, display name) for a channel name."""
    key = channel_key(name)
    identity = IDENTITY_BY_ALIAS.get(key)
    if identity is not None:
        return identity["key"], identity["display"]
    return key, str(name or "").strip()


def clean_channel_name(raw):
    """Strip report decorations/quality labels from a channel name."""
    text = re.sub(r"\s+", " ", str(raw or "")).strip().strip("`*")
    text = re.split(r"\s+[—–-]\s+", text, maxsplit=1)[0].strip()
    while True:
        before = text
        text = COMMA_DESCRIPTOR_RE.sub("", text)
        text = DESCRIPTIVE_PAREN_RE.sub("", text)
        text = QUALITY_PAREN_RE.sub("", text)
        text = BRACKET_RE.sub("", text)
        text = TRAILING_QUALITY_RE.sub("", text)
        if text == before:
            break
    text = TRAILING_BITRATE_RE.sub("", text)
    text = TRAILING_HD_RE.sub("", text)
    text = re.sub(r"\s+", " ", text).strip()
    if not text:
        return ""
    return text


def quality_from_text(*values):
    """Honest frame height from text; '' when nothing numeric is stated."""
    for value in values:
        text = str(value or "")
        match = QUALITY_RE.search(text)
        if match:
            height = int(match.group(1))
            if 200 <= height <= 2160:
                return str(height)
        match = RESOLUTION_RE.search(text)
        if match:
            height = int(match.group(2))
            if 200 <= height <= 2160:
                return str(height)
    return ""


def quality_from_name(name):
    text = str(name or "")
    match = QUALITY_RE.search(text)
    if match:
        height = int(match.group(1))
        if 200 <= height <= 2160:
            return str(height)
    match = RESOLUTION_RE.search(text)
    if match:
        height = int(match.group(2))
        if 200 <= height <= 2160:
            return str(height)
    match = TRAILING_QUALITY_RE.search(text)
    if match:
        digits = re.search(r"\d+", match.group(0))
        if digits:
            height = int(digits.group(0))
            if 200 <= height <= 2160:
                return str(height)
    return ""


def url_identity(url):
    """Dedupe identity: lower-case host (default port removed) + path."""
    text = str(url or "").strip()
    if not text:
        return ""
    try:
        parts = urlsplit(text)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return ""
        host = parts.hostname.lower()
        port = parts.port
    except ValueError:
        return ""
    if port and not ((parts.scheme == "http" and port == 80)
                     or (parts.scheme == "https" and port == 443)):
        host = f"{host}:{port}"
    path = parts.path or "/"
    if path != "/":
        path = path.rstrip("/")
    return host + path


def is_http_url(url):
    return bool(re.match(r"^https?://[^\s]+$", str(url or ""), re.I))


def is_masked_url(url):
    return bool(MASKED_RE.search(str(url or "")))


def is_blocked_media(url):
    text = str(url or "")
    try:
        path = urlsplit(text).path
    except ValueError:
        path = text
    return bool(BLOCKED_PATH_RE.search(path))


def is_ntv_family(url):
    try:
        host = urlsplit(str(url or "")).hostname or ""
    except ValueError:
        return False
    host = host.lower()
    return host == "ntv.ru" or host.endswith(".ntv.ru")


def is_private_host(url):
    try:
        host = (urlsplit(str(url or "")).hostname or "").lower()
    except ValueError:
        return True
    if host in ("localhost", "127.0.0.1", "::1"):
        return True
    if re.match(r"^(?:10\.|127\.|169\.254\.|192\.168\.)", host):
        return True
    if re.match(r"^172\.(?:1[6-9]|2\d|3[01])\.", host):
        return True
    return False


def escape_js(value):
    text = str(value or "")
    return (text.replace("\\", "\\\\").replace("'", "\\'")
            .replace("\n", "\\n").replace("\r", "\\r"))


# ---------------------------------------------------------------------------
# Evidence loading
# ---------------------------------------------------------------------------

def load_verified(path):
    with open(path, encoding="utf-8") as handle:
        payload = json.load(handle)
    results = payload.get("results")
    if not isinstance(results, list):
        raise ValueError(f"{path}: expected a 'results' list")
    return payload


def load_extra(path):
    if not path or not os.path.isfile(path):
        return {"generated_at": "", "candidates": [], "summary": {}}
    with open(path, encoding="utf-8") as handle:
        payload = json.load(handle)
    candidates = payload.get("candidates")
    if not isinstance(candidates, list):
        raise ValueError(f"{path}: expected a 'candidates' list")
    return payload


def load_existing_channels(path):
    """Parse ids, names and stream URLs out of js/channels.js."""
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError:
        return {"ids": [], "names": [], "keys": set(), "urls": set(), "count": 0}
    text = re.sub(r"/\*.*?\*/", "", text, flags=re.S)
    ids = re.findall(r"\bid\s*:\s*'([^']+)'", text)
    names = re.findall(r"\bname\s*:\s*'([^']+)'", text)
    count = min(len(ids), len(names))
    entries = list(zip(ids, names))[:count]
    keys: set[str] = set(EXISTING_KEY_NAMES)
    for identifier, display in entries:
        keys.add(canonical_identity(identifier)[0])
        keys.add(canonical_identity(display)[0])
    urls = {url_identity(url) for url in re.findall(r"'(https?://[^']+)'", text)}
    urls.discard("")
    return {"ids": ids[:count], "names": names[:count], "keys": keys,
            "urls": urls, "count": count}


# ---------------------------------------------------------------------------
# Research report name resolution
# ---------------------------------------------------------------------------

def _strip_cell(cell):
    return cell.strip().strip("`").strip().strip("*").strip()


def _row_urls(cells):
    urls = []
    for cell in cells:
        urls.extend(match.rstrip(".,;") for match in URL_RE.findall(cell))
    return urls


def _ignored_name_cell(cell):
    if not cell or URL_RE.search(cell):
        return True
    if SEPARATOR_RE.match(cell):
        return True
    if TIER_CELL_RE.match(cell):
        return True
    if RESOLUTION_RE.fullmatch(cell):
        return True
    if CODEC_CELL_RE.match(cell):
        return True
    if STATUS_CELL_RE.search(cell):
        return True
    return False


def _row_name(cells):
    first = cells[0] if cells else ""
    if all(cell.casefold() in HEADER_CELLS for cell in cells if cell):
        return ""
    indexed = bool(re.fullmatch(r"\d+", first))
    if indexed:
        for index, cell in enumerate(cells):
            if index == 0 or _ignored_name_cell(cell):
                continue
            return _strip_cell(cell)
        return ""
    if first and not _ignored_name_cell(first):
        return _strip_cell(first)
    return ""


def _row_quality(cells):
    for cell in cells:
        match = RESOLUTION_RE.search(cell)
        if match:
            height = int(match.group(2))
            if 200 <= height <= 2160:
                return str(height)
    for cell in cells:
        quality = quality_from_text(cell)
        if quality:
            return quality
    return ""


def _name_terms(name):
    """Surface spellings used by the same-report proximity matcher."""
    canonical = canonical_identity(name)[0]
    identity = IDENTITY_BY_KEY.get(canonical)
    terms = {name}
    if identity is not None:
        terms.update(identity["texts"])
    return {term for term in terms if len(term) >= 3}


def _nearest_name(slot, url_start, url_end, term_map):
    best = None
    for term, name in term_map.items():
        if len(term) < 3:
            continue
        pattern = re.compile(
            rf"(?<![{WORD_BOUNDARY}]){re.escape(term)}"
            rf"(?![{WORD_BOUNDARY}])", re.I)
        for match in pattern.finditer(slot):
            if match.start() >= url_start and match.end() <= url_end:
                continue
            distance = max(url_start - match.end(), match.start() - url_end, 0)
            rank = (distance, -len(term), name)
            if best is None or rank < best[0]:
                best = (rank, name)
    return best[1] if best else ""


def _add_report_url(index, url, name, quality, report, exact=True):
    if not url:
        return
    meta = {"name": name, "quality": quality, "report": report}
    if exact and url not in index["exact"]:
        index["exact"][url] = meta
    identity = url_identity(url)
    if identity and identity not in index["identity"]:
        index["identity"][identity] = meta


def load_reports(docs_dir):
    """Map probed URLs to channel names/qualities from the eight reports."""
    index = {"exact": {}, "identity": {}, "files": []}
    if not os.path.isdir(docs_dir):
        return index
    filenames = sorted(name for name in os.listdir(docs_dir)
                       if REPORT_RE.match(name))
    for filename in filenames:
        report = os.path.splitext(filename)[0]
        index["files"].append(report)
        with open(os.path.join(docs_dir, filename), encoding="utf-8",
                  errors="replace") as handle:
            lines = handle.read().splitlines()
        term_map = {}
        for line in lines:
            stripped = line.strip()
            if stripped.startswith("|"):
                cells = [_strip_cell(cell) for cell in
                         stripped.strip("|").split("|")]
                urls = _row_urls(cells)
                if not urls:
                    continue
                name = clean_channel_name(_row_name(cells))
                quality = _row_quality(cells)
                if name:
                    term_map[channel_key(name)] = name
                    for term in _name_terms(name):
                        term_map.setdefault(term, name)
                for url in urls:
                    if name:
                        _add_report_url(index, url, name, quality, report)
            for match in re.finditer(
                    r"\[([^\]]*)\]\((https?://[^)\s]+)\)", line):
                label = _strip_cell(match.group(1))
                url = match.group(2).rstrip(".,;")
                name = clean_channel_name(label)
                if not name:
                    continue
                quality = quality_from_text(label)
                term_map[channel_key(name)] = name
                for term in _name_terms(name):
                    term_map.setdefault(term, name)
                _add_report_url(index, url, name, quality, report)
        # Second pass: bullets/prose that name the channel around the URL.
        text_terms = {}
        for term, name in term_map.items():
            text_terms.setdefault(term, name)
        for line in lines:
            matches = list(URL_RE.finditer(line))
            for position, match in enumerate(matches):
                url = match.group(0).rstrip(".,;")
                identity = url_identity(url)
                if url in index["exact"] or identity in index["identity"]:
                    continue
                previous_end = matches[position - 1].end() if position else 0
                next_start = (matches[position + 1].start()
                              if position + 1 < len(matches) else len(line))
                slot = line[previous_end:next_start]
                url_start = match.start() - previous_end
                url_end = match.end() - previous_end
                name = _nearest_name(slot, url_start, url_end, text_terms)
                if not name:
                    continue
                quality = quality_from_text(slot)
                _add_report_url(index, url, name, quality, report)
    return index


def lookup_report(index, *urls):
    for url in urls:
        if not url:
            continue
        meta = index["exact"].get(url)
        if meta and meta.get("name"):
            return meta
        identity = url_identity(url)
        meta = index["identity"].get(identity)
        if meta and meta.get("name"):
            return meta
    return None


# ---------------------------------------------------------------------------
# Candidate selection
# ---------------------------------------------------------------------------

def _record_urls(record):
    media = record.get("media") or {}
    return [record.get("input_url") or "", media.get("url") or ""]


def _record_codecs(record):
    codecs = record.get("codecs") or {}
    return {
        "video": str(codecs.get("video") or "").lower(),
        "audio": str(codecs.get("audio") or "").lower(),
    }


def _codec_text(codecs):
    parts = [text.upper() for text in (codecs.get("video"),
                                       codecs.get("audio")) if text]
    return "+".join(parts) if parts else "-"


def _is_native_only(codecs, record):
    if record.get("native_only") or record.get("tier") == "native_only":
        return True
    if codecs.get("video") == "hevc":
        return True
    return codecs.get("audio") in ("mp2", "mp1")


def _record_quality(record, meta):
    resolution = record.get("resolution")
    if isinstance(resolution, (list, tuple)) and len(resolution) == 2:
        try:
            height = int(resolution[1])
        except (TypeError, ValueError):
            height = 0
        if 200 <= height <= 2160:
            return str(height)
    if isinstance(resolution, str):
        quality = quality_from_text(resolution)
        if quality:
            return quality
    if meta and meta.get("quality"):
        return meta["quality"]
    name = record.get("name") or ""
    quality = quality_from_name(name)
    if quality:
        return quality
    media = record.get("media") or {}
    quality = quality_from_text(media.get("url"), record.get("input_url"))
    if quality:
        return quality
    variants = record.get("variants") or []
    for variant in variants:
        if isinstance(variant, dict) and variant.get("resolution"):
            quality = quality_from_text(variant.get("resolution"))
            if quality:
                return quality
    return "0"


def _record_name(record, report_index):
    meta = lookup_report(report_index, *_record_urls(record))
    if meta and meta.get("name"):
        return clean_channel_name(meta["name"])
    raw = str(record.get("name") or "").strip()
    if not raw or NOSCRIPT_RE.match(raw) or GENERIC_NAME_RE.match(raw):
        return ""
    return clean_channel_name(raw)


def _candidate_from_autofinder(record, report_index):
    media = record.get("media") or {}
    url = media.get("url") or record.get("input_url") or ""
    name = _record_name(record, report_index)
    meta = lookup_report(report_index, *_record_urls(record))
    codecs = _record_codecs(record)
    tier = record.get("tier") or "red"
    tokens = record.get("tokens") or {}
    return {
        "url": url,
        "input_url": record.get("input_url") or "",
        "name": name,
        "tier": tier,
        "quality": _record_quality(record, meta),
        "codecs": codecs,
        "native_only": _is_native_only(codecs, record),
        "source": record.get("source") or "docs",
        "report": (meta or {}).get("report", ""),
        "score": record.get("score"),
        "latency": record.get("latency_ms"),
        "signed": bool(tokens.get("signed")),
        "category_hint": "",
        "record": record,
    }


def _candidate_from_extra(record):
    codecs = _record_codecs(record)
    tier = record.get("tier") or "incompatible"
    probe = record.get("probe") or {}
    playlist = probe.get("playlist") or {}
    resolution = record.get("resolution")
    quality = ""
    if isinstance(resolution, str):
        quality = quality_from_text(resolution)
    if not quality:
        quality = quality_from_name(record.get("name"))
    if not quality:
        quality = quality_from_text(record.get("url"))
    return {
        "url": record.get("url") or "",
        "input_url": record.get("input_url") or "",
        "name": clean_channel_name(record.get("name")),
        "tier": tier,
        "quality": quality or "0",
        "codecs": codecs,
        "native_only": _is_native_only(codecs, record),
        "source": "extra",
        "report": "channels-extra",
        "score": None,
        "latency": playlist.get("ms"),
        "signed": "session" in " ".join(record.get("notes") or []).lower()
                  or "token" in " ".join(record.get("notes") or []).lower(),
        "category_hint": str(record.get("category") or ""),
        "record": record,
    }


def _tier_exclusion_reason(tier):
    if tier == "red":
        return "red_tier"
    if tier == "incompatible":
        return "incompatible_tier"
    return "unsupported_tier"


def _candidate_rank(candidate):
    return (
        TIER_RANK.get(candidate["tier"], 9),
        1 if candidate["signed"] else 0,
        0 if candidate["source"] == "docs" else 1,
        -(candidate["score"] or 0),
        candidate["latency"] if isinstance(candidate["latency"], (int, float))
        else 10 ** 9,
        SOURCE_RANK.get(candidate["source"], 9),
        candidate["url"],
    )


def _category_for(candidate, group):
    key = channel_key(candidate["name"])
    canonical = canonical_identity(candidate["name"])[0]
    override = CATEGORY_BY_KEY.get(canonical) or CATEGORY_BY_KEY.get(key)
    if override:
        return override
    for item in sorted(group, key=_candidate_rank):
        hint = item.get("category_hint")
        if hint in CATEGORY_ORDER:
            return hint
    for item in sorted(group, key=_candidate_rank):
        text = " " + item["name"].casefold() + " "
        for category, pattern in CATEGORY_RULES:
            if re.search(pattern, text):
                return category
    return "other"


def _display_name(group):
    first = sorted(group, key=_candidate_rank)[0]
    canonical, display = canonical_identity(first["name"])
    identity = IDENTITY_BY_KEY.get(canonical)
    if identity is not None:
        return identity["display"]
    return first["name"] or display


def build_roster(verified, extra, report_index, existing):
    """Turn evidence records into channels, exclusions and statistics."""
    exclusions = []
    red_reasons = Counter()
    candidates = []
    seen_urls = {}
    duplicate_urls = []
    selected_records = 0

    def exclude(reason, record, url="", name=""):
        exclusions.append({
            "reason": reason,
            "tier": record.get("tier") or "red",
            "name": name or record.get("name") or "",
            "url": url or "",
            "source": record.get("source") or "",
        })

    for record in verified.get("results") or []:
        tier = record.get("tier") or "red"
        if not record.get("ok"):
            red_reasons.update(record.get("reasons") or [])
            exclude("not_ok", record)
            continue
        if tier not in TIER_RANK:
            exclude(_tier_exclusion_reason(tier), record)
            continue
        candidate = _candidate_from_autofinder(record, report_index)
        url = candidate["url"]
        if not is_http_url(url):
            exclude("invalid_url", record, url, candidate["name"])
            continue
        if is_ntv_family(url) or is_ntv_family(candidate["input_url"]):
            exclude("ntv_cdn_stall_family", record, url, candidate["name"])
            continue
        if is_masked_url(url) or is_masked_url(candidate["input_url"]):
            exclude("masked_url", record, url, candidate["name"])
            continue
        if is_blocked_media(url):
            exclude("blocked_placeholder", record, url, candidate["name"])
            continue
        name = candidate["name"]
        if not name or GENERIC_NAME_RE.match(name):
            exclude("no_channel_name", record, url, name)
            continue
        key = canonical_identity(name)[0]
        if key in existing["keys"]:
            exclude("existing_channel_name", record, url, name)
            continue
        if canonical_identity(name)[0] == canonical_identity("TRT World")[0]:
            exclude("trt_world_emulator_reject", record, url, name)
            continue
        identities = {url_identity(url), url_identity(candidate["input_url"])}
        if identities & existing["urls"]:
            exclude("existing_channel_url", record, url, name)
            continue
        if is_private_host(url):
            exclude("private_host", record, url, name)
            continue
        candidate["key"] = key
        candidate["name"] = name
        selected_records += 1
        candidates.append(candidate)

    for record in extra.get("candidates") or []:
        tier = record.get("tier") or "incompatible"
        if not record.get("ok", True) or tier not in TIER_RANK:
            exclude(_tier_exclusion_reason(tier), record,
                    record.get("url") or "", record.get("name") or "")
            continue
        candidate = _candidate_from_extra(record)
        url = candidate["url"]
        if not is_http_url(url):
            exclude("invalid_url", record, url, candidate["name"])
            continue
        if is_ntv_family(url):
            exclude("ntv_cdn_stall_family", record, url, candidate["name"])
            continue
        if not candidate["name"]:
            exclude("no_channel_name", record, url, "")
            continue
        key = canonical_identity(candidate["name"])[0]
        if key in existing["keys"]:
            exclude("existing_channel_name", record, url, candidate["name"])
            continue
        identities = {url_identity(url), url_identity(candidate["input_url"])}
        if identities & existing["urls"]:
            exclude("existing_channel_url", record, url, candidate["name"])
            continue
        if is_private_host(url):
            exclude("private_host", record, url, candidate["name"])
            continue
        candidate["key"] = key
        selected_records += 1
        candidates.append(candidate)

    # A URL host+path appears once; the best-ranked record keeps it.
    kept = []
    for candidate in sorted(candidates, key=_candidate_rank):
        identity = url_identity(candidate["url"])
        if not identity:
            duplicate_urls.append({"identity": "", "kept": candidate["name"],
                                   "dropped": candidate["name"]})
            continue
        if identity in seen_urls:
            kept_candidate = seen_urls[identity]
            duplicate_urls.append({
                "identity": identity,
                "kept": kept_candidate["name"],
                "kept_source": (kept_candidate["report"]
                                or kept_candidate["source"]),
                "dropped": candidate["name"],
                "dropped_source": candidate["report"] or candidate["source"],
            })
            continue
        seen_urls[identity] = candidate
        kept.append(candidate)

    groups = {}
    for candidate in kept:
        groups.setdefault(candidate["key"], []).append(candidate)

    ordered_groups = []
    for key, group in groups.items():
        name = _display_name(group)
        category = _category_for(group[0], group)
        ordered_groups.append({
            "key": key,
            "name": name,
            "category": category,
            "candidates": sorted(group, key=_candidate_rank),
        })
    ordered_groups.sort(key=lambda item: (
        CATEGORY_ORDER.index(item["category"]),
        item["name"].casefold(),
        item["key"],
    ))

    channels = []
    candidate_map = {}
    for number, group in enumerate(ordered_groups, 1):
        channel_id = f"x-{number}"
        ranked = group["candidates"]
        numeric = [item for item in ranked if item["quality"] != "0"]
        streams = {}
        primaries = []
        if numeric:
            for item in numeric:
                if item["quality"] not in streams:
                    streams[item["quality"]] = item["url"]
                    primaries.append(id(item))
        else:
            streams["0"] = ranked[0]["url"]
            primaries.append(id(ranked[0]))
        stream_keys = sorted(streams, key=lambda value: (
            value == "0", int(value) if value.isdigit() else 9999))
        ordered_streams = {key: streams[key] for key in stream_keys}
        primary_items = [item for item in ranked if id(item) in primaries]
        engine = ""
        if ranked and (all(item["native_only"] for item in ranked)
                       or any(item["native_only"] for item in primary_items)):
            engine = "native"
        alt = [item["url"] for item in ranked
               if id(item) not in primaries
               and not (engine != "native" and item["native_only"])]
        channels.append({
            "id": channel_id,
            "name": group["name"],
            "category": group["category"],
            "group": CATEGORY_GROUP[group["category"]],
            "streams": ordered_streams,
            "alt": alt,
            "engine": engine,
            "sources": sorted({item["report"] or item["source"]
                               for item in ranked}),
        })
        candidate_map[channel_id] = [
            {
                "url": item["url"],
                "quality": item["quality"],
                "tier": item["tier"],
                "codecs": _codec_text(item["codecs"]),
                "source": item["report"] or item["source"],
            }
            for item in ranked
        ]

    stats = {
        "records": len(verified.get("results") or []),
        "records_ok": sum(1 for record in verified.get("results") or []
                          if record.get("ok")),
        "extra_records": len(extra.get("candidates") or []),
        "extra_usable": sum(1 for record in extra.get("candidates") or []
                            if record.get("ok", True)
                            and (record.get("tier") or "") in TIER_RANK),
        "selected_records": selected_records,
        "channels": len(channels),
        "candidates": sum(len(value) for value in candidate_map.values()),
        "tiers": Counter(item["tier"] for item in kept),
        "category_counts": Counter(item["category"] for item in channels),
        "category_tiers": {
            category: Counter(
                item["tier"] for group in ordered_groups
                if group["category"] == category
                for item in group["candidates"])
            for category in CATEGORY_ORDER
        },
        "exclusions": exclusions,
        "red_reasons": red_reasons,
        "duplicate_urls": duplicate_urls,
        "multi_stream_channels": [
            {
                "id": channel["id"],
                "name": channel["name"],
                "streams": len(channel["streams"]),
                "alt": len(channel["alt"]),
            }
            for channel in channels
            if len(channel["streams"]) + len(channel["alt"]) > 1
        ],
        "native_channels": [channel["name"] for channel in channels
                            if channel["engine"] == "native"],
        "existing_count": existing["count"],
        "existing_names": existing["names"],
        "reports": report_index["files"],
        "verified_generated_at": verified.get("generated_at") or "",
        "extra_generated_at": extra.get("generated_at") or "",
    }
    return {"channels": channels, "candidate_map": candidate_map,
            "stats": stats}


# ---------------------------------------------------------------------------
# Rendering
# ---------------------------------------------------------------------------

def _header_comment(stats):
    category_text = ", ".join(
        f"{category} {count}" for category, count in
        sorted(stats["category_counts"].items(),
               key=lambda pair: CATEGORY_ORDER.index(pair[0])))
    origin = (f"autofinder {stats['records']} records "
              f"({stats['records_ok']} probes ok)")
    if stats["extra_records"]:
        origin += (f", fresh research pass {stats['extra_records']} candidates "
                   f"({stats['extra_usable']} usable)")
    lines = [
        "/* ============================================================",
        "   Orbit IPTV — imported channels (generated, do not edit)",
        "   ------------------------------------------------------------",
        "   Built by tools/channels/import_channels.py from",
        f"   {origin},",
        f"   {len(stats['reports'])} research reports and js/channels.js",
        f"   ({stats['existing_count']} existing entries excluded).",
        f"   Imported: {stats['channels']} channels / "
        f"{stats['candidates']} stream candidates.",
        f"   Categories: {category_text or 'none'}.",
        "   engine: 'native' marks HEVC/MP2-only channels; MSE is never",
        "   assigned here. Fallback URLs live in",
        "   window.ORBIT_CHANNEL_STREAMS below.",
        "   ============================================================ */",
        "",
    ]
    return lines


def render_js(result):
    stats = result["stats"]
    lines = _header_comment(stats)
    lines.append("window.ORBIT_CHANNELS_EXTRA = [")
    channels = result["channels"]
    for index, channel in enumerate(channels):
        lines.append("  {")
        lines.append(f"    id: '{escape_js(channel['id'])}',")
        lines.append(f"    name: '{escape_js(channel['name'])}',")
        lines.append(f"    category: '{escape_js(channel['category'])}',")
        lines.append(f"    group: '{escape_js(channel['group'])}',")
        stream_text = ", ".join(
            f"'{escape_js(key)}': '{escape_js(url)}'"
            for key, url in channel["streams"].items())
        lines.append(f"    streams: {{ {stream_text} }},")
        if channel["alt"]:
            lines.append("    alt: [")
            for alt_index, url in enumerate(channel["alt"]):
                comma = "," if alt_index + 1 < len(channel["alt"]) else ""
                lines.append(f"      '{escape_js(url)}'{comma}")
            lines.append("    ],")
        if channel["engine"]:
            lines.append(f"    engine: '{escape_js(channel['engine'])}',")
        lines.append("  }" + ("," if index + 1 < len(channels) else ""))
    lines.append("];")
    lines.append("")
    lines.append("window.ORBIT_CHANNEL_STREAMS = {")
    ids = [channel["id"] for channel in channels]
    for index, channel_id in enumerate(ids):
        lines.append(f"  '{escape_js(channel_id)}': [")
        entries = result["candidate_map"][channel_id]
        for entry_index, entry in enumerate(entries):
            comma = "," if entry_index + 1 < len(entries) else ""
            lines.append(
                "    { url: '" + escape_js(entry["url"])
                + "', quality: '" + escape_js(entry["quality"])
                + "', tier: '" + escape_js(entry["tier"])
                + "', codecs: '" + escape_js(entry["codecs"])
                + "', source: '" + escape_js(entry["source"])
                + "' }" + comma)
        lines.append("  ]" + ("," if index + 1 < len(ids) else ""))
    lines.append("};")
    return "\n".join(lines) + "\n"


def _sorted_counter(counter):
    return sorted(counter.items(), key=lambda pair: (-pair[1], pair[0]))


def render_markdown(result):
    stats = result["stats"]
    lines = [
        "# Channel import — generated roster extension",
        "",
        "Generated by `python -I tools/channels/import_channels.py`.",
        "Do not edit `js/channels.extra.js` by hand.",
        "",
        "## Inputs",
        "",
        "| source | records | note |",
        "|---|---:|---|",
        f"| `dist/autofinder/verified.json` | {stats['records']} | "
        f"{stats['records_ok']} probes ok; generated "
        f"{stats['verified_generated_at'] or 'n/a'} |",
        f"| `tools/channels/extra-candidates.json` | "
        f"{stats['extra_records']} | {stats['extra_usable']} in importable "
        f"tiers; generated {stats['extra_generated_at'] or 'n/a'} |",
        f"| `docs/research/research-*-report.md` | "
        f"{len(stats['reports'])} | "
        + ", ".join(f"`{name}`" for name in stats["reports"]) + " |",
        f"| `js/channels.js` | {stats['existing_count']} | existing roster; "
        "excluded by name and URL |",
        "",
        "The eight reports supply channel names and honest frame heights for "
        "probed URLs. Autofinder `#N` ordinals are ignored: the reports were "
        "edited after the probe run, so ordinals no longer identify a row; "
        "URL host+path matching is stable.",
        "",
        "## Result",
        "",
        "| metric | value |",
        "|---|---:|",
        f"| importable records (after filters) | {stats['selected_records']} |",
        f"| channels | {stats['channels']} |",
        f"| stream candidates | {stats['candidates']} |",
        f"| channels with >1 stream/fallback | "
        f"{len(stats['multi_stream_channels'])} |",
        f"| native-only channels (`engine: 'native'`) | "
        f"{len(stats['native_channels'])} |",
        "",
        "### Channels by category",
        "",
        "| category | channels | green cand. | native_only cand. | amber cand. |",
        "|---|---:|---:|---:|---:|",
    ]
    for category in CATEGORY_ORDER:
        tiers = stats["category_tiers"][category]
        lines.append(
            f"| {category} | {stats['category_counts'].get(category, 0)} | "
            f"{tiers.get('green', 0)} | {tiers.get('native_only', 0)} | "
            f"{tiers.get('amber', 0)} |")
    lines.extend([
        "",
        "### Selected tiers",
        "",
        "| tier | candidates |",
        "|---|---:|",
    ])
    for tier, count in sorted(stats["tiers"].items(),
                              key=lambda pair: TIER_RANK.get(pair[0], 9)):
        lines.append(f"| {tier} | {count} |")
    lines.extend([
        "",
        "## Exclusions",
        "",
        "| reason | records |",
        "|---|---:|",
    ])
    exclusion_counts = Counter(item["reason"] for item in stats["exclusions"])
    for reason, count in _sorted_counter(exclusion_counts):
        lines.append(f"| `{reason}` | {count} |")
    lines.extend([
        "",
        "Red/unprobed autofinder records are excluded before selection. "
        "Their probe failure codes:",
        "",
        "| code | count |",
        "|---|---:|",
    ])
    for code, count in _sorted_counter(stats["red_reasons"]):
        lines.append(f"| `{code}` | {count} |")
    lines.extend(["", "Examples per exclusion reason:", ""])
    by_reason = {}
    for item in stats["exclusions"]:
        by_reason.setdefault(item["reason"], []).append(item)
    for reason in sorted(by_reason):
        lines.append(f"- `{reason}` ({len(by_reason[reason])}):")
        examples = sorted(by_reason[reason],
                          key=lambda item: (item["name"], item["url"]))
        for item in examples[:5]:
            label = item["name"] or "(no name)"
            lines.append(f"  - {label} — `{item['url'] or 'no url'}`")
    lines.extend([
        "",
        "## Dedupe decisions",
        "",
        f"- URL host+path duplicates collapsed: "
        f"{len(stats['duplicate_urls'])}.",
        f"- Existing roster channels excluded by identity: "
        f"{stats['existing_count']} entries "
        f"({', '.join(stats['existing_names'])}).",
        "- A URL is emitted once; quality variants of one channel stay in the "
        "same entry (`streams` map plus `alt` fallbacks).",
        "- The higher-ranked record keeps a duplicated URL: green before "
        "native_only before amber, tokenless before signed, docs before "
        "discover/fresh pass, then score and latency.",
        "",
    ])
    if stats["duplicate_urls"]:
        lines.extend([
            "| kept (source) | dropped (source) | URL identity |",
            "|---|---|---|",
        ])
        for item in sorted(stats["duplicate_urls"],
                           key=lambda entry: (entry["identity"],
                                              entry["dropped"])):
            lines.append(
                f"| {item['kept']} ({item.get('kept_source', '?')}) | "
                f"{item['dropped']} ({item.get('dropped_source', '?')}) | "
                f"`{item['identity']}` |")
        lines.append("")
    lines.extend([
        "### Multi-stream channels",
        "",
        "| channel | streams | fallbacks |",
        "|---|---:|---:|",
    ])
    for item in stats["multi_stream_channels"]:
        lines.append(f"| {item['name']} | {item['streams']} | {item['alt']} |")
    lines.extend([
        "",
        "## Native pipeline",
        "",
        "`engine: 'native'` is emitted when every candidate for a channel is "
        "HEVC video or MP2 audio, or when a quality the channel would play is "
        "HEVC/MP2-only. MSE is never assigned to such a stream. A mixed "
        "channel whose primary streams are all H.264 keeps no engine label; "
        "its native-only fallback is not placed in `alt` and is reachable "
        "only through the candidate map, where its codecs are visible.",
        "",
        "Native-only channels: "
        + (", ".join(stats["native_channels"]) or "none") + ".",
        "",
        "## Notes",
        "",
        "- Masked URLs (`***`, `REDACTED`) and geo-slate redirects "
        "(`/blocked/`, `rtk_block`) are never imported.",
        "- The `cdn.ntv.ru` / `cdn-dvr.ntv.ru` family is excluded: the native "
        "`<video>` stalls on that edge (documented in `js/channels.js`), and "
        "the existing NTV entry already uses the MSE path.",
        "- TRT World is excluded: it passed the host probe but was rejected "
        "on the emulator (canplay then decoder error 3, `js/channels.js`).",
        "- Amber session-token URLs are imported as fallbacks; they rotate and "
        "must be refreshed from their masters.",
        "- Fresh-pass entries marked `incompatible` (HLS v4+, missing audio, "
        "`EXT-X-INDEPENDENT-SEGMENTS`) are excluded.",
        "",
    ])
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def generate(verified_path=DEFAULT_VERIFIED, docs_dir=DEFAULT_DOCS,
             channels_path=DEFAULT_CHANNELS, extra_path=DEFAULT_EXTRA):
    verified = load_verified(verified_path)
    extra = load_extra(extra_path)
    report_index = load_reports(docs_dir)
    existing = load_existing_channels(channels_path)
    result = build_roster(verified, extra, report_index, existing)
    result["js"] = render_js(result)
    result["markdown"] = render_markdown(result)
    return result


def write_text(path, text):
    directory = os.path.dirname(path)
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(text)


def check_file(path, expected):
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            actual = handle.read()
    except OSError:
        print(f"[MISS] {path}")
        return False
    if actual == expected:
        print(f"[ OK ] {path}")
        return True
    actual_lines = actual.splitlines()
    expected_lines = expected.splitlines()
    for number, (left, right) in enumerate(zip(actual_lines, expected_lines),
                                          1):
        if left != right:
            print(f"[DIFF] {path}:{number}")
            print(f"  disk: {left[:160]}")
            print(f"  want: {right[:160]}")
            break
    else:
        print(f"[DIFF] {path}: line count "
              f"{len(actual_lines)} != {len(expected_lines)}")
    return False


def main(argv):
    use_utf8_output()
    parser = argparse.ArgumentParser(
        description="Build the imported channel roster extension.")
    parser.add_argument("--verified", default=DEFAULT_VERIFIED,
                        help="autofinder verified.json")
    parser.add_argument("--docs", default=DEFAULT_DOCS,
                        help="directory with research-*-report.md")
    parser.add_argument("--channels", default=DEFAULT_CHANNELS,
                        help="existing js/channels.js")
    parser.add_argument("--extra", default=DEFAULT_EXTRA,
                        help="fresh research pass candidates.json")
    parser.add_argument("--js", default=DEFAULT_JS_OUT,
                        help="output roster extension")
    parser.add_argument("--md", default=DEFAULT_MD_OUT,
                        help="output import summary")
    parser.add_argument("--check", action="store_true",
                        help="compare generated files with disk")
    args = parser.parse_args(argv)
    result = generate(args.verified, args.docs, args.channels, args.extra)
    if args.check:
        ok = check_file(args.js, result["js"])
        ok = check_file(args.md, result["markdown"]) and ok
        return 0 if ok else 1
    write_text(args.js, result["js"])
    write_text(args.md, result["markdown"])
    stats = result["stats"]
    print(f"{stats['channels']} channels, "
          f"{stats['candidates']} stream candidates, "
          f"{len(stats['exclusions'])} excluded records")
    print(f"wrote {args.js}")
    print(f"wrote {args.md}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
