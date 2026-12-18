# -*- coding: utf-8 -*-
"""Фавикон plan-dashboard: подмигивающая жёлтая мордочка (зелёный контур, фирменные цвета PWA-иконки).

Генерирует в КОРНЕ репозитория (рядом с *.html):
    favicon.ico        16/32/48 multi-size (прозрачный фон)
    favicon-32.png     32x32
    favicon-16.png     16x16
    favicon.svg        вектор (та же геометрия, viewBox 0 0 64 64)
    apple-touch-icon.png  180x180, БЕЗ прозрачности (iOS сам скругляет) — жёлтая мордочка на зелёной плитке

Запуск: python site-nav/make_favicon.py
"""
from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
MASTER = 2048  # мастер-рендер (суперсэмпл), из него LANCZOS в целевые размеры

# Палитра: тёмно-зелёный = --accent PWA-иконки (site-nav/make_icons.py), жёлтый = её же DOT
YELLOW_TOP = (255, 226, 130)
YELLOW_BOT = (255, 197, 61)
GREEN = (30, 90, 64)        # контур/черты (WCAG на жёлтом 5.6:1, на белом 8.1:1)
GREEN_TOP = (52, 140, 102)
GREEN_BOT = (26, 82, 58)

# Геометрия в долях стороны S (единая для PNG/ICO и SVG)
FACE_R = 0.49
RING_W = 0.095
FEAT_W = 0.100
EYE_R = 0.088
EYE_DX, EYE_DY = 0.16, 0.075          # левый глаз (открытый)
WINK_DX, WINK_DY = 0.16, 0.045        # центр дуги подмигивания
WINK_RX, WINK_RY = 0.135, 0.105
SMILE_DY, SMILE_RX, SMILE_RY = 0.035, 0.275, 0.235
SMILE_A0, SMILE_A1 = 24, 156
WINK_A0, WINK_A1 = 198, 342


def _new_canvas(s: int) -> Image.Image:
    return Image.new("RGBA", (s, s), (0, 0, 0, 0))


def _grad_mask(s: int, mask: Image.Image, top, bot) -> Image.Image:
    col = Image.new("RGB", (1, s))
    px = col.load()
    for y in range(s):
        t = y / max(s - 1, 1)
        px[0, y] = tuple(int(top[i] + (bot[i] - top[i]) * t) for i in range(3))
    g = col.resize((s, s), Image.NEAREST).convert("RGBA")
    out = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    out.paste(g, (0, 0), mask)
    return out


def _arc(cx, cy, rx, ry, a0, a1, n=64):
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + ry * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def _polyline(img, pts, width, color):
    d = ImageDraw.Draw(img)
    d.line(pts, fill=color, width=width, joint="curve")
    r = width // 2
    for p in (pts[0], pts[-1]):
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=color)


def _features(img, S, color):
    c = S / 2
    r = int(EYE_R * S)
    ex, ey = c - EYE_DX * S, c - EYE_DY * S
    ImageDraw.Draw(img).ellipse([ex - r, ey - r, ex + r, ey + r], fill=color)
    pts = _arc(c + WINK_DX * S, c - WINK_DY * S, WINK_RX * S, WINK_RY * S, WINK_A0, WINK_A1, 48)
    _polyline(img, pts, int(FEAT_W * S), color)
    pts = _arc(c, c + SMILE_DY * S, SMILE_RX * S, SMILE_RY * S, SMILE_A0, SMILE_A1, 80)
    _polyline(img, pts, int(FEAT_W * S), color)


def render_face(s: int) -> Image.Image:
    """Мастер/размер s: прозрачный фон, жёлтый круг-градиент, зелёное кольцо, черты."""
    img = _new_canvas(s)
    c = s / 2
    r = FACE_R * s
    m = Image.new("L", (s, s), 0)
    ImageDraw.Draw(m).ellipse([c - r, c - r, c + r, c + r], fill=255)
    img = _grad_mask(s, m, YELLOW_TOP, YELLOW_BOT)
    rw = int(RING_W * s)
    rr = r - rw / 2
    ImageDraw.Draw(img).ellipse([c - rr, c - rr, c + rr, c + rr], outline=GREEN, width=rw)
    _features(img, s, GREEN)
    return img


def render_touch(s: int = 180) -> Image.Image:
    """apple-touch-icon: непрозрачная зелёная плитка (градиент) + жёлтая мордочка."""
    img = Image.new("RGB", (s, s), GREEN_BOT)
    col = Image.new("RGB", (1, s))
    px = col.load()
    for y in range(s):
        t = y / max(s - 1, 1)
        px[0, y] = tuple(int(GREEN_TOP[i] + (GREEN_BOT[i] - GREEN_TOP[i]) * t) for i in range(3))
    img = col.resize((s, s), Image.NEAREST).convert("RGBA")
    c = s / 2
    r = 0.36 * s
    m = Image.new("L", (s, s), 0)
    ImageDraw.Draw(m).ellipse([c - r, c - r, c + r, c + r], fill=255)
    fm = _grad_mask(s, m, YELLOW_TOP, YELLOW_BOT)
    img.alpha_composite(fm)
    _features(img, s, GREEN)
    return img.convert("RGB")


def svg_text() -> str:
    """Вектор, viewBox 0 0 64 64; геометрия = доли × 64."""
    S = 64.0
    c = 32.0
    r = FACE_R * S
    rw = RING_W * S
    rr = r - rw / 2

    def pt(dx, dy, rx, ry, a):
        return (c + dx + rx * math.cos(math.radians(a)), c + dy + ry * math.sin(math.radians(a)))

    # дуга подмигивания (∩)
    wcx, wcy = c + WINK_DX * S, c - WINK_DY * S
    wrx, wry = WINK_RX * S, WINK_RY * S
    w0 = (wcx + wrx * math.cos(math.radians(WINK_A0)), wcy + wry * math.sin(math.radians(WINK_A0)))
    w1 = (wcx + wrx * math.cos(math.radians(WINK_A1)), wcy + wry * math.sin(math.radians(WINK_A1)))
    # улыбка (∪)
    scx, scy = c, c + SMILE_DY * S
    srx, sry = SMILE_RX * S, SMILE_RY * S
    s0 = (scx + srx * math.cos(math.radians(SMILE_A0)), scy + sry * math.sin(math.radians(SMILE_A0)))
    s1 = (scx + srx * math.cos(math.radians(SMILE_A1)), scy + sry * math.sin(math.radians(SMILE_A1)))
    f = lambda v: ("%.2f" % v).rstrip("0").rstrip(".")
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" role="img" aria-label="Подмигивающая мордочка">
  <defs>
    <linearGradient id="y" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffe282"/>
      <stop offset="1" stop-color="#ffc53d"/>
    </linearGradient>
  </defs>
  <circle cx="32" cy="32" r="{f(r)}" fill="url(#y)"/>
  <circle cx="32" cy="32" r="{f(rr)}" fill="none" stroke="#1e5a40" stroke-width="{f(rw)}"/>
  <circle cx="{f(c - EYE_DX * S)}" cy="{f(c - EYE_DY * S)}" r="{f(EYE_R * S)}" fill="#1e5a40"/>
  <path d="M {f(w0[0])} {f(w0[1])} A {f(wrx)} {f(wry)} 0 0 1 {f(w1[0])} {f(w1[1])}" fill="none" stroke="#1e5a40" stroke-width="{f(FEAT_W * S)}" stroke-linecap="round"/>
  <path d="M {f(s0[0])} {f(s0[1])} A {f(srx)} {f(sry)} 0 0 1 {f(s1[0])} {f(s1[1])}" fill="none" stroke="#1e5a40" stroke-width="{f(FEAT_W * S)}" stroke-linecap="round"/>
</svg>
'''


def main() -> int:
    master = render_face(MASTER)
    png32 = master.resize((32, 32), Image.LANCZOS)
    png16 = master.resize((16, 16), Image.LANCZOS)
    png32.save(ROOT / "favicon-32.png", "PNG", optimize=True)
    png16.save(ROOT / "favicon-16.png", "PNG", optimize=True)
    ico_sizes = [16, 32, 48]
    ic = [master.resize((s, s), Image.LANCZOS) for s in ico_sizes]
    # ICO: база — 48px, в append_images — 16 и 32 (Pillow сам кладёт каждый кадр со своим размером)
    ic[-1].save(ROOT / "favicon.ico", format="ICO", sizes=[(s, s) for s in ico_sizes],
                append_images=ic[:-1])
    (ROOT / "favicon.svg").write_text(svg_text(), encoding="utf-8")
    render_touch(180).save(ROOT / "apple-touch-icon.png", "PNG", optimize=True)
    for n in ("favicon.ico", "favicon-16.png", "favicon-32.png", "favicon.svg", "apple-touch-icon.png"):
        print(n, (ROOT / n).stat().st_size, "байт")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
