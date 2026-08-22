# Changelog

KR40 follows Semantic Versioning while it remains pre-1.0. Canonical learning behavior stays defined by `KR40_STUDY_PLAN.md` and `KR40_APP_CONTEXT.md`.

## [0.5.0] - 2026-08-23

### Major features

- Closed the evidence loop from sessions and observations through deterministic projections to Home, Today, Progress, and MCP snapshots.
- Added Google authentication, idempotent learner bootstrap, a 40-day curriculum, language-item inventory, review queue, adaptive daily planning, scenarios, assessments, boss battles, conference reference, and JSON export.
- Completed all six primary screens with a responsive evidence-led interface for mobile, tablet, and desktop.
- Expanded the authenticated MCP surface to 14 narrow learning-domain tools backed by the same Firestore state as the PWA.

### Security and reliability

- Bound browser and MCP writes to server-owned learner identity; denied direct browser writes to durable and derived collections.
- Added payload-bound idempotency, resumable multi-record operations, deterministic summary rebuilds, and safe retry-conflict handling.
- Restricted offline caching to the public shell and static conference reference; private API and MCP responses remain `no-store`.

### Validation

- 64 unit/domain/server tests pass.
- 14 Firestore emulator and rules integration tests pass, including the full golden path and rebuildability.
- Lint, strict typecheck, production build, and responsive Edge/CDP review pass.
