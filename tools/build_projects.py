#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_projects.py — сборка страницы «🗂 Проекты» дашборда плана.

Вход (канонические источники на ПК):
  C:\\Users\\user\\Desktop\\opencode\\документы\\проекты\\*.md
      карточки проектов (единая структура: Цель; Статус и следующий шаг;
      План/развилки; Риски; Документы; Хронология). Список и порядок проектов
      задаёт PROJECTS ниже; slug = имя файла без .md.
      Первая строка-заголовок «# ...» срезается (название берётся из PROJECTS),
      строка «_Обновлено ДД.ММ.ГГГГ..._» остаётся в тексте и тянет дату в meta.

Выход (репозиторий plan-dashboard):
  projects.html        — страница (шаблон tools/projects_template.html; тот же
                         пароль PLAN_PASSWORD, что и plan.enc / approvals.enc)
  data/projects.enc    — JSON-полезная нагрузка, зашифрованная через tools/crypt.js
                         (контракт сайта НЕ меняется: base64(salt16‖iv12‖ct+tag),
                         PBKDF2 200k, AES-256-GCM)

Пароль берётся ТОЛЬКО из переменной окружения PLAN_PASSWORD (скрипт её не печатает;
значение подставляет tools/sync_projects.ps1 из .env). Ключ --no-encrypt — только
локальная отладка без шифрования (пишет data/_projects_preview.json).

Запуск:
  python tools/build_projects.py                 # сборка + шифрование + verify
  python tools/build_projects.py --no-encrypt    # превью полезной нагрузки
"""
from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]          # plan-dashboard
SRC_DIR = Path(r"C:\Users\user\Desktop\opencode\документы\проекты")
TEMPLATE = ROOT / "tools" / "projects_template.html"
OUT_HTML = ROOT / "projects.html"
OUT_ENC = ROOT / "data" / "projects.enc"
PREVIEW = ROOT / "data" / "_projects_preview.json"
CRYPT_JS = ROOT / "tools" / "crypt.js"

# slug (= имя .md без расширения) → название на странице. Порядок = порядок в ленте.
PROJECTS = [
    ("отсрочка-от-армии", "Отсрочка от армии"),
    ("совместная-работа-с-матвеем", "Совместная работа с Матвеем"),
]

UPDATED_RE = re.compile(r"Обновлено\s+(\d{2}\.\d{2}\.\d{4})")

# маркеры, которые обязаны быть внутри расшифрованного HTML (контроль полноты)
MARKERS = {
    "отсрочка-от-армии": [
        "Уведомление № 1",
        "При предыдущем обращении по повестке",
        "приняты не были",
        "Прошу приобщить их к материалам моего личного дела",
        "30.03.2027",
        "ККПБ",
        "Уведомление № 2",
        "Заявление в канцелярию ККПБ",
        "Хронология",
    ],
    "совместная-работа-с-матвеем": [
        "30/70",
        "50/50",
        "20.12.2026",
        "зонтичн",
        "Хронология",
    ],
}
# запрещённые заглушки в конкретных проектах (должны быть убраны из текста)
FORBIDDEN = {
    "отсрочка-от-армии": ["[дата]"],
}

# импорт md→html конвертера из build_approvals.py (тот же движок, что у Согласования)
sys.path.insert(0, str(Path(__file__).resolve().parent))
from build_approvals import md_doc_to_html  # noqa: E402


def strip_first_heading(md_text: str) -> str:
    """Срезать первую строку-заголовок «# ...» (название проекта показывает страница)."""
    lines = md_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    for i, ln in enumerate(lines):
        if ln.strip():
            if ln.lstrip().startswith("# "):
                return "\n".join(lines[i + 1:]).lstrip("\n")
            break
    return md_text


def build_payload(src_dir: Path, now: datetime) -> dict:
    if not src_dir.exists():
        raise SystemExit("FAIL: папка источников не найдена: %s" % src_dir)
    items: list[dict] = []
    for slug, title in PROJECTS:
        p = src_dir / (slug + ".md")
        if not p.exists():
            raise SystemExit("FAIL: нет карточки проекта: %s" % p)
        text = p.read_text(encoding="utf-8-sig")
        m = UPDATED_RE.search(text)
        updated = m.group(1) if m else now.strftime("%d.%m.%Y")
        body_md = strip_first_heading(text)
        html = md_doc_to_html(body_md)
        if not html.strip():
            raise SystemExit("FAIL: пустой HTML проекта %s" % slug)
        items.append({
            "slug": slug,
            "title": title,
            "updated": updated,
            "source": str(p),
            "chars": len(text),
            "html": html,
        })
    return {
        "title": "🗂 Проекты",
        "generated": now.strftime("%d.%m.%Y %H:%M"),
        "generated_iso": now.isoformat(timespec="minutes"),
        "count": len(items),
        "projects": items,
    }


def encrypt_payload(payload_json: str) -> str:
    pw = os.environ.get("PLAN_PASSWORD")
    if not pw:
        raise SystemExit("FAIL: PLAN_PASSWORD не задан в окружении (пароль не печатается)")
    if not CRYPT_JS.exists():
        raise SystemExit("FAIL: нет %s" % CRYPT_JS)
    res = subprocess.run(["node", str(CRYPT_JS), "encrypt"],
                         input=payload_json.encode("utf-8"),
                         capture_output=True)
    if res.returncode != 0 or not res.stdout.strip():
        err = res.stderr.decode("utf-8", "replace").strip()
        raise SystemExit("FAIL: crypt.js encrypt: %s" % err)
    return res.stdout.decode("ascii").strip()


def verify_encrypted(expected: dict) -> int:
    res = subprocess.run(["node", str(CRYPT_JS), "decrypt", "--in", str(OUT_ENC)],
                         capture_output=True)
    if res.returncode != 0:
        raise SystemExit("FAIL: verify decrypt: %s" % res.stderr.decode("utf-8", "replace").strip())
    blob = res.stdout.decode("utf-8")
    data = json.loads(blob)
    problems: list[str] = []
    if data.get("count") != expected["count"]:
        problems.append("count %r != %r" % (data.get("count"), expected["count"]))
    got = {p.get("slug"): p for p in data.get("projects", [])}
    want = {p["slug"]: p for p in expected["projects"]}
    if list(got.keys()) != list(want.keys()):
        problems.append("порядок/состав проектов не совпал: %r vs %r" % (list(got.keys()), list(want.keys())))
    for slug, exp in want.items():
        g = got.get(slug)
        if not g:
            continue
        if g.get("title") != exp["title"]:
            problems.append("%s: title %r != %r" % (slug, g.get("title"), exp["title"]))
        if g.get("html") != exp["html"]:
            problems.append("%s: html не совпал с собранным" % slug)
        if g.get("updated") != exp["updated"]:
            problems.append("%s: updated %r != %r" % (slug, g.get("updated"), exp["updated"]))
        page_html = g.get("html", "")
        for needle in MARKERS.get(slug, []):
            if needle not in page_html:
                problems.append("%s: в HTML нет маркера %r" % (slug, needle))
        for bad in FORBIDDEN.get(slug, []):
            if bad in page_html:
                problems.append("%s: в HTML осталась заглушка %r" % (slug, bad))
    # названия проектов присутствуют в расшифрованном JSON
    for _slug, title in PROJECTS:
        if title not in blob:
            problems.append("в payload нет названия проекта: %s" % title)
    # страница на месте и ссылается на нужный контейнер/пароль-сессию
    if not OUT_HTML.exists():
        problems.append("нет %s" % OUT_HTML.name)
    else:
        page = OUT_HTML.read_text(encoding="utf-8")
        for needle in ("data/projects.enc", "plan_pw_v1", "id=\"lock-form\"", "site-nav/site-nav.js",
                       "approvals.html", "index.html"):
            if needle not in page:
                problems.append("в projects.html нет %r" % needle)
    if problems:
        raise SystemExit("FAIL: verify — %s" % "; ".join(problems))
    print("verify OK: проектов %d, размер json %d символов; маркеры и заголовки на месте"
          % (data["count"], len(blob)))
    for p in data["projects"]:
        print("  - %s | %s | обновлено %s | html %d симв."
              % (p["slug"], p["title"], p["updated"], len(p["html"])))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Сборка страницы Проекты (data/projects.enc + projects.html)")
    ap.add_argument("--source-dir", default=str(SRC_DIR))
    ap.add_argument("--no-encrypt", action="store_true", help="только превью JSON, без шифрования/HTML")
    args = ap.parse_args()

    now = datetime.now()
    payload = build_payload(Path(args.source_dir), now)
    payload_json = json.dumps(payload, ensure_ascii=False)

    if args.no_encrypt:
        PREVIEW.parent.mkdir(parents=True, exist_ok=True)
        PREVIEW.write_text(payload_json, encoding="utf-8")
        print("preview: %s (%d проектов)" % (PREVIEW, payload["count"]))
        return 0

    if not TEMPLATE.exists():
        raise SystemExit("FAIL: нет шаблона %s" % TEMPLATE)

    b64 = encrypt_payload(payload_json)
    OUT_ENC.parent.mkdir(parents=True, exist_ok=True)
    OUT_ENC.write_text(b64, encoding="ascii")
    print("data/projects.enc: %d симв. base64 (AES-256-GCM, PLAN_PASSWORD)" % len(b64))

    OUT_HTML.write_text(TEMPLATE.read_text(encoding="utf-8"), encoding="utf-8")
    print("projects.html: %d байт" % OUT_HTML.stat().st_size)

    rc = verify_encrypted(payload)
    print("готово: обновлено %s; проектов %d" % (payload["generated"], payload["count"]))
    return rc


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
