# QA-CHECKLIST — «План дня 2.0 + мега-реестр ачивок» (tz-daily2)

**Исполнитель:** dev-backend (самоприёмка). **Дата:** 2026-12-06.
**Источник:** `TASKS.md` (T1–T6, 48 критериев) + `SPECIFICATION.md` §9 (регресс R1–R15).
**Статус:** ✅ 48/48 критериев PASS, регресс R1–R15 PASS (самоприёмка; независимый прогон — за qa-tester).

Как читать: `Доказательство` — команда/выход, по которому критерий проверяется.

---

## T1. Хранилище «Месяц/цели» (plans.jsonl + CLI + снимок)

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T1-1 | События goal/date по схеме, валидация, битая строка — WARN+пропуск | ✅ | `pytest tools/store/tests/test_plans.py -q` → `test_t1_1_goal_event_format`, `test_t1_1_validation_rejects_bad`, `test_t1_1_broken_line_skipped` — 10/10 passed |
| T1-2 | reduce_plans: последняя версия по id, active:false исключает, dates отсортированы | ✅ | `test_t1_2_reduce_versions` |
| T1-3 | Идемпотентность дубля по event_key при merge | ✅ | `test_t1_3_merge_idempotent` |
| T1-4 | CLI: 6 команд работают, plans-show сводка, ошибки аргументов → ненулевой exit | ✅ | Живой прогон 6 команд: `✅ Цель Ц-1 записана…` … `plans-show` → «Цели: 1, дат: 1»; пустой `--title` → argparse `error:` exit=2 |
| T1-5 | snapshot: ключ plans, meta.version=3, прежние ключи не тронуты | ✅ | `test_t1_5_snapshot_has_plans` + smoke: `PASS T1-5 снимок: ключи ideas/dayplan/tracker/plans`, `meta.version=3` |
| T1-6 | backup_pc.ps1 / backup_server.sh учитывают plans.jsonl | ✅ | `test_t1_6_backup_scripts_include_plans` + `git diff` обоих скриптов: `… tracker.jsonl, plans.jsonl, content.jsonl` |
| T1-7 | pytest store — зелёные (старые + новые ≥8) | ✅ | `python -m pytest tools/store/tests -q` → **81 passed** (новых в test_plans: 10) |

## T2. Редуктор ачивок v2

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T2-1 | 9 новых типов правил начисляются и не начисляются при невыполнении | ✅ | `test_tracker_v2.py` → 9 тестов `test_t2_1_calendar_quarter/comeback/monday_streak/mark_time/plan_match/money_sum/award_count/day_combo/weekend_pair` |
| T2-2 | count у calendar_week/month; без count = count:1 | ✅ | `test_t2_2_count_periods` |
| T2-3 | event+min_amount; money_sum по kind=money | ✅ | `test_t2_3_event_min_amount`, `test_t2_3_count_sums` |
| T2-4 | mark_time по recorded; between включает границы | ✅ | `test_t2_4_mark_time_recorded` |
| T2-5 | Секретные до начисления — маска, после — раскрытие | ✅ | `test_t2_5_secret_masking` + smoke: `PASS T2-5/R14 секретные замаскированы (неначисленные)` и `PASS T2-5 секретная после начисления раскрыта` |
| T2-6 | Идемпотентность check_awards (нет дублей award) | ✅ | `test_t2_6_idempotent_check` + smoke `PASS T2-6 идемпотентность` |
| T2-7 | Неотзывность: mark→award→unmark→ачивка остаётся | ✅ | `test_t2_7_unmark_keeps_award` + smoke `PASS T2-7/R13 неотзывность` |
| T2-8 | Битый реестр → WARN + работоспособность остальных | ✅ | `test_t2_8_broken_entries_skip`, `test_t1_10_broken_registry` |
| T2-9 | pytest store — зелёные (новых ≥12) | ✅ | 81 passed; новых в test_tracker_v2+test_registry_v2: **24** |

## T3. Мега-реестр 115 ачивок

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T3-1 | Валиден strict, ровно 115, code уникальны | ✅ | `test_t3_1_valid_115_unique` + ручной `load_registry(strict=True)` → `count: 115, unique: 115` (0 WARN) |
| T3-2 | Совпадение со SPEC §5.3 (коды/rules/level/rarity/secret 1:1) | ✅ | `test_t3_2_matches_spec_groups_and_rules` (сверка таблицы в тесте) |
| T3-3 | Старые 16 code сохранены, rule не изменены | ✅ | `test_t3_3_old_16_preserved` + ручная сверка 16/16 присутствуют |
| T3-4 | Секретных ровно 12, все secret:true | ✅ | `test_t3_4_secrets_12` + ручной подсчёт `secret: 12` |
| T3-5 | Уровни распределены у всех 115 | ✅ | `test_t3_5_levels_and_rarities_all_set` + подсчёт: bronze 23 / silver 25 / gold 33 / platinum 34 (сумма 115) |
| T3-6 | snapshot_tracker().defs = 115 (секретные замаскированы) | ✅ | `test_t3_6_snapshot_defs_115_and_masked` + smoke `PASS T3-6 defs = 115` |

## T4. План дня 2.0 (сбор)

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T4-1 | Полный формат: Висит → таблица (буферы+🌙22:00+гибко P1→P3) → Радар → Серия | ✅ | `test_t4_1_full_format_all_blocks` + smoke (8 проверок текста: Висит/буферы/Радар/Серия…) + живой вывод плана в `bot/_tmp/daily2_plan_sample.txt` |
| T4-2 | Просроченное только блоком «Висит»; нет → «✅ Висящих задач нет» | ✅ | `test_t4_2_overdue_only_in_visit_and_empty_state` + smoke `PASS T4-2 просроченное не в таблице` |
| T4-3 | Метки целей 💰/🎯, ≤1 на строку, честное примечание | ✅ | `test_t4_3_goal_tags_money_nonmoney_single_and_empty`, `test_t4_3_goals_no_match_honest_note` + smoke |
| T4-4 | Радар 7 дней ≤3 названий, пустые дни пропущены; крупные даты = цели+big:true | ✅ | `test_t4_4_radar_7_days_and_big_dates_and_empty` + smoke (07.12 сводка, 31.12 Новый год + дедлайн цели) |
| T4-5 | Серия/рекорд из трекера; пустой → «ещё нет отметок» | ✅ | `test_t4_5_streak_empty_and_filled` + smoke `PASS T4-1 строка серии` |
| T4-6 | Календарь недоступен → отказ; пустой при Tasks/идеях → план с примечанием | ✅ | `test_empty_calendar_refuses`, `test_calendar_unavailable_refuses`, `test_calendar_http_error_refuses`, `test_t4_6_empty_events_with_ideas_still_builds` + smoke `PASS T4-6 честный отказ` |
| T4-7 | Буферы ≥15/конфликты <15, строка трекера ровно одна, время не изменилось | ✅ | `test_t4_7_buffers_conflicts_and_single_tracker_row`, `test_parse_time_utc_and_tzid` + smoke `PASS T4-7 строка трекера ровно одна` |
| T4-8 | Guard: schedule → ALLOW с аудитом; sections в dayplan.jsonl; publish-request | ✅ | `test_t4_8_save_plan_writes_sections_and_schedule_audit` + smoke: sections в журнале, `PASS R9 флаг публикации поставлен`; аудит-вывод `ALLOW (schedule)` |
| T4-9 | pytest bot — зелёные (новых ≥10) | ✅ | 177 passed; новых в test_dayplan_ui: **19** |

## T5. Бот: одна реплика + квитанции + 8:00

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T5-1 | «3 комментария» → count:3, квитанция | ✅ | `test_t5_1_three_comments_one_reply` + smoke `PASS T5-1 событие comment count=3` |
| T5-2 | «первые деньги 2000» → money/amount 2000 + ачивка + поздравление | ✅ | `test_t5_2_money_2000_awards_and_congrats` + smoke: событие записано, `PASS T5-2 ачивка money начислена` |
| T5-3 | Невалидный ввод → отказ, событие не пишется | ✅ | `test_t5_3_invalid_inputs_rejected` + smoke: неизвестный kind / дата будущего / count>50 / amount>10^7 — 4 отказа |
| T5-4 | Новая ачивка → поздравление; секретная с раскрытием; без новых — без поздравлений | ✅ | `test_t5_4_repost_review_and_secret_reveal_and_no_extra_congrats`, `test_t5_4_secret_never_leaks_in_bot_status` |
| T5-5 | Сбор 8:00 шлёт полный план; «план дня» идентичен по составу | ✅ | `test_t5_5_morning_8am_sends_plan2_and_publishes`, `test_schedule_run_idempotent` + smoke (единая `build_full_plan` для schedule/manual) |
| T5-6 | confirm на tracker.unmark сохранён; mark/status работают | ✅ | `test_t5_6_unmark_confirm_and_persona_preserved`, `test_t2_3_unmark_needs_confirm` |
| T5-7 | pytest bot — зелёные (новых ≥8) | ✅ | 177 passed; новых в test_tracker_tools: 10 (t5_*) |

## T6. Сайт: блок «План дня» + ачивки v2

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T6-1 | Блок плана: таблица/Висит/Радар/серия; на узком экране читаемо | ✅ | Живой прогон Chromium (`tracker_server.py:8079`, фикстура v3): `#dayplan-block` — 5 строк таблицы, «Висит»✓, «Радар месяца»✓, `Серия 9 · Рекорд 12`✓; media-query `(max-width:560px)` c plan-правилами + `.plan-table-wrap{overflow-x:auto}` (R15) |
| T6-2 | Старый снимок v2 → «План на сегодня ещё не собран», консоль чиста | ✅ | `make_tracker_enc.js --v2` → reload: блок = «План на сегодня ещё не собран», `console errors: []`, стена ачивок работает (8 карточек) |
| T6-3 | rare/legendary — свечение; common — без; уровни по level | ✅ | getComputedStyle: legendary `box-shadow rgba(245,184,61,.4) 0 0 14px 3px`, rare `rgba(47,128,237,.26) 0 0 10px 2px`, common `none`; data-level ∈ {bronze,silver,gold,platinum} |
| T6-4 | Секретная неначисленная — «🤫 Секретная ачивка», условий/прогресса в DOM нет | ✅ | DOM-скан: 11 титулов секретных отсутствуют; присутствует только у **начисленной** `secret_early_bird` (в awards фикстуры — раскрытие по §5.4); locked-карточек 7; `rule` в DOM не передаётся |
| T6-5 | Конфетти только при новых ачивках | ✅ | Перехват `window.confetti`: фикстура со свей ачивкой (вчера) → `calls=1`; `--no-fresh` → `calls=0`. Вызов только при разблокировке (`burstNewAwards`), на отметку/загрузку — нет |
| T6-6 | Крипто-контракт не изменён | ✅ | `git diff` — `tools/crypt.js` и `data/*.enc` не тронуты; страница расшифровывает фикстуру (PBKDF2/AES-GCM, те же параметры); `test_publisher.py::test_container_layout_matches_contract` |

## T7. Регресс, README, smoke

| # | Критерий | Статус | Доказательство |
|---|---|---|---|
| T7-1 | R1–R15 PASS с доказательствами | ✅ | Таблица регресса ниже |
| T7-2 | pytest все наборы зелёные; smoke без ручных действий | ✅ | ПК: store+bot+clients-api **287 passed**; `python bot/_tmp/smoke_daily2.py` → **PASS=34 FAIL=0, exit 0**. VPS (после деплоя): **286 passed, 1 skipped** (T1-6 skip — на VPS нет соседнего репо plan-dashboard, на ПК тест идёт) + бот `active`, снимок опубликован |
| T7-3 | README: схемы plans/reестра v2, маппинг дедлайна, mark_time, integration | ✅ | `tools/store/README.md` (таблица журналов + CLI целей + раздел «Снимок v3» + маппинг `start` подтверждён живым API 06.12), `bot/README.md` (раздел «Реестр v2»), `plan-dashboard/README.md` (блок «План дня» + ачивки v2 + флаги `--v2/--no-fresh`) |
| T7-4 | QA-CHECKLIST содержит T1–T6 (нумерованы) + R1–R15 | ✅ | Этот файл |

---

## Регресс R1–R15 (SPEC §9)

| # | Что проверить | Статус | Доказательство |
|---|---|---|---|
| R1 | Крипто-контракт store.enc не изменён | ✅ | `tools/crypt.js`/`data/*.enc` в git не изменены; `test_encrypt_decrypt_roundtrip`, `test_container_layout_matches_contract`; страница открывается фикстуру |
| R2 | Существующие 16 ачивок начисляются как раньше, старые awards сохранены | ✅ | `test_t3_3_old_16_preserved`, `test_t1_6_award_once`, `test_t1_7_unmark_keeps_award`, `test_t1_12_existing_store_tests_still_valid` |
| R3 | Конфетти только на новые ачивки | ✅ | Живой перехват: `calls=1` со свежей, `calls=0` с `--no-fresh`; `burstNewAwards` вызывается только при первом входе |
| R4 | План 8:00 приходит, содержит строку `22:00 \| 🌙 снять рилс \| P2 \| трекер` | ✅ | `test_t5_5_morning_8am_sends_plan2_and_publishes`, `test_t3_1_tracker_row_always`; smoke: строка ровно одна |
| R5 | Честный отказ: календарь пуст/недоступен → план не генерируется | ✅ | `test_empty_calendar_refuses` / `test_calendar_unavailable_refuses` / `test_calendar_http_error_refuses` + smoke |
| R6 | Буферы/конфликты не изменились (≥15 / <15) | ✅ | `test_t4_7_buffers_conflicts_and_single_tracker_row` (регресс к tz-motivator) |
| R7 | Идеи-потоки M-N/Б-N, статусы, дедуп, слияние — не тронуты | ✅ | `test_ideas_ui.py` (14 тестов) + `test_store.py` (21) + `test_migrate.py` (10) — все зелёные; банк контента — аддитивный журнал `content.jsonl`, в ideas не утекает (`test_content_does_not_leak_into_ideas`) |
| R8 | Guard: существующие проверки + расписные ALLOW (schedule) | ✅ | `test_schedule_source_allows_only_schedule_actions`, `test_small_operations_allowed`, `test_unknown_action_denied`, `test_stop_conditions_denied` — 12/12 |
| R9 | Публикация после save_plan, повтор идемпотентен | ✅ | smoke `PASS R9 флаг публикации поставлен`; `test_publish_idempotent_unchanged`, `test_publish_409_retries_and_succeeds`, digest включает tracker/dayplan/plans |
| R10 | neural_tools: tracker.*, confirm на unmark, поля count/amount валидируются | ✅ | `test_t2_1_mark_tool`…`test_t2_4_status_tool`, `test_t2_3_unmark_needs_confirm`, `test_t5_3_invalid_inputs_rejected` |
| R11 | Совместимость снимка: страницы читают v2 и v3 | ✅ | Живо: `--v2` → страница работает без ошибок консоли; v3 → полный рендер; `ideas.html` — `test_content_status_and_snapshot`/общие store-тесты (формат снимка аддитивный) |
| R12 | Все pytest-наборы зелёные + новые | ✅ | ПК: `tools/store/tests` + `bot/tests` + `clients-api/tests` → **287 passed**; VPS: **286 passed, 1 skipped** (skip = T1-6, нет соседнего репо) |
| R13 | Неотзывность: unmark не снимает ачивки | ✅ | `test_t2_7_unmark_keeps_award` + smoke `PASS T2-7/R13` |
| R14 | Секретность до начисления (сайт + бот) | ✅ | DOM-скан сайта (11/11 титулов скрыты, у начисленной — раскрыто по §5.4); `test_t5_4_secret_never_leaks_in_bot_status`; `test_t2_5_secret_masking` |
| R15 | Мобилка базово: блок плана читаем, ничего не «уезжает» | ✅ | media-query `(max-width:560px)` для `.plan-card/.plan-table` (+ ширины колонок 22/46/10/22%), `.plan-table-wrap{overflow-x:auto}`, `overflow-wrap:anywhere` у ячеек; горизонтального переполнения нет (scrollWidth == clientWidth) |

---

## Живые прогоны (не pytest)

1. **План 8:00 (симуляция):** `build_full_plan(source='schedule')` на мок-календаре → полный текст 8 блоков, сохранение `dayplan.jsonl` с `sections`, флаг publish — PASS (smoke, 15 проверок).
2. **Сайт:** `node tests/make_tracker_enc.js` → `python tests/tracker_server.py 8079` → Chromium: пароль → блок «📋 План на 2026-12-06» с таблицей/Висит/Радар/серией; стена ачивок 13 карточек, свечение/уровни/секреты — PASS (T6-1…T6-5).
3. **Ачивка начислилась:** smoke — `add_event(money, 2000)` → `money_1000` в awards журнала; идемпотентно; пережила unmark — PASS.
4. **Конфетти:** перехват `window.confetti` — 1 (свежая) / 0 (без свежих) — PASS.

## Команды для регресса qa-tester

```powershell
cd C:\Users\user\Desktop\opencode\massage-mentor-kb
python -m pytest tools/store/tests -q          # ожидается 81 passed
python -m pytest bot/tests -q                  # ожидается 177 passed
python bot/_tmp/smoke_daily2.py                # ожидается PASS=34 FAIL=0

cd C:\Users\user\Desktop\opencode\plan-dashboard
node tests/make_tracker_enc.js                 # фикстура v3 (пароль fixture-test)
python tests/tracker_server.py 8079            # http://127.0.0.1:8079/tracker.html
# ручные: блок плана, свечение rare/legendary, секреты, конфетти (см. T6)
node tests/make_tracker_enc.js --v2            # совместимость со старым снимком
node tests/make_tracker_enc.js --no-fresh      # конфетти не должно стрелять
```
