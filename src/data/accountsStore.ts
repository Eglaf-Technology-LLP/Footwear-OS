import type { StatementLine } from './bankMatch';
import { createModuleStore } from './moduleStore';
import type { CashMovement } from './types';

interface AccountsState {
  /** Bank lines read so far. Overlapping files add only what is new. */
  statement: StatementLine[];
  addStatement: (lines: readonly StatementLine[]) => void;
  clearStatement: () => void;
  /** Live only: open drawers with what they should have, and counter cash of any age with no heading yet. */
  desk?: { drawers: { deviceId: string; cash: number }[]; unsorted: CashMovement[] };
}

export const useAccounts = createModuleStore<AccountsState>('accounts', (set) => ({
  statement: [],
  addStatement: (lines) =>
    set((s) => {
      const known = new Set(s.statement.map((l) => l.id));
      return { statement: [...s.statement, ...lines.filter((l) => !known.has(l.id))].sort((a, b) => a.day.localeCompare(b.day)) };
    }),
  clearStatement: () => set({ statement: [] }),
}));
