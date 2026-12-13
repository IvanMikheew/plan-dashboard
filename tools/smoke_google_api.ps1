# Смоук живого Google API (Sheets/Docs + регресс событий/задач).
# Токен/URL берутся из .env, в вывод НЕ попадают. Тестовые артефакты
# создаются с префиксом "тест-qa" и удаляются (file_trash) в конце.
$ErrorActionPreference = 'Stop'
$EnvFile = 'C:\Users\user\Desktop\opencode\.env'
$pass = 0; $fail = 0
function Get-EnvValue([string]$key, [string]$file) {
  if (${env:$key}) { return ${env:$key} }
  if (Test-Path $file) {
    $line = Get-Content $file | Where-Object { $_ -match "^$key=" } | Select-Object -First 1
    if ($line) { return ($line -replace "^$key=", '').Trim() }
  }
  return $null
}
$url = Get-EnvValue 'CALENDAR_API_URL' $EnvFile
$token = Get-EnvValue 'CALENDAR_API_TOKEN' $EnvFile
if (-not $url -or -not $token) { Write-Output 'FATAL: нет URL/токена в .env'; exit 2 }

function Post-Action([hashtable]$body) {
  $json = $body | ConvertTo-Json -Depth 6 -Compress
  $r = Invoke-RestMethod -Uri ($url + '?token=' + $token) -Method Post -ContentType 'application/json' -Body ([System.Text.Encoding]::UTF8.GetBytes($json))
  return $r
}
function Check([bool]$cond, [string]$name, $detail) {
  if ($cond) { $script:pass++; Write-Output ("PASS: " + $name) }
  else { $script:fail++; Write-Output ("FAIL: " + $name + " :: " + $detail) }
}

try {
  # --- 1. Регресс чтения (GET событий/задач) ---
  $from = '2026-12-13'; $to = '2026-12-14'
  $get = Invoke-RestMethod -Uri ($url + "?from=$from&to=$to") -Method Get
  Check ($get -is [array]) 'GET: события/задачи — JSON-массив' ($get | ConvertTo-Json -Depth 4 -Compress)
} catch { Check $false 'GET: события/задачи' $_.Exception.Message }

$sheetId = $null; $docId = $null
try {
  # --- 2. sheet_create ---
  $r = Post-Action @{ action = 'sheet_create'; title = 'тест-qa таблица' }
  Check ($r.ok -eq $true -and $r.id) 'sheet_create: ok+id' ($r | ConvertTo-Json -Compress)
  $sheetId = $r.id
} catch { Check $false 'sheet_create' $_.Exception.Message }

if ($sheetId) {
  try {
    # --- 3. sheet_append (шапка + строка) ---
    $r = Post-Action @{ action = 'sheet_append'; spreadsheetId = $sheetId; rows = @(,@('№','Задача','Статус'), @('1','тест-qa строка','план')) }
    Check ($r.ok -eq $true -and $r.appendedRows -eq 2) 'sheet_append: 2 строки' ($r | ConvertTo-Json -Compress)

    # --- 4. sheet_read (весь лист) ---
    $r = Post-Action @{ action = 'sheet_read'; spreadsheetId = $sheetId }
    $vals = $r.values
    $hasHdr = ($vals.Count -ge 2 -and $vals[0][0] -eq '№' -and $vals[1][1] -eq 'тест-qa строка')
    Check ($r.ok -eq $true -and $hasHdr) 'sheet_read: шапка+строка прочитаны' ($r | ConvertTo-Json -Depth 5 -Compress)
    $sheetName = $r.sheetName

    # --- 5. sheet_write (правка ячейки по sheetName+range) ---
    $r = Post-Action @{ action = 'sheet_write'; spreadsheetId = $sheetId; sheetName = $sheetName; range = 'C2'; values = @(,@('готово')) }
    Check ($r.ok -eq $true -and $r.updatedCells -eq 1) 'sheet_write: ячейка обновлена' ($r | ConvertTo-Json -Compress)

    # --- 6. sheet_read range (проверка записи) ---
    $r = Post-Action @{ action = 'sheet_read'; spreadsheetId = $sheetId; sheetName = $sheetName; range = 'C2' }
    Check ($r.ok -eq $true -and $r.values[0][0] -eq 'готово') 'sheet_read range: значение на месте' ($r | ConvertTo-Json -Depth 5 -Compress)

    # --- 7. sheet_clear (весь лист) ---
    $r = Post-Action @{ action = 'sheet_clear'; spreadsheetId = $sheetId }
    Check ($r.ok -eq $true) 'sheet_clear: ок' ($r | ConvertTo-Json -Compress)
    $r = Post-Action @{ action = 'sheet_read'; spreadsheetId = $sheetId }
    $empty = $true
    foreach ($row in $r.values) { foreach ($c in $row) { if ("$c" -ne '') { $empty = $false } } }
    Check ($r.ok -eq $true -and $empty) 'sheet_clear: лист пуст' ($r | ConvertTo-Json -Depth 5 -Compress)

    # --- 8. отрицательные проверки ---
    $r = Post-Action @{ action = 'sheet_read'; spreadsheetId = $sheetId; sheetName = 'нет-такого-листа' }
    Check ($r.ok -eq $false) 'sheet_read: несуществующий лист → ok:false' ($r | ConvertTo-Json -Compress)
    $r = Post-Action @{ action = 'sheet_read' }
    Check ($r.ok -eq $false) 'sheet_read: без spreadsheetId → ok:false' ($r | ConvertTo-Json -Compress)
  } catch { Check $false 'sheet_* шаги' $_.Exception.Message }

  try {
    # --- 9. удаление тестовой таблицы ---
    $r = Post-Action @{ action = 'file_trash'; fileId = $sheetId }
    Check ($r.ok -eq $true -and $r.trashed -eq $true) 'file_trash: таблица в корзине' ($r | ConvertTo-Json -Compress)
  } catch { Check $false 'file_trash таблицы' $_.Exception.Message }
}

try {
  # --- 10. doc_create (с текстом) ---
  $r = Post-Action @{ action = 'doc_create'; title = 'тест-qa документ'; text = 'Первая строка' }
  Check ($r.ok -eq $true -and $r.id) 'doc_create: ok+id' ($r | ConvertTo-Json -Compress)
  $docId = $r.id
} catch { Check $false 'doc_create' $_.Exception.Message }

if ($docId) {
  try {
    # --- 11. doc_read ---
    $r = Post-Action @{ action = 'doc_read'; documentId = $docId }
    Check ($r.ok -eq $true -and $r.text -match 'Первая строка') 'doc_read: текст виден' ($r | ConvertTo-Json -Compress)

    # --- 12. doc_append ---
    $r = Post-Action @{ action = 'doc_append'; documentId = $docId; text = 'Вторая строка' }
    Check ($r.ok -eq $true) 'doc_append: ок' ($r | ConvertTo-Json -Compress)

    # --- 13. doc_read после append ---
    $r = Post-Action @{ action = 'doc_read'; documentId = $docId }
    Check ($r.ok -eq $true -and $r.text -match 'Первая строка' -and $r.text -match 'Вторая строка') 'doc_read: обе строки' ($r | ConvertTo-Json -Compress)

    # --- 14. отрицательная ---
    $r = Post-Action @{ action = 'doc_append'; documentId = $docId; text = '' }
    Check ($r.ok -eq $false) 'doc_append: пустой text → ok:false' ($r | ConvertTo-Json -Compress)
  } catch { Check $false 'doc_* шаги' $_.Exception.Message }

  try {
    # --- 15. удаление тестового документа ---
    $r = Post-Action @{ action = 'file_trash'; fileId = $docId }
    Check ($r.ok -eq $true -and $r.trashed -eq $true) 'file_trash: документ в корзине' ($r | ConvertTo-Json -Compress)
  } catch { Check $false 'file_trash документа' $_.Exception.Message }
}

try {
  # --- 16. Регресс: задача тест-qa create→delete ---
  $r = Post-Action @{ action = 'create_task'; title = 'тест-qa регресс'; due = '2026-12-31' }
  Check ($r.ok -eq $true -and $r.id) 'create_task тест-qa: ok+id' ($r | ConvertTo-Json -Compress)
  if ($r.id) {
    $r2 = Post-Action @{ action = 'delete_task'; id = $r.id }
    Check ($r2.ok -eq $true) 'delete_task тест-qa: ok' ($r2 | ConvertTo-Json -Compress)
  }
} catch { Check $false 'create/delete_task' $_.Exception.Message }

try {
  # --- 17. Регресс: событие тест-qa create→delete ---
  $r = Post-Action @{ action = 'create'; title = 'тест-qa регресс'; date = '2026-12-31'; time = '23:50'; durationMin = 1 }
  Check ($r.ok -eq $true -and $r.id) 'create событие тест-qa: ok+id' ($r | ConvertTo-Json -Compress)
  if ($r.id) {
    $r2 = Post-Action @{ action = 'delete'; id = $r.id }
    Check ($r2.ok -eq $true) 'delete событие тест-qa: ok' ($r2 | ConvertTo-Json -Compress)
  }
} catch { Check $false 'create/delete событие' $_.Exception.Message }

Write-Output "RESULT: PASS=$pass FAIL=$fail"
if ($fail -gt 0) { exit 1 } else { exit 0 }
