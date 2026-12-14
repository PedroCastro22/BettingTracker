import { parseArgs } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { metrics, teamAverages } from './averages.ts';
import { compareAverages, compareSchedules, compareStats, pairCompleted } from './comparison.ts';
import { checkedKickoffs } from './kickoff-evidence.ts';
import { analystReview, optaReview } from './opta-review.ts';
import { PitchClient } from './pitch-client.ts';
import { PitchApiProvider } from './pitch-provider.ts';
import { PublicDataProvider } from './provider.ts';
import type { TeamMatchStats } from './types.ts';

async function save(path: string, contents: string) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, contents, 'utf8');
}

function optaWorksheet(result: ReturnType<typeof optaReview>) {
  const read = (match: { home: TeamMatchStats | null; away: TeamMatchStats | null } | null) =>
    metrics.map((metric) =>
      `${match?.home?.[metric] ?? '—'} / ${match?.away?.[metric] ?? '—'}`).join(' · ');
  const header = [
    '# La Liga manual Opta validation', '',
    `${result.checkedFixtures} of ${result.fixtures.length} listed fixtures have an existing manual Opta observation.`, '',
    'Open each fixture in the Opta Player Statistics Hub. Record the full-time score, then check both teams’ Total row in Match Summary for shots and shots on target. Use Match Details for xG. Values are home / away and ordered as goals, total shots, shots on target and xG.', '',
    '| Fixture | Sample reason | PitchAPI | Football-Data | Opta |',
    '| --- | --- | --- | --- | --- |',
  ];
  return [...header, ...result.fixtures.map((f) =>
    `| [${f.date ?? 'Date unavailable'} ${f.homeTeam}–${f.awayTeam}](${f.optaUrl}) · MD ${f.round ?? '—'} · ${f.pitchId} | ${f.reasons.join(', ')} | ${read(f.pitch)} | ${read(f.footballData)} | ${read(f.opta)} |`,
  ), ''].join('\n');
}

async function main() {
  const { values } = parseArgs({
    options: {
      competition: { type: 'string', default: 'es.1' },
      season: { type: 'string', default: '2026-27' },
      recent: { type: 'string', default: '5' },
      before: { type: 'string' },
      match: { type: 'string', multiple: true },
      offline: { type: 'boolean' },
      provider: { type: 'string', default: 'csv' },
      compare: { type: 'boolean' },
      'skip-rounds': { type: 'boolean' },
      refresh: { type: 'boolean' },
      report: { type: 'string' },
      'opta-worksheet': { type: 'string' },
      help: { type: 'boolean' },
    },
  });

  if (values.help) {
    console.log([
      'node --experimental-strip-types scripts/football-data-poc/index.ts [options]',
      '  --competition es.1      OpenFootball competition code (La Liga)',
      '  --season 2026-27        Season in YYYY-YY format',
      '  --recent 5              Number of completed matches in the recent-form window',
      '  --before YYYY-MM-DD     Exclude this date and later from averages',
      '  --match FIXTURE_ID      Choose a fixture to inspect (repeatable, defaults to latest three completed)',
      '  --offline               Use existing files from .cache/football-data-poc',
      '  --provider csv|pitchapi Source provider (defaults to csv)',
      '  --compare               Compare PitchAPI with the cached CSV and OpenFootball snapshots',
      '  --skip-rounds           Skip PitchAPI match-detail requests for native matchdays',
      '  --refresh               Fetch fresh PitchAPI responses even when cached copies are recent',
      '  --report PATH           Write the full JSON report to a file',
      '  --opta-worksheet PATH   Write the manual Opta worksheet as Markdown (requires --compare)',
    ].join('\n'));
    return;
  }

  const recent = Number(values.recent);
  if (!/^\d+$/.test(values.recent) || !Number.isSafeInteger(recent) || recent < 1) {
    throw new Error('--recent must be a positive integer.');
  }
  if (values.before) {
    const date = new Date(values.before);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(values.before) ||
      !Number.isFinite(date.getTime()) || !date.toISOString().startsWith(values.before)) {
      throw new Error('--before must be a valid date in YYYY-MM-DD format.');
    }
  }

  if (values.provider !== 'csv' && values.provider !== 'pitchapi') throw new Error('--provider must be csv or pitchapi.');
  if (values.compare && values.provider !== 'pitchapi') throw new Error('--compare requires --provider pitchapi.');
  if (values['opta-worksheet'] && !values.compare) throw new Error('--opta-worksheet requires --compare.');
  if (values.refresh && (values.offline || values.provider !== 'pitchapi')) throw new Error('--refresh requires online PitchAPI mode.');

  const pitch = values.provider === 'pitchapi' ? await new PitchApiProvider(new PitchClient({ offline: values.offline,
    refresh: values.refresh }), !values['skip-rounds']).loadSeason(values.competition, values.season) : null;
  const { season, fixtures, stats, observations } = pitch ??
    await new PublicDataProvider(Boolean(values.offline)).loadSeason(values.competition, values.season);
  const completed = fixtures.filter((fixture) => fixture.status === 'completed');
  const byId = new Map(fixtures.map((fixture) => [fixture.id, fixture]));
  const selectedIds = values.match ? [...new Set(values.match)] : completed.slice(-3).map(({ id }) => id);
  const selectedMatches = selectedIds.map((id) => {
    const fixture = byId.get(id);
    if (!fixture) throw new Error(`Fixture ${id} was not found in ${season.competition.name} ${season.name}.`);
    const statistics = stats.get(id) ?? null;
    return {
      fixtureId: id,
      status: fixture.status,
      statistics,
      unavailableReason: statistics ? null : fixture.status === 'completed'
        ? 'No usable match statistics are available.'
        : 'Fixture is not confirmed complete.',
    };
  });
  const statisticsCoverage = [...stats.values()].filter(({ home, away }) =>
    [...Object.values(home), ...Object.values(away)].every((value) => value !== null),
  ).length;
  const scheduled = fixtures.filter((fixture) => fixture.status === 'scheduled').length;

  let comparison;
  if (values.compare && pitch) {
    const { comparePredictions } = await import('./prediction-comparison.ts');
    try {
      const baseline = await new PublicDataProvider(true).loadSeason(values.competition, values.season);
      const { pairs, ...reconciliation } = pairCompleted(pitch, baseline.footballData);
      const opta = optaReview(season.id, fixtures, stats, pairs);
      comparison = { comparedAgainst: { footballData: baseline.footballData.savedAt, openFootball: baseline.openFootball.savedAt,
        observations: baseline.observations }, schedule: { openFootball: compareSchedules(fixtures, baseline.openFootball.fixtures),
        footballData: compareSchedules(completed, baseline.footballData.fixtures) },
      checkedKickoffs: Object.fromEntries(Object.entries(checkedKickoffs).filter(([id]) => id.startsWith(`es.1:${season.id}:`))),
      reconciliation, footballData: compareStats(pairs), teamAverages: compareAverages(pairs, fixtures),
      predictions: comparePredictions(pairs), opta, analyst: analystReview(pairs, baseline.footballData.fixtures) };
    } catch (error) {
      if (!(error instanceof Error) || !error.message.startsWith('No saved copy of openfootball-')) throw error;
      comparison = { blocker: error.message, opta: optaReview(season.id, fixtures, stats, []) };
    }
    if (values['opta-worksheet']) await save(values['opta-worksheet'], optaWorksheet(comparison.opta));
  }
  const output = JSON.stringify({
    season,
    coverage: {
      fixtures: fixtures.length,
      completed: completed.length,
      scheduled,
      unresolved: fixtures.length - completed.length - scheduled,
      matchedResults: stats.size,
      completedWithAllMetrics: statisticsCoverage,
    },
    averageCutoffExclusive: values.before ?? null,
    fixtures,
    selectedMatches,
    teamAverages: teamAverages(fixtures, stats, recent, values.before),
    ...(pitch ? { statistics: [...stats.values()], pitchAudit: pitch.audit } : {}),
    comparison,
    observations,
  }, null, 2);
  if (values.report) await save(values.report, `${output}\n`);
  console.log(output);
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
