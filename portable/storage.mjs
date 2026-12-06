// IndexedDB serializes the synchronous localStorage read/modify/write across tabs.
export const storageKey = 'paulinho-portable-v1';
let opened;
export function exclusive(operation) {
  if (!opened) opened = new Promise((resolve, reject) => {
    const request = indexedDB.open('paulinho-portable-lock', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('terminal');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  return opened.then(lock => new Promise((resolve, reject) => {
    const tx = lock.transaction('terminal', 'readwrite');
    let result;
    tx.objectStore('terminal').get('lock').onsuccess = () => {
      try { result = operation(); } catch (error) { reject(error); }
    };
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || Error('Armazenamento indisponível.'));
  }));
}
