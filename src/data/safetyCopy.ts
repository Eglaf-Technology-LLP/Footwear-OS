import type { BackupFile } from './backup';

/*
 * The copy made before a restore. It lives in IndexedDB, not localStorage: a second copy of the
 * shop would not fit in the 5 MB there.
 */

const DB = 'footwear-os-safety';

function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(DB, 1);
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

export const saveSafetyCopy = (file: BackupFile): Promise<unknown> => run('readwrite', (s) => s.put(file, 'last'));
export const readSafetyCopy = (): Promise<BackupFile | undefined> => run('readonly', (s) => s.get('last') as IDBRequest<BackupFile | undefined>);
export const dropSafetyCopy = (): Promise<unknown> => run('readwrite', (s) => s.delete('last'));
