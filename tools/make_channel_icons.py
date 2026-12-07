#!/usr/bin/env python3
"""Potato IPTV — bundled channel icon pack (128x128 PNG, stdlib only).

The pack is a set of «НОЧНАЯ ПЕЧАТЬ» station marks: every icon is a printed
ticket stub (peat field, cream keyline, two ticket notches) carrying one bold
broadcast/control-room glyph — on-air monitor, newsprint, clapperboard,
chequered finish flag, VU meter, pinwheel, film reel, episode slates, broadcast
tower, test card, printer's asterisk. Shapes use only the five design inks and
stay bold enough to read at 10 feet; there is no fine texture.

No Pillow and no network access: a small RGBA rasterizer (4x supersampling)
plus a zlib/struct PNG writer. Output is written to a temp file, verified
(dimensions, RGBA, filter bytes, coverage, transparent margins, unique bytes)
and only then atomically moved into assets/branding/.

Usage:
    python tools/make_channel_icons.py
    python tools/make_channel_icons.py --check     # verify existing files only
    python tools/make_channel_icons.py --sheet     # also write a QA contact sheet
"""

import hashlib
import math
import os
import struct
import sys
import tempfile
import zlib

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT_DIR = os.path.join(ROOT, "assets", "branding")
SHEET_PATH = os.path.join(ROOT, "_shots", "branding-sheet.png")

SIZE = 128
SS = 4
DIM = SIZE * SS
COVERAGE_MIN = 0.50
COVERAGE_MAX = 0.85
MARGIN_MIN = 6
ROW_BYTES = 1 + SIZE * 4

# «НОЧНАЯ ПЕЧАТЬ» inks (docs/DESIGN.md).
PEAT = (23, 16, 9, 255)
CREAM = (242, 229, 204, 255)
SPROUT = (200, 155, 240, 255)
TALLY = (255, 180, 84, 255)
HUSK = (156, 135, 109, 255)
CLEAR = (0, 0, 0, 0)


class Canvas:
    """Supersampled RGBA canvas; shapes are opaque, CLEAR erases."""

    def __init__(self):
        self.pixels = bytearray(DIM * DIM * 4)

    def paint(self, predicate, color, box):
        x0, y0, x1, y1 = box
        px0 = max(0, int(x0 * SS))
        py0 = max(0, int(y0 * SS))
        px1 = min(DIM, int(x1 * SS) + 2)
        py1 = min(DIM, int(y1 * SS) + 2)
        payload = bytes(color)
        for py in range(py0, py1):
            sy = (py + 0.5) / SS
            base = py * DIM * 4
            for px in range(px0, px1):
                if predicate((px + 0.5) / SS, sy):
                    offset = base + px * 4
                    self.pixels[offset:offset + 4] = payload


def inside_rrect(x, y, x0, y0, x1, y1, radius):
    if x < x0 or x > x1 or y < y0 or y > y1:
        return False
    cx = min(max(x, x0 + radius), x1 - radius)
    cy = min(max(y, y0 + radius), y1 - radius)
    dx = x - cx
    dy = y - cy
    return dx * dx + dy * dy <= radius * radius


def fill_rect(canvas, x0, y0, x1, y1, color):
    canvas.paint(lambda x, y: x0 <= x <= x1 and y0 <= y <= y1, color, (x0, y0, x1, y1))


def fill_rrect(canvas, x0, y0, x1, y1, radius, color):
    def predicate(x, y):
        return inside_rrect(x, y, x0, y0, x1, y1, radius)
    canvas.paint(predicate, color, (x0, y0, x1, y1))


def ring_rrect(canvas, x0, y0, x1, y1, radius, thickness, color):
    def predicate(x, y):
        if not inside_rrect(x, y, x0, y0, x1, y1, radius):
            return False
        return not inside_rrect(x, y, x0 + thickness, y0 + thickness,
                                x1 - thickness, y1 - thickness, max(0, radius - thickness))
    canvas.paint(predicate, color, (x0, y0, x1, y1))


def fill_circle(canvas, cx, cy, radius, color):
    def predicate(x, y):
        dx = x - cx
        dy = y - cy
        return dx * dx + dy * dy <= radius * radius
    canvas.paint(predicate, color, (cx - radius, cy - radius, cx + radius, cy + radius))


def ring_circle(canvas, cx, cy, radius, thickness, color):
    inner = radius - thickness / 2.0
    outer = radius + thickness / 2.0

    def predicate(x, y):
        dx = x - cx
        dy = y - cy
        distance = dx * dx + dy * dy
        return inner * inner <= distance <= outer * outer
    canvas.paint(predicate, color, (cx - outer, cy - outer, cx + outer, cy + outer))


def erase_circle(canvas, cx, cy, radius):
    fill_circle(canvas, cx, cy, radius, CLEAR)


def line(canvas, x0, y0, x1, y1, width, color):
    dx = x1 - x0
    dy = y1 - y0
    length2 = dx * dx + dy * dy
    half2 = (width / 2.0) * (width / 2.0)

    def predicate(x, y):
        if length2 == 0:
            return (x - x0) ** 2 + (y - y0) ** 2 <= half2
        t = ((x - x0) * dx + (y - y0) * dy) / length2
        t = max(0.0, min(1.0, t))
        px = x0 + t * dx
        py = y0 + t * dy
        return (x - px) ** 2 + (y - py) ** 2 <= half2

    box = (min(x0, x1) - width, min(y0, y1) - width,
           max(x0, x1) + width, max(y0, y1) + width)
    canvas.paint(predicate, color, box)


def polygon(canvas, points, color):
    xs = [point[0] for point in points]
    ys = [point[1] for point in points]
    count = len(points)

    def predicate(x, y):
        inside = False
        previous = count - 1
        for index in range(count):
            xi, yi = points[index]
            xj, yj = points[previous]
            if (yi > y) != (yj > y) and x < (xj - xi) * (y - yi) / (yj - yi) + xi:
                inside = not inside
            previous = index
        return inside

    canvas.paint(predicate, color, (min(xs), min(ys), max(xs), max(ys)))


def arc(canvas, cx, cy, radius, thickness, start_deg, end_deg, color):
    inner = radius - thickness / 2.0
    outer = radius + thickness / 2.0

    def predicate(x, y):
        dx = x - cx
        dy = y - cy
        distance = dx * dx + dy * dy
        if distance < inner * inner or distance > outer * outer:
            return False
        angle = math.degrees(math.atan2(dy, dx))
        return start_deg <= angle <= end_deg

    canvas.paint(predicate, color, (cx - outer, cy - outer, cx + outer, cy + outer))


# --------------------------------------------------------------------- glyphs

def draw_tile(canvas):
    """Printed ticket stub: peat field, cream keyline, two side notches."""
    fill_rrect(canvas, 8, 8, 120, 120, 16, PEAT)
    ring_rrect(canvas, 8, 8, 120, 120, 16, 5, CREAM)
    erase_circle(canvas, 8, 64, 10)
    erase_circle(canvas, 120, 64, 10)


def icon_tv(canvas):
    draw_tile(canvas)
    fill_rrect(canvas, 30, 34, 98, 88, 6, CREAM)
    fill_rrect(canvas, 38, 42, 90, 80, 3, PEAT)
    fill_rect(canvas, 44, 50, 84, 58, SPROUT)
    fill_rect(canvas, 44, 64, 72, 72, CREAM)
    fill_circle(canvas, 88, 76, 6, TALLY)
    line(canvas, 64, 88, 64, 96, 6, CREAM)
    line(canvas, 48, 100, 80, 100, 6, CREAM)


def icon_news(canvas):
    draw_tile(canvas)
    fill_rrect(canvas, 32, 26, 96, 102, 5, CREAM)
    fill_rect(canvas, 40, 34, 88, 44, TALLY)
    fill_rect(canvas, 40, 52, 88, 58, PEAT)
    fill_rect(canvas, 40, 64, 88, 70, PEAT)
    fill_rect(canvas, 40, 76, 88, 82, PEAT)
    fill_rect(canvas, 40, 88, 68, 94, PEAT)


def icon_film(canvas):
    draw_tile(canvas)
    fill_rrect(canvas, 28, 56, 100, 100, 6, CREAM)
    polygon(canvas, [(28, 40), (100, 26), (100, 42), (28, 56)], CREAM)
    # Stripe bands are the top edge translated down by the stick thickness.
    for start, end in ((0.12, 0.25), (0.40, 0.53), (0.68, 0.81)):
        x0 = 28 + 72 * start
        y0 = 40 - 14 * start
        x1 = 28 + 72 * end
        y1 = 40 - 14 * end
        polygon(canvas, [(x0, y0), (x1, y1), (x1, y1 + 16), (x0, y0 + 16)], PEAT)
    fill_rect(canvas, 38, 68, 90, 76, PEAT)
    fill_rect(canvas, 38, 84, 72, 90, SPROUT)


def icon_sport(canvas):
    draw_tile(canvas)
    fill_rect(canvas, 30, 24, 38, 104, CREAM)
    fill_rect(canvas, 38, 28, 98, 88, CREAM)
    for row in range(4):
        for col in range(4):
            if (row + col) % 2:
                fill_rect(canvas, 38 + col * 15, 28 + row * 15,
                          38 + (col + 1) * 15, 28 + (row + 1) * 15, SPROUT)


def icon_music(canvas):
    draw_tile(canvas)
    bars = ((30, 34), (46, 50), (62, 62), (78, 42), (94, 56))
    for x, height in bars:
        fill_rrect(canvas, x, 100 - height, x + 10, 100, 3, CREAM)
    fill_rrect(canvas, 62, 38, 72, 50, 3, TALLY)


def icon_kids(canvas):
    draw_tile(canvas)
    polygon(canvas, [(64, 64), (64, 24), (94, 36)], CREAM)
    polygon(canvas, [(64, 64), (104, 64), (92, 94)], SPROUT)
    polygon(canvas, [(64, 64), (64, 104), (34, 92)], CREAM)
    polygon(canvas, [(64, 64), (24, 64), (36, 34)], SPROUT)
    fill_circle(canvas, 64, 64, 6, TALLY)


def icon_docs(canvas):
    draw_tile(canvas)
    fill_circle(canvas, 64, 64, 36, CREAM)
    for cx, cy in ((64, 46), (82, 64), (64, 82), (46, 64)):
        fill_circle(canvas, cx, cy, 9, PEAT)
    fill_circle(canvas, 64, 64, 10, SPROUT)


def icon_series(canvas):
    draw_tile(canvas)
    ring_rrect(canvas, 22, 26, 86, 90, 6, 5, HUSK)
    fill_rrect(canvas, 36, 38, 104, 104, 6, CREAM)
    polygon(canvas, [(56, 56), (56, 86), (82, 71)], PEAT)


def icon_radio(canvas):
    draw_tile(canvas)
    polygon(canvas, [(58, 102), (70, 102), (67, 52), (61, 52)], CREAM)
    line(canvas, 54, 86, 74, 86, 5, CREAM)
    line(canvas, 57, 70, 71, 70, 5, CREAM)
    for radius in (16, 24, 32):
        arc(canvas, 64, 48, radius, 5, -150, -30, CREAM)
    fill_circle(canvas, 64, 48, 6, TALLY)
    line(canvas, 44, 104, 84, 104, 5, CREAM)


def icon_testcard(canvas):
    draw_tile(canvas)
    fill_rrect(canvas, 24, 32, 104, 96, 4, CREAM)
    fill_rect(canvas, 32, 40, 96, 84, PEAT)
    colors = (CREAM, TALLY, SPROUT, HUSK, CREAM, TALLY)
    bar_width = 64 / 6.0
    for index, color in enumerate(colors):
        fill_rect(canvas, 32 + index * bar_width, 40,
                  32 + (index + 1) * bar_width, 84, color)
    fill_rect(canvas, 32, 88, 96, 92, SPROUT)


def icon_other(canvas):
    draw_tile(canvas)
    line(canvas, 34, 64, 94, 64, 11, CREAM)
    line(canvas, 49, 38, 79, 90, 11, CREAM)
    line(canvas, 79, 38, 49, 90, 11, CREAM)
    fill_circle(canvas, 64, 64, 8, SPROUT)


ICONS = (
    ("tv", icon_tv),
    ("news", icon_news),
    ("film", icon_film),
    ("sport", icon_sport),
    ("music", icon_music),
    ("kids", icon_kids),
    ("docs", icon_docs),
    ("series", icon_series),
    ("radio", icon_radio),
    ("testcard", icon_testcard),
    ("other", icon_other),
)


# ----------------------------------------------------------------- PNG writer

def chunk(tag, payload):
    crc = zlib.crc32(tag + payload) & 0xFFFFFFFF
    return struct.pack(">I", len(payload)) + tag + payload + struct.pack(">I", crc)


def png_bytes(width, height, rows):
    header = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", header)
            + chunk(b"IDAT", zlib.compress(rows, 9))
            + chunk(b"IEND", b""))


def downsample(canvas):
    """4x4 box filter in premultiplied alpha; returns filter-0 RGBA rows."""
    source = canvas.pixels
    out = bytearray()
    samples = SS * SS
    half = samples // 2
    for y in range(SIZE):
        out.append(0)
        for x in range(SIZE):
            a_sum = 0
            r_sum = 0
            g_sum = 0
            b_sum = 0
            for sy in range(SS):
                base = ((y * SS + sy) * DIM + x * SS) * 4
                for sx in range(SS):
                    offset = base + sx * 4
                    alpha = source[offset + 3]
                    if alpha:
                        a_sum += alpha
                        r_sum += source[offset] * alpha
                        g_sum += source[offset + 1] * alpha
                        b_sum += source[offset + 2] * alpha
            alpha_out = (a_sum + half) // samples
            if a_sum:
                out.extend(((r_sum + a_sum // 2) // a_sum,
                            (g_sum + a_sum // 2) // a_sum,
                            (b_sum + a_sum // 2) // a_sum,
                            alpha_out))
            else:
                out.extend((0, 0, 0, 0))
    return bytes(out)


def render(draw):
    canvas = Canvas()
    draw(canvas)
    return png_bytes(SIZE, SIZE, downsample(canvas))


# ------------------------------------------------------------------ verifier

def decode_png(path):
    """Parse our own PNG and return (width, height, rgba_rows, alpha_stats)."""
    with open(path, "rb") as handle:
        data = handle.read()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise SystemExit(f"{path}: не PNG (нет сигнатуры)")
    offset = 8
    chunks = {}
    while offset < len(data):
        length = struct.unpack(">I", data[offset:offset + 4])[0]
        tag = data[offset + 4:offset + 8]
        payload = data[offset + 8:offset + 8 + length]
        crc = struct.unpack(">I", data[offset + 8 + length:offset + 12 + length])[0]
        if zlib.crc32(tag + payload) & 0xFFFFFFFF != crc:
            raise SystemExit(f"{path}: CRC блока {tag!r} не совпал")
        chunks[tag] = payload
        offset += 12 + length
    width, height, depth, color_type, comp, filt, interlace = struct.unpack(
        ">IIBBBBB", chunks[b"IHDR"])
    if (width, height, depth, color_type, comp, filt, interlace) != (SIZE, SIZE, 8, 6, 0, 0, 0):
        raise SystemExit(f"{path}: заголовок {width}x{height} depth={depth} type={color_type}")
    raw = zlib.decompress(chunks[b"IDAT"])
    if len(raw) != SIZE * ROW_BYTES:
        raise SystemExit(f"{path}: распаковано {len(raw)} байт, ожидалось {SIZE * ROW_BYTES}")
    for y in range(SIZE):
        if raw[y * ROW_BYTES] != 0:
            raise SystemExit(f"{path}: строка {y} использует PNG-фильтр, ожидался 0")
    return width, height, raw, alpha_stats(raw)


def alpha_stats(raw):
    total = SIZE * SIZE
    opaque = 0
    min_x, min_y = SIZE, SIZE
    max_x, max_y = -1, -1
    for y in range(SIZE):
        row = y * ROW_BYTES + 1
        for x in range(SIZE):
            alpha = raw[row + x * 4 + 3]
            if alpha >= 128:
                opaque += 1
                min_x = min(min_x, x)
                min_y = min(min_y, y)
                max_x = max(max_x, x)
                max_y = max(max_y, y)
    return {
        "coverage": opaque / float(total),
        "bbox": (min_x, min_y, max_x, max_y),
        "center_alpha": raw[64 * ROW_BYTES + 1 + 64 * 4 + 3],
    }


def verify_file(path):
    width, height, raw, stats = decode_png(path)
    if stats["bbox"][0] < MARGIN_MIN or stats["bbox"][1] < MARGIN_MIN:
        raise SystemExit(f"{path}: содержимое ближе {MARGIN_MIN}px к краю ({stats['bbox']})")
    if stats["bbox"][2] > SIZE - 1 - MARGIN_MIN or stats["bbox"][3] > SIZE - 1 - MARGIN_MIN:
        raise SystemExit(f"{path}: содержимое ближе {MARGIN_MIN}px к краю ({stats['bbox']})")
    if not COVERAGE_MIN <= stats["coverage"] <= COVERAGE_MAX:
        raise SystemExit(f"{path}: подозрительное покрытие {stats['coverage']:.3f}")
    return {
        "width": width,
        "height": height,
        "raw": raw,
        "coverage": stats["coverage"],
        "bytes": os.path.getsize(path),
        "sha256": hashlib.sha256(open(path, "rb").read()).hexdigest(),
    }


# -------------------------------------------------------------------- compose

def sheet_bytes(images):
    """4x3 contact sheet for visual QA (written under _shots/)."""
    cols, rows = 4, 3
    cell = 160
    width = cols * cell
    height = rows * cell
    frame = bytearray(width * height * 4)
    for index, raw in enumerate(images):
        col = index % cols
        row = index // cols
        for y in range(SIZE):
            dst = ((row * cell + 16 + y) * width + col * cell + 16) * 4
            src = y * ROW_BYTES + 1
            frame[dst:dst + SIZE * 4] = raw[src:src + SIZE * 4]
    rows_out = bytearray()
    for y in range(height):
        rows_out.append(0)
        offset = y * width * 4
        rows_out.extend(frame[offset:offset + width * 4])
    return png_bytes(width, height, bytes(rows_out))


# ----------------------------------------------------------------------- main


def expected_names():
    names = []
    for entry in ICONS:
        names.append(entry[0])
    names.sort()
    return names


def disk_names():
    names = []
    for name in os.listdir(OUT_DIR):
        if name.lower().endswith(".png"):
            names.append(name[:-4])
    names.sort()
    return names


def verify_pack_names():
    on_disk = disk_names()
    expected = expected_names()
    if on_disk != expected:
        raise SystemExit(f"{OUT_DIR}: файлы {on_disk} не совпадают с манифестом {expected}")


def check_all():
    results = []
    seen = {}
    verify_pack_names()
    for entry in ICONS:
        name = entry[0]
        path = os.path.join(OUT_DIR, name + ".png")
        if not os.path.isfile(path):
            raise SystemExit(f"{path}: файла нет")
        info = verify_file(path)
        if info["sha256"] in seen:
            raise SystemExit(f"{path}: совпадает с {seen[info['sha256']]}")
        seen[info["sha256"]] = name
        results.append((name, info))
    return results


def generate_all():
    os.makedirs(OUT_DIR, exist_ok=True)
    staged = []
    results = []
    try:
        for name, draw in ICONS:
            payload = render(draw)
            handle, temp_path = tempfile.mkstemp(prefix="." + name + "-", suffix=".png", dir=OUT_DIR)
            os.close(handle)
            staged.append((temp_path, os.path.join(OUT_DIR, name + ".png")))
            with open(temp_path, "wb") as handle:
                handle.write(payload)
        for temp_path, target in staged:
            info = verify_file(temp_path)
            results.append((os.path.basename(target)[:-4], info))
        seen = {}
        for name, info in results:
            if info["sha256"] in seen:
                raise SystemExit(f"{name}: совпадает с {seen[info['sha256']]}")
            seen[info["sha256"]] = name
        for temp_path, target in staged:
            os.replace(temp_path, target)
        staged = []
        verify_pack_names()
        return results
    finally:
        for entry in staged:
            temp_path = entry[0]
            if os.path.exists(temp_path):
                os.remove(temp_path)


def write_sheet():
    images = []
    for entry in ICONS:
        name = entry[0]
        path = os.path.join(OUT_DIR, name + ".png")
        images.append(decode_png(path)[2])
    os.makedirs(os.path.dirname(SHEET_PATH), exist_ok=True)
    payload = sheet_bytes(images)
    with open(SHEET_PATH, "wb") as handle:
        handle.write(payload)
    print(f"sheet: {SHEET_PATH} ({len(payload)} байт)")


def utf8_streams():
    """Windows console defaults to cp1252; Cyrillic diagnostics must not crash."""
    for stream in (sys.stdout, sys.stderr):
        reconfigure = getattr(stream, "reconfigure", None)
        if reconfigure is not None:
            reconfigure(encoding="utf-8", errors="replace")


def main(argv):
    utf8_streams()
    unknown = [arg for arg in argv if arg not in ("--check", "--sheet")]
    if unknown:
        raise SystemExit("usage: python tools/make_channel_icons.py [--check] [--sheet]")
    results = check_all() if "--check" in argv else generate_all()
    for name, info in results:
        print(f"{name:10} {info['width']}x{info['height']}  "
              f"cover={info['coverage']:.3f}  {info['bytes']} байт  "
              f"sha256={info['sha256'][:12]}")
    print(f"channel icons: {len(results)} files, all verified")
    if "--sheet" in argv:
        write_sheet()
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
