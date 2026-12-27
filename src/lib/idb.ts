/** One value per key in a small IndexedDB database, for things too large for localStorage. */
export function idb<T>(name: string, mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => open.result.createObjectStore('copy');
    open.onerror = () => reject(open.error ?? new Error('No storage'));
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('copy', mode);
      const req = action(tx.objectStore('copy'));
      tx.oncomplete = () => {
        db.close();
        resolve(req.result);
      };
      tx.onabort = tx.onerror = () => {
        db.close();
        reject(tx.error ?? new Error('Not saved'));
      };
    };
  });
}
