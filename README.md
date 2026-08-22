# KR40 v0.5

KR40 is Kyle's mobile-first Korean-learning PWA for the 40-day mission ending at IW-FCV 2026. It optimizes for useful conversations with Korean professors and researchers: self-introduction, university and research talk, repair language, networking, and LS-Face explanation.

Mission and product decisions live in canonical sources; this file covers implementation and operation:

- [`KR40_STUDY_PLAN.md`](./KR40_STUDY_PLAN.md) — curriculum, Four Strands, milestones, success definition
- [`KR40_APP_CONTEXT.md`](./KR40_APP_CONTEXT.md) — product model, data shape, MCP semantics, security boundaries

## Architecture

```text
Firebase Google Auth ── browser SDK ──┐
                                     v
PWA UI ── verified /api routes ── Firestore ── Firebase Admin/ADC
                                     ^
ChatGPT ── authenticated /mcp ───────┘
```

Firestore is persisted truth. Durable evidence and auditable sessions are appended through server-owned transactions; receptive mastery, productive mastery, automaticity, item progress, skill records, and IW-FCV readiness are deterministic derived state. No browser, PWA API, or MCP tool directly sets mastery/readiness/skill scores or accepts arbitrary UIDs and paths.

Learning items stay first-class: `lexeme`, `chunk`, and `grammar`. Four Strands stay balanced at 40 minutes each, with a 10-minute minimum per strand. Navigation stays Home, Today, Learn, Speak, Progress, Conference.

## Six operating flows

1. **Sign in/bootstrap** — Google Firebase Auth issues an ID token; server verifies it, derives UID, and seeds Day 1 data through `POST /api/bootstrap`.
2. **Workspace** — authenticated PWA reads `/api/learning/workspace` (plus `/snapshot`) for summary, plan, items, scenarios, sessions, assessments, and conference context.
3. **Practice evidence** — PWA records sessions, evidence, and review batches through `/api/learning/session`, `/evidence`, and `/reviews`; server owns source, projections, timestamps, and idempotency.
4. **Assessments** — conversation assessments and boss battles flow through `/api/learning/conversation-assessment` and `/boss-battle`; rubric observations emit evidence, never direct derived scores.
5. **Conference pack** — learner edits bounded context through `/api/learning/conference-context`; scenarios and repair phrases remain server-scoped reference data.
6. **ChatGPT/backup** — ChatGPT uses authenticated `/mcp`; learner backup uses authenticated `GET /api/export` (learner data only; never credentials or server secrets).

All API responses use `Cache-Control: no-store`, require Firebase Bearer auth, reject malformed/unknown fields with strict Zod schemas, and return sanitized errors.

## Local setup

Requirements: Node.js 22.13+ (or Node 24+), npm, and Java 21+ for Firebase emulators. `.nvmrc` pins Node 22.13.0.

```powershell
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. Without Firebase credentials, UI still renders an evidence-free baseline. Google sign-in, Firestore-backed workspace data, API writes, and MCP require configuration below.

## Environment

Public browser config (safe to expose):

```text
NEXT_PUBLIC_FIREBASE_API_KEY=
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=
NEXT_PUBLIC_FIREBASE_PROJECT_ID=
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
NEXT_PUBLIC_FIREBASE_APP_ID=
NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID=          # optional
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL=      # optional, e.g. http://127.0.0.1:9099
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=     # optional alternative, e.g. 127.0.0.1:9099
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_URL= # optional, e.g. http://127.0.0.1:8080
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST= # optional alternative, e.g. 127.0.0.1:8080
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT= # optional alternative port, default 8080
```

Server-only config (never use `NEXT_PUBLIC_`):

```text
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
# Supported aliases:
FIREBASE_ADMIN_PROJECT_ID=
FIREBASE_ADMIN_CLIENT_EMAIL=
FIREBASE_ADMIN_PRIVATE_KEY=
KR40_USER_UID=                  # required in deployed production; omit local/emulator only
KR40_MCP_BEARER_TOKEN=          # long secret for /mcp
FIREBASE_AUTH_EMULATOR_HOST=    # local/test only, e.g. 127.0.0.1:9099
FIRESTORE_EMULATOR_HOST=        # test-only; set only for intentional emulator use
```

Admin SDK can use the service-account triplet above, Google Application Default Credentials (`GOOGLE_APPLICATION_CREDENTIALS` locally), or managed Google credentials. Prefer env values or ADC; keep any referenced service-account JSON outside this repository. Do not commit service-account JSON, private keys, or bearer tokens. `FIREBASE_PRIVATE_KEY` accepts escaped `\n` characters.

Keep `FIRESTORE_EMULATOR_HOST` blank in normal `.env.local`. Set it only when intentionally pointing server-side Admin SDK code at a running Firestore emulator; `npm run test:firebase` supplies emulator context for its integration-test process.

Production personal auth fails closed without `KR40_USER_UID` and rejects non-Google providers when Firebase exposes a sign-in provider claim. Local development and Firebase emulators may omit the UID; set `FIREBASE_AUTH_EMULATOR_HOST` for server-side Auth emulator routing.

Firebase credential actions:

1. Create Firebase project + Web app; copy Web config into `NEXT_PUBLIC_*` values.
2. Enable **Authentication → Google** and add local/deployed domains.
3. Create Firestore in its permanent region; set Admin service-account values or ADC.
4. Set `KR40_USER_UID` after first Google sign-in when using personal-build allow-list.
5. Set long random `KR40_MCP_BEARER_TOKEN` before exposing `/mcp`.
6. Deploy rules/indexes:

```powershell
firebase deploy --only firestore:rules,firestore:indexes
```

## Firebase emulators

`firebase.json` reserves Auth `9099` and Firestore `8080`:

```powershell
firebase emulators:start --only auth,firestore --project demo-kr40
```

Point browser clients at emulator with `NEXT_PUBLIC_*_EMULATOR_*` variables. Run integration tests in a separate process (Java 21+ required):

```powershell
npm run test:firebase
# or, with emulators already running:
npm run test:firebase:runner
```

## MCP

Endpoint: `POST /mcp` (or `https://<deployment>/mcp`). Send:

```text
Authorization: Bearer <KR40_MCP_BEARER_TOKEN>
```

Fourteen narrow tools are registered:

```text
get_learning_snapshot       get_today_plan
record_learning_session    record_evidence
get_due_items              get_item_progress
search_language_items      get_recent_sessions
get_skill_breakdown        get_milestone_progress
get_conference_context     record_review_results
record_conversation_assessment
record_boss_battle
```

Every write requires or derives `idempotencyKey`, `source`, timestamp, and session context when relevant. MCP resolves user server-side; it cannot select UID/path or mutate mastery/readiness/skill scores. Bearer auth suits this personal build; durable remote deployment should replace it with standards-based OAuth without changing tool semantics.

## PWA and cache safety

Service worker caches only static app shell and conference reference. It never caches `/api`, `/mcp`, authenticated requests, secrets, or responses carrying `private`/`no-store`. API routes and Next headers also force no-store. Firestore browser rules allow scoped reads only; browser writes to evidence, sessions, daily logs, item progress, state, and idempotency are denied.

Offline behavior is intentionally narrow: shell/reference screens remain available; authenticated workspace mutations require connectivity. Do not add API/MCP caching to service worker.

## Commands

```text
npm run dev             Start development server
npm run lint            Run ESLint
npm run typecheck       Run strict TypeScript checks
npm test                Run deterministic unit/domain/server tests
npm run test:firebase   Start Firestore emulator and run integration tests
npm run build           Create production build
npm start               Serve production build
```

## v0.5 status

Implemented: six-screen mobile PWA shell, Google sign-in UI, Firebase bootstrap, Firestore rules/indexes, evidence-first deterministic projection, review scheduling, adaptive daily planning, coach workspace, conference pack, PWA APIs, export, installable/offline shell, and 14-tool authenticated MCP surface. Durable writes are idempotent and server-audited.

Before first real session: configure Firebase Web credentials, enable Google Auth, configure Admin credentials or ADC, set `KR40_USER_UID` and MCP bearer secret, deploy rules/indexes, then run bootstrap. Emulator integration needs Java 21+. Keep credentials out of Git and verify API/MCP responses remain uncached.
