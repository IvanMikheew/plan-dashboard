<#
.SYNOPSIS
  backup_pc.ps1 — бэкап файлов ПК в приватный репозиторий GitHub IvanMikheew/backups.

.DESCRIPTION
  Собирает в <дата>/pc/ репозитория backups:
    - ПЛАН.md, КЛИЕНТЫ.md, ПРОЕКТ-*.md, ПАМЯТЬ-*.md с рабочего стола;
    - каталог opencode\отчёты\;
    - каталог .config\opencode\agents\memory\ (память агентов);
    - knowledge\cases\*.md из massage-mentor-kb — КЛИЕНТЫ.md + карточки
      подготовки/кейсы (в git не входят [.gitignore] — бэкап единственный
      путь отдать их серверу);
    - bot\memory\ из massage-mentor-kb (локальные диалоги бота, если были);
    - .env — ЗАШИФРОВАННЫМ (env.enc, AES-256-GCM через tools/crypt.js,
      пароль шифрования = переменная BACKUP_KEY; сам пароль в репо не попадает).
  ПЕРЕД заливкой — sync_check.ps1 (проверка маркера SYNC.json, git pull
  свежих данных сервера). После заливки при реальных изменениях инкрементируется
  маркер SYNC.json (by=pc) и пушится (см. README, «Синхронизация ПК ↔ сервер»).
  Затем git commit + push (fetch/reset перед push — не конфликтует с сервером).
  При реальных изменениях — короткое уведомление в Telegram владельца.

  Секреты (GITHUB_TOKEN, BACKUP_KEY, TELEGRAM_BOT_TOKEN) читаются ТОЛЬКО из .env
  и никогда не выводятся в лог/репозиторий.

  Запуск:
      powershell -ExecutionPolicy Bypass -File tools\backup_pc.ps1
  Вызывается автоматически из sync_plan.ps1 при каждом обновлении плана.

.PARAMETER NoTelegram
  Пропустить отправку уведомления в Telegram.
#>
param(
  [string]$EnvFile    = 'C:\Users\user\Desktop\opencode\.env',
  [string]$Repo       = 'IvanMikheew/backups',
  [string]$CloneDir   = 'C:\Users\user\Desktop\opencode\.backups-repo',
  [string]$Desktop    = 'C:\Users\user\Desktop',
  [string]$ReportsDir = 'C:\Users\user\Desktop\opencode\отчёты',
  [string]$MemoryDir  = 'C:\Users\user\.config\opencode\agents\memory',
  [string]$StateFile  = 'C:\Users\user\Desktop\opencode\.sync-state.json',
  [switch]$NoTelegram
)
$ErrorActionPreference = 'Stop'
# Окна авторизации/git-менеджера запрещены: промпты и GCM-диалоги не должны появляться никогда.
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
# python из PS: child stdout в cp1251 -> UnicodeEncodeError на эмодзи
# (render_ideas «💡») и NativeCommandError роняет скрипт (EAP=Stop) —
# UTF-8 для всех python-вызовов ( находка T6, 05.12)
$env:PYTHONIOENCODING = 'utf-8'
$Date = Get-Date -Format 'yyyy-MM-dd'

function Fail([string]$msg, [int]$code) {
  Write-Host "FAIL: $msg" -ForegroundColor Red
  Pop-Location -ErrorAction SilentlyContinue
  exit $code
}

# --- 1. Ключи из .env (только нужные, значения никогда не выводятся) --------
if (Test-Path -LiteralPath $EnvFile) {
  foreach ($line in Get-Content -LiteralPath $EnvFile) {
    if ($line -match '^\s*([^#=]+)=(.*)$') {
      $k = $Matches[1].Trim(); $v = $Matches[2].Trim()
      if ($k -in @('BACKUP_KEY', 'GITHUB_TOKEN', 'TELEGRAM_BOT_TOKEN') -and -not (Test-Path "env:$k")) {
        Set-Item "env:$k" $v
      }
    }
  }
}
if (-not $env:BACKUP_KEY)    { Fail 'BACKUP_KEY не задан в .env' 2 }
if (-not $env:GITHUB_TOKEN)  { Fail 'GITHUB_TOKEN не задан в .env' 3 }
if (-not (Test-Path -LiteralPath $Desktop)) { Fail "Каталог не найден: $Desktop" 3 }
$planFile = Join-Path $Desktop 'ПЛАН.md'
if (-not (Test-Path -LiteralPath $planFile)) { Fail "ПЛАН.md не найден: $planFile" 3 }

# --- 1b. Сначала проверка маркера SYNC.json (подтягиваем данные сервера) ------
# Отдельный процесс powershell: sync_check.ps1 завершается exit-кодами;
# его сбой НЕ ломает бэкап (только WARN).
$syncScript = Join-Path $PSScriptRoot 'sync_check.ps1'
if (Test-Path -LiteralPath $syncScript) {
  & powershell -ExecutionPolicy Bypass -File $syncScript `
    -EnvFile $EnvFile -Repo $Repo -CloneDir $CloneDir -StateFile $StateFile
  if ($LASTEXITCODE -ne 0) {
    Write-Host "WARN: sync_check.ps1 (код $LASTEXITCODE) — продолжаем без подтягивания" -ForegroundColor Yellow
  }
} else {
  Write-Host 'WARN: sync_check.ps1 не найден — проверка маркера пропущена' -ForegroundColor Yellow
}

# --- 2. Рабочий клон репозитория --------------------------------------------
# Токен — ТОЛЬКО в URL remote (из .env); credential-helper'ы отключены (-c credential.helper=),
# GIT_TERMINAL_PROMPT=0 и GCM_INTERACTIVE=never исключают окна/зависания авторизации (в т.ч. в cron).
$tokUrl = 'https://x-access-token:' + $env:GITHUB_TOKEN + '@github.com/' + $Repo + '.git'
if (-not (Test-Path -LiteralPath $CloneDir)) {
  git -c credential.helper= clone $tokUrl $CloneDir
  if ($LASTEXITCODE -ne 0) { Fail "git clone $Repo" 4 }
}
Push-Location -LiteralPath $CloneDir
git remote set-url origin $tokUrl   # освежаем токен из .env на каждый прогон
if ($LASTEXITCODE -ne 0) { Fail 'git remote set-url origin' 4 }

# --- 3. Сборка + коммит + push (2 попытки на случай гонки с сервером) -------
$pushed = $false
$committed = $false
$ver = 0
for ($i = 1; $i -le 2 -and -not $pushed; $i++) {
  git -c credential.helper= fetch origin
  if ($LASTEXITCODE -ne 0) { Fail "git fetch (итерация $i)" 5 }
  git rev-parse --verify --quiet origin/main | Out-Null
  if ($LASTEXITCODE -eq 0) {
    git reset --hard origin/main
    if ($LASTEXITCODE -ne 0) { Fail "git reset --hard (итерация $i)" 5 }
  }

  $stage = Join-Path $CloneDir "$Date\pc"
  if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
  New-Item -ItemType Directory -Path $stage -Force | Out-Null

  # файлы рабочего стола: ПЛАН.md обязателен, остальные — если есть
  $patterns = @('ПЛАН.md', 'КЛИЕНТЫ.md', 'ПРОЕКТ-*.md', 'ПАМЯТЬ-*.md')
  $deskFiles = Get-ChildItem -LiteralPath $Desktop -File | Where-Object {
    $n = $_.Name
    @($patterns | Where-Object { $n -like $_ }).Count -gt 0
  }
  foreach ($f in $deskFiles) { Copy-Item -LiteralPath $f.FullName -Destination $stage -Force }

  # отчёты и память агентов
  if (Test-Path -LiteralPath $ReportsDir) {
    Copy-Item -LiteralPath $ReportsDir -Destination $stage -Recurse -Force
  }
  if (Test-Path -LiteralPath $MemoryDir) {
    Copy-Item -LiteralPath $MemoryDir -Destination (Join-Path $stage 'память-агентов') -Recurse -Force
  }

  # кейсы наставника: knowledge/cases (КЛИЕНТЫ.md + карточки подготовки).
  # В git massage-mentor-kb НЕ входят (.gitignore) — бэкап единственный путь
  # отдать их серверу (там knowledge/cases — рабочая копия для бота).
  $casesSrc = Join-Path $Desktop 'opencode\massage-mentor-kb\knowledge\cases'
  if (Test-Path -LiteralPath $casesSrc) {
    $dstCases = Join-Path $stage 'knowledge\cases'
    New-Item -ItemType Directory -Path $dstCases -Force | Out-Null
    Get-ChildItem -LiteralPath $casesSrc -File | Copy-Item -Destination $dstCases -Force
  }
  # локальные диалоги бота с ПК (если бот здесь запускался)
  $botMemSrc = Join-Path $Desktop 'opencode\massage-mentor-kb\bot\memory'
  if (Test-Path -LiteralPath $botMemSrc) {
    Copy-Item -LiteralPath $botMemSrc -Destination (Join-Path $stage 'bot-memory') -Recurse -Force
  }

  # ответы менеджера боту (ТЗ tz-bot-notes §6.1): инбокс -> pc/from-manager.
  # Файлы менеджера уникальны и бот их не переписывает — копия без потерь;
  # инбокс остаётся рабочим каталогом менеджера (add-missing при pull).
  $mgrFrom = Join-Path $Desktop 'opencode\бот-менеджер\from-manager'
  if (Test-Path -LiteralPath $mgrFrom) {
    $dstFrom = Join-Path $stage 'from-manager'
    New-Item -ItemType Directory -Path $dstFrom -Force | Out-Null
    Get-ChildItem -LiteralPath $mgrFrom -File -Filter '*.md' |
      Copy-Item -Destination $dstFrom -Force
  }

  # журналы единого хранилища (ТЗ tz-two-entries, ADR-0002): append-only
  # jsonl -> в backups-репо (pc/data/); сервер забирает их же через
  # sync_check.sh и мержит в /opt/mentor/data (merge по ID)
  $storeData = Join-Path $Desktop 'opencode\massage-mentor-kb\data'
  if (Test-Path -LiteralPath $storeData) {
    $dstStore = Join-Path $stage 'data'
    New-Item -ItemType Directory -Path $dstStore -Force | Out-Null
    foreach ($f in @('ideas.jsonl', 'dayplan.jsonl', 'changelog.jsonl', 'tracker.jsonl', 'plans.jsonl', 'content.jsonl')) {
      $srcF = Join-Path $storeData $f
      if (Test-Path -LiteralPath $srcF) {
        Copy-Item -LiteralPath $srcF -Destination $dstStore -Force
      }
    }
  }

  # .env — зашифрованным (crypt.js, пароль шифрования = BACKUP_KEY)
  $oldPw = $env:PLAN_PASSWORD
  $env:PLAN_PASSWORD = $env:BACKUP_KEY
  $b64 = (& node (Join-Path $PSScriptRoot 'crypt.js') encrypt --in $EnvFile | Out-String).Trim()
  $encExit = $LASTEXITCODE
  if ($oldPw) { $env:PLAN_PASSWORD = $oldPw } else { Remove-Item -LiteralPath env:PLAN_PASSWORD -ErrorAction SilentlyContinue }
  if ($encExit -ne 0 -or -not $b64) { Fail "шифрование .env не удалось (node exit $encExit)" 6 }
  [IO.File]::WriteAllText((Join-Path $stage 'env.enc'), $b64)

  # core.autocrlf=false: файлы копируются как есть (LF) — add хранит их так же,
  # предупреждений «LF will be replaced by CRLF» в лог каждого бэкапа нет
  # --- 3b. канон правил/скиллов в бэкап (ТЗ tz-neural-entry T6) -------------
  # stage копирует rules/* и skills/* + SYNC_MANIFEST.json (ts правок) —
  # сервер применяет их через apply («последняя правка» побеждает, §9.3)
  $syncRules = Join-Path $PSScriptRoot '..\..\massage-mentor-kb\tools\sync_rules.py'
  if (Test-Path -LiteralPath $syncRules) {
    $out = & python $syncRules stage $stage 2>&1 | Out-String
    if ($LASTEXITCODE -ne 0) {
      Write-Host "WARN: sync_rules stage: $out" -ForegroundColor Yellow
    }
  }

  git -c core.autocrlf=false -c core.quotepath=false add -A
  if ($LASTEXITCODE -ne 0) { Fail 'git add' 7 }
  $status = (git -c core.quotepath=false status --porcelain) -join "`n"
  if ($status.Trim()) {
    # --- маркер SYNC.json: инкремент версии --------------------------------
    # После fetch/reset здесь лежит актуальная версия origin/main; при гонке
    # с сервером отклонённый push уходит на итерацию 2 → reset → пересчёт.
    $ver = 0
    $syncFile = Join-Path $CloneDir 'SYNC.json'
    if (Test-Path -LiteralPath $syncFile) {
      try { $ver = [int](Get-Content -LiteralPath $syncFile -Raw | ConvertFrom-Json).version }
      catch { $ver = 0 }
    }
    $ver++
    $markerJson = @{ version = $ver; updated = (Get-Date -Format o); by = 'pc'; note = "pc backup $Date" } |
      ConvertTo-Json -Compress
    [IO.File]::WriteAllText($syncFile, $markerJson + "`n", (New-Object System.Text.UTF8Encoding($false)))
    git -c core.autocrlf=false -c core.quotepath=false add SYNC.json
    if ($LASTEXITCODE -ne 0) { Fail 'git add SYNC.json' 7 }

    $n = @($status -split "`n" | Where-Object { $_.Trim() }).Count
    git -c user.name='IvanMikheew' -c user.email='IvanMikheew@users.noreply.github.com' `
      commit -m "backup: pc $Date $(Get-Date -Format 'HH:mm') (изменений: $n, v$ver)"
    if ($LASTEXITCODE -ne 0) { Fail 'git commit' 7 }
    git branch -M main
    $committed = $true
  }
  git -c credential.helper= push -u origin main
  if ($LASTEXITCODE -eq 0) { $pushed = $true }
  else { Write-Host "push не прошёл (итерация $i) — повторяю" -ForegroundColor Yellow }
}
Pop-Location
if (-not $pushed) { Fail 'git push не прошёл дважды' 8 }

# локальное состояние маркера = только что запушенная версия
# (иначе следующий sync_check сам «подтянет» свой же push)
if ($committed -and $ver -gt 0) {
  $stateJson = '{"version":' + $ver + ',"updated":"' + (Get-Date -Format o) + '","by":"pc"}'
  [IO.File]::WriteAllText($StateFile, $stateJson + "`n", (New-Object System.Text.UTF8Encoding($false)))
}

Write-Host "OK: бэкап $Date запушен в $Repo ($Date/pc/)" -ForegroundColor Green

# --- 4. Уведомление в Telegram (только если были реальные изменения) --------
# Решение владельца 04.12: служебные уведомления НЕ идут в основной чат —
# только системный канал TELEGRAM_SYSTEM_CHAT_ID; без него — в лог (Write-Host).
if ($committed -and -not $NoTelegram -and $env:TELEGRAM_BOT_TOKEN -and $env:TELEGRAM_SYSTEM_CHAT_ID) {
  try {
    $body = @{ chat_id = [int]$env:TELEGRAM_SYSTEM_CHAT_ID; text = "бэкап $Date готов (ПК)" } | ConvertTo-Json
    $uri = 'https://api.telegram.org/bot' + $env:TELEGRAM_BOT_TOKEN + '/sendMessage'
    $r = Invoke-RestMethod -Uri $uri -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 20
    if ($r.ok) { Write-Host 'Telegram: уведомление отправлено в системный канал' }
    else       { Write-Host 'Telegram: API ответил ok=false' -ForegroundColor Yellow }
  } catch {
    $msg = $_.Exception.Message -replace 'bot\d+:[A-Za-z0-9_-]+', 'bot***'
    Write-Host "Telegram: уведомление НЕ отправлено — $msg" -ForegroundColor Yellow
  }
} elseif ($committed -and -not $NoTelegram -and -not $env:TELEGRAM_SYSTEM_CHAT_ID) {
  Write-Host "Telegram: TELEGRAM_SYSTEM_CHAT_ID не задан — уведомление в лог: бэкап $Date готов (ПК)"
} elseif (-not $committed) {
  Write-Host 'Telegram: изменений не было — уведомление не шлём'
}
exit 0
