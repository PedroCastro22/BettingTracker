import { isDeepStrictEqual } from 'node:util';
import type { Database } from 'better-sqlite3';
import { parseStoredMatches } from '../../src/storage.ts';
import type { Match, MatchPredictionResults, PredictionLine } from '../../src/types.ts';
import { calculateAccuracy, calculateMatchResults } from '../../src/utils/predictions.ts';
import type { StorageEntry } from './legacy-backup.ts';
import { identityLabel } from './legacy-records.ts';

type Metric = keyof MatchPredictionResults;
const metrics: Metric[] = ['goals', 'totalShots', 'shotsOnTarget', 'exactScoreline', 'combined'];

function accuracy(matches: Match[]) {
  const outcomes = matches.map(calculateMatchResults);
  return Object.fromEntries(metrics.map((metric) => {
    const { wins, total, percentage } = calculateAccuracy(matches, (results) => results[metric]);
    return [metric, {
      wins, losses: total - wins, settled: total, percentage,
      pending: outcomes.filter((result) => result[metric] === 'pending').length,
      notSelected: outcomes.filter((result) => result[metric] === 'not-selected').length,
    }];
  }));
}

type StoredMatch = {
  row_index: number;
  prediction_id: number | null;
  prediction_type: string;
  evaluated_at: string | null;
  legacy_id: string;
  date: string;
  season: string;
  competition: string;
  homeTeam: string;
  awayTeam: string;
  predictedHomeGoals: number;
  predictedAwayGoals: number;
  notes: string | null;
  goals_direction: PredictionLine['direction'] | null;
  goals_line: number;
  shots_direction: PredictionLine['direction'] | null;
  shots_line: number;
  sot_direction: PredictionLine['direction'] | null;
  sot_line: number;
  actualHomeGoals: number | null;
  actualAwayGoals: number | null;
  actualTotalGoals: number | null;
  actualHomeShots: number | null;
  actualAwayShots: number | null;
  actualTotalShots: number | null;
  actualHomeShotsOnTarget: number | null;
  actualAwayShotsOnTarget: number | null;
  actualShotsOnTarget: number | null;
  goals: string;
  totalShots: string;
  shotsOnTarget: string;
  exactScoreline: string;
  combined: string;
};

function readMatches(db: Database, entryId: number): StoredMatch[] {
  return db.prepare<[number], StoredMatch>(`
    SELECT lm.row_index, p.id AS prediction_id, p.prediction_type, r.evaluated_at, p.legacy_id,
      f.legacy_date AS date, s.name AS season, c.name AS competition, h.name AS homeTeam, a.name AS awayTeam,
      p.predicted_home_goals AS predictedHomeGoals, p.predicted_away_goals AS predictedAwayGoals, p.notes,
      p.goals_direction, p.goals_line, p.shots_direction, p.shots_line, p.sot_direction, p.sot_line,
      r.actual_home_goals AS actualHomeGoals, r.actual_away_goals AS actualAwayGoals,
      r.actual_total_goals AS actualTotalGoals, r.actual_home_shots AS actualHomeShots,
      r.actual_away_shots AS actualAwayShots, r.actual_total_shots AS actualTotalShots,
      r.actual_home_sot AS actualHomeShotsOnTarget, r.actual_away_sot AS actualAwayShotsOnTarget,
      r.actual_total_sot AS actualShotsOnTarget, r.goals_result AS goals, r.shots_result AS totalShots,
      r.sot_result AS shotsOnTarget, r.exact_score_result AS exactScoreline, r.combined_result AS combined
    FROM legacy_match_records lm
    LEFT JOIN predictions p ON p.legacy_match_record_id = lm.id
    LEFT JOIN prediction_results r ON r.prediction_id = p.id AND r.superseded_at IS NULL
    LEFT JOIN fixtures f ON f.id = p.fixture_id
    LEFT JOIN seasons s ON s.id = f.season_id
    LEFT JOIN competitions c ON c.id = s.competition_id
    LEFT JOIN teams h ON h.id = f.home_team_id
    LEFT JOIN teams a ON a.id = f.away_team_id
    WHERE lm.storage_entry_id = ?
    ORDER BY lm.row_index
  `).all(entryId);
}

function line(direction: PredictionLine['direction'] | null, value: number): PredictionLine | undefined {
  return direction === null ? undefined : { direction, value };
}

function settlementFields(match: Match) {
  return {
    predictedHomeGoals: match.predictedHomeGoals, predictedAwayGoals: match.predictedAwayGoals,
    notes: match.notes ?? undefined,
    predictedTotalGoalsLine: match.predictedTotalGoalsLine
      ? line(match.predictedTotalGoalsLine.direction, match.predictedTotalGoalsLine.value) : undefined,
    predictedTotalShotsLine: match.predictedTotalShotsLine
      ? line(match.predictedTotalShotsLine.direction, match.predictedTotalShotsLine.value) : undefined,
    predictedShotsOnTargetLine: match.predictedShotsOnTargetLine
      ? line(match.predictedShotsOnTargetLine.direction, match.predictedShotsOnTargetLine.value) : undefined,
    actualHomeGoals: match.actualHomeGoals ?? undefined, actualAwayGoals: match.actualAwayGoals ?? undefined,
    actualHomeShots: match.actualHomeShots ?? undefined, actualAwayShots: match.actualAwayShots ?? undefined,
    actualTotalShots: match.actualTotalShots ?? undefined, actualShotsOnTarget: match.actualShotsOnTarget ?? undefined,
    actualHomeShotsOnTarget: match.actualHomeShotsOnTarget ?? undefined,
    actualAwayShotsOnTarget: match.actualAwayShotsOnTarget ?? undefined,
  };
}

function readPrediction(row: StoredMatch): Match {
  return {
    id: row.legacy_id, date: row.date, competition: row.competition, homeTeam: row.homeTeam, awayTeam: row.awayTeam,
    predictedHomeGoals: row.predictedHomeGoals, predictedAwayGoals: row.predictedAwayGoals, notes: row.notes ?? undefined,
    predictedTotalGoalsLine: line(row.goals_direction, row.goals_line),
    predictedTotalShotsLine: line(row.shots_direction, row.shots_line),
    predictedShotsOnTargetLine: line(row.sot_direction, row.sot_line),
    actualHomeGoals: row.actualHomeGoals ?? undefined, actualAwayGoals: row.actualAwayGoals ?? undefined,
    actualHomeShots: row.actualHomeShots ?? undefined, actualAwayShots: row.actualAwayShots ?? undefined,
    actualTotalShots: row.actualTotalShots ?? undefined, actualShotsOnTarget: row.actualShotsOnTarget ?? undefined,
    actualHomeShotsOnTarget: row.actualHomeShotsOnTarget ?? undefined,
    actualAwayShotsOnTarget: row.actualAwayShotsOnTarget ?? undefined,
  };
}

export function reconcileCollection(db: Database, entry?: StorageEntry, entryId?: number, raw?: string) {
  const source: Match[] = [];
  const database: Match[] = [];
  const mapped: Match[] = [];
  if (entry && entryId !== undefined) {
    const stored = readMatches(db, entryId);
    const archived = parseStoredMatches(raw ?? null);
    if (!archived || stored.length !== entry.matches?.length || archived.length !== stored.length) {
      throw new Error(`Reconciliation failed for ${entry.key}: prediction record count changed`);
    }
    for (const [index, planned] of entry.matches.entries()) {
      const expected = planned.match!;
      const row = stored[index];
      source.push(expected);
      if (planned.issue) {
        if (row.prediction_id !== null) {
          throw new Error(`Reconciliation failed for ${entry.key} row ${index}: unresolved record was mapped`);
        }
        database.push(archived[index]);
        continue;
      }
      const actual = readPrediction(row);
      const outcomes = calculateMatchResults(actual);
      const totalGoals = actual.actualHomeGoals == null || actual.actualAwayGoals == null
        ? null : actual.actualHomeGoals + actual.actualAwayGoals;
      if (row.row_index !== index || row.prediction_id === null || row.prediction_type !== 'legacy' ||
          row.evaluated_at === null || row.season !== entry.labels?.season || row.actualTotalGoals !== totalGoals ||
          actual.id !== expected.id || actual.date !== expected.date ||
          !['competition', 'homeTeam', 'awayTeam'].every((key) => {
            const field = key as 'competition' | 'homeTeam' | 'awayTeam';
            return identityLabel(actual[field]) === identityLabel(expected[field]);
          }) ||
          !isDeepStrictEqual(settlementFields(actual), settlementFields(expected)) ||
          metrics.some((metric) => row[metric] !== outcomes[metric])) {
        throw new Error(`Reconciliation failed for ${entry.key} row ${index}: stored prediction or settlement differs`);
      }
      database.push(actual);
      mapped.push(actual);
    }
  }
  const sourceAccuracy = accuracy(source);
  const databaseAccuracy = accuracy(database);
  if (source.length !== database.length || !isDeepStrictEqual(sourceAccuracy, databaseAccuracy)) {
    throw new Error(`Accuracy reconciliation failed for ${entry?.key ?? 'empty collection'}`);
  }
  return {
    source: { count: source.length, accuracy: sourceAccuracy },
    database: { count: database.length, accuracy: databaseAccuracy },
    relational: { count: mapped.length, accuracy: accuracy(mapped) },
    archiveOnly: database.length - mapped.length,
  };
}
