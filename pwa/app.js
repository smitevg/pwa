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

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js');
}