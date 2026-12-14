import type { Match } from '../../src/types.ts';

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function parsePayload(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

export function hasLabel(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && storageTextEncoding(value) === 'plain';
}

export function storageTextEncoding(value: string): 'plain' | 'json-string' {
  // With the Unicode flag this range matches only unpaired surrogates.
  return /[\0\uD800-\uDFFF]/u.test(value) ? 'json-string' : 'plain';
}

export function identityLabel(value: string): string {
  return value.trim().toLowerCase();
}

function validDate(value: unknown): boolean {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

const lineFields = ['predictedTotalGoalsLine', 'predictedTotalShotsLine', 'predictedShotsOnTargetLine'] as const;
const actualFields = [
  'actualHomeGoals', 'actualAwayGoals', 'actualHomeShots', 'actualAwayShots',
  'actualHomeShotsOnTarget', 'actualAwayShotsOnTarget', 'actualTotalShots', 'actualShotsOnTarget',
] as const;

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export function matchIssue(raw: unknown, match?: Match): string | undefined {
  if (!isObject(raw)) return 'Expected a prediction object';
  for (const field of ['id', 'competition', 'homeTeam', 'awayTeam']) {
    if (!hasLabel(raw[field])) return `Missing or invalid ${field}`;
  }
  if (!validDate(raw.date)) return 'Expected a valid date-only fixture date';
  if (identityLabel(raw.homeTeam as string) === identityLabel(raw.awayTeam as string)) {
    return 'Home and away team identify the same team';
  }
  if (!isCount(raw.predictedHomeGoals) || !isCount(raw.predictedAwayGoals)) {
    return 'Expected non-negative integer predicted scores';
  }
  if (raw.notes != null && (typeof raw.notes !== 'string' || storageTextEncoding(raw.notes) !== 'plain')) {
    return 'Notes cannot be represented as relational text';
  }
  if (raw.seasonStatsApplied != null && typeof raw.seasonStatsApplied !== 'boolean') {
    return 'Expected a boolean seasonStatsApplied marker';
  }
  for (const field of lineFields) {
    const line = raw[field];
    if (line == null) continue;
    if (!isObject(line) || (line.direction !== 'over' && line.direction !== 'under') ||
        typeof line.value !== 'number' || !Number.isFinite(line.value) || line.value < 0) {
      return `Invalid ${field}`;
    }
  }
  for (const field of actualFields) {
    if (raw[field] != null && !isCount(raw[field])) return `Invalid ${field}`;
    if (match?.[field] != null && !isCount(match[field])) return `Invalid derived ${field}`;
  }
  for (const [first, second] of [
    ['actualHomeShots', 'actualAwayShots'], ['actualHomeShotsOnTarget', 'actualAwayShotsOnTarget'],
  ]) {
    if (raw[first] !== undefined && raw[second] !== undefined && (raw[first] === null || raw[second] === null)) {
      return 'Legacy shot total would treat a missing team count as zero';
    }
  }
  if (match) {
    const { actualHomeGoals, actualAwayGoals } = match;
    if (actualHomeGoals != null && actualAwayGoals != null && !isCount(actualHomeGoals + actualAwayGoals)) {
      return 'Combined actual goals exceed safe integer range';
    }
    for (const [shots, target] of [
      [match.actualHomeShots, match.actualHomeShotsOnTarget],
      [match.actualAwayShots, match.actualAwayShotsOnTarget],
      [match.actualTotalShots, match.actualShotsOnTarget],
    ]) {
      if (shots != null && target != null && target > shots) return 'Shots on target exceed shots';
    }
  }
  return undefined;
}

export function profileIssue(raw: unknown): string | undefined {
  if (!isObject(raw) || !hasLabel(raw.id) || !hasLabel(raw.team)) {
    return 'Expected a team profile with an ID and team name';
  }
  for (const side of ['attacking', 'defending']) {
    const metrics = raw[side];
    if (!isObject(metrics)) return `Missing or invalid ${side} profile`;
    for (const field of ['avgXg', 'goalsVsXg', 'avgShots', 'avgShotsOnTarget']) {
      const value = metrics[field];
      if (typeof value !== 'number' || !Number.isFinite(value) || (field !== 'goalsVsXg' && value < 0)) {
        return `Missing or invalid ${side}.${field}`;
      }
    }
    if (metrics.matchesPlayed != null && !isCount(metrics.matchesPlayed)) {
      return `Invalid ${side}.matchesPlayed`;
    }
  }
  return undefined;
}
