import { isDeepStrictEqual } from 'node:util';
import type { Database } from 'better-sqlite3';
import type { Match } from '../../src/types.ts';
import { calculateMatchResults } from '../../src/utils/predictions.ts';
import { accuracy } from '../accuracy.ts';
import { catalogueService, required } from './catalogue-service.ts';
import { actualFields, type Actuals, type FixtureSelection, type PredictionCreate, type PredictionPayload,
  type PredictionRevision, type ResultInput, type Scope } from './contracts.ts';
import { payload, predictionRepository, snapshot, type PredictionRow } from './prediction-repository.ts';
import { ApiError } from './validation.ts';

const emptyActuals = Object.fromEntries(actualFields.map((field) => [field, null])) as Actuals;

function asMatch(row: PredictionRow, prediction = payload(row), actuals = snapshot(row)?.actuals ?? emptyActuals): Match {
  return {
    id: String(row.id), date: row.date ?? '', competition: row.competition, homeTeam: row.homeTeam, awayTeam: row.awayTeam,
    predictedHomeGoals: prediction.predictedHomeGoals, predictedAwayGoals: prediction.predictedAwayGoals,
    notes: prediction.notes ?? undefined,
    predictedTotalGoalsLine: prediction.predictedTotalGoalsLine ?? undefined,
    predictedTotalShotsLine: prediction.predictedTotalShotsLine ?? undefined,
    predictedShotsOnTargetLine: prediction.predictedShotsOnTargetLine ?? undefined,
    ...Object.fromEntries(actualFields.map((field) => [field, actuals[field] ?? undefined])),
  };
}

function status(row: PredictionRow) {
  if (row.supersededAt === null) return 'active';
  if (row.replacedByPredictionId !== null || row.collectionId === null) return 'superseded';
  return 'removed';
}

function view(row: PredictionRow) {
  const result = snapshot(row);
  return {
    id: row.id, fixtureId: row.fixtureId, competitionId: row.competitionId, seasonId: row.seasonId,
    seasonLabel: row.seasonLabel, date: row.date, competition: row.competition,
    homeTeamId: row.homeTeamId, awayTeamId: row.awayTeamId, homeTeam: row.homeTeam, awayTeam: row.awayTeam,
    collectionId: row.collectionId, collectionArchived: Boolean(row.collectionArchived),
    modelId: row.modelId, modelVersion: row.modelVersion, predictionType: row.predictionType,
    status: status(row), supersededAt: row.supersededAt, generatedAt: row.generatedAt, inputCutoffAt: row.inputCutoffAt,
    provenance: {
      source: row.recordedAt !== null ? 'manual' : row.legacyMatchRecordId !== null ? 'legacy-localstorage' : 'external',
      recordedAt: row.recordedAt, legacyId: row.legacyId, legacyMatchRecordId: row.legacyMatchRecordId,
      legacySeasonStatsApplied: row.legacySeasonStatsApplied === null ? null : Boolean(row.legacySeasonStatsApplied),
      replacesPredictionId: row.replacesPredictionId, replacedByPredictionId: row.replacedByPredictionId, reason: row.reason,
    },
    prediction: payload(row), result, outcomes: result?.outcomes ?? calculateMatchResults(asMatch(row)),
  };
}

export function predictionService(db: Database) {
  const repo = predictionRepository(db);
  const catalogue = catalogueService(db);
  const get = (id: number) => required(repo.get(id), 'Prediction');

  function writable(row: PredictionRow) {
    if (row.collectionId === null || row.predictionType !== 'legacy' || repo.hasOfficialSelection(row.id)) {
      throw new ApiError(409, 'Only non-official tracker predictions can be edited');
    }
    if (row.supersededAt !== null || row.collectionArchived) throw new ApiError(409, 'Prediction is inactive');
    return row.collectionId;
  }

  function selectFixture(selection: FixtureSelection, now: string) {
    return 'fixtureId' in selection ? catalogue.fixture(selection.fixtureId) : catalogue.insertFixture(selection.fixture, now);
  }

  function validateScope(collectionId: number, season: string) {
    const collection = catalogue.collection(collectionId);
    if (collection.archived) throw new ApiError(409, 'Collection is archived');
    if (collection.seasonLabel !== season) throw new ApiError(400, 'Fixture season does not match the collection');
    return collection;
  }

  function appendResult(row: PredictionRow, actuals: Actuals, provenance: object, now: string,
    verificationStatus: 'unverified' | 'needs_review' | 'verified' = 'unverified') {
    repo.insertResult(row.id, actuals, calculateMatchResults(asMatch(row, payload(row), actuals)), provenance, now, verificationStatus);
  }

  function assertExpectedResult(row: PredictionRow, expectedId: number | null) {
    if (row.resultId !== expectedId) throw new ApiError(409, 'Result has changed; reload before editing');
  }

  function updateResult(row: PredictionRow, input: ResultInput, now: string) {
    assertExpectedResult(row, input.expectedResultId);
    const previous = snapshot(row);
    if (previous && isDeepStrictEqual(previous.actuals, input.actuals)) return false;
    if (previous) {
      if (previous.evaluatedAt > now) throw new ApiError(409, 'Server time predates the current result');
      repo.retireResult(previous.id, now);
    }
    appendResult(row, input.actuals, { source: 'manual', reason: input.reason, previousResultId: row.resultId }, now);
    return previous === null;
  }

  return {
    list: (filters: Scope, fixtureId: number | undefined, includeInactive: boolean) =>
      repo.list(filters, fixtureId, includeInactive).map(view),
    get: (id: number) => view(get(id)),
    results: (id: number) => db.transaction(() => {
      get(id);
      return repo.history(id);
    })(),
    create: (input: PredictionCreate) => db.transaction(() => {
      const now = new Date().toISOString();
      const fixture = selectFixture(input, now);
      const collection = validateScope(input.collectionId, fixture.seasonLabel);
      const id = repo.insert(fixture.id, collection.modelId, input.prediction);
      repo.attach(id, collection.id, now, null, null);
      if (input.actuals) appendResult(get(id), input.actuals, { source: 'manual', reason: 'Entered with prediction' }, now);
      return view(get(id));
    }).immediate(),
    revise: (id: number, input: PredictionRevision) => db.transaction(() => {
      const row = get(id);
      const collectionId = writable(row);
      const now = new Date().toISOString();
      const fixture = input.fixtureSelection ? selectFixture(input.fixtureSelection, now) : catalogue.fixture(row.fixtureId);
      const collection = validateScope(collectionId, fixture.seasonLabel);
      const prediction = { ...payload(row), ...input.prediction };
      if (fixture.id === row.fixtureId && isDeepStrictEqual(payload(row), prediction)) {
        if (input.result) updateResult(row, { ...input.result, reason: input.reason }, now);
        return view(get(id));
      }
      if (input.result) assertExpectedResult(row, input.result.expectedResultId);
      if (row.recordedAt !== null && row.recordedAt > now) throw new ApiError(409, 'Server time predates the current prediction');
      const replacementId = repo.insert(fixture.id, collection.modelId, prediction);
      repo.retire(id, now);
      repo.attach(replacementId, collectionId, now, id, input.reason);
      const previous = snapshot(row);
      if (input.result) {
        appendResult(get(replacementId), input.result.actuals,
          { source: 'manual', reason: input.reason, previousResultId: row.resultId }, now);
      } else if (previous && fixture.id === row.fixtureId) {
        appendResult(get(replacementId), previous.actuals, { source: 'prediction-revision', previousResultId: previous.id },
          now, previous.verificationStatus);
      }
      return view(get(replacementId));
    }).immediate(),
    remove: (id: number) => db.transaction(() => {
      const row = get(id);
      if (status(row) === 'removed') return view(row);
      writable(row);
      const now = new Date().toISOString();
      if (row.recordedAt !== null && row.recordedAt > now) throw new ApiError(409, 'Server time predates the current prediction');
      repo.retire(id, now);
      return view(get(id));
    }).immediate(),
    putResult: (id: number, input: ResultInput) => db.transaction(() => {
      const row = get(id);
      writable(row);
      const created = updateResult(row, input, new Date().toISOString());
      return { created, data: view(get(id)) };
    }).immediate(),
    accuracy: (filters: Scope) => db.transaction(() => {
      const groups = new Map<string, {
        collectionId: number | null; modelId: number | null; seasonId: number | null;
        predictionType: PredictionRow['predictionType']; matches: Match[];
      }>();
      const collections = catalogue.collections(filters, false);
      for (const { id, modelId } of collections) {
        groups.set('collection-' + id, { collectionId: id, modelId, seasonId: null, predictionType: 'legacy', matches: [] });
      }
      for (const row of repo.list(filters, undefined, false)) {
        const key = row.collectionId !== null ? 'collection-' + row.collectionId
          : JSON.stringify([row.seasonId, row.modelId, row.predictionType]);
        const group = groups.get(key) ?? {
          collectionId: row.collectionId, modelId: row.modelId, seasonId: row.seasonId,
          predictionType: row.predictionType, matches: [],
        };
        group.matches.push(asMatch(row));
        groups.set(key, group);
      }
      return {
        collections,
        groups: [...groups.values()].map(({ matches, ...identity }) =>
          ({ ...identity, count: matches.length, accuracy: accuracy(matches) })),
      };
    })(),
  };
}
