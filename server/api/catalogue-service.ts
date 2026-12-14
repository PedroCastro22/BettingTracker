import { isDeepStrictEqual } from 'node:util';
import type { Database } from 'better-sqlite3';
import type { OptaTeamStats } from '../../src/types.ts';
import { identityLabel } from '../database/legacy-records.ts';
import { catalogueRepository, type Collection, type Fixture } from './catalogue-repository.ts';
import type { CollectionInput, FixtureInput, ProfileInput, Scope } from './contracts.ts';
import { ApiError } from './validation.ts';

export function required<T>(value: T | undefined, resource: string): T {
  if (value === undefined) throw new ApiError(404, resource + ' not found');
  return value;
}

export function collectionView(collection: Collection) {
  return { ...collection, archived: Boolean(collection.archived) };
}

export function fixtureView(fixture: Fixture) {
  return { ...fixture, kickoffConfirmed: Boolean(fixture.kickoffConfirmed) };
}

type ProfileSet = {
  competitionId: number | null; competition: string; seasonId: null;
  source: 'legacy-localstorage' | 'manual' | 'none';
  revisionId: number | null; recordedAt: string | null; reason: string | null;
  teams: OptaTeamStats[];
};

export function catalogueService(db: Database) {
  const repo = catalogueRepository(db);
  const competition = (id: number) => required(repo.competition(id), 'Competition');
  const season = (id: number) => required(repo.season(id), 'Season');
  const collection = (id: number) => required(repo.collection(id), 'Collection');
  const fixture = (id: number) => required(repo.fixture(id), 'Fixture');

  function profileSets(competitionId?: number): ProfileSet[] {
    const competitions = competitionId === undefined ? repo.competitions() : [competition(competitionId)];
    const sets = new Map<string, ProfileSet>(competitions.map(({ id, name }) => [identityLabel(name), {
      competitionId: id, competition: name, seasonId: null, source: 'none',
      revisionId: null, recordedAt: null, reason: null, teams: [],
    }]));
    for (const row of repo.importedProfiles()) {
      const key = identityLabel(row.competition);
      if (competitionId !== undefined && !sets.has(key)) continue;
      const set = sets.get(key) ?? {
        competitionId: null, competition: row.competition, seasonId: null, source: 'none',
        revisionId: null, recordedAt: null, reason: null, teams: [],
      };
      set.source = 'legacy-localstorage';
      set.teams.push(JSON.parse(row.rawJson) as OptaTeamStats);
      sets.set(key, set);
    }
    const byId = new Map([...sets.values()].map((set) => [set.competitionId, set]));
    for (const revision of repo.profileRevisions(competitionId)) {
      const set = byId.get(revision.competitionId)!;
      set.revisionId = revision.id;
      set.source = 'manual';
      set.recordedAt = revision.recordedAt;
      set.reason = revision.reason;
      set.teams = JSON.parse(revision.teamsJson) as OptaTeamStats[];
    }
    return [...sets.values()].filter((set) => competitionId !== undefined || set.source !== 'none');
  }

  // Called by fixture and prediction writers inside their immediate transactions.
  function insertFixture(input: FixtureInput, now: string) {
    season(input.seasonId);
    for (const teamId of [input.homeTeamId, input.awayTeamId]) {
      required(repo.team(teamId), 'Team');
      if (!repo.hasMembership(input.seasonId, teamId)) throw new ApiError(400, 'Both teams must belong to the season');
    }
    if (repo.duplicateFixture(input)) {
      throw new ApiError(409, 'A fixture already matches this identity or has an ambiguous kickoff');
    }
    return fixture(repo.insertFixture(input, now));
  }

  return {
    competition, season, collection, fixture, insertFixture,
    competitions: repo.competitions,
    seasons: repo.seasons,
    teams: (filters: Scope) => db.transaction(() => ({
      teams: repo.teams(filters), memberships: repo.memberships(filters),
    }))(),
    models: repo.models,
    collections: (filters: Scope, includeArchived: boolean) => repo.collections(filters, includeArchived).map(collectionView),
    fixtures: (filters: Scope) => repo.fixtures(filters).map(fixtureView),
    createCompetition: (name: string) => db.transaction(() => {
      if (repo.competitions().some((row) => identityLabel(row.name) === identityLabel(name))) {
        throw new ApiError(409, 'Competition already exists');
      }
      return competition(repo.insertCompetition(name));
    }).immediate(),
    createSeason: (competitionId: number, name: string) => db.transaction(() => {
      competition(competitionId);
      if (repo.seasons({ competitionId, seasonLabel: name }).length) throw new ApiError(409, 'Season already exists');
      return season(repo.insertSeason(competitionId, name));
    }).immediate(),
    addTeam: (seasonId: number, selection: { teamId: number } | { name: string }) => db.transaction(() => {
      const { competitionId, name: seasonLabel } = season(seasonId);
      let teamId: number;
      if ('teamId' in selection) {
        teamId = required(repo.team(selection.teamId), 'Team').id;
      } else {
        const name = identityLabel(selection.name);
        const matches = new Set(repo.teams({ competitionId }).filter((team) => identityLabel(team.name) === name)
          .map((team) => team.id));
        const competitionName = identityLabel(competition(competitionId).name);
        for (const row of repo.importedProfiles()) {
          if (identityLabel(row.competition) === competitionName && identityLabel((JSON.parse(row.rawJson) as OptaTeamStats).team) === name) {
            matches.add(row.teamId);
          }
        }
        if (matches.size > 1) throw new ApiError(409, 'Team name is ambiguous; supply teamId');
        teamId = matches.values().next().value ?? repo.insertTeam(selection.name);
      }
      const created = repo.addMembership(seasonId, teamId);
      return { created, data: { seasonId, seasonLabel, team: required(repo.team(teamId), 'Team') } };
    }).immediate(),
    createCollection: (input: CollectionInput) => db.transaction(() => {
      if (input.modelId !== null && !repo.modelExists(input.modelId)) throw new ApiError(404, 'Model version not found');
      if (repo.collectionIdentity(input.seasonLabel, input.modelLabel)) throw new ApiError(409, 'Collection already exists');
      return collectionView(collection(repo.insertCollection(input)));
    }).immediate(),
    archiveCollection: (id: number, archived: boolean) => db.transaction(() => {
      collection(id);
      repo.archiveCollection(id, archived);
      return collectionView(collection(id));
    }).immediate(),
    createFixture: (input: FixtureInput) => db.transaction(() => fixtureView(
      insertFixture(input, new Date().toISOString()),
    )).immediate(),
    profiles: (competitionId?: number) => db.transaction(() => profileSets(competitionId))(),
    replaceProfiles: (competitionId: number, input: ProfileInput) => db.transaction(() => {
      const [current] = profileSets(competitionId);
      if (current.revisionId !== input.expectedRevisionId) throw new ApiError(409, 'Team profiles have changed; reload before editing');
      if (isDeepStrictEqual(current.teams, input.teams)) return current;
      repo.insertProfiles(competitionId, input.teams, input.reason, new Date().toISOString());
      return profileSets(competitionId)[0];
    }).immediate(),
  };
}
