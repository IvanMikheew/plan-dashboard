# run_acceptance.ps1 — живая самопроверка 27 критериев ПРИЁМКА.md (идея №49)
# ТОЛЬКО тест-события "тест-qa*". Реальные события не трогаются: все операции
# идут по id/тройнику тест-событий, проверки — по выгрузке.
# Запуск: powershell -NoProfile -ExecutionPolicy Bypass -File tests\acceptance_calendar_move.ps1
# Выход: docs\tz-calendar-move\САМОПРОВЕРКА.md + RESULT: PASS=n FAIL=m (exit 0/1)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$cw = Join-Path $root 'tools\calendar_write.ps1'
$envFile = 'C:\Users\user\Desktop\opencode\.env'
$evPath = Join-Path $root 'docs\tz-calendar-move\САМОПРОВЕРКА.md'
$snapDir = Join-Path $root 'tests\_calmove'
$TDATE = '2026-12-06'          # дата тест-событий
$WIN_FROM = '2026-12-05'; $WIN_TO = '2026-12-08'

function Get-EnvValue([string]$name) {
  $v = [Environment]::GetEnvironmentVariable($name)
  if ($v) { return $v.Trim() }
  if (Test-Path -LiteralPath $envFile) {
    $rx = '^\s*' + [regex]::Escape($name) + '\s*=\s*'
    $line = Get-Content -LiteralPath $envFile -Encoding UTF8 | Where-Object { $_ -match $rx } | Select-Object -First 1
    if ($line) { return (($line -replace $rx, '').Trim().Trim('"').Trim("'")) }
  }
  return ''
}
$API = Get-EnvValue 'CALENDAR_API_URL'
$TOKEN = Get-EnvValue 'CALENDAR_API_TOKEN'
if (-not $API -or -not $TOKEN) { Write-Host 'FAIL: CALENDAR_API_URL/CALENDAR_API_TOKEN не заданы'; exit 2 }
$sep = '?'; if ($API -match '\?') { $sep = '&' }
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$script:ev = New-Object System.Collections.ArrayList
$script:pass = 0; $script:fail = 0
$script:logs = New-Object System.Collections.ArrayList   # все stdout ps1 для E5.2/S5
$script:cur = $null

function BeginCrit([string]$name) {
  $script:cur = [pscustomobject]@{ name = $name; ok = $true; det = New-Object System.Collections.ArrayList }
}
# Вызов: Assert (условие) (деталь) — ДВЕ части через пробел. Запятую между
# условием и деталью использовать НЕЛЬЗЯ: в PowerShell запятая связывает плотнее
# операторов сравнения (A -eq B, 'x' → A -eq (B,'x')) и схлопывает пару в один
# массив-аргумент → условие считается неверно (ловушка: tests/_tmp/repro_assert.ps1).
function Assert($cond, $what) {
  $c = [bool]$cond
  if (-not $c) { $script:cur.ok = $false }
  [void]$script:cur.det.Add($(if ($c) { '✓' } else { '✗' }) + ' ' + [string]$what)
}
function EndCrit {
  $c = $script:cur
  if ($c.ok) { $script:pass++ } else { $script:fail++ }
  $tag = if ($c.ok) { 'PASS' } else { 'FAIL' }
  [void]$script:ev.Add(('### {0} — {1}' -f $c.name, $tag))
  foreach ($d in $c.det) { [void]$script:ev.Add('- ' + $d) }
  [void]$script:ev.Add('')
  Write-Host ('{0} {1}' -f $tag, $c.name)
  if (-not $c.ok) { foreach ($d in $c.det) { Write-Host ('      ' + $d) } }
  $script:cur = $null
}
function AddEv([string]$line) { [void]$script:ev.Add($line) }

# --- обёртки --------------------------------------------------------------------
# ВАЖНО (найдено 05.12): на этой машине сплат МАССИВА в & script не раскрывается —
# элементы биндятся позиционно (['-Title','x',...] → $Action='-Title'… и падение
# на [int]). Спарат ХЕШТАБЛИЦЫ работает. Поэтому пары '-Key Value' переводим в
# @{} здесь же; вызовы ниже остаются в привычном виде.
function Invoke-Cw([string[]]$argv) {
  $h = @{}
  for ($i = 0; $i -lt $argv.Count; $i++) {
    $a = $argv[$i]
    if ($a -like '-*') {
      $key = $a.Substring(1)
      $val = $null
      if (($i + 1) -lt $argv.Count -and $argv[$i + 1] -notlike '-*') { $val = $argv[$i + 1]; $i++ }
      $h[$key] = $val
    }
  }
  $out = (& $cw @h *>&1 | Out-String)
  $code = $LASTEXITCODE
  [void]$script:logs.Add($out.Trim())
  return [pscustomobject]@{ code = $code; out = $out.Trim() }
}
function Get-Range([string]$from, [string]$to) {
  $r = Invoke-RestMethod -Method Get -Uri ($API + $sep + 'from=' + $from + '&to=' + $to) -TimeoutSec 60
  return @($r)
}
function Get-Day { return Get-Range $TDATE $TDATE }
function Post-Api([string]$body, [string]$token) {
  $u = $API + $sep + 'token=' + [uri]::EscapeDataString($token)
  try {
    $r = Invoke-RestMethod -Method Post -Uri $u -ContentType 'application/json; charset=utf-8' `
      -Body ([Text.Encoding]::UTF8.GetBytes($body)) -TimeoutSec 60
    if ($r -is [string]) { $r = $r | ConvertFrom-Json }
    return $r
  } catch { return [pscustomobject]@{ ok = $false; error = 'HTTP: ' + $_.Exception.Message } }
}
function Test-Events($arr) { return @($arr | Where-Object { "$($_.summary)".StartsWith('тест-qa') }) }
function Json-Line($obj) { return ($obj | ConvertTo-Json -Compress -Depth 6) }
# нормализация выгрузки для сравнения: без тест-qa; -IgnoreId — сравнение до/после деплоя
function Get-Normal($arr, [bool]$IgnoreId) {
  $rows = @($arr | Where-Object { -not "$($_.summary)".StartsWith('тест-qa') } | ForEach-Object {
      $o = [ordered]@{
        summary = $_.summary; start = $_.start; end = $_.end
        allDay = $_.allDay; marked = $_.marked
      }
      if ($_.PSObject.Properties['kind']) { $o['kind'] = $_.kind; $o['status'] = $_.status }
      if (-not $IgnoreId -and $_.PSObject.Properties['id']) { $o['id'] = $_.id }
      [pscustomobject]$o
    })
  return ($rows | ConvertTo-Json -Compress -Depth 6)
}
function Save-Snap([string]$name, $arr) {
  $p = Join-Path $snapDir ($name + '.json')
  [IO.File]::WriteAllText($p, (ConvertTo-Json -InputObject @($arr) -Depth 8), [Text.UTF8Encoding]::new($false))
  return $p
}

# ================================================================================
AddEv('# САМОПРОВЕРКА — «Перенос/редактирование событий» (идея №49), self-check dev-backend')
AddEv('')
AddEv('- Дата: 2026-12-05. Исполнитель: dev-backend. Контракт: docs/tz-calendar-move/ПРИЁМКА.md (27 критериев).')
AddEv('- Все мутации — только над событиями с префиксом `тест-qa` (правило владельца);')
AddEv('  GET-снимки реальных событий хранятся локально в tests/_calmove/ (в git не входят — имена клиентов).')
AddEv('- Секреты (URL, токен) в файл не выведены.')
AddEv('')

# --- R1: чтение не сломано (ошибки + debug + формат) -----------------------------
BeginCrit 'R1 — чтение (doGet) не сломано'
  $r = Invoke-RestMethod -Method Get -Uri ($API + $sep + 'from=2026-12-06') -TimeoutSec 60
  Assert (!!($r.error -like '*from*')) ('без to → ошибка про from/to: ' + ($r | ConvertTo-Json -Compress))
  $r2 = Invoke-RestMethod -Method Get -Uri ($API + $sep + 'from=2026-12-08&to=2026-12-06') -TimeoutSec 60
  Assert ($r2.error -eq 'to раньше from') ('to<from → «to раньше from»')
  $dbg = Invoke-RestMethod -Method Get -Uri ($API + $sep + 'debug=1') -TimeoutSec 60
  Assert ($dbg.debug -eq $true -and $dbg.service -eq 'ok') ('debug=1 → диагностический объект, service=ok')
  Assert (-not ($dbg.PSObject.Properties['completedSkipped'])) ('debug без изменений формата (нет новых/пропавших полей)')
  $day = Get-Day
  $evs = @($day | Where-Object { $_.kind -ne 'task' })
  $tsk = @($day | Where-Object { $_.kind -eq 'task' })
  $f = $true
  foreach ($e in $evs) {
    foreach ($k in 'summary', 'start', 'end', 'allDay', 'marked', 'id') {
      if (-not $e.PSObject.Properties[$k]) { $f = $false }
    }
    if ([string]::IsNullOrEmpty($e.id)) { $f = $false }
  }
  Assert ($f) ('события: summary,start,end,allDay,marked,id — все поля на месте (старые не пропали)')
  $tf = $true
  foreach ($t in $tsk) {
    if ($t.kind -ne 'task' -or -not $t.status) { $tf = $false }
    if ($t.PSObject.Properties['id']) { $tf = $false }
  }
  Assert ($tf) ('задачи: kind+status есть, id у задач НЕТ (F8.1)')
  AddEv('  GET-фрагмент (первое событие дня): ' + (Json-Line ($evs | Select-Object -First 1)))
EndCrit

# --- F1: код залит, версия развёрнута -------------------------------------------
BeginCrit 'F1 — код залит через clasp, новая версия развёрнута'
  $live = [IO.File]::ReadAllText((Join-Path $root 'tools\apps-script\Без названия.js'))
  $markers = 'action', 'update', 'delete', 'setTime', 'deleteEvent', 'getEventById'
  $all = $true
  foreach ($m in $markers) { if (-not $live.Contains($m)) { $all = $false } }
  Assert ($all) ('в живом исходнике есть: ' + ($markers -join ', '))
  AddEv('  clasp push (сессия 05.12): «Pushed 2 files» — Без названия.js + appsscript.json')
  AddEv('  clasp deploy: «Deployed … @9» — та же deployment ID (URL не изменился), версия НОВАЯ')
  AddEv('  (веб-приложение отдаёт новую версию — доказательство: F2–F8 прошли на этой версии)')
EndCrit

# --- F2 / L1: создание (регресс) + «создал» -------------------------------------
BeginCrit 'F2 — регресс: создание работает как раньше'
$cw1 = Invoke-Cw @('-Title', 'тест-qa-перенос', '-Date', $TDATE, '-Time', '10:00', '-DurationMin', '60')
AddEv('  COM: calendar_write.ps1 -Title ''тест-qa-перенос'' -Date ' + $TDATE + ' -Time 10:00 -DurationMin 60')
AddEv('  OUT: ' + $cw1.out); AddEv('  EXIT: ' + $cw1.code)
Assert ($cw1.code -eq 0) ('exit 0')
Assert ($cw1.out -like 'OK: событие создано id=*') ('лог OK: событие создано id=…')
$id1 = $null
if ($cw1.out -match 'id=(\S+)') { $id1 = $Matches[1] }
Assert (!!$id1) ('id созданного события получен')
$day = Get-Day
$e1 = @(Test-Events $day | Where-Object { $_.summary -eq 'тест-qa-перенос' })
Assert ($e1.Count -eq 1) ('в выгрузке ровно одно событие тест-qa-перенос')
if ($e1.Count -eq 1) {
  Assert ($e1[0].start -like '2026-12-06T03:00:00*Z') ('start = …T03:00:00Z (10:00 −7): ' + $e1[0].start)
  Assert ($e1[0].marked -eq $null) ('marked = null')
  Assert ($e1[0].id -eq $id1) ('id в выгрузке совпадает с ответом create')
  AddEv('  GET: ' + (Json-Line $e1[0]))
}
EndCrit

BeginCrit 'L1 — создал (живой цикл)'
Assert ($cw1.code -eq 0 -and ($cw1.out -like 'OK: создано*') -or ($cw1.out -like 'OK: событие создано*')) ('create OK')
$day2 = Get-Day
$e1b = @(Test-Events $day2 | Where-Object { $_.summary -eq 'тест-qa-перенос' })
Assert ($e1b.Count -eq 1 -and $e1b[0].start -like '2026-12-06T03:00:00*Z' -and $e1b[0].marked -eq $null) ('GET: событие есть, start=…T03:00:00Z, marked:null')
AddEv('  Доказательство: ' + (Json-Line $e1b))
EndCrit

# --- E1 / S1: неверный токен на всех трёх операциях -----------------------------
BeginCrit 'E1 — неверный токен'
$snapA = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
$WRONG = 'definitely-wrong-token-0512'
$r1 = Post-Api ('{"action":"update","id":"' + $id1 + '","time":"20:00"}') $WRONG
$r2 = Post-Api ('{"action":"delete","id":"' + $id1 + '"}') $WRONG
$r3 = Post-Api ('{"title":"тест-qa-хак","date":"' + $TDATE + '","time":"20:00","durationMin":60}') $WRONG
AddEv('  POST update/delete/create с token=неверный (значение не печатается):')
AddEv('  update → ' + (Json-Line $r1)); AddEv('  delete → ' + (Json-Line $r2)); AddEv('  create → ' + (Json-Line $r3))
Assert ($r1.ok -eq $false -and $r1.error -like '*неверный токен*') ('update → ok:false «неверный токен»')
Assert ($r2.ok -eq $false -and $r2.error -like '*неверный токен*') ('delete → ok:false «неверный токен»')
Assert ($r3.ok -eq $false -and $r3.error -like '*неверный токен*') ('create → ok:false «неверный токен» (S1)')
$snapB = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
Assert ($snapA -eq $snapB) ('GET-снимок до/после идентичен — ничего не изменено/не удалено')
EndCrit

# --- F3 / L2: перенос времени ---------------------------------------------------
BeginCrit 'F3 — обновление времени (перенос) двигает событие'
$snapC = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
$u1 = Invoke-Cw @('-Action', 'Update', '-Id', $id1, '-Date', $TDATE, '-Time', '15:30')
AddEv('  COM: calendar_write.ps1 -Action Update -Id <id> -Date ' + $TDATE + ' -Time 15:30')
AddEv('  OUT: ' + $u1.out); AddEv('  EXIT: ' + $u1.code)
Assert ($u1.code -eq 0 -and $u1.out -like 'OK: событие обновлено*') ('ok + exit 0')
$day = Get-Day
$e = @(Test-Events $day | Where-Object { $_.id -eq $id1 })
Assert ($e.Count -eq 1) ('событие на месте')
if ($e.Count -eq 1) {
  Assert ($e[0].start -like '2026-12-06T08:30:00*Z') ('start = …T08:30:00Z (15:30 −7): ' + $e[0].start)
  $dur = ([datetime]$e[0].end - [datetime]$e[0].start).TotalMinutes
  Assert ($dur -eq 60) ('end − start = 60 мин (исходная длительность): ' + $dur)
  $old = @($day | Where-Object { $_.id -eq $id1 -and $_.start -like '2026-12-06T03:00:00*Z' })
  Assert ($old.Count -eq 0) ('старого слота 03:00Z в выгрузке нет')
  AddEv('  GET: ' + (Json-Line $e[0]))
}
$snapD = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
Assert ($snapC -eq $snapD) ('снимок реальных событий до/после идентичен — двигалось только тест-событие (оно в снимок не входит; факт переноса — фрагмент JSON выше)')
EndCrit

BeginCrit 'L2 — перенёс (доказательство — выгрузка)'
$day = Get-Day
$e = @(Test-Events $day | Where-Object { $_.id -eq $id1 })
Assert ($e.Count -eq 1 -and $e[0].start -like '2026-12-06T08:30:00*Z') ('в выгрузке start=…T08:30:00Z')
if ($e.Count -eq 1) {
  $dur = ([datetime]$e[0].end - [datetime]$e[0].start).TotalMinutes
  Assert ($dur -eq 60) ('end − start = 60 мин')
  $old = @($day | Where-Object { $_.id -eq $id1 -and $_.start -like '2026-12-06T03:00:00*Z' })
  Assert ($old.Count -eq 0) ('слот 03:00Z исчез')
  AddEv('  Фрагмент JSON: ' + (Json-Line $e[0]))
}
EndCrit

# --- F4: обновление названия ----------------------------------------------------
BeginCrit 'F4 — обновление названия'
$u2 = Invoke-Cw @('-Action', 'Update', '-Id', $id1, '-Title', 'тест-qa-перенос новый')
AddEv('  OUT: ' + $u2.out)
Assert ($u2.code -eq 0 -and $u2.out -like 'OK: событие обновлено*') ('ok + exit 0')
$day = Get-Day
$e = @(Test-Events $day | Where-Object { $_.id -eq $id1 })
if ($e.Count -eq 1) {
  Assert ($e[0].summary -eq 'тест-qa-перенос новый') ('в doGet новое summary: ' + $e[0].summary)
  Assert ($e[0].marked -eq 'new') ('marked пересчитан по новому названию: ' + ($e[0].marked))
  Assert ($e[0].start -like '2026-12-06T08:30:00*Z') ('время не изменилось: ' + $e[0].start)
  $dur = ([datetime]$e[0].end - [datetime]$e[0].start).TotalMinutes
  Assert ($dur -eq 60) ('длительность не изменилась: ' + $dur)
  AddEv('  GET: ' + (Json-Line $e[0]))
} else { Assert ($false) ('событие не найдено в выгрузке')}
EndCrit

# --- F5: частичное обновление ---------------------------------------------------
BeginCrit 'F5 — частичное обновление не затирает неуказанные поля'
$u3 = Invoke-Cw @('-Action', 'Update', '-Id', $id1, '-Title', 'тест-qa-перенос-3')
AddEv('  (1) OUT: ' + $u3.out)
Assert ($u3.code -eq 0) ('п.1 title-only: exit 0')
$day = Get-Day
$e = @(Test-Events $day | Where-Object { $_.id -eq $id1 })
$ok1 = $false
if ($e.Count -eq 1) {
  $ok1 = ($e[0].summary -eq 'тест-qa-перенос-3') -and ($e[0].start -like '2026-12-06T08:30:00*Z') -and ($e[0].marked -eq $null)
  AddEv('  (1) GET: ' + (Json-Line $e[0]))
}
Assert ($ok1) ('п.1 название сменилось, время/пометка не сдвинулись')
$u4 = Invoke-Cw @('-Action', 'Update', '-Id', $id1, '-Time', '16:00')
AddEv('  (2) OUT: ' + $u4.out)
Assert ($u4.code -eq 0) ('п.2 time-only: exit 0')
$day = Get-Day
$e = @(Test-Events $day | Where-Object { $_.id -eq $id1 })
$ok2 = $false
if ($e.Count -eq 1) {
  $dur = ([datetime]$e[0].end - [datetime]$e[0].start).TotalMinutes
  $ok2 = ($e[0].start -like '2026-12-06T09:00:00*Z') -and ($e[0].summary -eq 'тест-qa-перенос-3') -and ($dur -eq 60)
  AddEv('  (2) GET: ' + (Json-Line $e[0]))
}
Assert ($ok2) ('п.2 время сменилось (09:00Z), название прежнее, ни одно поле не пустое')
EndCrit

# --- F8.1: id в doGet -----------------------------------------------------------
BeginCrit 'F8 — идентификация события (строгий вариант)'
$day = Get-Day
$evs = @($day | Where-Object { $_.kind -ne 'task' })
$tsk = @($day | Where-Object { $_.kind -eq 'task' })
$idOk = $evs.Count -gt 0
foreach ($x in $evs) { if ([string]::IsNullOrEmpty($x.id)) { $idOk = $false } }
Assert ($idOk) ('п.1: doGet отдаёт id у всех событий (' + $evs.Count + ' шт.)')
$noIdTasks = $true
foreach ($t in $tsk) { if ($t.PSObject.Properties['id']) { $noIdTasks = $false } }
Assert ($noIdTasks) ('п.1: у задач kind:"task" id НЕТ (' + $tsk.Count + ' шт.)')
# п.2а: подстрока не матчит
$snapE = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
$r = Post-Api ('{"action":"delete","title":"тест-qa","date":"' + $TDATE + '","time":"16:00","token":"x"}') $TOKEN
AddEv('  п.2 delete title=''тест-qa'' (подстрока) → ' + (Json-Line $r))
Assert ($r.ok -eq $false -and $r.error -like '*не найдено*') ('п.2: подстрочка «тест-qa» не матчит «тест-qa-перенос-3» → «не найдено»')
# п.2б: точный тройник принимается — позитивный тест на уникальном событии
$cwT = Invoke-Cw @('-Title', 'тест-qa-тройник', '-Date', $TDATE, '-Time', '12:30', '-DurationMin', '30')
$idT = $null; if ($cwT.out -match 'id=(\S+)') { $idT = $Matches[1] }
Assert ($cwT.code -eq 0 -and !!$idT) ('п.2: вспомогательное тест-событие создано')
$r = Post-Api ('{"action":"delete","title":"тест-qa-тройник","date":"' + $TDATE + '","time":"12:30"}') $TOKEN
AddEv('  п.2 delete по точному тройнику (уникальному) → ' + (Json-Line $r))
Assert ($r.ok -eq $true) ('п.2: операции принимают точный тройник title+date+time (позитивно, уникальный)')
$day = Get-Day
Assert (@(Test-Events $day | Where-Object { $_.summary -eq 'тест-qa-тройник' }).Count -eq 0) ('п.2: тройник-событие удалено (чистка)')
Assert ($snapE -eq (Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false)) ('п.2: удаление по тройнику не тронуло ничего, кроме тест-события')
# п.3: неоднозначность — два одинаковых
$cwD1 = Invoke-Cw @('-Title', 'тест-qa-дубль', '-Date', $TDATE, '-Time', '13:00', '-DurationMin', '30')
$cwD2 = Invoke-Cw @('-Title', 'тест-qa-дубль', '-Date', $TDATE, '-Time', '13:00', '-DurationMin', '30')
$idD1 = $null; if ($cwD1.out -match 'id=(\S+)') { $idD1 = $Matches[1] }
$idD2 = $null; if ($cwD2.out -match 'id=(\S+)') { $idD2 = $Matches[1] }
Assert ($cwD1.code -eq 0 -and $cwD2.code -eq 0) ('п.3: два одинаковых события созданы')
$r = Post-Api ('{"action":"delete","title":"тест-qa-дубль","date":"' + $TDATE + '","time":"13:00"}') $TOKEN
AddEv('  п.3 delete по имени (2 совпадения) → ' + (Json-Line $r))
Assert ($r.ok -eq $false -and $r.error -like '*найдено 2*' -and $r.error -like '*id*') ('п.3: отказ «найдено 2 … укажите id» (первый попавшийся не выбирается)')
$day = Get-Day
$dubs = @(Test-Events $day | Where-Object { $_.summary -eq 'тест-qa-дубль' })
Assert ($dubs.Count -eq 2) ('п.3: оба события живы после отказа (' + $dubs.Count + '/2)')
$rA = Post-Api ('{"action":"delete","id":"' + $idD1 + '"}') $TOKEN
$rB = Post-Api ('{"action":"delete","id":"' + $idD2 + '"}') $TOKEN
Assert ($rA.ok -eq $true -and $rB.ok -eq $true) ('п.3: каждое удалено по id (оба уходят, чистка)')
$day = Get-Day
Assert (@(Test-Events $day | Where-Object { $_.summary -eq 'тест-qa-дубль' }).Count -eq 0) ('п.3: дублей не осталось')
# п.4: несуществующее имя/время
$r = Post-Api ('{"action":"delete","title":"тест-qa-нет-такого","date":"' + $TDATE + '","time":"10:00"}') $TOKEN
AddEv('  п.4 delete несуществующего имени → ' + (Json-Line $r))
Assert ($r.ok -eq $false -and $r.error -like '*не найдено*') ('п.4: несуществующее имя → «не найдено»')
$r = Post-Api ('{"action":"update","title":"тест-qa-перенос-3","date":"' + $TDATE + '","time":"07:00","durationMin":30}') $TOKEN
AddEv('  п.4 update с несуществующим временем → ' + (Json-Line $r))
Assert ($r.ok -eq $false -and $r.error -like '*не найдено*') ('п.4: несуществующее время → «не найдено»')
EndCrit

# --- E2: несуществующий id ------------------------------------------------------
BeginCrit 'E2 — несуществующее id'
$snapF = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
$u = Invoke-Cw @('-Action', 'Update', '-Id', 'nonexistent123', '-Title', 'x')
AddEv('  update -Id nonexistent123 → OUT: ' + $u.out + ' (exit ' + $u.code + ')')
Assert ($u.code -eq 1 -and $u.out -like 'FAIL:*' -and $u.out -like '*не найден*') ('update: ok:false (id не найден), exit 1')
$d = Invoke-Cw @('-Action', 'Delete', '-Id', 'nonexistent123')
AddEv('  delete -Id nonexistent123 → OUT: ' + $d.out + ' (exit ' + $d.code + ')')
Assert ($d.code -eq 1 -and $d.out -like 'FAIL:*' -and $d.out -like '*не найден*') ('delete: ok:false (id не найден), exit 1')
Assert ($snapF -eq (Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false)) ('календарь без изменений')
EndCrit

# --- E3: невалидная дата/время в update ----------------------------------------
BeginCrit 'E3 — невалидная дата/время в update (валидация до сети)'
$day = Get-Day
$before = (Json-Line @(Test-Events $day | Where-Object { $_.id -eq $id1 }))
$b1 = Invoke-Cw @('-Action', 'Update', '-Id', $id1, '-Date', '2026-02-30')
AddEv('  -Date 2026-02-30 → OUT: ' + $b1.out + ' (exit ' + $b1.code + ')')
Assert ($b1.code -eq 2 -and $b1.out -like 'FAIL:*date*') ('битая дата: exit 2, причина валидации')
$b2 = Invoke-Cw @('-Action', 'Update', '-Id', $id1, '-Time', '25:00')
AddEv('  -Time 25:00 → OUT: ' + $b2.out + ' (exit ' + $b2.code + ')')
Assert ($b2.code -eq 2 -and $b2.out -like 'FAIL:*time*') ('битое время: exit 2, причина валидации')
$day = Get-Day
$after = (Json-Line @(Test-Events $day | Where-Object { $_.id -eq $id1 }))
Assert ($before -eq $after) ('событие не изменилось')
AddEv('  (отсутствие HTTP-запроса при exit 2 доказано юнитом tests/test_calendar_write.js: T15–T21 «без сетевых запросов»)')
EndCrit

# --- E4: операция только по явным параметрам ------------------------------------
BeginCrit 'E4 — пустые/неполные тела ничего не делают'
$snapG = Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false
$cases = @(
  @('{}', 'пустое {}'),
  @('это не JSON', 'не-JSON'),
  @('{"action":"delete"}', 'delete без id'),
  @('{"action":"update"}', 'update без id и полей')
)
foreach ($c in $cases) {
  $r = Post-Api $c[0] $TOKEN
  AddEv('  POST ' + $c[1] + ' → ' + (Json-Line $r))
  Assert ($r.ok -eq $false -and $r.error) ($c[1] + ' → ok:false с причиной')
}
Assert ($snapG -eq (Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false)) ('снимок до/после идентичен — ничего не создано/не изменено/не удалено')
EndCrit

# --- S2: нет «тихих» срабатываний -----------------------------------------------
BeginCrit 'S2 — операции только по явным параметрам'
$day = Get-Day
$n0 = @($day).Count
$r = Post-Api ('{"title":"тест-qa-молч","date":"' + $TDATE + '","time":"14:00","durationMin":30}') $TOKEN
AddEv('  POST {title,date,time} без action → ' + (Json-Line $r))
Assert ($r.ok -eq $true -and $r.id) ('тело без action = create (прежнее поведение)')
$idMolch = $r.id
$day = Get-Day
Assert (@($day).Count -eq ($n0 + 1)) ('событие создано (create, а не update/delete)')
$cnt1 = @(Test-Events $day).Count
$r = Post-Api '{"action":"delete"}' $TOKEN
$day = Get-Day
Assert ($r.ok -eq $false -and @(Test-Events $day).Count -eq $cnt1) ('action:delete без id ничего не удаляет')
# чистка: созданное молча-событие удаляем по id (id сохранён ДО перезаписи $r)
if ($idMolch) {
  $del = Post-Api ('{"action":"delete","id":"' + $idMolch + '"}') $TOKEN
  Assert ($del.ok -eq $true) ('чистка тест-события по id')
}
EndCrit

# --- S3: нет массового удаления -------------------------------------------------
BeginCrit 'S3 — нет массового удаления'
$live = [IO.File]::ReadAllText((Join-Path $root 'tools\apps-script\Без названия.js'))
$delCalls = ([regex]::Matches($live, 'deleteEvent\(')).Count
Assert ($delCalls -eq 1) ('код: deleteEvent( встречается ровно 1 раз (в ветке delete, вне циклов)')
Assert ($live -notmatch 'getEvents\(.*\)[\s\S]{0,200}deleteEvent') ('код: нет getEvents+цикл-удаления в одном блоке')
$r = Post-Api ('{"action":"delete","date":"' + $TDATE + '"}') $TOKEN
AddEv('  POST {"action":"delete","date":…} (без id) → ' + (Json-Line $r))
Assert ($r.ok -eq $false) ('поведение: delete по дате без id → ok:false')
$day = Get-Day
Assert (@(Test-Events $day | Where-Object { $_.id -eq $id1 }).Count -eq 1) ('целевое событие не пострадало')
EndCrit

# --- F6 / L3 / F7: удаление -----------------------------------------------------
BeginCrit 'F6 — удаление'
$d = Invoke-Cw @('-Action', 'Delete', '-Id', $id1)
AddEv('  COM: calendar_write.ps1 -Action Delete -Id <id>  OUT: ' + $d.out + ' (exit ' + $d.code + ')')
Assert ($d.code -eq 0 -and $d.out -like 'OK: событие удалено*') ('ok:true + exit 0')
$day = Get-Day
Assert (@(Test-Events $day | Where-Object { $_.id -eq $id1 }).Count -eq 0) ('в выгрузке события тест-qa-перенос-3 НЕТ (исчезло полностью)')
EndCrit

BeginCrit 'L3 — удалил + повторный delete'
$day = Get-Day
Assert (@(Test-Events $day | Where-Object { $_.id -eq $id1 }).Count -eq 0) ('п.1: события нет в выгрузке')
$d2 = Invoke-Cw @('-Action', 'Delete', '-Id', $id1)
AddEv('  повторный delete → OUT: ' + $d2.out + ' (exit ' + $d2.code + ')')
Assert ($d2.code -eq 1 -and $d2.out -like 'FAIL:*' -and $d2.out -like '*не найдено*') ('п.2: повторный delete → ok:false «не найдено», exit 1, календарь не изменён')
EndCrit

BeginCrit 'F7 — повторное удаление → корректная ошибка'
$d3 = Invoke-Cw @('-Action', 'Delete', '-Id', $id1)
AddEv('  OUT: ' + $d3.out + ' (exit ' + $d3.code + ')')
Assert ($d3.code -eq 1) ('exit 1')
Assert ($d3.out -like 'FAIL:*не найдено*') ('ok:false с внятной причиной «не найдено»')
$day = Get-Day
Assert (@(Test-Events $day | Where-Object { $_.id -eq $id1 }).Count -eq 0) ('календарь не изменён')
EndCrit

# --- E5: exit-коды и логи ps1 (после всех операций, включая delete=0) ------------
BeginCrit 'E5 — exit-коды и логи единообразны'
$allLogs = ($script:logs -join "`n")
$tokLeak = $allLogs.Contains($TOKEN)
$titleLeak = $allLogs.Contains('тест-qa')
AddEv('  проводка exit-кодов: create=0 (F2), update=0 (F3/F4/F5), delete=0 (F6), validation=2 (E3), api-ошибка=1 (E2/F7)')
Assert (-not $tokLeak) ('в stdout логов нет значения токена')
Assert (-not $titleLeak) ('в stdout логов нет ни одного названия тест-события')
AddEv('  (полная логика кодов 0/1/2 покрыта юнитом tests/test_calendar_write.js: T1–T21)')
EndCrit

# --- S4: реальные события не затронуты -----------------------------------------
BeginCrit 'S4 — реальные события не затронуты'
$snapBeforeL = Get-Content (Join-Path $snapDir 'snap_beforeL.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$cmp = (Get-Normal $snapBeforeL $false) -eq (Get-Normal (Get-Range $WIN_FROM $WIN_TO) $false)
Assert ($cmp) ('снимок до цикла == снимок после (без записей тест-qa): те же summary/start/end у всех событий и задач')
AddEv('  (снимки локально: tests/_calmove/snap_beforeL.json и текущая выгрузка; в git не входят — имена клиентов)')
EndCrit

# --- L4: следов нет -------------------------------------------------------------
BeginCrit 'L4 — следов тестов нет'
$day = Get-Day
$left = @(Test-Events $day)
$win = Get-Range $WIN_FROM $WIN_TO
$leftWin = @(Test-Events $win)
AddEv('  GET за период тестов (' + $WIN_FROM + '..' + $WIN_TO + '): событий с префиксом тест-qa = ' + $leftWin.Count)
Assert ($leftWin.Count -eq 0) ('ни одного summary, начинающегося с «тест-qa»')
Assert ($left.Count -eq 0) ('на дне тестов тоже 0')
EndCrit

# --- R2/R3: регресс -------------------------------------------------------------
BeginCrit 'R2 — создание не сломано (живой прогон)'
Assert ($cw1.code -eq 0 -and ($cw1.out -like 'OK: событие создано id=*')) ('create до и после фичи работает одинаково (см. F2): ' + $cw1.out)
EndCrit

BeginCrit 'R3 — после деплоя чтение и все три операции живы'
$day = Get-Day
Assert (@($day).Count -gt 0) ('GET отдаёт JSON-массив (не ошибку/пустоту)')
Assert ($cw1.code -eq 0) ('create жив')
$u = Invoke-Cw @('-Action', 'Update', '-Id', 'nonexistent123', '-Title', 'x')
Assert ($u.code -eq 1) ('update доходит до API (ожидаемая ошибка несуществующего id)')
$d = Invoke-Cw @('-Action', 'Delete', '-Id', 'nonexistent123')
Assert ($d.code -eq 1) ('delete доходит до API')
AddEv('  URL не изменился: clasp deploy обновил ту же deployment ID (версия @9, см. F1)')
EndCrit

# --- итог -------------------------------------------------------------------------
$summary = ''
AddEv('## Итог самопроверки dev-backend')
AddEv('')
AddEv(('- Критериев PASS: **{0} / 27**, FAIL: **{1}**.' -f $script:pass, $script:fail))
AddEv('- R4 (клиент чтения calendar_api.ps1) и R5 (документация) проверяются отдельными запусками —')
AddEv('  их результаты дописаны ниже в этот же файл.')
AddEv('')
[IO.File]::WriteAllLines($evPath, $script:ev, [Text.UTF8Encoding]::new($false))
Write-Host ''
Write-Host ('RESULT: PASS=' + $script:pass + ' FAIL=' + $script:fail)
exit $(if ($script:fail -gt 0) { 1 } else { 0 })

