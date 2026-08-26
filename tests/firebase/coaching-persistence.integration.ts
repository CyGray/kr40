import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import { seedKr40Day1 } from "../../src/server/bootstrap/seed";
import {
  getItemProgress,
  getLearningSnapshot as getCoachLearningSnapshot,
  recordConversationAssessment,
  searchLanguageItems,
} from "../../src/lib/firebase/coach-repository";
import {
  getLearningSnapshot,
  rebuildDerivedState,
  recordEvidence,
  recordLearningSession,
} from "../../src/lib/firebase/repository";
import {
  completeDailyActivity,
  saveLearningNote,
} from "../../src/lib/firebase/coaching-state";
import { upsertLanguageItems } from "../../src/lib/firebase/language-items";
import { todayDateKey } from "../../src/lib/firebase/paths";
import { missionDayAt } from "../../src/domain/mission";

test("a completed baseline stays Day 0 until non-baseline practice begins", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-baseline-day-zero-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `baseline-day-zero-${process.pid}-${Date.now()}`;
  const date = todayDateKey();

  const baseline = await recordConversationAssessment(uid, {
    idempotencyKey: "baseline-observation-001",
    assessmentId: "baseline-observation",
    type: "baseline",
    scores: {},
    source: "pwa",
    timestamp: `${date}T01:00:00+08:00`,
  }, db);
  assert.deepEqual(baseline.evidenceIds, []);
  const afterBaseline = await getLearningSnapshot(uid, date, db);
  assert.equal(afterBaseline.day, 0);
  assert.equal(afterBaseline.mission.baselineStatus, "recorded");
  assert.equal(afterBaseline.mission.baselineDate, date);
  assert.equal(afterBaseline.plannedCalendarDay, missionDayAt(`${date}T12:00:00+08:00`));

  const unboundPractice = await recordEvidence(uid, {
    idempotencyKey: "first-study-observation-001",
    skill: "speaking",
    type: "prompted_recall_success",
    source: "pwa",
    timestamp: `${date}T01:10:00+08:00`,
  }, db);
  assert.equal(unboundPractice.itemProgressUpdated, false);
  const preservedEvidence = await db.doc(`users/${uid}/evidence/${unboundPractice.evidenceId}`).get();
  assert.equal(Object.hasOwn(preservedEvidence.data() ?? {}, "itemId"), false);
  assert.equal((await db.collection(`users/${uid}/itemProgress`).get()).size, 0);
  const afterPractice = await getLearningSnapshot(uid, date, db);
  assert.equal(afterPractice.day, 1);
  assert.equal(afterPractice.today.day, 1);
  assert.equal(afterPractice.today.fullPlan.missionDay, 1);
});

test("a duration-free Four-Strands completion resumes practice without inventing evidence or minutes", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-completion-study-day-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `completion-study-day-${process.pid}-${Date.now()}`;
  const date = todayDateKey();

  const completion = await completeDailyActivity(uid, {
    idempotencyKey: "completion-without-duration-001",
    // This is the legacy ID still visible in the seeded Day 1 plan. It must
    // resolve to the same canonical completion as day-01-output.
    activityId: "day1-output",
    source: "pwa",
    timestamp: `${date}T02:00:00+08:00`,
  }, db);
  assert.equal(completion.activityId, "day-01-output");

  const snapshot = await getLearningSnapshot(uid, date, db);
  assert.equal(snapshot.day, 1);
  assert.equal(snapshot.evidenceCount, 0);
  assert.equal(snapshot.today.minutes.output, 0);
  assert.ok(snapshot.today.completedActivityIds?.includes("day-01-output"));
  const outputActivity = snapshot.today.fullPlan.activities.find((activity) => activity.id === "day-01-output");
  assert.equal(outputActivity?.status, "completed");
});

test("grammar items round-trip through idempotent evidence-first coaching", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-grammar-coaching-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `grammar-coaching-${process.pid}-${Date.now()}`;
  const date = todayDateKey();
  const item = {
    type: "grammar" as const,
    korean: "-아/어서",
    english: "because / so; reason-result connector",
    tags: ["grammar-core", "connector", "reason"],
    difficulty: 0.25,
    importance: 1,
    conferenceRelevance: 0.8,
  };

  const created = await upsertLanguageItems(uid, {
    idempotencyKey: "grammar-upsert-001",
    source: "chatgpt_mcp",
    items: [item],
  }, db);
  assert.equal(created.duplicate, false);
  const grammarItemId = created.items[0]!.itemId;
  assert.equal((await db.collection(`users/${uid}/languageItems`).get()).size, 1);

  const retried = await upsertLanguageItems(uid, {
    idempotencyKey: "grammar-upsert-001",
    source: "chatgpt_mcp",
    items: [item],
  }, db);
  assert.equal(retried.duplicate, true);
  assert.equal(retried.items[0]!.itemId, grammarItemId);
  assert.equal((await db.collection(`users/${uid}/languageItems`).get()).size, 1);

  const search = await searchLanguageItems(uid, "-아/어서", "grammar", undefined, 20, db);
  const found = search.items.find((entry) => entry.itemId === grammarItemId);
  assert.equal(found?.item?.type, "grammar");
  assert.equal(found?.item?.korean, "-아/어서");
  assert.equal((await getItemProgress(uid, grammarItemId, db)).item?.type, "grammar");

  await recordEvidence(uid, {
    idempotencyKey: "grammar-encounter-001",
    itemId: grammarItemId,
    skill: "grammarChunks",
    type: "encounter",
    source: "chatgpt_mcp",
    timestamp: `${date}T02:00:00+08:00`,
  }, db);
  const afterEncounter = await getItemProgress(uid, grammarItemId, db);
  assert.equal(afterEncounter.progress?.stage, "encountered");
  assert.equal(afterEncounter.progress?.productiveMastery, 0);

  await recordEvidence(uid, {
    idempotencyKey: "grammar-recall-001",
    itemId: grammarItemId,
    skill: "grammarChunks",
    type: "prompted_recall_success",
    source: "chatgpt_mcp",
    timestamp: `${date}T02:01:00+08:00`,
  }, db);
  await recordEvidence(uid, {
    idempotencyKey: "grammar-production-001",
    itemId: grammarItemId,
    skill: "grammarChunks",
    type: "spontaneous_production_success",
    source: "chatgpt_mcp",
    timestamp: `${date}T02:02:00+08:00`,
  }, db);

  const afterSuccesses = await getItemProgress(uid, grammarItemId, db);
  assert.equal(afterSuccesses.item?.type, "grammar");
  assert.equal(afterSuccesses.progress?.encounterCount, 1);
  assert.equal(afterSuccesses.progress?.recallCount, 1);
  assert.equal(afterSuccesses.progress?.spontaneousProductionCount, 1);
  assert.ok((afterSuccesses.progress?.productiveMastery ?? 0) > 0);

  await recordEvidence(uid, {
    idempotencyKey: "grammar-error-001",
    itemId: grammarItemId,
    skill: "grammarChunks",
    type: "production_error",
    source: "chatgpt_mcp",
    timestamp: `${date}T02:03:00+08:00`,
  }, db);
  const afterError = await getItemProgress(uid, grammarItemId, db);
  assert.equal(afterError.item?.type, "grammar");
  assert.equal(afterError.progress?.productionErrorCount, 1);
  assert.ok((afterError.progress?.productiveMastery ?? 0) > 0);
});

test("mission language, micro-bursts, and checkpoints persist without invented mastery", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-coaching-persistence-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `coaching-persistence-${process.pid}-${Date.now()}`;
  const date = todayDateKey();
  const timestamp = `${date}T02:00:00+08:00`;

  await seedKr40Day1(uid, db);
  const initial = await getCoachLearningSnapshot(uid, date, db);
  assert.equal(initial.skills.listening, null);
  assert.equal(initial.skills.pronunciation, null);
  assert.equal(initial.skillConfidence.listening, 0);
  assert.equal(initial.skillConfidence.pronunciation, 0);

  const upsert = await upsertLanguageItems(uid, {
    idempotencyKey: "language-study-001",
    source: "pwa",
    items: [{
      type: "lexeme",
      korean: "공부하다",
      english: "to study",
      aliases: ["공부", "공부해요"],
      tags: ["general", "foundation"],
      difficulty: 0.2,
      importance: 0.9,
      conferenceRelevance: 0.7,
    }],
  }, db);
  assert.equal(upsert.duplicate, false);
  assert.equal(upsert.items.length, 1);
  const studyItemId = upsert.items[0]!.itemId;
  const retry = await upsertLanguageItems(uid, {
    idempotencyKey: "language-study-001",
    source: "pwa",
    items: [{
      type: "lexeme",
      korean: "공부하다",
      english: "to study",
      aliases: ["공부", "공부해요"],
      tags: ["general", "foundation"],
      difficulty: 0.2,
      importance: 0.9,
      conferenceRelevance: 0.7,
    }],
  }, db);
  assert.equal(retry.duplicate, true);
  assert.equal(retry.items[0]!.itemId, studyItemId);

  for (const query of ["공부", "공부해요", "to study"]) {
    const search = await searchLanguageItems(uid, query, undefined, undefined, 20, db);
    assert.ok(search.items.some((item) => item.itemId === studyItemId), `${query} did not resolve the study item`);
  }
  const sentenceSearch = await searchLanguageItems(uid, "한국어를 공부해요", "chunk", undefined, 20, db);
  assert.ok(sentenceSearch.items.some((item) => item.item?.korean === "한국어를 공부해요."));

  // The session is intentionally finalized later. Item-bound evidence remains
  // durable and will attach to this stable burst id when it is recorded.
  const firstRecall = await recordEvidence(uid, {
    idempotencyKey: "study-recall-001",
    itemId: studyItemId,
    skill: "productiveVocabulary",
    type: "prompted_recall_success",
    source: "pwa",
    timestamp,
    sessionId: "day1-burst-retrieval",
  }, db);
  assert.equal(firstRecall.itemProgressUpdated, true);
  const duplicateRecall = await recordEvidence(uid, {
    idempotencyKey: "study-recall-001",
    itemId: studyItemId,
    skill: "productiveVocabulary",
    type: "prompted_recall_success",
    source: "pwa",
    timestamp,
    sessionId: "day1-burst-retrieval",
  }, db);
  assert.equal(duplicateRecall.duplicate, true);

  const studyProgress = await getItemProgress(uid, studyItemId, db);
  assert.equal(studyProgress.progress?.recallCount, 1);
  assert.ok((studyProgress.progress?.productiveMastery ?? 0) > 0);
  const dueAfterSuccess = studyProgress.progress?.dueAt;
  assert.ok(dueAfterSuccess);
  await rebuildDerivedState(uid, db);
  assert.equal((await getItemProgress(uid, studyItemId, db)).progress?.dueAt, dueAfterSuccess);

  const littleItem = (await searchLanguageItems(uid, "조금", "lexeme", undefined, 5, db)).items[0]!.itemId;
  const failedRecall = await recordEvidence(uid, {
    idempotencyKey: "little-failure-001",
    itemId: littleItem,
    skill: "productiveVocabulary",
    type: "prompted_recall_failure",
    source: "pwa",
    timestamp: `${date}T02:05:00+08:00`,
  }, db);
  assert.equal(failedRecall.itemProgressUpdated, true);
  const littleProgress = await getItemProgress(uid, littleItem, db);
  assert.equal(littleProgress.progress?.recallFailureCount, 1);
  assert.ok(Date.parse(littleProgress.progress?.dueAt ?? "") <= Date.parse(dueAfterSuccess));

  const recognitionItem = (await searchLanguageItems(uid, "안녕하세요", "chunk", undefined, 5, db)).items[0]!.itemId;
  await recordEvidence(uid, {
    idempotencyKey: "hello-recognition-001",
    itemId: recognitionItem,
    skill: "productiveVocabulary",
    type: "recognition_success",
    source: "pwa",
    timestamp: `${date}T02:10:00+08:00`,
  }, db);
  const recognitionProgress = await getItemProgress(uid, recognitionItem, db);
  assert.equal(recognitionProgress.progress?.recognitionCount, 1);
  assert.equal(recognitionProgress.progress?.recallCount, 0);
  assert.notEqual(recognitionProgress.progress?.stage, "productive");

  const introducedItem = (await searchLanguageItems(uid, "전공하다", "lexeme", undefined, 5, db)).items[0]!.itemId;
  await recordEvidence(uid, {
    idempotencyKey: "major-encounter-001",
    itemId: introducedItem,
    skill: "grammarChunks",
    type: "encounter",
    source: "pwa",
    timestamp: `${date}T02:12:00+08:00`,
  }, db);
  const encounterProgress = await getItemProgress(uid, introducedItem, db);
  assert.equal(encounterProgress.progress?.encounterCount, 1);
  assert.equal(encounterProgress.progress?.recallCount, 0);
  assert.equal(encounterProgress.progress?.productiveMastery, 0);
  assert.equal(encounterProgress.progress?.stage, "encountered");

  const firstBurst = await recordLearningSession(uid, {
    idempotencyKey: "burst-output-001",
    sessionId: "day1-output-burst-a",
    type: "output",
    strand: "output",
    source: "pwa",
    timestamp: `${date}T03:00:00+08:00`,
    durationSec: 300,
  }, db);
  const secondBurst = await recordLearningSession(uid, {
    idempotencyKey: "burst-output-002",
    sessionId: "day1-output-burst-b",
    type: "output",
    strand: "output",
    source: "pwa",
    timestamp: `${date}T04:00:00+08:00`,
    durationSec: 300,
  }, db);
  assert.notEqual(firstBurst.sessionId, secondBurst.sessionId);
  const repositorySnapshot = await getLearningSnapshot(uid, date, db);
  assert.equal(repositorySnapshot.today.minutes.output, 10);

  const checkpoint = await saveLearningNote(uid, {
    idempotencyKey: "burst4-checkpoint-001",
    noteId: "day1-burst4-checkpoint",
    category: "checkpoint",
    source: "pwa",
    timestamp: `${date}T04:10:00+08:00`,
    checkpoint: {
      activity: "Day 1 Burst 4 retrieval",
      introducedItemIds: [
        "foundation-major",
        "foundation-major-verb",
        "foundation-interest-chunk",
        "day1-connector",
        "foundation-and-particle",
        "foundation-major-computer-science",
        "foundation-ai-interest",
        "foundation-cv-interest",
      ],
      pendingItemIds: [
        "foundation-major",
        "foundation-major-verb",
        "foundation-interest-chunk",
        "day1-connector",
        "foundation-and-particle",
        "foundation-major-computer-science",
        "foundation-ai-interest",
        "foundation-cv-interest",
      ],
      nextAction: "Retrieve: I major in computer science; I'm interested in AI; I have time; I don't have time; I know a little Korean; I don't know Korean very well; I am Filipino; Why are you studying Korean? Then attempt a four-sentence self-introduction.",
      sessionId: "day1-burst4",
      status: "active",
    },
  }, db);
  assert.equal(checkpoint.duplicate, false);
  const freshCoach = await getCoachLearningSnapshot(uid, date, db);
  assert.equal(freshCoach.activeCheckpoint?.noteId, "day1-burst4-checkpoint");
  assert.equal(
    freshCoach.nextResumableAction?.nextAction,
    "Retrieve: I major in computer science; I'm interested in AI; I have time; I don't have time; I know a little Korean; I don't know Korean very well; I am Filipino; Why are you studying Korean? Then attempt a four-sentence self-introduction.",
  );
  assert.deepEqual(freshCoach.nextResumableAction?.pendingItemIds, [
    "foundation-major",
    "foundation-major-verb",
    "foundation-interest-chunk",
    "day1-connector",
    "foundation-and-particle",
    "foundation-major-computer-science",
    "foundation-ai-interest",
    "foundation-cv-interest",
  ]);
  const freshPwaSnapshot = await getLearningSnapshot(uid, date, db);
  assert.equal(freshPwaSnapshot.coaching?.activeCheckpoint?.noteId, "day1-burst4-checkpoint");
  assert.equal(
    freshPwaSnapshot.coaching?.activeCheckpoint?.checkpoint?.nextAction,
    "Retrieve: I major in computer science; I'm interested in AI; I have time; I don't have time; I know a little Korean; I don't know Korean very well; I am Filipino; Why are you studying Korean? Then attempt a four-sentence self-introduction.",
  );

  const completed = await completeDailyActivity(uid, {
    idempotencyKey: "burst-output-complete-001",
    activityId: "day-01-output",
    source: "pwa",
    timestamp: `${date}T04:15:00+08:00`,
    sessionId: secondBurst.sessionId,
  }, db);
  assert.equal(completed.duplicate, false);
  const completedSnapshot = await getLearningSnapshot(uid, date, db);
  assert.ok(completedSnapshot.today.completedActivityIds?.includes("day-01-output"));
  assert.equal(completedSnapshot.today.minutes.output, 10);
});
