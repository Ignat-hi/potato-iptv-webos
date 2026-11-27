#!/usr/bin/env python3
"""
Potato IPTV — экран загрузки (splashBackground) для webOS.

Зачем: webOS показывает картинку из appinfo.json (`splashBackground`,
PNG строго 1920x1080) сразу при запуске приложения — до того, как
Chromium отрисует первый кадр HTML. Без неё пользователь видит чёрный
экран и «ничего не происходит» несколько секунд.

Скрипт рисует тот же кадр, что и HTML-заставка: чёрный фон, маскот,
надпись POTATO IPTV. Проверяет результат: размеры и долю «чернил»,
чтобы вместо картинки случайно не уехал пустой чёрный прямоугольник.

Использование:
    python tools/make_splash.py

Требует pymupdf и pillow:
    python -m pip install pymupdf pillow
"""

import contextlib
import os
import tempfile

import pymupdf
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "assets", "mascot.svg")
OUT = os.path.join(ROOT, "assets", "splash.png")

W, H = 1920, 1080
BG = (0, 0, 0)
MASCOT_SIZE = 360
MASCOT_TOP = 300
TEXT = "POTATO IPTV"
FONT = "hebo"          # Helvetica-Bold из базовых шрифтов pymupdf
FONT_SIZE = 128
TEXT_GAP = 90          # отступ надписи от низа маскота


def out(msg):
    """Печать, переживающая cp1252 в консоли Windows."""
    try:
        print(msg)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"))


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

    zoom = 1024 / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(zoom, zoom), alpha=True)

    handle, tmp = tempfile.mkstemp(suffix=".png")
    os.close(handle)
    try:
        pix.save(tmp)
        img = Image.open(tmp).convert("RGBA")
        img.load()
    finally:
        with contextlib.suppress(OSError):
            os.remove(tmp)

    box = img.getbbox()
    if not box:
        raise SystemExit("mascot.svg: рендер пустой (нет непрозрачных пикселей)")
    return img.crop(box)


def build_splash(mascot):
    handle, mascot_png = tempfile.mkstemp(suffix=".png")
    os.close(handle)
    try:
        w, h = mascot.size
        scale = MASCOT_SIZE / float(max(w, h))
        art = mascot.resize((max(1, int(round(w * scale))), max(1, int(round(h * scale)))))
        art.save(mascot_png, "PNG")

        doc = pymupdf.open()
        page = doc.new_page(width=W, height=H)
        page.draw_rect(pymupdf.Rect(0, 0, W, H), color=BG, fill=BG, width=0)

        aw = art.size[0]
        box = pymupdf.Rect((W - aw) / 2.0, MASCOT_TOP, (W + aw) / 2.0, MASCOT_TOP + art.size[1])
        page.insert_image(box, filename=mascot_png)

        text_width = pymupdf.get_text_length(TEXT, fontname=FONT, fontsize=FONT_SIZE)
        baseline = box.y1 + TEXT_GAP + FONT_SIZE * 0.72
        page.insert_text(
            pymupdf.Point((W - text_width) / 2.0, baseline),
            TEXT,
            fontname=FONT,
            fontsize=FONT_SIZE,
            color=(1, 1, 1),
        )

        pix = page.get_pixmap(matrix=pymupdf.Matrix(1, 1), alpha=False)
        pix.save(OUT)
    finally:
        with contextlib.suppress(OSError):
            os.remove(mascot_png)


def verify():
    img = Image.open(OUT).convert("L")
    if img.size != (W, H):
        raise SystemExit(f"{OUT}: размер {img.size}, нужен {(W, H)}")

    total = float(W * H)
    ink = (total - img.histogram()[0]) / total
    if not (0.01 <= ink <= 0.55):
        raise SystemExit(f"{OUT}: подозрительная заливка {ink:.3f}")

    # маскот и надпись должны быть в разных полосах: проверяем обе
    mascot_band = img.crop((0, MASCOT_TOP, W, MASCOT_TOP + MASCOT_SIZE))
    text_band = img.crop((0, MASCOT_TOP + MASCOT_SIZE, W, MASCOT_TOP + MASCOT_SIZE + 220))
    for name, band in (("маскот", mascot_band), ("надпись", text_band)):
        band_total = float(band.size[0] * band.size[1])
        band_ink = (band_total - band.histogram()[0]) / band_total
        if band_ink <= 0.001:
            raise SystemExit(f"{OUT}: полоса «{name}» пустая")

    return img.size, ink, os.path.getsize(OUT)


def main():
    if not os.path.exists(SRC):
        raise SystemExit(f"нет файла {SRC}")

    build_splash(render_mascot())
    size, ink, length = verify()
    out(f"{os.path.basename(OUT):12} {size[0]}x{size[1]}  ink={ink:.3f}  {length} байт")


if __name__ == "__main__":
    main()
