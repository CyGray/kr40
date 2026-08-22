# KR40 Repository Instructions — v0.5

Read [`KR40_STUDY_PLAN.md`](./KR40_STUDY_PLAN.md) and [`KR40_APP_CONTEXT.md`](./KR40_APP_CONTEXT.md) in full before changing learning behavior, scoring, planning, MCP semantics, or product scope. They are canonical. `README.md` documents current setup and implementation status; do not duplicate canonical curriculum text here.

## Non-negotiable architecture

- Firestore is persisted truth. Durable evidence and sessions are auditable truth; mastery, item progress, skill records, plans, and readiness are deterministic derived state.
- Never add APIs or MCP tools that directly set mastery, skill scores, readiness, or arbitrary derived state.
- Keep `lexeme`, `chunk`, and `grammar` first-class. Keep receptive mastery, productive mastery, and automaticity separate.
- Preserve Four Strands: 40-minute targets and 10-minute minimums for input, study, output, and fluency.
- Keep mission constants/scoring/planning framework-independent in shared domain modules.
- Browser Firebase SDK and server-only Firebase Admin SDK must never share an import boundary.
- Every write requires idempotency, source, timestamp, and session audit when relevant. Never accept caller-supplied UID, arbitrary Firestore path, or secrets.
- Client code cannot write evidence, sessions, derived `itemProgress`, `state`, `dailyLogs`, or `idempotency` documents directly; use verified server routes/MCP transactions.
- Service worker and platform caches must never cache `/mcp`, `/api`, secrets, or authenticated responses. API responses stay `no-store`.
- Home is mobile-first mission cockpit. Navigation stays Home, Today, Learn, Speak, Progress, Conference.
- Optimize for useful Korean at IW-FCV, not generic language-app engagement.

## v0.5 implementation surface

Six authenticated PWA flow groups exist: bootstrap; workspace/snapshot; session/evidence/review writes; conversation assessment/boss battle; conference context; export. MCP exposes 14 narrow tools. Google Firebase Auth supplies browser ID tokens; server verifies tokens and derives UID. Firebase Admin uses service-account env values, ADC, or managed Google credentials. See `README.md` for setup, emulator commands, env names, and cache rules.

## Safety and scope

Preserve user changes in dirty worktrees. Do not edit credentials, `.env.local`, or generated build output. Avoid unrelated refactors. Never commit service-account JSON/private keys or bearer tokens. Do not add social feeds, public leaderboards, economies, generic course CMS, or unrestricted CRUD without explicit scope.

## Before handoff

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`; report exact blockers. For Firestore integration, use Node 22.13+ and Java 21+. Inspect Firestore rules, env exposure, MCP auth, service-worker cache exclusions, and Home at phone/desktop widths.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
