import assert from "node:assert/strict";
import test from "node:test";

import {
  EvidenceSource,
  EvidenceType,
  FourStrand,
  MasteryStage,
  deriveLearnerSummary,
  deriveAdaptiveDailyPlan,
  deriveNextBestAction,
  deriveSevenDayMomentum,
  emptyItemProgress,
  type Evidence,
  type ItemProgress,
  type LearningItem,
  type LearningSession,
  type CurriculumPlan,
} from "../../src/domain";

function session(
  id: string,
  strand: "input" | "study" | "output" | "fluency",
  date: string,
  durationSec = 600,
): LearningSession {
  return {
    id,
    type: "conversation",
    source: EvidenceSource.SYSTEM,
    strand,
    startedAt: date,
    metrics: { durationSec },
  };
}

function item(
  id: string,
  type: LearningItem["type"],
  tags: string[] = [],
  conferenceRelevance = 0,
): LearningItem {
  return {
    id,
    type,
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags,
    difficulty: 0.4,
    importance: conferenceRelevance > 0 ? 0.9 : 0.5,
    conferenceRelevance,
  };
}

function evidence(
  id: string,
  type: EvidenceType,
  extra: Partial<Evidence> = {},
): Evidence {
  return {
    id,
    type,
    source: EvidenceSource.CHATGPT_MCP,
    createdAt: "2026-08-22T02:00:00Z",
    ...extra,
  };
}

test("projection keeps unobserved skills unknown and exposes confidence", () => {
  const summary = deriveLearnerSummary({
    sessions: [session("s1", FourStrand.OUTPUT, "2026-08-22T01:00:00Z")],
    evidence: [],
    itemProgress: [],
    asOf: "2026-08-22T01:00:00Z",
  });
  assert.equal(summary.skillRecords.listening.known, false);
  assert.equal(summary.skillRecords.listening.score, null);
  assert.equal(summary.readinessKnown, false);
  assert.equal(summary.evidenceCount, 0);
  assert.equal(summary.sessionCount, 1);
  assert.equal(summary.momentum.learningMinutes, 10);
});

test("momentum uses explicit 45/35/20 weighting", () => {
  const sessions = [
    session("i", "input", "2026-08-22T01:00:00Z"),
    session("s", "study", "2026-08-23T01:00:00Z"),
    session("o", "output", "2026-08-24T01:00:00Z"),
    session("f", "fluency", "2026-08-25T01:00:00Z"),
  ];
  const momentum = deriveSevenDayMomentum({ sessions, asOf: "2026-08-25T01:00:00Z" });
  assert.deepEqual(momentum.components.weights, {
    consistency: 0.45,
    volume: 0.35,
    balance: 0.2,
  });
  assert.equal(momentum.consistencyDays, 4);
  assert.equal(momentum.learningMinutes, 40);
  assert.equal(momentum.byStrand.input, 10);
});

test("evidence creates deterministic skill records and recent signals", () => {
  const evidence: Evidence = {
    id: "e1",
    type: EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    skill: "speaking",
    source: EvidenceSource.CHATGPT_MCP,
    createdAt: "2026-08-22T02:00:00Z",
    confidence: 0.8,
  };
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence],
    itemProgress: [
      {
        ...emptyItemProgress("x"),
        stage: MasteryStage.PRODUCTIVE,
        itemId: "x",
      },
    ],
    asOf: "2026-08-22T02:00:00Z",
  });
  assert.equal(summary.skillRecords.speaking.known, true);
  assert.equal(summary.skillRecords.speaking.successfulEvidenceCount, 1);
  assert.equal(summary.productiveCounts.productive, 1);
  assert.match(summary.recentWins[0], /spontaneous production success/);
  assert.equal(summary.nextBestAction.explanation !== undefined, true);
});

test("next action has stable explanation and does not recommend study for neglected output", () => {
  const records = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    itemProgress: [],
    asOf: "2026-08-22T00:00:00Z",
  }).skillRecords;
  const action = deriveNextBestAction({
    dueItems: 0,
    weakest: [],
    skillRecords: records,
    today: { input: 40, study: 40, output: 0, fluency: 40 },
    missionDay: 1,
  });
  assert.equal(action.strand, "output");
  assert.ok(action.explanation);
});

test("semantic evidence does not let recognition claim productive vocabulary", () => {
  const summary = deriveLearnerSummary({
    sessions: [],
    items: [item("lexeme-1", "lexeme")],
    evidence: [evidence("recognition-1", EvidenceType.RECOGNITION_SUCCESS, {
      itemId: "lexeme-1",
      // A caller hint cannot override the evidence type.
      skill: "productiveVocabulary",
    })],
    asOf: "2026-08-22T03:00:00Z",
  });
  assert.equal(summary.skillRecords.listening.known, true);
  assert.equal(summary.skillRecords.productiveVocabulary.known, false);
  assert.equal(summary.skillRecords.productiveVocabulary.score, null);
});

test("prompted recall and spontaneous production map to productive skills by item type", () => {
  const summary = deriveLearnerSummary({
    sessions: [],
    items: [item("lexeme-1", "lexeme"), item("grammar-1", "grammar")],
    evidence: [
      evidence("recall-1", EvidenceType.PROMPTED_RECALL_SUCCESS, { itemId: "lexeme-1" }),
      evidence("production-1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
        itemId: "grammar-1",
      }),
    ],
    asOf: "2026-08-22T03:00:00Z",
  });
  assert.equal(summary.skillRecords.productiveVocabulary.known, true);
  assert.equal(summary.skillRecords.grammarChunks.known, true);
  assert.equal(summary.skillRecords.speaking.known, true);
});

test("pronunciation stays unknown unless production is explicitly tagged compatible", () => {
  const ordinary = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence("production-1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
      skill: "pronunciation",
    })],
    asOf: "2026-08-22T03:00:00Z",
  });
  assert.equal(ordinary.skillRecords.pronunciation.known, false);

  const tagged = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence("production-2", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
      skill: "pronunciation",
      metadata: { pronunciationCompatible: true },
    })],
    asOf: "2026-08-22T03:00:00Z",
  });
  assert.equal(tagged.skillRecords.pronunciation.known, true);
});

test("zero-confidence evidence remains unknown instead of becoming a precise zero", () => {
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence("uncertain-1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
      skill: "speaking",
      confidence: 0,
    })],
    asOf: "2026-08-22T03:00:00Z",
  });
  assert.equal(summary.skillRecords.speaking.known, false);
  assert.equal(summary.skillRecords.speaking.score, null);
});

test("readiness keeps full mission denominator and marks one event uncertain", () => {
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence("production-1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
      skill: "speaking",
      confidence: 1,
    })],
    asOf: "2026-08-22T03:00:00Z",
  });
  assert.ok(summary.readiness <= 25);
  assert.equal(summary.readinessKnown, false);
  assert.equal(summary.skillRecords.listening.score, null);
});

test("narrow item practice cannot present as broad skill proficiency", () => {
  const practicedChunk = item("conference-chunk", "chunk", ["conference"], 1);
  const summary = deriveLearnerSummary({
    sessions: [],
    items: [practicedChunk],
    evidence: [evidence("production-1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
      itemId: practicedChunk.id,
      confidence: 1,
    })],
    asOf: "2026-08-22T03:00:00Z",
  });

  for (const skill of ["speaking", "productiveVocabulary", "grammarChunks", "conference"] as const) {
    assert.ok((summary.skillRecords[skill].score ?? 100) > 0);
    assert.ok((summary.skillRecords[skill].score ?? 100) < 10);
  }
  assert.ok(summary.readiness > 0);
  assert.ok(summary.readiness < 5);
});

test("formal assessment evidence carries more proficiency reach than a practice event", () => {
  const practiceEvent = evidence("practice", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, {
    skill: "speaking",
    confidence: 1,
  });
  const assessmentEvent = { ...practiceEvent, id: "assessment", source: EvidenceSource.ASSESSMENT };
  const practice = deriveLearnerSummary({ sessions: [], evidence: [practiceEvent], asOf: practiceEvent.createdAt });
  const assessment = deriveLearnerSummary({ sessions: [], evidence: [assessmentEvent], asOf: assessmentEvent.createdAt });

  assert.ok((assessment.skillRecords.speaking.score ?? 0) > (practice.skillRecords.speaking.score ?? 0));
});

test("due review yields to neglected output and receptive/productive gap", () => {
  const due = item("due-1", "lexeme");
  const dueProgress: ItemProgress = {
    ...emptyItemProgress(due.id),
    itemId: due.id,
    dueAt: "2026-08-22T01:00:00Z",
    receptiveMastery: 0.9,
    productiveMastery: 0.1,
  };
  const records = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    itemProgress: [dueProgress],
    asOf: "2026-08-22T03:00:00Z",
  }).skillRecords;
  const action = deriveNextBestAction({
    dueItems: 1,
    dueItemIds: [due.id],
    itemProgress: [dueProgress],
    items: [due],
    weakest: [],
    skillRecords: records,
    today: { input: 40, study: 40, output: 0, fluency: 40 },
    missionDay: 1,
  });
  assert.equal(action.strand, "output");
  assert.notEqual(action.type, "review");
  assert.ok(action.signals?.includes("output-neglected"));
  assert.ok(action.signals?.includes("receptive-productive-gap"));
});

test("Days 36-40 force simulation/fluency over generic due study", () => {
  const records = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    itemProgress: [],
    asOf: "2026-09-26T00:00:00Z",
  }).skillRecords;
  const action = deriveNextBestAction({
    dueItems: 3,
    weakest: [],
    skillRecords: records,
    today: { input: 40, study: 40, output: 40, fluency: 0 },
    missionDay: 36,
  });
  assert.equal(action.strand, "fluency");
  assert.equal(action.type, "scenario");
  assert.ok(action.signals?.includes("simulation-priority"));
});

test("after Day 20 mission-critical due items rise as conference retrieval", () => {
  const critical = item("conference-1", "chunk", ["conference", "professor"], 0.95);
  const progress: ItemProgress = {
    ...emptyItemProgress(critical.id),
    itemId: critical.id,
    dueAt: "2026-09-12T01:00:00Z",
  };
  const records = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    itemProgress: [progress],
    asOf: "2026-09-12T03:00:00Z",
  }).skillRecords;
  const action = deriveNextBestAction({
    dueItems: 1,
    dueItemIds: [critical.id],
    itemProgress: [progress],
    items: [critical],
    weakest: [],
    skillRecords: records,
    today: { input: 40, study: 40, output: 40, fluency: 40 },
    missionDay: 22,
  });
  assert.equal(action.strand, "output");
  assert.equal(action.type, "scenario");
  assert.ok(action.signals?.includes("mission-critical-due"));
});

test("adaptive plan preserves Four-Strands floors, queues productive due items, and replays identically", () => {
  const critical = item("conference-1", "chunk", ["conference", "research"], 1);
  const dueProgress: ItemProgress = {
    ...emptyItemProgress(critical.id),
    itemId: critical.id,
    dueAt: "2026-09-12T01:00:00Z",
    receptiveMastery: 0.9,
    productiveMastery: 0.1,
  };
  const basePlan: CurriculumPlan = {
    id: "day-22-conference",
    date: "2026-09-12",
    missionDay: 22,
    focus: ["conference interaction"],
    activities: [
      { id: "input", type: "input", strand: "input", title: "Input", targetMinutes: 40, minimumMinutes: 10 },
      { id: "study", type: "study", strand: "study", title: "Study", targetMinutes: 40, minimumMinutes: 10 },
      { id: "output", type: "output", strand: "output", title: "Output", targetMinutes: 40, minimumMinutes: 10 },
      { id: "fluency", type: "fluency", strand: "fluency", title: "Fluency", targetMinutes: 40, minimumMinutes: 10 },
    ],
  };
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    itemProgress: [dueProgress],
    items: [critical],
    asOf: "2026-09-12T03:00:00Z",
  });
  const input = {
    basePlan,
    asOf: "2026-09-12T03:00:00Z",
    skillRecords: summary.skillRecords,
    itemProgress: [dueProgress],
    items: [critical],
    today: { input: 40, study: 40, output: 40, fluency: 40 },
    recentEvidence: [evidence("failure-1", EvidenceType.PRODUCTION_ERROR, { itemId: critical.id })],
    nextBoss: { daysUntil: 2, assessmentId: "boss-1" },
  } as const;
  const first = deriveAdaptiveDailyPlan(input);
  const second = deriveAdaptiveDailyPlan(input);
  assert.deepEqual(first, second);
  assert.equal(first.activities.length, 4);
  assert.deepEqual(first.activities.map((activity) => activity.targetMinutes), [40, 40, 40, 40]);
  assert.deepEqual(first.activities.map((activity) => activity.minimumMinutes), [10, 10, 10, 10]);
  assert.deepEqual(first.productiveReviewItemIds, [critical.id]);
  assert.equal(first.nextBestAction?.strand, "output");
  assert.ok(first.adaptiveSignals?.includes("conference-priority"));
  assert.ok(first.stretch);

  // Replaying persisted adaptive output as next rebuild's base plan must not
  // grow the same audit signals forever.
  const replay = deriveAdaptiveDailyPlan({ ...input, basePlan: first });
  const replayAgain = deriveAdaptiveDailyPlan({ ...input, basePlan: replay });
  assert.deepEqual(replay, first);
  assert.deepEqual(replayAgain, replay);
  for (const activity of replay.activities) {
    assert.equal(new Set(activity.signals ?? []).size, (activity.signals ?? []).length);
  }
});
