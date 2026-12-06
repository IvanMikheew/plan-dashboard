#!/bin/bash
# backup_server.sh — ежедневный бэкап файлов сервера в приватный репо IvanMikheew/backups.
# Собирает в <дата>/server/:
#   memory/   — память бота и диалоги (/opt/mentor/bot/memory/)
#   configs/  — конфиги сервисов без секретов (Caddyfile, юниты, cron)
#   env/      — env-файлы, ЗАШИФРОВАННЫЕ openssl AES-256-CBC (пароль = BACKUP_KEY)
# Перед push — fetch/reset (не конфликтует с PC-бэкапами).
# При РЕАЛЬНЫХ изменениях инкрементирует файл-маркер SYNC.json (by=server) —
# ПК подхватывает версию при следующем обновлении плана (README, «Синхронизация»).
# Уведомление в Telegram: NOTIFY=always (cron, по умолчанию) — всегда;
# NOTIFY=changes (sync_check.sh после флага бота) — только при изменениях.
# Лок /var/lock/backup-server.lock (общий с sync_check.sh) — cron не конфликтуют.
#
# Авторизация: токен ТОЛЬКО в URL remote; GIT_TERMINAL_PROMPT=0 и
# -c credential.helper= исключают окна/зависания (cron не может отвечать на промпты).
#
# Секреты (GITHUB_TOKEN, BACKUP_KEY, TELEGRAM_BOT_TOKEN) — из /etc/mentor-backup.env,
# в лог/репозиторий не выводятся. Запуск: вручную или cron /etc/cron.d/backup-daily.
set -euo pipefail
export GIT_TERMINAL_PROMPT=0
export GCM_INTERACTIVE=never

ENVF=/etc/mentor-backup.env
REPO_DIR=/opt/backups-repo
REPO=IvanMikheew/backups
DATE=$(date +%F)
STAMP=$(date +%H:%M)

[ -f "$ENVF" ] || { echo "FAIL: нет $ENVF"; exit 2; }
set -a; . "$ENVF"; set +a
: "${GITHUB_TOKEN:?GITHUB_TOKEN пуст в $ENVF}"
: "${BACKUP_KEY:?BACKUP_KEY пуст в $ENVF}"

TOK_URL="https://x-access-token:${GITHUB_TOKEN}@github.com/${REPO}.git"

# лок репозитория: cron 17:00 и sync-check (каждые 15 мин) не должны ломать git
mkdir -p /var/lock
exec 200>/var/lock/backup-server.lock
flock -w 60 200 || { echo "$(date '+%F %T') пропуск: лок репозитория занят"; exit 0; }

# --- клон (один раз) + освежение токена в remote ----------------------------
if [ ! -d "$REPO_DIR/.git" ]; then
  git -c credential.helper= clone "$TOK_URL" "$REPO_DIR"
fi
cd "$REPO_DIR"
git remote set-url origin "$TOK_URL"

# --- сборка → коммит → push (2 попытки на случай гонки с PC) -----------------
PUSHED=0
for i in 1 2; do
  git -c credential.helper= fetch origin
  if git rev-parse --verify -q origin/main >/dev/null; then
    git reset --hard origin/main
  fi

  STAGE="$REPO_DIR/$DATE/server"
  rm -rf "$STAGE"
  mkdir -p "$STAGE/memory" "$STAGE/configs" "$STAGE/env"

  # память бота и диалоги
  if [ -d /opt/mentor/bot/memory ]; then
    cp -a /opt/mentor/bot/memory/. "$STAGE/memory/"
  fi

  # кейсы: рабочая копия knowledge/cases (в т.ч. файлы, появившиеся на сервере —
  # ПК подтягивает их как «недостающие» через sync_check.ps1)
  if [ -d /opt/mentor/knowledge/cases ]; then
    mkdir -p "$STAGE/knowledge/cases"
    cp -a /opt/mentor/knowledge/cases/. "$STAGE/knowledge/cases/"
  fi

  # дампы БД клиентов (clients-api/data/backups, ротация 7 дней на сервере) —
  # уезжают на ПК, sync_check.ps1 копирует их в бэкап-каталог владельца
  if [ -d /opt/mentor/clients-api/data/backups ]; then
    mkdir -p "$STAGE/clients-db"
    cp -a /opt/mentor/clients-api/data/backups/. "$STAGE/clients-db/"
  fi

  # данные фичи «заметки/трекер/канал менеджера» (ТЗ tz-bot-notes §6.1):
  # копилка, трекер, состояние канала и исходящие менеджеру — на ПК для
  # просмотра/бэкапа; from-manager НЕ копируем (источник — ПК, pc/)
  if [ -d /opt/mentor/bot/data ]; then
    mkdir -p "$STAGE/bot-data/to-manager"
    for f in notes.jsonl tracker.json mgr_state.json; do
      if [ -f "/opt/mentor/bot/data/$f" ]; then
        cp -a "/opt/mentor/bot/data/$f" "$STAGE/bot-data/"
      fi
    done
    if [ -d /opt/mentor/bot/data/to-manager ]; then
      cp -a /opt/mentor/bot/data/to-manager/. "$STAGE/bot-data/to-manager/" 2>/dev/null || true
    fi
  fi

  # журналы единого хранилища (ТЗ tz-two-entries, ADR-0002): append-only
  # jsonl -> на ПК (там merge по ID в рабочую копию через merge_sync.py)
  if [ -d /opt/mentor/data ]; then
    mkdir -p "$STAGE/data"
    for f in ideas.jsonl dayplan.jsonl changelog.jsonl tracker.jsonl plans.jsonl content.jsonl; do
      if [ -f "/opt/mentor/data/$f" ]; then
        cp -a "/opt/mentor/data/$f" "$STAGE/data/"
      fi
    done
  fi

  # конфиги сервисов БЕЗ секретов
  for f in /etc/caddy/Caddyfile \
           /etc/systemd/system/mentor.service \
           /etc/systemd/system/mentor-bot.service \
           /etc/systemd/system/mentor-rag.service \
           /etc/cron.d/mentor-daily \
           /etc/cron.d/backup-daily \
           /etc/cron.d/sync-check \
           /etc/cron.d/clients-db-backup \
           /etc/systemd/system/mentor-clients-api.service; do
    if [ -f "$f" ]; then
      cp -a "$f" "$STAGE/configs/$(basename "$f")"
    fi
  done

  # env-файлы — зашифрованными (пароль шифрования = BACKUP_KEY)
  for f in /etc/mentor-bot.env /etc/mentor/opencode.env /etc/mentor-backup.env \
           /etc/mentor-clients-api.env; do
    if [ -f "$f" ]; then
      openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:BACKUP_KEY \
        -in "$f" -out "$STAGE/env/$(basename "$f").enc"
    fi
  done

  # канон правил/скиллов в бэкап (ТЗ tz-neural-entry T6): rules/* + skills/*
  # + SYNC_MANIFEST.json (ts правок) — ПК применяет через apply (side=pc)
  if [ -f /opt/mentor/tools/sync_rules.py ]; then
    python3 /opt/mentor/tools/sync_rules.py stage "$STAGE" >/dev/null 2>&1 || true
  fi

  git -c core.quotepath=false add -A
  CHANGED=0
  V=0
  if ! git diff --cached --quiet; then
    CHANGED=1
    # --- маркер SYNC.json: инкремент версии --------------------------------
    # После reset здесь лежит актуальная версия origin/main; при гонке с ПК
    # отклонённый push уходит на итерацию 2 → reset → пересчёт.
    if [ -f SYNC.json ]; then
      V=$(grep -o '"version"[: ]*[0-9]*' SYNC.json | head -1 | tr -dc '0-9' || true)
    fi
    V=${V:-0}
    V=$((V + 1))
    printf '{"version":%d,"updated":"%s","by":"server","note":"server backup %s %s"}\n' \
      "$V" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$DATE" "$STAMP" > SYNC.json
    git add SYNC.json
    CHANGES=$(git -c core.quotepath=false diff --cached --name-only | wc -l)
    git -c user.name=backup -c user.email=backup@local \
      commit -m "backup: server $DATE $STAMP (изменений: $CHANGES, v$V)"
    git branch -M main 2>/dev/null || true
  fi

  if ! git rev-parse -q --verify HEAD >/dev/null; then
    echo "WARN: коммитов нет (пустой репозиторий?) — push пропущен"
    PUSHED=1
    break
  fi

  if git -c credential.helper= push -u origin main; then
    PUSHED=1
    break
  fi
  echo "push не прошёл (итерация $i) — повторяю"
done
[ "$PUSHED" = 1 ] || { echo "FAIL: git push не прошёл дважды"; exit 8; }

# локальное состояние маркера = только что запушенная версия
# (чтобы sync_check.sh не тянул собственный push обратно)
if [ "${CHANGED:-0}" = 1 ] && [ "${V:-0}" -gt 0 ]; then
  printf '{"version":%d,"updated":"%s","by":"server"}\n' "$V" \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > /opt/mentor/sync_state.json
fi

echo "OK: бэкап $DATE сервера запушен ($DATE/server/)"

# --- уведомление в Telegram (best-effort, токен не попадает в ps/лог) --------
# NOTIFY=always (cron по умолчанию) — всегда; NOTIFY=changes — только при
# реальных изменениях (так шлёт sync_check.sh после флага бота, без спама).
# Решение владельца 04.12: уведомление уходит в СИСТЕМНЫЙ канал
# TELEGRAM_SYSTEM_CHAT_ID, а не в основной чат; без канала — в лог (этот echo).
if [ "${NOTIFY:-always}" != "always" ] && [ "${CHANGED:-0}" != 1 ]; then
  echo "Telegram: изменений не было — уведомление пропущено"
elif [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${TELEGRAM_SYSTEM_CHAT_ID:-}" ]; then
  if curl -sS -m 20 -K - <<EOF >/tmp/backup_tg_resp.json
url = "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage"
header = "Content-Type: application/json"
data = "{\"chat_id\":${TELEGRAM_SYSTEM_CHAT_ID},\"text\":\"бэкап ${DATE} готов (сервер)\"}"
EOF
  then
    if grep -q '"ok":true' /tmp/backup_tg_resp.json; then
      echo "Telegram: уведомление отправлено в системный канал"
    else
      echo "Telegram: API ответил не ok: $(head -c 300 /tmp/backup_tg_resp.json)"
    fi
  else
    echo "Telegram: уведомление НЕ отправлено (сеть/curl)"
  fi
  rm -f /tmp/backup_tg_resp.json
else
  echo "Telegram: TELEGRAM_SYSTEM_CHAT_ID не задан — уведомление в лог: бэкап ${DATE} готов (сервер)"
fi
exit 0
