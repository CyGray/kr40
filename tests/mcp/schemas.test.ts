import assert from "node:assert/strict";
import test from "node:test";

import {
  getDueItemsSchema,
  getLearningSnapshotSchema,
  completeDailyActivitySchema,
  finishCoachingSessionSchema,
  getListeningDrillSchema,
  recordBossBattleSchema,
  recordCoachingTurnSchema,
  recordConversationAssessmentSchema,
  recordEvidenceSchema,
  recordEvidenceBatchSchema,
  recordListeningAttemptSchema,
  recordLearningSessionSchema,
  recordReviewResultsSchema,
  searchLanguageItemsSchema,
  saveLearningNoteSchema,
  startCoachingSessionSchema,
  upsertLanguageItemsSchema,
} from "../../src/mcp/schemas";

test("learning sessions require type and Four-Strands identity while metrics stay optional", () => {
  const parsed = recordLearningSessionSchema.parse({
    idempotencyKey: "session-2026-08-22-001",
    type: "conversation",
    strand: "output",
    durationSec: 600,
  });

  assert.equal(parsed.source, "chatgpt_mcp");
  assert.equal(parsed.type, "conversation");
  assert.equal(parsed.strand, "output");
  assert.equal(parsed.koreanRatio, undefined);
  assert.equal(recordLearningSessionSchema.safeParse({ ...parsed, timestamp: "2026-08-22T01:00:00.000Z" }).success, false);
  assert.equal(recordLearningSessionSchema.safeParse({
    idempotencyKey: "missing-contract",
    durationSec: 600,
  }).success, false);
});

test("conversation repair metrics cannot claim successes without attempts", () => {
  const result = recordLearningSessionSchema.safeParse({
    idempotencyKey: "bad-repair-metrics",
    type: "conversation",
    strand: "output",
    durationSec: 600,
    successfulRepairs: 1,
  });

  assert.equal(result.success, false);
});

test("evidence accepts observations but rejects direct derived-score mutation", () => {
  const observation = recordEvidenceSchema.parse({
    idempotencyKey: "evidence-2026-08-22-001",
    itemId: "research-interest",
    skill: "speaking",
    type: "spontaneous_production_success",
  });

  assert.equal(observation.source, "chatgpt_mcp");
  assert.equal(observation.result, undefined);
  assert.equal(recordEvidenceSchema.safeParse({ ...observation, timestamp: "2026-08-22T01:00:00.000Z" }).success, false);
  assert.equal(recordEvidenceSchema.safeParse({
    ...observation,
    mastery: 80,
  }).success, false);
  assert.equal(recordEvidenceSchema.safeParse({
    ...observation,
    result: "failure",
  }).success, false);
});

test("evidence batch is strict, bounded, and evidence-only", () => {
  const valid = {
    idempotencyKey: "evidence-batch-2026-08-22-001",
    items: [{
      itemId: "research-interest",
      skill: "speaking",
      type: "spontaneous_production_success",
      confidence: 0.9,
    }],
  } as const;
  assert.equal(recordEvidenceBatchSchema.safeParse(valid).success, true);
  assert.equal(recordEvidenceBatchSchema.safeParse({
    ...valid,
    items: Array.from({ length: 51 }, () => valid.items[0]),
  }).success, false);
  assert.equal(recordEvidenceBatchSchema.safeParse({
    ...valid,
    source: "pwa",
  }).success, false);
  assert.equal(recordEvidenceBatchSchema.safeParse({
    ...valid,
    timestamp: "2026-08-22T01:00:00.000Z",
  }).success, false);
  assert.equal(recordEvidenceBatchSchema.safeParse({
    ...valid,
    readiness: 100,
  }).success, false);
  assert.equal(recordEvidenceBatchSchema.safeParse({
    ...valid,
    items: [{ ...valid.items[0], result: "failure" }],
  }).success, false);
});

test("coach reads stay narrow and due query is current-only and bounded", () => {
  assert.equal(getDueItemsSchema.safeParse({ limit: 50 }).success, true);
  assert.equal(getDueItemsSchema.safeParse({ asOf: "2026-08-22T01:00:00+00:00" }).success, false);
  assert.equal(getDueItemsSchema.safeParse({ limit: 101 }).success, false);
  assert.equal(searchLanguageItemsSchema.safeParse({ query: "연구", type: "chunk" }).success, true);
  assert.equal(searchLanguageItemsSchema.safeParse({ query: "research", firestorePath: "users/x" }).success, false);
});

test("catalog, checkpoint, and completion writes stay bounded and domain-specific", () => {
  assert.equal(upsertLanguageItemsSchema.safeParse({
    idempotencyKey: "catalog-001",
    items: [{
      type: "lexeme",
      korean: "공부하다",
      english: "to study",
      aliases: ["공부", "공부해요"],
      tags: ["foundation"],
      difficulty: 0.2,
      importance: 0.9,
      conferenceRelevance: 0.7,
    }],
  }).success, true);
  assert.equal(upsertLanguageItemsSchema.safeParse({
    idempotencyKey: "catalog-002",
    items: Array.from({ length: 21 }, () => ({
      type: "lexeme",
      korean: "공부하다",
      english: "to study",
      tags: ["foundation"],
      difficulty: 0.2,
      importance: 0.9,
      conferenceRelevance: 0.7,
    })),
  }).success, false);
  assert.equal(upsertLanguageItemsSchema.safeParse({
    idempotencyKey: "catalog-003",
    items: [],
    path: "users/other/languageItems",
  }).success, false);

  assert.equal(saveLearningNoteSchema.safeParse({
    idempotencyKey: "checkpoint-001",
    noteId: "day1-burst4",
    category: "checkpoint",
    checkpoint: {
      activity: "Day 1 Burst 4 retrieval",
      introducedItemIds: ["foundation-major"],
      pendingItemIds: ["foundation-major"],
      nextAction: "Attempt the pending retrieval prompts.",
      sessionId: "day1-burst4-session",
      status: "active",
    },
  }).success, true);
  assert.equal(saveLearningNoteSchema.safeParse({
    idempotencyKey: "checkpoint-002",
    category: "checkpoint",
    text: "not enough without checkpoint details",
  }).success, false);
  assert.equal(saveLearningNoteSchema.safeParse({
    idempotencyKey: "note-001",
    category: "coaching_observation",
    text: "Kyle needed one repeat before producing the chunk.",
    readiness: 100,
  }).success, false);

  assert.equal(completeDailyActivitySchema.safeParse({
    idempotencyKey: "activity-001",
    activityId: "day-01-output",
    sessionId: "day1-output-burst",
  }).success, true);
  assert.equal(completeDailyActivitySchema.safeParse({
    idempotencyKey: "activity-legacy-day1",
    activityId: "day1-output",
  }).success, true);
  assert.equal(completeDailyActivitySchema.safeParse({
    idempotencyKey: "activity-002",
    activityId: "day-41-output",
  }).success, false);
});

test("review batch and assessment schemas reject direct derived-state fields", () => {
  const review = recordReviewResultsSchema.safeParse({
    idempotencyKey: "review-batch-001",
    items: [{
      itemId: "day1-research",
      skill: "speaking",
      type: "spontaneous_production_success",
    }],
  });
  assert.equal(review.success, true);
  assert.equal(recordReviewResultsSchema.safeParse({
    ...review.data,
    mastery: 80,
  }).success, false);
  assert.equal(recordReviewResultsSchema.safeParse({
    ...review.data,
    timestamp: "2026-08-22T01:00:00.000Z",
  }).success, false);

  const assessment = {
    idempotencyKey: "assessment-001",
    type: "professor_conversation",
    scores: { comprehension: 80, repairAbility: 70 },
    metrics: { durationSec: 600, repairAttempts: 2, successfulRepairs: 1 },
  } as const;
  assert.equal(recordConversationAssessmentSchema.safeParse(assessment).success, true);
  assert.equal(recordConversationAssessmentSchema.safeParse({
    ...assessment,
    timestamp: "2026-08-22T01:00:00.000Z",
  }).success, false);
  assert.equal(recordBossBattleSchema.safeParse({ ...assessment, readiness: 90 }).success, false);
  assert.equal(recordConversationAssessmentSchema.safeParse({
    ...assessment,
    metrics: { durationSec: 600, successfulRepairs: 2 },
  }).success, false);
  assert.equal(recordConversationAssessmentSchema.safeParse({
    idempotencyKey: "baseline-marker-001",
    type: "baseline",
    scores: {},
  }).success, true);
  assert.equal(recordConversationAssessmentSchema.safeParse({
    idempotencyKey: "unscored-conversation-001",
    type: "guided_conversation",
    scores: {},
  }).success, false);
});

test("MCP schemas reject arbitrary UID/path/source fields and malformed identifiers", () => {
  assert.equal(getLearningSnapshotSchema.safeParse({ date: "2026-02-30" }).success, false);
  assert.equal(getLearningSnapshotSchema.safeParse({ uid: "other-user" }).success, false);
  assert.equal(recordLearningSessionSchema.safeParse({
    idempotencyKey: "../secret",
    type: "conversation",
    strand: "output",
    durationSec: 60,
    source: "pwa",
  }).success, false);
  assert.equal(recordEvidenceSchema.safeParse({
    idempotencyKey: "mcp-evidence-identity",
    itemId: "users/other-user/languageItems/secret",
    skill: "speaking",
    type: "spontaneous_production_success",
    source: "pwa",
    uid: "other-user",
    path: "users/other-user/evidence/secret",
  }).success, false);
  assert.equal(recordReviewResultsSchema.safeParse({
    idempotencyKey: "mcp-review-identity",
    source: "pwa",
    items: [{ itemId: "day1-research", skill: "speaking", type: "production_error" }],
    readiness: 100,
  }).success, false);
  assert.equal(recordBossBattleSchema.safeParse({
    idempotencyKey: "mcp-boss-identity",
    type: "final_simulation",
    source: "chatgpt_mcp",
    scores: { comprehension: 80 },
    mastery: 1,
  }).success, false);
});

test("coaching lifecycle schemas accept observable controls but reject caller duration and derived state", () => {
  const start = startCoachingSessionSchema.parse({
    idempotencyKey: "coach-start-001",
    targetDurationSec: 3_600,
    mode: "mixed",
    goals: ["Speak freely about research."],
  });
  assert.equal(start.mode, "mixed");
  assert.equal(start.targetDurationSec, 3_600);
  assert.equal(startCoachingSessionSchema.safeParse({ ...start, timestamp: "2026-08-22T00:00:00.000Z" }).success, false);

  const finish = finishCoachingSessionSchema.parse({
    idempotencyKey: "coach-finish-001",
    sessionId: "coach-session-001",
    strandSeconds: { input: 600, study: 900, output: 1_500, fluency: 600 },
    metrics: { koreanRatio: 0.55, englishEscapes: 2, repairAttempts: 1, successfulRepairs: 1 },
  });
  assert.equal(finish.strandSeconds.output, 1_500);
  assert.equal(finishCoachingSessionSchema.safeParse({ ...finish, durationSec: 3_600 }).success, false);
  // An interrupted session can legitimately have no attributable strand time;
  // the server reconciles any observed elapsed duration without trusting a
  // caller-provided total.
  assert.equal(finishCoachingSessionSchema.safeParse({
    ...finish,
    outcome: "interrupted",
    strandSeconds: { input: 0, study: 0, output: 0, fluency: 0 },
  }).success, true);
  assert.equal(finishCoachingSessionSchema.safeParse({ ...finish, readiness: 100 }).success, false);
});

test("coaching turns retain observable elicitation context without accepting scores", () => {
  const turn = recordCoachingTurnSchema.parse({
    idempotencyKey: "coach-turn-001",
    sessionId: "coach-session-001",
    turnId: "turn-001",
    observations: [{
      item: { type: "lexeme", korean: "마시다", english: "to drink" },
      evidence: {
        type: "production_error",
        elicitation: "free",
        supportLevel: 0,
        context: "free_narration",
        errorCategory: "morphology",
        producedForm: "마고",
        targetForm: "마시고",
        selfCorrected: true,
        correctionLatencyMs: 1_200,
      },
    }],
    metrics: { responseLatencyMs: 1_400, koreanRatio: 0.62, englishEscapes: 1 },
  });
  assert.equal(turn.observations[0]?.evidence.elicitation, "free");
  assert.equal(recordCoachingTurnSchema.safeParse({
    ...turn,
    observations: [{
      item: { type: "lexeme", korean: "마시다" },
      evidence: { type: "production_error", errorCategory: "stt_uncertain", correctionLatencyMs: 20 },
    }],
  }).success, false);
  assert.equal(recordCoachingTurnSchema.safeParse({ ...turn, mastery: 1 }).success, false);
});

test("listening schemas keep transcript-gated sequence bounded", () => {
  assert.equal(getListeningDrillSchema.safeParse({ sessionId: "coach-session-001", targetDurationSec: 300 }).success, true);
  assert.equal(getListeningDrillSchema.safeParse({ transcript: "do not leak" }).success, false);
  assert.equal(recordListeningAttemptSchema.safeParse({
    idempotencyKey: "listen-gist-001",
    drillId: "listen-drill-001",
    phase: "gist",
    correct: true,
    replayCount: 1,
  }).success, true);
  assert.equal(recordListeningAttemptSchema.safeParse({
    idempotencyKey: "listen-shadow-001",
    drillId: "listen-drill-001",
    phase: "shadowing",
  }).success, false);
  assert.equal(recordListeningAttemptSchema.safeParse({
    idempotencyKey: "listen-detail-001",
    drillId: "listen-drill-001",
    phase: "detail",
    transcript: "do not leak",
  }).success, false);
});
