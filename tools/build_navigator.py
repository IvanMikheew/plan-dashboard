#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_navigator.py — сборка страницы «🧭 Навигатор» дашборда плана.

Вход (канонические источники на ПК):
  C:\\Users\\user\\Desktop\\opencode\\МАРШРУТИЗАТОР.md  (§1 выжимка, §2 где что лежит,
      §3 маршруты, §4 вывод, §5 регламент, §6 журнал изменений)
  C:\\Users\\user\\Desktop\\opencode\\ССЫЛКИ.md          (реестр рабочих ссылок)

Выход (репозиторий plan-dashboard):
  navigator.html        — страница (шаблон tools/navigator_template.html; под тем же
                          паролем PLAN_PASSWORD, что и plan.enc)
  data/navigator.enc    — JSON-полезная нагрузка, зашифрованная через tools/crypt.js
                          (контейнер base64(salt16‖iv12‖ct+tag), PBKDF2 200k, AES-256-GCM;
                          крипто-контракт сайта НЕ меняется)

Пароль берётся ТОЛЬКО из переменной окружения PLAN_PASSWORD (скрипт её не печатает;
значение подставляет tools/sync_navigator.ps1 из .env). Ключ --no-encrypt — только
локальная отладка без шифрования (пишет data/_navigator_preview.json).

Запуск:
  python tools/build_navigator.py                 # сборка + шифрование + verify
  python tools/build_navigator.py --no-encrypt    # превью полезной нагрузки
"""
from __future__ import annotations

import argparse
import html
import json
import os
import re
import sqlite3
import subprocess
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]          # plan-dashboard
DEFAULT_ROUTER = Path(r"C:\Users\user\Desktop\opencode\МАРШРУТИЗАТОР.md")
DEFAULT_LINKS = Path(r"C:\Users\user\Desktop\opencode\ССЫЛКИ.md")
TEMPLATE = ROOT / "tools" / "navigator_template.html"
OUT_HTML = ROOT / "navigator.html"
OUT_ENC = ROOT / "data" / "navigator.enc"
PREVIEW = ROOT / "data" / "_navigator_preview.json"
CRYPT_JS = ROOT / "tools" / "crypt.js"
VERIFY_MARKERS = ["Cal.com", "Матвей", "RAG", "google.com/spreadsheets"]

# --- карта чатов (сессий OpenCode): таблица «Название сессии · ID · Описание» ---
DEFAULT_DB = Path(os.environ.get("USERPROFILE", r"C:\Users\user")) / ".local" / "share" / "opencode" / "opencode.db"
DEFAULT_CHATS = Path(r"C:\Users\user\Desktop\opencode\документы\КАРТА-чатов-сессий-2026-12-17.md")
CHATS_MIN_OWNER = 7      # порог: сообщений владельца в сессии
CHATS_MAX_ROWS = 60
CHATS_SKIP_IDS = {"ses_failoverprobe"}                 # служебные пробы failover
CHATS_SKIP_TITLES = {"Однословный ответ ok"}

# --------------------------------------------------------------------------- inline

CODE_RE = re.compile(r"`([^`\n]+)`")
URL_RE = re.compile(r"https?://[^\s<>\"'`]+")
LIST_RE = re.compile(r"^(\s*)([-*]|\d+\.)\s+(.*)$")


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
        raw = m.group(0)
        url, tail = raw, ""
        while url and url[-1] in ".,;:!?":
            tail = url[-1] + tail
            url = url[:-1]
        while url.endswith(")") and url.count("(") < url.count(")"):
            tail = ")" + tail
            url = url[:-1]
        if not url:
            return raw
        return ('<a class="link-inline" href="%s" target="_blank" rel="noopener noreferrer">%s</a>%s'
                % (url, url, tail))

    s = URL_RE.sub(autolink, s)
    s = re.sub(r"\x00(\d+)\x00", lambda m: tokens[int(m.group(1))], s)
    return s


# --------------------------------------------------------------------------- blocks

def split_table_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|"):
        s = s[:-1]
    return [c.strip() for c in s.split("|")]


def is_sep_row(cells: list[str]) -> bool:
    return bool(cells) and all(re.match(r"^:?-{2,}:?$", c.strip()) for c in cells)


def render_list(items: list[tuple[int, str, str]]) -> str:
    base = min(it[0] for it in items)
    ordered = bool(re.match(r"\d+\.", items[0][1]))
    tag = "ol" if ordered else "ul"
    out = ["<%s>" % tag]
    sub_open = False
    for indent, _marker, text in items:
        if indent > base:
            if not sub_open:
                out.append('<ul class="sub">')
                sub_open = True
            out.append("<li>%s</li>" % inline(text))
        else:
            if sub_open:
                out.append("</ul>")
                sub_open = False
            out.append("<li>%s</li>" % inline(text))
    if sub_open:
        out.append("</ul>")
    out.append("</%s>" % tag)
    return "".join(out)


def md_to_html(lines: list[str]) -> str:
    """Мини-конвертер markdown: абзацы, списки (2 уровня), таблицы, заголовки h3+, hr."""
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
        if text.startswith("_") and text.endswith("_") and text.count("_") == 2:
            out.append('<p class="lead"><em>%s</em></p>' % html.escape(text[1:-1]))
        else:
            out.append("<p>%s</p>" % inline(text))

    while i < n:
        line = lines[i].rstrip()
        st = line.strip()
        if not st:
            flush_para()
            i += 1
            continue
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
                h += ["<th>%s</th>" % inline(c) for c in head]
                h.append("</tr></thead><tbody>")
                for r in body:
                    h.append("<tr>" + "".join("<td>%s</td>" % inline(c) for c in r) + "</tr>")
                h.append("</tbody></table></div>")
                out.append("".join(h))
            continue
        m = LIST_RE.match(line)
        if m:
            flush_para()
            items: list[tuple[int, str, str]] = []
            while i < n and lines[i].strip():
                mm = LIST_RE.match(lines[i])
                if not mm:
                    break
                indent = len(mm.group(1).replace("\t", "  "))
                items.append((indent, mm.group(2), mm.group(3)))
                i += 1
            out.append(render_list(items))
            continue
        m = re.match(r"^(#{3,6})\s+(.*)$", st)
        if m:
            flush_para()
            lvl = min(len(m.group(1)) + 1, 5)  # ### → h4
            out.append("<h%d>%s</h%d>" % (lvl, inline(m.group(2)), lvl))
            i += 1
            continue
        if re.match(r"^(-{3,}|\*{3,})$", st):
            flush_para()
            out.append("<hr>")
            i += 1
            continue
        para.append(st)
        i += 1
    flush_para()
    return "\n".join(out)


# --------------------------------------------------------------------------- sections

def split_h2(md: str) -> tuple[list[str], list[tuple[str, list[str]]]]:
    lines = md.replace("\r\n", "\n").split("\n")
    pre: list[str] = []
    secs: list[list] = []
    cur = None
    for ln in lines:
        if ln.startswith("## "):
            cur = [ln[3:].strip(), []]
            secs.append(cur)
        elif cur is None:
            pre.append(ln)
        else:
            cur[1].append(ln)
    return pre, [(t, ls) for t, ls in secs]


def strip_num(title: str) -> str:
    return re.sub(r"^\d+\.\s*", "", title).strip()


def find_sec(secs: list[tuple[str, list[str]]], key: str) -> list[str]:
    for t, ls in secs:
        if key.lower() in t.lower():
            return ls
    return []


def status_class(status: str) -> str:
    s = status.lower()
    if "канон" in s or "обновля" in s:
        return "st-green"
    if "живой" in s or "актуальн" in s or "исследован" in s:
        return "st-blue"
    if "ждёт" in s or "ждет" in s:
        return "st-yellow"
    if "устарел" in s:
        return "st-orange"
    return "st-gray"


def render_where(lines: list[str]) -> str:
    """§2 «Где что лежит»: таблица → карточки (тема / статус / путь / что внутри)."""
    rows: list[list[str]] = []
    started = False
    rest: list[str] = []
    for ln in lines:
        if ln.strip().startswith("|"):
            started = True
            rows.append(split_table_row(ln))
        elif started and ln.strip():
            rest.append(ln)
        elif not started and ln.strip() and not ln.startswith("#"):
            rest.append(ln)
    rows = [r for r in rows if not is_sep_row(r)]
    out: list[str] = []
    if rest:
        out.append(md_to_html(rest))
    if not rows:
        out.append(md_to_html(lines))
        return "\n".join(out)
    head = rows[0]
    idx = {}
    for j, h in enumerate(head):
        hl = h.lower()
        if "тема" in hl:
            idx["topic"] = j
        elif "путь" in hl:
            idx["path"] = j
        elif "что" in hl or "читат" in hl:
            idx["desc"] = j
        elif "статус" in hl:
            idx["status"] = j
    cards = ['<p class="hint">💡 Нажмите на путь или команду в рамке — скопируется. '
             'Ссылки открываются по тапу.</p>', '<div class="cards">']
    for r in rows[1:]:
        r = r + [""] * (len(head) - len(r))
        topic = r[idx.get("topic", 0)] if idx.get("topic", 0) < len(r) else ""
        path = r[idx["path"]] if idx.get("path", -1) >= 0 and idx["path"] < len(r) else ""
        desc = r[idx["desc"]] if idx.get("desc", -1) >= 0 and idx["desc"] < len(r) else ""
        status = r[idx.get("status", -1)] if idx.get("status", -1) >= 0 and idx["status"] < len(r) else ""
        c = ['<article class="card">']
        c.append('<div class="card-head"><div class="card-title">%s</div>' % inline(topic))
        if status:
            c.append('<span class="badge %s">%s</span>' % (status_class(status), inline(status)))
        c.append("</div>")
        if path:
            c.append('<div class="card-row"><span class="k">Путь</span><div class="v">%s</div></div>'
                     % inline(path))
        if desc:
            c.append('<div class="card-row"><span class="k">Что внутри / как читать</span>'
                     '<div class="v">%s</div></div>' % inline(desc))
        c.append("</article>")
        cards.append("".join(c))
    cards.append("</div>")
    out.append("\n".join(cards))
    return "\n".join(out)


def split_urls(cell: str) -> tuple[list[str], str]:
    urls: list[str] = []

    def sub(m: re.Match) -> str:
        u = m.group(0)
        while u and u[-1] in ".,;:":
            u = u[:-1]
        urls.append(u)
        return "\x01"

    rest = URL_RE.sub(sub, cell)
    rest = rest.replace("`\x01`", "\x01")
    rest = re.sub(r"\x01+", " ", rest)
    rest = re.sub(r"`\s*(?:POST\s*)?`", "", rest)
    rest = re.sub(r"\s+", " ", rest).strip()
    rest = rest.strip("·;,—-()").strip()
    if re.fullmatch(r"[()\s·;,—\-]*", rest or ""):
        rest = ""
    return urls, rest


def link_button(url: str) -> str:
    return ('<a class="link-btn" href="%s" target="_blank" rel="noopener noreferrer">%s</a>'
            % (html.escape(url, quote=True), html.escape(url)))


def render_links_md(md: str) -> tuple[str, int]:
    """ССЫЛКИ.md → группы-карточки с кликабельными кнопками. Возвращает (html, n_ссылок)."""
    pre, secs = split_h2(md)
    out: list[str] = []
    n_links = 0
    pre_html = md_to_html([l for l in pre if not l.startswith("# ")])
    if pre_html.strip():
        out.append(pre_html)
    for title, lines in secs:
        out.append('<h3 class="grp">%s</h3>' % inline(strip_num(title)))
        buf: list[str] = []
        i, n = 0, len(lines)
        while i < n:
            st = lines[i].strip()
            if st.startswith("|"):
                if buf:
                    out.append(md_to_html(buf))
                    buf = []
                rows: list[list[str]] = []
                while i < n and lines[i].strip().startswith("|"):
                    rows.append(split_table_row(lines[i]))
                    i += 1
                rows = [r for r in rows if not is_sep_row(r)]
                if not rows:
                    continue
                body = rows[1:] if len(rows) > 1 else []
                out.append('<div class="cards cols-2">')
                for r in body:
                    ttl = r[0] if r else ""
                    urls: list[str] = []
                    parts: list[str] = []
                    for c in r[1:]:
                        u, rest = split_urls(c)
                        urls += u
                        if rest:
                            parts.append(rest)
                    n_links += len(urls)
                    c_html = ['<article class="card link-card">']
                    c_html.append('<div class="card-title">%s</div>' % inline(ttl))
                    if urls:
                        c_html.append('<div class="lk-btns">%s</div>'
                                      % "".join(link_button(u) for u in urls))
                    if parts:
                        c_html.append('<div class="card-body">%s</div>'
                                      % inline(" · ".join(parts)))
                    c_html.append("</article>")
                    out.append("".join(c_html))
                out.append("</div>")
                buf = []
            else:
                buf.append(lines[i])
                i += 1
        if buf:
            out.append(md_to_html(buf))
    return "\n".join(out), n_links


# --------------------------------------------------------------------------- chats

def clean_snippet(text: str, limit: int = 160) -> str:
    """Первый запрос владельца → короткое описание сессии (одна строка, ≤ limit)."""
    s = str(text or "")
    s = re.sub(r"```.*?```", " ", s, flags=re.S)
    s = re.sub(r"!\[[^\]]*\]\([^)]*\)", " ", s)
    s = re.sub(r"\[([^\]]+)\]\([^)]*\)", r"\1", s)
    s = re.sub(r"[#>*_`~|]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" -—•·\t\"'")
    if len(s) > limit:
        cut = s[:limit].rsplit(" ", 1)[0].rstrip(",.;:—–- ")
        s = cut + "…"
    return s


def load_curated_descriptions(path: Path) -> dict[str, str]:
    """Описания «О чём» из КАРТА-чатов-сессий: id сессии → текст."""
    out: dict[str, str] = {}
    try:
        lines = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
    except Exception:
        return out
    for ln in lines:
        if not ln.strip().startswith("|"):
            continue
        cells = split_table_row(ln)
        if is_sep_row(cells):
            continue
        sid = None
        for c in cells:
            m = re.search(r"ses_[A-Za-z0-9]+", c)
            if m:
                sid = m.group(0)
                break
        if not sid or len(cells) < 3:
            continue
        desc = cells[-1].strip()
        if desc:
            out[sid] = desc
    return out


def build_chats_html(db_path: Path, curated_path: Path) -> tuple[str, int]:
    """Таблица «Название сессии | ID сессии | Описание» из opencode.db (read-only)."""
    if not Path(db_path).exists():
        print("WARN: нет базы сессий %s — раздел «Сессии» пустой" % db_path)
        return "", 0
    curated = load_curated_descriptions(curated_path)
    uri = "file:" + str(db_path).replace("\\", "/") + "?mode=ro"
    con = sqlite3.connect(uri, uri=True)
    try:
        cur = con.cursor()
        rows = cur.execute(
            """select s.id, s.title,
                  (select count(*) from session_message m where m.session_id=s.id and m.type='user') uc,
                  (select count(*) from session_message m where m.session_id=s.id) tc
               from session_v2 s where s.parent_id is null
               order by uc desc limit 120""").fetchall()
        picked = []
        for sid, title, uc, tc in rows:
            if uc < CHATS_MIN_OWNER or len(picked) >= CHATS_MAX_ROWS:
                continue
            if sid in CHATS_SKIP_IDS or (title or "").strip() in CHATS_SKIP_TITLES:
                continue
            picked.append((sid, (title or "").strip() or "—"))
        out = ['<p class="hint">💡 Чаты, где ты писал чаще всего (порог: сообщений владельца ≥ %d; служебные пробы исключены). '
               'Сортировка — по числу твоих сообщений. Нажми на ID — скопируется.</p>' % CHATS_MIN_OWNER,
               '<div class="tw"><table><thead><tr><th>Название сессии</th><th>ID сессии</th><th>Описание</th></tr></thead><tbody>']
        for sid, title in picked:
            desc = curated.get(sid, "")
            if not desc:
                m = cur.execute(
                    "select data from session_message where session_id=? and type='user' order by seq limit 1",
                    (sid,)).fetchone()
                if m:
                    try:
                        d = json.loads(m[0])
                        meta = d.get("metadata") or {}
                        desc = clean_snippet(meta.get("displayText") or d.get("text") or "")
                    except Exception:
                        desc = ""
            if not desc:
                desc = "—"
            id_html = ('<code class="cp" data-copy="%s" title="Нажмите, чтобы скопировать">%s</code>'
                       % (html.escape(sid, quote=True), html.escape(sid)))
            out.append("<tr><td>%s</td><td>%s</td><td>%s</td></tr>"
                       % (html.escape(title), id_html, html.escape(desc)))
        out.append("</tbody></table></div>")
        return "\n".join(out), len(picked)
    finally:
        con.close()


# --------------------------------------------------------------------------- payload

def build_payload(router_md: str, links_md: str, now: datetime,
                  chats_html: str = "", n_chats: int = 0) -> dict:
    pre, secs = split_h2(router_md)
    pre_clean = [l for l in pre if not l.startswith("# ")]
    summary_md = "\n".join(pre_clean) + "\n" + "\n".join(find_sec(secs, "Выжимка"))
    links_html, n_links = render_links_md(links_md)

    sections = [
        {"id": "summary", "title": "Выжимка — главное сейчас", "open": True,
         "html": md_to_html(summary_md.split("\n"))},
        {"id": "links", "title": "🔗 Ссылки", "open": True, "html": links_html},
        {"id": "where", "title": "Где что лежит", "open": False,
         "html": render_where(find_sec(secs, "Где что лежит"))},
        {"id": "chats", "title": "🗂 Сессии (чаты) — название · ID · описание", "open": False,
         "html": chats_html},
        {"id": "routes", "title": "Маршруты — если делаешь X, читай Y", "open": False,
         "html": md_to_html(find_sec(secs, "Маршруты"))},
        {"id": "conclusion", "title": "Общий вывод по направлениям", "open": False,
         "html": md_to_html(find_sec(secs, "вывод"))},
        {"id": "rules", "title": "Как обновлять (регламент)", "open": False,
         "html": md_to_html(find_sec(secs, "Как обновлять"))},
        {"id": "journal", "title": "Журнал изменений", "open": False,
         "html": md_to_html(find_sec(secs, "Журнал изменений"))},
    ]
    return {
        "title": "🧭 Навигатор",
        "generated": now.strftime("%d.%m.%Y %H:%M"),
        "generated_iso": now.isoformat(timespec="minutes"),
        "n_links": n_links,
        "n_sections": len(sections),
        "n_chats": n_chats,
        "sections": sections,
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


def verify_encrypted() -> int:
    res = subprocess.run(["node", str(CRYPT_JS), "decrypt", "--in", str(OUT_ENC)],
                         capture_output=True)
    if res.returncode != 0:
        raise SystemExit("FAIL: verify decrypt: %s" % res.stderr.decode("utf-8", "replace").strip())
    plain = res.stdout.decode("utf-8")
    data = json.loads(plain)
    blob = plain
    missing = [m for m in VERIFY_MARKERS if m not in blob]
    if missing:
        raise SystemExit("FAIL: verify — в расшифровке нет маркеров: %s" % ", ".join(missing))
    print("verify OK: %d разделов, %d ссылок, %d сессий, размер json %d символов; маркеры на месте: %s"
          % (len(data.get("sections", [])), data.get("n_links", 0), data.get("n_chats", 0), len(plain),
             ", ".join(VERIFY_MARKERS)))
    chats = next((s for s in data.get("sections", []) if s.get("id") == "chats"), None)
    if not chats or "<table>" not in (chats.get("html") or ""):
        raise SystemExit("FAIL: verify — в навигаторе нет таблицы «Сессии»")
    if "Название сессии" not in chats["html"] or "ID сессии" not in chats["html"]:
        raise SystemExit("FAIL: verify — в таблице «Сессии» нет колонок «Название сессии» / «ID сессии»")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description="Сборка страницы Навигатор (data/navigator.enc + navigator.html)")
    ap.add_argument("--router", default=str(DEFAULT_ROUTER))
    ap.add_argument("--links", default=str(DEFAULT_LINKS))
    ap.add_argument("--db", default=str(DEFAULT_DB), help="база OpenCode (сессии → таблица «Сессии»)")
    ap.add_argument("--chats-doc", default=str(DEFAULT_CHATS), help="КАРТА чатов (готовые описания «О чём»)")
    ap.add_argument("--no-encrypt", action="store_true", help="только превью JSON, без шифрования/HTML")
    args = ap.parse_args()

    router_path, links_path = Path(args.router), Path(args.links)
    for p in (router_path, links_path):
        if not p.exists():
            raise SystemExit("FAIL: источник не найден: %s" % p)

    now = datetime.now()
    chats_html, n_chats = build_chats_html(Path(args.db), Path(args.chats_doc))
    payload = build_payload(router_path.read_text(encoding="utf-8"),
                            links_path.read_text(encoding="utf-8"), now,
                            chats_html, n_chats)
    payload_json = json.dumps(payload, ensure_ascii=False)

    if args.no_encrypt:
        PREVIEW.parent.mkdir(parents=True, exist_ok=True)
        PREVIEW.write_text(payload_json, encoding="utf-8")
        print("preview: %s (%d разделов, %d ссылок, %d сессий)" % (PREVIEW, payload["n_sections"], payload["n_links"], n_chats))
        return 0

    if not TEMPLATE.exists():
        raise SystemExit("FAIL: нет шаблона %s" % TEMPLATE)

    b64 = encrypt_payload(payload_json)
    OUT_ENC.parent.mkdir(parents=True, exist_ok=True)
    OUT_ENC.write_text(b64, encoding="ascii")
    print("data/navigator.enc: %d симв. base64 (AES-256-GCM, PLAN_PASSWORD)" % len(b64))

    OUT_HTML.write_text(TEMPLATE.read_text(encoding="utf-8"), encoding="utf-8")
    print("navigator.html: %d симв." % OUT_HTML.stat().st_size)

    rc = verify_encrypted()
    print("готово: обновлено %s; разделов %d, ссылок %d, сессий %d"
          % (payload["generated"], payload["n_sections"], payload["n_links"], n_chats))
    return rc


if __name__ == "__main__":
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    raise SystemExit(main())
