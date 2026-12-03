// IndexedDB storage adapter for memory.js. Browser only; tests use createMemoryAdapter().
// Data stays in this browser profile on this device.

import { EVENTS, RECORDS } from './memory.js';

const DB_NAME = 'mr-prompt';
const DB_VERSION = 1;

let dbPromise = null;

function openDb() {
  dbPromise ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const store of [RECORDS, EVENTS]) {
        if (!db.objectStoreNames.contains(store)) db.createObjectStore(store, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });
  return dbPromise;
}

async function run(store, mode, action) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode);
    const request = action(tx.objectStore(store));
    tx.oncomplete = () => resolve(request?.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function createIdbAdapter() {
  return {
    getAll: (store) => run(store, 'readonly', (os) => os.getAll()),
    put: (store, value) => run(store, 'readwrite', (os) => os.put(value)),
    delete: (store, id) => run(store, 'readwrite', (os) => os.delete(id)),
    clear: (store) => run(store, 'readwrite', (os) => os.clear())
  };
}
