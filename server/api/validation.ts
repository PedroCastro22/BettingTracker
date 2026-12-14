import type { OptaMetricSet, PredictionLine } from '../../src/types.ts';
import { isObject, storageTextEncoding } from '../database/legacy-records.ts';
import { actualFields, type Actuals, type FixtureInput, type FixtureSelection, type PredictionPayload, type Scope } from './contracts.ts';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function object(value: unknown, fields: readonly string[], name = 'body'): Record<string, unknown> {
  if (!isObject(value)) throw new ApiError(400, name + ' must be an object');
  if (Object.keys(value).some((key) => !fields.includes(key))) {
    throw new ApiError(400, name + ' contains an unknown field');
  }
  return value;
}

export function id(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) {
    throw new ApiError(400, name + ' must be a positive integer');
  }
  return value;
}

export function pathId(value: unknown, name: string): number {
  return id(typeof value === 'string' && /^[1-9][0-9]*$/.test(value) ? Number(value) : undefined, name);
}

export function nullableId(value: unknown, name: string): number | null {
  return value === null ? null : id(value, name);
}

export function label(value: unknown, name: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 200 || storageTextEncoding(value) !== 'plain') {
    throw new ApiError(400, name + ' must be nonempty text up to 200 characters');
  }
  return value.trim();
}

function notes(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value !== 'string' || value.length > 10000 || storageTextEncoding(value) !== 'plain') {
    throw new ApiError(400, 'notes must be text up to 10000 characters or null');
  }
  return value;
}

export function bool(value: unknown, name: string): boolean {
  if (typeof value !== 'boolean') throw new ApiError(400, name + ' must be a boolean');
  return value;
}

function count(value: unknown, name: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ApiError(400, name + ' must be a non-negative safe integer');
  }
  return value;
}

function number(value: unknown, name: string, signed = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || (!signed && value < 0)) {
    throw new ApiError(400, name + ' must be a finite ' + (signed ? 'number' : 'non-negative number'));
  }
  return value;
}

function timestamp(value: unknown): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value || value.startsWith('0000')) {
    throw new ApiError(400, 'Expected a valid UTC timestamp with milliseconds');
  }
  return value;
}

export function fixture(value: unknown): FixtureInput {
  const body = object(value, ['seasonId', 'homeTeamId', 'awayTeamId', 'date', 'kickoffAt'], 'fixture');
  const homeTeamId = id(body.homeTeamId, 'homeTeamId');
  const awayTeamId = id(body.awayTeamId, 'awayTeamId');
  if (homeTeamId === awayTeamId) throw new ApiError(400, 'Home and away teams must differ');
  if (typeof body.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(body.date)) {
    throw new ApiError(400, 'date must be a calendar date in YYYY-MM-DD format');
  }
  timestamp(body.date + 'T00:00:00.000Z');
  const kickoffAt = body.kickoffAt == null ? null : timestamp(body.kickoffAt);
  if (kickoffAt !== null && kickoffAt.slice(0, 10) !== body.date) {
    throw new ApiError(400, 'kickoffAt must fall on date in UTC');
  }
  return { seasonId: id(body.seasonId, 'seasonId'), homeTeamId, awayTeamId, date: body.date, kickoffAt };
}

export function fixtureSelection(body: Record<string, unknown>, optional: true): FixtureSelection | undefined;
export function fixtureSelection(body: Record<string, unknown>, optional?: false): FixtureSelection;
export function fixtureSelection(body: Record<string, unknown>, optional = false): FixtureSelection | undefined {
  if ('fixtureId' in body && !('fixture' in body)) return { fixtureId: id(body.fixtureId, 'fixtureId') };
  if ('fixture' in body && !('fixtureId' in body)) return { fixture: fixture(body.fixture) };
  if (optional && !('fixtureId' in body) && !('fixture' in body)) return undefined;
  throw new ApiError(400, 'Supply either fixtureId or fixture');
}

const predictionFields = [
  'predictedHomeGoals', 'predictedAwayGoals', 'predictedTotalGoalsLine',
  'predictedTotalShotsLine', 'predictedShotsOnTargetLine', 'notes',
] as const;

function line(value: unknown, name: string): PredictionLine | null {
  if (value == null) return null;
  const field = object(value, ['direction', 'value'], name);
  if (field.direction !== 'over' && field.direction !== 'under') {
    throw new ApiError(400, name + ' direction must be over or under');
  }
  return { direction: field.direction, value: number(field.value, name + '.value') };
}

export function prediction(value: unknown, patch: true): Partial<PredictionPayload>;
export function prediction(value: unknown, patch?: false): PredictionPayload;
export function prediction(value: unknown, patch = false): Partial<PredictionPayload> {
  const body = object(value, predictionFields, 'prediction');
  const result: Partial<PredictionPayload> = {};
  for (const field of predictionFields) {
    if (patch && !(field in body)) continue;
    if (field === 'notes') result[field] = notes(body[field]);
    else if (field === 'predictedHomeGoals' || field === 'predictedAwayGoals') result[field] = count(body[field], field);
    else result[field] = line(body[field], field);
  }
  return result;
}

export function actuals(value: unknown): Actuals {
  const body = object(value, actualFields, 'actuals');
  const result = Object.fromEntries(actualFields.map((field) =>
    [field, body[field] == null ? null : count(body[field], field)])) as Actuals;
  if (result.actualHomeGoals !== null && result.actualAwayGoals !== null) {
    count(result.actualHomeGoals + result.actualAwayGoals, 'combined goals');
  }
  for (const [total, home, away] of [
    ['actualTotalShots', 'actualHomeShots', 'actualAwayShots'],
    ['actualShotsOnTarget', 'actualHomeShotsOnTarget', 'actualAwayShotsOnTarget'],
  ] as const) {
    const first = result[home];
    const second = result[away];
    if (first !== null && second !== null) {
      const sum = count(first + second, total);
      if (result[total] !== null && result[total] !== sum) throw new ApiError(400, total + ' must match the team totals');
      result[total] = sum;
    } else if (result[total] !== null && result[total] < (first ?? second ?? 0)) {
      throw new ApiError(400, total + ' cannot be below a known team count');
    }
  }
  for (const [shots, target] of [
    [result.actualHomeShots, result.actualHomeShotsOnTarget],
    [result.actualAwayShots, result.actualAwayShotsOnTarget],
    [result.actualTotalShots, result.actualShotsOnTarget],
  ]) {
    if (shots !== null && target !== null && target > shots) {
      throw new ApiError(400, 'Shots on target cannot exceed total shots');
    }
  }
  return result;
}

function profileMetrics(value: unknown, name: string): OptaMetricSet {
  const body = object(value, ['avgXg', 'goalsVsXg', 'avgShots', 'avgShotsOnTarget', 'matchesPlayed'], name);
  const metrics: OptaMetricSet = {
    avgXg: number(body.avgXg, name + '.avgXg'),
    goalsVsXg: number(body.goalsVsXg, name + '.goalsVsXg', true),
    avgShots: number(body.avgShots, name + '.avgShots'),
    avgShotsOnTarget: number(body.avgShotsOnTarget, name + '.avgShotsOnTarget'),
  };
  if (metrics.avgShotsOnTarget > metrics.avgShots) throw new ApiError(400, name + ' shots on target exceed shots');
  if (body.matchesPlayed != null) metrics.matchesPlayed = count(body.matchesPlayed, name + '.matchesPlayed');
  return metrics;
}

export function profileTeams(value: unknown) {
  if (!Array.isArray(value)) throw new ApiError(400, 'teams must be an array');
  const ids = new Set<string>();
  const names = new Set<string>();
  return value.map((entry: unknown) => {
    const team = object(entry, ['id', 'team', 'attacking', 'defending'], 'team profile');
    const profileId = label(team.id, 'profile ID');
    const name = label(team.team, 'team name');
    const identity = name.toLowerCase();
    if (ids.has(profileId) || names.has(identity)) throw new ApiError(400, 'Duplicate profile ID or team name');
    ids.add(profileId);
    names.add(identity);
    return {
      id: profileId, team: name,
      attacking: profileMetrics(team.attacking, 'attacking'), defending: profileMetrics(team.defending, 'defending'),
    };
  });
}

export function scope(query: unknown, fields: readonly (keyof Scope)[], extra: string[] = []): Scope {
  const values = object(query, [...fields, ...extra], 'query');
  const filters: Scope = {};
  for (const field of fields) {
    if (!(field in values)) continue;
    if (field === 'seasonLabel') filters[field] = label(values[field], field);
    else filters[field] = pathId(values[field], field);
  }
  return filters;
}

export function flag(value: unknown, name: string): boolean {
  if (value === undefined || value === 'false') return false;
  if (value === 'true') return true;
  throw new ApiError(400, name + ' must be true or false');
}
