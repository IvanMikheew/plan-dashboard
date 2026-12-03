<#
.SYNOPSIS
  backup_pc.ps1 — бэкап файлов ПК в приватный репозиторий GitHub IvanMikheew/backups.

.DESCRIPTION
  Собирает в <дата>/pc/ репозитория backups:
    - ПЛАН.md, КЛИЕНТЫ.md, ПРОЕКТ-*.md, ПАМЯТЬ-*.md с рабочего стола;
    - каталог opencode\отчёты\;
    - каталог .config\opencode\agents\memory\ (память агентов);
    - .env — ЗАШИФРОВАННЫМ (env.enc, AES-256-GCM через tools/crypt.js,
      пароль шифрования = переменная BACKUP_KEY; сам пароль в репо не попадает).
  Затем git commit + push (pull перед push — не конфликтует с серверными бэкапами).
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
  [string]$ChatId     = '882251963',
  [switch]$NoTelegram
)
$ErrorActionPreference = 'Stop'
# Окна авторизации/git-менеджера запрещены: промпты и GCM-диалоги не должны появляться никогда.
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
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

  # .env — зашифрованным (crypt.js, пароль шифрования = BACKUP_KEY)
  $oldPw = $env:PLAN_PASSWORD
  $env:PLAN_PASSWORD = $env:BACKUP_KEY
  $b64 = (& node (Join-Path $PSScriptRoot 'crypt.js') encrypt --in $EnvFile | Out-String).Trim()
  $encExit = $LASTEXITCODE
  if ($oldPw) { $env:PLAN_PASSWORD = $oldPw } else { Remove-Item -LiteralPath env:PLAN_PASSWORD -ErrorAction SilentlyContinue }
  if ($encExit -ne 0 -or -not $b64) { Fail "шифрование .env не удалось (node exit $encExit)" 6 }
  [IO.File]::WriteAllText((Join-Path $stage 'env.enc'), $b64)

  git -c core.quotepath=false add -A
  if ($LASTEXITCODE -ne 0) { Fail 'git add' 7 }
  $status = (git -c core.quotepath=false status --porcelain) -join "`n"
  if ($status.Trim()) {
    $n = @($status -split "`n" | Where-Object { $_.Trim() }).Count
    git -c user.name='IvanMikheew' -c user.email='IvanMikheew@users.noreply.github.com' `
      commit -m "backup: pc $Date $(Get-Date -Format 'HH:mm') (изменений: $n)"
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

Write-Host "OK: бэкап $Date запушен в $Repo ($Date/pc/)" -ForegroundColor Green

# --- 4. Уведомление в Telegram (только если были реальные изменения) --------
if ($committed -and -not $NoTelegram -and $env:TELEGRAM_BOT_TOKEN) {
  try {
    $body = @{ chat_id = $ChatId; text = "бэкап $Date готов (ПК)" } | ConvertTo-Json
    $uri = 'https://api.telegram.org/bot' + $env:TELEGRAM_BOT_TOKEN + '/sendMessage'
    $r = Invoke-RestMethod -Uri $uri -Method Post -ContentType 'application/json' -Body $body -TimeoutSec 20
    if ($r.ok) { Write-Host 'Telegram: уведомление отправлено' }
    else       { Write-Host 'Telegram: API ответил ok=false' -ForegroundColor Yellow }
  } catch {
    $msg = $_.Exception.Message -replace 'bot\d+:[A-Za-z0-9_-]+', 'bot***'
    Write-Host "Telegram: уведомление НЕ отправлено — $msg" -ForegroundColor Yellow
  }
} elseif (-not $committed) {
  Write-Host 'Telegram: изменений не было — уведомление не шлём'
}
exit 0
