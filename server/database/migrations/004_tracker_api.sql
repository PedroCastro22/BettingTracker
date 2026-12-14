CREATE TABLE tracker_collections (
    id INTEGER PRIMARY KEY,
    season_label TEXT NOT NULL CHECK (length(trim(season_label)) > 0),
    model_label TEXT NOT NULL CHECK (length(trim(model_label)) > 0),
    model_id INTEGER REFERENCES models(id),
    legacy_import_id INTEGER REFERENCES legacy_imports(id),
    legacy_storage_entry_id INTEGER UNIQUE REFERENCES legacy_storage_entries(id),
    archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
    UNIQUE (season_label, model_label),
    CHECK (legacy_import_id IS NULL OR model_id IS NULL),
    CHECK (legacy_storage_entry_id IS NULL OR legacy_import_id IS NOT NULL)
) STRICT;

CREATE TABLE tracker_prediction_entries (
    prediction_id INTEGER PRIMARY KEY REFERENCES predictions(id),
    collection_id INTEGER NOT NULL REFERENCES tracker_collections(id),
    replaces_prediction_id INTEGER UNIQUE REFERENCES tracker_prediction_entries(prediction_id),
    recorded_at TEXT CHECK (recorded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', recorded_at, '+0 seconds')),
    reason TEXT CHECK (length(trim(reason)) > 0),
    CHECK ((replaces_prediction_id IS NULL) = (reason IS NULL)),
    CHECK (replaces_prediction_id IS NULL OR (recorded_at IS NOT NULL AND replaces_prediction_id <> prediction_id))
) STRICT;

CREATE INDEX tracker_predictions_by_collection ON tracker_prediction_entries (collection_id, prediction_id);

CREATE TRIGGER tracker_entries_require_matching_scope BEFORE INSERT ON tracker_prediction_entries
WHEN NOT EXISTS (
    SELECT 1 FROM predictions p JOIN fixtures f ON f.id = p.fixture_id JOIN seasons s ON s.id = f.season_id
    JOIN tracker_collections c ON c.id = NEW.collection_id
    WHERE p.id = NEW.prediction_id AND c.season_label = s.name AND p.model_id IS c.model_id
      AND p.prediction_type = 'legacy'
) OR (NEW.replaces_prediction_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM tracker_prediction_entries e JOIN predictions p ON p.id = e.prediction_id
    WHERE e.prediction_id = NEW.replaces_prediction_id AND e.collection_id = NEW.collection_id
      AND p.superseded_at = NEW.recorded_at
))
BEGIN
    SELECT RAISE(ABORT, 'Tracker prediction scope does not match');
END;

CREATE TRIGGER tracker_entries_keep_history BEFORE DELETE ON tracker_prediction_entries
BEGIN
    SELECT RAISE(ABORT, 'Tracker prediction history cannot be deleted');
END;

CREATE TRIGGER tracker_entries_preserve_revision BEFORE UPDATE ON tracker_prediction_entries
BEGIN
    SELECT RAISE(ABORT, 'Tracker prediction history cannot be edited');
END;

CREATE TRIGGER tracker_collections_preserve_identity
BEFORE UPDATE OF id, season_label, model_label, model_id, legacy_import_id, legacy_storage_entry_id ON tracker_collections
BEGIN
    SELECT RAISE(ABORT, 'Tracker collection identity cannot be edited');
END;

CREATE TABLE tracker_profile_revisions (
    id INTEGER PRIMARY KEY,
    competition_id INTEGER NOT NULL REFERENCES competitions(id),
    teams_json TEXT NOT NULL CHECK (json_valid(teams_json) AND json_type(teams_json) = 'array'),
    reason TEXT NOT NULL CHECK (length(trim(reason)) > 0),
    recorded_at TEXT NOT NULL CHECK (recorded_at IS strftime('%Y-%m-%dT%H:%M:%fZ', recorded_at, '+0 seconds'))
) STRICT;

CREATE INDEX tracker_profiles_by_competition ON tracker_profile_revisions (competition_id, id DESC);

CREATE TRIGGER tracker_profiles_keep_history BEFORE DELETE ON tracker_profile_revisions
BEGIN
    SELECT RAISE(ABORT, 'Tracker profile history cannot be deleted');
END;

CREATE TRIGGER tracker_profiles_preserve_revision BEFORE UPDATE ON tracker_profile_revisions
BEGIN
    SELECT RAISE(ABORT, 'Tracker profile history cannot be edited');
END;
