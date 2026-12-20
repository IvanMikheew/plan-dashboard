#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_approvals.py — сборка страницы «✅ Согласование» дашборда плана.

Вход (канонический источник на ПК):
  C:\\Users\\user\\Desktop\\opencode\\согласование.md
      таблица: № | Что согласуем | Суть / что решить | Ссылка | Дата | Статус
      (+ опциональная колонка «Ответ», если появится)
      статусы: ждёт · ✅ согласовано · ✏️ правки · ❌ отклонено
      нумерация постоянная (номера не переиспользуются)
      если в колонке «Ссылка» указан путь к .md (относительно папки источника,
      напр. `документы\файл.md`) — файл обязан существовать (иначе FAIL),
      его полный текст конвертируется в HTML и встраивается в карточку
      (сворачиваемый блок «📄 Открыть документ целиком»), а исходный .md
      кладётся в payload.docs (base64) для кнопки «⬇ Скачать .md» (Blob, офлайн)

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
import base64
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


# --------------------------------------------------------------------------- doc md→html
# Встроенные документы (полный текст .md прямо в карточке пункта).
# Конвертер свой (без внешних зависимостей): заголовки h1–h6, абзацы, списки
# (вложенные, чекбоксы), таблицы, цитаты, блоки кода ```, hr, **жирный**,
# `код`, [текст](url), авто-ссылки; HTML экранируется.

LIST_RE = re.compile(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$")
MD_LINK_RE = re.compile(r"\[([^\]]+)\]\(([^)\s]+)\)")


def doc_inline(text: str) -> str:
    parts: list[str] = []

    def rep(m: re.Match) -> str:
        label, url = m.group(1), m.group(2)
        if not re.match(r"^(https?://|mailto:|#|/)", url):
            return m.group(0)
        parts.append('<a class="link-inline" href="%s" target="_blank" rel="noopener noreferrer">%s</a>'
                     % (html.escape(url, quote=True), inline(label)))
        return "\x01%d\x01" % (len(parts) - 1)

    s = MD_LINK_RE.sub(rep, text)
    s = inline(s)
    return re.sub(r"\x01(\d+)\x01", lambda m: parts[int(m.group(1))], s)


def render_doc_list(items: list[tuple[int, str, str]]) -> str:
    parts: list[str] = []
    stack: list[tuple[int, str]] = []  # (indent, tag)
    for indent, marker, text in items:
        tag = "ol" if re.match(r"^\d", marker) else "ul"
        if not stack:
            stack.append((indent, tag))
            parts.append("<%s>" % tag)
        elif indent > stack[-1][0]:
            stack.append((indent, tag))
            parts.append('<%s class="sub">' % tag)
        elif indent < stack[-1][0]:
            while len(stack) > 1 and indent < stack[-1][0]:
                parts.append("</%s>" % stack.pop()[1])
            if tag != stack[-1][1]:
                parts.append("</%s>" % stack[-1][1])
                stack[-1] = (stack[-1][0], tag)
                parts.append("<%s>" % tag)
        elif tag != stack[-1][1]:
            parts.append("</%s>" % stack[-1][1])
            stack[-1] = (stack[-1][0], tag)
            parts.append("<%s>" % tag)
        chk = re.match(r"^\[([ xX])\]\s+(.*)$", text)
        if chk:
            mark = "☑" if chk.group(1).lower() == "x" else "☐"
            parts.append('<li class="chk">%s %s</li>' % (mark, doc_inline(chk.group(2))))
        else:
            parts.append("<li>%s</li>" % doc_inline(text))
    while stack:
        parts.append("</%s>" % stack.pop()[1])
    return "".join(parts)


def md_doc_to_html(md_text: str) -> str:
    """Markdown-документ → HTML-фрагмент (для вставки внутрь карточки)."""
    lines = md_text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    out: list[str] = []
    i, n = 0, len(lines)
    para: list[str] = []

    def flush_para() -> None:
        nonlocal para
        if not para:
            return
        text = " ".join(x.strip() for x in para).strip()
        para = []
        if not text:
            return
        if text.startswith("_") and text.endswith("_") and text.count("_") == 2 and len(text) > 2:
            out.append('<p class="lead"><em>%s</em></p>' % doc_inline(text[1:-1]))
        else:
            out.append("<p>%s</p>" % doc_inline(text))

    while i < n:
        line = lines[i].rstrip()
        st = line.strip()
        if not st:
            flush_para()
            i += 1
            continue
        # блок кода ```
        if st.startswith("```"):
            flush_para()
            i += 1
            code_lines: list[str] = []
            while i < n and not lines[i].strip().startswith("```"):
                code_lines.append(lines[i].rstrip())
                i += 1
            if i < n:
                i += 1  # закрывающий ```
            out.append('<pre class="doc-pre"><code>%s</code></pre>'
                       % html.escape("\n".join(code_lines)))
            continue
        # таблица
        if st.startswith("|"):
            flush_para()
            rows: list[list[str]] = []
            while i < n and lines[i].strip().startswith("|"):
                rows.append(split_table_row(lines[i]))
                i += 1
            rows = [r for r in rows if not is_sep_row(r)]
            if rows:
                head, body = rows[0], rows[1:]
                h = ['<div class="tw"><table><thead><tr>']
                h += ["<th>%s</th>" % doc_inline(c) for c in head]
                h.append("</tr></thead><tbody>")
                for r in body:
                    cells = r + [""] * (len(head) - len(r)) if len(r) < len(head) else r[:len(head)]
                    h.append("<tr>" + "".join("<td>%s</td>" % doc_inline(c) for c in cells) + "</tr>")
                h.append("</tbody></table></div>")
                out.append("".join(h))
            continue
        # цитата
        if st.startswith(">"):
            flush_para()
            q_lines: list[str] = []
            while i < n and lines[i].strip().startswith(">"):
                q_lines.append(re.sub(r"^\s*>\s?", "", lines[i]))
                i += 1
            q_html: list[str] = []
            q_para: list[str] = []
            for ql in q_lines + [""]:
                if ql.strip():
                    q_para.append(ql.strip())
                elif q_para:
                    q_html.append("<p>%s</p>" % doc_inline(" ".join(q_para)))
                    q_para = []
            out.append("<blockquote>%s</blockquote>" % "".join(q_html))
            continue
        # список
        m = LIST_RE.match(line)
        if m:
            flush_para()
            items: list[tuple[int, str, str]] = []
            while i < n and lines[i].strip():
                mm = LIST_RE.match(lines[i])
                if mm:
                    indent = len(mm.group(1).replace("\t", "  "))
                    items.append((indent, mm.group(2), mm.group(3)))
                    i += 1
                elif items and re.match(r"^\s{2,}\S", lines[i]):
                    # продолжение пункта списка (отступ ≥2)
                    ind0, mk0, tx0 = items[-1]
                    items[-1] = (ind0, mk0, tx0 + " " + lines[i].strip())
                    i += 1
                else:
                    break
            out.append(render_doc_list(items))
            continue
        # заголовок (внутри карточки h1→h3, h2→h4, …)
        m = re.match(r"^(#{1,6})\s+(.*)$", st)
        if m:
            flush_para()
            lvl = min(len(m.group(1)) + 2, 6)
            out.append("<h%d>%s</h%d>" % (lvl, doc_inline(m.group(2)), lvl))
            i += 1
            continue
        # горизонтальная линия
        if re.match(r"^(-{3,}|\*{3,}|_{3,})$", st):
            flush_para()
            out.append("<hr>")
            i += 1
            continue
        para.append(st)
        i += 1
    flush_para()
    return "\n".join(out)


def find_md_paths(link_cell: str, base_dir: Path) -> list[Path]:
    """Ячейка «Ссылка» → существующие .md-файлы (путь в кавычках или как есть)."""
    parts = re.split(r"\s*(?:;|<br\s*/?>|\n)\s*", link_cell or "")
    found: list[Path] = []
    for p in parts:
        p = p.strip().strip("`").strip()
        if not p or not p.lower().endswith(".md"):
            continue
        cand = Path(p) if Path(p).is_absolute() else (base_dir / p)
        if not cand.exists():
            raise SystemExit("FAIL: документ из согласование.md не найден: %s" % p)
        if cand not in found:
            found.append(cand)
    return found


def render_doc_block(doc_id: str, doc: dict) -> str:
    """Сворачиваемый блок «📄 Открыть документ целиком» + кнопка скачивания .md."""
    c = ['<details class="doc" id="%s">' % doc_id]
    c.append('<summary><span class="doc-ico" aria-hidden="true">📄</span>'
             '<span class="doc-sum-t">Открыть документ целиком</span>'
             '<span class="doc-meta">%s · %d КБ · %d стр.</span></summary>'
             % (html.escape(doc["name"]), max(1, round(doc["chars"] / 1024)),
                doc["lines"]))
    c.append('<div class="doc-actions"><button type="button" class="doc-dl" data-doc="%s">'
             '⬇ Скачать .md</button></div>' % doc_id)
    c.append('<div class="doc-body">%s</div>' % doc["html"])
    c.append("</details>")
    return "".join(c)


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
        elif "приоритет" in hl or "ранг" in hl:
            idx["priority"] = j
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
    if item.get("priority"):
        c.append('<span class="prio">%s</span>' % inline(item["priority"]))
    c.append("</div>")
    if item["summary"]:
        c.append('<div class="asum">%s</div>' % inline(item["summary"]))
    if item["links_html"]:
        c.append('<div class="alinks">%s</div>' % "".join(item["links_html"]))
    if item.get("docs_html"):
        c.append('<div class="adocs">%s</div>' % item["docs_html"])
    if item.get("answer_html"):
        c.append('<div class="answer"><span class="k">Ответ</span> %s</div>' % item["answer_html"])
    if item["date"]:
        c.append('<div class="ameta">от %s</div>' % html.escape(fmt_date(item["date"])))
    c.append("</article>")
    return "".join(c)


# --------------------------------------------------------------------------- payload

def build_payload(md: str, now: datetime, base_dir: Path | None = None) -> dict:
    head, rows = read_table(md)
    if not head:
        raise SystemExit("FAIL: в источнике нет таблицы (шапка | № | Что согласуем | ... |)")
    idx = col_index(head)
    if base_dir is None:
        base_dir = DEFAULT_SOURCE.parent

    def cell(r: list[str], key: str) -> str:
        j = idx.get(key, -1)
        return r[j].strip() if 0 <= j < len(r) else ""

    items: list[dict] = []
    docs: dict[str, dict] = {}      # id → {name, b64 (исходный .md), html (для вёрстки)}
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
        docs_html: list[str] = []
        for k, p in enumerate(find_md_paths(link_cell, base_dir), 1):
            doc_id = "doc%d_%d" % (no, k)
            raw = p.read_bytes()
            if raw.startswith(b"\xef\xbb\xbf"):
                raw = raw[3:]  # BOM добавит JS при скачивании
            text = raw.decode("utf-8", errors="replace")
            doc = {
                "name": p.name,
                "html": md_doc_to_html(text),
                "chars": len(text),
                "lines": text.count("\n") + 1,
            }
            docs[doc_id] = {
                "name": pad_doc_name(p.name),
                "b64": base64.b64encode(raw).decode("ascii"),
            }
            docs_html.append(render_doc_block(doc_id, doc))
        items.append({
            "no": no,
            "group": group,
            "status": status_text,
            "status_class": cls,
            "title": cell(r, "title"),
            "summary": cell(r, "summary"),
            "links_html": parse_links(link_cell) if link_cell else [],
            "docs_html": "\n".join(docs_html),
            "date": cell(r, "date"),
            "priority": cell(r, "priority"),
            "answer_html": inline(cell(r, "answer")) if cell(r, "answer") else "",
        })

    def _prio_key(it):
        m = re.search(r"ранг\s*(\d+)", str(it.get("priority") or "").lower())
        return (0, int(m.group(1)), it["no"]) if m else (1, 10 ** 6, it["no"])
    wait = sorted([it for it in items if it["group"] == "wait"], key=_prio_key)
    for it in wait:
        if not re.search(r"ранг\s*\d+", str(it.get("priority") or "").lower()):
            raise SystemExit("FAIL: у ждущего пункта №%d нет приоритета — проставь колонку «Приоритет» (ранг N)" % it["no"])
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
        "n_docs": len(docs),
        "docs": docs,
    }


def pad_doc_name(name: str) -> str:
    """Имя файла для скачивания (как есть; функция — точка правки при необходимости)."""
    return name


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
    if data.get("n_docs") != expected.get("n_docs"):
        problems.append("n_docs %r != %r" % (data.get("n_docs"), expected.get("n_docs")))
    if data.get("docs") != expected.get("docs"):
        problems.append("docs (исходники .md для скачивания) не совпали")
    for it_needle in ("№1",):
        if it_needle not in blob:
            problems.append("нет маркера %s" % it_needle)
    # полные тексты документов реально внутри расшифрованного HTML
    all_html = data.get("waiting_html", "") + data.get("done_html", "")
    for needle in ("Макет страницы онлайн-записи", "Пакет под 152-ФЗ", "КОМПЛЕКТЫ ОБЪЯВЛЕНИЙ",
                   "Доплата за выезд", "КАРТА, аргументация", "Ресурсы сервера",
                   "Согласование (ежедневно", "Открыть документ целиком", "doc-dl"):
        if needle not in all_html:
            problems.append("в HTML нет маркера документа: %s" % needle)
    if problems:
        raise SystemExit("FAIL: verify — %s" % "; ".join(problems))
    print("verify OK: пунктов %d (ждут %d, согласовано/архив %d), встроенных документов %d, "
          "размер json %d символов"
          % (data["n_total"], data["n_wait"], data["n_done"], data.get("n_docs", 0), len(blob)))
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
    payload = build_payload(src.read_text(encoding="utf-8-sig"), now, base_dir=src.parent)
    payload_json = json.dumps(payload, ensure_ascii=False)

    if args.no_encrypt:
        PREVIEW.parent.mkdir(parents=True, exist_ok=True)
        PREVIEW.write_text(payload_json, encoding="utf-8")
        print("preview: %s (%d пунктов: ждут %d, архив %d, документов %d)"
              % (PREVIEW, payload["n_total"], payload["n_wait"], payload["n_done"],
                 payload.get("n_docs", 0)))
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
