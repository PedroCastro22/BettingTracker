CREATE TABLE competitions (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    country TEXT,
    provider TEXT CHECK (length(trim(provider)) > 0),
    provider_id TEXT CHECK (length(trim(provider_id)) > 0),
    CHECK (provider_id IS NULL OR provider IS NOT NULL),
    UNIQUE (provider, provider_id)
) STRICT;

CREATE TABLE seasons (
    id INTEGER PRIMARY KEY,
    competition_id INTEGER NOT NULL REFERENCES competitions(id),
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    start_year INTEGER CHECK (start_year BETWEEN 1 AND 9999),
    end_year INTEGER CHECK (end_year BETWEEN 1 AND 9999),
    CHECK (end_year >= start_year),
    UNIQUE (competition_id, name)
) STRICT;

CREATE TABLE teams (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    short_name TEXT,
    country TEXT,
    provider TEXT CHECK (length(trim(provider)) > 0),
    provider_id TEXT CHECK (length(trim(provider_id)) > 0),
    CHECK (provider_id IS NULL OR provider IS NOT NULL),
    UNIQUE (provider, provider_id)
) STRICT;

CREATE TABLE season_teams (
    season_id INTEGER NOT NULL REFERENCES seasons(id),
    team_id INTEGER NOT NULL REFERENCES teams(id),
    PRIMARY KEY (season_id, team_id)
) STRICT;

CREATE TABLE fixtures (
    id INTEGER PRIMARY KEY,
    season_id INTEGER NOT NULL REFERENCES seasons(id),
    home_team_id INTEGER NOT NULL REFERENCES teams(id),
    away_team_id INTEGER NOT NULL REFERENCES teams(id),
    provider TEXT CHECK (length(trim(provider)) > 0),
    provider_fixture_id TEXT CHECK (length(trim(provider_fixture_id)) > 0),
    matchday INTEGER CHECK (matchday > 0),
    kickoff_at TEXT CHECK (kickoff_at IS strftime('%Y-%m-%dT%H:%M:%fZ', kickoff_at, '+0 seconds')),
    kickoff_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (kickoff_confirmed IN (0, 1)),
    legacy_date TEXT CHECK (legacy_date IS date(legacy_date, '+0 days')),
    status TEXT NOT NULL DEFAULT 'unknown'
        CHECK (status IN ('scheduled', 'in_progress', 'completed', 'postponed', 'cancelled', 'abandoned', 'unknown')),
    home_goals INTEGER CHECK (home_goals >= 0),
    away_goals INTEGER CHECK (away_goals >= 0),
    created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+0 seconds')),
    updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0 seconds')),
    last_synced_at TEXT CHECK (last_synced_at IS strftime('%Y-%m-%dT%H:%M:%fZ', last_synced_at, '+0 seconds')),
    CHECK (home_team_id <> away_team_id),
    CHECK (provider_fixture_id IS NULL OR provider IS NOT NULL),
    CHECK (kickoff_confirmed = 0 OR kickoff_at IS NOT NULL),
    CHECK (updated_at >= created_at),
    FOREIGN KEY (season_id, home_team_id) REFERENCES season_teams(season_id, team_id),
    FOREIGN KEY (season_id, away_team_id) REFERENCES season_teams(season_id, team_id),
    UNIQUE (provider, provider_fixture_id)
) STRICT;

CREATE TABLE match_statistics (
    id INTEGER PRIMARY KEY,
    fixture_id INTEGER NOT NULL REFERENCES fixtures(id),
    team_id INTEGER NOT NULL REFERENCES teams(id),
    provider TEXT NOT NULL CHECK (length(trim(provider)) > 0),
    total_shots INTEGER CHECK (total_shots >= 0),
    shots_on_target INTEGER CHECK (shots_on_target >= 0),
    expected_goals REAL CHECK (expected_goals >= 0 AND expected_goals < 1e999),
    raw_payload_json TEXT CHECK (raw_payload_json IS NULL OR json_valid(raw_payload_json)),
    fetched_at TEXT NOT NULL CHECK (fetched_at IS strftime('%Y-%m-%dT%H:%M:%fZ', fetched_at, '+0 seconds')),
    updated_at TEXT NOT NULL CHECK (updated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', updated_at, '+0 seconds')),
    superseded_at TEXT CHECK (superseded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', superseded_at, '+0 seconds')),
    CHECK (shots_on_target <= total_shots),
    CHECK (updated_at >= fetched_at),
    CHECK (superseded_at >= fetched_at)
) STRICT;

CREATE TABLE stat_corrections (
    id INTEGER PRIMARY KEY,
    match_statistics_id INTEGER NOT NULL REFERENCES match_statistics(id),
    metric TEXT NOT NULL CHECK (metric IN ('total_shots', 'shots_on_target', 'expected_goals')),
    original_value REAL CHECK (original_value >= 0 AND original_value < 1e999),
    corrected_value REAL NOT NULL CHECK (corrected_value >= 0 AND corrected_value < 1e999),
    source TEXT NOT NULL CHECK (length(trim(source)) > 0),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+0 seconds')),
    superseded_at TEXT CHECK (superseded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', superseded_at, '+0 seconds')),
    CHECK (metric = 'expected_goals' OR corrected_value = CAST(corrected_value AS INTEGER)),
    CHECK (superseded_at >= created_at)
) STRICT;

CREATE TABLE models (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL CHECK (length(trim(name)) > 0),
    version TEXT NOT NULL CHECK (length(trim(version)) > 0),
    description TEXT,
    configuration_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(configuration_json)),
    is_active INTEGER NOT NULL DEFAULT 0 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL CHECK (created_at IS strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+0 seconds')),
    UNIQUE (name, version)
) STRICT;

CREATE TABLE legacy_imports (
    id INTEGER PRIMARY KEY,
    source_key TEXT NOT NULL CHECK (length(trim(source_key)) > 0),
    export_sha256 TEXT NOT NULL CHECK (length(export_sha256) = 64 AND export_sha256 NOT GLOB '*[^0-9a-f]*'),
    exported_at TEXT CHECK (exported_at IS strftime('%Y-%m-%dT%H:%M:%fZ', exported_at, '+0 seconds')),
    imported_at TEXT NOT NULL CHECK (imported_at IS strftime('%Y-%m-%dT%H:%M:%fZ', imported_at, '+0 seconds')),
    UNIQUE (source_key, export_sha256)
) STRICT;

CREATE TABLE legacy_storage_entries (
    id INTEGER PRIMARY KEY,
    import_id INTEGER NOT NULL REFERENCES legacy_imports(id),
    storage_key TEXT NOT NULL,
    raw_value TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('matches', 'profiles', 'metadata', 'other')),
    season_label TEXT,
    model_label TEXT,
    UNIQUE (import_id, storage_key)
) STRICT;

CREATE TABLE legacy_match_records (
    id INTEGER PRIMARY KEY,
    storage_entry_id INTEGER NOT NULL REFERENCES legacy_storage_entries(id),
    row_index INTEGER NOT NULL CHECK (row_index >= 0),
    raw_json TEXT NOT NULL CHECK (json_valid(raw_json)),
    mapping_issue TEXT,
    UNIQUE (storage_entry_id, row_index)
) STRICT;

CREATE TABLE legacy_team_profiles (
    id INTEGER PRIMARY KEY,
    storage_entry_id INTEGER NOT NULL REFERENCES legacy_storage_entries(id),
    row_index INTEGER NOT NULL CHECK (row_index >= 0),
    team_id INTEGER REFERENCES teams(id),
    competition_label TEXT,
    raw_json TEXT NOT NULL CHECK (json_valid(raw_json)),
    mapping_issue TEXT,
    UNIQUE (storage_entry_id, row_index)
) STRICT;

CREATE TABLE predictions (
    id INTEGER PRIMARY KEY,
    fixture_id INTEGER NOT NULL REFERENCES fixtures(id),
    model_id INTEGER REFERENCES models(id),
    predicted_home_goals INTEGER NOT NULL CHECK (predicted_home_goals >= 0),
    predicted_away_goals INTEGER NOT NULL CHECK (predicted_away_goals >= 0),
    projected_total_xg REAL CHECK (projected_total_xg >= 0 AND projected_total_xg < 1e999),
    projected_total_shots REAL CHECK (projected_total_shots >= 0 AND projected_total_shots < 1e999),
    projected_total_sot REAL CHECK (projected_total_sot >= 0 AND projected_total_sot < 1e999),
    goals_direction TEXT CHECK (goals_direction IN ('over', 'under')),
    goals_line REAL CHECK (goals_line >= 0 AND goals_line < 1e999),
    shots_direction TEXT CHECK (shots_direction IN ('over', 'under')),
    shots_line REAL CHECK (shots_line >= 0 AND shots_line < 1e999),
    sot_direction TEXT CHECK (sot_direction IN ('over', 'under')),
    sot_line REAL CHECK (sot_line >= 0 AND sot_line < 1e999),
    input_snapshot_json TEXT CHECK (input_snapshot_json IS NULL OR json_valid(input_snapshot_json)),
    input_cutoff_at TEXT CHECK (input_cutoff_at IS strftime('%Y-%m-%dT%H:%M:%fZ', input_cutoff_at, '+0 seconds')),
    prediction_type TEXT NOT NULL CHECK (prediction_type IN ('prospective', 'retrospective', 'legacy')),
    generated_at TEXT CHECK (generated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', generated_at, '+0 seconds')),
    superseded_at TEXT CHECK (superseded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', superseded_at, '+0 seconds')),
    legacy_id TEXT,
    legacy_match_record_id INTEGER UNIQUE REFERENCES legacy_match_records(id),
    notes TEXT,
    CHECK (projected_total_sot <= projected_total_shots),
    CHECK ((goals_direction IS NULL) = (goals_line IS NULL)),
    CHECK ((shots_direction IS NULL) = (shots_line IS NULL)),
    CHECK ((sot_direction IS NULL) = (sot_line IS NULL)),
    CHECK (input_cutoff_at <= generated_at),
    CHECK (superseded_at >= generated_at),
    CHECK (prediction_type = 'legacy' OR (
        model_id IS NOT NULL AND generated_at IS NOT NULL AND input_cutoff_at IS NOT NULL AND input_snapshot_json IS NOT NULL
        AND legacy_id IS NULL AND legacy_match_record_id IS NULL
    )),
    UNIQUE (id, fixture_id, model_id, prediction_type)
) STRICT;

CREATE TABLE official_predictions (
    id INTEGER PRIMARY KEY,
    prediction_id INTEGER NOT NULL,
    fixture_id INTEGER NOT NULL,
    model_id INTEGER NOT NULL,
    prediction_type TEXT NOT NULL,
    selected_at TEXT NOT NULL CHECK (selected_at IS strftime('%Y-%m-%dT%H:%M:%fZ', selected_at, '+0 seconds')),
    superseded_at TEXT CHECK (superseded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', superseded_at, '+0 seconds')),
    CHECK (superseded_at >= selected_at),
    FOREIGN KEY (prediction_id, fixture_id, model_id, prediction_type)
        REFERENCES predictions(id, fixture_id, model_id, prediction_type)
) STRICT;

CREATE TABLE prediction_results (
    id INTEGER PRIMARY KEY,
    prediction_id INTEGER NOT NULL REFERENCES predictions(id),
    actual_home_goals INTEGER CHECK (actual_home_goals >= 0),
    actual_away_goals INTEGER CHECK (actual_away_goals >= 0),
    actual_total_goals INTEGER CHECK (actual_total_goals >= 0),
    actual_home_shots INTEGER CHECK (actual_home_shots >= 0),
    actual_away_shots INTEGER CHECK (actual_away_shots >= 0),
    actual_total_shots INTEGER CHECK (actual_total_shots >= 0),
    actual_home_sot INTEGER CHECK (actual_home_sot >= 0),
    actual_away_sot INTEGER CHECK (actual_away_sot >= 0),
    actual_total_sot INTEGER CHECK (actual_total_sot >= 0),
    goals_result TEXT NOT NULL CHECK (goals_result IN ('win', 'loss', 'pending', 'not-selected')),
    shots_result TEXT NOT NULL CHECK (shots_result IN ('win', 'loss', 'pending', 'not-selected')),
    sot_result TEXT NOT NULL CHECK (sot_result IN ('win', 'loss', 'pending', 'not-selected')),
    exact_score_result TEXT NOT NULL CHECK (exact_score_result IN ('win', 'loss', 'pending', 'not-selected')),
    combined_result TEXT NOT NULL CHECK (combined_result IN ('win', 'loss', 'pending', 'not-selected')),
    verification_status TEXT NOT NULL DEFAULT 'unverified'
        CHECK (verification_status IN ('unverified', 'needs_review', 'verified')),
    actuals_provenance_json TEXT CHECK (actuals_provenance_json IS NULL OR json_valid(actuals_provenance_json)),
    evaluated_at TEXT NOT NULL CHECK (evaluated_at IS strftime('%Y-%m-%dT%H:%M:%fZ', evaluated_at, '+0 seconds')),
    superseded_at TEXT CHECK (superseded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', superseded_at, '+0 seconds')),
    CHECK (actual_total_goals = actual_home_goals + actual_away_goals),
    CHECK (actual_total_sot <= actual_total_shots),
    CHECK (actual_home_sot <= actual_home_shots),
    CHECK (actual_away_sot <= actual_away_shots),
    CHECK (superseded_at >= evaluated_at)
) STRICT;

CREATE TABLE sync_runs (
    id INTEGER PRIMARY KEY,
    season_id INTEGER NOT NULL REFERENCES seasons(id),
    provider TEXT NOT NULL CHECK (length(trim(provider)) > 0),
    started_at TEXT NOT NULL CHECK (started_at IS strftime('%Y-%m-%dT%H:%M:%fZ', started_at, '+0 seconds')),
    completed_at TEXT CHECK (completed_at IS strftime('%Y-%m-%dT%H:%M:%fZ', completed_at, '+0 seconds')),
    status TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
    fixtures_inserted INTEGER NOT NULL DEFAULT 0 CHECK (fixtures_inserted >= 0),
    fixtures_updated INTEGER NOT NULL DEFAULT 0 CHECK (fixtures_updated >= 0),
    statistics_updated INTEGER NOT NULL DEFAULT 0 CHECK (statistics_updated >= 0),
    api_requests INTEGER NOT NULL DEFAULT 0 CHECK (api_requests >= 0),
    error_message TEXT,
    CHECK (completed_at >= started_at),
    CHECK ((status = 'running') = (completed_at IS NULL))
) STRICT;

CREATE INDEX season_teams_team ON season_teams (team_id);
CREATE INDEX fixtures_season_kickoff ON fixtures (season_id, kickoff_at);
CREATE INDEX fixtures_season_legacy_date ON fixtures (season_id, legacy_date) WHERE legacy_date IS NOT NULL;
CREATE INDEX fixtures_home_history ON fixtures (home_team_id, season_id, kickoff_at);
CREATE INDEX fixtures_away_history ON fixtures (away_team_id, season_id, kickoff_at);
CREATE INDEX match_statistics_history ON match_statistics (fixture_id, team_id, provider, fetched_at DESC);
CREATE UNIQUE INDEX match_statistics_current ON match_statistics (fixture_id, team_id, provider) WHERE superseded_at IS NULL;
CREATE UNIQUE INDEX stat_corrections_current ON stat_corrections (match_statistics_id, metric) WHERE superseded_at IS NULL;
CREATE INDEX stat_corrections_history ON stat_corrections (match_statistics_id, metric, created_at DESC);
CREATE INDEX predictions_fixture_lookup ON predictions (fixture_id, model_id, prediction_type, generated_at DESC);
CREATE INDEX predictions_model ON predictions (model_id);
CREATE UNIQUE INDEX official_predictions_current ON official_predictions (fixture_id, model_id, prediction_type) WHERE superseded_at IS NULL;
CREATE INDEX official_predictions_history ON official_predictions (prediction_id, selected_at DESC);
CREATE UNIQUE INDEX prediction_results_current ON prediction_results (prediction_id) WHERE superseded_at IS NULL;
CREATE INDEX prediction_results_history ON prediction_results (prediction_id, evaluated_at DESC);
CREATE INDEX sync_runs_season_provider ON sync_runs (season_id, provider, started_at DESC);

CREATE TRIGGER match_statistics_require_participant
BEFORE INSERT ON match_statistics
WHEN NOT EXISTS (
    SELECT 1 FROM fixtures WHERE id = NEW.fixture_id AND NEW.team_id IN (home_team_id, away_team_id)
)
BEGIN
    SELECT RAISE(ABORT, 'Statistics team must participate in the fixture');
END;

CREATE TRIGGER fixtures_keep_statistics_participants
BEFORE UPDATE OF home_team_id, away_team_id ON fixtures
WHEN EXISTS (
    SELECT 1 FROM match_statistics
    WHERE fixture_id = OLD.id AND team_id NOT IN (NEW.home_team_id, NEW.away_team_id)
)
BEGIN
    SELECT RAISE(ABORT, 'Fixture change would orphan participant statistics');
END;

CREATE TRIGGER stat_corrections_require_original_value
BEFORE INSERT ON stat_corrections
WHEN NOT EXISTS (
    SELECT 1 FROM match_statistics WHERE id = NEW.match_statistics_id
    AND NEW.original_value IS CASE NEW.metric
        WHEN 'total_shots' THEN total_shots
        WHEN 'shots_on_target' THEN shots_on_target
        WHEN 'expected_goals' THEN expected_goals
    END
)
BEGIN
    SELECT RAISE(ABORT, 'Correction original value must match the provider revision');
END;

CREATE TRIGGER match_statistics_preserve_revision
BEFORE UPDATE OF id, fixture_id, team_id, provider, total_shots, shots_on_target, expected_goals, raw_payload_json, fetched_at
ON match_statistics
BEGIN
    SELECT RAISE(ABORT, 'Insert a new provider statistics revision');
END;

CREATE TRIGGER stat_corrections_preserve_revision
BEFORE UPDATE OF id, match_statistics_id, metric, original_value, corrected_value, source, reason, created_at ON stat_corrections
BEGIN
    SELECT RAISE(ABORT, 'Insert a new correction revision');
END;

CREATE TRIGGER predictions_preserve_revision
BEFORE UPDATE OF id, fixture_id, model_id, predicted_home_goals, predicted_away_goals, projected_total_xg, projected_total_shots,
    projected_total_sot, goals_direction, goals_line, shots_direction, shots_line, sot_direction, sot_line, input_snapshot_json,
    input_cutoff_at, prediction_type, generated_at, legacy_id, legacy_match_record_id, notes ON predictions
BEGIN
    SELECT RAISE(ABORT, 'Insert a new prediction');
END;

CREATE TRIGGER prediction_results_preserve_revision
BEFORE UPDATE OF id, prediction_id, actual_home_goals, actual_away_goals, actual_total_goals, actual_home_shots, actual_away_shots,
    actual_total_shots, actual_home_sot, actual_away_sot, actual_total_sot, goals_result, shots_result, sot_result, exact_score_result,
    combined_result, verification_status, actuals_provenance_json, evaluated_at ON prediction_results
BEGIN
    SELECT RAISE(ABORT, 'Insert a new prediction result');
END;

CREATE TRIGGER official_predictions_preserve_revision
BEFORE UPDATE OF id, prediction_id, fixture_id, model_id, prediction_type, selected_at ON official_predictions
BEGIN
    SELECT RAISE(ABORT, 'Insert a new official selection');
END;

-- With recursive_triggers enabled, these also reject deletions caused by INSERT OR REPLACE.
CREATE TRIGGER match_statistics_keep_history BEFORE DELETE ON match_statistics
BEGIN
    SELECT RAISE(ABORT, 'Provider statistics history cannot be deleted');
END;

CREATE TRIGGER stat_corrections_keep_history BEFORE DELETE ON stat_corrections
BEGIN
    SELECT RAISE(ABORT, 'Correction history cannot be deleted');
END;

CREATE TRIGGER predictions_keep_history BEFORE DELETE ON predictions
BEGIN
    SELECT RAISE(ABORT, 'Prediction history cannot be deleted');
END;

CREATE TRIGGER prediction_results_keep_history BEFORE DELETE ON prediction_results
BEGIN
    SELECT RAISE(ABORT, 'Evaluation history cannot be deleted');
END;

CREATE TRIGGER official_predictions_keep_history BEFORE DELETE ON official_predictions
BEGIN
    SELECT RAISE(ABORT, 'Official selection history cannot be deleted');
END;
