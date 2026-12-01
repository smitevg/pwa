/* ============================
   ЗАМЕТКИ (IndexedDB)
   ============================ */
const DB_NAME = 'notes-db';
const STORE_NAME = 'notes';

const TABLE_ROWS = 2000;
const TABLE_COLS = 30;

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
   ТАБЛИЦА 10 × 300 (IndexedDB)
   ============================ */
const TABLE_DB = 'notes-table-db';
const TABLE_STORE = 'table';
const TABLE_KEY = 'main';


const tableBodyEl = document.getElementById('data-tbody');
const tableStatusEl = document.getElementById('table-status');
const tableClearBtn = document.getElementById('table-clear');

let tableData = Array.from({ length: TABLE_ROWS }, () => Array(TABLE_COLS).fill(''));
let tableSaveTimer = null;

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
  tr.appendChild(document.createElement('th')); // угол
  for (let c = 0; c < TABLE_COLS; c++) {
    const th = document.createElement('th');
    th.textContent = String(c + 1);
    tr.appendChild(th);
  }
  thead.innerHTML = '';
  thead.appendChild(tr);
}

let renderToken = 0;

function renderTableBody() {
  if (!tableBodyEl) return;
  const myToken = ++renderToken;   // отменяет предыдущий незавершённый рендер
  tableBodyEl.innerHTML = '';

  const CHUNK_ROWS = 40;           // ~1200 инпутов за кадр
  let r = 0;

  function step() {
    if (myToken !== renderToken) return;   // нас сменил новый рендер — выходим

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
        inp.value = rowData[c] || '';
        inp.autocomplete = 'off';
        inp.spellcheck = false;
        td.appendChild(inp);
        tr.appendChild(td);
      }
      frag.appendChild(tr);
    }

    tableBodyEl.appendChild(frag);

    if (r < TABLE_ROWS) {
      requestAnimationFrame(step);
    }
  }

  requestAnimationFrame(step);
}

function renderTable() {
  renderTableHeader();
  renderTableBody();
}

if (tableBodyEl) {
  tableBodyEl.addEventListener('input', event => {
    const inp = event.target;
    if (!(inp instanceof HTMLInputElement)) return;
    const r = Number(inp.dataset.r);
    const c = Number(inp.dataset.c);
    if (!Number.isInteger(r) || !Number.isInteger(c)) return;
    if (!tableData[r]) tableData[r] = Array(TABLE_COLS).fill('');
    tableData[r][c] = inp.value;
    scheduleTableSave();
  });

  // Досрочное сохранение при уходе из ячейки
  tableBodyEl.addEventListener('change', event => {
    const inp = event.target;
    if (!(inp instanceof HTMLInputElement)) return;
    if (inp.dataset.r === undefined) return;
    if (tableSaveTimer) persistTable();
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
    version: 1,
    rows: TABLE_ROWS,
    cols: TABLE_COLS,
    exportedAt: new Date().toISOString(),
    data: tableData
  };
}

function exportTableToFile() {
  // на случай, если в буфере есть несохранённые правки — фиксируем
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
  // принимаем как {data: [...]}, так и просто двумерный массив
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
    // сбрасываем input, чтобы повторный выбор того же файла снова триггерил change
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


/* ============================
   SHA-256 ХЕШИРОВАНИЕ
   ============================ */
const hashInputEl = document.getElementById('hash-input');
const hashBtnEl = document.getElementById('hash-btn');
const hashResultEl = document.getElementById('hash-result');

function bytesToHex(buffer) {
  return Array.from(new Uint8Array(buffer))
    .map(b => b.toString(16).padStart(2, '0'))
    .join('');
}

async function sha256Hex(text) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error(
      'Web Crypto недоступен. Нужен HTTPS или http://localhost ' +
      '(на file:// и http://<IP> браузер блокирует crypto.subtle).'
    );
  }
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return bytesToHex(digest);
}

function showHashResult(text, isError) {
  if (!hashResultEl) return;
  hashResultEl.hidden = false;
  hashResultEl.textContent = text;
  hashResultEl.classList.toggle('error', !!isError);
}

async function handleHash() {
  if (!hashInputEl) return;
  const text = hashInputEl.value;   // без trim: хеш должен соответствовать ровно введённому
  if (!text) {
    showHashResult('Введите текст', true);
    return;
  }
  try {
    const hex = await sha256Hex(text);
    showHashResult(hex, false);
  } catch (e) {
    console.warn('sha256:', e);
    showHashResult(e.message || String(e), true);
  }
}

if (hashBtnEl) {
  hashBtnEl.addEventListener('click', handleHash);
}

if (hashInputEl) {
  // Enter в поле = нажатие кнопки
  hashInputEl.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      handleHash();
    }
  });
}

(async function initTable() {
  renderTableHeader();                       // шапка видна сразу
  const record = await loadTableRecord();
  tableData = normalizeTableRows(record && record.rows);
  renderTableBody();
  setTableStatus(record ? 'Загружено' : 'Пусто', !!record);
})();