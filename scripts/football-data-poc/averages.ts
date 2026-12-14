import type { Fixture, MatchStats, Team, TeamMatchStats } from './types.ts';

type Sample = { fixtureId: string; attacking: TeamMatchStats; defending: TeamMatchStats };

export const metrics = ['goals', 'totalShots', 'shotsOnTarget', 'xg'] as const;

function averageMetrics(samples: Sample[], side: 'attacking' | 'defending') {
  return Object.fromEntries(metrics.map((metric) => {
    let total = 0;
    let matchesWithValue = 0;
    for (const sample of samples) {
      const value = sample[side][metric];
      if (value === null) continue;
      total += value;
      matchesWithValue += 1;
    }
    return [metric, {
      average: matchesWithValue ? Number((total / matchesWithValue).toFixed(6)) : null,
      matchesWithValue,
    }];
  }));
}

function summarise(samples: Sample[]) {
  return {
    completedMatches: samples.length,
    attacking: averageMetrics(samples, 'attacking'),
    defending: averageMetrics(samples, 'defending'),
  };
}

export function teamAverages(fixtures: Fixture[], stats: ReadonlyMap<string, MatchStats>, recent: number, before?: string) {
  const teams = new Map<string, { team: Team; samples: Sample[] }>();
  for (const fixture of fixtures) {
    const { id, homeTeam, awayTeam, finalScore, status } = fixture;
    for (const team of [homeTeam, awayTeam]) {
      if (!teams.has(team.id)) teams.set(team.id, { team, samples: [] });
    }
    if (status !== 'completed' || (before && (!fixture.kickoff.date || fixture.kickoff.date >= before))) continue;
    const matchStats = stats.get(id);
    const home = matchStats?.home ?? {
      goals: finalScore?.home ?? null, totalShots: null, shotsOnTarget: null, xg: null,
    };
    const away = matchStats?.away ?? {
      goals: finalScore?.away ?? null, totalShots: null, shotsOnTarget: null, xg: null,
    };
    teams.get(homeTeam.id)?.samples.push({ fixtureId: id, attacking: home, defending: away });
    teams.get(awayTeam.id)?.samples.push({ fixtureId: id, attacking: away, defending: home });
  }

  return [...teams.values()].sort((left, right) => left.team.id.localeCompare(right.team.id)).map(({ team, samples }) => {
    const recentSamples = samples.slice(-recent);
    return {
      team,
      season: summarise(samples),
      recent: { requestedMatches: recent, fixtureIds: recentSamples.map(({ fixtureId }) => fixtureId), ...summarise(recentSamples) },
    };
  });
}
