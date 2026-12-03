<#
.SYNOPSIS
  calendar_write.ps1 — создание события в Google Calendar через веб-API
  (Google Apps Script doPost, см. apps_script_setup.md, «Запись событий»).

.DESCRIPTION
  CALENDAR_API_URL и CALENDAR_API_TOKEN берутся из окружения или .env
  (значения не печатаются). Отправляется POST <URL>?token=<токен> с JSON-телом
  {title, date, time, durationMin, daily, endDate} → ответ {ok:true, id}
  (событие создано) или {ok:false, error} (живая ошибка календаря/валидации).
  Название события в лог НЕ пишется (в названиях бывают имена клиентов).
  Лог — одна строка: OK: ... (exit 0) или FAIL: ... (exit 1; 2 — конфиг/валидация).

.PARAMETER Title
  Название события (обязательно).

.PARAMETER Date
  Дата начала YYYY-MM-DD (обязательно).

.PARAMETER Time
  Время начала HH:mm, Asia/Krasnoyarsk (обязательно).

.PARAMETER DurationMin
  Длительность в минутах, 1..1440 (по умолчанию 60).

.PARAMETER Daily
  Ежедневное повторяющееся событие (создаётся серия).

.PARAMETER EndDate
  Дата окончания серии YYYY-MM-dd (включительно). Только при -Daily;
  без неё серия бессрочная.

.PARAMETER EnvFile
  Путь к .env по умолчанию: opencode\.env.

.EXAMPLE
  .\tools\calendar_write.ps1 -Title 'Прогулка с собакой' -Date 2026-12-04 -Time 18:00 -DurationMin 60 -Daily
#>
param(
  [Parameter(Mandatory = $true)][string]$Title,
  [Parameter(Mandatory = $true)][string]$Date,
  [Parameter(Mandatory = $true)][string]$Time,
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

# --- 1. Конфигурация (окружение/.env; значения не печатаются) -----------------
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

# --- 2. Валидация входа (раньше сети) ----------------------------------------
if (-not (Test-IsoDate $Date)) { Fail "date: ожидается существующий день YYYY-MM-DD (получено: $Date)" 2 }
if ($Time -notmatch '^([01]\d|2[0-3]):[0-5]\d$') { Fail "time: ожидается HH:mm 00:00–23:59 (получено: $Time)" 2 }
if ($DurationMin -lt 1 -or $DurationMin -gt 1440) { Fail "durationMin: от 1 до 1440 минут (получено: $DurationMin)" 2 }
if (-not $Title.Trim()) { Fail 'title пустой' 2 }
if ($EndDate) {
  if (-not (Test-IsoDate $EndDate)) { Fail "endDate: ожидается существующий день YYYY-MM-DD (получено: $EndDate)" 2 }
  if (-not $Daily) { Fail 'endDate задан только при -Daily' 2 }
  if ($EndDate -lt $Date) { Fail "endDate ($EndDate) раньше date ($Date)" 2 }
}

# --- 3. POST к doPost (2 попытки при сетевом сбое) ---------------------------
$bodyObj = [ordered]@{
  title       = $Title
  date        = $Date
  time        = $Time
  durationMin = $DurationMin
  daily       = [bool]$Daily
}
if ($EndDate) { $bodyObj['endDate'] = $EndDate }
$json = $bodyObj | ConvertTo-Json -Compress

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

# --- 4. Результат: одна строка лога (без названия события) -------------------
if ($resp.ok -eq $true -and $resp.id) {
  $kind = 'разово'
  if ($Daily) {
    $kind = if ($EndDate) { "ежедневно до $EndDate" } else { 'ежедневно (бессрочно)' }
  }
  Write-Host ("OK: событие создано id={0} | {1} {2}, {3} мин, {4}" -f $resp.id, $Date, $Time, $DurationMin, $kind)
  exit 0
}
$err = "$($resp.error)"
if (-not $err) { $err = "пустой ответ: $(($resp | ConvertTo-Json -Compress -Depth 3))" }
Fail $err 1
