#!/usr/bin/env python3
"""
Orbit IPTV — иконки приложения из assets/mascot.svg.

webOS ждёт icon-80.png и icon-130.png (квадратные, на непрозрачном фоне).
Скрипт рендерит вектор маскота в PNG, кладёт его на чёрный фон #000000
(дизайн-язык приложения) и проверяет результат: размеры и долю «чернил»,
чтобы вместо иконки случайно не уехал пустой чёрный квадрат.

Использование:
    python tools/make_appicons.py

Требует pymupdf и pillow:
    python -m pip install pymupdf pillow
"""

import errno
import os

import pymupdf
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "mascot.svg")
OUT_DIR = os.path.join(ROOT, "assets", "appicon")
SIZES = (80, 130, 256)
BG = (0, 0, 0)
FILL = 0.80          # доля кадра, которую занимает маскот
RENDER = 1024        # с запасом, чтобы уменьшение было чистым

# Ресемплинг: сознательно используем фильтр Pillow по умолчанию (BICUBIC).
# Константы вроде Image.LANCZOS переезжали между версиями Pillow, а для иконки
# 80–256 px, сжатой из вектора, разница с LANCZOS не видна.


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
    try:
        with open(SRC, "rb") as fh:
            svg = fh.read()
    except OSError as err:
        raise SystemExit(f"mascot.svg не читается: {err}") from err

    doc = pymupdf.open(stream=svg, filetype="svg")
    if not doc.page_count:
        raise SystemExit("mascot.svg: пустой документ")

    page = doc[0]
    if page.rect.width <= 0 or page.rect.height <= 0:
        raise SystemExit("mascot.svg: пустой viewBox")

    zoom = RENDER / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=True)

    ensure_out_dir()
    tmp = os.path.join(OUT_DIR, "_mascot_render.png")
    pix.save(tmp)
    img = Image.open(tmp).convert("RGBA")
    img.load()
    try:
        os.remove(tmp)
    except OSError as err:
        # временный файл мог не создаться или уже исчезнуть — падать из-за этого незачем
        if err.errno != errno.ENOENT:
            raise

    box = img.getbbox()
    if not box:
        raise SystemExit("mascot.svg: рендер пустой (нет непрозрачных пикселей)")
    return img.crop(box)


def make_icons(mascot):
    ensure_out_dir()
    made = []
    for size in SIZES:
        target = int(size * FILL)
        w, h = mascot.size
        scale = target / float(max(w, h))
        new = (max(1, int(round(w * scale))), max(1, int(round(h * scale))))
        art = mascot.resize(new)

        canvas = Image.new("RGB", (size, size), BG)
        canvas.paste(art, ((size - new[0]) // 2, (size - new[1]) // 2), art)

        path = os.path.join(OUT_DIR, f"icon-{size}.png")
        canvas.save(path, "PNG", optimize=True)

        check = Image.open(path).convert("L")
        if check.size != (size, size):
            raise SystemExit(f"{path}: неверный размер {check.size}")
        hist = check.histogram()
        total = size * size
        ink = (total - hist[0]) / float(total)
        if not (0.03 <= ink <= 0.60):
            raise SystemExit(f"{path}: подозрительная заливка {ink:.3f}")
        made.append((path, check.size, ink, os.path.getsize(path)))
    return made


def main():
    if not os.path.exists(SRC):
        raise SystemExit(f"нет файла {SRC}")

    mascot = render_mascot()
    for path, size, ink, length in make_icons(mascot):
        out(f"{os.path.basename(path):14} {size[0]}x{size[1]}  ink={ink:.3f}  {length} байт")


if __name__ == "__main__":
    main()
