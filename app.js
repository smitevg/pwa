/* ============================
   ЗАМЕТКИ (IndexedDB)
   ============================ */
const DB_NAME = 'notes-db';
const STORE_NAME = 'notes';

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

let targetTime = 0;      // timestamp окончания текущего отрезка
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

/* ----- showTrigger (экспериментальный API, feature-detected) ----- */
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

  // Пересчитываем по реальным часам: переключение отрезков могло случиться,
  // пока экран был выключен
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

      // Перезапуск без остановки: сдвигаем targetTime вперёд.
      // Пропускаем все «просроченные» интервалы, пока страница была в фоне.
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