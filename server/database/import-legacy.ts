import type { Database } from 'better-sqlite3';
import { calculateMatchResults } from '../../src/utils/predictions.ts';
import type { Match } from '../../src/types.ts';
import { planBackup, type ImportIssue, type StorageEntry, type ValidatedBackup } from './legacy-backup.ts';
import { identityLabel, storageTextEncoding } from './legacy-records.ts';
import { reconcileCollection } from './legacy-reconciliation.ts';
import { migrate } from './migrate.ts';
import { registerImportedCollections } from './tracker-import-catalogue.ts';

type ExistingImport = { id: number; source_key: string; export_sha256: string };
type ArchivedEntry = {
  id: number; storage_key: string; raw_value: string; kind: string;
  season_label: string | null; model_label: string | null;
  storage_key_encoding: string; raw_value_encoding: string;
};
type Fixture = {
  season: string; match: Match; homeGoals: Set<number>; awayGoals: Set<number>; hasFinalScore: boolean;
  key: string; rowIndex: number; id?: number;
};

function fixtureKey(season: string, match: Match) {
  return JSON.stringify([season, identityLabel(match.competition), match.date,
    identityLabel(match.homeTeam), identityLabel(match.awayTeam)]);
}

function collectFixtures(entries: StorageEntry[], issues: ImportIssue[]) {
  const fixtures = new Map<string, Fixture>();
  for (const entry of entries) {
    if (entry.disposition !== 'active' || !entry.labels || !entry.matches) continue;
    const season = entry.labels.season;
    const ids = new Set<string>();
    for (const [rowIndex, row] of entry.matches.entries()) {
      const match = row.match;
      if (match && typeof match.id === 'string') {
        if (ids.has(match.id)) {
          issues.push({ key: entry.key, row: rowIndex, message: 'Repeated prediction ID retained as a separate row' });
        }
        ids.add(match.id);
      }
      if (!match || row.issue) continue;
      const key = fixtureKey(season, match);
      let fixture = fixtures.get(key);
      if (!fixture) {
        fixture = {
          season, match, homeGoals: new Set(), awayGoals: new Set(), hasFinalScore: false, key: entry.key, rowIndex,
        };
        fixtures.set(key, fixture);
      }
      if (match.actualHomeGoals != null) fixture.homeGoals.add(match.actualHomeGoals);
      if (match.actualAwayGoals != null) fixture.awayGoals.add(match.actualAwayGoals);
      if (match.actualHomeGoals != null && match.actualAwayGoals != null) fixture.hasFinalScore = true;
    }
  }
  for (const fixture of fixtures.values()) {
    if (fixture.homeGoals.size > 1 || fixture.awayGoals.size > 1) {
      issues.push({
        key: fixture.key, row: fixture.rowIndex,
        message: 'Shared fixture has conflicting scores; competing actuals are retained in their prediction results',
      });
    }
  }
  return fixtures;
}

function insertFixtureIdentities(db: Database, fixtures: Iterable<Fixture>, now: string) {
  const insertCompetition = db.prepare('INSERT INTO competitions (name) VALUES (?)');
  const insertSeason = db.prepare('INSERT INTO seasons (competition_id, name) VALUES (?, ?)');
  const insertTeam = db.prepare('INSERT INTO teams (name) VALUES (?)');
  const insertMembership = db.prepare('INSERT INTO season_teams (season_id, team_id) VALUES (?, ?) ON CONFLICT DO NOTHING');
  const insertFixture = db.prepare(`
    INSERT INTO fixtures (season_id, home_team_id, away_team_id, legacy_date, status, home_goals, away_goals,
                          created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const competitions = new Map<string, number>();
  const seasons = new Map<string, number>();
  const teams = new Map<string, number>();

  function teamId(competition: string, team: string): number {
    const key = JSON.stringify([identityLabel(competition), identityLabel(team)]);
    let id = teams.get(key);
    if (id === undefined) {
      id = Number(insertTeam.run(team.trim()).lastInsertRowid);
      teams.set(key, id);
    }
    return id;
  }

  for (const fixture of fixtures) {
    const { match, season, homeGoals, awayGoals, hasFinalScore } = fixture;
    const competitionKey = identityLabel(match.competition);
    let competitionId = competitions.get(competitionKey);
    if (competitionId === undefined) {
      competitionId = Number(insertCompetition.run(match.competition.trim()).lastInsertRowid);
      competitions.set(competitionKey, competitionId);
    }
    const seasonKey = JSON.stringify([competitionId, season]);
    let seasonId = seasons.get(seasonKey);
    if (seasonId === undefined) {
      seasonId = Number(insertSeason.run(competitionId, season).lastInsertRowid);
      seasons.set(seasonKey, seasonId);
    }
    const homeId = teamId(match.competition, match.homeTeam);
    const awayId = teamId(match.competition, match.awayTeam);
    insertMembership.run(seasonId, homeId);
    insertMembership.run(seasonId, awayId);
    const homeScore = homeGoals.size === 1 ? [...homeGoals][0] : null;
    const awayScore = awayGoals.size === 1 ? [...awayGoals][0] : null;
    const status = hasFinalScore && homeScore !== null && awayScore !== null ? 'completed' : 'unknown';
    fixture.id = Number(insertFixture.run(seasonId, homeId, awayId, match.date, status, homeScore, awayScore,
      now, now).lastInsertRowid);
  }
  return teamId;
}

function writeImport(db: Database, importId: number, entries: StorageEntry[], fixtures: Map<string, Fixture>, now: string) {
  const insertEntry = db.prepare(`
    INSERT INTO legacy_storage_entries (import_id, storage_key, raw_value, kind, season_label, model_label,
      storage_key_encoding, raw_value_encoding)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const entryIds = new Map(entries.map((entry) => {
    const keyEncoding = storageTextEncoding(entry.key);
    const valueEncoding = storageTextEncoding(entry.rawValue);
    const key = keyEncoding === 'plain' ? entry.key : JSON.stringify(entry.key);
    const value = valueEncoding === 'plain' ? entry.rawValue : JSON.stringify(entry.rawValue);
    const id = insertEntry.run(importId, key, value, entry.kind, entry.labels?.season ?? null,
      entry.labels?.model ?? null, keyEncoding, valueEncoding).lastInsertRowid;
    return [entry.key, Number(id)];
  }));
  const teamId = insertFixtureIdentities(db, fixtures.values(), now);
  const insertMatch = db.prepare(`
    INSERT INTO legacy_match_records (storage_entry_id, row_index, raw_json, mapping_issue) VALUES (?, ?, ?, ?)
  `);
  const insertProfile = db.prepare(`
    INSERT INTO legacy_team_profiles (storage_entry_id, row_index, team_id, competition_label, raw_json, mapping_issue)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const insertPrediction = db.prepare(`
    INSERT INTO predictions (fixture_id, predicted_home_goals, predicted_away_goals, goals_direction, goals_line,
      shots_direction, shots_line, sot_direction, sot_line, prediction_type, legacy_id, legacy_match_record_id, notes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'legacy', ?, ?, ?)
  `);
  const insertResult = db.prepare(`
    INSERT INTO prediction_results (prediction_id, actual_home_goals, actual_away_goals, actual_total_goals,
      actual_home_shots, actual_away_shots, actual_total_shots, actual_home_sot, actual_away_sot, actual_total_sot,
      goals_result, shots_result, sot_result, exact_score_result, combined_result, actuals_provenance_json, evaluated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  for (const entry of entries) {
    const entryId = entryIds.get(entry.key)!;
    const archiveReason = entry.disposition === 'active' ? null : entry.reason ?? 'Inactive browser storage entry';
    for (const [index, row] of (entry.profiles ?? []).entries()) {
      const issue = row.issue ?? archiveReason;
      const team = !issue && row.competition && row.team ? teamId(row.competition, row.team) : null;
      insertProfile.run(entryId, index, team, row.competition ?? null, JSON.stringify(row.raw), issue);
    }
    for (const [index, row] of (entry.matches ?? []).entries()) {
      const issue = row.issue ?? archiveReason;
      const recordId = Number(insertMatch.run(entryId, index, JSON.stringify(row.raw), issue).lastInsertRowid);
      const match = row.match;
      if (issue || !match || !entry.labels) continue;
      const fixtureId = fixtures.get(fixtureKey(entry.labels.season, match))!.id;
      const goals = match.predictedTotalGoalsLine;
      const shots = match.predictedTotalShotsLine;
      const sot = match.predictedShotsOnTargetLine;
      const predictionId = insertPrediction.run(fixtureId, match.predictedHomeGoals, match.predictedAwayGoals,
        goals?.direction ?? null, goals?.value ?? null, shots?.direction ?? null, shots?.value ?? null,
        sot?.direction ?? null, sot?.value ?? null, match.id, recordId, match.notes ?? null).lastInsertRowid;
      const results = calculateMatchResults(match);
      const home = match.actualHomeGoals ?? null;
      const away = match.actualAwayGoals ?? null;
      const total = home === null || away === null ? null : home + away;
      insertResult.run(predictionId, home, away, total, match.actualHomeShots ?? null, match.actualAwayShots ?? null,
        match.actualTotalShots ?? null, match.actualHomeShotsOnTarget ?? null, match.actualAwayShotsOnTarget ?? null,
        match.actualShotsOnTarget ?? null, results.goals, results.totalShots, results.shotsOnTarget,
        results.exactScoreline, results.combined,
        JSON.stringify({ source: 'legacy-localstorage', legacyMatchRecordId: recordId }), now);
    }
  }
}

function archiveEntries(db: Database, importId: number) {
  return new Map(db.prepare<[number], ArchivedEntry>(`
    SELECT id, storage_key, raw_value, kind, season_label, model_label, storage_key_encoding, raw_value_encoding
    FROM legacy_storage_entries WHERE import_id = ?
  `).all(importId).map((entry) => {
    const key = entry.storage_key_encoding === 'plain' ? entry.storage_key : JSON.parse(entry.storage_key) as string;
    const value = entry.raw_value_encoding === 'plain' ? entry.raw_value : JSON.parse(entry.raw_value) as string;
    return [key, { ...entry, storage_key: key, raw_value: value }];
  }));
}

function archiveDifference(entries: StorageEntry[], stored: Map<string, ArchivedEntry>): string | undefined {
  for (const entry of entries) {
    if (!stored.has(entry.key)) return `new storage key ${entry.key}`;
    if (stored.get(entry.key)?.raw_value !== entry.rawValue) return `changed storage key ${entry.key}`;
  }
  if (entries.length !== stored.size) {
    const expectedKeys = new Set(entries.map((entry) => entry.key));
    const missing = [...stored.keys()].find((key) => !expectedKeys.has(key));
    return `missing storage key ${missing}`;
  }
  return undefined;
}

function reconcileArchive(db: Database, entries: StorageEntry[], stored: Map<string, ArchivedEntry>) {
  const difference = archiveDifference(entries, stored);
  if (difference) throw new Error(`Archive reconciliation failed: ${difference}`);
  type ArchivedRow = { raw_json: string; row_index: number; mapping_issue: string | null };
  const storedMatches = db.prepare<[number], ArchivedRow & { mapped: number }>(`
    SELECT lm.raw_json, lm.row_index, lm.mapping_issue, p.id IS NOT NULL AS mapped
    FROM legacy_match_records lm LEFT JOIN predictions p ON p.legacy_match_record_id = lm.id
    WHERE lm.storage_entry_id = ? ORDER BY lm.row_index
  `);
  const storedProfiles = db.prepare<[number], ArchivedRow & { team: string | null; competition_label: string | null }>(`
    SELECT p.raw_json, p.row_index, p.mapping_issue, p.competition_label, t.name AS team
    FROM legacy_team_profiles p LEFT JOIN teams t ON t.id = p.team_id
    WHERE p.storage_entry_id = ? ORDER BY p.row_index
  `);
  return entries.map((entry) => {
    const saved = stored.get(entry.key)!;
    const matches = storedMatches.all(saved.id);
    const profiles = storedProfiles.all(saved.id);
    const archiveReason = entry.disposition === 'active' ? null : entry.reason ?? 'Inactive browser storage entry';
    if (saved.kind !== entry.kind || saved.season_label !== (entry.labels?.season ?? null) ||
        saved.model_label !== (entry.labels?.model ?? null) || matches.length !== (entry.matches?.length ?? 0) ||
        profiles.length !== (entry.profiles?.length ?? 0) ||
        matches.some((row, index) => {
          const expected = entry.matches![index];
          return row.row_index !== index || row.raw_json !== JSON.stringify(expected.raw) ||
            row.mapping_issue !== (expected.issue ?? archiveReason) || Boolean(row.mapped) === Boolean(row.mapping_issue);
        }) ||
        profiles.some((row, index) => {
          const expected = entry.profiles![index];
          const team = expected.issue || archiveReason ? null : identityLabel(expected.team!);
          return row.row_index !== index || row.raw_json !== JSON.stringify(expected.raw) ||
            row.competition_label !== (expected.competition ?? null) ||
            row.mapping_issue !== (expected.issue ?? archiveReason) ||
            (row.team === null ? null : identityLabel(row.team)) !== team;
        })) {
      throw new Error(`Archive reconciliation failed for ${entry.key}: row count, scope or contents differ`);
    }
    return {
      key: entry.key, kind: entry.kind, disposition: entry.disposition, reason: entry.reason,
      season: entry.labels?.season, model: entry.labels?.model, competition: entry.competition,
      archivedMatches: matches.length, mappedPredictions: matches.filter((row) => row.mapped).length,
      archivedProfiles: profiles.length, mappedProfiles: profiles.filter((row) => row.team !== null).length,
    };
  });
}

export function importLegacyBackup(db: Database, { backup, sha256 }: ValidatedBackup) {
  const { entries, collections, issues } = planBackup(backup.entries);
  const fixtures = collectFixtures(entries, issues);
  return db.transaction(() => {
    migrate(db);
    const imports = db.prepare<[], ExistingImport>('SELECT id, source_key, export_sha256 FROM legacy_imports').all();
    const sourceKey = `${backup.format}:${backup.sourceOrigin}`;
    const previous = imports[0];
    let importId: number;
    if (previous) {
      if (imports.length > 1 || previous.source_key !== sourceKey) {
        throw new Error('Import conflict: target already contains a different legacy source; use a separate database');
      }
      importId = previous.id;
      const difference = archiveDifference(entries, archiveEntries(db, importId));
      if (difference) {
        throw new Error(`Import conflict: target contains a different snapshot from this origin (${difference}); use a separate database`);
      }
    } else {
      const populated = db.prepare(`
        SELECT EXISTS (SELECT 1 FROM competitions UNION ALL SELECT 1 FROM teams UNION ALL SELECT 1 FROM models) AS populated
      `).pluck().get();
      if (populated) {
        throw new Error('Import conflict: target already contains football or model records; use an empty database');
      }
      const now = new Date().toISOString();
      importId = Number(db.prepare(`
        INSERT INTO legacy_imports (source_key, export_sha256, exported_at, imported_at) VALUES (?, ?, ?, ?)
      `).run(sourceKey, sha256, backup.exportedAt, now).lastInsertRowid);
      writeImport(db, importId, entries, fixtures, now);
      registerImportedCollections(db, importId);
    }
    const stored = archiveEntries(db, importId);
    const storageEntries = reconcileArchive(db, entries, stored);
    const reconciled = collections.map(({ season, model, entry }) => {
      const archived = entry ? stored.get(entry.key) : undefined;
      return { season, model, key: entry?.key, ...reconcileCollection(db, entry, archived?.id, archived?.raw_value) };
    });
    const fixtureCount = db.prepare(`
      SELECT COUNT(DISTINCT p.fixture_id)
      FROM predictions p JOIN legacy_match_records lm ON lm.id = p.legacy_match_record_id
      JOIN legacy_storage_entries e ON e.id = lm.storage_entry_id WHERE e.import_id = ?
    `).pluck().get(importId);
    if (fixtureCount !== fixtures.size) throw new Error('Reconciliation failed: shared fixture count differs');
    return {
      status: previous ? 'already-imported' : 'imported',
      sourceOrigin: backup.sourceOrigin, exportedAt: backup.exportedAt, sha256,
      importedSha256: previous?.export_sha256 ?? sha256,
      totals: {
        storageEntries: storageEntries.length, fixtures: fixtures.size,
        archivedMatchRows: storageEntries.reduce((sum, entry) => sum + entry.archivedMatches, 0),
        predictions: reconciled.reduce((sum, collection) => sum + collection.relational.count, 0),
        results: reconciled.reduce((sum, collection) => sum + collection.relational.count, 0),
        archivedProfileRows: storageEntries.reduce((sum, entry) => sum + entry.archivedProfiles, 0),
        mappedProfiles: storageEntries.reduce((sum, entry) => sum + entry.mappedProfiles, 0),
      },
      collections: reconciled, storageEntries, issues,
    };
  }).immediate();
}
