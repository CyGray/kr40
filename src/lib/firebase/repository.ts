import { randomUUID } from "node:crypto";
import { Timestamp, type Firestore } from "firebase-admin/firestore";

import { getFirebaseAdminDb } from "./admin";
import {
  assertDateKey,
  assertDocumentId,
  assertUserUid,
  curriculumRef,
  dailyLogRef,
  evidenceRef,
  idempotencyRef,
  itemProgressRef,
  languageItemRef,
  sessionRef,
  summaryRef,
  todayDateKey,
  userCollection,
} from "./paths";
import { applyEvidenceToProgress, evidenceResultForType } from "../../domain/mastery";
import {
  FOUR_STRANDS,
  FULL_DAY_TARGET_MINUTES,
  MINIMUM_DAY_TARGET_MINUTES,
  STRAND_MINIMUM_MINUTES,
  STRAND_TARGET_MINUTES,
} from "../../domain/constants";
import { daysRemainingAt, missionDayAt } from "../../domain/mission";
import { calculateConferenceReadiness } from "../../domain/readiness";
import { scheduleInitialReview } from "../../domain/review";
import {
  ALL_SKILLS,
  EvidenceResult,
  EvidenceType,
  FourStrand,
  SessionType,
  Skill,
  type Evidence,
  type EvidenceResult as EvidenceResultType,
  type EvidenceType as EvidenceTypeValue,
  type ItemProgress,
  type SessionType as SessionTypeValue,
  type SkillKey,
  type SkillScores,
  type StrandKey,
  type StrandMinutes,
} from "../../domain/types";
import {
  learningItemFromFirestore,
  progressFromFirestore,
  progressToFirestore,
} from "./progress";

export type FirestoreMap = Record<string, unknown>;

export type LearningSnapshot = {
  date: string;
  day: number;
  daysRemaining: number;
  readiness: number;
  skills: SkillScores;
  weakest: SkillKey[];
  dueItems: number;
  recentProblems: string[];
  recentWins: string[];
  today: TodayPlan;
  nextBestAction: FirestoreMap;
  updatedAt?: string;
};

export type TodayPlanStrand = {
  strand: StrandKey;
  targetMinutes: number;
  minimumMinutes: number;
  completedMinutes: number;
  activity: FirestoreMap;
};

export type TodayPlan = {
  date: string;
  day: number;
  source: "firestore" | "baseline";
  focus: string[];
  targetMinutes: number;
  minimumMinutes: number;
  minutes: StrandMinutes;
  strands: TodayPlanStrand[];
};

export type LearningSessionInput = {
  idempotencyKey: string;
  sessionId?: string;
  type: SessionTypeValue;
  strand: StrandKey;
  source: "chatgpt_mcp";
  timestamp: string;
  durationSec: number;
  koreanRatio?: number;
  englishEscapes?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  newItemsEncountered?: number;
  productiveItemsObserved?: number;
  weakGrammar?: string[];
  strengths?: string[];
  topic?: string;
  scenario?: string;
  notes?: string;
};

export type EvidenceInput = {
  idempotencyKey: string;
  itemId?: string;
  skill: SkillKey;
  type: EvidenceTypeValue;
  result?: EvidenceResultType;
  confidence?: number;
  latencyMs?: number;
  source: "chatgpt_mcp";
  timestamp: string;
  sessionId?: string;
  notes?: string;
};

export type RecordSessionResult = {
  duplicate: boolean;
  sessionId: string;
  recordedAt: string;
};

export type RecordEvidenceResult = {
  duplicate: boolean;
  evidenceId: string;
  itemId?: string;
  itemProgressUpdated: boolean;
  recordedAt: string;
};

function isRecord(value: unknown): value is FirestoreMap {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const BASELINE_ACTIVITIES: Readonly<Record<StrandKey, FirestoreMap>> = {
  input: {
    id: "baseline-input",
    strand: FourStrand.INPUT,
    type: "input",
    title: "Listen twice to a short Korean self-introduction",
    reason: "First pass for gist; second pass for useful chunks.",
  },
  study: {
    id: "baseline-study",
    strand: FourStrand.STUDY,
    type: "study",
    title: "Study five self-introduction and research chunks",
    reason: "Chunks transfer directly into professor conversation.",
  },
  output: {
    id: "baseline-output",
    strand: FourStrand.OUTPUT,
    type: "output",
    title: "Record a baseline Korean self-introduction",
    reason: "Unprepared speech creates the first useful evidence.",
  },
  fluency: {
    id: "baseline-fluency",
    strand: FourStrand.FLUENCY,
    type: "fluency",
    title: "Repeat the introduction three times without adding content",
    reason: "Familiar language should become faster and easier.",
  },
};

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function boundedInteger(value: unknown, min: number, max: number, fallback = min): number {
  const number = finiteNumber(value);
  return number === undefined ? fallback : Math.min(max, Math.max(min, Math.round(number)));
}

function scoreValue(value: unknown): number | undefined {
  const direct = finiteNumber(value);
  if (direct !== undefined) return Math.min(100, Math.max(0, direct));
  return isRecord(value) ? scoreValue(value.score) : undefined;
}

function stringList(value: unknown, max = 20): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string").slice(0, max)
    : [];
}

function summarySkillScores(summary: FirestoreMap | null): { scores: SkillScores; hasScores: boolean } {
  const raw = summary && isRecord(summary.skills) ? summary.skills : {};
  const hasScores = ALL_SKILLS.some((skill) => scoreValue(raw[skill]) !== undefined);
  const scores = Object.fromEntries(
    ALL_SKILLS.map((skill) => [skill, scoreValue(raw[skill]) ?? 0]),
  ) as unknown as SkillScores;
  return { scores, hasScores };
}

function missionInstantForDate(date: string): string {
  return `${date}T12:00:00+08:00`;
}

function minutesForStrand(log: FirestoreMap | null, strand: StrandKey): number {
  if (!log) return 0;
  const nested = isRecord(log.minutesByStrand) ? log.minutesByStrand[strand] : undefined;
  const direct = log[strand];
  const directMinutes = isRecord(direct) ? direct.minutes : direct;
  return boundedInteger(nested ?? directMinutes, 0, 1_440);
}

function activityForStrand(plan: FirestoreMap | null, strand: StrandKey): FirestoreMap {
  const activities = plan && Array.isArray(plan.activities) ? plan.activities : [];
  const stored = activities.find((activity) => isRecord(activity) && activity.strand === strand);
  return {
    ...BASELINE_ACTIVITIES[strand],
    ...(isRecord(stored) ? stored : {}),
    strand,
    targetMinutes: STRAND_TARGET_MINUTES[strand],
    minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
  };
}

function normalizeTodayPlan(date: string, plan: FirestoreMap | null, log: FirestoreMap | null): TodayPlan {
  const minutes = Object.fromEntries(
    FOUR_STRANDS.map((strand) => [strand, minutesForStrand(log, strand)]),
  ) as unknown as StrandMinutes;
  return {
    date,
    day: missionDayAt(missionInstantForDate(date)),
    source: plan ? "firestore" : "baseline",
    focus: stringList(plan?.focus),
    targetMinutes: FULL_DAY_TARGET_MINUTES,
    minimumMinutes: MINIMUM_DAY_TARGET_MINUTES,
    minutes,
    strands: FOUR_STRANDS.map((strand) => ({
      strand,
      targetMinutes: STRAND_TARGET_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
      completedMinutes: minutes[strand],
      activity: activityForStrand(plan, strand),
    })),
  };
}

function serializeFirestoreValue(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (Array.isArray(value)) return value.map(serializeFirestoreValue);
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serializeFirestoreValue(item)]));
  }
  return value;
}

function serializeSnapshotData(snapshot: { exists: boolean; data: () => FirestoreMap | undefined }): FirestoreMap | null {
  return snapshot.exists ? (serializeFirestoreValue(snapshot.data() ?? {}) as FirestoreMap) : null;
}

function parseTimestamp(value: string): Timestamp {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new Error("Invalid timestamp");
  return Timestamp.fromDate(date);
}

function timestampString(value: string): string {
  return parseTimestamp(value).toDate().toISOString();
}

function nonNegativeInteger(value: number, field: string, max: number): number {
  if (!Number.isInteger(value) || value < 0 || value > max) throw new Error(`Invalid ${field}`);
  return value;
}

function ratio(value: number, field: string): number {
  if (!Number.isFinite(value) || value < 0 || value > 1) throw new Error(`Invalid ${field}`);
  return value;
}

function list(value: string[], field: string): string[] {
  if (!Array.isArray(value) || value.length > 50 || value.some((item) => typeof item !== "string" || item.length > 200)) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function assertMcpSource(source: string): asserts source is "chatgpt_mcp" {
  if (source !== "chatgpt_mcp") throw new Error("Invalid source");
}

function assertEvidenceValues(input: EvidenceInput): void {
  assertMcpSource(input.source);
  if (!Object.values(Skill).includes(input.skill)) throw new Error("Invalid skill");
  if (!Object.values(EvidenceType).includes(input.type)) throw new Error("Invalid evidence type");
  if (input.result !== undefined && !Object.values(EvidenceResult).includes(input.result)) {
    throw new Error("Invalid evidence result");
  }
  if (input.result !== undefined && input.result !== evidenceResultForType(input.type)) {
    throw new Error("Invalid evidence result for type");
  }
}

function idempotencyKey(value: string): string {
  return assertDocumentId(value, "idempotency key");
}

function sessionId(value: string | undefined): string | undefined {
  return value === undefined ? undefined : assertDocumentId(value, "session ID");
}

function itemId(value: string | undefined): string | undefined {
  return value === undefined ? undefined : assertDocumentId(value, "item ID");
}

function operationResult<T extends FirestoreMap>(data: FirestoreMap | undefined, operation: string): T | null {
  if (!data || data.operation !== operation || !isRecord(data.result)) return null;
  return data.result as T;
}

function progressForFirestore(progress: ItemProgress): FirestoreMap {
  const result = progressToFirestore(progress) as FirestoreMap;
  for (const field of ["createdAt", "updatedAt", "dueAt", "lastEvidenceAt"] as const) {
    if (typeof result[field] === "string") result[field] = parseTimestamp(result[field] as string);
    if (result[field] === undefined) delete result[field];
  }
  return result;
}

export async function getLearningSnapshot(uid: string, date = todayDateKey(), db?: Firestore): Promise<LearningSnapshot> {
  assertUserUid(uid);
  assertDateKey(date);
  const firestore = db ?? getFirebaseAdminDb();
  const [summary, plan, log] = await Promise.all([
    summaryRef(firestore, uid).get(),
    curriculumRef(firestore, uid, date).get(),
    dailyLogRef(firestore, uid, date).get(),
  ]);
  const summaryData = serializeSnapshotData(summary);
  const planData = serializeSnapshotData(plan);
  const logData = serializeSnapshotData(log);
  const today = normalizeTodayPlan(date, planData, logData);
  const { scores, hasScores } = summarySkillScores(summaryData);
  const readiness = calculateConferenceReadiness(scores);
  const weakest = hasScores
    ? [...ALL_SKILLS].sort((left, right) => scores[left] - scores[right]).slice(0, 3)
    : [];
  const storedNextAction = summaryData?.nextBestAction;
  const planNextAction = planData?.nextBestAction;
  const nextBestAction = isRecord(storedNextAction)
    ? storedNextAction
    : isRecord(planNextAction)
      ? planNextAction
      : today.strands.find(({ strand }) => strand === FourStrand.OUTPUT)!.activity;
  const updatedAt = typeof summaryData?.updatedAt === "string" ? summaryData.updatedAt : undefined;

  return {
    date,
    day: missionDayAt(missionInstantForDate(date)),
    daysRemaining: daysRemainingAt(missionInstantForDate(date)),
    readiness,
    skills: scores,
    weakest,
    dueItems: boundedInteger(summaryData?.dueItems, 0, 1_000_000),
    recentProblems: stringList(summaryData?.recentProblems),
    recentWins: stringList(summaryData?.recentWins),
    today,
    nextBestAction,
    ...(updatedAt ? { updatedAt } : {}),
  };
}

export async function getTodayPlan(uid: string, date = todayDateKey(), db?: Firestore): Promise<TodayPlan> {
  assertUserUid(uid);
  assertDateKey(date);
  const firestore = db ?? getFirebaseAdminDb();
  const [plan, log] = await Promise.all([
    curriculumRef(firestore, uid, date).get(),
    dailyLogRef(firestore, uid, date).get(),
  ]);
  return normalizeTodayPlan(date, serializeSnapshotData(plan), serializeSnapshotData(log));
}

export async function recordLearningSession(
  uid: string,
  input: LearningSessionInput,
  db?: Firestore,
): Promise<RecordSessionResult> {
  assertUserUid(uid);
  assertMcpSource(input.source);
  if (!Object.values(SessionType).includes(input.type)) throw new Error("Invalid session type");
  if (!Object.values(FourStrand).includes(input.strand)) throw new Error("Invalid strand");
  const firestore = db ?? getFirebaseAdminDb();
  const key = idempotencyKey(input.idempotencyKey);
  const requestedSessionId = sessionId(input.sessionId);
  const timestamp = timestampString(input.timestamp);
  const durationSec = nonNegativeInteger(input.durationSec, "durationSec", 86_400);
  if (durationSec < 1) throw new Error("Invalid durationSec");
  const koreanRatio = input.koreanRatio === undefined ? undefined : ratio(input.koreanRatio, "koreanRatio");
  const englishEscapes = input.englishEscapes === undefined
    ? undefined
    : nonNegativeInteger(input.englishEscapes, "englishEscapes", 10_000);
  const repairAttempts = input.repairAttempts === undefined
    ? undefined
    : nonNegativeInteger(input.repairAttempts, "repairAttempts", 10_000);
  const successfulRepairs = input.successfulRepairs === undefined
    ? undefined
    : nonNegativeInteger(input.successfulRepairs, "successfulRepairs", repairAttempts ?? 10_000);
  if (successfulRepairs !== undefined && repairAttempts === undefined) {
    throw new Error("Invalid successfulRepairs without repairAttempts");
  }
  const newItemsEncountered = input.newItemsEncountered === undefined
    ? undefined
    : nonNegativeInteger(input.newItemsEncountered, "newItemsEncountered", 10_000);
  const productiveItemsObserved = input.productiveItemsObserved === undefined
    ? undefined
    : nonNegativeInteger(input.productiveItemsObserved, "productiveItemsObserved", 10_000);
  const weakGrammar = input.weakGrammar === undefined ? undefined : list(input.weakGrammar, "weakGrammar");
  const strengths = input.strengths === undefined ? undefined : list(input.strengths, "strengths");
  for (const [field, value] of [
    ["topic", input.topic],
    ["scenario", input.scenario],
    ["notes", input.notes],
  ] as const) {
    if (value !== undefined && value.length > (field === "notes" ? 2_000 : 200)) throw new Error(`Invalid ${field}`);
  }
  const timestampValue = parseTimestamp(timestamp);
  const idemRef = idempotencyRef(firestore, uid, key);

  return firestore.runTransaction(async (transaction) => {
    const idemSnapshot = await transaction.get(idemRef);
    if (idemSnapshot.exists) {
      const result = operationResult<RecordSessionResult>(idemSnapshot.data() as FirestoreMap, "record_learning_session");
      if (!result) throw new Error("Idempotency key already used for another operation");
      return { ...result, duplicate: true };
    }

    const resolvedSessionId = requestedSessionId ?? randomUUID();
    const targetRef = sessionRef(firestore, uid, resolvedSessionId);
    const existingSession = await transaction.get(targetRef);
    if (existingSession.exists) {
      const existing = existingSession.data() as FirestoreMap | undefined;
      if (existing?.idempotencyKey !== key) throw new Error("Session ID already exists");
    }

    const recordedAt = new Date().toISOString();
    const sessionData: FirestoreMap = {
      sessionId: resolvedSessionId,
      idempotencyKey: key,
      type: input.type,
      strand: input.strand,
      source: input.source,
      timestamp: timestampValue,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
      durationSec,
    };
    for (const [field, value] of [
      ["koreanRatio", koreanRatio],
      ["englishEscapes", englishEscapes],
      ["repairAttempts", repairAttempts],
      ["successfulRepairs", successfulRepairs],
      ["newItemsEncountered", newItemsEncountered],
      ["productiveItemsObserved", productiveItemsObserved],
      ["weakGrammar", weakGrammar],
      ["strengths", strengths],
    ] as const) {
      if (value !== undefined) sessionData[field] = value;
    }
    if (input.topic !== undefined) sessionData.topic = input.topic;
    if (input.scenario !== undefined) sessionData.scenario = input.scenario;
    if (input.notes !== undefined) sessionData.notes = input.notes;

    transaction.set(targetRef, sessionData);
    transaction.set(idemRef, {
      operation: "record_learning_session",
      idempotencyKey: key,
      result: { sessionId: resolvedSessionId, recordedAt },
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return { duplicate: false, sessionId: resolvedSessionId, recordedAt };
  });
}

export async function recordEvidence(
  uid: string,
  input: EvidenceInput,
  db?: Firestore,
): Promise<RecordEvidenceResult> {
  assertUserUid(uid);
  assertEvidenceValues(input);
  const firestore = db ?? getFirebaseAdminDb();
  const key = idempotencyKey(input.idempotencyKey);
  const resolvedItemId = itemId(input.itemId);
  const resolvedSessionId = sessionId(input.sessionId);
  const timestamp = timestampString(input.timestamp);
  const timestampValue = parseTimestamp(timestamp);
  const result = evidenceResultForType(input.type);
  if (input.confidence !== undefined) ratio(input.confidence, "confidence");
  if (input.latencyMs !== undefined) nonNegativeInteger(input.latencyMs, "latencyMs", 600_000);
  if (input.notes !== undefined && input.notes.length > 2_000) throw new Error("Invalid notes");

  const dbEvidenceId = randomUUID();
  const idemRef = idempotencyRef(firestore, uid, key);
  const progressRef = resolvedItemId ? itemProgressRef(firestore, uid, resolvedItemId) : null;
  const languageItemDocumentRef = resolvedItemId ? languageItemRef(firestore, uid, resolvedItemId) : null;
  const evidenceDocumentRef = evidenceRef(firestore, uid, dbEvidenceId);

  return firestore.runTransaction(async (transaction) => {
    const idemSnapshot = await transaction.get(idemRef);
    if (idemSnapshot.exists) {
      const result = operationResult<RecordEvidenceResult>(idemSnapshot.data() as FirestoreMap, "record_evidence");
      if (!result) throw new Error("Idempotency key already used for another operation");
      return { ...result, duplicate: true };
    }

    const existingProgress = progressRef ? await transaction.get(progressRef) : null;
    const languageItemSnapshot = languageItemDocumentRef ? await transaction.get(languageItemDocumentRef) : null;
    if (resolvedItemId && !languageItemSnapshot?.exists) {
      throw new Error("Invalid itemId: learning item not found");
    }
    const recordedAt = new Date().toISOString();
    const evidenceData: FirestoreMap = {
      evidenceId: dbEvidenceId,
      idempotencyKey: key,
      itemId: resolvedItemId,
      skill: input.skill,
      type: input.type,
      result,
      confidence: input.confidence,
      latencyMs: input.latencyMs,
      source: input.source,
      timestamp: timestampValue,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
      sessionId: resolvedSessionId,
      notes: input.notes,
    };
    for (const field of ["itemId", "confidence", "latencyMs", "sessionId", "notes"] as const) {
      if (evidenceData[field] === undefined) delete evidenceData[field];
    }

    let itemProgressUpdated = false;
    if (resolvedItemId && progressRef) {
      const current = existingProgress?.exists
        ? progressFromFirestore(existingProgress.data() as FirestoreMap | undefined, resolvedItemId)
        : undefined;
      const evidence: Evidence = {
        id: dbEvidenceId,
        itemId: resolvedItemId,
        type: input.type,
        result,
        confidence: input.confidence,
        latencyMs: input.latencyMs,
        skill: input.skill,
        source: input.source,
        sessionId: resolvedSessionId,
        notes: input.notes,
        idempotencyKey: key,
        createdAt: timestamp,
      };
      const next = current
        ? applyEvidenceToProgress(current, evidence)
        : applyEvidenceToProgress(undefined, { ...evidence, itemId: resolvedItemId });
      if (!next) throw new Error("Evidence item progress could not be derived");
      const item = learningItemFromFirestore(
        languageItemSnapshot?.exists ? (languageItemSnapshot.data() as FirestoreMap | undefined) : undefined,
        resolvedItemId,
      );
      const review = scheduleInitialReview({ item, progress: next, asOf: recordedAt, lastEvidence: evidence });
      next.dueAt = review.dueAt;
      transaction.set(progressRef, progressForFirestore(next), { merge: true });
      itemProgressUpdated = true;
    }

    transaction.set(evidenceDocumentRef, evidenceData);
    const idempotencyResult: FirestoreMap = {
      evidenceId: dbEvidenceId,
      itemId: resolvedItemId,
      itemProgressUpdated,
      recordedAt,
    };
    if (idempotencyResult.itemId === undefined) delete idempotencyResult.itemId;
    transaction.set(idemRef, {
      operation: "record_evidence",
      idempotencyKey: key,
      result: idempotencyResult,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return {
      duplicate: false,
      evidenceId: dbEvidenceId,
      itemId: resolvedItemId,
      itemProgressUpdated,
      recordedAt,
    };
  });
}

export async function getRecentSessions(uid: string, max = 10, db?: Firestore): Promise<FirestoreMap[]> {
  assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const count = nonNegativeInteger(max, "max", 50);
  const sessions = await userCollection(firestore, uid, "sessions")
    .orderBy("timestamp", "desc")
    .limit(Math.max(1, count))
    .get();
  return sessions.docs.map((snapshot) => serializeFirestoreValue(snapshot.data()) as FirestoreMap);
}

export async function getDueItemProgress(uid: string, max = 50, db?: Firestore): Promise<FirestoreMap[]> {
  assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const count = nonNegativeInteger(max, "max", 100);
  const progress = await userCollection(firestore, uid, "itemProgress")
    .orderBy("dueAt", "asc")
    .limit(Math.max(1, count))
    .get();
  return progress.docs.map((snapshot) => serializeFirestoreValue(snapshot.data()) as FirestoreMap);
}
