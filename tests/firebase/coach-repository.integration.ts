import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

import {
  getConferenceContext,
  getDueItems,
  getItemProgress,
  getLearningSnapshot as getCoachLearningSnapshot,
  getLearnerWorkspace,
  getMilestoneProgress,
  getRecentSessions,
  getSkillBreakdown,
  recordEvidenceBatch,
  recordBossBattle,
  recordConversationAssessment,
  recordReviewResults,
  saveConferenceContext,
  searchLanguageItems,
} from "../../src/lib/firebase/coach-repository";
import { BOSS_BATTLES } from "../../src/data/kr40-seed";
import { createDailyCheckpoint } from "../../src/lib/firebase/checkpoints";
import { seedKr40Day1 } from "../../src/server/bootstrap/seed";
import { recordLearningSession } from "../../src/lib/firebase/repository";

test("coach repository exposes joined reads and idempotent observable writes", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-coach-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = "coach-integration-user";

  await seedKr40Day1(uid, db);
  const contextWrite = await saveConferenceContext(uid, {
    idempotencyKey: "coach-context-001",
    source: "pwa",
    timestamp: "2026-08-22T00:30:00.000Z",
    me: { name: "Kyle", university: "Example University" },
    research: { projectWhy: "Useful face recognition research conversation" },
    people: ["Dr. Oh"],
    topic: "LS-Face",
  }, db);
  const duplicateContextWrite = await saveConferenceContext(uid, {
    idempotencyKey: "coach-context-001",
    source: "pwa",
    timestamp: "2026-08-22T00:30:00.000Z",
    me: { name: "Kyle", university: "Example University" },
    research: { projectWhy: "Useful face recognition research conversation" },
    people: ["Dr. Oh"],
    topic: "LS-Face",
  }, db);
  const duplicateContextWithFreshTimestamp = await saveConferenceContext(uid, {
    idempotencyKey: "coach-context-001",
    source: "pwa",
    timestamp: "2026-08-23T00:30:00.000Z",
    me: { name: "Kyle", university: "Example University" },
    research: { projectWhy: "Useful face recognition research conversation" },
    people: ["Dr. Oh"],
    topic: "LS-Face",
  }, db);
  assert.equal(contextWrite.duplicate, false);
  assert.equal(duplicateContextWrite.duplicate, true);
  assert.equal(duplicateContextWithFreshTimestamp.duplicate, true);
  const contextDocument = await db.doc(`users/${uid}/conferenceContext/iw-fcv-2026`).get();
  assert.equal(contextDocument.data()?.title, "IW-FCV 2026 conference context");
  assert.equal(contextDocument.data()?.research?.project, "LS-Face");
  assert.deepEqual(contextDocument.data()?.research?.knownContext, [
    "The project concerns face recognition and computer vision.",
    "The project uses LBPH and SFace in a cascade.",
  ]);
  assert.equal(contextDocument.data()?.occurredAt?.toDate().toISOString(), "2026-08-22T00:30:00.000Z");
  assert.equal(contextDocument.data()?.source, "pwa");
  assert.equal(contextDocument.data()?.me?.name, "Kyle");
  assert.deepEqual(contextDocument.data()?.people, ["Dr. Oh"]);
  assert.equal(contextDocument.data()?.topic, "LS-Face");
  await db.doc(`users/${uid}/itemProgress/day1-research`).set({
    itemId: "day1-research",
    receptiveMastery: 0.4,
    productiveMastery: 0.2,
    automaticity: 0.1,
    stage: "productive",
    encounterCount: 1,
    recognitionCount: 1,
    recognitionFailureCount: 0,
    recallCount: 1,
    recallFailureCount: 0,
    spontaneousProductionCount: 1,
    productionErrorCount: 0,
    listeningComprehensionCount: 0,
    listeningComprehensionFailureCount: 0,
    fluencySuccessCount: 0,
    repairSuccessCount: 0,
    repairFailureCount: 0,
    consecutiveSuccesses: 1,
    dueAt: Timestamp.fromDate(new Date("2026-08-21T00:00:00.000Z")),
  });
  await db.doc(`users/${uid}/itemProgress/day1-paper`).set({
    itemId: "day1-paper",
    stage: "recognizable",
    dueAt: Timestamp.fromDate(new Date("2026-08-23T00:00:00.000Z")),
  });

  const due = await getDueItems(uid, undefined, 10, db);
  assert.equal(due.count, 2);
  assert.equal(due.items[0]?.item?.korean, "연구");
  assert.equal(due.items[0]?.progress?.itemId, "day1-research");
  assert.equal(due.items[1]?.progress?.itemId, "day1-paper");

  const item = await getItemProgress(uid, "day1-research", db);
  assert.equal(item.item?.english, "research");
  assert.equal(item.progress?.stage, "productive");

  const search = await searchLanguageItems(
    uid,
    "연구",
    undefined,
    undefined,
    10,
    db,
  );
  assert.ok(search.count >= 1);
  assert.ok(search.items.some((result) => result.itemId === "day1-research"));

  const session = await recordLearningSession(uid, {
    idempotencyKey: "coach-session-001",
    type: "conversation",
    strand: "output",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T01:00:00.000Z",
    durationSec: 600,
    koreanRatio: 0.7,
    repairAttempts: 2,
    successfulRepairs: 1,
  }, db);
  const recent = await getRecentSessions(uid, 10, db);
  assert.equal(recent.sessions[0]?.id, session.sessionId);
  assert.equal(recent.sessions[0]?.metrics.koreanRatio, 0.7);

  const reviewInput = {
    idempotencyKey: "coach-review-001",
    timestamp: "2026-08-22T01:05:00.000Z",
    source: "pwa" as const,
    sessionId: session.sessionId,
    items: [{
      itemId: "day1-research",
      skill: "productiveVocabulary" as const,
      type: "spontaneous_production_success" as const,
      confidence: 0.9,
    }],
  };
  const firstReview = await recordReviewResults(uid, reviewInput, db);
  const duplicateReview = await recordReviewResults(uid, reviewInput, db);
  const duplicateReviewWithFreshTimestamp = await recordReviewResults(uid, {
    ...reviewInput,
    timestamp: "2026-08-23T01:05:00.000Z",
  }, db);
  assert.equal(firstReview.duplicate, false);
  assert.equal(duplicateReview.duplicate, true);
  assert.equal(duplicateReviewWithFreshTimestamp.duplicate, true);
  assert.equal(duplicateReview.evidence[0]?.evidenceId, firstReview.evidence[0]?.evidenceId);
  const reviewEvidence = await db.doc(`users/${uid}/evidence/${firstReview.evidence[0]!.evidenceId}`).get();
  assert.equal(reviewEvidence.data()?.source, "pwa");
  assert.equal(reviewEvidence.data()?.timestamp?.toDate().toISOString(), reviewInput.timestamp);

  const pendingReviewSessionKey = "coach-review-pending-session-001";
  const pendingReview = await recordReviewResults(uid, {
    ...reviewInput,
    idempotencyKey: pendingReviewSessionKey,
    sessionId: "pending-review-session",
  }, db);
  assert.equal(pendingReview.duplicate, false);
  const pendingReviewEvidence = await db.doc(`users/${uid}/evidence/${pendingReview.evidence[0]!.evidenceId}`).get();
  assert.equal(pendingReviewEvidence.data()?.sessionId, "pending-review-session");
  assert.equal((await db.doc(`users/${uid}/idempotency/${pendingReviewSessionKey}`).get()).exists, true);
  const finalizedPendingReviewSession = await recordLearningSession(uid, {
    idempotencyKey: "coach-session-finalize-pending-review-001",
    sessionId: "pending-review-session",
    type: "review",
    strand: "study",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T01:06:00.000Z",
    durationSec: 300,
  }, db);
  assert.equal(finalizedPendingReviewSession.sessionId, "pending-review-session");

  const resumableReviewInput = {
    ...reviewInput,
    idempotencyKey: "coach-review-resume-001",
    timestamp: "2026-08-22T15:59:59.000Z",
    items: [{ ...reviewInput.items[0], type: "prompted_recall_success" as const }],
  };
  const firstResumableReview = await recordReviewResults(uid, resumableReviewInput, db);
  const resumableRoot = db.doc(`users/${uid}/idempotency/${resumableReviewInput.idempotencyKey}`);
  const committedRoot = await resumableRoot.get();
  assert.equal(committedRoot.data()?.timestamp, resumableReviewInput.timestamp);
  const evidenceBeforeResumption = await db.collection(`users/${uid}/evidence`).get();
  await resumableRoot.set({ status: "pending", completedChildren: [] }, { merge: true });
  const resumedReview = await recordReviewResults(uid, {
    ...resumableReviewInput,
    timestamp: "2026-08-22T16:00:00.000Z",
  }, db);
  assert.equal(resumedReview.duplicate, false);
  assert.equal(resumedReview.evidence[0]?.evidenceId, firstResumableReview.evidence[0]?.evidenceId);
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, evidenceBeforeResumption.size);
  const resumedEvidence = await db.doc(`users/${uid}/evidence/${firstResumableReview.evidence[0]!.evidenceId}`).get();
  assert.equal(resumedEvidence.data()?.timestamp?.toDate().toISOString(), resumableReviewInput.timestamp);
  const repairedSummary = db.doc(`users/${uid}/state/summary`);
  await repairedSummary.delete();
  assert.equal((await repairedSummary.get()).exists, false);
  await resumableRoot.set({ status: "pending", completedChildren: [] }, { merge: true });
  const repairedResumption = await recordReviewResults(uid, {
    ...resumableReviewInput,
    timestamp: "2026-08-23T16:00:00.000Z",
  }, db);
  assert.equal(repairedResumption.duplicate, false);
  assert.equal((await repairedSummary.get()).exists, true);
  assert.equal((await db.doc(`users/${uid}/dailyLogs/2026-08-23`).get()).exists, false);

  const currentCheckpoint = db.doc(`users/${uid}/checkpoints/2026-08-23`);
  const checkpointBeforeMultiReview = await currentCheckpoint.get();
  const checkpointRevisionBeforeMultiReview = Number(checkpointBeforeMultiReview.data()?.revision ?? 0);
  const researchProgressBeforeMultiReview = await getItemProgress(uid, "day1-research", db);
  const paperProgressBeforeMultiReview = await getItemProgress(uid, "day1-paper", db);
  const multiReview = await recordReviewResults(uid, {
    ...reviewInput,
    idempotencyKey: "coach-review-multi-001",
    timestamp: "2026-08-23T03:10:00.000Z",
    items: [
      {
        itemId: "day1-research",
        skill: "productiveVocabulary" as const,
        type: "prompted_recall_success" as const,
        confidence: 0.8,
      },
      {
        itemId: "day1-paper",
        skill: "grammarChunks" as const,
        type: "recognition_success" as const,
      },
    ],
  }, db);
  assert.equal(multiReview.duplicate, false);
  assert.equal(multiReview.evidence.length, 2);
  const researchProgressAfterMultiReview = await getItemProgress(uid, "day1-research", db);
  const paperProgressAfterMultiReview = await getItemProgress(uid, "day1-paper", db);
  assert.equal(
    researchProgressAfterMultiReview.progress?.recallCount,
    (researchProgressBeforeMultiReview.progress?.recallCount ?? 0) + 1,
  );
  assert.equal(
    paperProgressAfterMultiReview.progress?.recognitionCount,
    (paperProgressBeforeMultiReview.progress?.recognitionCount ?? 0) + 1,
  );
  const multiSummary = await repairedSummary.get();
  const multiEvidence = await db.collection(`users/${uid}/evidence`).get();
  assert.equal(multiSummary.data()?.evidenceCount, multiEvidence.size);
  const checkpointAfterMultiReview = await currentCheckpoint.get();
  // This fixture's event date is intentionally historical relative to the
  // server clock. Durable evidence still repairs the current derived summary,
  // but v1 checkpoint policy must never revise a past daily record.
  assert.equal(
    Number(checkpointAfterMultiReview.data()?.revision ?? 0),
    checkpointRevisionBeforeMultiReview,
  );

  const evidenceBeforeBatch = await db.collection(`users/${uid}/evidence`).get();
  const batchInput = {
    idempotencyKey: "coach-evidence-batch-001",
    timestamp: "2026-08-22T01:06:00.000Z",
    source: "chatgpt_mcp" as const,
    sessionId: session.sessionId,
    items: [
      {
        itemId: "day1-research",
        skill: "productiveVocabulary" as const,
        type: "prompted_recall_success" as const,
        confidence: 0.8,
      },
      {
        itemId: "day1-paper",
        skill: "grammarChunks" as const,
        type: "recognition_success" as const,
      },
    ],
  };
  const firstEvidenceBatch = await recordEvidenceBatch(uid, batchInput, db);
  const batchProgressBeforeRetry = await getItemProgress(uid, "day1-research", db);
  const summaryReference = db.doc(`users/${uid}/state/summary`);
  await summaryReference.delete();
  assert.equal((await summaryReference.get()).exists, false);
  const duplicateEvidenceBatch = await recordEvidenceBatch(uid, {
    ...batchInput,
    timestamp: "2026-08-23T01:06:00.000Z",
  }, db);
  assert.equal(firstEvidenceBatch.duplicate, false);
  assert.equal(firstEvidenceBatch.evidence.length, 2);
  assert.equal(duplicateEvidenceBatch.duplicate, true);
  assert.deepEqual(
    duplicateEvidenceBatch.evidence.map((item) => item.evidenceId),
    firstEvidenceBatch.evidence.map((item) => item.evidenceId),
  );
  assert.equal((await summaryReference.get()).exists, true);
  const evidenceAfterBatch = await db.collection(`users/${uid}/evidence`).get();
  assert.equal(evidenceAfterBatch.size, evidenceBeforeBatch.size + 2);
  const batchEvidenceDocument = await db.doc(`users/${uid}/evidence/${firstEvidenceBatch.evidence[0]!.evidenceId}`).get();
  assert.equal(batchEvidenceDocument.data()?.timestamp?.toDate().toISOString(), batchInput.timestamp);
  const batchProgressAfterRetry = await getItemProgress(uid, "day1-research", db);
  assert.equal(batchProgressAfterRetry.progress?.recallCount, batchProgressBeforeRetry.progress?.recallCount);
  assert.equal(batchProgressAfterRetry.progress?.encounterCount, batchProgressBeforeRetry.progress?.encounterCount);
  await assert.rejects(
    () => recordEvidenceBatch(uid, {
      ...batchInput,
      items: [{ ...batchInput.items[0], type: "production_error" as const }],
    }, db),
    /Idempotency key payload conflict/,
  );
  const missingBatchKey = "coach-evidence-batch-missing-001";
  await assert.rejects(
    () => recordEvidenceBatch(uid, {
      ...batchInput,
      idempotencyKey: missingBatchKey,
      items: [
        batchInput.items[0],
        { ...batchInput.items[1], itemId: "missing-language-item" },
      ],
    }, db),
    /learning item not found/,
  );
  const evidenceAfterMissingBatch = await db.collection(`users/${uid}/evidence`).get();
  assert.equal(evidenceAfterMissingBatch.size, evidenceAfterBatch.size);
  assert.equal((await db.doc(`users/${uid}/idempotency/${missingBatchKey}`).get()).exists, false);
  const pendingRootSessionBatchKey = "coach-evidence-batch-pending-session-001";
  const pendingRootSessionBatch = await recordEvidenceBatch(uid, {
    ...batchInput,
    idempotencyKey: pendingRootSessionBatchKey,
    sessionId: "pending-learning-session",
    items: [batchInput.items[0]],
  }, db);
  assert.equal(pendingRootSessionBatch.duplicate, false);
  const pendingRootSessionEvidence = await db.doc(`users/${uid}/evidence/${pendingRootSessionBatch.evidence[0]!.evidenceId}`).get();
  assert.equal(pendingRootSessionEvidence.data()?.sessionId, "pending-learning-session");
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, evidenceAfterBatch.size + 1);
  assert.equal((await db.doc(`users/${uid}/idempotency/${pendingRootSessionBatchKey}`).get()).exists, true);
  const pendingItemSessionBatchKey = "coach-evidence-batch-pending-item-session-001";
  const pendingItemSessionBatch = await recordEvidenceBatch(uid, {
    ...batchInput,
    idempotencyKey: pendingItemSessionBatchKey,
    sessionId: undefined,
    items: [{ ...batchInput.items[0], sessionId: "pending-learning-session" }],
  }, db);
  assert.equal(pendingItemSessionBatch.duplicate, false);
  const pendingItemSessionEvidence = await db.doc(`users/${uid}/evidence/${pendingItemSessionBatch.evidence[0]!.evidenceId}`).get();
  assert.equal(pendingItemSessionEvidence.data()?.sessionId, "pending-learning-session");
  assert.equal((await db.collection(`users/${uid}/evidence`).get()).size, evidenceAfterBatch.size + 2);
  assert.equal((await db.doc(`users/${uid}/idempotency/${pendingItemSessionBatchKey}`).get()).exists, true);
  const batchProgress = await getItemProgress(uid, "day1-research", db);
  assert.ok((batchProgress.progress?.recallCount ?? 0) >= 1);

  const breakdown = await getSkillBreakdown(uid, "2026-08-22T01:10:00.000Z", db);
  assert.equal((breakdown.skillRecords as Record<string, { known: boolean }>).productiveVocabulary.known, true);

  const assessmentInput = {
    idempotencyKey: "coach-assessment-001",
    type: "professor_conversation" as const,
    source: "assessment" as const,
    timestamp: "2026-08-22T02:00:00.000Z",
    scenarioId: "day1-research-introduction",
    scores: { comprehension: 80, responseQuality: 75, repairAbility: 70 },
    metrics: { durationSec: 900, koreanRatio: 0.75, repairAttempts: 2, successfulRepairs: 2 },
  };
  const pendingAssessmentSessionKey = "coach-assessment-pending-session-001";
  const pendingAssessment = await recordConversationAssessment(uid, {
    ...assessmentInput,
    idempotencyKey: pendingAssessmentSessionKey,
    sessionId: "pending-assessment-session",
    metrics: undefined,
  }, db);
  assert.equal(pendingAssessment.duplicate, false);
  const pendingAssessmentDocument = await db.doc(`users/${uid}/assessments/${pendingAssessment.assessmentId}`).get();
  assert.equal(pendingAssessmentDocument.data()?.sessionId, "pending-assessment-session");
  assert.equal((await db.doc(`users/${uid}/idempotency/${pendingAssessmentSessionKey}`).get()).exists, true);
  const assessment = await recordConversationAssessment(uid, assessmentInput, db);
  const duplicateAssessment = await recordConversationAssessment(uid, {
    ...assessmentInput,
    timestamp: "2026-08-23T02:00:00.000Z",
  }, db);
  assert.equal(assessment.duplicate, false);
  assert.equal(assessment.evidenceIds.length, 3);
  assert.equal(duplicateAssessment.duplicate, true);
  assert.equal(duplicateAssessment.assessmentId, assessment.assessmentId);
  const assessmentDocument = await db.doc(`users/${uid}/assessments/${assessment.assessmentId}`).get();
  assert.equal(assessmentDocument.data()?.startedAt?.toDate().toISOString(), assessmentInput.timestamp);
  const assessmentSession = await db.doc(`users/${uid}/sessions/${assessment.sessionId}`).get();
  assert.equal(assessmentSession.data()?.source, "assessment");

  const boss = await recordBossBattle(uid, {
    idempotencyKey: "coach-boss-001",
    type: "final_simulation",
    source: "chatgpt_mcp",
    timestamp: "2026-08-22T03:00:00.000Z",
    scores: { comprehension: 65, initiative: 60 },
  }, db);
  assert.equal(boss.evidenceIds.length, 2);

  const futureAssessmentId = "coach-future-baseline-001";
  await db.doc(`users/${uid}/assessments/${futureAssessmentId}`).set({
    assessmentId: futureAssessmentId,
    type: "baseline",
    missionDay: 1,
    startedAt: Timestamp.fromDate(new Date("2026-08-23T00:00:00.000Z")),
    source: "assessment",
    scores: { comprehension: 99 },
    evidenceIds: ["future-evidence"],
    bossBattle: false,
    status: "completed",
  });

  const milestones = await getMilestoneProgress(uid, "2026-08-22T03:10:00.000Z", db);
  assert.equal(milestones.milestones.some((milestone) => milestone.type === "baseline" && milestone.status === "recorded"), true);
  assert.equal(milestones.milestones.some((milestone) => milestone.type === "professor_conversation" && milestone.status === "recorded"), true);
  assert.equal(milestones.milestones.some((milestone) => milestone.type === "final_simulation" && milestone.status === "recorded"), true);
  assert.notEqual(
    milestones.milestones.find((milestone) => milestone.type === "baseline")?.assessment?.assessmentId,
    futureAssessmentId,
  );

  const conference = await getConferenceContext(uid, db);
  assert.equal(conference.source, "firestore");
  assert.equal((conference.context.me as { name?: string }).name, "Kyle");
  assert.equal((conference.context.research as { project?: string }).project, "LS-Face");
  assert.ok(conference.scenarios.length >= 1);

  await createDailyCheckpoint(
    uid,
    "2026-08-22",
    "2026-08-22T03:10:00.000Z",
    db,
  );

  const workspace = await getLearnerWorkspace(uid, "2026-08-22", db);
  assert.equal(workspace.date, "2026-08-22");
  assert.equal(workspace.snapshot.date, "2026-08-22");
  assert.ok(workspace.items.length > 0 && workspace.items.length <= 100);
  assert.ok(workspace.scenarios.length > 0 && workspace.scenarios.length <= 50);
  assert.ok(workspace.sessions.length > 0 && workspace.sessions.length <= 20);
  assert.ok(workspace.assessments.length > 0 && workspace.assessments.length <= 20);
  assert.equal(workspace.conferenceContext.context.topic, "LS-Face");
  assert.equal(workspace.history.length, 1);
  assert.equal(workspace.history[0]?.date, "2026-08-22");
  assert.equal(workspace.history[0]?.day, workspace.history[0]?.missionDay);
  assert.equal(typeof workspace.history[0]?.readiness, "number");
  assert.equal(typeof workspace.history[0]?.readinessKnown, "boolean");
  assert.equal(typeof workspace.history[0]?.readinessConfidence, "number");
  assert.ok(workspace.history[0]?.skills.speaking === null || typeof workspace.history[0]?.skills.speaking === "number");
  assert.equal(typeof workspace.history[0]?.skillConfidence.speaking, "number");
  assert.deepEqual(workspace.history[0]?.minutes, workspace.history[0]?.minutesByStrand);
  assert.equal(typeof workspace.history[0]?.productiveCounts.productive, "number");
  assert.equal(typeof workspace.history[0]?.dueItems, "number");
  assert.equal(typeof workspace.history[0]?.metrics.learningMinutes, "number");
  assert.equal(typeof workspace.history[0]?.metrics.englishEscapes, "number");
  assert.equal(typeof workspace.history[0]?.metrics.repairAttempts, "number");
  assert.equal(typeof workspace.history[0]?.metrics.successfulRepairs, "number");
  assert.equal(typeof workspace.history[0]?.metrics.productiveItemsObserved, "number");
  assert.equal(Object.hasOwn(workspace.history[0] as object, "diagnostics"), false);
  assert.equal(Object.hasOwn(workspace.history[0] as object, "semanticFingerprint"), false);
  assert.equal(workspace.readinessHistory.length, 1);
  assert.ok(Object.values(workspace.skillHistory).every((points) => points.length === 1));

  const coachSnapshot = await getCoachLearningSnapshot(uid, "2026-08-22", db);
  assert.equal(typeof coachSnapshot.phase, "string");
  assert.equal(typeof coachSnapshot.readinessConfidence, "number");
  assert.deepEqual(Object.keys(coachSnapshot.skills).sort(), [
    "automaticity",
    "conference",
    "grammarChunks",
    "listening",
    "productiveVocabulary",
    "pronunciation",
    "speaking",
  ]);
  assert.ok(coachSnapshot.targets.grammar.length <= 6);
  assert.ok(coachSnapshot.targets.chunks.length <= 6);
  assert.ok(Array.isArray(coachSnapshot.recentConversationMetrics));
  assert.equal(Object.hasOwn(coachSnapshot as object, "items"), false);
  assert.equal(Object.hasOwn(coachSnapshot as object, "evidence"), false);
  assert.equal(coachSnapshot.skills.pronunciation, null);
  assert.equal(coachSnapshot.skillState.pronunciation?.score, null);
  assert.equal(coachSnapshot.skillState.pronunciation?.known, false);
  const diagnostics = breakdown.diagnostics as { skills?: Record<string, { score?: number | null; evidenceCount?: number; signalSummary?: string[] }> };
  assert.equal(typeof diagnostics.skills?.speaking?.evidenceCount, "number");
  assert.ok((diagnostics.skills?.speaking?.signalSummary?.length ?? 0) > 0);
  assert.equal((breakdown.skills as Record<string, number | null>).pronunciation, null);

  const workspaceBoundsBatch = db.batch();
  for (let index = 0; index < 101; index += 1) {
    const suffix = String(index).padStart(3, "0");
    const itemId = `zz-extra-item-${suffix}`;
    workspaceBoundsBatch.set(db.doc(`users/${uid}/languageItems/${itemId}`), {
      type: "lexeme",
      korean: `추가 ${index}`,
      english: `extra ${index}`,
      tags: [],
      difficulty: 0.1,
      importance: 0.1,
      conferenceRelevance: 0.1,
    });
    workspaceBoundsBatch.set(db.doc(`users/${uid}/itemProgress/${itemId}`), { itemId });
  }
  for (let index = 0; index < 51; index += 1) {
    const scenarioId = `zz-extra-scenario-${String(index).padStart(3, "0")}`;
    workspaceBoundsBatch.set(db.doc(`users/${uid}/scenarios/${scenarioId}`), {
      scenarioId,
      category: "research",
      title: scenarioId,
      objective: "Bounded workspace scenario",
      prompts: ["Continue."],
      tags: [],
      difficulty: 0.1,
      conferenceRelevance: 0.5,
      active: true,
    });
  }
  for (let index = 0; index < 25; index += 1) {
    const sessionId = `zz-extra-session-${String(index).padStart(3, "0")}`;
    workspaceBoundsBatch.set(db.doc(`users/${uid}/sessions/${sessionId}`), {
      sessionId,
      type: "conversation",
      strand: "output",
      source: "pwa",
      timestamp: Timestamp.fromDate(new Date(`2026-08-24T00:${String(index).padStart(2, "0")}:00.000Z`)),
      durationSec: 60,
    });
  }
  for (let index = 0; index < 15; index += 1) {
    const assessmentId = `zz-extra-assessment-${String(index).padStart(3, "0")}`;
    workspaceBoundsBatch.set(db.doc(`users/${uid}/assessments/${assessmentId}`), {
      assessmentId,
      type: "guided_conversation",
      missionDay: 1,
      startedAt: Timestamp.fromDate(new Date(`2026-08-20T00:${String(index).padStart(2, "0")}:00.000Z`)),
      source: "assessment",
      scores: {},
      evidenceIds: [],
      bossBattle: false,
      status: "completed",
    });
  }
  await workspaceBoundsBatch.commit();

  const boundedWorkspace = await getLearnerWorkspace(uid, "2026-08-22", db);
  assert.equal(boundedWorkspace.items.length, 100);
  assert.equal(boundedWorkspace.items.some((item) => item.itemId === "zz-extra-item-100"), false);
  assert.deepEqual(
    boundedWorkspace.items.map((item) => item.itemId),
    [...boundedWorkspace.items].map((item) => item.itemId).sort(),
  );

  assert.equal(boundedWorkspace.scenarios.length, 50);
  assert.ok(boundedWorkspace.scenarios.some((scenario) => !String(scenario.id).startsWith("zz-extra-scenario-")));
  assert.ok(boundedWorkspace.scenarios.filter((scenario) => String(scenario.id).startsWith("zz-extra-scenario-")).length < 51);
  assert.deepEqual(
    boundedWorkspace.scenarios.map((scenario) => scenario.id),
    [...boundedWorkspace.scenarios]
      .sort((left, right) => Number(right.conferenceRelevance) - Number(left.conferenceRelevance) || String(left.id).localeCompare(String(right.id)))
      .map((scenario) => scenario.id),
  );

  assert.ok(boundedWorkspace.sessions.length > 0 && boundedWorkspace.sessions.length <= 20);
  assert.equal(boundedWorkspace.sessions.some((session) => session.id.startsWith("zz-extra-session-")), false);
  assert.deepEqual(
    boundedWorkspace.sessions.map((session) => session.id),
    [...boundedWorkspace.sessions]
      .sort((left, right) => right.startedAt.localeCompare(left.startedAt) || left.id.localeCompare(right.id))
      .map((session) => session.id),
  );
  const requestedRecentSessions = await getRecentSessions(uid, 7, db);
  assert.equal(requestedRecentSessions.sessions.length, 7);
  assert.equal(requestedRecentSessions.sessions[0]?.id, "zz-extra-session-024");

  assert.equal(boundedWorkspace.assessments.length, 20);
  for (const bossBattle of BOSS_BATTLES) {
    assert.equal(
      boundedWorkspace.assessments.some((assessment) => assessment.assessmentId === bossBattle.assessmentId),
      true,
      `seeded boss record missing: ${bossBattle.assessmentId}`,
    );
  }
  assert.deepEqual(
    boundedWorkspace.assessments.map((assessment) => assessment.assessmentId),
    [...boundedWorkspace.assessments]
      .sort((left, right) => (right.completedAt ?? right.startedAt ?? "").localeCompare(left.completedAt ?? left.startedAt ?? "") || left.assessmentId.localeCompare(right.assessmentId))
      .map((assessment) => assessment.assessmentId),
  );
});

test("coach due reads keep earliest due items and current targets beyond inventory cap", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-coach-due-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = "coach-due-priority-user";
  const date = "2026-08-22";
  const dueCount = 110;
  const targetItemId = `zz-priority-item-${String(dueCount - 1).padStart(3, "0")}`;

  await seedKr40Day1(uid, db);
  const inventoryBatch = db.batch();
  for (let index = 0; index < dueCount; index += 1) {
    const itemId = `zz-priority-item-${String(index).padStart(3, "0")}`;
    inventoryBatch.set(db.doc(`users/${uid}/languageItems/${itemId}`), {
      type: "grammar",
      korean: `우선 문법 ${index}`,
      english: `Priority grammar ${index}`,
      tags: ["priority"],
      difficulty: 0.3,
      importance: 0.9,
      conferenceRelevance: 0.9,
    });
    inventoryBatch.set(db.doc(`users/${uid}/itemProgress/${itemId}`), {
      itemId,
      stage: "recognizable",
      dueAt: Timestamp.fromDate(new Date(Date.parse("2026-08-20T00:00:00.000Z") + index * 60_000)),
    });
  }
  await inventoryBatch.commit();
  await db.doc(`users/${uid}/state/summary`).set({
    version: 2,
    dueItems: dueCount,
    skills: {},
    skillRecords: {},
    updatedAt: Timestamp.fromDate(new Date("2026-08-22T00:00:00.000Z")),
  });
  await db.doc(`users/${uid}/curriculum/${date}`).set({
    date,
    missionDay: 1,
    activities: [
      {
        id: "priority-input",
        strand: "input",
        type: "input",
        title: "Priority input",
        targetMinutes: 40,
        minimumMinutes: 10,
      },
      {
        id: "priority-study",
        strand: "study",
        type: "study",
        title: "Priority grammar target",
        targetMinutes: 40,
        minimumMinutes: 10,
        itemIds: [targetItemId],
      },
      {
        id: "priority-output",
        strand: "output",
        type: "output",
        title: "Priority output",
        targetMinutes: 40,
        minimumMinutes: 10,
      },
      {
        id: "priority-fluency",
        strand: "fluency",
        type: "fluency",
        title: "Priority fluency",
        targetMinutes: 40,
        minimumMinutes: 10,
      },
    ],
  });

  const due = await getDueItems(uid, undefined, 5, db);
  assert.equal(due.count, 5);
  assert.deepEqual(
    due.items.map((item) => item.progress?.itemId),
    [0, 1, 2, 3, 4].map((index) => `zz-priority-item-${String(index).padStart(3, "0")}`),
  );
  assert.equal(due.items[0]?.item?.english, "Priority grammar 0");

  const workspace = await getLearnerWorkspace(uid, date, db);
  assert.equal(workspace.items.length, 100);
  assert.equal(workspace.items.some((item) => item.itemId === targetItemId), false);

  const snapshot = await getCoachLearningSnapshot(uid, date, db);
  assert.equal(snapshot.dueItems, dueCount);
  assert.equal(snapshot.dueSummary.unavailable, true);
  assert.deepEqual(snapshot.dueSummary.itemIds, []);
  assert.equal(snapshot.dueSummary.visibleCount, dueCount);
  assert.equal(snapshot.dueSummary.visibleItemCount, 0);
  assert.equal(snapshot.targets.unavailable, true);
  assert.deepEqual(snapshot.targets.grammar, []);
});

test("coach historical due and targets stop at Manila mission-day cutoff", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-coach-manila-cutoff-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = "coach-manila-cutoff-user";
  const date = "2026-08-22";
  const beforeItemId = "00-manila-boundary-before";
  const tomorrowItemId = "00-manila-boundary-tomorrow";

  await seedKr40Day1(uid, db);
  const boundaryBatch = db.batch();
  for (const [itemId, english, dueAt] of [
    [beforeItemId, "Manila before midnight", "2026-08-22T15:59:59.000Z"],
    [tomorrowItemId, "Manila tomorrow", "2026-08-22T16:00:00.000Z"],
  ] as const) {
    boundaryBatch.set(db.doc(`users/${uid}/languageItems/${itemId}`), {
      type: "grammar",
      korean: `경계 ${itemId}`,
      english,
      tags: ["boundary"],
      difficulty: 0.2,
      importance: 0.8,
      conferenceRelevance: 0.8,
    });
    boundaryBatch.set(db.doc(`users/${uid}/itemProgress/${itemId}`), {
      itemId,
      stage: "recognizable",
      dueAt: Timestamp.fromDate(new Date(dueAt)),
    });
  }
  boundaryBatch.set(db.doc(`users/${uid}/state/summary`), {
    version: 2,
    dueItems: 1,
    skills: {},
    skillRecords: {},
    updatedAt: Timestamp.fromDate(new Date("2026-08-22T15:59:59.000Z")),
  });
  boundaryBatch.set(db.doc(`users/${uid}/curriculum/${date}`), {
    date,
    missionDay: 1,
    activities: [{
      id: "boundary-study",
      strand: "study",
      type: "study",
      title: "Boundary grammar",
      targetMinutes: 20,
      minimumMinutes: 5,
      itemIds: [beforeItemId, tomorrowItemId],
    }],
  });
  await boundaryBatch.commit();

  await assert.rejects(
    () => getDueItems(uid, "2026-08-22T15:59:59.999Z", 10, db),
    /current-only/,
  );
  await assert.rejects(
    () => getDueItems(uid, "2026-08-22T16:00:00.000Z", 10, db),
    /current-only/,
  );

  const workspace = await getLearnerWorkspace(uid, date, db);
  assert.ok(workspace.items.some((item) => item.itemId === tomorrowItemId));
  const snapshot = await getCoachLearningSnapshot(uid, date, db);
  assert.equal(snapshot.dueItems, 1);
  assert.equal(snapshot.dueSummary.visibleCount, snapshot.dueItems);
  assert.equal(snapshot.dueSummary.visibleItemCount, 0);
  assert.deepEqual(snapshot.dueSummary.itemIds, []);
  assert.equal(snapshot.dueSummary.unavailable, true);
  assert.equal(snapshot.targets.unavailable, true);
  assert.deepEqual(snapshot.targets.grammar, []);
});
