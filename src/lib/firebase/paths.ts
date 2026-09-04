import type { CollectionReference, DocumentReference, Firestore } from "firebase-admin/firestore";

import { MISSION_TIMEZONE } from "../../domain/constants";

const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const DOCUMENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export function assertUserUid(uid: string): string {
  if (!UID_PATTERN.test(uid)) throw new Error("Invalid KR40 user UID");
  return uid;
}

export function assertDocumentId(id: string, field = "document ID"): string {
  if (!DOCUMENT_ID_PATTERN.test(id) || id === "." || id === "..") {
    throw new Error(`Invalid ${field}`);
  }
  return id;
}

export function assertDateKey(date: string): string {
  if (!DATE_PATTERN.test(date)) throw new Error("Invalid date; expected YYYY-MM-DD");
  const parsed = new Date(`${date}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    throw new Error("Invalid date; expected YYYY-MM-DD");
  }
  return date;
}

export function todayDateKey(now = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: MISSION_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export function userPath(uid: string): string {
  return `users/${assertUserUid(uid)}`;
}

export function summaryPath(uid: string): string {
  return `${userPath(uid)}/state/summary`;
}

export function conferenceContextPath(uid: string): string {
  return `${userPath(uid)}/state/conference`;
}

/** Server-owned learner preference; never a derived-state setter. */
export function coachingPreferencePath(uid: string): string {
  return `${userPath(uid)}/state/coachingPreference`;
}

/** Opaque, server-managed listening drill state. Transcript text never enters MCP inputs. */
export function coachingDrillPath(uid: string, drillId: string): string {
  return `${userPath(uid)}/coachingDrills/${assertDocumentId(drillId, "coaching drill ID")}`;
}

/** Explicit name for callers rebuilding the derived learner read model. */
export const learnerSummaryPath = summaryPath;

export function curriculumPath(uid: string, date: string): string {
  return `${userPath(uid)}/curriculum/${assertDateKey(date)}`;
}

export function dailyLogPath(uid: string, date: string): string {
  return `${userPath(uid)}/dailyLogs/${assertDateKey(date)}`;
}

/** Immutable-by-default daily derived history; one document per mission date. */
export function checkpointPath(uid: string, date: string): string {
  return `${userPath(uid)}/checkpoints/${assertDateKey(date)}`;
}

/** Explicit alias for callers that name this record a daily checkpoint. */
export const dailyCheckpointPath = checkpointPath;
export const dailyCheckpointsPath = checkpointPath;
export const dailyLearnerCheckpointPath = checkpointPath;

export function sessionPath(uid: string, sessionId: string): string {
  return `${userPath(uid)}/sessions/${assertDocumentId(sessionId, "session ID")}`;
}

export function evidencePath(uid: string, evidenceId: string): string {
  return `${userPath(uid)}/evidence/${assertDocumentId(evidenceId, "evidence ID")}`;
}

export function itemProgressPath(uid: string, itemId: string): string {
  return `${userPath(uid)}/itemProgress/${assertDocumentId(itemId, "item ID")}`;
}

export function languageItemPath(uid: string, itemId: string): string {
  return `${userPath(uid)}/languageItems/${assertDocumentId(itemId, "item ID")}`;
}

export function coachingNotePath(uid: string, noteId: string): string {
  return `${userPath(uid)}/coachingNotes/${assertDocumentId(noteId, "note ID")}`;
}

export function activityCompletionPath(uid: string, completionId: string): string {
  return `${userPath(uid)}/activityCompletions/${assertDocumentId(completionId, "activity completion ID")}`;
}

export function idempotencyPath(uid: string, key: string): string {
  return `${userPath(uid)}/idempotency/${assertDocumentId(key, "idempotency key")}`;
}

export function summaryRef(db: Firestore, uid: string): DocumentReference {
  return db.doc(summaryPath(uid));
}

export function conferenceContextRef(db: Firestore, uid: string): DocumentReference {
  return db.doc(conferenceContextPath(uid));
}

export function coachingPreferenceRef(db: Firestore, uid: string): DocumentReference {
  return db.doc(coachingPreferencePath(uid));
}

export function coachingDrillRef(db: Firestore, uid: string, drillId: string): DocumentReference {
  return db.doc(coachingDrillPath(uid, drillId));
}

export const learnerSummaryRef = summaryRef;

export function curriculumRef(db: Firestore, uid: string, date: string): DocumentReference {
  return db.doc(curriculumPath(uid, date));
}

export function dailyLogRef(db: Firestore, uid: string, date: string): DocumentReference {
  return db.doc(dailyLogPath(uid, date));
}

export function checkpointRef(db: Firestore, uid: string, date: string): DocumentReference {
  return db.doc(checkpointPath(uid, date));
}

export const dailyCheckpointRef = checkpointRef;
export const dailyCheckpointsRef = checkpointRef;
export const dailyLearnerCheckpointRef = checkpointRef;

export function sessionRef(db: Firestore, uid: string, sessionId: string): DocumentReference {
  return db.doc(sessionPath(uid, sessionId));
}

export function evidenceRef(db: Firestore, uid: string, evidenceId: string): DocumentReference {
  return db.doc(evidencePath(uid, evidenceId));
}

export function itemProgressRef(db: Firestore, uid: string, itemId: string): DocumentReference {
  return db.doc(itemProgressPath(uid, itemId));
}

export function languageItemRef(db: Firestore, uid: string, itemId: string): DocumentReference {
  return db.doc(languageItemPath(uid, itemId));
}

export function coachingNoteRef(db: Firestore, uid: string, noteId: string): DocumentReference {
  return db.doc(coachingNotePath(uid, noteId));
}

export function activityCompletionRef(db: Firestore, uid: string, completionId: string): DocumentReference {
  return db.doc(activityCompletionPath(uid, completionId));
}

export function idempotencyRef(db: Firestore, uid: string, key: string): DocumentReference {
  return db.doc(idempotencyPath(uid, key));
}

export function userCollection<T = Record<string, unknown>>(
  db: Firestore,
  uid: string,
  collectionName: "languageItems" | "evidence" | "itemProgress" | "sessions" | "dailyLogs" | "checkpoints" | "assessments" | "scenarios" | "curriculum" | "coachingNotes" | "activityCompletions",
): CollectionReference<T> {
  return db.collection(`${userPath(uid)}/${collectionName}`) as CollectionReference<T>;
}

export function checkpointsCollection<T = Record<string, unknown>>(
  db: Firestore,
  uid: string,
): CollectionReference<T> {
  return userCollection<T>(db, uid, "checkpoints");
}

export const dailyCheckpointsCollection = checkpointsCollection;
export const checkpointCollection = checkpointsCollection;
export const dailyCheckpointCollection = checkpointsCollection;
export const dailyLearnerCheckpointCollection = checkpointsCollection;
