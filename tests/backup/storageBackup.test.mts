import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildLocalStorageBackup } from '../../src/storageBackup.ts';

const origin = 'http://127.0.0.1:5173';
const exportedAt = new Date('2026-12-14T10:20:30.456Z');

function mockStorage(items: [string, string][] = []) {
  const entries = new Map(items);
  const keys = [...entries.keys()];
  const reads: string[] = [];
  return {
    entries,
    reads,
    length: keys.length,
    key: (index: number) => keys[index] ?? null,
    getItem(key: string) {
      reads.push(key);
      return entries.get(key) ?? null;
    },
    setItem: () => assert.fail('Export tried to write to storage'),
    removeItem: () => assert.fail('Export tried to remove a storage entry'),
    clear: () => assert.fail('Export tried to clear storage'),
  };
}

test('exports physical keys across seasons, models, competitions and legacy layouts without changing raw data', () => {
  const owned: [string, string][] = [
    ['football-prediction-tracker.season-25-26-last5.json', ' [ {"id":"repeat", "extra":true},\r\n{"id":"repeat"} ] '],
    ['football-prediction-tracker.season-25-26-legacy.json', '[]'],
    ['football-prediction-tracker.season-26-27-last5.json', '[{"id":"repeat"}]'],
    ['football-prediction-tracker.season-19-20-retired.json', '{malformed'],
    ['football-prediction-tracker.opta-stats-Serie A', '{"competition":"Serie A","teams":[]}'],
    ['football-prediction-tracker.opta-stats-La Liga', '{"teams":[{"team":"Atlético","providerExtra":null}]}'],
    ['football-prediction-tracker.opta-stats-Retired League', ' { "teams": [] } '],
    ['football-prediction-tracker.opta-stats', '[{"id":"legacy-team","unknown":[1]}]'],
    ['football-prediction-tracker.matches', '[{"id":"old","notes":"original"}]'],
    ['football-prediction-tracker.legacy-database-migration-v1', 'done'],
    ['football-prediction-tracker.database-metadata.json', '{"seasons":["25/26","26/27"],"models":["Last 5 Matches","Legacy Model"],"extra":1}'],
    ['football-prediction-tracker.future-setting', ''],
    ['football-prediction-tracker.Uppercase', ' tabs\t quotes" backslash\\ NUL\0 lone surrogate\uD800 '],
  ];
  const unrelated: [string, string][] = [
    ['theme', 'dark'],
    ['another-app.football-prediction-tracker.matches', 'outside the namespace'],
    ['football-prediction-tracker-other.matches', 'similar prefix'],
    ['football-prediction-tracker', 'missing namespace delimiter'],
    ['Football-prediction-tracker.matches', 'different case'],
  ];
  const items = [...unrelated, ...owned];
  const storage = mockStorage(items);
  const backup = buildLocalStorageBackup(storage, origin, exportedAt);

  assert.deepEqual(backup, {
    format: 'bettingtracker-localstorage-backup',
    version: 1,
    exportedAt: '2026-12-14T10:20:30.456Z',
    sourceOrigin: origin,
    entries: owned.toSorted(([a], [b]) => a < b ? -1 : a === b ? 0 : 1).map(([key, rawValue]) => ({ key, rawValue })),
  });
  assert.deepEqual(storage.reads, backup.entries.map(({ key }) => key));
  assert.deepEqual([...storage.entries], items);
  assert.deepEqual(buildLocalStorageBackup(mockStorage(items.toReversed()), origin, exportedAt), backup);
  const parsed = JSON.parse(JSON.stringify(backup, null, 2));
  assert.deepEqual(parsed, backup);
  assert.deepEqual(new Map(parsed.entries.map(({ key, rawValue }: (typeof backup.entries)[number]) => [key, rawValue])), new Map(owned));
});

test('returns an empty envelope for empty or unrelated-only storage without creating defaults', () => {
  for (const storage of [mockStorage(), mockStorage([['theme', 'dark']])]) {
    assert.deepEqual(buildLocalStorageBackup(storage, origin, exportedAt).entries, []);
    assert.deepEqual(storage.reads, []);
  }
});

test('reports unavailable storage and surfaces failures during enumeration or value access', () => {
  const blocked = new Error('Storage access blocked');
  const storage = mockStorage([['football-prediction-tracker.matches', '[]']]);
  assert.throws(() => buildLocalStorageBackup(undefined, origin, exportedAt), /storage is unavailable/);
  assert.throws(() => buildLocalStorageBackup({ ...storage, get length(): number { throw blocked; } }, origin, exportedAt), blocked);
  assert.throws(() => buildLocalStorageBackup({ ...storage, key() { throw blocked; } }, origin, exportedAt), blocked);
  assert.throws(() => buildLocalStorageBackup({ ...storage, getItem() { throw blocked; } }, origin, exportedAt), blocked);
});

test('rejects a partial snapshot when keys disappear or enumeration repeats a key', () => {
  const storage = mockStorage([['football-prediction-tracker.matches', '[]']]);
  for (const changed of [
    { ...storage, key: () => null },
    { ...storage, getItem: () => null },
    { ...storage, length: 2, key: () => 'football-prediction-tracker.matches' },
  ]) {
    assert.throws(() => buildLocalStorageBackup(changed, origin, exportedAt), /storage changed/);
  }
});
