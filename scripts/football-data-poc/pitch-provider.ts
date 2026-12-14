import { metrics } from './averages.ts';
import { PitchClient, record } from './pitch-client.ts';
import { loadPitchSnapshot, pitchResourceId } from './pitch-snapshot.ts';
import { compareKickoffs, isDate, laLigaSeason, laLigaTeam, numeric, pairingId } from './provider.ts';
import type { Fixture, FootballDataProvider, Kickoff, MatchStats, MatchStatus, Season, Team, TeamMatchStats } from './types.ts';

const source = 'PitchAPI';
const madrid = 'Europe/Madrid';
const dateInMadrid = new Intl.DateTimeFormat('sv-SE', { timeZone: madrid });
const clockInMadrid = new Intl.DateTimeFormat('en-GB', { timeZone: madrid, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const statuses = new Map<string, MatchStatus>([
  ['not_started', 'scheduled'], ['scheduled', 'scheduled'], ['rescheduled', 'scheduled'],
  ['live', 'in_progress'], ['in_progress', 'in_progress'], ['halftime', 'in_progress'], ['half_time', 'in_progress'],
  ['finished', 'completed'], ['postponed', 'postponed'], ['cancelled', 'cancelled'], ['canceled', 'cancelled'],
  ['abandoned', 'abandoned'], ['suspended', 'unknown'],
]);
type Issue = { fixture: string | null; field: string; problem: string };

function team(value: unknown): Team | null {
  if (!record(value) || !pitchResourceId(value.id, 't') || typeof value.name !== 'string') return null;
  const local = laLigaTeam(value.name);
  return local ? { ...local, providerId: value.id } : null;
}

function getKickoff(row: Record<string, unknown>, status: MatchStatus): Kickoff {
  const raw = row.time_utc;
  const validTime = typeof raw === 'string' && /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw) &&
    isDate(raw.slice(0, 10)) && Number.isFinite(Date.parse(raw));
  const instant = validTime ? new Date(raw) : null;
  const played = status === 'completed' || status === 'in_progress';
  // The documented league/match payload has no confirmation flag for upcoming kickoffs.
  return {
    date: instant ? dateInMadrid.format(instant) : isDate(row.date) ? row.date : null,
    time: played && instant ? clockInMadrid.format(instant) : null,
    timeZone: madrid,
    utc: played && instant ? instant.toISOString() : null,
    reportedUtc: instant?.toISOString() ?? null,
    confidence: instant ? (played ? 'played' : 'unconfirmed') : 'missing',
    source,
  };
}

function detailRound(detail: Record<string, unknown> | undefined, fixture: Fixture, leagueId: string, season: string, issues: Issue[]) {
  if (!detail) return null;
  const report = (field: string, problem: string) => issues.push({ fixture: fixture.id, field, problem });
  if (detail.id !== fixture.providerId || !record(detail.league) || detail.league.id !== leagueId || detail.season !== season ||
    team(detail.home_team)?.providerId !== fixture.homeTeam.providerId || team(detail.away_team)?.providerId !== fixture.awayTeam.providerId) {
    report('matchDetail', 'Match identity or team order differs from the season listing.');
    return null;
  }
  const number = numeric(detail.round_name, true);
  if (!number || number > 38) report('matchday', 'Missing or invalid La Liga round number.');
  const kickoff = getKickoff(detail, fixture.status);
  if (kickoff.date !== fixture.kickoff.date || kickoff.reportedUtc !== fixture.kickoff.reportedUtc || detail.status !== fixture.providerStatus ||
    (fixture.status === 'completed' && (detail.score_home !== fixture.finalScore?.home || detail.score_away !== fixture.finalScore?.away))) {
    report('matchDetail', 'The season listing and match detail disagree on kickoff, result or status.');
  }
  return number && number <= 38 ? number : null;
}

export function normalizePitchFixtures(
  rows: unknown[], details: ReadonlyMap<string, Record<string, unknown>>, season: Season, leagueId: string, apiSeason: string,
) {
  const issues: Issue[] = [];
  const fixtures: Fixture[] = [];
  const idCounts = new Map<string, number>();
  const pairingCounts = new Map<string, number>();
  const teamIds = new Map<string, Set<string>>();
  for (const row of rows) {
    const id = record(row) && pitchResourceId(row.id, 'm') ? row.id : null;
    if (!record(row) || !id) {
      issues.push({ fixture: null, field: 'id', problem: 'Invalid fixture record or provider ID.' });
      continue;
    }
    idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    const homeTeam = team(row.home_team);
    const awayTeam = team(row.away_team);
    if (!homeTeam || !awayTeam || homeTeam.id === awayTeam.id || homeTeam.providerId === awayTeam.providerId) {
      issues.push({ fixture: id, field: 'teams', problem: 'Unmapped team, invalid team ID or invalid pairing.' });
      continue;
    }
    for (const side of [homeTeam, awayTeam]) {
      const localIds = teamIds.get(side.providerId!) ?? new Set<string>();
      localIds.add(side.id);
      teamIds.set(side.providerId!, localIds);
    }
    const stableId = pairingId(season.id, homeTeam, awayTeam);
    pairingCounts.set(stableId, (pairingCounts.get(stableId) ?? 0) + 1);
    const providerStatus = typeof row.status === 'string' ? row.status : null;
    const status = statuses.get(providerStatus ?? '') ?? 'unknown';
    const kickoff = getKickoff(row, status);
    const report = (field: string, problem: string) => issues.push({ fixture: stableId, field, problem });
    if (status === 'unknown') report('status', 'Missing or unresolved status.');
    if (!kickoff.date || (row.time_utc != null && !kickoff.reportedUtc)) report('kickoff', 'Missing match date or invalid reported timestamp.');
    const home = numeric(row.score_home, true);
    const away = numeric(row.score_away, true);
    const finalScore = status === 'completed' && home !== null && away !== null ? { home, away } : null;
    if (status === 'completed' && !finalScore) report('score', 'Completed fixture has an invalid or missing final score.');
    if (status === 'scheduled' && (row.score_home != null || row.score_away != null)) report('score', 'Scheduled fixture has score values.');
    const fixture: Fixture = { id: stableId, providerId: id, homeTeam, awayTeam, season, status, providerStatus, kickoff,
      originalSchedule: kickoff, finalScore, finalScoreSource: finalScore ? source : null, matchday: null };
    fixture.matchday = detailRound(details.get(id), fixture, leagueId, apiSeason, issues);
    fixtures.push(fixture);
  }
  const duplicates = (counts: Map<string, number>) => [...counts].filter(([, count]) => count > 1);
  const duplicateIds = duplicates(idCounts);
  const duplicatePairings = duplicates(pairingCounts);
  const conflictingTeamIds = [...teamIds].filter(([, ids]) => ids.size > 1).map(([id, ids]) => ({ id, teams: [...ids] }));
  const idsByTeam = new Map<string, string[]>();
  for (const [id, teams] of teamIds) {
    for (const local of teams) idsByTeam.set(local, [...idsByTeam.get(local) ?? [], id]);
  }
  const teamsWithMultipleIds = [...idsByTeam].filter(([, ids]) => ids.length > 1);
  return { fixtures: fixtures.filter(({ id, providerId }) => idCounts.get(providerId!) === 1 && pairingCounts.get(id) === 1)
    .sort(compareKickoffs), duplicateIds, duplicatePairings, conflictingTeamIds, teamsWithMultipleIds, issues,
    uniqueProviderFixtureIds: idCounts.size, uniqueProviderTeamIds: teamIds.size, uniqueTeams: idsByTeam.size };
}

const statKeys = { totalShots: 'total_shots', shotsOnTarget: 'ShotsOnTarget', xg: 'expected_goals' } as const;

export function normalizePitchStats(fixture: Fixture, raw: Record<string, unknown> | undefined, issues: Issue[]): MatchStats {
  const report = (field: string, problem: string) => issues.push({ fixture: fixture.id, field, problem });
  let items: Record<string, unknown>[] = [];
  if (raw) {
    if (raw.match_id !== fixture.providerId || team(raw.home_team)?.providerId !== fixture.homeTeam.providerId ||
      team(raw.away_team)?.providerId !== fixture.awayTeam.providerId) report('stats', 'Statistics fixture ID or team order is inconsistent.');
    else {
      const full = Array.isArray(raw.periods) ? raw.periods.filter((period) => record(period) && period.period === 'All') : [];
      if (full.length !== 1 || !Array.isArray(full[0].groups)) report('stats', 'Expected one full-match statistics period.');
      else items = full[0].groups.flatMap((group: unknown) =>
        record(group) && Array.isArray(group.items) ? group.items.filter(record) : []);
    }
  }
  function readSide(side: 'home' | 'away'): TeamMatchStats {
    const read = (metric: keyof typeof statKeys) => {
      const values = items.filter((item) => item.key === statKeys[metric]).map((item) => item[side]);
      const supplied = values.filter((value) => value != null && !['', '-', '–', '—'].includes(String(value).trim()));
      const numbers = supplied.map((value) => numeric(value, metric !== 'xg'));
      if (numbers.includes(null) || new Set(numbers).size > 1) {
        report(`${side}.${metric}`, 'Invalid or conflicting full-match statistic.');
        return null;
      }
      return numbers[0] ?? null;
    };
    const goals = fixture.finalScore?.[side] ?? null;
    const totalShots = read('totalShots');
    const shotsOnTarget = read('shotsOnTarget');
    const xg = read('xg');
    if (totalShots !== null && shotsOnTarget !== null && shotsOnTarget > totalShots) {
      report(`${side}.shots`, 'Shots on target exceed total shots.');
      return { goals, totalShots: null, shotsOnTarget: null, xg };
    }
    return { goals, totalShots, shotsOnTarget, xg };
  }
  return { fixtureId: fixture.id, period: 'regulation', source, home: readSide('home'), away: readSide('away') };
}

export const sides = ['home', 'away'] as const;

export class PitchApiProvider implements FootballDataProvider {
  private readonly client: PitchClient;
  private readonly rounds: boolean;

  constructor(client: PitchClient, rounds = true) {
    this.client = client;
    this.rounds = rounds;
  }

  async loadSeason(competition: string, seasonId: string) {
    if (competition !== 'es.1') throw new Error('PitchAPI proof of concept supports La Liga (es.1).');
    const { start, end, season } = laLigaSeason(seasonId);
    const apiSeason = `${start}/${end}`;
    const snapshot = await loadPitchSnapshot(this.client, apiSeason, this.rounds);
    const { fixtures, issues, ...identity } = normalizePitchFixtures(snapshot.fixtures, snapshot.details, season, snapshot.leagueId, apiSeason);
    const completed = fixtures.filter(({ status }) => status === 'completed');
    const stats = new Map(completed.map((fixture) => [fixture.id, normalizePitchStats(fixture, snapshot.stats.get(fixture.providerId!), issues)]));
    const allStats = [...stats.values()];
    const missing = Object.fromEntries(metrics.map((metric) => [metric, Object.fromEntries(sides.map((side) =>
      [side, allStats.filter((match) => match[side][metric] === null).length]))]));
    function fixtureCounts(field: (fixture: Fixture) => string) {
      const counts = new Map<string, number>();
      for (const fixture of fixtures) {
        const value = field(fixture);
        counts.set(value, (counts.get(value) ?? 0) + 1);
      }
      return Object.fromEntries(counts);
    }
    const observations = [
      ...issues.map(({ fixture, field, problem }) => `${fixture ?? 'PitchAPI'} ${field}: ${problem}`),
      ...snapshot.failures.map(({ id, kind, message }) => `${id} ${kind}: ${message}`),
    ];
    return { season, fixtures, stats, observations, audit: {
      leagueId: snapshot.leagueId, catalogueSeasons: snapshot.catalogueSeasons, scheduleSavedAt: snapshot.scheduleSavedAt,
      catalogueSavedAt: snapshot.catalogueSavedAt, seasonListPages: 1, nextPageAdvertised: snapshot.nextPageAdvertised,
      rawFixtures: snapshot.fixtures.length, ...identity, completed: completed.length,
      completedWithAllMetrics: allStats.filter((match) => sides.every((side) => metrics.every((metric) => match[side][metric] !== null))).length,
      statsResponses: snapshot.stats.size, detailResponses: snapshot.details.size,
      statusCounts: fixtureCounts((f) => f.status), providerStatusCounts: fixtureCounts((f) => f.providerStatus ?? 'missing'),
      kickoffConfidenceCounts: fixtureCounts((f) => f.kickoff.confidence ?? 'missing'),
      matchdayCounts: fixtureCounts((f) => String(f.matchday ?? 'missing')), missing, issues, failures: snapshot.failures,
      usage: this.client.usage(),
    } };
  }
}
