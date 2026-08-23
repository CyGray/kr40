import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import {
  EvidenceSource,
  EvidenceType,
  deriveLearnerSummary,
  type Evidence,
} from "../../src/domain";
import {
  DailyCheckpointImmutableError,
  createDailyCheckpoint,
  finalizeDailyCheckpoint,
  getDailyCheckpointHistory,
  getReadinessHistory,
  getSkillHistory,
} from "../../src/lib/firebase/checkpoints";
import { addMissionDays } from "../../src/domain/mission";
import { todayDateKey } from "../../src/lib/firebase/paths";

test("daily checkpoints revise current semantics, preserve old/finalized records, and keep gaps", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");
  const app = initializeApp({ projectId: "demo-kr40" }, `kr40-checkpoints-${process.pid}`);
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `checkpoint-user-${process.pid}`;
  // Keep current-day revision assertions valid regardless of the test runner
  // clock. Finalization policy intentionally follows this server date.
  const currentDate = todayDateKey();
  const currentAsOf = new Date().toISOString();
  const empty = deriveLearnerSummary({ sessions: [], evidence: [], itemProgress: [], asOf: currentAsOf });

  const created = await createDailyCheckpoint(uid, {
    date: currentDate,
    asOf: currentAsOf,
    summary: empty,
  }, db);
  assert.equal(created.created, true);
  assert.equal(created.revision, 1);

  const duplicate = await createDailyCheckpoint(uid, {
    date: currentDate,
    asOf: currentAsOf,
    summary: empty,
  }, db);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.revision, 1);

  const evidence: Evidence = {
    id: "checkpoint-production",
    type: EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    skill: "speaking",
    source: EvidenceSource.CHATGPT_MCP,
    createdAt: currentAsOf,
  };
  const changedSummary = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence],
    itemProgress: [],
    asOf: currentAsOf,
  });
  const changed = await createDailyCheckpoint(uid, {
    date: currentDate,
    asOf: currentAsOf,
    summary: changedSummary,
    evidence: [evidence],
  }, db);
  assert.equal(changed.updated, true);
  assert.equal(changed.revision, 2);

  const oldDate = addMissionDays(currentDate, -1);
  const oldAsOf = new Date(`${oldDate}T12:00:00+08:00`).toISOString();
  await createDailyCheckpoint(uid, { date: oldDate, asOf: oldAsOf, summary: empty }, db);
  await assert.rejects(
    createDailyCheckpoint(uid, {
      date: oldDate,
      asOf: currentAsOf,
      summary: changedSummary,
      evidence: [evidence],
    }, db),
    (error: unknown) => error instanceof DailyCheckpointImmutableError,
  );

  await finalizeDailyCheckpoint(uid, currentDate, db, currentAsOf);
  await assert.rejects(
    createDailyCheckpoint(uid, {
      date: currentDate,
      asOf: currentAsOf,
      summary: empty,
    }, db),
    (error: unknown) => error instanceof DailyCheckpointImmutableError,
  );

  const readiness = await getReadinessHistory(uid, { endDate: currentDate, days: 40 }, db);
  assert.deepEqual(readiness.map((entry) => entry.date), [oldDate, currentDate]);
  assert.equal(readiness.find((entry) => entry.date === oldDate)?.revision, 1);
  assert.equal(readiness.find((entry) => entry.date === currentDate)?.revision, 2);

  const speaking = await getSkillHistory(uid, "speaking", { endDate: currentDate, days: 40 }, db);
  assert.equal(speaking.length, 2);
  assert.equal(speaking.find((entry) => entry.date === oldDate)?.known, false);
  assert.equal(speaking.find((entry) => entry.date === currentDate)?.known, true);

  const fullHistory = await getDailyCheckpointHistory(uid, { endDate: currentDate, days: 40 }, db);
  assert.deepEqual(fullHistory.map((entry) => entry.date), [oldDate, currentDate]);
  assert.equal(fullHistory.some((entry) => entry.date === addMissionDays(oldDate, -1)), false);
  assert.deepEqual(
    (await getDailyCheckpointHistory(uid, { endDate: currentDate, days: 1 }, db)).map((entry) => entry.date),
    [currentDate],
  );
  await assert.rejects(
    getDailyCheckpointHistory(uid, { endDate: currentDate, days: 41 }, db),
    /between 1 and 40 days/,
  );

  const mutableView = fullHistory[0]!;
  mutableView.minutes.input = 999;
  mutableView.dueItemIds.push("local-only");
  mutableView.skillRecords.speaking.score = 42;
  const reloadedHistory = await getDailyCheckpointHistory(uid, { endDate: currentDate, days: 40 }, db);
  assert.notEqual(reloadedHistory[0]!.minutes.input, 999);
  assert.equal(reloadedHistory[0]!.dueItemIds.includes("local-only"), false);
  assert.notEqual(reloadedHistory[0]!.skillRecords.speaking.score, 42);
});
