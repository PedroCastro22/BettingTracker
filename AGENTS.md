# BettingTracker — Development Instructions

## Project
Football statistics prediction and accuracy tracking
application.

## Technology stack
- React
- TypeScript
- Vite
- Node.js backend (planned)
- SQLite (planned)
- PitchAPI

## Mandatory rules
- Never modify prediction formulas without approval.
- Preserve existing historical predictions.
- Never expose API credentials to the frontend.
- Prevent look-ahead bias in historical predictions.
- Separate prospective and retrospective accuracy.
- Preserve original API statistics when applying
  manual corrections.
- Never substitute missing statistics with zero.
- Ensure data synchronisation is idempotent.

## Development workflow
- Read docs/ARCHITECTURE.md.
- Read docs/ROADMAP.md.
- Read docs/DECISIONS.md.
- Identify the current development phase.
- Implement only the requested scope.
- Add regression tests.
- Run tests and production build.
- Update relevant documentation.
- Report unresolved issues.

## Restrictions
- No paid services without approval.
- No destructive database operations without approval.
- No unrelated refactoring.
- No automatic deployment.