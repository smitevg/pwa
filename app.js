/* ============================
   ЗАМЕТКИ (IndexedDB)
   ============================ */
const DB_NAME = 'notes-db';
const STORE_NAME = 'notes';

const TABLE_ROWS = 400;
const TABLE_COLS = 20;

function openDb() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, {
          keyPath: 'id',
          autoIncrement: true
        });
        store.createIndex('createdAt', 'createdAt');
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function addNote(text) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).add({ text, createdAt: Date.now() });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getNotes() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).index('createdAt').getAll();
    req.onsuccess = () => resolve(req.result.reverse());
    req.onerror = () => reject(req.error);
  });
}

async function deleteNote(id) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    const req = tx.objectStore(STORE_NAME).delete(id);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

const form = document.getElementById('note-form');
const input = document.getElementById('note-input');
const list = document.getElementById('notes');

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

async function renderNotes() {
  const notes = await getNotes();
  list.innerHTML = '';
  notes.forEach(note => {
    const li = document.createElement('li');
    li.innerHTML = `
      <span>${escapeHtml(note.text)}</span>
      <button data-id="${note.id}">Удалить</button>
    `;
    list.appendChild(li);
  });
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  await addNote(text);
  input.value = '';
  await renderNotes();
});

list.addEventListener('click', async event => {
  const btn = event.target.closest('button[data-id]');
  if (!btn) return;
  await deleteNote(Number(btn.dataset.id));
  await renderNotes();
});

renderNotes();

/* ============================
   ТАЙМЕР ПОМОДОРА
   ============================ */
const WORK_MS = 25 * 60 * 1000;
const BREAK_MS = 5 * 60 * 1000;

const timerEl = document.getElementById('timer-value');
const startBtn = document.getElementById('timer-start');
const stopBtn = document.getElementById('timer-stop');

let targetTime = 0;
let isWork = true;
let running = false;
let intervalId = null;

function beep(times = 1) {
  for (let i = 0; i < times; i++) {
    setTimeout(() => {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 880;
        gain.gain.setValueAtTime(0.3, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.4);
      } catch (e) {}
    }, i * 500);
  }
}

function vibrate(times = 1) {
  if (!('vibrate' in navigator)) return;
  try {
    const pattern = [];
    for (let i = 0; i < times; i++) pattern.push(120, 80);
    navigator.vibrate(pattern);
  } catch (e) {}
}

function format(ms) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/* ----- Состояние таймера в отдельной БД (для SW) ----- */
const TIMER_DB = 'notes-timer-db';
const TIMER_STORE = 'state';
const TIMER_KEY = 'current';

function openTimerDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(TIMER_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TIMER_STORE)) {
        db.createObjectStore(TIMER_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveTimerStateToDB() {
  if (!running) return;
  try {
    const db = await openTimerDb();
    const tx = db.transaction(TIMER_STORE, 'readwrite');
    tx.objectStore(TIMER_STORE).put({
      id: TIMER_KEY,
      targetTime,
      isWork,
      updatedAt: Date.now()
    });
    await new Promise((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch (e) {
    console.warn('saveTimerStateToDB:', e);
  }
}

async function clearTimerStateInDB() {
  try {
    const db = await openTimerDb();
    const tx = db.transaction(TIMER_STORE, 'readwrite');
    tx.objectStore(TIMER_STORE).delete(TIMER_KEY);
    await new Promise((res, rej) => {
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
  } catch (e) {}
}

/* ----- Уведомления ----- */
async function showTimerNotification() {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;

  const title = isWork ? 'Перерыв закончен!' : 'Работа завершена!';
  const body = isWork
  ? 'Возвращайтесь к работе на 25 минут.'
  : 'Пора сделать перерыв на 5 минут.';

  try {
    if (navigator.serviceWorker) {
      const reg = await navigator.serviceWorker.ready;
      await reg.showNotification(title, {
        body,
        icon: './icon-192.png',
        badge: './icon-192.png',
        tag: 'pomodoro-timer',
        renotify: true,
        data: { url: reg.scope }
      });
    } else {
      new Notification(title, {
        body,
        icon: './icon-192.png',
        tag: 'pomodoro-timer'
      });
    }
  } catch (e) {
    console.warn('showTimerNotification:', e);
  }
}

async function cancelScheduledNotifications() {
  if (!navigator.serviceWorker) return;
  try {
    const reg = await navigator.serviceWorker.ready;
    const notifications = await reg.getNotifications({ tag: 'pomodoro-timer' });
    notifications.forEach(n => n.close());
  } catch (e) {}
}

/* ----- showTrigger (экспериментальный API) ----- */
async function scheduleTriggerNotification(triggerTime) {
  if (typeof TimestampTrigger === 'undefined') return false;
  if (!('showTrigger' in Notification.prototype)) return false;
  if (!('Notification' in window) || Notification.permission !== 'granted') return false;

  try {
    const reg = await navigator.serviceWorker.ready;
    const wasWork = isWork;
    const trigger = new TimestampTrigger(triggerTime);
    const title = wasWork ? 'Работа завершена!' : 'Перерыв закончен!';
    const body = wasWork
    ? 'Пора сделать перерыв на 5 минут.'
    : 'Возвращайтесь к работе на 25 минут.';

    await reg.showNotification(title, {
      body,
      icon: './icon-192.png',
      badge: './icon-192.png',
      tag: 'pomodoro-timer',
      showTrigger: trigger,
      data: { url: reg.scope }
    });
    return true;
  } catch (e) {
    console.warn('scheduleTriggerNotification:', e);
    return false;
  }
}

/* ----- Основной цикл ----- */
function syncTimer() {
  if (!running) return;

  const now = Date.now();
  let remaining = targetTime - now;
  let didTransition = false;

  while (remaining <= 0) {
    beep(isWork ? 2 : 1);
    vibrate(isWork ? 2 : 1);
    isWork = !isWork;
    targetTime = targetTime + (isWork ? WORK_MS : BREAK_MS);
    remaining = targetTime - now;
    didTransition = true;
  }

  if (didTransition) {
    saveTimerStateToDB();
    showTimerNotification();
    scheduleTriggerNotification(targetTime);
  }

  timerEl.textContent = format(remaining);
}

function start() {
  if (running) return;
  vibrate(1);
  beep(1);

  running = true;
  startBtn.disabled = true;
  stopBtn.disabled = false;

  if (targetTime === 0 || targetTime <= Date.now()) {
    targetTime = Date.now() + (isWork ? WORK_MS : BREAK_MS);
  }

  saveTimerStateToDB();
  scheduleTriggerNotification(targetTime);
  syncTimer();
  intervalId = setInterval(syncTimer, 250);
}

function stop() {
  if (!running) return;
  running = false;
  clearInterval(intervalId);
  intervalId = null;
  startBtn.disabled = false;
  stopBtn.disabled = true;

  targetTime = 0;
  isWork = true;
  timerEl.textContent = format(WORK_MS);

  clearTimerStateInDB();
  cancelScheduledNotifications();
}

startBtn.addEventListener('click', start);
stopBtn.addEventListener('click', stop);

timerEl.textContent = format(WORK_MS);

/* ============================
   ВИДИМОСТЬ / УВЕДОМЛЕНИЯ / ФОН
   ============================ */

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    saveTimerStateToDB();
  } else {
    if (running) syncTimer();
    oneMinTimer.sync();
    fiveMinTimer.sync();
  }
});

async function requestNotificationPermission() {
  if (!('Notification' in window)) return false;
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;
  return (await Notification.requestPermission()) === 'granted';
}

async function registerPeriodicSync() {
  if (!('serviceWorker' in navigator) || !('PeriodicSyncManager' in window)) return;

  try {
    const reg = await navigator.serviceWorker.ready;

    try {
      const perm = await navigator.permissions.query({ name: 'periodic-background-sync' });
      if (perm.state === 'denied') return;
    } catch (_) {}

    await reg.periodicSync.register('pomodoro-check', {
      minInterval: 15 * 60 * 1000
    });
  } catch (e) {
    console.warn('PeriodicSync:', e);
  }
}

async function initBackgroundFeatures() {
  const ok = await requestNotificationPermission();
  if (ok) await registerPeriodicSync();
}

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js')
  .then(() => initBackgroundFeatures())
  .catch(err => console.error('SW register:', err));
}

/* ============================
   ПОВТОРЯЮЩИЕСЯ ТАЙМЕРЫ (1 мин и 5 мин)
   ============================ */

function createRepeatingTimer({ valueEl, startBtn, stopBtn, durationMs, label, tag }) {
  let targetTime = 0;
  let running = false;
  let intervalId = null;

  function sync() {
    if (!running) return;

    const remaining = targetTime - Date.now();

    if (remaining <= 0) {
      beep(2);
      vibrate(2);
      showNotification();

      targetTime += durationMs;
      while (targetTime - Date.now() <= 0) {
        targetTime += durationMs;
      }
    }

    valueEl.textContent = format(Math.max(0, targetTime - Date.now()));
  }

  async function showNotification() {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;
    try {
      const title = `${label}: время истекло`;
      const body = `Таймер «${label}» перезапущен.`;
      if (navigator.serviceWorker) {
        const reg = await navigator.serviceWorker.ready;
        await reg.showNotification(title, {
          body,
          icon: './icon-192.png',
          badge: './icon-192.png',
          tag,
          renotify: true,
          data: { url: reg.scope }
        });
      } else {
        new Notification(title, { body, tag });
      }
    } catch (e) {
      console.warn('repeating timer notification:', e);
    }
  }

  function start() {
    if (running) return;
    vibrate(1);
    beep(1);

    running = true;
    startBtn.disabled = true;
    stopBtn.disabled = false;
    targetTime = Date.now() + durationMs;
    valueEl.textContent = format(durationMs);
    intervalId = setInterval(sync, 250);
  }

  function stop() {
    if (!running) return;
    running = false;
    if (intervalId) {
      clearInterval(intervalId);
      intervalId = null;
    }
    targetTime = 0;
    startBtn.disabled = false;
    stopBtn.disabled = true;
    valueEl.textContent = format(durationMs);
  }

  startBtn.addEventListener('click', start);
  stopBtn.addEventListener('click', stop);
  valueEl.textContent = format(durationMs);

  return { start, stop, sync, isRunning: () => running };
}

const oneMinTimer = createRepeatingTimer({
  valueEl: document.getElementById('mini-timer-value'),
  startBtn: document.getElementById('mini-timer-start'),
  stopBtn: document.getElementById('mini-timer-stop'),
  durationMs: 60 * 1000,
  label: '1 минута',
  tag: 'mini-timer'
});

const fiveMinTimer = createRepeatingTimer({
  valueEl: document.getElementById('five-timer-value'),
  startBtn: document.getElementById('five-timer-start'),
  stopBtn: document.getElementById('five-timer-stop'),
  durationMs: 5 * 60 * 1000,
  label: '5 минут',
  tag: 'five-timer'
});

/* ============================
   ТАБЛИЦА 20 × 400 (IndexedDB) + ФОРМУЛЫ + MOEX
   ============================ */
const TABLE_DB = 'notes-table-db';
const TABLE_STORE = 'table';
const TABLE_KEY = 'main';

const tableBodyEl = document.getElementById('data-tbody');
const tableStatusEl = document.getElementById('table-status');
const tableClearBtn = document.getElementById('table-clear');

let tableData = Array.from({ length: TABLE_ROWS }, () => Array(TABLE_COLS).fill(''));
let tableSaveTimer = null;

/* ----- Котировки Мосбиржи ----- */
const MOEX_BASE = 'https://iss.moex.com/iss/engines/stock/markets/shares/boards/TQBR/securities';
const moexCache = new Map();
const MOEX_TTL_MS = 5 * 60 * 1000;

async function fetchMoexPrice(ticker) {
  const key = ticker.toUpperCase();
  const cached = moexCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < MOEX_TTL_MS) {
    return cached.price;
  }

  const url = `${MOEX_BASE}/${encodeURIComponent(key)}.json?iss.meta=off&iss.only=marketdata&marketdata.columns=SECID,LAST`;

  try {
    const res = await fetch(url);
    if (!res.ok) return '#NET!';
    const json = await res.json();
    const rows = (json.marketdata && json.marketdata.rows) || [];
    if (rows.length === 0) return '#N/A';
    const price = rows[0].LAST;
    if (price === null || price === undefined) return '#N/A';
    const num = Number(price);
    moexCache.set(key, { price: num, fetchedAt: Date.now() });
    return num;
  } catch (e) {
    return '#NET!';
  }
}

/* ----- Формулы ----- */
const CELL_REF = /([A-Z]+)(\d+)/gi;

function colLetterToIndex(letters) {
  let n = 0;
  for (let i = 0; i < letters.length; i++) {
    n = n * 26 + (letters.charCodeAt(i) - 64);
  }
  return n - 1;
}

function colIndexToLetters(c) {
  let s = '';
  c += 1;
  while (c > 0) {
    c--;
    s = String.fromCharCode(65 + (c % 26)) + s;
    c = Math.floor(c / 26);
  }
  return s;
}

function parseCellRef(ref) {
  const m = /^([A-Z]+)(\d+)$/i.exec(ref);
  if (!m) return null;
  const c = colLetterToIndex(m[1].toUpperCase());
  const r = Number(m[2]) - 1;
  if (c < 0 || c >= TABLE_COLS || r < 0 || r >= TABLE_ROWS) return null;
  return { r, c };
}

function cellValueAt(r, c, stack = []) {
  const key = `${r}:${c}`;
  if (stack.includes(key)) return '#REF!';
  const raw = (tableData[r] && tableData[r][c] !== undefined) ? tableData[r][c] : '';
  if (typeof raw === 'string' && raw.startsWith('=')) {
    return evaluateFormula(raw.slice(1), [...stack, key]);
  }
  return raw;
}

function evaluateFormula(expr, stack) {
  try {
    /* MOEX("TICKER") / MOEX(TICKER) — метка, асинхронно подставит цена */
    expr = expr.replace(/MOEX\s*$\s*(?:"([^"]+)"|'([^']+)'|([A-Za-z0-9_.]+))\s*$/gi, (m, q1, q2, bare) => {
      const ticker = (q1 || q2 || bare || '').trim();
      if (!ticker) return '#VALUE!';
      return `__MOEX_${ticker}__`;
    });

    /* Диапазонные функции: SUM / AVERAGE / MIN / MAX / COUNT */
    expr = expr.replace(/([A-Z]+)\s*$\s*([A-Z]+\d+)\s*:\s*([A-Z]+\d+)\s*$/gi, (m, fn, from, to) => {
      const a = parseCellRef(from), b = parseCellRef(to);
      if (!a || !b) return '0';
      const vals = [];
      for (let r = Math.min(a.r, b.r); r <= Math.max(a.r, b.r); r++) {
        for (let c = Math.min(a.c, b.c); c <= Math.max(a.c, b.c); c++) {
          const v = cellValueAt(r, c, stack);
          if (typeof v === 'number' && Number.isFinite(v)) vals.push(v);
        }
      }
      const fnU = fn.toUpperCase();
      if (fnU === 'SUM') return String(vals.reduce((s, v) => s + v, 0));
      if (fnU === 'AVERAGE') return vals.length ? String(vals.reduce((s, v) => s + v, 0) / vals.length) : '0';
      if (fnU === 'MIN') return vals.length ? String(Math.min(...vals)) : '0';
      if (fnU === 'MAX') return vals.length ? String(Math.max(...vals)) : '0';
      if (fnU === 'COUNT') return String(vals.length);
      return '0';
    });

    /* Одиночные ссылки B3 -> число */
    expr = expr.replace(CELL_REF, (m) => {
      const p = parseCellRef(m);
      return p === null ? '0' : String(cellValueAt(p.r, p.c, stack));
    });

    /* Только арифметика — никакого произвольного кода */
    if (!/^[\d\s+\-*/().,]+$/.test(expr)) return '#VALUE!';
    const result = Function(`"use strict"; return (${expr.replace(/,/g, '.')})`)();
    return Number.isFinite(result) ? result : '#VALUE!';
  } catch (e) {
    return '#ERROR!';
  }
}

/* ----- Асинхронное вычисление ячейки (с MOEX) ----- */
async function computedCellValueAsync(r, c) {
  const raw = tableData[r]?.[c];
  if (typeof raw === 'string' && raw.startsWith('=')) {
    const text = evaluateFormula(raw.slice(1), []);
    if (typeof text === 'string' && text.includes('__MOEX_')) {
      let result = text;
      const matches = text.match(/__MOEX_([A-Za-z0-9_.]+)__/g) || [];
      for (const m of matches) {
        const ticker = m.slice(7, -2);
        const price = await fetchMoexPrice(ticker);
        result = result.split(m).join(String(price));
      }
      return result;
    }
    return text;
  }
  return raw ?? '';
}

/* ----- Выделение ----- */
let selectedCell = null;

function setSelectedCell(r, c) {
  selectedCell = { r, c };
  document.querySelectorAll('#data-table td.selected').forEach(td => td.classList.remove('selected'));
  const inp = document.querySelector(`#data-table input[data-r="${r}"][data-c="${c}"]`);
  if (inp) {
    inp.closest('td').classList.add('selected');
    updateCellPreview(r, c);
  }
}

async function updateCellPreview(r, c) {
  const panel = document.getElementById('cell-preview');
  if (!panel) return;
  const raw = tableData[r]?.[c] ?? '';
  const computed = await computedCellValueAsync(r, c);
  panel.querySelector('.cell-addr').textContent = `${colIndexToLetters(c)}${r + 1}`;
  panel.querySelector('.cell-raw').textContent = raw;
  panel.querySelector('.cell-value').textContent = typeof computed === 'number' ? String(computed) : String(computed);
  panel.hidden = false;
}

function openTableDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(TABLE_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(TABLE_STORE)) {
        db.createObjectStore(TABLE_STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadTableRecord() {
  try {
    const db = await openTableDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(TABLE_STORE, 'readonly');
      const req = tx.objectStore(TABLE_STORE).get(TABLE_KEY);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  } catch (e) {
    console.warn('loadTableRecord:', e);
    return null;
  }
}

function normalizeTableRows(rows) {
  const result = Array.from({ length: TABLE_ROWS }, () => Array(TABLE_COLS).fill(''));
  if (!Array.isArray(rows)) return result;
  for (let r = 0; r < TABLE_ROWS; r++) {
    const src = rows[r];
    if (!Array.isArray(src)) continue;
    for (let c = 0; c < TABLE_COLS; c++) {
      const v = src[c];
      result[r][c] = typeof v === 'string' ? v : (v == null ? '' : String(v));
    }
  }
  return result;
}

function setTableStatus(text, saved) {
  if (!tableStatusEl) return;
  tableStatusEl.textContent = text;
  tableStatusEl.classList.toggle('saved', !!saved);
}

async function persistTable() {
  clearTimeout(tableSaveTimer);
  tableSaveTimer = null;
  setTableStatus('Сохранение…', false);

  try {
    const db = await openTableDb();
    await new Promise((res, rej) => {
      const tx = db.transaction(TABLE_STORE, 'readwrite');
      tx.objectStore(TABLE_STORE).put({
        id: TABLE_KEY,
        version: 3,
        rows: tableData,
        updatedAt: Date.now()
      });
      tx.oncomplete = () => res();
      tx.onerror = () => rej(tx.error);
    });
    setTableStatus('Сохранено', true);
  } catch (e) {
    console.warn('persistTable:', e);
    setTableStatus('Ошибка сохранения', false);
  }
}

function scheduleTableSave() {
  setTableStatus('Изменения…', false);
  clearTimeout(tableSaveTimer);
  tableSaveTimer = setTimeout(persistTable, 500);
}

function renderTableHeader() {
  const thead = document.getElementById('data-thead');
  if (!thead) return;
  const tr = document.createElement('tr');
  tr.appendChild(document.createElement('th'));
  for (let c = 0; c < TABLE_COLS; c++) {
    const th = document.createElement('th');
    th.textContent = colIndexToLetters(c);
    tr.appendChild(th);
  }
  thead.innerHTML = '';
  thead.appendChild(tr);
}

let renderToken = 0;

function renderTableBody() {
  if (!tableBodyEl) return;
  const myToken = ++renderToken;
  tableBodyEl.innerHTML = '';

  const CHUNK_ROWS = 40;
  let r = 0;

  function step() {
    if (myToken !== renderToken) return;
    const frag = document.createDocumentFragment();
    const end = Math.min(r + CHUNK_ROWS, TABLE_ROWS);

    for (; r < end; r++) {
      const tr = document.createElement('tr');
      const num = document.createElement('td');
      num.className = 'row-num';
      num.textContent = String(r + 1);
      tr.appendChild(num);

      const rowData = tableData[r] || [];
      for (let c = 0; c < TABLE_COLS; c++) {
        const td = document.createElement('td');
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.dataset.r = String(r);
        inp.dataset.c = String(c);
        inp.autocomplete = 'off';
        inp.spellcheck = false;

        (async () => {
          const val = await computedCellValueAsync(r, c);
          inp.value = val;
        })();

        td.appendChild(inp);
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }

    tableBodyEl.appendChild(frag);
    if (r < TABLE_ROWS) requestAnimationFrame(step);
  }

  requestAnimationFrame(step);
}

function renderTable() {
  renderTableHeader();
  renderTableBody();
}

if (tableBodyEl) {
  tableBodyEl.addEventListener('focusin', event => {
    const el = event.target;
    if (!(el instanceof HTMLInputElement)) return;
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) return;

    setSelectedCell(r, c);

    const raw = (tableData[r] && tableData[r][c] !== undefined) ? tableData[r][c] : '';
    const computed = el.value;

    const ta = document.createElement('textarea');
    ta.dataset.r = String(r);
    ta.dataset.c = String(c);
    ta.value = raw;
    ta.placeholder = computed;

    ta.addEventListener('keydown', function onTaKeydown(e) {
      if (e.key === 'Escape') {
        ta.value = '';
        e.preventDefault();
        ta.blur();
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        const nr = Math.min(TABLE_ROWS - 1, r + 1);
        setSelectedCell(nr, c);
        const next = document.querySelector(`#data-table input[data-r="${nr}"][data-c="${c}"]`);
        if (next) next.focus();
        e.preventDefault();
        return;
      }
      let nr = r, nc = c;
      if (e.key === 'ArrowUp') nr = Math.max(0, r - 1);
      else if (e.key === 'ArrowDown') nr = Math.min(TABLE_ROWS - 1, r + 1);
      else if (e.key === 'ArrowLeft') nc = Math.max(0, c - 1);
      else if (e.key === 'ArrowRight') nc = Math.min(TABLE_COLS - 1, c + 1);
      else if (e.key === 'Tab') {
        nc = c + (e.shiftKey ? -1 : 1);
        if (nc < 0) { nc = TABLE_COLS - 1; nr = Math.max(0, r - 1); }
        else if (nc >= TABLE_COLS) { nc = 0; nr = Math.min(TABLE_ROWS - 1, r + 1); }
      }
      if (nr !== r || nc !== c) {
        const sel = window.getSelection();
        if (sel.rangeCount) {
          const range = sel.getRangeAt(0);
          try { range.collapse(false); } catch (_) {}
        }
        setSelectedCell(nr, nc);
        const next = document.querySelector(`#data-table input[data-r="${nr}"][data-c="${nc}"]`);
        if (next) next.focus();
        e.preventDefault();
      }
    });

    ta.addEventListener('input', () => {
      tableData[r][c] = ta.value;
      scheduleTableSave();
      if (selectedCell && selectedCell.r === r && selectedCell.c === c) updateCellPreview(r, c);
      if (typeof ta.value === 'string' && ta.value.startsWith('=') && ta.value.includes('MOEX')) {
        moexCache.clear();
      }
    });

    el.replaceWith(ta);
    ta.focus();
  });

  tableBodyEl.addEventListener('focusout', event => {
    const el = event.target;
    if (!(el instanceof HTMLTextAreaElement)) return;
    const r = Number(el.dataset.r);
    const c = Number(el.dataset.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) return;

    const raw = el.value;
    const computed = el.placeholder || '';

    const inp = document.createElement('input');
    inp.type = 'text';
    inp.dataset.r = String(r);
    inp.dataset.c = String(c);
    inp.autocomplete = 'off';
    inp.spellcheck = false;
    inp.value = computed;

    el.replaceWith(inp);

    (async () => {
      const val = await computedCellValueAsync(r, c);
      inp.value = val;
    })();

    inp.addEventListener('focusin', event => {
      event.stopPropagation();
    });

    inp.focus();
  });

  tableBodyEl.addEventListener('click', event => {
    const el = event.target;
    const inp = el.closest('input[data-r][data-c], textarea[data-r][data-c]');
    if (!inp) return;
    setSelectedCell(Number(inp.dataset.r), Number(inp.dataset.c));
  });

  tableBodyEl.addEventListener('keydown', event => {
    if (!selectedCell) return;
    const { r, c } = selectedCell;
    let nr = r, nc = c;
    if (event.key === 'ArrowUp') nr = Math.max(0, r - 1);
    else if (event.key === 'ArrowDown') nr = Math.min(TABLE_ROWS - 1, r + 1);
    else if (event.key === 'ArrowLeft') nc = Math.max(0, c - 1);
    else if (event.key === 'ArrowRight') nc = Math.min(TABLE_COLS - 1, c + 1);
    else if (event.key === 'Tab') {
      nc = c + (event.shiftKey ? -1 : 1);
      if (nc < 0) { nc = TABLE_COLS - 1; nr = Math.max(0, r - 1); }
      else if (nc >= TABLE_COLS) { nc = 0; nr = Math.min(TABLE_ROWS - 1, r + 1); }
      event.preventDefault();
    } else return;
    setSelectedCell(nr, nc);
    const inp = document.querySelector(`#data-table input[data-r="${nr}"][data-c="${nc}"]`);
    if (inp) inp.focus();
  });
}

/* ----- Кнопка «Пересчитать» ----- */
let recalcBtn = document.getElementById('table-recalc');
if (recalcBtn) {
  recalcBtn.addEventListener('click', async () => {
    moexCache.clear();
    setTableStatus('Пересчёт…', false);
    await renderTableBody();
    if (selectedCell) await updateCellPreview(selectedCell.r, selectedCell.c);
    setTableStatus('Пересчитано', true);
  });
}

if (tableClearBtn) {
  tableClearBtn.addEventListener('click', async () => {
    if (!confirm('Очистить всю таблицу?')) return;
    tableData = Array.from({ length: TABLE_ROWS }, () => Array(TABLE_COLS).fill(''));
    renderTable();
    await persistTable();
    setTableStatus('Очищено', true);
  });
}

/* ----- Экспорт / импорт таблицы ----- */
const tableExportBtn = document.getElementById('table-export');
const tableImportBtn = document.getElementById('table-import');
const tableImportFile = document.getElementById('table-import-file');

function buildTablePayload() {
  return {
    app: 'notes-table',
    version: 3,
    rows: TABLE_ROWS,
    cols: TABLE_COLS,
    exportedAt: new Date().toISOString(),
    data: tableData
  };
}

function exportTableToFile() {
  if (tableSaveTimer) persistTable();

  const payload = buildTablePayload();
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const a = document.createElement('a');
  a.href = url;
  a.download = `table-${ts}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
  setTableStatus('Экспортировано', true);
}

function extractRowsFromPayload(parsed) {
  if (!parsed) throw new Error('Пустой файл');
  const raw = Array.isArray(parsed) ? parsed : parsed.data;
  if (!Array.isArray(raw)) throw new Error('Нет поля "data" с массивом строк');
  if (raw.length > TABLE_ROWS * 5) throw new Error('Слишком много строк');
  return raw;
}

async function importTableFromFile(file) {
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch (e) {
    throw new Error('Файл не является корректным JSON');
  }

  const rawRows = extractRowsFromPayload(parsed);

  if (!confirm('Заменить текущее содержимое таблицы данными из файла?')) {
    return false;
  }

  tableData = normalizeTableRows(rawRows);
  renderTable();
  await persistTable();
  setTableStatus('Импортировано', true);
  return true;
}

if (tableExportBtn) {
  tableExportBtn.addEventListener('click', exportTableToFile);
}

if (tableImportBtn && tableImportFile) {
  tableImportBtn.addEventListener('click', () => tableImportFile.click());

  tableImportFile.addEventListener('change', async event => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    try {
      await importTableFromFile(file);
    } catch (e) {
      console.warn('importTableFromFile:', e);
      setTableStatus('Ошибка импорта', false);
      alert('Не удалось импортировать файл: ' + (e.message || e));
    }
  });
}

window.addEventListener('beforeunload', () => {
  if (tableSaveTimer) persistTable();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && tableSaveTimer) persistTable();
});

(async function initTable() {
  renderTableHeader();
  const record = await loadTableRecord();
  tableData = normalizeTableRows(record && record.rows);
  renderTableBody();
  setTableStatus(record ? 'Загружено' : 'Пусто', !!record);
})();

/* ============================
   SHA-256 (чистая реализация на JS)
   ============================ */

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5,
  0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
  0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3,
  0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5,
  0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
]);

function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;

  const withOne = bytes.length + 1;
  const totalLen = Math.ceil((withOne + 8) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  view.setUint32(totalLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(totalLen - 4, bitLen >>> 0, false);

  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ]);
  const W = new Uint32Array(64);

  for (let off = 0; off < totalLen; off += 64) {
    for (let i = 0; i < 16; i++) {
      W[i] = view.getUint32(off + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const w15 = W[i - 15];
      const w2 = W[i - 2];
      const s0 = (rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)) >>> 0;
      const s1 = (rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)) >>> 0;
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }

    let a = H[0], b = H[1], c = H[2], d = H[3];
    let e = H[4], f = H[5], g = H[6], h = H[7];

    for (let i = 0; i < 64; i++) {
      const S1 = (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) >>> 0;
      const ch = ((e & f) ^ (~e & g)) >>> 0;
      const t1 = (h + S1 + ch + SHA256_K[i] + W[i]) >>> 0;
      const S0 = (rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) >>> 0;
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0;
      const t2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }

    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }

  let out = '';
  for (let i = 0; i < 8; i++) {
    out += H[i].toString(16).padStart(8, '0');
  }
  return out;
}

/* ============================
   ШИФРОВАНИЕ ЯЧЕЕК ТАБЛИЦЫ
   ============================ */
const ENC_MAGIC = new Uint8Array([0x4E, 0x54, 0x42, 0x01]);
const ENC_PREFIX = 'enc:';

function getMasterKey() {
  const el = document.getElementById('hash-target');
  return el && typeof el.value === 'string' ? el.value : '';
}

function deriveKeyBytes(row, col) {
  const master = getMasterKey();
  let h = sha256Hex(`${master}:${row}:${col}`);
  let acc = h;
  for (let i = 1; i < 20; i++) {
    h = sha256Hex(h);
    acc += h;
  }
  const keyLen = acc.length / 2;
  const bytes = new Uint8Array(keyLen);
  for (let i = 0; i < keyLen; i++) {
    bytes[i] = parseInt(acc.substr(i * 2, 2), 16);
  }
  return bytes;
}

function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64) {
  const s = atob(b64);
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return bytes;
}

function encryptCell(row, col, plaintext) {
  if (!plaintext) return '';
  const key = deriveKeyBytes(row, col);
  const data = new TextEncoder().encode(plaintext);
  const buf = new Uint8Array(ENC_MAGIC.length + data.length);
  buf.set(ENC_MAGIC);
  buf.set(data, ENC_MAGIC.length);
  for (let i = 0; i < buf.length; i++) {
    buf[i] ^= key[i % key.length];
  }
  return bytesToBase64(buf);
}

function decryptCell(row, col, b64Payload) {
  const key = deriveKeyBytes(row, col);
  const cipher = base64ToBytes(b64Payload);
  const buf = new Uint8Array(cipher.length);
  for (let i = 0; i < cipher.length; i++) {
    buf[i] = cipher[i] ^ key[i % key.length];
  }
  for (let i = 0; i < ENC_MAGIC.length; i++) {
    if (buf[i] !== ENC_MAGIC[i]) {
      throw new Error(
          `Расшифровка не удалась (строка ${row + 1}, столбец ${col + 1}). ` +
          `Проверьте мастер-значение в поле "hash-target".`
      );
    }
  }
  return new TextDecoder().decode(buf.subarray(ENC_MAGIC.length));
}

function encryptAllCells() {
  if (!getMasterKey()) {
    alert('Введите мастер-значение в поле "hash-target".');
    return;
  }

  let count = 0;
  for (let r = 0; r < TABLE_ROWS; r++) {
    for (let c = 0; c < TABLE_COLS; c++) {
      const v = tableData[r][c];
      if (!v || v.startsWith(ENC_PREFIX)) continue;
      tableData[r][c] = ENC_PREFIX + encryptCell(r, c, v);
      count++;
    }
  }

  renderTableBody();
  scheduleTableSave();
  setTableStatus(`Зашифровано: ${count}`, true);
}

function decryptAllCells() {
  if (!getMasterKey()) {
    alert('Введите мастер-значение в поле "hash-target".');
    return;
  }

  let ok = 0;
  let firstError = null;
  let totalErrors = 0;

  for (let r = 0; r < TABLE_ROWS; r++) {
    for (let c = 0; c < TABLE_COLS; c++) {
      const v = tableData[r][c];
      if (!v || !v.startsWith(ENC_PREFIX)) continue;
      try {
        tableData[r][c] = decryptCell(r, c, v.slice(ENC_PREFIX.length));
        ok++;
      } catch (e) {
        if (!firstError) firstError = e;
        totalErrors++;
      }
    }
  }

  renderTableBody();
  scheduleTableSave();

  if (totalErrors) {
    alert(
        `Не удалось расшифровать ${totalErrors} ячеек.\n` +
        firstError.message
    );
    setTableStatus(`Ошибок: ${totalErrors}`, false);
  } else {
    setTableStatus(`Расшифровано: ${ok}`, true);
  }
}

document.getElementById('table-encrypt')
?.addEventListener('click', encryptAllCells);

document.getElementById('table-decrypt')
?.addEventListener('click', decryptAllCells);

/* ============================
   SHA-256 ХЕШИРОВАНИЕ (UI)
   ============================ */
const hashInputEl = document.getElementById('hash-input');
const hashBtnEl = document.getElementById('hash-btn');
const hashResultEl = document.getElementById('hash-result');

let hashSourceInput = hashInputEl;

document.addEventListener('focusin', event => {
  const el = event.target;
  if (!(el instanceof HTMLInputElement)) return;

  if (el === hashInputEl) {
    hashSourceInput = hashInputEl;
  } else if (el.dataset && el.dataset.r !== undefined && el.dataset.c !== undefined) {
    hashSourceInput = el;
  }
});

function showHashResult(text, isError) {
  if (!hashResultEl) return;
  hashResultEl.hidden = false;
  hashResultEl.textContent = text;
  hashResultEl.classList.toggle('error', !!isError);
}

function handleHash() {
  const source = hashSourceInput;
  if (!source) {
    showHashResult('Нет источника', true);
    return;
  }
  const text = source.value ?? '';
  try {
    showHashResult(sha256Hex(text), false);
  } catch (e) {
    showHashResult(e.message || 'Ошибка', true);
  }
}

if (hashBtnEl) {
  hashBtnEl.addEventListener('click', handleHash);
}