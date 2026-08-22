import assert from "node:assert/strict";
import test from "node:test";

import {
  recordEvidenceSchema,
  recordLearningSessionSchema,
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
  assert.equal(recordEvidenceSchema.safeParse({
    ...observation,
    mastery: 80,
  }).success, false);
  assert.equal(recordEvidenceSchema.safeParse({
    ...observation,
    result: "failure",
  }).success, false);
});
