import { createModuleStore } from './moduleStore';

interface BackupState {
  lastBackupAt: string | null;
  setLastBackup: (at: string) => void;
}

export const useBackup = createModuleStore<BackupState>('backup', (set) => ({
  lastBackupAt: null,
  setLastBackup: (at) => set({ lastBackupAt: at }),
}));
