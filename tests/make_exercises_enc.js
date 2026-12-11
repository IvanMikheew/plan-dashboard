/*
 * Генерирует tests/_exercises/ — СИНТЕТИЧЕСКИЕ фикстуры вкладки «База упражнений»
 * и публичной страницы ex.html (ТЗ: тестовый режим приёмки БЕЗ боевых секретов):
 *
 *   tests/_exercises/kek.enc              — пароль теста -> CONTENT_ENC_KEY
 *   tests/_exercises/store.enc            — минимальный снимок v3 (для авто-входа
 *                                           с ideas.html / tracker.html)
 *   tests/_exercises/plan.enc             — крошечный план (для авто-входа с index.html)
 *   tests/_exercises/exercises.enc        — синтетический каталог (12 упр., 3 раздела)
 *   tests/_exercises/exercises-open.json  — ОТКРЫТЫЙ синтетический каталог (для ex.html)
 *   tests/_exercises/media/{id}.gif       — открытые гиф упражнений (как в
 *                                           exercises-media/ боевого репо)
 *
 * Формат контейнера каталога — ТОТ ЖЕ (tools/crypt.js, PBKDF2 200k -> AES-256-GCM).
 * Медиа НЕ шифруются (вариант А: данные упражнений публичные) — как и в бою.
 * Пароль синтетический (TEST_EXERCISES_PASSWORD, по умолчанию fixture-test),
 * CONTENT_ENC_KEY синтетический и СОВПАДАЕТ с make_tracker_enc.js, чтобы
 * тестовые kek/store/tracker-фикстуры были взаимозаменяемы. Реальных данных нет.
 *
 * Гиф-фикстуры: по умолчанию берутся из каталога упражнений (локально, в git
 * tests/_exercises/ не идёт — см. .gitignore); если каталога нет — минимальный
 * 1x1 GIF (статичный, для проверки загрузки).
 *
 * Запуск: node tests/make_exercises_enc.js [--media-src <каталог videos>]
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const OUT_DIR = path.join(__dirname, '_exercises');
const MEDIA_DIR = path.join(OUT_DIR, 'media');
fs.mkdirSync(MEDIA_DIR, { recursive: true });

const PW = process.env.TEST_EXERCISES_PASSWORD || 'fixture-test';
// тот же синтетический ключ, что в make_tracker_enc.js (фикстуры взаимозаменяемы)
const CONTENT_KEY = 'fixture-content-key-tracker-0123456789';

const argIdx = process.argv.indexOf('--media-src');
const MEDIA_SRC = argIdx >= 0 ? process.argv[argIdx + 1] :
  path.join('C:\\Users\\user\\Desktop\\opencode\\документы\\база-упражнений',
            'exercises-dataset-main', 'videos');

function crypt(args, env) {
  execFileSync(process.execPath, [path.join(ROOT, 'tools', 'crypt.js')].concat(args),
    { env: Object.assign({}, process.env, env), stdio: ['ignore', 'inherit', 'inherit'] });
}

// ---- синтетический каталог (12 упр., 3 раздела) ------------------------------
const SECTIONS = [
  { key: 'waist', ru: 'Кор (пресс/поясница)', anchor: 'sec-waist' },
  { key: 'back', ru: 'Спина', anchor: 'sec-back' },
  { key: 'cardio', ru: 'Кардио', anchor: 'sec-cardio' },
];
const NAMES = {
  waist: [['Скручивания (тест)', 'test crunch'], ['Планка (тест)', 'test plank'],
          ['Велосипед (тест)', 'test bicycle'], ['Ножницы (тест)', 'test scissors'],
          ['Подъём ног (тест)', 'test leg raise']],
  back: [['Тяга (тест)', 'test row'], ['Гиперэкстензия (тест)', 'test hyperextension'],
         ['Пуловер (тест)', 'test pullover'], ['Мостик (тест)', 'test bridge']],
  cardio: [['Прыжки (тест)', 'test jump rope'], ['Бег на месте (тест)', 'test jog'],
           ['Степ-ап (тест)', 'test step up']],
};
const EQ = ['свой вес', 'гантели', 'блок'];
const MUSCLES = [
  { target: 'пресс', also: ['сгибатели бедра', 'поясница'] },
  { target: 'широчайшие спины', also: ['бицепс'] },
  { target: 'ягодичные', also: ['квадрицепсы'] },
];
const INSTR = 'Техника (тест): исходное положение — ровно, движения плавные, '
  + 'дыхание не задерживать. Повторить нужное число раз. Это синтетическая запись '
  + 'для проверки вёрстки блока «Техника».';

const items = [];
let n = 0;
for (const s of SECTIONS) {
  for (const [ru, en] of NAMES[s.key]) {
    n += 1;
    const id = String(9000 + n);
    items.push({
      id, ru, en,
      body: s.ru, bodyKey: s.key,
      eq: EQ[n % EQ.length], eqKey: EQ[n % EQ.length],
      muscles: MUSCLES[n % MUSCLES.length],
      instr: INSTR,
      gif: 1,
    });
  }
}
const payload = {
  generated: new Date().toISOString(),
  count: items.length,
  attribution: '© Gym Visual — https://gymvisual.com/ — анимации; тексты — MIT.',
  sections: SECTIONS.map((s) => Object.assign({}, s,
    { count: items.filter((it) => it.bodyKey === s.key).length })),
  items,
};

// ---- исходники гиф ----------------------------------------------------------
const GIF_1PX = Buffer.from(
  'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const realGifs = fs.existsSync(MEDIA_SRC)
  ? fs.readdirSync(MEDIA_SRC).filter((f) => f.toLowerCase().endsWith('.gif'))
      .map((f) => path.join(MEDIA_SRC, f))
  : [];
if (realGifs.length) {
  console.log('гиф-фикстуры: реальные из ' + MEDIA_SRC + ' (' + realGifs.length + ' шт., локально, в git не идут)');
} else {
  console.log('гиф-фикстуры: каталог не найден — минимальный 1x1 GIF (статичный)');
}

// ---- шифрование (всё через tools/crypt.js) ----------------------------------
const payloadFile = path.join(OUT_DIR, '_payload.json');
const keyFile = path.join(OUT_DIR, '_content_key.txt');
const planFile = path.join(OUT_DIR, '_plan.md');
const storeFile = path.join(OUT_DIR, '_store.json');
fs.writeFileSync(payloadFile, JSON.stringify(payload), 'utf8');
// открытый каталог для ex.html (тот же набор полей, что в боевом exercises-open.json)
fs.writeFileSync(path.join(OUT_DIR, 'exercises-open.json'), JSON.stringify({
  generated: payload.generated,
  count: payload.count,
  attribution: payload.attribution,
  items: items.map((it) => ({
    id: it.id, ru: it.ru, en: it.en, body: it.body, eq: it.eq,
    muscles: it.muscles, instr: it.instr, gif: it.gif,
  })),
}), 'utf8');
fs.writeFileSync(keyFile, CONTENT_KEY, 'utf8');
fs.writeFileSync(planFile, '# План (тестовая фикстура)\n\nСтрока для проверки авто-входа.\n', 'utf8');
fs.writeFileSync(storeFile, JSON.stringify({
  ideas: [], content: [], dayplan: null,
  tracker: {
    marks: {}, stats: { series: 0, record: 0, total: 0, today_marked: false,
                        miss_streak: 0, week: 0, month: 0 },
    awards: [], progress: {}, defs: [], social: {}, meta: {},
  },
  plans: [],
  meta: { version: 3, updated_at: new Date().toISOString() },
}), 'utf8');

// kek.enc и plan.enc: пароль теста -> … (дефолтный PLAN_PASSWORD);
// план index.html расшифровывается ПАРОЛЕМ сайта, а не CONTENT_ENC_KEY
crypt(['encrypt', '--in', keyFile, '--out', path.join(OUT_DIR, 'kek.enc')],
  { PLAN_PASSWORD: PW, CONTENT_ENC_KEY: '' });
crypt(['encrypt', '--in', planFile, '--out', path.join(OUT_DIR, 'plan.enc')],
  { PLAN_PASSWORD: PW, CONTENT_ENC_KEY: '' });
// store/exercises/media: CONTENT_ENC_KEY (--key-env)
for (const [src, dst] of [
  [storeFile, path.join(OUT_DIR, 'store.enc')],
  [payloadFile, path.join(OUT_DIR, 'exercises.enc')],
]) {
  crypt(['encrypt', '--in', src, '--out', dst, '--key-env', 'CONTENT_ENC_KEY'],
    { CONTENT_ENC_KEY: CONTENT_KEY, PLAN_PASSWORD: '' });
}

items.forEach((it, i) => {
  // открытые гиф-фикстуры: копия источника как exercises-media/{id}.gif (без шифрования)
  const srcGif = realGifs.length ? realGifs[i % realGifs.length] : null;
  const plainGif = srcGif || path.join(OUT_DIR, '_1px.gif');
  if (!srcGif) fs.writeFileSync(plainGif, GIF_1PX);
  fs.copyFileSync(plainGif, path.join(MEDIA_DIR, it.id + '.gif'));
});

// самопроверка: расшифровать каталог назад + открытый JSON
const back = execFileSync(process.execPath,
  [path.join(ROOT, 'tools', 'crypt.js'), 'decrypt', '--in', path.join(OUT_DIR, 'exercises.enc'),
   '--key-env', 'CONTENT_ENC_KEY'],
  { env: Object.assign({}, process.env, { CONTENT_ENC_KEY: CONTENT_KEY, PLAN_PASSWORD: '' }) });
const backObj = JSON.parse(String(back));
if (backObj.count !== items.length) throw new Error('round-trip count mismatch');
const openObj = JSON.parse(fs.readFileSync(path.join(OUT_DIR, 'exercises-open.json'), 'utf8'));
if (openObj.count !== items.length || openObj.items[0].instr === undefined) {
  throw new Error('exercises-open.json mismatch');
}

for (const f of [payloadFile, keyFile, planFile, storeFile, path.join(OUT_DIR, '_1px.gif')]) {
  try { fs.unlinkSync(f); } catch (e) {}
}
console.log('OK: tests/_exercises/ — kek/store/plan/exercises + exercises-open.json'
  + ' + открытые media ×' + items.length
  + ' (пароль: ' + PW + ', реальных данных нет)');
