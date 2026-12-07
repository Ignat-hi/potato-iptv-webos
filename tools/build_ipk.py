#!/usr/bin/env python3
"""
Orbit IPTV — сборка .ipk без ares-cli.

Формат webOS .ipk = ar-архив из трёх членов:
    debian-binary   -> "2.0\n"
    control.tar.gz  -> ./control (метаданные пакета)
    data.tar.gz     -> ./usr/palm/applications/<id>/... и ./usr/palm/packages/<id>/packageinfo.json

Раскладку data.tar.gz и поля control повторяем за упаковщиком LG
(webos-tools/cli, lib/package.js):
    this.applicationDir = path.resolve(this.tempDir, "data/usr/palm/applications", this.appinfo.id)
    this.packageDir     = path.join(this.tempDir, "data/usr/palm/packages", pkgId || appinfo.id)
Плоская раскладка (appinfo.json в корне data.tar.gz) телевизором не принимается:
appinstalld ищет приложение по /usr/palm/applications/<id>/ и не находит его.
Как и ares-package, кладём packageinfo.json {id, version, app} в /usr/palm/packages/<id>/.

Installed-Size считается в байтах (getFileSize() в lib/package.js суммирует st_size),
а не в KiB: appinstalld сравнивает это поле с размером распакованных данных.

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
import re
import tarfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

# Куда appinstalld кладёт приложение: /usr/palm/applications/<appId>/
APP_DIR_PREFIX = "usr/palm/applications"
# Куда ares-package кладёт метаданные пакета: /usr/palm/packages/<pkgId>/packageinfo.json
PKG_DIR_PREFIX = "usr/palm/packages"
# Куда ares-package кладёт JS-сервисы: /usr/palm/services/<service-name>/
SERVICES_DIR = "services"
SERVICES_PREFIX = "usr/palm/services"
# Версия формата пакета webOS, которую пишет упаковщик LG.
PKG_FORMAT_VERSION = "2"
PACKAGER_VERSION = "0.1.0"

# Правила LG (lib/package.js, checkAppInfo / _checkPkgInfo). id попадает в путь
# внутри пакета, поэтому "../evil" и "/abs" обязаны отсекаться здесь, а не в tar.
APP_ID_RE = re.compile(r"^[a-z0-9.+-]+$")
VERSION_RE = re.compile(
    r"^([1-9][0-9]{0,8}|[0-9])\.([1-9][0-9]{0,8}|[0-9])\.([1-9][0-9]{0,8}|[0-9])$"
)

# Что НЕ попадает в пакет. Пути — от корня репозитория (не basename на любой
# глубине: иначе вложенный assets/logos/README.md или чужой docs/ пропадали бы).
EXCLUDE_PATHS = {
    "tools", "tests", "dist", "_shots", "docs", "m3u",
    "services", "Icon Pack", "Rough design template", "node_modules", "__pycache__",
}
# Файлы в корне репозитория, которые не нужны на телевизоре. README.md в
# подкаталогах (например assets/logos/README.md) при этом остаётся в пакете.
EXCLUDE_ROOT_FILES = {
    "README.md", "Thumbs.db",
    # Черновые артефакты разведки каналов и конфиги линта: на телевизоре
    # не нужны, а page.html тянет лишние 200 КБ в пакет.
    "c.txt", "p.txt", "r.txt", "page.html", "pylintrc", "ruff.toml",
}
EXCLUDE_EXT = {".py", ".ipk", ".log", ".psd", ".pdf", ".ai", ".bak"}
# Скрытые каталоги/файлы (.git, .ruff_cache, .DS_Store, .oxlintrc.json) не
# грузим на любой глубине — это служебные файлы среды, а не приложение.
HIDDEN_PREFIX = "."


def out(msg):
    """Печать, переживающая cp1252 в консоли Windows."""
    try:
        print(msg)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"))


def build_epoch():
    """Воспроизводимая сборка: одинаковый вход -> одинаковый .ipk (и одинаковый
    sha256, который нужен для ipkHash в HBC). Переопределяется через
    SOURCE_DATE_EPOCH.

    Разбирается лениво, при первом использовании: нечисловое значение не должно
    ронять импорт модуля, `--list` или чтение уже собранного пакета тестом.
    """
    raw = os.environ.get("SOURCE_DATE_EPOCH")
    if not raw:
        return 0
    value = raw.strip()
    if not (value.isascii() and value.isdigit()):
        raise SystemExit(f"SOURCE_DATE_EPOCH не число: {raw!r}")
    return int(value)


def ipk_name(app_id, version):
    """Имя пакета так, как его строит setIpkFileName() из lib/package.js."""
    return "{}_{}_all.ipk".format(app_id, version)


def valid_app_id(value):
    """id приложения по правилу LG: ^[a-z0-9.+-]+$ (package.js, checkAppInfo)."""
    return isinstance(value, str) and bool(APP_ID_RE.match(value))


def valid_version(value):
    """Версия по правилу LG: x.y.z, без ведущих нулей (package.js, checkAppInfo)."""
    return isinstance(value, str) and bool(VERSION_RE.match(value))


def is_link(path):
    """Симлинк или Windows-junction: и то и другое уводит файлы за пределы
    каталога приложения, поэтому в пакет не пускаем."""
    if os.path.islink(path):
        return True
    isjunction = getattr(os.path, "isjunction", None)
    return bool(isjunction and isjunction(path))


def require_ascii(rel):
    """LG (makeTgz/fixupDirs) отказывается паковать не-ASCII имена файлов:
    'Please use the file name in english letters'. Повторяем отказ явно."""
    try:
        rel.encode("ascii")
    except UnicodeEncodeError as err:
        raise SystemExit(
            f"не-ASCII имя в пакете: {rel!r} — webOS/opkg такое не ставит "
            "(LG package.js, makeTgz/fixupDirs)"
        ) from err


def walk_app_files():
    """Возвращает отсортированный список относительных путей, попадающих в пакет.

    Исключения заданы от корня репозитория. Симлинки в дереве приложения
    отвергаются: os.walk не следует по связанным каталогам и молча терял бы их,
    а связанные файлы де-референсил бы в чужие байты.
    """
    picked = []
    for base, dirs, files in os.walk(ROOT):
        rel_base = os.path.relpath(base, ROOT)
        prefix = "" if rel_base == "." else rel_base.replace(os.sep, "/") + "/"

        kept = []
        for name in sorted(dirs):
            rel = prefix + name
            if name.startswith(HIDDEN_PREFIX) or rel in EXCLUDE_PATHS:
                continue
            full = os.path.join(base, name)
            if is_link(full):
                raise SystemExit(f"симлинк в дереве приложения: {rel}")
            require_ascii(rel)
            kept.append(name)
        dirs[:] = kept

        for name in sorted(files):
            rel = prefix + name
            if name.startswith(HIDDEN_PREFIX):
                continue
            if rel_base == "." and (name in EXCLUDE_ROOT_FILES or rel in EXCLUDE_PATHS):
                continue
            if os.path.splitext(name)[1].lower() in EXCLUDE_EXT:
                continue
            full = os.path.join(base, name)
            if is_link(full):
                raise SystemExit(f"симлинк в дереве приложения: {rel}")
            require_ascii(rel)
            picked.append(rel)
    return picked


def read_json(path, label):
    """JSON-объект из файла; ошибка — SystemExit с путём, а не traceback."""
    try:
        with open(path, encoding="utf-8") as fh:
            data = json.load(fh)
    except (OSError, ValueError) as err:
        raise SystemExit(f"{label} не читается ({path}): {err}") from err
    if not isinstance(data, dict):
        raise SystemExit(f"{label}: ожидался объект, получено {type(data).__name__}")
    return data


def service_file_mode(rel):
    """Права файла сервиса внутри tar. JS/JSON — 0644; будущие бинарники в
    bin/ или libexec/ — 0755 (без этого исполняемый файл не запустится)."""
    return 0o755 if rel.startswith(("bin/", "libexec/")) else 0o644


def walk_service_files(app_id):
    """services/<service-name>/** -> {service-name: [относительные пути]}.

    Каталога services/ может не быть — тогда возвращается {}. Имя сервиса
    обязано начинаться с id приложения (правило LG, js-service-usage), а
    package.json/services.json обязаны быть на месте: сервис без них не
    регистрируется на шине.
    """
    root = os.path.join(ROOT, SERVICES_DIR)
    if not os.path.isdir(root):
        return {}

    services = {}
    for name in sorted(os.listdir(root)):
        service_dir = os.path.join(root, name)
        if not os.path.isdir(service_dir):
            continue
        if name.startswith(HIDDEN_PREFIX):
            continue
        if is_link(service_dir):
            raise SystemExit(f"симлинк в дереве сервисов: {SERVICES_DIR}/{name}")
        if not valid_app_id(name) or not name.startswith(app_id + "."):
            raise SystemExit(
                f"сервис {name!r}: имя обязано начинаться с {app_id + '.'!r} "
                "и подчиняться ^[a-z0-9.+-]+$ (LG js-service-usage)"
            )

        files = []
        for base, dirs, names in os.walk(service_dir):
            rel_base = os.path.relpath(base, service_dir)
            prefix = "" if rel_base == "." else rel_base.replace(os.sep, "/") + "/"
            kept = []
            for dirname in sorted(dirs):
                rel = prefix + dirname
                if dirname.startswith(HIDDEN_PREFIX):
                    continue
                full = os.path.join(base, dirname)
                if is_link(full):
                    raise SystemExit(f"симлинк в дереве сервисов: {SERVICES_DIR}/{name}/{rel}")
                require_ascii(f"{SERVICES_DIR}/{name}/{rel}")
                kept.append(dirname)
            dirs[:] = kept

            for filename in sorted(names):
                if filename.startswith(HIDDEN_PREFIX) or filename == "Thumbs.db":
                    continue
                rel = prefix + filename
                full = os.path.join(base, filename)
                if is_link(full):
                    raise SystemExit(f"симлинк в дереве сервисов: {SERVICES_DIR}/{name}/{rel}")
                require_ascii(f"{SERVICES_DIR}/{name}/{rel}")
                files.append(rel)

        for required in ("package.json", "services.json"):
            if required not in files:
                raise SystemExit(f"в сервисе {name} нет {required}")

        package = read_json(os.path.join(service_dir, "package.json"), f"{name}/package.json")
        if package.get("name") != name:
            raise SystemExit(
                f"{name}/package.json: name={package.get('name')!r}, ожидалось {name!r}"
            )
        main_file = package.get("main")
        main_rel = main_file[2:] if isinstance(main_file, str) and main_file.startswith("./") else main_file
        if not isinstance(main_rel, str) or not main_rel or main_rel not in files:
            raise SystemExit(
                f"{name}/package.json: main={main_file!r} не найден в каталоге сервиса"
            )

        manifest = read_json(os.path.join(service_dir, "services.json"), f"{name}/services.json")
        if manifest.get("id") != name:
            raise SystemExit(
                f"{name}/services.json: id={manifest.get('id')!r}, ожидалось {name!r}"
            )
        entries = manifest.get("services")
        if not isinstance(entries, list) or not entries:
            raise SystemExit(f"{name}/services.json: services[] пуст")
        for entry in entries:
            entry_name = entry.get("name") if isinstance(entry, dict) else None
            if not isinstance(entry_name, str) or not entry_name.startswith(app_id + "."):
                raise SystemExit(
                    f"{name}/services.json: имя сервиса {entry_name!r} не начинается "
                    f"с {app_id + '.'!r}"
                )

        services[name] = files

    return services


def read_appinfo():
    """appinfo.json + проверки id/version по правилам LG, до любых путей в tar."""
    path = os.path.join(ROOT, "appinfo.json")
    try:
        with open(path, encoding="utf-8") as fh:
            info = json.load(fh)
    except (OSError, ValueError) as err:
        raise SystemExit(f"appinfo.json не читается ({path}): {err}") from err
    if not isinstance(info, dict):
        raise SystemExit(f"appinfo.json: ожидался объект, получено {type(info).__name__}")
    if not valid_app_id(info.get("id")):
        raise SystemExit(
            f"appinfo.json: id={info.get('id')!r} не по правилу LG ^[a-z0-9.+-]+$"
        )
    if not valid_version(info.get("version")):
        raise SystemExit(
            f"appinfo.json: version={info.get('version')!r} не по правилу LG x.y.z "
            "(без ведущих нулей)"
        )
    return info


def build_control(info, installed_bytes):
    """Поля в том же порядке, что и в createControlFile() из lib/package.js.

    Installed-Size — байты: getFileSize() суммирует st_size, а не KiB.
    """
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
        id=info["id"],
        version=info["version"],
        size=int(installed_bytes),
        vendor=info.get("vendor", "Orbit"),
        title=info.get("title", "Orbit IPTV"),
        fmt=PKG_FORMAT_VERSION,
        packager=PACKAGER_VERSION,
    )
    return body.encode("utf-8")


def packageinfo_bytes(info):
    """packageinfo.json ровно в виде fillPackageDir() из lib/package.js:
    {id, version, app} с отступом 2 и хвостовым \\n."""
    meta = {"id": info["id"], "version": info["version"], "app": info["id"]}
    return (json.dumps(meta, indent=2) + "\n").encode("utf-8")


def tar_gz(members, out_buf):
    """members: [(arcname, bytes|None, mode)] -> пишет .tar.gz в out_buf.

    bytes is None -> каталог (typeflag '5').
    """
    raw = io.BytesIO()
    now = build_epoch()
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
        name, build_epoch(), 0, 0, "100644", len(data)
    ).encode("ascii")
    out_bytes = bytearray(header)
    out_bytes += data
    if len(data) % 2:
        out_bytes += b"\n"
    return bytes(out_bytes)


def build_data_members(files, info, services=None):
    """Файлы под ./usr/palm/applications/<id>/, packageinfo.json под
    ./usr/palm/packages/<id>/ и файлы сервисов под ./usr/palm/services/<name>/
    + записи всех каталогов (как в ares-сборке)."""
    app_id = info["id"]
    app_root = f"{APP_DIR_PREFIX}/{app_id}"
    pkg_root = f"{PKG_DIR_PREFIX}/{app_id}"
    services = services or {}

    # Родительские каталоги обеих веток — реальный ares-пакет содержит их
    # отдельными записями; без них распаковка работает, но раскладка не канонична.
    dirs = {"usr", "usr/palm", APP_DIR_PREFIX, PKG_DIR_PREFIX, app_root, pkg_root}
    for rel in files:
        cur = app_root
        for part in rel.split("/")[:-1]:
            cur = cur + "/" + part
            dirs.add(cur)

    if services:
        dirs.add(SERVICES_PREFIX)
    for svc_name in sorted(services):
        svc_root = f"{SERVICES_PREFIX}/{svc_name}"
        dirs.add(svc_root)
        for rel in services[svc_name]:
            cur = svc_root
            for part in rel.split("/")[:-1]:
                cur = cur + "/" + part
                dirs.add(cur)

    # sorted() гарантирует, что родительский каталог идёт раньше вложенных
    members: list[tuple[str, bytes | None, int]] = [
        ("./" + d + "/", None, 0o755) for d in sorted(dirs)
    ]
    members.append((f"./{pkg_root}/packageinfo.json", packageinfo_bytes(info), 0o644))

    for rel in files:
        path = os.path.join(ROOT, rel.replace("/", os.sep))
        try:
            with open(path, "rb") as fh:
                data = fh.read()
        except OSError as err:
            raise SystemExit(f"файл {rel} не читается: {err}") from err
        members.append((f"./{app_root}/{rel}", data, 0o644))

    for svc_name in sorted(services):
        svc_root = f"{SERVICES_PREFIX}/{svc_name}"
        svc_dir = os.path.join(ROOT, SERVICES_DIR, svc_name)
        for rel in services[svc_name]:
            path = os.path.join(svc_dir, rel.replace("/", os.sep))
            try:
                with open(path, "rb") as fh:
                    data = fh.read()
            except OSError as err:
                raise SystemExit(
                    f"файл сервиса {SERVICES_DIR}/{svc_name}/{rel} не читается: {err}"
                ) from err
            members.append(
                (f"./{svc_root}/{rel}", data, service_file_mode(rel))
            )

    return members, app_root, pkg_root


def output_path(out_dir, app_id, version):
    """Путь пакета, гарантированно внутри out_dir (id/version уже проверены,
    но containment проверяем явно — это защита от будущих правок)."""
    base = os.path.abspath(out_dir)
    candidate = os.path.abspath(os.path.join(base, ipk_name(app_id, version)))
    try:
        inside = os.path.commonpath([base, candidate]) == base
    except ValueError:
        inside = False
    if not inside:
        raise SystemExit(f"путь пакета вне каталога сборки: {candidate}")
    return candidate


def build_ipk(out_dir):
    info = read_appinfo()
    files = walk_app_files()
    services = walk_service_files(info["id"])

    if "appinfo.json" not in files or "index.html" not in files:
        raise SystemExit("appinfo.json / index.html не найдены — сборка отменена")

    data_members, app_root, pkg_root = build_data_members(files, info, services)

    installed_bytes = sum(len(m[1]) for m in data_members if m[1] is not None)
    if installed_bytes <= 0:
        raise SystemExit("в пакете нет файлов — сборка отменена")

    data_buf = io.BytesIO()
    tar_gz(data_members, data_buf)

    ctl_buf = io.BytesIO()
    tar_gz([("./control", build_control(info, installed_bytes), 0o644)], ctl_buf)

    try:
        os.makedirs(out_dir, exist_ok=True)
    except OSError as err:
        raise SystemExit(f"каталог {out_dir} не создаётся: {err}") from err

    out_path = output_path(out_dir, info["id"], info["version"])

    payload = bytearray(b"!<arch>\n")
    payload += ar_member("debian-binary", b"2.0\n")
    payload += ar_member("control.tar.gz", ctl_buf.getvalue())
    payload += ar_member("data.tar.gz", data_buf.getvalue())

    try:
        with open(out_path, "wb") as handle:
            handle.write(bytes(payload))
    except OSError as err:
        raise SystemExit(f"пакет {out_path} не записался: {err}") from err

    dir_count = len(data_members) - len(files) - 1  # минус packageinfo.json
    service_file_count = sum(len(items) for items in services.values())
    dir_count -= service_file_count
    out(f"файлов в пакете : {len(files)} + packageinfo.json (+ {dir_count} каталогов)")
    out(f"сервисов        : {len(services)} ({service_file_count} файлов)")
    out(f"раскладка       : ./{app_root}/, ./{pkg_root}/packageinfo.json")
    if services:
        out(f"                  ./{SERVICES_PREFIX}/<service-name>/")
    out(f"Installed-Size  : {installed_bytes} байт")
    out(f"data.tar.gz     : {len(data_buf.getvalue())} байт")
    out(f"control.tar.gz  : {len(ctl_buf.getvalue())} байт")
    out(f"пакет           : {out_path} ({os.path.getsize(out_path)} байт)")
    return out_path


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=os.path.join(ROOT, "dist"))
    ap.add_argument("--list", action="store_true")
    args = ap.parse_args()

    if args.list:
        for rel in walk_app_files():
            out(rel)
        info = read_appinfo()
        for svc_name, svc_files in sorted(walk_service_files(info["id"]).items()):
            for rel in svc_files:
                out(f"{SERVICES_DIR}/{svc_name}/{rel}")
        return

    build_ipk(args.out)


if __name__ == "__main__":
    main()
