# sync_avito_daily_task.ps1 — runner for Windows Task Scheduler (T-S1, tz-goals-dashboard).
# Loads CLIENTS_API_URL/CLIENTS_API_TOKEN from .env, runs sync_avito_daily.py,
# appends a line to tools\cron-sync-check\sync-avito-daily.log. Values never printed.
$ErrorActionPreference = 'Stop'
$root = 'C:\Users\user\Desktop\opencode'
$py = Join-Path $root 'plan-dashboard\tools\sync_avito_daily.py'
$logDir = Join-Path $root 'plan-dashboard\tools\cron-logs'
$log = Join-Path $logDir 'sync-avito-daily.log'
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }

foreach ($line in (Get-Content (Join-Path $root '.env') -Encoding UTF8)) {
  if ($line -match '^(CLIENTS_API_URL|CLIENTS_API_TOKEN)=(.+)$') { Set-Item "env:$($Matches[1])" $Matches[2] }
}
$env:PYTHONIOENCODING = 'utf-8'
$stamp = Get-Date -Format 'yyyy-MM-dd HH:mm'
$out = & python $py 2>&1 | Out-String
$code = $LASTEXITCODE
$oneLine = ($out -replace '\s+', ' ').Trim()
Add-Content -LiteralPath $log -Value "$stamp exit=$code $oneLine" -Encoding UTF8
if ($code -ne 0) { exit $code }
