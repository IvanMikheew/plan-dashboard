'use strict';
// Синхронизация первого ```javascript-блока в tools/apps_script_setup.md
// с содержимым tools/Code.gs (единственный разрешённый способ правки блока;
// байт-в-байт сверку делает tests/test_code_gs.js).
// Запуск: node tools/sync_apps_script_md.js
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const codePath = path.join(root, 'tools', 'Code.gs');
const mdPath = path.join(root, 'tools', 'apps_script_setup.md');

const code = fs.readFileSync(codePath, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\s+$/, '');
let md = fs.readFileSync(mdPath, 'utf8');
const eol = md.indexOf('\r\n') >= 0 ? '\r\n' : '\n';
const re = /```javascript\r?\n[\s\S]*?```/;
if (!re.test(md)) {
  console.error('SYNC FAIL: блок ```javascript не найден в apps_script_setup.md');
  process.exit(1);
}
const block = '```javascript' + eol + code.replace(/\n/g, eol) + eol + '```';
md = md.replace(re, () => block);
fs.writeFileSync(mdPath, md);
console.log('SYNC OK: блок кода в apps_script_setup.md == tools/Code.gs (' + code.split('\n').length + ' строк)');
