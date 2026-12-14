import assert from 'node:assert/strict';
import { once } from 'node:events';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { openDatabase } from '../server/database/connection.ts';
import { importLegacyBackup } from '../server/database/import-legacy.ts';
import { validateBackup } from '../server/database/legacy-backup.ts';
import { migrate } from '../server/database/migrate.ts';
import { startServer } from '../server/index.ts';
import { matchDatabaseStorageKey } from '../src/storage.ts';
import type { Match } from '../src/types.ts';

const prefix = 'football-prediction-tracker.';
const at = '2026-01-01T00:00:00.000Z';
const legacy: Match = {
  id: 'old-row', date: '2025-12-20', competition: 'La Liga', homeTeam: 'Barcelona', awayTeam: 'Elche',
  predictedHomeGoals: 0, predictedAwayGoals: 0, predictedTotalGoalsLine: { direction: 'under', value: 1 },
  predictedTotalShotsLine: { direction: 'under', value: 9 }, predictedShotsOnTargetLine: { direction: 'over', value: 0 },
  actualHomeGoals: 0, actualAwayGoals: 0, actualHomeShots: 0, actualAwayShots: 9, seasonStatsApplied: true,
};
const metric = { avgXg: 0, goalsVsXg: -0.2, avgShots: 5, avgShotsOnTarget: 0, matchesPlayed: 0 };
const profile = { id: 'profile-1', team: 'Barcelona', attacking: metric, defending: metric };
const prediction = {
  predictedHomeGoals: 0, predictedAwayGoals: 0,
  predictedTotalGoalsLine: { direction: 'under', value: 1 },
  predictedTotalShotsLine: { direction: 'over', value: 0 },
};
const fixture = { seasonId: 1, homeTeamId: 1, awayTeamId: 2, date: '2026-03-20' };

function syntheticBackup() {
  const entries: [string, unknown][] = [
    [prefix + 'database-metadata.json', { seasons: ['25/26', '26/27'], models: ['Legacy Model', 'Last 5 Matches', 'Custom'] }],
    [matchDatabaseStorageKey('25/26', 'Legacy Model'), [legacy, {
      ...legacy, id: 'other-league', competition: 'Serie A', homeTeam: 'Roma', awayTeam: 'Lazio',
    }]],
    [matchDatabaseStorageKey('25/26', 'Last 5 Matches'), [{ ...legacy, actualHomeGoals: 2 }]],
    [matchDatabaseStorageKey('26/27', 'Last 5 Matches'), []],
    [prefix + 'opta-stats-La Liga', { competition: 'La Liga', teams: [profile] }],
  ];
  return validateBackup(Buffer.from(JSON.stringify({
    format: 'bettingtracker-localstorage-backup', version: 1, exportedAt: at, sourceOrigin: 'http://127.0.0.1:5173',
    entries: [...entries.map(([key, value]) => ({ key, rawValue: JSON.stringify(value) })),
      { key: prefix + 'legacy-database-migration-v1', rawValue: 'done' }],
  })));
}

async function setup(t: TestContext, db = openDatabase(':memory:')) {
  t.after(() => db.close());
  migrate(db);
  const server = startServer(db, 0);
  t.after(async () => new Promise<void>((resolve) => server.close(() => resolve())));
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = 'http://127.0.0.1:' + address.port;
  async function send(path: string, method = 'GET', body?: unknown, headers?: Record<string, string>) {
    const response = await fetch(url + '/api' + path, {
      method,
      headers: { ...headers, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = await response.json() as { data: any; error?: { message: string } };
    return { status: response.status, json, location: response.headers.get('location') };
  }
  async function data(path: string, method = 'GET', body?: unknown, status = 200) {
    const result = await send(path, method, body);
    assert.equal(result.status, status, JSON.stringify(result.json));
    return result.json.data;
  }
  return { db, url, data, send };
}

function addCatalogue(db: ReturnType<typeof openDatabase>) {
  db.exec(`
    INSERT INTO competitions (id, name) VALUES (1, 'Test League');
    INSERT INTO seasons (id, competition_id, name) VALUES (1, 1, '25/26'), (2, 1, '26/27');
    INSERT INTO teams (id, name) VALUES (1, 'Home'), (2, 'Away'), (3, 'Other');
    INSERT INTO season_teams VALUES (1, 1), (1, 2), (2, 1), (2, 2);
  `);
}

test('read API reproduces imported accuracy by collection and keeps empty labels and missing values', async (t) => {
  const { db, data } = await setup(t);
  const report = importLegacyBackup(db, syntheticBackup());
  const collections = await data('/collections');
  assert.equal(collections.length, 6);
  for (const original of report.collections) {
    const collection = collections.find((row: { seasonLabel: string; modelLabel: string }) =>
      row.seasonLabel === original.season && row.modelLabel === original.model);
    assert.equal(collection.modelId, null);
    assert.equal(collection.modelVersion, null);
    const { groups } = await data('/accuracy?collectionId=' + collection.id);
    assert.deepEqual(groups, [{
      collectionId: collection.id, modelId: null, seasonId: null, predictionType: 'legacy',
      count: original.relational.count, accuracy: original.relational.accuracy,
    }]);
  }
  const competition = (await data('/competitions'))[0];
  const [season] = await data('/seasons?competitionId=' + competition.id);
  const roster = await data('/teams?seasonId=' + season.id);
  assert.deepEqual(roster.teams.map((team: { name: string }) => team.name), ['Barcelona', 'Elche']);
  assert.equal(roster.memberships.length, 2);
  const legacyId = collections.find((row: { seasonLabel: string; modelLabel: string }) =>
    row.seasonLabel === '25/26' && row.modelLabel === 'Legacy Model').id;
  const filtered = await data('/predictions?competitionId=' + competition.id + '&seasonId=' + season.id + '&collectionId=' + legacyId);
  assert.equal(filtered.length, 1);
  assert.equal(filtered[0].generatedAt, null);
  assert.equal(filtered[0].result.actuals.actualHomeShots, 0);
  assert.equal(filtered[0].result.actuals.actualHomeShotsOnTarget, null);
  assert.equal(filtered[0].result.actuals.actualTotalShots, 9);
  assert.equal(filtered[0].outcomes.totalShots, 'loss');
  assert.equal(filtered[0].outcomes.combined, 'pending');
  assert.equal(filtered[0].provenance.legacySeasonStatsApplied, true);
  assert.equal((await data('/fixtures?collectionId=' + legacyId + '&seasonId=' + season.id)).length, 1);
  assert.deepEqual(await data('/predictions?seasonLabel=26%2F27'), []);
  assert.equal((await data('/collections?seasonLabel=26%2F27')).length, 3);

  db.prepare(`
    INSERT INTO models (id, name, version, created_at) VALUES (1, 'Real Model', 'v1', ?)
  `).run(at);
  for (const type of ['prospective', 'retrospective']) {
    db.prepare(`
      INSERT INTO predictions (fixture_id, model_id, predicted_home_goals, predicted_away_goals, prediction_type,
        input_snapshot_json, input_cutoff_at, generated_at)
      VALUES (?, 1, 1, 0, ?, '{}', ?, ?)
    `).run(filtered[0].fixtureId, type, at, at);
  }
  assert.equal((await data('/predictions?modelId=1')).length, 2);
  assert.equal((await data('/models'))[0].version, 'v1');
  const models = await data('/accuracy?modelId=1');
  assert.deepEqual(models.groups.map((row: { predictionType: string }) => row.predictionType), ['prospective', 'retrospective']);
  assert.equal(models.groups[0].accuracy.exactScoreline.pending, 1);
});

test('manual fixture identity, prediction revisions and removals preserve history', async (t) => {
  const { db, data, send } = await setup(t);
  addCatalogue(db);
  const collection = await data('/collections', 'POST', { seasonLabel: '25/26', modelLabel: 'Manual' }, 201);
  assert.equal((await send('/collections', 'POST', { seasonLabel: '25/26', modelLabel: 'Manual' })).status, 409);
  const first = await send('/fixtures', 'POST', fixture);
  assert.equal(first.status, 201);
  const fixtureId = first.json.data.id;
  assert.equal(first.location, '/api/fixtures/' + fixtureId);
  assert.equal((await send('/fixtures', 'POST', fixture)).status, 409);
  assert.equal((await send('/fixtures', 'POST', { ...fixture, kickoffAt: fixture.date + 'T18:00:00.000Z' })).status, 409);
  const otherDate = '2026-03-23';
  for (const time of ['17:00:00.000Z', '20:00:00.000Z']) {
    await data('/fixtures', 'POST', { ...fixture, date: otherDate, kickoffAt: otherDate + 'T' + time }, 201);
  }
  await data('/fixtures', 'POST', { ...fixture, homeTeamId: 2, awayTeamId: 1 }, 201);
  const input = { fixtureId, collectionId: collection.id, prediction };
  const original = await data('/predictions', 'POST', { ...input, actuals: { actualHomeGoals: 0, actualAwayGoals: 0 } }, 201);
  const second = await data('/predictions', 'POST', input, 201);
  assert.notEqual(second.id, original.id);
  assert.equal(second.result, null);
  assert.equal(second.outcomes.exactScoreline, 'pending');
  assert.equal(second.outcomes.shotsOnTarget, 'not-selected');
  assert.equal(second.generatedAt, null);
  assert.equal(second.predictionType, 'legacy');
  assert.equal(second.provenance.source, 'manual');

  const replacement = await data('/predictions/' + original.id, 'PATCH', {
    prediction: { predictedHomeGoals: 1, predictedTotalShotsLine: null, notes: 'Correct entry' }, reason: 'Typo',
  });
  assert.notEqual(replacement.id, original.id);
  assert.equal(replacement.provenance.replacesPredictionId, original.id);
  assert.equal(replacement.result.provenance.previousResultId, original.result.id);
  assert.equal(replacement.outcomes.exactScoreline, 'loss');
  const old = await data('/predictions/' + original.id);
  assert.equal(old.status, 'superseded');
  assert.equal(old.provenance.replacedByPredictionId, replacement.id);
  assert.deepEqual(old.prediction, original.prediction);
  assert.deepEqual(old.result, original.result);
  assert.throws(() => db.prepare('UPDATE predictions SET notes = ? WHERE id = ?').run('overwrite', original.id), /new prediction/);
  assert.equal((await send('/predictions/' + original.id, 'DELETE')).status, 409);
  assert.equal((await data('/predictions/' + replacement.id, 'DELETE')).status, 'removed');
  assert.equal((await data('/predictions/' + replacement.id, 'DELETE')).status, 'removed');
  assert.equal((await data('/predictions?fixtureId=' + fixtureId)).length, 1);
  assert.equal((await data('/predictions?fixtureId=' + fixtureId + '&includeInactive=true')).length, 3);
  assert.equal((await data('/predictions/' + replacement.id + '/results')).length, 1);

  await data('/collections/' + collection.id, 'PATCH', { archived: true });
  assert.deepEqual(await data('/collections'), []);
  assert.equal((await data('/collections?includeArchived=true')).length, 1);
  assert.deepEqual(await data('/predictions'), []);
  assert.equal((await send('/predictions', 'POST', input)).status, 409);
  await data('/collections/' + collection.id, 'PATCH', { archived: false });
  assert.equal((await data('/predictions')).length, 1);
});

test('manual results are versioned per prediction and import reconciliation retains the baseline', async (t) => {
  const { db, data, send } = await setup(t);
  const validated = syntheticBackup();
  const report = importLegacyBackup(db, validated);
  const [original] = await data('/predictions');
  const profiles = await data('/team-profiles');
  db.prepare(`
    INSERT INTO match_statistics (fixture_id, team_id, provider, total_shots, raw_payload_json, fetched_at, updated_at)
    VALUES (?, ?, 'test-provider', 5, '{"shots":5}', ?, ?)
  `).run(original.fixtureId, original.homeTeamId, at, at);
  const providerRecord = db.prepare('SELECT * FROM match_statistics').get();
  const path = '/predictions/' + original.id;
  const put = {
    actuals: { actualHomeGoals: 0, actualAwayGoals: 0, actualHomeShots: 0, actualAwayShots: 0, actualShotsOnTarget: 0 },
    reason: 'Verified manually', expectedResultId: original.result.id,
  };
  const corrected = await data(path + '/result', 'PUT', put);
  assert.equal(corrected.result.actuals.actualTotalShots, 0);
  assert.equal(corrected.result.actuals.actualHomeShotsOnTarget, null);
  assert.equal(corrected.result.actuals.actualShotsOnTarget, 0);
  assert.equal(corrected.result.outcomes.shotsOnTarget, 'loss');
  const history = await data(path + '/results');
  assert.equal(history.length, 2);
  assert.equal(history[0].id, original.result.id);
  assert.ok(history[0].supersededAt);
  assert.equal(history[1].provenance.previousResultId, history[0].id);
  assert.equal((await send(path + '/result', 'PUT', put)).status, 409);
  await data(path + '/result', 'PUT', { ...put, expectedResultId: corrected.result.id });
  assert.equal((await data(path + '/results')).length, 2);
  assert.deepEqual(await data('/team-profiles'), profiles);
  assert.deepEqual(db.prepare('SELECT * FROM match_statistics').get(), providerRecord);
  assert.deepEqual(importLegacyBackup(db, validated).collections, report.collections);

  const edited = await data(path, 'PATCH', {
    fixture: { ...fixture, date: '2025-12-21' }, prediction: { predictedHomeGoals: 2 }, reason: 'Wrong fixture date',
  });
  assert.equal(edited.result, null);
  const recorded = await data('/predictions/' + edited.id + '/result', 'PUT', {
    expectedResultId: null, actuals: { actualHomeGoals: 0 }, reason: 'Partial score',
  }, 201);
  assert.equal(recorded.outcomes.exactScoreline, 'pending');
  const saved = await data('/predictions/' + edited.id, 'PATCH', {
    prediction: { notes: 'Final score entered' }, reason: 'Update form',
    result: { expectedResultId: recorded.result.id, actuals: { actualHomeGoals: 0, actualAwayGoals: 1 } },
  });
  assert.equal(saved.outcomes.exactScoreline, 'loss');
  assert.equal(saved.result.actuals.actualAwayGoals, 1);
});

test('team profiles retain their original scope and support atomic replacement and empty sets', async (t) => {
  const { db, data, send } = await setup(t);
  importLegacyBackup(db, syntheticBackup());
  const [baseline] = await data('/team-profiles');
  assert.equal(baseline.competition, 'La Liga');
  assert.equal(baseline.seasonId, null);
  assert.equal(baseline.source, 'legacy-localstorage');
  assert.deepEqual(baseline.teams, [profile]);
  const path = '/team-profiles/' + baseline.competitionId;
  const invalid = { ...profile, attacking: { avgXg: 1 } };
  assert.equal((await send(path, 'PUT', { teams: [invalid], expectedRevisionId: null, reason: 'New' })).status, 400);
  const inserted = await data(path, 'PUT', {
    teams: [{ ...profile, attacking: { ...metric, avgShots: 0 } }], expectedRevisionId: null, reason: 'Latest profile',
  });
  assert.equal(inserted.teams[0].attacking.avgShots, 0);
  assert.equal(inserted.seasonId, null);
  assert.ok(inserted.revisionId);
  assert.equal((await send(path, 'PUT', { teams: [], expectedRevisionId: null, reason: 'Clear roster' })).status, 409);
  const cleared = await data(path, 'PUT', { teams: [], expectedRevisionId: inserted.revisionId, reason: 'Clear roster' });
  assert.deepEqual(cleared.teams, []);
  assert.equal(db.prepare('SELECT count(*) FROM tracker_profile_revisions').pluck().get(), 2);
  assert.equal(db.prepare('SELECT raw_json FROM legacy_team_profiles').pluck().get(), JSON.stringify(profile));
});

test('validation, catalogue provisioning, SQL binding and rollback use predictable API statuses', async (t) => {
  const { db, data, send, url } = await setup(t);
  const name = "League'); DROP TABLE competitions; --";
  const competition = await data('/competitions', 'POST', { name }, 201);
  const season = await data('/seasons', 'POST', { competitionId: competition.id, name: '25/26' }, 201);
  const home = await data('/seasons/' + season.id + '/teams', 'POST', { name: 'Home' }, 201);
  await data('/seasons/' + season.id + '/teams', 'POST', { teamId: home.team.id });
  await data('/seasons/' + season.id + '/teams', 'POST', { name: 'Away' }, 201);
  assert.equal((await data('/competitions'))[0].name, name);
  assert.deepEqual(await data('/seasons?seasonLabel=' + encodeURIComponent("' OR 1=1 --")), []);
  const collection = await data('/collections', 'POST', { seasonLabel: '25/26', modelLabel: 'Manual' }, 201);
  assert.equal((await send('/predictions', 'POST', { collectionId: collection.id, fixtureId: 99, prediction })).status, 404);
  const extraSeason = await data('/seasons', 'POST', { competitionId: competition.id, name: '26/27' }, 201);
  assert.equal((await send('/fixtures', 'POST', { ...fixture, seasonId: extraSeason.id })).status, 400);
  assert.equal((await send('/fixtures', 'POST', { ...fixture, date: '2026-02-30' })).status, 400);
  assert.equal((await send('/predictions?seasonId=1&seasonId=2')).status, 400);
  assert.equal((await send('/predictions?fixtureId=1%20OR%201%3D1')).status, 400);
  assert.equal((await send('/predictions', 'POST', {
    fixture, collectionId: collection.id, prediction: { ...prediction, predictedHomeGoals: -1 },
  })).status, 400);
  assert.equal((await send('/predictions', 'POST', {
    fixture, collectionId: collection.id, prediction, actuals: { actualHomeShots: 0, actualHomeShotsOnTarget: 1 },
  })).status, 400);
  assert.equal((await send('/predictions', 'POST', {
    fixture, collectionId: collection.id,
    prediction: { ...prediction, predictedTotalGoalsLine: { direction: 'invalid', value: 0 } },
  })).status, 400);
  const malformed = await fetch(url + '/api/fixtures', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
  });
  assert.equal(malformed.status, 400);
  assert.equal((await send('/competitions', 'GET', undefined, { Origin: 'http://example.test' })).status, 400);

  db.exec(`
    CREATE TRIGGER fail_result BEFORE INSERT ON prediction_results
    BEGIN SELECT RAISE(ABORT, 'private database detail'); END;
  `);
  const input = { fixture, collectionId: collection.id, prediction, actuals: { actualHomeGoals: 0 } };
  const failed = await send('/predictions', 'POST', input);
  assert.equal(failed.status, 500);
  assert.deepEqual(failed.json, { error: { message: 'Unexpected server failure' } });
  assert.deepEqual(await data('/predictions'), []);
  assert.deepEqual(await data('/fixtures'), []);
  db.exec('DROP TRIGGER fail_result');
  const saved = await data('/predictions', 'POST', input, 201);
  db.exec(`
    CREATE TRIGGER fail_tracker_entry BEFORE INSERT ON tracker_prediction_entries
    BEGIN SELECT RAISE(ABORT, 'could not attach new revision'); END;
  `);
  assert.equal((await send('/predictions/' + saved.id, 'PATCH', {
    prediction: { notes: 'Should roll back' }, reason: 'Change',
  })).status, 500);
  assert.equal((await data('/predictions/' + saved.id)).status, 'active');
  assert.equal(db.prepare('SELECT count(*) FROM predictions').pluck().get(), 1);
  db.exec(`
    CREATE TRIGGER fail_correction BEFORE INSERT ON prediction_results
    BEGIN SELECT RAISE(ABORT, 'could not append correction'); END;
  `);
  assert.equal((await send('/predictions/' + saved.id + '/result', 'PUT', {
    actuals: { actualHomeGoals: 1 }, expectedResultId: saved.result.id, reason: 'Test rollback',
  })).status, 500);
  assert.deepEqual(await data('/predictions/' + saved.id + '/results'), [saved.result]);
});

test('migration 004 registers existing 003 historical collections without rewriting the original tables', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'bettingtracker-api-migrations-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  for (const filename of ['001_initial_schema.sql', '002_history_integrity.sql', '003_legacy_storage_text_encoding.sql']) {
    copyFileSync(new URL('../server/database/migrations/' + filename, import.meta.url), join(directory, filename));
  }
  const db = openDatabase(':memory:');
  try {
    assert.equal(migrate(db, directory), 3);
    addCatalogue(db);
    db.prepare('INSERT INTO legacy_imports (id, source_key, export_sha256, imported_at) VALUES (1, ?, ?, ?)')
      .run('synthetic', '0'.repeat(64), at);
    db.prepare(`
      INSERT INTO legacy_storage_entries (id, import_id, storage_key, raw_value, kind, season_label, model_label)
      VALUES (1, 1, ?, ?, 'matches', '25/26', 'Legacy Model'),
        (2, 1, ?, 'done', 'other', NULL, NULL)
    `).run(matchDatabaseStorageKey('25/26', 'Legacy Model'), JSON.stringify([legacy]), prefix + 'legacy-database-migration-v1');
    db.prepare('INSERT INTO legacy_match_records (id, storage_entry_id, row_index, raw_json) VALUES (1, 1, 0, ?)')
      .run(JSON.stringify(legacy));
    db.prepare(`
      INSERT INTO fixtures (id, season_id, home_team_id, away_team_id, legacy_date, created_at, updated_at)
      VALUES (1, 1, 1, 2, '2025-12-20', ?, ?)
    `).run(at, at);
    db.exec(`
      INSERT INTO predictions (id, fixture_id, legacy_match_record_id, legacy_id, prediction_type, predicted_home_goals, predicted_away_goals)
      VALUES (1, 1, 1, 'old-row', 'legacy', 0, 0)
    `);
    const original = ['predictions', 'legacy_storage_entries', 'legacy_match_records'].map((table) =>
      db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all());
    const checksums = db.prepare('SELECT * FROM schema_migrations WHERE version <= 3 ORDER BY version').all();
    assert.equal(migrate(db), 1);
    assert.equal(migrate(db), 0);
    assert.deepEqual(db.prepare('SELECT * FROM schema_migrations WHERE version <= 3 ORDER BY version').all(), checksums);
    assert.deepEqual(['predictions', 'legacy_storage_entries', 'legacy_match_records'].map((table) =>
      db.prepare('SELECT * FROM ' + table + ' ORDER BY id').all()), original);
    assert.equal(db.prepare('SELECT count(*) FROM tracker_collections').pluck().get(), 2);
    assert.equal(db.prepare('SELECT count(*) FROM tracker_prediction_entries').pluck().get(), 1);
    assert.deepEqual(db.pragma('foreign_key_check'), []);
  } finally {
    db.close();
  }
});
