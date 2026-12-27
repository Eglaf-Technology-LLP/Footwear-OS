import { create, type StateCreator } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { LIVE, storageName } from './mode';

const stores: { key: string; rehydrate: () => void; reset: () => void }[] = [];

/**
 * A store of one module, kept in its own localStorage key. It is cleared by "Reset demo data",
 * included in the backup, and reread when another tab changes it.
 *
 * Live, the server has the data and src/live/modules fills the store, so nothing is written here, unless
 * keepLive says that it belongs to this browser only.
 */
export function createModuleStore<T extends object>(name: string, init: StateCreator<T, [['zustand/persist', unknown]], []>, keepLive = false) {
  const key = storageName(`fos-${name}-v1`);
  const store = create<T>()(persist(init, {
    name: key, version: 1,
    ...(LIVE && !keepLive ? { storage: createJSONStorage<T>(() => ({ getItem: () => null, setItem: () => undefined, removeItem: () => undefined })) } : {}),
  }));
  stores.push({
    key,
    rehydrate: () => void store.persist.rehydrate(),
    reset: () => store.setState(store.getInitialState(), true),
  });
  return store;
}

export function resetModuleStores(): void {
  for (const s of stores) s.reset();
}

export function rehydrateModuleStore(key: string | null): void {
  stores.find((s) => s.key === key)?.rehydrate();
}
