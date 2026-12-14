import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const defaultDatabasePath = fileURLToPath(new URL('../../data/bettingtracker.sqlite', import.meta.url));

export function configuredDatabasePath(): string {
  return process.env.BETTINGTRACKER_DB_PATH || defaultDatabasePath;
}

export function openDatabase(path = configuredDatabasePath()): Database.Database {
  const inMemory = path === ':memory:';
  const filename = inMemory ? path : resolve(path);
  if (!inMemory) {
    mkdirSync(dirname(filename), { recursive: true });
  }

  const db = new Database(filename, { timeout: 5000 });
  try {
    db.pragma('foreign_keys = ON');
    db.pragma('recursive_triggers = ON');
    if (!inMemory && db.pragma('journal_mode = WAL', { simple: true }) !== 'wal') {
      throw new Error('Could not enable WAL for the database');
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
