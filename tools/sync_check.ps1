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
  [string]$ClientsDbDest = 'C:\Users\user\Desktop\opencode\бэкапы\клиенты',
  [string]$MgrInbox  = 'C:\Users\user\Desktop\opencode\бот-менеджер',
  [string]$StoreDir  = 'C:\Users\user\Desktop\opencode\massage-mentor-kb'
)
$ErrorActionPreference = 'Stop'
$env:GIT_TERMINAL_PROMPT = '0'
$env:GCM_INTERACTIVE = 'never'
# python из PS: stdout в cp1251 -> UnicodeEncodeError на эмодзи (render_ideas)
# и NativeCommandError роняет скрипт (EAP=Stop) -> UTF-8 для всех python-вызовов
$env:PYTHONIOENCODING = 'utf-8'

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

# --- 3) совпало → merge идемпотентен, выходим --------------------------------
# merge журналов хранилища (ТЗ tz-two-entries T6) выполняется и здесь:
# идемпотентен и лечит прогон, прерванный до блока 4b.
$storeMerge = Join-Path $StoreDir 'tools\store\merge_sync.py'
$mergedExtra = ''
# --- синхра канона правил/скиллов (ТЗ tz-neural-entry T6) -------------------
# tools\sync_rules.py apply <дата>/server pc — слияние rules/*+skills/* с
# сервера: «последняя правка» побеждает, конфликт -> changelog+эскалация.
function Invoke-RulesSync {
  $syncRules = Join-Path $StoreDir 'tools\sync_rules.py'
  if (-not (Test-Path -LiteralPath $syncRules)) { return }
  $dateDirs = Get-ChildItem -LiteralPath $CloneDir -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' } |
    Sort-Object Name -Descending
  foreach ($dd in $dateDirs) {
    foreach ($sub in @('server\rules', 'server\skills')) {
      $src = Join-Path $dd.FullName $sub
      if (Test-Path -LiteralPath $src) {
        $stage = Join-Path $dd.FullName 'server'
        $out = & python $syncRules apply $stage pc 2>&1 | Out-String
        if ($LASTEXITCODE -ne 0) {
          Write-Host "WARN: sync_rules: $out" -ForegroundColor Yellow
        } elseif ($out -match 'обновлено [1-9]' -or $out -match 'конфликт') {
          $script:mergedExtra += ', канон: ' + ($out.Trim() -replace '\r?\n', '; ')
        }
        return
      }
    }
  }
}
function Invoke-StoreMerge {
  if (-not (Test-Path -LiteralPath $script:storeMerge)) { return }
  $dirs = Get-ChildItem -LiteralPath $CloneDir -Directory -ErrorAction SilentlyContinue |
    Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' } |
    Sort-Object Name -Descending
  foreach ($dd in $dirs) {
    $src = Join-Path $dd.FullName 'server\data'
    if (Test-Path -LiteralPath $src) {
      $out = & python $script:storeMerge $src 2>&1 | Out-String
      if ($LASTEXITCODE -ne 0) {
        Write-Host "WARN: merge store: $out" -ForegroundColor Yellow
      } elseif ($out -match '\+[1-9]') {
        $script:mergedExtra += ', хранилище: ' + $out.Trim()
      }
      break   # только свежайший бэкап
    }
  }
}
# E2 (фиксы по приёмке 05.12): авто-рендер раздела «💡 ИДЕИ» из журнала —
# ПЛАН.md не отстаёт от хранилища (автомат, не ручной шаг).
function Invoke-RenderIdeas {
  $render = Join-Path $StoreDir 'tools\store\render_ideas.py'
  if (-not (Test-Path -LiteralPath $render)) { return }
  $out = & python $render 2>&1 | Out-String
  if ($LASTEXITCODE -ne 0) {
    Write-Host "WARN: render_ideas: $out" -ForegroundColor Yellow
  } else {
    # ASCII-маркер (не зависит от кодировки вывода python)
    $script:mergedExtra += ', render OK'
  }
}
if ($remoteV -le $localV) {
  Invoke-StoreMerge
  Invoke-RulesSync
  Invoke-RenderIdeas
  Write-Host "SYNC: без изменений (v$remoteV)$mergedExtra"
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

# --- 4b. журналы единого хранилища с сервера -> merge по ID (ТЗ tz-two-entries) ---
# (функции Invoke-StoreMerge/Invoke-RulesSync/Invoke-RenderIdeas определены выше;
#  идемпотентно)
Invoke-StoreMerge
Invoke-RulesSync
Invoke-RenderIdeas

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

# --- 7) входящие менеджера: server/bot-data (to-manager + копилка) -> на ПК ---
# add-missing по имени: to-manager/ менеджер правит только по статусу (свой
# рабочий файл в инбоксе), копилка notes.jsonl/tracker.json — обзорные копии
# (свежий pull перезаписывает их на ПК всегда: бот — источник).
$mgrCopied = 0
if (-not (Test-Path -LiteralPath $MgrInbox)) {
  New-Item -ItemType Directory -Path $MgrInbox -Force | Out-Null
}
$dateDirs3 = Get-ChildItem -LiteralPath $CloneDir -Directory |
  Where-Object { $_.Name -match '^\d{4}-\d{2}-\d{2}$' } |
  Sort-Object Name -Descending
foreach ($dd in $dateDirs3) {
  $src = Join-Path $dd.FullName 'server\bot-data'
  if (Test-Path -LiteralPath $src) {
    foreach ($f in Get-ChildItem -LiteralPath $src -File) {
      if ($f.Name -in @('notes.jsonl', 'tracker.json', 'mgr_state.json')) {
        Copy-Item -LiteralPath $f.FullName -Destination (Join-Path $MgrInbox $f.Name) -Force
      }
    }
    $tm = Join-Path $src 'to-manager'
    if (Test-Path -LiteralPath $tm) {
      $dest = Join-Path $MgrInbox 'to-manager'
      if (-not (Test-Path -LiteralPath $dest)) {
        New-Item -ItemType Directory -Path $dest -Force | Out-Null
      }
      foreach ($f in Get-ChildItem -LiteralPath $tm -File -Filter '*.md') {
        $dst = Join-Path $dest $f.Name
        if (-not (Test-Path -LiteralPath $dst)) {
          Copy-Item -LiteralPath $f.FullName -Destination $dst -Force
          $mgrCopied++
        }
      }
    }
  }
}
if ($mgrCopied -gt 0) { $extra += ", входящих менеджера добавлено: $mgrCopied" }
if ($mergedExtra) { $extra += $mergedExtra }
Write-Host "SYNC: обновлено v$localV -> v$remoteV (pull ok$extra)"
exit 0
