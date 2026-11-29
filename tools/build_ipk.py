#!/usr/bin/env python3
"""
Orbit IPTV — сборка .ipk без ares-cli.

Формат webOS .ipk = ar-архив из трёх членов:
    debian-binary   -> "2.0\n"
    control.tar.gz  -> ./control (метаданные пакета)
    data.tar.gz     -> ./usr/palm/applications/<id>/... (файлы приложения)

Раскладку data.tar.gz и поля control повторяем за упаковщиком LG
(webos-tools/cli, lib/package.js):
    this.applicationDir = path.resolve(this.tempDir, "data/usr/palm/applications", this.appinfo.id)
Плоская раскладка (appinfo.json в корне data.tar.gz) телевизором не принимается:
appinstalld ищет приложение по /usr/palm/applications/<id>/ и не находит его.

Использование:
    python tools/build_ipk.py                # собрать в dist/
    python tools/build_ipk.py --out dist     # другой каталог
    python tools/build_ipk.py --list         # только показать состав, не собирать

Зависимостей нет — только стандартная библиотека.
"""

import argparse
import gzip
import io
import json
import os
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Куда appinstalld кладёт приложение: /usr/palm/applications/<appId>/
APP_DIR_PREFIX = "usr/palm/applications"
# Версия формата пакета webOS, которую пишет упаковщик LG.
PKG_FORMAT_VERSION = "2"
PACKAGER_VERSION = "0.1.0"

# Воспроизводимая сборка: одинаковый вход -> одинаковый .ipk (и одинаковый sha256,
# который нужен для ipkHash в HBC). Переопределяется через SOURCE_DATE_EPOCH.
def _build_epoch():
    raw = os.environ.get("SOURCE_DATE_EPOCH")
    if not raw:
        return 0
    try:
        return int(raw)
    except ValueError as err:
        raise SystemExit(f"SOURCE_DATE_EPOCH не число: {raw!r}") from err


BUILD_EPOCH = _build_epoch()

# Что НЕ попадает в пакет: исходники проектирования, тесты, инструменты,
# служебные каталоги среды и сам .ipk.
EXCLUDE_DIRS = {
    ".git", ".work", ".ruff_cache", "tools", "tests", "dist", "node_modules",
    "_shots", "Icon Pack", "Rough design template", "m3u", "docs",
}
EXCLUDE_EXT = {".py", ".ipk", ".log", ".psd", ".pdf", ".ai", ".bak"}
EXCLUDE_FILES = {"README.md", "LICENSE", "THIRD_PARTY_NOTICES.md", ".DS_Store", "Thumbs.db"}


def out(msg):
    """Печать, переживающая cp1252 в консоли Windows."""
    try:
        print(msg)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"))


def walk_app_files():
    """Возвращает отсортированный список относительных путей, попадающих в пакет."""
    out_list = []
    for base, dirs, files in os.walk(ROOT):
        dirs[:] = sorted(d for d in dirs if d not in EXCLUDE_DIRS and not d.startswith("."))
        rel_base = os.path.relpath(base, ROOT)
        for name in sorted(files):
            if name in EXCLUDE_FILES or name.startswith("."):
                continue
            if os.path.splitext(name)[1].lower() in EXCLUDE_EXT:
                continue
            rel = name if rel_base == "." else os.path.join(rel_base, name)
            out_list.append(rel.replace(os.sep, "/"))
    return out_list


def read_appinfo():
    path = os.path.join(ROOT, "appinfo.json")
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError) as err:
        raise SystemExit(f"appinfo.json не читается ({path}): {err}") from err


def build_control(info, installed_bytes):
    """Поля в том же порядке, что и в createControlFile() из lib/package.js."""
    body = (
        "Package: {id}\n"
        "Version: {version}\n"
        "Section: misc\n"
        "Priority: optional\n"
        "Architecture: all\n"
        "Installed-Size: {size}\n"
        "Maintainer: {vendor} <nobody@example.com>\n"
        "Description: {title} for webOS TV\n"
        "webOS-Package-Format-Version: {fmt}\n"
        "webOS-Packager-Version: {packager}\n"
    ).format(
        id=info.get("id", "com.orbit.iptv"),
        version=info.get("version", "0.0.1"),
        size=max(1, int(round(installed_bytes / 1024.0))),
        vendor=info.get("vendor", "Orbit"),
        title=info.get("title", "Orbit IPTV"),
        fmt=PKG_FORMAT_VERSION,
        packager=PACKAGER_VERSION,
    )
    return body.encode("utf-8")


def tar_gz(members, out_buf):
    """members: [(arcname, bytes|None, mode)] -> пишет .tar.gz в out_buf.

    bytes is None -> каталог (typeflag '5').
    """
    raw = io.BytesIO()
    now = BUILD_EPOCH
    with tarfile.open(fileobj=raw, mode="w", format=tarfile.GNU_FORMAT) as tar:
        for arcname, data, mode in members:
            ti = tarfile.TarInfo(arcname)
            ti.mode = mode
            ti.mtime = now
            ti.uid = 0
            ti.gid = 0
            ti.uname = "root"
            ti.gname = "root"
            if data is None:
                ti.type = tarfile.DIRTYPE
                ti.size = 0
                tar.addfile(ti)
            else:
                ti.size = len(data)
                tar.addfile(ti, io.BytesIO(data))
    raw.seek(0)
    with gzip.GzipFile(fileobj=out_buf, mode="wb", mtime=0) as gz:
        gz.write(raw.getvalue())


def ar_member(name, data):
    """Готовый член ar-архива (формат webOS .ipk) — без побочных эффектов."""
    header = "{:<16}{:<12}{:<6}{:<6}{:<8}{:<10}`\n".format(
        name, BUILD_EPOCH, 0, 0, "100644", len(data)
    ).encode("ascii")
    out = bytearray(header)
    out += data
    if len(data) % 2:
        out += b"\n"
    return bytes(out)


def build_data_members(files, app_id):
    """Файлы приложения под ./usr/palm/applications/<app_id>/ + записи каталогов."""
    app_root = f"{APP_DIR_PREFIX}/{app_id}"

    dirs = set()
    for rel in files:
        cur = app_root
        dirs.add(cur)
        for part in rel.split("/")[:-1]:
            cur = cur + "/" + part
            dirs.add(cur)

    # sorted() гарантирует, что родительский каталог идёт раньше вложенных
    members: list[tuple[str, bytes | None, int]] = [
        ("./" + d + "/", None, 0o755) for d in sorted(dirs)
    ]

    for rel in files:
        path = os.path.join(ROOT, rel.replace("/", os.sep))
        try:
            with open(path, "rb") as fh:
                data = fh.read()
        except OSError as err:
            raise SystemExit(f"файл {rel} не читается: {err}") from err
        members.append((f"./{app_root}/{rel}", data, 0o644))

    return members, app_root


def build_ipk(out_dir):
    info = read_appinfo()
    files = walk_app_files()
    app_id = info.get("id", "com.orbit.iptv")

    if "appinfo.json" not in files or "index.html" not in files:
        raise SystemExit("appinfo.json / index.html не найдены — сборка отменена")

    data_members, app_root = build_data_members(files, app_id)

    # Инвариант раскладки: в корне data.tar.gz ничего быть не должно.
    names = [m[0] for m in data_members]
    for arcname in names:
        if not arcname.startswith(f"./{app_root}/"):
            raise SystemExit(f"файл вне {app_root}: {arcname}")
    if f"./{app_root}/appinfo.json" not in names:
        raise SystemExit(f"appinfo.json не попал в {app_root} — сборка отменена")

    installed_bytes = sum(len(m[1]) for m in data_members if m[1] is not None)

    data_buf = io.BytesIO()
    tar_gz(data_members, data_buf)

    ctl_buf = io.BytesIO()
    tar_gz([("./control", build_control(info, installed_bytes), 0o644)], ctl_buf)

    try:
        os.makedirs(out_dir, exist_ok=True)
    except OSError as err:
        raise SystemExit(f"каталог {out_dir} не создаётся: {err}") from err

    name = "{}_{}_all.ipk".format(app_id, info.get("version", "0.0.1"))
    out_path = os.path.join(out_dir, name)

    payload = bytearray(b"!<arch>\n")
    payload += ar_member("debian-binary", b"2.0\n")
    payload += ar_member("control.tar.gz", ctl_buf.getvalue())
    payload += ar_member("data.tar.gz", data_buf.getvalue())

    try:
        with open(out_path, "wb") as handle:
            handle.write(bytes(payload))
    except OSError as err:
        raise SystemExit(f"пакет {out_path} не записался: {err}") from err

    out(f"файлов в пакете : {len(files)} (+ {len(data_members) - len(files)} каталогов)")
    out(f"раскладка       : ./{app_root}/")
    out(f"data.tar.gz     : {len(data_buf.getvalue())} байт")
    out(f"control.tar.gz  : {len(ctl_buf.getvalue())} байт")
    out(f"пакет           : {out_path} ({os.path.getsize(out_path)} байт)")
    return out_path, files


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "dist"))
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()

    if args.list:
        for rel in walk_app_files():
            out(rel)
        return

    build_ipk(args.out)


if __name__ == "__main__":
    main()
