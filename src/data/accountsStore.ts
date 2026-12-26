import type { StatementLine } from './bankMatch';
import { createModuleStore } from './moduleStore';

interface AccountsState {
  /** Bank lines read so far. Overlapping files add only what is new. */
  statement: StatementLine[];
  addStatement: (lines: readonly StatementLine[]) => void;
  clearStatement: () => void;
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
