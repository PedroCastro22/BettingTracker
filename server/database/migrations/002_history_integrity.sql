CREATE TRIGGER match_statistics_keep_supersession
BEFORE UPDATE OF superseded_at ON match_statistics
WHEN OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS NOT OLD.superseded_at
BEGIN
    SELECT RAISE(ABORT, 'Provider statistics supersession cannot be changed');
END;

CREATE TRIGGER stat_corrections_keep_supersession
BEFORE UPDATE OF superseded_at ON stat_corrections
WHEN OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS NOT OLD.superseded_at
BEGIN
    SELECT RAISE(ABORT, 'Correction supersession cannot be changed');
END;

CREATE TRIGGER predictions_keep_supersession
BEFORE UPDATE OF superseded_at ON predictions
WHEN OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS NOT OLD.superseded_at
BEGIN
    SELECT RAISE(ABORT, 'Prediction supersession cannot be changed');
END;

CREATE TRIGGER official_predictions_keep_supersession
BEFORE UPDATE OF superseded_at ON official_predictions
WHEN OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS NOT OLD.superseded_at
BEGIN
    SELECT RAISE(ABORT, 'Official selection supersession cannot be changed');
END;

CREATE TRIGGER prediction_results_keep_supersession
BEFORE UPDATE OF superseded_at ON prediction_results
WHEN OLD.superseded_at IS NOT NULL AND NEW.superseded_at IS NOT OLD.superseded_at
BEGIN
    SELECT RAISE(ABORT, 'Evaluation supersession cannot be changed');
END;

CREATE TRIGGER models_keep_referenced_version
BEFORE UPDATE OF id, name, version, configuration_json, created_at ON models
WHEN (NEW.id IS NOT OLD.id OR NEW.name IS NOT OLD.name OR NEW.version IS NOT OLD.version
    OR NEW.configuration_json IS NOT OLD.configuration_json OR NEW.created_at IS NOT OLD.created_at)
AND EXISTS (SELECT 1 FROM predictions WHERE model_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'Referenced model identity and configuration cannot be changed');
END;

-- With recursive triggers enabled, this also prevents replacing a referenced model with the same ID.
CREATE TRIGGER models_keep_referenced_row
BEFORE DELETE ON models
WHEN EXISTS (SELECT 1 FROM predictions WHERE model_id = OLD.id)
BEGIN
    SELECT RAISE(ABORT, 'Referenced model cannot be deleted or replaced');
END;
