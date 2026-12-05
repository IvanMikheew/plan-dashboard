<#
.SYNOPSIS
  calendar_write.ps1 — запись события в Google Calendar через веб-API
  (Google Apps Script doPost, см. apps_script_setup.md, «Запись событий»):
  создание, обновление (перенос/правка) и удаление.

.DESCRIPTION
  CALENDAR_API_URL и CALENDAR_API_TOKEN берутся из окружения или .env
  (значения не печатаются). Отправляется POST <URL>?token=<токен> с JSON-телом:
    create (без -Action, как раньше): {title, date, time, durationMin, daily, endDate}
    update: {action:"update", id, только переданные поля}
    delete: {action:"delete", id}
  Ответ {ok:true, id} | {ok:false, error} (HTTP всегда 200 — судить по ok).
  Название события в лог НЕ пишется (в названиях бывают имена клиентов),
  токен тоже. Лог — одна строка: OK: ... (exit 0), FAIL: ... (exit 1;
  2 — конфиг/валидация, проверяется до сети).
  Правило тестов (владелец): проверки — только на тест-событии `тест-qa*`.

.PARAMETER Action
  '', Create — создание (обратная совместимость, как раньше);
  Update — обновление (нужен -Id, минимум одно поле);
  Delete — удаление (нужен -Id).

.PARAMETER Id
  id события из выдачи GET (поле id у событий) — цель Update/Delete.

.PARAMETER Title
  Название: обязательно для Create; для Update — новое название (опционально).

.PARAMETER Date
  Дата YYYY-MM-DD: обязательно для Create; для Update — новая дата (опционально).

.PARAMETER Time
  Время HH:mm, Asia/Krasnoyarsk: обязательно для Create; для Update — новое
  время (опционально).

.PARAMETER DurationMin
  Длительность 1..1440 (по умолчанию 60 для Create; для Update — только если
  передан явно).

.PARAMETER Daily
  Ежедневное повторяющееся событие (создаётся серия). Только Create.

.PARAMETER EndDate
  Дата окончания серии YYYY-MM-DD (включительно). Только Create с -Daily.

.PARAMETER EnvFile
  Путь к .env по умолчанию: opencode\.env.

.EXAMPLE
  .\tools\calendar_write.ps1 -Title 'Прогулка с собакой' -Date 2026-12-04 -Time 18:00 -DurationMin 60
.EXAMPLE
  .\tools\calendar_write.ps1 -Action Update -Id '<id>' -Time 15:30
.EXAMPLE
  .\tools\calendar_write.ps1 -Action Delete -Id '<id>'
#>
param(
  [string]$Action = '',
  [string]$Id = '',
  [string]$Title = '',
  [string]$Date = '',
  [string]$Time = '',
  [int]$DurationMin = 60,
  [switch]$Daily,
  [string]$EndDate = '',
  [string]$EnvFile = 'C:\Users\user\Desktop\opencode\.env'
)
$ErrorActionPreference = 'Stop'

function Fail([string]$msg, [int]$code) {
  Write-Host "FAIL: $msg"
  exit $code
}

# значение ключа: окружение → .env (значение не печатаем)
function Get-EnvValue([string]$name, [string]$envFile) {
  $v = [Environment]::GetEnvironmentVariable($name)
  if ($v) { return $v.Trim() }
  if (Test-Path -LiteralPath $envFile) {
    $rx = '^\s*' + [regex]::Escape($name) + '\s*=\s*'
    $line = Get-Content -LiteralPath $envFile -Encoding UTF8 |
      Where-Object { $_ -match $rx } | Select-Object -First 1
    if ($line) { return (($line -replace $rx, '').Trim().Trim('"').Trim("'")) }
  }
  return ''
}

# --- 1. Действие ----------------------------------------------------------------
$act = 'create'
if ($Action) {
  $a = $Action.Trim().ToLower()
  if ($a -eq 'create') { $act = 'create' }
  elseif ($a -eq 'update') { $act = 'update' }
  elseif ($a -eq 'delete') { $act = 'delete' }
  else { Fail "-Action: допустимы Create, Update, Delete (получено: $Action)" 2 }
}

# --- 2. Конфигурация (окружение/.env; значения не печатаются) -------------------
$url = Get-EnvValue 'CALENDAR_API_URL' $EnvFile
if (-not $url) { Fail 'CALENDAR_API_URL не задан (окружение/.env)' 2 }
$token = Get-EnvValue 'CALENDAR_API_TOKEN' $EnvFile
if (-not $token) { Fail 'CALENDAR_API_TOKEN не задан (окружение/.env) — см. apps_script_setup.md, «Запись событий»' 2 }

# Реальный календарный день yyyy-MM-dd (2026-02-30 не проходит)
function Test-IsoDate([string]$s) {
  if ($s -notmatch '^(\d{4})-(\d{2})-(\d{2})$') { return $false }
  $y = [int]$Matches[1]; $m = [int]$Matches[2]; $d = [int]$Matches[3]
  if ($y -lt 1900 -or $y -gt 2100 -or $m -lt 1 -or $m -gt 12) { return $false }
  $dim = @(31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31)
  $max = $dim[$m - 1]
  if ($m -eq 2 -and (($y % 4 -eq 0 -and $y % 100 -ne 0) -or ($y % 400 -eq 0))) { $max = 29 }
  return ($d -ge 1 -and $d -le $max)
}

# --- 3. Валидация входа по действию (раньше сети) --------------------------------
switch ($act) {
  'create' {
    if (-not $Title) { Fail 'нужен -Title (название события)' 2 }
    if (-not $Date) { Fail 'нужен -Date (YYYY-MM-DD)' 2 }
    if (-not $Time) { Fail 'нужен -Time (HH:mm)' 2 }
    if (-not (Test-IsoDate $Date)) { Fail "date: ожидается существующий день YYYY-MM-DD (получено: $Date)" 2 }
    if ($Time -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { Fail "time: ожидается HH:mm 00:00–23:59 (получено: $Time)" 2 }
    if ($PSBoundParameters.ContainsKey('DurationMin') -and ($DurationMin -lt 1 -or $DurationMin -gt 1440)) {
      Fail "durationMin: от 1 до 1440 минут (получено: $DurationMin)" 2
    }
    if (-not $Title.Trim()) { Fail 'title пустой' 2 }
    if ($EndDate) {
      if (-not (Test-IsoDate $EndDate)) { Fail "endDate: ожидается существующий день YYYY-MM-DD (получено: $EndDate)" 2 }
      if (-not $Daily) { Fail 'endDate задан только при -Daily' 2 }
      if ($EndDate -lt $Date) { Fail "endDate ($EndDate) раньше date ($Date)" 2 }
    }
  }
  'update' {
    if (-not $Id) { Fail 'нужен -Id события (для -Action Update)' 2 }
    if ($Daily -or $EndDate) { Fail '-Daily/-EndDate действуют только при создании (без -Action)' 2 }
    $hasField = $PSBoundParameters.ContainsKey('Title') -or $PSBoundParameters.ContainsKey('Date') -or
      $PSBoundParameters.ContainsKey('Time') -or $PSBoundParameters.ContainsKey('DurationMin')
    if (-not $hasField) { Fail 'Update: укажите хотя бы одно поле: -Title / -Date и -Time / -DurationMin' 2 }
    if ($PSBoundParameters.ContainsKey('Title') -and -not $Title.Trim()) { Fail 'title пустой' 2 }
    if ($PSBoundParameters.ContainsKey('Date') -and -not (Test-IsoDate $Date)) {
      Fail "date: ожидается существующий день YYYY-MM-DD (получено: $Date)" 2
    }
    if ($PSBoundParameters.ContainsKey('Time') -and $Time -notmatch '^([01]\d|2[0-3]):[0-5]\d$') {
      Fail "time: ожидается HH:mm 00:00–23:59 (получено: $Time)" 2
    }
    if ($PSBoundParameters.ContainsKey('DurationMin') -and ($DurationMin -lt 1 -or $DurationMin -gt 1440)) {
      Fail "durationMin: от 1 до 1440 минут (получено: $DurationMin)" 2
    }
  }
  'delete' {
    if (-not $Id) { Fail 'нужен -Id события (для -Action Delete)' 2 }
  }
}

# --- 4. Тело запроса -------------------------------------------------------------
switch ($act) {
  'create' {
    $bodyObj = [ordered]@{
      title       = $Title
      date        = $Date
      time        = $Time
      durationMin = $(if ($PSBoundParameters.ContainsKey('DurationMin')) { $DurationMin } else { 60 })
      daily       = [bool]$Daily
    }
    if ($EndDate) { $bodyObj['endDate'] = $EndDate }
  }
  'update' {
    $bodyObj = [ordered]@{ action = 'update'; id = $Id }
    if ($PSBoundParameters.ContainsKey('Title')) { $bodyObj['title'] = $Title }
    if ($PSBoundParameters.ContainsKey('Date')) { $bodyObj['date'] = $Date }
    if ($PSBoundParameters.ContainsKey('Time')) { $bodyObj['time'] = $Time }
    if ($PSBoundParameters.ContainsKey('DurationMin')) { $bodyObj['durationMin'] = $DurationMin }
  }
  'delete' { $bodyObj = [ordered]@{ action = 'delete'; id = $Id } }
}
$json = $bodyObj | ConvertTo-Json -Compress

# --- 5. POST к doPost (2 попытки при сетевом сбое) --------------------------------
$sep = '?'; if ($url -match '\?') { $sep = '&' }
$api = $url + $sep + 'token=' + [uri]::EscapeDataString($token)
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$resp = $null; $lastErr = $null
for ($i = 1; $i -le 2; $i++) {
  try {
    $r = Invoke-RestMethod -Method Post -Uri $api -TimeoutSec 30 `
      -ContentType 'application/json; charset=utf-8' `
      -Body ([Text.Encoding]::UTF8.GetBytes($json))
    $resp = $r
    break
  } catch {
    $lastErr = $_.Exception.Message
    if ($i -lt 2) { Start-Sleep -Seconds 3 }
  }
}
if ($null -eq $resp) {
  $hint = ''
  if ($lastErr -match '404|405|Not Found|Script function not found') {
    $hint = ' — вероятно, версия не обновлена: Развернуть → Управление развёртываниями → ✏️ → Версия: НОВАЯ → Развернуть'
  }
  Fail "запрос упал: $lastErr$hint" 1
}
if ($resp -is [string]) {
  try { $resp = $resp | ConvertFrom-Json } catch { Fail 'ответ сервера не JSON' 1 }
}

# --- 6. Результат: одна строка лога (без названия события, без токена) ------------
if ($resp.ok -eq $true -and $act -eq 'create' -and $resp.id) {
  $kind = 'разово'
  if ($Daily) {
    $kind = if ($EndDate) { "ежедневно до $EndDate" } else { 'ежедневно (бессрочно)' }
  }
  Write-Host ("OK: событие создано id={0} | {1} {2}, {3} мин, {4}" -f $resp.id, $Date, $Time, $DurationMin, $kind)
  exit 0
}
if ($resp.ok -eq $true -and $act -eq 'update') {
  # значения date/time/durationMin безопасны; НАЗВАНИЕ в лог не пишем никогда
  $fields = @()
  if ($PSBoundParameters.ContainsKey('Title')) { $fields += 'title' }
  if ($PSBoundParameters.ContainsKey('Date')) { $fields += "date=$Date" }
  if ($PSBoundParameters.ContainsKey('Time')) { $fields += "time=$Time" }
  if ($PSBoundParameters.ContainsKey('DurationMin')) { $fields += "durationMin=$DurationMin" }
  Write-Host ("OK: событие обновлено id={0} | поля: {1}" -f $resp.id, ($fields -join ', '))
  exit 0
}
if ($resp.ok -eq $true -and $act -eq 'delete') {
  Write-Host ("OK: событие удалено id={0}" -f $resp.id)
  exit 0
}
$err = "$($resp.error)"
if (-not $err) { $err = "пустой ответ: $(($resp | ConvertTo-Json -Compress -Depth 3))" }
Fail $err 1

