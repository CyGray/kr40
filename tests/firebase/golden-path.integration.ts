import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import {
  getLearnerWorkspace,
  getLearningSnapshot as getCoachLearningSnapshot,
  recordBossBattle,
  recordConversationAssessment,
  recordReviewResults,
} from "../../src/lib/firebase/coach-repository";
import {
  getLearningSnapshot,
  getTodayPlan,
  rebuildDerivedState,
  recordEvidence,
  recordLearningSession,
  type EvidenceInput,
  type LearningSessionInput,
} from "../../src/lib/firebase/repository";
import { runGetLearningSnapshot } from "../../src/mcp/tools";
import { seedKr40Day1 } from "../../src/server/bootstrap/seed";
import { todayDateKey } from "../../src/lib/firebase/paths";

const DATE = todayDateKey();
const TIMESTAMP = `${DATE}T01:00:00+08:00`;

function stableSnapshot<T extends Record<string, unknown>>(snapshot: T): T {
  const copy = structuredClone(snapshot) as T & { updatedAt?: unknown };
  delete copy.updatedAt;
  return copy;
}

test("golden path stays idempotent across seed, four strands, evidence, projection, workspace, and MCP", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-golden-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `golden-${process.pid}-${Date.now()}`;

  const firstSeed = await seedKr40Day1(uid, db);
  const secondSeed = await seedKr40Day1(uid, db);
  assert.equal(firstSeed.alreadySeeded, false);
  assert.equal(secondSeed.alreadySeeded, true);
  assert.equal(secondSeed.totalDocuments, 0);

  const sessions: LearningSessionInput[] = (["input", "study", "output", "fluency"] as const).map(
    (strand) => ({
      idempotencyKey: `${uid}-${strand}-session`,
      type: strand,
      strand,
      source: "pwa",
      timestamp: TIMESTAMP,
      durationSec: 600,
    }),
  );
  const sessionResults = [];
  for (const input of sessions) {
    sessionResults.push(await recordLearningSession(uid, input, db));
  }
  assert.equal(sessionResults.length, 4);
  assert.equal(new Set(sessionResults.map((result) => result.sessionId)).size, 4);

  const reviewInput = {
    idempotencyKey: `${uid}-productive-review`,
    source: "pwa" as const,
    timestamp: `${DATE}T02:00:00+08:00`,
    items: [{
      itemId: "day1-research",
      skill: "productiveVocabulary" as const,
      type: "spontaneous_production_success" as const,
      confidence: 0.9,
    }],
  };
  const review = await recordReviewResults(uid, reviewInput, db);
  assert.equal(review.duplicate, false);
  assert.equal(review.evidence.length, 1);

  const evidenceInput: EvidenceInput = {
    idempotencyKey: `${uid}-productive-evidence`,
    itemId: "day1-research",
    skill: "speaking",
    type: "spontaneous_production_success",
    source: "chatgpt_mcp",
    timestamp: `${DATE}T02:05:00+08:00`,
    sessionId: sessionResults[2]!.sessionId,
  };
  const evidence = await recordEvidence(uid, evidenceInput, db);
  assert.equal(evidence.duplicate, false);
  assert.equal(evidence.itemProgressUpdated, true);

  const assessmentInput = {
    idempotencyKey: `${uid}-conversation-assessment`,
    type: "professor_conversation" as const,
    source: "assessment" as const,
    timestamp: `${DATE}T02:10:00+08:00`,
    scenarioId: "day1-research-introduction",
    scores: { comprehension: 80, responseQuality: 75, repairAbility: 85 },
  };
  const assessment = await recordConversationAssessment(uid, assessmentInput, db);
  assert.equal(assessment.duplicate, false);
  assert.equal(assessment.evidenceIds.length, 3);

  const bossInput = {
    idempotencyKey: `${uid}-boss-battle`,
    type: "final_simulation" as const,
    source: "chatgpt_mcp" as const,
    timestamp: `${DATE}T02:15:00+08:00`,
    scores: { comprehension: 70, initiative: 65 },
  };
  const boss = await recordBossBattle(uid, bossInput, db);
  assert.equal(boss.duplicate, false);
  assert.equal(boss.evidenceIds.length, 2);

  const plan = await getTodayPlan(uid, DATE, db);
  assert.deepEqual(plan.minutes, { input: 10, study: 10, output: 10, fluency: 10 });
  assert.equal(plan.minimumMinutes, 40);
  assert.equal(plan.targetMinutes, 160);
  assert.deepEqual(plan.strands.map((strand) => strand.completedMinutes), [10, 10, 10, 10]);

  const beforeRebuild = stableSnapshot(await getLearningSnapshot(uid, DATE, db));
  assert.equal(beforeRebuild.today.minutes.output, 10);
  assert.ok((beforeRebuild.evidenceCount ?? 0) >= 7);
  assert.equal(beforeRebuild.sessionCount, 4);
  assert.equal(beforeRebuild.skillRecords?.speaking.known, true);
  assert.equal(beforeRebuild.productiveCounts?.productive, 1);

  const workspace = await getLearnerWorkspace(uid, DATE, db);
  assert.equal(workspace.date, DATE);
  assert.deepEqual(stableSnapshot(workspace.snapshot), beforeRebuild);
  assert.ok(workspace.items.some((item) => item.itemId === "day1-research"));
  assert.ok(workspace.scenarios.length > 0);
  assert.equal(workspace.sessions.length, 4);
  assert.ok(workspace.assessments.length >= 2);
  assert.equal(workspace.conferenceContext.context.contextId, "iw-fcv-2026");

  const evidenceCountBeforeReplay = (await db.collection(`users/${uid}/evidence`).get()).size;
  const sessionCountBeforeReplay = (await db.collection(`users/${uid}/sessions`).get()).size;
  assert.equal((await seedKr40Day1(uid, db)).totalDocuments, 0);
  for (const input of sessions) {
    const duplicate = await recordLearningSession(uid, input, db);
    assert.equal(duplicate.duplicate, true);
  }
  assert.equal((await recordReviewResults(uid, reviewInput, db)).duplicate, true);
  assert.equal((await recordEvidence(uid, evidenceInput, db)).duplicate, true);
  assert.equal((await recordConversationAssessment(uid, assessmentInput, db)).duplicate, true);
  assert.equal((await recordBossBattle(uid, bossInput, db)).duplicate, true);
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, evidenceCountBeforeReplay);
  assert.equal((await db.collection(`users/${uid}/sessions`).get()).size, sessionCountBeforeReplay);

  await rebuildDerivedState(uid, db);
  const afterFirstRebuild = stableSnapshot(await getLearningSnapshot(uid, DATE, db));
  await rebuildDerivedState(uid, db);
  const afterSecondRebuild = stableSnapshot(await getLearningSnapshot(uid, DATE, db));
  assert.deepEqual(afterFirstRebuild, beforeRebuild);
  assert.deepEqual(afterSecondRebuild, afterFirstRebuild);

  const adaptivePlan = await db.doc(`users/${uid}/curriculum/${DATE}`).get();
  assert.equal(adaptivePlan.data()?.adaptive, true);
  assert.deepEqual(
    (adaptivePlan.data()?.activities as Array<{ targetMinutes: number; minimumMinutes: number }>).map(
      (activity) => [activity.targetMinutes, activity.minimumMinutes],
    ),
    [[40, 10], [40, 10], [40, 10], [40, 10]],
  );

  const previousUid = process.env.KR40_USER_UID;
  const previousProject = process.env.FIREBASE_PROJECT_ID;
  process.env.KR40_USER_UID = uid;
  process.env.FIREBASE_PROJECT_ID = "demo-kr40";
  try {
    const mcp = await runGetLearningSnapshot({ date: DATE });
    assert.equal(mcp.isError, undefined);
    assert.ok(mcp.content[0]?.type === "text");
    const mcpSnapshot = JSON.parse(mcp.content[0].text) as Record<string, unknown>;
    const canonicalMcpSnapshot = await getCoachLearningSnapshot(uid, DATE, db);
    assert.deepEqual(stableSnapshot(mcpSnapshot), stableSnapshot(canonicalMcpSnapshot));
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
    if (previousProject === undefined) delete process.env.FIREBASE_PROJECT_ID;
    else process.env.FIREBASE_PROJECT_ID = previousProject;
  }
});
