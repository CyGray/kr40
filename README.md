# KR40 v1.0.7 production runbook

KR40 is Kyle's mobile-first Korean-learning PWA for the 40-day mission ending at IW-FCV 2026. It is tuned for useful conversations with Korean professors and researchers: introductions, university and research talk, repair language, networking, and a fact-safe LS-Face explanation.

This document covers setup, operation, data contracts, and v1.0.7 status. Learning behavior remains canonical in:

- [`KR40_STUDY_PLAN.md`](./KR40_STUDY_PLAN.md) — mission, Four Strands, phases, scenarios, and milestones
- [`KR40_APP_CONTEXT.md`](./KR40_APP_CONTEXT.md) — product model, evidence rules, security boundaries, and MCP intent
- [`docs/KR40_COACHING_PROTOCOL.md`](./docs/KR40_COACHING_PROTOCOL.md) — Day 0/actual-study-day semantics, resumable coaching, micro-bursts, and the MCP workflow

## Current status

The working tree contains the v1.0.7 implementation: adaptive planning, calibrated proficiency/readiness, deterministic history/checkpoints, rebuildable read models, retry-integrity checks, learner export, the authenticated PWA flow, offline conference reference, and the narrow MCP surface.

Version metadata is set to **v1.0.7** (2026-08-24). Automated validation passes: 147 unit/domain/server tests, lint, strict typecheck, and production build. The historical Firebase/rules integration suite is unchanged; rerun it under Node 22.13+ and Java 21+ for deployment validation. The in-app Browser runtime was unavailable, so production Playwright fallback verified Home at 1440×1000 and 390×844 with no console/page errors, failed responses, framework overlays, or horizontal overflow. Production Firebase/Vercel smoke checks remain deployment checks; a Git release does not deploy production.

Known limits are listed at the end of this file.

## Architecture and invariants

```text
Google Auth ── browser Firebase SDK ──┐
                                      v
PWA ── verified /api routes ── Firestore ── Firebase Admin SDK/ADC
                                      ^
ChatGPT ── OAuth 2.1 + PKCE /mcp ────┘
```

- Firestore is persisted truth. Durable evidence and learning sessions are the audit record.
- `itemProgress`, daily logs, plans, `state/summary`, skill records, readiness, and checkpoints are derived/read-model state.
- ChatGPT and the browser record observable evidence; neither may set mastery, readiness, skill scores, due dates, arbitrary UIDs, or arbitrary Firestore paths.
- `lexeme`, `chunk`, and `grammar` remain separate first-class learning-item types.
- Receptive mastery, productive mastery, and automaticity remain separate dimensions.
- Four Strands remain `input`, `study`, `output`, and `fluency`: 40-minute targets, 10-minute minimum per strand, 160 minutes for a full day, 40 minutes for a minimum day.
- All accepted writes carry server-owned source/timestamp and an idempotency key. Retry payloads must match the original request.
- Production browser and MCP identity comes from verified auth plus server-owned `KR40_USER_UID`; callers never select a UID.
- Remote MCP advertises OAuth 2.1 authorization-code flow with S256 PKCE. Public CIMD clients are restricted to the supported client-metadata origins; user-defined confidential clients use `client_secret_basic`; authorization codes are opaque, short-lived, single-use, and bound to client, exact redirect URI, resource, and PKCE verifier.
- Access tokens are opaque and server-managed. Refresh tokens rotate atomically, and reuse of a rotated token is rejected. OAuth metadata, authorization, and token responses never cache or log credentials.
- Browser writes go through verified server routes. Firestore rules deny direct writes to evidence, sessions, derived state, idempotency, and reference data.
- API and MCP responses are `no-store`. The service worker caches only public static shell/reference assets, never authenticated requests, secrets, `/api`, or `/mcp` responses.

## Requirements and local setup

Use Node.js 22.13+ (or Node 24+), npm, Firebase CLI, and Java 21+ for Firebase emulators. `.nvmrc` pins Node 22.13.0.

```powershell
Copy-Item .env.example .env.local
npm install
npm run dev
```

Open `http://localhost:3000`. With no Firebase web configuration, the shell can still render an evidence-free baseline. Google sign-in, Firestore-backed data, API writes, export, and MCP require the configuration below.

Never edit or commit `.env.local`, service-account JSON, private keys, bearer tokens, `.next`, or generated build output.

## Environment variables

Copy `.env.example` to `.env.local`. Values prefixed `NEXT_PUBLIC_` are browser-visible and must contain only Firebase Web SDK configuration or local emulator endpoints. Do not put Admin credentials, `KR40_USER_UID`, or the MCP bearer in a `NEXT_PUBLIC_` variable.

### Browser-visible Firebase configuration

```text
NEXT_PUBLIC_FIREBASE_API_KEY=
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=
NEXT_PUBLIC_FIREBASE_PROJECT_ID=
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=
NEXT_PUBLIC_FIREBASE_APP_ID=
NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID=          # optional
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL=      # optional; URL or host form
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=     # optional; e.g. 127.0.0.1:9099
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_URL= # optional; URL or host form
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST= # optional; e.g. 127.0.0.1:8080
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT= # optional; default 8080
```

Copy the six required Web SDK values from Firebase Project settings → Your apps → Web app. The API key is not an Admin secret, but Firebase Auth and Firestore rules still provide the security boundary.

### Server-only Firebase/Admin/MCP configuration

```text
FIREBASE_PROJECT_ID=
FIREBASE_CLIENT_EMAIL=
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\nREPLACE_WITH_KEY\n-----END PRIVATE KEY-----\n"

# Supported aliases; FIREBASE_ADMIN_* takes precedence when present.
FIREBASE_ADMIN_PROJECT_ID=
FIREBASE_ADMIN_CLIENT_EMAIL=
FIREBASE_ADMIN_PRIVATE_KEY=

# Optional local ADC path. Keep referenced JSON outside this repository.
GOOGLE_APPLICATION_CREDENTIALS=

# Personal-build allow-list and public OAuth origin.
KR40_USER_UID=
# Exact external origin serving this deployment, e.g. https://kr.kyleuy.com.
# Required for remote OAuth metadata/redirect validation; omit for local-only work.
KR40_PUBLIC_ORIGIN=

# Optional user-defined OAuth confidential client for non-CIMD clients such as
# the Gemini web app (set both together). The token endpoint accepts
# client_secret_basic/client_secret_post; keep the secret server-only.
KR40_OAUTH_CLIENT_ID=
KR40_OAUTH_CLIENT_SECRET=
# Exact HTTPS redirect URIs registered for that client (space or comma
# separated); required whenever the client id/secret pair is set.
KR40_OAUTH_REDIRECT_URIS=

# Optional compatibility bearer for non-OAuth MCP clients. Never use this for
# ChatGPT OAuth, and never put it in a URL or tool argument.
KR40_MCP_BEARER_TOKEN=

# Local/test-only server emulator routing.
FIREBASE_AUTH_EMULATOR_HOST=
FIRESTORE_EMULATOR_HOST=
```

`FIREBASE_PRIVATE_KEY` may be one environment value containing escaped `\n` sequences. The Admin adapter converts those sequences to real newlines before creating the Firebase credential. Alternatively, use ADC (`GOOGLE_APPLICATION_CREDENTIALS`) locally or managed Google credentials on the server. Do not commit the downloaded service-account JSON.

For an optional non-OAuth compatibility client, generate a strong MCP bearer outside source control:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Store the result only in `KR40_MCP_BEARER_TOKEN` on the local server/Vercel. Rotate it if exposed. The server resolves the learner from `KR40_USER_UID`; the bearer does not carry a UID.

## Production Firebase setup

1. Create or select the Firebase project and add a Web app. Copy its Web SDK config into the `NEXT_PUBLIC_FIREBASE_*` values.
2. Enable Authentication → Sign-in method → Google.
3. Add every real browser origin to Authentication → Settings → Authorized domains: `localhost` (and `127.0.0.1` if used) for local development, the Vercel deployment hostname, and any custom production domain. Add preview domains only when they are intentionally used.
4. Create Firestore in the intended permanent region. Keep the project ID in `FIREBASE_PROJECT_ID`/`NEXT_PUBLIC_FIREBASE_PROJECT_ID` consistent.
5. Authenticate the Firebase CLI, select the project, and deploy the checked-in rules and indexes:

   ```powershell
   firebase login
   firebase use <firebase-project-id>
   firebase deploy --only firestore:rules,firestore:indexes
   ```

   `firestore.indexes.json` is currently empty; deploy it anyway so the deployed configuration matches the repository.
6. Configure one Admin credential path: the `FIREBASE_*` triplet, the `FIREBASE_ADMIN_*` aliases, ADC, or managed runtime credentials. Keep private-key newline handling as described above.
7. Deploy the app, sign in once with the intended Google account, then find that account's UID in Firebase Console → Authentication → Users. Copy the UID exactly into server-only `KR40_USER_UID`.
8. Set `KR40_PUBLIC_ORIGIN` to the exact HTTPS origin serving the app (for this deployment, `https://kr.kyleuy.com`). Do not add a trailing slash or a path.
9. Keep `KR40_USER_UID` server-only. OAuth uses opaque server-managed state; no OAuth signing key or access-token value belongs in `.env.local`. For the user-defined confidential client, set `KR40_OAUTH_CLIENT_ID`, `KR40_OAUTH_CLIENT_SECRET`, and `KR40_OAUTH_REDIRECT_URIS` together and keep the secret server-only.
10. If a non-OAuth MCP client still needs compatibility, set a long random `KR40_MCP_BEARER_TOKEN`; keep it server-only and rotate it if exposed.

The production auth guard fails closed when `KR40_USER_UID` is missing and accepts only the configured Google account. Local development and emulator tests may omit the UID when emulator routing is explicit.

## Vercel deployment

Set the same variables in the Vercel project settings (Project → Settings → Environment Variables) for the environments that will actually run the app:

- all required `NEXT_PUBLIC_FIREBASE_*` Web SDK values
- optional `NEXT_PUBLIC_*_EMULATOR_*` values only for an intentional emulator deployment; normally leave them blank
- `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, and `FIREBASE_PRIVATE_KEY`, or the `FIREBASE_ADMIN_*` aliases
- `KR40_USER_UID`
- `KR40_PUBLIC_ORIGIN` (for production, `https://kr.kyleuy.com`)
- optional `KR40_OAUTH_CLIENT_ID`, `KR40_OAUTH_CLIENT_SECRET`, and `KR40_OAUTH_REDIRECT_URIS` together for the user-defined confidential client (`client_secret_basic`/`client_secret_post`, used by the Gemini web app custom MCP app); keep the secret server-only
- optional `KR40_MCP_BEARER_TOKEN` only for legacy/non-OAuth MCP clients
- no `FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST`, or local ADC path in production

Use Vercel's dashboard or CLI:

```powershell
vercel link
vercel env add NEXT_PUBLIC_FIREBASE_PROJECT_ID production
vercel env add KR40_USER_UID production
vercel env add KR40_PUBLIC_ORIGIN production
vercel deploy --prod
```

Repeat `vercel env add` for every required variable; paste the private key as one value with `\n` escapes. If using Git integration, push/deploy through the linked Vercel project instead. After the first deployment, add its stable hostname to Firebase Auth Authorized domains, then sign in again and verify the UID allow-list.

## Optional static-bearer endpoint smoke test

Use a fresh deployment URL and the bearer from your secret manager or current shell. Do not paste a real bearer into a committed script, URL, issue, or chat transcript.

```powershell
$mcpToken = "<KR40_MCP_BEARER_TOKEN>"
$headers = @{
  Authorization = "Bearer $mcpToken"
  Accept = "application/json, text/event-stream"
}
$body = '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}'
Invoke-WebRequest `
  -Method Post `
  -Uri "https://<deployment-domain>/mcp" `
  -Headers $headers `
  -ContentType "application/json" `
  -Body $body
```

Expected result: HTTP 200 with the MCP tool list. Missing/incorrect bearer must return an auth failure without backend details. The response must carry `Cache-Control: no-store`, `Pragma: no-cache`, and `Vary: Authorization`.

For the PWA smoke path, open the deployment, sign in with the allow-listed Google account, confirm bootstrap completes, open Today/Progress/Conference, record one observable session/evidence event, reload, and verify the derived snapshot changes. API calls require a Firebase ID-token bearer; they do not accept the MCP bearer.

## Connect remote MCP to ChatGPT (OAuth)

External deployment actions:

1. In the production hosting environment, set `KR40_PUBLIC_ORIGIN=https://kr.kyleuy.com` and the intended server-only `KR40_USER_UID`. Keep Firebase Admin values server-only. For public CIMD mode, do not create or paste a client secret. For user-defined mode, set the matching `KR40_OAUTH_CLIENT_ID`/`KR40_OAUTH_CLIENT_SECRET` pair server-side; never commit the secret. OAuth state, opaque authorization codes, access tokens, and rotating refresh tokens are server-managed.
2. Redeploy, then confirm these HTTPS endpoints return metadata without credentials: `https://kr.kyleuy.com/.well-known/oauth-authorization-server` and `https://kr.kyleuy.com/.well-known/oauth-protected-resource`. `/mcp` remains protected.

ChatGPT connector actions:

1. Open Settings → Connectors/Apps → add a custom remote MCP connection (labels vary by ChatGPT client version).
2. Enter exactly `https://kr.kyleuy.com/mcp` as the server URL.
3. Choose `Authentication: OAuth`.
4. In Advanced authentication, use the public-client/CIMD flow with PKCE. Let ChatGPT provide its client metadata URL (`client_id`) and redirect URI; use `S256` PKCE. Do not enter a client secret, bearer token, or a manually invented redirect URI.
5. Complete the browser authorization/consent flow, then confirm the connection exposes KR40 tools. Start coaching with `get_learning_snapshot`.

### User-defined confidential client mode (ChatGPT and Gemini)

Use this mode when a client asks for a client ID and client secret instead of a client-metadata URL (ChatGPT advanced authentication, or the Gemini web app when the server does not support dynamic client registration). Configure `KR40_OAUTH_CLIENT_ID`, `KR40_OAUTH_CLIENT_SECRET`, and `KR40_OAUTH_REDIRECT_URIS` on the server; the token endpoint authenticates this confidential client with `client_secret_basic` or `client_secret_post`. Never commit or paste a real secret into source control or documentation.

Enter these exact fields in ChatGPT:

- Auth server base origin: `https://kr.kyleuy.com`
- Authorization URL: `/oauth/authorize` (full URL: `https://kr.kyleuy.com/oauth/authorize`)
- Token URL: `/oauth/token` (full URL: `https://kr.kyleuy.com/oauth/token`)
- Registration URL: none; leave it blank
- Resource: `/mcp` (full resource: `https://kr.kyleuy.com/mcp`)
- Scopes: `kr40:read kr40:write`
- Token endpoint authentication: `client_secret_basic`
- Client ID/secret: the matching values configured as `KR40_OAUTH_CLIENT_ID` / `KR40_OAUTH_CLIENT_SECRET`

Callback semantics: ChatGPT supplies the callback/redirect URI for its connector. Register that exact URI for the configured client; do not invent one, substitute `/mcp`, or use the authorization URL as the callback. ChatGPT sends the exact `redirect_uri` with the authorization request and reuses it for the authorization-code exchange. The server returns the one-use code to that callback with `code`, `state`, and issuer context; ChatGPT then exchanges it at `/oauth/token` with the same client ID, callback, and PKCE verifier using `client_secret_basic`. Keep public CIMD mode above when ChatGPT can provide its own client-metadata URL; do not mix the two modes' client credentials.

### Gemini web app custom MCP app (automatic public-client registration)

After the updated KR40 build is **deployed** and the domain restored, connect through
Gemini web > Settings > Connected Apps > Custom apps. Supply **only** the MCP
server URL: `https://kr.kyleuy.com/mcp`. Do **not** enter a Client ID or
Client Secret. Gemini discovers the OAuth authorization-server metadata and
`https://kr.kyleuy.com/oauth/register`, registers an opaque public client
without a secret, then uses authorization-code + `S256` PKCE and browser
consent. Complete the Firebase Google sign-in with the authorized KR40 account.

The self-registration endpoint accepts only exact Google-managed Gemini
user-bound callback URLs ending in the KR40 host identifier; it does not
accept arbitrary application redirects. Registered client IDs and exact
redirect lists are persisted in Firestore. Tokens remain bound to the
client, canonical MCP resource, and verified user. Never make `/mcp`
anonymous, remove PKCE, or put bearer tokens in URL parameters.

For **legacy** clients that cannot perform DCR, the previous server-only
`KR40_OAUTH_CLIENT_ID` / `KR40_OAUTH_CLIENT_SECRET` /
`KR40_OAUTH_REDIRECT_URIS` configuration remains available. These are not
required for the new Gemini URL-only flow. Read-only MCP tools advertise
`readOnlyHint: true`; evidence and session writes retain
`readOnlyHint: false`. The hints do not override Gemini approval prompts.

Verification before handoff:
- `GET /.well-known/oauth-authorization-server` advertises `registration_endpoint`.
- `POST /oauth/register` returns HTTP 201 with `client_id`, `token_endpoint_auth_method: none`, and **no** `client_secret`.
- Auth code, refresh token and wrong-client negative tests pass.
- The public `/mcp` endpoint challenges unauthenticated requests and Gemini's consent actually returns a signed-in connection. A local test cannot prove the final Gemini UI connection.


OAuth clients must use exact registered redirect URIs and the server-approved resource. Authorization codes cannot be replayed; refresh tokens rotate and reuse of an old token is rejected. If the connector reports a metadata, redirect, resource, or PKCE error, fix the deployment/client configuration; do not disable these checks.

Static bearer compatibility remains available for non-OAuth MCP clients only when `KR40_MCP_BEARER_TOKEN` is configured. Send it only as `Authorization: Bearer ...`; never append it to the URL or place it in a tool argument. ChatGPT should use OAuth above.

## Firebase emulators

Java 21+ is required by the Firebase emulator toolchain. Start Auth and Firestore locally:

```powershell
firebase emulators:start --only auth,firestore --project demo-kr40
```

For browser emulator routing, set these in `.env.local` and restart Next.js:

```text
NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST=127.0.0.1:8080
NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT=8080
```

For server-side Admin/Auth emulator routing, set `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099`. `FIRESTORE_EMULATOR_HOST` is for intentional server/test emulator use only; leave it blank in a normal production-like `.env.local`.

The integration script starts a Firestore emulator for its process:

```powershell
npm run test:firebase
```

With emulators already running:

```powershell
npm run test:firebase:runner
```

## Commands

```text
npm run dev             Start Next.js development server
npm run lint            Run ESLint
npm run typecheck       Run strict TypeScript checks
npm test                Run deterministic unit/domain/server tests
npm run test:firebase   Start Firestore emulator and run integration tests
npm run test:firebase:runner
                        Run Firebase integration tests against an existing emulator
npm run build           Create production build
npm start               Serve the production build
```

## History, checkpoints, rebuild, and export

### Derived-state rebuild

Accepted session, evidence, review, assessment, and boss-battle writes update durable records transactionally, then replay the durable event stream through the deterministic projection. `rebuildLearnerSummary`/`rebuildDerivedState` rebuild item progress, daily logs, `state/summary`, the current plan, and the current-day checkpoint. Replaying unchanged inputs is equivalent and does not increment counters.

The rebuild intentionally does not rewrite historical or finalized checkpoints. An explicit checkpoint backfill/finalization operation must accept current-day revision semantics; there is no public arbitrary rebuild endpoint. Rebuild cost grows with retained durable events because projection replays the canonical stream; deterministic repair is prioritized and no background compaction is promised.

### Daily checkpoint schema

One derived history document lives at `users/{uid}/checkpoints/{YYYY-MM-DD}`. Its compact schema is:

```json
{
  "date": "2026-08-22",
  "missionDay": 1,
  "readiness": 0,
  "readinessKnown": false,
  "readinessConfidence": 0,
  "skills": {},
  "skillRecords": {},
  "productiveCounts": {},
  "dueItems": 0,
  "dueItemIds": [],
  "momentum": {},
  "minutes": {"input": 0, "study": 0, "output": 0, "fluency": 0},
  "minutesByStrand": {"input": 0, "study": 0, "output": 0, "fluency": 0},
  "metrics": {},
  "diagnostics": {"skills": {}},
  "createdAt": "2026-08-22T00:00:00.000Z",
  "updatedAt": "2026-08-22T00:00:00.000Z",
  "revision": 1,
  "finalized": false,
  "semanticFingerprint": "<internal derived fingerprint>"
}
```

`semanticFingerprint` is an internal idempotency/audit value, not learner content. Current-day semantic changes increment `revision`; an unchanged replay returns unchanged. Past or explicitly finalized checkpoints are immutable. Readiness and skill-history projections expose date, mission day, score/known state, confidence, evidence count, revision, finalization, and update time.

The persisted checkpoint keeps numeric fallback fields for deterministic internal projections; model-facing MCP snapshots expose `readiness: null` (and nullable skill scores) whenever the corresponding `*Known` state is false.

### Learner export schema

Authenticated `GET /api/export` returns a bounded, allow-listed JSON object:

```json
{
  "schema": "kr40.learner-data",
  "version": 1,
  "exportedAt": "2026-08-22T00:00:00.000Z",
  "items": [],
  "evidence": [],
  "progress": [],
  "sessions": [],
  "assessments": [],
  "dailyLogs": [],
  "scenarios": [],
  "curriculum": [],
  "checkpoints": [],
  "coachingNotes": [],
  "activityCompletions": [],
  "conferenceContext": null,
  "summary": null,
  "truncated": {}
}
```

Each collection entry is `{ "id": "...", "data": { ... } }`. Default maximums are items 500, evidence 5,000, progress 500, sessions 500, assessments 100, daily logs 100, scenarios 100, curriculum 40, checkpoints 40, coaching notes 100, and activity completions 200. Export scrubs credentials, tokens, private keys, idempotency/retry envelopes, request metadata, and other operational fields. It never exports Firebase credentials or the server bearer. Export is read-only and scoped to the verified Firebase user; callers cannot choose a UID, path, or collection.

## MCP tools

**Contract status:** Current 24-tool MCP surface after the coaching-system
upgrade. The six live-coaching primitives are preferred for a normal ChatGPT
session; the original 18 narrow tools remain available for compatibility and
specialized work. `get_weakest_areas` and singular `upsert_language_item` are
historical names, not compatibility targets.

`POST /mcp` exposes 24 narrow tools. Reads are server-scoped and derived;
writes are validated, auditable, idempotent, and never direct score setters.
`get_due_items` is current-only by contract: omit `asOf`; historical due queues
are not accepted. Model-facing readiness and skill values are nullable:
unknown values are `null`, never a measured zero.

| Tool | Use | Boundary |
| --- | --- | --- |
| `get_learning_snapshot` | Start/resume coaching with phase, skills, confidence, weakest areas, today, next action, due summary, recent signals, and next boss. | Read-only derived snapshot; no raw Firestore dump. |
| `get_today_plan` | Select executable Four-Strands work for a mission date. | Read-only deterministic plan; does not complete activities. |
| `start_coaching_session` | Start or resume one server-timed live coaching session and return its complete coaching packet. | The server owns elapsed time, mission linkage, identity, and source; packet contains only derived/read-only guidance. |
| `get_active_session` | Recover the one active coaching session and its current packet. | Server-scoped read; no caller-selected session owner. |
| `record_coaching_turn` | Resolve bounded language references, append several observable turn facts, and rebuild affected projections once. | Canonical item resolution prevents duplicates; no arbitrary write, mastery, readiness, or score input. |
| `finish_coaching_session` | Atomically end/interrupt a live session, reconcile Four-Strands seconds, record explicit completions and checkpoint continuity, then return the fresh snapshot. | Server duration is authoritative; retries never double minutes, completion facts, or checkpoints. |
| `get_listening_drill` | Build a mostly evidence-supported, transcript-gated listening activity. | It never returns transcript text before the required attempt; no unknown-language drill is fabricated. |
| `record_listening_attempt` | Record gist/detail/shadowing observations and reveal transcript only after detail. | Attempts append evidence and bounded session metrics; no caller transcript or score setter. |
| `record_learning_session` | Record one practice session and observable metrics. | Server owns source/timestamp/identity; cannot set scores. |
| `record_evidence` | Record one recognition, recall, production, listening, fluency, or repair event. | Evidence-first; item paths and derived scores are not caller-controlled. |
| `record_evidence_batch` | Commit up to 50 evidence observations atomically. | Whole batch is retry unit; validates item IDs before projection. |
| `get_due_items` | Select bounded review items due now. | Current server-time queue only; no historical `asOf`; read-only and cannot mutate due dates or progress. |
| `get_item_progress` | Inspect one lexeme, chunk, or grammar item and derived progress. | Known item ID only; read-only. |
| `search_language_items` | Find bounded mission items by text, type, or tag. | Not unrestricted Firestore search; read-only. |
| `upsert_language_items` | Create or enrich up to 20 compact mission lexemes, chunks, or grammar items before recording evidence. | Stable server item IDs, logical deduplication, aliases, and retry safety; not a generic dictionary/CMS. |
| `complete_daily_activity` | Store one completed canonical Four-Strands activity when completion is known separately from time. | Never invents minutes, mastery, readiness, or scores. |
| `save_learning_note` | Save an active/completed checkpoint or bounded coaching observation/constraint. | Notes are not evidence and never change projections; snapshot surfaces the active checkpoint. |
| `get_recent_sessions` | Review bounded recent practice metrics. | No retry internals or arbitrary paths. |
| `get_skill_breakdown` | Read seven evidence-derived skills, confidence, readiness contribution, momentum, and productive counts. | Cannot assign or override scores. |
| `get_milestone_progress` | Inspect canonical Day 1–40 boss checkpoints and observations. | Does not mark a battle complete. |
| `get_conference_context` | Read sanitized professor/research/networking/repair context and scenarios. | No arbitrary personal-data or Firestore reads; no mutation. |
| `record_review_results` | Record bounded review observations for existing items. | Idempotent batch; progress/due dates remain deterministic. |
| `record_conversation_assessment` | Store one coached conversation's rubric observations and optional metrics. | Observable evidence only; no direct readiness/mastery writes. |
| `record_boss_battle` | Store one canonical Day 1–40 milestone simulation observation. | Canonical assessment shape; idempotent and evidence-derived. |

Write schemas require a bounded `idempotencyKey`; the MCP adapter owns `source: "chatgpt_mcp"` and validates/derives timestamps. Inputs reject UID, path, secret, direct-score, and unknown fields. The server resolves the configured learner from `KR40_USER_UID`.

### Preferred live-coaching loop

```text
start_coaching_session
→ use the returned packet (focus, due summary, fragile items, envelope, scenario bundles, plan)
→ record_coaching_turn for each bounded observed turn
→ get_listening_drill / record_listening_attempt when input is selected
→ finish_coaching_session with observed Four-Strands allocation and optional checkpoint
```

`record_coaching_turn` is the normal coaching write: it resolves Korean,
English aliases, and normalized grammar forms through the same canonical path
as search/upsert; adds a compact item only when absent; records the evidence
batch; and rebuilds projections once. Evidence may include elicitation,
support level, context/load, self-correction, error category, produced/target
form, and response/correction latency. These are observations, not scores.

### Coaching data migration and compatibility

No destructive migration or index deployment is required. Legacy evidence and
sessions remain readable: observation-quality fields, coaching-session fields,
multi-strand seconds, and fragility summaries are optional on read. Existing
item IDs, mission history, daily checkpoints, and finalized checkpoints remain
unchanged. Current projections deterministically incorporate the new fields
when present; unchanged inputs do not revise a checkpoint.

New server-owned records are `state/coachingPreference` (learner Korean
exposure preference) and `coachingDrills/{drillId}` (opaque listening state,
including the gated transcript). They are not browser-writable and are not
added to the version-1 export allow-list because they are operational state,
not canonical evidence/history. The only added checkpoint query filters one
collection on `category`; Firestore's automatic single-field index is enough,
so `firestore.indexes.json` remains unchanged.

This deployment deliberately reports `external_tts_required` until a Korean
TTS/audio provider is configured. The drill architecture stores/gates the
script server-side and does not fall back to showing it to ChatGPT or the PWA
before gist and detail attempts.

`get_learning_snapshot` carries both the immutable planned calendar milestone and the actual active-study-day ordinal. A completed baseline is explicit Day 0; skipped dates create no catch-up debt; the conference countdown remains calendar-correct. Use the [coaching protocol](./docs/KR40_COACHING_PROTOCOL.md) for the required catalog → evidence → micro-session → checkpoint workflow and the opt-in Burst 4 continuity bootstrap.

### Refreshing ChatGPT custom-app actions

`/mcp` generates its `tools/list` response dynamically; there is no separate
checked-in connector manifest to regenerate. ChatGPT workspace apps keep an
approved snapshot of actions, however, so a successful server deployment does
not automatically make a newly added tool selectable in existing chats.

- **Enterprise/Edu:** an app admin opens **Workspace settings → Apps → KR40 →
  … → Action control → Refresh**, reviews the discovered actions, enables the
  new actions (they are disabled by default), and saves/publishes the change.
- **Business:** published custom apps cannot currently be updated in place.
  An admin must recreate the custom app, run **Scan Tools**, and publish the
  replacement before reconnecting it.
- **Developer-mode draft:** use the app's **Scan Tools** / refresh control
  after deployment, then open a new chat and add KR40 again. Re-authenticate
  only if ChatGPT asks for it; disconnecting alone does not refresh a
  workspace-approved action snapshot.

After the refresh, start a new chat, add KR40, and check that discovery lists
24 actions including `start_coaching_session`, `record_coaching_turn`,
`finish_coaching_session`, `get_listening_drill`, and
`record_listening_attempt`. See OpenAI's [custom MCP app update guidance](https://help.openai.com/en/articles/12584461-developer-mode-and-full-mcp-connectors-in-chatgpt).

## Offline and cache behavior

The service worker may cache the public app shell, `offline.html`, icons, and the static `conference-reference.html`. The conference reference contains placeholders and verified LS-Face context only; it has no private learner data and queues no writes.

Authenticated workspace reads/writes, Firebase sign-in, API routes, export, and MCP require connectivity. Browser fetches use `cache: "no-store"`; route responses set no-store headers; service-worker navigation logic rejects `/api`, `/mcp`, authenticated requests, and private/no-store responses. Do not add API/MCP response caching.

## Seed and conference facts

Bootstrap seeds Day 1's typed inventory, Day 1 scenarios, baseline boss battle, and 40 deterministic curriculum plans generated from five reusable phases. IDs and Four-Strands contracts are stable; later days reuse phase templates rather than pretending to contain 40 bespoke lessons.

The learner identity remains editable (`Me`, the Philippines, personal university, computer science). The only seeded LS-Face facts are that the project concerns face recognition/computer vision and uses LBPH and SFace in a cascade. Dataset, experiment, results, method, performance, contribution, and other personal details remain open until verified by the learner. Do not invent an accuracy, dataset, role, or result.

## Known limits for production use

- This remains a personal single-learner build guarded by `KR40_USER_UID`; it is not a multi-tenant auth model.
- OAuth is the default remote MCP authentication. Static bearer remains a compatibility path for non-OAuth clients and must stay server-only; rotate it if exposed.
- No public repair/backfill endpoint exists for arbitrary historical rebuilds; operational repair uses server-side functions and tests.
- The seed is a Day 1 inventory plus reusable phase/templates, not a complete 40-day lesson authoring system.
- Offline support covers static shell/reference only. Authenticated writes do not queue offline.
- Real production confidence still requires Firebase rules/index deployment, Vercel variable verification, Google sign-in with the intended UID, `/mcp` smoke test, endpoint cache-header inspection, emulator/integration validation, and a human review of conference content.
- The in-app Browser runtime is unavailable in this environment. Production Playwright fallback covers Home at desktop and phone widths; complete signed-in deployment smoke checks and human content review before production use.
- Version metadata is v1.0.7 (2026-08-24). Git release and production deployment remain separate actions.
