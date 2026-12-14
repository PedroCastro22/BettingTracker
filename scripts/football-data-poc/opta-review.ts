import { compareStats, playedDate } from './comparison.ts';
import type { PairedMatch } from './comparison.ts';
import type { Fixture, MatchStats, TeamMatchStats } from './types.ts';

const hub = 'https://optaplayerstats.statsperform.com/en_GB/soccer';
const competition = `${hub}/primera-divisi%C3%B3n-2026-2027/830epggffy1nfkfyrtpqdwhlg`;
const currentFixtures = 'https://optaplayerstats.statsperform.com/es_ES/soccer/laliga-2026-2027/830epggffy1nfkfyrtpqdwhlg/fixtures';
const analyst = 'https://theanalyst.com/competition/la-liga/stats';

function stat([goals, totalShots, shotsOnTarget, xg]: [number, number, number, number]): TeamMatchStats {
  return { goals, totalShots, shotsOnTarget, xg };
}

// Manually recorded in Phase 1, with the corresponding match pages documented in the README.
const optaNotes = new Map([
  ['es.1:2026-27:barcelona:atletico', { date: '2026-12-02', path: 'view/8zwgt0aershxs6kffs1s8ox78',
    home: stat([2, 13, 7, 2.557]), away: stat([1, 10, 5, 0.571]) }],
  ['es.1:2026-27:real-sociedad:real-madrid', { date: '2026-12-02', path: 'view/90jgc1ikn6gfk99ko3nxktb84',
    home: stat([0, 8, 3, 0.249]), away: stat([4, 16, 9, 1.609]) }],
  ['es.1:2026-27:sevilla:malaga', { date: '2026-12-07', path: 'sevilla-vs-m%C3%A1laga/8avxktdkibtrz3ff239krynf8',
    home: stat([6, 17, 9, 2.347]), away: stat([1, 9, 1, 0.375]) }],
]);

export function optaReview(season: string, fixtures: Fixture[], stats: ReadonlyMap<string, MatchStats>, paired: PairedMatch[]) {
  const seasonFixtures = season === '2026-27' ? currentFixtures : hub;
  const pairs: PairedMatch[] = [];
  const ranked = fixtures.filter(({ status, id }) => status === 'completed' && stats.has(id)).map((fixture) => ({
    fixture, pitch: stats.get(fixture.id)!, reference: paired.find((pair) => pair.fixture.id === fixture.id)?.reference ?? null,
  }));
  const selected = new Map<string, { match: typeof ranked[number]; reasons: string[] }>();
  function add(match: typeof ranked[number], reason: string) {
    const previous = selected.get(match.fixture.id);
    if (previous) previous.reasons.push(reason);
    else selected.set(match.fixture.id, { match, reasons: [reason] });
  }

  for (const match of ranked) {
    const note = optaNotes.get(match.fixture.id);
    if (!note || playedDate(match.fixture) !== note.date) continue;
    add(match, 'Phase 1 manual Opta observation');
    pairs.push({ fixture: match.fixture, referenceFixture: match.fixture, pitch: match.pitch,
      reference: { fixtureId: match.fixture.id, source: 'Opta manual Phase 1 observation', period: 'regulation', home: note.home, away: note.away } });
  }

  const total = (match: typeof ranked[number], metric: keyof TeamMatchStats) =>
    match.pitch.home[metric] === null || match.pitch.away[metric] === null ? null : match.pitch.home[metric] + match.pitch.away[metric];
  function extremes(metric: 'goals' | 'totalShots', direction: 1 | -1, label: string) {
    ranked.flatMap((match) => {
      const value = total(match, metric);
      return value === null ? [] : [{ match, value }];
    }).sort((a, b) => direction * (a.value - b.value)).slice(0, 3).forEach(({ match }) => add(match, label));
  }
  extremes('goals', -1, 'High total goals');
  extremes('goals', 1, 'Low total goals');
  extremes('totalShots', -1, 'High total shots');
  extremes('totalShots', 1, 'Low total shots');
  const discrepancies = compareStats(paired).discrepancies;
  const differenceRank = discrepancies.map(({ fixtureId, differences }) => ({ fixtureId,
    settlement: differences.filter((d) => d.metric !== 'xg' && d.difference !== null).length,
    xg: Math.max(...differences.filter((d) => d.metric === 'xg').map((d) => Math.abs(d.difference ?? 0)), 0),
  })).sort((a, b) => b.settlement - a.settlement || b.xg - a.xg);
  for (const item of differenceRank.slice(0, 8)) {
    if (!item.settlement && !item.xg) continue;
    const match = ranked.find(({ fixture }) => fixture.id === item.fixtureId);
    if (match) add(match, item.settlement ? 'PitchAPI and Football-Data settlement metric disagreement' : 'PitchAPI and Football-Data xG disagreement');
  }
  const represented = new Set([...selected.values()].flatMap(({ match: { fixture } }) => [fixture.homeTeam.id, fixture.awayTeam.id]));
  for (const match of ranked) {
    const { homeTeam, awayTeam } = match.fixture;
    if (!represented.has(homeTeam.id) || !represented.has(awayTeam.id)) {
      add(match, 'Adds a club to the sample');
      represented.add(homeTeam.id);
      represented.add(awayTeam.id);
    }
  }
  for (const match of [...ranked].reverse()) {
    if (selected.size >= 20) break;
    if (!selected.has(match.fixture.id)) add(match, 'Recent completed fixture');
  }

  return { referenceHub: hub, seasonFixtures, targetFixtures: 20, checkedFixtures: pairs.length,
    exactAndToleranceComparison: compareStats(pairs), fixtures: [...selected.values()].map(({ match, reasons }) => {
      const { fixture, pitch, reference } = match;
      const observed = pairs.find((pair) => pair.fixture.id === fixture.id)?.reference ?? null;
      const note = optaNotes.get(fixture.id);
      return { fixtureId: fixture.id, pitchId: fixture.providerId, round: fixture.matchday, date: playedDate(fixture),
        homeTeam: fixture.homeTeam.name, awayTeam: fixture.awayTeam.name, reasons,
        optaUrl: note && observed ? `${competition}/match/${note.path}/match-details` : seasonFixtures,
        pitch: { home: pitch.home, away: pitch.away }, footballData: reference ? { home: reference.home, away: reference.away } : null,
        opta: observed ? { home: observed.home, away: observed.away } : { home: null, away: null },
      };
    }) };
}

const analystNotes = [
  { team: 'barcelona', mode: 'attacking', values: stat([3.875, 20.500, 7.938, 3.259]) },
  { team: 'barcelona', mode: 'defending', values: stat([1.125, 7.250, 3.563, 1.041]) },
  { team: 'real-madrid', mode: 'attacking', values: stat([2.438, 17.625, 7.125, 2.369]) },
  { team: 'real-madrid', mode: 'defending', values: stat([0.875, 11.813, 3.938, 0.963]) },
] as const;

export function analystReview(pairs: PairedMatch[], referenceFixtures: Fixture[]) {
  return { source: analyst, snapshot: 'Phase 1 manually observed 16-match team totals divided by matches and displayed to three decimals',
    teams: analystNotes.map((note) => {
      const club = (fixture: Fixture) => fixture.homeTeam.id === note.team || fixture.awayTeam.id === note.team;
      const sample = pairs.filter((pair) => club(pair.fixture));
      const sameSnapshot = sample.length === 16 && referenceFixtures.filter(club).length === 16 && sample.every(({ fixture, referenceFixture }) =>
        playedDate(fixture) === playedDate(referenceFixture) && fixture.finalScore?.home === referenceFixture.finalScore?.home &&
        fixture.finalScore?.away === referenceFixture.finalScore?.away);
      if (!sameSnapshot) return { ...note, pitch: null, difference: null, reason: 'The paired fixtures do not reproduce the previously verified 16-match sample.' };
      const calculate = (metric: keyof TeamMatchStats) => {
        const values = sample.map(({ fixture, pitch }) => {
          const ownSide = fixture.homeTeam.id === note.team ? 'home' : 'away';
          return pitch[note.mode === 'attacking' ? ownSide : ownSide === 'home' ? 'away' : 'home'][metric];
        });
        return values.every((x) => x !== null) ? values.reduce((sum, x) => sum + x, 0) / values.length : null;
      };
      const pitch = { goals: calculate('goals'), totalShots: calculate('totalShots'), shotsOnTarget: calculate('shotsOnTarget'), xg: calculate('xg') };
      const difference = Object.fromEntries((Object.keys(pitch) as (keyof TeamMatchStats)[]).map((key) => [key,
        pitch[key] === null ? null : (Math.round((pitch[key] + Number.EPSILON) * 1000) / 1000) - (note.values[key] ?? 0)]));
      return { ...note, pitch, difference, fixtureIds: sample.map(({ fixture }) => fixture.id) };
    }) };
}
