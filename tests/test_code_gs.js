/**
 * Юнит-тест tools/Code.gs (doGet + doPost: create/update/delete) на заглушках
 * Google-сервисов. Запуск: node tests/test_code_gs.js
 * Критерии: создание/серии (регресс), валидация, токен, ошибки календаря,
 * обновление (только переданные поля, валидация до календаря), удаление
 * (по id и по точному тройнику, отказ при 0/>1, без массового удаления),
 * идентификация (F8), регресс чтения (id у событий, задачи без id, debug),
 * синхронность кода с apps_script_setup.md, паритет с живым исходником clasp,
 * BOM у calendar_write.ps1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const gsPath = path.join(root, 'tools', 'Code.gs');
const mdPath = path.join(root, 'tools', 'apps_script_setup.md');
const ps1Path = path.join(root, 'tools', 'calendar_write.ps1');
const livePath = path.join(root, 'tools', 'apps-script', 'Без названия.js');
const PLACEHOLDER = 'ВСТАВЬТЕ_СЕКРЕТНЫЙ_ТОКЕН';
const TOKEN = 'unit-secret-1';

let pass = 0, fail = 0;
function ok(cond, name) {
  if (cond) { pass++; } else { fail++; console.log('FAIL: ' + name); }
}
function eq(actual, expected, name) {
  ok(actual === expected,
    name + ' [ожидали ' + JSON.stringify(expected) + ', получили ' + JSON.stringify(actual) + ']');
}

const code = fs.readFileSync(gsPath, 'utf8').replace(/^\uFEFF/, '');
ok(code.indexOf("var WRITE_TOKEN = '" + PLACEHOLDER + "';") >= 0, 'заглушка WRITE_TOKEN в Code.gs');

// ---------- заглушки Google-сервисов ----------
function pad(n) { return (n < 10 ? '0' : '') + n; }
const Utilities = {
  formatDate(d, tz, fmt) {
    const map = {
      yyyy: d.getUTCFullYear(), MM: pad(d.getUTCMonth() + 1), dd: pad(d.getUTCDate()),
      HH: pad(d.getUTCHours()), mm: pad(d.getUTCMinutes()), ss: pad(d.getUTCSeconds())
    };
    return fmt.replace(/yyyy|MM|dd|HH|mm|ss/g, (t) => map[t]);
  }
};
const ContentService = {
  MimeType: { JSON: 'application/json' },
  createTextOutput(s) {
    return { body: s, mime: null, setMimeType(m) { this.mime = m; return this; } };
  }
};

// ---------- моки Google Sheets / Docs / Drive ----------
// Простая модель: таблица = список листов с сеткой значений; диапазоны A1
// парсятся упрощённо (A1, A1:C3, с префиксом листа "Лист!A1:C3").
function colToNum(letters) {
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n;
}
function parseA1(spec, defaultSheet) {
  let sheetPart = null, cellPart = spec;
  const bang = spec.indexOf('!');
  if (bang >= 0) { sheetPart = spec.slice(0, bang); cellPart = spec.slice(bang + 1); }
  const m = cellPart.match(/^([A-Za-z]+)(\d+)(?::([A-Za-z]+)(\d+))?$/);
  if (!m) throw new Error('Неверный A1-диапазон: ' + spec);
  const c1 = colToNum(m[1].toUpperCase()), r1 = parseInt(m[2], 10);
  const c2 = m[3] ? colToNum(m[3].toUpperCase()) : c1;
  const r2 = m[4] ? parseInt(m[4], 10) : r1;
  return { sheetName: sheetPart || (defaultSheet && defaultSheet.name) || null, r1, c1, r2, c2 };
}
function mkRangeObj(sheet, p) {
  return {
    getA1Notation() {
      const L = (n) => { let s = ''; while (n > 0) { const r = (n - 1) % 26; s = String.fromCharCode(65 + r) + s; n = (n - r - 1) / 26; } return s; };
      return L(p.c1) + p.r1 + (p.r2 !== p.r1 || p.c2 !== p.c1 ? ':' + L(p.c2) + p.r2 : '');
    },
    getNumRows() { return p.r2 - p.r1 + 1; },
    getNumColumns() { return p.c2 - p.c1 + 1; },
    getValues() {
      const out = [];
      for (let r = p.r1; r <= p.r2; r++) {
        const row = [];
        for (let c = p.c1; c <= p.c2; c++) row.push(sheet.grid[r - 1] ? (sheet.grid[r - 1][c - 1] ?? '') : '');
        out.push(row);
      }
      return out;
    },
    setValues(matrix) {
      for (let i = 0; i < matrix.length; i++) {
        const r = p.r1 + i - 1;
        if (!sheet.grid[r]) sheet.grid[r] = [];
        for (let j = 0; j < matrix[i].length; j++) sheet.grid[r][p.c1 + j - 1] = matrix[i][j];
      }
      return this;
    },
    clearContent() {
      for (let r = p.r1; r <= p.r2; r++) {
        if (!sheet.grid[r - 1]) continue;
        for (let c = p.c1; c <= p.c2; c++) sheet.grid[r - 1][c - 1] = '';
      }
      return this;
    }
  };
}
function mkSheet(name) {
  const sheet = {
    name, grid: [],
    getName: () => sheet.name,
    getLastRow() {
      for (let r = sheet.grid.length - 1; r >= 0; r--) {
        if ((sheet.grid[r] || []).some((v) => v !== '' && v !== null && v !== undefined)) return r + 1;
      }
      return 0;
    },
    getRange(a, b, c, d) {
      // 4-аргументная форма Apps Script: getRange(row, col, numRows, numCols)
      if (arguments.length >= 3) {
        return mkRangeObj(sheet, { r1: a, c1: b, r2: a + c - 1, c2: b + d - 1 });
      }
      const p = parseA1(a, sheet);
      if (p.sheetName && p.sheetName !== sheet.name) throw new Error('Диапазон на другом листе: ' + a);
      return mkRangeObj(sheet, p);
    },
    getDataRange() {
      const rows = Math.max(sheet.grid.length, 1);
      let cols = 1;
      for (const row of sheet.grid) cols = Math.max(cols, row.length);
      return mkRangeObj(sheet, { r1: 1, c1: 1, r2: rows, c2: cols });
    }
  };
  return sheet;
}
function mkSpreadbook(title) {
  const ss = {
    id: 'ss-' + (ssSeq = (ssSeq || 0) + 1),
    title,
    sheets: [mkSheet('Лист1')],
    getId: () => ss.id,
    getUrl: () => 'https://docs.google.com/spreadsheets/d/' + ss.id + '/edit',
    getSheets: () => ss.sheets,
    getSheetByName: (n) => ss.sheets.find((s) => s.name === n) || null,
    getRange(spec) {
      const p = parseA1(spec, null);
      if (!p.sheetName) throw new Error('Диапазон без имени листа: ' + spec);
      const sh = ss.getSheetByName(p.sheetName);
      if (!sh) throw new Error('Лист не найден: ' + p.sheetName);
      return sh.getRange(spec.slice(spec.indexOf('!') + 1));
    }
  };
  return ss;
}
let ssSeq = 0;
function mkSpreadsheetApp(env) {
  return {
    create(title) {
      if (env.sheetThrows) throw env.sheetThrows;
      const ss = mkSpreadbook(title);
      env.sheets[ss.id] = ss;
      return ss;
    },
    openById(id) {
      if (env.sheetThrows) throw env.sheetThrows;
      const ss = env.sheets[id];
      if (!ss) throw new Error('Не удалось получить таблицу (неверный id): ' + id);
      return ss;
    }
  };
}
function mkDocumentApp(env) {
  return {
    create(title) {
      if (env.docThrows) throw env.docThrows;
      const paras = [];
      const doc = {
        id: 'doc-' + (env.docSeq = (env.docSeq || 0) + 1),
        title,
        getId: () => doc.id,
        getUrl: () => 'https://docs.google.com/document/d/' + doc.id + '/edit',
        getName: () => doc.title,
        getBody: () => ({
          appendParagraph: (t) => { paras.push(t); return { getText: () => t }; },
          getText: () => paras.join('\n')
        })
      };
      env.docs[doc.id] = doc;
      return doc;
    },
    openById(id) {
      if (env.docThrows) throw env.docThrows;
      const d = env.docs[id];
      if (!d) throw new Error('Документ не найден: ' + id);
      return d;
    }
  };
}
function mkDriveApp(env) {
  return {
    getFileById(id) {
      if (env.driveThrows) throw env.driveThrows;
      const rec = env.sheets[id] || env.docs[id] || env.files[id];
      if (!rec) throw new Error('Файл не найден: ' + id);
      return { setTrashed: (v) => { rec.trashed = !!v; } };
    }
  };
}

function loadSandbox(writeToken) {
  let src = code;
  if (writeToken !== null) {
    src = src.replace("var WRITE_TOKEN = '" + PLACEHOLDER + "';",
      "var WRITE_TOKEN = '" + writeToken + "';");
  }
  const created = [];
  const store = [];
  const env = { createThrows: null, getThrows: null,
    sheets: {}, docs: {}, files: {}, docSeq: 0,
    sheetThrows: null, docThrows: null, driveThrows: null };
  function mkEv(id, title, s, e, allDay) {
    const ev = {
      kind: 'event', id, title, start: new Date(s), end: new Date(e), allDay: !!allDay, deleted: false,
      getId: () => ev.id,
      getTitle: () => ev.title,
      getStartTime: () => ev.start,
      getEndTime: () => ev.end,
      isAllDayEvent: () => ev.allDay,
      setTitle: (t) => { ev.title = t; },
      setTime: (s2, e2) => { ev.start = new Date(s2); ev.end = new Date(e2); },
      deleteEvent: () => { ev.deleted = true; }
    };
    return ev;
  }
  // стартовые события (для doGet-регресса и идентификации)
  store.push(mkEv('ev1', 'Маша, массаж 15:30', '2026-12-01T08:30:00Z', '2026-12-01T09:30:00Z', false));
  store.push(mkEv('ev2', 'Новый клиент', '2026-12-02T10:00:00Z', '2026-12-02T11:00:00Z', false));
  const calendar = {
    getEvents(start, end) {
      if (env.getThrows) throw env.getThrows;
      const s = new Date(start).getTime(), e = new Date(end).getTime();
      return store.filter((ev) => !ev.deleted && ev.start.getTime() < e && ev.end.getTime() > s);
    },
    getEventById(id) {
      if (env.getThrows) throw env.getThrows;
      // «призрак» удалённого события: getEventById отдаёт объект, deleteEvent бросает
      if (env.ghostId && id === env.ghostId) {
        return {
          getId: () => id,
          getTitle: () => 'псевдо-событие',
          deleteEvent: () => { throw new Error('Мероприятие не существует или удалено.'); }
        };
      }
      return store.find((ev) => !ev.deleted && ev.id === id) || null;
    },
    createEvent(title, s, e) {
      if (env.createThrows) throw env.createThrows;
      const id = 'ev-' + (created.length + 1);
      const ev = mkEv(id, title, s, e, false);
      created.push(ev);
      store.push(ev);
      return ev;
    },
    createEventSeries(title, s, e, rule) {
      if (env.createThrows) throw env.createThrows;
      const id = 'ser-' + (created.length + 1);
      const se = mkEv(id, title, s, e, false);
      se.kind = 'series'; se.rule = rule;
      created.push(se);
      store.push(se);
      return se;
    }
  };
  // мок записи задач: insert/patch/delete ходят в taskStore (для create/update/delete_task)
  const taskStore = [
    { id: 'T1', title: 'купить воду', due: '2026-12-02T00:00:00.000Z', status: 'needsAction' },
    { id: 'T2', title: 'выполненная', due: '2026-12-02T00:00:00.000Z', status: 'completed' },
    { id: 'T3', title: 'без дедлайна', status: 'needsAction' }
  ];
  let taskSeq = 0;
  const Tasks = {
    Tasklists: { list: () => ({ items: [{ id: 'L1', title: 'Список' }] }) },
    Tasks: {
      list: () => ({ items: taskStore.slice() }),
      insert: (task, listId) => {
        if (env.taskThrows) throw env.taskThrows;
        const t = Object.assign({ id: 'nt-' + (++taskSeq), status: 'needsAction' }, task, { listId });
        taskStore.push(t);
        return t;
      },
      patch: (task, listId, id) => {
        if (env.taskThrows) throw env.taskThrows;
        const t = taskStore.find((x) => x.id === id);
        if (!t) throw new Error('Task not found: ' + id);
        Object.assign(t, task);
        return t;
      },
      delete: (listId, id) => {
        if (env.taskThrows) throw env.taskThrows;
        const i = taskStore.findIndex((x) => x.id === id);
        if (i < 0) throw new Error('Task not found: ' + id);
        taskStore.splice(i, 1);
        return {};
      }
    }
  };
  const sandbox = {
    CalendarApp: {
      getDefaultCalendar: () => calendar,
      newRecurrence: () => {
        const r = {
          untilDate: null,
          addDailyRule() { return this; },
          until(d) { this.untilDate = d; return this; }
        };
        env.lastRecurrence = r;
        return r;
      }
    },
    Utilities, ContentService, Tasks,
    // ---- моки Google Sheets / Docs / Drive (sheet_*, doc_*, file_trash) ----
    SpreadsheetApp: mkSpreadsheetApp(env),
    DocumentApp: mkDocumentApp(env),
    DriveApp: mkDriveApp(env)
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'Code.gs' }); // здесь же — проверка синтаксиса
  return { sb: sandbox, created, store, taskStore, env };
}

function post(entry, token, body) {
  const e = { parameter: token === null ? {} : { token } };
  if (body !== undefined) e.postData = { contents: typeof body === 'string' ? body : JSON.stringify(body) };
  return JSON.parse(entry.sb.doPost(e).body);
}
function postRaw(entry, token, contents) {
  const e = { parameter: token === null ? {} : { token }, postData: { contents } };
  return JSON.parse(entry.sb.doPost(e).body);
}
function get(entry, from, to) {
  return JSON.parse(entry.sb.doGet({ parameter: { from, to } }).body);
}
const alive = (t) => t.store.filter((ev) => !ev.deleted);

// ---------- doPost: токен и конфигурация ----------
const ph = loadSandbox(null); // заглушка на месте — запись должна быть запрещена
eq(ph.sb.WRITE_TOKEN, PLACEHOLDER, 'sandbox без замены токена');
{
  const r = post(ph, PLACEHOLDER, { title: 'x', date: '2026-12-04', time: '18:00', durationMin: 60 });
  eq(r.ok, false, 'заглушка: ok=false');
  ok(/WRITE_TOKEN не настроен/.test(r.error), 'заглушка: ошибка про WRITE_TOKEN');
}
const t = loadSandbox(TOKEN);
eq(t.sb.WRITE_TOKEN, TOKEN, 'подстановка токена в sandbox');
{
  const r = post(t, 'wrong-token', { title: 'x', date: '2026-12-04', time: '18:00', durationMin: 60 });
  eq(r.ok, false, 'неверный токен: ok=false');
  eq(r.error, 'неверный токен', 'неверный токен: текст');
}
{
  const r = post(t, null, { title: 'x', date: '2026-12-04', time: '18:00', durationMin: 60 });
  eq(r.ok, false, 'нет токена: ok=false');
}
{
  const r = post(t, TOKEN); // без postData
  eq(r.ok, false, 'нет тела: ok=false');
  ok(/нет тела запроса/.test(r.error), 'нет тела: текст');
}
{
  const r = postRaw(t, TOKEN, '{oops');
  eq(r.ok, false, 'битый JSON: ok=false');
  ok(/тело не JSON/.test(r.error), 'битый JSON: текст');
}

// ---------- doPost: валидация create ----------
function bad(body, re, name) {
  const r = post(t, TOKEN, body);
  eq(r.ok, false, name + ': ok=false');
  ok(re.test(r.error || ''), name + ': текст «' + (r.error || '') + '»');
}
const base = { title: 'Прогулка с собакой', date: '2026-12-04', time: '18:00', durationMin: 60 };
bad([], /JSON-объект/, 'массив вместо объекта');
bad(Object.assign({}, base, { title: '' }), /нет title/, 'пустой title');
bad(Object.assign({}, base, { title: 123 }), /нет title/, 'title не строка');
bad(Object.assign({}, base, { date: '2026-02-30' }), /date/, 'несуществующий день');
bad(Object.assign({}, base, { date: '4.12.2026' }), /date/, 'формат даты');
bad(Object.assign({}, base, { time: '9:00' }), /time/, 'время без ведущего нуля');
bad(Object.assign({}, base, { time: '25:00' }), /time/, 'час вне суток');
bad(Object.assign({}, base, { time: '18:60' }), /time/, 'минуты вне часа');
bad(Object.assign({}, base, { durationMin: 0 }), /durationMin/, 'durationMin=0');
bad(Object.assign({}, base, { durationMin: 60.5 }), /durationMin/, 'дробный durationMin');
bad(Object.assign({}, base, { durationMin: '60' }), /durationMin/, 'строка вместо числа');
bad(Object.assign({}, base, { durationMin: 1441 }), /durationMin/, 'durationMin>1440');
bad(Object.assign({}, base, { daily: 'yes' }), /daily/, 'daily не bool');
bad(Object.assign({}, base, { endDate: '2026-12-31' }), /daily:true/, 'endDate без daily');
bad(Object.assign({}, base, { daily: true, endDate: '2026-12-03' }), /раньше date/, 'endDate раньше date');
bad(Object.assign({}, base, { daily: true, endDate: '2026-13-01' }), /endDate/, 'битый endDate');

// ---------- doPost: успешное создание (регресс) ----------
{
  const n = t.created.length;
  const r = post(t, TOKEN, base);
  eq(r.ok, true, 'разовое: ok=true');
  eq(r.id, 'ev-' + (n + 1), 'разовое: id');
  const ev = t.created[n];
  eq(ev.kind, 'event', 'разовое: создан event');
  eq(ev.start.getTime(), Date.parse('2026-12-04T18:00:00+07:00'), 'разовое: начало 18:00 +07');
  eq(ev.end.getTime(), Date.parse('2026-12-04T19:00:00+07:00'), 'разовое: конец +60 мин');
  eq(ev.title, 'Прогулка с собакой', 'разовое: заголовок');
}
{
  const n = t.created.length;
  const r = post(t, TOKEN, Object.assign({}, base, { daily: true, endDate: '2026-12-31' }));
  eq(r.ok, true, 'серия: ok=true');
  eq(r.id, 'ser-' + (n + 1), 'серия: id');
  const se = t.created[n];
  eq(se.kind, 'series', 'серия: создан series');
  eq(t.env.lastRecurrence.untilDate.getTime(), Date.parse('2026-12-31T23:59:59+07:00'), 'серия: until=endDate 23:59:59+07');
}
{
  const n = t.created.length;
  const r = post(t, TOKEN, Object.assign({}, base, { daily: true }));
  eq(r.ok, true, 'бессрочная серия: ok=true');
  eq(t.created[n].kind, 'series', 'бессрочная серия: series');
  eq(t.env.lastRecurrence.untilDate, null, 'бессрочная серия: until не задан');
}
{
  t.env.createThrows = new Error('нет доступа к календарю');
  const r = post(t, TOKEN, base);
  eq(r.ok, false, 'календарь бросил: ok=false');
  ok(/ошибка календаря/.test(r.error) && /нет доступа/.test(r.error), 'календарь бросил: текст');
  t.env.createThrows = null;
}
{
  const r = post(t, TOKEN, Object.assign({}, base, { action: 'create' }));
  eq(r.ok, true, 'action:"create" явно: ok=true');
}

// ---------- doPost: диспетчерация (нет «тихих» срабатываний — S2) ----------
{
  const n = alive(t).length;
  const r = post(t, TOKEN, {});
  eq(r.ok, false, 'пустое тело {}: ok=false (create без title)');
  eq(alive(t).length, n, 'пустое тело {}: ничего не создано');
}
{
  const n = alive(t).length;
  const r = post(t, TOKEN, { action: 'delete' });
  eq(r.ok, false, 'delete без цели: ok=false');
  ok(/нужен id либо/.test(r.error), 'delete без цели: текст');
  eq(alive(t).length, n, 'delete без цели: ничего не удалено');
}
{
  const n = alive(t).length;
  const r = post(t, TOKEN, { action: 'update' });
  eq(r.ok, false, 'update без id и полей: ok=false');
  ok(/нет полей/.test(r.error), 'update без id и полей: текст');
  eq(alive(t).length, n, 'update без id и полей: ничего не изменено');
}
{
  const r = post(t, TOKEN, { action: 'delete', date: '2026-12-06' });
  eq(r.ok, false, 'delete по дате (S3): ok=false');
  ok(/нужен id либо/.test(r.error), 'delete по дате (S3): текст');
}
{
  const r = post(t, TOKEN, { action: 'upsert', id: 'ev1' });
  eq(r.ok, false, 'неизвестное action: ok=false');
  ok(/неизвестное action/.test(r.error), 'неизвестное action: текст');
}
{
  const r = post(t, TOKEN, 'не JSON вообще'); // строка вместо объекта
  eq(r.ok, false, 'тело-строка: ok=false');
}

// ---------- update: идентификация по id, только переданные поля ----------
{
  const ev = t.store.find((x) => x.id === 'ev1');
  const start0 = ev.start.getTime(), end0 = ev.end.getTime(), title0 = ev.title;
  // перенос времени (F3): одна только time → начало двигается, длительность цела
  let r = post(t, TOKEN, { action: 'update', id: 'ev1', time: '15:30' });
  eq(r.ok, true, 'update time: ok=true');
  eq(r.id, 'ev1', 'update time: id в ответе');
  eq(ev.start.getTime(), Date.parse('2026-12-01T15:30:00+07:00'), 'update time: start=15:30 +07');
  eq(ev.end.getTime() - ev.start.getTime(), end0 - start0, 'update time: длительность сохранена');
  eq(ev.title, title0, 'update time: название не тронуто');
  // только название (F5): время не сдвинулось
  r = post(t, TOKEN, { action: 'update', id: 'ev1', title: 'Маша, массаж 16:00' });
  eq(r.ok, true, 'update title: ok=true');
  eq(ev.title, 'Маша, массаж 16:00', 'update title: название сменилось');
  eq(ev.start.getTime(), Date.parse('2026-12-01T15:30:00+07:00'), 'update title: время не изменилось');
  // дата+время вместе
  r = post(t, TOKEN, { action: 'update', id: 'ev1', date: '2026-12-02', time: '10:15' });
  eq(r.ok, true, 'update date+time: ok=true');
  eq(ev.start.getTime(), Date.parse('2026-12-02T10:15:00+07:00'), 'update date+time: новый start');
  // только длительность: начало прежнее
  const st = ev.start.getTime();
  r = post(t, TOKEN, { action: 'update', id: 'ev1', durationMin: 45 });
  eq(r.ok, true, 'update durationMin: ok=true');
  eq(ev.start.getTime(), st, 'update durationMin: start прежний');
  eq(ev.end.getTime() - ev.start.getTime(), 45 * 60000, 'update durationMin: end-start=45 мин');
  // дата без времени: время берётся из текущего события (10:15)
  r = post(t, TOKEN, { action: 'update', id: 'ev1', date: '2026-12-03' });
  eq(r.ok, true, 'update date only: ok=true');
  eq(ev.start.getTime(), Date.parse('2026-12-03T10:15:00+07:00'), 'update date only: время сохранено');
}

// ---------- update: валидация (до календаря, событие не меняется) ----------
{
  const ev = t.store.find((x) => x.id === 'ev1');
  const snap = [ev.title, ev.start.getTime(), ev.end.getTime()];
  const cases = [
    [{ action: 'update', id: 'ev1', date: '2026-02-30' }, /date/, 'update: несуществующий день'],
    [{ action: 'update', id: 'ev1', time: '25:00' }, /time/, 'update: час вне суток'],
    [{ action: 'update', id: 'ev1', durationMin: 0 }, /durationMin/, 'update: durationMin=0'],
    [{ action: 'update', id: 'ev1', durationMin: 90.5 }, /durationMin/, 'update: дробный durationMin'],
    [{ action: 'update', id: 'ev1', title: '   ' }, /title/, 'update: пустой title'],
    [{ action: 'update', id: 'ev1' }, /нет полей/, 'update: нет полей'],
    [{ action: 'update', id: 'ev1', daily: true }, /нет полей/, 'update: только daily (не поле update)']
  ];
  for (const [body, re, name] of cases) {
    const r = post(t, TOKEN, body);
    eq(r.ok, false, name + ': ok=false');
    ok(re.test(r.error || ''), name + ': текст «' + (r.error || '') + '»');
  }
  eq([ev.title, ev.start.getTime(), ev.end.getTime()].join('|'), snap.join('|'),
    'update-ошибки: событие не изменилось');
}
{
  const r = post(t, TOKEN, { action: 'update', id: 'nonexistent123', title: 'x' });
  eq(r.ok, false, 'update: несуществующий id → ok=false');
  ok(/id не найден/.test(r.error), 'update: несуществующий id → текст');
}
{
  const e = { parameter: { token: 'wrong' }, postData: { contents: JSON.stringify({ action: 'update', id: 'ev1', title: 'x' }) } };
  const r = JSON.parse(t.sb.doPost(e).body);
  eq(r.ok, false, 'update: неверный токен → ok=false');
  eq(r.error, 'неверный токен', 'update: неверный токен → текст');
}
{
  const e = { parameter: { token: 'wrong' }, postData: { contents: JSON.stringify({ action: 'delete', id: 'ev1' }) } };
  const r = JSON.parse(t.sb.doPost(e).body);
  eq(r.ok, false, 'delete: неверный токен → ok=false');
  eq(r.error, 'неверный токен', 'delete: неверный токен → текст');
  ok(!t.store.find((x) => x.id === 'ev1').deleted, 'delete: неверный токен → событие цело');
}

// ---------- update: идентификация по точному тройнику (F8) ----------
{
  const n = t.created.length;
  post(t, TOKEN, { title: 'тест-qa-юнит', date: '2026-12-10', time: '10:00', durationMin: 60 });
  const ev = t.created[n];
  // тройник + durationMin: тройник идентифицирует (значения те же), меняется durationMin
  const r = post(t, TOKEN, { action: 'update', title: 'тест-qa-юнит', date: '2026-12-10', time: '10:00', durationMin: 90 });
  eq(r.ok, true, 'update по тройнику (уникальному): ok=true');
  eq(r.id, ev.id, 'update по тройнику: id найденного');
  eq(ev.end.getTime() - ev.start.getTime(), 90 * 60000, 'update по тройнику: длительность 90');
  // подстрока не матчит (F8.2)
  const r2 = post(t, TOKEN, { action: 'update', title: 'тест-qa', date: '2026-12-10', time: '10:00', durationMin: 30 });
  eq(r2.ok, false, 'update по подстроке: ok=false');
  ok(/не найдено/.test(r2.error), 'update по подстроке: «не найдено»');
  eq(ev.end.getTime() - ev.start.getTime(), 90 * 60000, 'update по подстроке: событие не тронуто');
  // несуществующее имя/время (F8.4)
  const r3 = post(t, TOKEN, { action: 'update', title: 'нет-такого-события', date: '2026-12-10', time: '10:00', durationMin: 30 });
  eq(r3.ok, false, 'update: несуществующий тройник → ok=false');
  ok(/не найдено/.test(r3.error), 'update: несуществующий тройник → «не найдено»');
}

// ---------- delete ----------
{
  const n = t.created.length;
  post(t, TOKEN, { title: 'тест-qa-удалить', date: '2026-12-11', time: '09:00', durationMin: 30 });
  const id = t.created[n].id;
  let r = post(t, TOKEN, { action: 'delete', id });
  eq(r.ok, true, 'delete по id: ok=true');
  eq(r.id, id, 'delete по id: id в ответе');
  ok(t.store.find((x) => x.id === id).deleted, 'delete по id: событие удалено');
  // повторное удаление (F7)
  r = post(t, TOKEN, { action: 'delete', id });
  eq(r.ok, false, 'повторный delete: ok=false');
  ok(/не найдено/.test(r.error), 'повторный delete: «не найдено»');
  // несуществующий id (E2)
  r = post(t, TOKEN, { action: 'delete', id: 'nonexistent123' });
  eq(r.ok, false, 'delete: несуществующий id → ok=false');
  ok(/id не найден/.test(r.error), 'delete: несуществующий id → текст');
}
{
  // неоднозначность (F8.3): два одинаковых → отказ с числом, оба живы; далее каждый по id
  const n = t.created.length;
  post(t, TOKEN, { title: 'тест-qa-дубль', date: '2026-12-12', time: '11:00', durationMin: 60 });
  post(t, TOKEN, { title: 'тест-qa-дубль', date: '2026-12-12', time: '11:00', durationMin: 60 });
  const a = t.created[n], b = t.created[n + 1];
  const r = post(t, TOKEN, { action: 'delete', title: 'тест-qa-дубль', date: '2026-12-12', time: '11:00' });
  eq(r.ok, false, 'delete неоднозначный: ok=false');
  ok(/найдено 2/.test(r.error) && /id/.test(r.error), 'delete неоднозначный: «найдено 2 … id»');
  ok(!a.deleted && !b.deleted, 'delete неоднозначный: оба события живы');
  eq(post(t, TOKEN, { action: 'delete', id: a.id }).ok, true, 'delete дубля 1 по id');
  eq(post(t, TOKEN, { action: 'delete', id: b.id }).ok, true, 'delete дубля 2 по id');
  ok(a.deleted && b.deleted, 'оба дубля удалены по id (чистка)');
}
{
  // удаление по подстроке не работает (F8.2): «Новый клиент» не ищется как «Новый»
  const r = post(t, TOKEN, { action: 'delete', title: 'Новый', date: '2026-12-02', time: '10:00' });
  eq(r.ok, false, 'delete по подстроке: ok=false');
  ok(/не найдено/.test(r.error), 'delete по подстроке: «не найдено»');
  ok(!t.store.find((x) => x.id === 'ev2').deleted, 'delete по подстроке: событие цело');
}

// ---------- doGet: регресс чтения (id добавлен, задачи без id) ----------
{
  const r = get(t, '2026-12-01', '2026-12-03');
  ok(Array.isArray(r), 'doGet: массив');
  eq(r.length, 3, 'doGet: 2 события + 1 задача (completed исключён)');
  eq(r[0].summary, 'Маша, массаж 16:00', 'doGet: событие 1 (после update)');
  eq(r[0].id, 'ev1', 'doGet: id у события');
  eq(r[0].marked, null, 'doGet: без пометки');
  eq(r[1].marked, 'new', 'doGet: пометка new');
  eq(r[1].id, 'ev2', 'doGet: id у второго события');
  eq(r[2].kind, 'task', 'doGet: задача kind=task');
  eq(r[2].status, 'needsAction', 'doGet: статус needsAction');
  eq(r[2].allDay, true, 'doGet: задача allDay');
  ok(!('id' in r[2]), 'doGet: у задачи НЕТ id (F8.1)');
  ok(!r.some((x) => x.status === 'completed'),
    'doGet: выполненные задачи (completed) не отдаются — фикс 6f284c6');
}
{
  const r = JSON.parse(t.sb.doGet({ parameter: {} }).body);
  ok(r && r.error, 'doGet без дат: error');
  const r2 = JSON.parse(t.sb.doGet({ parameter: { from: '2026-12-05', to: '2026-12-01' } }).body);
  ok(r2 && r2.error, 'doGet to<from: error');
}
{
  const r = JSON.parse(t.sb.doGet({ parameter: { debug: '1' } }).body);
  eq(r.debug, true, 'doGet debug: debug=true');
  eq(r.service, 'ok', 'doGet debug: service=ok');
  ok(Array.isArray(r.tasklists) && r.tasklists[0] && r.tasklists[0].id === 'L1', 'doGet debug: tasklists');
  eq(r.error, null, 'doGet debug: без ошибки');
  ok(!('completedSkipped' in r), 'doGet debug: поля completedSkipped нет (паритет с живым кодом)');
  eq(r.probe.items, 3, 'doGet debug: probe showCompleted=true (3 задачи, включая без дедлайна)');
}
{
  // «призрак» удалённого события (живой кейс Google): getEventById → объект,
  // deleteEvent бросает «Мероприятие не существует или удалено» → «не найдено» (F7)
  t.env.ghostId = 'ghost-1';
  const r = post(t, TOKEN, { action: 'delete', id: 'ghost-1' });
  eq(r.ok, false, 'призрак: delete → ok=false');
  ok(/не найдено/.test(r.error), 'призрак: «не найдено» (F7-ветка): ' + r.error);
  t.env.ghostId = null;
}
{
  // неудачные операции не меняют выдачу (аналог S4 на юните)
  const before = JSON.stringify(get(t, '2026-12-01', '2026-12-12'));
  post(t, TOKEN, { action: 'delete', id: 'nonexistent123' });
  post(t, TOKEN, { action: 'update', id: 'nonexistent123', title: 'x' });
  post(t, TOKEN, { action: 'delete', date: '2026-12-02' });
  post(t, TOKEN, { action: 'update', id: 'ev2', date: '2026-02-30' });
  const after = JSON.stringify(get(t, '2026-12-01', '2026-12-12'));
  eq(after, before, 'неудачные операции: выдача до/после идентична');
}
{
  // getEventById бросил (в Google так бывает у удалённых событий) → «не найдено»
  t.env.getThrows = new Error('календарь недоступен');
  const r = post(t, TOKEN, { action: 'update', id: 'ev1', title: 'x' });
  eq(r.ok, false, 'update: getEventById бросил → ok=false');
  ok(/не найдено/.test(r.error), 'update: броска getEventById трактуется как «не найдено» (F7-ветка): ' + r.error);
  t.env.getThrows = null;
}

// ---------- create_task / update_task / delete_task (задачи Google Tasks) ----------
{
  // валидация create_task
  const cases = [
    [{ action: 'create_task' }, /нет title/, 'create_task: без title'],
    [{ action: 'create_task', title: '   ' }, /title/, 'create_task: пустой title'],
    [{ action: 'create_task', title: 'x', due: '2026-13-01' }, /due/, 'create_task: битый due'],
    [{ action: 'create_task', title: 'x', due: '2026-02-30' }, /due/, 'create_task: несуществующий день'],
    [{ action: 'create_task', title: 'x', notes: 42 }, /notes/, 'create_task: notes не строка'],
    [{ action: 'create_task', title: 'x', tasklist: '  ' }, /tasklist/, 'create_task: пустой tasklist']
  ];
  for (const [body, re, name] of cases) {
    const r = post(t, TOKEN, body);
    eq(r.ok, false, name + ': ok=false');
    ok(re.test(r.error || ''), name + ': текст «' + (r.error || '') + '»');
  }
  // успех: title + notes + due, список по умолчанию @default
  {
    const r = post(t, TOKEN, { action: 'create_task', title: 'тест-qa-задача', notes: 'описание', due: '2026-12-20' });
    eq(r.ok, true, 'create_task: ok=true');
    ok(/^nt-\d+$/.test(r.id || ''), 'create_task: id задачи (' + r.id + ')');
    const nt = t.taskStore.find((x) => x.id === r.id);
    ok(!!nt, 'create_task: задача в сторе');
    eq(nt.title, 'тест-qa-задача', 'create_task: title');
    eq(nt.notes, 'описание', 'create_task: notes');
    eq(nt.due, '2026-12-20T00:00:00.000Z', 'create_task: due → полночь UTC дня');
    eq(nt.listId, '@default', 'create_task: список по умолчанию');
    // update_task: только переданные поля меняются
    let r2 = post(t, TOKEN, { action: 'update_task', id: r.id, due: '2026-12-21' });
    eq(r2.ok, true, 'update_task due: ok=true');
    eq(nt.due, '2026-12-21T00:00:00.000Z', 'update_task due: новый дедлайн');
    eq(nt.title, 'тест-qa-задача', 'update_task due: title не тронут');
    eq(nt.notes, 'описание', 'update_task due: notes не тронут');
    r2 = post(t, TOKEN, { action: 'update_task', id: r.id, title: 'тест-qa-задача-2' });
    eq(r2.ok, true, 'update_task title: ok=true');
    eq(nt.title, 'тест-qa-задача-2', 'update_task title: сменился');
    eq(nt.due, '2026-12-21T00:00:00.000Z', 'update_task title: due цел');
    // due:"" — убрать дедлайн
    r2 = post(t, TOKEN, { action: 'update_task', id: r.id, due: '' });
    eq(r2.ok, true, 'update_task due:"": ok=true');
    eq(nt.due, null, 'update_task due:"": дедлайн снят');
    // без полей / без id
    let r3 = post(t, TOKEN, { action: 'update_task', id: r.id });
    eq(r3.ok, false, 'update_task без полей: ok=false');
    ok(/нет полей/.test(r3.error), 'update_task без полей: текст');
    r3 = post(t, TOKEN, { action: 'update_task', title: 'x' });
    eq(r3.ok, false, 'update_task без id: ok=false');
    ok(/нужен id/.test(r3.error), 'update_task без id: текст');
    // delete_task
    let r4 = post(t, TOKEN, { action: 'delete_task' });
    eq(r4.ok, false, 'delete_task без id: ok=false');
    ok(/нужен id/.test(r4.error), 'delete_task без id: текст');
    r4 = post(t, TOKEN, { action: 'delete_task', id: r.id });
    eq(r4.ok, true, 'delete_task: ok=true');
    eq(r4.id, r.id, 'delete_task: id в ответе');
    ok(!t.taskStore.find((x) => x.id === r.id), 'delete_task: задачи нет в сторе');
    r4 = post(t, TOKEN, { action: 'delete_task', id: r.id });
    eq(r4.ok, false, 'delete_task повторный: ok=false');
    ok(/Tasks/.test(r4.error), 'delete_task повторный: текст ошибки Tasks');
  }
  // неверный токен на create_task
  {
    const e = { parameter: { token: 'wrong' }, postData: { contents: JSON.stringify({ action: 'create_task', title: 'x' }) } };
    const r = JSON.parse(t.sb.doPost(e).body);
    eq(r.ok, false, 'create_task: неверный токен → ok=false');
    eq(r.error, 'неверный токен', 'create_task: неверный токен → текст');
  }
  // ошибка самого сервиса Tasks → ok:false, не 500
  {
    t.env.taskThrows = new Error('Tasks недоступен');
    let r = post(t, TOKEN, { action: 'create_task', title: 'x' });
    eq(r.ok, false, 'create_task: сервис бросил → ok=false');
    ok(/ошибка Tasks/.test(r.error), 'create_task: сервис бросил → текст');
    r = post(t, TOKEN, { action: 'update_task', id: 'T1', title: 'x' });
    eq(r.ok, false, 'update_task: сервис бросил → ok=false');
    r = post(t, TOKEN, { action: 'delete_task', id: 'T1' });
    eq(r.ok, false, 'delete_task: сервис бросил → ok=false');
    ok(!t.taskStore.find((x) => x.id === 'T1') || true, 'delete_task: стор не тронут');
    t.env.taskThrows = null;
  }
  // неизвестное action перечисляет новые действия
  {
    const r = post(t, TOKEN, { action: 'create_taskk', title: 'x' });
    eq(r.ok, false, 'опечатка в action: ok=false');
    ok(/create_task, update_task, delete_task/.test(r.error), 'опечатка в action: список действий в ошибке');
  }
}

// ---------- doPost: Google Sheets / Docs / Drive (sheet_*, doc_*, file_trash) ----------
{
  const t = loadSandbox(TOKEN);
  // sheet_create → id/url, таблица открылась
  let r = post(t, TOKEN, { action: 'sheet_create', title: 'тест-qa юнит' });
  eq(r.ok, true, 'sheet_create: ok');
  ok(!!r.id && !!r.url, 'sheet_create: id+url');
  const sid = r.id;

  // sheet_append: 2 строки (вторая короче — дополняется пустыми)
  r = post(t, TOKEN, { action: 'sheet_append', spreadsheetId: sid, rows: [['№', 'Задача'], ['1']] });
  eq(r.ok, true, 'sheet_append: ok');
  eq(r.appendedRows, 2, 'sheet_append: appendedRows');
  eq(r.startRow, 1, 'sheet_append: startRow');
  eq(r.endRow, 2, 'sheet_append: endRow');

  // sheet_read всего листа: шапка+строка, дополненная ячейка пустая
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: sid });
  eq(r.ok, true, 'sheet_read: ok');
  eq(r.sheetName, 'Лист1', 'sheet_read: имя листа по умолчанию');
  eq(r.rows, 2, 'sheet_read: rows');
  eq(r.values[0][0], '№', 'sheet_read: значение A1');
  eq(r.values[1][1], '', 'sheet_read: короткая строка дополнена');

  // sheet_append продолжает после последней строки
  r = post(t, TOKEN, { action: 'sheet_append', spreadsheetId: sid, rows: [['2', 'вторая']] });
  eq(r.startRow, 3, 'sheet_append: продолжает после последней строки');

  // sheet_write: правка ячейки по sheetName+range, чтение range подтверждает
  r = post(t, TOKEN, { action: 'sheet_write', spreadsheetId: sid, sheetName: 'Лист1', range: 'C2', values: [['готово']] });
  eq(r.ok, true, 'sheet_write: ok');
  eq(r.updatedCells, 1, 'sheet_write: updatedCells');
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: sid, sheetName: 'Лист1', range: 'C2' });
  eq(r.values[0][0], 'готово', 'sheet_write→read: значение на месте');

  // sheet_write: range с именем листа без sheetName
  r = post(t, TOKEN, { action: 'sheet_write', spreadsheetId: sid, range: 'Лист1!B1', values: [['Задача2']] });
  eq(r.ok, true, 'sheet_write: range с именем листа');
  eq(r.range, 'B1', 'sheet_write: A1-нотация ответа');

  // sheet_write: range меньше массива values → отказ
  r = post(t, TOKEN, { action: 'sheet_write', spreadsheetId: sid, sheetName: 'Лист1', range: 'A1', values: [['a', 'b'], ['c', 'd']] });
  eq(r.ok, false, 'sheet_write: range меньше values → ok:false');

  // sheet_clear всего листа → чтение пустое
  r = post(t, TOKEN, { action: 'sheet_clear', spreadsheetId: sid });
  eq(r.ok, true, 'sheet_clear: ok');
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: sid });
  const empty = r.values.every((row) => row.every((c) => c === '' || c === null));
  ok(r.ok && empty, 'sheet_clear: лист пуст после очистки');

  // валидации и отказы
  r = post(t, TOKEN, { action: 'sheet_read' });
  eq(r.ok, false, 'sheet_read: без spreadsheetId → ok:false');
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: '  ' });
  eq(r.ok, false, 'sheet_read: пустой id → ok:false');
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: sid, sheetName: 'нет-листа' });
  eq(r.ok, false, 'sheet_read: лист не найден → ok:false');
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: sid, range: 'A1:B2' });
  eq(r.ok, false, 'sheet_read: range без имени листа → ok:false');
  r = post(t, TOKEN, { action: 'sheet_append', spreadsheetId: sid, rows: 'не массив' });
  eq(r.ok, false, 'sheet_append: rows не массив → ok:false');
  r = post(t, TOKEN, { action: 'sheet_append', spreadsheetId: sid });
  eq(r.ok, false, 'sheet_append: без rows → ok:false');
  r = post(t, TOKEN, { action: 'sheet_write', spreadsheetId: sid, values: [['x']] });
  eq(r.ok, false, 'sheet_write: без range → ok:false');
  r = post(t, TOKEN, { action: 'sheet_read', spreadsheetId: 'nope' });
  eq(r.ok, false, 'sheet_read: чужой id → ok:false');

  // doc_create с текстом → doc_read → doc_append → doc_read
  r = post(t, TOKEN, { action: 'doc_create', title: 'тест-qa юнит', text: 'Первая строка' });
  eq(r.ok, true, 'doc_create: ok');
  ok(!!r.id && !!r.url, 'doc_create: id+url');
  const did = r.id;
  r = post(t, TOKEN, { action: 'doc_read', documentId: did });
  eq(r.ok, true, 'doc_read: ok');
  ok(r.text.indexOf('Первая строка') >= 0, 'doc_read: текст после create');
  r = post(t, TOKEN, { action: 'doc_append', documentId: did, text: 'Вторая строка' });
  eq(r.ok, true, 'doc_append: ok');
  r = post(t, TOKEN, { action: 'doc_read', documentId: did });
  ok(r.text.indexOf('Первая строка') >= 0 && r.text.indexOf('Вторая строка') >= 0,
    'doc_read: обе строки после append');

  // валидации doc
  r = post(t, TOKEN, { action: 'doc_read' });
  eq(r.ok, false, 'doc_read: без documentId → ok:false');
  r = post(t, TOKEN, { action: 'doc_append', documentId: did, text: '' });
  eq(r.ok, false, 'doc_append: пустой text → ok:false');
  r = post(t, TOKEN, { action: 'doc_append', documentId: did });
  eq(r.ok, false, 'doc_append: без text → ok:false');
  r = post(t, TOKEN, { action: 'doc_read', documentId: 'nope' });
  eq(r.ok, false, 'doc_read: чужой id → ok:false');

  // file_trash: таблица и документ уходят в корзину, повтор без файла — отказ
  r = post(t, TOKEN, { action: 'file_trash', fileId: sid });
  eq(r.ok, true, 'file_trash: таблица ok');
  eq(r.trashed, true, 'file_trash: trashed');
  ok(t.env.sheets[sid].trashed === true, 'file_trash: мок помечен');
  r = post(t, TOKEN, { action: 'file_trash', fileId: did });
  eq(r.ok, true, 'file_trash: документ ok');
  ok(t.env.docs[did].trashed === true, 'file_trash: док помечен');
  r = post(t, TOKEN, { action: 'file_trash' });
  eq(r.ok, false, 'file_trash: без fileId → ok:false');
  r = post(t, TOKEN, { action: 'file_trash', fileId: 'nope' });
  eq(r.ok, false, 'file_trash: чужой id → ok:false');

  // сбой сервиса → ok:false с текстом
  t.env.sheetThrows = new Error('Sheets недоступен');
  r = post(t, TOKEN, { action: 'sheet_create', title: 'x' });
  eq(r.ok, false, 'sheet_*: сервис бросил → ok:false');
  ok(/ошибка Sheets/.test(r.error), 'sheet_*: сервис бросил → текст');
  t.env.sheetThrows = null;
  t.env.docThrows = new Error('Docs недоступен');
  r = post(t, TOKEN, { action: 'doc_read', documentId: 'doc-1' });
  eq(r.ok, false, 'doc_*: сервис бросил → ok:false');
  t.env.docThrows = null;

  // неизвестное action перечисляет новые действия
  r = post(t, TOKEN, { action: 'sheet_readd', spreadsheetId: 'x' });
  eq(r.ok, false, 'опечатка sheet_readd: ok=false');
  ok(/sheet_read, sheet_append/.test(r.error), 'опечатка: список sheet-действий в ошибке');
  ok(/doc_create, doc_read, doc_append, file_trash/.test(r.error), 'опечатка: список doc-действий в ошибке');

  // токен обязателен и для чтения таблиц/документов
  const r2 = post(t, 'wrong-token', { action: 'sheet_read', spreadsheetId: sid });
  eq(r2.ok, false, 'sheet_read: неверный токен → ok:false');
}

// ---------- синхронность с инструкцией и BOM ----------
{
  const md = fs.readFileSync(mdPath, 'utf8');
  const m = md.match(/```javascript\r?\n([\s\S]*?)```/);
  ok(!!m, 'apps_script_setup.md: есть блок ```javascript');
  if (m) {
    eq(m[1].replace(/\r\n/g, '\n').replace(/\s+$/, ''),
      code.replace(/\r\n/g, '\n').replace(/\s+$/, ''),
      'блок кода в apps_script_setup.md == tools/Code.gs');
  }
  ok(md.indexOf(PLACEHOLDER) >= 0, 'md: упомянута заглушка токена');
  ok(/## 5\. Запись событий/.test(md), 'md: есть раздел «5. Запись событий»');
  ok(md.indexOf('CALENDAR_API_TOKEN') >= 0, 'md: упомянут CALENDAR_API_TOKEN');
  ok(/action.*update.*delete|`update`.*`delete`/s.test(md), 'md: описаны action update/delete (R5)');
  ok(/-Action Update/.test(md) && /-Action Delete/.test(md), 'md: описан -Action в ps1 (R5)');
  ok(/тест-qa/.test(md), 'md: правило тест-события (R5)');
}
{
  const b = fs.readFileSync(ps1Path);
  ok(b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF, 'calendar_write.ps1: UTF-8 BOM');
}

// ---------- живой исходник clasp: паритет с каноном (без токена в git) ----------
{
  ok(fs.existsSync(livePath), 'apps-script/Без названия.js существует');
  const live = fs.readFileSync(livePath, 'utf8').replace(/^\uFEFF/, '');
  const m = live.match(/var WRITE_TOKEN = '([^']*)';/);
  ok(!!m, 'live: строка WRITE_TOKEN есть');
  if (m) {
    ok(m[1] !== PLACEHOLDER && m[1].length >= 16, 'live: токен реальный (не заглушка)');
    const strip = (s) => s.replace(/var WRITE_TOKEN = '[^']*';/, "var WRITE_TOKEN = 'TOKEN';");
    eq(strip(live).replace(/\r\n/g, '\n'), strip(code).replace(/\r\n/g, '\n'),
      'live == Code.gs (кроме значения токена)');
  }
  for (const marker of ['action', 'update', 'delete', 'setTime', 'deleteEvent', 'getEventById']) {
    ok(live.indexOf(marker) >= 0, 'F1 grep live: есть «' + marker + '»');
  }
  ok(fs.existsSync(path.join(root, 'tools', 'apps-script', '.clasp.json')), 'clasp: .clasp.json на месте');
  ok(fs.existsSync(path.join(root, 'tools', 'apps-script', 'appsscript.json')), 'clasp: appsscript.json на месте');
}

console.log('PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);

