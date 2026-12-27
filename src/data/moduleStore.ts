import { create, type StateCreator } from 'zustand';
import { persist } from 'zustand/middleware';
import { storageName } from './mode';

const stores: { key: string; rehydrate: () => void; reset: () => void }[] = [];

/**
 * A store of one module, kept in its own localStorage key. It is cleared by "Reset demo data",
 * included in the backup, and reread when another tab changes it.
 */
export function createModuleStore<T extends object>(name: string, init: StateCreator<T, [['zustand/persist', unknown]], []>) {
  const key = storageName(`fos-${name}-v1`);
  const store = create<T>()(persist(init, { name: key, version: 1 }));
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
