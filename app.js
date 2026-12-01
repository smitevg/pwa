// --- ИНТЕГРАЦИЯ С УВЕДОМЛЕНИЯМИ И ФОНОВОЙ СИНХРОНИЗАЦИЕЙ ---

// 1. Запрос разрешения на уведомления
async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    console.warn('Браузер не поддерживает уведомления');
    return false;
  }
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') {
    console.warn('Пользователь запретил уведомления');
    return false;
  }
  const permission = await Notification.requestPermission();
  return permission === 'granted';
}

// 2. Сохранение состояния таймера в IndexedDB для Service Worker'а
async function saveTimerStateToDB() {
  if (!running) return; // Сохраняем только если таймер запущен

  try {
    const db = await openDb(); // Используем вашу существующую функцию openDb
    const transaction = db.transaction(STORE_NAME, 'readwrite'); // Используем хранилище заметок
    const store = transaction.objectStore(STORE_NAME);

    // Создаём или обновляем специальную запись для состояния таймера
    // Используем фиксированный ключ 'currentTimer', чтобы всегда перезаписывать её
    // Но в вашей БД keyPath = 'id' с autoIncrement, поэтому нужно использовать put с id
    // Проще создать отдельное хранилище, но для минимальных изменений используем существующее
    // Добавим поле type: 'timerState'
    const state = {
      id: 'currentTimer', // Фиксированный ID для перезаписи
      type: 'timerState',
      targetTime: targetTime,
      isWork: isWork,
      updatedAt: Date.now()
    };

    store.put(state); // put перезапишет запись с тем же id

    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
  } catch (error) {
    console.error('Ошибка сохранения состояния таймера в БД:', error);
  }
}

// 3. Регистрация периодической фоновой задачи
async function registerPeriodicSync() {
  if (!('serviceWorker' in navigator) || !('PeriodicSyncManager' in window)) {
    console.log('Periodic Background Sync не поддерживается');
    return;
  }

  try {
    const registration = await navigator.serviceWorker.ready;
    
    // Проверяем разрешение (опционально)
    const permission = await navigator.permissions.query({ name: 'periodic-background-sync' });
    if (permission.state === 'denied') {
      console.log('Разрешение на фоновую синхронизацию не получено');
      return;
    }

    // Регистрируем задачу. Браузер будет решать, когда её выполнять.
    // Устанавливаем минимальный интервал в 15 минут, так как меньший
    // большинство браузеров всё равно игнорируют.
    await registration.periodicSync.register('pomodoro-check', {
      minInterval: 15 * 60 * 1000 // 15 минут в миллисекундах
    });
    console.log('Periodic Background Sync зарегистрирован (интервал ~15 мин)');
  } catch (error) {
    console.error('Ошибка регистрации Periodic Background Sync:', error);
  }
}

// 4. Инициализация: запрос разрешений и регистрация
async function initBackgroundFeatures() {
  const hasPermission = await requestNotificationPermission();
  if (hasPermission) {
    await registerPeriodicSync();
  }
}

// 5. Сохранение состояния при скрытии страницы (важно!)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    // Когда пользователь уходит с сайта/выключает экран, сохраняем состояние таймера
    saveTimerStateToDB();
  } else {
    // При возвращении можно проверить, не пора ли показать уведомление,
    // если SW по какой-то причине не сработал.
    // Но наша основная функция syncTimer уже обновит UI.
  }
});

// 6. Запускаем инициализацию
initBackgroundFeatures();

// Опционально: можно также показывать уведомление из основного потока,
// если страница активна, но для этого лучше использовать SW.
// Пример (не обязательно):
/*
function showNotificationFromPage(title, body) {
  if (navigator.serviceWorker.controller) {
    navigator.serviceWorker.controller.postMessage({
      type: 'SHOW_NOTIFICATION',
      payload: { title, body, icon: './icon-192.png' }
    });
  } else if (Notification.permission === 'granted') {
    new Notification(title, { body: body, icon: './icon-192.png' });
  }
}
*/