"""Синк CSV Авито → clients.db таблица avito_daily (tz-goals-dashboard T4, SPEC §12).

Читает `C:\\Users\\user\\Desktop\\opencode\\отчёты\\статистика-авито.csv`
(Windows-1251!) и пушит дневные метрики в POST /v1/avito/daily (upsert,
идемпотентно). Первый прогон = бэкфилл всей истории CSV.

Используются ТОЛЬКО колонки: дата, объявление_id, показы, просмотры, контакты,
источник. Колонки `записи`, `записи_старые`, `записи_новые` НЕ переносятся
(SPEC §3: «записи» CSV в расчётах не участвуют). Пустые показы → NULL (не 0).

CSV и его формат НЕ меняются (скрипт только читает; SHA-256 до/после идентичен).

Запуск:
  python sync_avito_daily.py [--csv <путь>] [--url <base>] [--dry-run]

Env (только имена): CLIENTS_API_URL (base API), CLIENTS_API_TOKEN (Bearer).
Exit-коды: 0 — ок; 1 — ошибка сети/API; 2 — нет конфигурации/CSV.
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

DEFAULT_CSV = Path(r"C:\Users\user\Desktop\opencode\отчёты\статистика-авито.csv")
# Кодировка CSV: ТЗ говорит Windows-1251, фактический боевой файл 11.12 — UTF-8
# («проверь вручную»: парсер принимает ОБЕ, детект по байтам заголовка).
ENCODINGS = ("utf-8-sig", "cp1251")
ENCODING = "cp1251"  # дефолт для фикстур/создания
# только эти колонки идут в avito_daily (записи* — мимо, SPEC §3)
COLUMNS = {"дата": "date", "объявление_id": "listing_id", "показы": "shows",
           "просмотры": "views", "контакты": "contacts", "источник": "source"}
NUMERIC = ("shows", "views", "contacts")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    h.update(path.read_bytes())
    return h.hexdigest()


def decode_csv_bytes(raw: bytes) -> str:
    """Декодирование CSV: UTF-8 (с BOM/без) → фолбэк Windows-1251."""
    for enc in ENCODINGS:
        try:
            text = raw.decode(enc)
        except UnicodeDecodeError:
            continue
        first = text.splitlines()[0] if text.splitlines() else ""
        if "дата" in first:
            return text
    return raw.decode("cp1251", errors="replace")


def parse_csv(path: Path) -> list[dict]:
    """CSV → строки avito_daily-схемы; пустые числа → None (NULL)."""
    text = decode_csv_bytes(path.read_bytes())
    rows = []
    for raw in csv.DictReader(text.splitlines()):
        row: dict = {}
        for src, dst in COLUMNS.items():
            val = (raw.get(src) or "").strip()
            if dst in NUMERIC:
                row[dst] = int(val) if val else None
            else:
                row[dst] = val
        if not row.get("date"):
            continue
        rows.append(row)
    return rows


def push(rows: list[dict], base_url: str, token: str, timeout: int = 30) -> dict:
    """POST /v1/avito/daily (Bearer). Токен в лог/вывод не попадает."""
    api = base_url.rstrip("/") + "/v1/avito/daily"
    data = json.dumps(rows, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(api, data=data, method="POST",
                                 headers={"Content-Type": "application/json; charset=utf-8",
                                          "Authorization": f"Bearer {token}"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main() -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stderr.reconfigure(encoding="utf-8")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description="Синк CSV Авито → avito_daily (upsert)")
    ap.add_argument("--csv", default=str(DEFAULT_CSV), help="путь к статистика-авито.csv")
    ap.add_argument("--url", default=os.environ.get("CLIENTS_API_URL", ""),
                    help="base URL API (или env CLIENTS_API_URL)")
    ap.add_argument("--dry-run", action="store_true", help="план загрузки без записи в API")
    args = ap.parse_args()

    path = Path(args.csv)
    if not path.exists():
        print(f"ошибка: CSV не найден: {path}", file=sys.stderr)
        return 2
    digest_before = sha256_file(path)
    rows = parse_csv(path)
    if not rows:
        print("ошибка: в CSV нет строк данных", file=sys.stderr)
        return 2

    dates = sorted({r["date"] for r in rows})
    print(f"CSV: {len(rows)} строк, {dates[0]}..{dates[-1]} (колонки записи* не переносятся)")

    if args.dry_run:
        print(f"[dry-run] будет загружено строк: {len(rows)} (upsert по дата+объявление_id)")
        for r in rows[:3]:
            print(f"  {r['date']} показы={r['shows']} просмотры={r['views']} "
                  f"контакты={r['contacts']}")
        if len(rows) > 3:
            print(f"  … ещё {len(rows) - 3} строк")
        return 0

    token = os.environ.get("CLIENTS_API_TOKEN", "")
    if not args.url or not token:
        print("ошибка: нужны CLIENTS_API_URL и CLIENTS_API_TOKEN (env)", file=sys.stderr)
        return 2
    try:
        result = push(rows, args.url, token)
    except (urllib.error.URLError, urllib.error.HTTPError, OSError,
            json.JSONDecodeError) as exc:
        print(f"ошибка сети/API: {type(exc).__name__}: {exc}", file=sys.stderr)
        print("данные CSV не изменены — повторный запуск догрузит всё", file=sys.stderr)
        return 1
    print(f"загружено (upserted): {result.get('upserted', '?')} строк")

    if sha256_file(path) != digest_before:
        print("ошибка: CSV изменился в ходе прогона (не должно происходить)", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
