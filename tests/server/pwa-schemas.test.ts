import assert from "node:assert/strict";
import test from "node:test";

import {
  pwaBossBattleSchema,
  pwaConferenceContextSchema,
  pwaConversationAssessmentSchema,
  pwaEvidenceSchema,
  pwaExportQuerySchema,
  pwaLearningSessionSchema,
  pwaFinishCoachingSessionSchema,
  pwaGetListeningDrillSchema,
  pwaKoreanExposureSchema,
  pwaRecordCoachingTurnSchema,
  pwaRecordListeningAttemptSchema,
  pwaReviewResultsSchema,
  pwaSnapshotQuerySchema,
  pwaStartCoachingSessionSchema,
} from "../../src/api/pwa-schemas";

const timestamp = "2026-08-22T02:00:00.000Z";

test("PWA schemas accept observable writes without source, UID, or timestamp", () => {
  const session = pwaLearningSessionSchema.safeParse({
    idempotencyKey: "pwa-session-001",
    type: "conversation",
    strand: "output",
    durationSec: 600,
    repairAttempts: 2,
    successfulRepairs: 1,
  });
  assert.equal(session.success, true);

  const evidence = pwaEvidenceSchema.safeParse({
    idempotencyKey: "pwa-evidence-001",
    skill: "speaking",
    type: "spontaneous_production_success",
  });
  assert.equal(evidence.success, true);
});

test("PWA schemas reject caller identity, source, and derived-score fields", () => {
  const base = {
    idempotencyKey: "pwa-session-002",
    type: "conversation",
    strand: "output",
    durationSec: 60,
  };
  assert.equal(pwaLearningSessionSchema.safeParse({ ...base, uid: "caller" }).success, false);
  assert.equal(pwaLearningSessionSchema.safeParse({ ...base, source: "pwa" }).success, false);
  assert.equal(pwaLearningSessionSchema.safeParse({ ...base, timestamp }).success, false);
  assert.equal(pwaLearningSessionSchema.safeParse({ ...base, readiness: 100 }).success, false);
  assert.equal(pwaEvidenceSchema.safeParse({
    idempotencyKey: "pwa-evidence-timestamp",
    timestamp,
    skill: "speaking",
    type: "recognition_success",
  }).success, false);
  assert.equal(
    pwaEvidenceSchema.safeParse({
      idempotencyKey: "pwa-evidence-002",
      timestamp,
      skill: "speaking",
      type: "recognition_success",
      result: "failure",
    }).success,
    false,
  );
});

test("snapshot query stays narrow and validates mission date", () => {
  assert.equal(pwaSnapshotQuerySchema.safeParse({}).success, true);
  assert.equal(pwaSnapshotQuerySchema.safeParse({ date: "2026-08-22" }).success, true);
  assert.equal(pwaSnapshotQuerySchema.safeParse({ date: "2026-02-30" }).success, false);
  assert.equal(pwaSnapshotQuerySchema.safeParse({ uid: "caller" }).success, false);
});

test("PWA coach write schemas require idempotency and omit caller timestamp/source", () => {
  const review = pwaReviewResultsSchema.safeParse({
    idempotencyKey: "pwa-review-001",
    sessionId: "session-001",
    items: [{
      itemId: "day1-research",
      skill: "productiveVocabulary",
      type: "spontaneous_production_success",
    }],
  });
  assert.equal(review.success, true);
  assert.equal(pwaReviewResultsSchema.safeParse({ ...review.data, source: "pwa" }).success, false);
  assert.equal(pwaReviewResultsSchema.safeParse({ ...review.data, timestamp }).success, false);
  assert.equal(pwaReviewResultsSchema.safeParse({ ...review.data, uid: "caller" }).success, false);
  assert.equal(pwaReviewResultsSchema.safeParse({ ...review.data, readiness: 90 }).success, false);

  const assessmentPayload = {
    idempotencyKey: "pwa-assessment-001",
    type: "professor_conversation",
    scores: { comprehension: 80, repairAbility: 70 },
    metrics: { durationSec: 600, repairAttempts: 2, successfulRepairs: 1 },
  };
  const assessment = pwaConversationAssessmentSchema.safeParse(assessmentPayload);
  assert.equal(assessment.success, true);
  assert.equal(pwaConversationAssessmentSchema.safeParse({ ...assessmentPayload, timestamp }).success, false);
  assert.equal(pwaBossBattleSchema.safeParse({ ...assessmentPayload, source: "pwa" }).success, false);
  assert.equal(pwaConversationAssessmentSchema.safeParse({
    ...assessmentPayload,
    scores: { comprehension: 80 },
    readiness: 100,
  }).success, false);
  assert.equal(pwaConversationAssessmentSchema.safeParse({
    ...assessmentPayload,
    completedAt: "2026-08-21T02:00:00.000Z",
  }).success, false);
  assert.equal(pwaConversationAssessmentSchema.safeParse({
    idempotencyKey: "pwa-baseline-marker-001",
    type: "baseline",
    scores: {},
  }).success, true);
  assert.equal(pwaConversationAssessmentSchema.safeParse({
    idempotencyKey: "pwa-unscored-conversation-001",
    type: "guided_conversation",
    scores: {},
  }).success, false);
});

test("PWA live-coaching schemas keep session timing, evidence, and listening observable", () => {
  const start = pwaStartCoachingSessionSchema.safeParse({
    idempotencyKey: "pwa-live-start-001",
    targetDurationSec: 3_600,
    mode: "mixed",
  });
  assert.equal(start.success, true);
  assert.equal(pwaStartCoachingSessionSchema.safeParse({ ...start.data, timestamp }).success, false);

  const turn = pwaRecordCoachingTurnSchema.safeParse({
    idempotencyKey: "pwa-live-turn-001",
    sessionId: "coach-session-001",
    turnId: "coach-turn-001",
    observations: [{
      item: { type: "lexeme", korean: "마시다" },
      evidence: {
        type: "production_error",
        elicitation: "free",
        context: "free_narration",
        errorCategory: "morphology",
        producedForm: "마고",
        targetForm: "마시고",
      },
    }],
  });
  assert.equal(turn.success, true);
  assert.equal(pwaRecordCoachingTurnSchema.safeParse({ ...turn.data, mastery: 100 }).success, false);

  const finish = pwaFinishCoachingSessionSchema.safeParse({
    idempotencyKey: "pwa-live-finish-001",
    sessionId: "coach-session-001",
    outcome: "interrupted",
    strandSeconds: { input: 0, study: 0, output: 0, fluency: 0 },
  });
  assert.equal(finish.success, true);
  assert.equal(pwaFinishCoachingSessionSchema.safeParse({ ...finish.data, durationSec: 60 }).success, false);

  assert.equal(pwaGetListeningDrillSchema.safeParse({ sessionId: "coach-session-001" }).success, true);
  const listening = pwaRecordListeningAttemptSchema.safeParse({
    idempotencyKey: "pwa-listening-attempt-001",
    drillId: "drill-001",
    phase: "gist",
    correct: false,
    replayCount: 1,
    repairRequested: true,
  });
  assert.equal(listening.success, true);
  assert.equal(pwaRecordListeningAttemptSchema.safeParse({ ...listening.data, transcript: "leak" }).success, false);

  assert.equal(pwaKoreanExposureSchema.safeParse({
    idempotencyKey: "pwa-exposure-001",
    koreanExposure: 35,
  }).success, true);
  assert.equal(pwaKoreanExposureSchema.safeParse({
    idempotencyKey: "pwa-exposure-002",
    koreanExposure: "korean-first",
    readiness: 100,
  }).success, false);
});

test("conference context schema only accepts bounded patches", () => {
  const context = pwaConferenceContextSchema.safeParse({
    idempotencyKey: "pwa-context-001",
    me: { name: "Kyle", university: "Example University" },
    research: { project: "LS-Face" },
    people: ["Dr. Oh"],
    topic: "IW-FCV",
  });
  assert.equal(context.success, true);
  assert.equal(pwaConferenceContextSchema.safeParse({ ...context.data, timestamp }).success, false);
  assert.equal(pwaConferenceContextSchema.safeParse({
    ...context.data,
    path: "users/me/state/conference",
  }).success, false);
  assert.equal(pwaConferenceContextSchema.safeParse({
    idempotencyKey: "pwa-context-002",
    me: {},
  }).success, false);
});

test("export query rejects caller-selected UID or path", () => {
  assert.equal(pwaExportQuerySchema.safeParse({}).success, true);
  assert.equal(pwaExportQuerySchema.safeParse({ uid: "caller" }).success, false);
  assert.equal(pwaExportQuerySchema.safeParse({ path: "users/caller" }).success, false);
});
