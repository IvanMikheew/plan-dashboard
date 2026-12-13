# Google Apps Script → веб-API календаря (без Google Cloud)

Вместо скачивания всего ICS-файла клиент `calendar_api.ps1` запрашивает только
нужный диапазон дат у веб-приложения Google Apps Script. Ссылка — секрет
(как текущая ICS): не писать в отчёты, git, логи и чаты.

Формат ответа (GET `?from=yyyy-MM-dd&to=yyyy-MM-dd`):

```json
[
 {"summary":"...","start":"2026-11-16T08:30:00.000Z","end":"2026-11-16T09:30:00.000Z","allDay":false,"marked":"new","id":"..."},
 {"summary":"задача","start":"2026-11-18T00:00:00.000Z","allDay":true,"marked":null,"kind":"task","status":"needsAction"}
]
```

- `start`/`end` — ISO-8601 в UTC; клиент переводит в Asia/Krasnoyarsk (UTC+7).
- `marked` — `"new"` (в названии «новый/новая/новые»), `"old"` («старый/старая/старые»),
  иначе `null`. Регистр не важен; если слово «старый» и «новый» вместе — `"old"`
  (как в ICS-парсере).
- `id` — iCalUID события: по нему выполняются `update`/`delete` (см. раздел 5).
  Поле есть **только у событий**; у задач `kind:"task"` поля `id` нет.
- **Задачи Google Tasks** — поля `kind:"task"` (поля `end` нет, `start` = дедлайн,
  `allDay:true`, `status:"needsAction"` или `"completed"`). Отдаются задачи
  **с дедлайном в диапазоне** — и открытые, и выполненные (каждая со своим
  `status`); без дедлайна не включаются. Задачи в колонки
  `записи_новые`/`записи_старые` не считаются (записи = только события-сеансы).
  Если Tasks API не включён/упал — в ответе только события (клиент
  и залитка не ломаются).
- Удалённые события Google не отдаёт. Отменённые вхождения повторяющихся событий
  CalendarApp обычно тоже не возвращает — **проверь вручную** на реальных данных
  (сверить счётчиков API и ICS за один период).

---

## 1. Код Apps Script (копировать целиком)

Создай проект на <https://script.google.com> и замени содержимое `Code.gs` на:

> ⚠️ **Токен записи:** в коде ниже есть заглушка `ВСТАВЬТЕ_СЕКРЕТНЫЙ_ТОКЕН` —
> при вставке замени её на свою секретную строку (придумай, ≥16 символов).
> Это же значение понадобится для `.env` (`CALENDAR_API_TOKEN`) — см. раздел
> «Запись событий». Пока заглушка не заменена: чтение календаря работает,
> **запись запрещена**.

```javascript
/**
 * calendar_api — Google Calendar / Tasks / Sheets / Docs как JSON
 * для plan-dashboard и агентов.
 * GET <url>?from=yyyy-MM-dd&to=yyyy-MM-dd → [{summary, start, end, allDay,
 * marked, id, kind?}]  (marked: "new" | "old" | null); поле id — только у событий.
 * Задачи: kind:"task", start = дедлайн (date), allDay:true,
 * status:"needsAction" (выполненные completed сервер НЕ отдаёт — план не
 * засоряется; фикс менеджера 6f284c6, возвращён 05.12; без id).
 * ?debug=1 — диагностика Tasks API: что вернул сервис / какая ошибка (без секретов).
 * Advanced Service «Tasks» (Сервисы → Tasks API); сбой Tasks не ломает события.
 * POST <url>?token=... — запись и работа с таблицами/документами
 * (HTTP всегда 200, судить по полю ok; ВСЕ действия ниже требуют токен):
 *   {action:"create"?, title, date, time, durationMin, daily?, endDate?} → {ok:true, id}
 *   {action:"update", id | title+date+time, любые из: title, date, time, durationMin} → {ok:true, id}
 *   {action:"delete", id | title+date+time} → {ok:true, id}
 *   {action:"create_task", title, notes?, due?, tasklist?} → {ok:true, id}   (задача Google Tasks)
 *   {action:"update_task", id, любые из: title, notes, due} → {ok:true, id}
 *   {action:"delete_task", id} → {ok:true, id}
 *   {action:"sheet_create", title?} → {ok:true, id, url}
 *   {action:"sheet_read", spreadsheetId, sheetName?, range?} → {ok:true, values, range, rows, cols, sheetName}
 *   {action:"sheet_append", spreadsheetId, sheetName?, rows:[[..]]} → {ok:true, appendedRows, startRow, endRow}
 *   {action:"sheet_write", spreadsheetId, range, values:[[..]], sheetName?} → {ok:true, updatedCells, updatedRows, range}
 *   {action:"sheet_clear", spreadsheetId, sheetName?, range?} → {ok:true}
 *   {action:"doc_create", title, text?} → {ok:true, id, url}
 *   {action:"doc_read", documentId} → {ok:true, text, chars}
 *   {action:"doc_append", documentId, text} → {ok:true, chars}
 *   {action:"file_trash", fileId} → {ok:true, trashed:true}   (в корзину Drive; для удаления тестовых файлов)
 * Sheets: sheetName — имя листа (по умолчанию первый лист), range — A1-нотация
 * ("A1:D10" вместе с sheetName, либо "Лист1!A1:D10" без него). Задачи: due
 * yyyy-MM-dd (пустая строка в update — убрать дедлайн), tasklist — id списка
 * (по умолчанию "@default"); id задачи возвращается только create_task
 * (в GET задачи id не отдаётся — см. doGet). due попадает в план как дедлайн дня.
 * Без поля action — create (обратная совместимость). Обновляются ТОЛЬКО явно
 * переданные поля; цель операции — по id либо по точному тройнику title+date+time
 * (подстрочные совпадения не принимаются; 0 или >1 совпадений → ok:false, первый
 * попавшийся никогда не выбирается). Ошибка: {ok:false, error}.
 * Часовой пояс — Asia/Krasnoyarsk (UTC+7).
 * Токен = WRITE_TOKEN (секрет: вставляется при копировании, дубль в .env
 * как CALENDAR_API_TOKEN); без него запись запрещена, чтение работает.
 * URL секретный (как ICS): не писать в отчёты/git/логи.
 * Развёртывание — см. apps_script_setup.md (clasp push → новая версия).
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
      utcIso_(ev.getEndTime()), ev.isAllDayEvent(), ev.getId()));
  }
  // Задачи Google Tasks — отдельным куском: сбой сервиса не трогает события.
  out = out.concat(tasks_(start, end));
  return json_(out);
}

function eventObj_(title, start, end, allDay, id) {
  return {
    summary: title || '',
    start: start,
    end: end,
    allDay: allDay,
    marked: mark_(title),
    id: id          // iCalUID события; у задач kind:"task" поля id нет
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

// POST <url>?token=... , тело — JSON с action (без action = create):
//   {title, date:"yyyy-MM-dd", time:"HH:mm", durationMin:60,
//    daily?:true, endDate?:"yyyy-MM-dd"}                       — создание
//   {action:"update", id|title+date+time, title?/date?/time?/durationMin?}
//   {action:"delete", id|title+date+time}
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

    // Диспетчерация по action; нет action → create (обратная совместимость).
    var action = 'create';
    if (b && typeof b === 'object' && !Array.isArray(b) &&
        b.action !== undefined && b.action !== null && b.action !== '') {
      action = String(b.action).toLowerCase();
    }
    if (action === 'update') return update_(b);
    if (action === 'delete') return delete_(b);
    if (action === 'create_task') return createTask_(b);
    if (action === 'update_task') return updateTask_(b);
    if (action === 'delete_task') return deleteTask_(b);
    if (action === 'sheet_create') return sheetCreate_(b);
    if (action === 'sheet_read') return sheetRead_(b);
    if (action === 'sheet_append') return sheetAppend_(b);
    if (action === 'sheet_write') return sheetWrite_(b);
    if (action === 'sheet_clear') return sheetClear_(b);
    if (action === 'doc_create') return docCreate_(b);
    if (action === 'doc_read') return docRead_(b);
    if (action === 'doc_append') return docAppend_(b);
    if (action === 'file_trash') return fileTrash_(b);
    if (action !== 'create') {
      return json_({ ok: false, error: 'неизвестное action "' + String(b && b.action) + '" — допустимы create, update, delete, create_task, update_task, delete_task, sheet_create, sheet_read, sheet_append, sheet_write, sheet_clear, doc_create, doc_read, doc_append, file_trash' });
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

// ===== update / delete (идея №49) =============================================

// Идентификация цели операции: id ИЛИ точный тройник title+date+time.
// Подстрочные совпадения не принимаются (строгое равенство названия и времени
// начала). 0 совпадений → «не найдено»; >1 → отказ с числом найденных —
// «первый попавшийся» НИКОГДА не выбирается (F8).
function findTarget_(b) {
  var cal = CalendarApp.getDefaultCalendar();
  var id = (b.id !== undefined && b.id !== null) ? String(b.id).replace(/^\s+|\s+$/g, '') : '';
  if (id) {
    // getEventById у УДАЛЁННОГО события в Google может вернуть «призрак», а
    // доступ к нему бросить «Мероприятие не существует или удалено» — проба
    // getTitle() внутри try; любая такая ошибка = «не найдено» (повторный delete → F7).
    var ev = null;
    try {
      ev = cal.getEventById(id);
      if (ev) ev.getTitle();
    } catch (err) {
      return { ok: false, error: 'id не найден: событие не найдено (возможно, уже удалено)' };
    }
    if (!ev) return { ok: false, error: 'id не найден: событие не найдено (возможно, уже удалено)' };
    return { ok: true, ev: ev };
  }
  var title = typeof b.title === 'string' ? b.title.replace(/^\s+|\s+$/g, '') : '';
  var date = String(b.date || '');
  var time = String(b.time || '');
  if (!title || !isDate_(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    return { ok: false, error: 'нужен id либо точный тройник title+date+time (подстрочные совпадения не считаются)' };
  }
  var start = new Date(date + 'T' + time + ':00+07:00');
  var end = new Date(start.getTime() + 86400000);
  // Поиск в пределах ОДНОГО дня события; цикл ниже только собирает кандидатов —
  // удаление/изменение вызываются один раз и только после проверки числа совпадений.
  var day = cal.getEvents(start, end);
  var matches = [];
  for (var i = 0; i < day.length; i++) {
    var e = day[i];
    if (e.getTitle() === title && e.getStartTime().getTime() === start.getTime()) {
      matches.push(e);
    }
  }
  if (matches.length === 0) {
    return { ok: false, error: 'событие не найдено: нет точного совпадения title+date+time' };
  }
  if (matches.length > 1) {
    return { ok: false, error: 'найдено ' + matches.length + ' событий с такими title+date+time — укажите id' };
  }
  return { ok: true, ev: matches[0] };
}

// Валидация ЯВНО переданных полей update (до любых обращений к календарю).
// → {ok:true, patch:{...}} | {ok:false, error}
function validatePatch_(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    return { ok: false, error: 'ожидается JSON-объект {action:"update", id, ...поля}' };
  }
  var p = {};
  var n = 0;
  if (b.title !== undefined && b.title !== null) {
    var title = typeof b.title === 'string' ? b.title.replace(/^\s+|\s+$/g, '') : '';
    if (!title) return { ok: false, error: 'title пустой или не строка' };
    p.title = title; n++;
  }
  if (b.date !== undefined && b.date !== null && b.date !== '') {
    if (!isDate_(String(b.date))) {
      return { ok: false, error: 'date нужен в формате yyyy-MM-dd (существующий день)' };
    }
    p.date = String(b.date); n++;
  }
  if (b.time !== undefined && b.time !== null && b.time !== '') {
    var time = String(b.time);
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      return { ok: false, error: 'time нужен в формате HH:mm (00:00–23:59)' };
    }
    p.time = time; n++;
  }
  if (b.durationMin !== undefined && b.durationMin !== null && b.durationMin !== '') {
    var dur = b.durationMin;
    if (typeof dur !== 'number' || !isFinite(dur) || Math.floor(dur) !== dur || dur < 1 || dur > 1440) {
      return { ok: false, error: 'durationMin — целое число минут от 1 до 1440' };
    }
    p.durationMin = dur; n++;
  }
  if (n === 0) {
    return { ok: false, error: 'нет полей для обновления — укажите хотя бы одно из: title, date, time, durationMin' };
  }
  return { ok: true, patch: p };
}

// Обновление: меняются ТОЛЬКО явно переданные поля; неуказанные не трогаются.
// date/time отсутствуют → начало события прежнее; durationMin отсутствует →
// длительность события прежняя (end - start сохраняется).
function update_(b) {
  var v = validatePatch_(b);
  if (!v.ok) return json_({ ok: false, error: v.error });
  var f = findTarget_(b);
  if (!f.ok) return json_({ ok: false, error: f.error });
  var ev = f.ev;
  var patch = v.patch;
  if (patch.title !== undefined) ev.setTitle(patch.title);
  if (patch.date !== undefined || patch.time !== undefined || patch.durationMin !== undefined) {
    var curStart = ev.getStartTime();
    var curEnd = ev.getEndTime();
    var newStart = curStart;
    if (patch.date !== undefined || patch.time !== undefined) {
      var parts = localParts_(curStart);
      var d = patch.date !== undefined ? patch.date : parts.date;
      var t = patch.time !== undefined ? patch.time : parts.time;
      newStart = new Date(d + 'T' + t + ':00+07:00');
    }
    var durMs = patch.durationMin !== undefined ? patch.durationMin * 60000
      : (curEnd.getTime() - curStart.getTime());
    ev.setTime(newStart, new Date(newStart.getTime() + durMs));
  }
  return json_({ ok: true, id: ev.getId() });
}

// Удаление ровно ОДНОГО события: метод deleteEvent вызывается один раз и только
// при точно найденной цели (нет массового/диапазонного удаления — S3).
function delete_(b) {
  var f = findTarget_(b);
  if (!f.ok) return json_({ ok: false, error: f.error });
  var id = f.ev.getId();
  try {
    f.ev.deleteEvent();
  } catch (err) {
    // «призрак» уже удалённого события: getEventById его отдаёт, а удаление
    // бросает «Мероприятие не существует или удалено» — это и есть повторное
    // удаление (F7 → «не найдено»); прочие ошибки календаря — наружу как есть.
    var msg = String((err && err.message) || err);
    if (/не существует|удалено|not exist|deleted/i.test(msg)) {
      return json_({ ok: false, error: 'id не найден: событие не найдено (возможно, уже удалено)' });
    }
    throw err;
  }
  return json_({ ok: true, id: id });
}

// ===== Задачи Google Tasks: create_task / update_task / delete_task =============

// Поля задачи: title (обяз. при create), notes (текст), due (yyyy-MM-dd),
// tasklist (id списка; по умолчанию "@default" — список по умолчанию).
// Тело → {ok:true, ...} | {ok:false, error}. Ошибки Tasks API — наружу как есть.
function validateTaskWrite_(b, requireTitle) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) {
    return { ok: false, error: 'ожидается JSON-объект {action:"create_task", title, notes?, due?}' };
  }
  var p = {};
  var n = 0;
  if (b.title !== undefined && b.title !== null) {
    var title = typeof b.title === 'string' ? b.title.replace(/^\s+|\s+$/g, '') : '';
    if (!title) return { ok: false, error: 'title пустой или не строка' };
    p.title = title; n++;
  } else if (requireTitle) {
    return { ok: false, error: 'нет title (название задачи)' };
  }
  if (b.notes !== undefined && b.notes !== null) {
    if (typeof b.notes !== 'string') return { ok: false, error: 'notes должен быть строкой' };
    p.notes = b.notes; n++;
  }
  if (b.due !== undefined && b.due !== null && b.due !== '') {
    var due = String(b.due);
    if (!isDate_(due)) return { ok: false, error: 'due нужен в формате yyyy-MM-dd' };
    p.due = due; n++;
  } else if (b.due === '') {
    p.due = ''; n++;   // явная очистка дедлайна (update)
  }
  if (b.tasklist !== undefined && b.tasklist !== null && b.tasklist !== '') {
    var tl = String(b.tasklist).replace(/^\s+|\s+$/g, '');
    if (!tl) return { ok: false, error: 'tasklist пустой' };
    p.tasklist = tl;
  }
  if (requireTitle && n === 0) return { ok: false, error: 'нет полей задачи' };
  if (!requireTitle && n === 0) {
    return { ok: false, error: 'нет полей для обновления — укажите title, notes и/или due (due:"" убирает дедлайн)' };
  }
  return { ok: true, p: p };
}

// Дедлайн задачи: Tasks API хранит due как полночь UTC по ДАТЕ МОМЕНТА, поэтому
// конвертация в локальное +07:00 сдвигала день на -1 (живой смоук 11.12: задача
// с дедлайном 14.12 попадала в план на 13.12). Правильно — полночь UTC самого
// дня: "yyyy-MM-ddT00:00:00.000Z" → в плане ровно этот календарный день.
function taskDueIso_(date) {
  return date + 'T00:00:00.000Z';
}

function createTask_(b) {
  var v = validateTaskWrite_(b, true);
  if (!v.ok) return json_({ ok: false, error: v.error });
  var p = v.p;
  var task = { title: p.title };
  if (p.notes !== undefined) task.notes = p.notes;
  if (p.due !== undefined) task.due = taskDueIso_(p.due);
  var listId = p.tasklist || '@default';
  try {
    var created = Tasks.Tasks.insert(task, listId);
    return json_({ ok: true, id: created && created.id ? created.id : '' });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Tasks: ' + String((err && err.message) || err) });
  }
}

function updateTask_(b) {
  var v = validateTaskWrite_(b, false);
  if (!v.ok) return json_({ ok: false, error: v.error });
  var id = (b.id !== undefined && b.id !== null) ? String(b.id).replace(/^\s+|\s+$/g, '') : '';
  if (!id) return json_({ ok: false, error: 'нужен id задачи (update_task)' });
  var p = v.p;
  var task = {};
  if (p.title !== undefined) task.title = p.title;
  if (p.notes !== undefined) task.notes = p.notes;
  if (p.due !== undefined) task.due = p.due === '' ? null : taskDueIso_(p.due);
  var listId = p.tasklist || '@default';
  try {
    var upd = Tasks.Tasks.patch(task, listId, id);
    return json_({ ok: true, id: upd && upd.id ? upd.id : id });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Tasks: ' + String((err && err.message) || err) });
  }
}

function deleteTask_(b) {
  var id = (b && b.id !== undefined && b.id !== null) ? String(b.id).replace(/^\s+|\s+$/g, '') : '';
  if (!id) return json_({ ok: false, error: 'нужен id задачи (delete_task)' });
  var listId = '@default';
  if (b.tasklist !== undefined && b.tasklist !== null && b.tasklist !== '') {
    listId = String(b.tasklist).replace(/^\s+|\s+$/g, '');
    if (!listId) return json_({ ok: false, error: 'tasklist пустой' });
  }
  try {
    // В Advanced Service «Tasks» метод называется remove (delete — зарезервированное
    // слово JS, как Calendar.Events.remove); на всякий случай пробуем оба варианта.
    var T = Tasks.Tasks;
    var del = typeof T.remove === 'function' ? T.remove : T['delete'];
    if (typeof del !== 'function') {
      return json_({ ok: false, error: 'ошибка Tasks: нет метода удаления (remove/delete)' });
    }
    del.call(T, listId, id);
    return json_({ ok: true, id: id });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Tasks: ' + String((err && err.message) || err) });
  }
}

// ===== Google Sheets: sheet_create / sheet_read / sheet_append / sheet_write /
// sheet_clear + file_trash ====================================================
// Стиль ответов как у остальных действий: {ok:true, ...} | {ok:false, error}.
// Все действия требуют токен (общая проверка в doPost). Секреты/содержимое
// в ответ не подмешиваются — только данные запроса.

// Непустой id документа/таблицы/файла.
function strId_(b, key, what) {
  if (b === null || typeof b !== 'object' || Array.isArray(b) || b[key] === undefined || b[key] === null) {
    return { ok: false, error: 'нет ' + key + ' (' + what + ')' };
  }
  var id = String(b[key]).replace(/^\s+|\s+$/g, '');
  if (!id) return { ok: false, error: key + ' пустой' };
  return { ok: true, id: id };
}

// Прямоугольная матрица значений (array of arrays of primitives).
function validateMatrix_(b, key, what, required) {
  var v = b[key];
  if (v === undefined || v === null) {
    if (required) return { ok: false, error: 'нет ' + key + ' (' + what + ')' };
    return { ok: false, error: 'нет ' + key };
  }
  if (!Array.isArray(v) || v.length === 0) {
    return { ok: false, error: key + ' — непустой массив массивов' };
  }
  var width = 0, rect = [];
  for (var i = 0; i < v.length; i++) {
    if (!Array.isArray(v[i])) {
      return { ok: false, error: key + '[' + i + '] — не массив (ожидается строка ячеек)' };
    }
    rect.push(v[i]);
    if (v[i].length > width) width = v[i].length;
  }
  if (width === 0) return { ok: false, error: key + ' — строки пустые' };
  // Дополняем короткие строки пустыми — setValues требует прямоугольник.
  for (var r = 0; r < rect.length; r++) {
    while (rect[r].length < width) rect[r].push('');
  }
  return { ok: true, matrix: rect };
}

// Разворот диапазона: sheetName? + range? (A1). Пустой sheetName → первый лист.
function rangeTarget_(ss, sheetName, range) {
  var sheet = null;
  if (sheetName !== undefined && sheetName !== null && sheetName !== '') {
    sheet = ss.getSheetByName(String(sheetName));
    if (!sheet) return { ok: false, error: 'лист "' + String(sheetName) + '" не найден' };
  }
  if (range !== undefined && range !== null && range !== '') {
    var rg = String(range).replace(/^\s+|\s+$/g, '');
    if (!sheet) {
      // range без имени листа обязан содержать его ("Лист1!A1:D10") —
      // иначе ss.getRange() сам возьмёт активный лист, что неочевидно.
      if (rg.indexOf('!') < 0) {
        return { ok: false, error: 'range "' + rg + '" без имени листа — укажите sheetName или формат "Лист!A1:D10"' };
      }
      try {
        return { ok: true, range: ss.getRange(rg), sheetName: rg.split('!')[0] };
      } catch (err) {
        return { ok: false, error: 'неверный range "' + rg + '": ' + String((err && err.message) || err) };
      }
    }
    try {
      return { ok: true, range: sheet.getRange(rg), sheetName: sheet.getName() };
    } catch (err) {
      return { ok: false, error: 'неверный range "' + rg + '": ' + String((err && err.message) || err) };
    }
  }
  if (!sheet) sheet = ss.getSheets()[0];
  return { ok: true, range: sheet.getDataRange(), sheetName: sheet.getName() };
}

function sheetCreate_(b) {
  var title = 'тест-qa';
  if (b && b.title !== undefined && b.title !== null && b.title !== '') {
    title = String(b.title).replace(/^\s+|\s+$/g, '');
    if (!title) return json_({ ok: false, error: 'title пустой' });
  }
  try {
    var ss = SpreadsheetApp.create(title);
    return json_({ ok: true, id: ss.getId(), url: ss.getUrl(), title: title });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Sheets: ' + String((err && err.message) || err) });
  }
}

function sheetRead_(b) {
  var id = strId_(b, 'spreadsheetId', 'id таблицы');
  if (!id.ok) return json_(id);
  var sheetName = (b.sheetName !== undefined && b.sheetName !== null) ? b.sheetName : '';
  var range = (b.range !== undefined && b.range !== null) ? b.range : '';
  try {
    var ss = SpreadsheetApp.openById(id.id);
    var t = rangeTarget_(ss, sheetName, range);
    if (!t.ok) return json_(t);
    var values = t.range.getValues();
    return json_({
      ok: true,
      values: values,
      rows: values.length,
      cols: values.length ? values[0].length : 0,
      sheetName: t.sheetName,
      range: t.range.getA1Notation()
    });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Sheets: ' + String((err && err.message) || err) });
  }
}

function sheetAppend_(b) {
  var id = strId_(b, 'spreadsheetId', 'id таблицы');
  if (!id.ok) return json_(id);
  var m = validateMatrix_(b, 'rows', 'строки для дозаписи', true);
  if (!m.ok) return json_(m);
  try {
    var ss = SpreadsheetApp.openById(id.id);
    var sheet = null;
    var sheetName = (b.sheetName !== undefined && b.sheetName !== null) ? b.sheetName : '';
    if (sheetName !== '') {
      sheet = ss.getSheetByName(String(sheetName));
      if (!sheet) return json_({ ok: false, error: 'лист "' + String(sheetName) + '" не найден' });
    } else {
      sheet = ss.getSheets()[0];
    }
    var startRow = sheet.getLastRow() + 1;
    var rows = m.matrix.length, cols = m.matrix[0].length;
    sheet.getRange(startRow, 1, rows, cols).setValues(m.matrix);
    return json_({
      ok: true,
      appendedRows: rows,
      startRow: startRow,
      endRow: startRow + rows - 1,
      sheetName: sheet.getName()
    });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Sheets: ' + String((err && err.message) || err) });
  }
}

function sheetWrite_(b) {
  var id = strId_(b, 'spreadsheetId', 'id таблицы');
  if (!id.ok) return json_(id);
  var m = validateMatrix_(b, 'values', 'значения', true);
  if (!m.ok) return json_(m);
  if (b.range === undefined || b.range === null || b.range === '') {
    return json_({ ok: false, error: 'нет range (A1-нотация, напр. "Лист1!A1:C3")' });
  }
  var sheetName = (b.sheetName !== undefined && b.sheetName !== null) ? b.sheetName : '';
  try {
    var ss = SpreadsheetApp.openById(id.id);
    var t = rangeTarget_(ss, sheetName, b.range);
    if (!t.ok) return json_(t);
    var rng = t.range;
    var need = m.matrix.length * m.matrix[0].length;
    if (rng.getNumRows() * rng.getNumColumns() < need) {
      return json_({ ok: false, error: 'range ' + rng.getA1Notation() + ' меньше массива values' });
    }
    rng.setValues(m.matrix);
    return json_({
      ok: true,
      updatedRows: m.matrix.length,
      updatedColumns: m.matrix[0].length,
      updatedCells: need,
      range: t.range.getA1Notation(),
      sheetName: t.sheetName
    });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Sheets: ' + String((err && err.message) || err) });
  }
}

function sheetClear_(b) {
  var id = strId_(b, 'spreadsheetId', 'id таблицы');
  if (!id.ok) return json_(id);
  var sheetName = (b.sheetName !== undefined && b.sheetName !== null) ? b.sheetName : '';
  var range = (b.range !== undefined && b.range !== null) ? b.range : '';
  try {
    var ss = SpreadsheetApp.openById(id.id);
    var t = rangeTarget_(ss, sheetName, range);
    if (!t.ok) return json_(t);
    t.range.clearContent();
    return json_({ ok: true, range: t.range.getA1Notation(), sheetName: t.sheetName });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Sheets: ' + String((err && err.message) || err) });
  }
}

// ===== Google Docs: doc_create / doc_read / doc_append ======================

function docCreate_(b) {
  var title = 'тест-qa';
  if (b && b.title !== undefined && b.title !== null && b.title !== '') {
    title = String(b.title).replace(/^\s+|\s+$/g, '');
    if (!title) return json_({ ok: false, error: 'title пустой' });
  }
  var text = '';
  if (b && b.text !== undefined && b.text !== null) {
    if (typeof b.text !== 'string') return json_({ ok: false, error: 'text должен быть строкой' });
    text = b.text;
  }
  try {
    var doc = DocumentApp.create(title);
    if (text) doc.getBody().appendParagraph(text);
    return json_({ ok: true, id: doc.getId(), url: doc.getUrl(), title: title, chars: text.length });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Docs: ' + String((err && err.message) || err) });
  }
}

function docRead_(b) {
  var id = strId_(b, 'documentId', 'id документа');
  if (!id.ok) return json_(id);
  try {
    var doc = DocumentApp.openById(id.id);
    var text = doc.getBody().getText();
    return json_({ ok: true, text: text, chars: text.length, title: doc.getName() });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Docs: ' + String((err && err.message) || err) });
  }
}

function docAppend_(b) {
  var id = strId_(b, 'documentId', 'id документа');
  if (!id.ok) return json_(id);
  if (typeof b.text !== 'string' || b.text === '') {
    return json_({ ok: false, error: 'нет text (непустая строка)' });
  }
  try {
    var doc = DocumentApp.openById(id.id);
    doc.getBody().appendParagraph(b.text);
    return json_({ ok: true, chars: b.text.length, title: doc.getName() });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Docs: ' + String((err && err.message) || err) });
  }
}

// ===== Drive: file_trash (удаление тестовых файлов) =========================
// Перемещает файл в корзину Drive. Для тестовых/своих файлов (правило тестов:
// создал → проверил → удалил). Чужие/боевые файлы не удалять.
function fileTrash_(b) {
  var id = strId_(b, 'fileId', 'id файла');
  if (!id.ok) return json_(id);
  try {
    DriveApp.getFileById(id.id).setTrashed(true);
    return json_({ ok: true, trashed: true });
  } catch (err) {
    return json_({ ok: false, error: 'ошибка Drive: ' + String((err && err.message) || err) });
  }
}

// Компоненты времени события в Asia/Krasnoyarsk (UTC+7, без перевода часов):
// возвращает {date:"yyyy-MM-dd", time:"HH:mm"}.
function localParts_(d) {
  var t = new Date(d.getTime() + 7 * 3600000);
  function p2(n) { return (n < 10 ? '0' : '') + n; }
  return {
    date: t.getUTCFullYear() + '-' + p2(t.getUTCMonth() + 1) + '-' + p2(t.getUTCDate()),
    time: p2(t.getUTCHours()) + ':' + p2(t.getUTCMinutes())
  };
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

// Задачи из всех списков Tasks: ТОЛЬКО открытые (needsAction) — закрытые
// (completed) в план/календарь не показываем (фикс менеджера 6f284c6).
function tasks_(start, end, dbg) {
  var res = [];
  try {
    var lists = Tasks.Tasklists.list().items || [];
    for (var li = 0; li < lists.length; li++) {
      if (dbg) dbg.tasklists.push({ id: lists[li].id, title: lists[li].title || '' });
      var token = '';
      for (var pg = 0; pg < 10; pg++) {
        if (dbg) dbg.pages++;
        var opt = {
          showCompleted: false,                  // закрытые (completed) не отдаём
          dueMin: start.toISOString(),
          // dueMax сдвигаем на сутки: Google отсекает день dueMax (живой смоук
          // 11.12 — задача с дедлайном 16.12 не отдавалась в запросе 16..16,
          // наш же клиентский фильтр d < end её принимал). Суточный запас
          // возвращает день to; лишнее клиент отсекает сам (d < end).
          dueMax: new Date(end.getTime() + 86400000).toISOString(),
          maxResults: 100
        };
        if (token) opt.pageToken = token;
        var r = Tasks.Tasks.list(lists[li].id, opt);
        var items = r.items || [];
        for (var i = 0; i < items.length; i++) {
          var t = items[i];
          if (dbg) dbg.items++;
          if (!t.due || t.deleted) continue;
          if (t.status === 'completed') continue; // страховка: закрытые не показываем
          if (dbg) dbg.withDue++;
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
            status: t.status === 'completed' ? 'completed' : 'needsAction'
          });
        }
        token = r.nextPageToken;
        if (!token) break;
      }
    }
  } catch (err) {
    if (dbg) dbg.error = String((err && err.message) || err);
  }
  return res;
}

// ?debug=1: диагностика Tasks API
function debug_(start, end) {
  var st = {
    debug: true,
    start: utcIso_(start),
    end: utcIso_(end),
    service: typeof Tasks === 'undefined' ? 'not added' : 'ok',
    tasklists: [],
    pages: 0, items: 0, withDue: 0, dueInRange: 0,
    probe: null, sample: [], error: null, hint: null
  };
  tasks_(start, end, st);
  if (!st.error && st.tasklists.length) {
    try {
      var pr = Tasks.Tasks.list(st.tasklists[0].id, { showCompleted: true, maxResults: 20 });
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
      return 'Сервис добавлен, но Cloud-проект не настроен: Сервисы → Tasks API → Configure.';
    }
    if (/is not defined/i.test(e)) {
      return 'Advanced Service «Tasks» не добавлен: Сервисы → Tasks API → Добавить.';
    }
    if (/permission|scope|недостаточно прав/i.test(e)) {
      return 'Нет права на Tasks: авторизовать доступ заново и разрешить Tasks.';
    }
    if (/quota|rate limit/i.test(e)) {
      return 'Квота/лимит Tasks API — повторить позже.';
    }
    return 'Ошибка сервиса в поле error.';
  }
  if (!st.tasklists.length) return 'Tasklists.list не вернул ни одного списка задач.';
  if (st.probe && st.probe.error) return 'Ошибка пробного вызова: см. probe.error.';
  if (st.probe && st.probe.items === 0) return 'В списках нет задач.';
  if (st.probe && st.probe.withDue === 0) return 'Задачи есть, но без дедлайна — в выдачу не попадают.';
  if (st.items === 0) return 'Фильтр дат вернул 0 — проверьте диапазон (см. probe).';
  if (st.dueInRange === 0) return 'Задачи с дедлайнами есть, но ни одного в диапазоне.';
  return 'Задачи в диапазоне есть: ' + st.dueInRange + ' — всё работает.';
}

function isoDay_(d) {
  return Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
}

function utcIso_(d) {
  return Utilities.formatDate(d, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
```

## 2. Пошаговая инструкция (точные кнопки)

1. Открыть <https://script.google.com> (аккаунт владельца) → слева «**Новый
   проект**» (кнопка «+») → проект называется, например, `calendar_api`.
2. В редакторе выделить всё в `Code.gs` (Ctrl+A), вставить код выше, **Ctrl+S**.
3. Кнопка «**Развернуть**» справа вверху → «**Новое развёртывание**» → у значка
   шестерёнки «**Выбрать тип**» → «**Веб-приложение**»:
   - Описание: `calendar_api`
   - **Выполнять от:** «Моего имени»
   - **Доступ:** «Любой, у кого есть ссылка»
   → кнопка «**Развернуть**».
4. Первый запуск попросит доступ: «Авторизация доступа» → «Просмотр разрешений»
   → выбрать аккаунт → «**Дополнительно**» → «**Перейти к (небезопасно)**»
   (Google так пишет про скрипты, которые написал сам владелец) → «**Разрешить**»
   (доступ к календарю).
5. «**Скопировать URL**» (вида `https://script.google.com/macros/s/.../exec`).
   Отправить его агенту — он добавит в `.env` строку
   `CALENDAR_API_URL=<ваш URL>` (значение не светить в отчётах/git/логах).
6. Проверка в браузере: открыть `<URL>?from=2026-11-15&to=2026-11-24` — должен
   вернуться JSON-массив событий.

**При правке кода** (URL не изменится): «Развернуть» → «Управление
развёртываниями» → карандаш ✏️ → «Версия»: «Новая» → «Развернуть».
Код правится из репозитория: `tools\Code.gs` → (clasp) `clasp.cmd push` из
`tools\apps-script\` → та же «Новая» версия развёртывания (см. раздел 5,
«Как обновляется код»).

## 3. Что делает дальше клиент

- `tools/calendar_api.ps1` читает `CALENDAR_API_URL` из окружения или `.env`,
  шлёт `?from=&to=` (диапазон — даты CSV), считает записи новые/старые по дням
  и обновляет колонки CSV (схема та же, что у `calendar_stats.ps1`).
- Если `CALENDAR_API_URL` пуст или запрос упал — клиент сам падает на текущий
  ICS-парсинг (`calendar_stats.ps1`), заливка не ломается.
- Для локальных тестов вместо URL можно указать путь к JSON-файлу
  (или `file://...`) — клиент прочитает его без HTTP.

## 4. Задачи (Google Tasks)

События календаря и задачи Google Tasks отдаются **одним ответом** (задачи —
с `kind:"task"`, см. формат выше); клиент `calendar_api.ps1` уже их понимает
и показывает в логе отдельным счётчиком. Правила: в колонки
`записи_новые`/`записи_старые` идут **только события** (сеансы клиентов) —
задачи даже с пометкой «новый/старый» не считаются; отдаются задачи
**с дедлайном в диапазоне** — открытые и выполненные (у каждой свой
`status`), без дедлайна — мимо.

Пререквизит (уже выполнен): в проекте Apps Script включён Advanced Service
**Tasks API** (Сервисы → Tasks API → Добавить) — в коде используется
`Tasks.Tasklists.list` / `Tasks.Tasks.list`.

**2 шага после правки кода (URL не изменится):**

1. **Вставить** код из раздела 1 целиком в `Code.gs` (Ctrl+A → вставка) → **Ctrl+S**.
2. «**Развернуть**» справа вверху → «**Управление развёртываниями**» → карандаш ✏️
   у действующего развёртывания → «Версия»: «**Новая**» → «**Развернуть**»
   (это обновит версию; «Новое развёртывание» — только если URL нужен новый).

Проверка: открыть `<URL>?from=2026-11-15&to=2026-11-24` — в JSON есть объекты
с `"kind":"task"` (или их нет, если задач с дедлайнами в диапазоне нет).
Если сервис Tasks вдруг отключили — ответ просто без задач, события и залитка
работают как раньше.

## 5. Запись событий (POST) — создание, перенос, удаление

Раньше скрипт только читал календарь; теперь POST умеет **создавать**,
**обновлять** (перенести время/сменить название) и **удалять** события.
HTTP всегда 200 — судить по полю `ok`.

### Действие `action`

| `action` | что делает | тело запроса |
|---|---|---|
| `create` (или **без** `action` — обратная совместимость) | создаёт событие/серию | `title`, `date`, `time`, `durationMin`, `daily?`, `endDate?` |
| `update` | меняет **только явно переданные** поля: `title` / `date` / `time` / `durationMin` | `action`, цель + переданные поля |
| `delete` | удаляет **одно** событие | `action`, цель |

**Цель операции (update/delete)** — ровно одно из:

- `id` — iCalUID из выдачи GET (поле `id` у событий) — основной способ;
- точный тройник `title` + `date` + `time`: точное равенство названия и времени
  начала, подстрочные совпадения не принимаются. При 0 совпадений —
  `ok:false` «не найдено»; при >1 — `ok:false` с числом найденных и просьбой
  указать `id` («первый попавшийся» никогда не выбирается). Диапазонного и
  массового удаления в API нет: один вызов = максимум одно событие.

Примеры запросов:

```
POST <URL>?token=<ТОКЕН>
Content-Type: application/json

{"title":"Прогулка с собакой","date":"2026-12-04","time":"18:00","durationMin":60,"daily":true,"endDate":"2026-12-31"}
{"action":"update","id":"...","time":"15:30"}
{"action":"update","id":"...","title":"...","date":"2026-12-06","durationMin":45}
{"action":"delete","id":"..."}
```

- Поля create: `title` — название; `date` — yyyy-MM-dd (день начала); `time` —
  HH:mm, время Asia/Krasnoyarsk; `durationMin` — минуты 1–1440; `daily` —
  `true`/`false` (ежедневная серия); `endDate` — yyyy-MM-dd, последний день
  серии (включительно, только при `daily:true`; без него серия бессрочная).
- update: неуказанные поля не меняются — без `date`/`time` начало события
  прежнее, без `durationMin` — длительность (`end − start`) прежняя;
  `daily`/`endDate` в update не действуют.
- Ответ: `{"ok":true,"id":"..."}` — операция выполнена; `{"ok":false,"error":"..."}`
  — живая причина (валидация поля / «неверный токен» / «не найдено» / ошибка
  календаря).
- Чтение (`?from=&to=`) работает как раньше, без токена.
- **Правило тестов (владелец):** любые проверки записи/переноса/удаления —
  только на тест-событии с названием, начинающимся на `тест-qa`
  (создал → перенёс → удалил; после тестов в выгрузке следов `тест-qa`
  не остаётся). Реальные события (записи клиентов) не трогать.

### Клиент с ПК: `tools\calendar_write.ps1`

```powershell
.\tools\calendar_write.ps1 -Title 'x' -Date 2026-12-06 -Time 10:00          # create (как раньше, без -Action)
.\tools\calendar_write.ps1 -Action Update -Id '<id>' [-Title 'x'] [-Date 2026-12-06 -Time 15:30] [-DurationMin 45]
.\tools\calendar_write.ps1 -Action Delete -Id '<id>'
```

- Exit-коды единообразны для create/update/delete: `0` — успех, `1` — сетевая
  или календарная ошибка (`ok:false`), `2` — конфиг/валидация (проверяется
  до сети).
- Лог — одна строка, **без названия события и без токена** (в названиях бывают
  имена клиентов).

**Токен (настраивается один раз):**

1. Придумай секретную строку (≥16 символов) — это и есть токен.
2. В коде раздела 1 найди `ВСТАВЬТЕ_СЕКРЕТНЫЙ_ТОКЕН` и замени на неё (если
   не менял при первой вставке).
3. Положи дубль в `.env` строкой `CALENDAR_API_TOKEN=<токен>` — добавить может
   агент (пришли ему токен) или владелец сам. Значение не светить:
   не писать в отчёты, git, логи и чаты.

**2 шага после вставки кода/замены токена (URL не изменится):**

1. **Вставить** обновлённый `Code.gs` целиком (Ctrl+A → вставка; заглушку
   токена заменить) → **Ctrl+S**.
2. «**Развернуть**» справа вверху → «**Управление развёртываниями**» → карандаш
   ✏️ у действующего развёртывания → «Версия»: «**Новая**» → «**Развернуть**».

Проверка (по желанию): `.\tools\calendar_write.ps1 -Title 'тест-qa-проверка'
-Date <сегодня> -Time 23:50 -DurationMin 1` → строка `OK: событие создано id=...`
(тест-событие потом удалить: `-Action Delete -Id '<id>'` — так же проверяется
удаление). Либо просто дождаться первого запроса менеджера.

Клиент записи/переноса/удаления — `tools\calendar_write.ps1`: URL и токен берёт
из `.env`, шлёт POST с JSON-телом, печатает одну строку лога (без названия
события — в названиях бывают имена клиентов).

**Как обновляется код (clasp, настроен на ПК):** правки заливаются из
`tools\apps-script\` командой `clasp.cmd push`, затем обязательно «Развернуть» →
«Управление развёртываниями» → ✏️ → «Версия»: «**Новая**» → «**Развернуть**»
(без новой версии веб-приложение продолжает отдавать старый код). Исходник в
`tools\apps-script\Без названия.js` содержит реальный токен — **не коммитить**;
канон для репозитория — `tools\Code.gs` (синхронизация блока в этом файле:
`node tools/sync_apps_script_md.js`).

## 6. Задачи Google Tasks (POST) — create_task / update_task / delete_task

Тот же POST и тот же токен, что у событий (раздел 5); HTTP всегда 200 — судить
по полю `ok`.

| `action` | что делает | тело запроса |
|---|---|---|
| `create_task` | создаёт задачу | `title` (обяз.), `notes?`, `due?` (yyyy-MM-dd), `tasklist?` |
| `update_task` | меняет **только явно переданные** поля | `action`, `id` (обяз.), `title?` / `notes?` / `due?` |
| `delete_task` | удаляет задачу | `action`, `id` (обяз.), `tasklist?` |

Примеры запросов:

```
POST <URL>?token=<ТОКЕН>
Content-Type: application/json

{"action":"create_task","title":"написать Сергею","notes":"текст","due":"2026-12-13"}
{"action":"update_task","id":"...","due":"2026-12-20"}
{"action":"delete_task","id":"..."}
```

- `due` — yyyy-MM-dd (дедлайн-день); в `update_task` пустая строка `due:""` —
  **убрать** дедлайн.
- `tasklist` — id списка задач; по умолчанию `@default` (список по умолчанию).
- Ответ: `{"ok":true,"id":"..."}` (id задачи) или `{"ok":false,"error":"..."}`.
- **id возвращается только `create_task`** — в чтении (`?from=&to=`) задачи id не
  отдаются (решение F8.1); для update/delete сохраняйте id из create_task.
- Задачи с дедлайнами попадают в план тем же массивом, что и раньше
  (`kind:"task"`, `start` = дедлайн дня), без изменений формата.
- Правило тестов (владелец) действует и тут: проверки записи — только на
  задачах с названием `тест-qa*` (создал → обновил → удалил).

## 7. Таблицы и документы (POST) — sheet_* / doc_* / file_trash

Тот же POST и тот же токен, что у событий (раздел 5) — **все действия ниже
требуют токен**, включая чтение таблиц/документов. HTTP всегда 200 — судить
по полю `ok`.

| `action` | что делает | тело запроса | ответ |
|---|---|---|---|
| `sheet_create` | создаёт новую таблицу | `title?` (по умолчанию `тест-qa`) | `id`, `url` |
| `sheet_read` | читает строки таблицы | `spreadsheetId` (обяз.), `sheetName?`, `range?` | `values` (массив строк), `rows`, `cols`, `sheetName`, `range` |
| `sheet_append` | дописывает строки в конец листа | `spreadsheetId`, `rows` (обяз. — массив массивов), `sheetName?` (по умолчанию первый лист) | `appendedRows`, `startRow`, `endRow`, `sheetName` |
| `sheet_write` | записывает массив в диапазон | `spreadsheetId`, `range` (обяз.), `values` (обяз.), `sheetName?` | `updatedRows`, `updatedColumns`, `updatedCells`, `range`, `sheetName` |
| `sheet_clear` | очищает содержимое (без форматирования) | `spreadsheetId`, `sheetName?` (весь лист) и/или `range?` | `range`, `sheetName` |
| `sheet_delete_rows` | удаляет строки целиком (сдвиг вверх) | `spreadsheetId`, `rows` (обяз. — номера строк 1-based), `sheetName?` | `deleted`, `rows`, `sheetName` |
| `doc_create` | создаёт документ | `title`, `text?` (сразу в конец) | `id`, `url`, `chars` |
| `doc_read` | читает текст документа | `documentId` | `text`, `chars`, `title` |
| `doc_append` | дописывает абзац в конец | `documentId`, `text` (непустая строка) | `chars`, `title` |
| `file_trash` | перемещает файл в корзину Drive | `fileId` | `trashed:true` |

Примеры запросов:

```
POST <URL>?token=<ТОКЕН>
Content-Type: application/json

{"action":"sheet_create","title":"тест-qa таблица"}
{"action":"sheet_append","spreadsheetId":"...","rows":[["№","Задача"],["1","сделать"]]}
{"action":"sheet_read","spreadsheetId":"...","sheetName":"Лист1","range":"A1:D10"}
{"action":"sheet_write","spreadsheetId":"...","range":"Лист1!C2","values":[["готово"]]}
{"action":"sheet_clear","spreadsheetId":"..."}
{"action":"sheet_delete_rows","spreadsheetId":"...","rows":[3,7,8]}
{"action":"doc_create","title":"смета","text":"первая строка"}
{"action":"doc_read","documentId":"..."}
{"action":"doc_append","documentId":"...","text":"вторая строка"}
{"action":"file_trash","fileId":"..."}
```

**Правила range/sheetName:**

- `sheetName` — имя листа; не указан → первый лист таблицы.
- `range` — A1-нотация: `A1:D10` (только **вместе** с `sheetName`) либо
  `Лист1!A1:D10` (самостоятельно, без `sheetName`). Неполное сочетание →
  `ok:false` с подсказкой (активный лист выбирать не будем — это неочевидно).
- `sheet_append` сам находит первую свободную строку (`getLastRow()+1`);
  короткие строки дополняются пустыми ячейками.
- `sheet_write` отказывает, если `range` меньше массива `values`
  (не заливает за границы).
- `sheet_clear` очищает **содержимое** (значения), форматирование не трогает.
- `sheet_delete_rows` удаляет строки **целиком** (сдвиг вверх): номера — до
  удаления, порядок любой, дубли схлопываются; удаление идёт снизу вверх,
  поэтому соседние ячейки, формулы и форматирование не меняются. Использовать
  для уборки пустых строк вместо перезаписи (перезапись превращает даты в
  текст).

**Ошибки** — как у остальных действий: `{"ok":false,"error":"..."}` —
валидация (нет id/rows/range, лист не найден, неверный A1) либо живая причина
Google (`ошибка Sheets: …` / `ошибка Docs: …` / `ошибка Drive: …`).

**Авторизация (один раз, блокер на новых scope):** после добавления этих
действий владельцу нужно авторизовать новые доступы (Docs/Sheets/Drive) —
открыть проект в <https://script.google.com> → «Выполнить» (любая функция,
например `doGet`) → «Авторизовать доступ» → «Дополнительно» → «Перейти к
(небезопасно)» → «Разрешить». Без этого новые действия отвечают
`ok:false` с текстом про требуемые разрешения (`…/auth/spreadsheets`,
`…/auth/documents`), чтение календаря и запись событий/задач при этом
работают как раньше.

**Правило тестов (владелец)** действует и тут: любые проверки — только на
тест-артефактах `тест-qa*` (создал → проверил → **удалил** через
`file_trash`); чужие/боевые таблицы и документы не трогать. Живой прогон —
`tools\smoke_google_api.ps1` (покрывает sheet_*/doc_*/file_trash + регресс
событий и задач; токен/URL берёт из `.env`, значения не печатает).
