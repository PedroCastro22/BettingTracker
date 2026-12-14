import type { Database } from 'better-sqlite3';
import type { OptaTeamStats } from '../../src/types.ts';
import type { CollectionInput, FixtureInput, Scope } from './contracts.ts';

type Competition = { id: number; name: string; country: string | null };
type Season = { id: number; competitionId: number; name: string; startYear: number | null; endYear: number | null };
type Team = { id: number; name: string; shortName: string | null; country: string | null };
export type Collection = CollectionInput & {
  id: number; modelVersion: string | null; source: 'legacy-localstorage' | 'manual';
  archived: number; archiveOnlyCount: number;
};
export type Fixture = Omit<FixtureInput, 'date'> & {
  id: number; competitionId: number; competition: string; seasonLabel: string; homeTeam: string; awayTeam: string;
  status: string; kickoffConfirmed: number; date: string | null; homeGoals: number | null; awayGoals: number | null;
};

type ProfileRevision = { id: number; competitionId: number; teamsJson: string; reason: string; recordedAt: string };
type ImportedProfile = { competition: string; teamId: number; rawJson: string };

const collectionSelect = `
  SELECT c.id, c.season_label AS seasonLabel, c.model_label AS modelLabel, c.model_id AS modelId,
    m.version AS modelVersion, c.archived,
    CASE WHEN c.legacy_import_id IS NULL THEN 'manual' ELSE 'legacy-localstorage' END AS source,
    (SELECT count(*) FROM legacy_match_records lm
      WHERE lm.storage_entry_id = c.legacy_storage_entry_id AND lm.mapping_issue IS NOT NULL) AS archiveOnlyCount
  FROM tracker_collections c LEFT JOIN models m ON m.id = c.model_id
`;
const fixtureSelect = `
  SELECT f.id, f.season_id AS seasonId, s.name AS seasonLabel, f.home_team_id AS homeTeamId,
    f.away_team_id AS awayTeamId, COALESCE(f.legacy_date, substr(f.kickoff_at, 1, 10)) AS date,
    f.kickoff_at AS kickoffAt, f.kickoff_confirmed AS kickoffConfirmed, f.status,
    f.home_goals AS homeGoals, f.away_goals AS awayGoals, c.id AS competitionId,
    c.name AS competition, h.name AS homeTeam, a.name AS awayTeam
  FROM fixtures f JOIN seasons s ON s.id = f.season_id JOIN competitions c ON c.id = s.competition_id
  JOIN teams h ON h.id = f.home_team_id JOIN teams a ON a.id = f.away_team_id
`;

export function scopeBindings(filters: Scope) {
  return {
    competitionId: filters.competitionId ?? null, seasonId: filters.seasonId ?? null,
    seasonLabel: filters.seasonLabel ?? null, collectionId: filters.collectionId ?? null, modelId: filters.modelId ?? null,
  };
}

export function catalogueRepository(db: Database) {
  return {
    competitions: () => db.prepare<[], Competition>(
      'SELECT id, name, country FROM competitions ORDER BY name COLLATE NOCASE, name, id').all(),
    competition: (id: number) => db.prepare<[number], Competition>(
      'SELECT id, name, country FROM competitions WHERE id = ?').get(id),
    insertCompetition: (name: string) => Number(db.prepare(
      'INSERT INTO competitions (name) VALUES (?)').run(name).lastInsertRowid),
    seasons: (filters: Scope) => db.prepare<ReturnType<typeof scopeBindings>, Season>(`
      SELECT id, competition_id AS competitionId, name, start_year AS startYear, end_year AS endYear
      FROM seasons WHERE (@competitionId IS NULL OR competition_id = @competitionId)
        AND (@seasonLabel IS NULL OR name = @seasonLabel)
      ORDER BY name COLLATE NOCASE, name, competition_id, id
    `).all(scopeBindings(filters)),
    season: (id: number) => db.prepare<[number], Season>(`
      SELECT id, competition_id AS competitionId, name, start_year AS startYear, end_year AS endYear
      FROM seasons WHERE id = ?
    `).get(id),
    insertSeason: (competitionId: number, name: string) => Number(db.prepare(
      'INSERT INTO seasons (competition_id, name) VALUES (?, ?)').run(competitionId, name).lastInsertRowid),
    teams: (filters: Scope) => db.prepare<ReturnType<typeof scopeBindings>, Team>(`
      SELECT t.id, t.name, t.short_name AS shortName, t.country
      FROM teams t
      WHERE (@seasonId IS NULL AND @competitionId IS NULL) OR EXISTS (
        SELECT 1 FROM season_teams st JOIN seasons s ON s.id = st.season_id WHERE st.team_id = t.id
          AND (@seasonId IS NULL OR st.season_id = @seasonId)
          AND (@competitionId IS NULL OR s.competition_id = @competitionId)
      ) ORDER BY t.name COLLATE NOCASE, t.name, t.id
    `).all(scopeBindings(filters)),
    memberships: (filters: Scope) => db.prepare<ReturnType<typeof scopeBindings>, { seasonId: number; teamId: number }>(`
      SELECT st.season_id AS seasonId, st.team_id AS teamId
      FROM season_teams st JOIN seasons s ON s.id = st.season_id
      WHERE (@seasonId IS NULL OR st.season_id = @seasonId)
        AND (@competitionId IS NULL OR s.competition_id = @competitionId)
      ORDER BY st.season_id, st.team_id
    `).all(scopeBindings(filters)),
    team: (id: number) => db.prepare<[number], Team>(
      'SELECT id, name, short_name AS shortName, country FROM teams WHERE id = ?').get(id),
    insertTeam: (name: string) => Number(db.prepare('INSERT INTO teams (name) VALUES (?)').run(name).lastInsertRowid),
    addMembership: (seasonId: number, teamId: number) => Boolean(db.prepare(`
      INSERT INTO season_teams (season_id, team_id) VALUES (?, ?) ON CONFLICT DO NOTHING
    `).run(seasonId, teamId).changes),
    hasMembership: (seasonId: number, teamId: number) => Boolean(db.prepare(
      'SELECT 1 FROM season_teams WHERE season_id = ? AND team_id = ?').get(seasonId, teamId)),
    models: () => db.prepare<[], {
      id: number; name: string; version: string; description: string | null; isActive: number;
    }>(`
      SELECT id, name, version, description, is_active AS isActive FROM models ORDER BY name COLLATE NOCASE, name, version, id
    `).all().map((model) => ({ ...model, isActive: Boolean(model.isActive) })),
    modelExists: (id: number) => Boolean(db.prepare('SELECT 1 FROM models WHERE id = ?').get(id)),
    collections: (filters: Scope, includeArchived: boolean) => db.prepare<ReturnType<typeof scopeBindings> & {
      includeArchived: number;
    }, Collection>(collectionSelect + `
      WHERE (@includeArchived OR c.archived = 0) AND (@collectionId IS NULL OR c.id = @collectionId)
        AND (@seasonLabel IS NULL OR c.season_label = @seasonLabel)
        AND (@modelId IS NULL OR c.model_id = @modelId)
        AND ((@seasonId IS NULL AND @competitionId IS NULL) OR EXISTS (
          SELECT 1 FROM seasons s WHERE s.name = c.season_label AND (@seasonId IS NULL OR s.id = @seasonId)
            AND (@competitionId IS NULL OR s.competition_id = @competitionId)
        ))
      ORDER BY c.season_label COLLATE NOCASE, c.season_label, c.model_label COLLATE NOCASE, c.model_label, c.id
    `).all({ ...scopeBindings(filters), includeArchived: Number(includeArchived) }),
    collection: (id: number) => db.prepare<[number], Collection>(collectionSelect + ' WHERE c.id = ?').get(id),
    collectionIdentity: (seasonLabel: string, modelLabel: string) => db.prepare<[string, string], Collection>(
      collectionSelect + ' WHERE c.season_label = ? AND c.model_label = ?').get(seasonLabel, modelLabel),
    insertCollection: (input: CollectionInput) => Number(db.prepare(`
      INSERT INTO tracker_collections (season_label, model_label, model_id) VALUES (@seasonLabel, @modelLabel, @modelId)
    `).run(input).lastInsertRowid),
    archiveCollection: (id: number, archived: boolean) => db.prepare(
      'UPDATE tracker_collections SET archived = ? WHERE id = ?').run(Number(archived), id),
    fixtures: (filters: Scope) => db.prepare<ReturnType<typeof scopeBindings>, Fixture>(fixtureSelect + `
      WHERE (@competitionId IS NULL OR s.competition_id = @competitionId)
        AND (@seasonId IS NULL OR s.id = @seasonId) AND (@seasonLabel IS NULL OR s.name = @seasonLabel)
        AND ((@collectionId IS NULL AND @modelId IS NULL) OR EXISTS (
          SELECT 1 FROM predictions p LEFT JOIN tracker_prediction_entries e ON e.prediction_id = p.id
          LEFT JOIN tracker_collections tc ON tc.id = e.collection_id
          WHERE p.fixture_id = f.id AND p.superseded_at IS NULL AND COALESCE(tc.archived, 0) = 0
            AND (@collectionId IS NULL OR e.collection_id = @collectionId)
            AND (@modelId IS NULL OR p.model_id = @modelId)
        ))
      ORDER BY date DESC, f.kickoff_at DESC, f.id
    `).all(scopeBindings(filters)),
    fixture: (id: number) => db.prepare<[number], Fixture>(fixtureSelect + ' WHERE f.id = ?').get(id),
    duplicateFixture: (input: FixtureInput) => db.prepare<FixtureInput, { id: number }>(`
      SELECT id FROM fixtures WHERE season_id = @seasonId AND home_team_id = @homeTeamId AND away_team_id = @awayTeamId
        AND (legacy_date = @date OR substr(kickoff_at, 1, 10) = @date)
        AND (@kickoffAt IS NULL OR kickoff_at IS NULL OR kickoff_at = @kickoffAt)
      ORDER BY id LIMIT 1
    `).get(input),
    insertFixture: (input: FixtureInput, now: string) => Number(db.prepare(`
      INSERT INTO fixtures (season_id, home_team_id, away_team_id, legacy_date, kickoff_at, created_at, updated_at)
      VALUES (@seasonId, @homeTeamId, @awayTeamId, @date, @kickoffAt, @now, @now)
    `).run({ ...input, now }).lastInsertRowid),
    importedProfiles: () => db.prepare<[], ImportedProfile>(`
      SELECT competition_label AS competition, team_id AS teamId, raw_json AS rawJson FROM legacy_team_profiles
      WHERE team_id IS NOT NULL AND competition_label IS NOT NULL AND mapping_issue IS NULL
      ORDER BY storage_entry_id, row_index, id
    `).all(),
    profileRevisions: (competitionId?: number) => db.prepare<[number | null, number | null], ProfileRevision>(`
      SELECT r.id, r.competition_id AS competitionId, r.teams_json AS teamsJson, r.reason, r.recorded_at AS recordedAt
      FROM tracker_profile_revisions r
      WHERE (? IS NULL OR r.competition_id = ?) AND r.id = (
        SELECT max(id) FROM tracker_profile_revisions WHERE competition_id = r.competition_id
      ) ORDER BY r.competition_id
    `).all(competitionId ?? null, competitionId ?? null),
    insertProfiles: (competitionId: number, teams: OptaTeamStats[], reason: string, now: string) => {
      db.prepare(`
        INSERT INTO tracker_profile_revisions (competition_id, teams_json, reason, recorded_at) VALUES (?, ?, ?, ?)
      `).run(competitionId, JSON.stringify(teams), reason, now);
    },
  };
}
