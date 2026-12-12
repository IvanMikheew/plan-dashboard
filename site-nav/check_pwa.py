"""Авто-проверка PWA-настройки страниц plan-dashboard (ФИКС 12.12).

Запуск:  python site-nav/check_pwa.py        → PASS/FAIL по каждой проверке, exit 0/1

Что проверяется:
  * каждая страница *.html: viewport-fit=cover, apple-mobile-web-app-capable,
    mobile-web-app-capable, apple-mobile-web-app-status-bar-style, theme-color,
    apple-touch-icon, link rel=manifest;
  * внутренние ссылки (*.html — страницы сайта) БЕЗ target="_blank" (same-tab);
  * manifest.webmanifest — валидный JSON, display=standalone, icons существуют
    и имеют заявленные размеры (180/192/512).
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

REQUIRED_MARKERS = (
    ("viewport-fit=cover", "viewport-fit=cover"),
    ("apple-mobile-web-app-capable", 'name="apple-mobile-web-app-capable"'),
    ("mobile-web-app-capable", 'name="mobile-web-app-capable"'),
    ("status-bar-style", 'name="apple-mobile-web-app-status-bar-style"'),
    ("theme-color", 'name="theme-color"'),
    ("apple-touch-icon", 'rel="apple-touch-icon"'),
    ("manifest", 'rel="manifest"'),
)

RESULTS: list[tuple[str, bool, str]] = []


def ck(num: str, ok: bool, detail: str = "") -> None:
    RESULTS.append((num, bool(ok), detail))
    print(f"{'PASS' if ok else 'FAIL'} {num}" + ("" if ok else f" {detail}"), flush=True)


def internal_links_with_blank(html: str) -> list[str]:
    bad = []
    for m in re.finditer(r'<a\b[^>]*>', html):
        tag = m.group(0)
        href_m = re.search(r'href="([^"]*)"', tag)
        if not href_m:
            continue
        href = href_m.group(1)
        if re.match(r'https?://', href):
            continue                      # внешние ссылки — target _blank допустим
        if re.search(r'\.html($|#|\?)', href) and re.search(r'target="_blank"', tag):
            bad.append(tag[:80])
    return bad


def main() -> int:
    pages = sorted(ROOT.glob("*.html"))
    if not pages:
        ck("P-0", False, "страницы *.html не найдены")
        return 1

    for page in pages:
        html = page.read_text(encoding="utf-8")
        missing = [label for label, marker in REQUIRED_MARKERS if marker not in html]
        ck(f"P-{page.stem}-metas", not missing,
           f"нет меток: {', '.join(missing)}" if missing else "")
        blank = internal_links_with_blank(html)
        ck(f"P-{page.stem}-sametab", not blank,
           f"внутренние ссылки с target=_blank: {blank[:3]}" if blank else "")

    mf = ROOT / "manifest.webmanifest"
    if not mf.exists():
        ck("P-manifest", False, "manifest.webmanifest не найден")
    else:
        try:
            data = json.loads(mf.read_text(encoding="utf-8"))
        except json.JSONDecodeError as exc:
            data = None
            ck("P-manifest", False, f"не JSON: {exc}")
        if data is not None:
            ck("P-manifest", data.get("display") == "standalone"
               and data.get("start_url") and data.get("name")
               and data.get("theme_color"), f"поля: {sorted(data)}")
            for icon in data.get("icons", []):
                p = ROOT / icon["src"]
                ok = p.exists()
                detail = f"{icon['src']} не найдена"
                if ok:
                    try:
                        from PIL import Image
                        with Image.open(p) as im:
                            w, h = im.size
                        want = icon.get("sizes", "").split("x")[0]
                        ok = str(w) == want and w == h
                        detail = f"{icon['src']}: {w}x{h}, ждём {icon.get('sizes')}"
                    except Exception as exc:  # noqa: BLE001
                        ok = False
                        detail = f"{icon['src']}: {exc}"
                ck(f"P-icon-{p.name}", ok, detail)

    fails = [n for n, ok, _ in RESULTS if not ok]
    print(f"\nTOTAL: {len(RESULTS) - len(fails)} PASS, {len(fails)} FAIL"
          + (f" -> {fails}" if fails else ""))
    return 1 if fails else 0


if __name__ == "__main__":
    raise SystemExit(main())
