/* Страница онлайн-записи — только вёрстка и клиентская логика.
   Никаких запросов к серверу: по «Записаться» данные никуда не уходят, просто открывается экран 3. */
(function () {
  'use strict';

  var TOTAL = 70, PER = 14, PAGES = Math.ceil(TOTAL / PER);
  var SLOT_FIRST = 9 * 60;   // 09:00 — первый старт
  var SLOT_STEP = 30;        // шаг 30 минут
  var SLOT_LAST = 20 * 60;   // 20:00 — последний старт
  var SESSION = 90;          // сеанс 1,5 часа
  var BLOCK = SLOT_STEP;
  var SLOT_COUNT = (SLOT_LAST - SLOT_FIRST) / SLOT_STEP + 1; // 23 старта
  var BLOCKS = SLOT_COUNT + SESSION / BLOCK - 1;             // 25 получасовых интервалов 09:00–21:30

  var FORMAT_LABEL = { me: 'у меня', home: 'выезд на дом' };

  var DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
  var DOW_LONG = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
  var MONTH = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  var MONTH_SHORT = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];

  function $(id) { return document.getElementById(id); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

  /* ── даты: 70 дней от сегодняшнего (или от ?start=YYYY-MM-DD — для проверок) ── */
  function parseStart() {
    var m = /[?&]start=(\d{4})-(\d{2})-(\d{2})/.exec(window.location.search);
    if (m) {
      var d = new Date(+m[1], +m[2] - 1, +m[3]);
      if (!isNaN(d.getTime())) return d;
    }
    var n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate());
  }
  var START = parseStart();
  function dayAt(i) { return new Date(START.getFullYear(), START.getMonth(), START.getDate() + i); }
  function iso(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function dateFromIso(key) {
    var p = String(key).split('-');
    return new Date(+p[0], +p[1] - 1, +p[2]);
  }
  function isOff(d) {
    var wd = d.getDay();
    if (wd === 0 || wd === 1) return true;                              // вс и пн — выходные
    var m = d.getMonth(), day = d.getDate();
    return (m === 11 && day === 31) || (m === 0 && day === 1);          // 31.12 и 01.01
  }
  function shortDate(d) { return cap(DOW[d.getDay()]) + ', ' + d.getDate() + ' ' + MONTH_SHORT[d.getMonth()]; }
  function longDate(d) { return cap(DOW_LONG[d.getDay()]) + ', ' + d.getDate() + ' ' + MONTH[d.getMonth()]; }

  /* ── свободные окна: демо-расписание, детерминированно по дате (бэкенда нет) ──
     Занятость генерируется на получасовой сетке 09:00–21:30; старт свободен, если свободны 3 интервала подряд (1,5 часа).
     Примерно каждый 7-й рабочий день занят полностью — чтобы было видно состояние «в этот день свободного времени нет». */
  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }
  function mulberry32(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function slotsFor(d) {
    if (isOff(d)) return [];
    var h = hashStr(iso(d));
    var rnd = mulberry32(h);
    var wd = d.getDay();
    var load = wd === 6 ? 0.56 : (wd === 2 || wd === 3) ? 0.36 : 0.46;
    if (h % 7 === 0) load = 1;
    var busy = [];
    for (var b = 0; b < BLOCKS; b++) busy.push(rnd() < load);
    var out = [];
    var need = SESSION / BLOCK;
    for (var i = 0; i < SLOT_COUNT; i++) {
      var ok = true;
      for (var k = 0; k < need; k++) { if (busy[i + k]) { ok = false; break; } }
      if (ok) out.push(SLOT_FIRST + i * SLOT_STEP);
    }
    return out;
  }
  function hhmm(min) { return pad(Math.floor(min / 60)) + ':' + pad(min % 60); }
  function rangeText(start) { return hhmm(start) + '–' + hhmm(start + SESSION); }
  function plural(n, one, few, many) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return one;
    if (n10 >= 2 && n10 <= 4 && (n100 < 12 || n100 > 14)) return few;
    return many;
  }
  function windowsText(n) { return n + ' ' + plural(n, 'окно', 'окна', 'окон'); }

  /* ── состояние: var state, ничего не сохраняется и никуда не отправляется ── */
  var state = { page: 0, date: null, slot: null, format: 'me', submitTried: false };
  var savedScroll1 = 0;

  /* ── элементы ── */
  var views = { 1: $('view-1'), 2: $('view-2'), 3: $('view-3') };
  var scrs = { 1: $('scr-1'), 2: $('scr-2'), 3: $('scr-3') };
  var datesGrid = $('dates-grid');
  var datesRange = $('dates-range');
  var btnPrev = $('dates-prev');
  var btnNextPage = $('dates-next');
  var sheetSlots = $('sheet-slots');
  var slotsDay = $('slots-day');
  var slotsCnt = $('slots-cnt');
  var slotsBox = $('slots');
  var slotsEmpty = $('slots-empty');
  var slotsHint = $('slots-hint');
  var sumEl = $('sum-when');
  var btnNext = $('btn-next');
  var recapWhen = $('recap-when');
  var fmtRadios = document.querySelectorAll('input[name="fmt"]');
  var fieldAddr = $('field-addr');
  var inpName = $('f-name');
  var inpPhone = $('f-phone');
  var inpAddr = $('f-addr');
  var inpComment = $('f-comment');
  var inpConsent = $('f-consent');
  var consentLabel = $('consent-label');
  var btnBack = $('btn-back');
  var btnSubmit = $('btn-submit');
  var hHow = $('h-how');
  var hDone = $('h-done');
  var doneDate = $('done-date');
  var doneTime = $('done-time');
  var doneFormat = $('done-format');
  var policyLink = $('policy-link');
  var policyDialog = $('policy-dialog');

  /* ═══════════ ЭКРАН 1 ═══════════ */
  function renderDates() {
    var from = state.page * PER, to = Math.min(from + PER, TOTAL);
    var html = '';
    for (var i = from; i < to; i++) {
      var d = dayAt(i), off = isOff(d), key = iso(d), on = key === state.date, wd = d.getDay();
      var cls = 'day' + (off ? ' is-off' : '') + (on ? ' is-sel' : '');
      var al = cap(DOW_LONG[wd]) + ', ' + d.getDate() + ' ' + MONTH[d.getMonth()] + ' — ' +
        (off ? 'свободного времени нет' : 'есть свободное время') +
        (on ? (off ? ', день выбран' : ', выбрано') : '');
      var attrs = off ? (on ? ' disabled aria-pressed="true"' : ' disabled')
                      : ' aria-pressed="' + (on ? 'true' : 'false') + '"';
      html += '<button type="button" class="' + cls + '" data-date="' + key + '"' + attrs + ' aria-label="' + al + '">' +
        '<span class="dow">' + cap(DOW[wd]) + '</span><span class="num">' + d.getDate() + '</span>' +
        '<span class="none"' + (off ? '' : ' aria-hidden="true"') + '>' + (off ? 'нет' : '&nbsp;') + '</span></button>';
    }
    datesGrid.innerHTML = html;
    var a = dayAt(from), b = dayAt(to - 1);
    datesRange.textContent = pad(a.getDate()) + '.' + pad(a.getMonth() + 1) + ' – ' + pad(b.getDate()) + '.' + pad(b.getMonth() + 1);
    datesGrid.setAttribute('aria-label', 'Даты, ' + a.getDate() + ' ' + MONTH[a.getMonth()] +
      (a.getFullYear() !== b.getFullYear() ? ' ' + a.getFullYear() : '') + ' — ' +
      b.getDate() + ' ' + MONTH[b.getMonth()] + ' ' + b.getFullYear());
    datesGrid.setAttribute('data-page', state.page);
    btnPrev.disabled = state.page === 0;
    btnNextPage.disabled = state.page >= PAGES - 1;
  }

  function renderSlots() {
    if (!state.date) { sheetSlots.hidden = true; return; }
    var d = dateFromIso(state.date);
    var list = slotsFor(d);
    sheetSlots.hidden = false;
    slotsDay.textContent = longDate(d);
    slotsCnt.textContent = windowsText(list.length);
    slotsBox.setAttribute('aria-label', 'Свободное время, ' + d.getDate() + ' ' + MONTH[d.getMonth()]);
    if (!list.length) {
      slotsBox.hidden = true;
      slotsBox.innerHTML = '';
      slotsEmpty.hidden = false;
      slotsHint.hidden = false;
      return;
    }
    slotsEmpty.hidden = true;
    slotsHint.hidden = true;
    slotsBox.hidden = false;
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var t = list[i], on = t === state.slot;
      html += '<button type="button" class="slot' + (on ? ' is-sel' : '') + '" data-slot="' + t + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + hhmm(t) + '</button>';
    }
    slotsBox.innerHTML = html;
  }

  function updateBottom() {
    var ready = !!(state.date && state.slot !== null);
    if (ready) {
      var d = dateFromIso(state.date);
      sumEl.innerHTML = 'Выбрано: <strong>' + shortDate(d) + ' · ' + rangeText(state.slot) + '</strong> · 1,5 часа · <strong class="price">1 500 ₽</strong>';
    } else {
      sumEl.textContent = 'Выберите время';
    }
    btnNext.disabled = !ready;
  }

  function selectDay(key) {
    state.date = key;
    state.slot = null;
    renderDates();
    renderSlots();
    updateBottom();
    var sel = datesGrid.querySelector('.day.is-sel');
    if (sel) sel.focus({ preventScroll: true });
  }

  datesGrid.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.day') : null;
    if (!btn || btn.disabled) return;
    var key = btn.getAttribute('data-date');
    if (key === state.date) return;
    selectDay(key);
  });

  slotsBox.addEventListener('click', function (e) {
    var btn = e.target.closest ? e.target.closest('.slot') : null;
    if (!btn) return;
    state.slot = +btn.getAttribute('data-slot');
    renderSlots();
    updateBottom();
    var sel = slotsBox.querySelector('.slot.is-sel');
    if (sel) sel.focus({ preventScroll: true });
  });

  function showPage(p) {
    var focusPrev = document.activeElement === btnPrev, focusNext = document.activeElement === btnNextPage;
    state.page = Math.max(0, Math.min(PAGES - 1, p));
    renderDates();
    if (focusPrev && btnPrev.disabled) btnNextPage.focus();
    if (focusNext && btnNextPage.disabled) btnPrev.focus();
  }
  btnPrev.addEventListener('click', function () { showPage(state.page - 1); });
  btnNextPage.addEventListener('click', function () { showPage(state.page + 1); });

  /* ═══════════ ЭКРАНЫ ═══════════ */
  function showView(n) {
    [1, 2, 3].forEach(function (k) {
      if (k === n) views[k].removeAttribute('hidden'); else views[k].setAttribute('hidden', '');
    });
    if (scrs[n]) scrs[n].scrollTop = 0;
  }

  btnNext.addEventListener('click', function () {
    if (!state.date || state.slot === null) return;
    var d = dateFromIso(state.date);
    recapWhen.textContent = longDate(d) + ' · ' + rangeText(state.slot);
    savedScroll1 = scrs[1].scrollTop;
    showView(2);
    hHow.focus({ preventScroll: true });
  });

  btnBack.addEventListener('click', function () {
    showView(1);
    scrs[1].scrollTop = savedScroll1;
    var sel = datesGrid.querySelector('.day.is-sel');
    if (sel) sel.focus({ preventScroll: true }); else btnNext.focus({ preventScroll: true });
  });

  /* ═══════════ ЭКРАН 2: формат, телефон, валидация ═══════════ */
  var MSG = {
    name: 'Укажите имя — как к вам обращаться',
    phoneEmpty: 'Укажите телефон — введите номер полностью: +7 и 10 цифр',
    phoneShort: 'Телефон неполный — введите номер полностью: +7 и 10 цифр',
    addr: 'Укажите адрес или район — куда выезжать',
    consent: 'Отметьте согласие на обработку персональных данных'
  };

  var FIELDS = {
    name: { wrap: $('field-name'), input: inpName, err: $('f-name-err') },
    phone: { wrap: $('field-phone'), input: inpPhone, err: $('f-phone-err') },
    addr: { wrap: fieldAddr, input: inpAddr, err: $('f-addr-err') },
    consent: { wrap: consentLabel, input: inpConsent, err: $('f-consent-err') }
  };

  function setErr(key, msg) {
    var f = FIELDS[key];
    f.wrap.classList.add('is-err');
    f.input.setAttribute('aria-invalid', 'true');
    f.input.setAttribute('aria-describedby', f.err.id);
    f.err.textContent = msg;
    f.err.hidden = false;
  }
  function clearErr(key) {
    var f = FIELDS[key];
    f.wrap.classList.remove('is-err');
    f.input.removeAttribute('aria-invalid');
    f.input.removeAttribute('aria-describedby');
    f.err.textContent = '';
    f.err.hidden = true;
  }

  function phoneDigits(raw) {
    var d = raw.replace(/\D/g, '');
    if (!d) return '';
    if (d.charAt(0) === '8') d = '7' + d.slice(1);
    if (d.charAt(0) !== '7') d = '7' + d;
    d = d.slice(0, 11);
    if (d === '7') d = '';
    return d;
  }
  function phoneFormat(d) {
    if (!d) return '';
    var out = '+7';
    if (d.length > 1) out += ' ' + d.slice(1, 4);
    if (d.length > 4) out += ' ' + d.slice(4, 7);
    if (d.length > 7) out += '-' + d.slice(7, 9);
    if (d.length > 9) out += '-' + d.slice(9, 11);
    return out;
  }

  function validate(focusFirst) {
    var firstBad = null;
    var checks = [];

    checks.push(['name', inpName.value.trim() ? '' : MSG.name, inpName]);

    var digits = phoneDigits(inpPhone.value);
    var phoneMsg = '';
    if (!digits) phoneMsg = MSG.phoneEmpty;
    else if (digits.length !== 11) phoneMsg = MSG.phoneShort;
    checks.push(['phone', phoneMsg, inpPhone]);

    if (state.format === 'home') {
      checks.push(['addr', inpAddr.value.trim() ? '' : MSG.addr, inpAddr]);
    } else {
      clearErr('addr');
    }

    checks.push(['consent', inpConsent.checked ? '' : MSG.consent, inpConsent]);

    checks.forEach(function (c) {
      if (c[1]) { setErr(c[0], c[1]); if (!firstBad) firstBad = c[2]; }
      else clearErr(c[0]);
    });

    if (firstBad && focusFirst) firstBad.focus();
    return !firstBad;
  }

  function applyFormat() {
    var isHome = state.format === 'home';
    fieldAddr.hidden = !isHome;
    if (!isHome) clearErr('addr');
  }

  Array.prototype.forEach.call(fmtRadios, function (r) {
    r.addEventListener('change', function () {
      if (!r.checked) return;
      state.format = r.value;
      applyFormat();
      if (state.submitTried) validate(false);
    });
  });

  inpPhone.addEventListener('input', function () {
    inpPhone.value = phoneFormat(phoneDigits(inpPhone.value));
    if (state.submitTried) validate(false);
  });
  inpName.addEventListener('input', function () {
    if (state.submitTried) validate(false);
  });
  inpAddr.addEventListener('input', function () {
    if (state.submitTried) validate(false);
  });
  inpConsent.addEventListener('change', function () {
    if (state.submitTried) validate(false);
  });

  /* ═══════════ ЭКРАН 3: без сети — просто показываем подтверждение ═══════════ */
  btnSubmit.addEventListener('click', function () {
    if (!state.date || state.slot === null) { showView(1); return; }
    state.submitTried = true;
    if (!validate(true)) return;

    var d = dateFromIso(state.date);
    doneDate.textContent = longDate(d);
    doneTime.textContent = rangeText(state.slot);
    doneFormat.textContent = FORMAT_LABEL[state.format];

    showView(3);
    hDone.focus({ preventScroll: true });
  });

  /* ═══════════ Заглушка «Политика» ═══════════ */
  if (policyLink && policyDialog) {
    policyLink.addEventListener('click', function (e) {
      e.preventDefault();
      if (typeof policyDialog.showModal === 'function') policyDialog.showModal();
      else policyDialog.setAttribute('open', '');
    });
    policyDialog.addEventListener('click', function (e) {
      if (e.target === policyDialog) policyDialog.close();
    });
  }

  /* ═══════════ Старт ═══════════ */
  /* предвыбор первого доступного дня (владелец 23.12): не выходной и есть свободные окна */
  (function preselectFirstAvailable() {
    for (var i = 0; i < TOTAL; i++) {
      var d = dayAt(i);
      if (!isOff(d) && slotsFor(d).length > 0) {
        state.date = iso(d);
        state.page = Math.floor(i / PER);
        break;
      }
    }
  })();
  renderDates();
  renderSlots();
  updateBottom();
  applyFormat();
  showView(1);
})();
