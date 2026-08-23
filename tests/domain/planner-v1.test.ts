import assert from "node:assert/strict";
import test from "node:test";

import {
  deriveAdaptiveDailyPlan,
  deriveNextBestAction,
  deriveRecentSignals,
} from "../../src/domain/planner";
import { emptyItemProgress } from "../../src/domain/mastery";
import type {
  CurriculumPlan,
  Evidence,
  LearningItem,
  SkillRecords,
} from "../../src/domain/types";
import { EvidenceSource, EvidenceType } from "../../src/domain/types";

const strands = ["input", "study", "output", "fluency"] as const;
const skills = [
  "listening",
  "speaking",
  "productiveVocabulary",
  "grammarChunks",
  "automaticity",
  "pronunciation",
  "conference",
] as const;

function records(): SkillRecords {
  return Object.fromEntries(skills.map((skill) => [skill, {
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

function basePlan(day = 22): CurriculumPlan {
  return {
    id: `day-${day}`,
    date: "2026-09-12",
    missionDay: day,
    activities: strands.map((strand) => ({
      id: strand,
      type: strand,
      strand,
      title: `${strand} base`,
      targetMinutes: 40,
      minimumMinutes: 10,
    })),
  };
}

const balanced = { input: 40, study: 40, output: 40, fluency: 40 };

test("neglected output wins and exposes structured diagnostics", () => {
  const action = deriveNextBestAction({
    dueItems: 8,
    weakest: [],
    skillRecords: records(),
    today: { input: 40, study: 40, output: 0, fluency: 40 },
    missionDay: 1,
  });
  assert.equal(action.strand, "output");
  assert.equal(action.diagnostics?.priority, action.priority);
  assert.ok(action.diagnostics?.reasons.length);
  assert.ok(action.diagnostics?.sourceSignals.includes("output-neglected"));
  assert.ok(action.diagnostics?.candidateSummary.some((entry) => entry.startsWith("candidate:")));
});

test("missed days never become 320-minute catch-up", () => {
  const plan = deriveAdaptiveDailyPlan({
    basePlan: basePlan(10),
    asOf: "2026-08-31T00:00:00Z",
    skillRecords: records(),
    today: { input: 0, study: 0, output: 0, fluency: 0 },
    missedDays: 2,
  });
  assert.equal(plan.totalTargetMinutes, 160);
  assert.deepEqual(plan.activities.map((activity) => activity.targetMinutes), [40, 40, 40, 40]);
  assert.ok(plan.adaptiveSignals?.includes("missed-day"));
  assert.ok(!plan.adaptiveSignals?.includes("catch-up-320"));
});

test("due pile is capped while mission targets stay bounded", () => {
  const dueItemIds = Array.from({ length: 60 }, (_, index) => `due-${String(index).padStart(2, "0")}`);
  const plan = deriveAdaptiveDailyPlan({
    basePlan: basePlan(),
    asOf: "2026-09-12T00:00:00Z",
    skillRecords: records(),
    dueItemIds,
    today: balanced,
  });
  assert.equal(plan.productiveReviewItemIds?.length, 20);
  assert.equal(plan.totalTargetMinutes, 160);
  assert.ok(plan.adaptiveSignals?.includes("review-cap"));
});

test("minimum mode selects four ten-minute activities", () => {
  const plan = deriveAdaptiveDailyPlan({
    basePlan: basePlan(),
    asOf: "2026-09-12T00:00:00Z",
    skillRecords: records(),
    mode: "minimum",
    today: { input: 0, study: 0, output: 0, fluency: 0 },
  });
  assert.equal(plan.mode, "minimum");
  assert.equal(plan.totalTargetMinutes, 40);
  assert.deepEqual(plan.activities.map((activity) => activity.targetMinutes), [10, 10, 10, 10]);
  assert.ok(plan.activities.every((activity) => activity.minimumMinutes === 10));
  assert.ok(plan.activities.every((activity) => activity.id !== activity.strand));
});

test("boss proximity and mission phases change recommendation", () => {
  const boss = deriveNextBestAction({
    dueItems: 0,
    weakest: [],
    skillRecords: records(),
    today: balanced,
    missionDay: 12,
    nextBoss: { daysUntil: 2, assessmentId: "boss-14" },
  });
  assert.equal(boss.id, "next-boss-simulation");
  assert.ok(boss.signals?.includes("boss-proximity"));

  const conference = deriveNextBestAction({
    dueItems: 0,
    weakest: [],
    skillRecords: records(),
    today: balanced,
    missionDay: 22,
    conferenceRelevance: 1,
  });
  assert.equal(conference.strand, "output");
  assert.ok(conference.signals?.includes("conference-priority"));
});

test("Days 36-40 preserve simulation priority", () => {
  const action = deriveNextBestAction({
    dueItems: 100,
    weakest: [],
    skillRecords: records(),
    today: balanced,
    missionDay: 36,
  });
  assert.equal(action.strand, "fluency");
  assert.ok(action.signals?.includes("simulation-priority"));
});

test("cooldown avoids exact loop but urgent mission action wins", () => {
  const action = deriveNextBestAction({
    dueItems: 0,
    weakest: [],
    skillRecords: records(),
    today: { input: 40, study: 40, output: 0, fluency: 40 },
    missionDay: 1,
    recentActivityIds: ["next-output-retrieval"],
  });
  assert.notEqual(action.id, "next-output-retrieval");
  assert.ok(action.signals?.includes("recommendation-cooldown"));

  const urgent = deriveNextBestAction({
    dueItems: 0,
    weakest: [],
    skillRecords: records(),
    today: balanced,
    missionDay: 36,
    recentActivityIds: ["next-final-conference-simulation"],
  });
  assert.equal(urgent.id, "next-final-conference-simulation");
});

test("adaptive replay is deterministic", () => {
  const item: LearningItem = {
    id: "conference-1",
    type: "chunk",
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags: ["conference"],
    difficulty: 0.4,
    importance: 0.9,
    conferenceRelevance: 1,
  };
  const progress = {
    ...emptyItemProgress(item.id),
    itemId: item.id,
    dueAt: "2026-09-12T00:00:00Z",
    receptiveMastery: 0.9,
    productiveMastery: 0.1,
  };
  const input = {
    basePlan: basePlan(),
    asOf: "2026-09-12T03:00:00Z",
    skillRecords: records(),
    itemProgress: [progress],
    items: [item],
    today: balanced,
    nextBoss: { daysUntil: 2, assessmentId: "boss-22" },
  } as const;
  const first = deriveAdaptiveDailyPlan(input);
  const second = deriveAdaptiveDailyPlan({ ...input, basePlan: first });
  assert.deepEqual(second, first);
});

test("recent failure window resolves same item/skill after later success", () => {
  const failure: Evidence = {
    id: "failure-old",
    itemId: "item-1",
    skill: "speaking",
    type: EvidenceType.PRODUCTION_ERROR,
    source: EvidenceSource.CHATGPT_MCP,
    createdAt: "2026-08-22T01:00:00.000Z",
  };
  const success: Evidence = {
    ...failure,
    id: "success-new",
    type: EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    createdAt: "2026-08-23T01:00:00.000Z",
  };
  assert.ok(deriveRecentSignals([], [failure]).recentProblems.length > 0);
  assert.deepEqual(deriveRecentSignals([], [failure, success]).recentProblems, []);
  assert.equal(
    deriveNextBestAction({
      dueItems: 0,
      weakest: [],
      skillRecords: records(),
      today: balanced,
      missionDay: 1,
      recentEvidence: [failure],
    }).id,
    "next-repair-retrieval",
  );
  assert.notEqual(
    deriveNextBestAction({
      dueItems: 0,
      weakest: [],
      skillRecords: records(),
      today: balanced,
      missionDay: 1,
      recentEvidence: [failure, success],
    }).id,
    "next-repair-retrieval",
  );
});
