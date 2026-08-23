/**
 * Explicit one-time continuity bootstrap for the known paused Day 1 coaching
 * turn. It is deliberately separate from the public MCP surface and never
 * creates evidence, sessions, mastery, readiness, or skill scores.
 *
 * Default mode is dry-run. To write, set the configured learner UID and use:
 *   npx tsx --conditions=react-server scripts/bootstrap-day1-burst4-checkpoint.ts --apply
 *
 * The script first runs the additive foundation seed, records a score-free
 * Day 0 baseline marker if absent (or safely completes its empty pending
 * shell), then creates the checkpoint only when its fixed note ID is absent.
 * It will not overwrite a coach-created checkpoint with the same ID.
 */

import { Timestamp, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";

import { getFirebaseAdminDb } from "../src/lib/firebase/admin";
import { coachingNoteRef, assertUserUid, userCollection } from "../src/lib/firebase/paths";
import { saveLearningNote } from "../src/lib/firebase/coaching-state";
import { recordConversationAssessment } from "../src/lib/firebase/coach-repository";
import { seedKr40Day1 } from "../src/server/bootstrap/seed";

const NOTE_ID = "day1-burst4-retrieval-checkpoint";
const IDEMPOTENCY_KEY = "migration-day1-burst4-checkpoint-v1";
const BASELINE_ASSESSMENT_ID = "baseline-day0-2026-08-23";
const BASELINE_IDEMPOTENCY_KEY = "migration-day0-baseline-marker-v1";
const CHECKPOINT_TIMESTAMP = "2026-08-23T12:00:00+08:00";
const NEXT_ACTION = "Retrieve: I major in computer science; I'm interested in AI; I have time; I don't have time; I know a little Korean; I don't know Korean very well; I am Filipino; Why are you studying Korean? Then attempt a four-sentence self-introduction.";
const BURST4_ITEM_IDS = [
  "foundation-major",
  "foundation-major-verb",
  "foundation-interest-chunk",
  "day1-connector",
  "foundation-and-particle",
  "foundation-major-computer-science",
  "foundation-ai-interest",
  "foundation-cv-interest",
] as const;

function configuredUid(): string {
  const uid = process.env.KR40_CHECKPOINT_UID ?? process.env.KR40_USER_UID;
  if (!uid) throw new Error("Set KR40_CHECKPOINT_UID or KR40_USER_UID before running this continuity bootstrap");
  return assertUserUid(uid);
}

function argumentsAreSafe(argv: readonly string[]): boolean {
  return argv.every((argument) => argument === "--apply");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A previous operator may have reserved the fixed marker as a pending shell.
 * It is safe to complete only when it contains no assessment observation at
 * all; anything richer remains untouched and requires human review.
 */
function isRepairablePendingBaseline(value: Record<string, unknown>): boolean {
  const scores = value.scores;
  const evidenceIds = value.evidenceIds;
  return value.type === "baseline" &&
    value.status === "pending" &&
    (!isRecord(scores) || Object.keys(scores).length === 0) &&
    (evidenceIds === undefined || (Array.isArray(evidenceIds) && evidenceIds.length === 0)) &&
    value.overallScore === undefined &&
    value.sessionId === undefined;
}

async function ensureDayZeroBaseline(
  db: Firestore,
  existing: DocumentSnapshot,
  uid: string,
): Promise<Record<string, unknown>> {
  if (!existing.exists) {
    return recordConversationAssessment(uid, {
      idempotencyKey: BASELINE_IDEMPOTENCY_KEY,
      assessmentId: BASELINE_ASSESSMENT_ID,
      type: "baseline",
      scores: {},
      notes: "Historical Day 0 baseline completed before item-bound catalog support; no rubric score inferred.",
      source: "assessment",
      timestamp: CHECKPOINT_TIMESTAMP,
    }, db);
  }

  const existingData = existing.data() ?? {};
  if (existingData.type === "baseline" && existingData.status === "completed") {
    return { applied: false, reason: "baseline marker already completed" };
  }
  if (!isRepairablePendingBaseline(existingData)) {
    throw new Error("Existing fixed baseline marker is not a safe score-free pending marker");
  }

  await db.runTransaction(async (transaction) => {
    const current = await transaction.get(existing.ref);
    const currentData = current.data() ?? {};
    if (currentData.type === "baseline" && currentData.status === "completed") return;
    if (!isRepairablePendingBaseline(currentData)) {
      throw new Error("Existing fixed baseline marker changed before safe completion");
    }
    const completedAt = currentData.startedAt instanceof Timestamp
      ? currentData.startedAt
      : Timestamp.fromDate(new Date(CHECKPOINT_TIMESTAMP));
    transaction.set(existing.ref, {
      status: "completed",
      completedAt,
      evidenceIds: [],
      updatedAt: Timestamp.now(),
    }, { merge: true });
  });
  return { applied: true, reason: "completed an inert score-free baseline marker" };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (!argumentsAreSafe(argv)) {
    throw new Error("Usage: scripts/bootstrap-day1-burst4-checkpoint.ts [--apply]");
  }
  const uid = configuredUid();
  const apply = argv.includes("--apply");
  if (!apply) {
    console.log(JSON.stringify({
      mode: "dry-run",
      uid,
      noteId: NOTE_ID,
      operation: "seed foundation catalog, record or safely complete a score-free Day 0 baseline marker, then create the known Day 1 Burst 4 checkpoint if absent",
      writesEvidence: 0,
      writesSessions: 0,
      writesScores: 0,
    }));
    return;
  }

  const db = getFirebaseAdminDb();
  const [existingCheckpoint, existingBaseline] = await Promise.all([
    coachingNoteRef(db, uid, NOTE_ID).get(),
    userCollection(db, uid, "assessments").doc(BASELINE_ASSESSMENT_ID).get(),
  ]);
  const seed = await seedKr40Day1(uid, db);
  const baseline = await ensureDayZeroBaseline(db, existingBaseline, uid);
  if (existingCheckpoint.exists) {
    console.log(JSON.stringify({
      mode: "apply",
      uid,
      noteId: NOTE_ID,
      applied: false,
      reason: "checkpoint already exists",
      baseline,
      seed: { seedVersion: seed.seedVersion, totalDocuments: seed.totalDocuments },
      writesEvidence: 0,
      writesSessions: 0,
      writesScores: 0,
    }));
    return;
  }
  const result = await saveLearningNote(uid, {
    idempotencyKey: IDEMPOTENCY_KEY,
    noteId: NOTE_ID,
    category: "checkpoint",
    source: "system",
    timestamp: CHECKPOINT_TIMESTAMP,
    checkpoint: {
      activity: "Day 1 Burst 4 retrieval",
      introducedItemIds: [...BURST4_ITEM_IDS],
      pendingItemIds: [...BURST4_ITEM_IDS],
      nextAction: NEXT_ACTION,
      sessionId: "day1-burst4",
      status: "active",
    },
  }, db);
  console.log(JSON.stringify({
    mode: "apply",
    uid,
    noteId: NOTE_ID,
    checkpoint: result,
    baseline,
    seed: { seedVersion: seed.seedVersion, totalDocuments: seed.totalDocuments },
    writesEvidence: 0,
    writesSessions: 0,
    writesScores: 0,
  }));
}

void main();
