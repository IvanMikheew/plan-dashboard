/* «Журнал» — мини-CRM (tz-goals-dashboard T5, SPEC §6). Один экран:
 * [+ Запись] → актуальные записи → [Архив]; клик по строке = карточка клиента.
 * Все данные — только через REST API (base_url/token из снимка store.enc).
 * Бизнес-расчётов в JS нет (только рендер и суммы истории в карточке).
 */
(function () {
  'use strict';
  var S = window.GoalsApi.state;
  var $ = function (id) { return document.getElementById(id); };
  var TYPE_LABELS = { 'массаж': 'массаж', 'курс': 'курс «Спина без боли»',
    'тренировка': 'онлайн-тренировка', 'пакет': 'пакет 5 сеансов', 'сертификат': 'сертификат' };
  var state = { sessions: [], clients: [], clientId: null, isNewManual: null, lastPrice: null };

  function todayISO() {
    var d = new Date();
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var p = iso.split('-');
    return p[2] + '.' + p[1];
  }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '\u0026amp;', '<': '\u0026lt;', '>': '\u0026gt;',
               '"': '\u0026quot;', "'": '\u0026#39;' }[c];
    });
  }
  function digits(s) { return String(s || '').replace(/\D/g, ''); }

  /* --------------------------------------------------------------- состояния */
  function showState(kind, text) {
    var el = $('list-state');
    if (kind === 'ok') { el.style.display = 'none'; return; }
    el.style.display = 'block';
    el.className = 'state state-' + kind;
    el.innerHTML = esc(text) + (kind === 'error'
      ? ' <button id="retry-btn" class="btn">Повторить</button>' : '');
    var rb = $('retry-btn');
    if (rb) rb.addEventListener('click', function () { load(); });
  }

  /* ------------------------------------------------------------- загрузка API */
  async function load() {
    showState('loading', 'Загрузка…');
    try {
      var all = await window.GoalsApi.api('/v1/sessions?include_cancelled=true');
      state.sessions = all;
      render();
      showState('ok', '');
    } catch (e) {
      showState('error', 'нет связи с базой: ' + e.message);
    }
  }

  function rowHTML(s) {
    var cancelled = !!s.deleted_at;
    return '<div class="row' + (cancelled ? ' cancelled' : '') + '" data-id="' + s.id + '" ' +
      'data-client="' + s.client_id + '" tabindex="0">' +
      '<span class="r-name">' + esc(s.client_name) + '</span>' +
      '<span class="r-when">' + fmtDate(s.date) + (s.time ? ' ' + esc(s.time) : '') + '</span>' +
      '<span class="r-addr">' + esc(s.client_address || '') + '</span>' +
      '<span class="tag">' + esc(TYPE_LABELS[s.type] || s.type) + '</span>' +
      '<span class="tag ' + (s.is_new ? 'tag-new' : 'tag-old') + '">' +
      (s.is_new ? 'новый' : 'старый') + '</span>' +
      (cancelled ? '<span class="tag tag-cancel">отменён</span>' : '') +
      '</div>';
  }

  function render() {
    var today = todayISO();
    var actual = state.sessions.filter(function (s) { return s.date >= today && !s.deleted_at; });
    var archive = state.sessions.filter(function (s) { return s.date < today || s.deleted_at; });
    actual.sort(function (a, b) { return (a.date + (a.time || '')).localeCompare(b.date + (b.time || '')); });
    archive.sort(function (a, b) { return (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')); });
    $('actual-list').innerHTML = actual.length
      ? actual.map(rowHTML).join('') : '<div class="empty">пока записей нет — кнопка [+ Запись] сверху</div>';
    $('archive-list').innerHTML = archive.length
      ? archive.map(rowHTML).join('') : '<div class="empty">архив пуст</div>';
    bindRows();
  }

  function bindRows() {
    Array.prototype.forEach.call(document.querySelectorAll('.row'), function (el) {
      el.addEventListener('click', function () {
        openCard(parseInt(el.getAttribute('data-client'), 10), parseInt(el.getAttribute('data-id'), 10));
      });
    });
  }

  /* ------------------------------------------------------------ карточка клиента */
  async function openCard(clientId, sessionId) {
    $('card').style.display = 'block';
    $('form-wrap').style.display = 'none';
    $('card-body').innerHTML = '<div class="state">Загрузка…</div>';
    try {
      var c = await window.GoalsApi.api('/v1/clients/' + clientId);
      var hist = await window.GoalsApi.api('/v1/sessions?client_id=' + clientId + '&include_cancelled=true');
      var month = todayISO().slice(0, 7);
      var sumMonth = 0, sumAll = 0;
      hist.forEach(function (s) {
        if (s.deleted_at) return;
        sumAll += s.price_rub;
        if ((s.date || '').slice(0, 7) === month) sumMonth += s.price_rub;
      });
      var rows = hist.map(function (s) {
        return '<div class="h-row' + (s.deleted_at ? ' cancelled' : '') + '">' +
          '<span>' + fmtDate(s.date) + (s.time ? ' ' + esc(s.time) : '') + '</span>' +
          '<span>' + esc(s.duration_min) + ' мин</span>' +
          '<span>' + esc(s.price_rub) + ' ₽</span>' +
          '<span>' + esc(TYPE_LABELS[s.type] || s.type) + '</span>' +
          '<span class="tag ' + (s.is_new ? 'tag-new' : 'tag-old') + '">' + (s.is_new ? 'новый' : 'старый') + '</span>' +
          (s.deleted_at ? '<span class="tag tag-cancel">отменён</span>' : '') +
          '</div>';
      }).join('');
      $('card-body').innerHTML =
        '<h2>' + esc(c.name) + '</h2>' +
        '<div class="card-meta">' +
        (c.phone ? '📞 ' + esc(c.phone) + '<br>' : '') +
        (c.address ? '📍 ' + esc(c.address) + '<br>' : '') +
        '🏷 ' + (c.is_new ? 'клиент новый' : 'клиент старый') + '</div>' +
        '<div class="card-sums">За месяц: <b>' + sumMonth + ' ₽</b> · За всё время: <b>' + sumAll + ' ₽</b></div>' +
        '<div class="h-list">' + (rows || '<div class="empty">история пуста</div>') + '</div>' +
        '<div class="hint">ошиблись в цене/типе — «отменить и записать заново» (история денег неизменяема)</div>' +
        '<div class="card-actions">' +
        '<button id="card-back" class="btn btn-left">← Назад</button>' +
        '<span class="spacer"></span>' +
        '<button id="card-mark" class="btn">✏️ Метка ' + (curIsNew(hist, sessionId) ? '«старый»' : '«новый»') + '</button>' +
        '<button id="card-cancel" class="btn btn-danger">❌ Отменить запись</button>' +
        '</div>';
      $('card-back').addEventListener('click', closeCard);
      $('card-mark').addEventListener('click', function () { toggleMark(sessionId); });
      $('card-cancel').addEventListener('click', function () { cancelSession(sessionId); });
    } catch (e) {
      $('card-body').innerHTML = '<div class="state state-error">нет связи с базой: ' + esc(e.message) +
        ' <button class="btn" id="card-retry">Повторить</button></div>';
      var rb = $('card-retry');
      if (rb) rb.addEventListener('click', function () { openCard(clientId, sessionId); });
    }
  }

  function curIsNew(hist, sessionId) {
    var s = hist.filter(function (x) { return x.id === sessionId; })[0];
    return s ? !!s.is_new : false;
  }

  function closeCard() {
    $('card').style.display = 'none';
    $('form-wrap').style.display = 'block';
    load();
  }

  async function toggleMark(sessionId) {
    try {
      var s = state.sessions.filter(function (x) { return x.id === sessionId; })[0];
      await window.GoalsApi.api('/v1/sessions/' + sessionId, {
        method: 'PATCH', body: { is_new: !(s && s.is_new) }
      });
      load();
      $('card').style.display = 'none';
      $('form-wrap').style.display = 'block';
    } catch (e) { alert('нет связи с базой: ' + e.message); }
  }

  async function cancelSession(sessionId) {
    if (!confirm('Отменить запись? (действие не удаляет историю — помечается отменённой)')) return;
    try {
      await window.GoalsApi.api('/v1/sessions/' + sessionId + '/cancel', { method: 'POST' });
      closeCard();
    } catch (e) { alert('нет связи с базой: ' + e.message); }
  }

  /* ------------------------------------------------------------------- форма */
  function fillDefaults() {
    $('f-date').value = todayISO();
    var d = new Date();
    var h = d.getHours() + 1;
    $('f-time').value = (h < 24 ? h : 23) + ':00';
    $('f-duration').value = 60;
    $('f-type').value = 'массаж';
    var lp = localStorage.getItem('journal_last_price');
    $('f-price').value = lp || '';
    state.isNewManual = null;
    renderMarkBadge(null);
  }

  function renderMarkBadge(autoIsNew) {
    var el = $('mark-badge');
    if (state.isNewManual === null) {
      el.textContent = autoIsNew === null ? 'метка: авто (новый для базы)'
        : (autoIsNew ? 'метка: авто «новый»' : 'метка: авто «старый»');
      el.className = 'tag ' + (autoIsNew === false ? 'tag-old' : 'tag-new');
    } else {
      el.textContent = 'метка: ' + (state.isNewManual ? '«новый» (вручную)' : '«старый» (вручную)');
      el.className = 'tag ' + (state.isNewManual ? 'tag-new' : 'tag-old');
    }
  }

  function autoIsNew() {
    var known = state.clients.some(function (c) {
      return digits(c.phone) === digits($('f-phone').value) && digits($('f-phone').value);
    });
    return known ? false : null;
  }

  async function phoneHint() {
    var q = digits($('f-phone').value);
    if (q.length < 3) { $('phone-suggest').style.display = 'none'; return; }
    try {
      var list = await window.GoalsApi.api('/v1/clients?q=' + encodeURIComponent(q) + '&include_archived=true');
      state.clients = list;
      if (!list.length) { $('phone-suggest').style.display = 'none'; renderMarkBadge(autoIsNew()); return; }
      $('phone-suggest').innerHTML = list.slice(0, 5).map(function (c) {
        return '<button type="button" class="suggest" data-id="' + c.id + '" data-name="' + esc(c.name) +
          '" data-address="' + esc(c.address || '') + '">' + esc(c.name) + ' · ' + esc(c.phone || '') + '</button>';
      }).join('');
      $('phone-suggest').style.display = 'block';
      Array.prototype.forEach.call(document.querySelectorAll('.suggest'), function (b) {
        b.addEventListener('click', function () {
          state.clientId = parseInt(b.getAttribute('data-id'), 10);
          $('f-name').value = b.getAttribute('data-name');
          $('f-address').value = b.getAttribute('data-address');
          $('phone-suggest').style.display = 'none';
          renderMarkBadge(false);
        });
      });
      renderMarkBadge(autoIsNew());
    } catch (e) { /* подсказка не критична */ }
  }

  async function submitForm(e) {
    e.preventDefault();
    var body = {
      name: $('f-name').value.trim() || null,
      phone: $('f-phone').value.trim() || null,
      address: $('f-address').value.trim() || null,
      client_id: state.clientId,
      date: $('f-date').value,
      time: $('f-time').value || null,
      duration_min: parseInt($('f-duration').value, 10),
      price_rub: parseInt($('f-price').value, 10) || 0,
      type: $('f-type').value,
      is_new: state.isNewManual
    };
    $('form-status').textContent = 'сохраняю…';
    try {
      var s = await window.GoalsApi.api('/v1/sessions', { method: 'POST', body: body });
      localStorage.setItem('journal_last_price', String(body.price_rub));
      $('form-status').textContent = '✅ Записано: ' + s.client_name + ' · ' +
        fmtDate(s.date) + (s.time ? ' ' + s.time : '');
      $('f-name').value = ''; $('f-phone').value = ''; $('f-address').value = '';
      state.clientId = null; state.isNewManual = null;
      fillDefaults();
      $('f-name').focus();
      load();
    } catch (err) {
      $('form-status').innerHTML = 'нет связи с базой: ' + esc(err.message) +
        ' <button type="button" class="btn" id="submit-retry">Повторить</button>';
      var rb = $('submit-retry');
      if (rb) rb.addEventListener('click', submitForm);
    }
  }

  /* -------------------------------------------------------------- старт страницы */
  document.addEventListener('DOMContentLoaded', async function () {
    $('btn-new').addEventListener('click', function () {
      var wrap = $('form-wrap');
      wrap.style.display = wrap.style.display === 'none' ? 'block' : 'none';
      if (wrap.style.display === 'block') $('f-name').focus();
    });
    $('archive-toggle').addEventListener('click', function () {
      var list = $('archive-list');
      var open = list.style.display === 'block';
      list.style.display = open ? 'none' : 'block';
      $('archive-toggle').textContent = open ? 'Архив ▾' : 'Архив ▴';
    });
    $('session-form').addEventListener('submit', submitForm);
    $('f-phone').addEventListener('input', phoneHint);
    $('f-type').addEventListener('change', function () { renderMarkBadge(autoIsNew()); });
    $('mark-badge').addEventListener('click', function () {
      state.isNewManual = !(state.isNewManual === null ? autoIsNew() === false : state.isNewManual);
      renderMarkBadge(autoIsNew());
    });

    await window.GoalsApi.boot();
    if (!S.ready) {
      showState('error', S.error || 'данные не загрузились');
      return;
    }
    fillDefaults();
    load();
  });
})();
