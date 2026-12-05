'use strict';
// Генерация tools/apps-script/Без названия.js из tools/Code.gs с подстановкой
// РЕАЛЬНОГО WRITE_TOKEN: значение берётся из текущего живого файла (он хранится
// локально и НЕ коммитится), в git попадает только Code.gs с заглушкой.
// Запуск: node tools/sync_live_apps_script.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const codePath = path.join(root, 'tools', 'Code.gs');
const livePath = path.join(root, 'tools', 'apps-script', 'Без названия.js');
const PLACEHOLDER = 'ВСТАВЬТЕ_СЕКРЕТНЫЙ_ТОКЕН';

const code = fs.readFileSync(codePath, 'utf8').replace(/^\uFEFF/, '');
let token = null;
if (fs.existsSync(livePath)) {
  const m = fs.readFileSync(livePath, 'utf8').match(/var WRITE_TOKEN = '([^']*)';/);
  if (m) token = m[1];
}
if (!token || token === PLACEHOLDER) {
  console.error('SYNC FAIL: реальный WRITE_TOKEN не найден в текущем живом файле (или это заглушка)');
  process.exit(1);
}
const esc = token.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const out = code.replace("var WRITE_TOKEN = '" + PLACEHOLDER + "';",
  "var WRITE_TOKEN = '" + esc + "';");
if (out === code) {
  console.error('SYNC FAIL: строка WRITE_TOKEN не найдена в Code.gs');
  process.exit(1);
}
fs.writeFileSync(livePath, out);
console.log('SYNC OK: живой исходник обновлён из Code.gs (токен подставлен, значение не выводится)');
