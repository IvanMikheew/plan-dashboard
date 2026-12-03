<#
.SYNOPSIS
  sync_check.ps1 — проверка файла-маркера SYNC.json в репо backups (ОДИН
  HTTP-запрос) и git pull при новой версии. Никакого сканирования базы:
  сравнение одной строки JSON.

.DESCRIPTION
  Контракт маркера (корень репозитория IvanMikheew/backups):
      {"version":N,"updated":"<ISO>","by":"pc"|"server","note":"..."}
  Локальное состояние ПК: <opencode>\.sync-state.json (тот же формат).

  Алгоритм:
    1) скачать ТОЛЬКО SYNC.json (raw, авторизация токеном из .env);
    2) remote <= local → лог «без изменений», выход (ничего не делаем);
    3) remote >  local → git fetch + reset --hard в клоне backups (диффы),
       обновление .sync-state.json, добавление НЕДОСТАЮЩИХ кейсов сервера
       в massage-mentor-kb\knowledge\cases (только добавление, ничего не
       перезаписываем — ПК является источником кейсов).

  Вызывается из backup_pc.ps1 (процессом powershell) перед каждой заливкой,
  т.е. при каждом обновлении плана; можно запускать вручную:
      powershell -ExecutionPolicy Bypass -File tools\sync_check.ps1

  Секреты (GITHUB_TOKEN) читаются ТОЛЬКО из .env и никогда не выводятся.
#>
param(
  [string]$EnvFile   = 'C:\Users\user\Desktop\opencode\.env',
  [string]$Repo      = 'IvanMikheew/backups',
  [string]$CloneDir  = 'C:\Users\user\Desktop\opencode\.backups-repo',
  [string]$StateFile = 'C:\Users\user\Desktop\opencode\.sync-state.json',
  [string]$CasesDest = 'C:\Users\user\Desktop\opencode\massage-mentor-kb\knowledge\cases',
  [string]$ClientsDbDest = 'C:\Users\user\Desktop\opencode\бэкапы\клиенты'
)
$ErrorActionPreference = 'Stop'
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'

function Fail([string]$msg, [int]$code) {
  Write-Host "SYNC FAIL: $msg" -ForegroundColor Red
  Pop-Location -ErrorAction SilentlyContinue
  exit $code
}

# --- токен из .env (значение никогда не выводится) ---------------------------
if (-not $env:GITHUB_TOKEN -and (Test-Path -LiteralPath $EnvFile)) {
  foreach ($line in Get-Content -LiteralPath $EnvFile) {
    if ($line -match '^\s*GITHUB_TOKEN\s*=\s*(.*)$') {
      $env:GITHUB_TOKEN = $Matches[1].Trim()
      break
    }
  }
}
if (-not $env:GITHUB_TOKEN) { Fail 'GITHUB_TOKEN не задан в .env' 2 }

# --- клон (создаётся при первом запуске) -------------------------------------
$tokUrl = 'https://x-access-token:' + $env:GITHUB_TOKEN + '@github.com/' + $Repo + '.git'
if (-not (Test-Path -LiteralPath (Join-Path $CloneDir '.git'))) {
  git -c credential.helper= clone $tokUrl $CloneDir
  if ($LASTEXITCODE -ne 0) { Fail "git clone $Repo" 3 }
}

# --- 1) маркер: ОДИН raw-запрос ----------------------------------------------
$raw = 'https://raw.githubusercontent.com/' + $Repo + '/main/SYNC.json'
try {
  $resp = Invoke-WebRequest -Uri $raw -UseBasicParsing -TimeoutSec 30 `
    -Headers @{ Authorization = ('token ' + $env:GITHUB_TOKEN) }
  $marker = $resp.Content | ConvertFrom-Json
} catch {
  $m = $_.Exception.Message -replace 'token\s+\S+', 'token ***'
  Fail "маркер не скачан: $m" 4
}
$remoteV = 0
if ($marker.version) { $remoteV = [int]$marker.version }

# --- 2) локальная версия (одна строка JSON) ----------------------------------
$localV = 0
if (Test-Path -LiteralPath $StateFile) {
  try { $localV = [int](Get-Content -LiteralPath $StateFile -Raw | ConvertFrom-Json).version }
  catch { $localV = 0 }
}

# --- 3) совпало → выходим, ничего не делая -----------------------------------
if ($remoteV -le $localV) {
  Write-Host "SYNC: без изменений (v$remoteV)"
  exit 0
}

# --- 4) новее → git pull (диффы) ---------------------------------------------
Push-Location -LiteralPath $CloneDir
git remote set-url origin $tokUrl
if ($LASTEXITCODE -ne 0) { Fail 'git remote set-url origin' 5 }
git -c credential.helper= fetch origin
if ($LASTEXITCODE -ne 0) { Fail "git fetch (v$localV -> v$remoteV)" 5 }
git reset --hard origin/main
if ($LASTEXITCODE -ne 0) { Fail 'git reset --hard origin/main' 5 }
Pop-Location

# состояние — одна строка JSON (UTF-8 без BOM)
$stateJson = '{"version":' + $remoteV + ',"updated":"' + (Get-Date -Format o) + '","by":"pc"}'
[IO.File]::WriteAllText($StateFile, $stateJson + "`n", (New-Object System.Text.UTF8Encoding($false)))

# --- 5) кейсы, которых нет локально (только добавление, ничего не перезаписываем) ---
# Источники: pc/knowledge/cases (ПК — авторитет) и server/knowledge/cases
# (файлы, появившиеся на сервере). Обход всех дат от свежих, add-missing.
$copied = 0
if (Test-Path -LiteralPath $CasesDest) {
  $dateDirs = Get-ChildItem -LiteralPath $CloneDir -Directory |
    Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' } |
    Sort-Object Name -Descending
  foreach ($dd in $dateDirs) {
    foreach ($sub in @('pc\knowledge\cases', 'server\knowledge\cases')) {
      $src = Join-Path $dd.FullName $sub
      if (Test-Path -LiteralPath $src) {
        foreach ($f in Get-ChildItem -LiteralPath $src -File -Filter '*.md') {
          $dst = Join-Path $CasesDest $f.Name
          if (-not (Test-Path -LiteralPath $dst)) {
            Copy-Item -LiteralPath $f.FullName -Destination $dst -Force
            $copied++
          }
        }
      }
    }
  }
}
$extra = ''
if ($copied -gt 0) { $extra = ", кейсов добавлено: $copied" }

# --- 6) дампы БД клиентов (server/clients-db) → на ПК --------------------------
# add-missing по имени файла (clients-ГГГГММДД.db уникальны, ничего не перетираем)
$dbCopied = 0
if (-not (Test-Path -LiteralPath $ClientsDbDest)) {
  New-Item -ItemType Directory -Path $ClientsDbDest -Force | Out-Null
}
$dateDirs2 = Get-ChildItem -LiteralPath $CloneDir -Directory |
  Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' } |
  Sort-Object Name -Descending
foreach ($dd in $dateDirs2) {
  $src = Join-Path $dd.FullName 'server\clients-db'
  if (Test-Path -LiteralPath $src) {
    foreach ($f in Get-ChildItem -LiteralPath $src -File -Filter '*.db') {
      $dst = Join-Path $ClientsDbDest $f.Name
      if (-not (Test-Path -LiteralPath $dst)) {
        Copy-Item -LiteralPath $f.FullName -Destination $dst -Force
        $dbCopied++
      }
    }
  }
}
if ($dbCopied -gt 0) { $extra += ", дампов клиентов добавлено: $dbCopied" }
Write-Host "SYNC: обновлено v$localV -> v$remoteV (pull ok$extra)"
exit 0
