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

## Implemented in Phase 2C

- Archive the version 1 export’s exact physical keys and raw values under the browser origin and file hash. Use an escaped text representation for browser strings containing NUL or isolated UTF-16 surrogates. Preserve inactive copies and unresolved rows with their original positions. [Migrations](DATABASE.md#migrations) · [Validation and duplicate handling](DATABASE.md#validation-and-duplicate-handling)
- Use one baseline snapshot per database. An identical set of key/value strings is a retry. Changed content or another origin requires a separate target database until there is a reviewed merge policy. [Historical import](DATABASE.md#historical-import)
- Identify a local fixture by competition, saved season label, date and ordered teams. Retain distinct predictions per logical collection, link profiles by competition-scoped names, and leave unavailable provider IDs, timestamps and model versions unknown. Reconcile with the browser evaluator inside the same transaction as the import. [Mapping and reconciliation](DATABASE.md#mapping-legacy-storage)

## Implemented in Phase 2D

- Store logical tracker collection identity separately from model version identity. Register archived legacy labels and empty pairs with the original browser selection rules. Manual entry records server time and provenance while leaving generation time and input cutoff unknown. [Collection identity and accuracy](API.md#collection-and-fixture-identity)
- Revise predictions by appending a linked successor. Use supersession to hide removed predictions while retaining their snapshots. Manual actuals remain scoped to a prediction and corrections append result snapshots. Historical import reconciliation continues to use original actuals. [Revision and correction semantics](API.md#predictions-and-results)
- Version competition-scoped profile replacements. Saving, revising or removing a prediction leaves profiles untouched because the imported averages do not establish the coverage needed to apply or reverse individual contributions. [Profile behaviour and pending decisions](API.md#deferred-decisions)

## Proposed for later phases

- Compute averages from eligible raw match statistics rather than mutating shared imported profiles. Preserve legacy profiles as historical inputs.
- Refresh on demand and optionally at startup; hosting deferred. Poll schedule and missing/recent completed statistics rather than rely on an unavailable change cursor.
- Flag settlements susceptible to a one-count discrepancy for manual Opta review. This is a screening heuristic, not a guarantee. Optional Football-Data comparison must respect download restrictions.
- Keep xG for existing goal-model inputs, but exact xG agreement is not a settlement-validation requirement.
- Use feature branches, independent review, regression tests and CI. No automatic deployment.

## Open questions
Browser API integration, bulk JSON diff and conflict handling, season-profile baseline coverage and fixture contribution records, routine backup location, merging changed exports, provider identity links, versioned model mapping, canonical corrections and carry-forward, official-selection rules, sync frequency, provider terms for intended usage, and handling of provisional kickoff times.
