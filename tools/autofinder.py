#!/usr/bin/env python3
"""
tools/autofinder.py — поиск и проверка публичных HLS-потоков для Potato IPTV.

Инструмент собирает кандидатов из четырёх источников (отчёты docs/research,
JSON-сиды, m3u-файлы/каталоги, публичные индексы iptv-org по явному флагу),
проверяет каждый адрес по сети и выдаёт ростер, готовый к вставке в
js/channels.js, вместе с полным evidence в dist/autofinder/verified.json.

Проверка одного кандидата (порядок важен, каждый шаг оставляет evidence):

  1. плейлист качается с телевизионным User-Agent, с учётом редиректов,
     gzip/Content-Encoding, BOM и лимита размера;
  2. плейлист классифицируется как master или media; у master разбираются
     #EXT-X-STREAM-INF (RESOLUTION/BANDWIDTH/CODECS/AUDIO), выбирается лучший
     вариант, относительный URI разрешается от итогового адреса;
  3. качаются первые 1–2 сегмента; требуется синхробайт TS 0x47, затем
     разбираются PAT/PMT и определяются кодеки (H.264 0x1B, AAC/ADTS 0x0F;
     MP2 0x03/0x04 и HEVC 0x24 не пропускаются молча, а помечаются);
  4. измеряются статус, задержка и байты, считаются редиректы, ищутся
     token/signature-параметры и намёки на короткий срок действия;
  5. результат получает tier green/native_only/amber/red, score и коды отказа.

Tier-ы:
  green       — H.264 + AAC в TS, без токенов, без редиректов, https,
                стабильные заголовки, без платформенных ограничений webOS 3.0;
  native_only — единственная особенность — HEVC-видео и/или MP2-аудио: это
                декодирует только нативная медиа-трубка webOS 3.0, MSE/hls.js
                такие кодеки не воспроизводит;
  amber       — прочий рабочий поток: подпись/токен, редиректы, http-only,
                шифрование, нестандартный TS или кодек вместе с другим флагом;
  red         — мёртвый, не HLS, не разобрался, платформенно несовместим
                (fMP4, HLS > 3, EXT-X-MEDIA и т.п.) или без видео/звука.

Запуск (зависимостей нет, только стандартная библиотека):

    python -I tools/autofinder.py --from-docs docs/research \
        --seeds tools/autofinder/seeds.json --from-m3u m3u \
        --probe --report docs/research/autofinder-report.md

    python -I tools/autofinder.py --discover --probe --emit-roster

    python -I tools/autofinder.py --verified dist/autofinder/verified.json \
        --emit-roster --min-tier amber

Прокси: по умолчанию http://127.0.0.1:4444 (ThroneCore на этой машине),
переопределяется --proxy; --no-proxy отключает. Переменные окружения
AUTOFINDER_PROXY/HTTPS_PROXY/HTTP_PROXY учитываются, но python -I их
игнорирует, поэтому на этой машине работает именно дефолт.

Выход: dist/autofinder/verified.json (полное evidence), отчёт Markdown
(--report) и JS/JSON-фрагмент ростера (--emit-roster). js/channels.js
инструмент никогда не редактирует.
"""

from __future__ import annotations

import argparse
import concurrent.futures
import contextlib
import json
import os
import re
import socket
import ssl
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zlib
from collections import Counter
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

DEFAULT_UA = "Mozilla/5.0 (Web0S; Linux/SmartTV)"
DEFAULT_PROXY = "http://127.0.0.1:4444"
DEFAULT_TIMEOUT = 10.0
DEFAULT_RETRIES = 1
DEFAULT_WORKERS = 8
DEFAULT_DEADLINE = 240.0
DISCOVERY_DEADLINE = 120.0
MAX_PLAYLIST_BYTES = 4 * 1024 * 1024
MAX_INFLATED = 8 * 1024 * 1024
MAX_SEGMENT_BYTES = 3 * 1024 * 1024
MAX_REDIRECTS = 4
MAX_MASTER_DEPTH = 2

REPORT_NAME = "autofinder-report.md"
VERIFIED_NAME = os.path.join("dist", "autofinder", "verified.json")

DISCOVERY_INDEXES = [
    "https://iptv-org.github.io/iptv/countries/ru.m3u",
    "https://iptv-org.github.io/iptv/categories/news.m3u",
    "https://iptv-org.github.io/iptv/languages/rus.m3u",
]

REDIRECT_STATUSES = {301, 302, 303, 307, 308}
PLAYLIST_CONTENT_TYPES = (
    "mpegurl",
    "text/plain",
    "application/octet-stream",
    "video/mp2t",
    "text/x-mpegurl",
)

# Коды отказа. Отчёт печатает их человеческие расшифровки.
REASON_TEXT = {
    "invalid_url": "URL не разбирается",
    "unsupported_scheme": "схема не http(s)",
    "private_host": "приватный/локальный адрес (нужен --allow-private)",
    "deadline_exceeded": "общий дедлайн прогона истёк",
    "network_error": "сетевая ошибка/DNS/TLS",
    "timeout": "таймаут запроса",
    "empty_body": "пустое тело ответа",
    "too_large": "плейлист больше лимита",
    "gzip_manifest": "Content-Encoding: gzip — нативный загрузчик webOS 3.0 не распакует",
    "gzip_failed": "gzip-тело не распаковалось",
    "bom_manifest": "BOM в начале плейлиста (RFC 8216 §4.1: MUST NOT)",
    "not_hls": "ответ не начинается с #EXTM3U",
    "playlist_parse_fail": "плейлист не разобрался",
    "master_no_variants": "в master нет ни одного варианта",
    "variant_fetch_fail": "выбранный вариант master не скачался",
    "variant_not_hls": "вариант master не является HLS",
    "master_loop": "master ссылается сам на себя",
    "master_depth": "слишком глубокая вложенность master",
    "not_media_playlist": "после раскрытия master это не media-плейлист",
    "platform_hls_version": "#EXT-X-VERSION > 3 — webOS 3.0 понимает только HLS v3",
    "platform_media_tags": "#EXT-X-MEDIA — alternate-дорожки webOS 3.0 не поддерживает",
    "platform_fmp4": "fMP4 (EXT-X-MAP/.m4s) — webOS 3.0 не поддерживает",
    "platform_iframe": "#EXT-X-I-FRAME-STREAM-INF — webOS 3.0 не поддерживает",
    "platform_independent": "#EXT-X-INDEPENDENT-SEGMENTS — webOS 3.0 не поддерживает",
    "no_target_duration": "media без #EXT-X-TARGETDURATION",
    "no_extinf": "media без #EXTINF",
    "no_segments": "media без сегментов",
    "segment_fetch_fail": "сегмент не скачался",
    "segment_status": "сегмент отдал не 200/206",
    "segment_gzip": "сегмент отдан в gzip — webOS 3.0 его не распакует",
    "segment_too_small": "сегмент меньше трёх TS-пакетов",
    "segment_not_ts": "сегмент не начинается с TS-синхробайта 0x47",
    "no_pat_pmt": "в сегментах нет PAT/PMT — кодеки не определить",
    "no_video": "в PMT нет видеопотока",
    "no_audio": "в PMT нет аудиопотока",
    "token_expired": "подпись/token уже истекли",
    "http_status": "HTTP-статус не 200",
    "http_401": "HTTP 401 — нужна авторизация",
    "http_403": "HTTP 403 — доступ запрещён",
    "http_404": "HTTP 404 — адрес не найден",
    "http_429": "HTTP 429 — rate limit",
    "http_5xx": "HTTP 5xx — ошибка сервера",
    "internal_error": "внутреннее исключение проверки",
    "unprobed": "не проверялся (только источник)",
}

# Флаги amber. Не отказ, но понижают tier и score.
FLAG_TEXT = {
    "http": "http вместо https",
    "redirects": "редиректы в цепочке",
    "token": "token/signature в query",
    "short_expiry": "подпись истекает меньше чем через 7 суток",
    "hevc": "HEVC/H.265 вместо H.264",
    "mp2": "MP2/MP1 аудио вместо AAC",
    "native_only": "только нативный pipeline: MSE/hls.js не декодирует HEVC/MP2",
    "mpeg2video": "MPEG-2 видео вместо H.264",
    "audio_other": "аудио не AAC (AC-3/private/LATM)",
    "encrypted": "сегменты зашифрованы (#EXT-X-KEY)",
    "unstable_headers": "нестабильные заголовки ответа",
    "nonstandard_ts": "TS-пакет не 188 байт",
    "slow": "медленный ответ (> 8 с на плейлист или сегмент)",
    "master_resolved": "адрес получен раскрытием master-плейлиста",
    "psi_in_segment_2": "PAT/PMT нашлись только во втором сегменте",
    "no_psi_segment_1": "в первом сегменте нет PAT/PMT",
    "segment2_fail": "второй сегмент не скачался",
    "independent_segments": "#EXT-X-INDEPENDENT-SEGMENTS (информационный тег)",
    "audio_group": "вариант master использует отдельную AUDIO-группу",
    "resolution_unknown": "разрешение не определено",
}

TOKEN_PARAM_NAMES = {
    "token", "tok", "sign", "signature", "sig", "auth", "authorization",
    "key", "api_key", "apikey", "hdnts", "hdntl", "hash", "md5", "sha",
    "policy", "session", "sess", "sessionid", "wmsauthsign", "st",
    "starttime", "endtime", "playlist_token", "stream_token", "access_token",
    "jwt", "bearer",
}
EXPIRY_PARAM_NAMES = {
    "expires", "expire", "expiry", "exp", "validuntil", "valid_until",
    "until", "hdnts", "st", "e", "ts", "endtime", "end",
}
BENIGN_QUERY_NAMES = {
    "v", "ver", "version", "t", "start", "end", "duration", "offset",
    "quality", "q", "ch", "channel", "id", "sid", "bitrate", "br", "w",
    "h", "type", "format", "fmt", "lang", "language", "tvg", "name",
}

VIDEO_STREAM_TYPES = {
    0x01: "mpeg1video",
    0x02: "mpeg2video",
    0x1B: "h264",
    0x24: "hevc",
}
AUDIO_STREAM_TYPES = {
    0x03: "mp2",
    0x04: "mp2",
    0x0F: "aac",
    0x11: "aac_latm",
    0x81: "ac3",
    0x87: "eac3",
}
# HEVC и MP2 декодирует только нативная медиа-трубка webOS 3.0; Chromium 38 и
# hls.js 0.14 их не воспроизводят, поэтому такие потоки нельзя отдавать в MSE.
NATIVE_ONLY_FLAGS = {"hevc", "mp2"}
STREAM_TYPE_NAMES = {
    0x01: "MPEG-1 video",
    0x02: "MPEG-2 video",
    0x03: "MPEG-1 audio (MP1/MP2)",
    0x04: "MPEG-2 audio (MP2)",
    0x06: "private/PES",
    0x0F: "AAC (ADTS)",
    0x11: "AAC (LATM)",
    0x1B: "H.264",
    0x24: "HEVC",
    0x81: "AC-3",
    0x86: "SCTE-35",
    0x87: "E-AC-3",
}

COMMON_QUALITY_HEIGHTS = (2160, 1440, 1080, 720, 576, 480, 360, 240)

TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "g", "д": "d", "е": "e", "ё": "e",
    "ж": "zh", "з": "z", "и": "i", "й": "y", "к": "k", "л": "l", "м": "m",
    "н": "n", "о": "o", "п": "p", "р": "r", "с": "s", "т": "t", "у": "u",
    "ф": "f", "х": "h", "ц": "ts", "ч": "ch", "ш": "sh", "щ": "sch",
    "ъ": "", "ы": "y", "ь": "", "э": "e", "ю": "yu", "я": "ya",
    "і": "i", "ї": "i", "є": "e", "ґ": "g",
}


# ---------------------------------------------------------------------------
# Вывод и мелкие утилиты
# ---------------------------------------------------------------------------

def use_utf8_output():
    """Кириллица в консоли Windows (cp1252) не должна ронять прогон."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            with contextlib.suppress(ValueError):
                reconfigure(encoding="utf-8", errors="replace")


def log(message, quiet=False):
    """Прогресс и предупреждения — только в stderr, чтобы не портить вывод."""
    if quiet:
        return
    try:
        print(message, file=sys.stderr, flush=True)
    except UnicodeEncodeError:
        print(message.encode("ascii", "replace").decode("ascii"),
              file=sys.stderr, flush=True)


def now_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def iso_from_epoch(value):
    try:
        return datetime.fromtimestamp(int(value), timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ")
    except (OverflowError, OSError, ValueError):
        return None


def safe_int(value, default=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def normalize_url(url):
    """Лёгкая нормализация для дедупликации: без #fragment и лишних пробелов."""
    text = (url or "").strip()
    if not text:
        return ""
    try:
        parts = urllib.parse.urlsplit(text)
    except ValueError:
        return text
    return urllib.parse.urlunsplit(
        (parts.scheme.lower(), parts.netloc.lower(), parts.path,
         parts.query, ""))


def is_private_host(hostname):
    """Повторяет политику tools/check_streams.js: локальные адреса не трогаем
    без --allow-private (это защита от случайного сканирования LAN)."""
    host = (hostname or "").lower().strip("[]")
    if not host:
        return True
    if host in ("localhost", "::1", "::"):
        return True
    if ":" in host:
        return bool(re.match(r"^(fc|fd|fe8|fe9|fea|feb)", host))
    if host.endswith(".local"):
        return True
    parts = re.match(r"^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$", host)
    if not parts:
        return False
    a, b = int(parts.group(1)), int(parts.group(2))
    return (a == 0 or a == 10 or a == 127
            or (a == 169 and b == 254)
            or (a == 172 and 16 <= b <= 31)
            or (a == 192 and b == 168)
            or (a == 100 and 64 <= b <= 127)
            or a >= 224)


def validate_http_url(url, allow_private=False):
    """-> (parsed|None, reason_code|None)"""
    try:
        parsed = urllib.parse.urlsplit((url or "").strip())
    except ValueError:
        return None, "invalid_url"
    if parsed.scheme not in ("http", "https"):
        return None, "unsupported_scheme"
    if not parsed.hostname:
        return None, "invalid_url"
    if not allow_private and is_private_host(parsed.hostname):
        return None, "private_host"
    return parsed, None


def mask_url(url):
    """Прячет значения token-параметров в отчёте; полный URL остаётся в
    verified.json (dist/ в git не хранится)."""
    try:
        parts = urllib.parse.urlsplit(url or "")
    except ValueError:
        return url or ""
    if not parts.query:
        return url or ""
    pairs = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
    masked = []
    changed = False
    for name, value in pairs:
        low = name.lower()
        if low in TOKEN_PARAM_NAMES or (len(value) >= 20 and re.fullmatch(
                r"[A-Za-z0-9_\-\.=+/]{20,}", value)):
            masked.append((name, "***"))
            changed = True
        else:
            masked.append((name, value))
    if not changed:
        return url or ""
    rendered = []
    for name, value in masked:
        rendered.append(urllib.parse.quote(name, safe="") + "="
                        + ("***" if value == "***"
                           else urllib.parse.quote(value, safe="")))
    return urllib.parse.urlunsplit(
        (parts.scheme, parts.netloc, parts.path,
         "&".join(rendered), parts.fragment))


def truncate(text, limit):
    text = str(text or "")
    return text if len(text) <= limit else text[:limit - 1] + "…"


# ---------------------------------------------------------------------------
# Извлечение кандидатов
# ---------------------------------------------------------------------------

MD_LINK_RE = re.compile(r"\[([^\]]*)\]\(\s*(https?://[^)\s]+)\s*\)", re.I)
URL_RE = re.compile(r"https?://[^\s<>\"'`]+", re.I)
STREAMY_RE = re.compile(
    r"(\.(m3u8?|ts|mp4|m4s|mpd)(?:$|[?#])|/(hls|live|stream|playlist|manifest)/"
    r"|m3u8|playlist\.m3u)", re.I)


def clean_url(raw):
    url = (raw or "").strip().strip("<>\"'`")
    url = url.rstrip(".,;:!?")
    for opener, closer in (("(", ")"), ("[", "]"), ("{", "}")):
        while url.endswith(closer) and url.count(closer) > url.count(opener):
            url = url[:-1]
    return url


def looks_like_stream(url):
    """Отсекает ссылки на лицензии/документацию в research-отчётах."""
    return bool(STREAMY_RE.search(url or ""))


def extract_urls_from_text(text):
    """-> [{'url':..., 'label':...}] в порядке появления, без дублей."""
    labels = {}
    for match in MD_LINK_RE.finditer(text or ""):
        label = re.sub(r"\s+", " ", match.group(1)).strip(" *_`")
        labels.setdefault(clean_url(match.group(2)), label)
    found = []
    seen = set()
    for match in URL_RE.finditer(text or ""):
        url = clean_url(match.group(0))
        if not url or "..." in url:
            continue
        key = normalize_url(url)
        if not key or key in seen:
            continue
        seen.add(key)
        found.append({"url": url, "label": labels.get(url, "")})
    return found


def extract_urls_from_docs(path, include_all=False, quiet=False):
    """Все http(s)-ссылки из markdown-файла/каталога docs/research."""
    files = []
    if os.path.isdir(path):
        for base, dirs, names in os.walk(path):
            dirs.sort()
            for name in sorted(names):
                if name.lower().endswith((".md", ".markdown", ".txt")):
                    if name.lower() == REPORT_NAME:
                        continue
                    files.append(os.path.join(base, name))
    elif os.path.isfile(path):
        files.append(path)
    else:
        log(f"docs: путь не найден: {path}", quiet)
        return []

    candidates = []
    seen = set()
    skipped = 0
    for file_path in files:
        try:
            with open(file_path, encoding="utf-8", errors="replace") as handle:
                text = handle.read()
        except OSError as err:
            log(f"docs: не читается {file_path}: {err}", quiet)
            continue
        stem = os.path.splitext(os.path.basename(file_path))[0]
        index = 0
        for item in extract_urls_from_text(text):
            url = item["url"]
            if not include_all and not looks_like_stream(url):
                skipped += 1
                continue
            key = normalize_url(url)
            if key in seen:
                continue
            seen.add(key)
            index += 1
            label = item["label"] or f"{stem} #{index}"
            candidates.append({
                "name": label,
                "url": url,
                "group": "research",
                "logo": "",
                "source": "docs",
                "source_file": os.path.relpath(file_path, ROOT),
            })
    if skipped:
        log(f"docs: пропущено не-стримовых ссылок: {skipped} "
            f"(--include-all-docs чтобы проверить все)", quiet)
    log(f"docs: файлов {len(files)}, кандидатов {len(candidates)}", quiet)
    return candidates


def parse_attributes(text):
    """HLS-атрибуты в двух диалектах: STREAM-INF через запятую,
    EXTINF — через пробел. KEY=VALUE и KEY="VALUE, с запятой". Терпим мусор."""
    attrs = {}
    i = 0
    length = len(text or "")
    while i < length:
        while i < length and text[i] in " ,\t":
            i += 1
        if i >= length:
            break
        start = i
        while i < length and text[i] not in "=,\t ":
            i += 1
        key = text[start:i].strip()
        if i < length and text[i] == "=":
            i += 1
            if i < length and text[i] == '"':
                i += 1
                value_start = i
                while i < length and text[i] != '"':
                    i += 1
                value = text[value_start:i]
                if i < length:
                    i += 1
            else:
                value_start = i
                while i < length and text[i] not in ", \t":
                    i += 1
                value = text[value_start:i].strip()
            if key:
                attrs[key.upper()] = value
            continue
        # Токен без '=' (например длительность в #EXTINF) — пропускаем.
        while i < length and text[i] not in ", \t":
            i += 1
    return attrs


def split_extinf(line):
    """#EXTINF:<dur> attrs,<name> -> {'duration': float, 'attrs': {...},
    'name': str}. Запятые внутри кавычек не считаются разделителем."""
    rest = line.split(":", 1)[1] if ":" in line else ""
    in_quote = False
    comma = -1
    for index, char in enumerate(rest):
        if char == '"':
            in_quote = not in_quote
        elif char == "," and not in_quote:
            comma = index
            break
    head = rest if comma < 0 else rest[:comma]
    name = "" if comma < 0 else rest[comma + 1:].strip()
    duration = 0.0
    match = re.match(r"\s*([0-9]+(?:\.[0-9]+)?)", head)
    if match:
        with contextlib.suppress(ValueError):
            duration = float(match.group(1))
    return {"duration": duration, "attrs": parse_attributes(head), "name": name}


def parse_m3u(text, fallback_name=""):
    """M3U/M3U8 -> кандидаты. Понимает EXTINF-атрибуты и голые URL."""
    candidates = []
    pending = None
    for raw in (text or "").splitlines():
        line = raw.strip().lstrip("\ufeff")
        if not line:
            continue
        if line.startswith("#"):
            if line.upper().startswith("#EXTINF"):
                pending = split_extinf(line)
            continue
        if not line.lower().startswith(("http://", "https://")):
            pending = None
            continue
        name = fallback_name
        group = ""
        logo = ""
        tvg_id = ""
        if pending:
            name = pending["name"] or pending["attrs"].get("TVG-NAME", "") \
                or fallback_name
            group = pending["attrs"].get("GROUP-TITLE", "") or ""
            logo = pending["attrs"].get("TVG-LOGO", "") or ""
            tvg_id = pending["attrs"].get("TVG-ID", "") or ""
        candidates.append({
            "name": name or os.path.basename(urllib.parse.urlsplit(line).path)
                    or line,
            "url": line,
            "group": group,
            "logo": logo,
            "tvg_id": tvg_id,
        })
        pending = None
    return candidates


def load_m3u_path(path, quiet=False):
    files = []
    if os.path.isdir(path):
        for base, dirs, names in os.walk(path):
            dirs.sort()
            for name in sorted(names):
                if name.lower().endswith((".m3u", ".m3u8", ".txt")):
                    files.append(os.path.join(base, name))
    elif os.path.isfile(path):
        files.append(path)
    else:
        log(f"m3u: путь не найден: {path}", quiet)
        return []

    candidates = []
    for file_path in files:
        try:
            with open(file_path, encoding="utf-8-sig", errors="replace") as handle:
                text = handle.read()
        except OSError as err:
            log(f"m3u: не читается {file_path}: {err}", quiet)
            continue
        stem = os.path.splitext(os.path.basename(file_path))[0]
        for item in parse_m3u(text, fallback_name=stem):
            item["source"] = "m3u"
            item["source_file"] = os.path.relpath(file_path, ROOT)
            candidates.append(item)
    log(f"m3u: файлов {len(files)}, кандидатов {len(candidates)}", quiet)
    return candidates


def load_seeds(path, quiet=False):
    """JSON: массив или {'candidates': [...]}; строка или объект на запись."""
    try:
        with open(path, encoding="utf-8-sig") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as err:
        log(f"seeds: не читается {path}: {err}", quiet)
        return []
    if isinstance(data, dict):
        entries = data.get("candidates") or data.get("seeds") or []
    elif isinstance(data, list):
        entries = data
    else:
        log(f"seeds: ожидался массив или объект с candidates, "
            f"получено {type(data).__name__}", quiet)
        return []

    candidates = []
    for entry in entries:
        if isinstance(entry, str):
            item = {"url": entry}
        elif isinstance(entry, dict):
            item = dict(entry)
        else:
            continue
        url = (item.get("url") or "").strip()
        if not url:
            continue
        candidates.append({
            "name": (item.get("name") or "").strip(),
            "url": url,
            "group": (item.get("group") or item.get("category") or "").strip(),
            "logo": (item.get("logo") or "").strip(),
            "notes": (item.get("notes") or "").strip(),
            "source": "seeds",
            "source_file": os.path.relpath(path, ROOT),
        })
    log(f"seeds: {os.path.basename(path)} — кандидатов {len(candidates)}", quiet)
    return candidates


def dedupe_candidates(candidates):
    """Первый кандидат на URL побеждает; пустые поля добираются из дублей."""
    result = []
    index = {}
    for item in candidates:
        key = normalize_url(item.get("url"))
        if not key:
            continue
        if key in index:
            existing = result[index[key]]
            for field in ("name", "group", "logo", "notes"):
                if not existing.get(field) and item.get(field):
                    existing[field] = item[field]
            continue
        index[key] = len(result)
        result.append(item)
    return result


# ---------------------------------------------------------------------------
# Разбор плейлиста
# ---------------------------------------------------------------------------

def parse_resolution(value):
    match = re.match(r"^\s*(\d{2,5})x(\d{2,5})\s*$", value or "")
    if not match:
        return None
    return [int(match.group(1)), int(match.group(2))]


def parse_playlist(text):
    """master/media/invalid + все теги, варианты и сегменты."""
    info = {
        "has_header": False,
        "kind": "invalid",
        "version": 0,
        "target_duration": 0,
        "variants": [],
        "segments": [],
        "segment_count": 0,
        "extinf_count": 0,
        "total_duration": 0.0,
        "stream_inf_count": 0,
        "has_media": False,
        "media_types": [],
        "has_map": False,
        "has_iframe": False,
        "has_independent": False,
        "has_endlist": False,
        "has_key": False,
        "has_byterange": False,
        "discontinuities": 0,
        "problems": [],
    }
    lines = (text or "").replace("\r\n", "\n").replace("\r", "\n").split("\n")
    first_content = ""
    for raw in lines:
        line = raw.strip()
        if line:
            first_content = line
            break
    info["has_header"] = first_content.startswith("#EXTM3U")
    if not info["has_header"]:
        info["problems"].append("no_header")
        if not first_content:
            info["problems"].append("empty")
            return info

    pending = None
    last_duration = 0.0
    for raw in lines:
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#"):
            upper = line.upper()
            if upper.startswith("#EXT-X-STREAM-INF:"):
                pending = parse_attributes(line.split(":", 1)[1])
                info["stream_inf_count"] += 1
            elif upper.startswith("#EXT-X-I-FRAME-STREAM-INF"):
                info["has_iframe"] = True
            elif upper.startswith("#EXT-X-MEDIA:"):
                info["has_media"] = True
                attrs = parse_attributes(line.split(":", 1)[1])
                media_type = attrs.get("TYPE", "UNKNOWN").upper()
                if media_type not in info["media_types"]:
                    info["media_types"].append(media_type)
            elif upper.startswith("#EXT-X-MAP"):
                info["has_map"] = True
            elif upper.startswith("#EXT-X-VERSION:"):
                with contextlib.suppress(ValueError):
                    info["version"] = int(line.split(":", 1)[1].strip())
            elif upper.startswith("#EXT-X-TARGETDURATION:"):
                with contextlib.suppress(ValueError):
                    info["target_duration"] = int(
                        line.split(":", 1)[1].strip())
            elif upper.startswith("#EXTINF"):
                info["extinf_count"] += 1
                parsed = split_extinf(line)
                last_duration = parsed["duration"]
                info["total_duration"] += last_duration
            elif upper.startswith("#EXT-X-KEY"):
                if "METHOD=NONE" not in upper:
                    info["has_key"] = True
            elif upper.startswith("#EXT-X-BYTERANGE"):
                info["has_byterange"] = True
            elif upper.startswith("#EXT-X-ENDLIST"):
                info["has_endlist"] = True
            elif upper.startswith("#EXT-X-DISCONTINUITY"):
                info["discontinuities"] += 1
            elif upper.startswith("#EXT-X-INDEPENDENT-SEGMENTS"):
                info["has_independent"] = True
            continue

        if pending is not None:
            attrs = pending
            pending = None
            info["variants"].append({
                "uri": line,
                "bandwidth": safe_int(attrs.get("BANDWIDTH")),
                "average_bandwidth": safe_int(attrs.get("AVERAGE-BANDWIDTH")),
                "resolution": parse_resolution(attrs.get("RESOLUTION", "")),
                "codecs": [part.strip() for part in
                           attrs.get("CODECS", "").split(",") if part.strip()],
                "audio": attrs.get("AUDIO"),
                "frame_rate": attrs.get("FRAME-RATE"),
                "program_id": attrs.get("PROGRAM-ID"),
                "attrs": attrs,
            })
        else:
            info["segments"].append({"uri": line, "duration": last_duration})
            last_duration = 0.0

    info["segment_count"] = len(info["segments"])
    if info["variants"] and info["segments"]:
        info["problems"].append("both_master_and_media")
    if info["stream_inf_count"] > len(info["variants"]):
        info["problems"].append("stream_inf_without_uri")
    if info["variants"]:
        info["kind"] = "master"
    elif info["segments"]:
        info["kind"] = "media"
        if info["extinf_count"] == 0:
            info["problems"].append("no_extinf")
        if info["target_duration"] <= 0:
            info["problems"].append("no_target_duration")
        if info["segment_count"] == 0:
            info["problems"].append("no_segments")
    else:
        info["kind"] = "invalid"
        info["problems"].append("no_playlist_body")
    return info


def platform_problems(info):
    """Правила webOS 3.0 из tools/check_streams.js, применимые к media."""
    problems = []
    if int(info.get("version") or 0) > 3:
        problems.append("platform_hls_version")
    if info.get("has_media"):
        problems.append("platform_media_tags")
    if info.get("has_map"):
        problems.append("platform_fmp4")
    if info.get("has_iframe"):
        problems.append("platform_iframe")
    if info.get("has_independent"):
        problems.append("platform_independent")
    for segment in info.get("segments") or []:
        uri = (segment.get("uri") or "").lower()
        if ".m4s" in uri or uri.split("?")[0].endswith(".mp4"):
            problems.append("platform_fmp4")
            break
    seen = []
    for code in problems:
        if code not in seen:
            seen.append(code)
    return seen


def variant_score(variant):
    """Чем выше, тем лучше для нативного HLS webOS 3.0."""
    score = 0.0
    codecs = [str(code).lower() for code in variant.get("codecs") or []]
    if any(code.startswith(("avc1", "avc3")) for code in codecs):
        score += 1000.0
    elif any(code.startswith(("hvc1", "hev1")) for code in codecs):
        score -= 1000.0
    elif codecs:
        score += 100.0
    else:
        score += 300.0
    if any(code.startswith("mp4a") for code in codecs):
        score += 50.0
    if variant.get("audio"):
        score -= 150.0
    resolution = variant.get("resolution")
    if resolution and len(resolution) == 2:
        width, height = resolution
        score += min(width * height, 1920 * 1080) / 10000.0
        if height > 1080:
            score -= 200.0
    bandwidth = variant.get("bandwidth") or variant.get("average_bandwidth") or 0
    score += min(float(bandwidth), 8_000_000.0) / 1_000_000.0
    return score


def pick_best_variant(info, base_url):
    """Лучший вариант master с абсолютным URL; None, если вариантов нет."""
    scored = []
    for index, variant in enumerate(info.get("variants") or []):
        uri = variant.get("uri") or ""
        try:
            absolute = urllib.parse.urljoin(base_url, uri)
        except ValueError:
            continue
        if not absolute.lower().startswith(("http://", "https://")):
            continue
        item = dict(variant)
        item["url"] = absolute
        item["score"] = round(variant_score(variant), 1)
        scored.append((variant_score(variant), index, item))
    if not scored:
        return None
    scored.sort(key=lambda entry: (-entry[0], entry[1]))
    return scored[0][2]


# ---------------------------------------------------------------------------
# MPEG-TS: синхробайт, PAT/PMT, кодеки
# ---------------------------------------------------------------------------

def ts_stride(body):
    """-> (stride, offset) для 188/192/204-байтных пакетов, иначе None.
    У 192-байтного M2TS синхробайт стоит после 4-байтного timestamp."""
    if not body:
        return None
    for stride, offset in ((188, 0), (204, 0), (192, 4)):
        if len(body) <= offset or body[offset] != 0x47:
            continue
        if len(body) < offset + stride + 1 or body[offset + stride] == 0x47:
            return (stride, offset)
    return None


def collect_sections(body, stride, offset, pid, max_packets=4096,
                     max_sections=4):
    """Собирает полные PSI-секции указанного PID (с учётом продолжений)."""
    sections = []
    buffer = bytearray()
    packets = 0
    position = offset
    while (position + stride <= len(body) and packets < max_packets
           and len(sections) < max_sections):
        packet = body[position:position + stride]
        position += stride
        packets += 1
        if packet[0] != 0x47:
            break
        packet_pid = ((packet[1] & 0x1F) << 8) | packet[2]
        if packet_pid != pid:
            continue
        payload_unit_start = bool(packet[1] & 0x40)
        adaptation_control = (packet[3] >> 4) & 0x03
        cursor = 4
        if adaptation_control in (2, 3):
            if cursor >= stride:
                continue
            cursor += 1 + packet[cursor]
        if adaptation_control not in (1, 3):
            continue
        if cursor >= stride:
            continue
        payload = packet[cursor:]
        if payload_unit_start:
            if not payload:
                continue
            pointer = payload[0]
            start = 1 + pointer
            if start > len(payload):
                buffer = bytearray()
                continue
            buffer = bytearray(payload[start:])
        else:
            if not buffer:
                continue
            buffer += payload
        while len(buffer) >= 3:
            if buffer[0] == 0xFF:
                buffer = bytearray()
                break
            section_length = ((buffer[1] & 0x0F) << 8) | buffer[2]
            total = 3 + section_length
            if section_length <= 0 or total > 4096:
                buffer = bytearray()
                break
            if len(buffer) < total:
                break
            sections.append(bytes(buffer[:total]))
            del buffer[:total]
            if len(sections) >= max_sections:
                break
    return sections


def parse_pat(section):
    if not section or len(section) < 12 or section[0] != 0x00:
        return None
    section_length = ((section[1] & 0x0F) << 8) | section[2]
    end = min(len(section), 3 + section_length)
    programs = []
    index = 8
    while index + 4 <= end - 4:
        program = (section[index] << 8) | section[index + 1]
        pid = ((section[index + 2] & 0x1F) << 8) | section[index + 3]
        programs.append({"program": program, "pid": pid})
        index += 4
    return {
        "transport_stream_id": (section[3] << 8) | section[4],
        "programs": programs,
    }


def parse_pmt(section):
    if not section or len(section) < 16 or section[0] != 0x02:
        return None
    section_length = ((section[1] & 0x0F) << 8) | section[2]
    end = min(len(section), 3 + section_length)
    program = (section[3] << 8) | section[4]
    pcr_pid = ((section[8] & 0x1F) << 8) | section[9]
    program_info_length = ((section[10] & 0x0F) << 8) | section[11]
    index = 12 + program_info_length
    streams = []
    while index + 5 <= end - 4:
        stream_type = section[index]
        pid = ((section[index + 1] & 0x1F) << 8) | section[index + 2]
        es_info_length = ((section[index + 3] & 0x0F) << 8) | section[index + 4]
        streams.append({
            "stream_type": stream_type,
            "pid": pid,
            "es_info_length": es_info_length,
            "type_name": STREAM_TYPE_NAMES.get(stream_type, "unknown"),
        })
        index += 5 + es_info_length
    return {"program": program, "pcr_pid": pcr_pid, "streams": streams}


def parse_ts_psi(body, max_packets=4096):
    """-> {'ok', 'stride', 'pat', 'pmt', 'streams', 'error'}"""
    detection = ts_stride(body)
    if not detection:
        return {"ok": False, "error": "not_ts", "stride": None,
                "pat": None, "pmt": None, "streams": []}
    stride, offset = detection
    pat = None
    for section in collect_sections(body, stride, offset, 0,
                                    max_packets=max_packets):
        parsed = parse_pat(section)
        if parsed and parsed["programs"]:
            pat = parsed
            break
    if not pat:
        return {"ok": False, "error": "no_pat", "stride": stride,
                "pat": None, "pmt": None, "streams": []}

    pmt = None
    pmt_pid = None
    for program in pat["programs"]:
        if program["program"] == 0:
            continue
        for section in collect_sections(body, stride, offset, program["pid"],
                                        max_packets=max_packets):
            parsed = parse_pmt(section)
            if parsed:
                pmt = parsed
                pmt_pid = program["pid"]
                break
        if pmt:
            break
    if not pmt:
        return {"ok": False, "error": "no_pmt", "stride": stride,
                "pat": pat, "pmt": None, "streams": []}
    return {"ok": True, "error": None, "stride": stride, "pat": pat,
            "pmt": pmt, "pmt_pid": pmt_pid, "streams": pmt["streams"]}


def classify_streams(streams):
    """Выбирает видео/аудио; H.264 приоритетнее HEVC, AAC приоритетнее прочего."""
    video = None
    audio = None
    for stream in streams or []:
        stream_type = stream.get("stream_type")
        if video is None and stream_type in VIDEO_STREAM_TYPES:
            video = stream
        if audio is None and stream_type in AUDIO_STREAM_TYPES:
            audio = stream
    for stream in streams or []:
        if stream.get("stream_type") == 0x1B:
            video = stream
            break
    for stream in streams or []:
        if stream.get("stream_type") == 0x0F:
            audio = stream
            break
    private_audio = any(stream.get("stream_type") == 0x06
                        for stream in streams or [])
    return {
        "video": VIDEO_STREAM_TYPES.get(video["stream_type"]) if video else None,
        "video_type": video["stream_type"] if video else None,
        "audio": AUDIO_STREAM_TYPES.get(audio["stream_type"]) if audio else
                 ("private" if private_audio else None),
        "audio_type": audio["stream_type"] if audio else None,
        "streams": streams or [],
    }


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

class NoRedirect(urllib.request.HTTPRedirectHandler):
    """Не следуем редиректам внутри urllib: считаем их сами."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def decode_text(body):
    for encoding in ("utf-8-sig", "utf-8", "cp1251"):
        try:
            return body.decode(encoding)
        except UnicodeDecodeError:
            continue
    return body.decode("latin-1", "replace")


def decode_body(body, content_encoding=""):
    """gzip/deflate -> text. Возвращает честные флаги gzip/bom/ошибки."""
    result = {
        "text": "",
        "gzip": False,
        "gzip_failed": False,
        "bom": False,
        "bytes": len(body or b""),
        "error": None,
    }
    raw = body or b""
    encoding = (content_encoding or "").lower()
    gzip_used = "gzip" in encoding or (len(raw) > 2 and raw[0] == 0x1F
                                      and raw[1] == 0x8B)
    if gzip_used:
        result["gzip"] = True
        try:
            inflater = zlib.decompressobj(16 + zlib.MAX_WBITS)
            out = bytearray()
            chunk = raw
            while True:
                piece = inflater.decompress(chunk, MAX_INFLATED - len(out) + 1)
                out += piece
                if len(out) > MAX_INFLATED:
                    raise ValueError("inflated body too large")
                if inflater.eof:
                    break
                if not inflater.unconsumed_tail:
                    raise ValueError("truncated gzip stream")
                chunk = inflater.unconsumed_tail
            raw = bytes(out)
            result["bytes"] = len(raw)
        except (ValueError, zlib.error) as err:
            result["gzip_failed"] = True
            result["error"] = f"gzip: {err}"
            return result
    elif "deflate" in encoding:
        try:
            raw = zlib.decompress(raw)
            result["bytes"] = len(raw)
        except zlib.error as err:
            result["gzip_failed"] = True
            result["error"] = f"deflate: {err}"
            return result

    if raw.startswith(b"\xef\xbb\xbf"):
        result["bom"] = True
        raw = raw[3:]
    result["text"] = decode_text(raw)
    return result


class HttpClient:
    """Один прокси, один UA, жёсткий дедлайн на весь прогон."""

    def __init__(self, proxy=None, ua=DEFAULT_UA, timeout=DEFAULT_TIMEOUT,
                 retries=DEFAULT_RETRIES, deadline=None, allow_private=False):
        self.proxy = proxy
        self.ua = ua
        self.timeout = timeout
        self.retries = max(0, retries)
        self.deadline = deadline
        self.allow_private = allow_private
        self._local = threading.local()

    def remaining(self):
        if self.deadline is None:
            return float("inf")
        return self.deadline - time.monotonic()

    def _opener(self):
        opener = getattr(self._local, "opener", None)
        if opener is None:
            if self.proxy:
                proxy_handler = urllib.request.ProxyHandler({
                    "http": self.proxy, "https": self.proxy})
            else:
                proxy_handler = urllib.request.ProxyHandler({})
            context = ssl.create_default_context()
            opener = urllib.request.build_opener(
                proxy_handler, NoRedirect(),
                urllib.request.HTTPSHandler(context=context))
            self._local.opener = opener
        return opener

    def _request_once(self, url, max_bytes, headers=None):
        request_headers = {
            "User-Agent": self.ua,
            "Accept": "*/*",
            "Accept-Encoding": "identity",
            "Connection": "close",
        }
        if headers:
            request_headers.update(headers)
        attempts = 0
        last_error = None
        for attempt in range(self.retries + 1):
            attempts = attempt + 1
            remaining = self.remaining()
            if remaining <= 0:
                return {"error": "дедлайн прогона истёк", "error_code":
                        "deadline_exceeded", "attempts": attempts}
            timeout = max(0.5, min(self.timeout, remaining))
            try:
                request = urllib.request.Request(url, headers=request_headers)
                with self._opener().open(request, timeout=timeout) as response:
                    status = response.status
                    response_headers = {
                        key.lower(): value
                        for key, value in response.headers.items()}
                    body = response.read(max_bytes + 1)
                    truncated = len(body) > max_bytes
                    return {
                        "status": status,
                        "headers": response_headers,
                        "body": body[:max_bytes],
                        "truncated": truncated,
                        "attempts": attempts,
                    }
            except urllib.error.HTTPError as err:
                status = err.code
                response_headers = {
                    key.lower(): value
                    for key, value in (err.headers or {}).items()
                } if err.headers else {}
                body = b""
                if status not in REDIRECT_STATUSES:
                    with contextlib.suppress(Exception):
                        body = err.read(max_bytes + 1)[:max_bytes]
                if status in REDIRECT_STATUSES:
                    return {
                        "status": status,
                        "headers": response_headers,
                        "redirect": response_headers.get("location"),
                        "attempts": attempts,
                    }
                if status == 429 or 500 <= status <= 599:
                    last_error = {
                        "status": status,
                        "headers": response_headers,
                        "body": body,
                        "attempts": attempts,
                        "retryable": True,
                    }
                    if attempt < self.retries:
                        time.sleep(min(0.25 * (attempt + 1),
                                       max(0.0, self.remaining() - 0.1)))
                        continue
                    return last_error
                return {
                    "status": status,
                    "headers": response_headers,
                    "body": body,
                    "attempts": attempts,
                }
            except (urllib.error.URLError, socket.timeout, TimeoutError,
                    ConnectionError, ssl.SSLError, OSError) as err:
                reason = getattr(err, "reason", err)
                is_timeout = isinstance(err, (socket.timeout, TimeoutError)) \
                    or "timed out" in str(reason).lower() \
                    or "timeout" in str(reason).lower()
                last_error = {
                    "error": f"{type(err).__name__}: {reason}",
                    "error_code": "timeout" if is_timeout else "network_error",
                    "attempts": attempts,
                }
                if attempt < self.retries:
                    time.sleep(min(0.25 * (attempt + 1),
                                   max(0.0, self.remaining() - 0.1)))
                    continue
                return last_error
            except Exception as err:  # noqa: BLE001 — чужой ответ не должен ронять прогон
                return {
                    "error": f"{type(err).__name__}: {err}",
                    "error_code": "network_error",
                    "attempts": attempts,
                }
        return last_error or {"error": "неизвестная ошибка",
                              "error_code": "network_error",
                              "attempts": attempts}

    def fetch(self, url, max_bytes, headers=None):
        """GET с ручными редиректами; флаг truncated сообщает об обрезке."""
        started = time.monotonic()
        redirects = []
        current = url
        total_attempts = 0
        for _hop in range(MAX_REDIRECTS + 1):
            if self.remaining() <= 0:
                return {"error": "дедлайн прогона истёк",
                        "error_code": "deadline_exceeded",
                        "redirects": redirects, "attempts": total_attempts}
            _parsed, problem = validate_http_url(current, self.allow_private)
            if problem:
                return {"error": problem, "error_code": problem,
                        "redirects": redirects, "attempts": total_attempts}
            result = self._request_once(current, max_bytes, headers)
            total_attempts += result.get("attempts", 1)
            if result.get("redirect") is not None:
                location = result["redirect"]
                if not location:
                    return {"error": f"HTTP {result['status']} без Location",
                            "error_code": "http_status",
                            "status": result["status"],
                            "redirects": redirects,
                            "attempts": total_attempts}
                try:
                    target = urllib.parse.urljoin(current, location)
                except ValueError:
                    return {"error": f"битый Location: {location}",
                            "error_code": "invalid_url",
                            "redirects": redirects,
                            "attempts": total_attempts}
                target_parsed, target_problem = validate_http_url(
                    target, self.allow_private)
                if target_problem:
                    return {"error": target_problem,
                            "error_code": target_problem,
                            "redirects": redirects,
                            "attempts": total_attempts}
                redirects.append({
                    "status": result["status"],
                    "from": current,
                    "to": target,
                })
                current = target
                continue
            result["redirects"] = redirects
            result["final_url"] = current
            result["attempts"] = total_attempts
            result["latency_ms"] = int((time.monotonic() - started) * 1000)
            return result
        return {"error": f"больше {MAX_REDIRECTS} редиректов",
                "error_code": "http_status", "redirects": redirects,
                "attempts": total_attempts}


# ---------------------------------------------------------------------------
# Token/signature
# ---------------------------------------------------------------------------

def detect_tokens(url, now=None):
    """Подписанные параметры и срок действия. Значения токенов не храним."""
    now = time.time() if now is None else float(now)
    try:
        parts = urllib.parse.urlsplit(url or "")
        pairs = urllib.parse.parse_qsl(parts.query, keep_blank_values=True)
    except ValueError:
        return {"signed": False, "params": [], "expires_epoch": None,
                "expires_at": None, "expired": False, "short_expiry": False,
                "path_epoch": None}
    signed = False
    params = []
    expiry_candidates = []
    for name, value in pairs:
        low = name.lower()
        tokenish = low in TOKEN_PARAM_NAMES
        if not tokenish and low not in BENIGN_QUERY_NAMES and value:
            if len(value) >= 20 and re.fullmatch(
                    r"[A-Za-z0-9_\-\.=+/]{20,}", value):
                tokenish = True
        if tokenish:
            signed = True
            params.append(name)
        if low in EXPIRY_PARAM_NAMES and value:
            with contextlib.suppress(ValueError):
                number = int(value)
                if number > 1_000_000_000:
                    expiry_candidates.append(number)
    path_epoch = None
    for segment in (parts.path or "").split("/"):
        if re.fullmatch(r"\d{10}", segment):
            number = int(segment)
            if now - 400 * 86400 < number < now + 800 * 86400:
                path_epoch = number
                expiry_candidates.append(number)
    expires_epoch = min(expiry_candidates) if expiry_candidates else None
    expired = bool(expires_epoch and expires_epoch <= now)
    short_expiry = bool(expires_epoch and not expired
                        and expires_epoch - now <= 7 * 86400)
    return {
        "signed": signed,
        "params": sorted(set(params)),
        "expires_epoch": expires_epoch,
        "expires_at": iso_from_epoch(expires_epoch) if expires_epoch else None,
        "expired": expired,
        "short_expiry": short_expiry,
        "path_epoch": path_epoch,
    }


def stable_headers(headers, text=None):
    """Заголовки, на которые можно опереться: плейлист, не attachment,
    без Set-Cookie (сессия/токен в cookie)."""
    headers = headers or {}
    content_type = headers.get("content-type", "").lower()
    type_ok = (not content_type
               or any(allowed in content_type
                      for allowed in PLAYLIST_CONTENT_TYPES))
    disposition = headers.get("content-disposition", "").lower()
    attachment = "attachment" in disposition
    cookie = "set-cookie" in headers
    return type_ok and not attachment and not cookie


# ---------------------------------------------------------------------------
# Проверка одного кандидата
# ---------------------------------------------------------------------------

def _error_result(candidate, code, message, started, extra=None):
    result = {
        "source": candidate.get("source", ""),
        "name": candidate.get("name") or "",
        "group": candidate.get("group") or "",
        "logo": candidate.get("logo") or "",
        "input_url": candidate.get("url", ""),
        "ok": False,
        "tier": "red",
        "score": 0,
        "reasons": [code],
        "reason_text": REASON_TEXT.get(code, code),
        "notes": [],
        "detail": message,
        "segments": [],
        "variants": [],
        "codecs": {},
        "tokens": detect_tokens(candidate.get("url", "")),
        "redirects_total": 0,
        "https": str(candidate.get("url", "")).lower().startswith("https://"),
        "latency_ms": int((time.monotonic() - started) * 1000),
        "checked_at": now_iso(),
    }
    if extra:
        result.update(extra)
    return result


def _finalize(result, started, token_lists):
    """Единая точка выхода: уникальные коды, токены, задержка, tier."""
    result["reasons"] = list(dict.fromkeys(result.get("reasons") or []))
    result["notes"] = list(dict.fromkeys(result.get("notes") or []))
    result["tokens"] = _merge_tokens(token_lists)
    result["latency_ms"] = int((time.monotonic() - started) * 1000)
    if result["reasons"]:
        result["ok"] = False
        result["tier"] = "red"
        result["score"] = 0
        result["reason_text"] = REASON_TEXT.get(result["reasons"][0],
                                                result["reasons"][0])
    return result


def probe_candidate(candidate, opts, deadline=None):
    """Полный конвейер проверки одного URL -> evidence-dict."""
    started = time.monotonic()
    url = (candidate.get("url") or "").strip()
    _parsed, problem = validate_http_url(url, opts.allow_private)
    if problem:
        return _error_result(candidate, problem, REASON_TEXT[problem], started)

    client = HttpClient(
        proxy=opts.proxy, ua=opts.ua, timeout=opts.timeout,
        retries=opts.retries, deadline=deadline,
        allow_private=opts.allow_private)
    tokens = detect_tokens(url)
    if tokens.get("expired"):
        return _error_result(candidate, "token_expired",
                             "подпись URL уже истекла", started,
                             {"tokens": tokens,
                              "https": url.lower().startswith("https://")})

    result = {
        "source": candidate.get("source", ""),
        "name": candidate.get("name") or "",
        "group": candidate.get("group") or "",
        "logo": candidate.get("logo") or "",
        "notes_input": candidate.get("notes") or "",
        "input_url": url,
        "ok": False,
        "tier": "red",
        "score": 0,
        "reasons": [],
        "notes": [],
        "playlist": None,
        "variant_playlist": None,
        "variant": None,
        "variants": [],
        "media": None,
        "segments": [],
        "codecs": {},
        "resolution": None,
        "bandwidth": None,
        "tokens": tokens,
        "redirects_total": 0,
        "https": url.lower().startswith("https://"),
        "latency_ms": 0,
        "checked_at": now_iso(),
    }

    playlist_url = url
    token_lists = [tokens]
    seen_playlists = set()
    master_depth = 0
    media_info = None
    media_final_url = None
    first_playlist = True

    while True:
        key = normalize_url(playlist_url)
        if key in seen_playlists:
            result["reasons"].append("master_loop")
            break
        seen_playlists.add(key)

        response = client.fetch(playlist_url, MAX_PLAYLIST_BYTES)
        if not playlist_url.lower().startswith("https://"):
            result["https"] = False
        result["redirects_total"] += len(response.get("redirects") or [])
        final_url = response.get("final_url") or playlist_url
        if final_url.lower().startswith("http://"):
            result["https"] = False
        if response.get("error"):
            result["reasons"].append(
                response.get("error_code") or "network_error")
            result["detail"] = response.get("error")
            break
        status = response.get("status", 0)
        if status != 200:
            if status == 401:
                code = "http_401"
            elif status == 403:
                code = "http_403"
            elif status == 404:
                code = "http_404"
            elif status == 429:
                code = "http_429"
            elif 500 <= status <= 599:
                code = "http_5xx"
            else:
                code = "http_status"
            result["reasons"].append(code)
            result["detail"] = f"HTTP {status}"
            break
        headers = response.get("headers") or {}
        if response.get("truncated"):
            result["reasons"].append("too_large")
            break
        decoded = decode_body(response.get("body") or b"",
                              headers.get("content-encoding", ""))
        if decoded["gzip_failed"]:
            result["reasons"].append("gzip_failed")
            result["detail"] = decoded.get("error")
            break
        playlist_info = parse_playlist(decoded["text"])
        entry = {
            "requested_url": playlist_url,
            "final_url": final_url,
            "status": status,
            "latency_ms": response.get("latency_ms"),
            "bytes": len(response.get("body") or b""),
            "gzip": decoded["gzip"],
            "bom": decoded["bom"],
            "content_type": headers.get("content-type", ""),
            "cors": headers.get("access-control-allow-origin", ""),
            "server": headers.get("server", ""),
            "stable_headers": stable_headers(headers),
            "redirects": response.get("redirects") or [],
            "attempts": response.get("attempts", 1),
            "kind": playlist_info["kind"],
            "version": playlist_info["version"],
            "variants": len(playlist_info["variants"]),
            "segments": playlist_info["segment_count"],
            "target_duration": playlist_info["target_duration"],
            "problems": list(playlist_info["problems"]),
        }
        if first_playlist:
            result["playlist"] = entry
            first_playlist = False
        else:
            result["variant_playlist"] = entry

        if decoded["bom"]:
            result["reasons"].append("bom_manifest")
            break
        if decoded["gzip"]:
            # Поток может быть жив, но нативный загрузчик TV его не распакует.
            result["reasons"].append("gzip_manifest")
            break
        if not playlist_info["has_header"]:
            result["reasons"].append("not_hls")
            result["detail"] = (
                f"content-type {headers.get('content-type', '-')}, "
                f"начало {decoded['text'][:60]!r}")
            break
        if playlist_info["problems"] and playlist_info["kind"] != "media":
            result["reasons"].append("playlist_parse_fail")
            result["detail"] = ", ".join(playlist_info["problems"])
            break

        if playlist_info["kind"] == "master":
            if master_depth >= MAX_MASTER_DEPTH:
                result["reasons"].append("master_depth")
                break
            best = pick_best_variant(playlist_info, final_url)
            if not best:
                result["reasons"].append("master_no_variants")
                break
            result["variants"] = [
                {
                    "uri": variant.get("uri"),
                    "bandwidth": variant.get("bandwidth"),
                    "resolution": variant.get("resolution"),
                    "codecs": variant.get("codecs"),
                    "audio": variant.get("audio"),
                    "score": round(variant_score(variant), 1),
                }
                for variant in sorted(
                    playlist_info["variants"],
                    key=lambda item: -variant_score(item))[:12]
            ]
            best["url"] = urllib.parse.urljoin(final_url, best["uri"])
            result["variant"] = {
                "url": best["url"],
                "bandwidth": best.get("bandwidth"),
                "resolution": best.get("resolution"),
                "codecs": best.get("codecs"),
                "audio": best.get("audio"),
                "score": best.get("score"),
            }
            variant_tokens = detect_tokens(best["url"])
            token_lists.append(variant_tokens)
            if variant_tokens.get("expired"):
                result["reasons"].append("token_expired")
                break
            if not best["url"].lower().startswith("https://"):
                result["https"] = False
            if best.get("audio"):
                result["notes"].append("audio_group")
            playlist_url = best["url"]
            master_depth += 1
            continue

        if playlist_info["kind"] == "media":
            media_info = playlist_info
            media_final_url = final_url
            break

        result["reasons"].append("not_media_playlist")
        break

    if result["reasons"]:
        return _finalize(result, started, token_lists)
    if media_info is None:
        result["reasons"].append("internal_error")
        result["detail"] = "плейлист не дошёл до media"
        return _finalize(result, started, token_lists)

    endpoint = media_final_url or playlist_url
    media_problems = platform_problems(media_info)
    result["media"] = {
        "url": endpoint,
        "version": media_info["version"],
        "target_duration": media_info["target_duration"],
        "segments": media_info["segment_count"],
        "extinf": media_info["extinf_count"],
        "endlist": media_info["has_endlist"],
        "encrypted": media_info["has_key"],
        "byteranges": media_info["has_byterange"],
        "discontinuities": media_info["discontinuities"],
        "problems": media_problems,
    }
    if media_problems:
        result["reasons"].extend(media_problems)
    if media_info["has_key"]:
        result["notes"].append("encrypted")
    if media_info["target_duration"] <= 0:
        result["reasons"].append("no_target_duration")
    if media_info["extinf_count"] <= 0:
        result["reasons"].append("no_extinf")
    if media_info["segment_count"] <= 0:
        result["reasons"].append("no_segments")
    if result["reasons"]:
        return _finalize(result, started, token_lists)
    if master_depth:
        result["notes"].append("master_resolved")

    # ---- сегменты: первый обязателен, второй — дополнительная проверка ----
    segment_uris = [segment["uri"] for segment in media_info["segments"]]
    indexes = [0, 1] if len(segment_uris) > 1 else [0]
    segment_tokens = []
    segment_results = []
    codec_info = {}
    for position, segment_index in enumerate(indexes):
        try:
            segment_url = urllib.parse.urljoin(
                endpoint, segment_uris[segment_index])
        except ValueError:
            segment_results.append({"url": segment_uris[segment_index],
                                    "error": "invalid_url"})
            if position == 0:
                result["reasons"].append("segment_fetch_fail")
            else:
                result["notes"].append("segment2_fail")
            continue
        segment_tokens.append(detect_tokens(segment_url))
        if not segment_url.lower().startswith("https://"):
            result["https"] = False
        response = client.fetch(segment_url, MAX_SEGMENT_BYTES)
        result["redirects_total"] += len(response.get("redirects") or [])
        if (response.get("final_url") or "").lower().startswith("http://"):
            result["https"] = False
        segment = {
            "url": segment_url,
            "status": response.get("status"),
            "latency_ms": response.get("latency_ms"),
            "bytes": len(response.get("body") or b""),
            "truncated": bool(response.get("truncated")),
            "redirects": len(response.get("redirects") or []),
            "ts": False,
            "stride": None,
            "pat": False,
            "pmt": False,
            "codecs": None,
            "error": None,
        }
        if response.get("error"):
            segment["error"] = response.get("error_code") or "network_error"
            segment_results.append(segment)
            if position == 0:
                result["reasons"].append("segment_fetch_fail")
            else:
                result["notes"].append("segment2_fail")
            continue
        if response.get("status") not in (200, 206):
            segment["error"] = "segment_status"
            segment_results.append(segment)
            if position == 0:
                result["reasons"].append("segment_status")
            else:
                result["notes"].append("segment2_fail")
            continue
        segment_headers = response.get("headers") or {}
        if "gzip" in (segment_headers.get("content-encoding", "").lower()):
            segment["error"] = "segment_gzip"
            segment_results.append(segment)
            if position == 0:
                result["reasons"].append("segment_gzip")
            else:
                result["notes"].append("segment2_fail")
            continue
        body = response.get("body") or b""
        segment["bytes"] = len(body)
        if len(body) < 3 * 188:
            segment["error"] = "segment_too_small"
            segment_results.append(segment)
            if position == 0:
                result["reasons"].append("segment_too_small")
            else:
                result["notes"].append("segment2_fail")
            continue
        detection = ts_stride(body)
        if not detection:
            segment["error"] = "segment_not_ts"
            segment_results.append(segment)
            if position == 0:
                result["reasons"].append("segment_not_ts")
            else:
                result["notes"].append("segment2_fail")
            continue
        segment["ts"] = True
        segment["stride"] = detection[0]
        psi = parse_ts_psi(body)
        segment["pat"] = bool(psi.get("pat"))
        segment["pmt"] = bool(psi.get("pmt"))
        if psi.get("ok"):
            codecs = classify_streams(psi.get("streams"))
            segment["codecs"] = {
                "video": codecs["video"],
                "video_type": codecs["video_type"],
                "audio": codecs["audio"],
                "audio_type": codecs["audio_type"],
                "streams": codecs["streams"],
            }
            if (not codec_info
                    or (not codec_info.get("video") and codecs.get("video"))
                    or (not codec_info.get("audio") and codecs.get("audio"))):
                if position > 0 and not codec_info:
                    result["notes"].append("psi_in_segment_2")
                codec_info = codecs
        elif position == 0:
            result["notes"].append("no_psi_segment_1")
        segment_results.append(segment)

    result["segments"] = segment_results
    result["codecs"] = {
        "video": codec_info.get("video"),
        "video_type": codec_info.get("video_type"),
        "audio": codec_info.get("audio"),
        "audio_type": codec_info.get("audio_type"),
        "streams": codec_info.get("streams", []),
    }
    if not codec_info:
        result["reasons"].append("no_pat_pmt")
        return _finalize(result, started, token_lists + segment_tokens)
    if not codec_info.get("video"):
        result["reasons"].append("no_video")
    if not codec_info.get("audio"):
        result["reasons"].append("no_audio")
    if result["reasons"]:
        return _finalize(result, started, token_lists + segment_tokens)

    result["ok"] = True
    result["resolution"] = (result.get("variant") or {}).get("resolution")
    if not result["resolution"]:
        result["notes"].append("resolution_unknown")
    result["bandwidth"] = (result.get("variant") or {}).get("bandwidth")
    stride = result["segments"][0].get("stride") if result["segments"] else None
    stage_latencies = [
        (result.get("playlist") or {}).get("latency_ms") or 0,
        (result.get("variant_playlist") or {}).get("latency_ms") or 0,
    ] + [segment.get("latency_ms") or 0 for segment in result["segments"]]
    slow = any(value > 8000 for value in stage_latencies)
    stable = bool((result.get("playlist") or {}).get("stable_headers", True))
    if result.get("variant_playlist"):
        stable = stable and bool(
            result["variant_playlist"].get("stable_headers", True))
    probe_for_score = {
        "ok": True,
        "https": result["https"],
        "redirects_total": result["redirects_total"],
        "tokens": _merge_tokens(token_lists + segment_tokens),
        "codecs": result["codecs"],
        "stable_headers": stable,
        "encrypted": bool(result["media"].get("encrypted")),
        "ts_stride": stride,
        "slow": slow,
    }
    tier, score, flags = score_probe(probe_for_score)
    for flag in flags:
        if flag not in result["notes"]:
            result["notes"].append(flag)
    result["tier"] = tier
    result["score"] = score
    result["native_only"] = tier == "native_only"
    if result["native_only"] and "native_only" not in result["notes"]:
        result["notes"].append("native_only")
    return _finalize(result, started, token_lists + segment_tokens)


def _merge_tokens(token_dicts):
    merged = {
        "signed": False, "params": [], "expires_epoch": None,
        "expires_at": None, "expired": False, "short_expiry": False,
        "path_epoch": None,
    }
    epochs = []
    for item in token_dicts or []:
        if not item:
            continue
        if item.get("signed"):
            merged["signed"] = True
        for name in item.get("params") or []:
            if name not in merged["params"]:
                merged["params"].append(name)
        if item.get("expires_epoch"):
            epochs.append(item["expires_epoch"])
        if item.get("path_epoch"):
            merged["path_epoch"] = item["path_epoch"]
        merged["expired"] = merged["expired"] or bool(item.get("expired"))
        merged["short_expiry"] = merged["short_expiry"] or bool(
            item.get("short_expiry"))
    merged["params"].sort()
    if epochs:
        merged["expires_epoch"] = min(epochs)
        merged["expires_at"] = iso_from_epoch(min(epochs))
    return merged


def score_probe(probe):
    """-> (tier, score 1..100, flags). tier: green/native_only/amber/red."""
    if not probe.get("ok"):
        return "red", 0, []
    flags = []
    if not probe.get("https", True):
        flags.append("http")
    redirects = int(probe.get("redirects_total") or 0)
    if redirects:
        flags.append("redirects")
    tokens = probe.get("tokens") or {}
    if tokens.get("signed"):
        flags.append("token")
    if tokens.get("short_expiry"):
        flags.append("short_expiry")
    codecs = probe.get("codecs") or {}
    video = codecs.get("video")
    audio = codecs.get("audio")
    if video == "hevc":
        flags.append("hevc")
    elif video != "h264":
        flags.append("mpeg2video")
    if audio == "mp2":
        flags.append("mp2")
    elif audio not in ("aac",):
        flags.append("audio_other")
    if probe.get("encrypted"):
        flags.append("encrypted")
    if not probe.get("stable_headers", True):
        flags.append("unstable_headers")
    if probe.get("ts_stride") not in (None, 188):
        flags.append("nonstandard_ts")
    if probe.get("slow"):
        flags.append("slow")

    score = 100.0
    if "http" in flags:
        score -= 25
    score -= 8 * min(redirects, 4)
    if "token" in flags:
        score -= 12
    if "short_expiry" in flags:
        score -= 12
    if "hevc" in flags:
        score -= 20
    if "mpeg2video" in flags:
        score -= 20
    if "mp2" in flags:
        score -= 15
    if "audio_other" in flags:
        score -= 8
    if "encrypted" in flags:
        score -= 10
    if "unstable_headers" in flags:
        score -= 6
    if "nonstandard_ts" in flags:
        score -= 10
    if "slow" in flags:
        score -= 10
    score = max(1, min(100, int(round(score))))
    if not flags:
        return "green", score, flags
    if set(flags) <= NATIVE_ONLY_FLAGS:
        return "native_only", score, flags
    return "amber", score, flags


# ---------------------------------------------------------------------------
# Прогон по списку
# ---------------------------------------------------------------------------

def probe_all(candidates, opts, quiet=False):
    deadline = time.monotonic() + float(opts.deadline)
    total = len(candidates)
    results = []
    counter = {"done": 0}
    lock = threading.Lock()

    def run_one(candidate):
        try:
            return probe_candidate(candidate, opts, deadline=deadline)
        except Exception as err:  # noqa: BLE001 — падение одного не должно убить прогон
            started = time.monotonic()
            return _error_result(candidate, "internal_error",
                                 f"{type(err).__name__}: {err}", started)

    log(f"probe: {total} кандидатов, воркеров {opts.workers}, "
        f"таймаут {opts.timeout:g}с, ретраев {opts.retries}, "
        f"бюджет {opts.deadline:g}с", quiet)
    with concurrent.futures.ThreadPoolExecutor(
            max_workers=max(1, int(opts.workers))) as pool:
        futures = {}
        for candidate in candidates:
            futures[pool.submit(run_one, candidate)] = candidate
        for future in concurrent.futures.as_completed(futures):
            result = future.result()
            with lock:
                counter["done"] += 1
                current = counter["done"]
            results.append(result)
            tier = result.get("tier", "red")
            codecs = result.get("codecs") or {}
            codec_text = "+".join(
                text for text in (codecs.get("video"), codecs.get("audio"))
                if text) or "-"
            resolution = result.get("resolution")
            res_text = (f"{resolution[0]}x{resolution[1]}"
                        if resolution else "-")
            reason = ""
            if result.get("reasons"):
                reason = " " + ",".join(result["reasons"][:2])
            log(f"[{current:3d}/{total:3d}] {tier:5s} "
                f"{str(result.get('score', 0)):>3s} {codec_text:12s} "
                f"{res_text:10s} {str(result.get('latency_ms', 0)):>5s}мс  "
                f"{truncate(result.get('name') or result.get('input_url'), 42)}"
                f"{reason}", quiet)
    order = {"green": 0, "amber": 1, "red": 2}
    results.sort(key=lambda item: (
        order.get(item.get("tier"), 3),
        -int(item.get("score") or 0),
        int(item.get("latency_ms") or 0),
        item.get("name") or "",
    ))
    return results


# ---------------------------------------------------------------------------
# Discovery
# ---------------------------------------------------------------------------

def discover_candidates(opts, quiet=False):
    """Публичные индексы iptv-org; только по --discover."""
    indexes = opts.discover_index or DISCOVERY_INDEXES
    deadline = time.monotonic() + float(opts.discover_deadline)
    client = HttpClient(proxy=opts.proxy, ua=opts.ua, timeout=opts.timeout,
                        retries=opts.retries, deadline=deadline,
                        allow_private=False)
    per_index = []
    for url in indexes:
        response = client.fetch(url, MAX_PLAYLIST_BYTES)
        if response.get("error") or response.get("status") != 200:
            log(f"discover: {url} — "
                f"{response.get('error') or 'HTTP ' + str(response.get('status'))}",
                quiet)
            per_index.append([])
            continue
        decoded = decode_body(response.get("body") or b"",
                              (response.get("headers") or {}).get(
                                  "content-encoding", ""))
        if decoded["gzip_failed"]:
            log(f"discover: {url} — gzip не распаковался", quiet)
            per_index.append([])
            continue
        parsed = parse_m3u(decoded["text"],
                           fallback_name=os.path.basename(
                               urllib.parse.urlsplit(url).path) or "index")
        for item in parsed:
            item["source"] = "discover"
            item["source_file"] = url
        log(f"discover: {url} — {len(parsed)} кандидатов", quiet)
        per_index.append(parsed)

    # Круговая выборка: каждому индексу — слово по очереди, чтобы лимит не
    # забивался только первым (ru.m3u) списком.
    selected = []
    position = 0
    while len(selected) < max(1, int(opts.discover_limit)):
        added = False
        for items in per_index:
            if position < len(items):
                selected.append(items[position])
                added = True
                if len(selected) >= opts.discover_limit:
                    break
        if not added:
            break
        position += 1
    log(f"discover: выбрано {len(selected)} из {sum(len(x) for x in per_index)}",
        quiet)
    return selected


# ---------------------------------------------------------------------------
# Ростер
# ---------------------------------------------------------------------------

def slugify(name):
    text = (name or "").strip().lower()
    text = "".join(TRANSLIT.get(char, char) for char in text)
    text = re.sub(r"[^a-z0-9]+", "-", text).strip("-")
    if not text:
        text = "channel"
    return text[:48].strip("-") or "channel"


def quality_key(height):
    """Честный ключ качества: ближайшая распространённая высота кадра."""
    try:
        height = int(height)
    except (TypeError, ValueError):
        return "0"
    best = min(COMMON_QUALITY_HEIGHTS, key=lambda value: abs(value - height))
    return str(best)


def detect_quality_from_text(*values):
    for value in values:
        if not value:
            continue
        match = re.search(r"(?:^|[^0-9])(\d{2,4})p(?:[^0-9]|$)",
                          str(value), re.I)
        if match:
            return match.group(1)
        match = re.search(r"(?:^|[^0-9])(2160|1440|1080|720|576|480|360|240)"
                          r"(?:[^0-9]|$)", str(value), re.I)
        if match:
            return match.group(1)
    return "0"


def existing_channel_ids():
    """Читает id из js/channels.js, не исполняя и не меняя файл."""
    path = os.path.join(ROOT, "js", "channels.js")
    try:
        with open(path, encoding="utf-8", errors="replace") as handle:
            text = handle.read()
    except OSError:
        return set()
    return set(re.findall(r"\bid\s*:\s*['\"]([^'\"]+)['\"]", text))


def roster_record(result, used_ids=None):
    used_ids = used_ids if used_ids is not None else set()
    name = result.get("name") or os.path.basename(
        urllib.parse.urlsplit(result.get("input_url") or "").path) or "Канал"
    base_id = slugify(name)
    channel_id = base_id
    suffix = 2
    while channel_id in used_ids:
        channel_id = f"{base_id}-{suffix}"
        suffix += 1
    used_ids.add(channel_id)
    resolution = result.get("resolution")
    quality = (quality_key(resolution[1])
               if isinstance(resolution, list) and len(resolution) == 2
               else detect_quality_from_text(name, result.get("input_url")))
    media = result.get("media") or {}
    url = media.get("url") or result.get("input_url") or ""
    codecs = result.get("codecs") or {}
    codec_text = "+".join(
        text.upper() for text in (codecs.get("video"), codecs.get("audio"))
        if text) or "-"
    native_only = (bool(result.get("native_only"))
                   or result.get("tier") == "native_only")
    record = {
        "id": channel_id,
        "name": name,
        "group": result.get("group") or "Авто",
        "logo": result.get("logo") or "",
        "streams": {quality: url},
        "_meta": {
            "tier": result.get("tier"),
            "score": result.get("score"),
            "codecs": codec_text,
            "native_only": native_only,
            "resolution": (f"{resolution[0]}x{resolution[1]}"
                           if resolution else None),
            "latency_ms": result.get("latency_ms"),
            "notes": result.get("notes") or [],
            "source_url": result.get("input_url"),
        },
    }
    if native_only:
        record["engine"] = "native"
    return record


def escape_js(value):
    text = str(value or "")
    return (text.replace("\\", "\\\\").replace("'", "\\'")
            .replace("\n", "\\n").replace("\r", "\\r"))


def emit_roster(results, fmt="js", min_tier="green", limit=20):
    """Печатает JS/JSON-фрагмент. js/channels.js не трогается."""
    order = {"green": 0, "native_only": 1, "amber": 2}
    min_rank = order.get(min_tier, 0)
    picked = [item for item in results
              if item.get("ok") and order.get(item.get("tier"), 9) <= min_rank]
    if limit and limit > 0:
        picked = picked[:limit]
    used_ids = existing_channel_ids()
    records = [roster_record(item, used_ids) for item in picked]
    if fmt == "json":
        return json.dumps(records, ensure_ascii=False, indent=2)
    lines = []
    for record in records:
        meta = record["_meta"]
        note = (" · только нативный pipeline: MSE/hls.js не декодирует"
                if meta.get("native_only") else "")
        lines.append(
            f"  /* autofinder: {meta['tier']} {meta['score']} · "
            f"{meta['codecs']} · {meta['resolution'] or 'разрешение н/д'} · "
            f"{meta['latency_ms']} мс{note} */")
        streams = ", ".join(
            f"'{key}': '{escape_js(url)}'"
            for key, url in record["streams"].items())
        lines.append("  {")
        lines.append(f"    id: '{escape_js(record['id'])}',")
        lines.append(f"    name: '{escape_js(record['name'])}',")
        lines.append(f"    group: '{escape_js(record['group'])}',")
        lines.append(f"    logo: '{escape_js(record['logo'])}',")
        if record.get("engine"):
            lines.append(f"    engine: '{escape_js(record['engine'])}',")
        lines.append(f"    streams: {{ {streams} }}")
        lines.append("  },")
    if not lines:
        return "/* autofinder: нет кандидатов, прошедших фильтр " \
               f"{min_tier} */"
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Отчёт и JSON
# ---------------------------------------------------------------------------

def result_url(result):
    return ((result.get("media") or {}).get("url")
            or (result.get("variant") or {}).get("url")
            or result.get("input_url") or "")


def summarize(results):
    tiers = Counter(item.get("tier", "red") for item in results)
    reasons = Counter()
    flags = Counter()
    sources = Counter(item.get("source", "") for item in results)
    video = Counter((item.get("codecs") or {}).get("video") for item in results)
    audio = Counter((item.get("codecs") or {}).get("audio") for item in results)
    for item in results:
        for code in item.get("reasons") or []:
            reasons[code] += 1
        for flag in item.get("notes") or []:
            flags[flag] += 1
    return {
        "total": len(results),
        "tiers": {key: tiers.get(key, 0)
                  for key in ("green", "native_only", "amber", "red")},
        "sources": dict(sources),
        "reasons": dict(reasons.most_common()),
        "flags": dict(flags.most_common()),
        "video": dict(video.most_common()),
        "audio": dict(audio.most_common()),
    }


def build_report(results, meta):
    summary = summarize(results)
    lines = []
    lines.append("# Autofinder — проверка публичных HLS-потоков")
    lines.append("")
    lines.append(f"Дата прогона: {meta.get('generated_at', now_iso())}")
    lines.append("")
    lines.append(f"Источники: {meta.get('sources_text', '-')}")
    lines.append("")
    lines.append(f"Прокси: {meta.get('proxy') or 'без прокси'} · "
                 f"воркеров {meta.get('workers')} · таймаут "
                 f"{meta.get('timeout')} с · ретраев {meta.get('retries')} · "
                 f"бюджет {meta.get('deadline')} с")
    lines.append("")
    lines.append("## Как это работает")
    lines.append("")
    lines.append("1. Кандидаты собираются из `docs/research/*.md` "
                 "(`--from-docs`), JSON-сидов (`--seeds`), m3u-файлов и "
                 "каталогов (`--from-m3u`) и публичных индексов iptv-org "
                 "(`--discover`, только по явному флагу).")
    lines.append("2. Каждый URL проверяется конкурентно, с общим дедлайном. "
                 "Плейлист качается с телевизионным User-Agent, редиректы "
                 "считаются вручную, gzip распаковывается для разбора, но "
                 "сам gzip-манифест считается непригодным для webOS 3.0.")
    lines.append("3. Master-плейлист раскрывается: `#EXT-X-STREAM-INF` "
                 "(RESOLUTION/BANDWIDTH/CODECS/AUDIO) ранжируется в пользу "
                 "H.264 без отдельной AUDIO-группы, относительный URI "
                 "разрешается от итогового адреса.")
    lines.append("4. Скачиваются первые 1–2 сегмента. Требуется синхробайт "
                 "TS `0x47`; PAT/PMT разбираются, кодеки определяются по "
                 "stream_type: H.264 `0x1B`, AAC/ADTS `0x0F`, MP2 "
                 "`0x03`/`0x04`, HEVC `0x24`.")
    lines.append("5. Результат получает tier и score. `green` — H.264+AAC "
                 "в TS без токенов, редиректов и платформенных ограничений; "
                 "`native_only` — единственная особенность это HEVC-видео "
                 "и/или MP2-аудио: такой поток играет только нативной "
                 "медиа-трубкой webOS 3.0, MSE/hls.js его не декодирует; "
                 "`amber` — прочий рабочий поток с подписью, http, "
                 "редиректами или кодеком вместе с другим флагом; `red` — "
                 "мёртвый/неразобранный/несовместимый.")
    lines.append("")
    lines.append("Платформенные правила повторяют `tools/check_streams.js`: "
                 "HLS v3, без `#EXT-X-MEDIA`, `#EXT-X-MAP`/fMP4, "
                 "`#EXT-X-I-FRAME-STREAM-INF` и "
                 "`#EXT-X-INDEPENDENT-SEGMENTS`.")
    lines.append("")
    lines.append("## Итоги")
    lines.append("")
    lines.append("| показатель | значение |")
    lines.append("|---|---:|")
    lines.append(f"| кандидатов | {summary['total']} |")
    lines.append(f"| green | {summary['tiers']['green']} |")
    lines.append(f"| native_only | {summary['tiers']['native_only']} |")
    lines.append(f"| amber | {summary['tiers']['amber']} |")
    lines.append(f"| red | {summary['tiers']['red']} |")
    for source, count in sorted(summary["sources"].items()):
        lines.append(f"| источник `{source or '-'}` | {count} |")
    lines.append("")
    if summary["video"]:
        video_text = ", ".join(f"{key or 'н/д'}: {count}"
                               for key, count in summary["video"].items())
        lines.append(f"Видео: {video_text}.")
    if summary["audio"]:
        audio_text = ", ".join(f"{key or 'н/д'}: {count}"
                               for key, count in summary["audio"].items())
        lines.append(f"Аудио: {audio_text}.")
    lines.append("")

    winners = [item for item in results if item.get("tier") == "green"]
    if not winners:
        winners = [item for item in results
                   if item.get("tier") == "native_only"][:10]
    if not winners:
        winners = [item for item in results if item.get("tier") == "amber"][:10]
    lines.append("## Победители")
    lines.append("")
    if not winners:
        lines.append("Потоков, прошедших проверку, нет. Смотрите таблицу "
                     "отказов ниже.")
    else:
        lines.append("| # | tier | score | канал | кодеки | разрешение | "
                     "задержка | URL |")
        lines.append("|---:|---|---:|---|---|---|---:|---|")
        for index, item in enumerate(winners[:40], 1):
            codecs = item.get("codecs") or {}
            codec_text = "+".join(
                text.upper() for text in (codecs.get("video"),
                                          codecs.get("audio")) if text) or "-"
            resolution = item.get("resolution")
            res_text = (f"{resolution[0]}x{resolution[1]}"
                        if resolution else "-")
            safe_url = mask_url(result_url(item)).replace("|", "\\|")
            lines.append(
                f"| {index} | {item.get('tier')} | {item.get('score')} | "
                f"{str(item.get('name') or '-').replace('|', '\\|')} | "
                f"{codec_text} | {res_text} | {item.get('latency_ms')} мс | "
                f"`{safe_url}` |")
        if len(winners) > 40:
            lines.append("")
            lines.append(f"Показаны первые 40 из {len(winners)}.")
    lines.append("")
    native_only = [item for item in results
                   if item.get("tier") == "native_only"]
    lines.append("## Native-only (нативный pipeline)")
    lines.append("")
    if not native_only:
        lines.append("В этом прогоне потоков native_only нет.")
    else:
        lines.append("HEVC-видео и/или MP2-аудио декодирует только нативная "
                     "медиа-трубка webOS 3.0. MSE/hls.js такие потоки не "
                     "воспроизводит: HEVC нет в Chromium 38, MP2 нет в "
                     "codec map и в TS-remuxer hls.js. В ростере они идут "
                     "только при `--min-tier amber` и с `engine: 'native'`.")
        lines.append("")
        lines.append("| # | tier | score | канал | кодеки | разрешение | "
                     "задержка | URL |")
        lines.append("|---:|---|---:|---|---|---|---:|---|")
        for index, item in enumerate(native_only[:40], 1):
            codecs = item.get("codecs") or {}
            codec_text = "+".join(
                text.upper() for text in (codecs.get("video"),
                                          codecs.get("audio")) if text) or "-"
            resolution = item.get("resolution")
            res_text = (f"{resolution[0]}x{resolution[1]}"
                        if resolution else "-")
            safe_url = mask_url(result_url(item)).replace("|", "\\|")
            lines.append(
                f"| {index} | {item.get('tier')} | {item.get('score')} | "
                f"{str(item.get('name') or '-').replace('|', '\\|')} | "
                f"{codec_text} | {res_text} | {item.get('latency_ms')} мс | "
                f"`{safe_url}` |")
    lines.append("")
    lines.append("Полные URL с токенами — в `dist/autofinder/verified.json` "
                 "и в выводе `--emit-roster`; в отчёте значения токенов "
                 "замаскированы.")
    lines.append("")

    lines.append("## Отказы")
    lines.append("")
    if not summary["reasons"]:
        lines.append("Отказов нет.")
    else:
        lines.append("| код | сколько | смысл |")
        lines.append("|---|---:|---|")
        for code, count in sorted(summary["reasons"].items(),
                                  key=lambda pair: (-pair[1], pair[0])):
            lines.append(f"| `{code}` | {count} | "
                         f"{REASON_TEXT.get(code, code)} |")
        lines.append("")
        lines.append("Примеры (первые 12):")
        lines.append("")
        shown = 0
        for item in results:
            if not item.get("reasons"):
                continue
            if shown >= 12:
                break
            shown += 1
            lines.append(
                f"- `{item['reasons'][0]}` — "
                f"{str(item.get('name') or '-').replace('|', '\\|')}: "
                f"`{mask_url(item.get('input_url') or '')}`")
    lines.append("")

    flag_counts = summary["flags"]
    if flag_counts:
        lines.append("## Флаги amber/native-only/notes")
        lines.append("")
        lines.append("| флаг | сколько | смысл |")
        lines.append("|---|---:|---|")
        for flag, count in sorted(flag_counts.items(),
                                  key=lambda pair: (-pair[1], pair[0])):
            lines.append(f"| `{flag}` | {count} | "
                         f"{FLAG_TEXT.get(flag, flag)} |")
        lines.append("")

    lines.append("## Особый случай НТВ")
    lines.append("")
    lines.append("`cdn.ntv.ru`/`cdn2.ntv.ru` могут отдавать валидный HLS "
                 "хост-уровню и всё равно не играть нативным `<video>` "
                 "webOS 3.0: медиаэлемент зависает на собственном fetch "
                 "(readyState 0, networkState 2). Это известный дефект "
                 "платформы, а не признак мёртвого потока; НТВ возвращается "
                 "через MSE (`js/mseplayer.js`) или LAN-relay. Настоящий "
                 "инструмент такие адреса не «лечит» и не выдаёт за green.")
    lines.append("")
    lines.append("## Воспроизведение")
    lines.append("")
    lines.append("```bash")
    lines.append("# проверка без сети (фикстуры, саботаж)")
    lines.append("python -I tests/test_autofinder.py --self-test")
    lines.append("")
    lines.append("# полный прогон")
    lines.append("python -I tools/autofinder.py --from-docs docs/research \\")
    lines.append("    --seeds tools/autofinder/seeds.json --from-m3u m3u \\")
    lines.append("    --probe --report docs/research/autofinder-report.md")
    lines.append("")
    lines.append("# ростер из уже собранного verified.json")
    lines.append("python -I tools/autofinder.py "
                 "--verified dist/autofinder/verified.json --emit-roster")
    lines.append("```")
    lines.append("")
    lines.append(f"Итоговый JSON: `{meta.get('verified_path', VERIFIED_NAME)}` "
                 f"({summary['total']} записей).")
    lines.append("")
    return "\n".join(lines)


def write_json(path, payload):
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    temporary = path + ".tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        json.dump(payload, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
    os.replace(temporary, path)


def write_text(path, text):
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    temporary = path + ".tmp"
    with open(temporary, "w", encoding="utf-8") as handle:
        handle.write(text)
    os.replace(temporary, path)


def load_verified(path):
    try:
        with open(path, encoding="utf-8") as handle:
            data = json.load(handle)
    except (OSError, ValueError) as err:
        log(f"verified: не читается {path}: {err}")
        return []
    if isinstance(data, dict):
        results = data.get("results") or []
    elif isinstance(data, list):
        results = data
    else:
        return []
    return [item for item in results if isinstance(item, dict)]


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def resolve_proxy(args):
    if args.no_proxy:
        return None
    if args.proxy:
        return args.proxy
    for name in ("AUTOFINDER_PROXY", "HTTPS_PROXY", "https_proxy",
                 "HTTP_PROXY", "http_proxy"):
        value = os.environ.get(name)
        if value:
            return value
    return DEFAULT_PROXY


def build_parser():
    parser = argparse.ArgumentParser(
        description="Поиск и проверка публичных HLS-потоков для Potato IPTV.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Примеры:\n"
            "  python -I tools/autofinder.py --from-docs docs/research "
            "--seeds tools/autofinder/seeds.json --probe "
            "--report docs/research/autofinder-report.md\n"
            "  python -I tools/autofinder.py --discover --probe "
            "--emit-roster\n"
            "  python -I tools/autofinder.py "
            "--verified dist/autofinder/verified.json --emit-roster "
            "--min-tier amber\n"),
    )
    sources = parser.add_argument_group("источники")
    sources.add_argument("--from-docs", nargs="?", const="docs/research",
                         metavar="DIR",
                         help="извлечь http(s)-ссылки из markdown "
                              "(по умолчанию docs/research)")
    sources.add_argument("--include-all-docs", action="store_true",
                         help="не отфильтровывать не-стримовые ссылки в docs")
    sources.add_argument("--seeds", metavar="FILE",
                         help="JSON с кандидатами "
                              "([{name,url,group}] или {candidates:[...]})")
    sources.add_argument("--from-m3u", metavar="PATH",
                         help="m3u/m3u8/txt-файл или каталог")
    sources.add_argument("--discover", action="store_true",
                         help="взять кандидатов из публичных индексов "
                              "iptv-org (явный сетевой флаг)")
    sources.add_argument("--discover-index", action="append", metavar="URL",
                         help="свой индекс вместо дефолтных (можно повторять)")
    sources.add_argument("--discover-limit", type=int, default=60,
                         metavar="N", help="сколько кандидатов взять из "
                                           "индексов (по умолчанию 60)")
    sources.add_argument("--verified", metavar="FILE",
                         help="готовый verified.json (для --emit-roster/"
                              "--report без сети)")

    probe = parser.add_argument_group("проверка")
    probe.add_argument("--probe", action="store_true",
                       help="проверить кандидатов по сети")
    probe.add_argument("--proxy", metavar="URL",
                       help=f"HTTP CONNECT-прокси (по умолчанию "
                            f"{DEFAULT_PROXY})")
    probe.add_argument("--no-proxy", action="store_true",
                       help="не использовать прокси")
    probe.add_argument("--ua", default=DEFAULT_UA,
                       help="User-Agent (по умолчанию телевизионный)")
    probe.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT,
                       metavar="SEC", help="таймаут одного запроса, с")
    probe.add_argument("--retries", type=int, default=DEFAULT_RETRIES,
                       metavar="N", help="повторы при сети/429/5xx")
    probe.add_argument("--workers", type=int, default=DEFAULT_WORKERS,
                       metavar="N", help="параллельных проверок")
    probe.add_argument("--deadline", type=float, default=DEFAULT_DEADLINE,
                       metavar="SEC", help="бюджет стадии probe, с")
    probe.add_argument("--discover-deadline", type=float,
                       default=DISCOVERY_DEADLINE, metavar="SEC",
                       help="бюджет стадии discover, с")
    probe.add_argument("--allow-private", action="store_true",
                       help="разрешить приватные/LAN-адреса")

    output = parser.add_argument_group("вывод")
    output.add_argument("--out", default=os.path.join(ROOT, VERIFIED_NAME),
                        metavar="FILE",
                        help="куда писать verified.json "
                             f"(по умолчанию {VERIFIED_NAME})")
    output.add_argument("--report", metavar="FILE",
                        help="куда писать Markdown-отчёт")
    output.add_argument("--emit-roster", action="store_true",
                        help="напечатать JS/JSON-фрагмент для channels.js")
    output.add_argument("--roster-format", choices=("js", "json"),
                        default="js", help="формат --emit-roster")
    output.add_argument("--min-tier",
                        choices=("green", "native_only", "amber"),
                        default="green",
                        help="минимальный tier для ростера: "
                             "green ⊂ native_only ⊂ amber")
    output.add_argument("--roster-limit", type=int, default=20, metavar="N",
                        help="сколько записей в ростере (0 = все)")
    output.add_argument("--quiet", action="store_true",
                        help="без прогресса в stderr")
    output.add_argument("--strict", action="store_true",
                        help="код 1, если после probe нет green")
    return parser


def collect_candidates(args, quiet=False):
    candidates = []
    sources_text = []
    if args.from_docs:
        docs = extract_urls_from_docs(args.from_docs,
                                      include_all=args.include_all_docs,
                                      quiet=quiet)
        candidates.extend(docs)
        sources_text.append(f"docs={len(docs)}")
    if args.seeds:
        seeds = load_seeds(args.seeds, quiet=quiet)
        candidates.extend(seeds)
        sources_text.append(f"seeds={len(seeds)}")
    if args.from_m3u:
        lists = load_m3u_path(args.from_m3u, quiet=quiet)
        candidates.extend(lists)
        sources_text.append(f"m3u={len(lists)}")
    if args.discover:
        discovered = discover_candidates(args, quiet=quiet)
        candidates.extend(discovered)
        sources_text.append(f"discover={len(discovered)}")
    return dedupe_candidates(candidates), ", ".join(sources_text)


def main(argv):
    use_utf8_output()
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.deadline < 30 or args.deadline > 900:
        parser.error("--deadline: 30..900 секунд")
    if args.discover_deadline < 10 or args.discover_deadline > 600:
        parser.error("--discover-deadline: 10..600 секунд")
    if args.timeout < 1 or args.timeout > 120:
        parser.error("--timeout: 1..120 секунд")
    if args.workers < 1 or args.workers > 32:
        parser.error("--workers: 1..32")
    if args.retries < 0 or args.retries > 5:
        parser.error("--retries: 0..5")
    if args.discover_limit < 1 or args.discover_limit > 500:
        parser.error("--discover-limit: 1..500")
    if args.roster_limit < 0:
        parser.error("--roster-limit: >= 0")

    args.proxy = resolve_proxy(args)
    if args.proxy == DEFAULT_PROXY:
        # Дефолт этой машины; если ThroneCore не поднят, честно предупреждаем,
        # но не меняем поведение молча.
        host = urllib.parse.urlsplit(args.proxy).hostname or "127.0.0.1"
        port = urllib.parse.urlsplit(args.proxy).port or 4444
        try:
            probe_socket = socket.create_connection((host, port), timeout=1.0)
            probe_socket.close()
        except OSError:
            log(f"autofinder: прокси {args.proxy} не отвечает; "
                f"используйте --no-proxy или --proxy URL", args.quiet)

    results = []
    sources_text = ""
    if args.verified:
        results = load_verified(args.verified)
        sources_text = f"verified={len(results)}"
        log(f"verified: загружено {len(results)} записей", args.quiet)
    elif not (args.from_docs or args.seeds or args.from_m3u or args.discover):
        parser.error("нужен источник: --from-docs/--seeds/--from-m3u/"
                     "--discover (или --verified)")

    if args.probe:
        candidates, sources_text = collect_candidates(args, quiet=args.quiet)
        log(f"итого кандидатов после дедупликации: {len(candidates)} "
            f"({sources_text})", args.quiet)
        results = probe_all(candidates, args, quiet=args.quiet)
    elif not args.verified and (args.report or args.emit_roster):
        parser.error("--report/--emit-roster требуют --probe или --verified")

    if results:
        payload = {
            "generated_at": now_iso(),
            "tool": "tools/autofinder.py",
            "options": {
                "sources": sources_text,
                "proxy": args.proxy,
                "ua": args.ua,
                "timeout": args.timeout,
                "retries": args.retries,
                "workers": args.workers,
                "deadline": args.deadline,
                "min_tier": args.min_tier,
            },
            "summary": summarize(results),
            "results": results,
        }
        if args.probe:
            write_json(args.out, payload)
            log(f"verified.json: {args.out} ({len(results)} записей)",
                args.quiet)
        if args.report:
            report_meta = {
                "generated_at": payload["generated_at"],
                "sources_text": sources_text,
                "proxy": args.proxy,
                "workers": args.workers,
                "timeout": args.timeout,
                "retries": args.retries,
                "deadline": args.deadline,
                "verified_path": os.path.relpath(args.out, ROOT),
            }
            write_text(args.report, build_report(results, report_meta))
            log(f"report: {args.report}", args.quiet)

    if args.emit_roster:
        print(emit_roster(results, fmt=args.roster_format,
                          min_tier=args.min_tier,
                          limit=args.roster_limit))

    if args.strict:
        green = [item for item in results if item.get("tier") == "green"]
        return 0 if green else 1
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
