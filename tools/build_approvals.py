#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_approvals.py — сборка страницы «✅ Согласование» дашборда плана.

Вход (канонический источник на ПК):
  C:\\Users\\user\\Desktop\\opencode\\согласование.md
      таблица: № | Что согласуем | Суть / что решить | Ссылка | Дата | Статус
      (+ опциональная колонка «Ответ», если появится)
      статусы: ждёт · ✅ согласовано · ✏️ правки · ❌ отклонено
      нумерация постоянная (номера не переиспользуются)

Выход (репозиторий plan-dashboard):
  approvals.html        — страница (шаблон tools/approvals_template.html; тот же
                          пароль PLAN_PASSWORD, что и plan.enc / navigator.enc)
  data/approvals.enc    — JSON-полезная нагрузка, зашифрованная через tools/crypt.js
                          (контейнер base64(salt16‖iv12‖ct+tag), PBKDF2 200k, AES-256-GCM;
                          крипто-контракт сайта НЕ меняется)

Пароль берётся ТОЛЬКО из переменной окружения PLAN_PASSWORD (скрипт её не печатает;
значение подставляет tools/sync_approvals.ps1 из .env). Ключ --no-encrypt — только
локальная отладка без шифрования (пишет data/_approvals_preview.json).

Запуск:
  python tools/build_approvals.py                 # сборка + шифрование + verify
  python tools/build_approvals.py --no-encrypt    # превью полезной нагрузки
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]          # plan-dashboard
DEFAULT_SOURCE = Path(r"C:\Users\user\Desktop\opencode\согласование.md")
TEMPLATE = ROOT / "tools" / "approvals_template.html"
OUT_HTML = ROOT / "approvals.html"
OUT_ENC = ROOT / "data" / "approvals.enc"
PREVIEW = ROOT / "data" / "_approvals_preview.json"
CRYPT_JS = ROOT / "tools" / "crypt.js"

# --------------------------------------------------------------------------- inline

CODE_RE = re.compile(r"`([^`\n]+)`")
URL_RE = re.compile(r"https?://[^\s<>\"'`]+")


def _code_html(content: str) -> str:
    c = content.strip()
    if re.match(r"^https?://", c):
        return ('<a class="link-inline" href="%s" target="_blank" rel="noopener noreferrer">%s</a>'
                % (html.escape(c, quote=True), html.escape(c)))
    return ('<code class="cp" data-copy="%s" title="Нажмите, чтобы скопировать">%s</code>'
            % (html.escape(content, quote=True), html.escape(content)))


def inline(text: str) -> str:
    """Инлайн-markdown → HTML: экранирование, `код`, **жирный**, авто-ссылки."""
    tokens: list[str] = []

    def stash(s: str) -> str:
        tokens.append(s)
        return "\x00%d\x00" % (len(tokens) - 1)

    s = CODE_RE.sub(lambda m: stash(_code_html(m.group(1))), text)
    s = html.escape(s, quote=True)
    s = re.sub(r"\*\*(.+?)\*\*", r"<strong>\1</strong>", s)

    def autolink(m: re.Match) -> str:
        url, tail = m.group(0), ""
        while url and url[-1] in ".,;:!?":
            tail = url[-1] + tail
            url = url[:-1]
        while url.endswith(")") and url.count("(") < url.count(")"):
            tail = ")" + tail
            url = url[:-1]
        if not url:
            return m.group(0)
        return ('<a class="link-inline" href="%s" target="_blank" rel="noopener noreferrer">%s</a>%s'
                % (html.escape(url, quote=True), html.escape(url), tail))

    s = URL_RE.sub(autolink, s)
    s = re.sub(r"\x00(\d+)\x00", lambda m: tokens[int(m.group(1))], s)
    return s


# --------------------------------------------------------------------------- table

def split_table_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [c.strip() for c in s.split("|")]


def is_sep_row(cells: list[str]) -> bool:
    return bool(cells) and all(re.match(r"^:?-{2,}:?$", c.strip()) for c in cells)


def read_table(md: str) -> tuple[list[str], list[list[str]]]:
    """Первая markdown-таблица файла → (шапка, строки)."""
    lines = md.replace("\r\n", "\n").split("\n")
    rows: list[list[str]] = []
    started = False
    for ln in lines:
        if ln.strip().startswith("|"):
            started = True
            rows.append(split_table_row(ln))
        elif started:
            break
    rows = [r for r in rows if not is_sep_row(r)]
    if not rows:
        return [], []
    return rows[0], rows[1:]


def col_index(head: list[str]) -> dict:
    idx: dict[str, int] = {}
    for j, h in enumerate(head):
        hl = h.lower()
        if "№" in h or hl.startswith("no") or "номер" in hl:
            idx["no"] = j
        elif "что соглас" in hl or "заголов" in hl:
            idx["title"] = j
        elif "суть" in hl or "решить" in hl or "описан" in hl:
            idx["summary"] = j
        elif "ссылк" in hl:
            idx["link"] = j
        elif "дата" in hl:
            idx["date"] = j
        elif "статус" in hl:
            idx["status"] = j
        elif "ответ" in hl or "коммент" in hl:
            idx["answer"] = j
    return idx


def classify(status_raw: str) -> tuple[str, str, str]:
    """→ (группа: wait|done, css-класс, нормализованный текст статуса)."""
    s = status_raw.strip()
    low = s.lower()
    if "отклон" in low or "❌" in s:
        return "done", "st-red", s or "❌ отклонено"
    if "согласован" in low or "✅" in s:
        return "done", "st-green", s or "✅ согласовано"
    if "правк" in low or "✏" in s:
        return "wait", "st-orange", s or "✏️ правки"
    return "wait", "st-yellow", s or "ждёт"


def fmt_date(raw: str) -> str:
    s = raw.strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})$", s)
    if m:
        return "%s.%s.%s" % (m.group(3), m.group(2), m.group(1))
    return s


def parse_links(cell: str) -> list[str]:
    """Ячейка «Ссылка» → список HTML-элементов (URL-кнопки + копируемые пути)."""
    parts = re.split(r"\s*(?:;|<br\s*/?>|\n)\s*", cell)
    out: list[str] = []
    for p in parts:
        p = p.strip()
        if not p:
            continue
        m = re.match(r"^`([^`]+)`$", p)
        if m:
            out.append('<code class="cp path-chip" data-copy="%s" title="Нажмите, чтобы скопировать">%s</code>'
                       % (html.escape(m.group(1), quote=True), html.escape(m.group(1))))
        elif re.match(r"^https?://", p):
            out.append('<a class="link-btn" href="%s" target="_blank" rel="noopener noreferrer">%s</a>'
                       % (html.escape(p, quote=True), html.escape(p)))
        else:
            out.append('<code class="cp path-chip" data-copy="%s" title="Нажмите, чтобы скопировать">%s</code>'
                       % (html.escape(p.strip("`"), quote=True), html.escape(p.strip("`"))))
    return out


ACCENT_CLASS = {"st-yellow": "ac-wait", "st-orange": "ac-edits",
                "st-green": "ac-ok", "st-red": "ac-no"}


def render_card(item: dict) -> str:
    accent = ACCENT_CLASS.get(item["status_class"], "ac-wait")
    c = ['<article class="acard %s" id="n%d">' % (accent, item["no"])]
    c.append('<div class="acard-top">')
    c.append('<span class="ano" aria-label="Номер %d">№%d</span>' % (item["no"], item["no"]))
    c.append('<div class="atitle">%s</div>' % inline(item["title"]))
    c.append('<span class="badge %s">%s</span>' % (item["status_class"], inline(item["status"])))
    c.append("</div>")
    if item["summary"]:
        c.append('<div class="asum">%s</div>' % inline(item["summary"]))
    if item["links_html"]:
        c.append('<div class="alinks">%s</div>' % "".join(item["links_html"]))
    if item.get("answer_html"):
        c.append('<div class="answer"><span class="k">Ответ</span> %s</div>' % item["answer_html"])
    if item["date"]:
        c.append('<div class="ameta">от %s</div>' % html.escape(fmt_date(item["date"])))
    c.append("</article>")
    return "".join(c)


# --------------------------------------------------------------------------- payload

def build_payload(md: str, now: datetime) -> dict:
    head, rows = read_table(md)
    if not head:
        raise SystemExit("FAIL: в источнике нет таблицы (шапка | № | Что согласуем | ... |)")
    idx = col_index(head)

    def cell(r: list[str], key: str) -> str:
        j = idx.get(key, -1)
        return r[j].strip() if 0 <= j < len(r) else ""

    items: list[dict] = []
    seen_no: set[int] = set()
    for r in rows:
        if not any(x.strip() for x in r):
            continue
        no_raw = cell(r, "no")
        m = re.search(r"\d+", no_raw)
        if not m:
            continue  # строка без номера — не пункт
        no = int(m.group(0))
        if no in seen_no:
            raise SystemExit("FAIL: номер №%d встречается дважды (номера не переиспользуются)" % no)
        seen_no.add(no)
        status_raw = cell(r, "status")
        group, cls, status_text = classify(status_raw)
        link_cell = cell(r, "link")
        items.append({
            "no": no,
            "group": group,
            "status": status_text,
            "status_class": cls,
            "title": cell(r, "title"),
            "summary": cell(r, "summary"),
            "links_html": parse_links(link_cell) if link_cell else [],
            "date": cell(r, "date"),
            "answer_html": inline(cell(r, "answer")) if cell(r, "answer") else "",
        })

    wait = sorted([it for it in items if it["group"] == "wait"], key=lambda x: x["no"])
    done = sorted([it for it in items if it["group"] == "done"], key=lambda x: x["no"])
    next_no = (max(seen_no) + 1) if seen_no else 1

    waiting_html = "".join(render_card(it) for it in wait)
    done_html = "".join(render_card(it) for it in done)
    if not wait:
        waiting_html = '<p class="empty">Сейчас ничего не ждёт решения 🎉</p>'
    if not done:
        done_html = '<p class="empty">Пока пусто — согласованные пункты появятся здесь.</p>'

    return {
        "title": "✅ Согласование",
        "generated": now.strftime("%d.%m.%Y %H:%M"),
        "generated_iso": now.isoformat(timespec="minutes"),
        "n_total": len(items),
        "n_wait": len(wait),
        "n_done": len(done),
        "next_no": next_no,
        "waiting_html": waiting_html,
        "done_html": done_html,
    }


# --------------------------------------------------------------------------- main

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
    problems = []
    if data.get("n_total") != expected["n_total"]:
        problems.append("n_total %r != %r" % (data.get("n_total"), expected["n_total"]))
    if data.get("waiting_html") != expected["waiting_html"]:
        problems.append("waiting_html не совпал")
    if data.get("done_html") != expected["done_html"]:
        problems.append("done_html не совпал")
    for it_needle in ("№1",):
        if it_needle not in blob:
            problems.append("нет маркера %s" % it_needle)
    if problems:
        raise SystemExit("FAIL: verify — %s" % "; ".join(problems))
    print("verify OK: пунктов %d (ждут %d, согласовано/архив %d), размер json %d символов"
          % (data["n_total"], data["n_wait"], data["n_done"], len(blob)))
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Сборка страницы Согласование (data/approvals.enc + approvals.html)")
    ap.add_argument("--source", default=str(DEFAULT_SOURCE))
    ap.add_argument("--no-encrypt", action="store_true", help="только превью JSON, без шифрования/HTML")
    args = ap.parse_args()

    src = Path(args.source)
    if not src.exists():
        raise SystemExit("FAIL: источник не найден: %s" % src)

    now = datetime.now()
    payload = build_payload(src.read_text(encoding="utf-8-sig"), now)
    payload_json = json.dumps(payload, ensure_ascii=False)

    if args.no_encrypt:
        PREVIEW.parent.mkdir(parents=True, exist_ok=True)
        PREVIEW.write_text(payload_json, encoding="utf-8")
        print("preview: %s (%d пунктов: ждут %d, архив %d)"
              % (PREVIEW, payload["n_total"], payload["n_wait"], payload["n_done"]))
        return 0

    if not TEMPLATE.exists():
        raise SystemExit("FAIL: нет шаблона %s" % TEMPLATE)

    b64 = encrypt_payload(payload_json)
    OUT_ENC.parent.mkdir(parents=True, exist_ok=True)
    OUT_ENC.write_text(b64, encoding="ascii")
    print("data/approvals.enc: %d симв. base64 (AES-256-GCM, PLAN_PASSWORD)" % len(b64))

    OUT_HTML.write_text(TEMPLATE.read_text(encoding="utf-8"), encoding="utf-8")
    print("approvals.html: %d симв." % OUT_HTML.stat().st_size)

    rc = verify_encrypted(payload)
    print("готово: обновлено %s; ждут решения %d, согласовано/архив %d; следующий №%d"
          % (payload["generated"], payload["n_wait"], payload["n_done"], payload["next_no"]))
    return rc


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
