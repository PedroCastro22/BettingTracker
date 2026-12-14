import type { Database } from 'better-sqlite3';
import type { LocalStorageBackupEntry } from '../../src/storageBackup.ts';
import { planBackup } from './legacy-backup.ts';

type ArchiveEntry = {
  id: number; storage_key: string; raw_value: string;
  storage_key_encoding: string; raw_value_encoding: string;
};

// Use exactly the importer's collection precedence, including metadata-only selections.
export function registerImportedCollections(db: Database, importId: number) {
  const stored = db.prepare<[number], ArchiveEntry>(`
    SELECT id, storage_key, raw_value, storage_key_encoding, raw_value_encoding
    FROM legacy_storage_entries WHERE import_id = ? ORDER BY id
  `).all(importId);
  const ids = new Map<string, number>();
  const entries: LocalStorageBackupEntry[] = stored.map((entry) => {
    const key = entry.storage_key_encoding === 'plain' ? entry.storage_key : JSON.parse(entry.storage_key) as string;
    const rawValue = entry.raw_value_encoding === 'plain' ? entry.raw_value : JSON.parse(entry.raw_value) as string;
    ids.set(key, entry.id);
    return { key, rawValue };
  });
  const { collections } = planBackup(entries);
  const insertCollection = db.prepare(`
    INSERT INTO tracker_collections (season_label, model_label, legacy_import_id, legacy_storage_entry_id)
    VALUES (?, ?, ?, ?)
  `);
  const attach = db.prepare(`
    INSERT INTO tracker_prediction_entries (prediction_id, collection_id)
    SELECT p.id, ? FROM predictions p JOIN legacy_match_records lm ON lm.id = p.legacy_match_record_id
    WHERE lm.storage_entry_id = ?
  `);
  for (const { season, model, entry } of collections) {
    const entryId = entry ? ids.get(entry.key)! : null;
    const { lastInsertRowid } = insertCollection.run(season, model, importId, entryId);
    if (entryId !== null) attach.run(lastInsertRowid, entryId);
  }
}
