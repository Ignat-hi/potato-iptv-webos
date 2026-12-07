#!/usr/bin/env python3
"""Parse public IPTV dump playlists and probe HLS streams from the host.

Stdlib only (Python 3.13), safe under ``python -I``. The tool has three stages:

``collect``
    Read M3U playlists (local files or URLs), normalise and group channel
    entries, deduplicate URLs, and write a candidate JSON file.

``probe``
    Probe every candidate: fetch the manifest (require ``#EXTM3U``), resolve a
    master playlist, fetch the first media segment, require MPEG-TS sync
    ``0x47``, then parse PAT/PMT for codecs and the H.264 SPS for resolution.

``--self-test``
    Run parser and end-to-end probe checks against a local HTTP server with a
    synthetic TS segment. No external network is used.

Examples::

    python -I tools/channels/probe_dump.py --self-test
    python -I tools/channels/probe_dump.py collect \\
        --playlist S1=https://iptv-org.github.io/iptv/index.m3u \\
        --max-per-group 3 --max-total 600 --out candidates.json
    python -I tools/channels/probe_dump.py probe \\
        --input candidates.json --workers 8 --timeout 12 \\
        --deadline 900 --out dump-candidates.json

TV user agent matches the webOS 3.0 profile used by the launcher's other
research lanes; no Referer or Cookie is sent. Direct egress is the default;
``--proxy http://127.0.0.1:4444`` routes everything through the local proxy.
"""

import argparse
import concurrent.futures
import datetime
import gzip
import http.server
import json
import os
import re
import socket
import ssl
import sys
import threading
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

TV_UA = (
    "Mozilla/5.0 (Web0S; Linux/SmartTV) AppleWebKit/537.36 (KHTML, like Gecko) "
    "QtWebEngine/5.2.1 Chrome/38.0.2125.122 Safari/537.36 WebAppManager"
)
MAX_MANIFEST_BYTES = 4 * 1024 * 1024
MAX_SEGMENT_BYTES = 1024 * 1024
DEFAULT_TIMEOUT = 12.0
DEFAULT_WORKERS = 8
DEFAULT_DEADLINE = 900.0

CATEGORY_ORDER = [
    "general", "news", "entertainment", "movies", "series", "sports", "kids",
    "music", "documentary", "culture", "education", "religion", "business",
    "science", "weather", "travel", "auto", "cooking", "comedy", "animation",
    "family", "lifestyle", "shopping", "legislative", "relax", "outdoor",
]

_STREAM_TYPES = {
    0x01: "mpeg1video", 0x02: "mpeg2video", 0x03: "mp2", 0x04: "mp3",
    0x0F: "aac", 0x11: "aac_latm", 0x15: "metadata", 0x1B: "h264",
    0x24: "hevc", 0x81: "ac3", 0x86: "scte35", 0x87: "eac3",
}
_VIDEO_CODECS = {"mpeg1video", "mpeg2video", "h264", "hevc"}
_AUDIO_CODECS = {"mp2", "mp3", "aac", "aac_latm", "ac3", "eac3"}

_ATTR_RE = re.compile(r"""([A-Za-z0-9_.:-]+)\s*=\s*"([^"]*)" """.strip())
_ATTR_UNQUOTED_RE = re.compile(r"""([A-Za-z0-9_.:-]+)\s*=\s*([^,\s"]+)""")
_EXTINF_RE = re.compile(r"^#EXTINF:\s*(-?\d+(?:\.\d+)?)\s*(.*)$", re.S)
_QUALITY_WORDS = {
    "hd", "sd", "fhd", "uhd", "4k", "8k", "hevc", "h265", "h264", "avc",
    "1080", "1080p", "1080i", "720", "720p", "576", "576p", "480", "480p",
    "360", "360p", "240p", "50fps", "60fps", "25fps", "30fps",
}
_COUNTRY_TAG_RE = re.compile(r"[\[(]\s*([A-Za-z]{2,3})\s*[\])]\s*$")
_NON_WORD_RE = re.compile(r"[^\w\s+.-]+", re.UNICODE)
_MULTISPACE_RE = re.compile(r"\s+")
_CYR_UK_RE = re.compile(r"[іїєґ]", re.IGNORECASE)
_CYR_RE = re.compile(r"[а-яё]", re.IGNORECASE)


def now_iso():
    """UTC timestamp in a compact ISO-8601 form."""
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def elapsed_ms(start):
    """Milliseconds elapsed since a ``time.perf_counter()`` value."""
    return int(round((time.perf_counter() - start) * 1000))


# ---------------------------------------------------------------------------
# HTTP
# ---------------------------------------------------------------------------

def _build_opener(proxy=None):
    if proxy:
        proxy_handler = urllib.request.ProxyHandler({"http": proxy, "https": proxy})
    else:
        proxy_handler = urllib.request.ProxyHandler({})
    context = ssl.create_default_context()
    return urllib.request.build_opener(
        proxy_handler, urllib.request.HTTPSHandler(context=context)
    )


def _read_limited(response, max_bytes):
    if max_bytes is None:
        data = response.read()
        return data, False
    chunks = []
    remaining = max_bytes + 1
    while remaining > 0:
        chunk = response.read(min(65536, remaining))
        if not chunk:
            break
        chunks.append(chunk)
        remaining -= len(chunk)
    data = b"".join(chunks)
    truncated = len(data) > max_bytes
    if truncated:
        data = data[:max_bytes]
    return data, truncated


def _classify_network_error(exc):
    reason = getattr(exc, "reason", exc)
    text = str(reason).lower()
    if isinstance(reason, (socket.timeout, TimeoutError)) or "timed out" in text:
        return "timeout"
    if isinstance(reason, ssl.SSLError) or "certificate" in text or "ssl" in text:
        return "tls_error"
    if "name or service not known" in text or "getaddrinfo" in text or "nodename" in text:
        return "dns_error"
    if "connection refused" in text:
        return "connection_refused"
    if "reset" in text:
        return "connection_reset"
    return "network_error"


def http_get(url, timeout=DEFAULT_TIMEOUT, proxy=None, headers=None, max_bytes=None):
    """Fetch a URL and return a result dict; never raises for network errors."""
    start = time.perf_counter()
    request_headers = {
        "User-Agent": TV_UA,
        "Accept": "*/*",
        "Accept-Encoding": "identity",
        "Connection": "close",
    }
    if headers:
        request_headers.update(headers)
    request = urllib.request.Request(url, headers=request_headers)
    opener = _build_opener(proxy)
    result = {
        "requested_url": url,
        "final_url": url,
        "status": 0,
        "ok": False,
        "error": None,
        "body": b"",
        "bytes": 0,
        "truncated": False,
        "content_type": "",
        "elapsed_ms": 0,
        "gzip": False,
    }
    try:
        with opener.open(request, timeout=timeout) as response:
            status = getattr(response, "status", response.getcode())
            body, truncated = _read_limited(response, max_bytes)
            headers_map = {k.lower(): v for k, v in response.headers.items()}
            result.update({
                "status": status,
                "ok": 200 <= status < 300,
                "final_url": getattr(response, "url", url),
                "truncated": truncated,
                "content_type": headers_map.get("content-type", ""),
                "bytes": len(body),
            })
            if headers_map.get("content-encoding", "").lower() == "gzip" or body[:2] == b"\x1f\x8b":
                result["gzip"] = True
                try:
                    body = gzip.decompress(body)
                    result["bytes"] = len(body)
                except OSError:
                    pass
            result["body"] = body
    except urllib.error.HTTPError as exc:
        body, truncated = b"", False
        try:
            body, truncated = _read_limited(exc, max_bytes)
        except OSError:
            pass
        result.update({
            "status": exc.code,
            "error": "http_%d" % exc.code,
            "final_url": getattr(exc, "url", url),
            "body": body,
            "bytes": len(body),
            "truncated": truncated,
        })
    except urllib.error.URLError as exc:
        result["error"] = _classify_network_error(exc)
    except (socket.timeout, TimeoutError):
        result["error"] = "timeout"
    except ssl.SSLError:
        result["error"] = "tls_error"
    except OSError as exc:
        result["error"] = _classify_network_error(exc)
    result["elapsed_ms"] = elapsed_ms(start)
    return result


def fetch_text(url, timeout=DEFAULT_TIMEOUT, proxy=None, max_bytes=MAX_MANIFEST_BYTES):
    """Fetch a playlist as text and return ``(text, meta)``."""
    result = http_get(url, timeout=timeout, proxy=proxy, max_bytes=max_bytes)
    body = result.pop("body", b"")
    text = body.decode("utf-8-sig", errors="replace")
    return text, result


# ---------------------------------------------------------------------------
# M3U parsing
# ---------------------------------------------------------------------------

def _split_extinf(line):
    """Split ``#EXTINF:duration attrs,name`` without splitting commas in quotes."""
    match = _EXTINF_RE.match(line.strip())
    if not match:
        return None, "", {}
    duration_text, tail = match.group(1), match.group(2)
    quote = False
    split_at = -1
    for index, char in enumerate(tail):
        if char == '"':
            quote = not quote
        elif char == "," and not quote:
            split_at = index
            break
    if split_at < 0:
        attrs_text, name = tail, ""
    else:
        attrs_text, name = tail[:split_at], tail[split_at + 1:]
    attrs = {}
    for key, value in _ATTR_RE.findall(attrs_text):
        attrs[key.lower()] = value.strip()
    for key, value in _ATTR_UNQUOTED_RE.findall(attrs_text):
        attrs.setdefault(key.lower(), value.strip())
    try:
        duration = float(duration_text)
    except ValueError:
        duration = -1.0
    return duration, name.strip(), attrs


def parse_m3u(text, base_url=""):
    """Parse an M3U/M3U8 playlist into channel entries."""
    entries = []
    pending_name = None
    pending_attrs = {}
    pending_duration = -1.0
    extgrp = ""
    for raw_line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXTM3U"):
            continue
        if line.startswith("#EXTINF"):
            pending_duration, pending_name, pending_attrs = _split_extinf(line)
            continue
        if line.startswith("#EXTGRP:"):
            extgrp = line.split(":", 1)[1].strip()
            continue
        if line.startswith("#"):
            continue
        if pending_name is None:
            continue
        url = urllib.parse.urljoin(base_url, line) if base_url else line
        attrs = dict(pending_attrs)
        if extgrp and not attrs.get("group-title"):
            attrs["group-title"] = extgrp
        entries.append({
            "name": pending_name,
            "url": url,
            "attrs": attrs,
            "duration": pending_duration,
        })
        pending_name = None
        pending_attrs = {}
        pending_duration = -1.0
        extgrp = ""
    return entries


def parse_attrs(text):
    attrs = {}
    for key, value in _ATTR_RE.findall(text):
        attrs[key.lower()] = value.strip()
    for key, value in _ATTR_UNQUOTED_RE.findall(text):
        attrs.setdefault(key.lower(), value.strip())
    return attrs


def parse_master(text, base_url=""):
    """Parse a master playlist into variant dicts."""
    variants = []
    pending = None
    has_media_tag = False
    version = 1
    independent = False
    for raw_line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-VERSION:"):
            try:
                version = int(line.split(":", 1)[1].strip())
            except ValueError:
                pass
        elif line.startswith("#EXT-X-MEDIA:"):
            has_media_tag = True
        elif line.startswith("#EXT-X-INDEPENDENT-SEGMENTS"):
            independent = True
        elif line.startswith("#EXT-X-STREAM-INF:"):
            pending = parse_attrs(line.split(":", 1)[1])
        elif line.startswith("#EXT-X-I-FRAME-STREAM-INF:"):
            pending = None
        elif not line.startswith("#") and pending is not None:
            variant = dict(pending)
            variant["url"] = urllib.parse.urljoin(base_url, line) if base_url else line
            variants.append(variant)
            pending = None
    return variants, {"version": version, "media_tag": has_media_tag, "independent": independent}


def parse_media(text, base_url=""):
    """Parse a media playlist into segment and liveness metadata."""
    version = 1
    target_duration = 0
    media_sequence = None
    endlist = False
    encrypted = False
    media_tag = False
    independent = False
    map_uri = ""
    segments = []
    pending_duration = None
    pending_discontinuity = False
    for raw_line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw_line.strip()
        if not line:
            continue
        if line.startswith("#EXT-X-VERSION:"):
            try:
                version = int(line.split(":", 1)[1].strip())
            except ValueError:
                pass
        elif line.startswith("#EXT-X-TARGETDURATION:"):
            try:
                target_duration = int(float(line.split(":", 1)[1].strip()))
            except ValueError:
                pass
        elif line.startswith("#EXT-X-MEDIA-SEQUENCE:"):
            try:
                media_sequence = int(line.split(":", 1)[1].strip())
            except ValueError:
                pass
        elif line.startswith("#EXT-X-ENDLIST"):
            endlist = True
        elif line.startswith("#EXT-X-KEY:"):
            method = parse_attrs(line.split(":", 1)[1]).get("method", "").upper()
            if method and method != "NONE":
                encrypted = True
        elif line.startswith("#EXT-X-MAP:"):
            map_uri = parse_attrs(line.split(":", 1)[1]).get("uri", "")
        elif line.startswith("#EXT-X-MEDIA:"):
            media_tag = True
        elif line.startswith("#EXT-X-INDEPENDENT-SEGMENTS"):
            independent = True
        elif line.startswith("#EXTINF:"):
            match = _EXTINF_RE.match(line)
            pending_duration = float(match.group(1)) if match else 0.0
        elif line.startswith("#EXT-X-DISCONTINUITY"):
            pending_discontinuity = True
        elif not line.startswith("#") and pending_duration is not None:
            segments.append({
                "url": urllib.parse.urljoin(base_url, line) if base_url else line,
                "duration": pending_duration,
                "discontinuity": pending_discontinuity,
            })
            pending_duration = None
            pending_discontinuity = False
    return segments, {
        "version": version,
        "target_duration": target_duration,
        "media_sequence": media_sequence,
        "endlist": endlist,
        "encrypted": encrypted,
        "media_tag": media_tag,
        "independent": independent,
        "map_uri": map_uri,
    }


def looks_like_m3u(text):
    return text.lstrip("﻿ \t\r\n").startswith("#EXTM3U")


# ---------------------------------------------------------------------------
# MPEG-TS parsing
# ---------------------------------------------------------------------------

def _crc32_mpeg(data):
    crc = 0xFFFFFFFF
    for byte in data:
        crc ^= byte << 24
        for _ in range(8):
            if crc & 0x80000000:
                crc = ((crc << 1) ^ 0x04C11DB7) & 0xFFFFFFFF
            else:
                crc = (crc << 1) & 0xFFFFFFFF
    return crc


def _ts_payload(packet):
    """Return ``(pid, payload_unit_start, payload)`` for one 188-byte packet."""
    if len(packet) < 188 or packet[0] != 0x47:
        return None
    pid = ((packet[1] & 0x1F) << 8) | packet[2]
    pusi = bool(packet[1] & 0x40)
    adaptation = (packet[3] >> 4) & 0x03
    offset = 4
    if adaptation in (2, 3):
        if len(packet) <= 4:
            return None
        offset = 5 + packet[4]
    if adaptation in (0, 2):
        return pid, pusi, None
    if offset >= 188:
        return pid, pusi, None
    return pid, pusi, packet[offset:]


def _parse_pat(section):
    if len(section) < 12 or section[0] != 0x00:
        return None
    section_length = ((section[1] & 0x0F) << 8) | section[2]
    end = 3 + section_length
    if end > len(section):
        return None
    pmt_pid = None
    programs = []
    position = 8
    while position + 4 <= end - 4:
        program = (section[position] << 8) | section[position + 1]
        pid = ((section[position + 2] & 0x1F) << 8) | section[position + 3]
        programs.append({"program": program, "pid": pid})
        if program != 0 and pmt_pid is None:
            pmt_pid = pid
        position += 4
    return {"pmt_pid": pmt_pid, "programs": programs, "crc_ok": _crc32_mpeg(section[:end - 4]) ==
            int.from_bytes(section[end - 4:end], "big")}


def _parse_pmt(section):
    if len(section) < 16 or section[0] != 0x02:
        return None
    section_length = ((section[1] & 0x0F) << 8) | section[2]
    end = 3 + section_length
    if end > len(section):
        return None
    pcr_pid = ((section[8] & 0x1F) << 8) | section[9]
    program_info_length = ((section[10] & 0x0F) << 8) | section[11]
    position = 12 + program_info_length
    streams = []
    while position + 5 <= end - 4:
        stream_type = section[position]
        pid = ((section[position + 1] & 0x1F) << 8) | section[position + 2]
        info_length = ((section[position + 3] & 0x0F) << 8) | section[position + 4]
        streams.append({
            "pid": pid,
            "type": stream_type,
            "codec": _STREAM_TYPES.get(stream_type, "type_0x%02x" % stream_type),
        })
        position += 5 + info_length
    return {"pcr_pid": pcr_pid, "streams": streams,
            "crc_ok": _crc32_mpeg(section[:end - 4]) == int.from_bytes(section[end - 4:end], "big")}


class _BitReader:
    def __init__(self, data):
        self.data = data
        self.position = 0

    def bit(self):
        if self.position >= len(self.data) * 8:
            raise ValueError("end of SPS")
        byte = self.data[self.position >> 3]
        value = (byte >> (7 - (self.position & 7))) & 1
        self.position += 1
        return value

    def bits(self, count):
        value = 0
        for _ in range(count):
            value = (value << 1) | self.bit()
        return value

    def ue(self):
        zeros = 0
        while self.bit() == 0:
            zeros += 1
            if zeros > 32:
                raise ValueError("bad ue")
        if zeros == 0:
            return 0
        return (1 << zeros) - 1 + self.bits(zeros)

    def se(self):
        value = self.ue()
        return (value + 1) // 2 if value & 1 else -(value // 2)


def _unescape_rbsp(data):
    out = bytearray()
    zeros = 0
    for byte in data:
        if zeros >= 2 and byte == 0x03:
            zeros = 0
            continue
        out.append(byte)
        zeros = zeros + 1 if byte == 0x00 else 0
    return bytes(out)


_HIGH_PROFILES = {100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135}


def _skip_scaling_list(bits, size):
    last_scale = 8
    next_scale = 8
    for _ in range(size):
        if next_scale != 0:
            delta = bits.se()
            next_scale = (last_scale + delta + 256) % 256
        last_scale = next_scale if next_scale != 0 else last_scale


def parse_sps(rbsp):
    """Parse an H.264 SPS RBSP (NAL header already stripped)."""
    bits = _BitReader(rbsp)
    profile = bits.bits(8)
    bits.bits(8)
    level = bits.bits(8)
    bits.ue()
    chroma_format = 1
    separate_colour_plane = 0
    if profile in _HIGH_PROFILES:
        chroma_format = bits.ue()
        if chroma_format == 3:
            separate_colour_plane = bits.bit()
        bits.ue()
        bits.ue()
        bits.bit()
        if bits.bit():
            count = 8 if chroma_format != 3 else 12
            for index in range(count):
                if bits.bit():
                    _skip_scaling_list(bits, 16 if index < 6 else 64)
    bits.ue()
    pic_order_count_type = bits.ue()
    if pic_order_count_type == 0:
        bits.ue()
    elif pic_order_count_type == 1:
        bits.bit()
        bits.se()
        bits.se()
        for _ in range(bits.ue()):
            bits.se()
    bits.ue()
    bits.bit()
    width_mbs = bits.ue() + 1
    height_map_units = bits.ue() + 1
    frame_mbs_only = bits.bit()
    if not frame_mbs_only:
        bits.bit()
    bits.bit()
    crop_left = crop_right = crop_top = crop_bottom = 0
    if bits.bit():
        crop_left = bits.ue()
        crop_right = bits.ue()
        crop_top = bits.ue()
        crop_bottom = bits.ue()
    width = width_mbs * 16
    height = (2 - frame_mbs_only) * height_map_units * 16
    if separate_colour_plane:
        chroma_array_type = 0
    else:
        chroma_array_type = chroma_format
    if chroma_array_type == 0:
        crop_unit_x = 1
        crop_unit_y = 2 - frame_mbs_only
    else:
        sub_width = 2 if chroma_array_type in (1, 2) else 1
        sub_height = 2 if chroma_array_type == 1 else 1
        crop_unit_x = sub_width
        crop_unit_y = sub_height * (2 - frame_mbs_only)
    width -= (crop_left + crop_right) * crop_unit_x
    height -= (crop_top + crop_bottom) * crop_unit_y
    return {
        "profile": profile,
        "level": level,
        "width": width,
        "height": height,
        "chroma_format": chroma_format,
    }


def _find_sps(payload):
    position = 0
    while True:
        start = payload.find(b"\x00\x00\x01", position)
        if start < 0 or start + 4 > len(payload):
            return None
        header = payload[start + 3]
        if header & 0x1F == 7:
            end = payload.find(b"\x00\x00\x01", start + 4)
            nal = payload[start + 4:end if end > 0 else len(payload)]
            try:
                return parse_sps(_unescape_rbsp(nal))
            except (ValueError, IndexError):
                pass
        position = start + 3


def parse_ts(body: bytes) -> dict[str, Any]:
    """Parse a TS segment: sync, PAT/PMT codecs, H.264 SPS resolution."""
    info: dict[str, Any] = {
        "is_ts": False,
        "sync_ok": False,
        "packets": 0,
        "sync_errors": 0,
        "first_bytes": body[:8].hex() if body else "",
        "pmt_pid": None,
        "pcr_pid": None,
        "streams": [],
        "video_codec": "",
        "audio_codecs": [],
        "width": 0,
        "height": 0,
        "sps_profile": None,
        "sps_level": None,
    }
    if len(body) < 188:
        return info
    packet_count = len(body) // 188
    if packet_count > 100000:
        packet_count = 100000
    sync_ok = 0
    for index in range(packet_count):
        if body[index * 188] == 0x47:
            sync_ok += 1
    info["packets"] = packet_count
    info["sync_errors"] = packet_count - sync_ok
    info["sync_ok"] = packet_count > 0 and sync_ok >= max(2, int(packet_count * 0.9))
    info["is_ts"] = info["sync_ok"]
    if not info["sync_ok"]:
        return info
    pmt_pid = None
    pmt = None
    payloads = {}
    pat_checked = False
    for index in range(packet_count):
        packet = body[index * 188:(index + 1) * 188]
        parsed = _ts_payload(packet)
        if not parsed:
            continue
        pid, pusi, payload = parsed
        if payload is None:
            continue
        if pid == 0 and pusi and not pat_checked:
            pat = _parse_pat(payload[1 + payload[0]:])
            pat_checked = True
            if pat and pat["pmt_pid"] is not None:
                pmt_pid = pat["pmt_pid"]
                info["pmt_pid"] = pmt_pid
        elif pid == pmt_pid and pusi and pmt is None:
            pmt = _parse_pmt(payload[1 + payload[0]:])
            if pmt:
                info["pcr_pid"] = pmt["pcr_pid"]
                info["streams"] = pmt["streams"]
        elif pmt is not None:
            payloads.setdefault(pid, bytearray()).extend(payload)
    if pmt is None:
        return info
    codecs = [stream["codec"] for stream in pmt["streams"]]
    videos = [codec for codec in codecs if codec in _VIDEO_CODECS]
    audios = [codec for codec in codecs if codec in _AUDIO_CODECS]
    info["video_codec"] = videos[0] if videos else ""
    info["audio_codecs"] = audios
    video_pid = next((stream["pid"] for stream in pmt["streams"]
                      if stream["codec"] in _VIDEO_CODECS), None)
    if video_pid is not None and video_pid in payloads and info["video_codec"] == "h264":
        payload = bytes(payloads[video_pid])
        sps = _find_sps(payload)
        if sps and 128 <= sps["width"] <= 8192 and 96 <= sps["height"] <= 8192:
            info["width"] = sps["width"]
            info["height"] = sps["height"]
            info["sps_profile"] = sps["profile"]
            info["sps_level"] = sps["level"]
    return info


# ---------------------------------------------------------------------------
# Channel metadata
# ---------------------------------------------------------------------------

_CATEGORY_RULES = [
    ("kids", ("kids", "children", "child", "cartoon", "детск", "детс", "мульт", "карусел",
              "baby", "jimjam", "nickelodeon", "disney junior", "boomerang")),
    ("movies", ("movies", "movie", "cinema", "кино", "кинозал", "фильм", "фильмов",
                "премьера", "cinemax", "star cinema", "kino", "hbo", "showtime")),
    ("series", ("series", "serial", "сериал", "dorama", "драм", "série")),
    ("sports", ("sport", "спорт", "match", "матч", "football", "soccer", "nba", "nhl",
                "ufc", "boxing", "eurosport", "setanta", "dazn", "fight")),
    ("documentary", ("documentary", "документ", "discovery", "national geographic",
                     "nat geo", "animal planet", "nature", "наука", "history", "viasat")),
    ("news", ("news", "новост", "24", "cnn", "bbc", "al jazeera", "euronews", "rt ",
              "россия 24", "current time", "nbc", "abc news", "sky news")),
    ("music", ("music", "музык", "муз", "mtv", "vh1", "viva", "концерт", "клип",
               "europa plus", "radio", "радио")),
    ("culture", ("culture", "культура", "theatre", "театр", "opera", "опера")),
    ("education", ("education", "образова", "science", "наука", "lecture", "study")),
    ("religion", ("religion", "религ", "church", "церков", "islam", "ислам", "православ",
                  "god", "бог", "catholic", "jewish")),
    ("business", ("business", "бизнес", "finance", "финанс", "bloomberg", "cnbc",
                  "экономик", "market")),
    ("weather", ("weather", "погод")),
    ("travel", ("travel", "путешеств", "tourist", "туризм")),
    ("auto", ("auto", "авто", "motor", "drive", "гонк")),
    ("cooking", ("cooking", "кухн", "food", "еда", "recipes", "рецепт")),
    ("comedy", ("comedy", "комед", "юмор", "humor", "humour")),
    ("animation", ("animation", "анимац", "аниме", "anime")),
    ("family", ("family", "семейн", "семья")),
    ("lifestyle", ("lifestyle", "мода", "fashion", "здоров", "health", "style")),
    ("shopping", ("shop", "магазин", "телемагазин", "teleshop", "qvc")),
    ("legislative", ("legislative", "парламент", "рада", "дума", "congress")),
    ("relax", ("relax", "релакс", "ambient", "lounge", "meditation")),
    ("outdoor", ("outdoor", "рыбал", "охота", "hunting", "fishing")),
]


def classify_category(name, group_title=""):
    text = ("%s %s" % (group_title or "", name or "")).lower()
    for category, keywords in _CATEGORY_RULES:
        for keyword in keywords:
            if keyword in text:
                return category
    return "general"


_LANG_NAMES = {
    "russian": "ru", "ukrainian": "uk", "english": "en", "german": "de",
    "french": "fr", "spanish": "es", "italian": "it", "portuguese": "pt",
    "turkish": "tr", "arabic": "ar", "hindi": "hi", "chinese": "zh",
    "japanese": "ja", "korean": "ko", "polish": "pl", "kazakh": "kk",
    "azerbaijani": "az", "armenian": "hy", "georgian": "ka", "serbian": "sr",
}


def infer_language(name, attrs):
    raw = (attrs.get("tvg-language") or attrs.get("language") or "").strip()
    if raw:
        first = raw.split(";")[0].split(",")[0].strip()
        if len(first) <= 3:
            return first.lower()
        return _LANG_NAMES.get(first.lower(), first.lower()[:2])
    if _CYR_UK_RE.search(name or ""):
        return "uk"
    if _CYR_RE.search(name or ""):
        return "ru"
    return ""


def infer_country(attrs):
    raw = (attrs.get("tvg-country") or attrs.get("country") or "").strip()
    if raw:
        return raw.split(";")[0].split(",")[0].strip().upper()[:3]
    tvg_id = (attrs.get("tvg-id") or "").strip().lower()
    # ISO 3166-1 alpha-2 only: a 3-letter suffix is a file extension (e.g. epg.xml),
    # not a country code.
    match = re.search(r"\.([a-z]{2})(?:@|$)", tvg_id)
    if match:
        return match.group(1).upper()
    group_title = (attrs.get("group-title") or "").strip()
    match = re.match(r"\(([A-Za-z]{2,3})\)", group_title)
    if match:
        return match.group(1).upper()
    return ""


def normalise_name(name):
    text = unicodedata.normalize("NFKC", name or "").lower().replace("ё", "е")
    text = _NON_WORD_RE.sub(" ", text)
    text = _MULTISPACE_RE.sub(" ", text).strip(" .-|+")
    while True:
        match = _COUNTRY_TAG_RE.search(text)
        if not match:
            break
        text = text[:match.start()].strip(" .-|+")
    words = text.split(" ")
    while words and words[-1] in _QUALITY_WORDS:
        words.pop()
    while words and words[0] in {"ru", "ua", "by", "kz", "tv", "iptv", "online"}:
        words.pop(0)
    return " ".join(words).strip(" .-|+")


def channel_key(name, tvg_id=""):
    key = normalise_name(name)
    if not key:
        key = normalise_name(tvg_id)
    if not key:
        key = (name or "").strip().lower()
    return key or "unknown"


def _host(url):
    try:
        return urllib.parse.urlparse(url).netloc.lower()
    except ValueError:
        return ""


def is_hls_url(url):
    """Heuristic HLS URL filter for dump entries."""
    try:
        parsed = urllib.parse.urlparse(url)
    except ValueError:
        return False
    if parsed.scheme not in ("http", "https"):
        return False
    host = parsed.netloc.lower()
    if any(bad in host for bad in ("youtube.com", "youtu.be", "twitch.tv", "dailymotion")):
        return False
    path = parsed.path.lower()
    if path.endswith((".ts", ".mp4", ".mpd", ".mp3", ".aac", ".jpg", ".png", ".html")):
        return False
    if path.endswith((".m3u8", ".m3u")):
        return True
    if re.search(r"(m3u8|playlist|manifest|master|index|mono|chunklist)", path):
        return True
    return False


def candidate_from_entry(entry, source, source_url=""):
    attrs = entry.get("attrs") or {}
    name = (entry.get("name") or "").strip()
    group_title = (attrs.get("group-title") or "").strip()
    category = classify_category(name, group_title)
    return {
        "name": name,
        "group": channel_key(name, attrs.get("tvg-id", "")),
        "category": category,
        "country": infer_country(attrs),
        "language": infer_language(name, attrs),
        "tvg_id": (attrs.get("tvg-id") or "").strip(),
        "logo": (attrs.get("tvg-logo") or "").strip(),
        "group_title": group_title,
        "url": entry.get("url", ""),
        "source": source,
        "source_url": source_url,
    }


# ---------------------------------------------------------------------------
# Probe
# ---------------------------------------------------------------------------

def _variant_sort_key(variant):
    codecs = (variant.get("codecs") or "").lower()
    resolution = (variant.get("resolution") or "").lower()
    has_video = bool(resolution) or any(codec in codecs for codec in
                                       ("avc1", "h264", "hvc1", "hev1", "mp4v"))
    h264 = "avc1" in codecs or "h264" in codecs
    try:
        bandwidth = int(variant.get("bandwidth") or 0)
    except ValueError:
        bandwidth = 0
    return (1 if h264 else 0, 1 if has_video else 0, bandwidth)


def _resolution_from_text(text):
    if not text or "x" not in text.lower():
        return 0, 0
    parts = re.split(r"[xX]", text.strip())
    try:
        return int(parts[0]), int(parts[1])
    except (ValueError, IndexError):
        return 0, 0


def compat_for(result):
    """Derive webOS playback hints from measured probe fields."""
    codecs = result.get("codecs") or {}
    audio = codecs.get("audio") or []
    video = codecs.get("video") or ""
    flags = result.get("flags") or []
    hls_version = result.get("hls_version") or 99
    ok = bool(result.get("ok"))
    blocked = ("encrypted" in flags or "segment_encrypted" in flags
               or "fmp4_map" in flags or "media_tag" in flags)
    native = bool(ok and hls_version <= 3 and video == "h264"
                  and "aac" in audio and not blocked)
    mse = bool(ok and video == "h264" and "aac" in audio)
    return {"native_hls": native, "hlsjs_mse": mse}


def probe_stream(candidate, timeout=DEFAULT_TIMEOUT, segment_timeout=DEFAULT_TIMEOUT, proxy=None):
    """Probe one candidate and return a result dict."""
    start = time.perf_counter()
    url = candidate["url"]
    result = {
        "url": url,
        "ok": False,
        "status": "failed",
        "error": None,
        "stage": "manifest",
        "kind": "",
        "http_status": 0,
        "final_url": url,
        "codecs": {"video": "", "audio": []},
        "resolution": {"width": 0, "height": 0, "source": ""},
        "bandwidth_kbps": None,
        "measured_kbps": None,
        "hls_version": None,
        "target_duration": None,
        "segments": None,
        "media_sequence": None,
        "endlist": None,
        "encrypted": None,
        "flags": [],
        "notes": [],
        "compat": {"native_hls": False, "hlsjs_mse": False},
        "variants": [],
        "ts": {},
        "segment": {},
        "timings_ms": {},
        "checked_at": now_iso(),
    }
    manifest = http_get(url, timeout=timeout, proxy=proxy, max_bytes=MAX_MANIFEST_BYTES)
    result["timings_ms"]["manifest"] = manifest["elapsed_ms"]
    result["http_status"] = manifest["status"]
    result["final_url"] = manifest["final_url"]
    if manifest.get("gzip"):
        result["flags"].append("gzip")
    if manifest["error"]:
        result["error"] = manifest["error"]
        result["timings_ms"]["total"] = elapsed_ms(start)
        return result
    text = manifest["body"].decode("utf-8-sig", errors="replace")
    if not looks_like_m3u(text):
        result["error"] = "not_m3u"
        result["notes"].append("body does not start with #EXTM3U")
        result["timings_ms"]["total"] = elapsed_ms(start)
        return result
    base_url = manifest["final_url"]
    variants, master_meta = parse_master(text, base_url)
    result["kind"] = "master" if variants else "media"
    playlist_text = text
    playlist_base = base_url
    if variants:
        result["hls_version"] = master_meta["version"]
        result["variants"] = [
            {
                "url": variant.get("url", ""),
                "bandwidth_kbps": int(variant["bandwidth"]) // 1000
                if str(variant.get("bandwidth", "")).isdigit() else None,
                "resolution": variant.get("resolution", ""),
                "codecs": variant.get("codecs", ""),
                "frame_rate": variant.get("frame-rate", ""),
            }
            for variant in variants[:12]
        ]
        if master_meta["media_tag"]:
            result["flags"].append("master_media_tag")
        chosen = max(variants, key=_variant_sort_key)
        result["stage"] = "variant"
        variant_fetch = http_get(chosen["url"], timeout=timeout, proxy=proxy,
                                 max_bytes=MAX_MANIFEST_BYTES)
        result["timings_ms"]["variant"] = variant_fetch["elapsed_ms"]
        if variant_fetch["error"]:
            result["error"] = "variant_" + variant_fetch["error"]
            result["timings_ms"]["total"] = elapsed_ms(start)
            return result
        playlist_text = variant_fetch["body"].decode("utf-8-sig", errors="replace")
        playlist_base = variant_fetch["final_url"]
        if not looks_like_m3u(playlist_text):
            result["error"] = "variant_not_m3u"
            result["timings_ms"]["total"] = elapsed_ms(start)
            return result
        result["flags"].append("master_resolved")
        master_resolution = _resolution_from_text(chosen.get("resolution", ""))
        if master_resolution[0]:
            result["resolution"] = {
                "width": master_resolution[0],
                "height": master_resolution[1],
                "source": "master",
            }
        try:
            result["bandwidth_kbps"] = int(chosen.get("bandwidth") or 0) // 1000 or None
        except ValueError:
            pass
        codecs = (chosen.get("codecs") or "").lower()
        if "avc1" in codecs or "h264" in codecs:
            result["codecs"]["video"] = "h264"
        elif "hvc1" in codecs or "hev1" in codecs:
            result["codecs"]["video"] = "hevc"
        for code in ("aac", "mp4a", "mp2", "ac-3", "ec-3"):
            if code in codecs:
                result["codecs"]["audio"].append("aac" if code in ("aac", "mp4a") else code)
    segments, media_meta = parse_media(playlist_text, playlist_base)
    if variants:
        result["hls_version"] = media_meta["version"]
    else:
        result["hls_version"] = media_meta["version"]
    result["target_duration"] = media_meta["target_duration"]
    result["segments"] = len(segments)
    result["media_sequence"] = media_meta["media_sequence"]
    result["endlist"] = media_meta["endlist"]
    result["encrypted"] = media_meta["encrypted"]
    if media_meta["media_tag"]:
        result["flags"].append("media_tag")
    if media_meta["independent"]:
        result["flags"].append("independent_segments")
    if media_meta["map_uri"]:
        result["flags"].append("fmp4_map")
    if media_meta["encrypted"]:
        result["flags"].append("encrypted")
    if result["hls_version"] and result["hls_version"] > 3:
        result["flags"].append("hls_version_gt_3")
    if not segments:
        result["error"] = "no_segments"
        result["timings_ms"]["total"] = elapsed_ms(start)
        return result
    result["stage"] = "segment"
    segment = None
    segment_fetch = None
    segment_body = b""
    ts_info: dict[str, Any] | None = None
    attempts = []
    for attempt in segments[:3]:
        fetch = http_get(
            attempt["url"], timeout=segment_timeout, proxy=proxy, max_bytes=MAX_SEGMENT_BYTES,
            headers={"Range": "bytes=0-%d" % (MAX_SEGMENT_BYTES - 1)},
        )
        parsed: dict[str, Any] = parse_ts(fetch["body"]) if fetch["body"] else {"sync_ok": False}
        attempts.append({
            "url": attempt["url"],
            "status": fetch["status"],
            "bytes": fetch["bytes"],
            "sync": parsed["sync_ok"],
            "error": fetch["error"],
        })
        segment = attempt
        segment_fetch = fetch
        segment_body = fetch["body"]
        ts_info = parsed
        if fetch["body"] and parsed["sync_ok"]:
            break
    # ``segments`` is non-empty here, so the loop always assigns these three.
    assert segment is not None and segment_fetch is not None and ts_info is not None
    result["timings_ms"]["segment"] = segment_fetch["elapsed_ms"]
    result["segment"] = {
        "url": segment["url"],
        "status": segment_fetch["status"],
        "bytes": segment_fetch["bytes"],
        "truncated": segment_fetch["truncated"],
        "duration": segment["duration"],
        "attempts": attempts,
    }
    if segment_fetch["error"]:
        result["error"] = "segment_" + segment_fetch["error"]
        result["timings_ms"]["total"] = elapsed_ms(start)
        return result
    if not segment_body:
        result["error"] = "segment_empty"
        result["timings_ms"]["total"] = elapsed_ms(start)
        return result
    if segment["duration"] and segment["duration"] > 0 and not segment_fetch["truncated"]:
        total_bytes = segment_fetch["bytes"]
        result["measured_kbps"] = int(round(total_bytes * 8 / segment["duration"] / 1000))
    result["ts"] = ts_info
    result["segment"]["sync"] = ts_info["sync_ok"]
    result["segment"]["first_bytes"] = ts_info["first_bytes"]
    if not ts_info["sync_ok"]:
        result["error"] = "segment_not_ts"
        result["notes"].append("first segment does not have 0x47 MPEG-TS sync")
        result["timings_ms"]["total"] = elapsed_ms(start)
        return result
    result["stage"] = "ok"
    result["ok"] = True
    result["status"] = "ok"
    if ts_info["video_codec"]:
        result["codecs"]["video"] = ts_info["video_codec"]
    if ts_info["audio_codecs"]:
        audio = []
        for codec in ts_info["audio_codecs"]:
            if codec not in audio:
                audio.append(codec)
        result["codecs"]["audio"] = audio
    if ts_info["width"] and ts_info["height"]:
        result["resolution"] = {
            "width": ts_info["width"],
            "height": ts_info["height"],
            "source": "sps",
        }
    elif result["resolution"]["source"] == "master":
        result["resolution"]["source"] = "master"
    if not result["codecs"]["video"]:
        result["flags"].append("video_codec_unknown")
    if not result["codecs"]["audio"]:
        result["flags"].append("audio_codec_unknown")
    if result["codecs"]["video"] == "hevc":
        result["flags"].append("hevc")
    if any(codec in ("mp2", "mp3") for codec in result["codecs"]["audio"]):
        result["flags"].append("mp2_audio")
    if result["encrypted"]:
        result["flags"].append("segment_encrypted")
    result["compat"] = compat_for(result)
    result["timings_ms"]["total"] = elapsed_ms(start)
    return result


# ---------------------------------------------------------------------------
# Collect / select
# ---------------------------------------------------------------------------

def _load_playlist(spec, timeout, proxy, max_bytes):
    """Load one ``LABEL=path_or_url`` spec and return ``(label, source_url, text)``."""
    label, _, location = spec.partition("=")
    if not location:
        label, location = "S?", spec
    if location.startswith(("http://", "https://")):
        text, meta = fetch_text(location, timeout=timeout, proxy=proxy, max_bytes=max_bytes)
        if meta["error"]:
            raise RuntimeError("cannot fetch %s: %s" % (location, meta["error"]))
        return label.strip(), location, text
    with open(location, "rb") as handle:
        return label.strip(), os.path.abspath(location), handle.read().decode("utf-8-sig", errors="replace")


def _dedupe_entries(entries):
    seen = set()
    unique = []
    for entry in entries:
        url = entry["url"]
        if url in seen:
            continue
        seen.add(url)
        unique.append(entry)
    return unique


def _select_entries(entries, max_per_group, max_total, per_category, per_country,
                    priority_re, categories, exclude_re, priority_max=0):
    groups = {}
    for entry in entries:
        groups.setdefault(entry["group"], []).append(entry)
    per_group = max_per_group if max_per_group > 0 else 1000
    source_rank = {}
    for entry in entries:
        source_rank.setdefault(entry["source"], len(source_rank))
    for key, items in groups.items():
        items.sort(key=lambda item: (
            0 if priority_re and priority_re.search(item["name"] + " " + item["group_title"]) else 1,
            source_rank.get(item["source"], 99),
            _host(item["url"]),
            item["url"],
        ))
        groups[key] = items[:per_group]
    priority_groups = []
    other_groups = []
    for key, items in groups.items():
        is_priority = any(priority_re.search(item["name"] + " " + item["group_title"])
                          for item in items) if priority_re else False
        (priority_groups if is_priority else other_groups).append((key, items))

    def group_sort_key(pair):
        items = pair[1]
        return (_category_index(items[0]["category"]), items[0]["name"].lower(), pair[0])

    priority_groups.sort(key=group_sort_key)
    buckets = {}
    for key, items in other_groups:
        country = next((item["country"] for item in items if item["country"]), "zz")
        buckets.setdefault(country, []).append((key, items))
    for country in buckets:
        buckets[country].sort(key=group_sort_key)
    interleaved = []
    bucket_lists = [buckets[country] for country in sorted(buckets)]
    position = 0
    while True:
        added = False
        for bucket in bucket_lists:
            if position < len(bucket):
                interleaved.append(bucket[position])
                added = True
        if not added:
            break
        position += 1
    ordered = priority_groups + interleaved
    selected = []
    category_counts = {}
    country_counts = {}
    priority_selected = 0
    round_index = 0
    max_rounds = per_group
    while len(selected) < max_total and round_index < max_rounds:
        progressed = False
        for key, items in ordered:
            if round_index >= len(items):
                continue
            entry = items[round_index]
            is_priority = bool(priority_re and priority_re.search(
                entry["name"] + " " + entry["group_title"]))
            if is_priority and priority_max and priority_selected >= priority_max:
                continue
            if categories and entry["category"] not in categories:
                continue
            if exclude_re and exclude_re.search(entry["name"] + " " + entry["group_title"]):
                continue
            if per_category and category_counts.get(entry["category"], 0) >= per_category:
                continue
            if per_country and entry["country"] and country_counts.get(entry["country"], 0) >= per_country:
                continue
            selected.append(entry)
            category_counts[entry["category"]] = category_counts.get(entry["category"], 0) + 1
            if entry["country"]:
                country_counts[entry["country"]] = country_counts.get(entry["country"], 0) + 1
            if is_priority:
                priority_selected += 1
            progressed = True
            if len(selected) >= max_total:
                break
        if not progressed:
            break
        round_index += 1
    return selected


def _category_index(category):
    try:
        return CATEGORY_ORDER.index(category)
    except ValueError:
        return len(CATEGORY_ORDER)


def run_collect(args):
    all_entries = []
    source_report = []
    for spec in args.playlist:
        label, source_url, text = _load_playlist(spec, args.timeout, args.proxy, args.max_playlist_bytes)
        entries = parse_m3u(text, source_url if source_url.startswith("http") else "")
        kept = 0
        for entry in entries:
            if not is_hls_url(entry["url"]):
                continue
            candidate = candidate_from_entry(entry, label, source_url)
            if not candidate["name"]:
                continue
            if args.exclude and re.search(args.exclude, candidate["name"] + " " + candidate["group_title"],
                                          re.IGNORECASE):
                continue
            # Do not use a bare "adult" token: it would drop Adult Swim, a
            # legitimate entertainment channel. 18+ feeds carry 18+/xxx/porn
            # or an explicit group title.
            if candidate["category"] == "general" and re.search(
                    r"(?i)(18\+|xxx|porn|эрот|erotic)", candidate["name"] + " " + candidate["group_title"]):
                continue
            all_entries.append(candidate)
            kept += 1
        source_report.append({
            "id": label,
            "url": source_url,
            "entries": len(entries),
            "hls_entries": kept,
        })
        print("source %-4s entries=%-6d hls=%d  %s" % (label, len(entries), kept, source_url))
    unique = _dedupe_entries(all_entries)
    priority_re = re.compile(args.priority_regex, re.IGNORECASE) if args.priority_regex else None
    categories = [item.strip() for item in args.categories.split(",") if item.strip()] if args.categories else []
    selected = _select_entries(
        unique,
        max_per_group=args.max_per_group,
        max_total=args.max_total,
        per_category=args.per_category,
        per_country=args.per_country,
        priority_re=priority_re,
        categories=categories,
        exclude_re=re.compile(args.exclude, re.IGNORECASE) if args.exclude else None,
        priority_max=args.priority_max,
    )
    by_category = {}
    by_country = {}
    for entry in selected:
        by_category[entry["category"]] = by_category.get(entry["category"], 0) + 1
        if entry["country"]:
            by_country[entry["country"]] = by_country.get(entry["country"], 0) + 1
    output = {
        "generated_at": now_iso(),
        "tool": "tools/channels/probe_dump.py",
        "stage": "collect",
        "options": {
            "max_per_group": args.max_per_group,
            "max_total": args.max_total,
            "per_category": args.per_category,
            "per_country": args.per_country,
            "priority_regex": args.priority_regex,
            "priority_max": args.priority_max,
            "categories": categories,
        },
        "sources": source_report,
        "summary": {
            "entries": sum(item["entries"] for item in source_report),
            "hls_entries": len(all_entries),
            "unique_urls": len(unique),
            "groups": len({entry["group"] for entry in unique}),
            "selected": len(selected),
            "by_category": dict(sorted(by_category.items())),
            "by_country": dict(sorted(by_country.items())),
        },
        "candidates": selected,
    }
    write_json(args.out, output)
    print("collected: entries=%d hls=%d unique=%d groups=%d selected=%d -> %s" % (
        output["summary"]["entries"], output["summary"]["hls_entries"],
        output["summary"]["unique_urls"], output["summary"]["groups"],
        output["summary"]["selected"], args.out))
    return 0


# ---------------------------------------------------------------------------
# Probe runner
# ---------------------------------------------------------------------------

def _load_candidates(path):
    with open(path, "r", encoding="utf-8-sig") as handle:
        data = json.load(handle)
    if isinstance(data, list):
        return data
    for key in ("candidates", "results", "entries"):
        if isinstance(data.get(key), list):
            return data[key]
    raise ValueError("no candidate list found in %s" % path)


def _probe_worker(candidate, args, deadline):
    if time.monotonic() >= deadline:
        result = dict(candidate)
        result.update({"ok": False, "status": "skipped", "error": "deadline", "stage": "skipped"})
        return result
    probe = probe_stream(candidate, timeout=args.timeout, segment_timeout=args.segment_timeout,
                         proxy=args.proxy)
    result = dict(candidate)
    result.update(probe)
    result["source"] = candidate.get("source", "")
    return result


def _summarise(results):
    tested = len(results)
    ok = sum(1 for item in results if item.get("ok"))
    skipped = sum(1 for item in results if item.get("status") == "skipped")
    by_category = {}
    by_country = {}
    reasons = {}
    for item in results:
        category = item.get("category", "")
        bucket = by_category.setdefault(category, {"tested": 0, "ok": 0})
        bucket["tested"] += 1
        if item.get("ok"):
            bucket["ok"] += 1
        country = item.get("country", "")
        if country:
            country_bucket = by_country.setdefault(country, {"tested": 0, "ok": 0})
            country_bucket["tested"] += 1
            if item.get("ok"):
                country_bucket["ok"] += 1
        if not item.get("ok"):
            reason = item.get("error") or item.get("status") or "unknown"
            reasons[reason] = reasons.get(reason, 0) + 1
    return {
        "tested": tested,
        "ok": ok,
        "failed": tested - ok - skipped,
        "skipped": skipped,
        "ok_rate": round(ok / tested, 4) if tested else 0,
        "by_category": dict(sorted(by_category.items())),
        "by_country": dict(sorted(by_country.items())),
        "reasons": dict(sorted(reasons.items(), key=lambda pair: (-pair[1], pair[0]))),
    }


def run_probe(args):
    candidates = _load_candidates(args.input)
    if args.limit:
        candidates = candidates[:args.limit]
    print("probing %d candidates with %d workers, timeout=%ss deadline=%ss" % (
        len(candidates), args.workers, args.timeout, args.deadline))
    started = time.monotonic()
    deadline = started + args.deadline
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as executor:
        futures = {
            executor.submit(_probe_worker, candidate, args, deadline): candidate
            for candidate in candidates
        }
        while futures:
            remaining = max(0.0, deadline - time.monotonic())
            done, not_done = concurrent.futures.wait(
                futures, timeout=min(remaining, 5.0),
                return_when=concurrent.futures.FIRST_COMPLETED,
            )
            for future in done:
                candidate = futures.pop(future)
                try:
                    results.append(future.result())
                except Exception as exc:  # noqa: BLE001 - probe must never kill the run
                    failed = dict(candidate)
                    failed.update({
                        "ok": False,
                        "status": "failed",
                        "error": "probe_exception: %s" % type(exc).__name__,
                        "stage": "exception",
                    })
                    results.append(failed)
            if not done and remaining <= 0:
                break
        for future, candidate in list(futures.items()):
            future.cancel()
            skipped = dict(candidate)
            skipped.update({"ok": False, "status": "skipped", "error": "deadline", "stage": "skipped"})
            results.append(skipped)
            futures.pop(future, None)
    results.sort(key=lambda item: (
        _category_index(item.get("category", "")),
        item.get("group", ""),
        item.get("name", ""),
        item.get("source", ""),
    ))
    summary = _summarise(results)
    output = {
        "generated_at": now_iso(),
        "tool": "tools/channels/probe_dump.py",
        "stage": "probe",
        "options": {
            "workers": args.workers,
            "timeout_s": args.timeout,
            "segment_timeout_s": args.segment_timeout,
            "deadline_s": args.deadline,
            "proxy": bool(args.proxy),
            "user_agent": TV_UA,
        },
        "summary": summary,
        "candidates": results,
    }
    write_json(args.out, output)
    print("probed=%d ok=%d failed=%d skipped=%d ok_rate=%.1f%% -> %s" % (
        summary["tested"], summary["ok"], summary["failed"], summary["skipped"],
        summary["ok_rate"] * 100, args.out))
    print("reasons:", json.dumps(summary["reasons"], ensure_ascii=False))
    return 0


def write_json(path, data):
    directory = os.path.dirname(os.path.abspath(path))
    if directory:
        os.makedirs(directory, exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2, sort_keys=False)
        handle.write("\n")


# ---------------------------------------------------------------------------
# Self-test
# ---------------------------------------------------------------------------

class _BitWriter:
    def __init__(self):
        self.bits = []

    def u(self, value, count):
        for shift in range(count - 1, -1, -1):
            self.bits.append((value >> shift) & 1)

    def ue(self, value):
        code = value + 1
        length = code.bit_length()
        self.bits.extend([0] * (length - 1))
        self.u(code, length)

    def flush(self):
        while len(self.bits) % 8:
            self.bits.append(0)
        data = bytearray()
        for index in range(0, len(self.bits), 8):
            byte = 0
            for bit in self.bits[index:index + 8]:
                byte = (byte << 1) | bit
            data.append(byte)
        return bytes(data)


def _emulation_prevent(data):
    out = bytearray()
    zeros = 0
    for byte in data:
        if zeros >= 2 and byte <= 0x03:
            out.append(0x03)
            zeros = 0
        out.append(byte)
        zeros = zeros + 1 if byte == 0x00 else 0
    return bytes(out)


def _make_sps(width_mbs=40, height_map_units=30):
    writer = _BitWriter()
    writer.u(66, 8)
    writer.u(0, 8)
    writer.u(30, 8)
    writer.ue(0)
    writer.ue(0)
    writer.ue(0)
    writer.ue(0)
    writer.ue(1)
    writer.u(0, 1)
    writer.ue(width_mbs - 1)
    writer.ue(height_map_units - 1)
    writer.u(1, 1)
    writer.u(1, 1)
    writer.u(0, 1)
    writer.u(0, 1)
    writer.u(1, 1)
    return _emulation_prevent(writer.flush())


def _make_section(table_id, payload):
    section_length = len(payload) + 4
    header = bytes([table_id, 0xB0 | ((section_length >> 8) & 0x0F), section_length & 0xFF])
    body = header + payload
    return body + _crc32_mpeg(body).to_bytes(4, "big")


def _ts_packet(pid, payload, pusi=True, cc=0):
    header = bytes([
        0x47,
        (0x40 if pusi else 0x00) | ((pid >> 8) & 0x1F),
        pid & 0xFF,
        0x10 | (cc & 0x0F),
    ])
    body = header + payload
    if len(body) > 188:
        body = body[:188]
    return body + bytes([0xFF]) * (188 - len(body))


def make_test_segment(width_mbs=40, height_map_units=30):
    pat_payload = bytes([
        0x00, 0x01, 0xC1, 0x00, 0x00,
        0x00, 0x01, 0xE0 | (0x1000 >> 8), 0x1000 & 0xFF,
    ])
    pat = _make_section(0x00, pat_payload)
    pmt_payload = bytes([
        0x00, 0x01, 0xC1, 0x00, 0x00,
        0xE0 | (0x100 >> 8), 0x100 & 0xFF, 0xF0, 0x00,
        0x1B, 0xE0 | (0x100 >> 8), 0x100 & 0xFF, 0xF0, 0x00,
        0x0F, 0xE0 | (0x101 >> 8), 0x101 & 0xFF, 0xF0, 0x00,
    ])
    pmt = _make_section(0x02, pmt_payload)
    sps = _make_sps(width_mbs, height_map_units)
    pes = b"\x00\x00\x01\xe0\x00\x08\x80\x00\x00"
    video_payload = pes + b"\x00\x00\x01\x67" + sps
    audio_payload = b"\xff\xf1\x50\x80\x00\x1f\xfc" + bytes([0x00]) * 16
    packets = [
        _ts_packet(0x0000, b"\x00" + pat),
        _ts_packet(0x1000, b"\x00" + pmt),
        _ts_packet(0x0100, video_payload),
        _ts_packet(0x0101, audio_payload),
        _ts_packet(0x0100, b"\x00" * 184, pusi=False, cc=1),
    ]
    return b"".join(packets)


def _make_master_playlist(base="/media.m3u8"):
    return (
        "#EXTM3U\n"
        "#EXT-X-VERSION:3\n"
        "#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS=\"avc1.4d401f,mp4a.40.2\"\n"
        "media.m3u8\n"
        "#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=854x480,CODECS=\"avc1.4d401f,mp4a.40.2\"\n"
        "low.m3u8\n"
    )


def _make_media_playlist():
    return (
        "#EXTM3U\n"
        "#EXT-X-VERSION:3\n"
        "#EXT-X-TARGETDURATION:4\n"
        "#EXT-X-MEDIA-SEQUENCE:17\n"
        "#EXTINF:4.0,\n"
        "seg1.ts\n"
        "#EXTINF:4.0,\n"
        "seg2.ts\n"
    )


def _selftest_server(segment):
    payloads = {
        "/master.m3u8": (_make_master_playlist().encode(), "application/vnd.apple.mpegurl"),
        "/media.m3u8": (_make_media_playlist().encode(), "application/vnd.apple.mpegurl"),
        "/seg1.ts": (segment, "video/mp2t"),
        "/bad.m3u8": (b"<html>not a playlist</html>", "text/html"),
    }

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802 - stdlib handler name
            path = urllib.parse.urlparse(self.path).path
            if path not in payloads:
                self.send_response(404)
                self.end_headers()
                return
            body, content_type = payloads[path]
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        # pylint: disable-next=redefined-builtin
        def log_message(self, format, *args):  # noqa: A002
            return

    return http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)


def _check(name, condition, detail=""):
    mark = "PASS" if condition else "FAIL"
    print("%s %s%s" % (mark, name, (" (%s)" % detail) if detail else ""))
    return bool(condition)


def run_self_test():
    checks = []
    m3u = (
        "#EXTM3U\n"
        "#EXTINF:-1 tvg-id=\"NTV.ru\" tvg-logo=\"http://x/ntv.png\" group-title=\"Новости\",НТВ HD\n"
        "ntv/mono.m3u8\n"
        "#EXTGRP:Спорт\n"
        "#EXTINF:0,Матч ТВ, HD\n"
        "match/index.m3u8\n"
    )
    entries = parse_m3u(m3u, "http://example.test/base/")
    checks.append(_check("parse_m3u entries", len(entries) == 2, "got %d" % len(entries)))
    checks.append(_check("parse_m3u comma in name", entries[1]["name"] == "Матч ТВ, HD", entries[1]["name"]))
    checks.append(_check("parse_m3u relative url",
                         entries[0]["url"] == "http://example.test/base/ntv/mono.m3u8", entries[0]["url"]))
    checks.append(_check("parse_m3u extgrp", entries[1]["attrs"].get("group-title") == "Спорт",
                         str(entries[1]["attrs"])))
    checks.append(_check("group quality variants",
                         channel_key("НТВ HD") == channel_key("НТВ")
                         and channel_key("NTV 1080p") == channel_key("NTV"),
                         "%s / %s / %s" % (channel_key("НТВ HD"), channel_key("НТВ"),
                                           channel_key("NTV 1080p"))))
    checks.append(_check("category movies", classify_category("KINO ZAL (VPN)") == "movies"))
    checks.append(_check("category news", classify_category("Россия 24") == "news"))
    checks.append(_check("country from tvg-id", infer_country({"tvg-id": "NTV.ru@HD"}) == "RU"))
    checks.append(_check("country from group-title", infer_country({"group-title": "(AF) Afghanistan"}) == "AF"))
    checks.append(_check("hls url filter",
                         is_hls_url("https://x.test/live/a/playlist.m3u8")
                         and not is_hls_url("https://x.test/live/a/1.ts")))

    master, master_meta = parse_master(_make_master_playlist(), "https://x.test/live/master.m3u8")
    checks.append(_check("parse_master variants", len(master) == 2, "got %d" % len(master)))
    checks.append(_check("parse_master relative url",
                         master[0]["url"] == "https://x.test/live/media.m3u8", master[0]["url"]))
    checks.append(_check("parse_master codecs", master[0]["codecs"] == "avc1.4d401f,mp4a.40.2"))
    segments, media_meta = parse_media(_make_media_playlist(), "https://x.test/live/media.m3u8")
    checks.append(_check("parse_media segments", len(segments) == 2, "got %d" % len(segments)))
    checks.append(_check("parse_media sequence", media_meta["media_sequence"] == 17))

    segment = make_test_segment()
    info = parse_ts(segment)
    checks.append(_check("ts sync", info["sync_ok"], info["first_bytes"]))
    checks.append(_check("ts codecs", info["video_codec"] == "h264" and "aac" in info["audio_codecs"],
                         "%s %s" % (info["video_codec"], info["audio_codecs"])))
    checks.append(_check("ts sps resolution", (info["width"], info["height"]) == (640, 480),
                         "%dx%d" % (info["width"], info["height"])))
    broken = parse_ts(b"not a transport stream at all")
    checks.append(_check("ts rejects garbage", not broken["sync_ok"]))

    server = _selftest_server(segment)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        base = "http://127.0.0.1:%d" % server.server_address[1]
        result = probe_stream({"name": "self-test", "url": base + "/master.m3u8"},
                              timeout=5, segment_timeout=5)
        checks.append(_check("probe master ok", result["ok"], str(result.get("error"))))
        checks.append(_check("probe kind", result["kind"] == "master", result["kind"]))
        checks.append(_check("probe segment sync", result["segment"].get("sync") is True))
        checks.append(_check("probe resolution", (result["resolution"]["width"],
                                                  result["resolution"]["height"]) == (640, 480),
                             str(result["resolution"])))
        checks.append(_check("probe codecs", result["codecs"]["video"] == "h264"
                             and "aac" in result["codecs"]["audio"], str(result["codecs"])))
        checks.append(_check("probe native compat", result["compat"]["native_hls"] is True,
                             str(result["compat"])))
        bad = probe_stream({"name": "bad", "url": base + "/bad.m3u8"}, timeout=5, segment_timeout=5)
        checks.append(_check("probe rejects html", not bad["ok"] and bad["error"] == "not_m3u",
                             str(bad.get("error"))))
        missing = probe_stream({"name": "missing", "url": base + "/missing.m3u8"}, timeout=5,
                               segment_timeout=5)
        checks.append(_check("probe 404", not missing["ok"] and missing["http_status"] == 404,
                             str(missing.get("error"))))
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=3)

    passed = sum(1 for item in checks if item)
    print("self-test: %d/%d passed" % (passed, len(checks)))
    return 0 if passed == len(checks) else 1


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def build_parser():
    parser = argparse.ArgumentParser(description="Parse and probe public IPTV dump playlists.")
    parser.add_argument("--self-test", action="store_true", help="run offline self-tests and exit")
    subparsers = parser.add_subparsers(dest="command")

    collect = subparsers.add_parser("collect", help="parse playlists and write candidates")
    collect.add_argument("--playlist", action="append", default=[], required=True,
                         metavar="LABEL=PATH_OR_URL", help="M3U source (repeatable)")
    collect.add_argument("--out", required=True, help="output candidates JSON")
    collect.add_argument("--max-per-group", type=int, default=3)
    collect.add_argument("--max-total", type=int, default=600)
    collect.add_argument("--per-category", type=int, default=0)
    collect.add_argument("--per-country", type=int, default=0)
    collect.add_argument("--categories", default="", help="comma-separated category allow-list")
    collect.add_argument("--priority-regex", default="", help="channel names ranked first")
    collect.add_argument("--priority-max", type=int, default=0, help="cap priority selections")
    collect.add_argument("--exclude", default="", help="regex; matching names are dropped")
    collect.add_argument("--timeout", type=float, default=30.0)
    collect.add_argument("--max-playlist-bytes", type=int, default=16 * 1024 * 1024)
    collect.add_argument("--proxy", default=None)

    probe = subparsers.add_parser("probe", help="probe candidates and write results")
    probe.add_argument("--input", required=True)
    probe.add_argument("--out", required=True)
    probe.add_argument("--workers", type=int, default=DEFAULT_WORKERS)
    probe.add_argument("--timeout", type=float, default=DEFAULT_TIMEOUT)
    probe.add_argument("--segment-timeout", type=float, default=DEFAULT_TIMEOUT)
    probe.add_argument("--deadline", type=float, default=DEFAULT_DEADLINE)
    probe.add_argument("--limit", type=int, default=0)
    probe.add_argument("--proxy", default=None)
    return parser


def main(argv=None):
    reconfigure = getattr(sys.stdout, "reconfigure", None)
    if reconfigure is not None:
        try:
            reconfigure(encoding="utf-8", errors="replace")
        except OSError:
            pass
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.self_test:
        return run_self_test()
    if args.command == "collect":
        return run_collect(args)
    if args.command == "probe":
        return run_probe(args)
    parser.print_help()
    return 2


if __name__ == "__main__":
    sys.exit(main())
