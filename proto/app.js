/* UX wireframe prototype — clicks only, hardcoded demo data, no backend. */
await Promise.all(
  ['wired-button', 'wired-card', 'wired-input', 'wired-textarea', 'wired-checkbox', 'wired-dialog']
    .map((name) => customElements.whenDefined(name))
);

const isB = document.body.dataset.variant === 'b';
const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const SERVICES = {
  '60': { id: '60', title: '1 час', dur: '1 час', price: 1200, priceText: '1 200 ₽', minutes: 60 },
  '90': { id: '90', title: '1,5 часа', dur: '1,5 часа', price: 1500, priceText: '1 500 ₽', minutes: 90 }
};
const FORMATS = {
  me: { id: 'me', label: 'у меня', summary: 'у меня (ул. Примерная, 10 — вымышленный адрес)' },
  trip: { id: 'trip', label: 'выезд на дом', summary: 'выезд на дом' }
};
const DOW = ['вс', 'пн', 'вт', 'ср', 'чт', 'пт', 'сб'];
const DOW_FULL = ['воскресенье', 'понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота'];
const MONTH_GEN = 'декабря';

/* 14 дней: пт 18 декабря — чт 31 декабря 2026. Занятые слоты в данные не попадают. */
const INITIAL_SLOTS = {
  '2026-12-18': ['11:30', '14:30'],
  '2026-12-19': ['10:00', '11:30', '14:00', '16:00'],
  '2026-12-20': ['10:00', '14:00', '16:00'],
  '2026-12-21': [],
  '2026-12-22': ['10:00', '11:30', '14:00', '16:00'],
  '2026-12-23': [],
  '2026-12-24': ['10:00', '14:00'],
  '2026-12-25': ['11:30', '14:00', '16:00'],
  '2026-12-26': ['10:00', '11:30', '14:00'],
  '2026-12-27': [],
  '2026-12-28': ['10:00', '14:00', '16:00'],
  '2026-12-29': ['11:30', '14:00'],
  '2026-12-30': ['10:00', '11:30'],
  '2026-12-31': []
};
const slots = {};
Object.keys(INITIAL_SLOTS).forEach((key) => { slots[key] = INITIAL_SLOTS[key].slice(); });

function isoDate(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
const DAYS = [];
for (let i = 0; i < 14; i += 1) {
  const d = new Date(2026, 11, 18 + i);
  DAYS.push({
    key: isoDate(d),
    day: String(d.getDate()).padStart(2, '0'),
    dow: DOW[d.getDay()],
    dowFull: DOW_FULL[d.getDay()],
    monthGen: MONTH_GEN
  });
}
const dayByKey = (key) => DAYS.find((d) => d.key === key);
const getSlots = (key) => slots[key] || [];

/* Вариант B: ближайшие свободные окна (вымышленные данные). */
let windows = [
  { key: '2026-12-18', time: '14:30' },
  { key: '2026-12-19', time: '10:00' },
  { key: '2026-12-19', time: '14:00' },
  { key: '2026-12-20', time: '14:00' },
  { key: '2026-12-20', time: '16:00' },
  { key: '2026-12-22', time: '10:00' },
  { key: '2026-12-22', time: '14:00' },
  { key: '2026-12-24', time: '14:00' },
  { key: '2026-12-25', time: '14:00' },
  { key: '2026-12-26', time: '10:00' }
];

const state = {
  screen: isB ? 'windows' : 'service',
  service: null,
  format: 'me',
  date: null,
  time: null,
  slotTakenMsg: false,
  windowsMode: 'list',
  selectedWindow: null,
  windowTakenMsg: false,
  name: '',
  phoneRaw: '',
  address: '',
  comment: '',
  consent: false
};

const ALLOWED = isB ? ['windows', 'service', 'contacts', 'done'] : ['service', 'when', 'contacts', 'done'];
const ALL_SCREENS = ['service', 'when', 'windows', 'contacts', 'done'];

function addMinutes(hhmm, minutes) {
  const [h, m] = hhmm.split(':').map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}
function fmtRange(dateKey, time) {
  const s = state.service ? SERVICES[state.service] : null;
  if (!s) return time;
  return `${time}–${addMinutes(time, s.minutes)}`;
}
function shortDate(key) {
  const d = dayByKey(key);
  return d ? `${d.dow} ${d.day}` : '';
}
function fullDate(key) {
  const d = dayByKey(key);
  return d ? `${d.dowFull}, ${d.day} ${d.monthGen}` : '';
}
function formatLabel() {
  return state.format === 'trip' ? 'выезд на дом' : 'у меня';
}
function formatPhone(raw) {
  let d = String(raw || '').replace(/\D/g, '');
  if (!d) return '';
  if (d[0] === '8') d = `7${d.slice(1)}`;
  else if (d[0] !== '7') d = `7${d}`;
  d = d.slice(0, 11);
  let out = '+7';
  if (d.length > 1) out += ` (${d.slice(1, Math.min(4, d.length))}`;
  if (d.length >= 4) out += ')';
  if (d.length > 4) out += ` ${d.slice(4, Math.min(7, d.length))}`;
  if (d.length > 7) out += `-${d.slice(7, Math.min(9, d.length))}`;
  if (d.length > 9) out += `-${d.slice(9, 11)}`;
  return out;
}
const phoneDigits = (v) => String(v || '').replace(/\D/g, '');

function currentFromHash() {
  const h = location.hash.replace(/^#/, '');
  return ALLOWED.includes(h) ? h : ALLOWED[0];
}

function show(screen, push = true) {
  if (!ALLOWED.includes(screen)) screen = ALLOWED[0];
  if (push && state.screen !== screen) history.pushState({ screen }, '', `#${screen}`);
  state.screen = screen;
  ALL_SCREENS.forEach((name) => {
    const el = $(`#screen-${name}`);
    if (el) el.hidden = name !== screen;
  });
  window.scrollTo(0, 0);
  if (screen === 'service') renderServiceStep();
  if (screen === 'when') renderWhen();
  if (screen === 'windows') renderWindows();
  if (screen === 'contacts') syncContacts();
  if (screen === 'done') renderDone();
}

function goBack() {
  const prevMap = isB
    ? { service: 'windows', contacts: 'service', done: 'contacts' }
    : { when: 'service', contacts: 'when', done: 'contacts' };
  const target = prevMap[state.screen];
  if (!target) return;
  if (history.state && history.state.screen === state.screen) history.back();
  else show(target, false);
}
window.addEventListener('popstate', () => show(currentFromHash(), false));

/* ── Экран «Услуга и формат» ─────────────────────────────────────────── */
function renderServiceStep() {
  $('#service-back-row').hidden = !isB;
  $('#service-back-bottom').hidden = !isB;
  $('#service-step').textContent = isB ? 'Шаг 2 из 3 · услуга и формат' : 'Шаг 1 из 3 · услуга и формат';
  const card = $('#screen-service');
  Object.keys(SERVICES).forEach((id) => {
    const el = $(`#svc-${id}`, card);
    if (!el) return;
    const on = String(state.service) === id;
    el.classList.toggle('selected', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
    const mark = $('.sel-mark', el);
    if (mark) mark.hidden = !on;
  });
  ['me', 'trip'].forEach((id) => {
    const el = $(`#fmt-${id}`, card);
    if (!el) return;
    const on = state.format === id;
    el.classList.toggle('selected', on);
    el.setAttribute('aria-pressed', on ? 'true' : 'false');
    const mark = $('.sel-mark', el);
    if (mark) mark.hidden = !on;
  });
  const pinned = $('#b-pinned');
  if (pinned) {
    if (isB && state.selectedWindow) {
      const w = state.selectedWindow;
      pinned.hidden = false;
      pinned.innerHTML = `<strong>Вы выбрали: ${fullDate(w.key)}, ${w.time}</strong><span class="tiny">Время закреплено за вами до конца записи (в прототипе).</span>`;
    } else {
      pinned.hidden = true;
      pinned.innerHTML = '';
    }
  }
  const s = state.service ? SERVICES[state.service] : null;
  $('#service-summary').textContent = s ? `Выбрано: ${s.title} · ${s.priceText} · ${formatLabel()}` : 'Выберите услугу';
  $('#service-next').textContent = isB ? 'Продолжить →' : 'Выбрать время →';
  $('#service-error').hidden = true;
}

function selectService(id) {
  if (!SERVICES[id]) return;
  state.service = String(id);
  renderServiceStep();
}
$('#service-grid').addEventListener('click', (e) => {
  const el = e.target.closest('wired-card');
  if (el && el.id.startsWith('svc-')) selectService(el.id.slice(4));
});
$$('#service-grid wired-card').forEach((el) => el.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectService(el.id.slice(4)); }
}));
$('#format-grid').addEventListener('click', (e) => {
  const el = e.target.closest('wired-card');
  if (!el || !el.id.startsWith('fmt-')) return;
  state.format = el.id.slice(4);
  renderServiceStep();
});
$$('#format-grid wired-card').forEach((el) => el.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); state.format = el.id.slice(4); renderServiceStep(); }
}));
$('#service-next').addEventListener('click', () => {
  if (!state.service) {
    const err = $('#service-error');
    err.textContent = 'Сначала выберите услугу — «1 час» или «1,5 часа».';
    err.hidden = false;
    return;
  }
  if (isB) {
    if (!state.selectedWindow) { show('windows'); return; }
    show('contacts');
  } else {
    show('when');
  }
});

/* ── Экран «Когда» (вариант A) ───────────────────────────────────────── */
function ensureWhenDate() {
  if (state.date && dayByKey(state.date)) return;
  const first = DAYS.find((d) => getSlots(d.key).length > 0);
  state.date = first ? first.key : DAYS[0].key;
  state.time = null;
}

function renderWhen() {
  ensureWhenDate();
  const s = state.service ? SERVICES[state.service] : null;
  $('#when-service-line').textContent = s ? `${s.title} · ${s.priceText} · ${formatLabel()}` : '';
  const grid = $('#date-grid');
  grid.innerHTML = '';
  DAYS.forEach((day) => {
    const count = getSlots(day.key).length;
    const btn = document.createElement('wired-button');
    btn.className = `date-chip${count === 0 ? ' no-slots' : ''}${state.date === day.key ? ' selected' : ''}`;
    btn.dataset.key = day.key;
    btn.setAttribute('aria-label', `${day.dowFull}, ${day.day} ${day.monthGen}${count === 0 ? ', свободного нет' : `, свободных слотов: ${count}`}`);
    btn.innerHTML = `<span class="dow">${day.dow}</span><span class="dnum">${day.day}</span>${count === 0 ? '<span class="zero">нет</span>' : ''}`;
    grid.appendChild(btn);
  });
  renderWhenSlots();
}

function renderWhenSlots() {
  const list = getSlots(state.date);
  if (!list.includes(state.time)) state.time = null;
  const grid = $('#slots-grid');
  grid.innerHTML = '';
  const day = dayByKey(state.date);
  $('#when-date-label').textContent = day ? `${day.dowFull}, ${day.day} ${day.monthGen}` : '';
  $('#taken-alert').hidden = !state.slotTakenMsg;
  $('#when-empty').hidden = list.length !== 0;

  if (list.length === 0) {
    const idx = DAYS.findIndex((d) => d.key === state.date);
    const nextDay = DAYS.slice(idx + 1).find((d) => getSlots(d.key).length > 0) || DAYS.find((d) => getSlots(d.key).length > 0);
    $('#when-empty-hint').textContent = nextDay
      ? `Выберите другую дату. Ближайший день со слотами: ${nextDay.dow} ${nextDay.day}.`
      : 'Выберите другую дату.';
  } else {
    list.forEach((time) => {
      const btn = document.createElement('wired-button');
      btn.className = `slot${state.time === time ? ' selected' : ''}`;
      btn.dataset.time = time;
      btn.textContent = time;
      btn.setAttribute('aria-pressed', state.time === time ? 'true' : 'false');
      grid.appendChild(btn);
    });
  }

  const sum = $('#when-summary');
  const s = state.service ? SERVICES[state.service] : null;
  if (list.length === 0) sum.textContent = 'На этот день свободного времени нет';
  else if (state.time && s) sum.textContent = `Выбрано: ${s.title} · ${s.priceText} · ${shortDate(state.date)}, ${fmtRange(state.date, state.time)}`;
  else sum.textContent = 'Выберите время';
  $('#when-next').classList.toggle('inactive', !state.time);
  $('#when-hint').hidden = true;
  $('#simulate-taken').hidden = !(state.time && list.length > 0);
}

$('#date-grid').addEventListener('click', (e) => {
  const chip = e.target.closest('.date-chip');
  if (!chip) return;
  state.date = chip.dataset.key;
  state.time = null;
  state.slotTakenMsg = false;
  renderWhen();
});
$('#slots-grid').addEventListener('click', (e) => {
  const btn = e.target.closest('.slot');
  if (!btn) return;
  state.time = btn.dataset.time;
  state.slotTakenMsg = false;
  renderWhenSlots();
});
$('#when-next').addEventListener('click', () => {
  const list = getSlots(state.date);
  if (list.length === 0 || !state.time) {
    const hint = $('#when-hint');
    hint.textContent = list.length === 0 ? 'В этот день свободного нет — выберите другую дату.' : 'Сначала выберите время.';
    hint.hidden = false;
    return;
  }
  show('contacts');
});
$('#simulate-taken').addEventListener('click', () => {
  const day = state.date;
  const time = state.time;
  if (!day || !time) return;
  slots[day] = getSlots(day).filter((t) => t !== time);
  windows = windows.filter((w) => !(w.key === day && w.time === time));
  state.time = null;
  state.slotTakenMsg = true;
  renderWhen();
});

/* ── Экран «Ближайшие окна» (вариант B) ─────────────────────────────── */
function renderWindows() {
  windows = windows.filter((w) => getSlots(w.key).includes(w.time));
  if (state.selectedWindow && !windows.some((w) => w.key === state.selectedWindow.key && w.time === state.selectedWindow.time)) {
    state.selectedWindow = null;
  }
  const listEl = $('#windows-list');
  listEl.innerHTML = '';
  const empty = state.windowsMode === 'empty' || windows.length === 0;
  $('#windows-empty').hidden = !empty;
  $('#win-taken-alert').hidden = !state.windowTakenMsg;

  if (!empty) {
    windows.forEach((w) => {
      const day = dayByKey(w.key);
      const card = document.createElement('wired-card');
      const on = state.selectedWindow && state.selectedWindow.key === w.key && state.selectedWindow.time === w.time;
      card.className = `window-card clickable${on ? ' selected' : ''}`;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');
      card.setAttribute('aria-pressed', on ? 'true' : 'false');
      card.dataset.key = w.key;
      card.dataset.time = w.time;
      card.innerHTML = `<div class="w-title">${day.dowFull}, ${day.day} ${day.monthGen} · ${w.time}</div><div class="w-sub">свободное окно</div>`;
      listEl.appendChild(card);
    });
  }

  const sel = state.selectedWindow;
  let sumText = 'Выберите окно';
  if (empty) sumText = 'Свободных окон нет';
  else if (sel) sumText = `Выбрано: ${shortDate(sel.key)}, ${sel.time}`;
  $('#win-summary').textContent = sumText;
  $('#win-empty-toggle').hidden = empty;
  $('#win-empty-reset').hidden = !empty;
  $('#win-next').hidden = empty;
  $('#win-hint').hidden = true;
  $('#simulate-window-taken').hidden = !(sel && !empty);
}

$('#windows-list').addEventListener('click', (e) => {
  const card = e.target.closest('wired-card');
  if (!card) return;
  state.selectedWindow = { key: card.dataset.key, time: card.dataset.time };
  state.windowTakenMsg = false;
  renderWindows();
});
$('#windows-list').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const card = e.target.closest('wired-card');
  if (!card) return;
  e.preventDefault();
  state.selectedWindow = { key: card.dataset.key, time: card.dataset.time };
  state.windowTakenMsg = false;
  renderWindows();
});
$('#win-empty-toggle').addEventListener('click', () => {
  state.windowsMode = 'empty';
  state.selectedWindow = null;
  state.windowTakenMsg = false;
  renderWindows();
});
$('#win-empty-reset').addEventListener('click', () => {
  state.windowsMode = 'list';
  state.windowTakenMsg = false;
  renderWindows();
});
$('#simulate-window-taken').addEventListener('click', () => {
  const sel = state.selectedWindow;
  if (!sel) return;
  slots[sel.key] = getSlots(sel.key).filter((t) => t !== sel.time);
  windows = windows.filter((w) => !(w.key === sel.key && w.time === sel.time));
  state.selectedWindow = null;
  state.windowTakenMsg = true;
  renderWindows();
});
$('#win-next').addEventListener('click', () => {
  if (state.windowsMode === 'empty') return;
  if (!state.selectedWindow) {
    const hint = $('#win-hint');
    hint.textContent = 'Сначала выберите окно.';
    hint.hidden = false;
    return;
  }
  state.date = state.selectedWindow.key;
  state.time = state.selectedWindow.time;
  state.slotTakenMsg = false;
  show('service');
});

/* ── Экран «Контакты» ────────────────────────────────────────────────── */
function setFieldError(name, msg) {
  const err = $(`#err-${name}`);
  if (!err) return;
  err.textContent = msg || '';
  err.hidden = !msg;
  if (name !== 'consent') {
    const field = $(`#field-${name}`);
    if (field) field.classList.toggle('has-error', !!msg);
  }
}
function clearErrors() {
  ['name', 'phone', 'addr', 'consent'].forEach((n) => setFieldError(n, ''));
  const box = $('#contacts-error');
  if (box) box.hidden = true;
}
function syncContacts() {
  const s = state.service ? SERVICES[state.service] : null;
  const d = state.date ? dayByKey(state.date) : null;
  const sum = $('#contacts-summary');
  if (s && d && state.time) {
    const where = state.format === 'trip'
      ? 'выезд на дом (адрес укажете ниже)'
      : 'у меня (адрес мастерской: ул. Примерная, 10 — вымышленный)';
    sum.innerHTML = `<strong>${s.title} · ${s.priceText}</strong><br>${d.dowFull}, ${d.day} ${d.monthGen}, ${fmtRange(state.date, state.time)}<br>${where}`;
  } else {
    sum.textContent = 'Данные записи не выбраны — вернитесь назад.';
  }
  $('#field-addr').hidden = state.format !== 'trip';
  clearErrors();
  requestAnimationFrame(() => { redrawTextarea(); patchButtons($('#screen-contacts')); });
}
$('#name').addEventListener('input', () => {
  state.name = $('#name').value;
  if (String(state.name).trim()) setFieldError('name', '');
});
$('#phone').addEventListener('input', () => {
  const el = $('#phone');
  const raw = el.value;
  const formatted = formatPhone(raw);
  if (formatted !== raw) el.value = formatted;
  state.phoneRaw = phoneDigits(formatted);
  if (state.phoneRaw.length === 11) setFieldError('phone', '');
});
$('#addr').addEventListener('input', () => {
  state.address = $('#addr').value;
  if (String(state.address).trim()) setFieldError('addr', '');
});
$('#comment').addEventListener('input', () => { state.comment = $('#comment').value; });
$('#consent').addEventListener('change', () => {
  state.consent = !!$('#consent').checked;
  if (state.consent) setFieldError('consent', '');
});
$('#consent-text').addEventListener('click', (e) => {
  if (e.target.closest('#policy-open')) return;
  const cb = $('#consent');
  cb.checked = !cb.checked;
  state.consent = !!cb.checked;
  if (state.consent) setFieldError('consent', '');
});
$('#fill-demo').addEventListener('click', () => {
  clearErrors();
  $('#name').value = 'Мария';
  $('#phone').value = '+7 (913) 123-45-67';
  $('#addr').value = 'ул. Примерная, 10';
  $('#comment').value = 'Позвоните за 30 минут, пожалуйста.';
  $('#consent').checked = true;
  state.name = 'Мария';
  state.phoneRaw = '79131234567';
  state.address = 'ул. Примерная, 10';
  state.comment = 'Позвоните за 30 минут, пожалуйста.';
  state.consent = true;
});
$('#submit-booking').addEventListener('click', () => {
  clearErrors();
  const name = String($('#name').value || '').trim();
  const phoneRaw = phoneDigits($('#phone').value);
  const addr = String($('#addr').value || '').trim();
  const comment = String($('#comment').value || '').trim();
  const consent = !!$('#consent').checked;
  const errors = [];
  if (!name) errors.push(['name', 'Укажите имя — как к вам обращаться.']);
  if (!phoneRaw) errors.push(['phone', 'Укажите телефон.']);
  else if (phoneRaw.length !== 11) errors.push(['phone', 'Введите телефон полностью: +7 (XXX) XXX-XX-XX.']);
  if (state.format === 'trip' && !addr) errors.push(['addr', 'Укажите адрес или район — куда выезжать.']);
  if (!consent) errors.push(['consent', 'Нужно согласие на обработку персональных данных.']);
  errors.forEach(([field, msg]) => setFieldError(field, msg));
  if (errors.length) {
    const box = $('#contacts-error');
    const names = { name: 'имя', phone: 'телефон', addr: 'адрес/район', consent: 'согласие' };
    box.textContent = `Проверьте поля: ${errors.map((e) => names[e[0]]).join(', ')}.`;
    box.hidden = false;
    const map = { name: '#name', phone: '#phone', addr: '#addr', consent: '#consent' };
    const first = $(map[errors[0][0]]);
    if (first && typeof first.focus === 'function') first.focus();
    return;
  }
  state.name = name;
  state.phoneRaw = phoneRaw;
  state.address = state.format === 'trip' ? addr : '';
  state.comment = comment;
  state.consent = consent;
  show('done');
});

/* ── Экран «Готово» ──────────────────────────────────────────────────── */
function renderDone() {
  const s = state.service ? SERVICES[state.service] : null;
  const d = state.date ? dayByKey(state.date) : null;
  const big = $('#done-summary');
  const note = $('#done-format-note');
  if (s && d && state.time) {
    const range = fmtRange(state.date, state.time);
    const where = state.format === 'trip'
      ? `выезд (${state.address || 'адрес уточним по телефону'})`
      : FORMATS.me.summary;
    big.textContent = `${d.dowFull}, ${d.day} ${d.monthGen}, ${range} · ${s.dur} · ${s.priceText} · ${where}`;
    note.textContent = `Имя: ${state.name}. Телефон: ${formatPhone(state.phoneRaw)}.${state.comment ? ` Комментарий: ${state.comment}` : ''}`;
  } else {
    big.textContent = 'Данные записи не выбраны.';
    note.textContent = '';
  }
  const other = $('#other-variant');
  if (other) {
    other.href = isB ? 'a.html' : 'b.html';
    other.textContent = isB ? 'Вариант A (пошагово)' : 'Вариант B (сначала окна)';
  }
}

/* ── Диалоги и «Назад» ──────────────────────────────────────────────── */
function bindDialog(openSel, dialogSel, closeSel) {
  const openBtn = $(openSel);
  const dialog = $(dialogSel);
  const closeBtn = $(closeSel);
  if (openBtn && dialog) openBtn.addEventListener('click', (e) => { e.preventDefault(); dialog.open = true; });
  if (closeBtn && dialog) closeBtn.addEventListener('click', () => { dialog.open = false; });
}
bindDialog('#policy-open', '#policy-dialog', '#policy-close');
bindDialog('#open-change', '#change-dialog', '#change-close');

$$('[data-back]').forEach((btn) => btn.addEventListener('click', (e) => {
  e.preventDefault();
  goBack();
}));

/* Кит: делаем кнопки на всю ширину хоста (внутри shadow DOM) и перерисовываем textarea */
function patchButtons(root = document) {
  $$('wired-button', root).forEach((el) => {
    if (el.dataset.wfPatched) return;
    const sh = el.shadowRoot;
    if (!sh) return;
    const style = document.createElement('style');
    style.textContent = 'button{display:block;width:100%;box-sizing:border-box;}';
    sh.appendChild(style);
    el.dataset.wfPatched = '1';
    if (typeof el.wiredRender === 'function') requestAnimationFrame(() => el.wiredRender(true));
  });
}
function redrawTextarea() {
  const ta = $('#comment');
  if (ta && typeof ta.wiredRender === 'function') ta.wiredRender(true);
}
const protoObserver = new MutationObserver(() => patchButtons());
protoObserver.observe(document.body, { childList: true, subtree: true });
window.addEventListener('resize', () => { redrawTextarea(); });

/* Старт */
patchButtons();
show(currentFromHash(), false);
requestAnimationFrame(() => { patchButtons(); redrawTextarea(); });

