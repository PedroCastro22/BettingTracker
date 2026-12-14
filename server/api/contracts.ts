import type { MatchPredictionResults, OptaTeamStats, PredictionLine } from '../../src/types.ts';

export type Scope = {
  competitionId?: number;
  seasonId?: number;
  seasonLabel?: string;
  collectionId?: number;
  modelId?: number;
};

export type CollectionInput = { seasonLabel: string; modelLabel: string; modelId: number | null };
export type FixtureInput = { seasonId: number; homeTeamId: number; awayTeamId: number; date: string; kickoffAt: string | null };
export type FixtureSelection = { fixtureId: number } | { fixture: FixtureInput };

export type PredictionPayload = {
  predictedHomeGoals: number;
  predictedAwayGoals: number;
  predictedTotalGoalsLine: PredictionLine | null;
  predictedTotalShotsLine: PredictionLine | null;
  predictedShotsOnTargetLine: PredictionLine | null;
  notes: string | null;
};

export const actualFields = [
  'actualHomeGoals', 'actualAwayGoals', 'actualHomeShots', 'actualAwayShots',
  'actualHomeShotsOnTarget', 'actualAwayShotsOnTarget', 'actualTotalShots', 'actualShotsOnTarget',
] as const;
export type Actuals = Record<typeof actualFields[number], number | null>;

export type PredictionCreate = FixtureSelection & {
  collectionId: number; prediction: PredictionPayload; actuals?: Actuals;
};
export type PredictionRevision = {
  fixtureSelection?: FixtureSelection;
  prediction: Partial<PredictionPayload>;
  reason: string;
  result?: Omit<ResultInput, 'reason'>;
};
export type ResultInput = { actuals: Actuals; expectedResultId: number | null; reason: string };

export type ResultSnapshot = {
  id: number;
  supersededAt: string | null;
  evaluatedAt: string;
  actuals: Actuals;
  outcomes: MatchPredictionResults;
  verificationStatus: 'unverified' | 'needs_review' | 'verified';
  provenance: unknown;
};

export type ProfileInput = { teams: OptaTeamStats[]; expectedRevisionId: number | null; reason: string };
