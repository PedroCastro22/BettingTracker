# Development roadmap

## Status
- Phase 1A–1C: provider investigation, PitchAPI prototype and 23-fixture Opta validation complete.
- Phase 1D: AI development setup in progress; AGENTS.md and architecture documentation exist.
- Phase 2A is implemented on `feature/bt-19` for BT-19. The local Express backend and initial SQLite schema passed review and local database inspection.
- Phase 2B is implemented on the same branch for review. It adds the browser backup download and migration 002 for history integrity.

## Phase 2 — Database migration
Phase 2A provides a configurable database connection, versioned migrations and a database health endpoint. The schema stores fixtures, predictions, provider-stat revisions, corrections, official selections and evaluation inputs separately. Legacy tables can retain physical browser keys, raw payloads and team profiles, including unresolved records. The React app continues to use browser storage. [Database design](DATABASE.md)

Phase 2B downloads a versioned JSON backup of all physical BettingTracker `localStorage` entries for the current browser origin, including orphaned and legacy keys. The backup preserves exact raw strings. Migration 002 protects recorded supersession timestamps and referenced model versions. [Browser backup and migrations](DATABASE.md)

Phase 2C will validate and archive those backups, map identities, import idempotently, compare record counts and accuracy per collection, and provide rollback. It will preserve unknown historical timestamps and model versions as unknown. Acceptance requires preserving records, lines and historical accuracy, a duplicate-free repeat import, and passing tests and a production build. CI checks remain pending.

## Phase 3 — Synchronisation
Reuse validated PitchAPI adapter. La Liga first; support competition/season configuration. Manual refresh and startup refresh proposed. Reconcile by provider ID, update schedules/status, fetch missing completed statistics and recheck recent corrections. Preserve nulls, raw provider values and audit trail. Keep credentials server-side. Acceptance: repeated refresh is idempotent; incomplete data retries safely; no duplicate fixtures.

## Phase 4 — Prediction integration
Extract existing formulas into tested shared logic without changing outputs. Derive season and last-five inputs from eligible completed fixtures before kickoff; do not use future data. Store immutable prediction snapshots, model version and creation time. Separate legacy, prospective and retrospective records. Define explicit model mapping before enabling multiple algorithms. Acceptance: regression parity with existing formulas and cutoff tests.

## Phase 5 — Dashboard
Competition/season filters, chronological fixtures, expandable upcoming recommendations and completed recommended-versus-actual results, accuracy summary, refresh status and correction workflow. Preserve existing manual functionality where needed. Acceptance: usable browser flow and verified settlement display.

## Phase 6 — Minimum odds calculator
Selected matches, observed combined hit rate, fair odds under stated independence assumption, optional conservative confidence bound and manual offered odds. Clearly label uncertainty; no guarantee of profitability.

## Phase 7 — Historical backtesting
Use available seasons with strictly pre-kickoff inputs; label corrected historical data as retrospective. Separate from prospective accuracy. Do not claim historical profit without historical odds.

## Phase 8 — Optional hosting
Evaluate persistent storage, scheduled sync, backups, secrets and costs only after local workflow works. No paid service or deployment without approval.

## Cross-phase gates
Read AGENTS.md and ARCHITECTURE.md, scope changes to the current story, add tests, run the build, and document decisions and unresolved risks. Review before merge. Phase 2A documents the local schema and health contract. Application API and import contracts remain open.
