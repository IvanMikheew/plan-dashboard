"""Инжектор PWA-меток для страниц plan-dashboard (ФИКС 12.12, iPhone home-screen webapp).

Запуск при добавлении/правке страницы (идемпотентен, ничего не дублирует):
    python site-nav/inject_pwa.py

Что делает с каждым *.html в корне plan-dashboard:
  1. viewport — приводит к `width=device-width, initial-scale=1, viewport-fit=cover`;
  2. добавляет при отсутствии: apple-mobile-web-app-capable, mobile-web-app-capable,
     apple-mobile-web-app-status-bar-style, apple-touch-icon, link rel=manifest;
  3. theme-color — добавляет пару светлый/тёмный ТОЛЬКО если её нет (существующие
     цвета страниц не трогает — они соответствуют своим темам);
  4. внутренние ссылки (страницы сайта *.html) — убирает target="_blank":
     webapp открывает разделы ВО ВКЛАДКЕ приложения (внешние ссылки не трогаются).

Проверка результата: python site-nav/check_pwa.py
"""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

VIEWPORT = '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">'
PWA_METAS = (
    '<meta name="apple-mobile-web-app-capable" content="yes">\n'
    '<meta name="mobile-web-app-capable" content="yes">\n'
    '<meta name="apple-mobile-web-app-status-bar-style" content="default">'
)
MANIFEST_LINK = '<link rel="manifest" href="manifest.webmanifest">'
TOUCH_ICON = '<link rel="apple-touch-icon" href="apple-touch-icon.png">'
FAVICON_LINKS = (
    '<link rel="icon" href="favicon.ico" sizes="any">\n'
    '<link rel="icon" type="image/png" sizes="32x32" href="favicon-32.png">\n'
    '<link rel="icon" type="image/svg+xml" href="favicon.svg">'
)
# пары theme-color для страниц без своих (светлая/тёмная тема этих страниц)
THEME_PAIR = (
    '<meta name="theme-color" media="(prefers-color-scheme: light)" content="#f7f5f2">\n'
    '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#1c1a17">'
)

INTERNAL_TARGET_RE = re.compile(
    r'(href="(?:https?://[^"]*)?[^"]*\.html[^"]*"[^>]*?)\s+target="_blank"')


def fix_viewport(html: str) -> str:
    def repl(m):
        tag = m.group(0)
        if "viewport-fit=cover" in tag:
            return tag
        return VIEWPORT
    return re.sub(r'<meta[^>]*name="viewport"[^>]*>', repl, html, count=1)


def fix_internal_targets(html: str) -> str:
    """Внутренние ссылки (страницы сайта) — только same-tab; внешние не трогаем."""
    def repl(m):
        head = m.group(1)
        if re.search(r'href="https?://', head):
            return m.group(0)          # внешняя ссылка — target=_blank допустим
        return head
    return INTERNAL_TARGET_RE.sub(repl, html)


def inject(html: str) -> str:
    html = fix_viewport(html)
    if "apple-mobile-web-app-capable" not in html:
        html = html.replace(VIEWPORT, VIEWPORT + "\n" + PWA_METAS, 1)
    if "name=\"theme-color\"" not in html:
        html = html.replace(VIEWPORT, VIEWPORT + "\n" + THEME_PAIR, 1)
    if "rel=\"apple-touch-icon\"" not in html:
        html = html.replace(VIEWPORT, VIEWPORT + "\n" + TOUCH_ICON, 1)
    if "rel=\"manifest\"" not in html:
        html = html.replace(VIEWPORT, VIEWPORT + "\n" + MANIFEST_LINK, 1)
    if "rel=\"icon\"" not in html:
        anchor = MANIFEST_LINK if MANIFEST_LINK in html else VIEWPORT
        html = html.replace(anchor, anchor + "\n" + FAVICON_LINKS, 1)
    html = fix_internal_targets(html)
    return html


def main() -> int:
    changed = 0
    for f in sorted(ROOT.glob("*.html")):
        before = f.read_text(encoding="utf-8")
        after = inject(before)
        if after != before:
            f.write_text(after, encoding="utf-8")
            changed += 1
            print(f"{f.name}: обновлён")
        else:
            print(f"{f.name}: без изменений")
    print(f"итого обновлено: {changed}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
