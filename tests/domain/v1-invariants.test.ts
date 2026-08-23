import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveAdaptiveDailyPlan,
  deriveLearnerSummary,
  deriveSevenDayMomentum,
} from "../../src/domain";
import { emptyItemProgress } from "../../src/domain/mastery";
import type {
  CurriculumPlan,
  LearningItem,
  LearningSession,
  SkillRecords,
} from "../../src/domain/types";

const STRANDS = ["input", "study", "output", "fluency"] as const;
const SKILLS = [
  "listening",
  "speaking",
  "productiveVocabulary",
  "grammarChunks",
  "automaticity",
  "pronunciation",
  "conference",
] as const;

function skillRecords(): SkillRecords {
  return Object.fromEntries(SKILLS.map((skill) => [skill, {
    skill,
    score: 50,
    confidence: 1,
    evidenceCount: 2,
    sessionCount: 0,
    successfulEvidenceCount: 1,
    failedEvidenceCount: 0,
    known: true,
  }])) as SkillRecords;
}

function basePlan(missionDay = 10): CurriculumPlan {
  return {
    id: `day-${missionDay}`,
    date: "2026-08-31",
    missionDay,
    activities: STRANDS.map((strand) => ({
      id: `base-${strand}`,
      type: strand,
      strand,
      title: `${strand} base activity`,
      targetMinutes: 40,
      minimumMinutes: 10,
    })),
  };
}

function strandSessions(date = "2026-08-30"): LearningSession[] {
  return STRANDS.map((strand) => ({
    id: `minimum-${strand}`,
    type: strand,
    source: "pwa",
    strand,
    startedAt: `${date}T01:00:00.000Z`,
    metrics: { durationSec: 600 },
  }));
}

test("Minimum Day keeps four 10-minute floors and bounded momentum", () => {
  const sessions = strandSessions();
  const momentum = deriveSevenDayMomentum({
    sessions,
    asOf: "2026-08-30T04:00:00.000Z",
  });

  assert.deepEqual(momentum.byStrand, { input: 10, study: 10, output: 10, fluency: 10 });
  assert.equal(momentum.learningMinutes, 40);
  assert.equal(momentum.consistencyDays, 1);
  assert.equal(momentum.components.balance, 100);
  assert.ok(momentum.score >= 0 && momentum.score <= 100);

  const plan = deriveAdaptiveDailyPlan({
    basePlan: basePlan(),
    asOf: "2026-08-30T04:00:00.000Z",
    skillRecords: skillRecords(),
    mode: "minimum",
    today: { input: 0, study: 0, output: 0, fluency: 0 },
    recentSessions: sessions,
  });

  assert.equal(plan.mode, "minimum");
  assert.equal(plan.minimumDay, true);
  assert.equal(plan.totalTargetMinutes, 40);
  assert.deepEqual(plan.activities.map((activity) => activity.targetMinutes), [10, 10, 10, 10]);
  assert.ok(plan.activities.every((activity) => activity.minimumMinutes === 10));
  assert.ok(plan.adaptiveSignals?.includes("minimum-day"));
  assert.ok(!plan.adaptiveSignals?.includes("catch-up-320"));
});

test("Missed days preserve mission-critical retrieval without dumping catch-up debt", () => {
  const criticalItem: LearningItem = {
    id: "conference-critical",
    type: "chunk",
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags: ["conference", "research"],
    difficulty: 0.4,
    importance: 0.95,
    conferenceRelevance: 1,
  };
  const dueProgress = {
    ...emptyItemProgress(criticalItem.id),
    itemId: criticalItem.id,
    dueAt: "2026-08-31T00:00:00.000Z",
    receptiveMastery: 0.8,
    productiveMastery: 0.2,
    stage: "productive" as const,
  };

  const plan = deriveAdaptiveDailyPlan({
    basePlan: basePlan(11),
    asOf: "2026-09-01T04:00:00.000Z",
    missionDay: 11,
    skillRecords: skillRecords(),
    itemProgress: [dueProgress],
    items: [criticalItem],
    dueItemIds: [criticalItem.id],
    dueItems: 80,
    missedDays: 3,
    missedMinutes: 320,
    today: { input: 0, study: 0, output: 0, fluency: 0 },
  });

  assert.equal(plan.totalTargetMinutes, 160);
  assert.deepEqual(plan.activities.map((activity) => activity.targetMinutes), [40, 40, 40, 40]);
  assert.ok((plan.productiveReviewItemIds ?? []).length <= 20);
  assert.deepEqual(plan.productiveReviewItemIds, [criticalItem.id]);
  assert.ok(plan.adaptiveSignals?.includes("missed-day"));
  assert.ok(plan.adaptiveSignals?.includes("missed-minutes-capped"));
  assert.ok(!plan.adaptiveSignals?.includes("catch-up-320"));
  assert.equal(plan.nextBestAction?.strand, "output");
  assert.ok(plan.nextBestAction?.diagnostics?.candidateSummary.includes("candidate:conference-critical:eligible"));
});

test("Unobserved skills stay unknown instead of becoming false zeros", () => {
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    itemProgress: [],
    asOf: "2026-08-30T04:00:00.000Z",
  });

  for (const skill of SKILLS) {
    assert.equal(summary.skillRecords[skill].known, false, skill);
    assert.equal(summary.skillRecords[skill].score, null, skill);
    assert.equal(summary.skillRecords[skill].evidenceCount, 0, skill);
  }
  assert.equal(summary.readinessKnown, false);
  assert.equal(summary.readinessConfidence, 0);
  assert.deepEqual(summary.weakest, []);
});
