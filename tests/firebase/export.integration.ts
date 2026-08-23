import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import { exportLearnerData } from "../../src/lib/firebase/export";

test("learner export strips replay metadata recursively but keeps learning content", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp(
    { projectId: "demo-kr40" },
    `kr40-export-${process.pid}-${Date.now()}`,
  );
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `export-${process.pid}-${Date.now()}`;
  const root = `users/${uid}`;

  await db.doc(`${root}/evidence/evidence-1`).set({
    evidenceId: "evidence-1",
    type: "spontaneous_production_success",
    result: "success",
    source: "chatgpt_mcp",
    status: "keep-evidence-status",
    requestHash: "private-request-hash",
    idempotencyKey: "private-evidence-key",
    operation: "record_evidence",
    operationEnvelope: {
      status: "replayed",
      idempotencyKey: "private-envelope-key",
      internal: true,
    },
    metadata: { learnerTag: "keep", requestHash: "nested-private-hash" },
    notes: "Keep this evidence note.",
  });
  await db.doc(`${root}/sessions/session-1`).set({
    sessionId: "session-1",
    type: "conversation",
    strand: "output",
    source: "chatgpt_mcp",
    durationSec: 60,
    replayMetadata: { status: "duplicate", idempotencyKey: "private-session-key" },
    notes: "Keep this session note.",
  });
  await db.doc(`${root}/state/summary`).set({
    skills: { speaking: 20 },
    replayMetadata: { status: "duplicate", idempotencyKey: "private-summary-key" },
    accessToken: "private-access-token",
    adminMetadata: { projectId: "private-project" },
  });
  await db.doc(`${root}/checkpoints/2026-09-29`).set({
    date: "2026-09-29",
    missionDay: 39,
    readiness: 42,
    skills: { speaking: 45 },
    semanticFingerprint: "private-fingerprint",
    refreshToken: "private-refresh-token",
  });
  await db.doc(`${root}/coachingNotes/checkpoint-1`).set({
    category: "checkpoint",
    checkpoint: { activity: "Burst 4", nextAction: "Attempt retrieval", status: "active" },
    createdAt: new Date("2026-08-23T01:00:00.000Z"),
    updatedAt: new Date("2026-08-23T01:00:00.000Z"),
    idempotencyKey: "private-note-key",
  });
  await db.doc(`${root}/activityCompletions/complete-1`).set({
    activityId: "day-01-output",
    date: "2026-08-23",
    idempotencyKey: "private-completion-key",
  });

  const exported = await exportLearnerData(uid, db, { exportedAt: "2026-09-30T00:00:00.000Z" });
  const evidence = exported.evidence.find((document) => document.id === "evidence-1");
  const session = exported.sessions.find((document) => document.id === "session-1");
  assert.ok(evidence);
  assert.ok(session);
  assert.equal(evidence.data.status, "keep-evidence-status");
  assert.equal(evidence.data.result, "success");
  assert.equal(evidence.data.notes, "Keep this evidence note.");
  assert.deepEqual(evidence.data.metadata, { learnerTag: "keep" });
  assert.equal(Object.hasOwn(evidence.data, "idempotencyKey"), false);
  assert.equal(Object.hasOwn(evidence.data, "requestHash"), false);
  assert.equal(Object.hasOwn(evidence.data, "operation"), false);
  assert.equal(Object.hasOwn(evidence.data, "operationEnvelope"), false);
  assert.equal(Object.hasOwn(session.data, "replayMetadata"), false);
  assert.equal(Object.hasOwn(exported.summary ?? {}, "replayMetadata"), false);
  assert.equal(Object.hasOwn(exported.summary ?? {}, "accessToken"), false);
  assert.equal(Object.hasOwn(exported.summary ?? {}, "adminMetadata"), false);
  assert.equal(exported.summary?.skills && (exported.summary.skills as Record<string, unknown>).speaking, 20);
  const checkpoint = exported.checkpoints.find((document) => document.id === "2026-09-29");
  assert.ok(checkpoint);
  assert.equal(checkpoint.data.readiness, 42);
  assert.equal(Object.hasOwn(checkpoint.data, "semanticFingerprint"), false);
  assert.equal(Object.hasOwn(checkpoint.data, "refreshToken"), false);
  assert.equal(exported.coachingNotes[0]?.data.category, "checkpoint");
  assert.equal(Object.hasOwn(exported.coachingNotes[0]?.data ?? {}, "idempotencyKey"), false);
  assert.equal(exported.activityCompletions[0]?.data.activityId, "day-01-output");
  assert.doesNotThrow(() => JSON.stringify(exported));
});
