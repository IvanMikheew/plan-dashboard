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

  // 7. Update / Delete (идея №49)
  {
    // 7.1 Update: успех, тело с action и всеми переданными полями
    const before = hits;
    const r = await runPs(
      ['-Action', 'Update', '-Id', 'mock-id-42', '-Title', 'Новое имя',
        '-Date', '2026-12-06', '-Time', '15:30', '-DurationMin', '45'].concat(noenv),
      envBase);
    eq(r.code, 0, 'T10 update exit=0');
    ok(/^OK: событие обновлено id=mock-id-42/m.test(r.out), 'T10 лог OK update: ' + r.out.trim());
    eq(lines(r.out).length, 1, 'T10 лог = 1 строка');
    ok(r.out.indexOf('Новое имя') < 0, 'T10 название не в логе');
    ok(r.out.indexOf(TOKEN) < 0, 'T10 токен не в логе');
    eq(hits, before + 1, 'T10 ровно 1 запрос');
    let b = null;
    try { b = JSON.parse(last.body); } catch (e) { /* noop */ }
    ok(!!b, 'T10 тело JSON');
    if (b) {
      eq(b.action, 'update', 'T10 action=update');
      eq(b.id, 'mock-id-42', 'T10 id');
      eq(b.title, 'Новое имя', 'T10 title');
      eq(b.date, '2026-12-06', 'T10 date');
      eq(b.time, '15:30', 'T10 time');
      eq(b.durationMin, 45, 'T10 durationMin');
      ok(!('daily' in b), 'T10 daily не отправляется');
      ok(!('endDate' in b), 'T10 endDate не отправляется');
    }
  }
  {
    // 7.2 Update частичный: только -Title → в теле только action/id/title
    const r = await runPs(
      ['-Action', 'Update', '-Id', 'mock-id-42', '-Title', 'Только имя'].concat(noenv), envBase);
    eq(r.code, 0, 'T11 update только title: exit=0');
    let b = null;
    try { b = JSON.parse(last.body); } catch (e) { /* noop */ }
    if (b) {
      eq(Object.keys(b).sort().join(','), 'action,id,title', 'T11 тело = action,id,title');
    } else { ok(false, 'T11 тело JSON'); }
  }
  {
    // 7.3 Update частичный: только -Time → в теле только action/id/time
    const r = await runPs(
      ['-Action', 'Update', '-Id', 'mock-id-42', '-Time', '16:00'].concat(noenv), envBase);
    eq(r.code, 0, 'T12 update только time: exit=0');
    let b = null;
    try { b = JSON.parse(last.body); } catch (e) { /* noop */ }
    if (b) {
      eq(Object.keys(b).sort().join(','), 'action,id,time', 'T12 тело = action,id,time');
      ok(r.out.indexOf('16:00') >= 0, 'T12 log показывает поля (time)');
    } else { ok(false, 'T12 тело JSON'); }
  }
  {
    // 7.4 Delete: успех, тело ровно {action,id}
    const before = hits;
    const r = await runPs(['-Action', 'Delete', '-Id', 'mock-id-42'].concat(noenv), envBase);
    eq(r.code, 0, 'T13 delete exit=0');
    ok(/^OK: событие удалено id=mock-id-42/m.test(r.out), 'T13 лог OK delete: ' + r.out.trim());
    eq(lines(r.out).length, 1, 'T13 лог = 1 строка');
    ok(r.out.indexOf(TOKEN) < 0, 'T13 токен не в логе');
    eq(hits, before + 1, 'T13 ровно 1 запрос');
    let b = null;
    try { b = JSON.parse(last.body); } catch (e) { /* noop */ }
    if (b) {
      eq(Object.keys(b).sort().join(','), 'action,id', 'T13 тело = action,id');
    } else { ok(false, 'T13 тело JSON'); }
  }
  {
    // 7.5 Сервер отвечает ok:false на update → exit 1, текст ошибки
    mode = 'fail';
    const r = await runPs(
      ['-Action', 'Update', '-Id', 'mock-id-42', '-Title', 'x'].concat(noenv), envBase);
    mode = 'ok';
    eq(r.code, 1, 'T14 update ok:false: exit=1');
    ok(/^FAIL: /m.test(r.out), 'T14 лог FAIL');
    ok(r.out.indexOf('неверный токен') >= 0, 'T14 ошибка из ответа');
  }
  // 7.6–7.12: валидация до сети (exit=2, без HTTP-запросов)
  const noNetUpd = [
    ['T15 update без -Id', ['-Action', 'Update', '-Title', 'x'], /-Id/],
    ['T16 update без полей', ['-Action', 'Update', '-Id', 'mock-id-42'], /поле/],
    ['T17 update битая дата', ['-Action', 'Update', '-Id', 'mock-id-42', '-Date', '2026-02-30'], /date/],
    ['T18 update битое время', ['-Action', 'Update', '-Id', 'mock-id-42', '-Time', '25:00'], /time/],
    ['T19 delete без -Id', ['-Action', 'Delete'], /-Id/],
    ['T20 неизвестный -Action', ['-Action', 'Upsert', '-Id', 'x'], /допустимы/],
    ['T21 Update с -Daily', ['-Action', 'Update', '-Id', 'x', '-Title', 'y', '-Daily'], /создани/]
  ];
  for (const [name, args, re] of noNetUpd) {
    const before = hits;
    const r = await runPs(args.concat(noenv), envBase);
    eq(r.code, 2, name + ' exit=2');
    ok(re.test(r.out), name + ' сообщение: ' + r.out.trim());
    eq(hits, before, name + ' без сетевых запросов');
  }

  // 8. BOM
  {
    const b = fs.readFileSync(script);
    ok(b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF, 'calendar_write.ps1: UTF-8 BOM');
  }

  server.close();
  console.log('PASS=' + pass + ' FAIL=' + fail);
  process.exit(fail ? 1 : 0);
}

main().catch((e) => { console.log('ERROR: ' + (e && e.stack || e)); process.exit(1); });
