import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../server/database/connection.ts';
import { importLegacyBackup } from '../server/database/import-legacy.ts';
import { validateBackup } from '../server/database/legacy-backup.ts';
import { migrate } from '../server/database/migrate.ts';
import { buildLocalStorageBackup } from '../src/storageBackup.ts';
import type { Match } from '../src/types.ts';

const prefix = 'football-prediction-tracker.';
const legacyKey = 'season-25-26-legacy.json';
const lastFiveKey = 'season-25-26-last5.json';
const origin = 'http://127.0.0.1:5173';
const at = new Date('2026-12-14T10:20:30.456Z');
const marker = ['legacy-database-migration-v1', 'done'] as const;
const profile = {
  id: 'sample-profile', team: 'Barcelona',
  attacking: { avgXg: 0, goalsVsXg: -0.2, avgShots: 7, avgShotsOnTarget: 4 },
  defending: { avgXg: 1.23, goalsVsXg: 0, avgShots: 9, avgShotsOnTarget: 5, matchesPlayed: 0 },
};

const match: Match = {
  id: 'saved-id', date: '2026-04-17', competition: 'La Liga', homeTeam: 'Barcelona', awayTeam: 'Elche',
  predictedHomeGoals: 0, predictedAwayGoals: 0, predictedTotalGoalsLine: { direction: 'under', value: 1 },
  predictedTotalShotsLine: { direction: 'under', value: 7 }, predictedShotsOnTargetLine: { direction: 'over', value: 0 },
  actualHomeGoals: 0, actualAwayGoals: 0, actualHomeShots: 0, actualAwayShots: 7, actualTotalShots: 30,
  notes: 'Original notes with accents é', seasonStatsApplied: true,
};

function backup(entries: ReadonlyArray<readonly [string, string]>, source = origin, date = at) {
  const storage = new Map(entries.map(([key, raw]) => [prefix + key, raw]));
  const keys = [...storage.keys()];
  return buildLocalStorageBackup({
    length: keys.length, key: (index) => keys[index] ?? null, getItem: (key) => storage.get(key) ?? null,
  }, source, date);
}

function bytes(envelope: unknown) {
  return Buffer.from(JSON.stringify(envelope));
}

function run(db: ReturnType<typeof openDatabase>, envelope: ReturnType<typeof backup>) {
  return importLegacyBackup(db, validateBackup(bytes(envelope)));
}

function database(t: TestContext) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  return db;
}

test('valid import preserves originals, empty collections, zeros, shared fixtures and accuracy', (t) => {
  const db = database(t);
  const later = { ...match, id: 'later', date: '2026-04-20', actualHomeGoals: 1, actualAwayGoals: 1,
    actualHomeShots: undefined, actualAwayShots: undefined, actualTotalShots: 0, actualShotsOnTarget: 0 };
  const legacy = JSON.stringify([match, later, {
    ...later, id: 'none', predictedTotalGoalsLine: undefined, predictedTotalShotsLine: undefined,
    predictedShotsOnTargetLine: undefined,
  }]);
  const envelope = backup([
    marker, ['database-metadata.json', '{"seasons":["25/26","26/27"],"models":["Legacy Model","Last 5 Matches"]}'],
    ['matches', ` \n${legacy}\n `], [legacyKey, legacy],
    [lastFiveKey, JSON.stringify([{ ...match, actualHomeShotsOnTarget: 0, actualAwayShotsOnTarget: 0 }])],
    ['season-26-27-last5.json', '[]'], ['season-26-27-legacy.json', '[]'],
    ['opta-stats-La Liga', JSON.stringify({ competition: 'La Liga', teams: [profile] })],
    ['opta-stats-Brasileirao', '{"competition":"Brasileirao","teams":[]}'],
    ['opta-stats', JSON.stringify([{ ...profile, id: 'flat-older' }])],
  ]);
  const report = run(db, envelope);
  assert.equal(report.status, 'imported');
  assert.deepEqual(report.totals, {
    storageEntries: 10, fixtures: 2, archivedMatchRows: 7, predictions: 4, results: 4,
    archivedProfileRows: 2, mappedProfiles: 1,
  });
  const legacyReport = report.collections.find(({ key }) => key === prefix + legacyKey)!;
  assert.deepEqual(legacyReport.database, legacyReport.source);
  assert.deepEqual(legacyReport.relational.accuracy, {
    goals: { wins: 1, losses: 1, settled: 2, percentage: 50, pending: 0, notSelected: 1 },
    totalShots: { wins: 1, losses: 1, settled: 2, percentage: 50, pending: 0, notSelected: 1 },
    shotsOnTarget: { wins: 0, losses: 1, settled: 1, percentage: 0, pending: 1, notSelected: 1 },
    exactScoreline: { wins: 1, losses: 2, settled: 3, percentage: 33, pending: 0, notSelected: 0 },
    combined: { wins: 0, losses: 1, settled: 1, percentage: 0, pending: 1, notSelected: 1 },
  });
  assert.equal(report.collections.filter((collection) => collection.source.count === 0).length, 2);
  assert.match(report.storageEntries.find(({ key }) => key === prefix + 'matches')!.reason!, /Redundant old/);
  assert.equal(report.storageEntries.find(({ competition }) => competition === 'Brasileirao')?.archivedProfiles, 0);
  assert.deepEqual(db.prepare('SELECT storage_key AS key, raw_value AS rawValue FROM legacy_storage_entries ORDER BY key').all(),
    envelope.entries);
  const predictions = db.prepare(`
    SELECT p.fixture_id, p.legacy_id, p.prediction_type, p.model_id, p.generated_at, p.notes, f.kickoff_at,
      f.provider_fixture_id, r.actual_home_goals, r.actual_home_shots, r.actual_total_shots, r.actual_total_sot
    FROM predictions p JOIN fixtures f ON f.id = p.fixture_id JOIN prediction_results r ON r.prediction_id = p.id
    WHERE p.legacy_id = 'saved-id' ORDER BY p.id
  `).all();
  assert.deepEqual(predictions, [0, null].map((sot) => ({
    fixture_id: 1, legacy_id: 'saved-id', prediction_type: 'legacy', model_id: null, generated_at: null,
    notes: match.notes, kickoff_at: null, provider_fixture_id: null, actual_home_goals: 0,
    actual_home_shots: 0, actual_total_shots: 7, actual_total_sot: sot,
  })));
  assert.deepEqual(db.prepare('SELECT competition_label, raw_json FROM legacy_team_profiles WHERE team_id IS NOT NULL').get(),
    { competition_label: 'La Liga', raw_json: JSON.stringify(profile) });
  assert.equal(db.prepare('SELECT COUNT(*) FROM match_statistics').pluck().get(), 0);
  assert.equal(db.prepare('SELECT COUNT(*) FROM official_predictions').pluck().get(), 0);

  const snapshot = db.serialize();
  assert.equal(run(db, envelope).status, 'already-imported');
  const reexported = { ...envelope, exportedAt: '2026-12-15T10:20:30.456Z', entries: envelope.entries.toReversed() };
  const retry = run(db, reexported);
  assert.equal(retry.status, 'already-imported');
  assert.notEqual(retry.sha256, retry.importedSha256);
  assert.deepEqual(db.serialize(), snapshot);
});

test('archives malformed, unknown, ambiguous and unsupported records without inventing scope or values', (t) => {
  const db = database(t);
  const payload = JSON.stringify([
    match, { ...match, date: '2026-02-30' }, { ...match, actualHomeShots: null }, 12,
  ]);
  const raw = 'value\u0000 with isolated surrogate \ud800';
  const weirdKey = 'unknown-\udc00';
  const report = run(db, backup([
    marker, [legacyKey, payload], ['season-retired-unlabelled.json', JSON.stringify([match])],
    ['season-2026-27-legacy.json', JSON.stringify([match])],
    ['database-metadata.json', '{"seasons":["2026/27","2026-27"],"models":["Legacy Model"]}'],
    [lastFiveKey, '[null, {}]'], ['opta-stats', JSON.stringify([profile, { ...profile, team: 'Unlisted' }])],
    ['opta-stats-Invalid', '{oops'], [weirdKey, raw],
  ]));
  const restored = db.prepare(`
    SELECT storage_key, raw_value FROM legacy_storage_entries
    WHERE storage_key_encoding = 'json-string' AND raw_value_encoding = 'json-string'
  `).get() as { storage_key: string; raw_value: string };
  assert.equal(JSON.parse(restored.storage_key), prefix + weirdKey);
  assert.equal(JSON.parse(restored.raw_value), raw);
  assert.deepEqual(db.prepare('SELECT raw_value FROM legacy_storage_entries WHERE storage_key = ?').get(prefix + legacyKey),
    { raw_value: payload });
  const collection = report.collections.find(({ key }) => key === prefix + legacyKey)!;
  assert.equal(collection.source.count, 4);
  assert.equal(collection.relational.count, 1);
  assert.equal(collection.archiveOnly, 3);
  assert.deepEqual(collection.database, collection.source);
  for (const phrase of [/date-only/, /missing team count/, /prediction object/, /Unreadable browser/,
    /No season\/model/, /Multiple season\/model/, /Unrecognised BettingTracker/, /No unique competition/]) {
    assert.ok(report.issues.some(({ message }) => phrase.test(message)), String(phrase));
  }
  assert.equal(db.prepare('SELECT COUNT(*) FROM legacy_match_records WHERE mapping_issue IS NOT NULL').pluck().get(), 7);
  assert.equal(db.prepare('SELECT COUNT(*) FROM legacy_team_profiles WHERE team_id IS NOT NULL').pluck().get(), 1);
});

test('uses pre-migration browser precedence without seeding sample rows', (t) => {
  const db = database(t);
  const report = run(db, backup([[legacyKey, '[]'], [lastFiveKey, JSON.stringify([match])]]));
  assert.equal(report.collections.find(({ model }) => model === 'Legacy Model')?.key, prefix + lastFiveKey);
  assert.equal(report.collections.find(({ model }) => model === 'Last 5 Matches')?.source.count, 0);
  assert.deepEqual(db.prepare('SELECT season_label, model_label FROM legacy_storage_entries WHERE storage_key = ?')
    .get(prefix + lastFiveKey), { season_label: '25/26', model_label: 'Legacy Model' });
  assert.equal(run(database(t), backup([])).totals.predictions, 0);
});

test('does not overwrite per-model actuals when shared fixture scores disagree', (t) => {
  const db = database(t);
  const report = run(db, backup([
    marker, [legacyKey, JSON.stringify([match])],
    [lastFiveKey, JSON.stringify([{ ...match, actualHomeGoals: 2 }])],
  ]));
  assert.equal(report.totals.fixtures, 1);
  assert.equal(report.totals.predictions, 2);
  assert.ok(report.issues.some(({ message }) => /conflicting scores/.test(message)));
  assert.deepEqual(db.prepare('SELECT home_goals, away_goals, status FROM fixtures').get(),
    { home_goals: null, away_goals: 0, status: 'unknown' });
  assert.deepEqual(db.prepare('SELECT actual_home_goals FROM prediction_results ORDER BY id').pluck().all(), [2, 0]);
});

test('rejects changed and overlapping snapshots, other origins, and pre-populated databases', (t) => {
  const db = database(t);
  run(db, backup([marker, [legacyKey, JSON.stringify([match])]]));
  const snapshot = db.serialize();
  assert.throws(() => run(db, backup([marker, [legacyKey, JSON.stringify([match, { ...match, id: 'new' }])]])),
    /Import conflict:.*changed storage key/);
  assert.throws(() => run(db, backup([marker])), /Import conflict:.*missing storage key/);
  assert.throws(() => run(db, backup([marker, [legacyKey, JSON.stringify([match])]], 'http://localhost:5173')),
    /different legacy source/);
  assert.deepEqual(db.serialize(), snapshot);
  const existing = database(t);
  migrate(existing);
  existing.exec("INSERT INTO teams (name) VALUES ('Existing team')");
  assert.throws(() => run(existing, backup([marker])), /already contains football or model records/);
});

test('rejects invalid envelopes and rolls back a failed SQL reconciliation', (t) => {
  const envelope = backup([marker, [legacyKey, JSON.stringify([match])]]);
  for (const [invalid, pattern] of [
    [{ ...envelope, format: 'other' }, /format/],
    [{ ...envelope, version: 2 }, /version/],
    [{ ...envelope, exportedAt: '2026-02-30T00:00:00.000Z' }, /timestamp/],
    [{ ...envelope, sourceOrigin: 'http://localhost/path' }, /origin/],
    [{ ...envelope, entries: [...envelope.entries, envelope.entries[0]] }, /Duplicate/],
    [{ ...envelope, entries: [{ key: prefix + 'test', rawValue: 10 }] }, /raw string/],
    [{ ...envelope, entries: [{ key: 'outside', rawValue: '[]' }] }, /namespaced key/],
  ] as const) {
    assert.throws(() => validateBackup(bytes(invalid)), pattern);
  }
  assert.throws(() => validateBackup(Buffer.from([255])), /UTF-8 JSON/);
  const db = database(t);
  migrate(db);
  db.exec(`
    CREATE TRIGGER ignore_imported_result BEFORE INSERT ON prediction_results
    BEGIN SELECT RAISE(IGNORE); END;
  `);
  const snapshot = db.serialize();
  assert.throws(() => run(db, envelope), /Reconciliation failed.*stored prediction or settlement differs/);
  assert.deepEqual(db.serialize(), snapshot);
  db.exec('DROP TRIGGER ignore_imported_result');
  assert.equal(run(db, envelope).totals.results, 1);
  const fresh = database(t);
  const incompatible = { ...backup([marker]), exportedAt: 'invalid' };
  assert.throws(() => importLegacyBackup(fresh, { backup: incompatible, sha256: 'a'.repeat(64) }));
  assert.equal(fresh.prepare('SELECT COUNT(*) FROM sqlite_schema').pluck().get(), 0);
});

test('CLI saves reports beside the backup and previews existing databases without modifying them', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bettingtracker-import-test-'));
  const file = join(directory, 'browser backup.json');
  const target = join(directory, 'target.sqlite');
  const dryRunReport = join(directory, 'browser backup-import-dry-run-report.json');
  const secondDryRunReport = join(directory, 'browser backup-import-dry-run-report-2.json');
  const applyReport = join(directory, 'browser backup-import-apply-report.json');
  const secondApplyReport = join(directory, 'browser backup-import-apply-report-2.json');
  const failedReport = join(directory, 'browser backup-import-dry-run-report-3.json');
  t.after(() => {
    for (const name of [
      file, target, target + '-wal', target + '-shm', dryRunReport, secondDryRunReport, applyReport, secondApplyReport,
      failedReport,
    ]) {
      rmSync(name, { force: true });
    }
    rmdirSync(directory);
  });
  const input = bytes(backup([marker, [legacyKey, JSON.stringify([match])]]));
  writeFileSync(file, input);
  const script = fileURLToPath(new URL('../server/database/import.ts', import.meta.url));
  const invoke = (...args: string[]) => spawnSync(process.execPath,
    ['--disable-warning=ExperimentalWarning', '--experimental-strip-types', script, ...args],
    { encoding: 'utf8', env: { ...process.env, BETTINGTRACKER_DB_PATH: target } });
  const cli = (...args: string[]) => invoke('--file', file, ...args);
  const preview = cli('--dry-run');
  assert.equal(preview.status, 0, preview.stderr);
  assert.equal(preview.stderr, '');
  assert.equal(preview.stdout.trimEnd(), `Report saved to ${dryRunReport}`);
  const originalPreview = readFileSync(dryRunReport, 'utf8');
  const previewData = JSON.parse(originalPreview);
  assert.equal(previewData.status, 'would-import');
  assert.equal(previewData.mode, 'dry-run');
  assert.equal(previewData.target, target);
  assert.equal(existsSync(target), false);
  assert.equal(existsSync(applyReport), false);
  const stripped = invoke(file);
  const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  assert.equal(stripped.status, 1);
  assert.ok(stripped.stderr.includes(`Usage: ${npmCommand} run db:import -- --file`), stripped.stderr);
  assert.equal(cli().status, 1);
  assert.equal(cli('--dry-run', '--apply').status, 1);
  assert.equal(existsSync(target), false);
  const applied = cli('--apply');
  assert.equal(applied.status, 0, applied.stderr);
  assert.equal(applied.stdout.trimEnd(), `Report saved to ${applyReport}`);
  const originalApply = readFileSync(applyReport, 'utf8');
  const applyData = JSON.parse(originalApply);
  assert.equal(applyData.mode, 'apply');
  assert.equal(applyData.status, 'imported');
  assert.equal(applyData.totals.predictions, 1);
  const unchanged = readFileSync(target);
  const reapplied = cli('--apply');
  assert.equal(reapplied.status, 0, reapplied.stderr);
  assert.equal(reapplied.stdout.trimEnd(), `Report saved to ${secondApplyReport}`);
  assert.equal(JSON.parse(readFileSync(secondApplyReport, 'utf8')).status, 'already-imported');
  assert.equal(readFileSync(applyReport, 'utf8'), originalApply);
  const repeat = cli('--dry-run');
  assert.equal(repeat.status, 0, repeat.stderr);
  assert.equal(repeat.stdout.trimEnd(), `Report saved to ${secondDryRunReport}`);
  assert.equal(JSON.parse(readFileSync(secondDryRunReport, 'utf8')).status, 'already-imported');
  assert.equal(readFileSync(dryRunReport, 'utf8'), originalPreview);
  assert.deepEqual(readFileSync(target), unchanged);
  assert.deepEqual(readFileSync(file), input);
  assert.equal(existsSync(target + '-wal'), false);
  assert.equal(existsSync(target + '-shm'), false);

  const live = openDatabase(target);
  try {
    // Keep a committed write in the WAL while the preview runs.
    live.exec("UPDATE legacy_storage_entries SET raw_value = '[]' WHERE kind = 'matches'");
    const files = [target, target + '-wal', target + '-shm'];
    const before = files.map((path) => readFileSync(path));
    const conflicting = cli('--dry-run');
    assert.equal(conflicting.status, 1, conflicting.stderr);
    assert.match(conflicting.stderr, /Import conflict:.*changed storage key/);
    assert.equal(existsSync(failedReport), false);
    assert.deepEqual(files.map((path) => readFileSync(path)), before);
  } finally {
    live.close();
  }
});
