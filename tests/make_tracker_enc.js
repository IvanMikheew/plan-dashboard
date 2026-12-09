/*
 * Генерирует tests/_tracker/kek.enc + tests/_tracker/store.enc — СИНТЕТИЧЕСКИЙ
 * снимок v2 с блоком tracker в контрактном формате (PBKDF2 200k, AES-256-GCM)
 * через tools/crypt.js. Пароль синтетический (TEST_TRACKER_PASSWORD,
 * по умолчанию fixture-test) — НЕ секрет владельца, реальных данных нет.
 *
 * Файлы кладутся в tests/_tracker/, оттуда их подхватывает тестовый сервер
 * (см. README «Тест tracker.html»): тестовая копия tracker.html переопределяет
 * пути data/kek.enc и data/store.enc через location.
 * Запуск: node tests/make_tracker_enc.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, '_tracker');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PW = process.env.TEST_TRACKER_PASSWORD || 'fixture-test';
const CONTENT_KEY = 'fixture-content-key-tracker-0123456789';
const MODE = process.argv.includes('--v2') ? 'v2' : 'v3';
const NO_FRESH = process.argv.includes('--no-fresh');
const NO_STUDY = process.argv.includes('--no-study');   // старый снимок без ключа study

// ---- синтетический снимок v2 / v3 (SPEC §4.3, tz-daily2 §6) ---------------
const today = new Date();
function iso(d) { return d.toISOString().slice(0, 10); }
const marks = {};
// 9 дней подряд (вчера и раньше), сегодня не отмечен
for (let i = 1; i <= 9; i++) {
  const d = new Date(today.getTime() - i * 86400000);
  marks[iso(d)] = true;
}
const todayStr = iso(today);
const yest = iso(new Date(today.getTime() - 86400000));
const defsV2 = [
  { code: 'first_reel', title: 'Первый рилс!', emoji: '🎬', group: 'reels',
    order: 10, desc: 'Первый отмеченный день',
    rule: { type: 'total', target: 1 } },
  { code: 'streak_3', title: 'Серия 3', emoji: '🔥', group: 'streak',
    order: 30, desc: '3 дня подряд', rule: { type: 'streak', target: 3 } },
  { code: 'streak_7', title: 'Серия 7', emoji: '🔥', group: 'streak',
    order: 50, desc: '7 дней подряд', rule: { type: 'streak', target: 7 } },
  { code: 'streak_14', title: 'Серия 14', emoji: '🔥', group: 'streak',
    order: 60, desc: '14 дней подряд', rule: { type: 'streak', target: 14 } },
  { code: 'reels_10', title: '10 рилсов', emoji: '🎬', group: 'reels',
    order: 100, desc: '10 дней всего', rule: { type: 'total', target: 10 } },
  { code: 'week_no_miss', title: 'Неделя без пропусков', emoji: '📅',
    group: 'calendar', order: 80, desc: 'Полная неделя',
    rule: { type: 'calendar_week', target: 7 } },
  { code: 'first_comment', title: 'Первый комментарий', emoji: '💬',
    group: 'social', order: 140, desc: 'Комментарий зрителя',
    rule: { type: 'event', event: 'comment', target: 1 } },
  { code: 'first_money', title: 'Первые деньги', emoji: '💰', group: 'social',
    order: 170, desc: 'Деньги из блога',
    rule: { type: 'event', event: 'money', target: 1 } }
];

const defsV3 = [
  { code: 'first_reel', title: 'Первый рилс!', emoji: '🎬', group: 'reels',
    order: 10, desc: 'Первый отмеченный день', level: 'bronze', rarity: 'common',
    rule: { type: 'total', target: 1 } },
  { code: 'streak_3', title: 'Серия 3', emoji: '🔥', group: 'streak',
    order: 30, desc: '3 дня подряд', level: 'bronze', rarity: 'common',
    rule: { type: 'streak', target: 3 } },
  { code: 'streak_14', title: 'Серия 14', emoji: '🔥', group: 'streak',
    order: 60, desc: '14 дней подряд', level: 'silver', rarity: 'common',
    rule: { type: 'streak', target: 14 } },
  { code: 'streak_30', title: 'Серия 30', emoji: '🏆', group: 'streak',
    order: 70, desc: '30 дней подряд', level: 'gold', rarity: 'rare',
    rule: { type: 'streak', target: 30 } },
  { code: 'streak_365', title: 'Серия 365', emoji: '👑', group: 'streak',
    order: 190, desc: 'Год подряд', level: 'platinum', rarity: 'legendary',
    rule: { type: 'streak', target: 365 } },
  { code: 'reels_10', title: '10 рилсов', emoji: '🎬', group: 'reels',
    order: 250, desc: '10 дней всего', level: 'bronze', rarity: 'common',
    rule: { type: 'total', target: 10 } },
  { code: 'week_no_miss', title: 'Неделя без пропусков', emoji: '📅',
    group: 'calendar', order: 400, desc: 'Полная неделя', level: 'silver', rarity: 'common',
    rule: { type: 'calendar_week', target: 7 } },
  { code: 'night_ok_5', title: 'Дисциплина 5', emoji: '⏱', group: 'rhythm',
    order: 600, desc: '5 отметок до 23:00', level: 'bronze', rarity: 'common',
    rule: { type: 'mark_time', before: '23:00', target: 5 } },
  { code: 'first_comment', title: 'Первый комментарий', emoji: '💬',
    group: 'social', order: 700, desc: 'Комментарий зрителя', level: 'bronze', rarity: 'common',
    rule: { type: 'event', event: 'comment', target: 1 } },
  { code: 'first_money', title: 'Первые деньги', emoji: '💰', group: 'money',
    order: 850, desc: 'Деньги из блога', level: 'gold', rarity: 'rare',
    rule: { type: 'event', event: 'money', target: 1 } },
  { code: 'collect_10', title: '🥉 Бронзовая коллекция', emoji: '🥉', group: 'collection',
    order: 950, desc: '10 ачивок', level: 'bronze', rarity: 'common',
    rule: { type: 'award_count', target: 10 } },
  // секретная НЕ начисленная (замаскирована редуктором — без rule/desc/progress)
  { code: 'secret_night_owl', title: '🤫 Секретная ачивка', emoji: '🤫',
    group: 'secret', order: 1010, desc: '', level: 'platinum', rarity: 'legendary',
    secret: true },
  // секретная НАЧИСЛЕННАЯ (полное название раскрыто)
  { code: 'secret_early_bird', title: 'Ранняя пташка', emoji: '🌅',
    group: 'secret', order: 1020, desc: 'Отметка до 06:30', level: 'gold', rarity: 'rare',
    secret: true, rule: { type: 'mark_time', before: '06:30', target: 1 } }
];

const dayplanV3 = {
  id: 'Б-plan-1',
  ts: new Date().toISOString(),
  generated_at: new Date().toISOString(),
  author: 'bot',
  date: todayStr,
  table_md: [
    '| Время | Задача / событие | P | Источник |',
    '|---|---|---|---|',
    '| 09:00–10:00 | Массаж [календарь] | — | календарь |',
    '| 10:00–12:00 | Буфер: дорога/еда | — | буфер |',
    '| 12:00 | Отчёт по налогам [задача] 💰 двигает цель «Первые 10 000 ₽» | P1 | задачи |',
    '| 22:00 | 🌙 снять рилс | P2 | трекер |',
    '| гибко | Смонтировать рилс 💰 двигает цель «Первые 10 000 ₽» | P1 | план (Б-3) |'
  ].join('\n'),
  sections: {
    overdue: [{ title: 'Сдать отчёт', due: '03.12', due_iso: '2026-12-03' }],
    radar: [
      { date: '2026-12-07', ddmm: '07.12', summary: '2 события (Массаж 15:30; звонок)' },
      { date: '2026-12-08', ddmm: '08.12', summary: 'задача «Отчёт» (дедлайн)' }
    ],
    big_dates: [
      { date: '2026-12-20', ddmm: '20.12', title: 'дедлайн цели «Первые 10 000 ₽»' },
      { date: '2026-12-31', ddmm: '31.12', title: 'Новый год' }
    ],
    goals_note: '',
    streak_line: '🔥 Серия 9 · Рекорд 12 · Всего отмечено 23',
    notes: []
  }
};

const awardsList = NO_FRESH
  ? [{ code: 'streak_3', date: '2026-11-20' }]
  : (MODE === 'v3'
      ? [{ code: 'first_reel', date: yest },
         { code: 'streak_3', date: '2026-11-20' },
         { code: 'secret_early_bird', date: '2026-11-25' }]
      : [{ code: 'first_reel', date: yest },
         { code: 'streak_3', date: '2026-11-20' }]);

const snapshot = {
  ideas: [{ id: 'М-1', title: 'тест', body: '', recorded: '2026-12-01',
            when: 'не задано', priority: '—', status: 'план',
            author: 'mgr', dup_of: null, merged: false }],
  // банк контента (пакет 06.12): колонки шаг/время/результат-признак/цель
  content: [
    { id: 'R-3', title: 'Рилс: ИИ пишет план дня вместо меня',
      body: 'Прикол: сама пишет мне план на день.', recorded: '2026-12-06',
      when: 'ближайшие дни', priority: 'высокий', status: '🔄 в работе',
      author: 'bot', origin: 'идея Б-3', dup_of: null, merged: false,
      step: 'Открыть ноутбук', time: 'вечер',
      sign: 'ролик выложен', goal: 'Первые 10 000 ₽' },
    { id: 'R-1', title: 'Как за 1000 рублей разработать куча всего',
      body: '(с оговоркой про дороговизну времени)', recorded: '2026-12-04',
      when: 'план', priority: '—', status: '✅ сделано', author: 'mgr',
      origin: 'ПЛАН.md R1', dup_of: null, merged: false }
  ],
  dayplan: MODE === 'v3' ? dayplanV3 : null,
  tracker: {
    marks: marks,
    stats: {
      series: 9, record: 12, total: 23, today_marked: false, miss_streak: 0,
      week: { marked: 5, days: 7, from: '2026-11-30', to: '2026-12-06' },
      month: { marked: 12, days: 31, month: iso(today).slice(0, 7) }
    },
    awards: awardsList,
    progress: {
      streak_14: { current: 9, target: 14 },
      reels_10: { current: 7, target: 10 },
      week_no_miss: { current: 5, target: 7 }
    },
    defs: MODE === 'v3' ? defsV3 : defsV2,
    social: {
      comment: { count: 3, first: '2026-11-10' },
      question: { count: 1, first: '2026-11-25' },
      lead: { count: 0, first: null },
      money: { count: 1, first: '2026-12-01' }
    },
    meta: { generated_at: new Date().toISOString(), tz: 'Asia/Krasnoyarsk' }
  },
  meta: { version: MODE === 'v3' ? 3 : 2, updated_at: new Date().toISOString(),
          author: 'store', rules_version: 7 }
};
if (MODE === 'v3') {
  snapshot.plans = {
    goals: [{ id: 'Ц-1', title: 'Первые 10 000 ₽', keywords: ['рилс', 'налог'],
              money: true, deadline: '2026-12-20', order: 1, active: true }],
    dates: [{ id: 'Д-1', date: '2026-12-31', title: 'Новый год', big: true }],
    meta: { goals: 1, dates: 1, skipped: 0 }
  };
}

if (MODE === 'v3' && !NO_STUDY) {
  // ТЗ tz-treker-ucheby T5: ключ study (аддитивно) — синтетика для вкладки
  const studyMarks = {};
  for (const i of [1, 2, 3, 5, 6]) {
    studyMarks[iso(new Date(today.getTime() - i * 86400000))] = true;
  }
  studyMarks[iso(new Date(today.getTime() - 4 * 86400000))] = false;
  const studyItems = [
    { code: 'mmt.kambalovidnoi-myshcy', group: 'mmt',
      title: 'ММТ: тест камбаловидной', emoji: '🩺', status: 'full',
      desc: 'Курс ММТ (Касаткин): камбаловидной', updated: yest },
    { code: 'mmt.deltovidnoi-myshcy', group: 'mmt',
      title: 'ММТ: тест дельтовидной', emoji: '🩺', status: 'partial',
      desc: 'Курс ММТ (Касаткин): дельтовидной', updated: todayStr },
    { code: 'mmt.grushevidnoi-myshcy', group: 'mmt',
      title: 'ММТ: тест грушевидной', emoji: '🩺', status: 'none',
      desc: '', updated: '' },
    { code: 'chains.sbl', group: 'chains',
      title: 'Поверхностная задняя МФЦ', emoji: '🧬', status: 'full',
      desc: 'Поверхностная задняя миофасциальная цепь (Myers: SBL)',
      updated: '2026-12-05' },
    { code: 'chains.sfl', group: 'chains',
      title: 'Поверхностная фронтальная МФЦ', emoji: '🧬', status: 'none',
      desc: '', updated: '' },
    { code: 'triggers.kambalovidnaya-myshca', group: 'triggers',
      title: 'ТТ: Камбаловидная мышца', emoji: '💥', status: 'none',
      desc: '', updated: '' }
  ];
  snapshot.study = {
    marks: studyMarks,
    stats: { days_done: 5, series: 2, total_items: 143,
             closed: 2, started: 3 },
    groups: [
      { id: 'mmt', title: 'ММТ', emoji: '💪', total: 69, closed: 1,
        started: 2, pct_closed: 1, pct_started: 3 },
      { id: 'chains', title: 'Цепи', emoji: '🔗', total: 10, closed: 1,
        started: 1, pct_closed: 10, pct_started: 10 },
      { id: 'triggers', title: 'Триггеры', emoji: '💥', total: 64,
        closed: 0, started: 0, pct_closed: 0, pct_started: 0 }
    ],
    items: studyItems,
    feed: [
      { date: yest, op: 'milestone', code: null,
        title: 'Веха: chains 10%', status: null, detail: null },
      { date: yest, op: 'learn', code: 'mmt.kambalovidnoi-myshcy',
        title: 'ММТ: тест камбаловидной', status: 'full',
        detail: 'тест на камбаловидную' },
      { date: todayStr, op: 'learn', code: 'mmt.deltovidnoi-myshcy',
        title: 'ММТ: тест дельтовидной', status: 'partial',
        detail: 'дельтовидная' },
      { date: '2026-12-05', op: 'apply', code: 'chains.sbl',
        title: 'Поверхностная задняя МФЦ', status: null,
        detail: 'применил на сеансе' },
      { date: '2026-12-04', op: 'reset', code: 'mmt.grushevidnoi-myshcy',
        title: 'ММТ: тест грушевидной', status: null, detail: null }
    ],
    meta: { built_at: new Date().toISOString(), registry_version: 1 }
  };
}

const snapFile = path.join(OUT_DIR, '_snapshot.json');
const keyFile = path.join(OUT_DIR, '_content_key.txt');
fs.writeFileSync(snapFile, JSON.stringify(snapshot), 'utf8');
fs.writeFileSync(keyFile, CONTENT_KEY, 'utf8');

function crypt(args, env) {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'crypt.js')].concat(args),
    { env: Object.assign({}, process.env, env), stdio: ['ignore', 'inherit', 'inherit'] });
}

try {
  // store.enc: CONTENT_ENC_KEY -> снимок (--key-env)
  crypt(['encrypt', '--in', snapFile, '--out', path.join(OUT_DIR, 'store.enc'),
         '--key-env', 'CONTENT_ENC_KEY'],
    { CONTENT_ENC_KEY: CONTENT_KEY, PLAN_PASSWORD: '' });
  // kek.enc: пароль теста -> CONTENT_ENC_KEY (дефолтный PLAN_PASSWORD)
  crypt(['encrypt', '--in', keyFile, '--out', path.join(OUT_DIR, 'kek.enc')],
    { PLAN_PASSWORD: PW, CONTENT_ENC_KEY: '' });
} finally {
  try { fs.unlinkSync(snapFile); } catch (e) {}
  try { fs.unlinkSync(keyFile); } catch (e) {}
}
console.log('OK: ' + OUT_DIR + ' (password: ' + PW + ')');
