"""T4 tz-goals-dashboard: sync_avito_daily.py — парсинг CSV (Windows-1251), upsert,
идемпотентность, --dry-run, ошибки сети (TASKS T4).

Боевой CSV читается ТОЛЬКО на чтение (SHA-256 до/после); синтетика — tmp-файлы.
"""
from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import pytest

TOOLS_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOLS_DIR))

import sync_avito_daily as sync  # noqa: E402

REAL_CSV = sync.DEFAULT_CSV

HEADER = "дата,объявление_id,показы,просмотры,контакты,записи,записи_старые,записи_новые,источник"
FIXTURE_LINES = [
    HEADER,
    "2026-11-01,8547421312,,8,0,,0,0,avito-api",
    "2026-11-02,8547421312,119,20,1,1,1,0,avito-api",
    "2026-11-03,8547421312,21,21,2,0,0,0,avito-api",
]


@pytest.fixture()
def fixture_csv(tmp_path):
    p = tmp_path / "статистика-авито.csv"
    p.write_bytes(("\n".join(FIXTURE_LINES) + "\n").encode("cp1251"))
    return p


class StubAPI(BaseHTTPRequestHandler):
    posts: list = []
    fail = False

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        StubAPI.posts.append({"path": self.path,
                              "auth": self.headers.get("Authorization", ""),
                              "body": json.loads(body.decode("utf-8"))})
        if StubAPI.fail:
            self.send_response(500)
            self.end_headers()
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"upserted": len(json.loads(body.decode('utf-8')))},
                                    ensure_ascii=False).encode("utf-8"))


@pytest.fixture()
def stub():
    server = HTTPServer(("127.0.0.1", 0), StubAPI)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    StubAPI.posts = []
    StubAPI.fail = False
    yield (f"http://127.0.0.1:{server.server_address[1]}", StubAPI)
    server.shutdown()


def _run(script_args, env_extra):
    env = dict(os.environ)
    env.update(env_extra)
    return subprocess.run([sys.executable, str(TOOLS_DIR / "sync_avito_daily.py"),
                           *script_args], capture_output=True, text=True,
                          encoding="utf-8", errors="replace", env=env, timeout=60)


# T4-1/4-2: парсинг фикстуры cp1251; пустые показы → None (NULL), не 0
def test_parse_fixture_cp1251(fixture_csv):
    rows = sync.parse_csv(fixture_csv)
    assert len(rows) == 3
    assert rows[0]["shows"] is None            # NULL, не 0 (строка 2026-11-01)
    assert rows[0]["views"] == 8 and rows[0]["contacts"] == 0
    assert rows[1]["shows"] == 119
    assert rows[0]["date"] == "2026-11-01" and rows[0]["listing_id"] == "8547421312"
    assert rows[0]["source"] == "avito-api"


# T3-2 (grep-критерий): колонки «записи» CSV не переносятся и не читаются в коде
def test_record_columns_never_mapped(fixture_csv):
    rows = sync.parse_csv(fixture_csv)
    for row in rows:
        assert set(row) == {"date", "listing_id", "shows", "views", "contacts", "source"}
    assert not set(sync.COLUMNS.values()) & {"записи", "записи_старые", "записи_новые"}
    # в модулях расчёта нет чтения колонок счётчиков записей из CSV
    api_dir = TOOLS_DIR.parent.parent / "massage-mentor-kb" / "clients-api"
    for mod in ("db.py", "goals.py", "forecast.py", "app.py", "sync_avito_daily.py"):
        src = (TOOLS_DIR / mod).read_text(encoding="utf-8") if (TOOLS_DIR / mod).exists() \
            else (api_dir / mod).read_text(encoding="utf-8")
        assert 'get("записи' not in src and "['записи" not in src and '"записи_старые"' not in src, mod


# T4-4: --dry-run печатает план и не пишет в API
def test_dry_run_no_api(fixture_csv, stub):
    url, api = stub
    r = _run(["--csv", str(fixture_csv), "--url", url, "--dry-run"],
             {"CLIENTS_API_TOKEN": "secret-token-xyz"})
    assert r.returncode == 0, r.stderr
    assert "dry-run" in r.stdout and "3 строк" in r.stdout
    assert api.posts == []
    assert "secret-token-xyz" not in r.stdout + r.stderr   # T4-5: токена в выводе нет


# T4-1/4-6: прогон → все строки; повторный — идемпотентен; CSV не изменён
def test_push_idempotent_and_csv_untouched(fixture_csv, stub):
    url, api = stub
    digest_before = hashlib.sha256(fixture_csv.read_bytes()).hexdigest()
    env = {"CLIENTS_API_TOKEN": "secret-token-xyz"}
    r1 = _run(["--csv", str(fixture_csv), "--url", url], env)
    r2 = _run(["--csv", str(fixture_csv), "--url", url], env)
    assert r1.returncode == 0 and r2.returncode == 0, r1.stderr + r2.stderr
    assert "upserted" in r1.stdout
    assert len(api.posts) == 2
    assert api.posts[0]["auth"] == "Bearer secret-token-xyz"
    assert api.posts[0]["body"] == api.posts[1]["body"]     # повтор — те же строки (upsert)
    assert len(api.posts[0]["body"]) == 3
    assert "secret-token-xyz" not in r1.stdout + r1.stderr + r2.stdout + r2.stderr
    assert hashlib.sha256(fixture_csv.read_bytes()).hexdigest() == digest_before


# T4-6: ошибка сети → exit 1 + понятное сообщение; повтор после восстановления догружает
def test_network_error_then_recovery(fixture_csv, stub):
    url, api = stub
    api.fail = True
    r = _run(["--csv", str(fixture_csv), "--url", url],
             {"CLIENTS_API_TOKEN": "secret-token-xyz"})
    assert r.returncode == 1
    assert "ошибка сети" in r.stderr
    api.fail = False
    r2 = _run(["--csv", str(fixture_csv), "--url", url],
              {"CLIENTS_API_TOKEN": "secret-token-xyz"})
    assert r2.returncode == 0
    assert len(api.posts[-1]["body"]) == 3                  # догрузка целиком


def test_no_config_exit2(fixture_csv):
    env = {"CLIENTS_API_TOKEN": ""}
    r = _run(["--csv", str(fixture_csv)], env)
    assert r.returncode == 2


# T4-1..T4-3 на БОЕВОМ CSV (только чтение): 41 строка 09.11–11.12, пустые показы 2026-11-01
def test_real_csv_readonly():
    if not REAL_CSV.exists():
        pytest.skip("боевой CSV не найден")
    digest_before = hashlib.sha256(REAL_CSV.read_bytes()).hexdigest()
    rows = sync.parse_csv(REAL_CSV)
    assert len(rows) >= 40
    dates = sorted(r["date"] for r in rows)
    assert dates[0] == "2026-11-01" and dates[-1] <= "2026-12-12"
    row_nov1 = next(r for r in rows if r["date"] == "2026-11-01")
    assert row_nov1["shows"] is None                        # пусто → NULL (не 0)
    for row in rows:
        assert set(row) == {"date", "listing_id", "shows", "views", "contacts", "source"}
    assert hashlib.sha256(REAL_CSV.read_bytes()).hexdigest() == digest_before
