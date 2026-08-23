import assert from "node:assert/strict";
import test from "node:test";

import {
  getDueItemsSchema,
  getLearningSnapshotSchema,
  recordBossBattleSchema,
  recordConversationAssessmentSchema,
  recordEvidenceSchema,
  recordEvidenceBatchSchema,
  recordLearningSessionSchema,
  recordReviewResultsSchema,
  searchLanguageItemsSchema,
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
