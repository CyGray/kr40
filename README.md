# KR40

KR40 is Kyle's personal Korean-learning PWA for the 40-day mission ending at IW-FCV 2026. It measures observable practice, derives mastery and readiness deterministically, and keeps one next action pointed at useful professor, research, and conference conversation.

Canonical product sources:

- [`KR40_STUDY_PLAN.md`](./KR40_STUDY_PLAN.md)
- [`KR40_APP_CONTEXT.md`](./KR40_APP_CONTEXT.md)

## Architecture

```text
Next.js PWA ─┐
             ├─ shared TypeScript domain logic ─ Firestore
MCP /mcp ────┘                              ▲
                                              └─ Firebase Admin (server only)
```

- Next.js App Router, React, strict TypeScript, and Tailwind CSS
- Firebase browser SDK isolated from lazy, server-only Firebase Admin initialization
- Evidence-first Firestore model under `users/{uid}`
- Derived item progress and compact `state/summary` read model
- Streamable-HTTP MCP endpoint with narrow tools and idempotent writes
- Conservative service worker: offline shell/static assets only; never `/mcp` or `/api`

Evidence is durable truth. `itemProgress`, skill scores, and IW-FCV readiness are derived state. No UI or MCP operation may set those scores directly.

## Local setup

Requirements: Node.js 22.13+ and npm. The pinned version is in `.nvmrc`.

```powershell
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`.

The v0.1 Home screen intentionally renders a real zero-evidence baseline without Firebase credentials. Firebase-backed reads and MCP calls need the server configuration below.

## Environment variables

Browser-safe Firebase configuration:

```text
NEXT_PUBLIC_FIREBASE_API_KEY
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN
NEXT_PUBLIC_FIREBASE_PROJECT_ID
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID
NEXT_PUBLIC_FIREBASE_APP_ID
NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID (optional)
```

Server-only configuration:

```text
FIREBASE_PROJECT_ID
FIREBASE_CLIENT_EMAIL
FIREBASE_PRIVATE_KEY
KR40_USER_UID
KR40_MCP_BEARER_TOKEN
```

`FIREBASE_PRIVATE_KEY` may contain escaped `\n` characters. Never prefix Admin credentials or the MCP token with `NEXT_PUBLIC_`. On Google-managed infrastructure, Application Default Credentials can replace the client-email/private-key pair.

## Firebase setup

1. Create a Firebase project and web app.
2. Enable Firebase Authentication for the provider intended for v0.2 sign-in.
3. Create Cloud Firestore and choose its permanent region deliberately.
4. Put web-app values and Admin service-account values in `.env.local` and Vercel environment settings.
5. Set `KR40_USER_UID` to Kyle's Firebase Auth UID.
6. Deploy the checked-in policy and indexes:

```powershell
firebase deploy --only firestore:rules,firestore:indexes
```

The Firestore emulator requires Java 21+ with current Firebase CLI releases.

Client writes to derived `itemProgress`, `state`, and `idempotency` documents are denied. MCP writes use Admin SDK transactions and server-resolved user scope.

## MCP

Endpoint: `POST https://<deployment>/mcp`

Transport: MCP streamable HTTP. Supply:

```text
Authorization: Bearer <KR40_MCP_BEARER_TOKEN>
```

Initial tools:

- `get_learning_snapshot`
- `get_today_plan`
- `record_learning_session`
- `record_evidence`

Both write tools require `idempotencyKey`. MCP inputs cannot choose a UID, Firestore path, mastery value, skill score, or readiness score. Bearer auth is the v0.1 personal-build boundary; it can be replaced with OAuth without changing tool semantics.

`record_learning_session` also requires a session `type`, one Four-Strands `strand`, and duration; conversation metrics are optional. `record_evidence` accepts observable event types and derives the matching result label, item mastery, stage, and review schedule server-side.

## Commands

```text
npm run dev        Start development server
npm run lint       Run ESLint
npm run typecheck  Run strict TypeScript checks
npm test           Run deterministic domain tests
npm run test:firebase  Run repository integration tests inside Firestore emulator
npm run build      Create production build
npm start          Serve production build
```

Run the Firebase integration check with Java 21+:

```powershell
firebase emulators:exec --only firestore "npm run test:firebase"
```

## Current status

v0.1 foundation includes the mobile Home cockpit, six-screen navigation shell, installable PWA scaffolding, shared mission/mastery/readiness/review logic, Firebase adapters, Firestore rules/indexes, and four-tool MCP surface. Authentication UI, Firestore-backed dashboard hydration, daily activity controls, review queues, adaptive planning, and full scenarios belong to v0.2+.
