#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Тестовый сервер exercises.html / ex.html (вкладка «База упражнений»).

Отдаёт файлы plan-dashboard, но подменяет данные синтетическими фикстурами
tests/_exercises/ (пароль fixture-test, см. make_exercises_enc.js):
  /data/kek.enc, /data/store.enc, /data/plan.enc, /data/exercises.enc,
  /exercises-open.json                 -> tests/_exercises/exercises-open.json
  /exercises-media/{id}.gif            -> tests/_exercises/media/{id}.gif
Для /data/store.enc действует фолбэк: нет своей фикстуры -> tests/_tracker/store.enc
(они взаимозаменяемы — обе сгенерированы с одним синтетическим CONTENT_ENC_KEY).
Боевые данные владельца при тесте не используются.

Запуск: python tests/exercises_server.py [порт]   (по умолчанию 8082).
"""
from __future__ import annotations

import http.server
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
FIXTURES = pathlib.Path(__file__).resolve().parent / "_exercises"
TRACKER_FIXTURES = pathlib.Path(__file__).resolve().parent / "_tracker"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8082


def fixture_for(path: str) -> pathlib.Path | None:
    if path.startswith("/exercises-media/"):
        cand = FIXTURES / "media" / pathlib.Path(path).name
        return cand if cand.is_file() else None
    mapping = {
        "/data/kek.enc": FIXTURES / "kek.enc",
        "/data/plan.enc": FIXTURES / "plan.enc",
        "/data/exercises.enc": FIXTURES / "exercises.enc",
        "/exercises-open.json": FIXTURES / "exercises-open.json",
    }
    if path in mapping:
        cand = mapping[path]
        return cand if cand.is_file() else None
    if path == "/data/store.enc":
        for cand in (FIXTURES / "store.enc", TRACKER_FIXTURES / "store.enc"):
            if cand.is_file():
                return cand
    return None


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        fixture = fixture_for(path)
        if fixture is not None:
            body = fixture.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)
            return
        super().do_GET()

    def log_message(self, fmt, *args):
        # тише: в лог только ошибки
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as srv:
        print(f"exercises test server: http://127.0.0.1:{PORT}/exercises.html "
              f"(password: fixture-test)", flush=True)
        srv.serve_forever()
