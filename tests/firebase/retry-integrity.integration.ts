import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import { seedKr40Day1 } from "../../src/server/bootstrap/seed";
import {
  recordEvidence,
  recordLearningSession,
} from "../../src/lib/firebase/repository";
import {
  recordBossBattle,
  recordConversationAssessment,
  recordReviewResults,
  saveConferenceContext,
} from "../../src/lib/firebase/coach-repository";
import { requestHash, RetryIntegrityConflictError } from "../../src/server/retry-integrity";

test("Firestore retry envelopes bind payloads, resume pending review, and heal projections", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-retry-integrity-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `retry-integrity-${process.pid}`;
  await seedKr40Day1(uid, db);

  const sessionInput = {
    idempotencyKey: "retry-session-root",
    type: "conversation" as const,
    strand: "output" as const,
    source: "pwa" as const,
    timestamp: "2026-08-22T01:00:00.000Z",
    durationSec: 60,
  };
  const session = await recordLearningSession(uid, sessionInput, db);
  assert.equal((await db.doc(`users/${uid}/idempotency/retry-session-root`).get()).data()?.requestHash?.length, 64);
  await assert.rejects(
    recordLearningSession(uid, { ...sessionInput, durationSec: 61 }, db),
    (error: unknown) => error instanceof RetryIntegrityConflictError,
  );

  const evidenceInput = {
    idempotencyKey: "retry-evidence-root",
    itemId: "day1-research",
    skill: "speaking" as const,
    type: "spontaneous_production_success" as const,
    source: "pwa" as const,
    timestamp: "2026-08-22T01:02:00.000Z",
    sessionId: session.sessionId,
  };
  const evidence = await recordEvidence(uid, evidenceInput, db);
  await assert.rejects(
    recordEvidence(uid, { ...evidenceInput, notes: "different payload" }, db),
    (error: unknown) => error instanceof RetryIntegrityConflictError,
  );
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, 1);
  assert.equal((await db.doc(`users/${uid}/idempotency/retry-evidence-root`).get()).data()?.requestHash?.length, 64);
  assert.ok(evidence.evidenceId);

  const reviewTimestamp = "2026-08-22T02:00:00.000Z";
  const reviewInput = {
    idempotencyKey: "retry-review-pending",
    timestamp: reviewTimestamp,
    source: "pwa" as const,
    items: [{
      itemId: "day1-research",
      skill: "productiveVocabulary" as const,
      type: "spontaneous_production_success" as const,
      confidence: 0.9,
    }],
  };
  const reviewHash = requestHash({
    operation: "record_review_results",
    timestamp: new Date(reviewTimestamp).toISOString(),
    source: "pwa",
    items: reviewInput.items,
  });
  await db.doc(`users/${uid}/idempotency/${reviewInput.idempotencyKey}`).set({
    operation: "record_review_results",
    idempotencyKey: reviewInput.idempotencyKey,
    requestHash: reviewHash,
    status: "pending",
    completedChildren: [],
  });
  const review = await recordReviewResults(uid, reviewInput, db);
  assert.equal(review.duplicate, false);
  const reviewEnvelope = await db.doc(`users/${uid}/idempotency/${reviewInput.idempotencyKey}`).get();
  assert.equal(reviewEnvelope.data()?.status, "completed");
  assert.equal(reviewEnvelope.data()?.requestHash, reviewHash);

  await db.doc(`users/${uid}/state/summary`).delete();
  const healedReview = await recordReviewResults(uid, reviewInput, db);
  assert.equal(healedReview.duplicate, true);
  assert.equal((await db.doc(`users/${uid}/state/summary`).get()).exists, true);
  await assert.rejects(
    recordReviewResults(uid, {
      ...reviewInput,
      items: [{ ...reviewInput.items[0]!, confidence: 0.8 }],
    }, db),
    (error: unknown) => error instanceof RetryIntegrityConflictError,
  );

  const missingReview = {
    ...reviewInput,
    idempotencyKey: "retry-review-missing-item",
    items: [{ ...reviewInput.items[0]!, itemId: "does-not-exist" }],
  };
  await assert.rejects(recordReviewResults(uid, missingReview, db), /learning item not found/);
  assert.equal((await db.doc(`users/${uid}/idempotency/${missingReview.idempotencyKey}`).get()).exists, false);

  const assessmentInput = {
    idempotencyKey: "retry-assessment-root",
    type: "professor_conversation" as const,
    source: "assessment" as const,
    timestamp: "2026-08-22T03:00:00.000Z",
    scores: { comprehension: 80, responseQuality: 75 },
    metrics: { durationSec: 60, koreanRatio: 0.7, repairAttempts: 1, successfulRepairs: 1 },
  };
  const assessment = await recordConversationAssessment(uid, assessmentInput, db);
  assert.equal((await db.doc(`users/${uid}/assessments/${assessment.assessmentId}`).get()).data()?.status, "completed");
  const beforeDuplicate = await db.collection(`users/${uid}/evidence`).get();
  const duplicateAssessment = await recordConversationAssessment(uid, assessmentInput, db);
  assert.equal(duplicateAssessment.duplicate, true);
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, beforeDuplicate.size);

  const collisionId = "retry-assessment-collision";
  await db.doc(`users/${uid}/assessments/${collisionId}`).set({ assessmentId: collisionId, status: "available" });
  const beforeCollisionSessions = (await db.collection(`users/${uid}/sessions`).get()).size;
  const beforeCollisionEvidence = (await db.collection(`users/${uid}/evidence`).get()).size;
  await assert.rejects(
    recordConversationAssessment(uid, {
      ...assessmentInput,
      idempotencyKey: "retry-assessment-collision-root",
      assessmentId: collisionId,
      metrics: { durationSec: 60 },
    }, db),
    (error: unknown) => error instanceof RetryIntegrityConflictError,
  );
  assert.equal((await db.collection(`users/${uid}/sessions`).get()).size, beforeCollisionSessions);
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, beforeCollisionEvidence);

  const boss = await recordBossBattle(uid, {
    idempotencyKey: "retry-boss-root",
    type: "final_simulation",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T04:00:00.000Z",
    scores: { initiative: 70 },
  }, db);
  const duplicateBoss = await recordBossBattle(uid, {
    idempotencyKey: "retry-boss-root",
    type: "final_simulation",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T04:00:00.000Z",
    scores: { initiative: 70 },
  }, db);
  assert.equal(duplicateBoss.duplicate, true);
  assert.equal(boss.evidenceIds.length, 1);

  const contextInput = {
    idempotencyKey: "retry-context-root",
    source: "pwa" as const,
    timestamp: "2026-08-22T05:00:00.000Z",
    me: { name: "Kyle" },
  };
  await saveConferenceContext(uid, contextInput, db);
  await assert.rejects(
    saveConferenceContext(uid, { ...contextInput, me: { name: "Different" } }, db),
    (error: unknown) => error instanceof RetryIntegrityConflictError,
  );
  assert.equal((await db.doc(`users/${uid}/idempotency/retry-context-root`).get()).data()?.requestHash?.length, 64);
});
