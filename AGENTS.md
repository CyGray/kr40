# KR40 Repository Instructions — v1 working tree

Read [`KR40_STUDY_PLAN.md`](./KR40_STUDY_PLAN.md) and [`KR40_APP_CONTEXT.md`](./KR40_APP_CONTEXT.md) in full before changing learning behavior, scoring, planning, MCP semantics, or product scope. They are canonical. `README.md` documents current setup and implementation status; do not duplicate canonical curriculum text here.

<!-- CODEGRAPH_START -->
## CodeGraph

Use the configured CodeGraph MCP server for structural questions: symbol definitions, callers/callees, impact, signatures, focused context, and file lists. Use `rg`/file reads for literal text. Do not repeat CodeGraph exploration with grep when the graph already answers the structural question. If `.codegraph/` is absent, ask before initializing it.

<!-- CODEGRAPH_END -->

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
- Remote MCP OAuth uses authorization-code + S256 PKCE, exact redirect/resource matching, ChatGPT public CIMD allow-listing, Google Gemini public Dynamic Client Registration with Google-owned redirect restrictions, and legacy user-defined confidential clients authenticated with `client_secret_basic`. Public CIMD uses ChatGPT-provided client metadata; user-defined mode uses the server-only `KR40_OAUTH_CLIENT_ID`/`KR40_OAUTH_CLIENT_SECRET` pair. Codes are opaque, short-lived, single-use, and bound to client/redirect/resource/verifier; access tokens stay opaque/server-managed; refresh tokens rotate atomically and reuse is rejected. OAuth metadata and token responses are `no-store`; never log or export OAuth secrets/tokens.
- Home is mobile-first mission cockpit. Navigation stays Home, Today, Learn, Speak, Progress, Conference.
- Optimize for useful Korean at IW-FCV, not generic language-app engagement.

## v1 working-tree invariants

- History is a derived read model. Durable evidence and sessions remain canonical and append-first.
- `users/{uid}/checkpoints/{YYYY-MM-DD}` stores one daily checkpoint with readiness, seven skill records, productive counts, due IDs, momentum, Four-Strands minutes, metrics, diagnostics, revision, finalization, and a semantic fingerprint.
- Rebuilding summary/progress/daily logs/current plan is deterministic and safe to replay. Unchanged input does not increment counters or checkpoint revision.
- Current-day checkpoints may revise on semantic change; past or finalized checkpoints are immutable. Rebuild must not silently rewrite historical checkpoints.
- Export stays allow-listed (`kr40.learner-data`, version 1), strips credentials and retry/idempotency metadata, and never accepts caller-selected UID/path.
- MCP exposes narrow domain tools only. Reads are derived; writes carry server-owned source/timestamp, bounded idempotency, verified server UID, and evidence-first semantics. No direct mastery/readiness/skill-score setter. ChatGPT user-defined OAuth uses auth URL `/oauth/authorize`, token URL `/oauth/token`, no registration URL, auth-server origin/resource configured for the deployment, scopes `kr40:read kr40:write`, and exact ChatGPT callback reuse during code exchange.
- Release metadata is recorded locally. Git tag, push, publish, or deployment remain separate actions and require explicit owner approval.

## v1 implementation surface

Six authenticated PWA flow groups exist: bootstrap; workspace/snapshot; session/evidence/review writes; conversation assessment/boss battle; conference context; export. MCP exposes 18 narrow tools, including bounded language-item upserts, explicit daily-activity completion, checkpoint notes, and atomic evidence batching. Remote MCP uses standards-based OAuth 2.1 authorization code + PKCE with public CIMD and user-defined confidential-client modes (static bearer compatibility remains only for non-OAuth clients); Google Firebase Auth supplies browser ID tokens; server verifies tokens and derives UID. Firebase Admin uses service-account env values, ADC, or managed Google credentials. See `README.md` for setup, emulator commands, env names, history/export schema, OAuth connector steps, and cache rules.

## Safety and scope

Preserve user changes in dirty worktrees. Do not edit credentials, `.env.local`, or generated build output. Avoid unrelated refactors. Never commit service-account JSON/private keys or bearer tokens. Do not add social feeds, public leaderboards, economies, generic course CMS, or unrestricted CRUD without explicit scope.

## Interface design contract

- A framed card must earn its boundary through independent interaction, state, elevation, or portability. Do not box content merely to create hierarchy.
- Prefer typography, whitespace, alignment, dividers, rails, bands, lists, tables, and continuous canvases before adding a rounded container.
- Never nest decorative cards. If three or more sibling cards appear in one viewport, justify why each needs an independent boundary or flatten them.
- Use the project font variables and preserve Korean glyph coverage. System fonts are fallbacks, not the visual identity.
- Product assets must come from Korean learning, conversation, research, or conference context. Avoid generic icon tiles and decorative dashboard filler.
- Keep one clear focal point per view. Color communicates identity, action, or state; it is not filler.
- New interface work must follow [`.interface-design/system.md`](./.interface-design/system.md) and be checked at phone and desktop widths.

## Before handoff

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`; report exact blockers. For Firestore integration, use Node 22.13+ and Java 21+. Inspect Firestore rules, env exposure, MCP auth, service-worker cache exclusions, and Home at phone/desktop widths.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
