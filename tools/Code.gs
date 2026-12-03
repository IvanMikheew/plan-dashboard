/**
 * calendar_api — события Google Calendar + задачи Google Tasks как JSON
 * для plan-dashboard. GET <url>?from=yyyy-MM-dd&to=yyyy-MM-dd
 * → [{summary, start, end, allDay, marked, kind?}]  (marked: "new" | "old" | null)
 * Задачи: kind:"task", start = дедлайн (date), allDay:true, status:"needsAction"
 * (выполненные completed в выдачу не входят).
 * Advanced Service «Tasks» (Сервисы → Tasks API); сбой Tasks не ломает события.
 * URL секретный (как ICS): не писать в отчёты/git/логи.
 * Развёртывание — см. пошаговую инструкцию ниже (apps_script_setup.md).
 */
function doGet(e) {
  var p = (e && e.parameter) || {};
  var from = String(p.from || '');
  var to = String(p.to || '');
  var re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from) || !re.test(to)) {
    return json_({ error: 'нужны from и to в формате yyyy-MM-dd' });
  }
  if (to < from) return json_({ error: 'to раньше from' });

  // Границы: from 00:00 … (to+1 сутки) 00:00 по Asia/Krasnoyarsk (UTC+7).
  var start = new Date(from + 'T00:00:00+07:00');
  var end = new Date(new Date(to + 'T00:00:00+07:00').getTime() + 86400000);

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

// Задачи из всех списков Tasks (Advanced Service «Tasks»).
// Только открытые (не completed) с дедлайнами в [start, end); без дедлайна — нет.
function tasks_(start, end) {
  var res = [];
  try {
    var lists = Tasks.Tasklists.list().items || [];
    for (var li = 0; li < lists.length; li++) {
      var token = '';
      for (var pg = 0; pg < 10; pg++) {          // защита от бесконечной пагинации
        var opt = {
          showCompleted: false,                  // выполненные задачи не нужны
          dueMin: start.toISOString(),
          dueMax: end.toISOString(),
          maxResults: 100
        };
        if (token) opt.pageToken = token;
        var r = Tasks.Tasks.list(lists[li].id, opt);
        var items = r.items || [];
        for (var i = 0; i < items.length; i++) {
          var t = items[i];
          if (!t.due || t.deleted) continue;      // без дедлайна — не включаем
          if (t.status === 'completed') continue; // страховка: выполненные — мимо
          var d = new Date(t.due);
          if (isNaN(d.getTime()) || d < start || d >= end) continue;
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
    // Tasks API не включён / квота / ошибка — отдаём только события.
  }
  return res;
}

// Date → ISO-8601 UTC, независимо от часового пояса проекта скрипта
function utcIso_(d) {
  return Utilities.formatDate(d, 'UTC', "yyyy-MM-dd'T'HH:mm:ss'Z'");
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}
