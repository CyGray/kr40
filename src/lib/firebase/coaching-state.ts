import "server-only";

import { randomUUID } from "node:crypto";
import { Timestamp, type Firestore } from "firebase-admin/firestore";

import { toMissionDate } from "../../domain/mission";
import {
  assertDocumentId,
  assertUserUid,
  activityCompletionRef,
  coachingNoteRef,
  idempotencyRef,
  languageItemRef,
  userCollection,
} from "./paths";
import { getFirebaseAdminDb } from "./admin";
import { assertRequestHash, requestHash, validateOccurredAt } from "../../server/retry-integrity";

const NOTE_CATEGORIES = ["checkpoint", "coaching_observation", "study_constraint", "unresolved_issue"] as const;

export type LearningNoteCategory = (typeof NOTE_CATEGORIES)[number];
export type CheckpointStatus = "active" | "completed";

export type CoachingCheckpointInput = {
  activity: string;
  introducedItemIds?: readonly string[];
  pendingItemIds?: readonly string[];
  nextAction: string;
  sessionId?: string;
  /** Logical continuity track; old notes default to the coaching track. */
  track?: string;
  /** Optional explicit predecessor. The predecessor remains in history. */
  supersedesNoteId?: string;
  status?: CheckpointStatus;
};

export type SaveLearningNoteInput = {
  idempotencyKey: string;
  /** `system` is reserved for explicit server-run continuity migrations. */
  source: "pwa" | "chatgpt_mcp" | "assessment" | "system";
  timestamp: string;
  noteId?: string;
  category: LearningNoteCategory;
  text?: string;
  checkpoint?: CoachingCheckpointInput;
};

export type LearningNoteView = {
  noteId: string;
  category: LearningNoteCategory;
  missionDate: string;
  text?: string;
  checkpoint?: {
    activity: string;
    introducedItemIds: string[];
    pendingItemIds: string[];
    nextAction: string;
    sessionId?: string;
    track: string;
    supersedesNoteId?: string;
    supersededByNoteId?: string;
    status: CheckpointStatus;
  };
  createdAt: string;
  updatedAt: string;
};

export type SaveLearningNoteResult = {
  duplicate: boolean;
  noteId: string;
  recordedAt: string;
};

export type CompleteDailyActivityInput = {
  idempotencyKey: string;
  activityId: string;
  source: "pwa" | "chatgpt_mcp" | "assessment";
  timestamp: string;
  sessionId?: string;
};

export type CompleteDailyActivityResult = {
  duplicate: boolean;
  completionId: string;
  activityId: string;
  date: string;
  recordedAt: string;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string, max: number, required = true): string | undefined {
  if (value === undefined && !required) return undefined;
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max || /[\u0000-\u001f\u007f]/.test(trimmed)) throw new Error(`Invalid ${field}`);
  return trimmed;
}

function source(value: string): asserts value is SaveLearningNoteInput["source"] {
  if (value !== "pwa" && value !== "chatgpt_mcp" && value !== "assessment" && value !== "system") {
    throw new Error("Invalid source");
  }
}

function itemIds(value: readonly string[] | undefined, field: string): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) throw new Error(`Invalid ${field}`);
  return [...new Set(value.map((itemId) => assertDocumentId(itemId, field)))];
}

/** Normalize a checkpoint before a larger server transaction embeds it. */
export function normalizeCoachingCheckpoint(input: CoachingCheckpointInput | undefined): NonNullable<LearningNoteView["checkpoint"]> {
  if (!input || !isRecord(input)) throw new Error("Checkpoint details are required");
  const status = input.status ?? "active";
  if (status !== "active" && status !== "completed") throw new Error("Invalid checkpoint status");
  const sessionId = input.sessionId === undefined ? undefined : assertDocumentId(input.sessionId, "session ID");
  const track = input.track === undefined ? "coaching" : text(input.track, "checkpoint track", 80)!;
  const supersedesNoteId = input.supersedesNoteId === undefined
    ? undefined
    : assertDocumentId(input.supersedesNoteId, "superseded note ID");
  return {
    activity: text(input.activity, "checkpoint activity", 160)!,
    introducedItemIds: itemIds(input.introducedItemIds, "introduced item IDs"),
    pendingItemIds: itemIds(input.pendingItemIds, "pending item IDs"),
    nextAction: text(input.nextAction, "checkpoint next action", 700)!,
    ...(sessionId ? { sessionId } : {}),
    track,
    ...(supersedesNoteId ? { supersedesNoteId } : {}),
    status,
  };
}

export function learningNoteFromFirestore(noteId: string, value: Record<string, unknown>): LearningNoteView | null {
  const category = value.category;
  const missionDate = value.missionDate;
  const createdAt = value.createdAt;
  const updatedAt = value.updatedAt;
  if (!NOTE_CATEGORIES.includes(category as LearningNoteCategory) || typeof missionDate !== "string") return null;
  const created = timestamp(createdAt);
  const updated = timestamp(updatedAt) ?? created;
  if (!created || !updated) return null;
  const checkpointValue = isRecord(value.checkpoint) ? value.checkpoint : undefined;
  const savedCheckpoint = checkpointValue && typeof checkpointValue.activity === "string" &&
    typeof checkpointValue.nextAction === "string" &&
    (checkpointValue.status === "active" || checkpointValue.status === "completed")
    ? {
      activity: checkpointValue.activity.slice(0, 160),
      introducedItemIds: Array.isArray(checkpointValue.introducedItemIds)
        ? checkpointValue.introducedItemIds.filter((item): item is string => typeof item === "string").slice(0, 20)
        : [],
      pendingItemIds: Array.isArray(checkpointValue.pendingItemIds)
        ? checkpointValue.pendingItemIds.filter((item): item is string => typeof item === "string").slice(0, 20)
        : [],
      nextAction: checkpointValue.nextAction.slice(0, 700),
      ...(typeof checkpointValue.sessionId === "string" ? { sessionId: checkpointValue.sessionId } : {}),
      track: typeof checkpointValue.track === "string" && checkpointValue.track.trim()
        ? checkpointValue.track.slice(0, 80)
        : "coaching",
      ...(typeof checkpointValue.supersedesNoteId === "string"
        ? { supersedesNoteId: checkpointValue.supersedesNoteId }
        : {}),
      ...(typeof checkpointValue.supersededByNoteId === "string"
        ? { supersededByNoteId: checkpointValue.supersededByNoteId }
        : {}),
      status: checkpointValue.status as CheckpointStatus,
    }
    : undefined;
  return {
    noteId,
    category: category as LearningNoteCategory,
    missionDate,
    ...(typeof value.text === "string" ? { text: value.text.slice(0, 1_200) } : {}),
    ...(savedCheckpoint ? { checkpoint: savedCheckpoint } : {}),
    createdAt: created,
    updatedAt: updated,
  };
}

function timestamp(value: unknown): string | undefined {
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString();
  }
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

function resultFromEnvelope(data: Record<string, unknown> | undefined, operation: string): SaveLearningNoteResult | CompleteDailyActivityResult | null {
  if (data?.operation !== operation || !isRecord(data.result)) return null;
  const result = data.result;
  if (operation === "save_learning_note" && typeof result.noteId === "string" && typeof result.recordedAt === "string") {
    return { duplicate: false, noteId: result.noteId, recordedAt: result.recordedAt };
  }
  if (operation === "complete_daily_activity" && typeof result.completionId === "string" &&
    typeof result.activityId === "string" && typeof result.date === "string" && typeof result.recordedAt === "string") {
    return {
      duplicate: false,
      completionId: result.completionId,
      activityId: result.activityId,
      date: result.date,
      recordedAt: result.recordedAt,
    };
  }
  return null;
}

/** Preflight only: finish-session transactions use this before their atomic write. */
export async function assertCheckpointItemsExist(firestore: Firestore, uid: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  const snapshots = await firestore.getAll(...ids.map((itemId) => languageItemRef(firestore, uid, itemId)));
  if (snapshots.some((snapshot) => !snapshot.exists)) throw new Error("Invalid checkpoint item ID: learning item not found");
}

/** Persist a constrained coaching note. Notes are never evidence and never alter projections. */
export async function saveLearningNote(
  uid: string,
  input: SaveLearningNoteInput,
  db: Firestore = getFirebaseAdminDb(),
): Promise<SaveLearningNoteResult> {
  const safeUid = assertUserUid(uid);
  const key = assertDocumentId(input.idempotencyKey, "idempotency key");
  source(input.source);
  if (!NOTE_CATEGORIES.includes(input.category)) throw new Error("Invalid learning note category");
  const occurredAt = validateOccurredAt(input.timestamp);
  const noteId = input.noteId === undefined ? `note-${randomUUID()}` : assertDocumentId(input.noteId, "note ID");
  const savedCheckpoint = input.category === "checkpoint" ? normalizeCoachingCheckpoint(input.checkpoint) : undefined;
  if (input.category !== "checkpoint" && input.checkpoint !== undefined) throw new Error("Checkpoint is only valid for checkpoint notes");
  const savedText = text(input.text, "note text", 1_200, input.category !== "checkpoint");
  if (input.category === "checkpoint" && savedText === undefined && !savedCheckpoint) throw new Error("Checkpoint details are required");
  const referencedItems = [...new Set([
    ...(savedCheckpoint?.introducedItemIds ?? []),
    ...(savedCheckpoint?.pendingItemIds ?? []),
  ])];
  await assertCheckpointItemsExist(db, safeUid, referencedItems);
  const payloadHash = requestHash({
    operation: "save_learning_note",
    noteId: input.noteId,
    source: input.source,
    category: input.category,
    text: savedText,
    checkpoint: savedCheckpoint,
  });
  const idempotency = idempotencyRef(db, safeUid, key);
  const note = coachingNoteRef(db, safeUid, noteId);
  const explicitSupersededReference = savedCheckpoint?.supersedesNoteId
    ? coachingNoteRef(db, safeUid, savedCheckpoint.supersedesNoteId)
    : undefined;
  if (explicitSupersededReference?.path === note.path) {
    throw new Error("Checkpoint cannot supersede itself");
  }
  return db.runTransaction(async (transaction) => {
    const [idempotencySnapshot, existing, explicitSupersededSnapshot] = await transaction.getAll(
      idempotency,
      note,
      ...(explicitSupersededReference ? [explicitSupersededReference] : []),
    );
    if (idempotencySnapshot.exists) {
      const data = idempotencySnapshot.data() as Record<string, unknown> | undefined;
      if (data?.operation !== "save_learning_note") throw new Error("Idempotency key payload conflict");
      assertRequestHash(data?.requestHash, payloadHash);
      const result = resultFromEnvelope(data, "save_learning_note");
      if (!result || !("noteId" in result)) throw new Error("Idempotency record is incomplete");
      return { ...result, duplicate: true };
    }
    // Checkpoint notes form a small, server-owned state machine. Keep their
    // append-only history, but close prior active checkpoints on the same
    // logical track before publishing the new one. The flat status query is
    // the canonical bounded path; the category query is only a migration
    // fallback for old notes that do not have checkpointStatus yet.
    const activeCheckpointSnapshots = savedCheckpoint?.status === "active"
      ? await Promise.all([
        transaction.get(
          userCollection(db, safeUid, "coachingNotes")
            .where("checkpointStatus", "==", "active")
            .limit(100),
        ),
        transaction.get(
          userCollection(db, safeUid, "coachingNotes")
            .where("category", "==", "checkpoint")
            .limit(100),
        ),
      ])
      : undefined;
    const activeCheckpointDocuments = activeCheckpointSnapshots
      ? [...new Map(activeCheckpointSnapshots.flatMap((snapshot) =>
        snapshot.docs.map((document) => [document.id, document] as const),
      )).values()]
      : [];
    if (existing.exists) {
      const existingCategory = existing.data()?.category;
      if (existingCategory !== input.category) {
        throw new Error("Learning note category cannot change");
      }
    }
    const recordedAt = new Date().toISOString();
    if (savedCheckpoint?.status === "active") {
      const supersededIds = new Set<string>();
      for (const snapshot of activeCheckpointDocuments) {
        if (snapshot.id === noteId) continue;
        const previous = learningNoteFromFirestore(snapshot.id, snapshot.data() as Record<string, unknown>);
        const previousCheckpoint = previous?.checkpoint;
        if (!previousCheckpoint || previousCheckpoint.status !== "active") continue;
        if (previousCheckpoint.track === savedCheckpoint.track || previousCheckpoint.supersedesNoteId === noteId) {
          supersededIds.add(snapshot.id);
        }
      }
      if (savedCheckpoint.supersedesNoteId) {
        if (!explicitSupersededSnapshot?.exists) throw new Error("Superseded checkpoint not found");
        supersededIds.add(savedCheckpoint.supersedesNoteId);
      }
      for (const supersededId of supersededIds) {
        const supersededReference = coachingNoteRef(db, safeUid, supersededId);
        const supersededSnapshot = activeCheckpointDocuments.find((snapshot) => snapshot.id === supersededId) ?? (
          explicitSupersededReference?.id === supersededId ? explicitSupersededSnapshot : undefined
        );
        if (!supersededSnapshot) continue;
        const previous = learningNoteFromFirestore(supersededId, supersededSnapshot.data() as Record<string, unknown>);
        if (!previous?.checkpoint || previous.checkpoint.status !== "active") continue;
        transaction.set(supersededReference, {
          checkpoint: {
            ...previous.checkpoint,
            status: "completed",
            supersededByNoteId: noteId,
          },
          checkpointStatus: "completed",
          checkpointTrack: previous.checkpoint.track ?? "coaching",
          supersededByNoteId: noteId,
          updatedAt: Timestamp.fromDate(new Date(recordedAt)),
        }, { merge: true });
      }
    }
    const result: SaveLearningNoteResult = { duplicate: false, noteId, recordedAt };
    const noteData: Record<string, unknown> = {
      noteId,
      category: input.category,
      missionDate: toMissionDate(occurredAt),
      source: input.source,
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    };
    if (!existing.exists) noteData.createdAt = Timestamp.fromDate(new Date(recordedAt));
    if (savedText !== undefined) noteData.text = savedText;
    if (savedCheckpoint !== undefined) {
      noteData.checkpoint = savedCheckpoint;
      // Flat fields make the current active checkpoint retrievable without a
      // compound index while nested data remains the canonical note shape.
      noteData.checkpointStatus = savedCheckpoint.status;
      noteData.checkpointTrack = savedCheckpoint.track ?? "coaching";
    }
    transaction.set(note, noteData, { merge: true });
    transaction.create(idempotency, {
      operation: "save_learning_note",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return result;
  });
}

/** Read a bounded coaching surface; active checkpoint is the latest active one. */
export async function getRelevantLearningNotes(
  uid: string,
  db: Firestore = getFirebaseAdminDb(),
): Promise<{ activeCheckpoint: LearningNoteView | null; notes: LearningNoteView[] }> {
  const safeUid = assertUserUid(uid);
  const collection = userCollection(db, safeUid, "coachingNotes");
  const [recentSnapshot, indexedActiveSnapshot, legacyCheckpointSnapshot] = await Promise.all([
    collection.orderBy("updatedAt", "desc").limit(20).get(),
    collection.where("checkpointStatus", "==", "active").limit(20).get(),
    // Historical notes predate the flat status field. Keep a bounded fallback
    // so this read upgrade neither rewrites nor loses their active continuity.
    collection.where("category", "==", "checkpoint").limit(100).get(),
  ]);
  const notes = recentSnapshot.docs
    .map((document) => learningNoteFromFirestore(document.id, document.data() as Record<string, unknown>))
    .filter((note): note is LearningNoteView => note !== null);
  const activeCandidates = new Map<string, LearningNoteView>();
  for (const document of [...indexedActiveSnapshot.docs, ...legacyCheckpointSnapshot.docs]) {
    const note = learningNoteFromFirestore(document.id, document.data() as Record<string, unknown>);
    if (note) activeCandidates.set(note.noteId, note);
  }
  const activeByTrack = new Map<string, LearningNoteView>();
  for (const note of activeCandidates.values()) {
    if (note.category !== "checkpoint" || note.checkpoint?.status !== "active") continue;
    const track = note.checkpoint.track ?? "coaching";
    const previous = activeByTrack.get(track);
    if (!previous || note.updatedAt > previous.updatedAt || (note.updatedAt === previous.updatedAt && note.noteId > previous.noteId)) {
      activeByTrack.set(track, note);
    }
  }
  const activeCheckpoint = [...activeByTrack.values()]
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || right.noteId.localeCompare(left.noteId))[0] ?? null;
  return { activeCheckpoint, notes: notes.slice(0, 5) };
}

function completionId(date: string, activityId: string): string {
  return assertDocumentId(`complete-${date}-${activityId}`, "activity completion ID");
}

/**
 * Normalize the historic Day 1 activity spelling and the current zero-padded
 * plan spelling into one durable completion identity. Day 1 was already
 * seeded as `day1-output`, so rejecting that exact plan ID would make the
 * completion tool disagree with the learner-visible plan.
 */
export function canonicalActivityId(value: string): string {
  const id = assertDocumentId(value, "activity ID");
  const match = /^(?:day-(\d{2})|day(\d{1,2}))-(input|study|output|fluency)$/.exec(id);
  const day = Number(match?.[1] ?? match?.[2]);
  const strand = match?.[3];
  if (!match || !Number.isInteger(day) || day < 1 || day > 40 || !strand) {
    throw new Error("Invalid KR40 activity ID");
  }
  return `day-${String(day).padStart(2, "0")}-${strand}`;
}

/** Both persisted plan spellings that describe the same canonical activity. */
export function activityIdAliases(value: string): string[] {
  const canonical = canonicalActivityId(value);
  const match = /^day-(\d{2})-(input|study|output|fluency)$/.exec(canonical)!;
  const day = Number(match[1]);
  const strand = match[2]!;
  return day === 1 ? [canonical, `day1-${strand}`] : [canonical];
}

/** Completion is a durable fact distinct from session minutes; it never fabricates duration. */
export async function completeDailyActivity(
  uid: string,
  input: CompleteDailyActivityInput,
  db: Firestore = getFirebaseAdminDb(),
): Promise<CompleteDailyActivityResult> {
  const safeUid = assertUserUid(uid);
  const key = assertDocumentId(input.idempotencyKey, "idempotency key");
  source(input.source);
  const activityId = canonicalActivityId(input.activityId);
  const sessionId = input.sessionId === undefined ? undefined : assertDocumentId(input.sessionId, "session ID");
  const occurredAt = validateOccurredAt(input.timestamp);
  const date = toMissionDate(occurredAt);
  const completion = completionId(date, activityId);
  const payloadHash = requestHash({
    operation: "complete_daily_activity",
    activityId,
    source: input.source,
    sessionId,
  });
  const idempotency = idempotencyRef(db, safeUid, key);
  const completionRef = activityCompletionRef(db, safeUid, completion);
  return db.runTransaction(async (transaction) => {
    const [idempotencySnapshot, completionSnapshot] = await transaction.getAll(idempotency, completionRef);
    if (idempotencySnapshot.exists) {
      const data = idempotencySnapshot.data() as Record<string, unknown> | undefined;
      if (data?.operation !== "complete_daily_activity") throw new Error("Idempotency key payload conflict");
      assertRequestHash(data?.requestHash, payloadHash);
      const result = resultFromEnvelope(data, "complete_daily_activity");
      if (!result || !("completionId" in result)) throw new Error("Idempotency record is incomplete");
      return { ...result, duplicate: true };
    }
    const recordedAt = new Date().toISOString();
    const result: CompleteDailyActivityResult = {
      duplicate: completionSnapshot.exists,
      completionId: completion,
      activityId,
      date,
      recordedAt,
    };
    if (!completionSnapshot.exists) {
      transaction.create(completionRef, {
        completionId: completion,
        activityId,
        date,
        source: input.source,
        timestamp: Timestamp.fromDate(new Date(occurredAt)),
        ...(sessionId ? { sessionId } : {}),
        createdAt: Timestamp.fromDate(new Date(recordedAt)),
      });
    }
    transaction.create(idempotency, {
      operation: "complete_daily_activity",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return result;
  });
}

export async function getCompletedActivityIds(
  uid: string,
  date: string,
  db: Firestore = getFirebaseAdminDb(),
): Promise<string[]> {
  const safeUid = assertUserUid(uid);
  const snapshot = await userCollection(db, safeUid, "activityCompletions")
    .where("date", "==", date)
    .limit(20)
    .get();
  return snapshot.docs
    .map((document) => document.data().activityId)
    .filter((activityId): activityId is string => typeof activityId === "string")
    .sort();
}
