# BettingTracker database

BT-19 Phase 2A adds a local SQLite database, a migration command and a localhost health endpoint. The React application continues to use its existing `localStorage` collections. The schema starts empty, apart from the migration ledger. [Initial SQL migration](../server/database/migrations/001_initial_schema.sql) · [Architecture](ARCHITECTURE.md)

Phase 2B adds a browser backup download and strengthens SQLite history protections. Phase 2C will use the downloaded JSON as input to a separate importer.

## Run and inspect

Use Node.js 22.14 or a later 22.x release for the verified setup. The server and tests use Node's built-in TypeScript stripping and test runner. The locked `better-sqlite3` release requires Node.js 22 or later and uses a native binding. [Node.js TypeScript support](https://nodejs.org/download/release/v22.14.0/docs/api/typescript.html) · [better-sqlite3 release](https://github.com/WiseLibs/better-sqlite3/releases/tag/v13.2.0) · [Express requirements](https://expressjs.com/en/starter/installing/)

| Command from the repository root | Purpose |
| --- | --- |
| `npm ci` | Install the locked dependencies, including the native SQLite binding. |
| `npm run db:migrate` | Open the configured database, apply pending migrations and close the connection. |
| `npm run server` | Apply pending migrations and start Express on `127.0.0.1:3001`. |
| `curl.exe http://127.0.0.1:3001/health` | Return HTTP 200 with `{"status":"ok"}` when the migration ledger can be read. A database error or missing ledger returns HTTP 503 with `{"status":"unavailable"}`. |
| `npm test` | Run the database, HTTP, browser backup and football-data tests. The backend tests use temporary or in-memory databases. The backup tests use mock storage. |
| `npm run test:server` | Run just the database and HTTP tests. |
| `npm run test:backup` | Run the browser backup unit tests. |
| `npm run typecheck` | Check both the frontend and backend TypeScript projects. |
| `npm run build` | Type-check and build the frontend. |

In PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`. The commands below use a separate ignored database; set the same environment variable in the shell that starts the server to use it there too.

```powershell
$env:BETTINGTRACKER_DB_PATH = '.cache/bt19-inspect.sqlite'
npm.cmd run db:migrate
npm.cmd run db:migrate
node --experimental-strip-types --input-type=module -e "import { openDatabase } from './server/database/connection.ts'; const db = openDatabase(); try { console.table(db.prepare('SELECT version, filename, applied_at FROM schema_migrations').all()); } finally { db.close(); }"
```

With the SQLite CLI installed, `sqlite3 -readonly .cache/bt19-inspect.sqlite '.schema'` prints the schema. Use the path set in `BETTINGTRACKER_DB_PATH` or `data/bettingtracker.sqlite` for the default database.

### Connection settings

| Setting | Behaviour |
| --- | --- |
| `BETTINGTRACKER_DB_PATH` | Absolute path, or a path relative to the process working directory. Defaults to `data/bettingtracker.sqlite` relative to the repository. Parent directories are created as needed. `:memory:` gives a database scoped to one connection. |
| `BETTINGTRACKER_PORT` | Backend port from 1 through 65535. Defaults to `3001`. The listener always binds to IPv4 loopback. |
| SQLite settings | Foreign keys and recursive triggers are enabled on each application connection, so replacement writes also respect the history deletion guards. File-backed databases must enter WAL mode. The busy timeout is five seconds. The server owns its connection and closes it on shutdown. |

SQLite files, journal sidecars, the root `data/` directory, `backups/` directories, the existing `src/data/database-backup.json` path and private env files are ignored. The backend reads database settings from the process environment. When SQLite backups are introduced, use its backup API or copy a database after closing all connections so committed data in the WAL is included.

## Relationships

```mermaid
erDiagram
    COMPETITIONS ||--o{ SEASONS : contains
    SEASONS ||--o{ SEASON_TEAMS : includes
    TEAMS ||--o{ SEASON_TEAMS : participates
    SEASONS ||--o{ FIXTURES : schedules
    SEASON_TEAMS ||--o{ FIXTURES : "home membership"
    SEASON_TEAMS ||--o{ FIXTURES : "away membership"
    FIXTURES ||--o{ MATCH_STATISTICS : has
    TEAMS ||--o{ MATCH_STATISTICS : records
    MATCH_STATISTICS ||--o{ STAT_CORRECTIONS : receives
    FIXTURES ||--o{ PREDICTIONS : has
    MODELS o|--o{ PREDICTIONS : generates
    PREDICTIONS ||--o{ OFFICIAL_PREDICTIONS : selected_as
    PREDICTIONS ||--o{ PREDICTION_RESULTS : evaluated_as
    SEASONS ||--o{ SYNC_RUNS : tracks
    LEGACY_IMPORTS ||--o{ LEGACY_STORAGE_ENTRIES : archives
    LEGACY_STORAGE_ENTRIES ||--o{ LEGACY_MATCH_RECORDS : contains
    LEGACY_STORAGE_ENTRIES ||--o{ LEGACY_TEAM_PROFILES : contains
    TEAMS o|--o{ LEGACY_TEAM_PROFILES : maps_to
    LEGACY_MATCH_RECORDS o|--o| PREDICTIONS : maps_to
```

## Columns and constraints

All tables use SQLite `STRICT` mode. `I`, `R` and `T` stand for `INTEGER`, `REAL` and `TEXT`. The required and nullable columns are listed separately. UTC instants use `YYYY-MM-DDTHH:mm:ss.sssZ` so chronological comparisons work as text. Legacy fixture dates use `YYYY-MM-DD`. Foreign keys use SQLite's default restrictive behaviour. Entity `id` columns are internal integer primary keys.

| Table | Required columns | Nullable columns |
| --- | --- | --- |
| `schema_migrations` | `version` (I, PK), `filename`, `checksum`, `applied_at` (T) | |
| `competitions` | `id` (I), `name` (T) | `country`, `provider`, `provider_id` (T) |
| `seasons` | `id`, `competition_id` (I), `name` (T) | `start_year`, `end_year` (I) |
| `teams` | `id` (I), `name` (T) | `short_name`, `country`, `provider`, `provider_id` (T) |
| `season_teams` | `season_id`, `team_id` (I, composite PK) | |
| `fixtures` | `id`, `season_id`, `home_team_id`, `away_team_id`, `kickoff_confirmed` (I), `status`, `created_at`, `updated_at` (T) | `matchday`, `home_goals`, `away_goals` (I), `provider`, `provider_fixture_id`, `kickoff_at`, `legacy_date`, `last_synced_at` (T) |
| `match_statistics` | `id`, `fixture_id`, `team_id` (I), `provider`, `fetched_at`, `updated_at` (T) | `total_shots`, `shots_on_target` (I), `expected_goals` (R), `raw_payload_json`, `superseded_at` (T) |
| `stat_corrections` | `id`, `match_statistics_id` (I), `metric`, `source`, `reason`, `created_at` (T), `corrected_value` (R) | `original_value` (R), `superseded_at` (T) |
| `models` | `id`, `is_active` (I), `name`, `version`, `configuration_json`, `created_at` (T) | `description` (T) |
| `predictions` | `id`, `fixture_id`, `predicted_home_goals`, `predicted_away_goals` (I), `prediction_type` (T) | `model_id`, `legacy_match_record_id` (I), `projected_total_xg`, `projected_total_shots`, `projected_total_sot`, `goals_line`, `shots_line`, `sot_line` (R), `goals_direction`, `shots_direction`, `sot_direction`, `input_snapshot_json`, `input_cutoff_at`, `generated_at`, `superseded_at`, `legacy_id`, `notes` (T) |
| `official_predictions` | `id`, `prediction_id`, `fixture_id`, `model_id` (I), `prediction_type`, `selected_at` (T) | `superseded_at` (T) |
| `prediction_results` | `id`, `prediction_id` (I), `goals_result`, `shots_result`, `sot_result`, `exact_score_result`, `combined_result`, `verification_status`, `evaluated_at` (T) | `actual_home_goals`, `actual_away_goals`, `actual_total_goals`, `actual_home_shots`, `actual_away_shots`, `actual_total_shots`, `actual_home_sot`, `actual_away_sot`, `actual_total_sot` (I), `actuals_provenance_json`, `superseded_at` (T) |
| `sync_runs` | `id`, `season_id`, `fixtures_inserted`, `fixtures_updated`, `statistics_updated`, `api_requests` (I), `provider`, `started_at`, `status` (T) | `completed_at`, `error_message` (T) |
| `legacy_imports` | `id` (I), `source_key`, `export_sha256`, `imported_at` (T) | `exported_at` (T) |
| `legacy_storage_entries` | `id`, `import_id` (I), `storage_key`, `raw_value`, `kind` (T) | `season_label`, `model_label` (T) |
| `legacy_match_records` | `id`, `storage_entry_id`, `row_index` (I), `raw_json` (T) | `mapping_issue` (T) |
| `legacy_team_profiles` | `id`, `storage_entry_id`, `row_index` (I), `raw_json` (T) | `team_id` (I), `competition_label`, `mapping_issue` (T) |

### Identity, values and history

- `competitions` and `teams` use unique `(provider, provider_id)` pairs. `fixtures` uses unique `(provider, provider_fixture_id)`. A populated ID requires a provider. Unknown IDs can be NULL on multiple rows. Provider keys are case-sensitive text. Seasons are unique by `(competition_id, name)` and known years must be ordered.
- `season_teams` references `seasons` and `teams`. Both fixture teams must be members of the fixture's season and must differ. `match_statistics` references a fixture and a participating team. A fixture change that would invalidate recorded provider stats is rejected. `kickoff_confirmed` defaults to `0`; confirmation requires a recorded instant. Fixture statuses are `scheduled`, `in_progress`, `completed`, `postponed`, `cancelled`, `abandoned` and `unknown` (default).
- `match_statistics` stores one row per observed revision. A partial unique index permits one current row per `(fixture_id, team_id, provider)`. `fetched_at` records when the observation was obtained; `updated_at` records bookkeeping updates. The optional `raw_payload_json` preserves the source fragment. To revise values, close the old row with `superseded_at` and insert the new row in the same transaction. `stat_corrections.match_statistics_id` references the exact provider revision. Corrections record a source and reason, and their original value must match the provider value, including NULL for an absent metric. There is one current correction per revision and metric. Corrections for shots and shots on target use whole counts; expected-goal corrections can be fractional. A provider revision never inherits the prior revision's correction automatically.
- `models` is unique by `(name, version)`. `is_active` defaults to `0` and `configuration_json` to `{}`. A fixture can have any number of predictions. `prediction_type` is `prospective`, `retrospective` or `legacy`. The first two require a model, generation time, input snapshot and input cutoff. The cutoff cannot be later than generation. Legacy records can have NULL in those fields. A line requires both a non-negative number and an `over` or `under` direction, or NULL in both fields. Available shot and goal counts are non-negative integers; model projections may be fractional.
- `official_predictions` uses a composite foreign key to the prediction's `(id, fixture_id, model_id, prediction_type)`. Its partial unique index permits one current selection per fixture, model version and prediction type. A change supersedes the selection and adds another row. Unmapped legacy predictions remain available through their original collections. Eligibility and selection rules for future accuracy reports are still open.
- `prediction_results` references the prediction and has one current result per prediction. Each row captures the actual score and totals used by the evaluator, with optional team shot splits and JSON provenance for provider revisions, correction IDs or imported data. A combined shot total can stand alone. Total goals must reconcile when the total and both scores are present. `evaluated_at` records when that evaluation was performed. Allowed results are `win`, `loss`, `pending` and `not-selected`. Verification uses `unverified` (default), `needs_review` or `verified`. Changes add a new result and supersede the old one. SQL triggers reject edits to the saved prediction, official selection, evaluation, provider observation and correction payloads.
- Shot counts and shot projections are checked for shots on target exceeding total shots when both corresponding values are present. Missing metrics remain NULL. Explicit zero represents an observed value. Snapshot and provenance columns validate JSON syntax.
- `sync_runs` references a season. Statuses are `running`, `succeeded`, `partial` and `failed`. A running row has no completion time; a terminal row requires one. Counters start at zero and must remain non-negative. No sync process writes this table in Phase 2A.

### Indexes

Primary keys and the unique constraints above support direct ID, provider identity and collection lookup. The explicit indexes are listed below. Current-row indexes apply only where `superseded_at IS NULL`.

| Index | Columns |
| --- | --- |
| `season_teams_team` | `team_id` |
| `fixtures_season_kickoff` | `season_id, kickoff_at` |
| `fixtures_season_legacy_date` | `season_id, legacy_date` for known legacy dates |
| `fixtures_home_history`, `fixtures_away_history` | `home_team_id` or `away_team_id`, then `season_id, kickoff_at` |
| `match_statistics_history` | `fixture_id, team_id, provider, fetched_at DESC` |
| `match_statistics_current` | `fixture_id, team_id, provider` (unique current) |
| `stat_corrections_history` | `match_statistics_id, metric, created_at DESC` |
| `stat_corrections_current` | `match_statistics_id, metric` (unique current) |
| `predictions_fixture_lookup` | `fixture_id, model_id, prediction_type, generated_at DESC` |
| `predictions_model` | `model_id` |
| `official_predictions_history` | `prediction_id, selected_at DESC` |
| `official_predictions_current` | `fixture_id, model_id, prediction_type` (unique current) |
| `prediction_results_history` | `prediction_id, evaluated_at DESC` |
| `prediction_results_current` | `prediction_id` (unique current) |
| `sync_runs_season_provider` | `season_id, provider, started_at DESC` |

## Migrations

Add consecutive SQL files under `server/database/migrations/`, beginning with `001_initial_schema.sql`. The runner reads the files in version order and verifies the applied sequence, names and SHA-256 digests before writing. It normalises CRLF to LF before hashing so checkouts agree across platforms. Apply changes through new migrations and keep applied SQL files unchanged. Migration SQL runs inside the runner's transaction and should leave transaction control to the runner.

An immediate transaction locks before reading the ledger and covers the ledger and every pending migration. It serialises concurrent runs. If any pending migration fails, SQLite rolls back the complete pending batch and the error identifies the failed file. An already migrated database has no pending work. The server runs migrations before listening. There is no down-migration or automatic backup command in Phase 2A.

Migration `002_history_integrity.sql` makes a recorded supersession timestamp permanent on provider statistics, corrections, predictions, official selections and evaluation results. A current row can still receive its first valid supersession timestamp. A model referenced by any prediction keeps its ID, name, version, configuration JSON and creation timestamp, even after the prediction is superseded. `is_active` and `description` remain editable. Referenced model rows also reject deletion and replacement. [History integrity migration](../server/database/migrations/002_history_integrity.sql)

## Browser backup

1. Open BettingTracker on the browser profile and origin where you used the tracker. On an already open dashboard, **Export backup** sits next to **Edit JSON** and is available from both tabs.
2. To capture storage before the tracker runs its normal startup writes or legacy migration, go directly to the same app URL with `?backup` appended, for example `http://127.0.0.1:5173/?backup`. This page only mounts the backup control. Use this route if regular tracker startup fails as well.
3. Click **Export backup** and check the reported number of entries. Look for `bettingtracker-localstorage-backup-<UTC timestamp>.json` in the browser's downloads. The filename includes milliseconds. An empty export reports zero entries and creates no file. If the browser denies storage access or the download cannot start, the page reports the failure.

### Version 1 format

```json
{
  "format": "bettingtracker-localstorage-backup",
  "version": 1,
  "exportedAt": "2026-12-14T10:20:30.456Z",
  "sourceOrigin": "http://127.0.0.1:5173",
  "entries": [
    {
      "key": "football-prediction-tracker.season-25-26-last5.json",
      "rawValue": "[]"
    }
  ]
}
```

`exportedAt` is a UTC ISO timestamp for the backup. `sourceOrigin` is the browser origin. The exporter enumerates physical `localStorage` keys and includes every key beginning with the exact, case-sensitive prefix `football-prediction-tracker.`. It includes season/model metadata, all `season-*.json` prediction collections, all `opta-stats-*` competition profiles, the old `matches` and `opta-stats` keys, legacy migration markers and any other keys in that namespace. Orphaned season, model and competition keys are included. Keys outside that prefix are excluded. Entries sort by key in JavaScript's default UTF-16 code-unit order. [Backup types and construction](../src/storageBackup.ts)

The exporter reads each `rawValue` as a string and serialises only the outer envelope. Parsing that envelope recovers the exact stored strings, including whitespace, malformed JSON, unknown fields, duplicate IDs, empty strings and empty collections. It performs no storage writes and sends nothing over the network. Git ignores files with the generated filename pattern. Keep the original downloaded file for the importer.

Browser storage is scoped to the scheme, host, port and browser profile. For example, `http://localhost:5173` and `http://127.0.0.1:5173` have separate storage. The export can only capture what is still present at the time it runs. Close other tabs for the same origin before exporting a historical copy. `localStorage` has no transactional snapshot across keys, so concurrent writes can lead to an inconsistent view. The download status confirms that the download was requested. Check the browser's downloads to confirm that it saved the file.

### Phase 2C importer requirements

- Validate the envelope format, supported version, timestamp, origin and unique string key/value entries before mapping records.
- Archive every physical key and exact raw value before parsing the individual payloads. Preserve malformed and unknown entries and original row order, including duplicate IDs. Record issues for records that cannot be mapped safely.
- Define the source namespace, digest and retry rules. Keep repeat imports idempotent, and define how a newer export from the same source is reconciled. The same data can be exported twice with different `exportedAt` values.
- Preserve unknown generation times, model versions and statistical values. Verify record counts and historical accuracy by collection, and provide a rollback plan.

## Legacy compatibility

`legacy_imports` records the source namespace and SHA-256 digest of an export. The unique pair supports retrying an identical export without recording another import. An entry in `legacy_storage_entries` preserves the physical localStorage key and its exact raw value, including metadata keys, unscoped collections, profiles and unparseable values. The unique key is `(import_id, storage_key)`. `kind` is `matches`, `profiles`, `metadata` or `other`. Season and model labels can be recorded when known. The original metadata can preserve multiple UI labels that resolve to the same physical key.

`legacy_match_records` and `legacy_team_profiles` reference a storage entry and use a zero-based position unique within that entry. This preserves duplicate IDs and the original order. The raw rows retain unknown fields alongside dates, names, notes, actual scores, team-level stats and `seasonStatsApplied` markers. Model and season labels are retained at the collection or metadata level. When mapping is ambiguous or data fails the normalised constraints, a record can retain a `mapping_issue` and remain unmapped. Mapped legacy predictions link to one original row through the unique `legacy_match_record_id` and can retain the original `legacy_id`. A date-only fixture can have `legacy_date` with a NULL `kickoff_at`. Unknown generation timestamps, input snapshots and model versions stay NULL. The result snapshot can preserve original combined totals independently of the provider tables.

Legacy team-profile rows can optionally link to a verified team. Their original attack and defence profiles, match counts and IDs stay in the archived JSON. The browser profiles are shared across collections and can lack a season or observation date, so the archive does not assign either. There are no permanent season-average or recent-form tables.

## Remaining decisions

- The importer must resolve season, team, fixture and model mappings and define how to reconcile newer exports. Repeat-export identity in the schema covers identical exports. [Phase 2C importer requirements](#phase-2c-importer-requirements)
- Future history queries must scope by season and use the recorded prediction cutoff, confirmed fixture times, eligible completion and the observations available as of that cutoff. Fetch timestamps record local observation time. They cannot establish when a provider first published the data. Historical replay using later corrected observations belongs in retrospective accuracy. Provisional clocks and unknown availability need an explicit eligibility policy.
- Future writers must define correction carry-forward, effective shot consistency, evaluation provenance, and who can select an official prediction. Immutable payloads and current-row uniqueness support the history; this phase implements no selection, evaluation or sync workflow.
