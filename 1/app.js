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
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);

    const request = store.add({
      text,
      createdAt: Date.now()
    });

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function getNotes() {
  const db = await openDb();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readonly');
    const store = transaction.objectStore(STORE_NAME);
    const index = store.index('createdAt');
    const request = index.getAll();

    request.onsuccess = () => resolve(request.result.reverse());
    request.onerror = () => reject(request.error);
  });
}

async function deleteNote(id) {
  const db = await openDb();

  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.delete(id);

    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
}

const form = document.getElementById('note-form');
const input = document.getElementById('note-input');
const list = document.getElementById('notes');

async function renderNotes() {
  const notes = await getNotes();

  list.innerHTML = '';

  notes.forEach(note => {
    const li = document.createElement('li');

    li.innerHTML = `
      <span>${note.text}</span>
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
  const button = event.target.closest('button[data-id]');
  if (!button) return;

  await deleteNote(Number(button.dataset.id));
  await renderNotes();
});

renderNotes();

// --- Помидор: 25 минут работы / 5 минут перерыва, кнопки Старт и Стоп ---
const WORK_MS = 25 * 60 * 1000;
const BREAK_MS = 5 * 60 * 1000;

const timerEl = document.getElementById('timer-value');
const startBtn = document.getElementById('timer-start');
const stopBtn = document.getElementById('timer-stop');

let remaining = WORK_MS;          // сколько осталось в текущем отрезке
let isWork = true;                // сейчас работа или перерыв
let running = false;              // идёт ли отсчёт
let intervalId = null;
let lastTick = 0;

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
      } catch (e) {
        // звук не обязателен — молча пропускаем
      }
    }, i * 500);
  }
}

function vibrate(times = 1) {
  if (!('vibrate' in navigator)) return;
  try {
    const pattern = [];
    for (let i = 0; i < times; i++) {
      pattern.push(120, 80);   // 120 мс вибрация, 80 мс пауза
    }
    navigator.vibrate(pattern);
  } catch (e) {
    // нет вибромотора или браузер не поддерживает — молча пропускаем
  }
}

function format(ms) {
  const m = Math.floor(ms / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function tick() {
  const now = Date.now();
  remaining -= now - lastTick;
  lastTick = now;

  if (remaining <= 0) {
    beep(isWork ? 2 : 1);        // работа закончилась — два сигнала, перерыв — один
    vibrate(isWork ? 2 : 1); // работа — два импульса, перерыв — один
    isWork = !isWork;
    remaining = isWork ? WORK_MS : BREAK_MS;
  }

  timerEl.textContent = format(remaining);
}

function start() {
  vibrate(1);
  if (running) return;
  beep(1); 
  running = true;
  startBtn.disabled = true;
  stopBtn.disabled = false;
  lastTick = Date.now();
  intervalId = setInterval(tick, 250);
}

function stop() {
  if (!running) return;
  running = false;
  clearInterval(intervalId);
  intervalId = null;
  startBtn.disabled = false;
  stopBtn.disabled = true;
}

startBtn.addEventListener('click', start);
stopBtn.addEventListener('click', stop);

timerEl.textContent = format(remaining);

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
}