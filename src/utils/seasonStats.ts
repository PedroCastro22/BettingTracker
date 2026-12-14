import type { Match, OptaMetricSet, OptaStatsByCompetition, OptaTeamStats } from '../types';

type TeamMatchStats = {
  shots: number;
  shotsOnTarget: number;
};

type SeasonStatsUpdateResult = {
  statsByCompetition: OptaStatsByCompetition;
  applied: boolean;
  changed: boolean;
};

function normalizeTeamName(value: string): string {
  return value.trim().toLowerCase();
}

function roundTo(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function isValidTeamMatchStats(stats: { shots?: number; shotsOnTarget?: number }): stats is TeamMatchStats {
  return (
    typeof stats.shots === 'number' &&
    typeof stats.shotsOnTarget === 'number' &&
    !Number.isNaN(stats.shots) &&
    !Number.isNaN(stats.shotsOnTarget) &&
    stats.shotsOnTarget <= stats.shots
  );
}

function matchHasSeasonStats(match: Match): boolean {
  return (
    isValidTeamMatchStats({
      shots: match.actualHomeShots,
      shotsOnTarget: match.actualHomeShotsOnTarget,
    }) &&
    isValidTeamMatchStats({
      shots: match.actualAwayShots,
      shotsOnTarget: match.actualAwayShotsOnTarget,
    })
  );
}

function updateMetricAverage(metric: OptaMetricSet, stat: TeamMatchStats, direction: 1 | -1): OptaMetricSet {
  if (!canUpdateMetric(metric)) {
    return metric;
  }

  const currentMatchesPlayed = metric.matchesPlayed;
  const nextMatchesPlayed = currentMatchesPlayed + direction;
  if (nextMatchesPlayed <= 0) {
    return {
      ...metric,
      avgShots: 0,
      avgShotsOnTarget: 0,
      matchesPlayed: 0,
    };
  }

  return {
    ...metric,
    avgShots: roundTo((metric.avgShots * currentMatchesPlayed + stat.shots * direction) / nextMatchesPlayed),
    avgShotsOnTarget: roundTo(
      (metric.avgShotsOnTarget * currentMatchesPlayed + stat.shotsOnTarget * direction) / nextMatchesPlayed,
    ),
    matchesPlayed: nextMatchesPlayed,
  };
}

function canUpdateMetric(metric: OptaMetricSet): metric is OptaMetricSet & { matchesPlayed: number } {
  return typeof metric.matchesPlayed === 'number' && !Number.isNaN(metric.matchesPlayed) && metric.matchesPlayed >= 0;
}

function updateTeamMetric(
  team: OptaTeamStats,
  mode: 'attacking' | 'defending',
  stat: TeamMatchStats,
  direction: 1 | -1,
): { team: OptaTeamStats; changed: boolean } {
  const currentMetric = team[mode];
  const nextMetric = updateMetricAverage(currentMetric, stat, direction);

  if (nextMetric === currentMetric) {
    return { team, changed: false };
  }

  return {
    team: {
      ...team,
      [mode]: nextMetric,
    },
    changed: true,
  };
}

function applyTeamUpdate(
  teams: OptaTeamStats[],
  teamName: string,
  mode: 'attacking' | 'defending',
  stat: TeamMatchStats,
  direction: 1 | -1,
): { teams: OptaTeamStats[]; changed: boolean } {
  const teamIndex = teams.findIndex((team) => normalizeTeamName(team.team) === normalizeTeamName(teamName));

  if (teamIndex === -1) {
    return { teams, changed: false };
  }

  const result = updateTeamMetric(teams[teamIndex], mode, stat, direction);
  if (!result.changed) {
    return { teams, changed: false };
  }

  const nextTeams = [...teams];
  nextTeams[teamIndex] = result.team;
  return { teams: nextTeams, changed: true };
}

function applyCompletedMatch(
  statsByCompetition: OptaStatsByCompetition,
  match: Match,
  direction: 1 | -1,
): SeasonStatsUpdateResult {
  if (!matchHasSeasonStats(match)) {
    return { statsByCompetition, applied: false, changed: false };
  }

  const competitionStats = statsByCompetition[match.competition];
  if (!competitionStats) {
    return { statsByCompetition, applied: false, changed: false };
  }

  const homeAttacking = {
    shots: match.actualHomeShots,
    shotsOnTarget: match.actualHomeShotsOnTarget,
  };
  const awayAttacking = {
    shots: match.actualAwayShots,
    shotsOnTarget: match.actualAwayShotsOnTarget,
  };

  if (!isValidTeamMatchStats(homeAttacking) || !isValidTeamMatchStats(awayAttacking)) {
    return { statsByCompetition, applied: false, changed: false };
  }

  const homeTeam = competitionStats.teams.find(
    (team) => normalizeTeamName(team.team) === normalizeTeamName(match.homeTeam),
  );
  const awayTeam = competitionStats.teams.find(
    (team) => normalizeTeamName(team.team) === normalizeTeamName(match.awayTeam),
  );

  if (
    !homeTeam ||
    !awayTeam ||
    !canUpdateMetric(homeTeam.attacking) ||
    !canUpdateMetric(homeTeam.defending) ||
    !canUpdateMetric(awayTeam.attacking) ||
    !canUpdateMetric(awayTeam.defending)
  ) {
    return { statsByCompetition, applied: false, changed: false };
  }

  let nextTeams = competitionStats.teams;
  let changed = false;

  [
    { teamName: match.homeTeam, mode: 'attacking' as const, stat: homeAttacking },
    { teamName: match.homeTeam, mode: 'defending' as const, stat: awayAttacking },
    { teamName: match.awayTeam, mode: 'attacking' as const, stat: awayAttacking },
    { teamName: match.awayTeam, mode: 'defending' as const, stat: homeAttacking },
  ].forEach((update) => {
    const result = applyTeamUpdate(nextTeams, update.teamName, update.mode, update.stat, direction);
    nextTeams = result.teams;
    changed = changed || result.changed;
  });

  if (!changed) {
    return { statsByCompetition, applied: false, changed: false };
  }

  return {
    statsByCompetition: {
      ...statsByCompetition,
      [match.competition]: {
        ...competitionStats,
        teams: nextTeams,
      },
    },
    applied: true,
    changed: true,
  };
}

export function updateSeasonStatsForSavedMatch(
  statsByCompetition: OptaStatsByCompetition,
  nextMatch: Match,
  previousMatch?: Match,
): SeasonStatsUpdateResult {
  const shouldRemovePrevious = previousMatch?.seasonStatsApplied === true;
  const removed = shouldRemovePrevious
    ? applyCompletedMatch(statsByCompetition, previousMatch, -1)
    : { statsByCompetition, applied: false, changed: false };
  const added = applyCompletedMatch(removed.statsByCompetition, nextMatch, 1);

  return {
    statsByCompetition: added.statsByCompetition,
    applied: added.applied,
    changed: removed.changed || added.changed,
  };
}

export function removeSeasonStatsForMatch(
  statsByCompetition: OptaStatsByCompetition,
  match: Match,
): SeasonStatsUpdateResult {
  if (!match.seasonStatsApplied) {
    return { statsByCompetition, applied: false, changed: false };
  }

  return applyCompletedMatch(statsByCompetition, match, -1);
}
