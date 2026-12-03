# Google Apps Script → веб-API календаря (без Google Cloud)

Вместо скачивания всего ICS-файла клиент `calendar_api.ps1` запрашивает только
нужный диапазон дат у веб-приложения Google Apps Script. Ссылка — секрет
(как текущая ICS): не писать в отчёты, git, логи и чаты.

Формат ответа (GET `?from=yyyy-MM-dd&to=yyyy-MM-dd`):

```json
[
 {"summary":"...","start":"2026-11-16T08:30:00.000Z","end":"2026-11-16T09:30:00.000Z","allDay":false,"marked":"new"},
 {"summary":"задача","start":"2026-11-18T00:00:00.000Z","allDay":true,"marked":null,"kind":"task","status":"needsAction"}
]
```

- `start`/`end` — ISO-8601 в UTC; клиент переводит в Asia/Krasnoyarsk (UTC+7).
- `marked` — `"new"` (в названии «новый/новая/новые»), `"old"` («старый/старая/старые»),
  иначе `null`. Регистр не важен; если слово «старый» и «новый» вместе — `"old"`
  (как в ICS-парсере).
- **Задачи Google Tasks** — поля `kind:"task"` (поля `end` нет, `start` = дедлайн,
  `allDay:true`, `status:"needsAction"`). Отдаются только **открытые** задачи:
  выполненные (`completed`) и без дедлайна не включаются. Задачи в колонки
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
задачи даже с пометкой «новый/старый» не считаются; отдаются только
**открытые** задачи (выполненные и без дедлайна — мимо).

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

## 5. Запись событий (POST) — менеджер добавляет события

Раньше скрипт только читал календарь; теперь умеет и **создавать** события
(например, «Прогулка с собакой» ежедневно 18:00–19:00). Формат запроса:

```
POST <URL>?token=<ТОКЕН>
Content-Type: application/json

{"title":"Прогулка с собакой","date":"2026-12-04","time":"18:00","durationMin":60,"daily":true,"endDate":"2026-12-31"}
```

- Поля: `title` — название; `date` — yyyy-MM-dd (день начала); `time` — HH:mm,
  время Asia/Krasnoyarsk; `durationMin` — минуты 1–1440; `daily` — `true`/
  `false` (ежедневная серия); `endDate` — yyyy-MM-dd, последний день серии
  (включительно, только при `daily:true`; без него серия бессрочная).
- Ответ: `{"ok":true,"id":"..."}` — событие создано; `{"ok":false,"error":"..."}`
  — живая причина (валидация поля / токен / ошибка календаря). HTTP всегда 200 —
  судить по полю `ok`.
- Чтение (`?from=&to=`) работает как раньше, без токена.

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

Проверка (по желанию): `.\tools\calendar_write.ps1 -Title "Тест" -Date <сегодня>
-Time 23:50 -DurationMin 1` → строка `OK: событие создано id=...` (событие «Тест»
потом удалить в календаре). Либо просто дождаться первого запроса менеджера.

Клиент записи — `tools\calendar_write.ps1`: URL и токен берёт из `.env`, шлёт
POST с JSON-телом, печатает одну строку лога (без названия события — в названиях
бывают имена клиентов).
