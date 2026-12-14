import type { Match, MatchPredictionResults } from '../src/types.ts';
import { calculateAccuracy, calculateMatchResults } from '../src/utils/predictions.ts';

export const metrics = ['goals', 'totalShots', 'shotsOnTarget', 'exactScoreline', 'combined'] as const;

type MetricAccuracy = {
  wins: number; losses: number; settled: number; percentage: number; pending: number; notSelected: number;
};

export function accuracy(matches: Match[]): Record<keyof MatchPredictionResults, MetricAccuracy> {
  const outcomes = matches.map(calculateMatchResults);
  return Object.fromEntries(metrics.map((metric) => {
    const { wins, total, percentage } = calculateAccuracy(matches, (results) => results[metric]);
    return [metric, {
      wins, losses: total - wins, settled: total, percentage,
      pending: outcomes.filter((result) => result[metric] === 'pending').length,
      notSelected: outcomes.filter((result) => result[metric] === 'not-selected').length,
    }];
  })) as Record<keyof MatchPredictionResults, MetricAccuracy>;
}
