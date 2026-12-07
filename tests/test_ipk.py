#!/usr/bin/env python3
"""
tests/test_ipk.py — структурная проверка собранного .ipk.

Проверяем ровно то, из-за чего телевизор отказывается ставить пакет:

  1. ar-контейнер: магия, порядок и имена членов, точные поля заголовка
     (uid/gid/mode/mtime/size, выравнивание влево, filler '\\n', отсутствие
     хвостовых байтов), debian-binary == "2.0\\n".
  2. control: поля, которые пишет упаковщик LG (lib/package.js,
     createControlFile), webOS-Package-Format-Version: 2, Version совпадает
     с appinfo.json, Installed-Size — сырые байты data.tar.gz (LG getFileSize
     суммирует st_size, а не KiB).
  3. data.tar.gz: все пути под usr/palm/applications/<appId>/ (файлы) и
     usr/palm/packages/<appId>/packageinfo.json; appinfo.json лежит в
     каталоге приложения, packageinfo.json {id,version,app} — как у ares;
     записи каталогов включают usr/, usr/palm/ и обе ветки.
  4. Состав: число файлов в пакете равно числу файлов приложения на диске,
     байты совпадают с деревом проекта.
  5. Битый ar/gzip даёт FAIL, а не traceback.

Префикс "./" в именах tar-членов не обязателен: наш сборщик его пишет,
ares-package (node-tar) — нет. Оба варианта нормализуются.

Запуск (зависимостей нет):
    python -I tests/test_ipk.py                       # dist/<id>_<version>_all.ipk из appinfo.json
    python -I tests/test_ipk.py path/to/other.ipk     # конкретный файл
    python -I tests/test_ipk.py --self-test           # плюс саботаж на каждый класс
                                                      # проверок: сборщик и тест обязаны
                                                      # ловить каждую регрессию
Код выхода 1 при любом FAIL.
"""

import contextlib
import gzip
import io
import json
import os
import re
import shutil
import sys
import tarfile
import tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

APP_PREFIX = "usr/palm/applications"
PKG_PREFIX = "usr/palm/packages"
SERVICES_PREFIX = "usr/palm/services"

REQUIRED_CONTROL = [
    "Package", "Version", "Section", "Priority", "Architecture",
    "Installed-Size", "Maintainer", "Description",
    "webOS-Package-Format-Version", "webOS-Packager-Version",
]

AR_HEADER_LEN = 60
AR_FIELDS = [("name", 16), ("mtime", 12), ("uid", 6), ("gid", 6), ("mode", 8), ("size", 10)]
AR_MODE = b"100644  "
AR_ZERO = b"0     "

# Метки проверок — константы, чтобы self-test ловил именно нужный класс,
# а не совпадение строки в тексте.
L_AR_READ = "ar-контейнер читается без ошибок"
L_AR_ORDER = "порядок членов debian-binary, control.tar.gz, data.tar.gz"
L_AR_HEADER = "поля заголовка ar: uid/gid/mode/mtime/size как у LG"
L_DEBIAN = "debian-binary == '2.0\\n'"
L_CONTROL_READ = "control.tar.gz распаковывается"
L_DATA_READ = "data.tar.gz распаковывается"
L_CONTROL_MEMBER = "control.tar.gz содержит control"
L_CONTROL_FIELDS = "control содержит все поля упаковщика LG"
L_CONTROL_FORMAT = "webOS-Package-Format-Version: 2"
L_CONTROL_PACKAGE = "control: Package совпадает с id из appinfo.json"
L_CONTROL_VERSION = "control: Version совпадает с версией appinfo.json"
L_INSTALLED = "control: Installed-Size равен сумме байт data.tar.gz"
L_LAYOUT = "все пути data.tar.gz под usr/palm/applications/<id>/ и usr/palm/packages/<id>/"
L_TRAVERSAL = "нет абсолютных путей и '..' в data.tar.gz"
L_APPINFO = "appinfo.json лежит в usr/palm/applications/<id>/"
L_APPINFO_ID = "id в appinfo.json совпадает с каталогом"
L_PKGINFO = "packageinfo.json лежит в usr/palm/packages/<id>/ и совпадает с control"
L_MANIFEST = "файлы из appinfo.json есть в пакете"
L_INDEX = "index.html лежит рядом с appinfo.json"
L_INDEX_REFS = "все script/link из index.html есть в пакете"
L_COMPOSITION = "состав пакета совпадает с файлами приложения"
L_DIRS = "записи каталогов покрывают usr/… и все подкаталоги"
L_CONTENT = "содержимое файлов в пакете совпадает с деревом проекта"
L_SERVICE_COMPOSITION = "файлы сервисов в пакете совпадают с services/"
L_SERVICE_CONTENT = "содержимое файлов сервисов совпадает с деревом проекта"
L_SERVICE_MODE = "у файлов сервисов режим 0644, у bin/ и libexec/ — 0755"

# src/href, но не data-src/ng-src (перед именем атрибута не должно быть
# буквы/дефиса). Значение — до кавычки.
REF_RE = re.compile(r"""(?<![\w-])(?:src|href)\s*=\s*["']([^"']+)["']""")
# mailto:, data:, javascript:, http(s): — внешние ссылки, их в пакете не ищем.
SCHEME_RE = re.compile(r"^[a-zA-Z][a-zA-Z0-9+.\-]*:")

CHECKS = 0
FAILED = 0
FAILED_LABELS = []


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
        FAILED_LABELS.append(label)
        tail = f"  -- {detail}" if detail else ""
        print(f"FAIL {number} {label}{tail}")
    return ok


def norm(name):
    """tarfile отдаёт имя как в архиве: наш сборщик пишет './usr/...',
    ares-package — 'usr/...'. Оба варианта валидны; сравниваем без './'."""
    return name[2:] if name.startswith("./") else name


def import_builder():
    """build_ipk из tools/ — пакета tools в sys.path нет, поэтому импорт по пути."""
    tools_dir = os.path.join(ROOT, "tools")
    if tools_dir not in sys.path:
        sys.path.insert(0, tools_dir)
    import build_ipk  # type: ignore[import-not-found]

    return build_ipk


def default_ipk_path():
    """Имя пакета строит сам сборщик — иначе бамп версии/переименование ломает тест."""
    try:
        builder = import_builder()
        info = builder.read_appinfo()
        return os.path.join(ROOT, "dist", builder.ipk_name(info["id"], info["version"]))
    except (OSError, ValueError, SystemExit, ImportError):
        return os.path.join(ROOT, "dist", "com.orbit.iptv_0.0.1_all.ipk")


DIST_IPK = default_ipk_path()


def disk_appinfo():
    """appinfo.json из дерева проекта: эталон для Version/Package."""
    try:
        with open(os.path.join(ROOT, "appinfo.json"), encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError):
        return {}


def parse_ar(path):
    """-> (members, errors). members: [{'name','size','data','fields'}] в порядке файла.

    Проверяет и то, что не видно из полей: терминатор заголовка, filler
    нечётных членов и отсутствие хвостовых байтов после последнего члена.
    """
    with open(path, "rb") as fh:
        blob = fh.read()

    if blob[:8] != b"!<arch>\n":
        return [], ["нет магии !<arch>\\n (файл не ar-архив)"]

    members = []
    errors = []
    pos = 8
    broken = False
    while pos < len(blob):
        if len(blob) - pos < AR_HEADER_LEN:
            errors.append(f"обрезанный заголовок члена на смещении {pos}")
            broken = True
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

        try:
            name = fields["name"].decode("ascii").strip()
            size = int(fields["size"].decode("ascii").strip())
        except (UnicodeDecodeError, ValueError):
            errors.append(f"член #{len(members) + 1}: имя или size не ASCII-число")
            broken = True
            break

        data = blob[pos:pos + size]
        if len(data) != size:
            errors.append(f"член {name!r}: объявлено {size} байт, есть {len(data)}")
        pos += size
        if size % 2:  # член выровнен на чётную длину filler-байтом
            if blob[pos:pos + 1] != b"\n":
                errors.append(f"член {name!r}: filler не '\\n'")
            pos += 1

        members.append({"name": name, "size": size, "data": data, "fields": fields})

    if not broken and pos < len(blob):
        errors.append(f"лишние байты после последнего члена: {len(blob) - pos}")

    return members, errors


def read_tar(members, member_name):
    """-> (entries, error). entries: [(name, type, body)].

    Битый gzip/tar — это FAIL соответствующей проверки, а не traceback:
    иначе одна испорченная сборка обрывает весь тест на середине.
    """
    for member in members:
        if member["name"] != member_name:
            continue
        try:
            raw = gzip.decompress(member["data"])
            entries = []
            with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
                for entry in tar.getmembers():
                    body = b""
                    if entry.isfile():
                        handle = tar.extractfile(entry)
                        if handle is not None:
                            body = handle.read()
                    entries.append((entry.name, entry.type, body))
            return entries, None
        except Exception as err:  # noqa: BLE001 — любое повреждение обязано стать FAIL
            return [], f"{type(err).__name__}: {err}"
    return [], f"член {member_name} не найден"


def tar_modes(members, member_name):
    """{path: mode & 0o777} для файлов внутри tar-члена. Режим нужен
    сервисам: JS/JSON — 0644, будущие бинарники в bin/ — 0755."""
    for member in members:
        if member["name"] != member_name:
            continue
        try:
            raw = gzip.decompress(member["data"])
            modes = {}
            with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
                for entry in tar.getmembers():
                    if entry.isfile():
                        modes[norm(entry.name)] = entry.mode & 0o777
            return modes
        except Exception:  # noqa: BLE001 — битый tar уже ловится отдельной проверкой
            return {}
    return {}


def control_fields(entries):
    """Текст control -> dict полей. Строки-продолжения (с пробела) не поля."""
    text = ""
    for name, _typ, body in entries:
        if norm(name) == "control":
            text = body.decode("utf-8", "replace")
    fields = {}
    for line in text.splitlines():
        if line.startswith(" "):
            continue
        if ":" in line:
            key, value = line.split(":", 1)
            fields[key.strip()] = value.strip()
    return fields


def check_ar_fields(members):
    """Точные поля заголовка: LG пишет name/mtime/size влево, uid/gid ровно
    '0     ', mode '100644  ' (arFileHeader в lib/package.js)."""
    problems = []
    for member in members:
        name, size, fields = member["name"], member["size"], member["fields"]
        expected = {
            "name": (name.encode("ascii") + b" " * 16)[:16],
            "uid": AR_ZERO,
            "gid": AR_ZERO,
            "mode": AR_MODE,
            "size": (str(size).encode("ascii") + b" " * 10)[:10],
        }
        for key, want in expected.items():
            if fields[key] != want:
                problems.append(f"{name}.{key}={fields[key]!r} != {want!r}")
        mtime = fields["mtime"]
        stamp = mtime.strip()
        if not stamp.isdigit() or mtime != (stamp + b" " * 12)[:12]:
            problems.append(f"{name}.mtime={mtime!r}")
    check(not problems, L_AR_HEADER, "; ".join(problems))


def local_refs(html):
    """Локальные пути из <script src>/<link href>. Внешние схемы, якоря и
    query/fragment отбрасываются; 'data-src' атрибутом не считается."""
    refs = []
    for ref in REF_RE.findall(html):
        ref = ref.strip()
        if not ref or ref.startswith("#") or ref.startswith("//"):
            continue
        if SCHEME_RE.match(ref):
            continue
        local = ref.split("#", 1)[0].split("?", 1)[0]
        if not local:
            continue
        refs.append(norm(local))
    return refs


def validate(path):
    print(f"package: {path} ({os.path.getsize(path)} bytes)")

    members, ar_errors = parse_ar(path)
    check(not ar_errors, L_AR_READ, "; ".join(ar_errors))
    names = [m["name"] for m in members]
    check(names == ["debian-binary", "control.tar.gz", "data.tar.gz"], L_AR_ORDER, str(names))
    if not members:
        return

    check_ar_fields(members)

    debian = [m["data"] for m in members if m["name"] == "debian-binary"]
    check(bool(debian) and debian[0] == b"2.0\n", L_DEBIAN, repr(debian[0] if debian else None))

    control_entries, control_err = read_tar(members, "control.tar.gz")
    data_entries, data_err = read_tar(members, "data.tar.gz")
    check(control_err is None, L_CONTROL_READ, control_err or "")
    check(data_err is None, L_DATA_READ, data_err or "")
    if control_err is not None or data_err is not None:
        return

    # ---- control ----
    control_names = [norm(e[0]) for e in control_entries]
    check("control" in control_names, L_CONTROL_MEMBER, str(control_names))

    fields = control_fields(control_entries)
    missing = [key for key in REQUIRED_CONTROL if key not in fields]
    check(not missing, L_CONTROL_FIELDS, "нет: " + ", ".join(missing))
    check(fields.get("webOS-Package-Format-Version") == "2", L_CONTROL_FORMAT,
          repr(fields.get("webOS-Package-Format-Version")))

    info = disk_appinfo()
    app_id = fields.get("Package") or info.get("id") or ""
    disk_id = info.get("id") or app_id
    check(bool(app_id) and app_id == info.get("id"), L_CONTROL_PACKAGE,
          f"Package={app_id!r}, appinfo.id={info.get('id')!r}")
    check(bool(fields.get("Version")) and fields.get("Version") == info.get("version"),
          L_CONTROL_VERSION, f"control={fields.get('Version')!r}, appinfo={info.get('version')!r}")

    # ---- data.tar.gz: раскладка /usr/palm/applications/<id>/ + packageinfo ----
    data_names = [norm(e[0]) for e in data_entries]
    file_entries = [e for e in data_entries if e[1] != tarfile.DIRTYPE]
    dir_entries = [e for e in data_entries if e[1] == tarfile.DIRTYPE]
    shipped_files = {norm(e[0]) for e in file_entries}

    file_bytes = sum(len(e[2]) for e in file_entries)
    installed = fields.get("Installed-Size", "")
    check(installed.isdigit() and int(installed) == file_bytes and file_bytes > 0,
          L_INSTALLED,
          f"control={installed!r}, сумма файлов data.tar.gz={file_bytes} (LG: байты, не KiB)")

    app_root = f"{APP_PREFIX}/{app_id}"
    pkg_root = f"{PKG_PREFIX}/{app_id}"
    # Сервисы ищем по id из appinfo.json на диске: поле Package в подделанном
    # control не должно превращать проверку сервисов в SystemExit.
    service_map = import_builder().walk_service_files(disk_id)
    ancestors = {"usr", "usr/palm", APP_PREFIX, PKG_PREFIX}
    outside = [
        name for name in data_names
        if name not in ancestors
        and not (name == app_root or name.startswith(app_root + "/"))
        and not (name == pkg_root or name.startswith(pkg_root + "/"))
        and not (name == SERVICES_PREFIX or name.startswith(SERVICES_PREFIX + "/"))
    ]
    check(not outside, L_LAYOUT, "снаружи: " + ", ".join(outside[:8]))

    bad_paths = [name for name in data_names if name.startswith("/") or ".." in name.split("/")]
    check(not bad_paths, L_TRAVERSAL, ", ".join(bad_paths[:5]))

    appinfo_name = f"{app_root}/appinfo.json"
    appinfo_bodies = [e[2] for e in file_entries if norm(e[0]) == appinfo_name]
    manifest = {}
    if check(bool(appinfo_bodies), L_APPINFO, f"нет {appinfo_name}"):
        try:
            manifest = json.loads(appinfo_bodies[0].decode("utf-8"))
        except ValueError as err:
            manifest = {}
            check(False, "appinfo.json парсится как JSON", str(err))
        if manifest:
            check(manifest.get("id") == app_id, L_APPINFO_ID, repr(manifest.get("id")))

            # Пути из манифеста должны существовать ВНУТРИ пакета: забытый
            # assets/splash.png — это чёрный экран при запуске, без единой ошибки.
            absent = []
            for key in ("icon", "largeIcon", "splashBackground", "bgImage", "imageForRecents"):
                value = manifest.get(key)
                if not isinstance(value, str) or not value or value.startswith("#"):
                    continue
                rel = norm(value)
                if rel.startswith("/") or ".." in rel.split("/"):
                    absent.append(f"{key}={value}")
                elif f"{app_root}/{rel}" not in shipped_files:
                    absent.append(f"{key}={value}")
            check(not absent, L_MANIFEST, ", ".join(absent))

    # packageinfo.json — то, что ares-package кладёт в /usr/palm/packages/<id>/.
    pkginfo_name = f"{pkg_root}/packageinfo.json"
    pkginfo_bodies = [e[2] for e in file_entries if norm(e[0]) == pkginfo_name]
    pkginfo_problems = []
    if not pkginfo_bodies:
        pkginfo_problems.append(f"нет {pkginfo_name}")
    else:
        try:
            meta = json.loads(pkginfo_bodies[0].decode("utf-8"))
        except ValueError as err:
            meta = None
            pkginfo_problems.append(f"не JSON: {err}")
        if meta is not None:
            if meta.get("id") != app_id:
                pkginfo_problems.append(f"id={meta.get('id')!r}")
            if meta.get("app") != app_id:
                pkginfo_problems.append(f"app={meta.get('app')!r}")
            if meta.get("version") != fields.get("Version"):
                pkginfo_problems.append(
                    f"version={meta.get('version')!r} != control {fields.get('Version')!r}")
    check(not pkginfo_problems, L_PKGINFO, "; ".join(pkginfo_problems))

    index_name = f"{app_root}/index.html"
    index_bodies = [e[2] for e in file_entries if norm(e[0]) == index_name]
    if check(bool(index_bodies), L_INDEX, f"нет {index_name}"):
        # Все локальные <script src> и <link href> обязаны быть в пакете:
        # забытый js-модуль иначе даёт белый экран без единой ошибки сборки.
        missing_refs = [
            ref for ref in local_refs(index_bodies[0].decode("utf-8", "replace"))
            if f"{app_root}/{ref}" not in shipped_files
        ]
        check(not missing_refs, L_INDEX_REFS, ", ".join(missing_refs[:8]))

    # ---- состав: пакет == файлы приложения на диске ----
    shipped = sorted(name[len(app_root) + 1:] for name in shipped_files
                     if name.startswith(app_root + "/"))
    on_disk = sorted(import_builder().walk_app_files())
    check(shipped == on_disk, L_COMPOSITION,
          f"нет в пакете: {sorted(set(on_disk) - set(shipped))[:5]}; "
          f"лишние: {sorted(set(shipped) - set(on_disk))[:5]}")

    shipped_dirs = {norm(e[0]) for e in dir_entries}
    expected_dirs = {"usr", "usr/palm", APP_PREFIX, PKG_PREFIX, app_root, pkg_root}
    for rel in on_disk:
        cur = app_root
        for part in rel.split("/")[:-1]:
            cur = cur + "/" + part
            expected_dirs.add(cur)
    if service_map:
        expected_dirs.add(SERVICES_PREFIX)
    service_expected = set()
    for svc_name, svc_files in service_map.items():
        svc_root = f"{SERVICES_PREFIX}/{svc_name}"
        expected_dirs.add(svc_root)
        for rel in svc_files:
            service_expected.add(f"{svc_root}/{rel}")
            cur = svc_root
            for part in rel.split("/")[:-1]:
                cur = cur + "/" + part
                expected_dirs.add(cur)
    check(shipped_dirs == expected_dirs, L_DIRS,
          f"нет: {sorted(expected_dirs - shipped_dirs)[:5]}; "
          f"лишние: {sorted(shipped_dirs - expected_dirs)[:5]}")

    # ---- содержимое: байты в пакете == байты в дереве ----
    # Совпадение имён ловит забытый файл, но не устаревший пакет: правка
    # js/app.js без пересборки прошла бы мимо всех проверок выше.
    compared = 0
    stale = []
    for name, _typ, body in file_entries:
        rel_name = norm(name)
        if not rel_name.startswith(app_root + "/"):
            continue
        rel = rel_name[len(app_root) + 1:]
        compared += 1
        try:
            with open(os.path.join(ROOT, rel.replace("/", os.sep)), "rb") as fh:
                if fh.read() != body:
                    stale.append(rel)
        except OSError:
            stale.append(rel)
    check(compared > 0 and not stale, L_CONTENT,
          f"сверено: {compared}; разошлось: {', '.join(stale[:5])}")

    # ---- сервисы: usr/palm/services/<name>/ == services/<name>/ ----
    service_shipped = {name for name in shipped_files
                       if name.startswith(SERVICES_PREFIX + "/")}
    check(service_shipped == service_expected, L_SERVICE_COMPOSITION,
          f"нет в пакете: {sorted(service_expected - service_shipped)[:5]}; "
          f"лишние: {sorted(service_shipped - service_expected)[:5]}")

    service_stale = []
    service_compared = 0
    for svc_name, svc_files in service_map.items():
        for rel in svc_files:
            arcname = f"{SERVICES_PREFIX}/{svc_name}/{rel}"
            bodies = [e[2] for e in file_entries if norm(e[0]) == arcname]
            service_compared += 1
            if not bodies:
                service_stale.append(arcname + " (нет)")
                continue
            disk = os.path.join(ROOT, "services", svc_name, rel.replace("/", os.sep))
            try:
                with open(disk, "rb") as fh:
                    if fh.read() != bodies[0]:
                        service_stale.append(arcname)
            except OSError:
                service_stale.append(arcname)
    check(service_compared == len(service_expected) and not service_stale,
          L_SERVICE_CONTENT,
          f"сверено: {service_compared}; разошлось: {', '.join(service_stale[:5])}")

    data_modes = tar_modes(members, "data.tar.gz")
    mode_problems = []
    for svc_name, svc_files in service_map.items():
        for rel in svc_files:
            arcname = f"{SERVICES_PREFIX}/{svc_name}/{rel}"
            want = 0o755 if rel.startswith(("bin/", "libexec/")) else 0o644
            got = data_modes.get(arcname)
            if got != want:
                mode_problems.append(f"{arcname}: {oct(got) if got is not None else 'нет'} != {oct(want)}")
    check(not mode_problems, L_SERVICE_MODE, "; ".join(mode_problems[:5]))


# ---------------------------------------------------------------------------
# Само-тест: на каждый класс проверок — заведомо испорченный пакет, который
# ОБЯЗАН дать FAIL именно этой проверки. Зелёный тест, который ничего не
# проверяет, — дефект (docs/PORTING.md, §8).
# ---------------------------------------------------------------------------

def _ar_parts(path):
    members, errors = parse_ar(path)
    if errors:
        raise RuntimeError(f"эталонный пакет не читается: {errors}")
    return {m["name"]: m["data"] for m in members}


def _untar(gz_bytes):
    """tar.gz -> [(name, body|None, mode)] с сохранением имён как в архиве."""
    raw = gzip.decompress(gz_bytes)
    entries = []
    with tarfile.open(fileobj=io.BytesIO(raw), mode="r:") as tar:
        for entry in tar.getmembers():
            body = None
            if entry.isfile():
                handle = tar.extractfile(entry)
                body = handle.read() if handle is not None else b""
            entries.append((entry.name, body, entry.mode))
    return entries


def _retar(entries):
    buf = io.BytesIO()
    import_builder().tar_gz(entries, buf)
    return buf.getvalue()


def _repack(dst, control_gz, data_gz):
    builder = import_builder()
    payload = bytearray(b"!<arch>\n")
    payload += builder.ar_member("debian-binary", b"2.0\n")
    payload += builder.ar_member("control.tar.gz", control_gz)
    payload += builder.ar_member("data.tar.gz", data_gz)
    with open(dst, "wb") as fh:
        fh.write(bytes(payload))
    return dst


def _set_control(text, key, value):
    lines = text.splitlines()
    for i, line in enumerate(lines):
        if line.startswith(key + ":"):
            lines[i] = f"{key}: {value}"
    return "\n".join(lines) + "\n"


def _drop_control_line(text, key):
    return "\n".join(line for line in text.splitlines() if not line.startswith(key + ":")) + "\n"


def _run_case(label, path, expect_fail):
    """validate() на пакете; ожидаем конкретные FAIL-метки (или их отсутствие)."""
    global CHECKS, FAILED, FAILED_LABELS
    CHECKS = 0
    FAILED = 0
    FAILED_LABELS = []
    captured = io.StringIO()
    try:
        with contextlib.redirect_stdout(captured):
            validate(path)
    except Exception as err:  # noqa: BLE001 — traceback на битом пакете = провал self-test
        print(f"SELF-TEST FAIL: {label} (исключение {type(err).__name__}: {err})")
        print(captured.getvalue())
        return False

    failed = list(FAILED_LABELS)
    if not expect_fail:
        passed = not failed
        detail = "0 FAIL" if passed else "неожиданные FAIL: " + "; ".join(failed)
    else:
        missing = [wanted for wanted in expect_fail if wanted not in failed]
        passed = not missing
        detail = ("поймано: " + ", ".join(sorted(set(failed)))) if passed \
            else ("не поймано: " + ", ".join(missing))
    print(f"SELF-TEST {'PASS' if passed else 'FAIL'}: {label} ({detail})")
    if not passed:
        print(captured.getvalue())
    return passed


def _builder_units(builder, tmp):
    """Сборщик: правила LG для id/version, containment, ASCII, симлинки.

    read_appinfo()/walk_app_files() проверяются на временном ROOT — дерево
    репозитория при этом не трогается.
    """
    problems = []
    for value in ("com.orbit.iptv", "a", "pt.1.2-x"):
        if not builder.valid_app_id(value):
            problems.append(f"id {value!r} отвергнут")
    for value in ("", "../evil", "/abs", "Com.Orbit", "com_orbit", "com/orbit", "com orbit"):
        if builder.valid_app_id(value):
            problems.append(f"id {value!r} принят")
    for value in ("0.2.0", "10.0.0", "0.0.1"):
        if not builder.valid_version(value):
            problems.append(f"version {value!r} отвергнута")
    for value in ("9.9", "1.0", "v1.0.0", "01.0.0", "1.0.0.0", ""):
        if builder.valid_version(value):
            problems.append(f"version {value!r} принята")
    try:
        builder.output_path(tmp, "../evil", "0.2.0")
        problems.append("output_path принял ../evil")
    except SystemExit:
        pass
    try:
        builder.require_ascii("assets/нтв.png")
        problems.append("не-ASCII имя принято")
    except SystemExit:
        pass

    saved_root = builder.ROOT
    try:
        # appinfo.json с id/version вне правил LG не должен доходить до tar.
        fake = os.path.join(tmp, "evil-appinfo")
        os.makedirs(fake, exist_ok=True)
        builder.ROOT = fake
        for bad in ({"id": "../evil", "version": "0.2.0"},
                    {"id": "Com.Orbit", "version": "0.2.0"},
                    {"id": "com.orbit.iptv", "version": "9.9"}):
            with open(os.path.join(fake, "appinfo.json"), "w", encoding="utf-8") as fh:
                json.dump(bad, fh)
            try:
                builder.read_appinfo()
                problems.append(f"read_appinfo принял {bad}")
            except SystemExit:
                pass

        # Не-ASCII имя файла в дереве приложения — отказ с путём.
        bad_root = os.path.join(tmp, "nonascii-root")
        os.makedirs(bad_root, exist_ok=True)
        with open(os.path.join(bad_root, "файл.js"), "wb") as fh:
            fh.write(b"// non-ascii\n")
        builder.ROOT = bad_root
        try:
            builder.walk_app_files()
            problems.append("не-ASCII имя в дереве принято")
        except SystemExit:
            pass

        # Симлинк в дереве приложения — отказ, а не молчаливая потеря файла.
        sym_root = os.path.join(tmp, "symlink-root")
        os.makedirs(sym_root, exist_ok=True)
        target = os.path.join(tmp, "link-target.js")
        with open(target, "wb") as fh:
            fh.write(b"// target\n")
        try:
            os.symlink(target, os.path.join(sym_root, "link.js"))
        except (OSError, NotImplementedError):
            print("SELF-TEST SKIP: симлинки недоступны без прав Windows")
        else:
            builder.ROOT = sym_root
            try:
                builder.walk_app_files()
                problems.append("симлинк принят")
            except SystemExit:
                pass

        # Режимы файлов сервиса: JS/JSON — 0644, будущие бинарники — 0755.
        if builder.service_file_mode("main.js") != 0o644:
            problems.append("service_file_mode(main.js) != 0644")
        if builder.service_file_mode("lib/core.js") != 0o644:
            problems.append("service_file_mode(lib/core.js) != 0644")
        if builder.service_file_mode("bin/orbit-helper") != 0o755:
            problems.append("service_file_mode(bin/...) != 0755")

        # Дерево сервисов: корректный сервис находится, чужое имя отвергается.
        svc_root_dir = os.path.join(tmp, "service-root")
        good_svc = os.path.join(svc_root_dir, "services", "com.orbit.iptv.relay")
        os.makedirs(good_svc, exist_ok=True)
        with open(os.path.join(good_svc, "package.json"), "w", encoding="utf-8") as fh:
            json.dump({"name": "com.orbit.iptv.relay", "main": "main.js"}, fh)
        with open(os.path.join(good_svc, "services.json"), "w", encoding="utf-8") as fh:
            json.dump({"id": "com.orbit.iptv.relay",
                       "services": [{"name": "com.orbit.iptv.relay"}]}, fh)
        with open(os.path.join(good_svc, "main.js"), "wb") as fh:
            fh.write(b"// main\n")
        builder.ROOT = svc_root_dir
        found = builder.walk_service_files("com.orbit.iptv")
        if found != {"com.orbit.iptv.relay": ["main.js", "package.json", "services.json"]}:
            problems.append(f"walk_service_files вернул {found!r}")

        bad_svc = os.path.join(svc_root_dir, "services", "org.other.relay")
        os.makedirs(bad_svc, exist_ok=True)
        for name, payload in (
            ("package.json", {"name": "org.other.relay", "main": "main.js"}),
            ("services.json", {"id": "org.other.relay",
                               "services": [{"name": "org.other.relay"}]}),
        ):
            with open(os.path.join(bad_svc, name), "w", encoding="utf-8") as fh:
                json.dump(payload, fh)
        with open(os.path.join(bad_svc, "main.js"), "wb") as fh:
            fh.write(b"// main\n")
        try:
            builder.walk_service_files("com.orbit.iptv")
            problems.append("сервис с чужим именем принят")
        except SystemExit:
            pass
    finally:
        builder.ROOT = saved_root

    ok = not problems
    print(f"SELF-TEST {'PASS' if ok else 'FAIL'}: валидации сборщика "
          f"({'; '.join(problems) if problems else 'ok'})")
    return ok


def _ref_units():
    """Разбор ссылок index.html: data-src не считается, query/fragment
    отбрасываются, внешние схемы и протокол-относительные ссылки пропускаются."""
    html = (
        '<script src="js/a.js"></script>'
        '<link href="css/b.css?v=1#x">'
        '<script src="./js/c.js"></script>'
        '<img data-src="assets/fake.png">'
        '<a href="mailto:x@y.z">'
        '<a href="https://example.com/x.js">'
        '<a href="#top">'
        '<script src="//cdn.example/x.js"></script>'
    )
    got = local_refs(html)
    want = ["js/a.js", "css/b.css", "js/c.js"]
    ok = got == want
    print(f"SELF-TEST {'PASS' if ok else 'FAIL'}: разбор ссылок index.html "
          f"({got!r})")
    return ok


def self_test():
    """Свежая сборка обязана проходить все проверки, а каждый испорченный
    вариант — падать именно на своей. Проверяем СВЕЖУЮ сборку, а не только
    уже лежащий в dist/ артефакт: если сборщик начнёт падать на своём же
    инварианте, старый .ipk всё равно прошёл бы проверку."""
    global CHECKS, FAILED, FAILED_LABELS
    builder = import_builder()
    info = builder.read_appinfo()
    app_id = info["id"]
    app_root = f"{APP_PREFIX}/{app_id}"
    pkg_root = f"{PKG_PREFIX}/{app_id}"

    tmp = tempfile.mkdtemp(prefix="orbit-selftest-")
    passed_all = True
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            fresh = builder.build_ipk(os.path.join(tmp, "fresh"))
        passed_all &= _run_case("свежая сборка штатным сборщиком", fresh, ())

        parts = _ar_parts(fresh)
        ctl_entries = _untar(parts["control.tar.gz"])
        data_entries = _untar(parts["data.tar.gz"])
        ctl_text = ""
        for name, body, _mode in ctl_entries:
            if norm(name) == "control":
                ctl_text = body.decode("utf-8")
        manifest = {}
        for name, body, _mode in data_entries:
            if norm(name) == f"{app_root}/appinfo.json":
                manifest = json.loads(body.decode("utf-8"))

        def write(name, control_gz, data_gz):
            return _repack(os.path.join(tmp, name), control_gz, data_gz)

        # 1. раскладка: плоский data.tar.gz
        flat_entries = []
        for rel in builder.walk_app_files():
            with open(os.path.join(ROOT, rel.replace("/", os.sep)), "rb") as fh:
                flat_entries.append(("./" + rel, fh.read(), 0o644))
        flat_data = _retar(flat_entries)
        flat_size = sum(len(body) for _n, body, _m in flat_entries)
        flat_ctl = _retar([("./control", builder.build_control(info, flat_size), 0o644)])
        passed_all &= _run_case("плоская раскладка data.tar.gz",
                                write("flat.ipk", flat_ctl, flat_data), (L_LAYOUT,))

        # 2. ar: обрезанный заголовок
        with open(fresh, "rb") as fh:
            fresh_blob = fh.read()
        broken_ar = os.path.join(tmp, "broken-ar.ipk")
        with open(broken_ar, "wb") as fh:
            fh.write(fresh_blob[:20])
        passed_all &= _run_case("обрезанный ar", broken_ar, (L_AR_READ, L_AR_ORDER))

        # 3. ar: точные поля заголовка (mode 100755 вместо 100644)
        bad_header = os.path.join(tmp, "bad-header.ipk")
        blob = bytearray(fresh_blob)
        blob[8 + 40:8 + 48] = b"100755  "
        with open(bad_header, "wb") as fh:
            fh.write(bytes(blob))
        passed_all &= _run_case("mode в ar-заголовке", bad_header, (L_AR_HEADER,))

        # 4. битый gzip в control / data
        passed_all &= _run_case("битый control.tar.gz",
                                write("bad-ctl.ipk", b"not a gzip stream", parts["data.tar.gz"]),
                                (L_CONTROL_READ,))
        passed_all &= _run_case("битый data.tar.gz",
                                write("bad-data.ipk", parts["control.tar.gz"], b"not a gzip stream"),
                                (L_DATA_READ,))

        # 5. ложные Version/Installed-Size в control
        bad_text = _set_control(_set_control(ctl_text, "Version", "9.9.9"),
                                "Installed-Size", "1")
        bad_ctl = _retar([("./control", bad_text.encode("utf-8"), 0o644)])
        passed_all &= _run_case("ложные Version и Installed-Size",
                                write("bad-values.ipk", bad_ctl, parts["data.tar.gz"]),
                                (L_CONTROL_VERSION, L_INSTALLED))

        # 5b. остальные классы control: debian-binary, поле, формат, член, Package
        bad_debian = bytearray(fresh_blob)
        bad_debian[8 + AR_HEADER_LEN:8 + AR_HEADER_LEN + 4] = b"3.0\n"
        bad_debian_path = os.path.join(tmp, "bad-debian.ipk")
        with open(bad_debian_path, "wb") as fh:
            fh.write(bytes(bad_debian))
        passed_all &= _run_case("debian-binary 3.0", bad_debian_path, (L_DEBIAN,))

        no_prio = _drop_control_line(ctl_text, "Priority")
        passed_all &= _run_case("control без Priority",
                                write("no-priority.ipk",
                                      _retar([("./control", no_prio.encode("utf-8"), 0o644)]),
                                      parts["data.tar.gz"]),
                                (L_CONTROL_FIELDS,))

        fmt3 = _set_control(ctl_text, "webOS-Package-Format-Version", "3")
        passed_all &= _run_case("webOS-Package-Format-Version: 3",
                                write("fmt3.ipk",
                                      _retar([("./control", fmt3.encode("utf-8"), 0o644)]),
                                      parts["data.tar.gz"]),
                                (L_CONTROL_FORMAT,))

        passed_all &= _run_case("control.tar.gz без control",
                                write("no-control.ipk", _retar([]), parts["data.tar.gz"]),
                                (L_CONTROL_MEMBER,))

        wrong_pkg = _set_control(ctl_text, "Package", "com.orbit.other")
        passed_all &= _run_case("Package не совпадает с appinfo.id",
                                write("wrong-package.ipk",
                                      _retar([("./control", wrong_pkg.encode("utf-8"), 0o644)]),
                                      parts["data.tar.gz"]),
                                (L_CONTROL_PACKAGE,))

        # 5c. путь с '..' внутри data.tar.gz
        traversal = list(data_entries) + [(f"./{app_root}/../evil.txt", b"evil\n", 0o644)]
        passed_all &= _run_case("путь с '..' в data.tar.gz",
                                write("traversal.ipk", parts["control.tar.gz"], _retar(traversal)),
                                (L_TRAVERSAL,))

        # 6. id в appinfo.json внутри пакета не совпадает с каталогом
        mutated = []
        for name, body, mode in data_entries:
            if norm(name) == f"{app_root}/appinfo.json":
                data = json.loads(body.decode("utf-8"))
                data["id"] = "com.orbit.other"
                body = json.dumps(data, indent=2).encode("utf-8")
            mutated.append((name, body, mode))
        passed_all &= _run_case("id в appinfo.json не совпадает",
                                write("bad-id.ipk", parts["control.tar.gz"], _retar(mutated)),
                                (L_APPINFO_ID,))

        # 7. нет packageinfo.json
        no_pkg = [e for e in data_entries if norm(e[0]) != f"{pkg_root}/packageinfo.json"]
        passed_all &= _run_case("нет packageinfo.json",
                                write("no-pkginfo.ipk", parts["control.tar.gz"], _retar(no_pkg)),
                                (L_PKGINFO,))

        # 8. packageinfo.json с чужой версией
        mutated = []
        for name, body, mode in data_entries:
            if norm(name) == f"{pkg_root}/packageinfo.json":
                data = json.loads(body.decode("utf-8"))
                data["version"] = "9.9.9"
                body = json.dumps(data, indent=2).encode("utf-8")
            mutated.append((name, body, mode))
        passed_all &= _run_case("packageinfo.json расходится с control",
                                write("bad-pkginfo.ipk", parts["control.tar.gz"], _retar(mutated)),
                                (L_PKGINFO,))

        # 9. нет записей usr/, usr/palm/, usr/palm/applications/, usr/palm/packages/
        no_anc = [e for e in data_entries
                  if norm(e[0]) not in {"usr", "usr/palm", APP_PREFIX, PKG_PREFIX}]
        passed_all &= _run_case("нет записей usr/…",
                                write("no-ancestors.ipk", parts["control.tar.gz"], _retar(no_anc)),
                                (L_DIRS,))

        # 10. файл из appinfo.json отсутствует в пакете
        icon = manifest.get("icon") if isinstance(manifest, dict) else None
        if isinstance(icon, str) and icon:
            no_icon = [e for e in data_entries if norm(e[0]) != f"{app_root}/{norm(icon)}"]
            passed_all &= _run_case("нет иконки из appinfo.json",
                                    write("no-icon.ipk", parts["control.tar.gz"], _retar(no_icon)),
                                    (L_MANIFEST,))
        else:
            print("SELF-TEST SKIP: нет иконки из appinfo.json (манифест без icon)")

        # 11. файл из index.html отсутствует в пакете
        index_html = ""
        for name, body, _mode in data_entries:
            if norm(name) == f"{app_root}/index.html":
                index_html = body.decode("utf-8", "replace")
        refs = local_refs(index_html)
        if refs:
            no_ref = [e for e in data_entries if norm(e[0]) != f"{app_root}/{refs[0]}"]
            passed_all &= _run_case("нет файла из index.html",
                                    write("no-ref.ipk", parts["control.tar.gz"], _retar(no_ref)),
                                    (L_INDEX_REFS,))
        else:
            print("SELF-TEST SKIP: index.html без локальных ссылок")

        # 12. лишний файл, которого нет в дереве
        extra = list(data_entries) + [(f"./{app_root}/extra.js", b"// extra\n", 0o644)]
        passed_all &= _run_case("лишний файл в пакете",
                                write("extra.ipk", parts["control.tar.gz"], _retar(extra)),
                                (L_COMPOSITION,))

        # 13. содержимое файла разошлось с деревом (устаревшая сборка)
        tampered = []
        for name, body, mode in data_entries:
            if norm(name) == f"{app_root}/index.html":
                body = b"<html>tampered</html>\n"
            tampered.append((name, body, mode))
        passed_all &= _run_case("устаревшее содержимое",
                                write("stale.ipk", parts["control.tar.gz"], _retar(tampered)),
                                (L_CONTENT,))

        # 14-16. сервисы: состав, содержимое, режим файла
        service_map = builder.walk_service_files(app_id)
        if service_map:
            svc_name = sorted(service_map)[0]
            svc_rel = sorted(service_map[svc_name])[0]
            svc_arc = f"{SERVICES_PREFIX}/{svc_name}/{svc_rel}"

            no_service = [e for e in data_entries if norm(e[0]) != svc_arc]
            passed_all &= _run_case("нет файла сервиса",
                                    write("no-service.ipk", parts["control.tar.gz"],
                                          _retar(no_service)),
                                    (L_SERVICE_COMPOSITION,))

            service_tampered = []
            for name, body, mode in data_entries:
                if norm(name) == svc_arc:
                    body = b"// tampered service\n"
                service_tampered.append((name, body, mode))
            passed_all &= _run_case("устаревший файл сервиса",
                                    write("stale-service.ipk", parts["control.tar.gz"],
                                          _retar(service_tampered)),
                                    (L_SERVICE_CONTENT,))

            service_mode = []
            for name, body, mode in data_entries:
                if norm(name) == svc_arc:
                    mode = 0o755
                service_mode.append((name, body, mode))
            passed_all &= _run_case("неверный режим файла сервиса",
                                    write("mode-service.ipk", parts["control.tar.gz"],
                                          _retar(service_mode)),
                                    (L_SERVICE_MODE,))
        else:
            print("SELF-TEST SKIP: каталога services/ нет")

        passed_all &= _builder_units(builder, tmp)
        passed_all &= _ref_units()
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    CHECKS = 0
    FAILED = 0
    FAILED_LABELS = []
    return bool(passed_all)


def main(argv):
    unknown = [a for a in argv if a.startswith("--") and a != "--self-test"]
    if unknown:
        print("неизвестный флаг: " + ", ".join(unknown))
        return 2

    ok = True
    if "--self-test" in argv:
        ok = self_test()

    args = [a for a in argv if not a.startswith("--")]
    if len(args) > 1:
        print("лишние аргументы: " + ", ".join(args[1:]))
        return 2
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
