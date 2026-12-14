import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Database } from 'better-sqlite3';
import { openDatabase } from './connection.ts';
import { registerImportedCollections } from './tracker-import-catalogue.ts';

const migrationsPath = fileURLToPath(new URL('./migrations/', import.meta.url));

type MigrationRecord = { version: number; filename: string; checksum: string };

export function migrate(db: Database, directory = migrationsPath): number {
  const migrations = readdirSync(directory)
    .filter((filename) => filename.endsWith('.sql'))
    .map((filename) => {
      const match = /^(\d{3,})_[a-z0-9_]+\.sql$/.exec(filename);
      if (!match) throw new Error(`Invalid migration filename: ${filename}`);
      const sql = readFileSync(join(directory, filename), 'utf8').replace(/\r\n/g, '\n');
      const checksum = createHash('sha256').update(sql).digest('hex');
      return { version: Number(match[1]), filename, checksum, sql };
    })
    .sort((a, b) => a.version - b.version);

  if (migrations.length === 0 || migrations.some(({ version }, index) => version !== index + 1)) {
    throw new Error('Migration versions must be consecutive and start at 001');
  }

  return db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version INTEGER PRIMARY KEY CHECK (version > 0),
        filename TEXT NOT NULL UNIQUE,
        checksum TEXT NOT NULL CHECK (length(checksum) = 64),
        applied_at TEXT NOT NULL CHECK (applied_at IS strftime('%Y-%m-%dT%H:%M:%fZ', applied_at, '+0 seconds'))
      ) STRICT;
    `);
    const applied = db.prepare<[], MigrationRecord>(`
      SELECT version, filename, checksum FROM schema_migrations ORDER BY version
    `).all();

    for (const [index, record] of applied.entries()) {
      const migration = migrations[index];
      if (migration?.version !== record.version || migration.filename !== record.filename || migration.checksum !== record.checksum) {
        throw new Error(`Migration history does not match ${record.filename}`);
      }
    }

    const pending = migrations.slice(applied.length);
    const recordMigration = db.prepare(`
      INSERT INTO schema_migrations (version, filename, checksum, applied_at) VALUES (?, ?, ?, ?)
    `);
    for (const { version, filename, checksum, sql } of pending) {
      try {
        db.exec(sql);
        if (filename === '004_tracker_api.sql') {
          for (const { id } of db.prepare<[], { id: number }>('SELECT id FROM legacy_imports ORDER BY id').all()) {
            registerImportedCollections(db, id);
          }
        }
        recordMigration.run(version, filename, checksum, new Date().toISOString());
      } catch (error) {
        throw new Error(`Migration ${filename} failed`, { cause: error });
      }
    }
    return pending.length;
  }).immediate();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = openDatabase();
  try {
    const applied = migrate(db);
    console.log(`Applied ${applied} migration(s).`);
  } finally {
    db.close();
  }
}
