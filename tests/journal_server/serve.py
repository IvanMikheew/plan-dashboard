"""Харнесс «Журнал»/«Дашборд целей» (tz-goals-dashboard T5/T6, план тестов IMPLEMENTATION §4).

Настоящие страницы (journal.html / goals.html) + ФЕЙКОВЫЙ API (синтетика, без боевых
секретов и без боевых данных). Секреты фикстуры — только в памяти процесса:
  пароль сайта: 'fixture-test' (аргумент --password), токен: 'fixture-journal-token'.

Запуск:
  python serve.py [--port 8795] [--page journal|goals]
→ печатает READY <url>, страница: http://127.0.0.1:<port>/<page>.html

data/kek.enc и data/store.enc ГЕНЕРИРУЮТСЯ во временный каталог и отдаются оттуда —
боевые data/*.enc не трогаются. Контейнер = формат crypt.js
(base64(salt16‖iv12‖ct+tag), PBKDF2-HMAC-SHA256 200k → AES-256-GCM).
"""
from __future__ import annotations

import argparse
import base64
import json
import os
import sys
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parents[2]          # plan-dashboard
FIXTURE_PASSWORD = "fixture-test"
FIXTURE_TOKEN = "fixture-journal-token"

# ------------------------------------------------------- контейнеры (crypt.js)

def _encrypt(plaintext: str, password: str) -> str:
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
    os_ = os.urandom
    salt, iv = os_(16), os_(12)
    kdf = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=200000)
    key = kdf.derive(password.encode("utf-8"))
    ct = AESGCM(key).encrypt(iv, plaintext.encode("utf-8"), None)
    return base64.b64encode(salt + iv + ct).decode("ascii")


def make_data_dir(base_url: str, tmpdir: Path) -> Path:
    content_key = "fixture-content-key-0123456789"
    snap = {
        "meta": {"version": 3, "note": "фикстура харнесса — синтетика"},
        "api": {"base_url": base_url, "token": FIXTURE_TOKEN},
    }
    (tmpdir / "kek.enc").write_text(_encrypt(content_key, FIXTURE_PASSWORD), encoding="utf-8")
    (tmpdir / "store.enc").write_text(
        _encrypt(json.dumps(snap, ensure_ascii=False), content_key), encoding="utf-8")
    return tmpdir


# ------------------------------------------------------------- фейковый API

class FakeApi:
    def __init__(self):
        self.clients = [
            {"id": 1, "name": "Имя Пример", "phone": "+7 900 000-00-00",
             "address": "Кемерово, пр. Ленина 10", "is_new": False, "archived": False},
        ]
        self.sessions = [
            {"id": 1, "client_id": 1, "client_name": "Имя Пример",
             "client_address": "Кемерово, пр. Ленина 10",
             "date": "2030-01-15", "time": "15:00", "duration_min": 60,
             "price_rub": 1500, "type": "массаж", "is_new": False,
             "note": None, "calendar_event_id": None, "deleted_at": None},
            {"id": 2, "client_id": 1, "client_name": "Имя Пример",
             "client_address": "Кемерово, пр. Ленина 10",
             "date": "2020-01-01", "time": "12:00", "duration_min": 60,
             "price_rub": 1500, "type": "массаж", "is_new": True,
             "note": None, "calendar_event_id": None, "deleted_at": None},
        ]
        self.next_id = 3

    # синтетические ответы в форматах SPEC §5.2
    def summary(self):
        return {
            "week": {"start": "2026-12-07", "end": "2026-12-13"},
            "sessions": {"value": 6, "goal": 20, "delta_prev": 2, "source": "авто",
                         "value_pct": 30.0},
            "income": {"month": "2026-12", "sessions": 28400, "nonhourly": 4000,
                       "total": 32400, "goal_total": 400000, "goal_sessions": 120000,
                       "source": "авто", "total_pct": 8.1, "sessions_pct": 23.7},
            "growth_streak": {"value": 2, "source": "авто"},
            "new_share": {"value_pct": 40.0, "window_weeks": 4, "warn": False,
                          "source": "авто"},
            "funnel": {
                "steps": [
                    {"label": "Показы", "value": 1180, "source": "авто (CSV)"},
                    {"label": "Просмотры", "value": 154, "source": "авто (CSV)"},
                    {"label": "Контакты", "value": 7, "source": "авто (CSV, = сообщения)"},
                    {"label": "Записи", "value": 2, "source": "авто (Журнал)"},
                ],
                "conversions": {"shows_to_views_pct": 13.0, "views_to_contacts_pct": 4.5,
                                "contacts_to_bookings_pct": 28.6},
                "gap_key": "k_vm",
            },
            "goals_source": "plans.jsonl",
        }

    def forecast(self):
        return {
            "calc_version": 1,
            "target": {"bookings_per_week": 20, "goal_source": "plans.jsonl"},
            "fact": {"shows": 1186, "views": 156, "messages": 6.5, "sessions": 2},
            "k": {"k_mb": 0.55, "k_mb_origin": "default", "k_mb_pct": 55.0,
                  "k_mb_note": "учтено: 0 конверсий в выборке → 55% (default)",
                  "k_pv_pct": 13.15, "k_vm_pct": 4.17},
            "needs": [
                {"label": "Сообщения/нед", "need": 36, "now": 6.5, "deficit": 5.59,
                 "is_gap": False, "unit_note": ""},
                {"label": "Просмотры/нед", "need": 172, "now": 156, "deficit": 1.1,
                 "is_gap": True, "unit_note": "при конверсии просмотры→сообщения 21%"},
                {"label": "Показы/нед", "need": 1310, "now": 1186, "deficit": 1.1,
                 "is_gap": False, "unit_note": "при CTR 13,1%"},
            ],
            "steps": [
                {"conversion": "показы→просмотры", "key": "k_pv", "fact_pct": 13.15,
                 "status": None},
                {"conversion": "просмотры→сообщения", "key": "k_vm", "fact_pct": 4.17,
                 "status": None},
                {"conversion": "сообщения→записи", "key": "k_mb", "fact_pct": 55.0,
                 "status": "✅ не трогаем"},
            ],
            "gap_step": "просмотры→сообщения", "gap_key": "k_vm",
            "verdict": "не нужен ×5 трафика — нужно, чтобы те, кто уже смотрит, писали. "
                       "Давим на карточку/первый экран/отзывы/CTA, не на показы.",
            "iso_frontier": [{"k_vm_pct": 5.0, "views_per_week": 727},
                             {"k_vm_pct": 10.0, "views_per_week": 364},
                             {"k_vm_pct": 21.2, "views_per_week": 172}],
            "scenarios": [
                {"name": "текущая карточка", "k_pct": 4.17, "views_need": 873,
                 "condition": "просмотры ≥ 873/нед", "date": "вне горизонта 12 мес"},
                {"name": "при 21% (stretch)", "k_pct": 21.2, "views_need": 172,
                 "condition": "просмотры ≥ 172/нед", "date": "+2 нед"},
            ],
            "funnel": self.summary()["funnel"],
            "calendar_diff": {"status": "±0", "diffs": []},
            "new_share": {"value_pct": 40.0, "warn": False, "window_weeks": 4,
                          "source": "авто"},
            "growth_streak": {"value": 2, "source": "авто"},
            "goals_source": "plans.jsonl",
        }

    def achievements(self):
        return {
            "defs": [
                {"code": "week_sessions_10", "title": "10 сеансов за неделю",
                 "description": "Не меньше 10 записей за неделю"},
                {"code": "week_sessions_20", "title": "Цель: 20 за неделю",
                 "description": "Целевые 20 записей за неделю"},
                {"code": "first_nonhourly_income", "title": "Первый нечасовой рубль",
                 "description": "Первая продажа «нечасовых»"},
                {"code": "certificates_5", "title": "5 сертификатов",
                 "description": "Всего продано 5 сертификатов"},
            ],
            "awarded": [
                {"id": 1, "code": "week_sessions_10", "key": "2026-W49",
                 "awarded_at": "2026-12-06T10:00:00Z"},
            ],
        }

    def avito(self):
        return {
            "window": {"start": "2026-12-04", "end": "2026-12-10"},
            "shows": {"value": 1180, "delta_prev": 120, "source": "авто (CSV)"},
            "views": {"value": 154, "delta_prev": 12, "source": "авто (CSV)"},
            "contacts": {"value": 7, "delta_prev": 1, "source": "авто (CSV)"},
            "shows_to_views_pct": {"value": 13.0, "delta_prev": 0.5, "source": "авто (CSV)"},
        }


class Handler(BaseHTTPRequestHandler):
    data_dir: Path = None
    api: FakeApi = None

    def log_message(self, *args):
        pass

    def _json(self, obj, status=200):
        raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def _auth_ok(self):
        return self.headers.get("Authorization") == f"Bearer {FIXTURE_TOKEN}"

    def _body(self):
        n = int(self.headers.get("Content-Length", 0))
        return json.loads(self.rfile.read(n).decode("utf-8")) if n else {}

    # ------------------------------------------------------------- API
    def do_GET(self):
        u = urlparse(self.path)
        if u.path.startswith("/data/"):
            return self._static(self.data_dir / u.path.split("/")[-1])
        if u.path.startswith("/v1/"):
            if not self._auth_ok():
                return self._json({"error": {"code": "unauthorized", "message": "неверный токен"}}, 401)
            q = parse_qs(u.query)
            if u.path == "/v1/clients":
                needle = (q.get("q", [""])[0] or "").casefold()
                out = [c for c in self.api.clients
                       if needle in c["name"].casefold() or needle in (c["phone"] or "").casefold()]
                return self._json(out)
            if u.path.startswith("/v1/clients/"):
                cid = int(u.path.rstrip("/").split("/")[-1])
                for c in self.api.clients:
                    if c["id"] == cid:
                        return self._json(c)
                return self._json({"error": {"code": "not_found", "message": "нет"}}, 404)
            if u.path == "/v1/sessions":
                out = self.api.sessions
                if q.get("include_cancelled", ["false"])[0] != "true":
                    out = [s for s in out if not s["deleted_at"]]
                cid = q.get("client_id", [None])[0]
                if cid:
                    out = [s for s in out if s["client_id"] == int(cid)]
                return self._json(out)
            if u.path == "/v1/goals/summary":
                return self._json(self.api.summary())
            if u.path == "/v1/goals/forecast":
                return self._json(self.api.forecast())
            if u.path == "/v1/goals/achievements":
                return self._json(self.api.achievements())
            if u.path == "/v1/goals/snapshots":
                return self._json([])
            if u.path == "/v1/avito/summary":
                return self._json(self.api.avito())
            return self._json({"error": {"code": "not_found", "message": "нет"}}, 404)
        rel = u.path.lstrip("/") or "index.html"
        return self._static(ROOT / rel)

    def do_POST(self):
        u = urlparse(self.path)
        if not self._auth_ok():
            return self._json({"error": {"code": "unauthorized", "message": "неверный токен"}}, 401)
        body = self._body()
        if u.path == "/v1/sessions":
            sid = self.api.next_id
            self.api.next_id += 1
            s = {"id": sid, "client_id": 1, "client_name": body.get("name") or "Имя Пример",
                 "client_address": body.get("address") or "",
                 "date": body.get("date"), "time": body.get("time"),
                 "duration_min": body.get("duration_min"), "price_rub": body.get("price_rub"),
                 "type": body.get("type"),
                 "is_new": True if body.get("is_new") is None else bool(body.get("is_new")),
                 "note": body.get("note"), "calendar_event_id": None, "deleted_at": None}
            self.api.sessions.append(s)
            return self._json(s, 201)
        if u.path.endswith("/cancel"):
            sid = int(u.path.split("/")[-2])
            for s in self.api.sessions:
                if s["id"] == sid and not s["deleted_at"]:
                    s["deleted_at"] = "2026-12-11T00:00:00Z"
                    return self.send_response(204) or self.end_headers()
            return self._json({"error": {"code": "not_found", "message": "нет"}}, 404)
        return self._json({"error": {"code": "not_found", "message": "нет"}}, 404)

    def do_PATCH(self):
        u = urlparse(self.path)
        if not self._auth_ok():
            return self._json({"error": {"code": "unauthorized", "message": "неверный токен"}}, 401)
        body = self._body()
        sid = int(u.path.rstrip("/").split("/")[-1])
        for s in self.api.sessions:
            if s["id"] == sid:
                for k in ("date", "time", "is_new", "note"):
                    if k in body:
                        s[k] = body[k]
                return self._json(s)
        return self._json({"error": {"code": "not_found", "message": "нет"}}, 404)

    # ---------------------------------------------------------- статика
    def _static(self, path: Path):
        if not path.exists() or not path.is_file():
            self.send_response(404)
            self.end_headers()
            return
        ctype = "text/html; charset=utf-8" if path.suffix == ".html" else \
            ("application/javascript; charset=utf-8" if path.suffix == ".js"
             else "text/css; charset=utf-8" if path.suffix == ".css" else "application/octet-stream")
        raw = path.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8795)
    ap.add_argument("--page", choices=("journal", "goals"), default="journal")
    args = ap.parse_args()

    with tempfile.TemporaryDirectory(prefix="goals-harness-") as tmp:
        data_dir = make_data_dir(f"http://127.0.0.1:{args.port}", Path(tmp))
        Handler.data_dir = data_dir
        Handler.api = FakeApi()
        server = ThreadingHTTPServer(("127.0.0.1", args.port), Handler)
        print(f"READY http://127.0.0.1:{args.port}/{args.page}.html", flush=True)
        server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
