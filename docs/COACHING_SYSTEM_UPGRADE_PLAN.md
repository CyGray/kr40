# KR40 coaching-system upgrade plan

## Architectural boundary

Firestore evidence and session records remain durable, append-first truth. Every
new coaching capability records bounded observable facts; shared domain logic
rebuilds item progress, skill state, due state, readiness, plans, and checkpoint
summaries. Neither MCP nor the PWA receives a derived-score setter.

## Dependency order

1. **Evidence and identity foundation** — extend the evidence vocabulary with
   elicitation/support/context/repair metadata; make the item resolver canonical
   across search, upsert, review, and coaching writes; derive automaticity and
   fragile-item signals from those facts.
2. **Session transaction foundation** — persist server-timed coaching sessions,
   support idempotent start/resume/finish, validated multi-strand accounting,
   activity reconciliation, and a one-current-checkpoint lifecycle.
3. **Coaching read models and learning modes** — derive a compact start packet,
   Korean-exposure envelope, scenario bundles, fluency-sprint guidance, and
   transcript-gated listening drills from persisted truth.
4. **Contract integration** — expose only six focused coaching primitives through
   MCP; connect them to authenticated server operations; retain compatible legacy
   tools; document the final contract and migration behavior.
5. **Verification** — test idempotency, old-record compatibility, projection
   consistency, transcript gating, no-store/auth boundaries, PWA phone/desktop
   behavior, and a complete simulated 60-minute coaching session.

## Parallel implementation ownership

| Owner | Scope | Explicit boundary |
| --- | --- | --- |
| Luna A | Evidence metadata, deterministic scoring, automaticity/fragility, canonical item resolution | No MCP registration or PWA edits |
| Luna B | Coaching-session persistence, strand accounting, checkpoint supersession, plan/activity reconciliation | No shared scoring/type refactor and no MCP registration |
| Luna C | Coaching-envelope/scenario/listening/fluency read models and learner-facing components | No MCP registration; consumes stable domain facts only |
| Terra | Cross-cutting types, MCP schemas/handlers, server authorization/idempotency, integration, migration documentation, conflict resolution, and full verification | Final architecture owner |

## Contract shape

The preferred live-coaching path will be six compact tools:

```text
start_coaching_session
get_active_session
record_coaching_turn
finish_coaching_session
get_listening_drill
record_listening_attempt
```

Existing narrow tools remain supported for compatibility and specialized use.
All writes use server-derived user identity, source/timestamps, bounded payloads,
and idempotency receipts.

## Migration and safety rules

- New fields are optional when reading historical evidence and sessions.
- Existing item IDs, mission-day history, and immutable/finalized checkpoints
  remain untouched.
- Derived read models are rebuilt deterministically and write only current,
  semantically changed checkpoint state.
- No unrestricted Firestore path/UID input, browser evidence write, credential
  exposure, or API caching is added.
