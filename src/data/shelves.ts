import { createModuleStore } from './moduleStore';
import { useData } from './store';

/* Where a design stands in a store: "B3", "Rack 4, top". */

interface ShelfState {
  /** By design and place. */
  at: Record<string, string>;
  setShelf: (designId: string, locationId: string, shelf: string, staffId: string) => void;
}
export const shelfKey = (designId: string, locationId: string): string => `${designId}|${locationId}`;

export const useShelves = createModuleStore<ShelfState>('shelves', (set) => ({
  at: {},
  setShelf: (designId, locationId, shelf, staffId) => {
    const role = useData.getState().staff.find((s) => s.id === staffId && !s.inactive)?.role;
    if (role !== 'owner' && role !== 'manager') throw new Error('Only the owner or a manager can write down shelves');
    const name = shelf.trim();
    if (name.length > 20) throw new Error('A shelf has at most 20 letters');
    set((s) => {
      const at = { ...s.at };
      if (name) at[shelfKey(designId, locationId)] = name;
      else delete at[shelfKey(designId, locationId)];
      return { at };
    });
  },
}));
