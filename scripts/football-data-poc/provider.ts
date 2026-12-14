import { parseCsv } from './csv.ts';
import { loadSource, resultsMaxAge, scheduleMaxAge } from './sources.ts';
import type { Fixture, FootballDataProvider, Kickoff, MatchStats, Score, Team, TeamMatchStats } from './types.ts';

const OPENFOOTBALL = 'OpenFootball';
const FOOTBALL_DATA = 'Football-Data.co.uk';

// Local IDs are explicit so provider spelling changes can be handled by adding an alias.
const laLigaTeams = [
  ['alaves', 'Deportivo Alavés', 'Alaves'],
  ['athletic', 'Athletic Club', 'Ath Bilbao'],
  ['atletico', 'Club Atlético de Madrid', 'Ath Madrid'],
  ['barcelona', 'FC Barcelona', 'Barcelona'],
  ['betis', 'Real Betis Balompié', 'Betis'],
  ['celta', 'RC Celta de Vigo', 'Celta'],
  ['deportivo', 'RC Deportivo La Coruña', 'La Coruna'],
  ['elche', 'Elche CF', 'Elche'],
  ['espanyol', 'RCD Espanyol de Barcelona', 'Espanol'],
  ['getafe', 'Getafe CF', 'Getafe'],
  ['girona', 'Girona FC', 'Girona'],
  ['levante', 'Levante UD', 'Levante'],
  ['malaga', 'Málaga CF', 'Malaga'],
  ['mallorca', 'RCD Mallorca', 'Mallorca'],
  ['osasuna', 'CA Osasuna', 'Osasuna'],
  ['oviedo', 'Real Oviedo', 'Oviedo'],
  ['racing', 'Real Racing Club de Santander', 'Santander'],
  ['rayo', 'Rayo Vallecano de Madrid', 'Vallecano'],
  ['real-madrid', 'Real Madrid CF', 'Real Madrid'],
  ['real-sociedad', 'Real Sociedad de Fútbol', 'Sociedad'],
  ['sevilla', 'Sevilla FC', 'Sevilla'],
  ['valencia', 'Valencia CF', 'Valencia'],
  ['villarreal', 'Villarreal CF', 'Villarreal'],
];

const competitions = new Map([
  ['es.1', { id: 'es.1', name: 'La Liga', scheduleZone: 'Europe/Madrid', csvCode: 'SP1', teams: laLigaTeams }],
]);

const csvTimeZone = 'Europe/London';
const clockPattern = /^([01]\d|2[0-3]):[0-5]\d$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(value);
}

export function numeric(value: unknown, count: boolean): number | null {
  const number = typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof number === 'number' && Number.isFinite(number) && number >= 0 &&
    (!count || Number.isSafeInteger(number)) ? number : null;
}

function scheduledScore(score: unknown): Score | null {
  if (score === undefined) return null;
  if (!Array.isArray(score) || score.length !== 2) throw new Error('Invalid OpenFootball full-time score.');
  const [home, away] = score.map((value) => numeric(value, true));
  if (home === null || away === null) throw new Error('Invalid OpenFootball full-time score.');
  return { home, away };
}

function readSchedule(contents: string) {
  const data: unknown = JSON.parse(contents);
  if (!isRecord(data) || typeof data.name !== 'string' || !Array.isArray(data.matches) || !data.matches.length) {
    throw new Error('Expected an OpenFootball season with fixtures.');
  }
  return data.matches.map((match: unknown, index) => {
    if (!isRecord(match) || !isDate(match.date) || typeof match.team1 !== 'string' || typeof match.team2 !== 'string' ||
      typeof match.round !== 'string' || (match.time !== undefined &&
        (typeof match.time !== 'string' || !clockPattern.test(match.time))) ||
      (match.score !== undefined && !isRecord(match.score) && !Array.isArray(match.score))) {
      throw new Error(`Invalid OpenFootball fixture at row ${index + 1}.`);
    }
    const matchday = /^Matchday (\d+)$/i.exec(match.round);
    return {
      date: match.date,
      time: typeof match.time === 'string' ? match.time : null,
      home: match.team1,
      away: match.team2,
      matchday: matchday ? Number(matchday[1]) : null,
      score: scheduledScore(isRecord(match.score) ? match.score.ft : match.score),
    };
  });
}

function readResults(contents: string) {
  const [header, ...rows] = parseCsv(contents);
  const required = ['Div', 'Date', 'HomeTeam', 'AwayTeam', 'FTHG', 'FTAG', 'FTR'];
  if (!header || !rows.length || required.some((name) => !header.includes(name))) {
    throw new Error('Expected Football-Data.co.uk results with teams and full-time scores.');
  }
  return rows.map((values) => Object.fromEntries(header.map((name, index) => [name, values[index]?.trim() ?? ''])));
}

function resultDate(value: string, startYear: string, endYear: string): string | null {
  const parts = /^(\d{2})\/(\d{2})\/(\d{4}|\d{2})$/.exec(value);
  if (!parts) return null;
  const [, day, month, year] = parts;
  const fullYear = [startYear, endYear].find((candidate) => year === candidate || year === candidate.slice(-2));
  const date = `${fullYear}-${month}-${day}`;
  return isDate(date) ? date : null;
}

function kickoff(date: string, time: string | null, timeZone: string, source: string): Kickoff {
  if (!time) return { date, time, timeZone, utc: null, source };

  const wallTime = Date.parse(`${date}T${time}:00Z`);
  const offsetFormat = new Intl.DateTimeFormat('en-GB', { timeZone, timeZoneName: 'longOffset' });
  const offsetAt = (instant: number) => {
    const offset = offsetFormat.formatToParts(instant).find((part) => part.type === 'timeZoneName')?.value;
    return offset && offset !== 'GMT' ? Date.parse(`1970-01-01T00:00:00${offset.slice(3)}`) : 0;
  };
  const instant = wallTime + offsetAt(wallTime + offsetAt(wallTime));
  return { date, time, timeZone, utc: new Date(instant).toISOString(), source };
}

const identity = (name: string) => name.trim().normalize('NFKD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const pitchAliases: Record<string, string[]> = {
  atletico: ['Atlético Madrid'], betis: ['Real Betis'], celta: ['Celta Vigo', 'Celta de Vigo'],
  deportivo: ['Deportivo A Coruña', 'Deportivo La Coruña', 'RC Deportivo de A Coruña'], espanyol: ['Espanyol', 'RCD Espanyol'],
  racing: ['Racing Santander', 'Real Racing Club'], rayo: ['Rayo Vallecano'],
  'real-sociedad': ['Real Sociedad'], athletic: ['Athletic Bilbao'],
};

export function laLigaSeason(seasonId: string) {
  const years = /^(\d{4})-(\d{2})$/.exec(seasonId);
  const end = years ? String(Number(years[1]) + 1) : '';
  if (!years || end.slice(-2) !== years[2]) throw new Error('Use a consecutive season in YYYY-YY form, for example 2026-27.');
  return { start: years[1], end, shortEnd: years[2], season: {
    id: seasonId, name: `${years[1]}/${years[2]}`, competition: { id: 'es.1', name: 'La Liga' },
  } };
}

export function pairingId(seasonId: string, home: Team, away: Team) {
  return `es.1:${seasonId}:${home.id}:${away.id}`;
}

const aliases = new Map(laLigaTeams.flatMap(([key, fullName, csvName]) => {
  const team: Team = { id: key, providerId: null, name: fullName };
  return [fullName, csvName, ...(pitchAliases[key] ?? [])].map((name) => [identity(name), team] as const);
}));

export function laLigaTeam(name: string) {
  return aliases.get(identity(name));
}

export function compareKickoffs(left: Fixture, right: Fixture) {
  return (left.kickoff.date ?? '~').localeCompare(right.kickoff.date ?? '~') ||
    (left.kickoff.utc ?? '~').localeCompare(right.kickoff.utc ?? '~') || left.id.localeCompare(right.id);
}

function teamStats(
  result: Record<string, string>, side: 'H' | 'A', goals: number, fixtureId: string, observations: string[],
): TeamMatchStats {
  const columns = [`${side}S`, `${side}ST`, `${side}xG`];
  const [totalShots, shotsOnTarget, xg] = columns.map((name, index) => {
    const value = numeric(result[name], index < 2);
    if (result[name] && value === null) observations.push(`${fixtureId}: invalid ${name} (${result[name]}).`);
    return value;
  });
  if (totalShots !== null && shotsOnTarget !== null && shotsOnTarget > totalShots) {
    observations.push(`${fixtureId}: ${side} shots on target (${shotsOnTarget}) exceed total shots (${totalShots}).`);
    return { goals, totalShots: null, shotsOnTarget: null, xg };
  }
  return { goals, totalShots, shotsOnTarget, xg };
}

export class PublicDataProvider implements FootballDataProvider {
  private readonly offline: boolean;

  constructor(offline: boolean) {
    this.offline = offline;
  }

  async loadSeason(competitionId: string, seasonId: string) {
    const competition = competitions.get(competitionId);
    if (!competition) throw new Error(`Unknown competition ${competitionId}. Supported: ${[...competitions.keys()].join(', ')}.`);
    const { start, end, shortEnd, season } = laLigaSeason(seasonId);
    const { id, scheduleZone, csvCode } = competition;
    const [scheduleSource, resultsSource] = await Promise.allSettled([
      loadSource({
        file: `openfootball-${seasonId}-${id}.json`,
        url: `https://raw.githubusercontent.com/openfootball/football.json/master/${seasonId}/${id}.json`,
        maxAgeMs: scheduleMaxAge,
      }, this.offline, readSchedule),
      loadSource({
        file: `football-data-${seasonId}-${csvCode}.csv`,
        url: `https://football-data.co.uk/mmz4281/${start.slice(-2)}${shortEnd}/${csvCode}.csv`,
        maxAgeMs: resultsMaxAge,
        resultsDownload: true,
      }, this.offline, readResults),
    ]);
    if (scheduleSource.status === 'rejected') throw scheduleSource.reason;
    const observations: string[] = [];
    if (scheduleSource.value.notice) observations.push(scheduleSource.value.notice);
    if (resultsSource.status === 'rejected') observations.push(`Match data unavailable: ${String(resultsSource.reason)}`);
    else if (resultsSource.value.notice) observations.push(resultsSource.value.notice);

    const now = Date.now();
    const today = new Intl.DateTimeFormat('sv-SE', { timeZone: scheduleZone }).format(now);
    const fixtures = new Map<string, Fixture>();
    for (const match of scheduleSource.value.data) {
      const homeTeam = laLigaTeam(match.home);
      const awayTeam = laLigaTeam(match.away);
      if (!homeTeam || !awayTeam || homeTeam.id === awayTeam.id) {
        throw new Error(`Unmapped or invalid OpenFootball pairing: ${match.home} vs ${match.away}.`);
      }
      const matchId = pairingId(seasonId, homeTeam, awayTeam);
      if (fixtures.has(matchId)) throw new Error(`Duplicate OpenFootball pairing: ${matchId}.`);
      const originalSchedule = kickoff(match.date, match.time, scheduleZone, OPENFOOTBALL);
      const kickoffPassed = originalSchedule.utc ? Date.parse(originalSchedule.utc) <= now : match.date < today;
      fixtures.set(matchId, {
        id: matchId, providerId: null, season, matchday: match.matchday, homeTeam, awayTeam, originalSchedule,
        kickoff: originalSchedule, finalScore: match.score, finalScoreSource: match.score ? OPENFOOTBALL : null,
        status: match.score ? 'completed' : kickoffPassed ? 'unknown' : 'scheduled',
      });
    }

    const originalFixtures = [...fixtures.values()].map((fixture) => ({ ...fixture })).sort(compareKickoffs);
    const resultsFixtures: Fixture[] = [];
    const resultsStats = new Map<string, MatchStats>();
    const stats = new Map<string, MatchStats>();
    if (resultsSource.status === 'fulfilled') {
      const results = resultsSource.value.data;
      if (results.some((result) => result.Div !== csvCode)) throw new Error(`Wrong competition in ${FOOTBALL_DATA} results.`);
      const rowsByFixture = new Map<string, Record<string, string>[]>();
      for (const result of results) {
        const home = laLigaTeam(result.HomeTeam);
        const away = laLigaTeam(result.AwayTeam);
        if (!home || !away || home.id === away.id) {
          observations.push(`Unmatched ${FOOTBALL_DATA} row: ${result.Date} ${result.HomeTeam} vs ${result.AwayTeam}.`);
          continue;
        }
        const matchId = pairingId(seasonId, home, away);
        const rows = rowsByFixture.get(matchId) ?? [];
        rows.push(result);
        rowsByFixture.set(matchId, rows);
      }
      for (const [matchId, rows] of rowsByFixture) {
        const fixture = fixtures.get(matchId);
        if (rows.length !== 1) {
          observations.push(`${matchId}: ${rows.length} result rows matched; match statistics withheld.`);
          continue;
        }
        const [result] = rows;
        const day = resultDate(result.Date, start, end);
        const home = numeric(result.FTHG, true);
        const away = numeric(result.FTAG, true);
        if (!day || day > today ||
          home === null || away === null || result.FTR !== (home > away ? 'H' : home < away ? 'A' : 'D')) {
          observations.push(`${matchId}: missing or invalid date or full-time result in ${FOOTBALL_DATA}.`);
          continue;
        }
        const reportedKickoff = kickoff(day, clockPattern.test(result.Time ?? '') ? result.Time : null, csvTimeZone, FOOTBALL_DATA);
        const score = { home, away };
        resultsFixtures.push({ id: matchId, providerId: null, season, matchday: null,
          homeTeam: laLigaTeam(result.HomeTeam)!, awayTeam: laLigaTeam(result.AwayTeam)!, kickoff: reportedKickoff,
          originalSchedule: reportedKickoff, status: 'completed', finalScore: score, finalScoreSource: FOOTBALL_DATA });
        const matchStats: MatchStats = {
          fixtureId: matchId, period: 'regulation', source: FOOTBALL_DATA,
          home: teamStats(result, 'H', home, matchId, observations),
          away: teamStats(result, 'A', away, matchId, observations),
        };
        resultsStats.set(matchId, matchStats);
        if (!fixture) {
          observations.push(`${matchId}: ${FOOTBALL_DATA} result has no OpenFootball fixture.`);
          continue;
        }
        if (fixture.finalScore && (fixture.finalScore.home !== home || fixture.finalScore.away !== away)) {
          observations.push(`${matchId}: conflicting scores, OpenFootball ${fixture.finalScore.home}-${fixture.finalScore.away}, ${FOOTBALL_DATA} ${home}-${away}; match excluded.`);
          fixture.status = 'unknown';
          fixture.finalScore = null;
          fixture.finalScoreSource = null;
          continue;
        }
        if (day !== fixture.originalSchedule.date ||
          (reportedKickoff.utc && fixture.originalSchedule.utc && reportedKickoff.utc !== fixture.originalSchedule.utc)) {
          const scheduled = fixture.originalSchedule.utc ?? fixture.originalSchedule.date;
          const reported = reportedKickoff.utc ?? reportedKickoff.date;
          observations.push(`${matchId}: different kickoff dates or times, ${OPENFOOTBALL} ${scheduled}, ${FOOTBALL_DATA} ${reported}.`);
        }
        if (reportedKickoff.time || day !== fixture.originalSchedule.date) fixture.kickoff = reportedKickoff;
        fixture.status = 'completed';
        fixture.finalScore = score;
        fixture.finalScoreSource = FOOTBALL_DATA;
        stats.set(matchId, matchStats);
      }
    }
    return { season, fixtures: [...fixtures.values()].sort(compareKickoffs), stats, observations,
      openFootball: { fixtures: originalFixtures, savedAt: scheduleSource.value.savedAt },
      footballData: { fixtures: resultsFixtures.sort(compareKickoffs), stats: resultsStats,
        savedAt: resultsSource.status === 'fulfilled' ? resultsSource.value.savedAt : null },
    };
  }
}
