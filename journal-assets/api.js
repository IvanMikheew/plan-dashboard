/* Общий клиент API для страниц «Журнал» и «Дашборд целей» (tz-goals-dashboard T5/T6).
 *
 * Крипто-контракт — как ideas.html (контракт crypt.js, НЕ менять):
 *   1) fetch('data/kek.enc')  → base64-контейнер, расшифровывается ПАРОЛЕМ сайта
 *      (PBKDF2-HMAC-SHA256 200k → AES-256-GCM) → открывается CONTENT_ENC_KEY.
 *   2) fetch('data/store.enc') → контейнер на CONTENT_ENC_KEY → снимок;
 *      в снимке ключ api = {base_url, token} (аддитивный ключ, ADR-0004).
 *
 * Приватность (SPEC §14): токен живёт ТОЛЬКО в памяти страницы (переменная) до
 * закрытия вкладки — в localStorage/sessionStorage/URL не пишется никогда.
 * Пароль сайта хранится в sessionStorage 'plan_pw_v1' (общий паттерн сайта —
 * авто-вход между страницами). Без пароля страница не показывает НИКАКИХ данных.
 */
(function () {
  'use strict';
  var PBKDF2_ITERATIONS = 200000;
  var SESSION_KEY = 'plan_pw_v1';
  var KEK_URL = 'data/kek.enc';
  var STORE_URL = 'data/store.enc';

  var state = {
    ready: false,     // api загружен
    apiBase: null,    // из снимка (api.base_url)
    token: null,      // в памяти страницы, НЕ в storage
    snap: null,       // весь снимок (для доп. полей)
    error: null
  };

  function b64ToBytes(b64) {
    var bin = atob(b64.replace(/\s+/g, ''));
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  async function decrypt(b64, password) {
    var bytes = b64ToBytes(b64);
    var salt = bytes.slice(0, 16), iv = bytes.slice(16, 28), ct = bytes.slice(28);
    var enc = new TextEncoder();
    var baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
    var key = await crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt: salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      baseKey, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    var pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv }, key, ct);
    return new TextDecoder().decode(pt);
  }

  function askPassword() {
    return new Promise(function (resolve) {
      var wrap = document.createElement('div');
      wrap.className = 'pw-overlay';
      wrap.innerHTML = '<form class="pw-box"><h2>🔒 Пароль сайта</h2>' +
        '<input type="password" id="pw-input" autocomplete="current-password" placeholder="пароль">' +
        '<button type="submit">Открыть</button><div class="pw-err" id="pw-err"></div></form>';
      document.body.appendChild(wrap);
      var input = wrap.querySelector('#pw-input');
      input.focus();
      wrap.querySelector('form').addEventListener('submit', function (e) {
        e.preventDefault();
        var v = input.value;
        document.body.removeChild(wrap);
        resolve(v);
      });
    });
  }

  async function boot() {
    var password = sessionStorage.getItem(SESSION_KEY);
    for (var attempt = 0; attempt < 3; attempt++) {
      if (!password) password = await askPassword();
      try {
        var kekResp = await fetch(KEK_URL, { cache: 'no-store' });
        if (!kekResp.ok) throw new Error('нет kek.enc');
        var contentKey = (await decrypt(await kekResp.text(), password)).trim();
        var stResp = await fetch(STORE_URL, { cache: 'no-store' });
        if (!stResp.ok) throw new Error('нет store.enc');
        var snap = JSON.parse(await decrypt(await stResp.text(), contentKey));
        sessionStorage.setItem(SESSION_KEY, password);
        state.snap = snap;
        var api = snap.api || {};
        if (!api.base_url) {
          state.error = 'API не настроен (в снимке нет ключа api) — обновите публикацию плана';
          return state;
        }
        state.apiBase = api.base_url.replace(/\/$/, '');
        state.token = api.token || null;
        state.ready = true;
        state.error = null;
        return state;
      } catch (e) {
        password = null;                    // неверный пароль / битый контейнер
        sessionStorage.removeItem(SESSION_KEY);
        state.error = 'неверный пароль или данные не читаются';
      }
    }
    return state;
  }

  async function api(path, opts) {
    if (!state.ready) throw new Error('api не готов');
    opts = opts || {};
    var headers = { 'Authorization': 'Bearer ' + state.token };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    var resp = await fetch(state.apiBase + path, {
      method: opts.method || 'GET',
      headers: headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined
    });
    if (resp.status === 204) return null;
    var data = null;
    try { data = await resp.json(); } catch (e) { data = null; }
    if (!resp.ok) {
      var msg = (data && data.error && data.error.message) ? data.error.message : ('HTTP ' + resp.status);
      var err = new Error(msg);
      err.status = resp.status;
      throw err;
    }
    return data;
  }

  window.GoalsApi = { boot: boot, api: api, state: state };
})();
