#!/usr/bin/env python3
"""
Potato IPTV — иконки приложения из assets/mascot.svg.

webOS ждёт icon-80.png и icon-130.png (квадратные, на непрозрачном фоне).
Скрипт рендерит вектор маскота в PNG, кладёт его на чёрный фон #000000
(дизайн-язык приложения) и проверяет результат: размеры, формат, чёрную
рамку и долю «чернил», чтобы вместо иконки случайно не уехал пустой или
целиком белый квадрат.

Размеры только 80 и 130: appinfo.json использует их в icon/largeIcon,
а документация LG (appinfo, app-resources/icon) перечисляет для webOS
только 80, 130 и splash. icon-256.png был мёртвым файлом и удалён.

Каждый размер сначала пишется во временный файл и проверяется; только
после успешной проверки ВСЕХ размеров временные файлы атомарно заменяют
assets/appicon/icon-<size>.png. Неудачная проверка не оставляет
частично обновлённых или битых ассетов.

Ресемплинг: Image.Resampling.LANCZOS (Pillow >= 9.1), с откатом на
Image.LANCZOS для старых версий. LANCZOS — штатный фильтр для сильного
уменьшения (1024 -> 64 px). Прежний комментарий «константы переезжали»
был неверен: Image.LANCZOS существует и в Pillow 12, удалили только
Image.ANTIALIAS.

Потолок «чернил»: FILL = 0.80, поэтому сплошной квадратный логотип
занимает 0.80^2 = 0.64 кадра. Прежний потолок 0.60 отвергал валидную
иконку; теперь потолок FILL^2 + 2% на антиалиасинг, плюс отдельные
проверки «иконка не белая» и «углы чёрные».

Лицензии инструментов (в .ipk не входят):
  PyMuPDF — AGPL-3.0 или коммерческая лицензия Artifex;
  Pillow  — MIT-CMU.
Запись в THIRD_PARTY_NOTICES.md — отдельная задача, файл в пакет не входит.

Использование:
    python tools/make_appicons.py

Требует pymupdf и pillow:
    python -m pip install pymupdf pillow
"""

import contextlib
import os
import tempfile

try:
    import pymupdf
    from PIL import Image
except ImportError:
    # Windows: `pip install --user` кладёт пакеты в пользовательский
    # site-packages, а `python -I` (изолированный режим) его не добавляет.
    import site

    user_site = site.getusersitepackages()
    if os.path.isdir(user_site):
        site.addsitedir(user_site)
    import pymupdf
    from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "mascot.svg")
OUT_DIR = os.path.join(ROOT, "assets", "appicon")

SIZES = (80, 130)
BG = (0, 0, 0)
FILL = 0.80          # доля кадра, которую занимает маскот
RENDER = 1024        # с запасом, чтобы уменьшение было чистым
PAD_MIN = 5          # LG требует не прижимать арт к краю (< 5 px)
INK_MIN = 0.03
INK_MAX = FILL * FILL + 0.02   # 0.66: сплошной квадрат даёт 0.64
INK_THRESHOLD = 24
INK_LUT = [0] * (INK_THRESHOLD + 1) + [255] * (255 - INK_THRESHOLD)

try:
    RESAMPLE = Image.Resampling.LANCZOS
except AttributeError:  # Pillow < 9.1
    RESAMPLE = getattr(Image, "LANCZOS")


def out(msg):
    """Печать, переживающая cp1252 в консоли Windows."""
    try:
        print(msg)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"))


def ensure_out_dir():
    try:
        os.makedirs(OUT_DIR, exist_ok=True)
    except OSError as err:
        raise SystemExit(f"каталог {OUT_DIR} не создаётся: {err}") from err


def render_mascot():
    """mascot.svg -> RGBA без прозрачных полей (обрезка по bbox)."""
    try:
        with open(SRC, "rb") as fh:
            svg = fh.read()
    except OSError as err:
        raise SystemExit(f"mascot.svg не читается: {err}") from err

    try:
        doc = pymupdf.open(stream=svg, filetype="svg")
    except pymupdf.FileDataError as err:
        raise SystemExit(f"mascot.svg: не разбирается как SVG ({err})") from err
    if not doc.page_count:
        raise SystemExit("mascot.svg: пустой документ")

    page = doc[0]
    if page.rect.width <= 0 or page.rect.height <= 0:
        raise SystemExit("mascot.svg: пустой viewBox")

    zoom = RENDER / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=True)
    if pix.n != 4:
        raise SystemExit(f"mascot.svg: рендер без альфа-канала (n={pix.n})")

    # Пиксели берём прямо из pixmap: временный файл в assets/ больше не нужен.
    img = Image.frombytes("RGBA", (pix.width, pix.height), pix.samples)
    box = img.getchannel("A").getbbox()
    if box is None:
        raise SystemExit("mascot.svg: рендер пустой (нет непрозрачных пикселей)")
    return img.crop(box)


def make_icon(mascot, size):
    target = int(round(size * FILL))
    width, height = mascot.size
    scale = target / float(max(width, height))
    art_size = (max(1, int(round(width * scale))), max(1, int(round(height * scale))))
    art = mascot.resize(art_size, RESAMPLE)

    canvas = Image.new("RGB", (size, size), BG)
    canvas.paste(art, ((size - art_size[0]) // 2, (size - art_size[1]) // 2), art)
    return canvas


def verify_icon(path, size):
    """Проверяет записанный PNG до атомарной замены ассета."""
    with Image.open(path) as raw:
        if raw.format != "PNG":
            raise SystemExit(f"{path}: формат {raw.format}, нужен PNG")
        if raw.size != (size, size):
            raise SystemExit(f"{path}: размер {raw.size}, нужен {(size, size)}")
        if raw.mode != "RGB":
            raise SystemExit(f"{path}: режим {raw.mode}, нужен RGB без альфы")
        img = raw.convert("RGB")

    gray = img.convert("L")
    if gray.getextrema() == (255, 255):
        raise SystemExit(f"{path}: иконка целиком белая")
    for corner in ((0, 0), (size - 1, 0), (0, size - 1), (size - 1, size - 1)):
        value = gray.getpixel(corner)
        if not isinstance(value, int) or value > 8:
            raise SystemExit(f"{path}: угол {corner} не чёрный — фон не #000000")

    total = float(size * size)
    ink = (total - gray.histogram()[0]) / total
    if not (INK_MIN <= ink <= INK_MAX):
        raise SystemExit(f"{path}: подозрительная заливка {ink:.3f}")

    bbox = gray.point(INK_LUT).getbbox()
    if bbox is None:
        raise SystemExit(f"{path}: иконка пустая")
    if (bbox[0] < PAD_MIN or bbox[1] < PAD_MIN
            or bbox[2] > size - PAD_MIN or bbox[3] > size - PAD_MIN):
        raise SystemExit(f"{path}: арт ближе {PAD_MIN}px к краю ({bbox})")

    return img.size, ink, os.path.getsize(path)


def make_icons(mascot):
    """Рендерит все размеры во временные файлы, проверяет, затем заменяет."""
    staged = []
    made = []
    try:
        for size in SIZES:
            canvas = make_icon(mascot, size)
            handle, tmp = tempfile.mkstemp(
                prefix=f".icon-{size}-", suffix=".png", dir=OUT_DIR
            )
            os.close(handle)
            target = os.path.join(OUT_DIR, f"icon-{size}.png")
            staged.append((tmp, target))
            canvas.save(tmp, "PNG", optimize=True)
            checked_size, ink, length = verify_icon(tmp, size)
            made.append((target, checked_size, ink, length))

        # Все размеры прошли проверку — только теперь трогаем ассеты.
        for tmp, target in staged:
            os.replace(tmp, target)
        staged = []
    finally:
        for tmp, _target in staged:
            with contextlib.suppress(OSError):
                os.remove(tmp)

    return made


def main():
    ensure_out_dir()
    mascot = render_mascot()
    for path, size, ink, length in make_icons(mascot):
        out(f"{os.path.basename(path):14} {size[0]}x{size[1]}  ink={ink:.3f}  {length} байт")


if __name__ == "__main__":
    main()
