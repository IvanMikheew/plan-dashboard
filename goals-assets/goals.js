/* «Дашборд целей» — раскладка «вариант В» (tz-goals-dashboard T6, SPEC §7).
 * ВСЕ числа приходят из REST API (расчётов в JS нет — только рендер/форматирование);
 * конверсии/дефициты/вердикт/даты — с сервера (/v1/goals/*).
 */
(function () {
  'use strict';
  var S = window.GoalsApi.state;
  var $ = function (id) { return document.getElementById(id); };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '\u0026amp;', '<': '\u0026lt;', '>': '\u0026gt;',
               '"': '\u0026quot;', "'": '\u0026#39;' }[c];
    });
  }
  function n(v) { return v == null ? '—' : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function pct(v) { return v == null ? 'нет данных' : String(v).replace('.', ',') + '%'; }
  function src(label) { return '<div class="src">' + esc(label) + '</div>'; }
  function bar(valuePct) {
    return '<div class="bar"><div class="bar-fill" style="width:' +
      (valuePct == null ? 0 : valuePct) + '%"></div></div>';
  }
  function val(v) { return v == null ? '<span class="nodata">нет данных</span>' : n(v); }

  function renderSummary(j) {
    $('s-sessions').innerHTML =
      '🎯 Записи: <b>' + n(j.sessions.value) + '/' + n(j.sessions.goal) + '</b> за неделю' +
      (j.sessions.delta_prev == null ? '' :
        ' <span class="delta">' + (j.sessions.delta_prev >= 0 ? '+' : '') +
        n(j.sessions.delta_prev) + ' к прошлой</span>') +
      bar(j.sessions.value_pct) + src('авто (Журнал) · цель из ' +
        (j.goals_source === 'plans.jsonl' ? 'plans.jsonl' : 'конфига (fallback)'));

    $('s-income').innerHTML =
      '🏠 Доход: <b>' + n(j.income.total) + ' / ' + n(j.income.goal_total) + ' ₽</b> (мес)' +
      bar(j.income.total_pct) +
      '<div class="income-split">' +
      '<div>сеансы <b>' + n(j.income.sessions) + '</b> (цель ' + n(j.income.goal_sessions) + ')' +
      bar(j.income.sessions_pct) + '</div>' +
      '<div>нечасовые <b>' + n(j.income.nonhourly) + '</b></div>' +
      '</div>' + src('авто (Журнал)');
  }

  function renderFunnel(f) {
    if (!f) { $('s-funnel').innerHTML = '<div class="nodata">нет данных</div>'; return; }
    var convKeys = ['shows_to_views_pct', 'views_to_contacts_pct', 'contacts_to_bookings_pct'];
    var gapStep = f.gap_key === 'k_vm' ? 1 : (f.gap_key === 'k_pv' ? 0 : (f.gap_key === 'k_mb' ? 2 : -1));
    var html = '<h3>ВОРОНКА (4 ступени)</h3>';
    f.steps.forEach(function (st, i) {
      var conv = i > 0 ? f.conversions[convKeys[i - 1]] : null;
      html += '<div class="fstep' + (i === gapStep ? ' gap' : '') + '">' +
        '<span class="f-label">' + esc(st.label) + '</span>' +
        '<span class="f-val">' + val(st.value) + '</span>' +
        (conv == null ? '' : '<span class="f-conv">' + pct(conv) + '</span>') +
        src(st.source) +
        '</div>';
    });
    $('s-funnel').innerHTML = html;
  }

  function renderForecast(fc) {
    if (!fc) { $('s-forecast').innerHTML = '<div class="nodata">нет данных</div>'; return; }
    var html = '<h3>ОБРАТНЫЙ ПРОГНОЗ: до ' + n(fc.target.bookings_per_week) + '/нед</h3>';
    (fc.needs || []).forEach(function (r) {
      html += '<div class="need' + (r.is_gap ? ' gap' : '') + '">' +
        '<span class="need-label">' + esc(r.label) + '</span>' +
        '<span>нужно <b>' + n(r.need) + '</b> · сейчас <b>' + (r.now == null ? '—' : n(r.now)) + '</b></span>' +
        '<span class="deficit">' + (r.deficit == null ? '—' : '×' + String(r.deficit).replace('.', ',')) +
        (r.is_gap ? ' 🔴' : '') + '</span>' +
        (r.unit_note ? '<div class="src">' + esc(r.unit_note) + '</div>' : '') +
        '</div>';
    });
    (fc.steps || []).forEach(function (st) {
      if (st.status) {
        html += '<div class="healthy">' + esc(st.conversion) + ' ' +
          pct(st.fact_pct) + ' ' + esc(st.status) + '</div>';
      }
    });
    html += '<div class="verdict"><b>ВЕРДИКТ:</b> ' + esc(fc.verdict) + '</div>';
    html += '<div class="scenarios"><b>ПРОГНОЗ:</b>';
    (fc.scenarios || []).forEach(function (sc) {
      html += '<div>· ' + esc(sc.name) + ' → ' + esc(sc.date) +
        (sc.condition ? ' <span class="src-inline">(' + esc(sc.condition) + ')</span>' : '') + '</div>';
    });
    html += '</div>';
    if (fc.k && fc.k.k_mb_origin === 'calibrated') {
      html += '<div class="src">k_mb уточнён: ' + pct(fc.k.k_mb_pct) + '</div>';
    } else {
      html += '<div class="src">k_mb: ' + pct(fc.k.k_mb_pct) + ' (дефолт модели)</div>';
    }
    if (fc.calendar_diff) {
      html += '<div class="cal-diff">📅 сверка календаря: ' + esc(fc.calendar_diff.status) + '</div>';
    }
    $('s-forecast').innerHTML = html;
  }

  function renderPath(fc, ach) {
    var streak = fc.growth_streak ? fc.growth_streak.value : null;
    var ns = fc.new_share || {};
    $('s-path-compact').innerHTML =
      'серия роста: <b>' + (streak == null ? '—' : n(streak)) + '</b> · ' +
      'метки «новый» за ' + (ns.window_weeks || 4) + ' нед: <b>' +
      (ns.value_pct == null ? '—' : pct(ns.value_pct)) + '</b>' +
      (ns.warn ? ' ⚠ (цель ≥ 90%)' : '') + src('авто (Журнал)');

    var defs = (ach && ach.defs) || [];
    var awarded = (ach && ach.awarded) || [];
    var byCode = {};
    awarded.forEach(function (a) {
      if (!byCode[a.code] || a.id > byCode[a.code].id) byCode[a.code] = a;
    });
    var html = '';
    defs.forEach(function (d) {
      var a = byCode[d.code];
      var fresh = false;
      if (a && a.awarded_at) {
        fresh = (Date.now() - Date.parse(a.awarded_at)) < 48 * 3600 * 1000;
      }
      html += '<div class="medal' + (a ? ' earned' : '') + (fresh ? ' fresh' : '') +
        '" data-fresh="' + (fresh ? '1' : '0') + '" title="' + esc(d.description || d.title) + '">' +
        '🏅 ' + esc(d.title) + (a ? '<div class="src">' + esc(a.key) + '</div>'
          : '<div class="src">не получено</div>') + '</div>';
    });
    $('s-medals').innerHTML = html;

    // конфетти — только на свежую ачивку ≤48ч и только при отсутствии reduced-motion
    var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!reduced && typeof window.confetti === 'function') {
      var freshCount = document.querySelectorAll('.medal.fresh').length;
      if (freshCount > 0 && !sessionStorage.getItem('goals_confetti_shown')) {
        window.confetti({ particleCount: 80, spread: 70, origin: { y: 0.3 } });
        sessionStorage.setItem('goals_confetti_shown', '1');
      }
    }
  }

  function renderAvito(a) {
    if (!a) { $('s-avito').innerHTML = '<div class="nodata">нет данных</div>'; return; }
    $('s-avito').innerHTML =
      'АВИТО СЕЙЧАС (7 дней): ' +
      'показы <b>' + val(a.shows.value) + '</b> · ' +
      'просмотры <b>' + val(a.views.value) + '</b> · ' +
      'контакты <b>' + val(a.contacts.value) + '</b> · ' +
      'показы→просмотры <b>' + pct(a.shows_to_views_pct.value) + '</b>' +
      src('авто (CSV)') +
      '<a class="more" href="avito.html">подробно → avito.html</a>';
  }

  function showErr(msg) {
    $('error').style.display = 'block';
    $('error').innerHTML = 'нет связи с базой: ' + esc(msg) +
      ' <button class="btn" id="reload">Повторить</button>';
    var b = $('reload');
    if (b) b.addEventListener('click', loadAll);
  }

  async function loadAll() {
    $('error').style.display = 'none';
    try {
      var results = await Promise.all([
        window.GoalsApi.api('/v1/goals/summary'),
        window.GoalsApi.api('/v1/goals/forecast'),
        window.GoalsApi.api('/v1/goals/achievements'),
        window.GoalsApi.api('/v1/avito/summary')
      ]);
      renderSummary(results[0]);
      renderForecast(results[1]);
      renderFunnel(results[1].funnel || results[0].funnel);
      renderPath(results[1], results[2]);
      renderAvito(results[3]);
    } catch (e) {
      showErr(e.message);
    }
  }

  document.addEventListener('DOMContentLoaded', async function () {
    await window.GoalsApi.boot();
    if (!S.ready) {
      showErr(S.error || 'данные не загрузились');
      return;
    }
    loadAll();
  });
})();
