import express from 'express';
import type { ErrorRequestHandler, Request } from 'express';
import type { Database } from 'better-sqlite3';
import { catalogueService, collectionView, fixtureView } from './catalogue-service.ts';
import type { Scope } from './contracts.ts';
import { predictionService } from './prediction-service.ts';
import { actuals, ApiError, bool, fixture, fixtureSelection, flag, id, label, nullableId, object, pathId,
  prediction, profileTeams, scope } from './validation.ts';

const competitionScope = ['competitionId'] as const;
const teamScope = ['competitionId', 'seasonId'] as const;
const seasonScope = ['competitionId', 'seasonLabel'] as const;
const fullScope: (keyof Scope)[] = ['competitionId', 'seasonId', 'seasonLabel', 'collectionId', 'modelId'];

function body(request: Request, fields: string[]) {
  if (!request.is('application/json')) throw new ApiError(400, 'Content-Type must be application/json');
  return object(request.body as unknown, fields);
}

const errorHandler: ErrorRequestHandler = (error: unknown, _request, response, next) => {
  if (response.headersSent) return next(error);
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: { message: error.message } });
  } else if (error && typeof error === 'object' && 'type' in error &&
    ['entity.parse.failed', 'entity.too.large', 'charset.unsupported', 'encoding.unsupported'].includes(String(error.type))) {
    response.status(400).json({ error: { message: 'Invalid or oversized JSON request' } });
  } else {
    response.status(500).json({ error: { message: 'Unexpected server failure' } });
  }
};

export function trackerRouter(db: Database) {
  const router = express.Router();
  const catalogue = catalogueService(db);
  const predictions = predictionService(db);

  router.use((request, response, next) => {
    const host = request.get('host');
    const origin = request.get('origin');
    if (!host || !/^(?:127\.0\.0\.1|localhost)(?::[1-9][0-9]{0,4})?$/i.test(host) ||
      (origin !== undefined && origin !== 'http://' + host)) {
      throw new ApiError(400, 'Use a local, same-origin API address');
    }
    response.set('Cache-Control', 'no-store');
    next();
  });
  router.use(express.json({ limit: '1mb' }));

  router.get('/competitions', (_request, response) => response.json({ data: catalogue.competitions() }));
  router.post('/competitions', (request, response) => {
    const input = body(request, ['name']);
    response.status(201).json({ data: catalogue.createCompetition(label(input.name, 'name')) });
  });

  router.get('/seasons', (request, response) =>
    response.json({ data: catalogue.seasons(scope(request.query, seasonScope)) }));
  router.post('/seasons', (request, response) => {
    const input = body(request, ['competitionId', 'name']);
    response.status(201).json({ data: catalogue.createSeason(id(input.competitionId, 'competitionId'), label(input.name, 'name')) });
  });
  router.get('/teams', (request, response) =>
    response.json({ data: catalogue.teams(scope(request.query, teamScope)) }));
  router.post('/seasons/:id/teams', (request, response) => {
    const input = body(request, ['teamId', 'name']);
    if (('teamId' in input) === ('name' in input)) throw new ApiError(400, 'Supply either teamId or name');
    const selection = 'teamId' in input ? { teamId: id(input.teamId, 'teamId') } : { name: label(input.name, 'name') };
    const { data, created } = catalogue.addTeam(pathId(request.params.id, 'seasonId'), selection);
    response.status(created ? 201 : 200).json({ data });
  });

  router.get('/models', (_request, response) => response.json({ data: catalogue.models() }));
  router.get('/collections', (request, response) => {
    const filters = scope(request.query, fullScope, ['includeArchived']);
    response.json({ data: catalogue.collections(filters, flag(request.query.includeArchived, 'includeArchived')) });
  });
  router.post('/collections', (request, response) => {
    const input = body(request, ['seasonLabel', 'modelLabel', 'modelId']);
    const data = catalogue.createCollection({
      seasonLabel: label(input.seasonLabel, 'seasonLabel'), modelLabel: label(input.modelLabel, 'modelLabel'),
      modelId: input.modelId === undefined ? null : nullableId(input.modelId, 'modelId'),
    });
    response.location('/api/collections/' + data.id).status(201).json({ data });
  });
  router.get('/collections/:id', (request, response) =>
    response.json({ data: collectionView(catalogue.collection(pathId(request.params.id, 'collectionId'))) }));
  router.patch('/collections/:id', (request, response) => {
    const input = body(request, ['archived']);
    response.json({ data: catalogue.archiveCollection(pathId(request.params.id, 'collectionId'), bool(input.archived, 'archived')) });
  });

  router.get('/fixtures', (request, response) =>
    response.json({ data: catalogue.fixtures(scope(request.query, fullScope)) }));
  router.get('/fixtures/:id', (request, response) =>
    response.json({ data: fixtureView(catalogue.fixture(pathId(request.params.id, 'fixtureId'))) }));
  router.post('/fixtures', (request, response) => {
    const data = catalogue.createFixture(fixture(request.is('application/json') ? request.body : undefined));
    response.location('/api/fixtures/' + data.id).status(201).json({ data });
  });

  router.get('/predictions', (request, response) => {
    const filters = scope(request.query, fullScope, ['fixtureId', 'includeInactive']);
    const fixtureId = request.query.fixtureId === undefined ? undefined : pathId(request.query.fixtureId, 'fixtureId');
    response.json({ data: predictions.list(filters, fixtureId, flag(request.query.includeInactive, 'includeInactive')) });
  });
  router.post('/predictions', (request, response) => {
    const input = body(request, ['fixtureId', 'fixture', 'collectionId', 'prediction', 'actuals']);
    const data = predictions.create({
      ...fixtureSelection(input), collectionId: id(input.collectionId, 'collectionId'), prediction: prediction(input.prediction),
      actuals: input.actuals === undefined ? undefined : actuals(input.actuals),
    });
    response.location('/api/predictions/' + data.id).status(201).json({ data });
  });
  router.get('/predictions/:id', (request, response) =>
    response.json({ data: predictions.get(pathId(request.params.id, 'predictionId')) }));
  router.patch('/predictions/:id', (request, response) => {
    const input = body(request, ['fixtureId', 'fixture', 'prediction', 'reason', 'result']);
    const selection = fixtureSelection(input, true);
    const result = 'result' in input ? object(input.result, ['expectedResultId', 'actuals'], 'result') : undefined;
    if (input.prediction === undefined && !result && !selection) throw new ApiError(400, 'Supply an edit');
    const data = predictions.revise(pathId(request.params.id, 'predictionId'), {
      fixtureSelection: selection, prediction: input.prediction === undefined ? {} : prediction(input.prediction, true),
      reason: label(input.reason, 'reason'),
      result: result && { expectedResultId: nullableId(result.expectedResultId, 'expectedResultId'), actuals: actuals(result.actuals) },
    });
    response.json({ data });
  });
  router.delete('/predictions/:id', (request, response) =>
    response.json({ data: predictions.remove(pathId(request.params.id, 'predictionId')) }));
  router.get('/predictions/:id/results', (request, response) =>
    response.json({ data: predictions.results(pathId(request.params.id, 'predictionId')) }));
  router.put('/predictions/:id/result', (request, response) => {
    const input = body(request, ['actuals', 'reason', 'expectedResultId']);
    const { data, created } = predictions.putResult(pathId(request.params.id, 'predictionId'), {
      actuals: actuals(input.actuals), reason: label(input.reason, 'reason'),
      expectedResultId: nullableId(input.expectedResultId, 'expectedResultId'),
    });
    response.status(created ? 201 : 200).json({ data });
  });

  router.get('/team-profiles', (request, response) =>
    response.json({ data: catalogue.profiles(scope(request.query, competitionScope).competitionId) }));
  router.put('/team-profiles/:id', (request, response) => {
    const input = body(request, ['teams', 'reason', 'expectedRevisionId']);
    const data = catalogue.replaceProfiles(pathId(request.params.id, 'competitionId'), {
      teams: profileTeams(input.teams), reason: label(input.reason, 'reason'),
      expectedRevisionId: nullableId(input.expectedRevisionId, 'expectedRevisionId'),
    });
    response.json({ data });
  });
  router.get('/accuracy', (request, response) =>
    response.json({ data: predictions.accuracy(scope(request.query, fullScope)) }));

  router.use((_request, _response, next) => next(new ApiError(404, 'API route not found')));
  router.use(errorHandler);
  return router;
}
