# sync_all.ps1 — авто-заливка плана и статистики Авито на GitHub Pages.
# Пароль и токен берутся из .env (локально). Запуск по расписанию (каждый час).
$ErrorActionPreference = 'Stop'
$envFile = 'C:\Users\user\Desktop\opencode\.env'
$root = 'C:\Users\user\Desktop\opencode\plan-dashboard'

foreach ($line in (Get-Content -LiteralPath $envFile)) {
  if ($line -match '^\s*([^#=]+)=(.*)$') {
    $k = $Matches[1].Trim(); $v = $Matches[2].Trim()
    if ($k -in @('PLAN_PASSWORD','GITHUB_TOKEN')) { Set-Item "env:$k" $v }
  }
}
if (-not $env:PLAN_PASSWORD) { Write-Output 'FAIL: PLAN_PASSWORD нет в .env'; exit 1 }

& powershell -ExecutionPolicy Bypass -File "$root\tools\sync_plan.ps1" | Write-Output
& powershell -ExecutionPolicy Bypass -File "$root\tools\sync_avito.ps1" | Write-Output
# шаг навигатора: пересобирает navigator.html + data/navigator.enc из МАРШРУТИЗАТОР.md и ССЫЛКИ.md
# (python generator → git add/commit/push; пароль/токен берёт из окружения/.env сам)
& powershell -ExecutionPolicy Bypass -File "$root\tools\sync_navigator.ps1" | Write-Output
# шаг согласования: пересобирает approvals.html + data/approvals.enc из согласование.md
# (python generator → git add/commit/push; пароль/токен берёт из окружения/.env сам)
& powershell -ExecutionPolicy Bypass -File "$root\tools\sync_approvals.ps1" | Write-Output
# шаг проектов: пересобирает projects.html + data/projects.enc из документы\проекты\*.md
# (python generator → git add/commit/push; пароль/токен берёт из окружения/.env сам)
& powershell -ExecutionPolicy Bypass -File "$root\tools\sync_projects.ps1" | Write-Output
# шаг mentor-data (ТЗ tz-mentor-data T3): единый репо данных (только вызов)
& powershell -ExecutionPolicy Bypass -File "C:\Users\user\Desktop\opencode\massage-mentor-kb\tools\mentor_data\sync_mentor_data.ps1" | Write-Output
Write-Output "SYNC_ALL done $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
