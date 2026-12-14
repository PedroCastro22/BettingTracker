import { loadAppModelHelpers } from './app-models.ts';
import { metrics, teamAverages } from './averages.ts';
import { percentage, playedDate } from './comparison.ts';
import type { PairedMatch } from './comparison.ts';
import { checkedKickoffs } from './kickoff-evidence.ts';
import { sides } from './pitch-provider.ts';
import type { Fixture, MatchStats, TeamMatchStats } from './types.ts';
import type { Match, OptaMatchPrediction, OptaMetricSet, OptaTeamStats, PredictionLine } from '../../src/types.ts';
import { calculateMatchResults, calculateOptaMatchPrediction } from '../../src/utils/predictions.ts';

const lines = ['predictedTotalGoalsLine', 'predictedTotalShotsLine', 'predictedShotsOnTargetLine'] as const;
const projections = ['projectedHomeXg', 'projectedAwayXg', 'projectedTotalXg', 'predictedHomeGoals', 'predictedAwayGoals',
  'predictedTotalGoals', 'predictedTotalShots', 'predictedShotsOnTarget'] as const;
const settledMetrics = ['totalShots', 'shotsOnTarget', 'combined'] as const;
const models = ['Last 5 Matches', 'Season-profile calculation'] as const;
type Model = typeof models[number];

function matchTiming(pair: PairedMatch) {
  const official = checkedKickoffs[pair.fixture.id];
  if (official) return { date: official.madridDate, earliest: official.utc, latest: official.utc, source: official.source };
  const first = pair.fixture.kickoff.utc;
  const second = pair.referenceFixture.kickoff.utc;
  const date = playedDate(pair.fixture);
  if (!first || !second || !date || date !== playedDate(pair.referenceFixture)) return null;
  return { date, earliest: first < second ? first : second, latest: first < second ? second : first, source: null };
}

export function historicalInputs(candidate: PairedMatch, pairs: PairedMatch[]) {
  const target = matchTiming(candidate);
  if (!target) return [];
  return pairs.flatMap((pair) => {
    const { fixture, referenceFixture, pitch, reference } = pair;
    const previous = matchTiming(pair);
    if (!previous || previous.date >= target.date || Date.parse(previous.latest) + 3 * 3_600_000 > Date.parse(target.earliest)) return [];
    if (fixture.id === candidate.fixture.id || fixture.status !== 'completed' || referenceFixture.status !== 'completed') return [];
    if (!sides.every((side) => metrics.every((metric) => pitch[side][metric] !== null && reference[side][metric] !== null))) return [];
    return [{ pair, time: previous.latest }];
  }).sort((a, b) => a.time.localeCompare(b.time) || a.pair.fixture.id.localeCompare(b.pair.fixture.id)).map(({ pair }) => pair);
}

function asMatch(fixture: Fixture, stats: MatchStats, prediction?: OptaMatchPrediction): Match {
  const total = (metric: keyof TeamMatchStats) => stats.home[metric] === null || stats.away[metric] === null
    ? undefined : stats.home[metric] + stats.away[metric];
  return {
    id: fixture.id, date: playedDate(fixture) ?? '', competition: fixture.season.competition.name,
    homeTeam: fixture.homeTeam.name, awayTeam: fixture.awayTeam.name,
    predictedHomeGoals: prediction?.predictedHomeGoals ?? 0, predictedAwayGoals: prediction?.predictedAwayGoals ?? 0,
    predictedTotalGoalsLine: prediction?.predictedTotalGoalsLine, predictedTotalShotsLine: prediction?.predictedTotalShotsLine,
    predictedShotsOnTargetLine: prediction?.predictedShotsOnTargetLine,
    actualHomeGoals: stats.home.goals ?? undefined, actualAwayGoals: stats.away.goals ?? undefined,
    actualHomeShots: stats.home.totalShots ?? undefined, actualAwayShots: stats.away.totalShots ?? undefined,
    actualHomeShotsOnTarget: stats.home.shotsOnTarget ?? undefined, actualAwayShotsOnTarget: stats.away.shotsOnTarget ?? undefined,
    actualTotalShots: total('totalShots'), actualShotsOnTarget: total('shotsOnTarget'),
  };
}

const sameLine = (left: PredictionLine, right: PredictionLine) => left.value === right.value && left.direction === right.direction;

export function comparePredictions(pairs: PairedMatch[]) {
  const app = loadAppModelHelpers();
  const skipped: { fixtureId: string; reason: string }[] = [];
  const cases = pairs.flatMap((candidate) => {
    const { fixture } = candidate;
    const history = historicalInputs(candidate, pairs);
    function run(source: 'pitch' | 'reference' | 'xgOnly') {
      const sourceStats = (pair: PairedMatch) => source === 'xgOnly' ? { ...pair.reference,
        home: { ...pair.reference.home, xg: pair.pitch.home.xg }, away: { ...pair.reference.away, xg: pair.pitch.away.xg },
      } : pair[source];
      const stats = new Map(history.map((pair) => [pair.fixture.id, sourceStats(pair)]));
      const teams = teamAverages(history.map((pair) => pair.fixture), stats, 5);
      function profile(id: string): OptaTeamStats | null {
        const value = teams.find(({ team }) => team.id === id);
        if (!value?.season.completedMatches) return null;
        function metric(mode: 'attacking' | 'defending'): OptaMetricSet {
          const sample = value!.season[mode];
          return { avgXg: sample.xg.average!, goalsVsXg: sample.goals.average! - sample.xg.average!,
            avgShots: sample.totalShots.average!, avgShotsOnTarget: sample.shotsOnTarget.average!,
            matchesPlayed: value!.season.completedMatches };
        }
        return { id, team: value.team.name, attacking: metric('attacking'), defending: metric('defending') };
      }
      const home = profile(fixture.homeTeam.id);
      const away = profile(fixture.awayTeam.id);
      if (!home || !away) return null;
      const projectedHomeXg = app.blendedExpectedGoals(home.attacking, away.defending);
      const projectedAwayXg = app.blendedExpectedGoals(away.attacking, home.defending);
      const xg = { projectedHomeXg, projectedAwayXg, projectedTotalXg: projectedHomeXg + projectedAwayXg };
      const recent = app.lastFive(home, away, history.map((pair) => asMatch(pair.fixture, sourceStats(pair))));
      if (!recent) throw new Error('The app failed to generate a Last 5 Matches prediction from complete paired inputs.');
      return { home, away, output: { 'Last 5 Matches': { ...recent, ...xg },
        'Season-profile calculation': { ...calculateOptaMatchPrediction(home, away), ...xg } } };
    }

    const pitch = run('pitch');
    const reference = run('reference');
    const xgOnly = run('xgOnly');
    if (!pitch || !reference || !xgOnly) {
      skipped.push({ fixtureId: fixture.id, reason: 'No eligible complete prior match for one or both teams, or an unknown target kickoff.' });
      return [];
    }
    const maxTeamAverageXgDelta = Math.max(...(['home', 'away'] as const).flatMap((side) =>
      (['attacking', 'defending'] as const).map((mode) =>
        Math.abs(pitch[side][mode].avgXg - reference[side][mode].avgXg))));
    return [{ fixtureId: fixture.id, kickoff: fixture.kickoff.utc, referenceKickoff: candidate.referenceFixture.kickoff.utc,
      commonCutoff: matchTiming(candidate)?.earliest, cutoffSource: matchTiming(candidate)?.source,
      historyFixtureIds: history.map((pair) => pair.fixture.id), homeSample: pitch.home.attacking.matchesPlayed,
      awaySample: pitch.away.attacking.matchesPlayed, maxTeamAverageXgDelta, models: models.map((model: Model) => {
        const left = pitch.output[model];
        const right = reference.output[model];
        const changed = lines.filter((line) => !sameLine(left[line], right[line]));
        const scorelineChanged = left.predictedHomeGoals !== right.predictedHomeGoals || left.predictedAwayGoals !== right.predictedAwayGoals;
        const settlement = [left, right].map((fixed, index) => {
          const a = calculateMatchResults(asMatch(fixture, candidate.pitch, fixed));
          const b = calculateMatchResults(asMatch(fixture, candidate.reference, fixed));
          // Hold goals fixed to isolate the effect of shot inputs on the combined result.
          const goalsFixed = calculateMatchResults(asMatch(fixture, { ...candidate.reference,
            home: { ...candidate.reference.home, goals: candidate.pitch.home.goals },
            away: { ...candidate.reference.away, goals: candidate.pitch.away.goals },
          }, fixed));
          const statuses = { ...b, combined: goalsFixed.combined };
          const comparable = settledMetrics.filter((metric) => (a[metric] === 'win' || a[metric] === 'loss') &&
            (statuses[metric] === 'win' || statuses[metric] === 'loss'));
          return { fixedPredictionFrom: index ? 'Football-Data' : 'PitchAPI', pitch: a, reference: b,
            referenceCombinedHoldingGoalsFixed: goalsFixed.combined, comparable,
            flipped: comparable.filter((metric) => a[metric] !== statuses[metric]) };
        });
        return { model, pitch: left, reference: right, changed, scorelineChanged, settlement,
          xgOnlyGoalsLine: xgOnly.output[model].predictedTotalGoalsLine,
          xgOnlyGoalLineChanged: !sameLine(right.predictedTotalGoalsLine, xgOnly.output[model].predictedTotalGoalsLine) };
      }) }];
  });

  const summary = models.map((model, i) => {
    const outcomes = cases.map((item) => item.models[i]);
    const unchanged = outcomes.filter(({ changed }) => !changed.length).length;
    const xgOnly = cases.filter((item) => item.models[i].xgOnlyGoalLineChanged);
    return { model, fixtures: cases.length, allThreeLinesIdentical: unchanged,
      allThreeLinesIdenticalPercentage: percentage(unchanged, cases.length),
      allLinesAndScorelineIdenticalPercentage: percentage(outcomes.filter((p) => !p.changed.length && !p.scorelineChanged).length, cases.length),
      lineChanges: Object.fromEntries(lines.map((line) => {
        const count = outcomes.filter(({ changed }) => changed.includes(line)).length;
        return [line, { count, percentage: percentage(count, cases.length) }];
      })),
      scorelineChanges: outcomes.filter(({ scorelineChanged }) => scorelineChanged).length,
      projectedDifferences: Object.fromEntries(projections.map((metric) => {
        const values = outcomes.map(({ pitch, reference }) => pitch[metric] - reference[metric]);
        return [metric, { mean: values.length ? values.reduce((sum, x) => sum + x, 0) / values.length : null,
          meanAbsolute: values.length ? values.reduce((sum, x) => sum + Math.abs(x), 0) / values.length : null }];
      })),
      xgOnlyGoalLineChanges: xgOnly.map(({ fixtureId, maxTeamAverageXgDelta, models: result }) => ({ fixtureId, maxTeamAverageXgDelta,
        baseline: result[i].reference.predictedTotalGoalsLine, xgOnly: result[i].xgOnlyGoalsLine })),
      settlement: ['PitchAPI', 'Football-Data'].map((fixedPredictionFrom, index) => ({ fixedPredictionFrom,
        metrics: Object.fromEntries(settledMetrics.map((metric) => [metric, {
          comparable: outcomes.filter((p) => p.settlement[index].comparable.includes(metric)).length,
          flipped: outcomes.filter((p) => p.settlement[index].flipped.includes(metric)).length,
        }])) })),
    };
  });
  return { kind: 'retrospective', generatedLivePredictions: 0, summary, skipped, cases };
}
