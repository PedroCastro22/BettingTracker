import { metrics, teamAverages } from './averages.ts';
import { sides } from './pitch-provider.ts';
import type { Fixture, MatchStats, TeamMatchStats } from './types.ts';

type FixtureSet = { fixtures: Fixture[]; stats: ReadonlyMap<string, MatchStats> };
export type PairedMatch = { fixture: Fixture; referenceFixture: Fixture; pitch: MatchStats; reference: MatchStats };
const madridDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' });

export function playedDate(fixture: Fixture) {
  return fixture.kickoff.utc ? madridDate.format(new Date(fixture.kickoff.utc)) : fixture.kickoff.date;
}

export const percentage = (count: number, total: number) => total ? count * 100 / total : null;

function byId(fixtures: Fixture[]) {
  return new Map(fixtures.map((fixture) => [fixture.id, fixture]));
}

const brief = (fixture: Fixture) => ({ fixtureId: fixture.id, providerId: fixture.providerId,
  home: fixture.homeTeam.name, away: fixture.awayTeam.name, kickoff: fixture.kickoff, matchday: fixture.matchday,
  score: fixture.finalScore, status: fixture.status });

export function compareSchedules(pitch: Fixture[], reference: Fixture[]) {
  const referenceById = byId(reference);
  const pitchById = byId(pitch);
  const differences = pitch.flatMap((fixture) => {
    const other = referenceById.get(fixture.id);
    if (!other) return [];
    const dateDiffers = Boolean(playedDate(fixture) && playedDate(other) && playedDate(fixture) !== playedDate(other));
    const timeDiffers = Boolean(fixture.kickoff.utc && other.kickoff.utc && fixture.kickoff.utc !== other.kickoff.utc);
    const scoreDiffers = Boolean(fixture.finalScore && other.finalScore &&
      (fixture.finalScore.home !== other.finalScore.home || fixture.finalScore.away !== other.finalScore.away));
    const statusDiffers = fixture.status !== other.status;
    const roundDiffers = Boolean(fixture.matchday && other.matchday && fixture.matchday !== other.matchday);
    return dateDiffers || timeDiffers || scoreDiffers || statusDiffers || roundDiffers
      ? [{ dateDiffers, timeDiffers, scoreDiffers, statusDiffers, roundDiffers, pitch: brief(fixture), reference: brief(other) }] : [];
  });
  const pitchOnly = pitch.filter((fixture) => !referenceById.has(fixture.id)).map(brief);
  const referenceOnly = reference.filter((fixture) => !pitchById.has(fixture.id)).map(brief);
  return { matched: pitch.length - pitchOnly.length, pitchOnly, referenceOnly, differences, counts: {
    date: differences.filter((d) => d.dateDiffers).length, time: differences.filter((d) => d.timeDiffers).length,
    finalScore: differences.filter((d) => d.scoreDiffers).length, status: differences.filter((d) => d.statusDiffers).length,
    matchday: differences.filter((d) => d.roundDiffers).length,
    pitchWithReportedTime: pitch.filter((f) => f.kickoff.reportedUtc).length,
    referenceWithTime: reference.filter((f) => f.kickoff.utc).length,
  } };
}

export function pairCompleted(pitch: FixtureSet, reference: FixtureSet) {
  const completedPitch = pitch.fixtures.filter((fixture) => fixture.status === 'completed');
  const completedReference = reference.fixtures.filter((fixture) => fixture.status === 'completed');
  const referenceById = byId(completedReference);
  const pitchIds = byId(completedPitch);
  const pairs: PairedMatch[] = [];
  for (const fixture of completedPitch) {
    const referenceFixture = referenceById.get(fixture.id);
    const pitchStats = pitch.stats.get(fixture.id);
    const referenceStats = reference.stats.get(fixture.id);
    if (referenceFixture && pitchStats && referenceStats) pairs.push({ fixture, referenceFixture, pitch: pitchStats, reference: referenceStats });
  }
  return { pairs, pitchOnly: completedPitch.filter((f) => !referenceById.has(f.id)).map(brief),
    referenceOnly: completedReference.filter((f) => !pitchIds.has(f.id)).map(brief),
    pairedFixtureIdsWithoutStats: completedPitch.filter((f) => referenceById.has(f.id) &&
      (!pitch.stats.has(f.id) || !reference.stats.has(f.id))).map((f) => f.id) };
}

export function compareStats(pairs: PairedMatch[]) {
  function describe(metric: keyof TeamMatchStats, selectedSides: readonly ('home' | 'away')[]) {
    const values = pairs.flatMap((pair) => selectedSides.map((side) => [pair.pitch[side][metric], pair.reference[side][metric]] as const));
    const diffs = values.flatMap(([pitch, reference]) => pitch === null || reference === null ? [] : [Math.abs(pitch - reference)]);
    const exact = diffs.filter((difference) => difference === 0).length;
    const tolerances = metric === 'xg' ? Object.fromEntries([0, 0.01, 0.05, 0.10].map((tolerance) => {
      const count = diffs.filter((difference) => difference <= tolerance + (tolerance ? 1e-12 : 0)).length;
      return [tolerance.toFixed(2), { count, percentage: percentage(count, diffs.length) }];
    })) : undefined;
    return { compared: diffs.length, pitchMissing: values.filter(([value]) => value === null).length,
      referenceMissing: values.filter(([, value]) => value === null).length, exact, exactPercentage: percentage(exact, diffs.length),
      meanAbsoluteDifference: diffs.length ? diffs.reduce((sum, value) => sum + value, 0) / diffs.length : null,
      maximumAbsoluteDifference: diffs.length ? Math.max(...diffs) : null, tolerances };
  }
  const discrepancies = pairs.flatMap(({ fixture, pitch, reference }) => {
    const differences = sides.flatMap((side) => metrics.flatMap((metric) => {
      const left = pitch[side][metric];
      const right = reference[side][metric];
      return left === right ? [] : [{ side, metric, pitch: left, reference: right,
        difference: left === null || right === null ? null : left - right }];
    }));
    return differences.length ? [{ ...brief(fixture), differences }] : [];
  });
  return { matchedFixtures: pairs.length, fixturesWithDiscrepancies: discrepancies.length,
    fixturesWithNumericDiscrepancies: discrepancies.filter((f) => f.differences.some((d) => d.difference !== null)).length,
    metrics: Object.fromEntries(metrics.map((metric) => [metric, { both: describe(metric, sides), home: describe(metric, ['home']),
      away: describe(metric, ['away']) }])), discrepancies };
}

export function commonStatistics(pairs: PairedMatch[]) {
  const stats = { pitch: new Map<string, MatchStats>(), reference: new Map<string, MatchStats>() };
  for (const pair of pairs) {
    for (const name of ['pitch', 'reference'] as const) {
      const input = pair[name];
      const keep = (side: 'home' | 'away') => Object.fromEntries(metrics.map((metric) => [metric,
        pair.pitch[side][metric] === null || pair.reference[side][metric] === null ? null : input[side][metric],
      ])) as unknown as TeamMatchStats;
      stats[name].set(pair.fixture.id, { ...input, home: keep('home'), away: keep('away') });
    }
  }
  return stats;
}

export function compareAverages(pairs: PairedMatch[], participants: Fixture[]) {
  const cutoffFixtures = pairs.map(({ fixture }) => fixture);
  const stats = commonStatistics(pairs);
  // Retain participating teams that have no comparable results yet without adding to their sample.
  const identifiers = new Set(cutoffFixtures.map(({ id }) => id));
  const fixtures = [...cutoffFixtures, ...participants.filter(({ id }) => !identifiers.has(id))
    .map((fixture) => ({ ...fixture, status: 'unknown' as const }))];
  return [null, 3, 5, 10].map((window) => {
    const pitch = teamAverages(fixtures, stats.pitch, window ?? 1);
    const reference = teamAverages(fixtures, stats.reference, window ?? 1);
    return { window: window ?? 'season', teams: pitch.map((team, index) => {
      const other = reference[index];
      const pitchAverage = window ? team.recent : team.season;
      const referenceAverage = window ? other.recent : other.season;
      const differences = (['attacking', 'defending'] as const).flatMap((mode) => metrics.map((metric) => {
        const left = pitchAverage[mode][metric].average;
        const right = referenceAverage[mode][metric].average;
        return { mode, metric, difference: left == null || right == null ? null : left - right };
      }));
      return { team: team.team, fixtureIds: window ? team.recent.fixtureIds : cutoffFixtures.filter((fixture) =>
        fixture.homeTeam.id === team.team.id || fixture.awayTeam.id === team.team.id).map(({ id }) => id),
        pitch: pitchAverage, reference: referenceAverage, differences };
    }) };
  });
}
