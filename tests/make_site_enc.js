/*
 * Генерирует tests/_site/data/{kek.enc,store.enc} — СИНТЕТИЧЕСКИЙ снимок v3
 * (ideas с колонками шаг/время/признак/цель + content R-1..R-3) в контрактном
 * формате (PBKDF2 200k, AES-256-GCM) через tools/crypt.js.
 * Пароль синтетический TEST_SITE_PASSWORD (по умолчанию fixture-test) —
 * НЕ секрет владельца, реальных данных в файле нет.
 * Запуск: node tests/make_site_enc.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, '_site', 'data');
fs.mkdirSync(OUT_DIR, { recursive: true });

const PW = process.env.TEST_SITE_PASSWORD || 'fixture-test';
const CONTENT_KEY = 'fixture-content-key-site-0123456789abcdef';

const snapshot = {
  ideas: [
    { id: 'М-1', title: 'Снять рилс про план дня', body: 'Прикол: сама пишет план',
      recorded: '2026-12-06', when: 'ближайшие дни', priority: 'Тир 2',
      status: '🔄 в работе', author: 'mgr', dup_of: null, merged: false,
      step: 'Открыть ноутбук', time: 'вечер', sign: 'ролик выложен',
      goal: 'Первые 10 000 ₽' },
    { id: 'Б-4', title: 'Рилс: как я обновил прошивку телека', body: 'Формат от противного',
      recorded: '2026-12-06', when: 'не задано', priority: 'P2',
      status: 'план', author: 'bot', dup_of: null, merged: false },
    { id: 'М-2', title: 'Готовая задача', body: 'сделано вчера',
      recorded: '2026-12-04', when: 'декабрь', priority: 'Тир 1',
      status: '✅ сделано', author: 'mgr', dup_of: null, merged: false }
  ],
  content: [
    { id: 'R-1', title: 'Как за 1000 рублей разработать куча всего',
      body: '(с оговоркой про дороговизну времени)', recorded: '2026-12-04',
      when: 'план', priority: '—', status: '✅ сделано', author: 'mgr',
      origin: 'ПЛАН.md R1', dup_of: null, merged: false },
    { id: 'R-2', title: 'Голосовое в чат — и три события уже в календаре',
      body: '(как я автоматизировал календарь)', recorded: '2026-12-04',
      when: 'план', priority: '—', status: 'план', author: 'mgr',
      origin: 'ПЛАН.md R2', dup_of: null, merged: false },
    { id: 'R-3', title: 'Рилс: ИИ пишет план дня вместо меня',
      body: 'Прикол: сама пишет мне план на день.', recorded: '2026-12-06',
      when: 'ближайшие дни', priority: 'высокий', status: '🔄 в работе',
      author: 'bot', origin: 'идея Б-3', dup_of: null, merged: false }
  ],
  dayplan: null,
  tracker: null,
  meta: { version: 3, updated_at: '2026-12-06T12:00:00+07:00',
          author: 'store', rules_version: 2 }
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
  crypt(['encrypt', '--in', snapFile, '--out', path.join(OUT_DIR, 'store.enc'),
         '--key-env', 'CONTENT_ENC_KEY'],
    { CONTENT_ENC_KEY: CONTENT_KEY, PLAN_PASSWORD: '' });
  crypt(['encrypt', '--in', keyFile, '--out', path.join(OUT_DIR, 'kek.enc')],
    { PLAN_PASSWORD: PW, CONTENT_ENC_KEY: '' });
} finally {
  try { fs.unlinkSync(snapFile); } catch (e) {}
  try { fs.unlinkSync(keyFile); } catch (e) {}
}

// страницы копируются в _site/ — тогда fetch('data/kek.enc') берёт синтетику
for (const f of ['ideas.html', 'content.html']) {
  fs.copyFileSync(path.join(ROOT, f), path.join(__dirname, '_site', f));
}
console.log('OK: ' + OUT_DIR + ' (password: ' + PW + ')');
