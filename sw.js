const CACHE_NAME = 'notes-pwa-v2';
const FILES = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  // Иконки для уведомлений (предполагаем, что они лежат в корне)
  './icon-192.png',
  './icon-512.png'
];

// Установка и кэширование
self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(FILES))
  );
  self.skipWaiting(); // Активируем новый SW немедленно
});

// Активация и очистка старого кэша
self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(names =>
      Promise.all(
        names
          .filter(name => name !== CACHE_NAME)
          .map(name => caches.delete(name))
      )
    )
  );
  return self.clients.claim(); // Берём контроль над страницами
});

// Стратегия кэширования (сеть, затем кэш)
self.addEventListener('fetch', event => {
  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});

// --- НОВАЯ ЛОГИКА ДЛЯ УВЕДОМЛЕНИЙ И ФОНОВОЙ СИНХРОНИЗАЦИИ ---

// Обработка фоновой синхронизации (Periodic Background Sync)
self.addEventListener('periodicsync', event => {
  if (event.tag === 'pomodoro-check') {
    event.waitUntil(checkAndShowNotification());
  }
});

// Обработка сообщений от основного потока (на случай, если нужно показать уведомление, пока страница активна)
self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SHOW_NOTIFICATION') {
    const { title, body, icon } = event.data.payload;
    self.registration.showNotification(title, {
      body: body,
      icon: icon || './icon-192.png',
      badge: './icon-192.png', // Для Android
      vibrate: [200, 100, 200, 100, 200], // Паттерн вибрации
      tag: 'pomodoro-timer', // Уникальный тег, чтобы не было дублей
      renotify: true // Заменять предыдущее уведомление
    });
  }
});

// Функция, которая вызывается при пробуждении SW для проверки задачи
async function checkAndShowNotification() {
  try {
    // Получаем данные о задаче из IndexedDB (её сохраняет app.js)
    const timerState = await getTimerStateFromDB();
    if (!timerState) return;

    const { targetTime, isWork } = timerState;
    const now = Date.now();

    // Если время вышло, показываем уведомление
    if (now >= targetTime) {
      const title = isWork ? 'Работа завершена!' : 'Перерыв закончен!';
      const body = isWork 
        ? 'Пора сделать перерыв на 5 минут.' 
        : 'Возвращайтесь к работе на 25 минут.';

      await self.registration.showNotification(title, {
        body: body,
        icon: './icon-192.png',
        badge: './icon-192.png',
        vibrate: [200, 100, 200, 100, 200],
        tag: 'pomodoro-timer',
        renotify: true,
        data: { url: self.registration.scope } // Сохраняем URL для клика
      });

      // После показа уведомления можно очистить задачу в БД или обновить её
      // await clearTimerStateInDB(); 
    }
  } catch (error) {
    console.error('SW: Ошибка при проверке уведомления:', error);
  }
}

// Вспомогательные функции для работы с IndexedDB (упрощённая версия)
function getTimerStateFromDB() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('notes-db', 1); // Используем ту же БД
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('timerState')) {
        // Если хранилища нет, значит, данные не сохранялись
        resolve(null);
        return;
      }
      const transaction = db.transaction('timerState', 'readonly');
      const store = transaction.objectStore('timerState');
      const getRequest = store.get('currentTimer'); // Используем фиксированный ключ
      getRequest.onsuccess = () => resolve(getRequest.result || null);
      getRequest.onerror = () => reject(getRequest.error);
    };
    request.onerror = () => reject(request.error);
  });
}

// Обработка клика по уведомлению
self.addEventListener('notificationclick', event => {
  event.notification.close(); // Закрываем уведомление

  const urlToOpen = event.notification.data?.url || self.registration.scope;

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      // Если есть открытое окно нашего приложения, фокусируемся на нём
      for (const client of windowClients) {
        if (client.url === urlToOpen && 'focus' in client) {
          return client.focus();
        }
      }
      // Иначе открываем новое окно
      if (clients.openWindow) {
        return clients.openWindow(urlToOpen);
      }
    })
  );
});