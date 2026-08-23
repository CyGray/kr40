# Changelog

KR40 follows Semantic Versioning. Canonical learning behavior stays defined by `KR40_STUDY_PLAN.md` and `KR40_APP_CONTEXT.md`.

## [1.0.0] - 2026-08-23

### Content and documentation

- Audited Day 1 Korean content for natural spacing, polite professor-facing register, repair phrasing, and translation accuracy while preserving existing IDs and 40-day phase contracts.
- Added canonical academic terms and fact-safe conference prompts without adding unverified LS-Face results, datasets, accuracy, or learner-contribution claims.
- Rebuilt the offline conference reference and production runbook with Firebase/Vercel setup, UID and secret handling, emulator commands, cache rules, checkpoint/history/export schemas, and all current MCP tool descriptions.

### Release status

- v1.0.0 metadata is recorded here. Git tag, push, and production deployment remain separate owner-controlled actions.

### Validation

- 97 unit/domain/server tests and 22 Firestore emulator/rules integration tests pass.
- Lint, strict typecheck, and production build pass.
- Browser runtime is unavailable in this environment; visual browser QA is not claimed.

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
