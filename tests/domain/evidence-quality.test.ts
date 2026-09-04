import assert from "node:assert/strict";
import test from "node:test";

import {
  EvidenceContext,
  EvidenceErrorCategory,
  EvidenceElicitation,
  EvidenceSource,
  EvidenceType,
  deriveFragileItems,
  deriveItemProgress,
  deriveLearnerSummary,
  emptyItemProgress,
  evidenceOutcomeFor,
  evidenceStrengthFor,
  type Evidence,
  type LearningItem,
} from "../../src/domain";

const item: LearningItem = {
  id: "drink",
  type: "lexeme",
  korean: "마시다",
  english: "to drink",
  tags: ["everyday"],
  difficulty: 0.2,
  importance: 0.8,
  conferenceRelevance: 0,
};

function event(
  id: string,
  type: EvidenceType,
  createdAt: string,
  metadata: Evidence["metadata"] = {},
  extra: Partial<Evidence> = {},
): Evidence {
  return {
    id,
    itemId: item.id,
    type,
    source: EvidenceSource.CHATGPT_MCP,
    createdAt,
    metadata,
    ...extra,
  };
}

test("elicitation ordering makes cold production stronger than supported attempts", () => {
  const strengths = [
    EvidenceElicitation.FREE,
    EvidenceElicitation.SEMANTIC_PROMPT,
    EvidenceElicitation.TRANSLATION_PROMPT,
    EvidenceElicitation.PARTIAL_HINT,
    EvidenceElicitation.IMMEDIATE_REPEAT,
  ].map((elicitation, index) => evidenceStrengthFor(event(
    `strength-${index}`,
    EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    `2026-08-22T00:0${index}:00Z`,
    { elicitation },
  )));
  for (let index = 1; index < strengths.length; index += 1) {
    assert.ok(strengths[index - 1]! > strengths[index]!);
  }
  assert.equal(strengths[0], 1);
});

test("self-correction is weaker than cold production but records repair evidence", () => {
  const cold = deriveItemProgress(item.id, [event(
    "cold",
    EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    "2026-08-22T00:00:00Z",
  )]);
  const repaired = deriveItemProgress(item.id, [event(
    "repaired",
    EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    "2026-08-22T00:00:00Z",
    { selfCorrected: true, correctionLatencyMs: 2_000 },
  )]);
  assert.ok(repaired.productiveMastery < cold.productiveMastery);
  assert.ok(repaired.automaticity < cold.automaticity);
  assert.equal(repaired.selfCorrectionCount, 1);
  assert.equal(repaired.repairSuccessCount, 1);

  const correctedError = deriveItemProgress(item.id, [event(
    "corrected-error",
    EvidenceType.PRODUCTION_ERROR,
    "2026-08-22T00:00:00Z",
    { selfCorrected: true, errorCategory: EvidenceErrorCategory.MORPHOLOGY },
  )]);
  assert.equal(correctedError.selfCorrectionCount, 1);
  assert.equal(correctedError.repairSuccessCount, 1);
});

test("STT uncertainty is partial and less damaging than a confirmed production error", () => {
  const uncertain = event(
    "stt",
    EvidenceType.PRODUCTION_ERROR,
    "2026-08-22T00:00:00Z",
    { errorCategory: EvidenceErrorCategory.STT_UNCERTAIN, producedForm: "마시요", targetForm: "마셔요" },
  );
  const confirmed = event(
    "grammar",
    EvidenceType.PRODUCTION_ERROR,
    "2026-08-22T00:00:00Z",
    { errorCategory: EvidenceErrorCategory.MORPHOLOGY, producedForm: "마시요", targetForm: "마셔요" },
  );
  assert.equal(evidenceOutcomeFor(uncertain), "partial");
  assert.equal(evidenceOutcomeFor(confirmed), "failure");
  const uncertainProgress = deriveItemProgress(item.id, [
    event("success-u", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-21T00:00:00Z"),
    uncertain,
  ]);
  const confirmedProgress = deriveItemProgress(item.id, [
    event("success-c", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-21T00:00:00Z"),
    confirmed,
  ]);
  assert.ok(uncertainProgress.productiveMastery > confirmedProgress.productiveMastery);
  assert.equal(uncertainProgress.sttUncertainCount, 1);
  assert.equal(uncertainProgress.lastEvidenceResult, "partial");
});

test("fragile items emerge after known success breaks under a harder context", () => {
  const events = [
    event("s1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-22T00:00:00Z", {
      context: EvidenceContext.ISOLATED,
      elicitation: EvidenceElicitation.FREE,
    }),
    event("s2", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-22T00:01:00Z", {
      context: EvidenceContext.CONTROLLED_SENTENCE,
      elicitation: EvidenceElicitation.FREE,
    }),
    event("s3", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-22T00:02:00Z", {
      context: EvidenceContext.CONVERSATION,
      elicitation: EvidenceElicitation.FREE,
    }),
    event("failure", EvidenceType.PRODUCTION_ERROR, "2026-08-22T00:03:00Z", {
      context: EvidenceContext.FREE_NARRATION,
      errorCategory: EvidenceErrorCategory.MORPHOLOGY,
      producedForm: "마시고",
      targetForm: "마셔요",
    }),
  ];
  const fragile = deriveFragileItems({ evidence: events, items: [item] });
  assert.equal(fragile.length, 1);
  assert.equal(fragile[0]!.itemId, item.id);
  assert.equal(fragile[0]!.lastSuccessfulContext, EvidenceContext.CONVERSATION);
  assert.equal(fragile[0]!.recommendedContext, EvidenceContext.CONVERSATION);
  assert.match(fragile[0]!.reason, /conversation|free narration/i);
  assert.equal(fragile[0]!.latestFailure.producedForm, "마시고");
  assert.equal(fragile[0]!.latestFailure.errorCategory, EvidenceErrorCategory.MORPHOLOGY);
});

test("learner summary includes the bounded fragile projection", () => {
  const events = [
    event("summary-s1", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-22T00:00:00Z", {
      context: EvidenceContext.ISOLATED,
    }),
    event("summary-s2", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-22T00:01:00Z", {
      context: EvidenceContext.CONVERSATION,
    }),
    event("summary-f", EvidenceType.PRODUCTION_ERROR, "2026-08-22T00:02:00Z", {
      context: EvidenceContext.FREE_NARRATION,
      errorCategory: EvidenceErrorCategory.MORPHOLOGY,
    }),
  ];
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: events,
    items: [item],
    asOf: "2026-08-22T00:03:00Z",
  });
  assert.equal(summary.fragileItems?.[0]?.itemId, item.id);
});

test("STT uncertainty alone does not create a fragile item", () => {
  const progress = {
    ...emptyItemProgress(item.id),
    productiveMastery: 0.5,
    automaticity: 0.2,
  };
  const fragile = deriveFragileItems({
    evidence: [event(
      "uncertain-only",
      EvidenceType.PRODUCTION_ERROR,
      "2026-08-22T00:00:00Z",
      { context: EvidenceContext.FREE_NARRATION, errorCategory: EvidenceErrorCategory.STT_UNCERTAIN },
    )],
    itemProgress: [progress],
  });
  assert.deepEqual(fragile, []);
});
