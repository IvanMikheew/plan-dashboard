"""Харнесс «Дашборд целей» — тонкая обёртка над общим сервером journal_server/serve.py.

Запуск:  python serve.py [--port 8796]  → READY http://127.0.0.1:<port>/goals.html
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "journal_server"))

from serve import main  # noqa: E402


if __name__ == "__main__":
    sys.argv = [sys.argv[0], "--page", "goals"] + sys.argv[1:]
    raise SystemExit(main())
