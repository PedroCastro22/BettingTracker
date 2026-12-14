import type { LocalStorageBackup } from './storageBackup';

export function downloadLocalStorageBackup(backup: LocalStorageBackup): void {
  const timestamp = backup.exportedAt.replace(/[:.]/g, '-');
  const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);

  try {
    link.href = url;
    link.download = `bettingtracker-localstorage-backup-${timestamp}.json`;
    document.body.append(link);
    link.click();
  } finally {
    link.remove();
    // Leave the URL available while the browser starts the download.
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}
