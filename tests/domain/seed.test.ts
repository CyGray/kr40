import assert from "node:assert/strict";
import test from "node:test";

import {
  BOSS_BATTLES,
  CONFERENCE_CONTEXT_SEED,
  CURRICULUM_PHASE_TEMPLATES,
  CURRICULUM_PLANS,
  DAY1_BASELINE_BOSS_BATTLE,
  DAY1_CURRICULUM,
  DAY1_LANGUAGE_ITEMS,
  DAY1_SCENARIOS,
  KR40_DAY1_SEED_VERSION,
  buildCurriculumPlans,
  curriculumTemplateForDay,
} from "../../src/data/kr40-seed";

test("Day 1 seed is modest, typed, and Hangul-first", () => {
  assert.equal(KR40_DAY1_SEED_VERSION, "day1-v1");
  assert.ok(DAY1_LANGUAGE_ITEMS.length >= 12);
  assert.ok(DAY1_LANGUAGE_ITEMS.length < 60);
  assert.deepEqual(
    new Set(DAY1_LANGUAGE_ITEMS.map((item) => item.type)),
    new Set(["lexeme", "chunk", "grammar"]),
  );
  assert.equal(new Set(DAY1_LANGUAGE_ITEMS.map((item) => item.id)).size, DAY1_LANGUAGE_ITEMS.length);
  for (const item of DAY1_LANGUAGE_ITEMS) {
    assert.match(item.korean, /[\uAC00-\uD7A3]/);
    const koreanWithoutTechnicalTerms = item.korean.replace(/LBPH|SFace/g, "");
    assert.ok(!/[A-Za-z]/.test(koreanWithoutTechnicalTerms), `romanization leaked into ${item.id}`);
  }
  const canonicalKorean = new Set(DAY1_LANGUAGE_ITEMS.map((item) => item.korean));
  for (const korean of [
    "안녕하세요",
    "필리핀에서 왔어요.",
    "컴퓨터공학을 공부하고 있어요.",
    "교수님",
    "논문",
    "무슨 뜻이에요?",
    "그리고",
  ]) {
    assert.ok(canonicalKorean.has(korean), `missing canonical Day 1 item: ${korean}`);
  }
});

test("Day 1 curriculum preserves Four-Strands targets and references seeded content", () => {
  assert.equal(DAY1_CURRICULUM.date, "2026-08-22");
  assert.equal(DAY1_CURRICULUM.missionDay, 1);
  assert.deepEqual(
    DAY1_CURRICULUM.activities.map((activity) => activity.strand),
    ["input", "study", "output", "fluency"],
  );
  for (const activity of DAY1_CURRICULUM.activities) {
    assert.equal(activity.targetMinutes, 40);
    assert.equal(activity.minimumMinutes, 10);
  }
  const seededItemIds = new Set(DAY1_LANGUAGE_ITEMS.map((item) => item.id));
  const seededScenarioIds = new Set(DAY1_SCENARIOS.map((scenario) => scenario.id));
  for (const activity of DAY1_CURRICULUM.activities) {
    for (const itemId of activity.itemIds ?? []) assert.ok(seededItemIds.has(itemId));
    for (const scenarioId of activity.scenarioIds ?? []) assert.ok(seededScenarioIds.has(scenarioId));
  }
});

test("phase templates cover Days 1–40 without lesson-sized payloads", () => {
  assert.equal(CURRICULUM_PHASE_TEMPLATES.length, 5);
  assert.equal(curriculumTemplateForDay(1).date, "2026-08-22");
  assert.equal(curriculumTemplateForDay(40).date, "2026-09-30");
  assert.equal(CURRICULUM_PLANS.length, 40);
  assert.deepEqual(
    buildCurriculumPlans().map((plan) => plan.id),
    CURRICULUM_PLANS.map((plan) => plan.id),
  );
  assert.deepEqual(
    CURRICULUM_PLANS.map((plan) => plan.missionDay),
    Array.from({ length: 40 }, (_, index) => index + 1),
  );
  assert.equal(CURRICULUM_PLANS[0]!.id, "day-01-foundation");
  assert.equal(CURRICULUM_PLANS[20]!.id, "day-21-conference");
  assert.equal(CURRICULUM_PLANS[39]!.id, "day-40-simulator");
  assert.throws(() => curriculumTemplateForDay(0), RangeError);
  assert.throws(() => curriculumTemplateForDay(41), RangeError);
  for (const phase of CURRICULUM_PHASE_TEMPLATES) {
    assert.equal(Object.keys(phase.activities).length, 4);
    for (const activity of Object.values(phase.activities)) {
      assert.ok(activity.title.length < 100);
      assert.ok(activity.reason.length < 180);
    }
  }
});

test("baseline boss battle stays evidence-oriented", () => {
  assert.equal(DAY1_BASELINE_BOSS_BATTLE.type, "baseline");
  assert.equal(DAY1_BASELINE_BOSS_BATTLE.missionDay, 1);
  assert.equal(DAY1_BASELINE_BOSS_BATTLE.status, "available");
  assert.ok(DAY1_BASELINE_BOSS_BATTLE.rubric.includes("repairAbility"));
  assert.match(DAY1_BASELINE_BOSS_BATTLE.prompt, /[\uAC00-\uD7A3]/);
});

test("conference pack covers every scenario category and mission-critical flows", () => {
  const categories = new Set(DAY1_SCENARIOS.map((scenario) => scenario.category));
  assert.deepEqual(categories, new Set([
    "everyday",
    "small-talk",
    "university",
    "research",
    "professor",
    "iw-fcv",
    "repair",
  ]));
  for (const scenario of DAY1_SCENARIOS) {
    assert.ok(scenario.prompts.length >= 3, `scenario too thin: ${scenario.id}`);
    for (const prompt of scenario.prompts) assert.match(prompt, /[\uAC00-\uD7A3]/);
  }
  const scenarioText = JSON.stringify(DAY1_SCENARIOS);
  assert.match(scenarioText, /소개해 주셔서 감사합니다/);
  assert.match(scenarioText, /연락처를 교환해도 될까요/);
  assert.match(scenarioText, /너무 빨라서 잘 못 들었어요/);
  assert.match(scenarioText, /IW-FCV/);
});

test("canonical milestone assessments stay available and score-free", () => {
  assert.deepEqual(
    BOSS_BATTLES.map((battle) => battle.missionDay),
    [1, 7, 14, 20, 25, 30, 35, 38, 40],
  );
  assert.equal(new Set(BOSS_BATTLES.map((battle) => battle.assessmentId)).size, BOSS_BATTLES.length);
  assert.equal(BOSS_BATTLES[0]!.type, "baseline");
  for (const battle of BOSS_BATTLES) {
    assert.equal(battle.status, "available");
    assert.ok(!Object.hasOwn(battle, "scores"));
    assert.ok(!Object.hasOwn(battle, "overallScore"));
    assert.match(battle.prompt, /[\uAC00-\uD7A3]/);
  }
  assert.match(BOSS_BATTLES.find((battle) => battle.missionDay === 30)!.description, /verified/);
});

test("conference context uses editable placeholders and only canonical LS-Face facts", () => {
  assert.equal(CONFERENCE_CONTEXT_SEED.learner.name, "Me");
  assert.equal(CONFERENCE_CONTEXT_SEED.learner.origin, "the Philippines");
  assert.equal(CONFERENCE_CONTEXT_SEED.learner.field, "computer science");
  assert.deepEqual(CONFERENCE_CONTEXT_SEED.research.knownContext, [
    "The project concerns face recognition and computer vision.",
    "The project uses LBPH and SFace in a cascade.",
  ]);
  for (const field of ["dataset", "experiment", "results", "method", "performance", "contribution"]) {
    assert.ok(CONFERENCE_CONTEXT_SEED.research.editableDetails.includes(field));
  }
  const knownContext = JSON.stringify(CONFERENCE_CONTEXT_SEED.research.knownContext);
  assert.doesNotMatch(knownContext, /\b\d+(?:\.\d+)?\s*%/);
  assert.doesNotMatch(knownContext, /accuracy\s*(?:is|was|of)|results\s*(?:show|showed|were)/i);
  for (const phrase of CONFERENCE_CONTEXT_SEED.repairPhrases) assert.match(phrase, /[\uAC00-\uD7A3]/);
});
