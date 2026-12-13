# -*- coding: utf-8 -*-
"""Уборка Google Таблицы задач владельца (одноразовый инструмент, 2026-12-13).

Шаги:
  python tasks_sheet_cleanup.py backup   - sheet_read ВСЕХ строк -> снимок "до"
  python tasks_sheet_cleanup.py plan     - анализ: пустые строки + заполнение
                                           пустых дедлайнов/важности по справочнику
  python tasks_sheet_cleanup.py apply    - выполнить план (заполнение ячеек ->
                                           удаление пустых строк)
  python tasks_sheet_cleanup.py verify   - sheet_read "после" + сверка с бэкапом

ЖЁСТКОЕ ПРАВИЛО: уже заполненные данные НЕ МЕНЯЮТСЯ (кроме удаления пустых
строк). Секреты (CALENDAR_API_URL / CALENDAR_API_TOKEN) читаются из .env и
НИКОГДА не печатаются. Артефакты шагов лежат в tools/_tmp/tasks_sheet/.
"""
import difflib
import json
import os
import re
import sys
import urllib.request
from datetime import datetime

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(encoding='utf-8', errors='replace')

SPREADSHEET_ID = '1dxHsrEs88DZoG6D1bbfVTpePUEhps2_8aVwxmH4qxFw'
OUT_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), '_tmp', 'tasks_sheet')
BACKUP = os.path.join(OUT_DIR, 'backup_before.json')
AFTER = os.path.join(OUT_DIR, 'after.json')
PLAN = os.path.join(OUT_DIR, 'cleanup_plan.json')

# Справочник из плана владельца 13.12: задача -> (дедлайн, важность).
REFERENCE = [
    ('Кейсы до/после на первый экран', '2026-12-14', 'P1'),
    ('Написать Сергею - касание №3', '2026-12-13', 'P1'),
    ('Сертификат G - к запуску', '2026-12-15', 'P1'),
    ('Договорённости по доходу', '2026-12-17', 'P1'),
    ('Продажи ботов', '2026-12-17', 'P1'),
    ('Цифры посчитать', '2026-12-17', 'P1'),
    ('Авито: карточки+объявление', '2026-12-15', 'P1'),
    ('Предложение Лизе', '2026-12-20', 'P1'),
    ('Матрица приоритизации', '2026-12-19', 'P2'),
    ('Задачи месяца через матрицу', '2026-12-19', 'P3'),
    ('База клиентов вернуть/не трогать', '2026-12-17', 'P2'),
    ('Рилс снять', '2026-12-13', 'P2'),
    ('ММТ практика', 'ежедневно', 'P2'),
    ('Видео смонтировать', '2026-12-26', 'P3'),
    ('М-71 массаж в офисы', 'скоро', 'P2'),
    ('Звонок маме Лизы', '2026-12-25', 'P2'),
    ('Работаю до 16:00', 'ежедневно', 'правило'),
    ('Прогулка', 'ежедневно', 'ритм'),
]


def load_env():
    env = {}
    with open(r'C:\Users\user\Desktop\opencode\.env', encoding='utf-8') as f:
        for line in f:
            if '=' in line and not line.strip().startswith('#'):
                k, v = line.split('=', 1)
                env[k.strip()] = v.strip()
    return env


ENV = load_env()


def api(action, **body):
    """POST к нашему Apps Script API. Секреты не печатает."""
    body = {'action': action, **body}
    req = urllib.request.Request(
        ENV['CALENDAR_API_URL'] + '?token=' + ENV['CALENDAR_API_TOKEN'],
        data=json.dumps(body, ensure_ascii=False).encode('utf-8'),
        headers={'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(req, timeout=120) as r:
        out = json.loads(r.read().decode('utf-8'))
    if not out.get('ok'):
        raise RuntimeError(out.get('error'))
    return out


def norm(s):
    s = str(s).lower().replace('ё', 'е')
    s = re.sub(r'[-–—]', ' ', s)
    s = re.sub(r'[^\w\s]', ' ', s)
    return re.sub(r'\s+', ' ', s).strip()


def is_empty_row(row):
    return all(str(c).strip() == '' for c in row)


def read_all():
    return api('sheet_read', spreadsheetId=SPREADSHEET_ID)


def cell_text(c):
    if c is None:
        return ''
    return str(c).strip()


def find_cols(values):
    """Определить колонки шапки: задача / дедлайн / важность."""
    header = [cell_text(c) for c in values[0]]
    task_col = dl_col = pr_col = None
    for i, h in enumerate(header):
        hn = norm(h)
        if task_col is None and ('задач' in hn or 'назван' in hn or 'что сдел' in hn):
            task_col = i
        elif dl_col is None and ('дедлайн' in hn or 'срок' in hn or 'deadline' in hn):
            dl_col = i
        elif pr_col is None and ('важн' in hn or 'приоритет' in hn or hn == 'p' or 'priority' in hn):
            pr_col = i
    return header, task_col, dl_col, pr_col


def step_backup():
    os.makedirs(OUT_DIR, exist_ok=True)
    data = read_all()
    snap = {
        'saved_at': datetime.now().isoformat(timespec='seconds'),
        'spreadsheetId': SPREADSHEET_ID,
        'sheetName': data.get('sheetName'),
        'range': data.get('range'),
        'rows': data.get('rows'),
        'cols': data.get('cols'),
        'values': data.get('values'),
    }
    with open(BACKUP, 'w', encoding='utf-8') as f:
        json.dump(snap, f, ensure_ascii=False, indent=1)
    values = snap['values']
    empties = [i + 1 for i, r in enumerate(values) if is_empty_row(r)]
    print('BACKUP OK: лист "%s", диапазон %s, строк %d, колонок %d'
          % (snap['sheetName'], snap['range'], snap['rows'], snap['cols']))
    print('снимок: %s' % BACKUP)
    print('пустые строки: %s' % (empties if empties else 'нет'))
    for i, r in enumerate(values):
        mark = ' (ПУСТАЯ)' if is_empty_row(r) else ''
        cells = ' | '.join(cell_text(c) for c in r)
        print('%3d%s: %s' % (i + 1, mark, cells))


def best_match(task_text):
    tn = norm(task_text)
    if not tn:
        return None, 0.0
    best, ratio = None, 0.0
    for name, dl, pr in REFERENCE:
        rn = norm(name)
        r = difflib.SequenceMatcher(None, tn, rn).ratio()
        # взаимное включение тоже считаем совпадением
        if rn in tn or tn in rn:
            r = max(r, 0.85)
        if r > ratio:
            best, ratio = (name, dl, pr), r
    return best, ratio


def step_plan():
    with open(BACKUP, encoding='utf-8') as f:
        snap = json.load(f)
    values = snap['values']
    header, task_col, dl_col, pr_col = find_cols(values)
    print('шапка: %s' % ' | '.join(header))
    print('колонки: задача=%s дедлайн=%s важность=%s (0-based)'
          % (task_col, dl_col, pr_col))
    if task_col is None or dl_col is None or pr_col is None:
        print('STOP: не все колонки найдены по шапке — укажи колонки вручную')
        return

    empty_rows, fills, not_found, skip_filled = [], [], [], []
    used = set()
    for i, row in enumerate(values):
        rn = i + 1  # 1-based номер строки в таблице
        if is_empty_row(row):
            empty_rows.append(rn)
            continue
        task = cell_text(row[task_col]) if task_col < len(row) else ''
        if rn == 1 and task_col is not None and norm(task) == norm(header[task_col]):
            continue  # шапка
        m, ratio = best_match(task)
        if m is None or ratio < 0.6:
            not_found.append({'row': rn, 'task': task})
            continue
        name, dl, pr = m
        used.add(name)
        for col, val, what in ((dl_col, dl, 'дедлайн'), (pr_col, pr, 'важность')):
            cur = cell_text(row[col]) if col < len(row) else ''
            if cur == '':
                fills.append({'row': rn, 'col': col + 1, 'value': val,
                              'task': task, 'matched': name, 'what': what})
            else:
                skip_filled.append({'row': rn, 'col': col + 1, 'existing': cur,
                                    'task': task, 'what': what})

    # пустые строки ТОЛЬКО между заполненными (перв/последняя непустая)
    non_empty_idx = [i + 1 for i, r in enumerate(values) if not is_empty_row(r)]
    if non_empty_idx:
        lo, hi = non_empty_idx[0], non_empty_idx[-1]
        empty_rows = [r for r in empty_rows if lo < r < hi]

    plan = {
        'made_at': datetime.now().isoformat(timespec='seconds'),
        'sheetName': snap['sheetName'],
        'cols': {'task': task_col + 1, 'deadline': dl_col + 1, 'priority': pr_col + 1},
        'empty_rows': empty_rows,
        'fills': fills,
        'not_found': not_found,
        'skip_filled': skip_filled,
        'ref_unused': [n for n, _, _ in REFERENCE if n not in used],
    }
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(PLAN, 'w', encoding='utf-8') as f:
        json.dump(plan, f, ensure_ascii=False, indent=1)
    print('\nПЛАН: %s' % PLAN)
    print('пустые строки между данными (удалить): %s' % (empty_rows or 'нет'))
    print('заполнить ячеек: %d' % len(fills))
    for fl in fills:
        print('  стр.%d кол.%d = %r (%s; задача "%s" -> "%s")'
              % (fl['row'], fl['col'], fl['value'], fl['what'], fl['task'], fl['matched']))
    print('не найдено в справочнике (не трогаем): %s'
          % ([('%d:%s' % (x['row'], x['task'])) for x in not_found] or 'нет'))
    print('справочник, не встретившийся в таблице: %s' % (plan['ref_unused'] or 'нет'))
    print('уже заполненные дедлайн/важность (не трогаем): %d' % len(skip_filled))


def step_apply():
    with open(PLAN, encoding='utf-8') as f:
        plan = json.load(f)
    # 1) сначала заполняем пустые ячейки (индексы строк ещё не сдвинуты)
    done_cells = 0
    for fl in plan['fills']:
        n, letters = fl['col'], ''
        while n > 0:
            n, rem = divmod(n - 1, 26)
            letters = chr(ord('A') + rem) + letters
        rng = '%s%d' % (letters, fl['row'])
        api('sheet_write', spreadsheetId=SPREADSHEET_ID,
            sheetName=plan['sheetName'], range=rng, values=[[fl['value']]])
        done_cells += 1
        print('заполнено %s = %r' % (rng, fl['value']))
    # 2) потом удаляем пустые строки одним вызовом (снизу вверх внутри API)
    deleted = 0
    if plan['empty_rows']:
        out = api('sheet_delete_rows', spreadsheetId=SPREADSHEET_ID,
                  sheetName=plan['sheetName'], rows=plan['empty_rows'])
        deleted = out.get('deleted', 0)
        print('удалено строк: %d (номера до удаления: %s)' % (deleted, plan['empty_rows']))
    print('APPLY OK: ячеек заполнено %d, строк удалено %d' % (done_cells, deleted))


def as_text(c):
    if c is None:
        return ''
    s = str(c).strip()
    return s


def cell_equal(b, a):
    """Сравнение ячейки бэкапа (b) с ячейкой после (a): точное совпадение текста
    либо совпадение по дате (ISO-строка даты из Sheets)."""
    if as_text(b) == as_text(a):
        return True
    # даты: "2026-12-14" против "2026-12-14T07:00:00.000Z"
    bd = as_text(b)[:10]
    ad = as_text(a)[:10]
    if re.match(r'^\d{4}-\d{2}-\d{2}$', bd) and bd == ad:
        return True
    # числа: 2 против 2.0
    try:
        return float(b) == float(a)
    except (TypeError, ValueError):
        return False


def step_verify():
    with open(BACKUP, encoding='utf-8') as f:
        before = json.load(f)['values']
    data = read_all()
    after = data['values']
    os.makedirs(OUT_DIR, exist_ok=True)
    with open(AFTER, 'w', encoding='utf-8') as f:
        json.dump({'saved_at': datetime.now().isoformat(timespec='seconds'),
                   'sheetName': data.get('sheetName'), 'range': data.get('range'),
                   'rows': data.get('rows'), 'cols': data.get('cols'),
                   'values': after}, f, ensure_ascii=False, indent=1)

    with open(PLAN, encoding='utf-8') as f:
        plan = json.load(f)
    fills_map = {}
    for fl in plan['fills']:
        fills_map.setdefault(fl['row'], {})[fl['col'] - 1] = fl['value']

    before_ne = [(i + 1, r) for i, r in enumerate(before) if not is_empty_row(r)]
    after_ne = [(i + 1, r) for i, r in enumerate(after) if not is_empty_row(r)]
    fails = []

    if len(before_ne) != len(after_ne):
        fails.append('число непустых строк изменилось: %d -> %d'
                     % (len(before_ne), len(after_ne)))

    for (bri, brow), (ari, arow) in zip(before_ne, after_ne):
        for j in range(max(len(brow), len(arow))):
            b = brow[j] if j < len(brow) else ''
            a = arow[j] if j < len(arow) else ''
            if as_text(b) != '':
                if not cell_equal(b, a):
                    fails.append('стр.%d->%d кол.%d: было %r стало %r (ЗАПОЛНЕННОЕ ИЗМЕНЕНО)'
                                 % (bri, ari, j + 1, as_text(b), as_text(a)))
            else:
                want = fills_map.get(bri, {}).get(j)
                if want is not None:
                    if not (cell_equal(want, a) or as_text(want) == as_text(a)):
                        fails.append('стр.%d->%d кол.%d: ожидалось %r, стало %r (заполнение не применилось)'
                                     % (bri, ari, j + 1, want, as_text(a)))
                elif as_text(a) != '':
                    fails.append('стр.%d->%d кол.%d: было пусто, стало %r (ЛИШНЕЕ ИЗМЕНЕНИЕ)'
                                 % (bri, ari, j + 1, as_text(a)))

    # пустых строк между данными быть не должно
    if after_ne:
        lo, hi = after_ne[0][0], after_ne[-1][0]
        gaps = [i + 1 for i, r in enumerate(after) if is_empty_row(r) and lo < i + 1 < hi]
        if gaps:
            fails.append('после остались пустые строки между данными: %s' % gaps)

    print('снимок "после": %s (строк %d, диапазон %s)' % (AFTER, data.get('rows'), data.get('range')))
    print('непустых строк: было %d, стало %d' % (len(before_ne), len(after_ne)))
    if fails:
        print('VERIFY FAIL (%d):' % len(fails))
        for f_ in fails:
            print('  ' + f_)
        sys.exit(1)
    print('VERIFY PASS: заполненные данные не изменены, дыр нет, заполнения применились')


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else ''
    if cmd == 'backup':
        step_backup()
    elif cmd == 'plan':
        step_plan()
    elif cmd == 'apply':
        step_apply()
    elif cmd == 'verify':
        step_verify()
    else:
        print('использование: tasks_sheet_cleanup.py backup|plan|apply|verify')
        sys.exit(2)


if __name__ == '__main__':
    main()
