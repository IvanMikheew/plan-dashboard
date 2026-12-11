<#
.SYNOPSIS
  sync_exercises.ps1 — сборка вкладки «База упражнений» и заливка в GitHub Pages.

.DESCRIPTION
  1. Берёт секреты из окружения либо .env (значения НЕ печатаются):
     CONTENT_ENC_KEY — ключ шифрования каталога (data/exercises.enc);
     GITHUB_TOKEN    — токен для push (только в URL remote).
  2. Запускает tools/build_exercises.py (Python): собирает JSON-каталог
     (data/exercises.enc, шифруется через tools/crypt.js --key-env
     CONTENT_ENC_KEY — крипто-контракт сайта не меняется), ОТКРЫТЫЙ
     exercises-open.json (данные публичной страницы ex.html) и копирует
     открытые гиф exercises-media/{id}.gif (общая библиотека для каталога
     и ex.html; .gif.enc удалены — медиа публичные, вариант А).
     Готовые .gif пропускаются — повторный запуск быстрый.
  3. git add (только файлы этой фичи) → commit → push.
     Авторизация без окон: токен ТОЛЬКО в URL remote, GIT_TERMINAL_PROMPT=0,
     GCM_INTERACTIVE=never, -c credential.helper= на каждой сетевой команде.

  Запуск (PowerShell):
      .\tools\sync_exercises.ps1               # сборка + коммит + push
      .\tools\sync_exercises.ps1 -LocalOnly    # только сборка, без git
      .\tools\sync_exercises.ps1 -ForceMedia   # перекопировать все гиф заново

  ПРИМЕЧАНИЕ: в git уходят ~123 МБ открытых гиф + exercises-open.json
  (вместо прежних ~164 МБ .gif.enc — общий вес репо уменьшился).
  Пароль сайта (PLAN_PASSWORD) скрипту НЕ нужен — каталог шифруется
  CONTENT_ENC_KEY, а медиа и открытый JSON не шифруются вовсе.

.PARAMETER LocalOnly
  Только сборка данных, без git add/commit/push.

.PARAMETER ForceMedia
  Перекопировать все exercises-media/*.gif (по умолчанию готовые пропускаются).

.PARAMETER Message
  Сообщение коммита. По умолчанию — "exercises: база упражнений <дата>".

.PARAMETER EnvFile
  Файл .env. По умолчанию: C:\Users\user\Desktop\opencode\.env
#>
param(
  [switch]$LocalOnly,
  [switch]$ForceMedia,
  [string]$Message = '',
  [string]$EnvFile = 'C:\Users\user\Desktop\opencode\.env',
  [string]$Repo     = 'IvanMikheew/plan-dashboard'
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
    $line = Get-Content -LiteralPath $EnvFile | Where-Object { $_ -match ('^' + $name + '=') } | Select-Object -First 1
    if ($line) {
      $v = ($line -replace ('^' + $name + '='), '').Trim()
      if ($v) { return $v }
    }
  }
  return $null
}

# --- 1. Секреты --------------------------------------------------------------
$contentKey = Read-EnvKey 'CONTENT_ENC_KEY'
if (-not $contentKey) { Fail "CONTENT_ENC_KEY не задан (окружение или $EnvFile)" 2 }
$env:CONTENT_ENC_KEY = $contentKey

if (-not $LocalOnly) {
  $token = Read-EnvKey 'GITHUB_TOKEN'
  if (-not $token) { Fail "GITHUB_TOKEN не задан (окружение или $EnvFile)" 3 }
  $env:GITHUB_TOKEN = $token
}

# --- 2. Сборка данных --------------------------------------------------------
$build = Join-Path $PSScriptRoot 'build_exercises.py'
if (-not (Test-Path -LiteralPath $build)) { Fail "нет скрипта сборки: $build" 4 }
$pyArgs = @($build)
if ($ForceMedia) { $pyArgs += '--force' }
& python @pyArgs
if ($LASTEXITCODE -ne 0) { Fail "build_exercises.py exit $LASTEXITCODE" 5 }

if ($LocalOnly) {
  Write-Host 'sync_exercises: локальная сборка готова (без git)' -ForegroundColor Green
  exit 0
}

# --- 3. git add/commit/push (авторизация как в backup_pc.ps1) -----------------
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
Set-Location -LiteralPath $ROOT

$paths = @(
  'exercises.html',
  'ex.html',
  'data/exercises.enc',
  'exercises-open.json',
  'exercises-media',
  'tools/build_exercises.py',
  'tools/sync_exercises.ps1',
  'tests/make_exercises_enc.js',
  'tests/exercises_server.py',
  'tests/exercises_probe.html',
  'tests/exercises_report_server.py',
  'tests/run_exercises_probe.ps1',
  'index.html', 'avito.html', 'ideas.html', 'content.html', 'tracker.html',
  'README.md'
)
git -c credential.helper= add -- @paths
if ($LASTEXITCODE -ne 0) { Fail 'git add' 6 }

git diff --cached --quiet
if ($LASTEXITCODE -eq 0) {
  Write-Host 'sync_exercises: новых изменений нет — push без коммита (добивка)' -ForegroundColor Yellow
} else {
  if (-not $Message) {
    $Message = 'exercises: база упражнений ' + (Get-Date -Format 'yyyy-MM-dd')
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
Write-Host "sync_exercises: OK, коммит $sha запушен в $Repo (Pages соберёт за 1–3 мин)" -ForegroundColor Green
