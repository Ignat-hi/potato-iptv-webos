#!/usr/bin/env python3
"""
tests/test_ipk.py — структурная проверка собранного .ipk.

Проверяем ровно то, из-за чего телевизор отказывается ставить пакет:

  1. ar-контейнер: магия, порядок и имена членов, ширина полей заголовка,
     чётность членов, debian-binary == "2.0\\n".
  2. control: поля, которые пишет упаковщик LG (lib/package.js,
     createControlFile), включая webOS-Package-Format-Version.
  3. data.tar.gz: ВСЕ пути под ./usr/palm/applications/<appId>/, appinfo.json
     лежит там же и его id совпадает с каталогом.
  4. Состав: число файлов в пакете равно числу файлов приложения на диске.

Запуск (зависимостей нет):
    python tests/test_ipk.py                       # dist/com.orbit.iptv_0.1.0_all.ipk
    python tests/test_ipk.py path/to/other.ipk     # конкретный файл
    python tests/test_ipk.py --self-test           # плюс проверка, что тест ловит
                                                   # регрессию: собирает «плоский» пакет
                                                   # и требует FAIL на нём
Код выхода 1 при любом FAIL.
"""

import contextlib
import gzip
import io
import json
import os
import shutil
import sys
import tarfile
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST_IPK = os.path.join(ROOT, "dist", "com.orbit.iptv_0.1.0_all.ipk")
APP_PREFIX = "usr/palm/applications"

REQUIRED_CONTROL = [
    "Package", "Version", "Section", "Priority", "Architecture",
    "Installed-Size", "Maintainer", "Description",
    "webOS-Package-Format-Version", "webOS-Packager-Version",
]

AR_HEADER_LEN = 60
AR_FIELDS = [("name", 16), ("mtime", 12), ("uid", 6), ("gid", 6), ("mode", 8), ("size", 10)]

CHECKS = 0
FAILED = 0


def use_utf8_output():
    """Кириллица в консоли Windows (cp1252) не должна ронять тест — как в build_ipk.out()."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            with contextlib.suppress(ValueError):
                reconfigure(encoding="utf-8", errors="replace")


use_utf8_output()


def check(ok, label, detail=""):
    global CHECKS, FAILED
    CHECKS += 1
    number = f"{CHECKS:02d}"
    if ok:
        print(f"PASS {number} {label}")
    else:
        FAILED += 1
        tail = f"  -- {detail}" if detail else ""
        print(f"FAIL {number} {label}{tail}")
    return ok


def parse_ar(path):
    """-> (members, errors). members: [(name, data, header_fields)] в порядке файла."""
    errors = []
    with open(path, "rb") as fh:
        blob = fh.read()

    if blob[:8] != b"!<arch>\n":
        return [], ["нет магии !<arch>\\n (файл не ar-архив)"]

    members = []
    pos = 8
    while pos < len(blob):
        if len(blob) - pos < AR_HEADER_LEN:
            errors.append(f"обрезанный заголовок члена на смещении {pos}")
            break
        header = blob[pos:pos + AR_HEADER_LEN]
        pos += AR_HEADER_LEN

        if header[58:60] != b"`\n":
            errors.append(f"член #{len(members) + 1}: нет терминатора `\\n")

        off = 0
        fields = {}
        for field_name, width in AR_FIELDS:
            fields[field_name] = header[off:off + width]
            off += width

        name = fields["name"].decode("ascii", "replace").strip()
        try:
            size = int(fields["size"].decode("ascii").strip())
        except ValueError:
            errors.append(f"член {name!r}: поле size не число ({fields['size']!r})")
            break

        data = blob[pos:pos + size]
        if len(data) != size:
            errors.append(f"член {name!r}: объявлено {size} байт, есть {len(data)}")
        pos += size
        if size % 2:  # член выровнен на чётную длину
            pos += 1

        members.append((name, data, fields))

    return members, errors


def read_tar(members, member_name):
    """-> [(name, type, body)] для указанного tar.gz-члена."""
    for name, data, _fields in members:
        if name == member_name:
            raw = gzip.decompress(data)
            out = []
            with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
                for entry in tar.getmembers():
                    body = b""
                    if entry.isfile():
                        handle = tar.extractfile(entry)
                        if handle is not None:
                            body = handle.read()
                    out.append((entry.name, entry.type, body))
            return out
    return []


def control_fields(members):
    """Текст ./control -> dict полей и сам текст."""
    control = read_tar(members, "control.tar.gz")
    names = [c[0] for c in control]
    text = ""
    for name, _type, body in control:
        if name.lstrip("./") == "control":
            text = body.decode("utf-8", "replace")
    fields = {}
    for line in text.splitlines():
        if ":" in line:
            key, value = line.split(":", 1)
            fields[key.strip()] = value.strip()
    return fields, text, names


def import_builder():
    """build_ipk из tools/ — пакета tools в sys.path нет, поэтому импорт по пути."""
    tools_dir = os.path.join(ROOT, "tools")
    if tools_dir not in sys.path:
        sys.path.insert(0, tools_dir)
    import build_ipk  # type: ignore[import-not-found]

    return build_ipk


def validate(path):
    print(f"package: {path} ({os.path.getsize(path)} bytes)")

    members, errors = parse_ar(path)
    check(not errors, "ar-контейнер читается без ошибок", "; ".join(errors))
    names = [m[0] for m in members]
    check(names == ["debian-binary", "control.tar.gz", "data.tar.gz"],
          "порядок членов debian-binary, control.tar.gz, data.tar.gz", str(names))
    if not members:
        return

    # Поля заголовка ar заполняются слева (упаковщик LG: "0     ", "100644  ").
    header_ok = True
    for name, _data, fields in members:
        raw = {key: value.decode("ascii", "replace") for key, value in fields.items()}
        for key in ("uid", "gid", "mode", "size"):
            if not raw[key].startswith(raw[key].strip()):
                header_ok = False
        if raw["name"].strip() != name:
            header_ok = False
    check(header_ok, "поля заголовка ar выровнены влево (как в lib/package.js)")

    debian = [m[1] for m in members if m[0] == "debian-binary"]
    check(bool(debian) and debian[0] == b"2.0\n", "debian-binary == '2.0\\n'",
          repr(debian[0] if debian else None))

    fields, _text, control_names = control_fields(members)
    check(any(n.lstrip("./") == "control" for n in control_names),
          "control.tar.gz содержит ./control", str(control_names))

    missing = [key for key in REQUIRED_CONTROL if key not in fields]
    check(not missing, "control содержит все поля упаковщика LG",
          "нет: " + ", ".join(missing))
    check(fields.get("webOS-Package-Format-Version") == "2",
          "webOS-Package-Format-Version: 2",
          repr(fields.get("webOS-Package-Format-Version")))

    app_id = fields.get("Package", "")
    check(bool(app_id), "control: Package не пустой", repr(app_id))

    # ---- data.tar.gz: раскладка /usr/palm/applications/<id>/ ----
    data = read_tar(members, "data.tar.gz")
    entries = [d[0] for d in data]
    # tarfile срезает хвостовой '/' у каталогов — сравниваем без него.
    files = [d for d in data if d[1] != tarfile.DIRTYPE]

    expect_root = f"./{APP_PREFIX}/{app_id}/"
    root_dir = expect_root.rstrip("/")
    outside = [n for n in entries if n != root_dir and not n.startswith(expect_root)]
    check(not outside, f"все пути data.tar.gz под {expect_root}",
          "снаружи: " + ", ".join(outside[:5]))

    bad_paths = [n for n in entries if os.path.isabs(n) or ".." in n.split("/")]
    check(not bad_paths, "нет абсолютных путей и '..' в data.tar.gz",
          ", ".join(bad_paths[:5]))

    appinfo_name = f"./{APP_PREFIX}/{app_id}/appinfo.json"
    appinfo_body = [body for name, _type, body in files if name == appinfo_name]
    manifest = {}
    if check(bool(appinfo_body), f"appinfo.json лежит в {os.path.dirname(appinfo_name)}"):
        try:
            manifest = json.loads(appinfo_body[0].decode("utf-8"))
            check(manifest.get("id") == app_id, "id в appinfo.json совпадает с каталогом",
                  repr(manifest.get("id")))
        except ValueError as err:
            check(False, "appinfo.json парсится как JSON", str(err))

        # Пути из манифеста должны существовать ВНУТРИ пакета: забытый
        # assets/splash.png — это чёрный экран при запуске, без единой ошибки.
        shipped_names = {n for n, _t, _b in files}
        absent = []
        for key in ("icon", "largeIcon", "splashBackground", "bgImage", "imageForRecents"):
            value = manifest.get(key)
            if not isinstance(value, str) or not value or value.startswith("#"):
                continue
            rel = value.lstrip("./")
            if f"./{APP_PREFIX}/{app_id}/{rel}" not in shipped_names:
                absent.append(f"{key}={value}")
        check(not absent, "файлы из appinfo.json есть в пакете", ", ".join(absent))

    check(any(name == f"{expect_root}index.html" for name, _type, _body in files),
          "index.html лежит рядом с appinfo.json")

    # ---- состав: пакет == файлы приложения на диске ----
    shipped = sorted(n[len(expect_root):] for n, typ, _b in files
                     if typ != tarfile.DIRTYPE and n.startswith(expect_root))
    dirs_shipped = sorted(n[len(expect_root):] for n, typ, _b in data
                          if typ == tarfile.DIRTYPE and n.startswith(expect_root))
    on_disk = sorted(p for p in import_builder().walk_app_files() if not p.startswith("dist/"))
    check(shipped == on_disk, "состав пакета совпадает с файлами приложения",
          f"нет в пакете: {sorted(set(on_disk) - set(shipped))[:5]}; "
          f"лишние: {sorted(set(shipped) - set(on_disk))[:5]}")

    on_disk_dirs = sorted({os.path.dirname(p) for p in on_disk if "/" in p})
    check(dirs_shipped == on_disk_dirs, "записи каталогов покрывают все подкаталоги",
          f"нет: {sorted(set(on_disk_dirs) - set(dirs_shipped))[:5]}")

    # ---- содержимое: байты в пакете == байты в дереве ----
    # Совпадение имён ловит забытый файл, но не устаревший пакет: правка
    # js/app.js без пересборки прошла бы мимо всех проверок выше.
    compared = 0
    stale = []
    for name, typ, body in files:
        if typ == tarfile.DIRTYPE or not name.startswith(expect_root):
            continue
        rel = name[len(expect_root):]
        compared += 1
        try:
            with open(os.path.join(ROOT, rel.replace("/", os.sep)), "rb") as fh:
                if fh.read() != body:
                    stale.append(rel)
        except OSError:
            stale.append(rel)
    check(compared > 0 and not stale,
          "содержимое файлов в пакете совпадает с деревом проекта",
          f"сверено: {compared}; разошлось: {', '.join(stale[:5])}")


def build_flat_package(dst):
    """Собирает заведомо НЕПРАВИЛЬНЫЙ пакет: плоская раскладка data.tar.gz
    и control без webOS-полей — так выглядел dist/*.ipk до починки.
    Нужен, чтобы доказать: тест действительно ловит эту регрессию."""
    builder = import_builder()
    info = builder.read_appinfo()
    files = builder.walk_app_files()

    flat = []
    for rel in files:
        with open(os.path.join(ROOT, rel.replace("/", os.sep)), "rb") as fh:
            flat.append(("./" + rel, fh.read(), 0o644))

    data_buf = io.BytesIO()
    builder.tar_gz(flat, data_buf)

    flat_control = f"Package: {info['id']}\nVersion: 0\nArchitecture: all\n".encode()
    ctl_buf = io.BytesIO()
    builder.tar_gz([("./control", flat_control, 0o644)], ctl_buf)

    payload = bytearray(b"!<arch>\n")
    payload += builder.ar_member("debian-binary", b"2.0\n")
    payload += builder.ar_member("control.tar.gz", ctl_buf.getvalue())
    payload += builder.ar_member("data.tar.gz", data_buf.getvalue())
    with open(dst, "wb") as fh:
        fh.write(bytes(payload))
    return dst


def self_test():
    """Тест обязан ловить регрессию, и проверять он должен СВЕЖУЮ сборку,
    а не только уже лежащий в dist/ артефакт: если сборщик начнёт падать
    на своём же инварианте, старый .ipk всё равно прошёл бы проверку."""
    builder = import_builder()
    report = []
    global CHECKS, FAILED
    tmp = tempfile.mkdtemp(prefix="orbit-selftest-")
    try:
        before = FAILED
        fresh_path, _files = builder.build_ipk(os.path.join(tmp, "fresh"))
        validate(fresh_path)
        report.append(("свежая сборка штатным сборщиком", FAILED - before))

        before = FAILED
        validate(build_flat_package(os.path.join(tmp, "flat.ipk")))
        report.append(("плоская раскладка", FAILED - before))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    CHECKS = 0
    FAILED = 0

    ok = True
    for name, failures in report:
        if name == "свежая сборка штатным сборщиком":
            passed = failures == 0
        else:
            passed = failures > 0
        print(f"SELF-TEST {'PASS' if passed else 'FAIL'}: {name} ({failures} FAIL)")
        if not passed:
            ok = False
    return ok


def main(argv):
    ok = True
    if "--self-test" in argv:
        ok = self_test()

    args = [a for a in argv if not a.startswith("--")]
    path = args[0] if args else DIST_IPK
    if not os.path.exists(path):
        print(f"нет файла: {path}")
        return 1

    validate(path)
    print(f"\n{CHECKS} checks, {FAILED} failed")
    if FAILED:
        return 1
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
