import { LOCAL_STORAGE_PREFIX } from './storageKeys.ts';

type ReadableStorage = {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
};

export type LocalStorageBackupEntry = {
  key: string;
  rawValue: string;
};

export type LocalStorageBackup = {
  format: 'bettingtracker-localstorage-backup';
  version: 1;
  exportedAt: string;
  sourceOrigin: string;
  entries: LocalStorageBackupEntry[];
};

export function buildLocalStorageBackup(
  storage: ReadableStorage | null | undefined,
  sourceOrigin: string,
  exportedAt = new Date(),
): LocalStorageBackup {
  if (!storage) {
    throw new Error('Browser storage is unavailable');
  }

  const length = storage.length;
  const keys = new Set<string>();
  for (let index = 0; index < length; index++) {
    const key = storage.key(index);
    if (key === null || keys.has(key)) {
      throw new Error('Browser storage changed while creating the backup');
    }
    keys.add(key);
  }

  const entries = [...keys]
    .filter((key) => key.startsWith(LOCAL_STORAGE_PREFIX))
    .sort()
    .map((key) => {
      const rawValue = storage.getItem(key);
      if (rawValue === null) {
        throw new Error('Browser storage changed while creating the backup');
      }
      return { key, rawValue };
    });

  if (storage.length !== length) {
    throw new Error('Browser storage changed while creating the backup');
  }

  return {
    format: 'bettingtracker-localstorage-backup',
    version: 1,
    exportedAt: exportedAt.toISOString(),
    sourceOrigin,
    entries,
  };
}
