import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

import {
  getConferenceContext,
  getDueItems,
  getItemProgress,
  getLearnerWorkspace,
  getMilestoneProgress,
  getRecentSessions,
  getSkillBreakdown,
  recordBossBattle,
  recordConversationAssessment,
  recordReviewResults,
  saveConferenceContext,
  searchLanguageItems,
} from "../../src/lib/firebase/coach-repository";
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
  assert.equal(contextWrite.duplicate, false);
  assert.equal(duplicateContextWrite.duplicate, true);
  const contextDocument = await db.doc(`users/${uid}/conferenceContext/iw-fcv-2026`).get();
  assert.equal(contextDocument.data()?.title, "IW-FCV 2026 conference context");
  assert.equal(contextDocument.data()?.research?.project, "LS-Face");
  assert.deepEqual(contextDocument.data()?.research?.knownContext, [
    "The project concerns face recognition and computer vision.",
    "The project uses LBPH and SFace in a cascade.",
  ]);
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

  const due = await getDueItems(uid, "2026-08-22T00:00:00.000Z", 10, db);
  assert.equal(due.count, 1);
  assert.equal(due.items[0]?.item?.korean, "연구");
  assert.equal(due.items[0]?.progress?.itemId, "day1-research");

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
  assert.equal(firstReview.duplicate, false);
  assert.equal(duplicateReview.duplicate, true);
  assert.equal(duplicateReview.evidence[0]?.evidenceId, firstReview.evidence[0]?.evidenceId);
  const reviewEvidence = await db.doc(`users/${uid}/evidence/${firstReview.evidence[0]!.evidenceId}`).get();
  assert.equal(reviewEvidence.data()?.source, "pwa");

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
  const assessment = await recordConversationAssessment(uid, assessmentInput, db);
  const duplicateAssessment = await recordConversationAssessment(uid, assessmentInput, db);
  assert.equal(assessment.duplicate, false);
  assert.equal(assessment.evidenceIds.length, 3);
  assert.equal(duplicateAssessment.duplicate, true);
  assert.equal(duplicateAssessment.assessmentId, assessment.assessmentId);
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

  const milestones = await getMilestoneProgress(uid, "2026-08-22T03:10:00.000Z", db);
  assert.equal(milestones.milestones.some((milestone) => milestone.type === "baseline" && milestone.status === "recorded"), true);
  assert.equal(milestones.milestones.some((milestone) => milestone.type === "professor_conversation" && milestone.status === "recorded"), true);
  assert.equal(milestones.milestones.some((milestone) => milestone.type === "final_simulation" && milestone.status === "recorded"), true);

  const conference = await getConferenceContext(uid, db);
  assert.equal(conference.source, "firestore");
  assert.equal((conference.context.me as { name?: string }).name, "Kyle");
  assert.equal((conference.context.research as { project?: string }).project, "LS-Face");
  assert.ok(conference.scenarios.length >= 1);

  const workspace = await getLearnerWorkspace(uid, "2026-08-22", db);
  assert.equal(workspace.date, "2026-08-22");
  assert.equal(workspace.snapshot.date, "2026-08-22");
  assert.ok(workspace.items.length > 0 && workspace.items.length <= 100);
  assert.ok(workspace.scenarios.length > 0 && workspace.scenarios.length <= 50);
  assert.ok(workspace.sessions.length > 0 && workspace.sessions.length <= 20);
  assert.ok(workspace.assessments.length > 0 && workspace.assessments.length <= 20);
  assert.equal(workspace.conferenceContext.context.topic, "LS-Face");
});
