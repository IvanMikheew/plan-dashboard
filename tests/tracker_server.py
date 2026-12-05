#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Тестовый сервер tracker.html (ТЗ tz-motivator, T5/T6).

Отдаёт файлы репо plan-dashboard, но запросы к data/kek.enc и data/store.enc
ПЕРЕПИСЫВАЕТ на синтетические tests/_tracker/*.enc (пароль fixture-test,
реальных данных нет) — так тестируется НАСТОЯЩИЙ tracker.html без боевых
секретов. Запуск: python tests/tracker_server.py [порт] (по умолчанию 8079).
"""
from __future__ import annotations

import http.server
import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
TRACKER_FIXTURES = pathlib.Path(__file__).resolve().parent / "_tracker"
PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8079


class Handler(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def do_GET(self):  # noqa: N802
        path = self.path.split("?", 1)[0].split("#", 1)[0]
        if path in ("/data/kek.enc", "/data/store.enc"):
            fixture = TRACKER_FIXTURES / pathlib.Path(path).name
            if fixture.is_file():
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
        # тихо, но ошибки видны
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    with http.server.ThreadingHTTPServer(("127.0.0.1", PORT), Handler) as srv:
        print(f"tracker test server: http://127.0.0.1:{PORT}/tracker.html "
              f"(password: fixture-test)", flush=True)
        srv.serve_forever()
