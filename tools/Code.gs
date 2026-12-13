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
 *   {action:"sheet_delete_rows", spreadsheetId, rows:[1..n], sheetName?} → {ok:true, deleted, rows}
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
    if (action === 'sheet_delete_rows') return sheetDeleteRows_(b);
    if (action === 'doc_create') return docCreate_(b);
    if (action === 'doc_read') return docRead_(b);
    if (action === 'doc_append') return docAppend_(b);
    if (action === 'file_trash') return fileTrash_(b);
    if (action !== 'create') {
      return json_({ ok: false, error: 'неизвестное action "' + String(b && b.action) + '" — допустимы create, update, delete, create_task, update_task, delete_task, sheet_create, sheet_read, sheet_append, sheet_write, sheet_clear, sheet_delete_rows, doc_create, doc_read, doc_append, file_trash' });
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
// sheet_clear / sheet_delete_rows + file_trash ===============================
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

// Удаление строк целиком (сдвиг вверх): rows — номера строк 1-based, порядок
// любой, дубли схлопываются. Удаляются СНИЗУ ВВЕРХ, чтобы номера не сдвигались.
// Ячейки соседних строк не трогаются (формулы/форматирование сохраняются) —
// поэтому для «уборки пустых строк» используется это действие, а не перезапись.
function sheetDeleteRows_(b) {
  var id = strId_(b, 'spreadsheetId', 'id таблицы');
  if (!id.ok) return json_(id);
  if (!Array.isArray(b.rows) || b.rows.length === 0) {
    return json_({ ok: false, error: 'нет rows (непустой массив номеров строк, 1-based)' });
  }
  var nums = [], seen = {};
  for (var i = 0; i < b.rows.length; i++) {
    var n = Number(b.rows[i]);
    if (!n || n !== Math.floor(n) || n < 1) {
      return json_({ ok: false, error: 'rows[' + i + '] — не номер строки (целое >= 1)' });
    }
    if (!seen[n]) { seen[n] = true; nums.push(n); }
  }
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
    var last = sheet.getLastRow();
    for (var j = 0; j < nums.length; j++) {
      if (nums[j] > last) {
        return json_({ ok: false, error: 'строка ' + nums[j] + ' больше последней строки (' + last + ')' });
      }
    }
    var desc = nums.slice().sort(function (x, y) { return y - x; });
    for (var k = 0; k < desc.length; k++) {
      sheet.deleteRow(desc[k]);
    }
    var asc = nums.slice().sort(function (x, y) { return x - y; });
    return json_({ ok: true, deleted: asc.length, rows: asc, sheetName: sheet.getName() });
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
