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

test("foundation seed is compact, typed, and Hangul-first", () => {
  assert.equal(KR40_DAY1_SEED_VERSION, "foundation-v2");
  assert.ok(DAY1_LANGUAGE_ITEMS.length >= 12);
  assert.ok(DAY1_LANGUAGE_ITEMS.length < 115);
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

test("foundation seed covers the already coached Day 0/Day 1 language without becoming a dictionary", () => {
  const items = new Map(DAY1_LANGUAGE_ITEMS.map((item) => [item.korean, item]));
  for (const korean of [
    "안녕하세요",
    "저",
    "학생",
    "필리핀",
    "사람",
    "필리핀 사람입니다",
    "한국어",
    "일본",
    "일본어",
    "컴퓨터공학",
    "컴퓨터 비전",
    "인공지능",
    "공부하다",
    "알다",
    "모르다",
    "일하다",
    "있어요 / 없어요",
    "시간",
    "친구",
    "조금",
    "잘",
    "왜",
    "전공",
    "전공하다",
    "관심",
    "관심이 있어요",
    "그리고",
    "잘 모르겠어요.",
    "다시 말씀해 주세요.",
    "천천히 말씀해 주세요.",
    "무슨 뜻이에요?",
    "명사 + 입니다",
    "동사/형용사 해요체",
    "은/는",
    "이/가",
    "을/를",
    "에",
    "도",
    "와/과",
    "-지만",
    "명사 연결",
    "저는 학생입니다.",
    "저는 필리핀 사람입니다.",
    "한국어를 공부해요.",
    "한국어도 공부해요.",
    "일본어도 공부해요.",
    "한국어를 조금 알아요.",
    "한국어를 잘 몰라요.",
    "왜 한국어를 공부해요?",
    "시간이 있어요.",
    "시간이 없어요.",
    "친구가 있어요.",
    "컴퓨터공학을 전공해요.",
    "인공지능에 관심이 있어요.",
    "컴퓨터 비전에 관심이 있어요.",
  ]) {
    assert.ok(items.has(korean), `missing coached foundation item: ${korean}`);
  }
  assert.deepEqual(items.get("공부하다")?.aliases, ["공부", "공부해요"]);
  assert.deepEqual(items.get("전공하다")?.aliases, ["전공해요"]);
});

test("Day 1 content keeps canonical IDs while covering respectful conference repair", () => {
  const items = new Map(DAY1_LANGUAGE_ITEMS.map((item) => [item.id, item]));
  for (const id of [
    "day1-student",
    "day1-research",
    "day1-major",
    "day1-repeat",
    "day1-slowly",
    "day1-uncertain-formal",
    "day1-confirm-understanding",
    "day1-data",
    "day1-accuracy",
    "day1-presentation",
    "day1-meet-formal",
    "day1-meaning-question-formal",
    "day1-professor-thanks",
    "day1-understood-back",
  ]) {
    assert.ok(items.has(id), `missing stable/additive seed item: ${id}`);
  }
  assert.equal(items.get("day1-major")?.english, "I am studying computer science.");
  assert.equal(items.get("day1-slowly")?.korean, "조금만 천천히 말씀해 주세요.");
  assert.equal(items.get("day1-uncertain-formal")?.korean, "잘 모르겠습니다.");
  assert.equal(items.get("day1-confirm-understanding")?.korean, "제가 이해한 내용이 맞나요?");
  assert.equal(items.get("day1-details-open")?.korean, "데이터셋과 실험 결과는 아직 확인이 필요해요.");
  assert.equal(items.get("day1-method-question")?.english, "Please briefly explain the method and results.");
  assert.ok(DAY1_CURRICULUM.activities[1]?.itemIds?.includes("day1-professor-thanks"));
  assert.ok(DAY1_CURRICULUM.activities[1]?.itemIds?.includes("day1-understood-back"));
  const formalRepair = CONFERENCE_CONTEXT_SEED.repairPhrases;
  assert.ok(formalRepair.includes("무슨 뜻인가요?"));
  assert.ok(formalRepair.includes("제가 이해한 내용이 맞나요?"));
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
  assert.deepEqual(
    BOSS_BATTLES.map((battle) => battle.assessmentId),
    [
      "day1-baseline",
      "day7-self-introduction",
      "day14-guided-conversation",
      "day20-everyday-conversation",
      "day25-academic-interests",
      "day30-ls-face-explanation",
      "day35-professor-conversation",
      "day38-conference-simulation",
      "day40-final-iw-fcv",
    ],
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
