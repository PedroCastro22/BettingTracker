import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../server/database/connection.ts';
import { migrate } from '../server/database/migrate.ts';

const at = '2026-01-01T12:00:00.000Z';
const later = '2026-01-02T12:00:00.000Z';
const latest = '2026-01-03T12:00:00.000Z';
const historyTables = ['match_statistics', 'stat_corrections', 'predictions', 'official_predictions', 'prediction_results'];

function temporaryDirectory(t: TestContext): string {
  const directory = mkdtempSync(join(tmpdir(), 'bettingtracker-test-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function database(t: TestContext, withFixture = false) {
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  migrate(db);
  if (withFixture) {
    seedFixture(db);
  }
  return db;
}

function seedFixture(db: ReturnType<typeof openDatabase>) {
  db.exec(`
    INSERT INTO competitions (id, name) VALUES (1, 'Test League');
    INSERT INTO seasons (id, competition_id, name) VALUES (1, 1, '25/26');
    INSERT INTO teams (id, name) VALUES (1, 'Home'), (2, 'Away'), (3, 'Other');
    INSERT INTO season_teams VALUES (1, 1), (1, 2), (1, 3);
  `);
  db.prepare(`
    INSERT INTO fixtures (id, season_id, home_team_id, away_team_id, provider, provider_fixture_id, created_at, updated_at)
    VALUES (1, 1, 1, 2, 'pitchapi', 'fixture-1', ?, ?)
  `).run(at, at);
}

function seedHistory(db: ReturnType<typeof openDatabase>) {
  db.prepare(`
    INSERT INTO match_statistics (fixture_id, team_id, provider, total_shots, fetched_at, updated_at)
    VALUES (1, 1, 'pitchapi', 10, ?, ?)
  `).run(at, at);
  db.prepare(`
    INSERT INTO stat_corrections (match_statistics_id, metric, original_value, corrected_value, source, reason, created_at)
    VALUES (1, 'total_shots', 10, 12, 'opta', 'Manually verified', ?)
  `).run(at);
  db.prepare("INSERT INTO models (name, version, created_at) VALUES ('Example model', '1', ?)").run(at);
  db.prepare(`
    INSERT INTO predictions (fixture_id, model_id, predicted_home_goals, predicted_away_goals, prediction_type,
      input_snapshot_json, input_cutoff_at, generated_at)
    VALUES (1, 1, 2, 1, 'prospective', '{}', ?, ?)
  `).run(at, at);
  db.prepare(`
    INSERT INTO official_predictions (prediction_id, fixture_id, model_id, prediction_type, selected_at)
    VALUES (1, 1, 1, 'prospective', ?)
  `).run(at);
  db.prepare(`
    INSERT INTO prediction_results (prediction_id, goals_result, shots_result, sot_result,
      exact_score_result, combined_result, evaluated_at)
    VALUES (1, 'win', 'not-selected', 'not-selected', 'win', 'win', ?)
  `).run(at);
}

test('creates a file-backed database from empty state with WAL and all required tables', (t) => {
  const path = join(temporaryDirectory(t), 'new', 'tracker.sqlite');
  const db = openDatabase(path);
  try {
    assert.equal(db.pragma('journal_mode', { simple: true }), 'wal');
    assert.equal(db.pragma('foreign_keys', { simple: true }), 1);
    assert.equal(migrate(db), 4);
    const tables = db.prepare<[], { name: string }>(`
      SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name
    `).all();
    assert.deepEqual(tables.map(({ name }) => name), [
      'competitions', 'fixtures', 'legacy_imports', 'legacy_match_records', 'legacy_storage_entries', 'legacy_team_profiles',
      'match_statistics', 'models', 'official_predictions', 'prediction_results', 'predictions', 'schema_migrations',
      'season_teams', 'seasons', 'stat_corrections', 'sync_runs', 'teams',
      'tracker_collections', 'tracker_prediction_entries', 'tracker_profile_revisions',
    ]);
  } finally {
    db.close();
  }

  const reopened = openDatabase(path);
  try {
    assert.equal(migrate(reopened), 0);
  } finally {
    reopened.close();
  }
});

test('repeated migration preserves its tracking row and existing data', (t) => {
  const db = database(t, true);
  const history = db.prepare('SELECT * FROM schema_migrations');
  const original = history.all();
  assert.equal(migrate(db), 0);
  assert.deepEqual(history.all(), original);
  assert.deepEqual(db.prepare('SELECT id FROM fixtures').all(), [{ id: 1 }]);
});

test('all history rows accept valid initial supersession and cannot be reopened or re-dated', (t) => {
  const db = database(t, true);
  seedHistory(db);

  for (const table of historyTables) {
    const supersede = db.prepare(`UPDATE ${table} SET superseded_at = ? WHERE id = 1`);
    const row = db.prepare(`SELECT superseded_at FROM ${table} WHERE id = 1`);
    assert.throws(() => supersede.run('2026-01-02'), /CHECK/, table);
    assert.throws(() => supersede.run('2025-12-31T12:00:00.000Z'), /CHECK/, table);
    assert.deepEqual(row.get(), { superseded_at: null }, table);
    assert.equal(supersede.run(later).changes, 1, table);
    assert.doesNotThrow(() => supersede.run(later), table);
    assert.throws(() => supersede.run(null), /supersession cannot be changed/, table);
    assert.throws(() => supersede.run(latest), /supersession cannot be changed/, table);
    assert.deepEqual(row.get(), { superseded_at: later }, table);
  }
});

test('upgrades a file-backed 001 database and preserves existing history and the 001 checksum', (t) => {
  const directory = temporaryDirectory(t);
  const initialMigrations = join(directory, 'migrations');
  const path = join(directory, 'tracker.sqlite');
  mkdirSync(initialMigrations);
  writeFileSync(join(initialMigrations, '001_initial_schema.sql'),
    readFileSync(new URL('../server/database/migrations/001_initial_schema.sql', import.meta.url)));

  const initial = openDatabase(path);
  let originalMigration: unknown;
  let originalHistory: unknown[];
  try {
    assert.equal(migrate(initial, initialMigrations), 1);
    seedFixture(initial);
    seedHistory(initial);
    for (const table of historyTables) {
      initial.prepare(`UPDATE ${table} SET superseded_at = ?`).run(later);
    }
    originalMigration = initial.prepare('SELECT * FROM schema_migrations WHERE version = 1').get();
    originalHistory = historyTables.map((table) => initial.prepare(`SELECT * FROM ${table}`).get());
  } finally {
    initial.close();
  }

  const upgraded = openDatabase(path);
  try {
    assert.equal(migrate(upgraded), 3);
    assert.deepEqual(upgraded.prepare('SELECT * FROM schema_migrations WHERE version = 1').get(), originalMigration);
    assert.deepEqual(upgraded.prepare('SELECT filename FROM schema_migrations WHERE version = 2').get(),
      { filename: '002_history_integrity.sql' });
    for (const [index, table] of historyTables.entries()) {
      assert.deepEqual(upgraded.prepare(`SELECT * FROM ${table}`).get(), originalHistory[index], table);
      assert.throws(() => upgraded.exec(`UPDATE ${table} SET superseded_at = NULL`), /supersession cannot be changed/, table);
    }
    assert.throws(() => upgraded.exec("UPDATE models SET version = '2' WHERE id = 1"), /Referenced model identity/);
    assert.equal(migrate(upgraded), 0);
  } finally {
    upgraded.close();
  }
});

test('locks referenced model identity and configuration while allowing administrative updates', (t) => {
  const db = database(t, true);
  seedHistory(db);
  db.prepare('UPDATE predictions SET superseded_at = ? WHERE id = 1').run(later);

  for (const [column, value] of Object.entries({ id: 3, name: 'Renamed', version: '2', configuration_json: '{"window":5}', created_at: later })) {
    assert.throws(() => db.prepare(`UPDATE models SET ${column} = ? WHERE id = 1`).run(value), /Referenced model identity/, column);
  }
  assert.throws(() => db.exec('DELETE FROM models WHERE id = 1'), /Referenced model cannot be deleted or replaced/);
  assert.throws(() => db.prepare(`
    INSERT OR REPLACE INTO models (id, name, version, created_at) VALUES (1, 'Replacement', '1', ?)
  `).run(at), /Referenced model cannot be deleted or replaced/);
  assert.doesNotThrow(() => db.exec("UPDATE models SET is_active = 1, description = 'Reviewed', version = version WHERE id = 1"));
  assert.deepEqual(db.prepare('SELECT name, version, configuration_json, is_active, description FROM models WHERE id = 1').get(),
    { name: 'Example model', version: '1', configuration_json: '{}', is_active: 1, description: 'Reviewed' });

  db.prepare("INSERT INTO models (id, name, version, created_at) VALUES (2, 'Draft', '1', ?)").run(at);
  db.exec(`UPDATE models SET name = 'Revised draft', version = '2', configuration_json = '{"window":5}' WHERE id = 2`);
  assert.deepEqual(db.prepare('SELECT name, version, configuration_json FROM models WHERE id = 2').get(),
    { name: 'Revised draft', version: '2', configuration_json: '{"window":5}' });
});

test('foreign keys and fixture constraints protect season membership and match history', (t) => {
  const db = database(t, true);
  assert.throws(() => db.exec("INSERT INTO seasons (competition_id, name) VALUES (99, 'Unknown')"), /FOREIGN KEY/);
  assert.throws(() => db.exec('DELETE FROM teams WHERE id = 1'), /FOREIGN KEY/);
  assert.throws(() => db.exec('DELETE FROM season_teams WHERE season_id = 1 AND team_id = 2'), /FOREIGN KEY/);
  db.exec("INSERT INTO teams (id, name) VALUES (4, 'Outside')");
  assert.throws(() => db.exec('UPDATE fixtures SET away_team_id = 4 WHERE id = 1'), /FOREIGN KEY/);
  assert.throws(() => db.exec('UPDATE fixtures SET away_team_id = 1 WHERE id = 1'), /CHECK/);
  assert.throws(() => db.exec('UPDATE fixtures SET kickoff_confirmed = 1 WHERE id = 1'), /CHECK/);
  assert.throws(() => db.exec("UPDATE fixtures SET kickoff_at = '2026-01-01' WHERE id = 1"), /CHECK/);
  assert.throws(() => db.exec("UPDATE fixtures SET kickoff_at = '2026-01-01T24:00:00.000Z' WHERE id = 1"), /CHECK/);
  assert.throws(() => db.exec("UPDATE fixtures SET status = 'done' WHERE id = 1"), /CHECK/);
});

test('provider fixture identifiers are unique within their provider only', (t) => {
  const db = database(t, true);
  const insert = db.prepare(`
    INSERT INTO fixtures (season_id, home_team_id, away_team_id, provider, provider_fixture_id, created_at, updated_at)
    VALUES (1, 2, 1, ?, 'fixture-1', ?, ?)
  `);
  assert.throws(() => insert.run('pitchapi', at, at), /UNIQUE/);
  assert.doesNotThrow(() => insert.run('other-provider', at, at));
  assert.throws(() => insert.run(null, at, at), /CHECK/);
});

test('rejects invalid match statistics and retains NULL and explicit zero', (t) => {
  const db = database(t, true);
  const insert = db.prepare(`
    INSERT INTO match_statistics (fixture_id, team_id, provider, total_shots, shots_on_target, expected_goals, fetched_at, updated_at)
    VALUES (1, ?, 'pitchapi', ?, ?, ?, ?, ?)
  `);
  assert.throws(() => insert.run(1, 2, 3, 0, at, at), /CHECK/);
  assert.throws(() => insert.run(1, -1, null, null, at, at), /CHECK/);
  assert.throws(() => insert.run(1, 1.5, 1, null, at, at), /INTEGER/);
  assert.throws(() => insert.run(1, null, null, -0.5, at, at), /CHECK/);
  assert.throws(() => insert.run(1, null, null, Infinity, at, at), /CHECK/);
  assert.throws(() => insert.run(3, 0, 0, 0, at, at), /must participate/);
  insert.run(1, null, 0, null, at, at);
  insert.run(2, 0, 0, 0, at, at);
  assert.deepEqual(db.prepare(`
    SELECT total_shots, shots_on_target, expected_goals FROM match_statistics ORDER BY team_id
  `).all(), [
    { total_shots: null, shots_on_target: 0, expected_goals: null },
    { total_shots: 0, shots_on_target: 0, expected_goals: 0 },
  ]);
  assert.throws(() => db.exec('UPDATE fixtures SET away_team_id = 3 WHERE id = 1'), /orphan participant/);
});

test('preserves raw statistic revisions and keeps corrections linked to original values', (t) => {
  const db = database(t, true);
  const insert = db.prepare(`
    INSERT INTO match_statistics (fixture_id, team_id, provider, total_shots, raw_payload_json, fetched_at, updated_at)
    VALUES (1, 1, 'pitchapi', ?, ?, ?, ?)
  `);
  insert.run(10, '{"shots":10}', at, at);
  assert.throws(() => insert.run(11, '{"shots":11}', later, later), /UNIQUE/);
  assert.throws(() => db.exec('UPDATE match_statistics SET total_shots = 11'), /new provider statistics revision/);
  const correction = db.prepare(`
    INSERT INTO stat_corrections (match_statistics_id, metric, original_value, corrected_value, source, reason, created_at)
    VALUES (1, 'total_shots', ?, ?, 'opta', 'Manually verified', ?)
  `);
  assert.throws(() => correction.run(9, 12, later), /must match/);
  correction.run(10, 12, later);
  assert.throws(() => correction.run(10, 13, later), /UNIQUE/);
  db.transaction(() => {
    db.prepare('UPDATE match_statistics SET superseded_at = ?, updated_at = ? WHERE id = 1').run(later, later);
    insert.run(11, '{"shots":11}', later, later);
  })();
  assert.deepEqual(db.prepare(`
    SELECT total_shots, raw_payload_json, superseded_at FROM match_statistics ORDER BY id
  `).all(), [
    { total_shots: 10, raw_payload_json: '{"shots":10}', superseded_at: later },
    { total_shots: 11, raw_payload_json: '{"shots":11}', superseded_at: null },
  ]);
  assert.deepEqual(db.prepare('SELECT match_statistics_id, original_value, corrected_value FROM stat_corrections').get(),
    { match_statistics_id: 1, original_value: 10, corrected_value: 12 });
});

test('allows several predictions per fixture and scopes the official selection by prediction type', (t) => {
  const db = database(t, true);
  db.prepare("INSERT INTO models (id, name, version, created_at) VALUES (1, 'Example model', '1', ?)").run(at);
  const predict = db.prepare(`
    INSERT INTO predictions (fixture_id, model_id, predicted_home_goals, predicted_away_goals, prediction_type,
      input_snapshot_json, input_cutoff_at, generated_at, goals_direction, goals_line)
    VALUES (1, 1, 2, 1, ?, '{}', ?, ?, ?, 2.5)
  `);
  predict.run('prospective', at, at, 'over');
  predict.run('prospective', at, later, 'under');
  predict.run('retrospective', at, later, 'over');
  assert.throws(() => predict.run('prospective', later, at, 'over'), /CHECK/);
  assert.throws(() => predict.run('prospective', at, at, 'sideways'), /CHECK/);
  assert.throws(() => predict.run('prospective', at, at, null), /CHECK/);
  assert.deepEqual(db.prepare('SELECT count(*) AS count FROM predictions WHERE fixture_id = 1').get(), { count: 3 });
  assert.throws(() => db.exec('UPDATE predictions SET predicted_home_goals = 3 WHERE id = 1'), /new prediction/);
  assert.throws(() => db.exec(`
    INSERT OR REPLACE INTO predictions (id, fixture_id, predicted_home_goals, predicted_away_goals, prediction_type)
    VALUES (1, 1, 3, 1, 'legacy')
  `), /history cannot be deleted/);

  const choose = db.prepare(`
    INSERT INTO official_predictions (prediction_id, fixture_id, model_id, prediction_type, selected_at) VALUES (?, 1, 1, ?, ?)
  `);
  assert.throws(() => choose.run(3, 'prospective', later), /FOREIGN KEY/);
  choose.run(1, 'prospective', at);
  assert.throws(() => choose.run(2, 'prospective', later), /UNIQUE/);
  choose.run(3, 'retrospective', later);
  db.transaction(() => {
    db.prepare('UPDATE official_predictions SET superseded_at = ? WHERE prediction_id = 1').run(later);
    choose.run(2, 'prospective', later);
  })();
  assert.deepEqual(db.prepare('SELECT prediction_id FROM official_predictions WHERE superseded_at IS NULL ORDER BY prediction_id').all(),
    [{ prediction_id: 2 }, { prediction_id: 3 }]);
});

test('preserves legacy collection identity, duplicate IDs, profiles and actuals without inventing instants', (t) => {
  const db = database(t, true);
  const legacyMatch = {
    id: 'same-id', date: '2025-12-06', notes: 'Original notes', seasonStatsApplied: true,
    actualHomeGoals: 2, actualAwayGoals: 1, actualTotalShots: 20, actualShotsOnTarget: 7,
  };
  const matchJson = JSON.stringify(legacyMatch);
  const matchPayload = JSON.stringify([legacyMatch, legacyMatch], null, 2);
  const profileJson = '{"id":"profile-id","team":"Home","attacking":{"avgShots":0},"defending":{}}';
  const profilePayload = `{"competition":"Test League","teams":[${profileJson}]}`;
  const importRecord = db.prepare('INSERT INTO legacy_imports (source_key, export_sha256, imported_at) VALUES (?, ?, ?)');
  const hash = 'a'.repeat(64);
  importRecord.run('browser-origin', hash, at);
  assert.throws(() => importRecord.run('browser-origin', hash, later), /UNIQUE/);
  db.prepare(`
    INSERT INTO legacy_storage_entries (import_id, storage_key, raw_value, kind, season_label, model_label)
    VALUES (1, 'football-prediction-tracker.season-25-26-last5.json', ?, 'matches', '25/26', 'Last 5 Matches'),
           (1, 'football-prediction-tracker.opta-stats-Test League', ?, 'profiles', NULL, NULL)
  `).run(matchPayload, profilePayload);
  db.prepare('INSERT INTO legacy_match_records (storage_entry_id, row_index, raw_json) VALUES (1, 0, ?), (1, 1, ?)')
    .run(matchJson, matchJson);
  db.prepare(`
    INSERT INTO legacy_team_profiles (storage_entry_id, row_index, competition_label, raw_json) VALUES (2, 0, 'Test League', ?)
  `).run(profileJson);
  assert.deepEqual(db.prepare('SELECT raw_value FROM legacy_storage_entries ORDER BY id').all(),
    [{ raw_value: matchPayload }, { raw_value: profilePayload }]);
  assert.deepEqual(db.prepare('SELECT team_id, raw_json FROM legacy_team_profiles').get(), { team_id: null, raw_json: profileJson });

  db.prepare(`
    INSERT INTO fixtures (id, season_id, home_team_id, away_team_id, legacy_date, created_at, updated_at)
    VALUES (2, 1, 1, 2, ?, ?, ?), (3, 1, 1, 2, ?, ?, ?)
  `).run(legacyMatch.date, at, at, legacyMatch.date, at, at);
  assert.deepEqual(db.prepare('SELECT provider_fixture_id, kickoff_at, kickoff_confirmed, legacy_date FROM fixtures WHERE id = 2').get(),
    { provider_fixture_id: null, kickoff_at: null, kickoff_confirmed: 0, legacy_date: legacyMatch.date });
  const predict = db.prepare(`
    INSERT INTO predictions (fixture_id, predicted_home_goals, predicted_away_goals, prediction_type, legacy_id, legacy_match_record_id, notes)
    VALUES (2, 2, 1, ?, ?, ?, ?)
  `);
  predict.run('legacy', legacyMatch.id, 1, legacyMatch.notes);
  predict.run('legacy', legacyMatch.id, 2, legacyMatch.notes);
  assert.throws(() => predict.run('legacy', legacyMatch.id, 1, legacyMatch.notes), /UNIQUE/);
  assert.throws(() => predict.run('prospective', null, null, null), /CHECK/);
  assert.deepEqual(db.prepare('SELECT model_id, generated_at, input_snapshot_json, notes FROM predictions WHERE id = 1').get(),
    { model_id: null, generated_at: null, input_snapshot_json: null, notes: legacyMatch.notes });

  const evaluate = db.prepare(`
    INSERT INTO prediction_results (prediction_id, actual_home_goals, actual_away_goals, actual_total_goals, actual_total_shots,
      actual_total_sot, goals_result, shots_result, sot_result, exact_score_result, combined_result, evaluated_at)
    VALUES (1, 2, 1, 3, 20, ?, 'not-selected', 'not-selected', 'not-selected', 'win', 'not-selected', ?)
  `);
  assert.throws(() => evaluate.run(21, at), /CHECK/);
  evaluate.run(7, at);
  assert.throws(() => evaluate.run(6, later), /UNIQUE/);
  assert.throws(() => db.exec('UPDATE prediction_results SET actual_total_shots = 21'), /new prediction result/);
  db.transaction(() => {
    db.prepare('UPDATE prediction_results SET superseded_at = ? WHERE id = 1').run(later);
    evaluate.run(6, later);
  })();
  assert.deepEqual(db.prepare(`
    SELECT actual_home_goals, actual_away_goals, actual_total_shots, actual_total_sot, actual_home_shots, superseded_at
    FROM prediction_results ORDER BY id
  `).all(), [
    { actual_home_goals: 2, actual_away_goals: 1, actual_total_shots: 20, actual_total_sot: 7, actual_home_shots: null, superseded_at: later },
    { actual_home_goals: 2, actual_away_goals: 1, actual_total_shots: 20, actual_total_sot: 6, actual_home_shots: null, superseded_at: null },
  ]);
});

test('rolls back the complete pending migration batch on failure and retries safely', (t) => {
  const directory = temporaryDirectory(t);
  const first = join(directory, '001_first.sql');
  const second = join(directory, '002_second.sql');
  writeFileSync(first, 'CREATE TABLE first (id INTEGER PRIMARY KEY);');
  writeFileSync(second, 'CREATE TABLE second (id INTEGER PRIMARY KEY); INSERT INTO missing_table VALUES (1);');
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  assert.throws(() => migrate(db, directory), /002_second.sql failed/);
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name");
  assert.deepEqual(tables.all(), []);
  writeFileSync(second, 'CREATE TABLE second (id INTEGER PRIMARY KEY);');
  assert.equal(migrate(db, directory), 2);
  writeFileSync(join(directory, '003_third.sql'), 'CREATE TABLE third (id INTEGER PRIMARY KEY); bad SQL;');
  assert.throws(() => migrate(db, directory), /003_third.sql failed/);
  assert.deepEqual(tables.all(), [{ name: 'first' }, { name: 'schema_migrations' }, { name: 'second' }]);
  assert.deepEqual(db.prepare('SELECT version FROM schema_migrations ORDER BY version').all(), [{ version: 1 }, { version: 2 }]);
});

test('checks applied file checksums and tolerates Windows line endings', (t) => {
  const directory = join(temporaryDirectory(t), 'migrations');
  mkdirSync(directory);
  const file = join(directory, '001_initial_schema.sql');
  const sql = readFileSync(new URL('../server/database/migrations/001_initial_schema.sql', import.meta.url), 'utf8')
    .replace(/\r\n/g, '\n');
  writeFileSync(file, sql);
  const db = openDatabase(':memory:');
  t.after(() => db.close());
  assert.equal(migrate(db, directory), 1);
  writeFileSync(file, sql.replace(/\n/g, '\r\n'));
  assert.equal(migrate(db, directory), 0);
  writeFileSync(file, `${sql}\nCREATE TABLE unexpected (id INTEGER);`);
  assert.throws(() => migrate(db, directory), /Migration history does not match/);
  assert.equal(db.prepare("SELECT name FROM sqlite_schema WHERE name = 'unexpected'").get(), undefined);
});
