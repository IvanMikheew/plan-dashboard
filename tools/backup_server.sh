#!/bin/bash
# backup_server.sh — ежедневный бэкап файлов сервера в приватный репо IvanMikheew/backups.
# Собирает в <дата>/server/:
#   memory/   — память бота и диалоги (/opt/mentor/bot/memory/)
#   configs/  — конфиги сервисов без секретов (Caddyfile, юниты, cron)
#   env/      — env-файлы, ЗАШИФРОВАННЫЕ openssl AES-256-CBC (пароль = BACKUP_KEY)
# Перед push — fetch/reset (не конфликтует с PC-бэкапами). Уведомление в Telegram.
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

  # конфиги сервисов БЕЗ секретов
  for f in /etc/caddy/Caddyfile \
           /etc/systemd/system/mentor.service \
           /etc/systemd/system/mentor-bot.service \
           /etc/systemd/system/mentor-rag.service \
           /etc/cron.d/mentor-daily \
           /etc/cron.d/backup-daily; do
    if [ -f "$f" ]; then
      cp -a "$f" "$STAGE/configs/$(basename "$f")"
    fi
  done

  # env-файлы — зашифрованными (пароль шифрования = BACKUP_KEY)
  for f in /etc/mentor-bot.env /etc/mentor/opencode.env /etc/mentor-backup.env; do
    if [ -f "$f" ]; then
      openssl enc -aes-256-cbc -salt -pbkdf2 -pass env:BACKUP_KEY \
        -in "$f" -out "$STAGE/env/$(basename "$f").enc"
    fi
  done

  git -c core.quotepath=false add -A
  if ! git diff --cached --quiet; then
    CHANGES=$(git -c core.quotepath=false diff --cached --name-only | wc -l)
    git -c user.name=backup -c user.email=backup@local \
      commit -m "backup: server $DATE $STAMP (изменений: $CHANGES)"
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

echo "OK: бэкап $DATE сервера запушен ($DATE/server/)"

# --- уведомление в Telegram (best-effort, токен не попадает в ps/лог) --------
if [ -n "${TELEGRAM_BOT_TOKEN:-}" ] && [ -n "${CHAT_ID:-}" ]; then
  if curl -sS -m 20 -K - <<EOF >/tmp/backup_tg_resp.json
url = "https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage"
header = "Content-Type: application/json"
data = "{\"chat_id\":${CHAT_ID},\"text\":\"бэкап ${DATE} готов (сервер)\"}"
EOF
  then
    if grep -q '"ok":true' /tmp/backup_tg_resp.json; then
      echo "Telegram: уведомление отправлено"
    else
      echo "Telegram: API ответил не ok: $(head -c 300 /tmp/backup_tg_resp.json)"
    fi
  else
    echo "Telegram: уведомление НЕ отправлено (сеть/curl)"
  fi
  rm -f /tmp/backup_tg_resp.json
else
  echo "Telegram: TELEGRAM_BOT_TOKEN/CHAT_ID не заданы — пропуск"
fi
exit 0
