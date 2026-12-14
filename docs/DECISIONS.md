# Technical decisions

## Agreed constraints
- Preserve existing prediction formulas and historical recommendations; changes require explicit approval.
- PitchAPI is primary fixture/statistics provider for the prototype; Opta is the manual verification reference for shots and shots on target.
- La Liga first, with expansion to other competitions later.
- Keep API credentials out of frontend, commits and logs; no paid services without approval.
- Distinguish prospective, retrospective and legacy predictions; prevent look-ahead bias.
- Preserve raw provider statistics separately from manual corrections.
- BT-19 (feature/bt-19) covers database migration and preparatory documentation.

## Proposed design (confirm during Phase 2)
- Retain React/TypeScript/Vite; introduce a local Node.js backend and SQLite rather than rewrite in Python. Framework and schema not yet approved.
- Separate competition, season, team, fixture, provider statistics, prediction, evaluation/correction and import/sync records. Use stable provider identifiers scoped to provider; do not equate legacy row IDs with fixture IDs.
- Export all physical localStorage keys before migration, including legacy keys and profiles. Preserve exact backup; do not invent timestamps or silently resolve ambiguous mappings. Verify original collection counts and accuracy, retain rollback.
- Compute averages from eligible raw match statistics rather than mutating shared imported profiles. Preserve legacy profiles as historical inputs.
- Refresh on demand and optionally at startup; hosting deferred. Poll schedule and missing/recent completed statistics rather than rely on an unavailable change cursor.
- Flag settlements susceptible to a one-count discrepancy for manual Opta review. This is a screening heuristic, not a guarantee. Optional Football-Data comparison must respect download restrictions.
- Keep xG for existing goal-model inputs, but exact xG agreement is not a settlement-validation requirement.
- Use feature branches, independent review, regression tests and CI. No automatic deployment.

## Open questions
Schema, migration UI/API, backup location, exact model mapping, correction/evaluation history, sync frequency, provider terms for intended usage, and handling of provisional kickoff times. Do not treat proposals as implemented functionality.
