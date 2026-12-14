# Technical decisions

## Agreed constraints
- Preserve existing prediction formulas and historical recommendations; changes require explicit approval.
- PitchAPI is primary fixture/statistics provider for the prototype; Opta is the manual verification reference for shots and shots on target.
- La Liga first, with expansion to other competitions later.
- Keep API credentials out of frontend, commits and logs; no paid services without approval.
- Distinguish prospective, retrospective and legacy predictions; prevent look-ahead bias.
- Preserve raw provider statistics separately from manual corrections.
- BT-19 (feature/bt-19) covers database migration and preparatory documentation.

## Implemented in Phase 2A

- Retain React/TypeScript/Vite and browser storage. Add a separate local TypeScript/Express backend using better-sqlite3, parameterised SQL and versioned migrations.
- Scope provider IDs to their provider and link legacy predictions to physical collection records. Store provider observations and evaluations as revisions. Record official selections per fixture, model version and prediction type. [Database schema and rationale](DATABASE.md)

## Implemented in Phase 2B

- Export the physical keys in the BettingTracker `localStorage` namespace as a versioned browser download. Preserve raw strings, including orphaned and unparseable payloads. Provide a backup-only URL that bypasses tracker startup writes. [Browser backup](DATABASE.md#browser-backup)
- Preserve recorded supersession times and lock referenced model identity and configuration through a new migration. [Migrations](DATABASE.md#migrations)

## Proposed for later phases

- Archive the exact downloaded backup during import. Preserve unknown timestamps and unresolved mappings. Verify original collection counts and accuracy, and retain rollback.
- Compute averages from eligible raw match statistics rather than mutating shared imported profiles. Preserve legacy profiles as historical inputs.
- Refresh on demand and optionally at startup; hosting deferred. Poll schedule and missing/recent completed statistics rather than rely on an unavailable change cursor.
- Flag settlements susceptible to a one-count discrepancy for manual Opta review. This is a screening heuristic, not a guarantee. Optional Football-Data comparison must respect download restrictions.
- Keep xG for existing goal-model inputs, but exact xG agreement is not a settlement-validation requirement.
- Use feature branches, independent review, regression tests and CI. No automatic deployment.

## Open questions
Import UI/API, backup location, changed-export reconciliation, exact model mapping, correction carry-forward, evaluation provenance policies, official-selection rules, sync frequency, provider terms for intended usage, and handling of provisional kickoff times.
