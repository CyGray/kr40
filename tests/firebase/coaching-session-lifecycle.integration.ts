import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { Timestamp, getFirestore } from "firebase-admin/firestore";

import {
  finishCoachingSession,
  getActiveCoachingSession,
  startCoachingSession,
} from "../../src/lib/firebase/coach-repository";
import { getLearningSnapshot } from "../../src/lib/firebase/repository";
import { todayDateKey } from "../../src/lib/firebase/paths";

function appName(label: string): string {
  return `kr40-${label}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

async function moveStartedAtBack(db: ReturnType<typeof getFirestore>, uid: string, sessionId: string, seconds: number): Promise<void> {
  const startedAt = new Date(Date.now() - seconds * 1_000);
  await db.doc(`users/${uid}/sessions/${sessionId}`).update({
    startedAt: Timestamp.fromDate(startedAt),
    timestamp: Timestamp.fromDate(startedAt),
  });
}

test("coaching lifecycle starts/resumes idempotently and finishes with authoritative multi-strand totals", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");
  const app = initializeApp({ projectId: "demo-kr40" }, appName("coaching-lifecycle"));
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `coaching-lifecycle-${process.pid}-${Date.now()}`;
  const date = todayDateKey();
  const input = {
    idempotencyKey: "coaching-start-001",
    source: "pwa" as const,
    timestamp: `${date}T01:00:00+08:00`,
    targetDurationSec: 3_600,
    mode: "conversation" as const,
    scenario: "professor introduction",
    goals: ["cold retrieval", "repair language"],
  };

  const started = await startCoachingSession(uid, input, db);
  assert.equal(started.duplicate, false);
  assert.equal(started.resumed, false);
  assert.equal(started.session.status, "active");
  assert.equal(started.session.targetDurationSec, 3_600);
  assert.equal(started.session.targetMode, "conversation");
  assert.equal(started.session.missionDate, date);

  const retried = await startCoachingSession(uid, input, db);
  assert.equal(retried.duplicate, true);
  assert.equal(retried.session.id, started.session.id);

  const active = await getActiveCoachingSession(uid, db);
  assert.equal(active?.id, started.session.id);
  assert.equal(active?.status, "active");
  assert.ok((active?.remainingSec ?? 0) <= 3_600);

  // Test setup supplies an old server timestamp to emulate elapsed wall time;
  // the finish input deliberately has no duration field to trust.
  await moveStartedAtBack(db, uid, started.session.id, 3_600);
  const finished = await finishCoachingSession(uid, {
    idempotencyKey: "coaching-finish-001",
    source: "pwa",
    timestamp: `${date}T01:20:00+08:00`,
    sessionId: started.session.id,
    strandSeconds: { input: 600, study: 900, output: 1_500, fluency: 600 },
    metrics: { koreanRatio: 0.72, englishEscapes: 3, repairAttempts: 2, successfulRepairs: 2 },
    completedActivityIds: ["day-01-output"],
    checkpointNoteId: "coaching-lifecycle-checkpoint-001",
    finalCheckpoint: {
      activity: "Professor introduction",
      nextAction: "Repeat the introduction cold, then ask one follow-up question.",
      track: "conversation",
      status: "active",
    },
  }, db);
  assert.equal(finished.duplicate, false);
  assert.equal(finished.session.status, "finished");
  assert.ok(finished.session.elapsedSec >= 3_600);
  assert.equal(
    Object.values(finished.strandSeconds).reduce((sum, seconds) => sum + seconds, 0),
    finished.session.elapsedSec,
  );
  assert.equal(finished.strandSeconds.input, 600);
  assert.equal(finished.strandSeconds.study, 900);
  assert.equal(finished.strandSeconds.fluency, 600);
  assert.ok(finished.strandSeconds.output >= 1_500);
  assert.equal(finished.session.metrics.koreanRatio, 0.72);
  assert.deepEqual(finished.completedActivityIds, ["day-01-output"]);
  assert.equal(finished.checkpoint?.noteId, "coaching-lifecycle-checkpoint-001");
  assert.equal(finished.snapshot?.today.fullPlan.activities.find((activity) => activity.id === "day-01-output")?.status, "completed");
  assert.equal(await getActiveCoachingSession(uid, db), null);

  const beforeRetry = await db.collection(`users/${uid}/sessions`).get();
  const retriedFinish = await finishCoachingSession(uid, {
    idempotencyKey: "coaching-finish-001",
    source: "pwa",
    timestamp: `${date}T02:00:00+08:00`,
    sessionId: started.session.id,
    strandSeconds: { input: 600, study: 900, output: 1_500, fluency: 600 },
    metrics: { koreanRatio: 0.72, englishEscapes: 3, repairAttempts: 2, successfulRepairs: 2 },
    completedActivityIds: ["day-01-output"],
    checkpointNoteId: "coaching-lifecycle-checkpoint-001",
    finalCheckpoint: {
      activity: "Professor introduction",
      nextAction: "Repeat the introduction cold, then ask one follow-up question.",
      track: "conversation",
      status: "active",
    },
  }, db);
  assert.equal(retriedFinish.duplicate, true);
  assert.equal(retriedFinish.session.elapsedSec, finished.session.elapsedSec);
  assert.equal((await db.collection(`users/${uid}/sessions`).get()).size, beforeRetry.size);

  const snapshot = await getLearningSnapshot(uid, date, db);
  assert.ok(snapshot.today.completedActivityIds?.includes("day-01-output"));
  assert.equal(snapshot.today.fullPlan.activities.find((activity) => activity.id === "day-01-output")?.status, "completed");
  assert.equal(snapshot.today.strands.find((strand) => strand.strand === "output")?.activity.status, "completed");
  assert.equal(snapshot.coaching?.activeCheckpoint?.noteId, "coaching-lifecycle-checkpoint-001");
});

test("a newer active checkpoint supersedes the prior checkpoint while preserving history", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");
  const app = initializeApp({ projectId: "demo-kr40" }, appName("checkpoint-supersession"));
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `checkpoint-supersession-${process.pid}-${Date.now()}`;
  const date = todayDateKey();

  const first = await startCoachingSession(uid, {
    idempotencyKey: "checkpoint-session-start-001",
    source: "chatgpt_mcp",
    targetDurationSec: 1_800,
    mode: "conversation",
  }, db);
  await moveStartedAtBack(db, uid, first.session.id, 2);
  const firstFinish = await finishCoachingSession(uid, {
    idempotencyKey: "checkpoint-session-finish-001",
    source: "chatgpt_mcp",
    sessionId: first.session.id,
    finalCheckpoint: {
      activity: "Warm-up",
      nextAction: "Ask and answer three familiar questions.",
      track: "conversation",
      status: "active",
    },
  }, db);
  assert.equal(firstFinish.checkpoint?.duplicate, false);

  const second = await startCoachingSession(uid, {
    idempotencyKey: "checkpoint-session-start-002",
    source: "chatgpt_mcp",
    targetDurationSec: 1_800,
    mode: "conversation",
  }, db);
  await moveStartedAtBack(db, uid, second.session.id, 2);
  const secondFinish = await finishCoachingSession(uid, {
    idempotencyKey: "checkpoint-session-finish-002",
    source: "chatgpt_mcp",
    sessionId: second.session.id,
    finalCheckpoint: {
      activity: "Follow-up questions",
      nextAction: "Continue with one unscripted question.",
      track: "conversation",
      supersedesNoteId: firstFinish.checkpoint?.noteId,
      status: "active",
    },
  }, db);
  assert.equal(secondFinish.checkpoint?.duplicate, false);

  const notes = await db.collection(`users/${uid}/coachingNotes`).get();
  const firstNote = notes.docs.find((document) => document.id === firstFinish.checkpoint?.noteId)?.data();
  const secondNote = notes.docs.find((document) => document.id === secondFinish.checkpoint?.noteId)?.data();
  assert.equal(firstNote?.checkpoint?.status, "completed");
  assert.equal(firstNote?.supersededByNoteId, secondFinish.checkpoint?.noteId);
  assert.equal(secondNote?.checkpoint?.status, "active");
  assert.equal((await getLearningSnapshot(uid, date, db)).coaching?.activeCheckpoint?.noteId, secondFinish.checkpoint?.noteId);
});

test("finish rejects strand seconds beyond server elapsed time and interruption remains non-active", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");
  const app = initializeApp({ projectId: "demo-kr40" }, appName("coaching-interruption"));
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `coaching-interruption-${process.pid}-${Date.now()}`;

  const first = await startCoachingSession(uid, {
    idempotencyKey: "interruption-start-001",
    source: "pwa",
    targetDurationSec: 3_600,
    mode: "listening",
  }, db);
  await assert.rejects(
    () => finishCoachingSession(uid, {
      idempotencyKey: "interruption-overflow-001",
      source: "pwa",
      sessionId: first.session.id,
      strandSeconds: { input: 3_600 },
    }, db),
    /exceed authoritative elapsed duration/,
  );

  await moveStartedAtBack(db, uid, first.session.id, 4);
  const interrupted = await finishCoachingSession(uid, {
    idempotencyKey: "interruption-finish-001",
    source: "pwa",
    sessionId: first.session.id,
    status: "interrupted",
    finalCheckpoint: {
      activity: "Listening gist",
      nextAction: "Replay the dialogue and answer the gist question.",
      status: "active",
    },
  }, db);
  assert.equal(interrupted.session.status, "interrupted");
  assert.equal(await getActiveCoachingSession(uid, db), null);
  assert.equal(interrupted.nextResumableAction?.activity, "Listening gist");
});
