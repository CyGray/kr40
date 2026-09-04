# KR40 coaching persistence protocol

KR40 is a focused 40-day IW-FCV coaching system. Firestore durable records
are shared by the PWA and MCP; the mobile app and ChatGPT must not maintain
separate learner memories.

**Contract status:** Current 24-tool MCP contract after the live
coaching-system upgrade. The six focused lifecycle tools are preferred for
normal ChatGPT coaching; the original 18 narrow tools remain supported for
compatibility and specialized records.

## Mission-day semantics

KR40 carries two deliberately different clocks in every current snapshot:

- `plannedCalendarDay` (also `mission.plannedCalendarDay` in a snapshot) is
  immutable calendar milestone: Aug. 22, 2026 is planned Day 1 and Sep. 30 is
  planned Day 40.
- `actualStudyDay` (`day` and `mission.actualStudyDay` in a snapshot) is
  active-study-day ordinal. It counts unique mission-local dates with
  non-baseline practice. A first real study burst on Aug. 23 is therefore
  actual Day 1 while calendar is Day 2.
- A completed `baseline` assessment is `mission.baselineStatus: "recorded"`
  and Day 0. It is intentionally excluded from the study-day count.
- `daysRemaining` remains calendar-correct through Sep. 30. Missing calendar
  days create no catch-up debt; the next plan remains at the current active
  study day until a new practice date occurs.

Historical daily logs and immutable checkpoints retain their legacy
calendar/milestone `missionDay` field. They are not rewritten just to make a
new model look tidier. New snapshot and plan surfaces expose both clocks so
there is no ambiguity.

If historical diagnostic facts are known but no rubric score is defensible,
`record_conversation_assessment` accepts `type: "baseline", scores: {}` as a
score-free completion marker. It writes no evidence and changes no skill,
mastery, readiness, or review value.

## Durable learning records

`evidence` is append-first and remains the only source for item progression,
skills, readiness, review scheduling, and summaries. A coach may record an
`encounter` for language merely introduced; it must not record recall or
production until Kyle actually attempts it. Notes and activity completion
records never alter scores. A valid Four-Strands completion can establish that
a study day occurred when it is the only available fact from a burst, but it
still never creates evidence, item progress, or minutes.

The catalog belongs at `users/{uid}/languageItems/{itemId}`. Use
`upsert_language_items` before item-bound evidence when a compact,
mission-relevant lexeme, chunk, or grammar item is missing. The tool creates a
deterministic/stable ID, merges logical duplicates and search aliases, and
does not expose raw Firestore paths. Search accepts useful normalized Korean
or English text; for the study item, `공부`, `공부하다`, `공부해요`, and
`한국어를 공부해요` all produce relevant results after the foundation seed.

`record_coaching_turn` is the preferred shortcut for a normal live turn. It
uses that same canonical resolver for Korean, English aliases, existing aliases,
and normalized grammar form; it creates one compact mission item only when no
canonical item exists, appends all turn observations, and rebuilds affected
projections once. Each observation may preserve how the attempt happened:
elicitation, support level, isolated/conversation/free/fast context,
self-correction, error/uncertainty category, produced/target form, and
latency. A cold free-production success is therefore distinguishable from a
hinted repeat without allowing the coach to assign a score. STT/pronunciation
uncertainty remains partial evidence rather than a confirmed grammar failure.

The snapshot can expose a bounded `fragileItems` list. A fragile item is
evidence-derived known language that breaks under load—for example, successful
in isolation but failing in free narration—not a manually ranked unknown item.

## Live, interrupted, and fragmented coaching

For a focused ChatGPT session, use the compact lifecycle:

```text
start_coaching_session
→ record_coaching_turn (repeat as observable turns occur)
→ optional get_listening_drill / record_listening_attempt
→ finish_coaching_session
```

`start_coaching_session` captures the server start time and returns one
coaching packet: mission clocks, active checkpoint, focus, next action, due
summary, fragile items, Korean-exposure envelope, scenario bundles, fluency
sprint, conference priorities, upcoming boss, and an adaptive session plan.
ChatGPT never calculates elapsed time.

`finish_coaching_session` uses authoritative elapsed time and accepts a bounded
multi-strand allocation such as input 600, study 900, output 1500, fluency 600.
All values are nonnegative; allocation cannot exceed server elapsed time; any
valid unallocated remainder is assigned to the session's natural strand. A
zero allocation is valid for an immediately interrupted session. One retry key
can safely finalize the session, explicit daily-activity facts, checkpoint
continuity, and its durable receipt without duplicating time.

When an active checkpoint replaces another active checkpoint on the same track,
the older note is retained but marked completed/superseded. Snapshots surface
only the genuinely current active checkpoint. A completed final checkpoint does
not silently rewrite historical/finalized daily checkpoints.

Legacy fragmented coaching remains supported: use a stable `sessionId` for a
micro-burst; evidence may reference it before later finalizing with
`record_learning_session`. Do not invent duration. Two separate five-minute
output bursts aggregate to ten output minutes. Reusing a write idempotency key
never doubles duration or evidence.

When pausing, use `save_learning_note` with `category: "checkpoint"` and a
stable `noteId`. Store:

- current mission date/activity or burst;
- introduced and still-pending canonical item IDs;
- exact next coaching action;
- optional stable `sessionId`; and
- `status: "active"` or `"completed"`.

Pass the same `noteId` when closing a checkpoint. `get_learning_snapshot`
returns the latest active checkpoint and `nextResumableAction`, so a fresh
ChatGPT conversation can continue without treating the note as mastery
evidence. The PWA snapshot exposes the same bounded active checkpoint and
recent-note state from the shared Firestore record.

For the known paused Day 1 Burst 4, an explicit operator-only continuity
script is available:

```powershell
$env:KR40_CHECKPOINT_UID = "<configured learner UID>"
npx tsx --conditions=react-server scripts/bootstrap-day1-burst4-checkpoint.ts
npx tsx --conditions=react-server scripts/bootstrap-day1-burst4-checkpoint.ts --apply
```

The first command is dry-run. The apply command seeds missing foundation
catalog documents, records a score-free Day 0 baseline completion marker if
one is absent (or safely completes its otherwise-empty pending shell), and
creates the exact pending retrieval checkpoint only if its fixed note ID is
absent. It writes no evidence, session, mastery, readiness, or skill score.

## Listening, fluency, and Korean exposure

`get_listening_drill` creates a transcript-gated drill from actual
evidence-supported Korean: primarily known items, a bounded number of fragile
items, and no more than two new items. If there are fewer than three supported
items, KR40 returns readiness guidance instead of presenting unfamiliar Korean
as listening practice. The sequence is first listen → gist → optional replay →
detail → transcript reveal → optional shadowing. `record_listening_attempt`
stores observable attempt facts and only reveals the transcript after a detail
attempt. This deployment requires an external Korean TTS/audio provider; it
does not reveal the hidden script as a fallback.

The learner-owned Korean Exposure preference is 10%, 20%, 35%, 50%, 75%, or
Korean-first. It controls the coaching envelope, but never overrides the
actual-evidence support boundary. Fluency Sprint uses constrained repeated
retell (4/3/2) and records timing, Korean ratio, English escapes, repairs,
clauses, and target-item reuse as observed metrics rather than a fluency score.

## Recommended ChatGPT turn workflow

```text
start_coaching_session
→ use its derived coaching packet
→ record_coaching_turn for the bounded observed turn(s)
→ run a transcript-gated listening attempt when appropriate
→ finish_coaching_session with observed Four-Strands allocation and checkpoint
```

For legacy/specialized work, the former catalog → evidence batch → session →
activity → note loop remains valid.

Do not call a direct score, mastery, readiness, skill, due-date, UID, or
Firestore-path setter: none exists in the MCP contract.

## Schema compatibility

No destructive Firestore migration is required. Existing evidence/session
documents remain valid because coaching-quality metadata, lifecycle fields,
strand seconds, and fragile summaries are optional on read. Existing item IDs,
mission history, and finalized checkpoints are preserved. New operational docs
are server-owned `state/coachingPreference` and `coachingDrills/{drillId}`;
they are not version-1 export data. The checkpoint supersession query needs no
new composite index.

## Historical reconciliation

Run `scripts/reconcile-historical-evidence.ts` before considering any legacy
item linkage. It is read-only even with `--apply` (that flag only writes a
local audit report). It proposes a link only from an explicit stored item ID,
explicit canonical-item metadata, or an operator-reviewed exact manifest; it
never guesses from free-text notes. Existing unbound evidence remains
append-first history and still informs skill projections.
