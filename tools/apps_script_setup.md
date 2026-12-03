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

```javascript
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
