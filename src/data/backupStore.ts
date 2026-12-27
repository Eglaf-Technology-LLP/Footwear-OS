import { createModuleStore } from './moduleStore';

interface BackupState {
  lastBackupAt: string | null;
  setLastBackup: (at: string) => void;
  /** Live only: how much the server has. */
  counts?: Record<string, number>;
}

export const useBackup = createModuleStore<BackupState>('backup', (set) => ({
  lastBackupAt: null,
  setLastBackup: (at) => set({ lastBackupAt: at }),
}), true);
