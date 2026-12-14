# BettingTracker architecture

## 1. Application overview

BettingTracker is a browser-based football prediction and accuracy tracker. Users record a predicted home and away score and can select over/under lines for total goals, total shots and total shots on target. They enter actual results in the tracker, which computes outcome badges and accuracy. The Recent Form view imports team season profiles as JSON, derives shot averages from tracker rows, and can save generated predictions into the selected tracker collection.

The app is a React single-page application written in TypeScript and built by Vite. It uses React hooks and browser `localStorage`, plain CSS for layout and responsive styles, and `lucide-react` for icons. The lockfile resolves React and React DOM 19.2.5, Vite 8.0.10, `@vitejs/plugin-react` 6.0.1, TypeScript 6.0.3, `lucide-react` 1.9.0, `@types/react` 19.2.14 and `@types/react-dom` 19.2.3. The root manifest declares these under `dependencies`. [Package manifest](../package.json) · [Lockfile](../package-lock.json) · [Vite config](../vite.config.ts) · [Styles](../src/styles.css)

Phase 2A adds a local Express backend and a versioned SQLite schema. Phase 2B adds a browser backup download and SQLite history protections. Phase 2C adds a standalone historical import and reconciliation CLI. Phase 2D exposes the tracker REST API on `127.0.0.1`. The browser continues to use `localStorage`, with API integration planned for Phase 2E. The football-data proof of concept has a separate entry point. [Database design](DATABASE.md) · [Local API](API.md) · [Proof-of-concept findings](../scripts/football-data-poc/README.md)

## 2. Repository structure

| Path | Responsibility |
| --- | --- |
| [index.html](../index.html), [src/main.tsx](../src/main.tsx) | HTML shell and browser entry point. `createRoot` mounts `App` or the backup-only view inside `React.StrictMode` and loads the shared stylesheet. |
| [src/App.tsx](../src/App.tsx) | Owns tracker and profile state, switches views, derives filters, and coordinates save, delete and persistence. |
| [src/components/](../src/components/) | Tracker dashboard, filters, match form and table, JSON editor and Recent Form view. |
| [src/types.ts](../src/types.ts), [src/storage.ts](../src/storage.ts) | Browser data contracts, key generation, serialisation and legacy storage compatibility. |
| [src/utils/predictions.ts](../src/utils/predictions.ts), [src/utils/seasonStats.ts](../src/utils/seasonStats.ts) | Shared prediction and evaluation functions, plus the incremental updates to imported shot averages. |
| [src/data/competition.ts](../src/data/competition.ts), [src/data/sampleMatches.ts](../src/data/sampleMatches.ts) | Compile-time competition and team lists, and four example tracker rows used by the legacy collection fallback. |
| [scripts/football-data-poc/index.ts](../scripts/football-data-poc/index.ts) | Independent CLI entry point. Its nearby modules implement data providers, audits and tests. The local `package.json` sets ES module mode. |
| [server/](../server/) | Local Express entry point and tracker API, SQLite connection, versioned SQL migration runner and legacy backup importer. |
| [tests/](../tests/), [tsconfig.server.json](../tsconfig.server.json) | Backend, backup and historical import regression tests and separate Node.js type-checking for server code and tests. |
| [tsconfig.json](../tsconfig.json), [tsconfig.app.json](../tsconfig.app.json), [vite.config.ts](../vite.config.ts) | Root TypeScript project reference, strict browser type-checking for `src`, and Vite React plugin configuration. |
| [.github/](../.github/) | Issue templates and a GitHub Actions workflow that prefixes new issue titles with `BT-<number>`. This workflow performs issue housekeeping. |
| [.gitignore](../.gitignore) | Excludes generated frontend output, installed dependencies, tool caches, local env files, the root data directory, SQLite files and sidecars, and backup directories. |

## 3. Frontend architecture

`App` uses `activeTab` for navigation. `Match Tracker` is the initial view. `Recent Form` is stored as `opta` in that state. The tracker tabs have no URL routes. **Edit JSON** opens the editor for the current collection, and **Export backup** works from either tab. Loading the app URL with `?backup` mounts just the export view so the tracker persistence hooks never run. [Browser backup](DATABASE.md#browser-backup)

```text
index.html → main.tsx → App
  Match Tracker
    Dashboard → StatCard
    MatchForm → LineInput
    Filters
    MatchTable → MatchRow → ResultBadge
  Recent Form
    RecentFormTab → RecentFormTable
  Edit JSON modal
    JsonMatchesEditor
```

| Component | Inputs, local state and effects |
| --- | --- |
| [Dashboard](../src/components/Dashboard.tsx) | Shows match count and five accuracy cards. Provides season/model selectors and text inputs to add new labels. `App` passes matches filtered by competition only. |
| [MatchForm](../src/components/MatchForm.tsx) | Holds editable input strings, reads team choices from the static competition list, and emits a `Match` on submit. Add uses `crypto.randomUUID()` and edit retains the row ID. Changing competition clears both teams. The form calculates combined shot totals only when both team values are present, checks shots on target against total shots for each team, and leaves blank actuals undefined. The manual line defaults are Over 1.5 goals, Under 27.5 shots and Under 9.5 shots on target. |
| [Filters](../src/components/Filters.tsx) | Derives the competition menu from the current collection. `App` applies the competition, case-insensitive team substring and combined win/loss filters to the table, then sorts descending by the date string. |
| [MatchTable](../src/components/MatchTable.tsx), [MatchRow](../src/components/MatchRow.tsx) | Renders filtered rows and the displayed count. Each row calculates its result badges with `calculateMatchResults` and hands edits and deletions back to `App`. |
| [RecentFormTab](../src/components/RecentFormTab.tsx) | Holds the selected competition, date, home and away profile IDs, profile JSON text and the attacking/defending display toggle. Its input is the active collection's full match array plus the shared team profiles. It scopes its own history by competition. Its callbacks replace a competition profile or submit a generated `Match` through the standard save path. |
| [JsonMatchesEditor](../src/components/JsonMatchesEditor.tsx) | Shows a pretty-printed snapshot of the active `Match[]` when opened and submits a validated replacement array. `App` clears the active edit on replacement. |

`App` owns the available and selected seasons/models, active `matches`, `optaStats`, current edit, filters and modal visibility. When the season or model changes, an effect reloads the selected match collection and resets the edit and filters. Two independent effects persist match changes and profile changes. `handleSave` finds the previous row by ID, applies the season-profile update, then upserts the row. `handleDelete` removes an applied profile contribution when possible and deletes the row. The JSON replacement callback sets the match array directly. [App state and handlers](../src/App.tsx)

## 4. Data storage

### Backend foundation

The backend opens its own configurable SQLite file, enables foreign keys and uses WAL for files. It applies versioned SQL migrations in a transaction before accepting requests. `GET /health` checks that the migration ledger is readable. The schema separates fixtures, provider observations, manual corrections, predictions and evaluations, and can archive original browser collections and team profiles. [Database design and commands](DATABASE.md)

### Tracker API

The route layer validates HTTP requests and serializes responses. Services validate relationships, evaluate predictions with the same functions as the browser and control transactions. Repositories use parameterized SQL for database reads and writes. The read API presents logical season/model collections alongside competition-specific seasons. It keeps prospective and retrospective accuracy in separate groups and retains legacy model labels with unknown versions. [API code](../server/api/) · [Endpoint contracts and browser mapping](API.md)

Manual edits append prediction and result versions. Removing a prediction makes its revision inactive while preserving the underlying row and snapshots. Actuals remain prediction-scoped, so edits can preserve conflicting historical observations from two models. Competition-scoped team profiles support explicit revisions. Automatic incremental shot-average updates require known season and fixture coverage. [History and profile semantics](API.md#predictions-and-results)

### Keys and scoping

All keys belong to the browser origin. A `.json` suffix on a tracker key is part of the `localStorage` key and its display label.

| Key | Value and access |
| --- | --- |
| `football-prediction-tracker.database-metadata.json` | `PredictionDatabaseMetadata` with `seasons: string[]` and `models: string[]`. `ensureMetadata` merges the stored labels with the defaults, trims them and drops exact duplicates. The starting selection is `25/26` and `Last 5 Matches`. `Legacy Model` is another default label. |
| `football-prediction-tracker.season-<season-slug>-<model-slug>.json` | Full `Match[]` for a season/model pair. For example, the starting collection is `football-prediction-tracker.season-25-26-last5.json`. `slugifyDatabasePart` lowercases and trims, maps the two default model labels to `last5` and `legacy`, converts `&` to `and`, turns runs of other non-alphanumeric characters into `-`, and uses `default` for an empty slug. |
| `football-prediction-tracker.matches` | Older unscoped `Match[]`, read as a legacy migration and fallback source. |
| `football-prediction-tracker.legacy-database-migration-v1` | Stores `done` after the single-collection migration. |
| `football-prediction-tracker.opta-stats-<competition>` | One `OptaCompetitionStats` wrapper per exact configured competition label, including spaces (for example, `football-prediction-tracker.opta-stats-La Liga`). All season/model selections share these profiles. |
| `football-prediction-tracker.opta-stats` | Older flat `OptaTeamStats[]`, used when `loadOptaStats` finds zero readable per-competition payloads. Team names are assigned to the first matching configured list after trimming and lowercasing. Unknown names fall back to the first configured competition. |

`migrateLegacyDatabase` populates an absent or empty `25/26` Legacy Model collection from the first parseable source in this order: the old unscoped collection, the existing Last 5 Matches collection, then the bundled sample rows. In that branch it clears the Last 5 Matches collection if it contained rows. It also initialises that collection when absent or unreadable. After migration, `loadMatches` returns the scoped array if readable, uses the old key or bundled samples only as fallback for the default Legacy Model, and otherwise returns `[]`. `parseStoredMatches` casts the parsed array and re-derives shot totals from team values where both are available. It catches parse/normalisation failures. `saveOptaStats` rewrites or removes each configured competition key based on the current profiles. [Storage implementation](../src/storage.ts)

### Records and relationships

| Type | Fields and relationships |
| --- | --- |
| `Match` | Local `id`, fixture `date` string, `competition`, `homeTeam` and `awayTeam` as text, required `predictedHomeGoals` and `predictedAwayGoals`, three optional `PredictionLine` fields and optional `notes`. The team-level `actualHome*` and `actualAway*` fields hold goals, shots and shots on target. Optional `actualTotalShots` and `actualShotsOnTarget` support combined evaluation and older total-only rows. `seasonStatsApplied` tracks whether the row contributed to profile averages. Season and model are implicit in the collection key. |
| `PredictionLine`, `MatchPredictionResults` | A line has `direction: 'over' \| 'under'` and numeric `value`. The result object contains `goals`, `totalShots`, `shotsOnTarget`, `exactScoreline` and `combined`. Results are derived as needed. They have no separate persistence key. |
| `OptaStatsByCompetition`, `OptaCompetitionStats` | Map keyed by competition text. Each value contains the competition label and a `teams: OptaTeamStats[]` array. The manually selectable competitions are La Liga and Serie A. The tracker can display labels from imported or seeded matches outside that list. |
| `OptaTeamStats`, `OptaMetricSet` | Team profile `id` and `team` string with `attacking` and `defending` metric sets. Each has `avgXg`, `goalsVsXg`, `avgShots`, `avgShotsOnTarget` and optional `matchesPlayed`. Profile IDs identify dropdown options. History and profile updates join team names by trim and lowercase. The app has no shared club or provider fixture ID. |
| `OptaMatchPrediction` | Generated result with the two team names, both scoreline values, projected match totals and three lines. Saving it creates a `Match` with the predicted scores and lines. Projected shot totals survive only in the generated notes text. |

The persisted `Match` has no kickoff timestamp, fixture status, actual xG, provider identity, generation timestamp or provenance for a manually entered result. `Opta` in the profile type names denotes the model's input shape. The browser accepts user-supplied profiles. [Browser types](../src/types.ts) · [Competition catalogue](../src/data/competition.ts)

### Import and export surfaces

- **Browser backup.** `BackupExport` enumerates physical keys under `football-prediction-tracker.` through a read-only builder. It downloads a versioned JSON envelope containing unmodified storage strings. [Database backup contract](DATABASE.md#browser-backup)
- **Historical import.** The CLI validates the envelope, applies the browser’s saved-collection precedence, archives physical keys and maps supported rows inside one SQLite transaction. It reads predictions and evaluation inputs back from SQLite and uses the browser’s prediction evaluator to reconcile each season/model collection. Per-row issues and archive-only counts identify records that need mapping review. [Historical import](DATABASE.md#historical-import)
- **Match Tracker JSON.** `JsonMatchesEditor` exposes the active collection as a copyable JSON array and accepts a paste as a whole-array replacement. Its normaliser requires nonempty strings for date, competition and teams, numeric predicted scores, correctly shaped optional lines, and numeric optional actuals. It validates team-level shot consistency, derives combined totals where possible, trims user-facing strings and assigns missing IDs. It preserves a supplied ID and spreads additional properties from the input. There is no date-format, team-catalogue or unique-ID check in this path. It does not read or write files. [JSON editor](../src/components/JsonMatchesEditor.tsx)
- **Recent Form profile JSON.** `parseRecentFormJson` expects a competition and a `teams` array. `normalizeStatsEntry` accepts nested `attacking` and `defending` keys, `defense` as an alias, or flat prefixed metrics. It accepts numeric strings, normalises key spelling for lookup, generates missing profile IDs, and can inherit `matchesPlayed` from the team row. Missing or invalid required metrics currently become zero. An unrecognised count stays undefined. The import replaces the payload for one configured competition. The same textarea displays persisted profiles as copyable JSON through `formatCompetitionStatsJson`. There is no file picker or download button. [Profile import and display](../src/components/RecentFormTab.tsx)

## 5. Prediction engine

### Implemented paths

- **Manual tracking.** `MatchForm` stores the score and lines supplied by the user. Manual selection of a model label controls where a match is stored.
- **Recent Form.** The only automated generator exposed by the browser calls `calculateOptaMatchPrediction` for the base and replaces the base shot projections and shot lines with its recent-form calculations. The same generator runs regardless of the active storage label, including `Legacy Model` and user-created labels. Those labels have no algorithm registry or independent generators.
- **Season-profile calculation.** `calculateOptaMatchPrediction` also calculates standalone shot lines. The browser replaces those outputs in its Recent Form view. The proof of concept can evaluate this calculation separately alongside the visible Recent Form algorithm. [Shared prediction code](../src/utils/predictions.ts) · [Browser generator](../src/components/RecentFormTab.tsx) · [Replay](../scripts/football-data-poc/prediction-comparison.ts)

### Goals and exact score

For each side, let `A` be its attacking season profile and `D` be its opponent's defending season profile. The `round2` below is JavaScript `Math.round(value * 100) / 100`.

```text
base = 0.60 * A.avgXg + 0.40 * D.avgXg
finishing = 0.45 * (0.65 * A.goalsVsXg + 0.35 * D.goalsVsXg)
sideXg = round2(clamp(base + finishing, 0.05, 5))
totalXg = homeSideXg + awaySideXg
```

`goalsVsXg` is imported as supplied by the browser profile. Recent tracker rows never enter the goals calculation. `xgToGoals` maps each rounded side xG as follows.

| Side xG | Initial predicted goals |
| --- | ---: |
| `< 0.75` | 0 |
| `>= 0.75` and `< 1.45` | 1 |
| `>= 1.45` and `< 2.05` | 2 |
| `>= 2.05` and `< 2.75` | 3 |
| `>= 2.75` | 4 |

The code first subtracts one away goal if `totalXg < 2.3` and both sides initially project more than one goal. Under the current thresholds, both sides reaching two goals already requires `totalXg >= 2.90`, so that branch is unreachable for valid numeric inputs. Then a tied score receives one additional goal on the side whose rounded xG exceeds the opponent's by strictly more than `0.15`. The home check runs first. The predicted total goals is the sum of the final integer scoreline. `suggestedGoalLine` uses the unadjusted sum of the two already-rounded xG values, with **Under 2.5** for `totalXg < 2.5` and **Over 1.5** otherwise. [Goal formulas and thresholds](../src/utils/predictions.ts)

### Shots and shots on target

`blendedVolume` in the season-profile calculation independently computes each side and each shot metric as `round2(clamp(0.55 * seasonAttack + 0.45 * opponentSeasonDefence, 0, 45))`. The two side values are summed and rounded to two decimals again. Those match totals produce the standalone shot lines.

`calculateRecentTeamAverages` in `RecentFormTab.tsx` uses the selected collection and competition. It finds the team's games using normalised name text, sorts date strings descending, takes the team's own shot figures for attacking and the opponent's figures for defending, and keeps the first five valid samples **after filtering**. A sample needs numeric, non-`NaN` shots and shots on target, with the latter at most the former. It does not require a final score. Each recent mean is rounded to two decimals. `effectiveAverages` substitutes the whole corresponding season metric set for shots and shots on target if that team's mode has fewer than five valid samples. The same match can be eligible for one mode's history even if the other team's figures are missing. The prediction date field is saved on the row and does not cut off the history.

`weightedExpectedVolume` uses the formula below for each side, separately for shots and shots on target. The effective values can already be season fallbacks. This path has no per-side clamp or extra rounding step. `calculateWeightedShotProjection` rounds the sum of both sides with `Math.round` to get each projected match total.

```text
sideVolume = 0.50 * effectiveTeamAttack
           + 0.30 * effectiveOpponentDefence
           + 0.20 * teamSeasonAttack
```

Both paths use `line = max(0.5, floor(projection) + 0.5)`. The suggestion is Over only when `projection > line`. Equality gives Under. Because Recent Form rounds its totals to integers before applying this rule, it suggests Under for both of its shot lines with ordinary finite inputs. [Base volume and line logic](../src/utils/predictions.ts) · [Recent-form selection, weights and rounding](../src/components/RecentFormTab.tsx)

### Updating season shot profiles from saved actuals

`updateSeasonStatsForSavedMatch` removes a previous contribution if its `seasonStatsApplied` flag is true, then attempts to add the new row. Each operation needs usable shots and shots on target for both teams, two matching team profiles, and numeric, non-`NaN`, non-negative `matchesPlayed` on all four attacking/defending metric sets. The helper called `applyCompletedMatch` checks the shot data and does not require goals. It applies the home shot figures to home attacking and away defending, and the away figures to away attacking and home defending. For each shot metric, it sets `newCount = oldCount + direction`, where `direction` is `+1` or `-1`, and computes `round2((oldAvg * oldCount + actual * direction) / newCount)`. When `newCount <= 0`, both shot averages and the count become zero. xG and goals-versus-xG stay at their imported values. Editing and deleting use the marker on the stored row to decide whether to reverse a contribution. `App` writes the new marker based on whether the new row was applied. [Profile update functions](../src/utils/seasonStats.ts) · [Save and delete handlers](../src/App.tsx)

### Evaluation and accuracy

`calculateMatchResults` treats both numeric final score fields as the completion test for exact score and total goals. Goals use the sum of both actual scores. Shots and shots on target use their stored combined actual values and can settle without a final score. No selected line yields `not-selected`. A selected line without a numeric actual yields `pending`. Over wins for strict `actual > line.value`. Under wins for strict `actual < line.value`. A numeric result equal to the threshold is a loss. The exact scoreline wins only when both predicted team scores equal their corresponding actual scores.

Combined considers only the selected goals, shots and shots-on-target lines. With none selected it is `not-selected`. Any pending selected line keeps combined pending, even when another selected line has lost. Once every selected line is settled, every one must win for combined to win. `calculateAccuracy` counts only wins and losses. It displays `Math.round(100 * wins / settled)` or `0%` when there are no settled rows. Deleting or editing a row changes the next derived accuracy calculation. [Evaluation functions](../src/utils/predictions.ts) · [Dashboard](../src/components/Dashboard.tsx)

## 6. Football-data integration

### CLI and provider contract

`scripts/football-data-poc/index.ts` defaults to `--provider csv --competition es.1 --season 2026-27 --recent 5`. It offers `--provider pitchapi`, `--offline`, `--refresh`, `--skip-rounds`, `--before YYYY-MM-DD`, repeatable `--match`, `--compare`, `--report PATH` and `--opta-worksheet PATH`. It writes JSON to stdout and can also write a JSON report and a Markdown Opta worksheet. The output contains matches, coverage, averages and observations. PitchAPI output also includes all normalised statistics and an audit of requests, coverage and validation issues. The CLI never loads or writes tracker state. [CLI](../scripts/football-data-poc/index.ts)

`FootballDataProvider.loadSeason(competition, season): Promise<SeasonData>` returns the `Season`, `Fixture[]`, a read-only map of fixture ID to `MatchStats`, and observations. A fixture has competition/season, ordered teams, status, matchday, reported/sourced kickoff data and an optional final score. `MatchStats` carries `home` and `away` regulation-time stats, source and fixture ID. All four team metrics (goals, shots, shots on target and xG) are nullable. `provider.ts` maintains a static La Liga alias table and constructs a reconciliation ID `es.1:<YYYY-YY>:<home-id>:<away-id>` independent of kickoff date. PitchAPI team and fixture IDs remain available as `providerId`. This contract is distinct from the browser's `Match` and profile shapes. [PoC types](../scripts/football-data-poc/types.ts) · [Identity and provider logic](../scripts/football-data-poc/provider.ts)

### Retrieval and normalisation

| Implementation | Behaviour |
| --- | --- |
| `PublicDataProvider` | Downloads or reads the OpenFootball La Liga season JSON and the Football-Data.co.uk `SP1.csv` results. The OpenFootball schedule is required. If results are unavailable it can still report the schedule and known scores. It interprets OpenFootball clocks as Europe/Madrid and CSV clocks as Europe/London. It matches ordered club pairings, retains the original schedule and can replace its selected kickoff with a CSV kickoff. It flags duplicate result rows, invalid dates or scores, and score conflicts. A score conflict withholds the result and stats in the combined view. Independent OpenFootball and CSV snapshots remain available to the comparison. `csv.ts` handles the source's quoted fields, escaped quotes and line endings. |
| `PitchApiProvider` and `loadPitchSnapshot` | Discover the Spanish La Liga ID with `GET /v1/leagues`, read `GET /v1/leagues/{id}/matches?season=YYYY/YYYY&status=all`, then request `/v1/matches/{id}/stats` for each unique `finished` fixture ID. Unless `--skip-rounds` is used, they also request `/v1/matches/{id}` for `round_name` and compare detail with the listing. They reject a listing that advertises another page. Statistics and match-detail requests use up to five workers. |
| `normalizePitchFixtures` | Validates provider ID formats and ordered teams, resolves names to canonical IDs, maps statuses explicitly and keeps `providerStatus`. It filters out every occurrence of a duplicate provider ID or duplicate pairing and reports inconsistent team IDs. For upcoming or otherwise unplayed fixtures with a timestamp it preserves `reportedUtc` as unconfirmed and leaves the confirmed clock empty. For live and completed fixtures with a timestamp it derives the Madrid date/time and a UTC instant. Only `completed` fixtures receive a final score. PitchAPI `originalSchedule` reflects the kickoff in the retrieved snapshot. |
| `normalizePitchStats` | Verifies match and team identities, reads the full-match `All` period and uses `total_shots`, `ShotsOnTarget` and `expected_goals`. Goals come from the fixture's final score. Identical repeated stat keys are accepted. Conflicting or invalid values are reported and withheld. Shots on target above total shots causes both shot fields on that side to be withheld. Missing data stays `null` and explicit zero is preserved. |

The public provider's values are also validated for non-negative finite numbers, with safe integers for counts. Unknown team names depend on updates to the static alias table. The PoC supports La Liga only and a limited team catalogue. Provider fixtures and their revisions are never persisted as application records. [Public provider](../scripts/football-data-poc/provider.ts) · [CSV parser](../scripts/football-data-poc/csv.ts) · [PitchAPI snapshot loader](../scripts/football-data-poc/pitch-snapshot.ts) · [PitchAPI normalisation](../scripts/football-data-poc/pitch-provider.ts)

### Request and cache behaviour

Both providers cache local files under ignored `.cache/football-data-poc/` and write them through a temporary file and rename. The public provider uses season/source filenames, a one-day schedule lifetime, a four-day results lifetime and a lock-protected log for at most two Football-Data download attempts in seven rolling days across that cache. A public-source refresh failure can use the existing cached copy. `--compare` opens the public reference files offline and never triggers a Football-Data download.

`PitchClient` uses a fixed `https://api.pitchapi.dev` origin, `X-API-KEY` header, rejected redirects and 15-second request timeout. Uncached requests start at least about 200 ms apart within one client. The `pitchapi/` subdirectory stores successful envelopes by SHA-256 hash of the request path, including its query. The league catalogue is fresh for seven days, listings for one day, and completed-fixture details for 30 days (other details for one day). Stats are fresh for one day when the request logic treats the reported kickoff as within the last three days, otherwise 30 days. `--offline` works from existing files with no credential. `--refresh` forces live re-fetching. An online failed refresh produces an error for that request. HTTP 401, 429, transport failures and fatal account errors stop further uncached requests for the client. It reports status counts, cache hits, elapsed time and allow-listed rate, quota or retry headers, without logging the credential or upstream error bodies. [Public-source cache](../scripts/football-data-poc/sources.ts) · [PitchAPI client](../scripts/football-data-poc/pitch-client.ts) · [Cache lifetimes](../scripts/football-data-poc/pitch-snapshot.ts)

### Comparison and replay boundaries

`averages.ts` computes attacking/defending averages from completed fixtures, using a denominator per metric and six-decimal rounding. Its main report supports an exclusive date cutoff. `comparison.ts` aligns completed records by the pairing ID, reports schedule and metric differences and tests xG tolerances of 0.01, 0.05 and 0.10. Its season and last 3/5/10 averages use shared fixtures and mask a metric when either provider lacks that side's value. `opta-review.ts` compares available observations from earlier manual checks and generates a worksheet for additional review. `kickoff-evidence.ts` records a small set of independently checked kickoff overrides.

`prediction-comparison.ts` replays the app using common, complete prior fixtures. It uses a checked kickoff override when available, otherwise requires both sources to agree on the Madrid date and takes the earlier reported target kickoff. A prior match must have an earlier Madrid date, and its later reported kickoff plus three hours must fall at or before the target cutoff. The replay derives `goalsVsXg` as average goals minus average xG for each side's profile, tests both app calculations, and calls the same evaluator for fixed-line outcome comparisons. `app-models.ts` imports the shared prediction function and uses the TypeScript AST plus a Node.js VM to reuse named helpers and the `prediction` expression directly from the checked-in TS/TSX. Replays are retrospective and cannot establish whether a provider's corrected values were available at the original kickoff. [Averages](../scripts/football-data-poc/averages.ts) · [Comparison](../scripts/football-data-poc/comparison.ts) · [Replay](../scripts/football-data-poc/prediction-comparison.ts) · [App model adapter](../scripts/football-data-poc/app-models.ts) · [Manual review](../scripts/football-data-poc/opta-review.ts)

The recorded Phase 1B run verified both La Liga seasons 2026/27 and 2025/26 on the free key. The older tested seasons 2024/25 and 2021/22 required an upgrade. The findings describe provisional kickoff times, shot and xG differences, and a limited set of manual Opta observations. The CLI does not implement ongoing polling, webhooks, incremental exports, revision tracking or automatic app imports. [Phase 1B findings and request budget](../scripts/football-data-poc/README.md)

## 7. Data flow

### Browser application

```mermaid
flowchart TD
    Boot["index.html and main.tsx"] --> App["App state"]
    MatchStore["localStorage metadata and season/model Match array"] -->|"initial load and selection change"| App
    Profiles["localStorage profiles by competition"] -->|"initial load"| App
    App -->|"match data, selections and filters"| Tracker["Dashboard, Filters, MatchForm and MatchTable"]
    App -->|"active collection and profiles"| Recent["RecentFormTab"]
    App -->|"active collection JSON"| Editor["JsonMatchesEditor"]
    Tracker -->|"row save or delete"| Update["App handlers and seasonStats helpers"]
    Recent -->|"generated match"| Update
    Update -->|"new rows and profile averages"| App
    Recent -->|"profile JSON import"| App
    Editor -->|"validated array replacement"| App
    App -->|"match persistence effect"| MatchStore
    App -->|"profile persistence effect"| Profiles
```

### Prediction generation and evaluation

```mermaid
flowchart TD
    Profiles["Imported attacking and defending season profiles"] --> GoalMath["Season xG blend, score thresholds and goals line"]
    Profiles --> Fallback["Season shot averages and recent-form fallbacks"]
    Rows["Active tracker collection, filtered by competition"] --> History["Up to five valid shot samples per team and mode"]
    History --> Volume["Effective recent and season shot blend"]
    Fallback --> Volume
    GoalMath --> Generated["Recent Form prediction"]
    Volume --> Generated
    Generated -->|"Add to tracker"| Match["Saved Match with score and selected lines"]
    Manual["Manual MatchForm prediction"] --> Match
    Actuals["User-entered goals and shot actuals"] --> Match
    Match --> Eval["calculateMatchResults"]
    Eval --> Badges["MatchRow badges and combined filter"]
    Eval --> Accuracy["Dashboard accuracy over settled rows"]
```

### Experimental PitchAPI retrieval

```mermaid
flowchart TD
    CLI["Node.js index.ts with provider pitchapi"] --> Snapshot["PitchApiProvider and loadPitchSnapshot"]
    Settings["Process environment or ignored .env.local"] -->|"online only"| Client["PitchClient"]
    Snapshot --> Client
    Client <-->|"read or store successful responses"| Cache["Local PitchAPI response cache"]
    Client <-->|"online cache miss or refresh"| API["League catalogue, season fixtures, fixture stats and details"]
    Snapshot --> Normalise["Validate identities, dates, statuses, scores and metrics"]
    Normalise --> Data["SeasonData and PitchAPI audit"]
    Data --> Compare["Optional provider comparison and retrospective replay"]
    Public["Cached OpenFootball and Football-Data files"] --> Compare
    Data --> Output["JSON stdout and optional report file"]
    Compare --> Output
    Compare --> Worksheet["Optional manual Opta worksheet"]
```

## 8. Testing and development

Run commands from the repository root. `npm` in the examples can be replaced with `npm.cmd` in Windows PowerShell. The CLI examples use Node.js 22.14 or later with native TypeScript stripping, as documented by the proof of concept.

| Command | Purpose |
| --- | --- |
| `npm ci` | Install the locked dependencies. |
| `npm run dev` | Run Vite's development server bound to `127.0.0.1`. |
| `npm run typecheck` | Type-check the browser and backend projects. |
| `npm run build` | Run the app type-check and build the static site into `dist/`. |
| `npm run preview` | Use Vite to preview the production build on `127.0.0.1`. |
| `npm run db:migrate` | Apply pending database migrations. |
| `npm run db:import -- --file "<backup-path>" --dry-run` | Simulate and reconcile a browser backup against a disposable database. |
| `npm run server` | Start the local backend after applying pending migrations. |
| `npm test` | Run the backend, browser backup, historical importer and football-data proof-of-concept regression suites without live provider downloads. |
| `node --experimental-strip-types scripts/football-data-poc/index.ts --help` | Show CLI options. |
| `node --experimental-strip-types scripts/football-data-poc/index.ts --provider pitchapi --offline --compare` | Recompute the comparison from existing PitchAPI and public-source snapshots. |

The app's TypeScript configuration includes only `src`. The server configuration checks `server/` and `tests/`. A standalone check for the proof-of-concept CLI can pass its `.ts` files explicitly to the existing TypeScript compiler and use the installed Node 22 declarations.

```powershell
$pocFiles = Get-ChildItem scripts/football-data-poc -File -Filter '*.ts' | ForEach-Object { $_.FullName }
npm.cmd exec -- tsc --ignoreConfig --noEmit --strict --skipLibCheck --target es2023 --lib esnext,dom --module esnext --moduleResolution bundler --allowImportingTsExtensions --types node @pocFiles
```

`provider.test.ts` checks quoted CSV parsing, explicit zero, reschedule reconciliation, conflicting results, missing values and cutoff-aware aggregation. `pitchapi.test.ts` checks identity/kickoff/round normalisation, status handling, duplicate quarantine, full-match metric mapping, conflicting and missing stats, provider comparisons, retrospective cutoffs, and mocked cache, HTTP errors, authentication and throttling. Backend tests cover migrations, database constraints, legacy record preservation and the localhost health endpoint. Backup unit tests check key selection, exact string preservation and storage read failures using mocks. End-to-end tests are still absent. The issue-title GitHub workflow does not run tests. [Public-provider tests](../scripts/football-data-poc/provider.test.ts) · [PitchAPI tests](../scripts/football-data-poc/pitchapi.test.ts) · [Backend and backup tests](../tests/) · [GitHub workflow](../.github/workflows/auto-prefix-issue-title.yml)

**Environment.** The browser app needs no app-specific variables. Online PitchAPI CLI calls require `PITCHAPI_KEY` or the supported alias `PITCHAPI_API_KEY`. `pitchApiKey` checks the two names in the process environment first and then in the repository-root `.env.local`, preferring `PITCHAPI_KEY` within each location. `.env.local` and other private env files are ignored. The browser never imports the credential loader. [CLI configuration](../scripts/football-data-poc/pitch-config.ts) · [Git ignore rules](../.gitignore)

## 9. Current limitations and technical debt

### Confirmed by the implementation

| Finding | Implication for storage migration or synchronisation |
| --- | --- |
| Match identity is a local row ID with date and names. Season/model membership lives in key names. The PoC has a separate set of canonical IDs. | The same fixture can appear more than once, even across several collections. There is no existing stable link between matches, teams, seasons, provider results and model versions. Idempotent fixture updates cannot depend on tracker row IDs alone. [Browser types](../src/types.ts) · [PoC types](../scripts/football-data-poc/types.ts) |
| Local labels are unique as stored text, but key generation is many-to-one. For example, `25/26` and `25-26` resolve to the same season slug. | Two distinct UI selections can read and write the same collection. The importer archives ambiguous keys and reports the colliding labels. [Key generation and migration](../src/storage.ts) · [Mapping legacy storage](DATABASE.md#mapping-legacy-storage) |
| Team profiles are keyed only by competition. Edits in any season and model can affect the same averages. Profile replacement and match JSON replacement do not reconcile `seasonStatsApplied` markers or replay contributions. | Imported or cross-collection rows can leave profile counts and means inconsistent with the contributing rows. Reversal uses already-rounded averages and can introduce drift. A single fixture entered into two model collections can contribute twice. [App handlers](../src/App.tsx) · [Season stats](../src/utils/seasonStats.ts) · [Profile import](../src/components/RecentFormTab.tsx) |
| Actual results are editable in the same object as the saved prediction. Rows lack source provenance, timestamps and a prospective/retrospective flag. The dashboard derives accuracy every time. | There is no durable raw-provider record, correction history or way to separate prospective and retrospective accuracy from stored rows. Replacing historical actuals can change reported accuracy. [Match shape](../src/types.ts) · [Evaluation](../src/utils/predictions.ts) |
| The browser generator uses the latest eligible rows in the current collection without applying a fixture-date cutoff. Profiles also have no snapshot date. | Using the browser to predict a past fixture can include later observations. The conservative cutoff in the CLI replay applies only to that experiment. [Recent Form](../src/components/RecentFormTab.tsx) · [Historical replay](../scripts/football-data-poc/prediction-comparison.ts) |
| Validation varies by entry point. The profile import converts missing required metrics to zero. Stored matches bypass the JSON editor's field checks on read. Duplicate IDs and unvalidated date strings can enter through JSON. | Browser records need validation during migration. The profile import's zero fallback conflicts with the repository rule to preserve missing statistics, which the PoC normalisers follow. [Profile parser](../src/components/RecentFormTab.tsx) · [Match JSON parser](../src/components/JsonMatchesEditor.tsx) · [Storage parser](../src/storage.ts) · [Repository instructions](../AGENTS.md) |
| Recent-form math is embedded in a component. The CLI replay finds its helpers and prediction expression by name in the source. | Moving or renaming component internals can break the replay without changing browser behaviour. The current automated tests exercise the CLI path, with no browser test to validate the UI pipeline independently. [Recent Form](../src/components/RecentFormTab.tsx) · [PoC adapter](../scripts/football-data-poc/app-models.ts) |

### Potential risks and unverified behaviour

- **Partial writes or cross-tab interference.** Match arrays and profile payloads are persisted under separate keys by separate effects. The app has no transaction, conflict resolution, `storage` event reconciliation or recovery mechanism for storage quota failures. A failure between writes or two tabs saving stale copies could leave mismatched state. [Persistence effects](../src/App.tsx) · [Storage](../src/storage.ts)
- **Mapping ambiguity.** The browser joins by lightly normalised names, and its configured team lists are static and global. The PoC uses a separate La Liga alias table, and its ordered-pair key assumes a unique home/away pairing within a season. Imports under new spellings, divisions or competition formats can fail to join or collide. [Browser team data](../src/data/competition.ts) · [Browser match selection](../src/components/RecentFormTab.tsx) · [PoC pairing](../scripts/football-data-poc/provider.ts)
- **Provider agreement and corrections.** The PoC snapshots show discrepancies on some settlement metrics and xG. The PitchAPI season listing is unpaginated in the tested data and the loader rejects advertised additional pages. The client pacing is per process and its caches hold the latest downloaded response per path. Correction latency, a reliable change cursor and long-term identity stability across reschedules remain unverified. These are open dependencies for automated synchronisation. [Snapshot loader](../scripts/football-data-poc/pitch-snapshot.ts) · [Client](../scripts/football-data-poc/pitch-client.ts) · [Recorded findings](../scripts/football-data-poc/README.md)
