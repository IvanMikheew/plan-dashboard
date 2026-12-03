/**
 * Мок-тест tools/calendar_write.ps1: поднимает локальный HTTP-мок (doPost)
 * и гоняет скрипт против него. Запуск: node tests/test_calendar_write.js
 * Проверяет: POST-запрос (URL+токен+JSON-тело), exit-коды, одну строку лога
 * без названия и без токена, валидацию до сети, BOM файла.
 */
'use strict';
const http = require('http');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const root = path.join(__dirname, '..');
const script = path.join(root, 'tools', 'calendar_write.ps1');
const TOKEN = 'unit-secret-1';
const NOENV = path.join(__dirname, '_tmp', 'no_such_file.env');

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; } else { fail++; console.log('FAIL: ' + name); }
}
function eq(actual, expected, name) {
  ok(actual === expected,
    name + ' [ожидали ' + JSON.stringify(expected) + ', получили ' + JSON.stringify(actual) + ']');
}

// ---------- мок doPost ----------
let mode = 'ok';      // ok | fail
let hits = 0;
let last = null;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    hits++;
    last = { method: req.method, url: req.url, ctype: req.headers['content-type'] || '', body };
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    if (mode === 'ok') res.end(JSON.stringify({ ok: true, id: 'mock-id-42' }));
    else res.end(JSON.stringify({ ok: false, error: 'неверный токен' }));
  });
});

// ---------- запуск скрипта (UTF-8 вывод, проброс exit-кода) ----------
function q(s) { return "'" + String(s).replace(/'/g, "''") + "'"; }
function runPs(args, env) {
  return new Promise((resolve) => {
    const parts = args.map((a) => (/^-\w+$/.test(a) ? a : q(a)));
    const cmd = '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; & '
      + q(script) + (parts.length ? ' ' + parts.join(' ') : '') + '; exit $LASTEXITCODE';
    const child = spawn('powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', cmd],
      { env: Object.assign({}, process.env, env), cwd: root });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => resolve({ code, out }));
  });
}
function lines(out) { return out.split(/\r?\n/).filter((s) => s.trim() !== ''); }

async function main() {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const url = 'http://127.0.0.1:' + port + '/exec';
  const envBase = { CALENDAR_API_URL: url, CALENDAR_API_TOKEN: TOKEN };
  const noenv = ['-EnvFile', NOENV];

  // 1. Успех: разовое событие
  {
    const before = hits;
    const r = await runPs(
      ['-Title', 'Прогулка с собакой', '-Date', '2026-12-04', '-Time', '18:00', '-DurationMin', '60'].concat(noenv),
      envBase);
    eq(r.code, 0, 'T1 exit=0');
    ok(/^OK: /m.test(r.out), 'T1 лог OK');
    ok(r.out.indexOf('mock-id-42') >= 0, 'T1 id в логе');
    eq(lines(r.out).length, 1, 'T1 лог = 1 строка');
    ok(r.out.indexOf('Прогулка') < 0, 'T1 название не в логе');
    ok(r.out.indexOf(TOKEN) < 0, 'T1 токен не в логе');
    eq(hits, before + 1, 'T1 ровно 1 запрос');
    ok(!!last, 'T1 запрос дошёл');
    if (last) {
      eq(last.method, 'POST', 'T1 метод POST');
      eq(last.url, '/exec?token=' + TOKEN, 'T1 токен в query');
      ok(last.ctype.indexOf('application/json') === 0, 'T1 Content-Type json: ' + last.ctype);
    }
    let b = null;
    try { b = JSON.parse(last && last.body); } catch (e) { /* noop */ }
    ok(!!b, 'T1 тело JSON');
    if (b) {
      eq(b.title, 'Прогулка с собакой', 'T1 title');
      eq(b.date, '2026-12-04', 'T1 date');
      eq(b.time, '18:00', 'T1 time');
      eq(b.durationMin, 60, 'T1 durationMin');
      eq(b.daily, false, 'T1 daily=false');
      ok(!('endDate' in b), 'T1 endDate не отправляется');
    }
  }

  // 2. Успех: ежедневная серия
  {
    const r = await runPs(
      ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '18:00', '-DurationMin', '60',
        '-Daily', '-EndDate', '2026-12-31'].concat(noenv),
      envBase);
    eq(r.code, 0, 'T2 exit=0');
    ok(/^OK: /m.test(r.out), 'T2 лог OK');
    let b = null;
    try { b = JSON.parse(last.body); } catch (e) { /* noop */ }
    ok(!!b, 'T2 тело JSON');
    if (b) {
      eq(b.daily, true, 'T2 daily=true');
      eq(b.endDate, '2026-12-31', 'T2 endDate');
    }
  }

  // 3. Сервер отвечает {ok:false}
  {
    mode = 'fail';
    const r = await runPs(
      ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '18:00'].concat(noenv), envBase);
    mode = 'ok';
    eq(r.code, 1, 'T3 exit=1');
    ok(/^FAIL: /m.test(r.out), 'T3 лог FAIL');
    ok(r.out.indexOf('неверный токен') >= 0, 'T3 ошибка из ответа');
  }

  // 4. Нет токена (окружение пусто, .env не существует)
  {
    const before = hits;
    const r = await runPs(
      ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '18:00'].concat(noenv),
      { CALENDAR_API_URL: url, CALENDAR_API_TOKEN: '' });
    eq(r.code, 2, 'T4 exit=2');
    ok(r.out.indexOf('CALENDAR_API_TOKEN') >= 0, 'T4 сообщение про токен');
    eq(hits, before, 'T4 без сетевых запросов');
  }

  // 5. Нет URL
  {
    const r = await runPs(
      ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '18:00'].concat(noenv),
      { CALENDAR_API_URL: '', CALENDAR_API_TOKEN: TOKEN });
    eq(r.code, 2, 'T5 exit=2');
    ok(r.out.indexOf('CALENDAR_API_URL') >= 0, 'T5 сообщение про URL');
  }

  // 6. Валидация до сети
  const noNet = [
    ['T6 битая дата', ['-Title', 'Тест', '-Date', '2026-13-40', '-Time', '18:00'], /date/],
    ['T7 битое время', ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '25:99'], /time/],
    ['T8 длительность', ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '18:00', '-DurationMin', '0'], /durationMin/],
    ['T9 endDate без Daily', ['-Title', 'Тест', '-Date', '2026-12-04', '-Time', '18:00', '-EndDate', '2026-12-31'], /Daily/]
  ];
  for (const [name, args, re] of noNet) {
    const before = hits;
    const r = await runPs(args.concat(noenv), envBase);
    eq(r.code, 2, name + ' exit=2');
    ok(re.test(r.out), name + ' сообщение: ' + r.out.trim());
    eq(hits, before, name + ' без сетевых запросов');
  }

  // 7. BOM
  {
    const b = fs.readFileSync(script);
    ok(b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF, 'calendar_write.ps1: UTF-8 BOM');
  }

  server.close();
  console.log('PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.log('ERROR: ' + (e && e.stack || e)); process.exit(1); });
