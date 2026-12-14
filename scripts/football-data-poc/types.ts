export interface Team {
  id: string;
  providerId: string | null;
  name: string;
}

export interface Competition {
  id: string;
  name: string;
}

export interface Season {
  id: string;
  name: string;
  competition: Competition;
}

export type MatchStatus = 'scheduled' | 'in_progress' | 'completed' | 'postponed' | 'cancelled' | 'abandoned' | 'unknown';
export type Score = { home: number; away: number };

export interface Kickoff {
  date: string | null;
  time: string | null;
  timeZone: string;
  utc: string | null;
  source: string;
  reportedUtc?: string | null;
  confidence?: 'played' | 'confirmed' | 'unconfirmed' | 'missing';
}

export interface Fixture {
  id: string;
  providerId: string | null;
  season: Season;
  matchday: number | null;
  homeTeam: Team;
  awayTeam: Team;
  kickoff: Kickoff;
  originalSchedule: Kickoff;
  status: MatchStatus;
  finalScore: Score | null;
  finalScoreSource: string | null;
  providerStatus?: string | null;
}

export interface TeamMatchStats {
  goals: number | null;
  totalShots: number | null;
  shotsOnTarget: number | null;
  xg: number | null;
}

export interface MatchStats {
  fixtureId: string;
  source: string;
  period: 'regulation';
  home: TeamMatchStats;
  away: TeamMatchStats;
}

export interface SeasonData {
  season: Season;
  fixtures: Fixture[];
  stats: ReadonlyMap<string, MatchStats>;
  observations: string[];
}

export interface FootballDataProvider {
  loadSeason(competition: string, season: string): Promise<SeasonData>;
}
