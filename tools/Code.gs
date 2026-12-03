/**
 * calendar_api — события Google Calendar + задачи Google Tasks как JSON
 * для plan-dashboard. GET <url>?from=yyyy-MM-dd&to=yyyy-MM-dd
 * → [{summary, start, end, allDay, marked, kind?}]  (marked: "new" | "old" | null)
 * Задачи: kind:"task", start = дедлайн (date), allDay:true, status:"needsAction"
 * (выполненные completed в выдачу не входят).
 * ?debug=1 — диагностика Tasks API: что вернул сервис / какая ошибка (без секретов).
 * Advanced Service «Tasks» (Сервисы → Tasks API); сбой Tasks не ломает события.
 * POST <url>?token=... — запись события (см. doPost): JSON {title, date, time,
 * durationMin, daily?, endDate?} → {ok:true, id} | {ok:false, error}.
 * Токен = WRITE_TOKEN (секрет: вставляется при копировании, дубль в .env
 * как CALENDAR_API_TOKEN); без него запись запрещена, чтение работает.
 * URL секретный (как ICS): не писать в отчёты/git/логи.
 * Развёртывание — см. пошаговую инструкцию ниже (apps_script_setup.md).
 */
function doGet(e) {
  var p = (e && e.parameter) || {};
  var debug = String(p.debug || '') === '1';
  var re = /^\d{4}-\d{2}-\d{2}$/;
  var from = String(p.from || '');
  var to = String(p.to || '');
  if (debug && (!re.test(from) || !re.test(to))) {
    // дебаг без дат — окно ±1 год от сегодня
    var now = new Date();
    from = isoDay_(new Date(now.getTime() - 365 * 86400000));
    to = isoDay_(new Date(now.getTime() + 365 * 86400000));
  }
  if (!re.test(from) || !re.test(to)) {
    return json_({ error: 'нужны from и to в формате yyyy-MM-dd' });
  }
  if (to < from) return json_({ error: 'to раньше from' });

  // Границы: from 00:00 … (to+1 сутки) 00:00 по Asia/Krasnoyarsk (UTC+7).
  var start = new Date(from + 'T00:00:00+07:00');
  var end = new Date(new Date(to + 'T00:00:00+07:00').getTime() + 86400000);

  if (debug) return json_(debug_(start, end));

  var events = CalendarApp.getDefaultCalendar().getEvents(start, end);
  var out = [];
  for (var i = 0; i < events.length; i++) {
    var ev = events[i];
    out.push(eventObj_(ev.getTitle(), utcIso_(ev.getStartTime()),
      utcIso_(ev.getEndTime()), ev.isAllDayEvent()));
  }
  // Задачи Google Tasks — отдельным куском: сбой сервиса не трогает события.
  out = out.concat(tasks_(start, end));
  return json_(out);
}

function eventObj_(title, start, end, allDay) {
  return {
    summary: title || '',
    start: start,
    end: end,
    allDay: allDay,
    marked: mark_(title)
  };
}

function mark_(title) {
  var t = title || '';
  return /стары/i.test(t) ? 'old' : (/новы/i.test(t) ? 'new' : null);
}

// Секрет записи: при вставке в редактор Google заменить заглушку на свою строку
// (см. apps_script_setup.md, «Запись событий»); дубль токена — в .env как
// CALENDAR_API_TOKEN. Заглушка/пусто = запись запрещена.
var WRITE_TOKEN = 'ВСТАВЬТЕ_СЕКРЕТНЫЙ_ТОКЕН';

// POST <url>?token=... , тело — JSON:
//   {title, date:"yyyy-MM-dd", time:"HH:mm", durationMin:60,
//    daily?:true, endDate?:"yyyy-MM-dd"}
// Ответ: {ok:true, id} | {ok:false, error}. Часовой пояс — Asia/Krasnoyarsk (UTC+7).
// daily:true + endDate → ежедневная серия по endDate включительно;
// daily:true без endDate → бессрочная серия (завершит/удалит создатель).
function doPost(e) {
  try {
    var token = String((e && e.parameter && e.parameter.token) || '');
    if (!WRITE_TOKEN || WRITE_TOKEN === 'ВСТАВЬТЕ_СЕКРЕТНЫЙ_ТОКЕН') {
      return json_({ ok: false, error: 'WRITE_TOKEN не настроен — вставьте код с токеном (apps_script_setup.md, «Запись событий»)' });
    }
    if (!token || token !== WRITE_TOKEN) {
      return json_({ ok: false, error: 'неверный токен' });
    }
    var raw = (e && e.postData && e.postData.contents) || '';
    if (!raw) return json_({ ok: false, error: 'нет тела запроса — нужен JSON' });
    var b;
    try { b = JSON.parse(raw); }
    catch (err) {
      return json_({ ok: false, error: 'тело не JSON: ' + String((err && err.message) || err) });
    }

    var v = validateWrite_(b);
    if (!v.ok) return json_({ ok: false, error: v.error });

    var cal = CalendarApp.getDefaultCalendar();
    var id;
    if (v.daily) {
      var rule = CalendarApp.newRecurrence().addDailyRule();
      if (v.endDate) rule.until(new Date(v.endDate + 'T23:59:59+07:00'));
      id = cal.createEventSeries(v.title, v.start, v.end, rule).getId();
    } else {
      id = cal.createEvent(v.title, v.start, v.end).getId();
    }
    return json_({ ok: true, id: id });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка календаря: ' + String((err && err.message) || err) });
  }
}

// Тело POST → {ok:true, title, start, end, daily, endDate} | {ok:false, error}
function validateWrite_(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    return { ok: false, error: 'ожидается JSON-объект {title,date,time,durationMin,...}' };
  }
  var title = typeof b.title === 'string' ? b.title.replace(/^\s+|\s+$/g, '') : '';
  if (!title) return { ok: false, error: 'нет title (название события)' };
  var date = String(b.date || '');
  if (!isDate_(date)) return { ok: false, error: 'date нужен в формате yyyy-MM-dd' };
  var time = String(b.time || '');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return { ok: false, error: 'time нужен в формате HH:mm (00:00–23:59)' };
  }
  var dur = b.durationMin;
  if (typeof dur !== 'number' || !isFinite(dur) || Math.floor(dur) !== dur || dur < 1 || dur > 1440) {
    return { ok: false, error: 'durationMin — целое число минут от 1 до 1440' };
  }
  if (b.daily !== undefined && b.daily !== true && b.daily !== false) {
    return { ok: false, error: 'daily — true или false' };
  }
  var daily = b.daily === true;
  var endDate = '';
  if (b.endDate !== undefined && b.endDate !== null && b.endDate !== '') {
    endDate = String(b.endDate);
    if (!isDate_(endDate)) return { ok: false, error: 'endDate нужен в формате yyyy-MM-dd' };
    if (endDate < date) return { ok: false, error: 'endDate раньше date' };
    if (!daily) return { ok: false, error: 'endDate нужен только при daily:true' };
  }
  var start = new Date(date + 'T' + time + ':00+07:00');
  if (isNaN(start.getTime())) return { ok: false, error: 'не удалось построить дату события' };
  var end = new Date(start.getTime() + dur * 60000);
  return { ok: true, title: title, start: start, end: end, daily: daily, endDate: endDate };
}

// Реальный календарный день yyyy-MM-dd (2026-02-30 не проходит)
function isDate_(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  var p = s.split('-');
  var y = +p[0], m = +p[1], d = +p[2];
  if (y < 1900 || y > 2100 || m < 1 || m > 12) return false;
  var dim = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  var max = dim[m - 1];
  if (m === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0)) max = 29;
  return d >= 1 && d <= max;
}

// Задачи из всех списков Tasks (Advanced Service «Tasks»).
// Только открытые (не completed) с дедлайнами в [start, end); без дедлайна — нет.
// dbg — опциональный объект-статистика (его заполняет debug_).
function tasks_(start, end, dbg) {
  var res = [];
  try {
    var lists = Tasks.Tasklists.list().items || [];
    for (var li = 0; li < lists.length; li++) {
      if (dbg) dbg.tasklists.push({ id: lists[li].id, title: lists[li].title || '' });
      var token = '';
      for (var pg = 0; pg < 10; pg++) {          // защита от бесконечной пагинации
        if (dbg) dbg.pages++;
        var opt = {
          showCompleted: false,                  // выполненные задачи не нужны
          dueMin: start.toISOString(),           // RFC3339 с Z
          dueMax: end.toISOString(),
          maxResults: 100
        };
        if (token) opt.pageToken = token;
        var r = Tasks.Tasks.list(lists[li].id, opt);
        var items = r.items || [];
        for (var i = 0; i < items.length; i++) {
          var t = items[i];
          if (dbg) dbg.items++;
          if (!t.due || t.deleted) continue;      // без дедлайна — не включаем
          if (dbg) dbg.withDue++;
          if (t.status === 'completed') {         // страховка: выполненные — мимо
            if (dbg) dbg.completedSkipped++;
            continue;
          }
          var d = new Date(t.due);
          if (isNaN(d.getTime()) || d < start || d >= end) continue;
          if (dbg) {
            dbg.dueInRange++;
            if (dbg.sample.length < 5) {
              dbg.sample.push({ title: t.title || '', due: utcIso_(d), status: t.status || '' });
            }
          }
          res.push({
            summary: t.title || '',
            start: utcIso_(d),
            allDay: true,
            marked: mark_(t.title),
            kind: 'task',
            status: 'needsAction'
          });
        }
        token = r.nextPageToken;
        if (!token) break;
      }
    }
  } catch (err) {
    if (dbg) dbg.error = String((err && err.message) || err);
    // обычный режим: молча — отдаём только события
  }
  return res;
}

// ?debug=1: почему задач не видно — состояние сервиса, списки, счётчики, ошибка.
function debug_(start, end) {
  var st = {
    debug: true,
    start: utcIso_(start),
    end: utcIso_(end),
    service: typeof Tasks === 'undefined' ? 'not added' : 'ok',
    tasklists: [],
    pages: 0, items: 0, withDue: 0, dueInRange: 0, completedSkipped: 0,
    probe: null, sample: [], error: null, hint: null
  };
  tasks_(start, end, st);
  // Проба первого списка БЕЗ фильтра дат (первые 20): отделяет «фильтр/диапазон»
  // от «задач нет / нет дедлайна / сервис не отвечает».
  if (!st.error && st.tasklists.length) {
    try {
      var pr = Tasks.Tasks.list(st.tasklists[0].id, { showCompleted: false, maxResults: 20 });
      var pi = pr.items || [];
      var wd = 0;
      for (var i = 0; i < pi.length; i++) { if (pi[i].due) wd++; }
      st.probe = { items: pi.length, withDue: wd, note: 'первые 20, без фильтра дат' };
    } catch (err) {
      st.probe = { error: String((err && err.message) || err) };
    }
  }
  st.hint = hint_(st);
  return st;
}

function hint_(st) {
  if (st.service === 'not added') {
    return 'Advanced Service «Tasks» не добавлен: Сервисы → Tasks API → Добавить.';
  }
  if (st.error) {
    var e = st.error;
    if (/Access not configured|not configured/i.test(e)) {
      return 'Сервис добавлен, но Cloud-проект НЕ настроен: Сервисы → Tasks API → значок шестерёнки «Configure» (Настроить) → повторить развёртывание.';
    }
    if (/is not defined/i.test(e)) {
      return 'Advanced Service «Tasks» не добавлен: Сервисы → Tasks API → Добавить.';
    }
    if (/permission|scope|недостаточно прав|запрос доступа/i.test(e)) {
      return 'Нет права на Tasks: запустить «Авторизацию доступа» заново и разрешить Tasks.';
    }
    if (/quota|rate limit/i.test(e)) {
      return 'Квота/лимит Tasks API — повторить позже.';
    }
    return 'Ошибка сервиса в поле error — сверить с документацией Tasks API.';
  }
  if (!st.tasklists.length) return 'Tasklists.list не вернул ни одного списка задач.';
  if (st.probe && st.probe.error) return 'Ошибка пробного вызова: см. probe.error.';
  if (st.probe && st.probe.items === 0) {
    return 'В списке нет ОТКРЫТЫХ задач (showCompleted:false): либо все выполнены, либо список пуст.';
  }
  if (st.probe && st.probe.withDue === 0) {
    return 'Задачи есть, но БЕЗ дедлайна (due пустой) — в выдачу не попадают.';
  }
  if (st.items === 0) {
    return 'Фильтр dueMin/dueMax вернул 0 items при наличии задач — проверьте диапазон (см. probe).';
  }
  if (st.dueInRange === 0) {
    return 'Задачи с дедлайнами есть (' + st.withDue + '), но ни одного в диапазоне start..end — проверьте даты/диапазон.';
  }
  return 'Задачи в диапазоне есть: ' + st.dueInRange + ' — обычный doGet должен их отдавать.';
}

function isoDay_(d) {
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}

// Date → ISO-8601 UTC, независимо от часового пояса проекта скрипта
function utcIso_(d) {
  return Utilities.formatDate(d, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
