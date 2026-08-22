# KR40 Repository Instructions

Read `KR40_STUDY_PLAN.md` and `KR40_APP_CONTEXT.md` in full before changing learning behavior, scoring, planning, MCP semantics, or product scope. They are canonical.

## Non-negotiable architecture

- Firestore is persisted truth; durable evidence is truth and mastery is derived state.
- Never add APIs or MCP tools that directly set mastery, skill scores, or readiness.
- Keep `lexeme`, `chunk`, and `grammar` as first-class learning-item types. Chunks are not vocabulary notes.
- Keep receptive mastery, productive mastery, and automaticity separate.
- Preserve the Four Strands, including 40-minute targets and 10-minute minimums.
- Keep mission constants and deterministic scoring in framework-independent shared domain modules.
- The browser Firebase SDK and server-only Firebase Admin SDK must never share an import boundary.
- MCP tools are narrow domain operations. Every write requires an idempotency key, audit source, and timestamp; never accept arbitrary Firestore paths or a caller-supplied UID.
- Client code cannot write derived `itemProgress`, `state`, or `idempotency` documents.
- Service workers and platform caches must never cache `/mcp`, `/api`, secrets, or authenticated responses.
- Home is a mobile-first mission cockpit. Navigation stays: Home, Today, Learn, Speak, Progress, Conference.
- Optimize for useful Korean at IW-FCV, not generic language-app engagement.

## Before handing off changes

Run `npm run lint`, `npm run typecheck`, `npm test`, and `npm run build`. Inspect Firestore rules, environment exposure, the MCP auth boundary, and Home at phone and desktop widths.

<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
