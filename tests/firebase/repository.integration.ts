import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

import { calculateConferenceReadiness } from "../../src/domain/readiness";
import {
  getLearningSnapshot,
  getTodayPlan,
  rebuildDerivedState,
  recordEvidence,
  recordLearningSession,
  type EvidenceInput,
  type LearningSessionInput,
} from "../../src/lib/firebase/repository";
import { exportLearnerData } from "../../src/lib/firebase/export";

test("Firestore repository reads one cockpit and makes writes idempotent", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp({ projectId: "demo-kr40" }, `kr40-integration-${process.pid}`);
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = "integration-user";
  const date = "2026-08-22";
  const userPath = `users/${uid}`;
  const skills = {
    listening: 30,
    speaking: 20,
    productiveVocabulary: 10,
    grammarChunks: 15,
    automaticity: 5,
    pronunciation: 25,
    conference: 10,
  };

  await Promise.all([
    db.doc(`${userPath}/state/summary`).set({
      skills,
      dueItems: 3,
      recentProblems: ["Repair after a missed question"],
      recentWins: ["Produced 연구 spontaneously"],
      updatedAt: Timestamp.fromDate(new Date("2026-08-22T01:00:00Z")),
    }),
    db.doc(`${userPath}/curriculum/${date}`).set({
      focus: ["baseline", "self-introduction"],
      activities: [
        {
          id: "output-baseline",
          type: "output",
          strand: "output",
          title: "Record a baseline self-introduction",
          targetMinutes: 40,
          minimumMinutes: 10,
        },
      ],
    }),
    db.doc(`${userPath}/dailyLogs/${date}`).set({
      date,
      missionDay: 1,
      minutesByStrand: { input: 5, study: 10, output: 15, fluency: 0 },
    }),
    db.doc(`${userPath}/languageItems/research-interest`).set({
      type: "chunk",
      korean: "연구에 관심이 있어요",
      english: "I am interested in research",
      tags: ["research", "conference"],
      difficulty: 0.4,
      importance: 0.9,
      conferenceRelevance: 0.9,
    }),
  ]);

  const plan = await getTodayPlan(uid, date, db);
  assert.equal(plan.source, "firestore");
  assert.equal(plan.minimumMinutes, 40);
  assert.equal(plan.minutes.output, 15);
  assert.equal(plan.strands.length, 4);

  const snapshot = await getLearningSnapshot(uid, date, db);
  assert.equal(snapshot.day, 1);
  assert.equal(snapshot.readiness, calculateConferenceReadiness(skills));
  assert.equal(snapshot.dueItems, 3);
  assert.equal(snapshot.nextBestAction.strand, "output");

  const sessionInput = {
    idempotencyKey: "session-integration-001",
    type: "conversation",
    strand: "output",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T02:00:00+08:00",
    durationSec: 600,
    koreanRatio: 0.7,
    repairAttempts: 2,
    successfulRepairs: 1,
  } satisfies LearningSessionInput;
  const firstSession = await recordLearningSession(uid, sessionInput, db);
  const duplicateSession = await recordLearningSession(uid, sessionInput, db);
  assert.equal(firstSession.duplicate, false);
  assert.equal(duplicateSession.duplicate, true);
  assert.equal(duplicateSession.sessionId, firstSession.sessionId);

  const storedSession = await db.doc(`${userPath}/sessions/${firstSession.sessionId}`).get();
  assert.equal(storedSession.data()?.type, "conversation");
  assert.equal(storedSession.data()?.strand, "output");

  const dailyLogAfterSession = await db.doc(`${userPath}/dailyLogs/${date}`).get();
  assert.equal(dailyLogAfterSession.data()?.minutesByStrand.output, 10);
  assert.ok((dailyLogAfterSession.data()?.sessionIds as string[]).includes(firstSession.sessionId));
  const snapshotAfterSession = await getLearningSnapshot(uid, date, db);
  assert.equal(snapshotAfterSession.today.minutes.output, 10);
  assert.equal(snapshotAfterSession.momentum?.learningMinutes, 10);
  assert.equal(snapshotAfterSession.readinessKnown, true);

  const evidenceInput = {
    idempotencyKey: "evidence-integration-001",
    itemId: "research-interest",
    skill: "speaking",
    type: "spontaneous_production_success",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T02:05:00+08:00",
    sessionId: firstSession.sessionId,
  } satisfies EvidenceInput;
  const firstEvidence = await recordEvidence(uid, evidenceInput, db);
  const duplicateEvidence = await recordEvidence(uid, evidenceInput, db);
  assert.equal(firstEvidence.duplicate, false);
  assert.equal(firstEvidence.itemProgressUpdated, true);
  assert.equal(duplicateEvidence.duplicate, true);
  assert.equal(duplicateEvidence.evidenceId, firstEvidence.evidenceId);

  const evidenceDocuments = await db.collection(`${userPath}/evidence`).get();
  assert.equal(evidenceDocuments.size, 1);
  assert.equal(evidenceDocuments.docs[0].data().result, "success");

  const progress = await db.doc(`${userPath}/itemProgress/research-interest`).get();
  assert.equal(progress.data()?.stage, "productive");
  assert.equal(progress.data()?.spontaneousProductionCount, 1);

  const dailyLogAfterEvidence = await db.doc(`${userPath}/dailyLogs/${date}`).get();
  assert.equal(dailyLogAfterEvidence.data()?.evidenceCount, 1);
  assert.equal(dailyLogAfterEvidence.data()?.minutesByStrand.output, 10);
  const snapshotAfterEvidence = await getLearningSnapshot(uid, date, db);
  assert.equal(snapshotAfterEvidence.readinessKnown, true);
  assert.equal(snapshotAfterEvidence.skillRecords?.speaking.known, true);
  assert.equal(snapshotAfterEvidence.productiveCounts?.productive, 1);
  assert.ok(snapshotAfterEvidence.recentWins.some((win) => win.includes("spontaneous production")));

  await db.doc(`${userPath}/state/summary`).delete();
  await db.doc(`${userPath}/dailyLogs/${date}`).set({
    minutesByStrand: { input: 999, study: 999, output: 999, fluency: 999 },
    sessionIds: ["stale-session"],
    evidenceCount: 999,
  }, { merge: true });
  await db.doc(`${userPath}/dailyLogs/2026-08-21`).set({
    date: "2026-08-21",
    missionDay: 0,
    minutesByStrand: { input: 77, study: 0, output: 0, fluency: 0 },
    sessionIds: ["stale-session"],
    evidenceCount: 77,
  });
  const rebuilt = await rebuildDerivedState(uid, db);
  assert.equal(rebuilt.evidenceCount, 1);
  assert.equal(rebuilt.sessionCount, 1);
  const snapshotAfterRebuild = await getLearningSnapshot(uid, date, db);
  assert.equal(snapshotAfterRebuild.today.minutes.output, 10);
  assert.equal(snapshotAfterRebuild.skillRecords?.speaking.known, true);
  assert.equal(snapshotAfterRebuild.productiveCounts?.productive, 1);
  const rebuiltDailyLog = await db.doc(`${userPath}/dailyLogs/${date}`).get();
  assert.deepEqual(rebuiltDailyLog.data()?.minutesByStrand, { input: 0, study: 0, output: 10, fluency: 0 });
  assert.deepEqual(rebuiltDailyLog.data()?.sessionIds, [firstSession.sessionId]);
  assert.equal(rebuiltDailyLog.data()?.evidenceCount, 1);
  assert.equal((await db.doc(`${userPath}/dailyLogs/2026-08-21`).get()).exists, false);

  await rebuildDerivedState(uid, db);
  const repeatedDailyLog = await db.doc(`${userPath}/dailyLogs/${date}`).get();
  assert.deepEqual(repeatedDailyLog.data()?.minutesByStrand, rebuiltDailyLog.data()?.minutesByStrand);
  assert.deepEqual(repeatedDailyLog.data()?.sessionIds, rebuiltDailyLog.data()?.sessionIds);
  assert.equal(repeatedDailyLog.data()?.evidenceCount, rebuiltDailyLog.data()?.evidenceCount);

  const adaptivePlan = await db.doc(`${userPath}/curriculum/${date}`).get();
  assert.equal(adaptivePlan.data()?.adaptive, true);
  assert.equal((adaptivePlan.data()?.activities as unknown[]).length, 4);
  assert.deepEqual(
    (adaptivePlan.data()?.activities as Array<{ targetMinutes: number }>).map((activity) => activity.targetMinutes),
    [40, 40, 40, 40],
  );

  const exported = await exportLearnerData(uid, db, { exportedAt: "2026-09-30T00:00:00.000Z" });
  assert.equal(exported.schema, "kr40.learner-data");
  assert.equal(exported.version, 1);
  assert.equal(exported.items.length, 1);
  assert.equal(exported.evidence.length, 1);
  assert.equal(exported.progress.length, 1);
  assert.equal(exported.sessions.length, 1);
  assert.equal(exported.dailyLogs.length, 1);
  assert.ok(exported.summary);
  assert.equal(Object.hasOwn(exported, "idempotency"), false);
  assert.equal(Object.hasOwn(exported, "bootstrap"), false);
});
