import { useState } from 'react';
import { Download } from 'lucide-react';
import { downloadLocalStorageBackup } from '../backupDownload';
import { buildLocalStorageBackup, type LocalStorageBackup } from '../storageBackup';

export function BackupExport() {
  const [status, setStatus] = useState('');

  function handleExport() {
    let backup: LocalStorageBackup;
    try {
      backup = buildLocalStorageBackup(window.localStorage, window.location.origin);
    } catch {
      setStatus('Could not read browser storage. Check storage permissions and close other BettingTracker tabs before retrying.');
      return;
    }

    const count = backup.entries.length;
    if (count === 0) {
      setStatus('0 BettingTracker storage entries found.');
      return;
    }

    try {
      downloadLocalStorageBackup(backup);
      setStatus(`Download requested. ${count} storage ${count === 1 ? 'entry' : 'entries'} included.`);
    } catch {
      setStatus('Could not start the backup download. Check browser download permissions and try again.');
    }
  }

  return (
    <div>
      <button type="button" className="secondary-button" onClick={handleExport}>
        <Download size={18} aria-hidden="true" />
        Export backup
      </button>
      <p className="backup-status" role="status">{status}</p>
    </div>
  );
}
