#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""build_exercises.py — сборка данных вкладки «База упражнений» (exercises.html)
и публичной страницы упражнений (ex.html).

Вход (каталог упражнений, НЕ трогается):
  C:\\Users\\user\\Desktop\\opencode\\документы\\база-упражнений\\
    exercises-dataset-main\\data\\exercises.json   — 1324 упражнения
    ru_names.json                                — id -> русское название
    exercises-dataset-main\\videos\\{gif_url}      — GIF-анимации
    build_catalog.py                             — словари перевода
      (BODY_PART_RU / EQUIP_RU / MUSCLE_RU / SECTION_ORDER берутся оттуда
       программно через ast — чтобы не расходиться с PDF-каталогом)

Выход (папка репозитория plan-dashboard):
  data/exercises.enc            — JSON-каталог для exercises.html (пароль сайта),
                                  зашифрованный CONTENT_ENC_KEY
  exercises-open.json           — ОТКРЫТЫЙ JSON всех упражнений (id/ru/en/body/
                                  eq/muscles/instr/gif) — данные страницы ex.html
  exercises-media/{id}.gif      — ОТКРЫТАЯ гиф-библиотека (копия gif из videos/,
                                  имя = id). Общая для exercises.html и ex.html.

Крипто-контракт сайта НЕ меняется: шифрование ТОЛЬКО через tools/crypt.js
(--key-env CONTENT_ENC_KEY, тот же контейнер base64(salt16‖iv12‖ct‖tag16),
PBKDF2-HMAC-SHA256 200k → AES-256-GCM). Ключ берётся из переменной окружения
CONTENT_ENC_KEY (скрипт сам её НЕ читает из .env — это делает sync_exercises.ps1).
Медиа НЕ шифруются (решение владельца, вариант А: данные упражнений публичные;
.gif.enc удалены из репо — дублировать 123 МБ не нужно).

Формат data/exercises.enc (открытый текст, UTF-8 JSON):
{
  "generated": "ГГГГ-ММ-ДДThh:mm:ss+07:00",
  "count": 1324,
  "attribution": "© Gym Visual — https://gymvisual.com/ …",
  "sections": [ {"key","ru","anchor","count"}, …  ]   # порядок SECTION_ORDER
  "items":    [ {"id","ru","en","body","bodyKey","eq","eqKey",
                 "muscles":{"target","also":[]},"instr","gif"}, … ]
}
Формат exercises-open.json — подмножество items без служебных ключей:
  {"generated","count","attribution","items":[{id,ru,en,body,eq,muscles,instr,gif}]}

Запуск:
  python tools/build_exercises.py            # полная сборка (готовые .gif пропускаются)
  python tools/build_exercises.py --force    # перекопировать все гиф заново
  python tools/build_exercises.py --skip-media   # только exercises.enc + exercises-open.json
  python tools/build_exercises.py --limit 20 --force   # дымовой тест медиа
"""
from __future__ import annotations

import argparse
import ast
import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # plan-dashboard
CRYPT_JS = os.path.join(ROOT, "tools", "crypt.js")
SRC_ROOT = os.path.join(
    os.environ.get("USERPROFILE", "C:\\Users\\user"),
    "Desktop", "opencode", "документы", "база-упражнений",
)
SRC_JSON = os.path.join(SRC_ROOT, "exercises-dataset-main", "data", "exercises.json")
SRC_RU = os.path.join(SRC_ROOT, "ru_names.json")
SRC_VIDEOS = os.path.join(SRC_ROOT, "exercises-dataset-main", "videos")
SRC_DICTS = os.path.join(SRC_ROOT, "build_catalog.py")

OUT_DATA = os.path.join(ROOT, "data", "exercises.enc")
OUT_OPEN = os.path.join(ROOT, "exercises-open.json")
OUT_MEDIA_DIR = os.path.join(ROOT, "exercises-media")
OUT_PAYLOAD_TMP = os.path.join(ROOT, "data", "_exercises_payload.tmp.json")

ATTRIBUTION = ("Медиа (анимации) © Gym Visual — https://gymvisual.com/ ; "
               "тексты упражнений — MIT (exercises-dataset).")

TZ = timezone(timedelta(hours=7))  # Asia/Krasnoyarsk, как в остальных скриптах


# ---------------------------------------------------------------- словари ---
def load_dicts(path: str):
    """BODY_PART_RU / EQUIP_RU / MUSCLE_RU / SECTION_ORDER из build_catalog.py.

    Разбираем исходник через ast (без импорта: там сверху from fpdf import FPDF).
    """
    src = open(path, encoding="utf-8").read()
    tree = ast.parse(src)
    wanted = {"BODY_PART_RU", "EQUIP_RU", "MUSCLE_RU", "SECTION_ORDER"}
    out = {}
    for node in ast.walk(tree):
        if isinstance(node, ast.Assign):
            for tgt in node.targets:
                if isinstance(tgt, ast.Name) and tgt.id in wanted:
                    out[tgt.id] = ast.literal_eval(node.value)
    missing = wanted - set(out)
    if missing:
        raise SystemExit(f"FAIL: в {path} не найдены словари: {sorted(missing)}")
    return out


# --------------------------------------------------------------- шифрование ---
def crypt(args, extra_env):
    """Вызов tools/crypt.js с переменной окружения (секреты не печатаем)."""
    env = dict(os.environ)
    env.update(extra_env)
    r = subprocess.run(
        [os.environ.get("NODE", "node"), CRYPT_JS] + args,
        env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    if r.returncode != 0:
        raise RuntimeError(
            f"crypt.js {' '.join(args[:1])} exit {r.returncode}: "
            + r.stderr.decode("utf-8", "replace").strip()
        )
    return r.stdout


def encrypt_file(src, dst, content_key):
    crypt(["encrypt", "--in", src, "--out", dst, "--key-env", "CONTENT_ENC_KEY"],
          {"CONTENT_ENC_KEY": content_key, "PLAN_PASSWORD": ""})


def decrypt_file(src, content_key):
    return crypt(["decrypt", "--in", src, "--key-env", "CONTENT_ENC_KEY"],
                 {"CONTENT_ENC_KEY": content_key, "PLAN_PASSWORD": ""})


# ------------------------------------------------------------------ данные ---
def ru_muscle(v, mru):
    return mru.get(v.lower().strip(), v)


def build_payload(dicts):
    bpr, equip, mru = dicts["BODY_PART_RU"], dicts["EQUIP_RU"], dicts["MUSCLE_RU"]
    order = dicts["SECTION_ORDER"]

    data = json.load(open(SRC_JSON, encoding="utf-8"))
    ru_names = json.load(open(SRC_RU, encoding="utf-8"))

    items, skipped = [], 0
    for e in data:
        eid = e["id"]
        ru = (ru_names.get(eid) or e.get("name") or eid).strip()
        body_key = (e.get("body_part") or "").strip()
        eq_key = (e.get("equipment") or "").strip()
        tg = e.get("target") or ""
        if isinstance(tg, list):
            tg = ", ".join(tg)
        also = e.get("secondary_muscles") or []
        if isinstance(also, str):
            also = [x for x in also.split(",") if x.strip()]
        muscles = {
            "target": ", ".join(ru_muscle(x.strip(), mru) for x in str(tg).split(",") if x.strip()),
            "also": [ru_muscle(x.strip(), mru) for x in also if str(x).strip()],
        }
        instr = (e.get("instructions") or {}).get("ru", "").strip()
        gif_rel = (e.get("gif_url") or "").strip()          # "videos/0001-2gPfomN.gif"
        gif_file = os.path.join(SRC_VIDEOS, os.path.basename(gif_rel)) if gif_rel else ""
        has_gif = bool(gif_file) and os.path.isfile(gif_file)
        if not has_gif:
            skipped += 1
        items.append({
            "id": eid,
            "ru": ru,
            "en": (e.get("name") or "").strip(),
            "body": bpr.get(body_key, body_key),
            "bodyKey": body_key,
            "eq": equip.get(eq_key, eq_key) if eq_key else "",
            "eqKey": eq_key,
            "muscles": muscles,
            "instr": instr,
            "gif": 1 if has_gif else 0,
            "_gif_file": gif_file if has_gif else "",
        })

    # порядок: разделы по SECTION_ORDER, внутри — по русскому названию
    rank = {k: i for i, k in enumerate(order)}
    items.sort(key=lambda it: (rank.get(it["bodyKey"], 99), it["ru"].lower(), it["id"]))

    sections = []
    for key in order:
        group = [it for it in items if it["bodyKey"] == key]
        if not group:
            continue
        slug = key.replace(" ", "-")
        sections.append({
            "key": key,
            "ru": bpr.get(key, key),
            "anchor": "sec-" + slug,
            "count": len(group),
        })

    payload = {
        "generated": datetime.now(TZ).isoformat(timespec="seconds"),
        "count": len(items),
        "attribution": ATTRIBUTION,
        "sections": sections,
        "items": items,
    }
    return payload, skipped


# ----------------------------------------------------------------- сборка ---
def main():
    ap = argparse.ArgumentParser(description="Сборка данных вкладки «База упражнений»")
    ap.add_argument("--force", action="store_true", help="перекопировать уже готовые .gif")
    ap.add_argument("--skip-media", action="store_true", help="только data/exercises.enc")
    ap.add_argument("--limit", type=int, default=0, help="копировать не более N гиф (дымовой тест)")
    ap.add_argument("--workers", type=int, default=4, help="параллельные потоки копирования/шифрования")
    ap.add_argument("--src", default=SRC_ROOT, help="каталог базы упражнений")
    ap.add_argument("--check-roundtrip", action="store_true", default=True)
    args = ap.parse_args()

    global SRC_JSON, SRC_RU, SRC_VIDEOS, SRC_DICTS
    SRC_JSON = os.path.join(args.src, "exercises-dataset-main", "data", "exercises.json")
    SRC_RU = os.path.join(args.src, "ru_names.json")
    SRC_VIDEOS = os.path.join(args.src, "exercises-dataset-main", "videos")
    SRC_DICTS = os.path.join(args.src, "build_catalog.py")

    content_key = os.environ.get("CONTENT_ENC_KEY", "")
    if not content_key:
        print("FAIL: переменная окружения CONTENT_ENC_KEY не задана "
              "(sync_exercises.ps1 берёт её из .env)", file=sys.stderr)
        sys.exit(2)
    if not os.path.isfile(CRYPT_JS):
        print(f"FAIL: нет {CRYPT_JS}", file=sys.stderr)
        sys.exit(2)

    t0 = time.time()
    dicts = load_dicts(SRC_DICTS)
    payload, no_gif = build_payload(dicts)
    print(f"каталог: {payload['count']} упр., разделов {len(payload['sections'])}, "
          f"без гиф {no_gif}")

    # служебные ключи (_gif_file — локальные пути) в публикацию не попадают
    def strip_items(pl):
        pl = dict(pl)
        pl["items"] = [{k: v for k, v in it.items() if not k.startswith("_")}
                       for it in pl["items"]]
        return pl

    enc_payload = strip_items(payload)

    # 1) data/exercises.enc ---------------------------------------------------
    os.makedirs(os.path.dirname(OUT_DATA), exist_ok=True)
    with open(OUT_PAYLOAD_TMP, "w", encoding="utf-8") as f:
        json.dump(enc_payload, f, ensure_ascii=False, separators=(",", ":"))
    try:
        encrypt_file(OUT_PAYLOAD_TMP, OUT_DATA, content_key)
    finally:
        try:
            os.remove(OUT_PAYLOAD_TMP)
        except OSError:
            pass
    enc_size = os.path.getsize(OUT_DATA)
    print(f"data/exercises.enc: {enc_size/1024/1024:.2f} МБ")

    # round-trip: расшифровать назад и сверить hash (секрет не печатаем)
    if args.check_roundtrip:
        back = decrypt_file(OUT_DATA, content_key)
        orig = json.dumps(enc_payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        if hashlib.sha256(back).hexdigest() != hashlib.sha256(orig).hexdigest():
            print("FAIL: round-trip data/exercises.enc не сошёлся", file=sys.stderr)
            sys.exit(3)
        print("round-trip data/exercises.enc: OK")

    # 2) exercises-open.json (ОТКРЫТЫЕ данные для ex.html) --------------------
    open_payload = {
        "generated": enc_payload["generated"],
        "count": enc_payload["count"],
        "attribution": ATTRIBUTION,
        "items": [
            {k: it[k] for k in ("id", "ru", "en", "body", "eq", "muscles", "instr", "gif")}
            for it in enc_payload["items"]
        ],
    }
    with open(OUT_OPEN, "w", encoding="utf-8") as f:
        json.dump(open_payload, f, ensure_ascii=False, separators=(",", ":"))
    print(f"exercises-open.json: {os.path.getsize(OUT_OPEN)/1024/1024:.2f} МБ, "
          f"{len(open_payload['items'])} упр.")

    # 3) exercises-media/{id}.gif — ОТКРЫТАЯ гиф-библиотека -------------------
    if args.skip_media:
        print("медиа пропущено (--skip-media)")
        return

    os.makedirs(OUT_MEDIA_DIR, exist_ok=True)
    jobs = []
    for it in payload["items"]:
        if not it["_gif_file"]:
            continue
        src = it["_gif_file"]
        dst = os.path.join(OUT_MEDIA_DIR, f"{it['id']}.gif")
        if (not args.force and os.path.isfile(dst)
                and os.path.getsize(dst) == os.path.getsize(src)):
            continue
        jobs.append((it["id"], src, dst))
        if args.limit and len(jobs) >= args.limit:
            break

    done = [0]
    total = len(jobs)
    print(f"медиа к копированию: {total} (пропущено готовых: "
          f"{sum(1 for it in payload['items'] if it['_gif_file']) - total})")

    def work(job):
        _id, src, dst = job
        shutil.copy2(src, dst)
        done[0] += 1
        if done[0] % 100 == 0 or done[0] == total:
            print(f"  … {done[0]}/{total} ({time.time()-t0:.0f} с)", flush=True)

    if jobs:
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
            list(ex.map(work, jobs))

    # контроль: все гиф с данными имеют открытый .gif
    missing = [it["id"] for it in payload["items"]
               if it["_gif_file"] and not os.path.isfile(os.path.join(OUT_MEDIA_DIR, f"{it['id']}.gif"))]
    if missing:
        print(f"FAIL: нет .gif для {len(missing)} упражнений: {missing[:5]}",
              file=sys.stderr)
        sys.exit(3)

    # сверка одной гиф (первый файл): копия == источник
    if jobs:
        _id, src, dst = jobs[0]
        if hashlib.sha256(open(src, "rb").read()).hexdigest() != \
           hashlib.sha256(open(dst, "rb").read()).hexdigest():
            print("FAIL: копия гиф не совпала с источником", file=sys.stderr)
            sys.exit(3)
        print("сверка копии гиф: OK")

    gif_files = [f for f in os.listdir(OUT_MEDIA_DIR) if f.endswith(".gif")]
    media_bytes = sum(os.path.getsize(os.path.join(OUT_MEDIA_DIR, f)) for f in gif_files)
    print(f"exercises-media/: {len(gif_files)} открытых гиф, "
          f"{media_bytes/1024/1024:.1f} МБ")
    print(f"done за {time.time()-t0:.0f} с")


if __name__ == "__main__":
    main()
