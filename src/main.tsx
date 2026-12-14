import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { BackupExport } from './components/BackupExport';
import './styles.css';

const backupOnly = new URLSearchParams(window.location.search).has('backup');

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {backupOnly ? (
      <main className="app-shell">
        <header className="app-header">
          <div>
            <h1>BettingTracker backup</h1>
            <p>Download the BettingTracker data stored in this browser.</p>
          </div>
          <BackupExport />
        </header>
      </main>
    ) : <App />}
  </React.StrictMode>,
);
