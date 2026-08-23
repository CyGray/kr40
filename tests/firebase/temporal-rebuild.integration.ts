import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

import { addMissionDays } from "../../src/domain/mission";
import {
  getTodayPlan,
  rebuildDerivedState,
  recordEvidence,
  recordLearningSession,
  type EvidenceInput,
  type LearningSessionInput,
} from "../../src/lib/firebase/repository";
import { todayDateKey } from "../../src/lib/firebase/paths";

test("historical same-day rebuild never downgrades live summary, plan, or checkpoint", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp({ projectId: "demo-kr40" }, `kr40-temporal-history-${process.pid}`);
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `temporal-history-${process.pid}`;
  const date = todayDateKey();
  const itemId = "temporal-history-item";
  const userPath = `users/${uid}`;

  await db.doc(`${userPath}/languageItems/${itemId}`).set({
    type: "chunk",
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags: ["research", "conference"],
    difficulty: 0.4,
    importance: 0.9,
    conferenceRelevance: 0.9,
  });

  const firstSessionInput = {
    idempotencyKey: `${uid}-session-1`,
    type: "conversation",
    strand: "output",
    source: "pwa",
    timestamp: `${date}T01:00:00+08:00`,
    durationSec: 600,
  } satisfies LearningSessionInput;
  const firstSession = await recordLearningSession(uid, firstSessionInput, db);
  const firstEvidenceInput = {
    idempotencyKey: `${uid}-evidence-1`,
    itemId,
    skill: "speaking",
    type: "spontaneous_production_success",
    source: "pwa",
    timestamp: `${date}T01:05:00+08:00`,
    sessionId: firstSession.sessionId,
  } satisfies EvidenceInput;
  await recordEvidence(uid, firstEvidenceInput, db);

  const secondSessionInput = {
    idempotencyKey: `${uid}-session-2`,
    type: "conversation",
    strand: "output",
    source: "pwa",
    timestamp: `${date}T03:00:00+08:00`,
    durationSec: 600,
  } satisfies LearningSessionInput;
  const secondSession = await recordLearningSession(uid, secondSessionInput, db);
  const secondEvidenceInput = {
    idempotencyKey: `${uid}-evidence-2`,
    itemId,
    skill: "speaking",
    type: "spontaneous_production_success",
    source: "pwa",
    timestamp: `${date}T03:05:00+08:00`,
    sessionId: secondSession.sessionId,
  } satisfies EvidenceInput;
  await recordEvidence(uid, secondEvidenceInput, db);

  const summaryRef = db.doc(`${userPath}/state/summary`);
  const planRef = db.doc(`${userPath}/curriculum/${date}`);
  const checkpointRef = db.doc(`${userPath}/checkpoints/${date}`);
  const liveSummary = (await summaryRef.get()).data();
  const livePlan = (await planRef.get()).data();
  const liveCheckpoint = (await checkpointRef.get()).data();
  assert.equal(liveSummary?.sessionCount, 2);
  assert.equal(liveSummary?.evidenceCount, 2);
  assert.ok(livePlan);
  assert.ok(liveCheckpoint);

  const historical = await rebuildDerivedState(uid, db, `${date}T02:00:00+08:00`);
  assert.equal(historical.sessionCount, 1);
  assert.equal(historical.evidenceCount, 1);

  assert.deepEqual((await summaryRef.get()).data(), liveSummary);
  assert.deepEqual((await planRef.get()).data(), livePlan);
  assert.deepEqual((await checkpointRef.get()).data(), liveCheckpoint);

  await Promise.all([
    summaryRef.delete(),
    db.doc(`${userPath}/itemProgress/${itemId}`).delete(),
    db.doc(`${userPath}/dailyLogs/${date}`).delete(),
  ]);
  await rebuildDerivedState(uid, db, `${date}T02:00:00+08:00`);
  assert.equal((await summaryRef.get()).exists, false);
  assert.equal((await db.doc(`${userPath}/itemProgress/${itemId}`).get()).exists, false);
  assert.equal((await db.doc(`${userPath}/dailyLogs/${date}`).get()).exists, false);

  const repaired = await getTodayPlan(uid, date, db);
  assert.equal(repaired.fullPlan.totalTargetMinutes, 160);
  const repairedSummary = (await summaryRef.get()).data();
  assert.equal(repairedSummary?.sessionCount, 2);
  assert.equal(repairedSummary?.evidenceCount, 2);
  assert.equal((await db.doc(`${userPath}/itemProgress/${itemId}`).get()).exists, true);
  assert.equal((await db.doc(`${userPath}/dailyLogs/${date}`).get()).exists, true);
});

test("current getTodayPlan refreshes stale rollover and due-transition projections", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp({ projectId: "demo-kr40" }, `kr40-temporal-plan-${process.pid}`);
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `temporal-plan-${process.pid}`;
  const date = todayDateKey();
  const previousDate = addMissionDays(date, -1);
  const userPath = `users/${uid}`;
  const staleAt = Timestamp.fromDate(new Date(`${previousDate}T12:00:00+08:00`));

  await Promise.all([
    db.doc(`${userPath}/state/summary`).set({
      version: 2,
      skills: {},
      readiness: 0,
      dueItems: 0,
      dueItemIds: [],
      updatedAt: staleAt,
    }),
    db.doc(`${userPath}/curriculum/${date}`).set({
      id: "stale-current-plan",
      date,
      missionDay: 1,
      updatedAt: staleAt,
      generatedAt: staleAt,
      activities: [
        {
          id: "stale-input",
          type: "input",
          strand: "input",
          title: "Stale input",
          targetMinutes: 40,
          minimumMinutes: 10,
        },
      ],
    }),
    db.doc(`${userPath}/languageItems/due-item`).set({
      type: "lexeme",
      korean: "연구",
      english: "research",
      tags: ["research"],
      difficulty: 0.3,
      importance: 0.7,
      conferenceRelevance: 0.8,
    }),
    db.doc(`${userPath}/itemProgress/due-item`).set({
      itemId: "due-item",
      dueAt: Timestamp.fromDate(new Date(Date.now() - 60_000)),
      lastEvidenceAt: Timestamp.fromDate(new Date(Date.now() - 86_400_000)),
    }),
    // This is a Day 1 rollover test. A durable non-baseline session makes
    // the requested plan an actual study day rather than the Day 0 baseline.
    db.doc(`${userPath}/sessions/current-study-session`).set({
      sessionId: "current-study-session",
      type: "study",
      strand: "study",
      source: "pwa",
      timestamp: Timestamp.fromDate(new Date(`${date}T01:00:00+08:00`)),
      durationSec: 60,
    }),
  ]);

  const plan = await getTodayPlan(uid, date, db);
  assert.equal(plan.source, "firestore");
  assert.equal(plan.fullPlan.totalTargetMinutes, 160);
  const refreshedSummary = (await db.doc(`${userPath}/state/summary`).get()).data();
  const refreshedPlan = (await db.doc(`${userPath}/curriculum/${date}`).get()).data();
  assert.equal(typeof refreshedSummary?.updatedAt, "string");
  assert.equal(typeof refreshedPlan?.updatedAt, "string");
  assert.equal((refreshedSummary?.updatedAt as string).slice(0, 10), date);
  assert.equal((refreshedPlan?.updatedAt as string).slice(0, 10), date);
  assert.equal(refreshedPlan?.adaptive, true);
});
