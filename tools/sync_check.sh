#!/bin/bash
# sync_check.sh — серверный «смотрящий» синхронизации ПК↔сервер по файлу-маркеру SYNC.json.
#
# ЭКОНОМИЯ: проверка = ОДИН raw-запрос к GitHub (никакого git clone и сканирования
# базы): скачали SYNC.json → сравнили версию с /opt/mentor/sync_state.json.
#   совпало/старше → одна строка «без изменений» и выход (ничего не делаем);
#   новее          → git pull диффов в /opt/backups-repo, обновили состояние,
#                    дописали свежие кейсы в /opt/mentor/knowledge/cases для бота.
#
# Флаг /opt/mentor/backup_pending.flag: бот ставит его после записи диалога —
# тогда СНАЧАЛА заливаем свои данные (backup_server.sh: коммит+инкремент маркера
# + push, NOTIFY=changes — без лишних уведомлений), потом проверяем маркер.
#
# Cron: /etc/cron.d/sync-check (каждые 15 мин); лог: /var/log/sync-check.log
# (cron дописывает; скрипт печатает ровно одну строку на проверку).
# Секреты (GITHUB_TOKEN) — только из /etc/mentor-backup.env, в лог не выводятся.
set -u

ENVF=/etc/mentor-backup.env
REPO=IvanMikheew/backups
REPO_DIR=/opt/backups-repo
STATE=/opt/mentor/sync_state.json
FLAG=/opt/mentor/backup_pending.flag
LOCK=/var/lock/backup-server.lock   # общий с backup_server.sh: git-операции по очереди
RAW="https://raw.githubusercontent.com/${REPO}/main/SYNC.json"

TS() { date '+%F %T'; }

[ -f "$ENVF" ] || { echo "$(TS) FAIL: нет $ENVF"; exit 2; }
set -a; . "$ENVF"; set +a
: "${GITHUB_TOKEN:?GITHUB_TOKEN пуст в $ENVF}"

# версия из JSON-строки: одна grep-строка, без python и без чтения базы
json_ver() { grep -o '"version"[: ]*[0-9]*' "$1" 2>/dev/null | head -1 | tr -dc '0-9'; }

# свежие кейсы из последнего бэкапа ПК → knowledge/cases бота.
# ПК — источник: только cp -f (перезапись), ничего не удаляем;
# КЛИЕНТЫ.md берём из свежайшего pc/ (рабочий стол ПК — авторитет).
copy_cases() {
  local latest pcroot
  latest=$(ls -d "$REPO_DIR"/*/pc/knowledge/cases 2>/dev/null | sort | tail -1)
  [ -n "$latest" ] && [ -d /opt/mentor/knowledge/cases ] || return 0
  cp -f "$latest"/*.md /opt/mentor/knowledge/cases/ 2>/dev/null || true
  pcroot=$(ls -d "$REPO_DIR"/*/pc 2>/dev/null | sort | tail -1)
  if [ -f "$pcroot/КЛИЕНТЫ.md" ]; then
    cp -f "$pcroot/КЛИЕНТЫ.md" /opt/mentor/knowledge/cases/ || true
  fi
}

# канон правил/скиллов из backups (ТЗ tz-neural-entry T6): rules/* и skills/*
# едут в ОБЕ стороны; слияние — sync_rules.py apply («последняя правка»
# побеждает, конфликт -> changelog + эскалация менеджеру). Идемпотентно.
apply_rules() {
  local latest out
  latest=$(ls -d "$REPO_DIR"/*/pc 2>/dev/null | sort | tail -1)
  [ -n "$latest" ] || return 0
  [ -f /opt/mentor/tools/sync_rules.py ] || return 0
  out=$(python3 /opt/mentor/tools/sync_rules.py apply "$latest" server 2>&1) \
    || { echo "[rules] WARN: merge канона не прошёл: $out"; return 0; }
  case "$out" in
    *"без изменений"*) : ;;
    "") : ;;
    *) echo "[rules] $out"
       # рабочая копия /opt/mentor — git: фиксируем применённый канон, чтобы
       # ежедневный git pull не спотыкался о локальные правки
       git -C /opt/mentor add rules skills >/dev/null 2>&1 || true
       git -C /opt/mentor -c user.name=bot -c user.email=bot@mentor \
         commit -m "sync: канон правил/скиллов из backups" >/dev/null 2>&1 || true
       ;;
  esac
}

# ответы менеджера из pc/from-manager/ → боту (ТЗ tz-bot-notes §6.1).
# add-missing по имени файла: bot/data/from-manager принадлежит боту,
# уже доставленные файлы не перезаписываем и не удаляем.
copy_from_manager() {
  local latest
  latest=$(ls -d "$REPO_DIR"/*/pc/from-manager 2>/dev/null | sort | tail -1)
  [ -n "$latest" ] || return 0
  mkdir -p /opt/mentor/bot/data/from-manager
  for f in "$latest"/*.md; do
    [ -f "$f" ] || continue
    local base
    base=$(basename "$f")
    if [ ! -e "/opt/mentor/bot/data/from-manager/$base" ]; then
      cp -f "$f" "/opt/mentor/bot/data/from-manager/$base"
    fi
  done
}

# журналы единого хранилища из pc/data/ -> merge по ID в /opt/mentor/data
# (ТЗ tz-two-entries, ADR-0002): append-only, идемпотентно; сбой merge —
# WARN, sync не падает. При реальных добавлениях — флаг публикации на сайт.
merge_store_data() {
  local latest out
  latest=$(ls -d "$REPO_DIR"/*/pc/data 2>/dev/null | sort | tail -1)
  [ -n "$latest" ] || return 0
  [ -f /opt/mentor/tools/store/merge_sync.py ] || return 0
  mkdir -p /opt/mentor/data
  out=$(python3 /opt/mentor/tools/store/merge_sync.py "$latest" 2>&1) \
    || { echo "[store] WARN: merge не прошёл: $out"; return 0; }
  echo "[store] $out"
  # «+N» с N>0 -> бот опубликует снимок ближайшим тиком watchdog
  if echo "$out" | grep -qE '\+[1-9][0-9]*'; then
    mkdir -p /opt/mentor/bot/data
    touch /opt/mentor/bot/data/publish_pending.flag
    echo "[store] флаг публикации поставлен"
  fi
}

# --- 0) свои данные к заливке? (бот записал диалог → флаг) -------------------
NEEDS_COPY=0
if [ -f "$FLAG" ]; then
  if NOTIFY=changes /opt/mentor/tools/backup_server.sh; then
    rm -f "$FLAG"
    NEEDS_COPY=1
  else
    echo "$(TS) WARN: заливка по флагу не прошла — повтор в следующей проверке"
  fi
fi

# --- 1) маркер — ОДИН запрос --------------------------------------------------
raw_tmp=$(mktemp)
if ! curl -fsS -m 30 -H "Authorization: token ${GITHUB_TOKEN}" -o "$raw_tmp" "$RAW"; then
  rm -f "$raw_tmp"
  echo "$(TS) WARN: маркер не скачан (GitHub/сеть)"
  exit 1
fi
REMOTE=$(json_ver "$raw_tmp"); rm -f "$raw_tmp"
REMOTE=${REMOTE:-0}
LOCAL=0
if [ -f "$STATE" ]; then LOCAL=$(json_ver "$STATE"); LOCAL=${LOCAL:-0}; fi

# --- 2) совпало → выходим, ничего не делая ------------------------------------
if [ "$REMOTE" -le "$LOCAL" ]; then
  if [ "$NEEDS_COPY" = 1 ]; then copy_cases; fi
  copy_from_manager
  merge_store_data
  apply_rules
  echo "$(TS) без изменений (v$REMOTE)"
  exit 0
fi

# --- 3) новее → git pull (диффы) + обновление локальной версии -----------------
mkdir -p /var/lock
exec 200>"$LOCK"
flock -w 60 200 || { echo "$(TS) WARN: лок репозитория занят — пропуск"; exit 1; }
TOK_URL="https://x-access-token:${GITHUB_TOKEN}@github.com/${REPO}.git"
cd "$REPO_DIR" || { echo "$(TS) FAIL: нет клона $REPO_DIR"; exit 1; }
git remote set-url origin "$TOK_URL"
git -c credential.helper= fetch origin || { echo "$(TS) FAIL: fetch"; exit 1; }
if git rev-parse --verify -q origin/main >/dev/null; then
  git reset --hard origin/main || { echo "$(TS) FAIL: reset"; exit 1; }
fi
printf '{"version":%d,"updated":"%s","by":"server"}\n' "$REMOTE" \
  "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$STATE"
copy_cases
copy_from_manager
merge_store_data
apply_rules
echo "$(TS) обновлено v$LOCAL -> v$REMOTE: pull ok"
exit 0
