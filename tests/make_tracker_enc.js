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

// ---- синтетический снимок v2 (SPEC §4.3) ----------------------------------
const today = new Date();
function iso(d) { return d.toISOString().slice(0, 10); }
const marks = {};
// 9 дней подряд (вчера и раньше), сегодня не отмечен
for (let i = 1; i <= 9; i++) {
  const d = new Date(today.getTime() - i * 86400000);
  marks[iso(d)] = true;
}
const yest = iso(new Date(today.getTime() - 86400000));
const defs = [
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

const snapshot = {
  ideas: [{ id: 'М-1', title: 'тест', body: '', recorded: '2026-12-01',
            when: 'не задано', priority: '—', status: 'план',
            author: 'mgr', dup_of: null, merged: false }],
  dayplan: null,
  tracker: {
    marks: marks,
    stats: {
      series: 9, record: 12, total: 23, today_marked: false, miss_streak: 0,
      week: { marked: 5, days: 7, from: '2026-11-30', to: '2026-12-06' },
      month: { marked: 12, days: 31, month: iso(today).slice(0, 7) }
    },
    awards: [
      { code: 'first_reel', date: yest },      // свежая (<48ч) -> «новая»
      { code: 'streak_3', date: '2026-11-20' } // старая
    ],
    progress: {
      streak_14: { current: 9, target: 14 },   // в процессе (серия 9)
      reels_10: { current: 7, target: 10 },    // 7/10 — как в ТЗ (A6)
      week_no_miss: { current: 5, target: 7 }
    },
    defs: defs,
    social: {
      comment: { count: 3, first: '2026-11-10' },
      question: { count: 1, first: '2026-11-25' },
      lead: { count: 0, first: null },
      money: { count: 1, first: '2026-12-01' }
    },
    meta: { generated_at: new Date().toISOString(), tz: 'Asia/Krasnoyarsk' }
  },
  meta: { version: 2, updated_at: new Date().toISOString(), author: 'store',
          rules_version: 7 }
};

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
