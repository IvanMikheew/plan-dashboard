"""Генерация иконок PWA для plan-dashboard (ФИКС 12.12, iPhone home-screen webapp).

Простая иконка без тяжёлых ассетов: скруглённый квадрат + «мишень целей»
(концентрические кольца) — узнаваемо и читается на 180/192/512 px.
Apple-touch-icon (180) — без прозрачности (iOS не любит alpha), 192/512 — PNG.

Запуск:  python site-nav/make_icons.py     (перезаписывает site-nav/icons/*.png)
Pillow — единственная зависимость (уже стоит).
"""
from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parent / "icons"
BG = (46, 125, 91)        # --accent сайта
BG_DARK = (28, 88, 62)    # лёгкий градиент-оттенок снизу
RING = (255, 255, 255)
DOT = (255, 214, 102)


def make_icon(size: int, rounded: bool) -> Image.Image:
    img = Image.new("RGB", (size, size), BG)
    d = ImageDraw.Draw(img)
    # мягкий вертикальный градиент
    for y in range(size):
        t = y / max(size - 1, 1)
        col = tuple(int(BG[i] + (BG_DARK[i] - BG[i]) * t) for i in range(3))
        d.line([(0, y), (size, y)], fill=col)
    # мишень: три кольца + ядро
    cx = cy = size // 2
    for r_frac, width_frac in ((0.36, 0.045), (0.24, 0.045)):
        r = int(size * r_frac)
        w = max(int(size * width_frac), 2)
        d.ellipse([cx - r, cy - r, cx + r, cy + r], outline=RING, width=w)
    r_core = int(size * 0.10)
    d.ellipse([cx - r_core, cy - r_core, cx + r_core, cy + r_core], fill=DOT)
    if rounded:
        # маска скругления (для manifest-иконок не обязательна, но смотрится аккуратно)
        mask = Image.new("L", (size, size), 0)
        md = ImageDraw.Draw(mask)
        rad = int(size * 0.20)
        md.rounded_rectangle([0, 0, size - 1, size - 1], radius=rad, fill=255)
        out = Image.new("RGB", (size, size), (255, 255, 255))
        out.paste(img, (0, 0), mask)
        return out
    return img


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    make_icon(512, rounded=True).save(OUT / "icon-512.png", "PNG")
    make_icon(192, rounded=True).save(OUT / "icon-192.png", "PNG")
    make_icon(180, rounded=False).save(OUT / "icon-180.png", "PNG")  # apple-touch-icon
    for f in sorted(OUT.glob("icon-*.png")):
        print(f.name, f.stat().st_size, "байт")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
