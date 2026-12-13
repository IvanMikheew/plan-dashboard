# -*- coding: utf-8 -*-
"""Дозаполнение Google Таблицы задач: дедлайн + оценки (В×2/Х/С/Балл/Приоритет).

Методика (задача 13.12):
  Балл = В×2 + Х + С ; Приоритет: >=14 P1, 10-13 P2, <10 P3 ; оценки 1-5.
  В×2 = 2 * В (столбец «В×2» хранит удвоенную важность).
  Дедлайн — ТОЛЬКО из плана ПЛАН.md (Н1 до 14.12 / Н2 15-21 / Н3 22-28);
  идеи «скоро/позже/декабрь» без Н-блока → «—» (не выдумываем).
  С — по таймингу плана: Н1=5, Н2=4, Н3=3, позже/без даты=1-2.
Заполняются ТОЛЬКО пустые ячейки E..J (Дедлайн, В×2, Х, С, Балл, Приоритет).
Суть/Источник/Комментарий (B/C/K) не трогаем.

Шаги: python tasks_sheet_fills.py fill | verify
"""
import io
import json
import sys
from datetime import datetime

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

sys.path.insert(0, r'C:\Users\user\Desktop\opencode\plan-dashboard\tools')
from tasks_sheet_cleanup import api, SPREADSHEET_ID  # noqa

OUT_DIR = r'C:\Users\user\Desktop\opencode\plan-dashboard\tools\_tmp\tasks_sheet'
BEFORE = OUT_DIR + r'\before_fills.json'
AFTER = OUT_DIR + r'\after_fills.json'
BACKUP = OUT_DIR + r'\backup_before.json'

DASH = '—'  # «нет дедлайна в плане»

# row -> (дедлайн, В×2, Х, С) ; Балл/Приоритет считаются по методике
FILLS = {
    4:  ('до 14.12',    10, 5, 5),   # Н1 «4–5 доп. объявлений»; деньги, горячая
    5:  (DASH,           8, 4, 2),   # порядок запуска: Н-блока нет → «—»
    6:  (DASH,           8, 3, 2),   # сферы работы: нет в планах → «—»
    15: ('22–28.12',     8, 3, 3),   # Н3 «Онлайн-запись (Dikidi)»
    16: ('до 14.12',    10, 5, 5),   # Н1 «кейсы до/после» (+30 п.п. к покупке)
    17: (DASH,           6, 3, 2),   # №52 «скоро»
    18: (DASH,           6, 3, 2),   # №59 «скоро» (прокачка)
    19: (DASH,           6, 3, 2),   # №59 «скоро» (прокачка)
    20: (DASH,           6, 3, 2),   # №20 «декабрь» + резерв «1–2/нед»
    21: (DASH,           6, 2, 2),   # №40 «декабрь (для блога)»
    22: (DASH,           6, 3, 2),   # №45 «после №12» — не дата
    23: (DASH,           6, 2, 2),   # №53 «декабрь»
    24: (DASH,           6, 3, 2),   # №57 «скоро»
    25: (DASH,           8, 3, 2),   # №60 «скоро»; не-часовые продукты = деньги
    26: ('до воскресенья', 6, 3, 5), # №63 «до воскресенья» (13.12, окно Н1)
    27: (DASH,           6, 3, 2),   # №64 «скоро»
    28: ('22–28.12',     6, 3, 3),   # Н3 «таблица оплат сеансов (№32)»
    29: (DASH,           6, 2, 2),   # №34 «декабрь»
    30: (DASH,           4, 2, 1),   # №39 «позже» / бэклог 2027
    31: (DASH,           4, 3, 1),   # №51 «позже»
    32: (DASH,           4, 2, 1),   # №54 «позже»
    33: (DASH,           4, 2, 1),   # №62 «позже»
    34: (DASH,           6, 2, 1),   # №37 тейпирование: ⏸ пауза, УБРАНО 09.12
    35: (DASH,           6, 2, 2),   # №29 «декабрь»
    36: (DASH,           6, 2, 2),   # №30 «декабрь»
    37: (DASH,           4, 2, 1),   # №36 «позже»
    38: (DASH,           4, 2, 1),   # №21 «позже» (Тир 5)
    39: (DASH,           4, 2, 1),   # №43 «позже» / бэклог 2027
    40: (DASH,           4, 2, 2),   # №22 «декабрь»
    41: (DASH,           4, 2, 1),   # нет в планах
    42: (DASH,           4, 3, 2),   # №3 «декабрь» (Тир 6)
    43: (DASH,           4, 2, 2),   # №5 «декабрь» (Тир 6)
    44: (DASH,           4, 3, 1),   # нет в планах
    45: (DASH,           4, 2, 2),   # №48 «декабрь»
    46: (DASH,           6, 2, 1),   # №18 «не задано», объединена с М-3
}


def priority(ball):
    if ball >= 14:
        return 'P1'
    if ball >= 10:
        return 'P2'
    return 'P3'


def step_fill():
    with open(BEFORE, encoding='utf-8') as f:
        before = json.load(f)
    values = before['values']
    # защита: в каждой строке заполнения ячейки E..J обязаны быть ПУСТЫМИ
    for rn in sorted(FILLS):
        row = values[rn - 1]
        for c in range(4, 10):
            cur = str(row[c]).strip() if c < len(row) else ''
            if cur != '':
                raise SystemExit('STOP: стр.%d кол.%d уже заполнена (%r) — правило «заполненные не трогать»'
                                 % (rn, c + 1, cur))
    done = 0
    for rn in sorted(FILLS):
        dl, v2, h, s = FILLS[rn]
        ball = v2 + h + s
        pr = priority(ball)
        api('sheet_write', spreadsheetId=SPREADSHEET_ID, sheetName=before['sheetName'],
            range='E%d:J%d' % (rn, rn),
            values=[[dl, v2, h, s, ball, pr]])
        done += 1
        print('стр.%-3d E:J = %-15s В×2=%-2d Х=%d С=%d Балл=%-2d %s' % (rn, dl, v2, h, s, ball, pr))
    print('FILL OK: строк дозаполнено %d (ячеек %d)' % (done, done * 6))


def cell_eq(a, b):
    a, b = str(a).strip(), str(b).strip()
    if a == b:
        return True
    try:
        return float(a) == float(b)
    except (TypeError, ValueError):
        return False


def step_verify():
    with open(BACKUP, encoding='utf-8') as f:
        backup = json.load(f)['values']
    with open(BEFORE, encoding='utf-8') as f:
        before = json.load(f)
    bvals = before['values']
    data = api('sheet_read', spreadsheetId=SPREADSHEET_ID)
    after = data['values']
    with open(AFTER, 'w', encoding='utf-8') as f:
        json.dump({'saved_at': datetime.now().isoformat(timespec='seconds'),
                   'sheetName': data['sheetName'], 'range': data['range'],
                   'rows': data['rows'], 'cols': data['cols'], 'values': after},
                  f, ensure_ascii=False, indent=1)

    fails = []
    if len(after) != len(bvals):
        fails.append('число строк изменилось: %d -> %d' % (len(bvals), len(after)))

    # 1) бэкап (до уборки): каждая заполненная ячейка неизменна (строки 1:1 по порядку непустых)
    bak_ne = [r for r in backup if not all(str(c).strip() == '' for c in r)]
    aft_ne = [r for r in after if not all(str(c).strip() == '' for c in r)]
    if len(bak_ne) != len(aft_ne):
        fails.append('непустых строк: бэкап %d vs после %d' % (len(bak_ne), len(aft_ne)))
    for i, (br, ar) in enumerate(zip(bak_ne, aft_ne), 1):
        for j in range(max(len(br), len(ar))):
            b = str(br[j]).strip() if j < len(br) else ''
            if b != '' and not cell_eq(b, str(ar[j]).strip() if j < len(ar) else ''):
                fails.append('бэкап стр.%d кол.%d: было %r стало %r (ЗАПОЛНЕННОЕ ИЗМЕНЕНО)'
                             % (i, j + 1, b, str(ar[j]) if j < len(ar) else ''))

    # 2) перед дозаполнением: пустые ячейки получили ТОЛЬКО заданные значения
    new_cells = 0
    for i, (br, ar) in enumerate(zip(bvals, after), 1):
        for j in range(max(len(br), len(ar))):
            b = str(br[j]).strip() if j < len(br) else ''
            a = str(ar[j]).strip() if j < len(ar) else ''
            if b != '':
                if not cell_eq(b, a):
                    fails.append('до-fill стр.%d кол.%d: было %r стало %r' % (i, j + 1, b, a))
            else:
                if i in FILLS and 4 <= j <= 9:
                    dl, v2, h, s = FILLS[i]
                    want = [dl, v2, h, s, v2 + h + s, priority(v2 + h + s)][j - 4]
                    if not cell_eq(want, a):
                        fails.append('до-fill стр.%d кол.%d: ожидалось %r, стало %r' % (i, j + 1, want, a))
                    else:
                        new_cells += 1
                elif a != '':
                    fails.append('до-fill стр.%d кол.%d: было пусто, стало %r (ЛИШНЕЕ ИЗМЕНЕНИЕ)'
                                 % (i, j + 1, a))

    # 3) методика: Балл = В×2+Х+С, Приоритет по порогам — для всех строк E..J
    for i, r in enumerate(after, 1):
        try:
            v2, h, s, ball = (float(r[5]), float(r[6]), float(r[7]), float(r[8]))
        except (IndexError, ValueError):
            if i == 1:
                continue
            fails.append('стр.%d: оценки не числа' % i)
            continue
        if abs(v2 + h + s - ball) > 1e-9:
            fails.append('стр.%d: Балл %g != В×2+Х+С %g' % (i, ball, v2 + h + s))
        pr = str(r[9]).strip()
        want_pr = 'P1' if ball >= 14 else ('P2' if ball >= 10 else 'P3')
        if pr != want_pr:
            fails.append('стр.%d: Приоритет %s != %s (Балл %g)' % (i, pr, want_pr, ball))

    print('снимок "после": %s (строк %d, диапазон %s)' % (AFTER, data.get('rows'), data.get('range')))
    print('заполнено новых ячеек (совпало с планом): %d (планировалось %d)' % (new_cells, len(FILLS) * 6))
    if fails:
        print('VERIFY FAIL (%d):' % len(fails))
        for x in fails:
            print('  ' + x)
        sys.exit(1)
    print('VERIFY PASS: заполненные не изменены, новые значения только в пустых ячейках, методика сходится')


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'fill':
        step_fill()
    elif cmd == 'verify':
        step_verify()
    else:
        print('использование: tasks_sheet_fills.py fill|verify')
        sys.exit(2)


if __name__ == '__main__':
    main()
