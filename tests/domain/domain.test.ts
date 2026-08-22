import test from "node:test";
import assert from "node:assert/strict";
import {
  EvidenceSource,
  EvidenceType,
  MasteryStage,
  calculateConferenceReadiness,
  deriveItemProgress,
  emptyItemProgress,
  missionDayAt,
  scheduleInitialReview,
  type Evidence,
  type ItemProgress,
  type LearningItem,
} from "../../src/domain/index";

const item: LearningItem = {
  id: "research-interest",
  type: "chunk",
  korean: "연구에 관심이 있어요",
  english: "I am interested in research",
  tags: ["research", "conference"],
  difficulty: 0.4,
  importance: 0.9,
  conferenceRelevance: 0.9,
};

function evidence(
  id: string,
  type: EvidenceType,
  createdAt: string,
  extra: Partial<Evidence> = {},
): Evidence {
  return {
    id,
    type,
    itemId: item.id,
    source: EvidenceSource.SYSTEM,
    createdAt,
    ...extra,
  };
}

test("mission day uses Asia/Manila date boundaries", () => {
  assert.equal(missionDayAt("2026-08-21T15:59:59.000Z"), 0);
  assert.equal(missionDayAt("2026-08-21T16:00:00.000Z"), 1);
  assert.equal(missionDayAt("2026-09-30T15:59:59.000Z"), 40);
  assert.equal(missionDayAt("2026-10-01T00:00:00.000Z"), 40);
});

test("evidence deterministically derives bounded mastery and stage", () => {
  const events = [
    evidence("1", EvidenceType.ENCOUNTER, "2026-08-22T01:00:00Z"),
    evidence("2", EvidenceType.RECOGNITION_SUCCESS, "2026-08-22T02:00:00Z"),
    evidence("3", EvidenceType.PROMPTED_RECALL_SUCCESS, "2026-08-22T03:00:00Z"),
    evidence("4", EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS, "2026-08-22T04:00:00Z"),
  ];
  const first = deriveItemProgress(item.id, events);
  const reordered = deriveItemProgress(item.id, [...events].reverse());
  assert.deepEqual(first, reordered);
  assert.equal(first.stage, MasteryStage.PRODUCTIVE);
  assert.ok(first.receptiveMastery >= 0 && first.receptiveMastery <= 1);
  assert.ok(first.productiveMastery >= 0 && first.productiveMastery <= 1);
  assert.ok(first.automaticity >= 0 && first.automaticity <= 1);
});

test("readiness applies centralized weighted skill scores", () => {
  assert.equal(
    calculateConferenceReadiness({
      speaking: 100,
      listening: 100,
      conference: 100,
      productiveVocabulary: 100,
      automaticity: 100,
      grammarChunks: 100,
      pronunciation: 100,
    }),
    100,
  );
  assert.equal(calculateConferenceReadiness({ speaking: 100 }), 25);
});

test("initial reviews cap to mission and recur faster for conference items", () => {
  const progress: ItemProgress = { ...emptyItemProgress(item.id), stage: MasteryStage.PRODUCTIVE };
  const review = scheduleInitialReview(item, progress, "2026-09-28T12:00:00+08:00");
  assert.equal(review.intervalDays, 2);
  assert.equal(review.dueDate, "2026-09-30");
  assert.equal(review.conferenceAdjusted, true);
});
