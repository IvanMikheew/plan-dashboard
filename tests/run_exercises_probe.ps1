param(
  [string]$Url = 'http://127.0.0.1:8082/tests/exercises_probe.html',
  [string]$Chrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe',
  [string]$Profile = 'C:\Users\user\AppData\Local\Temp\cdp-profile-exercises',
  [int]$TimeoutSec = 360
)
# Runs tests/exercises_probe.html in headless Chrome (REAL time: virtual-time
# budgets break WebCrypto) and waits for the report POSTed to the report server.
# Fixture password: fixture-test (synthetic data only, no owner secrets).
# ASCII-only on purpose: PS 5.1 reads BOM-less scripts as ANSI.
$ErrorActionPreference = 'Stop'
$tests = $PSScriptRoot
$reportPath = Join-Path $tests 'last-exercises-report.json'
$sitePy = Join-Path $tests 'exercises_server.py'
$repPy = Join-Path $tests 'exercises_report_server.py'
$fixJs = Join-Path $tests 'make_exercises_enc.js'

# 0) synthetic fixtures (kek/store/plan/exercises + media, password fixture-test)
if (Test-Path $reportPath) { Remove-Item $reportPath }
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Output 'FAIL: node not found (needed for make_exercises_enc.js)'; exit 1
}
& node $fixJs
if ($LASTEXITCODE -ne 0) { Write-Output 'FAIL: make_exercises_enc.js failed'; exit 1 }

function Test-Port([string]$uri) {
  try {
    $r = Invoke-WebRequest -Uri $uri -UseBasicParsing -TimeoutSec 2
    return ($r.StatusCode -eq 200)
  } catch { return $false }
}

# 1) site server (fixtures) on 8082 — reuse if already running
$siteProc = $null
if (-not (Test-Port 'http://127.0.0.1:8082/tests/exercises_probe.html')) {
  $siteProc = Start-Process -FilePath 'python' -ArgumentList @($sitePy, '8082') `
    -PassThru -WindowStyle Hidden
}
# 2) report endpoint on 8083
$repProc = $null
if (-not (Test-Port 'http://127.0.0.1:8083/ping')) {
  $repProc = Start-Process -FilePath 'python' -ArgumentList @($repPy, '8083') `
    -PassThru -WindowStyle Hidden
}
$ok8082 = $false; $ok8083 = $false
for ($i = 0; $i -lt 24; $i++) {
  Start-Sleep -Milliseconds 250
  if (-not $ok8082) { $ok8082 = Test-Port 'http://127.0.0.1:8082/tests/exercises_probe.html' }
  if (-not $ok8083) { $ok8083 = Test-Port 'http://127.0.0.1:8083/ping' }
  if ($ok8082 -and $ok8083) { break }
}
if (-not ($ok8082 -and $ok8083)) {
  Write-Output "FAIL: servers not started (site=$ok8082 report=$ok8083)"
  if ($siteProc) { Stop-Process -Id $siteProc.Id -Force -ErrorAction SilentlyContinue }
  if ($repProc) { Stop-Process -Id $repProc.Id -Force -ErrorAction SilentlyContinue }
  exit 1
}

# 3) headless chrome: no --dump-dom, no virtual time (page runs until killed)
$chromeProc = Start-Process -FilePath $Chrome -ArgumentList @(
  '--headless=new', '--disable-gpu', '--no-first-run',
  ('--user-data-dir=' + $Profile), $Url
) -PassThru -WindowStyle Hidden

# 4) wait for the completed report (R.done = true)
$deadline = (Get-Date).AddSeconds($TimeoutSec)
$json = $null
while ((Get-Date) -lt $deadline) {
  Start-Sleep -Milliseconds 500
  if (Test-Path $reportPath) {
    try {
      $raw = [IO.File]::ReadAllText($reportPath, [Text.Encoding]::UTF8)
      $obj = $raw | ConvertFrom-Json
      if ($obj.done -eq $true) { $json = $obj; break }
    } catch { }
  }
}

# 5) cleanup
taskkill /T /F /PID $chromeProc.Id 2>$null | Out-Null
if ($siteProc) { Stop-Process -Id $siteProc.Id -Force -ErrorAction SilentlyContinue }
if ($repProc) { Stop-Process -Id $repProc.Id -Force -ErrorAction SilentlyContinue }

if (-not $json) {
  Write-Output 'FAIL: no complete report within timeout (see tests/last-exercises-report.json)'
  if (Test-Path $reportPath) { Write-Output ('partial: ' + (Get-Item $reportPath).Length + ' bytes') }
  exit 1
}

Write-Output ('PASS=' + @($json.pass).Count + ' FAIL=' + @($json.fail).Count)
Write-Output ('REPORT=' + $reportPath)
foreach ($f in $json.fail) { Write-Output ('  FAIL ' + $f) }
if (@($json.fail).Count -gt 0) { exit 1 } else { exit 0 }
