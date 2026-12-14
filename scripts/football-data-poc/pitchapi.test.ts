import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareAverages, compareSchedules, compareStats, pairCompleted } from './comparison.ts';
import type { PairedMatch } from './comparison.ts';
import { PitchClient, PitchRequestError } from './pitch-client.ts';
import { normalizePitchFixtures, normalizePitchStats } from './pitch-provider.ts';
import { comparePredictions, historicalInputs } from './prediction-comparison.ts';
import { laLigaSeason } from './provider.ts';
import type { Fixture, MatchStats } from './types.ts';

const { season } = laLigaSeason('2026-27');
const league = { id: 'l_Liga', season: '2026/2027' };
const barcelona = { id: 't_Barca', name: 'Barcelona' };
const madrid = { id: 't_Madrid', name: 'Atlético Madrid' };
const betis = { id: 't_Betis', name: 'Real Betis' };
const row = {
  id: 'm_Test', home_team: barcelona, away_team: madrid, date: '2026-12-02', time_utc: '2026-12-02T20:30:00Z',
  status: 'finished', score_home: 0, score_away: 1,
};

function normalize(rows: unknown[], details = new Map<string, Record<string, unknown>>()) {
  return normalizePitchFixtures(rows, details, season, league.id, league.season);
}

function box(items: { key: string; home: unknown; away: unknown }[]) {
  return { match_id: row.id, home_team: barcelona, away_team: madrid, periods: [
    { period: 'FirstHalf', groups: [{ items: [{ key: 'total_shots', home: '1', away: '1' }] }] },
    { period: 'All', groups: [{ items }] },
  ] };
}

test('normalizes PitchAPI IDs, Madrid kickoff, round and completed score', () => {
  const { fixtures: [fixture], issues } = normalize([row], new Map([[row.id, { ...row, season: league.season, league, round_name: '23' }]]));
  assert.deepEqual(issues, []);
  assert.equal(fixture.id, 'es.1:2026-27:barcelona:atletico');
  assert.equal(fixture.homeTeam.providerId, 't_Barca');
  assert.equal(fixture.matchday, 23);
  assert.equal(fixture.kickoff.time, '21:30');
  assert.equal(fixture.kickoff.utc, '2026-12-02T20:30:00.000Z');
  assert.deepEqual(fixture.finalScore, { home: 0, away: 1 });
});

test('maps statuses explicitly, withholds future clocks and keeps a missing kickoff nullable', () => {
  for (const [status, normalized] of [['not_started', 'scheduled'], ['live', 'in_progress'], ['postponed', 'postponed'],
    ['rescheduled', 'scheduled'], ['cancelled', 'cancelled'], ['abandoned', 'abandoned'], ['unexpected', 'unknown']]) {
    const { fixtures: [fixture] } = normalize([{ ...row, status }]);
    assert.equal(fixture.status, normalized);
    assert.equal(fixture.finalScore, null);
    if (normalized !== 'in_progress') {
      assert.equal(fixture.kickoff.utc, null);
      assert.equal(fixture.kickoff.reportedUtc, '2026-12-02T20:30:00.000Z');
      assert.equal(fixture.kickoff.confidence, 'unconfirmed');
    }
  }
  assert.equal(normalize([{ ...row, date: null, time_utc: null }]).fixtures[0].kickoff.date, null);
});

test('quarantines every duplicate provider ID and season pairing', () => {
  const result = normalize([row, row, { ...row, id: 'm_Other' }, { ...row, id: 'm_New', away_team: betis }]);
  assert.deepEqual(result.duplicateIds, [['m_Test', 2]]);
  assert.deepEqual(result.duplicatePairings, [['es.1:2026-27:barcelona:atletico', 3]]);
  assert.deepEqual(result.fixtures.map(({ providerId }) => providerId), ['m_New']);
});

test('uses full-match stats, preserves explicit zero and rejects inconsistent or conflicting fields', () => {
  const [fixture] = normalize([row]).fixtures;
  const issues: Parameters<typeof normalizePitchStats>[2] = [];
  const stats = normalizePitchStats(fixture, box([
    { key: 'total_shots', home: '0', away: '2' },
    { key: 'total_shots', home: '0', away: '2' },
    { key: 'ShotsOnTarget', home: '0', away: '3' },
    { key: 'expected_goals_non_penalty', home: '4', away: '4' },
    { key: 'expected_goals', home: '', away: '0.5' },
    { key: 'expected_goals', home: null, away: '0.6' },
  ]), issues);
  assert.deepEqual(stats.home, { goals: 0, totalShots: 0, shotsOnTarget: 0, xg: null });
  assert.deepEqual(stats.away, { goals: 1, totalShots: null, shotsOnTarget: null, xg: null });
  assert.deepEqual(issues.map(({ field }) => field), ['away.xg', 'away.shots']);
  assert.equal(normalizePitchStats(fixture, undefined, []).away.goals, 1);
  assert.equal(normalizePitchStats(fixture, { ...box([]), home_team: madrid }, []).home.totalShots, null);
});

function matchPair(fixture: Fixture, referenceFixture = fixture): PairedMatch {
  const stats: MatchStats = { fixtureId: fixture.id, source: 'fixture test', period: 'regulation',
    home: { goals: 0, totalShots: 8, shotsOnTarget: 3, xg: 1 }, away: { goals: 1, totalShots: 12, shotsOnTarget: 5, xg: 1.5 } };
  return { fixture, referenceFixture, pitch: stats, reference: { ...stats,
    home: { ...stats.home, xg: 1.01 }, away: { ...stats.away, shotsOnTarget: 6, xg: null } } };
}

test('matches moved fixtures by pairing and uses comparable metric denominators', () => {
  const [fixture] = normalize([row]).fixtures;
  const reference = { ...fixture, kickoff: { ...fixture.kickoff, date: '2026-12-04', utc: '2026-12-04T20:30:00Z' } };
  const pair = matchPair(fixture, reference);
  const result = pairCompleted({ fixtures: [fixture], stats: new Map([[fixture.id, pair.pitch]]) },
    { fixtures: [reference], stats: new Map([[fixture.id, pair.reference]]) });
  assert.equal(result.pairs.length, 1);
  assert.equal(compareSchedules([fixture], [reference]).counts.date, 1);
  const report = compareStats(result.pairs);
  assert.equal(report.fixturesWithNumericDiscrepancies, 1);
  assert.equal(report.metrics.xg.both.exactPercentage, 0);
  assert.equal(report.metrics.xg.both.tolerances?.['0.01'].count, 1);
  assert.equal(report.metrics.xg.both.referenceMissing, 1);
  const away = compareAverages(result.pairs, [fixture])[0].teams.find((team) => team.team.id === fixture.awayTeam.id)!;
  assert.equal(away.pitch.attacking.xg.average, null);
  assert.equal(away.reference.attacking.xg.average, null);
});

test('retrospective comparisons exclude future, same-day, incomplete and unresolved-date matches', () => {
  const make = (id: string, date: string, home: typeof barcelona, away: typeof madrid) => {
    const [fixture] = normalize([{ ...row, id, date, time_utc: `${date}T20:30:00Z`, home_team: home, away_team: away }]).fixtures;
    const pair = matchPair(fixture);
    pair.reference.away.xg = 1.4;
    return pair;
  };
  const target = make('m_Target', '2026-12-02', barcelona, madrid);
  const prior = make('m_Prior', '2026-11-28', madrid, barcelona);
  const sameDay = make('m_Same', '2026-12-02', barcelona, betis);
  const future = make('m_Future', '2026-12-03', madrid, betis);
  const missing = make('m_Missing', '2026-11-25', betis, madrid);
  missing.pitch.home = { ...missing.pitch.home, xg: null };
  const conflicting = make('m_Conflicting', '2026-11-26', betis, barcelona);
  conflicting.referenceFixture = { ...conflicting.fixture, kickoff: { ...conflicting.fixture.kickoff, utc: '2026-12-06T20:30:00Z' } };
  const pairs = [target, sameDay, future, prior, missing, conflicting];
  assert.deepEqual(historicalInputs(target, pairs).map(({ fixture }) => fixture.providerId), ['m_Prior']);
  const tested = comparePredictions(pairs).cases.find(({ fixtureId }) => fixtureId === target.fixture.id)!;
  assert.deepEqual(tested.historyFixtureIds, [prior.fixture.id]);
  assert.equal(tested.models[0].pitch.predictedTotalShots, 20);
  assert.equal(tested.models[0].reference.predictedShotsOnTarget, 9);
});

test('caches successful responses and reports failed requests without exposing credentials or error bodies', async () => {
  const cacheDir = await mkdtemp(join(process.cwd(), '.pitchapi-test-'));
  const old = process.env.PITCHAPI_KEY;
  const key = 'mock-credential-for-poc-test';
  process.env.PITCHAPI_KEY = key;
  try {
    let called = 0;
    const client = new PitchClient({ cacheDir, intervalMs: 0, fetch: async (url, init) => {
      called++;
      assert.match(String(url), /^https:\/\/api\.pitchapi\.dev\//);
      assert.equal(new Headers(init?.headers).get('X-API-KEY') === key, true);
      assert.equal(init?.redirect, 'error');
      return called === 1 ? new Response(JSON.stringify({ error: { message: key } }), { status: 503 })
        : new Response(JSON.stringify({ data: { matches: [] } }));
    } });
    await assert.rejects(client.get('/v1/leagues', 10000), { message: 'PitchAPI HTTP 503.' });
    assert.deepEqual(await readdir(cacheDir), []);
    await client.get('/v1/leagues', 10000);
    await client.get('/v1/leagues', 10000);
    assert.equal(client.usage().requests, 2);
    assert.equal(client.usage().cacheHits, 1);
    assert.equal(JSON.stringify(client.usage()).includes(key), false);
    assert.deepEqual((await new PitchClient({ cacheDir, offline: true }).get('/v1/leagues', 1)).data, { matches: [] });

    for (const [status, code, message] of [[401, 'UNAUTHORIZED', /authentication failed/],
      [429, 'RATE_LIMIT_EXCEEDED', /rate or quota limit/], [429, 'DAILY_QUOTA_EXCEEDED', /rate or quota limit/]] as const) {
      const limited = new PitchClient({ cacheDir, intervalMs: 0, fetch: async () =>
        new Response(JSON.stringify({ error: { code, message: key } }), { status, headers: { 'Retry-After': '15', 'X-Quota-Remaining': '0' } }) });
      await assert.rejects(limited.get('/v1/date/2026-12-02', 10000), (error) =>
        error instanceof PitchRequestError && error.status === status && error.code === code && message.test(error.message));
      await assert.rejects(limited.get('/v1/date/2026-12-03', 10000), message);
      assert.equal(limited.usage().requests, 1);
      assert.deepEqual(limited.usage().headers, { 'retry-after': 15, 'x-quota-remaining': 0 });
    }
    const reflected = new PitchClient({ cacheDir, intervalMs: 0, fetch: async () => new Response(JSON.stringify({ data: { key } })) });
    await assert.rejects(reflected.get('/v1/date/2026-12-02', 10000), /contained the configured credential/);
    assert.equal((await readdir(cacheDir)).length, 1);
  } finally {
    if (old === undefined) delete process.env.PITCHAPI_KEY;
    else process.env.PITCHAPI_KEY = old;
    await rm(cacheDir, { recursive: true, force: true });
  }
});
