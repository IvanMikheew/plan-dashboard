/**
 * Юнит-тест tools/Code.gs (doGet + doPost) на заглушках Google-сервисов.
 * Запуск: node tests/test_code_gs.js
 * Критерии: создание события/серии, валидация полей, токен, ошибки календаря,
 * регресс чтения (события + задачи + debug), синтаксис Code.gs, синхронность
 * кода с блоком в apps_script_setup.md, BOM у calendar_write.ps1.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const gsPath = path.join(root, 'tools', 'Code.gs');
const mdPath = path.join(root, 'tools', 'apps_script_setup.md');
const ps1Path = path.join(root, 'tools', 'calendar_write.ps1');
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
ok(code.indexOf('var WRITE_TOKEN = \'' + PLACEHOLDER + '\';') >= 0, 'заглушка WRITE_TOKEN в Code.gs');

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

function loadSandbox(writeToken) {
  let src = code;
  if (writeToken !== null) {
    src = src.replace("var WRITE_TOKEN = '" + PLACEHOLDER + "';",
      "var WRITE_TOKEN = '" + writeToken + "';");
  }
  const created = [];
  const env = { createThrows: null };
  function mkEv(title, s, e, allDay) {
    return {
      getTitle: () => title,
      getStartTime: () => new Date(s),
      getEndTime: () => new Date(e),
      isAllDayEvent: () => allDay
    };
  }
  const calendar = {
    getEvents() {
      return [
        mkEv('Маша, массаж 15:30', '2026-12-01T08:30:00Z', '2026-12-01T09:30:00Z', false),
        mkEv('Новый клиент', '2026-12-02T10:00:00Z', '2026-12-02T11:00:00Z', false)
      ];
    },
    createEvent(title, s, e) {
      if (env.createThrows) throw env.createThrows;
      const id = 'ev-' + (created.length + 1);
      const ev = { kind: 'event', title, start: s, end: e, getId: () => id };
      created.push(ev);
      return ev;
    },
    createEventSeries(title, s, e, rule) {
      if (env.createThrows) throw env.createThrows;
      const id = 'ser-' + (created.length + 1);
      const se = { kind: 'series', title, start: s, end: e, rule, getId: () => id };
      created.push(se);
      return se;
    }
  };
  const Tasks = {
    Tasklists: { list: () => ({ items: [{ id: 'L1', title: 'Список' }] }) },
    Tasks: {
      list: () => ({
        items: [
          { id: 'T1', title: 'купить воду', due: '2026-12-02T00:00:00.000Z', status: 'needsAction' },
          { id: 'T2', title: 'выполненная', due: '2026-12-02T00:00:00.000Z', status: 'completed' },
          { id: 'T3', title: 'без дедлайна', status: 'needsAction' }
        ]
      })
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
    Utilities, ContentService, Tasks
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'Code.gs' }); // здесь же — проверка синтаксиса
  return { sb: sandbox, created, env };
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

// ---------- doPost: валидация ----------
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

// ---------- doPost: успешное создание ----------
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

// ---------- doGet: регресс чтения ----------
{
  const r = JSON.parse(t.sb.doGet({ parameter: { from: '2026-12-01', to: '2026-12-03' } }).body);
  ok(Array.isArray(r), 'doGet: массив');
  eq(r.length, 3, 'doGet: 2 события + 1 задача');
  eq(r[0].summary, 'Маша, массаж 15:30', 'doGet: событие 1');
  eq(r[0].marked, null, 'doGet: без пометки');
  eq(r[1].marked, 'new', 'doGet: пометка new');
  eq(r[2].kind, 'task', 'doGet: задача kind=task');
  eq(r[2].status, 'needsAction', 'doGet: статус needsAction');
  eq(r[2].allDay, true, 'doGet: задача allDay');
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
}
{
  const b = fs.readFileSync(ps1Path);
  ok(b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF, 'calendar_write.ps1: UTF-8 BOM');
}

console.log('PASS=' + pass + ' FAIL=' + fail);
process.exit(fail ? 1 : 0);
