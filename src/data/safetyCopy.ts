import { idb } from '../lib/idb';
import type { BackupFile } from './backup';

/*
 * The copy made before a restore. It lives in IndexedDB, not localStorage: a second copy of the
 * shop would not fit in the 5 MB there.
 */

const DB = 'footwear-os-safety';

export const saveSafetyCopy = (file: BackupFile): Promise<unknown> => idb(DB, 'readwrite', (s) => s.put(file, 'last'));
export const readSafetyCopy = (): Promise<BackupFile | undefined> => idb(DB, 'readonly', (s) => s.get('last') as IDBRequest<BackupFile | undefined>);
export const dropSafetyCopy = (): Promise<unknown> => idb(DB, 'readwrite', (s) => s.delete('last'));
