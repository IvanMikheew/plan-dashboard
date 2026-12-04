<#
.SYNOPSIS
  mgr_reply.ps1 — помощник менеджера: создаёт файл ответа from-manager/<id>.md
  для телеграм-бота (канал «бот → менеджер», ТЗ tz-bot-notes §5.4).

.DESCRIPTION
  Формат файла (header + текст):
      ---
      id: <YYYYMMDD-HHMMSS>-<seq>
      type: reply
      status: new | in_progress | done | rejected
      created: <ISO 8601 +07:00>
      reply_to: <id исходного сообщения>
      ---
      текст ответа

  seq считается по уже существующим файлам каталога (уникальность имени).
  Дальше файл уедет в репо backups обычным бэкапом (backup_pc.ps1) и будет
  доставлен ботом в чат владельца (см. docs/протокол-менеджера.md).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File tools\mgr_reply.ps1 `
    -ReplyTo 20261204-213001-001 -Text "план блога готов" -Status done
#>
param(
  [Parameter(Mandatory = $true)][string]$ReplyTo,
  [Parameter(Mandatory = $true)][string]$Text,
  [ValidateSet('new', 'in_progress', 'done', 'rejected')]
  [string]$Status = 'done',
  [string]$Type = 'reply',
  [string]$Dir = 'C:\Users\user\Desktop\opencode\бот-менеджер\from-manager'
)
$ErrorActionPreference = 'Stop'

if (-not (Test-Path -LiteralPath $Dir)) {
  New-Item -ItemType Directory -Path $Dir -Force | Out-Null
}

# время владельца (Asia/Krasnoyarsk, UTC+7, без DST) — не TZ сервера/ПК:
# фиксированный сходится везде, без зависимостей от ID таймзон Windows
$now = [DateTime]::UtcNow.AddHours(7)
$stamp = $now.ToString('yyyyMMdd-HHmmss')

# seq = число существующих файлов + 1 (достаточно для уникальности)
$seq = @(Get-ChildItem -LiteralPath $Dir -File -Filter '*.md').Count + 1
$id = '{0}-{1:000}' -f $stamp, $seq

$created = $now.ToString('yyyy-MM-ddTHH:mm:ss+07:00')

$lines = @(
  '---'
  "id: $id"
  "type: $Type"
  "status: $Status"
  "created: $created"
  "reply_to: $ReplyTo"
  '---'
  $Text
)
$file = Join-Path $Dir ($id + '.md')
# UTF-8 без BOM (бот читает strict UTF-8)
[IO.File]::WriteAllText($file, ($lines -join "`n") + "`n",
  (New-Object System.Text.UTF8Encoding($false)))

Write-Host "OK: $file"
exit 0
