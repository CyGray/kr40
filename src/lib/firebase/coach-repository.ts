import "server-only";

import { Timestamp, type DocumentReference, type Firestore } from "firebase-admin/firestore";

import {
  AssessmentType,
  EvidenceType,
  MasteryStage,
  Skill,
  type AssessmentType as AssessmentTypeValue,
  type EvidenceType as EvidenceTypeValue,
  type ItemProgress,
  type LearningItem,
  type SkillKey,
} from "../../domain/types";
import { missionDayAt, toMissionDate } from "../../domain/mission";
import {
  assertDateKey,
  assertDocumentId,
  assertUserUid,
  idempotencyRef,
  itemProgressRef,
  languageItemRef,
  sessionRef,
  todayDateKey,
  userCollection,
  userPath,
} from "./paths";
import { getFirebaseAdminDb } from "./admin";
import { learningItemFromFirestore, progressFromFirestore } from "./progress";
import {
  getLearningSnapshot,
  rebuildLearnerSummary,
  recordEvidence,
  recordLearningSession,
  type EvidenceInput,
  type LearningSessionInput,
  type RecordEvidenceResult,
} from "./repository";
import {
  assertRequestHash,
  requestHash,
  validateOccurredAt,
  RetryIntegrityConflictError,
} from "../../server/retry-integrity";

const DAY_MS = 86_400_000;
const CONFERENCE_CONTEXT_ID = "iw-fcv-2026";
const MAX_WORKSPACE_ITEMS = 100;
const MAX_WORKSPACE_SCENARIOS = 50;
const MAX_WORKSPACE_SESSIONS = 20;
const MAX_WORKSPACE_ASSESSMENTS = 20;

export type CoachWriteSource = "pwa" | "chatgpt_mcp" | "assessment";

export type CoachLanguageItem = Pick<
  LearningItem,
  "id" | "type" | "korean" | "english" | "tags" | "difficulty" | "importance" | "conferenceRelevance"
> & { notes?: string };

export type CoachProgress = Pick<
  ItemProgress,
  | "itemId"
  | "receptiveMastery"
  | "productiveMastery"
  | "automaticity"
  | "stage"
  | "encounterCount"
  | "recognitionCount"
  | "recognitionFailureCount"
  | "recallCount"
  | "recallFailureCount"
  | "spontaneousProductionCount"
  | "productionErrorCount"
  | "listeningComprehensionCount"
  | "listeningComprehensionFailureCount"
  | "fluencySuccessCount"
  | "repairSuccessCount"
  | "repairFailureCount"
  | "consecutiveSuccesses"
  | "lastEvidenceAt"
  | "lastEvidenceType"
  | "lastEvidenceResult"
  | "dueAt"
>;

export type CoachItem = {
  item: CoachLanguageItem | null;
  progress: CoachProgress | null;
  overdueDays?: number;
};

export type CoachSession = {
  id: string;
  type: string;
  strand?: string;
  source?: string;
  startedAt: string;
  durationSec: number;
  metrics: Record<string, unknown>;
  scenario?: string;
  topic?: string;
  notes?: string;
};

export type CoachAssessment = {
  assessmentId: string;
  type: string;
  missionDay: number;
  startedAt?: string;
  completedAt?: string;
  sessionId?: string;
  scenarioId?: string;
  scores: Record<string, number>;
  overallScore?: number;
  evidenceIds: string[];
  bossBattle: boolean;
  status?: string;
  notes?: string;
};

export type ReviewObservationInput = {
  itemId: string;
  skill: SkillKey;
  type: EvidenceTypeValue;
  confidence?: number;
  latencyMs?: number;
  notes?: string;
};

export type ReviewResultsInput = {
  idempotencyKey: string;
  timestamp: string;
  sessionId?: string;
  source: CoachWriteSource;
  items: readonly ReviewObservationInput[];
};

export type ReviewResultsResult = {
  duplicate: boolean;
  idempotencyKey: string;
  evidence: RecordEvidenceResult[];
  recordedAt: string;
};

export const ASSESSMENT_RUBRIC_KEYS = [
  "comprehension",
  "responseQuality",
  "responseLatency",
  "grammar",
  "vocabulary",
  "naturalness",
  "koreanRatio",
  "repairAbility",
  "initiative",
] as const;

export type AssessmentRubricKey = (typeof ASSESSMENT_RUBRIC_KEYS)[number];
export type AssessmentScores = Partial<Record<AssessmentRubricKey, number>>;

export type AssessmentMetrics = {
  durationSec: number;
  koreanRatio?: number;
  englishEscapes?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  newItemsEncountered?: number;
  productiveItemsObserved?: number;
  responseLatencyMs?: number;
  comprehensionSuccesses?: number;
  comprehensionAttempts?: number;
  weakGrammar?: string[];
  strengths?: string[];
};

export type AssessmentObservationInput = {
  idempotencyKey: string;
  assessmentId?: string;
  type: AssessmentTypeValue;
  timestamp: string;
  completedAt?: string;
  sessionId?: string;
  scenarioId?: string;
  scores: AssessmentScores;
  metrics?: AssessmentMetrics;
  notes?: string;
  source: CoachWriteSource;
};

export type AssessmentObservationResult = {
  duplicate: boolean;
  assessmentId: string;
  evidenceIds: string[];
  sessionId?: string;
  overallScore?: number;
  recordedAt: string;
};

export type BossBattleInput = AssessmentObservationInput;
export type BossBattleResult = AssessmentObservationResult;

export type MilestoneProgress = {
  missionDay: number;
  recordedCount: number;
  milestones: Array<{
    day: number;
    type: AssessmentTypeValue;
    title: string;
    status: "recorded" | "past_not_recorded" | "upcoming";
    assessment?: CoachAssessment;
  }>;
};

export type ConferenceMeInput = {
  name?: string;
  origin?: string;
  university?: string;
  field?: string;
  koreanStudy?: string;
  connection?: string;
};

export type ConferenceResearchInput = {
  project?: string;
  projectName?: string;
  why?: string;
  projectWhy?: string;
  method?: string;
  projectMethod?: string;
  result?: string;
  projectResult?: string;
  dataset?: string;
  experiment?: string;
  results?: string;
  performance?: string;
  contribution?: string;
};

export type ConferenceContextInput = {
  idempotencyKey: string;
  timestamp: string;
  source: CoachWriteSource;
  me?: ConferenceMeInput;
  research?: ConferenceResearchInput;
  people?: readonly string[];
  topic?: string;
};

export type ConferenceContextWriteResult = {
  duplicate: boolean;
  contextId: typeof CONFERENCE_CONTEXT_ID;
  recordedAt: string;
  source: CoachWriteSource;
};

export type CoachConferenceContext = {
  source: "firestore" | "empty";
  context: Record<string, unknown>;
};

export type LearnerWorkspace = {
  date: string;
  snapshot: Awaited<ReturnType<typeof getLearningSnapshot>>;
  items: Array<CoachItem & { itemId: string }>;
  scenarios: Array<Record<string, unknown>>;
  sessions: CoachSession[];
  assessments: CoachAssessment[];
  conferenceContext: CoachConferenceContext;
};

type RecordLike = Record<string, unknown>;

const MILESTONES: readonly { day: number; type: AssessmentTypeValue; title: string }[] = [
  { day: 1, type: AssessmentType.BASELINE, title: "Baseline" },
  { day: 7, type: AssessmentType.SELF_INTRODUCTION, title: "One-minute self-introduction" },
  { day: 14, type: AssessmentType.GUIDED_CONVERSATION, title: "Five-minute guided conversation" },
  { day: 20, type: AssessmentType.EVERYDAY_CONVERSATION, title: "Everyday unscripted conversation" },
  { day: 25, type: AssessmentType.ACADEMIC_INTERESTS, title: "Self + academic interests" },
  { day: 30, type: AssessmentType.LS_FACE_EXPLANATION, title: "LS-Face explanation + Q&A" },
  { day: 35, type: AssessmentType.PROFESSOR_CONVERSATION, title: "Professor conversation" },
  { day: 38, type: AssessmentType.CONFERENCE_SIMULATION, title: "Conference simulation" },
  { day: 40, type: AssessmentType.FINAL_SIMULATION, title: "Final IW-FCV simulation" },
];

function isRecord(value: unknown): value is RecordLike {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function boundedNumber(value: unknown, min: number, max: number, fallback = min): number {
  const number = finiteNumber(value);
  return number === undefined ? fallback : Math.min(max, Math.max(min, number));
}

function boundedInteger(value: unknown, min: number, max: number, fallback = min): number {
  return Math.round(boundedNumber(value, min, max, fallback));
}

function stringValue(value: unknown, max = 2_000): string | undefined {
  return typeof value === "string" && value.length <= max ? value : undefined;
}

function stringArray(value: unknown, maxItems = 100, maxLength = 200): string[] {
  return Array.isArray(value)
    ? value
      .filter((item): item is string => typeof item === "string" && item.length <= maxLength)
      .slice(0, maxItems)
    : [];
}

function isoValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
  }
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return undefined;
}

function requiredIso(value: string | undefined, field: string): string {
  const parsed = value === undefined ? new Date() : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new Error(`Invalid ${field}`);
  return parsed.toISOString();
}

function safeLimit(value: number | undefined, maximum: number): number {
  const limit = value ?? maximum;
  if (!Number.isInteger(limit) || limit < 1 || limit > maximum) throw new Error("Invalid limit");
  return limit;
}

function safeId(value: string, field: string): string {
  return assertDocumentId(value, field);
}

function safeSource(source: string): asserts source is CoachWriteSource {
  if (source !== "pwa" && source !== "chatgpt_mcp" && source !== "assessment") {
    throw new Error("Invalid source");
  }
}

function serialized(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialized);
  if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, serialized(item)]));
  return value;
}

function itemView(id: string, value: RecordLike | undefined): CoachLanguageItem {
  const item = learningItemFromFirestore(value, id);
  return {
    id: item.id,
    type: item.type,
    korean: item.korean,
    english: item.english,
    tags: item.tags.slice(0, 50),
    difficulty: boundedNumber(item.difficulty, 0, 1),
    importance: boundedNumber(item.importance, 0, 1),
    conferenceRelevance: boundedNumber(item.conferenceRelevance, 0, 1),
    ...(item.notes !== undefined ? { notes: item.notes.slice(0, 2_000) } : {}),
  };
}

const PROGRESS_COUNTERS = [
  "encounterCount",
  "recognitionCount",
  "recognitionFailureCount",
  "recallCount",
  "recallFailureCount",
  "spontaneousProductionCount",
  "productionErrorCount",
  "listeningComprehensionCount",
  "listeningComprehensionFailureCount",
  "fluencySuccessCount",
  "repairSuccessCount",
  "repairFailureCount",
  "consecutiveSuccesses",
] as const;

function progressView(id: string, value: RecordLike | undefined): CoachProgress | null {
  if (!value) return null;
  const progress = progressFromFirestore(value, id) as Partial<ItemProgress>;
  const stage = Object.values(MasteryStage).includes(progress.stage as MasteryStage)
    ? progress.stage as ItemProgress["stage"]
    : MasteryStage.UNSEEN;
  const result = {
    itemId: id,
    receptiveMastery: boundedNumber(progress.receptiveMastery, 0, 1),
    productiveMastery: boundedNumber(progress.productiveMastery, 0, 1),
    automaticity: boundedNumber(progress.automaticity, 0, 1),
    stage,
    ...Object.fromEntries(PROGRESS_COUNTERS.map((key) => [key, boundedInteger(progress[key], 0, 1_000_000)])),
    ...(isoValue(progress.lastEvidenceAt) ? { lastEvidenceAt: isoValue(progress.lastEvidenceAt) } : {}),
    ...(typeof progress.lastEvidenceType === "string" && Object.values(EvidenceType).includes(progress.lastEvidenceType)
      ? { lastEvidenceType: progress.lastEvidenceType }
      : {}),
    ...(typeof progress.lastEvidenceResult === "string" ? { lastEvidenceResult: progress.lastEvidenceResult } : {}),
    ...(isoValue(progress.dueAt) ? { dueAt: isoValue(progress.dueAt) } : {}),
  } as CoachProgress;
  return result;
}

function joinedItem(
  id: string,
  itemData: RecordLike | undefined,
  progressData: RecordLike | undefined,
  asOf: string,
): CoachItem {
  const progress = progressView(id, progressData);
  const dueAt = progress?.dueAt;
  const overdueDays = dueAt && Date.parse(dueAt) <= Date.parse(asOf)
    ? Math.floor((Date.parse(asOf) - Date.parse(dueAt)) / DAY_MS)
    : undefined;
  return {
    item: itemData ? itemView(id, itemData) : null,
    progress,
    ...(overdueDays !== undefined ? { overdueDays } : {}),
  };
}

function validateReviewInput(uid: string, input: ReviewResultsInput): { uid: string; key: string; timestamp: string } {
  const safeUid = assertUserUid(uid);
  safeSource(input.source);
  const key = safeId(input.idempotencyKey, "idempotency key");
  if (input.items.length < 1 || input.items.length > 50) throw new Error("Invalid review items");
  return { uid: safeUid, key, timestamp: validateOccurredAt(input.timestamp) };
}

function deterministicSubkey(root: string, scope: string, index: number): string {
  const suffix = `:${scope}:${String(index).padStart(3, "0")}`;
  const prefix = root.slice(0, Math.max(1, 127 - suffix.length));
  return assertDocumentId(`${prefix}${suffix}`, "idempotency key");
}

function reviewObservationView(input: ReviewObservationInput): RecordLike {
  const itemId = safeId(input.itemId, "item ID");
  if (!Object.values(Skill).includes(input.skill)) throw new Error("Invalid skill");
  if (!Object.values(EvidenceType).includes(input.type)) throw new Error("Invalid evidence type");
  if (input.confidence !== undefined && (!finiteNumber(input.confidence) || input.confidence < 0 || input.confidence > 1)) {
    throw new Error("Invalid confidence");
  }
  if (input.latencyMs !== undefined && (!Number.isInteger(input.latencyMs) || input.latencyMs < 0 || input.latencyMs > 600_000)) {
    throw new Error("Invalid latencyMs");
  }
  if (input.notes !== undefined && (typeof input.notes !== "string" || input.notes.length > 2_000)) {
    throw new Error("Invalid notes");
  }
  return {
    itemId,
    skill: input.skill,
    type: input.type,
    confidence: input.confidence,
    latencyMs: input.latencyMs,
    notes: input.notes,
  };
}

async function assertReviewItemsExist(
  firestore: Firestore,
  uid: string,
  items: readonly RecordLike[],
): Promise<void> {
  const itemIds = [...new Set(items.map((item) => String(item.itemId)))];
  const snapshots = await Promise.all(itemIds.map((itemId) => languageItemRef(firestore, uid, itemId).get()));
  if (snapshots.some((snapshot) => !snapshot.exists)) throw new Error("Invalid itemId: learning item not found");
}

function assessmentMetricsView(value: AssessmentMetrics | undefined): RecordLike | undefined {
  if (!value) return undefined;
  if (!Number.isInteger(value.durationSec) || value.durationSec < 1 || value.durationSec > 86_400) {
    throw new Error("Invalid durationSec");
  }
  if (value.koreanRatio !== undefined && (!finiteNumber(value.koreanRatio) || value.koreanRatio < 0 || value.koreanRatio > 1)) {
    throw new Error("Invalid koreanRatio");
  }
  for (const [field, item] of [
    ["englishEscapes", value.englishEscapes],
    ["repairAttempts", value.repairAttempts],
    ["successfulRepairs", value.successfulRepairs],
    ["newItemsEncountered", value.newItemsEncountered],
    ["productiveItemsObserved", value.productiveItemsObserved],
    ["comprehensionSuccesses", value.comprehensionSuccesses],
    ["comprehensionAttempts", value.comprehensionAttempts],
  ] as const) {
    if (item !== undefined && (!Number.isInteger(item) || item < 0 || item > 10_000)) throw new Error(`Invalid ${field}`);
  }
  if (value.responseLatencyMs !== undefined && (!Number.isInteger(value.responseLatencyMs) || value.responseLatencyMs < 0 || value.responseLatencyMs > 600_000)) {
    throw new Error("Invalid responseLatencyMs");
  }
  if (value.successfulRepairs !== undefined && value.repairAttempts === undefined) {
    throw new Error("Invalid successfulRepairs without repairAttempts");
  }
  if (value.successfulRepairs !== undefined && value.repairAttempts !== undefined && value.successfulRepairs > value.repairAttempts) {
    throw new Error("Invalid successfulRepairs");
  }
  for (const [field, list] of [["weakGrammar", value.weakGrammar], ["strengths", value.strengths]] as const) {
    if (list !== undefined && (!Array.isArray(list) || list.length > 50 || list.some((item) => typeof item !== "string" || item.length > 200))) {
      throw new Error(`Invalid ${field}`);
    }
  }
  return {
    durationSec: value.durationSec,
    koreanRatio: value.koreanRatio,
    englishEscapes: value.englishEscapes,
    repairAttempts: value.repairAttempts,
    successfulRepairs: value.successfulRepairs,
    newItemsEncountered: value.newItemsEncountered,
    productiveItemsObserved: value.productiveItemsObserved,
    responseLatencyMs: value.responseLatencyMs,
    comprehensionSuccesses: value.comprehensionSuccesses,
    comprehensionAttempts: value.comprehensionAttempts,
    weakGrammar: value.weakGrammar,
    strengths: value.strengths,
  };
}

type OperationEnvelope = {
  operation: string;
  idempotencyKey: string;
  requestHash: string;
  status: "pending" | "completed";
  completedChildren?: string[];
  result?: RecordLike;
};

function envelopeConflict(message = "Idempotency key payload conflict"): never {
  throw new RetryIntegrityConflictError(message);
}

function readEnvelope(value: unknown, operation: string, expectedHash: string): OperationEnvelope {
  if (!isRecord(value) || value.operation !== operation) envelopeConflict();
  assertRequestHash(value.requestHash, expectedHash);
  const status = value.status === "completed" ? "completed" : value.status === "pending" ? "pending" : undefined;
  if (!status) envelopeConflict("Idempotency record is incomplete");
  return {
    operation,
    idempotencyKey: String(value.idempotencyKey ?? ""),
    requestHash: expectedHash,
    status,
    ...(Array.isArray(value.completedChildren)
      ? { completedChildren: stringArray(value.completedChildren, 100) }
      : {}),
    ...(isRecord(value.result) ? { result: value.result } : {}),
  };
}

async function claimOperation(
  firestore: Firestore,
  uid: string,
  key: string,
  operation: string,
  payloadHash: string,
): Promise<{ duplicate: boolean; envelope: OperationEnvelope }> {
  const reference = idempotencyRef(firestore, uid, key);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    if (snapshot.exists) {
      const envelope = readEnvelope(snapshot.data(), operation, payloadHash);
      if (envelope.status === "completed" && envelope.result) return { duplicate: true, envelope };
      return { duplicate: false, envelope };
    }
    const now = Timestamp.fromDate(new Date());
    const envelope: OperationEnvelope = {
      operation,
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "pending",
      completedChildren: [],
    };
    transaction.create(reference, {
      ...envelope,
      createdAt: now,
      updatedAt: now,
    });
    return { duplicate: false, envelope };
  });
}

async function inspectOperation(
  firestore: Firestore,
  uid: string,
  key: string,
  operation: string,
  payloadHash: string,
): Promise<{ duplicate: boolean; envelope: OperationEnvelope } | null> {
  const snapshot = await idempotencyRef(firestore, uid, key).get();
  if (!snapshot.exists) return null;
  const envelope = readEnvelope(snapshot.data(), operation, payloadHash);
  return {
    duplicate: envelope.status === "completed" && Boolean(envelope.result),
    envelope,
  };
}

async function markOperationChild(
  firestore: Firestore,
  uid: string,
  key: string,
  operation: string,
  payloadHash: string,
  childKey: string,
): Promise<void> {
  const reference = idempotencyRef(firestore, uid, key);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    const envelope = readEnvelope(snapshot.data(), operation, payloadHash);
    if (envelope.status === "completed") return;
    const completedChildren = [...new Set([...(envelope.completedChildren ?? []), childKey])].sort();
    transaction.set(reference, {
      completedChildren,
      status: "pending",
      updatedAt: Timestamp.fromDate(new Date()),
    }, { merge: true });
  });
}

async function completeOperation(
  firestore: Firestore,
  uid: string,
  key: string,
  operation: string,
  payloadHash: string,
  result: RecordLike,
): Promise<void> {
  const reference = idempotencyRef(firestore, uid, key);
  await firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(reference);
    readEnvelope(snapshot.data(), operation, payloadHash);
    transaction.set(reference, {
      status: "completed",
      requestHash: payloadHash,
      result,
      updatedAt: Timestamp.fromDate(new Date()),
    }, { merge: true });
  });
}

function metricsView(value: RecordLike | undefined): Record<string, unknown> | undefined {
  if (!value) return undefined;
  const allowed = [
    "durationSec",
    "koreanRatio",
    "englishEscapes",
    "repairAttempts",
    "successfulRepairs",
    "newItemsEncountered",
    "productiveItemsObserved",
    "responseLatencyMs",
    "comprehensionSuccesses",
    "comprehensionAttempts",
    "weakGrammar",
    "strengths",
  ];
  const result: Record<string, unknown> = {};
  for (const key of allowed) {
    if (value[key] !== undefined) result[key] = serialized(value[key]);
  }
  return result;
}

function sessionView(id: string, value: RecordLike): CoachSession | null {
  const startedAt = isoValue(value.timestamp) ?? isoValue(value.createdAt);
  const durationSec = finiteNumber(value.durationSec);
  if (!startedAt || durationSec === undefined || durationSec <= 0) return null;
  const metrics: Record<string, unknown> = {
    durationSec: boundedInteger(durationSec, 1, 86_400),
  };
  for (const key of [
    "koreanRatio",
    "englishEscapes",
    "repairAttempts",
    "successfulRepairs",
    "newItemsEncountered",
    "productiveItemsObserved",
    "responseLatencyMs",
    "comprehensionSuccesses",
    "comprehensionAttempts",
  ]) {
    if (value[key] !== undefined) metrics[key] = serialized(value[key]);
  }
  return {
    id,
    type: stringValue(value.type, 100) ?? "other",
    ...(stringValue(value.strand, 50) ? { strand: stringValue(value.strand, 50) } : {}),
    ...(stringValue(value.source, 50) ? { source: stringValue(value.source, 50) } : {}),
    startedAt,
    durationSec: metrics.durationSec as number,
    metrics,
    ...(stringValue(value.scenario, 200) ? { scenario: stringValue(value.scenario, 200) } : {}),
    ...(stringValue(value.topic, 200) ? { topic: stringValue(value.topic, 200) } : {}),
    ...(stringValue(value.notes) ? { notes: stringValue(value.notes) } : {}),
  };
}

function assessmentView(id: string, value: RecordLike): CoachAssessment | null {
  const scores: Record<string, number> = {};
  if (isRecord(value.scores)) {
    for (const key of ASSESSMENT_RUBRIC_KEYS) {
      const score = finiteNumber(value.scores[key]);
      if (score !== undefined) scores[key] = boundedNumber(score, 0, 100);
    }
  }
  const startedAt = isoValue(value.startedAt);
  const completedAt = isoValue(value.completedAt);
  return {
    assessmentId: id,
    type: stringValue(value.type, 100) ?? "unknown",
    missionDay: boundedInteger(value.missionDay, 0, 40),
    ...(startedAt ? { startedAt } : {}),
    ...(completedAt ? { completedAt } : {}),
    ...(stringValue(value.sessionId, 128) ? { sessionId: stringValue(value.sessionId, 128) } : {}),
    ...(stringValue(value.scenarioId, 128) ? { scenarioId: stringValue(value.scenarioId, 128) } : {}),
    scores,
    ...(finiteNumber(value.overallScore) !== undefined
      ? { overallScore: boundedNumber(value.overallScore, 0, 100) }
      : {}),
    evidenceIds: stringArray(value.evidenceIds, 1000, 128),
    bossBattle: value.bossBattle === true,
    ...(stringValue(value.status, 50) ? { status: stringValue(value.status, 50) } : {}),
    ...(stringValue(value.notes) ? { notes: stringValue(value.notes) } : {}),
  };
}

export async function getDueItems(
  uid: string,
  asOf?: string,
  limit?: number,
  db?: Firestore,
): Promise<{ asOf: string; count: number; items: CoachItem[] }> {
  const safeUid = assertUserUid(uid);
  const timestamp = requiredIso(asOf, "asOf");
  const count = safeLimit(limit, 100);
  const firestore = db ?? getFirebaseAdminDb();
  const [progressSnapshot, itemSnapshot] = await Promise.all([
    userCollection(firestore, safeUid, "itemProgress").get(),
    userCollection(firestore, safeUid, "languageItems").get(),
  ]);
  const itemData = new Map(itemSnapshot.docs.map((snapshot) => [snapshot.id, serialized(snapshot.data()) as RecordLike]));
  const due = progressSnapshot.docs
    .map((snapshot) => ({ id: snapshot.id, data: serialized(snapshot.data()) as RecordLike }))
    .filter(({ data }) => {
      const dueAt = isoValue(data.dueAt);
      return dueAt !== undefined && Date.parse(dueAt) <= Date.parse(timestamp);
    })
    .sort((left, right) => {
      const leftDue = isoValue(left.data.dueAt) ?? "";
      const rightDue = isoValue(right.data.dueAt) ?? "";
      return leftDue.localeCompare(rightDue) || left.id.localeCompare(right.id);
    })
    .slice(0, count)
    .map(({ id, data }) => joinedItem(id, itemData.get(id), data, timestamp));
  return { asOf: timestamp, count: due.length, items: due };
}

export async function getItemProgress(
  uid: string,
  itemId: string,
  db?: Firestore,
): Promise<CoachItem & { itemId: string }> {
  const safeUid = assertUserUid(uid);
  const safeItemId = safeId(itemId, "item ID");
  const firestore = db ?? getFirebaseAdminDb();
  const [itemSnapshot, progressSnapshot] = await Promise.all([
    languageItemRef(firestore, safeUid, safeItemId).get(),
    itemProgressRef(firestore, safeUid, safeItemId).get(),
  ]);
  if (!itemSnapshot.exists) throw new Error("Invalid itemId: learning item not found");
  return {
    itemId: safeItemId,
    ...joinedItem(
      safeItemId,
      serialized(itemSnapshot.data() ?? {}) as RecordLike,
      progressSnapshot.exists ? serialized(progressSnapshot.data() ?? {}) as RecordLike : undefined,
      new Date().toISOString(),
    ),
  };
}

export async function searchLanguageItems(
  uid: string,
  query: string,
  type?: LearningItem["type"],
  tag?: string,
  limit?: number,
  db?: Firestore,
): Promise<{ query: string; count: number; items: Array<CoachItem & { itemId: string }> }> {
  const safeUid = assertUserUid(uid);
  const normalizedQuery = query.trim().toLocaleLowerCase();
  if (!normalizedQuery || normalizedQuery.length > 200) throw new Error("Invalid query");
  const normalizedTag = tag?.trim().toLocaleLowerCase();
  if (normalizedTag && normalizedTag.length > 100) throw new Error("Invalid tag");
  const count = safeLimit(limit, 100);
  const firestore = db ?? getFirebaseAdminDb();
  const [itemSnapshot, progressSnapshot] = await Promise.all([
    userCollection(firestore, safeUid, "languageItems").get(),
    userCollection(firestore, safeUid, "itemProgress").get(),
  ]);
  const progressData = new Map(progressSnapshot.docs.map((snapshot) => [snapshot.id, serialized(snapshot.data()) as RecordLike]));
  const matches = itemSnapshot.docs
    .map((snapshot) => ({ id: snapshot.id, data: serialized(snapshot.data()) as RecordLike }))
    .filter(({ id, data }) => {
      const item = itemView(id, data);
      const haystack = `${item.korean}\n${item.english}\n${item.tags.join("\n")}`.toLocaleLowerCase();
      return (!type || item.type === type) && (!normalizedTag || item.tags.some((value) => value.toLocaleLowerCase() === normalizedTag)) && haystack.includes(normalizedQuery);
    })
    .sort((left, right) => left.id.localeCompare(right.id))
    .slice(0, count)
    .map(({ id, data }) => ({
      itemId: id,
      ...joinedItem(id, data, progressData.get(id), new Date().toISOString()),
    }));
  return { query: query.trim(), count: matches.length, items: matches };
}

export async function getRecentSessions(
  uid: string,
  limit?: number,
  db?: Firestore,
): Promise<{ count: number; sessions: CoachSession[] }> {
  const safeUid = assertUserUid(uid);
  const count = safeLimit(limit, 100);
  const firestore = db ?? getFirebaseAdminDb();
  const snapshots = await userCollection(firestore, safeUid, "sessions").get();
  const sessions = snapshots.docs
    .map((snapshot) => sessionView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((value): value is CoachSession => value !== null)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt) || left.id.localeCompare(right.id))
    .slice(0, count);
  return { count: sessions.length, sessions };
}

export async function getSkillBreakdown(
  uid: string,
  asOf?: string,
  db?: Firestore,
): Promise<Record<string, unknown>> {
  const timestamp = requiredIso(asOf, "asOf");
  const snapshot = await getLearningSnapshot(uid, toMissionDate(timestamp), db);
  const readinessBreakdown = (snapshot as unknown as { readinessBreakdown?: unknown }).readinessBreakdown;
  return {
    asOf: timestamp,
    readiness: {
      score: snapshot.readinessKnown === true ? snapshot.readiness : null,
      known: snapshot.readinessKnown === true,
      confidence: snapshot.readinessConfidence ?? 0,
      breakdown: readinessBreakdown ?? [],
    },
    skills: snapshot.skills,
    skillRecords: snapshot.skillRecords ?? {},
    weakest: snapshot.weakest,
    evidenceCount: snapshot.evidenceCount ?? 0,
    sessionCount: snapshot.sessionCount ?? 0,
    productiveCounts: snapshot.productiveCounts ?? null,
    momentum: snapshot.momentum ?? null,
    updatedAt: snapshot.updatedAt ?? null,
  };
}

export async function getMilestoneProgress(
  uid: string,
  asOf?: string,
  db?: Firestore,
): Promise<MilestoneProgress> {
  const safeUid = assertUserUid(uid);
  const timestamp = requiredIso(asOf, "asOf");
  const currentDay = missionDayAt(timestamp);
  const firestore = db ?? getFirebaseAdminDb();
  const snapshots = await userCollection(firestore, safeUid, "assessments").get();
  const assessments = snapshots.docs
    .map((snapshot) => assessmentView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((value): value is CoachAssessment => value !== null);
  const milestones = MILESTONES.map((milestone) => {
    const matching = assessments
      .filter((assessment) => assessment.type === milestone.type)
      .sort((left, right) => (right.completedAt ?? right.startedAt ?? "").localeCompare(left.completedAt ?? left.startedAt ?? ""));
    const assessment = matching[0];
    const status: MilestoneProgress["milestones"][number]["status"] = assessment
      ? "recorded"
      : currentDay > milestone.day
        ? "past_not_recorded"
        : "upcoming";
    return { ...milestone, status, ...(assessment ? { assessment } : {}) };
  });
  return {
    missionDay: currentDay,
    recordedCount: milestones.filter((milestone) => milestone.status === "recorded").length,
    milestones,
  };
}

const CONTEXT_KEYS = [
  "name",
  "university",
  "field",
  "connection",
  "projectName",
  "projectWhy",
  "projectMethod",
  "projectResult",
  "advisor",
  "notes",
] as const;

const CONTEXT_ID_KEYS = ["contextId", "id", "title", "seedVersion", "seedSource", "source", "lastEditedSource"] as const;
const CONTEXT_TIME_KEYS = ["createdAt", "updatedAt", "lastEditedAt"] as const;
const ME_KEYS = ["name", "origin", "university", "field", "koreanStudy", "connection"] as const;
const RESEARCH_EDITABLE_KEYS = [
  "projectName",
  "why",
  "projectWhy",
  "method",
  "projectMethod",
  "result",
  "projectResult",
  "dataset",
  "experiment",
  "results",
  "performance",
  "contribution",
] as const;
const RESEARCH_REFERENCE_STRING_KEYS = ["project"] as const;
const RESEARCH_REFERENCE_ARRAY_KEYS = ["knownContext", "naturalTechnicalTerms", "editableDetails"] as const;

function stringFieldsView(value: unknown, keys: readonly string[]): Record<string, string> | undefined {
  if (!isRecord(value)) return undefined;
  const result: Record<string, string> = {};
  for (const key of keys) {
    const text = stringValue(value[key], 2_000);
    if (text !== undefined) result[key] = text;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function arrayFieldsView(value: unknown, keys: readonly string[]): Record<string, string[]> | undefined {
  if (!isRecord(value)) return undefined;
  const result: Record<string, string[]> = {};
  for (const key of keys) {
    if (Array.isArray(value[key])) result[key] = stringArray(value[key], 100, 500);
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

function conferenceContextView(value: RecordLike | undefined): Record<string, unknown> {
  const context: Record<string, unknown> = {};
  for (const key of CONTEXT_KEYS) {
    const text = stringValue(value?.[key], 2_000);
    if (text !== undefined) context[key] = text;
  }
  for (const key of CONTEXT_ID_KEYS) {
    const text = stringValue(value?.[key], 200);
    if (text !== undefined) context[key] = text;
  }
  for (const key of CONTEXT_TIME_KEYS) {
    const timestamp = isoValue(value?.[key]);
    if (timestamp !== undefined) context[key] = timestamp;
  }
  const learner = stringFieldsView(value?.learner, ME_KEYS);
  if (learner) context.learner = learner;
  const me = stringFieldsView(value?.me, ME_KEYS);
  if (me) context.me = me;
  const referral = stringFieldsView(value?.referral, ["referrer", "purpose"]);
  if (referral) context.referral = referral;
  const research = {
    ...(stringFieldsView(value?.research, [...RESEARCH_REFERENCE_STRING_KEYS, ...RESEARCH_EDITABLE_KEYS]) ?? {}),
    ...(arrayFieldsView(value?.research, RESEARCH_REFERENCE_ARRAY_KEYS) ?? {}),
  };
  if (Object.keys(research).length > 0) context.research = research;
  for (const key of ["professorInteraction", "repairPhrases", "scenarioIds"] as const) {
    if (Array.isArray(value?.[key])) context[key] = stringArray(value[key], 100, 500);
  }
  if (Array.isArray(value?.people)) context.people = stringArray(value.people, 50, 300);
  const topic = stringValue(value?.topic, 500);
  if (topic !== undefined) context.topic = topic;
  return context;
}

function conferenceContextRef(firestore: Firestore, uid: string) {
  return firestore.doc(`${userPath(uid)}/conferenceContext/${CONFERENCE_CONTEXT_ID}`);
}

function legacyConferenceContextRef(firestore: Firestore, uid: string) {
  return firestore.doc(`${userPath(uid)}/state/conference`);
}

async function readConferenceContextSnapshot(firestore: Firestore, uid: string) {
  const canonical = await conferenceContextRef(firestore, uid).get();
  if (canonical.exists) return canonical;
  return legacyConferenceContextRef(firestore, uid).get();
}

function conferenceSectionPatch(
  value: unknown,
  allowedKeys: readonly string[],
  section: string,
  maxLength: number,
): Record<string, string> | undefined {
  if (value === undefined) return undefined;
  if (!isRecord(value)) throw new Error(`Invalid conference ${section}`);
  const patch: Record<string, string> = {};
  for (const key of Object.keys(value)) {
    if (!allowedKeys.includes(key)) throw new Error("Invalid conference context field");
    const text = value[key];
    if (typeof text !== "string" || text.length > maxLength) throw new Error(`Invalid conference ${section}`);
    patch[key] = text.trim();
  }
  if (Object.keys(patch).length === 0) throw new Error(`Invalid conference ${section}`);
  return patch;
}

function conferencePeoplePatch(value: unknown): string[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 50) throw new Error("Invalid conference people");
  const people = value.map((person) => {
    if (typeof person !== "string" || person.length > 300) throw new Error("Invalid conference people");
    return person.trim();
  });
  return [...new Set(people)];
}

function validateConferenceContextInput(
  uid: string,
  input: ConferenceContextInput,
): {
  uid: string;
  key: string;
  timestamp: string;
  me?: Record<string, string>;
  research?: Record<string, string>;
  people?: string[];
  topic?: string;
} {
  const safeUid = assertUserUid(uid);
  safeSource(input.source);
  const key = safeId(input.idempotencyKey, "idempotency key");
  const timestamp = validateOccurredAt(input.timestamp);
  const me = conferenceSectionPatch(input.me, ME_KEYS, "me", 500);
  const research = conferenceSectionPatch(input.research, RESEARCH_EDITABLE_KEYS, "research", 1_000);
  const people = conferencePeoplePatch(input.people);
  if (input.topic !== undefined && (typeof input.topic !== "string" || input.topic.length > 500)) {
    throw new Error("Invalid conference topic");
  }
  const topic = input.topic === undefined ? undefined : input.topic.trim();
  if (!me && !research && !people && topic === undefined) throw new Error("Invalid conference context update");
  return { uid: safeUid, key, timestamp, ...(me ? { me } : {}), ...(research ? { research } : {}), ...(people ? { people } : {}), ...(topic !== undefined ? { topic } : {}) };
}

function scenarioView(id: string, value: RecordLike): Record<string, unknown> {
  return {
    id,
    category: stringValue(value.category, 50) ?? "iw-fcv",
    title: stringValue(value.title, 300) ?? id,
    objective: stringValue(value.objective, 2_000) ?? "",
    prompts: stringArray(value.prompts, 50, 500),
    tags: stringArray(value.tags, 50, 100),
    difficulty: boundedNumber(value.difficulty, 0, 1),
    conferenceRelevance: boundedNumber(value.conferenceRelevance, 0, 1),
    ...(finiteNumber(value.estimatedMinutes) !== undefined
      ? { estimatedMinutes: boundedInteger(value.estimatedMinutes, 1, 240) }
      : {}),
    active: value.active !== false,
    ...(stringValue(value.notes) ? { notes: stringValue(value.notes) } : {}),
  };
}

export async function getConferenceContext(
  uid: string,
  db?: Firestore,
): Promise<CoachConferenceContext & { scenarios: Array<Record<string, unknown>> }> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const [contextSnapshot, scenariosSnapshot] = await Promise.all([
    readConferenceContextSnapshot(firestore, safeUid),
    userCollection(firestore, safeUid, "scenarios").get(),
  ]);
  const scenarios = scenariosSnapshot.docs
    .map((snapshot) => scenarioView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((scenario) => scenario.active !== false)
    .sort((left, right) => Number(right.conferenceRelevance) - Number(left.conferenceRelevance) || String(left.id).localeCompare(String(right.id)));
  return {
    source: contextSnapshot.exists || scenarios.length > 0 ? "firestore" : "empty",
    context: conferenceContextView(contextSnapshot.exists ? serialized(contextSnapshot.data() ?? {}) as RecordLike : undefined),
    scenarios,
  };
}

export async function saveConferenceContext(
  uid: string,
  input: ConferenceContextInput,
  db?: Firestore,
): Promise<ConferenceContextWriteResult> {
  const validated = validateConferenceContextInput(uid, input);
  const firestore = db ?? getFirebaseAdminDb();
  const operation = "save_conference_context";
  const payloadHash = requestHash({
    operation,
    source: input.source,
    timestamp: validated.timestamp,
    me: validated.me,
    research: validated.research,
    people: validated.people,
    topic: validated.topic,
  });
  const idempotency = idempotencyRef(firestore, validated.uid, validated.key);
  const context = conferenceContextRef(firestore, validated.uid);
  const result = await firestore.runTransaction(async (transaction) => {
    const existingIdempotencySnapshot = await transaction.get(idempotency);
    if (existingIdempotencySnapshot.exists) {
      const data = existingIdempotencySnapshot.data() as RecordLike | undefined;
      if (data?.operation !== operation) throw new RetryIntegrityConflictError();
      assertRequestHash(data.requestHash, payloadHash);
      if (!isRecord(data.result) || data.status !== "completed") envelopeConflict("Idempotency record is incomplete");
      return { ...(data.result as ConferenceContextWriteResult), duplicate: true };
    }

    const existingContextSnapshot = await transaction.get(context);
    const existingContext = existingContextSnapshot.exists
      ? serialized(existingContextSnapshot.data() ?? {}) as RecordLike
      : {};
    const recordedAt = new Date().toISOString();
    const contextPatch: RecordLike = {
      contextId: CONFERENCE_CONTEXT_ID,
      source: input.source,
      lastEditedSource: input.source,
      occurredAt: Timestamp.fromDate(new Date(validated.timestamp)),
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
      lastEditedAt: Timestamp.fromDate(new Date(recordedAt)),
    };
    if (existingContext.createdAt === undefined) {
      contextPatch.createdAt = Timestamp.fromDate(new Date(recordedAt));
    }
    if (validated.me) {
      contextPatch.me = {
        ...(isRecord(existingContext.me) ? existingContext.me : {}),
        ...validated.me,
      };
    }
    if (validated.research) {
      contextPatch.research = {
        ...(isRecord(existingContext.research) ? existingContext.research : {}),
        ...validated.research,
      };
    }
    if (validated.people) contextPatch.people = validated.people;
    if (validated.topic !== undefined) contextPatch.topic = validated.topic;

    const writeResult: ConferenceContextWriteResult = {
      duplicate: false,
      contextId: CONFERENCE_CONTEXT_ID,
      recordedAt,
      source: input.source,
    };
    transaction.set(context, contextPatch, { merge: true });
    transaction.create(idempotency, {
      operation,
      idempotencyKey: validated.key,
      requestHash: payloadHash,
      status: "completed",
      result: writeResult,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return writeResult;
  });
  await rebuildLearnerSummary(validated.uid, firestore);
  return result;
}

async function readWorkspaceAssessments(
  firestore: Firestore,
  uid: string,
): Promise<CoachAssessment[]> {
  const snapshots = await userCollection(firestore, uid, "assessments").get();
  return snapshots.docs
    .map((snapshot) => assessmentView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((value): value is CoachAssessment => value !== null)
    .sort((left, right) => (right.completedAt ?? right.startedAt ?? "").localeCompare(left.completedAt ?? left.startedAt ?? "") || left.assessmentId.localeCompare(right.assessmentId))
    .slice(0, MAX_WORKSPACE_ASSESSMENTS);
}

async function readWorkspaceScenarios(
  firestore: Firestore,
  uid: string,
): Promise<Array<Record<string, unknown>>> {
  const snapshots = await userCollection(firestore, uid, "scenarios").get();
  return snapshots.docs
    .map((snapshot) => scenarioView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((scenario) => scenario.active !== false)
    .sort((left, right) => Number(right.conferenceRelevance) - Number(left.conferenceRelevance) || String(left.id).localeCompare(String(right.id)))
    .slice(0, MAX_WORKSPACE_SCENARIOS);
}

export async function getLearnerWorkspace(
  uid: string,
  date = todayDateKey(),
  db?: Firestore,
): Promise<LearnerWorkspace> {
  const safeUid = assertUserUid(uid);
  const safeDate = assertDateKey(date);
  const firestore = db ?? getFirebaseAdminDb();
  const [snapshot, itemSnapshots, progressSnapshots, scenarios, sessions, assessments, contextSnapshot] = await Promise.all([
    getLearningSnapshot(safeUid, safeDate, firestore),
    userCollection(firestore, safeUid, "languageItems").get(),
    userCollection(firestore, safeUid, "itemProgress").get(),
    readWorkspaceScenarios(firestore, safeUid),
    getRecentSessions(safeUid, MAX_WORKSPACE_SESSIONS, firestore),
    readWorkspaceAssessments(firestore, safeUid),
    readConferenceContextSnapshot(firestore, safeUid),
  ]);
  const progressData = new Map(
    progressSnapshots.docs.map((document) => [document.id, serialized(document.data()) as RecordLike]),
  );
  const asOf = `${safeDate}T23:59:59.999Z`;
  const items = itemSnapshots.docs
    .map((document) => ({ id: document.id, data: serialized(document.data()) as RecordLike }))
    .sort((left, right) => left.id.localeCompare(right.id))
    .slice(0, MAX_WORKSPACE_ITEMS)
    .map(({ id, data }) => ({ itemId: id, ...joinedItem(id, data, progressData.get(id), asOf) }));
  return {
    date: safeDate,
    snapshot,
    items,
    scenarios,
    sessions: sessions.sessions,
    assessments,
    conferenceContext: {
      source: contextSnapshot.exists ? "firestore" : "empty",
      context: conferenceContextView(contextSnapshot.exists ? serialized(contextSnapshot.data() ?? {}) as RecordLike : undefined),
    },
  };
}

function scoreConfidence(score: number): number {
  return Math.min(1, Math.max(0.5, 0.5 + Math.abs(score - 50) / 100));
}

function assessmentEvidenceForScore(
  key: AssessmentRubricKey,
  score: number,
): { skill: SkillKey; type: EvidenceTypeValue } {
  const success = score >= 60;
  if (key === "comprehension") {
    return { skill: "listening", type: success ? EvidenceType.LISTENING_COMPREHENSION_SUCCESS : EvidenceType.LISTENING_COMPREHENSION_FAILURE };
  }
  if (key === "responseLatency") {
    return { skill: "automaticity", type: success ? EvidenceType.FLUENCY_SUCCESS : EvidenceType.PRODUCTION_ERROR };
  }
  if (key === "grammar") return { skill: "grammarChunks", type: success ? EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS : EvidenceType.PRODUCTION_ERROR };
  if (key === "vocabulary") return { skill: "productiveVocabulary", type: success ? EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS : EvidenceType.PRODUCTION_ERROR };
  if (key === "repairAbility") return { skill: "conference", type: success ? EvidenceType.REPAIR_SUCCESS : EvidenceType.REPAIR_FAILURE };
  if (key === "initiative") return { skill: "conference", type: success ? EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS : EvidenceType.PRODUCTION_ERROR };
  return { skill: "speaking", type: success ? EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS : EvidenceType.PRODUCTION_ERROR };
}

function scoreMap(value: AssessmentScores): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const key of ASSESSMENT_RUBRIC_KEYS) {
    const score = finiteNumber(value[key]);
    if (score !== undefined) {
      if (score < 0 || score > 100) throw new Error(`Invalid ${key}`);
      scores[key] = score;
    }
  }
  if (Object.keys(scores).length === 0) throw new Error("Invalid assessment scores");
  return scores;
}

function overallScore(scores: Record<string, number>): number | undefined {
  const values = Object.values(scores);
  if (values.length === 0) return undefined;
  return Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100;
}

function assessmentIdFor(key: string, requested: string | undefined, scope: string): string {
  return safeId(requested ?? `${scope}-${key}`, "assessment ID");
}

function assessmentType(value: AssessmentTypeValue): AssessmentTypeValue {
  if (!Object.values(AssessmentType).includes(value)) throw new Error("Invalid assessment type");
  return value;
}

async function claimAssessmentOperation(
  firestore: Firestore,
  uid: string,
  key: string,
  operation: string,
  payloadHash: string,
  assessmentReference: DocumentReference,
  reservation: RecordLike,
): Promise<{ duplicate: boolean; envelope: OperationEnvelope }> {
  const idempotency = idempotencyRef(firestore, uid, key);
  return firestore.runTransaction(async (transaction) => {
    const idempotencySnapshot = await transaction.get(idempotency);
    const assessmentSnapshot = await transaction.get(assessmentReference);
    let envelope: OperationEnvelope;
    if (idempotencySnapshot.exists) {
      envelope = readEnvelope(idempotencySnapshot.data(), operation, payloadHash);
    } else {
      envelope = {
        operation,
        idempotencyKey: key,
        requestHash: payloadHash,
        status: "pending",
        completedChildren: [],
      };
    }

    if (assessmentSnapshot.exists) {
      const assessment = assessmentSnapshot.data() as RecordLike | undefined;
      if (assessment?.idempotencyKey !== key) envelopeConflict("Assessment ID already exists");
      assertRequestHash(assessment.requestHash, payloadHash);
      if (envelope.status === "completed" && assessment.status !== "completed") {
        envelopeConflict("Assessment operation is incomplete");
      }
    } else {
      if (envelope.status === "completed") envelopeConflict("Assessment operation is incomplete");
      transaction.create(assessmentReference, reservation);
    }

    if (!idempotencySnapshot.exists) {
      const now = Timestamp.fromDate(new Date());
      transaction.create(idempotency, {
        ...envelope,
        createdAt: now,
        updatedAt: now,
      });
    }
    return {
      duplicate: envelope.status === "completed" && Boolean(envelope.result),
      envelope,
    };
  });
}

async function completeAssessmentOperation(
  firestore: Firestore,
  uid: string,
  key: string,
  operation: string,
  payloadHash: string,
  assessmentReference: DocumentReference,
  assessmentData: RecordLike,
  result: RecordLike,
): Promise<void> {
  const idempotency = idempotencyRef(firestore, uid, key);
  await firestore.runTransaction(async (transaction) => {
    const idempotencySnapshot = await transaction.get(idempotency);
    const assessmentSnapshot = await transaction.get(assessmentReference);
    readEnvelope(idempotencySnapshot.data(), operation, payloadHash);
    if (assessmentSnapshot.exists) {
      const current = assessmentSnapshot.data() as RecordLike | undefined;
      if (current?.idempotencyKey !== key) envelopeConflict("Assessment ID already exists");
      assertRequestHash(current.requestHash, payloadHash);
    }
    transaction.set(assessmentReference, assessmentData, { merge: true });
    transaction.set(idempotency, {
      status: "completed",
      requestHash: payloadHash,
      result,
      updatedAt: Timestamp.fromDate(new Date()),
    }, { merge: true });
  });
}

async function recordAssessment(
  uid: string,
  input: AssessmentObservationInput,
  bossBattle: boolean,
  db?: Firestore,
): Promise<AssessmentObservationResult> {
  const safeUid = assertUserUid(uid);
  safeSource(input.source);
  const key = safeId(input.idempotencyKey, "idempotency key");
  const timestamp = validateOccurredAt(input.timestamp);
  const completedAt = input.completedAt === undefined ? undefined : validateOccurredAt(input.completedAt, "completedAt");
  if (completedAt && Date.parse(completedAt) < Date.parse(timestamp)) throw new Error("Invalid completedAt");
  const type = assessmentType(input.type);
  const scores = scoreMap(input.scores);
  const firestore = db ?? getFirebaseAdminDb();
  const operation = bossBattle ? "record_boss_battle" : "record_conversation_assessment";
  const sessionIdInput = input.sessionId === undefined ? undefined : safeId(input.sessionId, "session ID");
  const scenarioId = input.scenarioId === undefined ? undefined : safeId(input.scenarioId, "scenario ID");
  if (input.notes !== undefined && input.notes.length > 2_000) throw new Error("Invalid notes");
  const normalizedMetrics = assessmentMetricsView(input.metrics);
  const assessmentId = assessmentIdFor(key, input.assessmentId, bossBattle ? "boss" : "assessment");
  const assessmentReference = userCollection(firestore, safeUid, "assessments").doc(assessmentId);
  const payloadHash = requestHash({
    operation,
    assessmentId,
    type,
    timestamp,
    completedAt,
    sessionId: sessionIdInput,
    scenarioId,
    scores,
    metrics: normalizedMetrics,
    notes: input.notes,
    source: input.source,
    bossBattle,
  });

  // Check all IDs and the assessment reservation before any child commit.
  const existingAssessment = await assessmentReference.get();
  if (existingAssessment.exists) {
    const existingData = existingAssessment.data() as RecordLike | undefined;
    if (existingData?.idempotencyKey !== key) envelopeConflict("Assessment ID already exists");
    assertRequestHash(existingData.requestHash, payloadHash);
  }
  const sessionChildKey = input.metrics ? deterministicSubkey(key, "session", 0) : undefined;
  if (sessionIdInput && sessionChildKey) {
    const existingSession = await sessionRef(firestore, safeUid, sessionIdInput).get();
    if (existingSession.exists) {
      const existingData = existingSession.data() as RecordLike | undefined;
      if (existingData?.idempotencyKey !== sessionChildKey) envelopeConflict("Session ID already exists");
    }
  }

  const reservation: RecordLike = {
    assessmentId,
    idempotencyKey: key,
    requestHash: payloadHash,
    operation,
    bossBattle,
    type,
    status: "pending",
    startedAt: Timestamp.fromDate(new Date(timestamp)),
    source: input.source,
  };
  const claim = await claimAssessmentOperation(
    firestore,
    safeUid,
    key,
    operation,
    payloadHash,
    assessmentReference,
    reservation,
  );
  if (claim.duplicate) {
    const duplicate = claim.envelope.result as unknown as AssessmentObservationResult | undefined;
    if (!duplicate) envelopeConflict("Idempotency record is incomplete");
    await rebuildLearnerSummary(safeUid, firestore);
    return { ...duplicate, duplicate: true };
  }

  let sessionId = sessionIdInput;
  if (input.metrics && sessionChildKey) {
    const metrics = input.metrics;
    const sessionInput: LearningSessionInput = {
      idempotencyKey: sessionChildKey,
      sessionId,
      type: "assessment",
      strand: "output",
      source: input.source,
      timestamp,
      durationSec: metrics.durationSec,
      koreanRatio: metrics.koreanRatio,
      englishEscapes: metrics.englishEscapes,
      repairAttempts: metrics.repairAttempts,
      successfulRepairs: metrics.successfulRepairs,
      newItemsEncountered: metrics.newItemsEncountered,
      productiveItemsObserved: metrics.productiveItemsObserved,
      weakGrammar: metrics.weakGrammar,
      strengths: metrics.strengths,
      scenario: scenarioId,
      notes: input.notes,
    };
    const session = await recordLearningSession(safeUid, sessionInput, firestore);
    sessionId = session.sessionId;
    await markOperationChild(firestore, safeUid, key, operation, payloadHash, sessionChildKey);
  }

  const evidence: RecordEvidenceResult[] = [];
  for (const keyName of ASSESSMENT_RUBRIC_KEYS) {
    const score = scores[keyName];
    if (score === undefined) continue;
    const observation = assessmentEvidenceForScore(keyName, score);
    const childKey = deterministicSubkey(key, bossBattle ? "boss" : "assessment", evidence.length);
    const evidenceInput: EvidenceInput = {
      idempotencyKey: childKey,
      skill: observation.skill,
      type: observation.type,
      confidence: scoreConfidence(score),
      source: input.source,
      timestamp,
      sessionId,
      notes: `${bossBattle ? "boss battle" : "conversation assessment"}: ${type}; ${keyName}=${score}`,
    };
    const child = await recordEvidence(safeUid, evidenceInput, firestore);
    evidence.push(child);
    await markOperationChild(firestore, safeUid, key, operation, payloadHash, childKey);
  }

  const recordedAt = new Date().toISOString();
  const assessmentData: RecordLike = {
    assessmentId,
    idempotencyKey: key,
    requestHash: payloadHash,
    type,
    missionDay: missionDayAt(timestamp),
    startedAt: Timestamp.fromDate(new Date(timestamp)),
    source: input.source,
    scores,
    evidenceIds: evidence.map((item) => item.evidenceId),
    overallScore: overallScore(scores),
    bossBattle,
    status: "completed",
    createdAt: Timestamp.fromDate(new Date(recordedAt)),
    updatedAt: Timestamp.fromDate(new Date(recordedAt)),
  };
  if (completedAt) assessmentData.completedAt = Timestamp.fromDate(new Date(completedAt));
  if (sessionId) assessmentData.sessionId = sessionId;
  if (scenarioId) assessmentData.scenarioId = scenarioId;
  if (normalizedMetrics) assessmentData.metrics = metricsView(normalizedMetrics);
  if (input.notes) assessmentData.notes = input.notes;
  const result: AssessmentObservationResult = {
    duplicate: false,
    assessmentId,
    evidenceIds: evidence.map((item) => item.evidenceId),
    ...(sessionId ? { sessionId } : {}),
    ...(overallScore(scores) !== undefined ? { overallScore: overallScore(scores) } : {}),
    recordedAt,
  };
  await completeAssessmentOperation(
    firestore,
    safeUid,
    key,
    operation,
    payloadHash,
    assessmentReference,
    assessmentData,
    result as unknown as RecordLike,
  );
  await rebuildLearnerSummary(safeUid, firestore);
  return result;
}

export async function recordReviewResults(
  uid: string,
  input: ReviewResultsInput,
  db?: Firestore,
): Promise<ReviewResultsResult> {
  const { uid: safeUid, key, timestamp } = validateReviewInput(uid, input);
  const firestore = db ?? getFirebaseAdminDb();
  const operation = "record_review_results";
  const sessionId = input.sessionId === undefined ? undefined : safeId(input.sessionId, "session ID");
  const items = input.items.map(reviewObservationView);
  const payloadHash = requestHash({
    operation,
    timestamp,
    sessionId,
    source: input.source,
    items,
  });
  const existing = await inspectOperation(firestore, safeUid, key, operation, payloadHash);
  if (existing?.duplicate) {
    const duplicate = existing.envelope.result as unknown as ReviewResultsResult | undefined;
    if (!duplicate) envelopeConflict("Idempotency record is incomplete");
    await rebuildLearnerSummary(safeUid, firestore);
    return { ...duplicate, duplicate: true };
  }
  await assertReviewItemsExist(firestore, safeUid, items);
  const claim = await claimOperation(firestore, safeUid, key, operation, payloadHash);
  if (claim.duplicate) {
    const duplicate = claim.envelope.result as unknown as ReviewResultsResult | undefined;
    if (!duplicate) envelopeConflict("Idempotency record is incomplete");
    await rebuildLearnerSummary(safeUid, firestore);
    return { ...duplicate, duplicate: true };
  }
  const evidence: RecordEvidenceResult[] = [];
  for (const [index, item] of items.entries()) {
    const childKey = deterministicSubkey(key, "review", index);
    const result = await recordEvidence(safeUid, {
      idempotencyKey: childKey,
      itemId: item.itemId as string,
      skill: item.skill as SkillKey,
      type: item.type as EvidenceTypeValue,
      confidence: item.confidence as number | undefined,
      latencyMs: item.latencyMs as number | undefined,
      source: input.source,
      timestamp,
      sessionId,
      notes: item.notes as string | undefined,
    }, firestore);
    evidence.push(result);
    await markOperationChild(firestore, safeUid, key, operation, payloadHash, childKey);
  }
  const recordedAt = new Date().toISOString();
  const result: ReviewResultsResult = {
    duplicate: false,
    idempotencyKey: key,
    evidence,
    recordedAt,
  };
  await completeOperation(firestore, safeUid, key, operation, payloadHash, result as unknown as RecordLike);
  await rebuildLearnerSummary(safeUid, firestore);
  return result;
}

export async function recordConversationAssessment(
  uid: string,
  input: AssessmentObservationInput,
  db?: Firestore,
): Promise<AssessmentObservationResult> {
  return recordAssessment(uid, input, false, db);
}

export async function recordBossBattle(
  uid: string,
  input: BossBattleInput,
  db?: Firestore,
): Promise<BossBattleResult> {
  return recordAssessment(uid, input, true, db);
}
