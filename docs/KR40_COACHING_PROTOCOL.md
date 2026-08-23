# KR40 coaching persistence protocol

KR40 is a focused 40-day IW-FCV coaching system. Firestore durable records
are shared by the PWA and MCP; the mobile app and ChatGPT must not maintain
separate learner memories.

## Mission-day semantics

KR40 carries two deliberately different clocks in every current snapshot:

- `mission.plannedCalendarDay` is the immutable calendar milestone: Aug. 22,
  2026 is planned Day 1 and Sep. 30 is planned Day 40.
- `day` and `mission.actualStudyDay` are the active-study-day ordinal. They
  count unique mission-local dates with non-baseline practice. A first real
  study burst on Aug. 23 is therefore actual Day 1 while the calendar is Day
  2.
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

## Interrupted and fragmented coaching

Use a stable `sessionId` for a micro-burst. Evidence may reference that ID
before the burst is finalized; later call `record_learning_session` with the
same ID and actual observable duration/metrics. Do not invent duration. Two
separate five-minute output bursts aggregate to ten output minutes. Reusing a
write idempotency key never doubles the duration or evidence.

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

## Recommended ChatGPT turn workflow

```text
get_learning_snapshot
→ get_due_items / search_language_items when needed
→ upsert_language_items for genuinely new, mission-relevant language
→ record encounter / recognition / recall / production evidence by item ID
→ record_learning_session when the burst duration is actually known
→ complete_daily_activity only for a completed plan activity whose minutes are separate or unavailable
→ save_learning_note checkpoint if interrupted
→ get_learning_snapshot to confirm the next resumable action
```

Do not call a direct score, mastery, readiness, skill, due-date, UID, or
Firestore-path setter: none exists in the MCP contract.

## Historical reconciliation

Run `scripts/reconcile-historical-evidence.ts` before considering any legacy
item linkage. It is read-only even with `--apply` (that flag only writes a
local audit report). It proposes a link only from an explicit stored item ID,
explicit canonical-item metadata, or an operator-reviewed exact manifest; it
never guesses from free-text notes. Existing unbound evidence remains
append-first history and still informs skill projections.
