<#
.SYNOPSIS
  sync_approvals.ps1 — сборка и заливка страницы «✅ Согласование» (approvals.html + data/approvals.enc).

.DESCRIPTION
  1. Берёт PLAN_PASSWORD и GITHUB_TOKEN из окружения либо .env (значения НЕ печатаются).
  2. Запускает tools/build_approvals.py: читает согласование.md →
     data/approvals.enc (шифрование tools/crypt.js, PLAN_PASSWORD — тот же контейнер,
     что plan.enc) + approvals.html (шаблон tools/approvals_template.html) → verify
     расшифровкой (n_total + waiting_html/done_html совпадают, маркер №1).
  3. git add (только файлы этой фичи + шапки страниц) → commit → push.
     Авторизация: токен ТОЛЬКО в URL remote, GIT_TERMINAL_PROMPT=0,
     GCM_INTERACTIVE=never, -c credential.helper=.

  Запуск (PowerShell):
      .\tools\sync_approvals.ps1               # сборка + коммит + push
      .\tools\sync_approvals.ps1 -LocalOnly    # только сборка, без git

.PARAMETER LocalOnly
  Только сборка данных, без git add/commit/push.

.PARAMETER Message
  Сообщение коммита. По умолчанию — "approvals: страница Согласование <дата>".

.PARAMETER EnvFile
  Файл .env. По умолчанию: C:\Users\user\Desktop\opencode\.env
#>
param(
  [switch]$LocalOnly,
  [string]$Message = '',
  [string]$EnvFile = 'C:\Users\user\Desktop\opencode\.env',
  [string]$Repo    = 'IvanMikheew/plan-dashboard'
)
$ErrorActionPreference = 'Stop'
$ROOT = Split-Path -Parent $PSScriptRoot   # корень репо plan-dashboard

function Fail([string]$msg, [int]$code) {
  Write-Host "FAIL: $msg" -ForegroundColor Red
  exit $code
}

function Read-EnvKey([string]$name) {
  # значение ключа из окружения или .env; НИКОГДА не печатается
  $v = [Environment]::GetEnvironmentVariable($name)
  if ($v) { return $v }
  if (Test-Path -LiteralPath $EnvFile) {
    $line = Get-Content -LiteralPath $EnvFile | Where-Object { $_ -match ('^' + [regex]::Escape($name) + '=') } | Select-Object -First 1
    if ($line) {
      $v = ($line -replace ('^' + [regex]::Escape($name) + '='), '').Trim()
      if ($v) { return $v }
    }
  }
  return $null
}

# --- 1. Секреты -----------------------------------------------------------------
$planPw = Read-EnvKey 'PLAN_PASSWORD'
if (-not $planPw) { Fail "PLAN_PASSWORD не задан (окружение или $EnvFile)" 2 }
$env:PLAN_PASSWORD = $planPw

if (-not $LocalOnly) {
  $token = Read-EnvKey 'GITHUB_TOKEN'
  if (-not $token) { Fail "GITHUB_TOKEN не задан (окружение или $EnvFile)" 3 }
  $env:GITHUB_TOKEN = $token
}

# --- 2. Сборка данных + страница ------------------------------------------------
$build = Join-Path $PSScriptRoot 'build_approvals.py'
if (-not (Test-Path -LiteralPath $build)) { Fail "нет скрипта сборки: $build" 4 }
& python $build
if ($LASTEXITCODE -ne 0) { Fail "build_approvals.py exit $LASTEXITCODE" 5 }

if ($LocalOnly) {
  Write-Host 'sync_approvals: локальная сборка готова (без git)' -ForegroundColor Green
  exit 0
}

# --- 3. git add/commit/push (авторизация как в sync_exercises.ps1) ---------------
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
Set-Location -LiteralPath $ROOT

$paths = @(
  'approvals.html',
  'data/approvals.enc',
  'tools/build_approvals.py',
  'tools/approvals_template.html',
  'tools/sync_approvals.ps1',
  'tools/navigator_template.html',
  'tools/sync_all.ps1',
  'README.md',
  'index.html', 'avito.html', 'ideas.html', 'content.html',
  'tracker.html', 'exercises.html', 'goals.html', 'journal.html',
  'navigator.html'
)
git -c credential.helper= add -- @paths
if ($LASTEXITCODE -ne 0) { Fail 'git add' 6 }

git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Host 'sync_approvals: новых изменений нет — push без коммита (добивка)' -ForegroundColor Yellow
} else {
  if (-not $Message) {
    $Message = 'approvals: страница Согласование ' + (Get-Date -Format 'yyyy-MM-dd HH:mm')
  }
  git -c credential.helper= commit -m $Message | Out-Null
  if ($LASTEXITCODE -ne 0) { Fail 'git commit' 7 }
}

# токен — ТОЛЬКО в URL remote (освежается из .env на каждый прогон)
$tokUrl = 'https://x-access-token:' + $env:GITHUB_TOKEN + '@github.com/' + $Repo + '.git'
git -c credential.helper= remote set-url origin $tokUrl
if ($LASTEXITCODE -ne 0) { Fail 'git remote set-url origin' 8 }

# fetch + pull --rebase: remote мог уйти вперёд синхра-коммитами других сценариев
git -c credential.helper= fetch origin
if ($LASTEXITCODE -ne 0) { Fail 'git fetch' 9 }
git -c credential.helper= pull --rebase --autostash origin main
if ($LASTEXITCODE -ne 0) { Fail 'git pull --rebase' 10 }

git -c credential.helper= push origin main
if ($LASTEXITCODE -ne 0) { Fail 'git push' 11 }

$sha = (git rev-parse --short HEAD)
Write-Host "sync_approvals: OK, коммит $sha запушен в $Repo (Pages соберёт за 1–3 мин)" -ForegroundColor Green
