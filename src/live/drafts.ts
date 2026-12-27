import type { StoreApi } from 'zustand';
import { LIVE } from '../data/mode';

/**
 * Work that is not saved yet (scanned pairs, typed quantities) stays in this browser through a reload.
 * A module store itself keeps nothing on a live device, because its papers come from the server.
 */
export function keepDraft<S extends object, K extends keyof S & string>(name: string, store: StoreApi<S>, field: K): void {
  if (!LIVE) return;
  const key = `foslive-draft-${name}`;
  try {
    const kept = JSON.parse(localStorage.getItem(key) ?? 'null') as S[K] | null;
    if (kept) store.setState({ [field]: kept } as unknown as Partial<S>);
  } catch {
    localStorage.removeItem(key);
  }
  let last = store.getState()[field];
  store.subscribe((s) => {
    if (s[field] === last) return;
    last = s[field];
    try {
      localStorage.setItem(key, JSON.stringify(last));
    } catch {
      // No space left: the draft still works until the page is closed.
    }
  });
}
