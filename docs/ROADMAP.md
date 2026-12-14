# Development roadmap

## Status
- Phase 1A–1C: provider investigation, PitchAPI prototype and 23-fixture Opta validation complete.
- Phase 1D: AI development setup in progress; AGENTS.md and architecture documentation exist.
- Phase 2: database migration, story BT-19, branch feature/bt-19. Keep documentation and migration on this branch.

## Phase 2 — Database migration
Design and approve schema before implementation. Proposed Node.js API and SQLite, retaining React/TypeScript. Export all browser storage keys before migration; preserve raw backup, original IDs, labels, predictions, actuals and profile data. Import idempotently, retain unresolved mappings, verify counts and accuracy per collection, and retain rollback/localStorage. Separate fixtures, predictions, provider statistics and corrections. Unknown historical prediction timestamps remain unknown. Add regression tests and CI checks. Acceptance: no lost records, no changed historical lines or accuracy, repeat import creates no duplicates, build and tests pass.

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
Read AGENTS.md and ARCHITECTURE.md; scope changes to current story; add tests, run build, document decisions and unresolved risks. Review before merge. Detailed schema and API contracts remain to be approved.
