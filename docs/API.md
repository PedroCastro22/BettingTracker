# BettingTracker local REST API

The Express backend listens on IPv4 loopback at `http://127.0.0.1:3001` by default. `BETTINGTRACKER_PORT` and `BETTINGTRACKER_DB_PATH` override the port and database path. The server applies pending migrations before listening. The React app still uses browser storage in Phase 2D.

API success responses use `{"data": ...}`. Missing prediction fields and actuals are represented by JSON `null`. Zero remains a number. Writes with bodies require `Content-Type: application/json` and accept up to 1 MiB. The API accepts loopback Host headers and same-origin browser requests. Phase 2E may use a local same-origin proxy that forwards a loopback Host header and handles the browser Origin appropriately.

## Endpoints

Paths below are relative to `/api` except `/health`.

| Method and path | Contract |
| --- | --- |
| `GET /health` | Server-level database check. Returns `{"status":"ok"}` or HTTP 503 with `{"status":"unavailable"}`. |
| `GET /competitions` | Competition IDs, names and countries. |
| `POST /competitions` | Create a local competition with `{"name":"Local League"}`. |
| `GET /seasons` | Competition-specific seasons. Filters `competitionId`, `seasonLabel`. |
| `POST /seasons` | Create a season with `{"competitionId":1,"name":"25/26"}`. |
| `GET /teams` | Returns `{teams, memberships}`. Each membership contains `seasonId` and `teamId`. Filters `competitionId`, `seasonId`. |
| `POST /seasons/:id/teams` | Enrol an existing `{"teamId":1}` or supply `{"name":"Home FC"}` to reuse a unique competition-scoped identity or create a local team. An existing membership returns 200. |
| `GET /models` | Genuine model IDs, names, versions, descriptions and activation flags. |
| `GET /collections` | Filters `competitionId`, `seasonId`, `seasonLabel`, `collectionId`, `modelId`. Use `includeArchived=true` to include archived collections. |
| `POST /collections` | Create with `seasonLabel`, `modelLabel` and optional `modelId`. |
| `GET /collections/:id` | Read an individual collection, including an archived one. |
| `PATCH /collections/:id` | Set `{"archived":true}` or `false`. Archiving hides the collection from active lists and blocks its writes until restored. |
| `GET /fixtures` | Filters `competitionId`, `seasonId`, `seasonLabel`, `collectionId`, `modelId`. With a collection or model filter, only fixtures linked to matching active predictions are returned. |
| `GET /fixtures/:id` | Read one fixture, including its stored score and kickoff metadata. |
| `POST /fixtures` | Create a fixture from `seasonId`, `homeTeamId`, `awayTeamId`, `date` and optional `kickoffAt`. |
| `GET /predictions` | Filters `competitionId`, `seasonId`, `seasonLabel`, `collectionId`, `modelId`, `fixtureId`. Use `includeInactive=true` for superseded or removed predictions and predictions in archived collections. |
| `GET /predictions/:id` | Read a specific revision with its latest result, outcomes and provenance. |
| `POST /predictions` | Add a prediction to a collection, optionally creating a fixture and recording actuals in the same transaction. |
| `PATCH /predictions/:id` | Edit an active prediction. Returns the resulting prediction, whose ID changes when a replacement is created. |
| `DELETE /predictions/:id` | Remove the revision from active tracking. Repeating a successful removal returns the same removed revision. |
| `GET /predictions/:id/results` | List stored result snapshots for that revision, oldest first. |
| `PUT /predictions/:id/result` | Record or correct the current actuals using a full actuals object and an expected result ID. |
| `GET /team-profiles` | List effective profile sets or select one with `competitionId`. |
| `PUT /team-profiles/:id` | Replace the effective team-profile set for the given **competition ID**. |
| `GET /accuracy` | Returns `{collections, groups}`. Filters `competitionId`, `seasonId`, `seasonLabel`, `collectionId`, `modelId`. |

IDs are positive safe integers. List filters combine with AND. A valid filter with no matches returns empty data. Date-only input uses a real calendar date in `YYYY-MM-DD`. Optional kickoffs use UTC ISO timestamps with milliseconds, on the same UTC date. Manually entered kickoff times are unconfirmed. Predictions and fixtures list newest dates first with deterministic tie-breaking. Accuracy returns counts by collection and prediction type. Versioned records outside tracker collections are grouped by season ID, model ID and prediction type. Each group reports goals, total shots, shots on target, exact score and combined outcomes, including wins, losses, settled, pending, not selected and the existing rounded percentage.

### Collection and fixture identity

`collectionId` identifies a unique exact `seasonLabel` and `modelLabel` pair, which can span competitions. The relational `seasonId` identifies one competition's season. Collection filters by competition or season use matching relational seasons. An unfiltered or label-filtered collection list also includes metadata-only selections. Imported empty collections remain selectable. Legacy model labels are returned with `modelId: null` and `modelVersion: null`. A manually created collection may reference a real registered `modelId`. Archiving is reversible. Collection labels and version links are fixed once created.

Fixture identity uses the season, ordered teams and date. Duplicate or ambiguous requests return 409. When every candidate has a supplied kickoff, distinct kickoff times on the same date can distinguish separate fixtures for the same teams. A date-only record cannot safely distinguish a repeat meeting. Use an existing `fixtureId` to attach another prediction to a known fixture. Several predictions can legitimately share a fixture and a collection. Each successful prediction POST adds a new row, so after an ambiguous network failure, refresh the collection before retrying.

### Predictions and results

Create a prediction with an existing fixture. Substitute `"fixture":{"seasonId":1,"homeTeamId":1,"awayTeamId":2,"date":"2026-03-20"}` for `fixtureId` to create both in one request.

```json
{
  "collectionId": 1,
  "fixtureId": 1,
  "prediction": {
    "predictedHomeGoals": 1,
    "predictedAwayGoals": 0,
    "predictedTotalGoalsLine": { "direction": "under", "value": 2.5 },
    "predictedTotalShotsLine": null,
    "notes": "Manual entry"
  }
}
```

Prediction scores and actual counts are non-negative safe integers. Lines have `direction` of `over` or `under` and a finite non-negative `value`. Omit a line on creation or send `null` to clear it on edit. A prediction with no stored result has `result: null` and still returns calculated outcomes. The response also includes fixture and collection IDs, model version, state, and provenance. For example, selected fields of a new manual row are:

```json
{
  "data": {
    "id": 1,
    "fixtureId": 1,
    "collectionId": 1,
    "status": "active",
    "predictionType": "legacy",
    "generatedAt": null,
    "inputCutoffAt": null,
    "result": null,
    "outcomes": {
      "goals": "pending",
      "totalShots": "not-selected",
      "shotsOnTarget": "not-selected",
      "exactScoreline": "pending",
      "combined": "pending"
    }
  }
}
```

The storage type `legacy` includes imported and manually entered tracker predictions. Their provenance distinguishes `legacy-localstorage` from `manual`. Manual provenance has a server-recorded entry time. Generation and input cutoff remain unknown. The manual API does not assign prospective or retrospective status, claim a confirmed kickoff, or change official selections.

Send `{"prediction":{"predictedHomeGoals":2},"reason":"Transcription error"}` to revise a row. A changed fixture or prediction payload creates a replacement linked to its predecessor. The predecessor and its results remain addressable by ID. If the fixture is unchanged, the new prediction receives a fresh evaluation referencing the previous result snapshot. Changing to a distinct fixture leaves the replacement pending unless the request includes explicit actuals. To save a prediction edit and actuals atomically, include `"result":{"expectedResultId":null,"actuals":{"actualHomeGoals":0}}` with the current result ID or `null` if absent. The request may also include either fixture selection. A result-only PATCH or PUT retains the prediction ID. DELETE marks the revision removed and leaves the fixture, prediction payload, evaluations and archives in place.

The actuals fields are `actualHomeGoals`, `actualAwayGoals`, `actualHomeShots`, `actualAwayShots`, `actualHomeShotsOnTarget`, `actualAwayShotsOnTarget`, `actualTotalShots` and `actualShotsOnTarget`. Omitted or null values are missing. The service derives combined shot values when both team counts are known, and also accepts legacy-style total-only inputs. Inconsistent totals and shots on target above total shots are rejected. Goals settle when both team scores exist. Use the same actuals shape as the optional `actuals` on creation or in the correction request:

```json
{
  "expectedResultId": null,
  "reason": "Entered final score",
  "actuals": {
    "actualHomeGoals": 0,
    "actualAwayGoals": 0,
    "actualHomeShots": 0,
    "actualAwayShots": 8,
    "actualShotsOnTarget": 3
  }
}
```

Use the ID from the latest result for corrections. A stale expected ID returns 409. Repeating the same values against the current ID leaves the snapshot unchanged. Corrections append a new snapshot and retire the previous one. Actuals belong to the addressed prediction. Fixture scores, other predictions and provider statistics retain their own values. This preserves legitimate disagreements between historical collections. Accuracy uses active relational rows and the browser's existing evaluator. A collection's `archiveOnlyCount` reports unresolved rows across the original collection. Those rows remain in the archive and require a mapping decision before appearing in the API.

### Team profiles

An imported profile set remains competition-scoped with `seasonId: null`. An imported set has `revisionId: null`. Replacement accepts the normalized profile shape used by the browser. Each team needs a unique profile `id` and team name, with both `attacking` and `defending` metric sets. The required fields are `avgXg`, `goalsVsXg`, `avgShots` and `avgShotsOnTarget`. `matchesPlayed` is optional. Supply numbers, including explicit zero where applicable. Older alias spellings and numeric strings need normalization in the Phase 2E adapter. Replacing a set appends a competition-scoped revision with a reason and compares `expectedRevisionId` to the current revision. An empty `teams` array is an explicit empty set.

```json
{
  "expectedRevisionId": null,
  "reason": "Updated verified profile",
  "teams": [{
    "id": "home-profile",
    "team": "Home FC",
    "attacking": { "avgXg": 1.2, "goalsVsXg": -0.1, "avgShots": 9, "avgShotsOnTarget": 3 },
    "defending": { "avgXg": 1.1, "goalsVsXg": 0, "avgShots": 8, "avgShotsOnTarget": 2 }
  }]
}
```

### Error handling and transactions

`200` means successful retrieval or update and `201` means a new resource or initial result was recorded. `400` means invalid input, `404` means a resource or API path is missing, and `409` means a duplicate, stale edit or operation blocked by the current state. Unexpected failures return `500` with a generic message.

```json
{ "error": { "message": "Result has changed; reload before editing" } }
```

Multi-row writes take an immediate SQLite transaction. Failed operations roll back fixture creation, prediction and result insertion, supersession and collection attachment together. History protections apply to the original prediction and result records as well as the new collection links and profile revisions. Reconciliation compares imported rows against their original evaluation snapshots even after API correction.

## Browser operation mapping for Phase 2E

| Existing localStorage operation | Backend operation or adapter |
| --- | --- |
| Select a season/model pair and load its tracker rows | Use collection label pairs and persist the selected `collectionId`. Fetch `GET /predictions?collectionId=…`. Convert nested prediction and result fields into the existing `Match` shape, use stable API IDs as strings, and convert nulls to undefined for browser helpers. |
| Add a season or model label to the selection menus | Create the selected logical pair using `POST /collections`; the browser currently offers a Cartesian product of its global label lists. Use the lists to offer empty pair creation as needed. Genuine models come from `GET /models`. |
| Choose competition and teams, then add or edit a match | Fetch competitions, seasons and team membership. For a newly tracked scope, provision season membership before creating the fixture. Send `POST /predictions` or `PATCH /predictions/:id` with an existing fixture ID or new fixture data. After a revision, use the returned ID. |
| Filter tracker rows | Use collection and competition query filters, then apply the existing team substring and combined-status filters in the client. |
| Enter or correct actuals, or remove a match | Use the result PUT or the combined PATCH, and the logical DELETE. Show conflicts and refresh before submitting another edit. |
| Show dashboard accuracy | Use `GET /accuracy` with the selected collection and optional competition. The dashboard's team and result filters currently apply only to the match table. |
| Load or replace Recent Form profiles | Use profile GET/PUT. Convert legacy aliases and numeric strings before sending. Require missing metrics to be corrected explicitly in the editor. |
| Retrieve Recent Form match inputs | Fetch active predictions for the selected collection and competition. Feed the adapted rows to the existing recent-form logic. Historical replay requires a separate cutoff and observation policy before it can use these rows. |
| Apply or reverse incremental season shot averages | Manual profile replacement is available. Legacy profile averages may already include any subset of fixtures across seasons and collections. The old `seasonStatsApplied` flag survives in archive-linked provenance for inspection. Repeat result edits, revisions and removals leave profiles alone. |
| Copy or paste the tracker JSON array | Export adapted active rows from prediction GET. The paste adapter needs an explicit, reviewed diff workflow for creates, revisions and removals. Whole-array replacement can erase history, bypass validation and duplicate previous profile contributions. |
| Export the physical browser backup | Keep the existing browser backup export while localStorage remains the source. A new SQLite backup workflow belongs to database cutover planning. |

## Manual smoke test in PowerShell

Run from the repository root. The first shell starts the server with a disposable in-memory database.

```powershell
$env:BETTINGTRACKER_DB_PATH = ':memory:'
$env:BETTINGTRACKER_PORT = '3001'
npm.cmd run server
```

Run in a second shell while the server is listening:

```powershell
& {
  $ErrorActionPreference = 'Stop'
  $base = 'http://127.0.0.1:3001'
  $runTag = [guid]::NewGuid().ToString('N').Substring(0, 8)
  function Send-TrackerJson($method, $path, $payload) {
    (Invoke-RestMethod -Method $method -Uri "$base/api/$path" -ContentType 'application/json' -Body ($payload | ConvertTo-Json -Depth 10)).data
  }
  Invoke-RestMethod "$base/health"
  $league = Send-TrackerJson Post 'competitions' @{ name = "Smoke League $runTag" }
  $season = Send-TrackerJson Post 'seasons' @{ competitionId = $league.id; name = '25/26' }
  $homeEntry = Send-TrackerJson Post "seasons/$($season.id)/teams" @{ name = 'Home FC' }
  $awayEntry = Send-TrackerJson Post "seasons/$($season.id)/teams" @{ name = 'Away FC' }
  $collection = Send-TrackerJson Post 'collections' @{ seasonLabel = $season.name; modelLabel = "Manual $runTag" }
  $prediction = Send-TrackerJson Post 'predictions' @{
    collectionId = $collection.id
    fixture = @{ seasonId = $season.id; homeTeamId = $homeEntry.team.id; awayTeamId = $awayEntry.team.id; date = '2026-03-20' }
    prediction = @{ predictedHomeGoals = 0; predictedAwayGoals = 0 }
  }
  Send-TrackerJson Put "predictions/$($prediction.id)/result" @{
    expectedResultId = $null; reason = 'Smoke test'; actuals = @{ actualHomeGoals = 0; actualAwayGoals = 0 }
  }
  Invoke-RestMethod "$base/api/accuracy?collectionId=$($collection.id)"
  Invoke-RestMethod "$base/api/predictions/$($prediction.id)/results"
}
```

Each run creates a fresh test competition and collection. The block stops at the first failed request. Stop the server with Ctrl+C. Restart with `:memory:` for a clean database. Use a separate disposable migrated database to inspect a synthetic historical import.

## Deferred decisions

- Versioned season-statistics support would need an explicitly season-scoped baseline with known coverage, plus a contribution ledger keyed uniquely by season and fixture that references the chosen actuals snapshot. The current shared import supplies neither a coverage boundary nor a reliable reversal history. Decide how to reconcile already applied fixtures before proposing this migration.
- Whole-collection JSON writes need a reviewed diff and conflict policy. The CRUD endpoints preserve each individual change and do not expose atomic whole-array replacement.
- Provider identity linkage, canonical fixture corrections and propagation across predictions, official selection, versioned generation, recent-form cutoff adjustments and provider-driven aggregation are later phases.
