#!/usr/bin/env python3
"""
Potato IPTV — экран загрузки (splashBackground) для webOS.

Зачем: webOS показывает картинку из appinfo.json (`splashBackground`,
PNG строго 1920x1080) сразу при запуске приложения — до того, как
Chromium отрисует первый кадр HTML. Без неё пользователь видит чёрный
экран и «ничего не происходит» несколько секунд.

Скрипт повторяет геометрию HTML-заставки из css/style.css:
  .splash-mascot  360x360, left 50% + margin-left -180px, top 386px;
  .splash-word    top 776px, font-size 128px, line-height 128px,
                  letter-spacing 0.06em, по центру кадра.
SVG вставляется целиком (весь viewBox с полями), как его рисует браузер:
обрезка по непрозрачным пикселям увеличила бы маскота относительно HTML.
Базовая линия надписи — 883px: измерена по рендеру index.html в headless
Chrome (чернила надписи занимают строки 791–887) и совпадает с расчётом
по метрикам Arial при line-height 128px. Ширина строки отличается от
Chrome примерно на 2%: в PyMuPDF доступен Helvetica-Bold, а не Arial
weight 900; положение, кегль и трекинг при этом соблюдены.

verify() сверяет готовый PNG не с «примерными полосами», а с прямоугольниками,
которые вернул build_splash(), и с геометрией из css/style.css: сдвинутый
маскот, потерянный трекинг или надпись, залезшая в полосу маскота, — ошибка.
Результат пишется во временный файл рядом с целью, проверяется и только потом
атомарно заменяет assets/splash.png; неудачная проверка не портит ассет.

Кадр на ~97.6% чёрный — это сознательное отклонение от рекомендации LG
(app-resources: splash «should NOT be a black screen»). Дизайн-язык
приложения — pure black #000 с белыми элементами (css/style.css), и белая
вспышка перед чёрным интерфейсом была бы хуже. Отклонение осознанное.

Лицензии инструментов (в .ipk не входят):
  PyMuPDF — AGPL-3.0 или коммерческая лицензия Artifex;
  Pillow  — MIT-CMU.
Запись в THIRD_PARTY_NOTICES.md — отдельная задача, файл в пакет не входит.

Использование:
    python tools/make_splash.py

Требует pymupdf и pillow:
    python -m pip install pymupdf pillow
"""

import contextlib
import os
import re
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
CSS = os.path.join(ROOT, "css", "style.css")
OUT = os.path.join(ROOT, "assets", "splash.png")

W, H = 1920, 1080
BG = (0, 0, 0)

# Геометрия заставки — значения из css/style.css (проверяются в verify()).
MASCOT_BOX = (780.0, 386.0, 1140.0, 746.0)   # left 50% -180, top 386, 360x360
TEXT_TOP = 776.0                              # .splash-word top
LINE_HEIGHT = 128.0                           # .splash-word line-height
FONT_SIZE = 128                               # .splash-word font-size
TRACKING_EM = 0.06                            # .splash-word letter-spacing
TRACKING = TRACKING_EM * FONT_SIZE            # 7.68px
BASELINE = 883.0                              # см. docstring
TEXT = "POTATO IPTV"
FONT = "hebo"                                 # Helvetica-Bold, базовый шрифт pymupdf

INK_MIN, INK_MAX = 0.01, 0.55
INK_THRESHOLD = 24                            # яркость, ниже — антиалиасинг/фон
INK_LUT = [0] * (INK_THRESHOLD + 1) + [255] * (255 - INK_THRESHOLD)
INK_OUTSIDE_TOLERANCE = 0                     # пикселей вне маскота и строки


def out(msg):
    """Печать, переживающая cp1252 в консоли Windows."""
    try:
        print(msg)
    except UnicodeEncodeError:
        print(msg.encode("ascii", "replace").decode("ascii"))


# ---------------------------------------------------------------- CSS contract

def css_block(selector):
    """Свойства одного блока css/style.css: 'top: 386px;' -> {'top': '386px'}."""
    try:
        with open(CSS, encoding="utf-8") as fh:
            css = fh.read()
    except OSError as err:
        raise SystemExit(f"{CSS} не читается: {err}") from err
    match = re.search(re.escape(selector) + r"\s*\{([^}]*)\}", css)
    if match is None:
        raise SystemExit(f"в {CSS} нет блока {selector}")
    props = {}
    for declaration in match.group(1).split(";"):
        if ":" in declaration:
            key, value = declaration.split(":", 1)
            props[key.strip()] = value.strip()
    return props


def css_px(props, key):
    match = re.fullmatch(r"(-?\d+(?:\.\d+)?)px", props.get(key, ""))
    if match is None:
        raise SystemExit(f"css: {key}={props.get(key)!r}, ожидалось значение в px")
    return float(match.group(1))


def css_em(props, key):
    match = re.fullmatch(r"(-?\d+(?:\.\d+)?)em", props.get(key, ""))
    if match is None:
        raise SystemExit(f"css: {key}={props.get(key)!r}, ожидалось значение в em")
    return float(match.group(1))


def css_geometry():
    """Геометрия заставки из CSS — эталон для verify()."""
    mascot = css_block(".splash-mascot")
    word = css_block(".splash-word")
    if mascot.get("left") != "50%":
        raise SystemExit("css: .splash-mascot.left должен быть 50%")
    left = W / 2.0 + css_px(mascot, "margin-left")
    top = css_px(mascot, "top")
    width = css_px(mascot, "width")
    height = css_px(mascot, "height")
    font_size = css_px(word, "font-size")
    return {
        "mascot_box": (left, top, left + width, top + height),
        "text_top": css_px(word, "top"),
        "line_height": css_px(word, "line-height"),
        "font_size": font_size,
        "tracking": css_em(word, "letter-spacing") * font_size,
    }


# -------------------------------------------------------------------- rendering

def load_svg_page():
    """Первая страница mascot.svg; битый/пустой файл — понятная ошибка."""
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
    return page


def render_mascot(page):
    """Весь viewBox SVG, растянутый в квадрат MASCOT_BOX (как <img> в CSS).

    -> (pixmap 360x360 RGBA, bbox непрозрачных пикселей внутри него).
    """
    x0, y0, x1, y1 = MASCOT_BOX
    zoom = pymupdf.Matrix(
        (x1 - x0) / page.rect.width,
        (y1 - y0) / page.rect.height,
    )
    pix = page.get_pixmap(matrix=zoom, alpha=True)
    if pix.n != 4:
        raise SystemExit(f"mascot.svg: рендер без альфа-канала (n={pix.n})")
    if (pix.width, pix.height) != (int(x1 - x0), int(y1 - y0)):
        raise SystemExit(
            f"mascot.svg: рендер {pix.width}x{pix.height}, "
            f"нужен {int(x1 - x0)}x{int(y1 - y0)}"
        )

    alpha = Image.frombytes("RGBA", (pix.width, pix.height), pix.samples).getchannel("A")
    box = alpha.getbbox()
    if box is None:
        raise SystemExit("mascot.svg: рендер пустой (нет непрозрачных пикселей)")
    return pix, box


def build_splash(mascot_pix, mascot_ink, geometry):
    """Рисует кадр во временный PNG. -> (путь к временному файлу, layout).

    layout — фактические прямоугольники, по которым verify() проверяет
    готовый файл: куда вставлен маскот, где строка надписи и какой ширины
    она должна получиться при текущем шрифте и трекинге.
    """
    doc = pymupdf.open()
    page = doc.new_page(width=W, height=H)
    page.draw_rect(pymupdf.Rect(0, 0, W, H), fill=BG)
    page.insert_image(pymupdf.Rect(*MASCOT_BOX), stream=mascot_pix.tobytes("png"))

    font = pymupdf.Font(fontname=FONT)
    advances = [font.text_length(ch, FONT_SIZE) for ch in TEXT]
    total = sum(advances) + TRACKING * (len(TEXT) - 1)
    x = (W - total) / 2.0
    for ch, advance in zip(TEXT, advances):
        if ch != " ":
            page.insert_text(
                pymupdf.Point(x, BASELINE),
                ch,
                fontname=FONT,
                fontsize=FONT_SIZE,
                color=(1, 1, 1),
            )
        x += advance + TRACKING

    handle, tmp = tempfile.mkstemp(
        prefix=".splash-", suffix=".png", dir=os.path.dirname(OUT)
    )
    os.close(handle)
    try:
        page.get_pixmap(matrix=pymupdf.Matrix(1, 1), alpha=False).save(tmp)
    except BaseException:
        with contextlib.suppress(OSError):
            os.remove(tmp)
        raise

    mx0, my0 = MASCOT_BOX[0], MASCOT_BOX[1]
    ix0, iy0, ix1, iy1 = mascot_ink
    layout = {
        "mascot_box": MASCOT_BOX,
        "mascot_ink": (mx0 + ix0, my0 + iy0, mx0 + ix1, my0 + iy1),
        "text_box": (0.0, geometry["text_top"], float(W),
                     geometry["text_top"] + geometry["line_height"]),
        "text_advance": total,
        "text_baseline": BASELINE,
    }
    return tmp, layout


# ----------------------------------------------------------------- verification

def int_box(box):
    """(x0, y0, x1, y1) с целыми координатами — формат PIL для crop/paste."""
    x0, y0, x1, y1 = box
    return (int(round(x0)), int(round(y0)), int(round(x1)), int(round(y1)))


def ink_bbox(gray, box):
    """bbox чернил внутри box в абсолютных координатах (или None)."""
    crop = gray.crop(int_box(box))
    mask = crop.point(INK_LUT)
    found = mask.getbbox()
    if found is None:
        return None
    left, top = int(round(box[0])), int(round(box[1]))
    return (left + found[0], top + found[1], left + found[2], top + found[3])


def differs(actual, expected):
    if isinstance(expected, tuple):
        return any(abs(a - e) > 0.01 for a, e in zip(actual, expected))
    return abs(actual - expected) > 0.01


def check_css_contract(layout, geometry):
    """Константы рисования обязаны совпадать с css/style.css."""
    pairs = [
        ("маскот", tuple(layout["mascot_box"]), tuple(geometry["mascot_box"])),
        ("top надписи", TEXT_TOP, geometry["text_top"]),
        ("line-height", LINE_HEIGHT, geometry["line_height"]),
        ("font-size", FONT_SIZE, geometry["font_size"]),
        ("letter-spacing", TRACKING, geometry["tracking"]),
    ]
    for name, actual, expected in pairs:
        if differs(actual, expected):
            raise SystemExit(
                f"CSS-контракт: {name}={actual}, в css/style.css {expected} — "
                "обновите константы в tools/make_splash.py"
            )
    if layout["text_box"][1] < layout["mascot_box"][3]:
        raise SystemExit("раскладка: строка надписи пересекает маскота")


def verify(path, layout, geometry):
    """Проверяет временный PNG: размер, формат, заливку и фактическую раскладку."""
    with Image.open(path) as raw:
        if raw.format != "PNG":
            raise SystemExit(f"{path}: формат {raw.format}, нужен PNG")
        if raw.mode != "RGB":
            raise SystemExit(f"{path}: режим {raw.mode}, нужен RGB без альфы")
        img = raw.convert("RGB")
    if img.size != (W, H):
        raise SystemExit(f"{path}: размер {img.size}, нужен {(W, H)}")
    gray = img.convert("L")

    total = float(W * H)
    ink = (total - gray.histogram()[0]) / total
    if not (INK_MIN <= ink <= INK_MAX):
        raise SystemExit(f"{path}: подозрительная заливка {ink:.3f}")

    check_css_contract(layout, geometry)

    # маскот: чернила на месте и совпадают с проекцией альфы SVG
    mascot_box = layout["mascot_box"]
    found = ink_bbox(gray, mascot_box)
    if found is None:
        raise SystemExit(f"{path}: полоса «маскот» пустая")
    expected = tuple(int(round(v)) for v in layout["mascot_ink"])
    drift = max(abs(a - b) for a, b in zip(found, expected))
    if drift > 4:
        raise SystemExit(
            f"{path}: маскот смещён: чернила {found}, ожидались {expected}"
        )

    # надпись: внутри строки CSS, по центру, с трекингом
    text_box = layout["text_box"]
    found = ink_bbox(gray, text_box)
    if found is None:
        raise SystemExit(f"{path}: полоса «надпись» пустая")
    width = found[2] - found[0]
    center = (found[0] + found[2]) / 2.0
    if abs(center - W / 2.0) > 6:
        raise SystemExit(f"{path}: надпись не по центру (центр {center:.1f})")
    baseline = layout["text_baseline"]
    if not (baseline - 4 <= found[3] <= baseline + 6):
        raise SystemExit(
            f"{path}: базовая линия надписи {found[3]}, ожидалась ~{baseline:.0f}"
        )
    expected_width = layout["text_advance"]
    if abs(width - expected_width) > expected_width * 0.06:
        raise SystemExit(
            f"{path}: ширина надписи {width}, ожидалась ~{expected_width:.0f} "
            "(потерян letter-spacing?)"
        )

    # ничего лишнего нигде: маскот не вылез из своего бокса, надпись — из строки
    outside = gray.copy()
    for box in (mascot_box, text_box):
        outside.paste(0, int_box(box))
    stray = W * H - outside.histogram()[0]
    if stray > INK_OUTSIDE_TOLERANCE:
        raise SystemExit(
            f"{path}: {stray} px чернил вне маскота и строки надписи "
            "(раскладка разъехалась)"
        )

    return img.size, ink, os.path.getsize(path)


# ------------------------------------------------------------------------- main

def main():
    geometry = css_geometry()
    page = load_svg_page()
    mascot_pix, mascot_ink = render_mascot(page)

    tmp, layout = build_splash(mascot_pix, mascot_ink, geometry)
    try:
        size, ink, length = verify(tmp, layout, geometry)
        os.replace(tmp, OUT)
        tmp = None
    finally:
        if tmp is not None:
            with contextlib.suppress(OSError):
                os.remove(tmp)

    out(f"{os.path.basename(OUT):12} {size[0]}x{size[1]}  ink={ink:.3f}  {length} байт")


if __name__ == "__main__":
    main()
