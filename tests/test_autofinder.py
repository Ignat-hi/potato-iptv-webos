#!/usr/bin/env python3
"""
tests/test_autofinder.py — офлайн-набор для tools/autofinder.py.

Никакой сети: проверяются чистые функции (разбор плейлистов, gzip, PAT/PMT,
кодеки, token-эвристики, извлечение URL, scoring, ростер, отчёт) на
синтетических фикстурах. Затем — саботаж: каждая ключевая функция исходника
мутируется, и соответствующий baseline-тест ОБЯЗАН упасть. Зелёный тест,
который ничего не проверяет, — дефект (docs/PORTING.md, §8).

Запуск (зависимостей нет):
    python -I tests/test_autofinder.py --self-test
"""

import contextlib
import gzip
import importlib.util
import json
import os
import shutil
import struct
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, "tools")

CHECKS = 0
FAILED = 0
FAILED_LABELS = []


def use_utf8_output():
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            with contextlib.suppress(ValueError):
                reconfigure(encoding="utf-8", errors="replace")


use_utf8_output()


def check(ok, label, detail: object = ""):
    global CHECKS, FAILED
    CHECKS += 1
    number = f"{CHECKS:02d}"
    if ok:
        print(f"PASS {number} {label}")
    else:
        FAILED += 1
        FAILED_LABELS.append(label)
        tail = f"  -- {detail}" if detail else ""
        print(f"FAIL {number} {label}{tail}")
    return ok


def import_autofinder():
    if TOOLS not in sys.path:
        sys.path.insert(0, TOOLS)
    import autofinder  # type: ignore[import-not-found]

    return autofinder


# ---------------------------------------------------------------------------
# Фикстуры
# ---------------------------------------------------------------------------

MEDIA = """#EXTM3U
#EXT-X-VERSION:3
#EXT-X-TARGETDURATION:6
#EXT-X-MEDIA-SEQUENCE:100
#EXTINF:6.0,
seg100.ts
#EXTINF:6.0,
seg101.ts
#EXTINF:6.0,
seg102.ts
"""

MEDIA_FMP4 = """#EXTM3U
#EXT-X-VERSION:7
#EXT-X-TARGETDURATION:4
#EXT-X-MAP:URI="init.mp4"
#EXTINF:4.0,
seg1.m4s
"""

MASTER = """#EXTM3U
#EXT-X-VERSION:3
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="ru",DEFAULT=YES
#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=640x360,CODECS="avc1.4d401e,mp4a.40.2"
low/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=2500000,RESOLUTION=1280x720,CODECS="avc1.4d401f,mp4a.40.2"
https://cdn.example/hd/index.m3u8
#EXT-X-STREAM-INF:BANDWIDTH=6000000,RESOLUTION=3840x2160,CODECS="hvc1.1.6.L120.90,mp4a.40.2"
uhd/index.m3u8
"""

M3U = """#EXTM3U
#EXTINF:-1 tvg-id="ntv" tvg-name="НТВ" tvg-logo="https://x/ntv.png" group-title="Общественные",НТВ (HD)
https://cdn.ntv.ru/ntv0_foreign/tracks-v1a1/mono.m3u8
#EXTINF:-1,Канал 2
https://example.com/two.m3u8
https://example.com/bare.m3u8
"""

MARKDOWN = """# Отчёт
[Мульт](https://example.com/a/index.m3u8) и голый адрес
https://example.com/b/playlist.m3u8.
Лицензия: https://www.apache.org/licenses/LICENSE-2.0
"""


# --- MPEG-TS: PAT/PMT в валидных 188-байтных пакетах -----------------------

PMT_PID = 0x1000


def make_section(table_id, body):
    section_length = len(body) + 4          # тело + CRC
    header = bytes([
        table_id,
        0xB0 | ((section_length >> 8) & 0x0F),
        section_length & 0xFF,
    ])
    return header + body + b"\x00\x00\x00\x00"  # CRC парсер не проверяет


def pat_section(pmt_pid=PMT_PID):
    body = (struct.pack(">H", 1) + b"\xC1" + b"\x00\x00"
            + struct.pack(">H", 1) + struct.pack(">H", 0xE000 | pmt_pid))
    return make_section(0x00, body)


def pmt_section(stream_types, pcr_pid=0x0100):
    body = (struct.pack(">H", 1) + b"\xC1" + b"\x00\x00"
            + struct.pack(">H", 0xE000 | pcr_pid)
            + struct.pack(">H", 0xF000))
    for index, stream_type in enumerate(stream_types):
        pid = 0x0100 + index
        body += bytes([stream_type]) + struct.pack(">H", 0xE000 | pid) \
            + struct.pack(">H", 0xF000)
    return make_section(0x02, body)


def ts_packet(pid, payload, payload_unit_start=True, cc=0):
    header = bytes([
        0x47,
        (0x40 if payload_unit_start else 0x00) | ((pid >> 8) & 0x1F),
        pid & 0xFF,
        0x10 | (cc & 0x0F),
    ])
    data = (b"\x00" if payload_unit_start else b"") + payload
    if len(data) > 184:
        raise ValueError("фикстурная секция не влезает в один TS-пакет")
    return header + data + b"\xFF" * (188 - 4 - len(data))


def null_packet():
    return ts_packet(0x1FFF, b"\xFF" * 184, payload_unit_start=False)


def make_ts(stream_types, with_pat=True, packets=3):
    chunks = []
    if with_pat:
        chunks.append(ts_packet(0, pat_section()))
        chunks.append(ts_packet(PMT_PID, pmt_section(stream_types)))
    while len(chunks) < packets:
        chunks.append(null_packet())
    return b"".join(chunks)


TS_H264_AAC = make_ts([0x1B, 0x0F])
TS_MP2 = make_ts([0x1B, 0x03])
TS_MP2_04 = make_ts([0x1B, 0x04])
TS_HEVC = make_ts([0x24, 0x0F])
TS_NO_PAT = make_ts([], with_pat=False)
TS_M2TS = b"".join(b"\x00\x00\x00\x00" + make_ts([0x1B, 0x0F])[i:i + 188]
                   for i in range(0, 188 * 3, 188))


# ---------------------------------------------------------------------------
# Baseline: чистые функции
# ---------------------------------------------------------------------------

def baseline_units(af):
    # --- плейлисты ---
    media = af.parse_playlist(MEDIA)
    check(media["kind"] == "media", "media: классификация media",
          media["kind"])
    check(media["segment_count"] == 3, "media: три сегмента",
          media["segment_count"])
    check(media["target_duration"] == 6, "media: TARGETDURATION=6",
          media["target_duration"])
    check(media["version"] == 3, "media: VERSION=3", media["version"])
    check(media["has_header"] and not media["problems"],
          "media: шапка и нет problems", media["problems"])
    check([item["uri"] for item in media["segments"]]
          == ["seg100.ts", "seg101.ts", "seg102.ts"],
          "media: относительные URI сохранены")
    check(abs(media["total_duration"] - 18.0) < 0.01,
          "media: суммарная длительность 18 с", media["total_duration"])

    master = af.parse_playlist(MASTER)
    check(master["kind"] == "master", "master: классификация master",
          master["kind"])
    check(len(master["variants"]) == 3, "master: три варианта",
          len(master["variants"]))
    check(master["has_media"] and master["media_types"] == ["AUDIO"],
          "master: EXT-X-MEDIA TYPE=AUDIO распознан",
          master["media_types"])
    first = master["variants"][0]
    check(first["bandwidth"] == 800000
          and first["resolution"] == [640, 360],
          "master: BANDWIDTH/RESOLUTION разобраны", first)
    check(first["codecs"] == ["avc1.4d401e", "mp4a.40.2"],
          "master: CODECS с запятой внутри кавычек", first["codecs"])

    best = af.pick_best_variant(master, "https://cdn.example/live/master.m3u8")
    check(best is not None and best["resolution"] == [1280, 720],
          "master: выбран H.264 720p, а не HEVC 4K",
          best and best["resolution"])
    check(best and best["url"] == "https://cdn.example/hd/index.m3u8",
          "master: абсолютный URL варианта", best and best["url"])
    relative = af.pick_best_variant(master, "https://cdn.example/live/master.m3u8")
    check(relative is not None, "master: относительный вариант разрешён")
    empty_master = af.parse_playlist("#EXTM3U\n#EXT-X-VERSION:3\n")
    check(af.pick_best_variant(empty_master, "https://x/y.m3u8") is None,
          "master без вариантов -> None")

    not_hls = af.parse_playlist("<html>not a playlist</html>")
    check(not not_hls["has_header"] and "no_header" in not_hls["problems"],
          "не-HLS: no_header", not_hls["problems"])
    no_target = af.parse_playlist(
        "#EXTM3U\n#EXTINF:4,\na.ts\nb.ts\n")
    check("no_target_duration" in no_target["problems"],
          "media без TARGETDURATION -> problem", no_target["problems"])
    media_fmp4 = af.parse_playlist(MEDIA_FMP4)
    platform = af.platform_problems(media_fmp4)
    check(set(platform) >= {"platform_hls_version", "platform_fmp4"},
          "platform: HLS v7 и fMP4 помечены", platform)
    check(af.platform_problems(af.parse_playlist(MEDIA)) == [],
          "platform: чистый media без проблем")

    # --- gzip / BOM ---
    packed = gzip.compress(MEDIA.encode("utf-8"))
    decoded = af.decode_body(packed, "gzip")
    check(decoded["gzip"] and not decoded["gzip_failed"]
          and decoded["text"].startswith("#EXTM3U"),
          "gzip: Content-Encoding распакован", decoded.get("error"))
    raw_gzip = af.decode_body(packed, "")
    check(raw_gzip["gzip"] and raw_gzip["text"].startswith("#EXTM3U"),
          "gzip: распознан по магическим байтам")
    bom = af.decode_body(b"\xEF\xBB\xBF#EXTM3U\n", "")
    check(bom["bom"] and bom["text"].startswith("#EXTM3U"),
          "BOM: флаг и снятие BOM")
    broken = af.decode_body(b"not a gzip stream", "gzip")
    check(broken["gzip_failed"], "gzip: битое тело -> gzip_failed")

    # --- TS / PAT / PMT ---
    check(af.ts_stride(TS_H264_AAC) == (188, 0),
          "TS: stride 188", af.ts_stride(TS_H264_AAC))
    check(af.ts_stride(TS_M2TS) == (192, 4),
          "TS: M2TS stride 192", af.ts_stride(TS_M2TS))
    check(af.ts_stride(b"<html>") is None, "TS: HTML не TS")

    psi = af.parse_ts_psi(TS_H264_AAC)
    check(psi["ok"] and psi["pat"] and psi["pmt"],
          "PAT/PMT: разобраны", psi)
    codecs = af.classify_streams(psi["streams"])
    check(codecs["video"] == "h264" and codecs["audio"] == "aac",
          "кодеки: H.264 0x1B + AAC 0x0F",
          (codecs["video"], codecs["audio"]))
    mp2 = af.classify_streams(af.parse_ts_psi(TS_MP2)["streams"])
    check(mp2["audio"] == "mp2", "кодеки: MP2 0x03 распознан",
          mp2["audio"])
    mp2_04 = af.classify_streams(af.parse_ts_psi(TS_MP2_04)["streams"])
    check(mp2_04["audio"] == "mp2", "кодеки: MP2 0x04 распознан",
          mp2_04["audio"])
    hevc = af.classify_streams(af.parse_ts_psi(TS_HEVC)["streams"])
    check(hevc["video"] == "hevc", "кодеки: HEVC 0x24 распознан",
          hevc["video"])
    no_pat = af.parse_ts_psi(TS_NO_PAT)
    check(not no_pat["ok"] and no_pat["error"] == "no_pat",
          "PAT: отсутствие -> no_pat", no_pat["error"])
    check(not af.parse_ts_psi(b"<html>")["ok"],
          "PAT/PMT: не-TS -> ok=False")
    mixed = af.parse_ts_psi(make_ts([0x24, 0x1B, 0x03, 0x0F]))
    mixed_codecs = af.classify_streams(mixed["streams"])
    check(mixed_codecs["video"] == "h264"
          and mixed_codecs["audio"] == "aac",
          "кодеки: H.264/AAC приоритетнее HEVC/MP2",
          (mixed_codecs["video"], mixed_codecs["audio"]))

    # --- token-эвристики ---
    token_url = ("https://cdn.example/live/index.m3u8"
                 "?token=deadbeefdeadbeefdeadbeef&expires=4102444800")
    token = af.detect_tokens(token_url)
    check(token["signed"] and "token" in token["params"],
          "token: параметр найден", token["params"])
    check(token["expires_epoch"] == 4102444800 and not token["expired"],
          "token: expires разобран", token["expires_at"])
    now = 1_700_000_000
    path_token = af.detect_tokens(
        "https://river.example/stream/abc/1700172800/xyz/720p.m3u8",
        now=now)
    check(path_token["path_epoch"] == 1700172800
          and path_token["short_expiry"],
          "token: 10-значный epoch в пути -> short_expiry",
          path_token)
    expired = af.detect_tokens(
        "https://x/y.m3u8?expires=1600000000", now=now)
    check(expired["expired"], "token: истёкшая подпись", expired)
    clean = af.detect_tokens("https://x/y.m3u8?quality=720")
    check(not clean["signed"], "token: чистый URL не подписан", clean)
    merged = af._merge_tokens([token, path_token])
    check(merged["signed"] and merged["short_expiry"],
          "_merge_tokens: объединение", merged)

    # --- извлечение URL ---
    urls = af.extract_urls_from_text(MARKDOWN)
    check(len(urls) == 3, "markdown: три URL", [item["url"] for item in urls])
    check(urls[0]["label"] == "Мульт", "markdown: label ссылки",
          urls[0])
    check(urls[1]["url"] == "https://example.com/b/playlist.m3u8",
          "markdown: хвостовая точка срезана", urls[1]["url"])
    check(af.looks_like_stream(urls[0]["url"])
          and af.looks_like_stream(urls[1]["url"]),
          "markdown: потоковые ссылки распознаны")
    check(not af.looks_like_stream(urls[2]["url"]),
          "markdown: ссылка на лицензию не поток")
    deduped = af.extract_urls_from_text(
        "https://a/x.m3u8 https://a/x.m3u8 https://b/y.m3u8")
    check(len(deduped) == 2, "markdown: дедупликация URL", len(deduped))

    m3u = af.parse_m3u(M3U, fallback_name="fallback")
    check(len(m3u) == 3, "m3u: три кандидата", len(m3u))
    check(m3u[0]["name"] == "НТВ (HD)"
          and m3u[0]["group"] == "Общественные"
          and m3u[0]["tvg_id"] == "ntv",
          "m3u: EXTINF-атрибуты", m3u[0])
    check(m3u[1]["name"] == "Канал 2", "m3u: имя после запятой", m3u[1])
    check(m3u[2]["name"] == "fallback", "m3u: голый URL -> fallback",
          m3u[2]["name"])

    # --- файловые источники ---
    tmp = tempfile.mkdtemp(prefix="autofinder-test-")
    try:
        docs_dir = os.path.join(tmp, "docs")
        os.makedirs(docs_dir)
        with open(os.path.join(docs_dir, "report.md"), "w",
                  encoding="utf-8") as handle:
            handle.write(MARKDOWN)
        docs = af.extract_urls_from_docs(docs_dir)
        check(len(docs) == 2 and all(
            af.looks_like_stream(item["url"]) for item in docs),
              "docs: не-стримовые ссылки отфильтрованы", docs)
        docs_all = af.extract_urls_from_docs(docs_dir, include_all=True)
        check(len(docs_all) == 3, "docs: --include-all-docs берёт все",
              len(docs_all))

        m3u_dir = os.path.join(tmp, "m3u")
        os.makedirs(m3u_dir)
        with open(os.path.join(m3u_dir, "list.txt"), "w",
                  encoding="utf-8") as handle:
            handle.write(M3U)
        loaded = af.load_m3u_path(m3u_dir)
        check(len(loaded) == 3 and loaded[0]["source"] == "m3u",
              "m3u: каталог и source", len(loaded))

        seeds_path = os.path.join(tmp, "seeds.json")
        with open(seeds_path, "w", encoding="utf-8") as handle:
            json.dump({"candidates": [
                {"name": "A", "url": "https://x/a.m3u8", "group": "G"},
                "https://x/b.m3u8",
                {"bad": 1},
            ]}, handle)
        seeds = af.load_seeds(seeds_path)
        check(len(seeds) == 2 and seeds[0]["group"] == "G",
              "seeds: JSON-формат", seeds)

        deduped_candidates = af.dedupe_candidates([
            {"url": "https://x/a.m3u8", "name": ""},
            {"url": "https://x/a.m3u8", "name": "A", "group": "G"},
            {"url": "https://x/b.m3u8", "name": "B"},
        ])
        check(len(deduped_candidates) == 2
              and deduped_candidates[0]["name"] == "A"
              and deduped_candidates[0]["group"] == "G",
              "dedupe: дубль URL и добирание полей", deduped_candidates)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # --- HTTP-политики ---
    check(af.is_private_host("192.168.1.5")
          and af.is_private_host("127.0.0.1")
          and af.is_private_host("localhost")
          and not af.is_private_host("cdn.example.com"),
          "private: локальные адреса распознаны")
    _, problem = af.validate_http_url("http://192.168.1.5/x.m3u8")
    check(problem == "private_host", "private: LAN отклонён", problem)
    _, problem = af.validate_http_url("ftp://x/y.m3u8")
    check(problem == "unsupported_scheme", "URL: ftp отклонён", problem)
    check(af.stable_headers({"content-type": "application/vnd.apple.mpegurl"}),
          "headers: mpegurl стабилен")
    check(not af.stable_headers({"content-type": "text/plain",
                                 "set-cookie": "a=b"}),
          "headers: Set-Cookie -> нестабилен")
    check(not af.stable_headers({"content-disposition": "attachment; x"}),
          "headers: attachment -> нестабилен")
    masked = af.mask_url("https://x/a.m3u8?token=abcdefghijklmnopqrstuv&q=720")
    check("***" in masked and "q=720" in masked and "abcdefghijkl" not in masked,
          "mask_url: токен скрыт, остальное сохранено", masked)

    # --- scoring ---
    base_probe = {
        "ok": True, "https": True, "redirects_total": 0,
        "tokens": {"signed": False},
        "codecs": {"video": "h264", "audio": "aac"},
        "stable_headers": True, "encrypted": False, "ts_stride": 188,
    }
    tier, score, flags = af.score_probe(base_probe)
    check(tier == "green" and score == 100 and not flags,
          "score: H.264+AAC без флагов -> green 100",
          (tier, score, flags))
    for label, change, expected in (
        ("token", {"tokens": {"signed": True}}, "token"),
        ("http", {"https": False}, "http"),
        ("redirects", {"redirects_total": 2}, "redirects"),
        ("encrypted", {"encrypted": True}, "encrypted"),
        ("slow", {"slow": True}, "slow"),
        ("headers", {"stable_headers": False}, "unstable_headers"),
        ("ts_stride", {"ts_stride": 192}, "nonstandard_ts"),
    ):
        probe = dict(base_probe)
        probe.update(change)
        tier, score, flags = af.score_probe(probe)
        check(tier == "amber" and expected in flags and score < 100,
              f"score: {label} -> amber", (tier, score, flags))
    for label, pair, expected_flags in (
        ("hevc", {"video": "hevc", "audio": "aac"}, ("hevc",)),
        ("mp2 0x03/0x04", {"video": "h264", "audio": "mp2"}, ("mp2",)),
        ("hevc+mp2", {"video": "hevc", "audio": "mp2"},
         ("hevc", "mp2")),
    ):
        tier, score, flags = af.score_probe(
            dict(base_probe, codecs=pair))
        check(tier == "native_only"
              and all(flag in flags for flag in expected_flags)
              and score < 100,
              f"score: {label} -> native_only", (tier, score, flags))
    mixed = dict(base_probe, codecs={"video": "hevc", "audio": "aac"},
                 tokens={"signed": True})
    check(af.score_probe(mixed)[0] == "amber",
          "score: HEVC вместе с токеном -> amber", af.score_probe(mixed)[:2])
    tier, score, flags = af.score_probe({"ok": False})
    check(tier == "red" and score == 0, "score: dead -> red 0",
          (tier, score))

    # --- ростер / отчёт ---
    winner = {
        "ok": True, "tier": "green", "score": 100,
        "name": "Autofinder Test Channel",
        "group": "Тест", "logo": "",
        "input_url": "https://cdn.example/master.m3u8",
        "media": {"url": "https://cdn.example/720/index.m3u8"},
        "variant": {"resolution": [1280, 720]},
        "resolution": [1280, 720],
        "codecs": {"video": "h264", "audio": "aac"},
        "notes": [], "latency_ms": 321,
    }
    record = af.roster_record(dict(winner), set())
    check(record["streams"].keys() == {"720"}
          and record["streams"]["720"].endswith("index.m3u8"),
          "roster: качество из RESOLUTION и URL media", record["streams"])
    check(record["id"] == "autofinder-test-channel",
          "roster: slug id", record["id"])
    check(af.slugify("НТВ (HD)") == "ntv-hd",
          "slug: кириллица", af.slugify("НТВ (HD)"))
    check(af.quality_key(1080) == "1080" and af.quality_key(720) == "720"
          and af.quality_key(576) == "576",
          "quality_key: высоты кадра")
    check(af.detect_quality_from_text("Канал 720p") == "720"
          and af.detect_quality_from_text("DEMO ToS 750p") == "750"
          and af.detect_quality_from_text("312 Kino (406p)") == "406",
          "quality: из названия, включая нестандартные высоты")

    js = af.emit_roster([winner], fmt="js", min_tier="green", limit=10)
    check("id: 'autofinder-test-channel'" in js
          and "streams: { '720':" in js and "_meta" not in js,
          "emit js: поля channels.js, без служебного _meta", js[:120])
    payload = json.loads(af.emit_roster([winner], fmt="json",
                                        min_tier="green", limit=10))
    check(isinstance(payload, list) and payload
          and payload[0]["id"] == "autofinder-test-channel"
          and "streams" in payload[0],
          "emit json: массив записей схемы", payload[:1])
    amber_only = dict(winner, tier="amber", score=80)
    check(af.emit_roster([amber_only], fmt="js", min_tier="green")
          .startswith("/* autofinder: нет"),
          "roster: amber не проходит при --min-tier green")
    check("id: 'autofinder-test-channel'" in
          af.emit_roster([amber_only], fmt="js", min_tier="amber"),
          "roster: --min-tier amber включает amber")
    native = dict(winner, tier="native_only", score=80,
                  codecs={"video": "hevc", "audio": "aac"},
                  native_only=True)
    check(af.emit_roster([native], fmt="js", min_tier="green")
          .startswith("/* autofinder: нет"),
          "roster: native_only не проходит при --min-tier green")
    native_js = af.emit_roster([native], fmt="js", min_tier="amber")
    check("native_only" in native_js and "engine: 'native'" in native_js
          and "MSE/hls.js" in native_js,
          "roster: amber включает native_only с engine native и пометкой MSE",
          native_js[:180])
    native_json = json.loads(af.emit_roster([native], fmt="json",
                                            min_tier="amber"))
    check(native_json[0].get("engine") == "native"
          and native_json[0]["_meta"].get("native_only") is True,
          "roster json: engine native и _meta.native_only", native_json[:1])
    check("id: 'autofinder-test-channel'" in
          af.emit_roster([native], fmt="js", min_tier="native_only"),
          "roster: --min-tier native_only включает native_only")
    check(af.escape_js("a'b\\c") == "a\\'b\\\\c",
          "escape_js: кавычка и слэш", af.escape_js("a'b\\c"))

    native_item = dict(winner, tier="native_only", score=80,
                       name="Native HEVC", native_only=True,
                       codecs={"video": "hevc", "audio": "aac"},
                       notes=["native_only"],
                       input_url="https://x/native.m3u8",
                       media={"url": "https://x/native.m3u8"},
                       resolution=None)
    report = af.build_report([
        winner,
        native_item,
        {"ok": False, "tier": "red", "score": 0,
         "name": "Мёртвый", "source": "seeds",
         "input_url": "https://x/dead.m3u8?token=secretsecretsecret",
         "reasons": ["http_404"], "notes": [], "codecs": {},
         "latency_ms": 12},
    ], {"generated_at": "2026-12-07T00:00:00Z", "sources_text": "seeds=2",
        "proxy": "http://127.0.0.1:4444", "workers": 8, "timeout": 10,
        "retries": 1, "deadline": 240, "verified_path": "dist/x.json"})
    check("Победители" in report and "http_404" in report
          and "Autofinder Test Channel" in report,
          "report: итоги, отказы и победитель")
    check("secretsecretsecret" not in report and "***" in report,
          "report: token замаскирован")
    check("native_only" in report and "MSE/hls.js" in report
          and "Native HEVC" in report,
          "report: tier native_only, пометка MSE и таблица native-only")
    summary = af.summarize([winner, native_item,
                            {"tier": "red", "reasons": ["http_404"],
                             "notes": [], "codecs": {}, "source": "seeds"}])
    check(summary["tiers"] == {"green": 1, "native_only": 1, "amber": 0,
                               "red": 1}
          and summary["reasons"].get("http_404") == 1
          and summary["flags"].get("native_only") == 1,
          "summarize: tier-ы и коды", summary)


# ---------------------------------------------------------------------------
# Саботаж: мутация исходника обязана уронить соответствующий baseline
# ---------------------------------------------------------------------------

def load_module_from_source(source_text, name, directory):
    path = os.path.join(directory, name + ".py")
    with open(path, "w", encoding="utf-8", newline="\n") as handle:
        handle.write(source_text)
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def sabotage_units(af):
    source_path = os.path.join(TOOLS, "autofinder.py")
    with open(source_path, encoding="utf-8") as handle:
        source = handle.read()

    mutations = [
        (
            "parse_playlist: master потерян",
            'if upper.startswith("#EXT-X-STREAM-INF:"):',
            'if False and upper.startswith("#EXT-X-STREAM-INF:"):',
            lambda module: module.parse_playlist(MASTER)["kind"] == "master",
        ),
        (
            "parse_playlist: счётчик сегментов",
            'info["segment_count"] = len(info["segments"])',
            'info["segment_count"] = 0',
            lambda module: module.parse_playlist(MEDIA)["segment_count"] == 3,
        ),
        (
            "classify_streams: карта H.264",
            '0x1B: "h264",',
            '0x1B: "mpeg2video",',
            lambda module: module.classify_streams(
                module.parse_ts_psi(TS_H264_AAC)["streams"])["video"] == "h264",
        ),
        (
            "decode_body: gzip отключён",
            "if gzip_used:",
            "if False:",
            lambda module: module.decode_body(
                gzip.compress(MEDIA.encode("utf-8")), "gzip"
            )["text"].startswith("#EXTM3U"),
        ),
        (
            "detect_tokens: подпись потеряна",
            "if tokenish:",
            "if False:",
            lambda module: module.detect_tokens(
                "https://x/a.m3u8?token=deadbeefdeadbeefdeadbeef")["signed"],
        ),
        (
            "score_probe: red потерян",
            'if not probe.get("ok"):',
            "if False:",
            lambda module: module.score_probe({"ok": False})[0] == "red",
        ),
        (
            "extract_urls: URL потеряны",
            'for match in URL_RE.finditer(text or ""):',
            "for match in []:",
            lambda module: len(module.extract_urls_from_text(
                "https://a/x.m3u8 https://b/y.m3u8")) == 2,
        ),
        (
            "parse_m3u: EXTINF потерян",
            "pending = split_extinf(line)",
            "pending = None",
            lambda module: module.parse_m3u(M3U)[0]["name"] == "НТВ (HD)",
        ),
        (
            "ts_stride: синхробайт потерян",
            "return (stride, offset)",
            "return None",
            lambda module: module.ts_stride(TS_H264_AAC) is not None,
        ),
        (
            "parse_pat: PAT потерян",
            'if not section or len(section) < 12 or section[0] != 0x00:',
            "if True:",
            lambda module: module.parse_ts_psi(TS_H264_AAC)["ok"],
        ),
        (
            "quality_key: всегда 1080",
            "best = min(COMMON_QUALITY_HEIGHTS, "
            "key=lambda value: abs(value - height))",
            "best = 1080",
            lambda module: module.quality_key(720) == "720",
        ),
        (
            "platform_problems: HLS-версия потеряна",
            'if int(info.get("version") or 0) > 3:',
            "if False:",
            lambda module: "platform_hls_version" in module.platform_problems(
                module.parse_playlist(MEDIA_FMP4)),
        ),
        (
            "score_probe: tier native_only потерян",
            "if set(flags) <= NATIVE_ONLY_FLAGS:",
            "if False:",
            lambda module: module.score_probe(
                {"ok": True, "https": True, "redirects_total": 0,
                 "tokens": {"signed": False},
                 "codecs": {"video": "hevc", "audio": "aac"},
                 "stable_headers": True, "encrypted": False,
                 "ts_stride": 188})[0] == "native_only",
        ),
        (
            "classify_streams: карта MP2 0x04",
            '0x04: "mp2",',
            '0x04: "aac",',
            lambda module: module.classify_streams(
                module.parse_ts_psi(TS_MP2_04)["streams"])["audio"] == "mp2",
        ),
    ]

    passed_all = True
    tmp = tempfile.mkdtemp(prefix="autofinder-sabotage-")
    try:
        for index, (label, old, new, predicate) in enumerate(mutations):
            print(f"SELF-TEST проверка мутации: {label}")
            occurrences = source.count(old)
            if occurrences != 1:
                print(f"SELF-TEST FAIL: {label} — якорь встречается "
                      f"{occurrences} раз (ожидался 1)")
                passed_all = False
                continue
            try:
                baseline_ok = bool(predicate(af))
            except Exception as err:  # noqa: BLE001
                print(f"SELF-TEST FAIL: {label} — baseline упал: "
                      f"{type(err).__name__}: {err}")
                passed_all = False
                continue
            if not baseline_ok:
                print(f"SELF-TEST FAIL: {label} — baseline уже не проходит")
                passed_all = False
                continue
            mutated = source.replace(old, new, 1)
            try:
                module = load_module_from_source(
                    mutated, f"autofinder_mut_{index}", tmp)
                mutated_ok = bool(predicate(module))
            except Exception:  # noqa: BLE001 — падение мутанта = саботаж сработал
                mutated_ok = False
            ok = not mutated_ok
            print(f"SELF-TEST {'PASS' if ok else 'FAIL'}: {label} "
                  f"({'мутация уронила тест' if ok else 'мутация прошла незамеченной'})")
            passed_all = passed_all and ok
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    return passed_all


def self_test():
    global CHECKS, FAILED, FAILED_LABELS
    af = import_autofinder()
    baseline_units(af)
    print()
    sabotage_ok = sabotage_units(af)
    print()
    print(f"{CHECKS} checks, {FAILED} failed")
    if not sabotage_ok:
        print("SELF-TEST: саботаж не пойман")
    return FAILED == 0 and sabotage_ok


def main(argv):
    unknown = [arg for arg in argv if arg != "--self-test"]
    if unknown:
        print("неизвестный флаг: " + ", ".join(unknown))
        return 2
    if "--self-test" not in argv:
        print("использование: python -I tests/test_autofinder.py --self-test")
        return 2
    return 0 if self_test() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
