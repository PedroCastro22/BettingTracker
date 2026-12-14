import type { Database } from 'better-sqlite3';
import type { MatchPredictionResults, PredictionLine } from '../../src/types.ts';
import { scopeBindings } from './catalogue-repository.ts';
import type { Actuals, PredictionPayload, ResultSnapshot, Scope } from './contracts.ts';

type PredictionType = 'legacy' | 'prospective' | 'retrospective';
export type PredictionRow = {
  id: number; fixtureId: number; collectionId: number | null; collectionArchived: number | null;
  modelId: number | null; modelVersion: string | null; predictionType: PredictionType;
  generatedAt: string | null; inputCutoffAt: string | null; supersededAt: string | null;
  legacyId: string | null; legacyMatchRecordId: number | null; legacySeasonStatsApplied: number | null;
  recordedAt: string | null; replacesPredictionId: number | null; replacedByPredictionId: number | null; reason: string | null;
  competitionId: number; seasonId: number; seasonLabel: string; competition: string; date: string | null;
  homeTeamId: number; awayTeamId: number; homeTeam: string; awayTeam: string;
  predictedHomeGoals: number; predictedAwayGoals: number; notes: string | null;
  goalsDirection: PredictionLine['direction'] | null; goalsLine: number | null;
  shotsDirection: PredictionLine['direction'] | null; shotsLine: number | null;
  sotDirection: PredictionLine['direction'] | null; sotLine: number | null;
} & ResultRow;

type ResultRow = Actuals & MatchPredictionResults & {
  resultId: number | null; evaluatedAt: string; resultSupersededAt: string | null;
  verificationStatus: ResultSnapshot['verificationStatus']; provenanceJson: string | null;
};

const resultColumns = `
  r.id AS resultId, r.evaluated_at AS evaluatedAt, r.superseded_at AS resultSupersededAt,
  r.verification_status AS verificationStatus, r.actuals_provenance_json AS provenanceJson,
  r.actual_home_goals AS actualHomeGoals, r.actual_away_goals AS actualAwayGoals,
  r.actual_home_shots AS actualHomeShots, r.actual_away_shots AS actualAwayShots,
  r.actual_home_sot AS actualHomeShotsOnTarget, r.actual_away_sot AS actualAwayShotsOnTarget,
  r.actual_total_shots AS actualTotalShots, r.actual_total_sot AS actualShotsOnTarget,
  r.goals_result AS goals, r.shots_result AS totalShots, r.sot_result AS shotsOnTarget,
  r.exact_score_result AS exactScoreline, r.combined_result AS combined
`;
const predictionSelect = `
  SELECT p.id, p.fixture_id AS fixtureId, e.collection_id AS collectionId, tc.archived AS collectionArchived,
    p.model_id AS modelId, m.version AS modelVersion, p.prediction_type AS predictionType,
    p.generated_at AS generatedAt, p.input_cutoff_at AS inputCutoffAt, p.superseded_at AS supersededAt,
    p.legacy_id AS legacyId, p.legacy_match_record_id AS legacyMatchRecordId,
    json_extract(lm.raw_json, '$.seasonStatsApplied') AS legacySeasonStatsApplied, e.recorded_at AS recordedAt,
    e.replaces_prediction_id AS replacesPredictionId, successor.prediction_id AS replacedByPredictionId, e.reason,
    c.id AS competitionId, s.id AS seasonId, s.name AS seasonLabel, c.name AS competition,
    COALESCE(f.legacy_date, substr(f.kickoff_at, 1, 10)) AS date,
    h.id AS homeTeamId, a.id AS awayTeamId, h.name AS homeTeam, a.name AS awayTeam,
    p.predicted_home_goals AS predictedHomeGoals, p.predicted_away_goals AS predictedAwayGoals, p.notes,
    p.goals_direction AS goalsDirection, p.goals_line AS goalsLine,
    p.shots_direction AS shotsDirection, p.shots_line AS shotsLine, p.sot_direction AS sotDirection, p.sot_line AS sotLine,
    ` + resultColumns + `
  FROM predictions p JOIN fixtures f ON f.id = p.fixture_id JOIN seasons s ON s.id = f.season_id
  JOIN competitions c ON c.id = s.competition_id JOIN teams h ON h.id = f.home_team_id JOIN teams a ON a.id = f.away_team_id
  LEFT JOIN tracker_prediction_entries e ON e.prediction_id = p.id
  LEFT JOIN tracker_collections tc ON tc.id = e.collection_id
  LEFT JOIN tracker_prediction_entries successor ON successor.replaces_prediction_id = p.id
  LEFT JOIN models m ON m.id = p.model_id
  LEFT JOIN legacy_match_records lm ON lm.id = p.legacy_match_record_id
  LEFT JOIN prediction_results r ON r.prediction_id = p.id AND r.superseded_at IS NULL
`;

function predictionLine(direction: PredictionLine['direction'] | null, value: number | null) {
  return direction === null || value === null ? null : { direction, value };
}

export function payload(row: PredictionRow): PredictionPayload {
  return {
    predictedHomeGoals: row.predictedHomeGoals, predictedAwayGoals: row.predictedAwayGoals,
    predictedTotalGoalsLine: predictionLine(row.goalsDirection, row.goalsLine),
    predictedTotalShotsLine: predictionLine(row.shotsDirection, row.shotsLine),
    predictedShotsOnTargetLine: predictionLine(row.sotDirection, row.sotLine),
    notes: row.notes,
  };
}

export function snapshot(row: ResultRow): ResultSnapshot | null {
  if (row.resultId === null) return null;
  return {
    id: row.resultId, evaluatedAt: row.evaluatedAt, supersededAt: row.resultSupersededAt,
    verificationStatus: row.verificationStatus, provenance: row.provenanceJson === null ? null : JSON.parse(row.provenanceJson),
    actuals: {
      actualHomeGoals: row.actualHomeGoals, actualAwayGoals: row.actualAwayGoals,
      actualHomeShots: row.actualHomeShots, actualAwayShots: row.actualAwayShots,
      actualHomeShotsOnTarget: row.actualHomeShotsOnTarget, actualAwayShotsOnTarget: row.actualAwayShotsOnTarget,
      actualTotalShots: row.actualTotalShots, actualShotsOnTarget: row.actualShotsOnTarget,
    },
    outcomes: {
      goals: row.goals, totalShots: row.totalShots, shotsOnTarget: row.shotsOnTarget,
      exactScoreline: row.exactScoreline, combined: row.combined,
    },
  };
}

export function predictionRepository(db: Database) {
  return {
    list: (filters: Scope, fixtureId: number | undefined, includeInactive: boolean) => db.prepare<
      ReturnType<typeof scopeBindings> & { fixtureId: number | null; includeInactive: number }, PredictionRow
    >(predictionSelect + `
      WHERE (@competitionId IS NULL OR c.id = @competitionId) AND (@seasonId IS NULL OR s.id = @seasonId)
        AND (@seasonLabel IS NULL OR s.name = @seasonLabel) AND (@collectionId IS NULL OR e.collection_id = @collectionId)
        AND (@modelId IS NULL OR p.model_id = @modelId) AND (@fixtureId IS NULL OR f.id = @fixtureId)
        AND (@includeInactive OR (p.superseded_at IS NULL AND COALESCE(tc.archived, 0) = 0))
      ORDER BY date DESC, p.id
    `).all({ ...scopeBindings(filters), fixtureId: fixtureId ?? null, includeInactive: Number(includeInactive) }),
    get: (id: number) => db.prepare<[number], PredictionRow>(predictionSelect + ' WHERE p.id = ?').get(id),
    history: (predictionId: number) => db.prepare<[number], ResultRow>(
      'SELECT ' + resultColumns + ' FROM prediction_results r WHERE r.prediction_id = ? ORDER BY r.id',
    ).all(predictionId).map((row) => snapshot(row)!),
    insert: (fixtureId: number, modelId: number | null, input: PredictionPayload) => Number(db.prepare(`
      INSERT INTO predictions (
        fixture_id, model_id, predicted_home_goals, predicted_away_goals, notes, prediction_type,
        goals_direction, goals_line, shots_direction, shots_line, sot_direction, sot_line
      ) VALUES (?, ?, ?, ?, ?, 'legacy', ?, ?, ?, ?, ?, ?)
    `).run(fixtureId, modelId, input.predictedHomeGoals, input.predictedAwayGoals, input.notes,
      input.predictedTotalGoalsLine?.direction ?? null, input.predictedTotalGoalsLine?.value ?? null,
      input.predictedTotalShotsLine?.direction ?? null, input.predictedTotalShotsLine?.value ?? null,
      input.predictedShotsOnTargetLine?.direction ?? null, input.predictedShotsOnTargetLine?.value ?? null).lastInsertRowid),
    attach: (id: number, collectionId: number, now: string, replacesId: number | null, reason: string | null) => {
      db.prepare(`
        INSERT INTO tracker_prediction_entries (prediction_id, collection_id, recorded_at, replaces_prediction_id, reason)
        VALUES (?, ?, ?, ?, ?)
      `).run(id, collectionId, now, replacesId, reason);
    },
    retire: (id: number, now: string) => db.prepare(
      'UPDATE predictions SET superseded_at = ? WHERE id = ? AND superseded_at IS NULL').run(now, id),
    hasOfficialSelection: (id: number) => Boolean(db.prepare(
      'SELECT 1 FROM official_predictions WHERE prediction_id = ? AND superseded_at IS NULL').get(id)),
    retireResult: (id: number, now: string) => db.prepare(
      'UPDATE prediction_results SET superseded_at = ? WHERE id = ? AND superseded_at IS NULL').run(now, id),
    insertResult: (id: number, actuals: Actuals, outcomes: MatchPredictionResults, provenance: object,
      now: string, verificationStatus: ResultSnapshot['verificationStatus']) => {
      const { actualHomeGoals: home, actualAwayGoals: away } = actuals;
      const totalGoals = home === null || away === null ? null : home + away;
      db.prepare(`
        INSERT INTO prediction_results (prediction_id, actual_home_goals, actual_away_goals, actual_total_goals,
          actual_home_shots, actual_away_shots, actual_total_shots, actual_home_sot, actual_away_sot, actual_total_sot,
          goals_result, shots_result, sot_result, exact_score_result, combined_result, verification_status,
          actuals_provenance_json, evaluated_at)
        VALUES (@id, @actualHomeGoals, @actualAwayGoals, @totalGoals, @actualHomeShots, @actualAwayShots, @actualTotalShots,
          @actualHomeShotsOnTarget, @actualAwayShotsOnTarget, @actualShotsOnTarget, @goals, @totalShots, @shotsOnTarget,
          @exactScoreline, @combined, @verificationStatus, @provenance, @now)
      `).run({ ...actuals, ...outcomes, id, totalGoals, verificationStatus, provenance: JSON.stringify(provenance), now });
    },
  };
}
