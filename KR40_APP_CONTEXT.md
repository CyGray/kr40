# KR40 App + MCP Context
## Persistent Project Source for Future ChatGPT Sessions

**Status:** Canonical product/architecture context; current mature MCP contract after the August 23, 2026 persistence/coaching-completeness pass
**Product:** KR40  
**Purpose:** Personal 40-day Korean learning dashboard and adaptive learning state for IW-FCV 2026  
**Primary user:** Kyle  
**Primary stack direction:** React/Next.js + Vercel + Firebase/Firestore + MCP  
**Primary goal of this file:** Give future ChatGPT sessions enough context to reason about the app correctly without preserving unnecessary implementation trivia

---

# 1. Product Purpose

KR40 is not a generic language-learning app.

It is a **mission-specific personal learning operating system** for becoming conversationally useful in Korean before IW-FCV 2026.

The app must:

1. make progress visible
2. show weaknesses
3. decide what should be practiced next
4. track real productive ability, not just completed lessons
5. preserve the Four-Strands study system
6. keep ChatGPT and the PWA synchronized through a shared data source
7. motivate without turning into a bloated gamified product
8. increasingly optimize for Korean professor/research interactions

---

# 2. Source of Truth

**Firestore is the persisted source of truth.**

The PWA and ChatGPT should not maintain separate competing ideas of progress.

Architecture:

```text
PWA UI
   |
   v
shared domain logic
   |
   v
Firestore
   ^
   |
MCP/API
   ^
   |
ChatGPT
```

The most important rule:

> **ChatGPT records evidence. The deterministic app/domain logic derives mastery and readiness.**

Do not let ChatGPT arbitrarily set:

- “mastery = 80%”
- “conference readiness = 72”
- “speaking = 63”

Instead ChatGPT should record observable evidence such as:

- recognized item
- recalled item
- spontaneously produced item
- failed production
- successful listening comprehension
- repair success
- conversation duration
- Korean usage ratio
- English escapes

The scoring engine turns this evidence into derived state.

## Mission-day dual clock

Current snapshots and plans expose two distinct clocks. Keep both; never
silently renumber historical learning records.

- `plannedCalendarDay` is immutable calendar/milestone position: Aug. 22,
  2026 is planned Day 1 and Sep. 30 is planned Day 40.
- `actualStudyDay` is ordinal of unique non-baseline study dates. In a
  snapshot it is also exposed as `day` and `mission.actualStudyDay`.
- Day 0 is a separately represented completed baseline
  (`baselineStatus: "recorded"`); it does not consume actual Study Day 1.

For example, on `2026-08-23`, this state is valid:

```text
mission.baselineStatus = recorded
day / mission.actualStudyDay = 1
plannedCalendarDay = 2
```

`daysRemaining` remains calendar-correct. Missed days create no workload debt;
the next plan continues from actual study history rather than dumping skipped
work into one catch-up day.

---

# 3. Core Learning Objects

KR40 should treat three types as first-class:

## Lexeme

Examples:

- 연구
- 먹다
- 필요하다

## Chunk

Examples:

- ~에 관심이 있어요
- 잘 모르겠어요
- 다시 말씀해 주세요
- 어떻게 생각하세요?

Chunks are especially important because they transfer directly into conversation.

## Grammar

Examples:

- -고 싶어요
- -(으)ㄹ 수 있어요
- -아/어서

Do not reduce all three into one flat “vocabulary” collection conceptually.

---

# 4. Mastery Model

Each item should track separate dimensions:

- `receptiveMastery`
- `productiveMastery`
- `automaticity`

Suggested range:

```text
0.0 to 1.0
```

Derived stages:

```text
unseen
encountered
recognizable
recallable
productive
automatic
```

Interpretation:

- **unseen**: no evidence
- **encountered**: seen/heard before
- **recognizable**: reliably understood when encountered
- **recallable**: can retrieve with prompting
- **productive**: can use spontaneously
- **automatic**: can use quickly and repeatedly with low hesitation

The app should make the receptive/productive gap visible.

Example:

```text
Recognized vocabulary: 620
Recallable vocabulary: 410
Productive vocabulary: 215
Automatic vocabulary: 93
```

This is more meaningful than “620 words known.”

---

# 5. Evidence Model

Evidence should be append-first whenever practical.

Canonical evidence types:

```text
encounter
recognition_success
recognition_failure
prompted_recall_success
prompted_recall_failure
spontaneous_production_success
production_error
listening_comprehension_success
listening_comprehension_failure
fluency_success
repair_success
repair_failure
```

Useful fields:

```text
itemId?
skill
type
result
confidence
latencyMs?
source
sessionId?
notes?
idempotencyKey?
createdAt
```

Potential sources:

```text
pwa
chatgpt_mcp
assessment
system
```

Evidence is the most important long-term record because derived state can be rebuilt from it.

---

# 6. Skills Dashboard

Do not use one generic “Korean level.”

Track approximately:

```text
Listening
Speaking
Productive Vocabulary
Grammar & Chunks
Automaticity
Pronunciation
Conference Korean
```

These are mission skills, not CEFR/TOPIK claims.

---

# 7. Conference Readiness

The app should expose one motivating mission-specific KPI:

```text
IW-FCV Readiness: 0–100
```

Initial conceptual weighting:

| Skill | Weight |
|---|---:|
| Speaking | 25% |
| Listening | 20% |
| Conference Korean | 20% |
| Productive Vocabulary | 15% |
| Automaticity | 10% |
| Grammar & Chunks | 5% |
| Pronunciation | 5% |

This is not a scientific universal language score.

It is an internal mission-readiness metric:

> “How ready is Kyle to interact successfully with Korean academics at IW-FCV?”

---

# 8. Four-Strands Daily Model

Daily target:

```text
Input              40 min
Deliberate Study   40 min
Output             40 min
Fluency            40 min
```

Full day:

```text
160 min
```

Minimum viable day:

```text
10 min each
40 min total
```

The app should show both:

- target
- minimum

This prevents all-or-nothing failure.

---

# 9. Home Screen

Home should answer five questions:

1. Where am I now?
2. How many days remain?
3. What have I done today?
4. What am I weakest at?
5. What should I do next?

Suggested primary content:

```text
KR40
Day N / 40
Days remaining

Conference Readiness
XX%

Today
Input       x / 40
Study       x / 40
Output      x / 40
Fluency     x / 40

Next Best Action
[recommended task]

Weakest Areas
[skill 1]
[skill 2]
[skill 3]

Momentum
Next Boss Battle
```

Do not overload Home with every available chart.

---

# 10. Core Screens

Keep navigation small.

## Home

Mission cockpit.

## Today

Executable learning queue:

- Input
- Study
- Output
- Fluency
- Due reviews

Each activity should have:

```text
title
strand
targetMinutes
minimumMinutes
reason
priority
status
```

## Learn

Knowledge inventory and review.

Filters:

```text
Words
Chunks
Grammar

Unseen
Recognizable
Recallable
Productive
Automatic
Due
```

## Speak

Scenario library:

```text
Everyday
Small Talk
University
Research
Professor
IW-FCV
Repair / Emergency
```

## Progress

Useful analytics:

- skill profile
- receptive vs productive vocabulary
- productive item count
- Korean usage %
- English escapes
- speaking duration
- response latency
- Four-Strands consistency
- readiness trend
- milestone/boss-battle history

## Conference

Mission-specific memory/reference:

- self-introduction
- university description
- research explanation
- LS-Face explanation
- likely professor questions
- questions Kyle can ask
- academic/CV vocabulary
- important people/topics
- repair phrases

---

# 11. Next Best Action

One of the most important features.

The app should continuously answer:

> **What should Kyle do right now?**

Conceptual priority function:

```text
priority =
    weakness
  × mission importance
  × urgency
  × neglected-strand factor
  × evidence confidence
```

Examples:

```text
Vocabulary is ahead of listening.
→ Recommend 15-minute listening dialogue.

Productive items are decaying.
→ Recommend rapid speaking drill.

Research Korean has not been used recently.
→ Recommend LS-Face explanation without notes.

Output is far below other strands.
→ Do not recommend more flashcards.
```

Hard rules:

- do not keep piling on deliberate study when speaking/output is neglected
- do not recommend recognition drills when productive retrieval is the bottleneck
- after Day 20, increasingly weight conference relevance
- Days 36–40 prioritize simulation and fluency over new grammar

---

# 12. Motivation Model

Do not make streak the only motivational mechanic.

Track:

```text
Current streak
7-day consistency
7-day learning minutes
Four-Strands balance
Momentum
Boss battles
Readiness trend
Productive vocabulary growth
Days remaining
```

Suggested momentum model:

```text
45% 7-day consistency
35% 7-day volume vs target
20% Four-Strands balance
```

A missed day should not psychologically reset progress to zero.

---

# 13. Boss Battles

Milestone assessments:

| Day | Assessment |
|---:|---|
| 0/1 | Baseline |
| 7 | 1-minute self-introduction |
| 14 | 5-minute guided conversation |
| 20 | Everyday unscripted conversation |
| 25 | Self + academic interests |
| 30 | 2-minute LS-Face explanation + Q&A |
| 35 | 10-minute professor conversation |
| 38 | Conference simulation |
| 40 | Final IW-FCV simulation |

Useful rubric:

```text
Comprehension
Response quality
Response latency
Grammar
Vocabulary
Naturalness
Korean usage %
Repair ability
Conversation initiative
```

---

# 14. Conversation Session Data

A conversation session can store metrics like:

```json
{
  "durationSec": 823,
  "koreanRatio": 0.79,
  "englishEscapes": 6,
  "repairAttempts": 4,
  "successfulRepairs": 3,
  "newItemsEncountered": 11,
  "productiveItemsObserved": 37,
  "weakGrammar": [
    "past tense",
    "topic/subject particles"
  ],
  "strengths": [
    "self introduction",
    "follow-up questions"
  ]
}
```

These metrics should influence later planning.

---

# 15. Firestore Conceptual Model

Everything can live under:

```text
users/{uid}
```

Important collections/documents:

```text
users/{uid}/languageItems/{itemId}
users/{uid}/itemProgress/{itemId}
users/{uid}/evidence/{evidenceId}
users/{uid}/sessions/{sessionId}
users/{uid}/dailyLogs/{yyyy-mm-dd}
users/{uid}/assessments/{assessmentId}
users/{uid}/scenarios/{scenarioId}
users/{uid}/curriculum/{dayOrDate}
users/{uid}/state/summary
users/{uid}/idempotency/{key}
```

`state/summary` is a compact fast-read cache.

`evidence` should remain the durable record.

`itemProgress` is derived/cacheable state.

---

# 16. Language Item Shape

Conceptually:

```ts
{
  type: "lexeme" | "chunk" | "grammar";
  korean: string;
  english: string;
  tags: string[];
  difficulty: number;
  importance: number;
  conferenceRelevance: number;
}
```

Useful tags may include:

```text
general
repair
small-talk
university
research
professor
iw-fcv
computer-vision
ls-face
travel
food
grammar-core
```

---

# 17. Item Progress Shape

Conceptually:

```ts
{
  itemId: string;
  receptiveMastery: number;
  productiveMastery: number;
  automaticity: number;
  stage: MasteryStage;

  encounterCount: number;
  recognitionCount: number;
  recallCount: number;
  spontaneousProductionCount: number;

  spontaneousProductionDates: string[];
  consecutiveSuccesses: number;

  dueAt?: Timestamp;
  lastEvidenceAt?: Timestamp;
}
```

The exact field names can evolve, but the conceptual separation should remain.

---

# 18. Review Scheduling

Suggested base intervals:

| Stage | Base interval |
|---|---:|
| Encountered | 1 day |
| Recognizable | 2 days |
| Recallable | 4 days |
| Productive | 7 days |
| Automatic | 14 days |

Rules:

- failures return soon
- repeated success can expand interval
- cap long intervals during the 40-day mission
- conference-critical items should recur more often
- a large receptive/productive gap should trigger speaking/retrieval instead of more recognition
- automatic items should increasingly appear inside fluency/scenario work

The app does not need to perfectly clone Anki/FSRS to be useful.

---

# 19. MCP Purpose

The MCP exists so ChatGPT can:

1. understand the latest learner state
2. decide what to teach
3. inspect weaknesses
4. see due items
5. inspect recent conversations
6. record learning sessions
7. record evidence
8. record milestone assessments
9. update useful learning content

The MCP should **not** expose raw unrestricted Firestore CRUD.

Keep tool semantics narrow and domain-specific.

---

# 20. Core MCP Read Tools

**Contract status:** Current 24-tool MCP contract after the live
coaching-system upgrade. Six compact lifecycle primitives are the preferred
path for a normal ChatGPT session; the mature 18-tool surface remains for
compatibility and specialized work. Earlier revisions named `get_weakest_areas`
and singular `upsert_language_item`; those names are historical, not
compatibility targets.

Preferred live-coaching surface (6):

```text
start_coaching_session
get_active_session
record_coaching_turn
finish_coaching_session
get_listening_drill
record_listening_attempt
```

This is intentionally not a second scoring system. The start packet is a
derived read model; a coaching turn records bounded observable evidence; and
finish records server-timed, multi-strand session facts plus optional
continuity. None accepts mastery, readiness, due state, or skill scores.

Current read surface (11):

```text
get_learning_snapshot
get_today_plan
get_skill_breakdown
get_due_items
get_item_progress
search_language_items
get_recent_sessions
get_milestone_progress
get_conference_context
get_active_session
get_listening_drill
```

`get_weakest_areas` is intentionally deprecated/removed. `get_learning_snapshot`
and `get_skill_breakdown` already return bounded evidence-derived weakest areas;
a separate tool would duplicate that information and expand the MCP surface.
Future agents must not flag its absence as missing functionality.

The most important one is:

```text
get_learning_snapshot
```

It should return enough data for ChatGPT to begin a lesson intelligently with one call.

Example:

```json
{
  "day": 11,
  "daysRemaining": 29,
  "readiness": 43,
  "skills": {
    "listening": 48,
    "speaking": 54,
    "productiveVocabulary": 61,
    "grammarChunks": 57,
    "automaticity": 41,
    "pronunciation": 78,
    "conference": 34
  },
  "weakest": [
    "conference",
    "automaticity",
    "listening"
  ],
  "dueItems": 39,
  "recentProblems": [
    "past tense retrieval",
    "subject/topic particles"
  ],
  "recentWins": [
    "self introduction",
    "follow-up questions"
  ],
  "today": {
    "input": 20,
    "study": 40,
    "output": 0,
    "fluency": 10
  }
}
```

Interpret every score alongside confidence. An unmeasured skill remains
`null`/unknown with zero confidence; it is not a measured zero or mastery.

---

# 21. Core MCP Write / Evidence Tools

Current write/evidence surface (13):

```text
record_learning_session
record_evidence
record_evidence_batch
record_review_results
record_conversation_assessment
record_boss_battle
upsert_language_items
complete_daily_activity
save_learning_note
start_coaching_session
record_coaching_turn
finish_coaching_session
record_listening_attempt
```

`upsert_language_items` supersedes singular `upsert_language_item`. Its bounded,
idempotent batch shape matches coaching turns that introduce several compact
mission-language items.

`record_evidence_batch` is canonical when one coaching turn yields several
observable events. It validates all item IDs first, commits the bounded batch
atomically, and rebuilds projections once. It preserves—rather than weakens—the
append-first evidence architecture.

For live coaching, prefer `record_coaching_turn` over an explicit
search → upsert → evidence-batch chain. It uses the same bounded canonical
resolver as `search_language_items` and `upsert_language_items`: Korean exact
forms, English aliases, existing aliases, and normalized grammar forms resolve
to one existing item; only a genuinely absent, compact mission item is created.
It records elicitation (`free` through `immediate_repeat`), support level,
context/load, self-correction, uncertainty/error category, forms, and latency
as facts. Shared domain logic—not MCP—weights those facts for progress and
automaticity.

Avoid tools like:

```text
set_mastery
set_readiness
set_skill_score
```

Those violate the evidence-first architecture.

---

# 22. MCP Write Requirements and Coaching Loop

Every MCP write should carry or derive:

```text
source
timestamp
sessionId when relevant
idempotencyKey
```

Idempotency is important because tool/network retries can duplicate writes.

AI writes should be auditable.

Preferred live ChatGPT MCP loop:

```text
start_coaching_session
→ use the packet's focus, next action, due summary, fragile items, envelope, scenarios, and pacing plan
→ record_coaching_turn for each bounded observed coaching turn
→ get_listening_drill → gist attempt → optional replay → detail attempt → optional shadowing
→ finish_coaching_session with observed multi-strand seconds and optional final checkpoint
```

The lifecycle server owns start/finish time. It reconciles incomplete valid
strand allocation to the natural session strand, rejects allocation beyond the
authoritative elapsed duration, and makes duration/completion/checkpoint writes
idempotent. A newer active checkpoint supersedes the older active checkpoint
for its coaching track while retaining history. Legacy micro-bursts may still
use `record_learning_session`, `record_evidence_batch`,
`complete_daily_activity`, and `save_learning_note`.

Evidence remains append-first. Notes and activity completion never set mastery,
readiness, skill scores, due state, or item progress directly. No arbitrary
Firestore CRUD, UID/path setters, or direct mastery/readiness/skill setters exist.

---

# 23. Authentication and Security

High-level rules:

- browser may use Firebase client credentials
- server-only Firebase Admin credentials must never ship to browser
- MCP server must authenticate requests
- MCP cannot accept arbitrary Firestore paths
- server code resolves the allowed user/UID
- service worker must never cache API/MCP responses or secrets
- user-derived/summary state may be server-owned where appropriate

For an early personal build, a strong development bearer secret can be used temporarily.

For a durable remote MCP, prefer proper standards-compliant authorization.

---

# 24. PWA Requirements

KR40 should be installable and mobile-first.

Important:

- works comfortably on phone
- fast open
- app-shell offline support
- core reference screens usable with weak connectivity
- no API/MCP response caching in service worker
- Firestore offline persistence may be used where appropriate
- desktop should remain clean, but phone is the primary design surface

---

# 25. App Scope Guard

Do not add these unless explicitly needed later:

- social feed
- public leaderboards
- friends system
- marketplace
- avatar economy
- coins/gems
- giant achievement catalog
- broad course-authoring CMS
- generic dictionary replacement
- unrelated AI chat wrapper

The app is a guided missile pointed at September 30, 2026.

Core verbs:

```text
learn
speak
measure
adapt
motivate
```

Anything not serving those is lower priority.

---

# 26. Expected Product Phases

## v0.1 — Foundation

- specs
- project scaffold
- PWA shell
- Firebase adapters
- Firestore rules/indexes
- domain types
- scoring utilities
- initial MCP endpoint/tools
- static dashboard shell

## v0.2 — Usable Personal Dashboard

- authentication
- real Firestore-backed Home
- daily logs
- language items
- review queue
- basic progress analytics
- editable conference context

## v0.3 — Adaptive Coach

- weakness aggregation
- Next Best Action engine
- conversation ingestion
- evidence extraction
- adaptive planning
- scenarios
- boss-battle recording
- summary recomputation

## v0.4 — Conference Pack

- professor scenarios
- LS-Face Korean pack
- networking scenarios
- conference vocabulary/chunks
- offline conference reference

## v1.0 — IW-FCV Ready

- reliable mobile UX
- hardened auth
- mature MCP
- exports/backups
- final simulator
- stable progress dashboard
- fully usable daily loop

---

# 27. Current Architecture Direction

Preferred:

```text
Next.js / React
TypeScript
Tailwind
Vercel
Firebase Auth
Firestore
Firebase Admin SDK server-side
MCP endpoint hosted with the web app
```

The important decision is not framework purity.

The important decision is:

> PWA and ChatGPT share the same learning state and the same domain rules.

---

# 28. Future ChatGPT Operating Rules

When a future ChatGPT session works on KR40:

1. Read this file and the study-plan source first.
2. Preserve Firestore as the shared persisted state.
3. Preserve evidence-first scoring.
4. Do not create separate PWA and MCP notions of mastery.
5. Do not let AI directly assign readiness/mastery.
6. Prefer compact domain-specific MCP tools.
7. Keep mobile UX primary.
8. Keep Home simple.
9. Preserve the Four Strands.
10. Optimize for productive conversational ability.
11. After Day 20, prioritize conference/research features.
12. Do not scope-creep into generic language-platform features.
13. If implementation details conflict with the product mission, the product mission wins.
14. If live learner data is available through MCP, read it before generating a daily plan.
15. Treat the current 40-day plan as mission-critical, not merely inspirational UI text.

---

# 29. Relationship to the Study Plan

This app exists to operationalize the Korean study plan.

The app should make these things visible and actionable:

```text
What do I know?
What can I actually say?
What am I forgetting?
What am I avoiding?
Which strand is neglected?
Which conference scenario is weak?
What should I practice next?
Am I getting closer to useful Korean?
```

If a proposed feature does not improve one of those answers, it is probably not essential.

---

# 30. Product Success Definition

KR40 succeeds if it helps Kyle arrive at IW-FCV with better usable Korean than he would have achieved through unstructured study.

The strongest proof is not a high app score.

It is:

- longer Korean conversations
- fewer English escapes
- faster responses
- more successful repairs
- more spontaneous productive language
- better listening
- stronger professor/research conversations
- visible confidence grounded in evidence

The software is there to support the conversation.

The conversation is the real product.
