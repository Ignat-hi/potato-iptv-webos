#!/usr/bin/env python3
"""
tests/test_channels_import.py — офлайн-набор для tools/channels/import_channels.py.

Сети нет: генератор читает только фикстуры (verified.json, один отчёт,
extra-candidates.json, channels.js) во временном каталоге. Проверяются
schema, категории, дедуп по URL и по имени, native-only (никогда не MSE),
детерминизм байтов и карта кандидатов. Затем — саботаж: каждая ключевая
функция исходника мутируется, и baseline-проверка ОБЯЗАНА упасть.

Запуск:
    python -I tests/test_channels_import.py --self-test
"""

import contextlib
import importlib.util
import json
import os
import shutil
import sys
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TOOLS = os.path.join(ROOT, "tools")
SOURCE = os.path.join(TOOLS, "channels", "import_channels.py")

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


def import_channels():
    spec = importlib.util.spec_from_file_location("import_channels", SOURCE)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# ---------------------------------------------------------------------------
# Фикстуры
# ---------------------------------------------------------------------------

REPORT = """# Fixture report

| # | Channel | URL | Codec | Evidence |
|---|---|---|---|---|
| 1 | Канал Один 720p | https://cdn.example/one/720.m3u8 | H.264+AAC | ok |
| 2 | Канал Один 576p | https://cdn.example/two/576.m3u8 | H.264+AAC | ok |
| 3 | Новости 24 | https://cdn.example/three/1080.m3u8 | H.264+AAC | ok |

Хвост: резерв https://cdn.example/four/480.m3u8 рядом с Канал Один.
"""

CHANNELS_JS = """/* fixture */
window.ORBIT_CHANNELS = [
  {
    id: 'ntv',
    num: 1,
    name: 'НТВ',
    streams: { '1080': 'https://cdn.ntv.ru/ntv0_hd/tracks-v1a1/mono.m3u8' }
  },
  {
    id: 'dw-en',
    num: 2,
    name: 'DW English',
    streams: { '720': 'https://cdn.example/existing.m3u8' }
  }
];
"""


def media(url, resolution, codecs, tier="green", name="", source="docs",
          ok=True, reasons=None, signed=False, score=50, latency=100):
    return {
        "source": source,
        "name": name,
        "input_url": url.replace(".m3u8", "-master.m3u8"),
        "ok": ok,
        "tier": tier,
        "score": score,
        "reasons": list(reasons or []),
        "media": {"url": url},
        "resolution": list(resolution) if resolution else None,
        "codecs": {"video": codecs[0], "audio": codecs[1]},
        "tokens": {"signed": signed},
        "latency_ms": latency,
        "native_only": tier == "native_only",
    }


def build_verified():
    return {
        "generated_at": "2026-01-01T00:00:00Z",
        "results": [
            # Один канал, два качества: имя берётся из отчёта по URL.
            media("https://cdn.example/one/720.m3u8", (1280, 720),
                  ("h264", "aac"), name="research-fixture-report #1"),
            media("https://cdn.example/two/576.m3u8", (1024, 576),
                  ("h264", "aac"), name="research-fixture-report #2"),
            # Имя и качество из отчёта; правило категории "новости".
            media("https://cdn.example/three/1080.m3u8", (1920, 1080),
                  ("h264", "aac"), name="research-fixture-report #3"),
            # Настоящее имя записи без отчёта: правила категорий.
            media("https://cdn.example/kids/720.m3u8", (1280, 720),
                  ("h264", "aac"), name="Детский Мир"),
            # Явное переопределение категории.
            media("https://cdn.example/series/720.m3u8", (1280, 720),
                  ("h264", "aac"), name="Пятница", tier="amber"),
            # HEVC-only и MP2-only: оба обязаны получить engine native.
            media("https://cdn.example/hevc/1080.m3u8", (1920, 1080),
                  ("hevc", "aac"), name="Тест HEVC", tier="native_only"),
            media("https://cdn.example/mp2/720.m3u8", (1280, 720),
                  ("h264", "mp2"), name="Тест MP2", tier="amber"),
            # Смешанный канал: H.264 primary, HEVC того же качества в alt.
            media("https://cdn.example/mix/h264-1080.m3u8", (1920, 1080),
                  ("h264", "aac"), name="Смешанный"),
            media("https://cdn.example/mix/hevc-1080.m3u8", (1920, 1080),
                  ("hevc", "aac"), name="Смешанный", tier="native_only"),
            # Один URL под двумя именами: остаётся одна запись.
            media("https://cdn.example/dup/same.m3u8", (1280, 720),
                  ("h264", "aac"), name="Дубликат А", score=80),
            media("https://cdn.example/dup/same.m3u8", (1280, 720),
                  ("h264", "aac"), name="Дубликат Б", score=10),
            # Красные/непроверенные.
            media("", None, ("h264", "aac"), tier="red", ok=False,
                  reasons=["http_404"], name="Красный"),
            media("https://cdn.example/redtier.m3u8", (1280, 720),
                  ("h264", "aac"), tier="red", name="Красный tier"),
            # Совпадения с существующим ростером.
            media("https://cdn.example/ntv-alt.m3u8", (1280, 720),
                  ("h264", "aac"), name="НТВ"),
            media("https://cdn.example/existing.m3u8", (1280, 720),
                  ("h264", "aac"), name="Свой канал"),
            # Исключения по URL/имени.
            media("https://cdn.example/masked.m3u8?token=***", (1280, 720),
                  ("h264", "aac"), name="Маска"),
            media("https://cdn.example/blocked/index.m3u8", (1280, 720),
                  ("h264", "aac"), name="Заглушка"),
            media("https://cdn.ntv.ru/fixture.m3u8", (1280, 720),
                  ("h264", "aac"), name="НТВ копия"),
            media("https://cdn.example/noname.m3u8", (1280, 720),
                  ("h264", "aac"), name="research-fixture-report #99"),
            media("https://cdn.example/trt.m3u8", (1280, 720),
                  ("h264", "aac"), name="TRT World"),
        ],
    }


def build_extra():
    return {
        "generated_at": "2026-01-02T00:00:00Z",
        "candidates": [
            {
                "id": "e1", "name": "Канал Один", "category": "news",
                "tier": "green", "ok": True,
                "url": "https://extra.example/one/1080.m3u8",
                "input_url": "https://extra.example/one/master.m3u8",
                "codecs": {"video": "h264", "audio": "aac"},
                "resolution": "1920x1080", "notes": [],
                "probe": {"playlist": {"ms": 120}},
            },
            {
                "id": "e2", "name": "Детский Плюс", "category": "kids",
                "tier": "green", "ok": True,
                "url": "https://extra.example/kids/720.m3u8",
                "input_url": "https://extra.example/kids/master.m3u8",
                "codecs": {"video": "h264", "audio": "aac"},
                "resolution": "1280x720", "notes": [],
                "probe": {"playlist": {"ms": 90}},
            },
            {
                "id": "e3", "name": "Токен ТВ", "category": "other",
                "tier": "amber", "ok": True,
                "url": "https://extra.example/token/master.m3u8?token=live",
                "input_url": "https://extra.example/token/master.m3u8",
                "codecs": {"video": "h264", "audio": "aac"},
                "resolution": "1280x720",
                "notes": ["session token query"], "probe": {"playlist": {"ms": 70}},
            },
            {
                "id": "e4", "name": "DW English", "category": "news",
                "tier": "green", "ok": True,
                "url": "https://extra.example/dw.m3u8",
                "input_url": "https://extra.example/dw.m3u8",
                "codecs": {"video": "h264", "audio": "aac"},
                "resolution": "1280x720", "notes": [],
            },
            {
                "id": "e5", "name": "Несовместимый", "category": "other",
                "tier": "incompatible", "ok": True,
                "url": "https://extra.example/bad.m3u8",
                "input_url": "https://extra.example/bad.m3u8",
                "codecs": {"video": "h264", "audio": "aac"},
                "resolution": "1280x720", "notes": [],
            },
        ],
    }


def make_fixture():
    root = tempfile.mkdtemp(prefix="channels-import-")
    docs = os.path.join(root, "docs", "research")
    os.makedirs(docs)
    paths = {
        "root": root,
        "verified": os.path.join(root, "verified.json"),
        "docs": docs,
        "channels": os.path.join(root, "channels.js"),
        "extra": os.path.join(root, "extra-candidates.json"),
    }
    with open(paths["verified"], "w", encoding="utf-8", newline="\n") as handle:
        json.dump(build_verified(), handle, ensure_ascii=False, indent=1)
    with open(os.path.join(docs, "research-fixture-report.md"), "w",
              encoding="utf-8", newline="\n") as handle:
        handle.write(REPORT)
    with open(paths["channels"], "w", encoding="utf-8", newline="\n") as handle:
        handle.write(CHANNELS_JS)
    with open(paths["extra"], "w", encoding="utf-8", newline="\n") as handle:
        json.dump(build_extra(), handle, ensure_ascii=False, indent=1)
    return paths


def generate(module, paths):
    return module.generate(paths["verified"], paths["docs"],
                           paths["channels"], paths["extra"])


def channel_named(result, name):
    for channel in result["channels"]:
        if channel["name"] == name:
            return channel
    return None


def reasons(result):
    from collections import Counter
    return Counter(item["reason"] for item in result["stats"]["exclusions"])


def all_evidence_urls():
    urls = set()
    for record in build_verified()["results"]:
        urls.add((record.get("media") or {}).get("url") or "")
        urls.add(record.get("input_url") or "")
    for record in build_extra()["candidates"]:
        urls.add(record.get("url") or "")
        urls.add(record.get("input_url") or "")
    urls.discard("")
    return urls


# ---------------------------------------------------------------------------
# Baseline
# ---------------------------------------------------------------------------

def baseline_units(module):
    paths = make_fixture()
    try:
        result = generate(module, paths)
        channels = result["channels"]
        js = result["js"]
        markdown = result["markdown"]
        evidence = all_evidence_urls()

        check(js.startswith("/* ============================================================"),
              "js: шапка генератора")
        check("window.ORBIT_CHANNELS_EXTRA = [" in js,
              "js: ORBIT_CHANNELS_EXTRA объявлен")
        check("window.ORBIT_CHANNEL_STREAMS = {" in js,
              "js: карта кандидатов объявлена")
        check("const " not in js and "let " not in js and "=>" not in js
              and "`" not in js, "js: только ES5 (var/function, без шаблонов)")
        check("'mse'" not in js, "js: MSE нигде не назначается")

        ids = [channel["id"] for channel in channels]
        check(ids == [f"x-{index}" for index in range(1, len(channels) + 1)],
              "ids: x-1..x-N без пропусков", ids[:5])
        check(all(channel["category"] in module.CATEGORY_ORDER
                  for channel in channels), "schema: категория из таксономии")
        check(all(isinstance(channel["streams"], dict) and channel["streams"]
                  for channel in channels), "schema: streams непусты")
        check(all(key.isdigit() for channel in channels
                  for key in channel["streams"]), "schema: ключи качества числовые")
        check(all(url.startswith("http")
                  for channel in channels
                  for url in list(channel["streams"].values()) + channel["alt"]),
              "schema: все адреса — http(s)")
        check(all(channel["group"] for channel in channels),
              "schema: group заполнен для UI")

        one = channel_named(result, "Канал Один")
        check(one is not None, "имена: имя восстановлено из отчёта по URL")
        if one:
            check(set(one["streams"]) == {"1080", "720", "576"},
                  "группировка: один канал — три качества", one["streams"])
            check(one["category"] == "news",
                  "категория: подсказка extra-прохода (news)")
            check(one["streams"]["1080"] == "https://extra.example/one/1080.m3u8",
                  "ранжирование: 1080 из extra стал primary")
            check(one["streams"]["720"] == "https://cdn.example/one/720.m3u8",
                  "качество: из probe resolution, не из имени")
        news = channel_named(result, "Новости 24")
        check(news is not None and news["category"] == "news",
              "категория: правило news")
        kids = channel_named(result, "Детский Мир")
        check(kids is not None and kids["category"] == "kids",
              "категория: правило kids")
        series = channel_named(result, "Пятница")
        check(series is not None and series["category"] == "series",
              "категория: явное переопределение series")
        extra_kids = channel_named(result, "Детский Плюс")
        check(extra_kids is not None and extra_kids["category"] == "kids",
              "категория: подсказка extra-прохода (kids)")
        token = channel_named(result, "Токен ТВ")
        check(token is not None and token["category"] == "other",
              "категория: amber-токен импортирован и категоризирован")

        duplicate_names = [channel["name"] for channel in channels
                           if channel["name"] in ("Дубликат А", "Дубликат Б")]
        check(len(duplicate_names) == 1, "дедуп URL: два имени на один URL — "
              "один канал", duplicate_names)
        check(len(result["stats"]["duplicate_urls"]) == 1,
              "дедуп URL: решение зафиксировано в статистике")

        mixed = channel_named(result, "Смешанный")
        check(mixed is not None and mixed.get("engine", "") == "",
              "engine: H.264 primary не получает native")
        if mixed:
            hevc_url = "https://cdn.example/mix/hevc-1080.m3u8"
            check(hevc_url not in mixed["alt"],
                  "alt: HEVC не подставлен в MSE-канал")
            map_urls = [entry["url"] for entry in
                        result["candidate_map"][mixed["id"]]]
            check(hevc_url in map_urls,
                  "карта: HEVC-кандидат доступен резолверу с codecs")
        hevc_channel = channel_named(result, "Тест HEVC")
        check(hevc_channel is not None and hevc_channel["engine"] == "native",
              "engine: HEVC-only помечен native")
        mp2_channel = channel_named(result, "Тест MP2")
        check(mp2_channel is not None and mp2_channel["engine"] == "native",
              "engine: MP2-only помечен native")
        check(all(channel.get("engine") != "mse" for channel in channels),
              "engine: ни один канал не помечен mse")

        check(set(result["candidate_map"]) == set(ids),
              "карта: ключи совпадают с id каналов")
        map_urls = {entry["url"] for entries in result["candidate_map"].values()
                    for entry in entries}
        check(map_urls <= evidence, "карта: нет URL вне доказательств")
        emitted = {url for channel in channels
                   for url in list(channel["streams"].values()) + channel["alt"]}
        check(emitted <= evidence, "js: нет придуманных URL")

        counts = reasons(result)
        check(counts["not_ok"] == 1, "исключения: red/unprobed", counts["not_ok"])
        check(counts["red_tier"] == 1, "исключения: red tier", counts["red_tier"])
        check(counts["existing_channel_name"] >= 2,
              "исключения: имя из channels.js (НТВ, DW)")
        check(counts["existing_channel_url"] == 1,
              "исключения: URL из channels.js")
        check(counts["masked_url"] == 1, "исключения: маскированный токен")
        check(counts["blocked_placeholder"] == 1, "исключения: blocked-заглушка")
        check(counts["ntv_cdn_stall_family"] == 1,
              "исключения: семейство cdn.ntv.ru")
        check(counts["no_channel_name"] == 1, "исключения: нет имени канала")
        check("trt_world_emulator_reject" in counts,
              "исключения: TRT World (эмулятор)")
        check(counts["incompatible_tier"] == 1,
              "исключения: incompatible из extra-прохода")
        check(channel_named(result, "Несовместимый") is None,
              "extra: incompatible не импортирован")

        check("## Exclusions" in markdown and "## Dedupe decisions" in markdown,
              "markdown: разделы исключений и дедупа")
        check("native" in markdown.lower(), "markdown: native-политика описана")

        result2 = generate(module, paths)
        check(result2["js"] == js and result2["markdown"] == markdown,
              "детерминизм: повторный запуск даёт те же байты")
        check(result2["channels"] == channels,
              "детерминизм: тот же ростер и порядок")
    finally:
        shutil.rmtree(paths["root"], ignore_errors=True)


# ---------------------------------------------------------------------------
# Саботаж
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


def sabotage_units(module):
    with open(SOURCE, encoding="utf-8") as handle:
        source = handle.read()
    paths = make_fixture()

    def result_of(mutated_module):
        return generate(mutated_module, paths)

    mutations = [
        (
            "ntv_cdn: семейство пропущено",
            'if is_ntv_family(url) or is_ntv_family(candidate["input_url"]):',
            "if False:",
            lambda mod: "ntv_cdn_stall_family" in reasons(result_of(mod)),
        ),
        (
            "masked: токен пропущен",
            'if is_masked_url(url) or is_masked_url(candidate["input_url"]):',
            "if False:",
            lambda mod: "masked_url" in reasons(result_of(mod)),
        ),
        (
            "blocked: заглушка пропущена",
            'if is_blocked_media(url):',
            "if False:",
            lambda mod: "blocked_placeholder" in reasons(result_of(mod)),
        ),
        (
            "trt: исключение эмулятора пропущено",
            'if canonical_identity(name)[0] == canonical_identity("TRT World")[0]:',
            "if False:",
            lambda mod: channel_named(result_of(mod), "TRT World") is None,
        ),
        (
            "native: MP2 перестал быть native_only",
            'return codecs.get("audio") in ("mp2", "mp1")',
            "return False",
            lambda mod: (channel_named(result_of(mod), "Тест MP2") or {})
            .get("engine") == "native",
        ),
        (
            "engine: native-проверка отключена",
            "if ranked and (all(item[\"native_only\"] for item in ranked)\n"
            "                       or any(item[\"native_only\"] for item in primary_items)):",
            "if False:",
            lambda mod: any(channel.get("engine") == "native"
                            for channel in result_of(mod)["channels"]),
        ),
        (
            "дедуп URL: одинаковые адреса не схлопнуты",
            "if identity in seen_urls:",
            "if False:",
            lambda mod: len([name for name in
                             (channel["name"] for channel in
                              result_of(mod)["channels"])
                             if name in ("Дубликат А", "Дубликат Б")]) == 1,
        ),
        (
            "категория: переопределение потеряно",
            "override = CATEGORY_BY_KEY.get(canonical) or CATEGORY_BY_KEY.get(key)",
            "override = None",
            lambda mod: (channel_named(result_of(mod), "Пятница") or {})
            .get("category") == "series",
        ),
        (
            "качество: probe resolution проигнорирован",
            "        if 200 <= height <= 2160:\n"
            "            return str(height)\n"
            "    if isinstance(resolution, str):",
            "        if 200 <= height <= 2160:\n"
            "            return \"0\"\n"
            "    if isinstance(resolution, str):",
            lambda mod: "720" in (channel_named(result_of(mod), "Канал Один")
                                  or {}).get("streams", {}),
        ),
        (
            "имя: хвостовое качество не срезано",
            "text = TRAILING_QUALITY_RE.sub(\"\", text)",
            "text = text",
            lambda mod: not any(channel["name"].endswith("720p")
                                for channel in result_of(mod)["channels"]),
        ),
        (
            "карта: URL кандидата потерян",
            '"url": item["url"],',
            '"url": "",',
            lambda mod: all(entry["url"].startswith("http")
                            for entries in result_of(mod)["candidate_map"].values()
                            for entry in entries),
        ),
    ]

    passed_all = True
    tmp = tempfile.mkdtemp(prefix="channels-import-sabotage-")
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
                baseline_ok = bool(predicate(module))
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
                mutated_module = load_module_from_source(
                    mutated, f"import_channels_mut_{index}", tmp)
                mutated_ok = bool(predicate(mutated_module))
            except Exception:  # noqa: BLE001 — падение мутанта = саботаж сработал
                mutated_ok = False
            ok = not mutated_ok
            print(f"SELF-TEST {'PASS' if ok else 'FAIL'}: {label} "
                  f"({'мутация уронила тест' if ok else 'мутация прошла незамеченной'})")
            passed_all = passed_all and ok
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
        shutil.rmtree(paths["root"], ignore_errors=True)
    return passed_all


def self_test():
    global CHECKS, FAILED, FAILED_LABELS
    module = import_channels()
    baseline_units(module)
    print()
    sabotage_ok = sabotage_units(module)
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
        print("использование: python -I tests/test_channels_import.py --self-test")
        return 2
    return 0 if self_test() else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
