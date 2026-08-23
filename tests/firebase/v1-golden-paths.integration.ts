import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import {
  getLearningSnapshot,
  getTodayPlan,
  rebuildDerivedState,
  recordEvidence,
  recordLearningSession,
  type EvidenceInput,
  type LearningSessionInput,
} from "../../src/lib/firebase/repository";
import {
  getLearningSnapshot as getCoachLearningSnapshot,
  getLearnerWorkspace,
  recordEvidenceBatch,
  type EvidenceBatchInput,
} from "../../src/lib/firebase/coach-repository";
import {
  createDailyCheckpoint,
  getReadinessHistory,
  getSkillHistory,
} from "../../src/lib/firebase/checkpoints";
import { runGetLearningSnapshot, type McpToolDependencies } from "../../src/mcp/tools";
import { seedKr40Day1 } from "../../src/server/bootstrap/seed";
import { todayDateKey } from "../../src/lib/firebase/paths";

const DATE = todayDateKey();
const AS_OF = `${DATE}T03:00:00+08:00`;
const STRANDS = ["input", "study", "output", "fluency"] as const;

function uidFor(label: string): string {
  return `v1-${label}-${process.pid}-${Date.now()}`;
}

function stableSnapshot<T extends object>(value: T): T {
  const copy = structuredClone(value) as T & { updatedAt?: unknown };
  delete copy.updatedAt;
  return copy;
}

function textContent(result: { content: Array<{ type: string; text?: string }> }): string {
  const text = result.content.find((content) => content.type === "text")?.text;
  assert.ok(text, "MCP response should contain JSON text");
  return text;
}

async function documentCount(db: FirebaseFirestore.Firestore, path: string): Promise<number> {
  return (await db.collection(path).get()).size;
}

test("v1 normal day stays durable, rebuild-stable, checkpointed, and MCP-consistent", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-v1-golden-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = uidFor("day");

  await seedKr40Day1(uid, db);

  const sessionInputs: LearningSessionInput[] = STRANDS.map((strand, index) => ({
    idempotencyKey: `${uid}-${strand}-session`,
    type: strand,
    strand,
    source: "chatgpt_mcp",
    timestamp: `${DATE}T0${index}:00:00+08:00`,
    durationSec: 600,
  }));
  const sessionResults = [];
  for (const input of sessionInputs) {
    const result = await recordLearningSession(uid, input, db);
    assert.equal(result.duplicate, false);
    sessionResults.push(result);
  }

  const batchInput: EvidenceBatchInput = {
    idempotencyKey: `${uid}-evidence-batch`,
    timestamp: AS_OF,
    source: "chatgpt_mcp",
    sessionId: sessionResults[2]!.sessionId,
    items: [
      {
        itemId: "day1-research",
        skill: "speaking",
        type: "spontaneous_production_success",
        confidence: 0.9,
      },
      {
        itemId: "day1-university",
        skill: "productiveVocabulary",
        type: "prompted_recall_success",
        confidence: 0.8,
      },
    ],
  };
  const batch = await recordEvidenceBatch(uid, batchInput, db);
  assert.equal(batch.duplicate, false);
  assert.equal(batch.evidence.length, 2);

  const firstSnapshot = await getLearningSnapshot(uid, DATE, db);
  const firstPlan = await getTodayPlan(uid, DATE, db);
  assert.deepEqual(firstPlan.minutes, { input: 10, study: 10, output: 10, fluency: 10 });
  assert.equal(firstPlan.minimumMinutes, 40);
  assert.equal(firstPlan.targetMinutes, 160);
  assert.deepEqual(firstPlan.strands.map((strand) => strand.completedMinutes), [10, 10, 10, 10]);
  assert.equal(firstSnapshot.sessionCount, 4);
  assert.equal(firstSnapshot.evidenceCount, 2);
  assert.equal(firstSnapshot.skillRecords?.speaking.known, true);
  assert.equal(firstSnapshot.skillRecords?.listening.known, false);
  assert.equal(firstSnapshot.skillRecords?.listening.score, null);

  const workspace = await getLearnerWorkspace(uid, DATE, db);
  assert.deepEqual(stableSnapshot(workspace.snapshot), stableSnapshot(firstSnapshot));
  assert.equal(workspace.sessions.length, 4);
  assert.ok(workspace.items.some((item) => item.itemId === "day1-research"));

  const readinessHistory = await getReadinessHistory(uid, { endDate: DATE, days: 40 }, db);
  const listeningHistory = await getSkillHistory(uid, "listening", { endDate: DATE, days: 40 }, db);
  const speakingHistory = await getSkillHistory(uid, "speaking", { endDate: DATE, days: 40 }, db);
  assert.equal(readinessHistory.length, 1);
  assert.equal(readinessHistory[0]?.date, DATE);
  assert.equal(listeningHistory.length, 1);
  assert.equal(listeningHistory[0]?.known, false);
  assert.equal(listeningHistory[0]?.score, null);
  assert.equal(speakingHistory[0]?.known, true);

  const checkpointRetry = await createDailyCheckpoint(uid, DATE, AS_OF, db);
  const checkpointRetryAgain = await createDailyCheckpoint(uid, DATE, AS_OF, db);
  assert.equal(checkpointRetry.duplicate, true);
  assert.equal(checkpointRetryAgain.duplicate, true);
  assert.equal(checkpointRetryAgain.revision, checkpointRetry.revision);

  for (const input of sessionInputs) {
    const duplicate = await recordLearningSession(uid, input, db);
    assert.equal(duplicate.duplicate, true);
  }
  const duplicateBatch = await recordEvidenceBatch(uid, batchInput, db);
  assert.equal(duplicateBatch.duplicate, true);
  assert.deepEqual(
    duplicateBatch.evidence.map((evidence) => evidence.evidenceId),
    batch.evidence.map((evidence) => evidence.evidenceId),
  );
  assert.equal(await documentCount(db, `users/${uid}/sessions`), 4);
  assert.equal(await documentCount(db, `users/${uid}/evidence`), 2);

  await rebuildDerivedState(uid, db);
  const rebuiltSnapshot = await getLearningSnapshot(uid, DATE, db);
  await rebuildDerivedState(uid, db);
  const replayedSnapshot = await getLearningSnapshot(uid, DATE, db);
  assert.deepEqual(stableSnapshot(rebuiltSnapshot), stableSnapshot(firstSnapshot));
  assert.deepEqual(stableSnapshot(replayedSnapshot), stableSnapshot(rebuiltSnapshot));

  const historyAfterReplay = await getReadinessHistory(uid, { endDate: DATE, days: 40 }, db);
  assert.equal(historyAfterReplay.length, 1);
  assert.equal(historyAfterReplay[0]?.revision, readinessHistory[0]?.revision);

  const coachSnapshot = await getCoachLearningSnapshot(uid, DATE, db);
  assert.equal(coachSnapshot.date, rebuiltSnapshot.date);
  assert.equal(coachSnapshot.day, rebuiltSnapshot.day);
  assert.equal(coachSnapshot.daysRemaining, rebuiltSnapshot.daysRemaining);
  assert.equal(
    coachSnapshot.readiness,
    rebuiltSnapshot.readinessKnown ? rebuiltSnapshot.readiness : null,
  );
  assert.equal(coachSnapshot.readinessKnown, rebuiltSnapshot.readinessKnown);
  const expectedCoachSkills = Object.fromEntries(
    Object.entries(rebuiltSnapshot.skills).map(([skill, score]) => [
      skill,
      rebuiltSnapshot.skillRecords?.[skill as keyof typeof rebuiltSnapshot.skillRecords]?.known === true ? score : null,
    ]),
  );
  assert.deepEqual(coachSnapshot.skills, expectedCoachSkills);
  assert.deepEqual(coachSnapshot.weakest, rebuiltSnapshot.weakest);
  assert.equal(coachSnapshot.dueItems, rebuiltSnapshot.dueItems);
  const compactToday = coachSnapshot.today as {
    date: string;
    day: number;
    strands: Array<Record<string, unknown>>;
  };
  assert.equal(compactToday.date, rebuiltSnapshot.today.date);
  assert.equal(compactToday.day, rebuiltSnapshot.today.day);
  assert.deepEqual(
    compactToday.strands,
    rebuiltSnapshot.today.strands.map(({ strand, completedMinutes, targetMinutes, minimumMinutes }) => ({
      strand,
      completedMinutes,
      targetMinutes,
      minimumMinutes,
    })),
  );

  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = uid;
  try {
    const mcp = await runGetLearningSnapshot(
      { date: DATE },
      {
        getLearningSnapshot: (requestedUid, date) => getCoachLearningSnapshot(requestedUid, date, db),
      } as McpToolDependencies,
    );
    assert.equal(mcp.isError, undefined);
    const mcpSnapshot = JSON.parse(textContent(mcp as { content: Array<{ type: string; text?: string }> }));
    assert.deepEqual(mcpSnapshot, JSON.parse(JSON.stringify(coachSnapshot)));
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("v1 rebuild restores durable projections after derived deletion and preserves unknown skills", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-v1-rebuild-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = uidFor("rebuild");
  const itemId = "day1-research";

  await seedKr40Day1(uid, db);
  const unknownCoachSnapshot = await getCoachLearningSnapshot(uid, DATE, db);
  assert.equal(unknownCoachSnapshot.readinessKnown, false);
  assert.equal(unknownCoachSnapshot.readiness, null);
  assert.ok(Object.values(unknownCoachSnapshot.skills).every((score) => score === null));
  const sessionInput: LearningSessionInput = {
    idempotencyKey: `${uid}-output-session`,
    type: "conversation",
    strand: "output",
    source: "pwa",
    timestamp: `${DATE}T01:00:00+08:00`,
    durationSec: 600,
  };
  const session = await recordLearningSession(uid, sessionInput, db);
  const evidenceInput: EvidenceInput = {
    idempotencyKey: `${uid}-production-evidence`,
    itemId,
    skill: "speaking",
    type: "spontaneous_production_success",
    source: "chatgpt_mcp",
    timestamp: AS_OF,
    sessionId: session.sessionId,
  };
  const evidence = await recordEvidence(uid, evidenceInput, db);
  const duplicateEvidence = await recordEvidence(uid, evidenceInput, db);
  assert.equal(evidence.duplicate, false);
  assert.equal(duplicateEvidence.duplicate, true);
  assert.equal(await documentCount(db, `users/${uid}/evidence`), 1);

  const durableSessionCount = await documentCount(db, `users/${uid}/sessions`);
  const durableEvidenceCount = await documentCount(db, `users/${uid}/evidence`);
  const beforeDeleteProgress = await db.doc(`users/${uid}/itemProgress/${itemId}`).get();
  assert.equal(beforeDeleteProgress.data()?.spontaneousProductionCount, 1);
  assert.equal(beforeDeleteProgress.data()?.stage, "productive");

  await db.doc(`users/${uid}/state/summary`).delete();
  await db.doc(`users/${uid}/itemProgress/${itemId}`).delete();
  await db.doc(`users/${uid}/dailyLogs/${DATE}`).delete();
  assert.equal((await db.doc(`users/${uid}/state/summary`).get()).exists, false);
  assert.equal((await db.doc(`users/${uid}/itemProgress/${itemId}`).get()).exists, false);
  assert.equal((await db.doc(`users/${uid}/dailyLogs/${DATE}`).get()).exists, false);

  // Historical replay is transient; current unqualified rebuild repairs all
  // derived caches from the complete durable event stream.
  const rebuilt = await rebuildDerivedState(uid, db);
  const restoredProgress = await db.doc(`users/${uid}/itemProgress/${itemId}`).get();
  const restoredDailyLog = await db.doc(`users/${uid}/dailyLogs/${DATE}`).get();
  const restoredSummary = await db.doc(`users/${uid}/state/summary`).get();
  assert.equal(restoredProgress.data()?.spontaneousProductionCount, 1);
  assert.equal(restoredProgress.data()?.stage, "productive");
  assert.deepEqual(restoredDailyLog.data()?.minutesByStrand, { input: 0, study: 0, output: 10, fluency: 0 });
  assert.equal(restoredDailyLog.data()?.evidenceCount, 1);
  assert.equal(restoredSummary.data()?.evidenceCount, durableEvidenceCount);
  assert.equal(restoredSummary.data()?.sessionCount, durableSessionCount);
  assert.equal(rebuilt.skillRecords.listening.known, false);
  assert.equal(rebuilt.skillRecords.listening.score, null);
  assert.equal(rebuilt.skillRecords.speaking.known, true);

  const snapshot = await getLearningSnapshot(uid, DATE, db);
  assert.equal(snapshot.sessionCount, durableSessionCount);
  assert.equal(snapshot.evidenceCount, durableEvidenceCount);
  assert.equal(snapshot.today.minutes.output, 10);
  const workspace = await getLearnerWorkspace(uid, DATE, db);
  assert.equal(workspace.items.find((item) => item.itemId === itemId)?.progress?.stage, "productive");

  const listeningHistory = await getSkillHistory(uid, "listening", { endDate: DATE, days: 40 }, db);
  assert.equal(listeningHistory.length, 1);
  assert.equal(listeningHistory[0]?.known, false);
  assert.equal(listeningHistory[0]?.score, null);
  assert.equal(await documentCount(db, `users/${uid}/sessions`), durableSessionCount);
  assert.equal(await documentCount(db, `users/${uid}/evidence`), durableEvidenceCount);
});
