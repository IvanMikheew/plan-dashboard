# plan-dashboard — план за паролем (GitHub Pages)

Публичная страница, где лежит **зашифрованный план владельца**. Ссылку может открыть
любой, но видит только окно с паролем: без пароля содержимое не расшифровать.

- Репозиторий: <https://github.com/IvanMikheew/plan-dashboard>
- Страница (GitHub Pages): <https://ivanmikheew.github.io/plan-dashboard/>

## Как это работает

1. `data/plan.enc` — зашифрованный markdown-план. Файл публичный, но бесполезный без пароля.
2. `index.html` — страница с полем пароля. Пароль вводит только владелец; он нигде не хранится
   (не в репозитории, не в `.env`, не в localStorage). Расшифровка идёт в браузере через WebCrypto.
3. `tools/sync_plan.ps1` — автозаливка: шифрует локальный `ПЛАН.md` и коммитит
   `data/plan.enc` в репозиторий через GitHub API.

## Как обновить план

Нужны: Windows PowerShell, Node.js 18+, токен GitHub (`GITHUB_TOKEN`) в `.env`.

```powershell
cd C:\Users\user\Desktop\opencode\plan-dashboard
$env:PLAN_PASSWORD = '...'          # пароль владелец вводит сам в своей сессии
.\tools\sync_plan.ps1               # шифрует ПЛАН.md → коммитит data/plan.enc
```

- Пароль передаётся **только** переменной окружения `PLAN_PASSWORD` — не аргументом, не файлом.
- Путь к плану по умолчанию: `C:\Users\user\Desktop\ПЛАН.md` (параметр `-PlanPath`, если другой).
- Смена пароля = просто запустить `sync_plan.ps1` заново с новым `PLAN_PASSWORD`
  (старый пароль перестаёт открывать страницу).
- GitHub Pages собирает обновление 1–2 минуты.

## Формат данных (контракт с дизайнером UI)

`data/plan.enc` — текстовый файл, содержимое: `base64` байтов

```
16 байт: salt   (случайная соль, на каждое шифрование своя)
12 байт: IV     (случайный вектор, на каждое шифрование свой)
N байт : ciphertext ‖ 16 байт auth-tag   (AES-256-GCM)
```

- Ключ: `PBKDF2-HMAC-SHA256(password, salt, 200000 итераций, 32 байта)`.
- Открытый текст: UTF-8 markdown.
- Расшифровка в браузере: WebCrypto (`deriveKey` PBKDF2 → `decrypt` AES-GCM),
  при неверном пароле `decrypt` бросает исключение → показывать «Неверный пароль».
- Расшифрованный markdown рендерится в `<div id="content">`.
- Кэширование расшифрованного текста запрещено (localStorage — нельзя; максимум —
  память страницы или sessionStorage с автоочисткой).

Этот формат закреплён в `index.html` (комментарий «КОНТРАКТ С ДИЗАЙНЕРОМ») и в
`tools/crypt.js`. Менять формат = ломать и страницу, и заливку одновременно.

## Статистика Авито (avito.html)

Вторая страница того же дашборда: **авито-метрики за период** за тем же паролем.

- `avito.html` — страница (**v2**): блок «Успеваемость к цели», фильтр периода,
  строка-вывод (тренд), 9 KPI-плашек с меткой периода и 7-дневной строкой
  «за 7 дней: X · к прошлой нед. ±Y%», график (чистый canvas) по окну фильтра,
  таблица по дням с пагинацией по 31 строке (колонки записей новых/старых —
  редактируемые ячейки, колонка «К→З»). Ссылка «← План» внизу;
  в `index.html` — ссылка «Статистика Авито».
- `data/avito.enc` — зашифрованные данные: JSON `{updated, rows[], edits[]}`
  (rows — из `отчёты\статистика-авито.csv`, включая `bookingsOld`/`bookingsNew`,
  edits — даты из `журнал-изменений.md`).
- `tools/sync_avito.ps1` — шифрует CSV → `data/avito.enc` **тем же паролем** (`PLAN_PASSWORD`)
  и коммитит через GitHub API. Перед шифрованием запускает `tools/calendar_api.ps1`
  (свежие записи из Google Calendar по пометкам «новый»/«старый» в событиях и
  задач Google Tasks: веб-API Apps Script — `CALENDAR_API_URL` в `.env`, см.
  `tools/apps_script_setup.md` (задачи — раздел «Задачи»);
  если URL не задан или запрос упал — автоматический фолбэк на ICS
  `CALENDAR_ICS_URL`, ошибка календаря не прерывает заливку).
  Флаг `-LocalOnly` — записать файл локально без коммита.

Как обновить статистику (нужны PowerShell, Node.js 18+, `GITHUB_TOKEN` в `.env`):

```powershell
cd C:\Users\user\Desktop\opencode\plan-dashboard
$env:PLAN_PASSWORD = '...'          # тот же пароль, что у плана
.\tools\sync_avito.ps1               # CSV → JSON → шифр → коммит data/avito.enc
```

Путь к CSV по умолчанию: `C:\Users\user\Desktop\opencode\отчёты\статистика-авито.csv`
(параметр `-CsvPath`). Переход «План ⇄ Статистика» в одной вкладке — авто-вход
(общий ключ sessionStorage).

### Дашборд v2: фильтры, пагинация, окна KPI, цель (2026-11-26)

- **Фильтр периода** (под шапкой): «Всё время» (дефолт) | «7 дней» | «Месяц»
  (скользящие 30 полных дней) | «Период…» (два поля дат + «Применить»).
  Управляет KPI, трендом, графиком и таблицей; всё считается из уже
  расшифрованного массива в памяти — **без повторных fetch/decrypt**. Валидация
  «от ≤ до», обрезка границами данных, пустое пересечение → «Нет данных за
  период». Смена фильтра возвращает таблицу на страницу 1. Логика — единое
  `state.range` + один `applyRange()` (ADR-0002).
- **Окна KPI** (ADR-0001): якорь = min(последняя дата данных, вчера); «7 дней»
  = `[якорь−6 … якорь]`, «прошлая неделя» = `[якорь−13 … якорь−7]`. Окна по
  **календарным датам**: день без строки = вклад 0, пропуски не сдвигают
  границы (никаких `slice(-7)`). Под значением плашки — метка периода
  («за 7 дней» / «за 30 дней» / «за всё время (N дн.)» / «ДД.ММ–ДД.ММ»),
  ниже — «за 7 дней: X · к прошлой нед. ±Y%» (дельта только когда прошлое
  окно целиком покрыто данными).
- **Пагинация** (ADR-0003): 31 строка на страницу, контролы «← Назад /
  Стр. X из Y / Вперёд →» под таблицей (disabled на краях). В DOM — только
  текущая страница. Правка ячейки на любой странице обновляет строку и KPI
  точечно, страница и скролл не меняются.
- **График** (ADR-0004): окно = период фильтра; ≤90 дней — дневные столбцы и
  линии SMA7; >90 дней — ISO-недели Пн–Вс (столбцы = суммы просмотров за
  неделю, линии = доли `views/impressions` и `contacts/views` за неделю, SMA
  не рисуется, подписи X — даты начала недель); пунктиры правок — только
  внутри диапазона; перерисовка при ресайзе — throttle 150 мс + хвост.
- **Блок «Успеваемость к цели»** (ADR-0006): первый блок контента, выше KPI.
  Конфиг цели — константой в одном месте: **`GOAL = { views: 475, days: 14 }`**
  в `avito.html` (комментарий «БЛОК „УСПЕВАЕМОСТЬ К ЦЕЛИ“») — менять числа, не
  логику; правка цели из UI вне scope. Окно = активный период фильтра
  («Всё время» = последние 14 полных дней), цель окна = 475 × длина_окна/14,
  темп = Σпросмотров × 7/длина_окна, прогноз = темп × 2 (за 2 недели);
  прогноз ≥ 475 → зелёное «Успеваем», иначе красное «Не успеваем»;
  <2 дней данных в окне → «—» и серый «нет данных».
- **Конверсия «Контакт → запись»** (ADR-0007, решение владельца): только по
  **НОВЫМ** записям — `записи_новые ÷ контакты` по дате брони; в колонке
  «К→З» таблицы — `записи_новые_дня ÷ контакты_дня`; пусто/0 → «—». Старые
  клиенты (возвраты) в конверсию не входят.
- **Швы под будущий переезд** (ADR-0005): доступ к данным — модуль
  `DataLoader.load()` (сейчас fetch + WebCrypto), ручные значения —
  `ManualStore` (сейчас localStorage `avito_manual_v1`, ключ и формат не
  менять — потеря данных). Переезд на PHP/MySQL = заменить тела этих двух
  модулей, рендер не трогается. **Крипто-контракт** (PBKDF2-HMAC-SHA256
  200 000 итераций → AES-256-GCM, `data/avito.enc`, сессия `plan_pw_v1`) —
  НЕ менять.
- **Тесты приёмки**: `tests/harness.html` + синтетические фикстуры
  `tests/fixture.js` (888/1 967 показов, темп 103/нед — реальных данных
  владельца в тестах нет). Прогон:

  ```powershell
  cd C:\Users\user\Desktop\opencode\plan-dashboard
  python -m http.server 8077                       # сервер файлов для страницы
  powershell -NoProfile -ExecutionPolicy Bypass -File tests\run_harness.ps1
  ```

  Скрипт сам генерирует синтетический `tests/test.enc` (пароль тестовый,
  не секрет), поднимает endpoint отчёта на `127.0.0.1:8078` и запускает
  headless Chrome; итог — `tests/last-report.json` (`PASS=/FAIL=`). Нужны
  Chrome и Node.js; `tests/last-report.json`, `tests/test.enc` в git не идут.

### Ручные значения записей (localStorage)

- Ячейки «Записи новые»/«Записи старые» в таблице по дням — поля ввода
  (`inputmode="numeric"`, только цифры), предзаполнены данными сервера;
  колонка «Записи» = авто-сумма новых+старых, пересчёт мгновенный при вводе.
  Изменённые ячейки подсвечены оранжевым.
- Форма «+ Запись» над таблицей: **дата брони** (обязательна, по умолчанию
  сегодня) · **дата сеанса** (необязательна — можно оставить пустым) ·
  количество · тумблер новый/старый.
- Хранение: `localStorage` этого браузера, ключ `avito_manual_v1` (имя с
  версией формата), поверх серверных данных. Кнопка «Сбросить ручные значения»
  возвращает данные сервера. Плашка на странице: «Ручные значения хранятся в
  этом браузере». Пока что — локально; позже перенесётся в CRM.

### Правило дат (важно для конверсий)

- **Дата брони ≠ дата сеанса.** KPI «Контакт → запись» (НОВЫЕ записи ÷
  контакты за период — ADR-0007) считается **по дате брони** — в том числе
  записи, добавленные через «+ Запись», у которых дата сеанса выпадает из
  периода.
- Строка таблицы = **дата сеанса**, если указана, иначе дата брони; колонка «К→З»
  в строке — `записи_новые_дня ÷ контакты_дня` по данным этой строки
  (даты брони у серверных строк нет).
- Серверные `rows` формирует календарь **по дате сеанса**: записи на сеансы вне
  периода в них не видны — вносите их через «+ Запись» с датой брони.
- В будущей CRM у записи будут **обе даты**; на границе периода KPI «Контакт →
  запись» (по дате брони) и суммы по строкам таблицы (по дате сеанса) могут
  слегка расходиться — это ожидаемо.

## Структура репозитория

```
index.html          — страница плана с парольным экраном
avito.html          — страница статистики Авито (тот же пароль/контракт)
ideas.html          — единый список идей + план дня (ТЗ tz-two-entries, двухуровневые ключи)
exercises.html      — «База упражнений»: каталог 1324 упр. с GIF (ленивая загрузка)
ex.html             — ПУБЛИЧНАЯ страница одного упражнения ex.html?id=XXXX (без пароля)
exercises-open.json — открытый JSON упражнений (данные ex.html: id/ru/en/body/eq/muscles/instr)
data/plan.enc       — зашифрованный план (генерируется sync_plan.ps1)
data/avito.enc      — зашифрованная статистика Авито (генерируется sync_avito.ps1)
data/exercises.enc  — каталог упражнений, шифр. CONTENT_ENC_KEY (build_exercises.py)
exercises-media/    — GIF упражнений, каждая {id}.gif (ОТКРЫТАЯ библиотека, общая
                      для exercises.html и ex.html; .gif.enc удалены — медиа публичные)
data/store.enc      — снимок единого хранилища (идей/плана), шифр. CONTENT_ENC_KEY (ботовая публикация)
data/kek.enc        — CONTENT_ENC_KEY под паролем сайта (создаётся на ПК; ротация — README «Секреты»)
tools/crypt.js      — шифрование/расшифровка (Node, без зависимостей; --key-env для ключевых переменных)
tools/sync_plan.ps1 — автозаливка плана в репозиторий (после неё — вызов бэкапа)
tools/backup_pc.ps1 — бэкап файлов ПК в репо IvanMikheew/backups (<дата>/pc/, включая data/*.jsonl)
tools/backup_server.sh — серверный бэкап (на VPS лежит в /opt/mentor/tools/; включает data/*.jsonl)
tools/sync_check.ps1 — pull свежих данных сервера + merge журналов хранилища (merge_sync.py)
tools/sync_check.sh  — серверный pull + merge pc/data -> /opt/mentor/data (cron 15 мин)
tools/sync_avito.ps1— автозаливка статистики Авито в репозиторий
tools/build_exercises.py — сборка каталога упражнений + шифрование гиф (crypt.js --key-env)
tools/sync_exercises.ps1 — сборка «Базы упражнений» + git add/commit/push (-LocalOnly)
tools/calendar_stats.ps1 — записи из Google Calendar → колонки CSV (записи новые/старые), ICS-парсинг
tools/calendar_api.ps1 — то же через веб-API Apps Script (CALENDAR_API_URL), фолбэк на ICS; сюда же приходят задачи Google Tasks (kind=task)
tools/calendar_write.ps1 — создание события в календарь: POST doPost (URL + токен CALENDAR_API_TOKEN из .env), одна строка лога
tools/Code.gs          — код Apps Script (события календаря + задачи Tasks + запись событий и задач по токену: create/update/delete + create_task/update_task/delete_task), копипаст в редактор Google
tools/apps_script_setup.md — код Apps Script + инструкция по развёртыванию (секреты: URL, токен записи)
tests/harness.html    — приёмочные тесты дашборда v2 (браузерный harness)
tests/fixture.js      — синтетические фикстуры (888/1 967, темп 103/нед)
tests/run_harness.ps1 — прогон тестов в headless Chrome + отчёт
tests/report_server.py, tests/make_test_enc.js — помощники прогона
tests/test_code_gs.js — юнит Code.gs (doGet/doPost на заглушках Google) + сверка с apps_script_setup.md: node tests/test_code_gs.js
tests/test_calendar_write.js — мок-тест calendar_write.ps1 (локальный HTTP-мок doPost): node tests/test_calendar_write.js
tests/make_exercises_enc.js, tests/exercises_server.py, tests/exercises_probe.html,
tests/run_exercises_probe.ps1, tests/exercises_report_server.py — тесты вкладки
«База упражнений» (синтетика fixture-test; прогон: run_exercises_probe.ps1)
docs/tz-dashboard-v2/ — ТЗ v2 (SPEC/IMPLEMENTATION/TASKS) и ADR-0001..0007
docs/tz-two-entries/ — ТЗ «Два равных входа» (SPEC/TASKS/ADR/ПРИЁМКА)
README.md           — этот файл
```

## Единый список идей (ideas.html, ТЗ tz-two-entries)

Отдельная вкладка (ссылки в шапке index.html и avito.html; редирект
index→avito не трогался). Двухуровневые ключи (ADR-0001):

1. `data/kek.enc` = `CONTENT_ENC_KEY`, зашифрованный **паролем сайта**
   (тот же контейнер PBKDF2 200k → AES-256-GCM);
2. `data/store.enc` = JSON-снимок `{ideas, dayplan, meta}`, зашифрованный
   `CONTENT_ENC_KEY`.

Сайт: пароль → расшифровка `kek.enc` → ключ → расшифровка `store.enc` →
таблица идей (№/Название/Суть/Записано/Реализовать/Приоритет/Статус,
сортировка приоритет→статус, 🔗 внизу) + план дня. Файлов нет/неверный
пароль → тихая деградация (сообщение, без ошибок в консоли).

`data/plan.enc` и `sync_plan.ps1` НЕ меняются — гонок с ботовой публикацией
нет («один файл — один автор»).

### Секреты и ротация (раздел обновлён ТЗ tz-two-entries)

| Ключ | Что может | Где | Ротация |
|---|---|---|---|
| `PLAN_PASSWORD` | расшифровка всего на сайте | **только ПК/владелец** | по решению владельца |
| `CONTENT_ENC_KEY` | шифрование `store.enc` | VPS (secrets.env) + `.env` ПК | квартал; смена пароля сайта его НЕ трогает |
| `GH_PUBLISH_TOKEN` | contents:write ТОЛЬКО этот репо | VPS (secrets.env) | квартал + при утечке |

**Смена пароля сайта** = перешифровка `kek.enc` на ПК (ботовой ключ и
`store.enc` не трогаются):
```powershell
# содержимое нового kek.enc = base64-контейнер CONTENT_ENC_KEY под новым паролем
$env:PLAN_PASSWORD = '<новый пароль>'   # из .env, не выводить
node tools/crypt.js encrypt --in <файл-с-CONTENT_ENC_KEY> --out <kek.enc.tmp>
# -> data/kek.enc, коммит+push; бота НЕ перезапускать
```
**Смена CONTENT_ENC_KEY:** новый ключ в secrets.env (VPS) + `.env` (ПК) →
перешифровать `kek.enc` (см. выше) → `rm bot/data/publish_state.json` на VPS →
рестарт бота (первая публикация пересоберёт `store.enc` новым ключом).

Подробности деплоя/ротации: `massage-mentor-kb/bot/DEPLOY.md`.

## Мотиватор блога (tracker.html, ТЗ tz-motivator)

Отдельная вкладка (🌙 Мотиватор в шапке index/ideas): трекер-путь за 30 дней,
BigStats (с серия/рекорд/всего), стена ачивок и CTA «Снять рилс».

**Данные.** Те же двухуровневые ключи, что у ideas (крипто-контракт НЕ
менялся): `kek.enc` → `CONTENT_ENC_KEY` → `store.enc` → снимок v3
`{ideas, content, dayplan, tracker, plans, meta}` (`meta.version=3`,
аддитивно: старые страницы читают и v2). Блок `tracker`
(аддитивный, старые страницы его игнорируют): `marks` (только ✅-даты),
`stats` (серия/рекорд/всего/today_marked/miss_streak/неделя/месяц),
`awards`, `progress`, `defs` (реестр ачивок), `social`, `meta`.
**Числа считаются только Python-редуктором** (`tools/store/tracker.py`,
ADR-0003) — сайт их не пересчитывает.

**Блок «📋 План дня»** (ТЗ tz-daily2, ADR-0003): сверху страницы
Мотиватора рендерится `snapshot.dayplan` — таблица плана (Markdown → 4
колонки), блоки «⚠️ Висит», «📅 Радар», крупные даты, строка серии.
Нет `dayplan`/`sections` (старый снимок v2) → «План на сегодня ещё не
собран» и мягкая деградация блоков. Обновление — общий механизм
(visibilitychange + 5 мин); публикация — существующий publish-поток
(watchdog ≤60 с, Pages ≤2–3 мин).

**Ачивки v2** (тот же снимок): карточки несут `level`
(🥉Б→💎П) и `rarity` — у `rare`/`legendary` CSS-свечение (`.rarity-*`
 glow), `common` без свечения. Секретные (`secret:true`) до начисления —
«🤫 Секретная ачивка» без условий/прогресса, после — полные данные из
снимка. Разметка обводок/кругов — территория «быстрого пакета», не трогать.

**Кнопка CTA** = Telegram deep-link (ADR-0002): `t.me/<BOT>?start=trk_<дата>`
(отмена: `trx_<дата>` → бот спрашивает подтверждение). Секретов в браузере нет.

**Обновление:** тост [🔄], возврат на вкладку (`visibilitychange`), тихий
рефреш раз в 5 минут; конфетти — только при новых ачивках ≤48 ч при загрузке.

**Тест страницы без боевых секретов:**
```powershell
node tests/make_tracker_enc.js          # синтетические kek/store (пароль fixture-test)
node tests/make_tracker_enc.js --v2     # старый снимок v2 (проверка совместимости)
node tests/make_tracker_enc.js --no-fresh # без свежих ачивок (конфетти не стреляет)
python tests/tracker_server.py 8079     # отдаёт tracker.html, data/*.enc -> фикстуры
# открыть http://127.0.0.1:8079/tracker.html, пароль: fixture-test
```
Файлы `tests/_tracker/*.enc` — синтетика (реальных данных нет), в git не коммитятся.

## 💪 База упражнений (exercises.html)

Вкладка-каталог: **1324 упражнения** с GIF-анимациями, русскими названиями
(EN — в скобках), мышцами (Цель/Также), инвентарём и техникой. Тот же пароль
сайта и тот же крипто-контракт (kek.enc → CONTENT_ENC_KEY).

**Данные.** `data/exercises.enc` — JSON
`{generated, count, attribution, sections[], items[]}` (items: id/ru/en/body/eq/
muscles/instr), зашифрован `CONTENT_ENC_KEY`; `exercises-media/{id}.gif` —
**ОТКРЫТАЯ гиф-библиотека** (общая для каталога и публичной страницы ex.html;
раньше каждая гиф была отдельным контейнером `*.gif.enc` — удалены как
не нужное дублирование 123 МБ, медиа публичные — вариант А, решение владельца).
`exercises-open.json` — ОТКРЫТЫЙ JSON всех упражнений (id/ru/en/body/eq/
muscles/instr/gif) — данные страницы ex.html. Лицензии: анимации **© Gym Visual —
https://gymvisual.com/** (атрибуция на странице, в карточках и в данных),
тексты — MIT (exercises-dataset); русские названия и техника — наш перевод.

**Сборка/заливка** (PowerShell, Python 3, Node 18+; `CONTENT_ENC_KEY` и
`GITHUB_TOKEN` в `.env`; пароль сайта не нужен):

```powershell
cd C:\Users\user\Desktop\opencode\plan-dashboard
.\tools\sync_exercises.ps1               # сборка + git add/commit/push
.\tools\sync_exercises.ps1 -LocalOnly    # только сборка (без git)
.\tools\sync_exercises.ps1 -ForceMedia   # перекопировать все гиф заново
```

`tools/build_exercises.py` собирает каталог из
`документы\база-упражнений\` (exercises.json + ru_names.json + videos/),
словари перевода (BODY_PART_RU/EQUIP_RU/MUSCLE_RU/SECTION_ORDER) берёт
программно из `build_catalog.py`; `data/exercises.enc` шифрует **только через
`tools/crypt.js --key-env CONTENT_ENC_KEY`** (контракт не менялся), пишет
`exercises-open.json` и копирует гиф `exercises-media/{id}.gif` (готовые
пропускаются — повторный запуск быстрый; первый: ~2 с на ПК). Служебные пути
сборки (`_gif_file`) в публикацию не попадают.

**Страница каталога:** «Содержание» с якорями по частям тела, карточки (живая
гифка, RU (EN), мышцы, инвентарь, техника, атрибуция), поиск по RU/EN, фильтры
(часть тела, инвентарь), кнопка «↑ к содержанию». Гиф грузятся лениво
(IntersectionObserver ±400px + `loading="lazy"`, кэш — браузерный) — 1324 гиф
сразу не грузятся. Клик по карточке/названию → публичная страница упражнения
`ex.html?id=…` (новая вкладка); кнопка **«🔗 Ссылка»** копирует полный URL
`https://ivanmikheew.github.io/plan-dashboard/ex.html?id=XXXX` (clipboard API,
фолбэк textarea+execCommand) — ссылку можно кидать клиенту.

### Публичная страница упражнения (ex.html)

`ex.html?id=XXXX` — **одно упражнение БЕЗ пароля** (вариант А: данные
упражнений публичные; экран пароля каталога `exercises.html` не менялся).
Живая гифка, RU (EN), мышцы (Цель/Также), инвентарь, техника, атрибуция
© Gym Visual, «← К каталогу» (сверху и внизу). Неверный/отсутствующий id →
«Упражнение не найдено». Данные — открытый `exercises-open.json`, гиф — та же
библиотека `exercises-media/{id}.gif`. Вся навигация/контракты других вкладок
не менялись.

**Тест без боевых секретов** (пароль `fixture-test`, синтетика):

```powershell
node tests\make_exercises_enc.js          # tests/_exercises/: kek/store/plan/exercises + exercises-open + media ×12
python tests\exercises_server.py 8082     # отдаёт data/*.enc, exercises-open.json и exercises-media/* из фикстур
# открыть http://127.0.0.1:8082/exercises.html, пароль: fixture-test
# открыть http://127.0.0.1:8082/ex.html?id=9001 — публичная страница БЕЗ пароля
powershell -File tests\run_exercises_probe.ps1   # полный приёмочный прогон (66 проверок)
```

Прогон `run_exercises_probe.ps1` (headless Chrome) закрывает все критерии
приёмки: неверный/верный пароль, содержание с переходами, гиф играют
(открытые `.gif`, кадры), RU (EN), поиск/фильтры, якоря, «↑ к содержанию»,
авто-вход `plan_pw_v1`, **публичная ex.html** (без пароля, гиф/мышцы/инвентарь/
техника/атрибуция/«← К каталогу», «не найдено» для 9999, без ошибок),
**ссылки из каталога** (клик по карточке → ex.html, кнопка «🔗 Ссылка» =
корректный URL через clipboard API и фолбэк), регрессия всех вкладок.
Отчёт: `tests/last-exercises-report.json` (в git не идёт). Фикстуры
`tests/_exercises/` в git не коммитятся.

## Безопасность

- Пароль владелец держит сам: не в репо, не в `.env`, не в скриптах, не в логах.
- Соль и IV случайные при каждом шифровании — один и тот же план даёт разный шифротекст.
- AES-256-GCM с auth-tag: неверный пароль и порча файла дают одну ошибку — «неверный пароль».
- Страница отдаётся по HTTPS; расшифровка только на клиенте, сервер plaintext не видит.
- Ограничение: пароль можно перебирать брутфорсом (файл публичный) — используйте длинный
  пароль (12+ символов).

## Автобэкап в GitHub (репозиторий `backups`)

Ежедневные бэкапы в приватный репозиторий `IvanMikheew/backups`, папки по датам:
`ГГГГ-ММ-ДД/pc/…` (ПК) и `ГГГГ-ММ-ДД/server/…` (VPS). Git хранит историю —
откат на любой день через `git show`/`git checkout`.

**Сторона ПК** — `tools/backup_pc.ps1` (вызывается из `tools/sync_plan.ps1` после
каждого обновления плана; `sync_all.ps1` запускает `sync_plan.ps1`, поэтому бэкап
уезжает автоматически). Что пушит: `ПЛАН.md`, `КЛИЕНТЫ.md`, `ПРОЕКТ-*.md`,
`ПАМЯТЬ-*.md` (с рабочего стола), `opencode\отчёты\`, память агентов
(`.config\opencode\agents\memory\`), **кейсы наставника** `knowledge\cases\*.md`
из `massage-mentor-kb` (КЛИЕНТЫ.md + карточки подготовки — в git этого репо они
не входят [.gitignore], поэтому бэкап единственный путь отдать их серверу),
локальные `bot\memory\` (диалоги бота с ПК, если были) и `.env`
**зашифрованным** (`pc/env.enc`). Рабочий клон: `C:\Users\user\Desktop\opencode\.backups-repo`.

**Сторона сервера** — `tools/backup_server.sh`, задеплоен в
`/opt/mentor/tools/backup_server.sh` на VPS, cron `/etc/cron.d/backup-daily`
(17:00 MSK = 21:00 по Красноярску). Что пушит: `server/memory/` (память бота и
диалоги), `server/knowledge/cases/` (рабочая копия кейсов — в т.ч. файлы,
появившиеся на сервере; ПК подтягивает их как «недостающие»),
`server/clients-db/` (дампы БД клиентов `clients-api/data/backups/clients-<дата>.db`,
ежедневный `sqlite3 .backup` в 16:45 MSK — за 15 мин до заливки, ротация 7 дней;
ПК забирает их в `бэкапы\клиенты\` через `tools/sync_check.ps1`),
`server/configs/` (Caddyfile, systemd-юниты, cron — без секретов),
`server/env/*.enc` (env-файлы сервера, зашифрованные openssl). Клон:
`/opt/backups-repo`. Перед push — fetch/reset, чтобы не конфликтовать с ПК.

**Авторизация без окон (важно):** токен `GITHUB_TOKEN` — только в URL remote
(`https://x-access-token:<TOKEN>@github.com/…`, обновляется из `.env` на каждом
прогоне), плюс `GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never` и
`-c credential.helper=` на каждой сетевой git-команде. Окна git-менеджера и
зависания в cron исключены. Токен в `.git/config` локального клона — это часть
схемы; в содержимое репозитория он не попадает (проверено grep'ом).

**Переменные окружения** (имена, значения — только в `.env`):
`GITHUB_TOKEN`, `BACKUP_KEY` (пароль шифрования бэкапов; владелец может сменить),
`TELEGRAM_BOT_TOKEN` — для уведомлений; `CHAT_ID` (устарел, см. уведомления)
и `TELEGRAM_SYSTEM_CHAT_ID` — в `/etc/mentor-backup.env`.

**Расшифровка при восстановлении:**
- `pc/env.enc` (формат crypt.js, AES-256-GCM): `PLAN_PASSWORD=<BACKUP_KEY> node tools/crypt.js decrypt --in env.enc --out env.restored`
- `server/env/*.enc` (openssl AES-256-CBC): `BACKUP_KEY=… openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_KEY -in mentor-bot.env.enc -out mentor-bot.env`

**Уведомления** (решение владельца 04.12): после успешного бэкапа —
«бэкап <дата> готов» в **системный канал** `TELEGRAM_SYSTEM_CHAT_ID`
(«Система»), **не** в основной чат бота. Без переменной — уведомление пишется
в лог (echo/Write-Host), в чат не шлётся. Сервер шлёт всегда (`NOTIFY=always`
в cron); при заливке по флагу бота — `NOTIFY=changes`, т.е. только при
реальных изменениях. ПК шлёт только при реальных изменениях (с ПК к
api.telegram.org нет сети — уведомление не приходит, ошибка пишется в лог).

## Синхронизация ПК ↔ сервер (SYNC.json)

Файл-маркер `SYNC.json` в корне репозитория `backups` — единственный источник
правды «есть ли новые данные». Формат:

```json
{"version":12,"updated":"2026-12-03T10:15:00+07:00","by":"pc","note":"pc backup 2026-12-03"}
```

**Правило экономии:** проверка = скачивание ОДНОГО файла (один raw-запрос к
GitHub), никакого сканирования/сравнения базы. Версии совпали → выход без
действий, одна строка в лог.

- **ПК:** `tools/sync_check.ps1` запускается из `tools/backup_pc.ps1` отдельным
  процессом ПЕРЕД каждой заливкой (т.е. при каждом обновлении плана): версия
  в маркере новее `opencode\.sync-state.json` → `git fetch + reset --hard`
  в клон `.backups-repo` (диффы), обновление состояния, добавление
  НЕДОСТАЮЩИХ кейсов в `massage-mentor-kb\knowledge\cases` из обоих источников
  репо (`pc/knowledge/cases` и `server/knowledge/cases`, только добавление —
  ничего не перезаписываем: ПК авторитет для общих файлов, серверный бонус —
  файлы, появившиеся только там).
  После успешного бэкапа `backup_pc.ps1` инкрементирует версию (`by: pc`) и пушит;
  локальное состояние обновляется, чтобы не тянуть свой push обратно.
  Ручной запуск: `powershell -ExecutionPolicy Bypass -File tools\sync_check.ps1`.
- **Сервер:** `tools/sync_check.sh` (задеплоен в `/opt/mentor/tools/`) + cron
  `/etc/cron.d/sync-check` (каждые 15 мин, лог `/var/log/sync-check.log`,
  ровно одна строка на проверку): один raw-запрос маркера → новее
  `/opt/mentor/sync_state.json` → `git pull` диффов в `/opt/backups-repo` →
  свежие кейсы из последнего `pc/` в `/opt/mentor/knowledge/cases`
  (рабочая копия для бота; `КЛИЕНТЫ.md` берётся из свежайшего `pc/` —
  рабочий стол ПК авторитет). Один лок-файл `/var/lock/backup-server.lock`
  на обоих скриптах — cron не конфликтуют по git.
- **Флаг бота:** после записи диалога `bot/bot.py` создаёт
  `/opt/mentor/backup_pending.flag`; ближайший `sync_check.sh` (≤15 мин)
  сначала заливает данные (`backup_server.sh` с `NOTIFY=changes` — без спама
  в Telegram), снимает флаг, потом проверяет маркер.
- **Состояние:** ПК — `C:\Users\user\Desktop\opencode\.sync-state.json`;
  сервер — `/opt/mentor/sync_state.json` (обе стороны пишут его после
  успешного push/pull, чтобы не породить лишних циклов).
- Секреты (`GITHUB_TOKEN`) — только в `.env` / `/etc/mentor-backup.env`;
  в маркер, логи и содержимое репозитория не попадают.


---

## 📒 Журнал и 🎯 Дашборд целей (tz-goals-dashboard, 11.12.2026)

- `journal.html` + `journal-assets/` — мини-CRM: [+ Запись] → актуальные записи →
  [Архив]; клик = карточка клиента с историей сеансов. Один POST на запись, ввод ≤10 сек с телефона.
- `goals.html` + `goals-assets/` — «Дашборд целей» (раскладка «вариант В»): счётчики
  записей/нед и дохода (сеансы/нечасовые), воронка 4 ступени с источниками, обратный
  прогноз с шагом-дырой, ачивки/вехи/серии, полоса «Авито сейчас» → avito.html.
- Общее: `journal-assets/api.js` — крипто-загрузка снимка (контракт crypt.js цел:
  kek.enc → store.enc → ключ `api = {base_url, token}`) + клиент REST API. **Токен
  живёт только в памяти вкладки** (в localStorage/sessionStorage не пишется); без
  пароля сайта страницы не показывают данных.
- Данные — ТОЛЬКО из clients-api (VPS); бизнес-расчётов в JS нет — всё считает
  `massage-mentor-kb\clients-api\goals.py` (единый редуктор).
- Харнесс для тестов без боевых секретов: `tests\journal_server\serve.py` (фейковый
  API + настоящие страницы, пароль фикстуры `fixture-test`) и `tests\goals_server\serve.py`:
  `python tests\journal_server\serve.py --port 8795` → READY → открыть страницу.
- `tools\sync_avito_daily.py` — синк CSV Авито → таблица `avito_daily` (upsert, первый
  прогон = бэкфилл; CSV только читается — формат свят).
- `avito.html` не изменён (кроме одной ссылки «← Дашборд целей»); `index.html` —
  две ссылки навигации. Детали — `massage-mentor-kb\clients-api\README.md` (раздел
  «Дашборд целей + Журнал») и `docs\tz-goals-dashboard\QA-CHECKLIST.md`.

---

## 🧭 Навигатор (navigator.html + data/navigator.enc, 18.12.2026)

Страница «Навигатор» — роутер «что где лежит» и все рабочие ссылки, чтобы открывать
с телефона/компьютера без файлов на ПК. Под тем же паролем сайта (`PLAN_PASSWORD`,
контейнер как `plan.enc`, общий авто-вход sessionStorage `plan_pw_v1`).

- `tools/build_navigator.py` — генератор: читает `..\МАРШРУТИЗАТОР.md` (§1–§6) и
  `..\ССЫЛКИ.md` → собирает JSON (экранированный HTML разделов: выжимка, ссылки,
  где что лежит, маршруты, вывод, регламент, журнал) → шифрует `tools/crypt.js`
  (`PLAN_PASSWORD`) → `data/navigator.enc` → пишет `navigator.html` из
  `tools/navigator_template.html` → verify расшифровкой (маркеры Cal.com/Матвей/RAG/
  google.com/spreadsheets). Только stdlib + node (crypt.js).
- `tools/sync_navigator.ps1` — обёртка: PLAN_PASSWORD/GITHUB_TOKEN из окружения или
  `.env` (не печатаются) → `build_navigator.py` → git add (навигатор + шапки страниц)
  → commit → push. `-LocalOnly` — только сборка.
- `tools/sync_all.ps1` — вызывает `sync_navigator.ps1` после `sync_avito.ps1`
  (каждая заливка сайта пересобирает навигатор из свежих источников).
- Ссылка «🧭 Навигатор» добавлена в шапку: `index.html`, `avito.html`, `ideas.html`,
  `content.html`, `tracker.html`, `exercises.html`, `goals.html`, `journal.html`.
- Проверка: `python tools\build_navigator.py --no-encrypt` → превью JSON
  `data/_navigator_preview.json` (отладочный, в git не идёт); страница —
  `https://ivanmikheew.github.io/plan-dashboard/navigator.html`.

---

## ✅ Согласование (approvals.html + data/approvals.enc, 20.12.2026)

Страница «Согласование» — список того, что ждёт решения владельца: крупный номер (`№`),
заголовок, суть, ссылка/путь, дата, цветной статус. Владелец отвечает менеджеру
коротко по номеру («3 — ок», «4 — правки: …»). Под тем же паролем сайта
(`PLAN_PASSWORD`, контейнер как `plan.enc`, общий авто-вход sessionStorage `plan_pw_v1`).

- Источник данных: `C:\Users\user\Desktop\opencode\согласование.md` — markdown-таблица
  `№ | Что согласуем | Суть / что решить | Ссылка | Дата | Статус` (+ опц. колонка «Ответ»).
  Статусы: `ждёт`, `✅ согласовано`, `✏️ правки`, `❌ отклонено`; «ждут решения» —
  `ждёт`/`✏️ правки`, ниже «Согласовано / архив». Нумерация постоянная (номера не
  переиспользуются; дубль номера = ошибка сборки). В «Ссылке»: URL — кнопка, путь в
  обратных кавычках — копируется по тапу, несколько ссылок через ` ; `.
- `tools/build_approvals.py` — генератор (stdlib + node `crypt.js`): читает
  `согласование.md` → JSON (`waiting_html`/`done_html`, счётчики) → шифрует
  `PLAN_PASSWORD` → `data/approvals.enc` → пишет `approvals.html` из
  `tools/approvals_template.html` → verify расшифровкой (счётчики и HTML совпадают,
  маркер `№1`). `--no-encrypt` — превью `data/_approvals_preview.json`.
- `tools/sync_approvals.ps1` — обёртка (как `sync_navigator.ps1`): PLAN_PASSWORD/
  GITHUB_TOKEN из окружения или `.env` (не печатаются) → `build_approvals.py` →
  git add (страница + enc + tools + шапки страниц) → commit → push.
  `-LocalOnly` — только сборка. Вызывается из `tools/sync_all.ps1` после навигатора.
- Ссылка «✅ Согласование» добавлена в шапку рядом с навигатором: `index.html`,
  `avito.html`, `ideas.html`, `content.html`, `tracker.html`, `exercises.html`,
  `goals.html`, `journal.html`, `navigator.html`.
- **Полный текст документа прямо на сайте (20.12.2026):** если в ячейке «Ссылка» указан
  путь к `.md` (относительно `C:\Users\user\Desktop\opencode\`, напр. `` `документы\файл.md` ``),
  `build_approvals.py` читает файл (несуществующий путь = FAIL сборки), конвертирует
  Markdown → HTML (заголовки, абзацы, списки/чекбоксы, таблицы, цитаты, блоки ``` ,
  `**жирный**`, `` `код` ``, `[текст](url)`; HTML экранируется; свой конвертер — модуля
  `markdown` нет) и встраивает в карточку в свёрнутом `<details class="doc">` «📄 Открыть
  документ целиком». Исходный `.md` (base64) лежит в payload `docs` → кнопка «⬇ Скачать .md»
  (Blob, офлайн, без внешних ссылок). URL в той же ячейке остаётся кнопкой-ссылкой.
  Всё шифруется (тот же `approvals.enc`, ~650 КБ base64). Verify проверяет и тексты
  документов в расшифрованном HTML, и совпадение `docs`.
- Как обновить: дописать пункт в `согласование.md` (или сменить статус) → запустить
  `tools\sync_approvals.ps1` → Pages через 1–3 мин.
- Проверка: `python tools\build_approvals.py --no-encrypt`; локальный Playwright-тест
  (копия в Temp + тест-пароль): 390/320px без горизонтального скролла, неверный пароль →
  «Неверный пароль», карточки/ссылки/копируемые пути на месте. Страница —
  `https://ivanmikheew.github.io/plan-dashboard/approvals.html`.
