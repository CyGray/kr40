import "server-only";

import { randomUUID } from "node:crypto";
import { FieldPath, Timestamp, type DocumentReference, type DocumentSnapshot, type Firestore } from "firebase-admin/firestore";

import {
  AssessmentType,
  EvidenceType,
  EvidenceContext,
  EvidenceElicitation,
  EvidenceErrorCategory,
  MasteryStage,
  Skill,
  ALL_SKILLS,
  ALL_STRANDS,
  type AssessmentType as AssessmentTypeValue,
  type Evidence as EvidenceValue,
  type EvidenceResult as EvidenceResultValue,
  type EvidenceSupportLevel,
  type EvidenceType as EvidenceTypeValue,
  type ItemProgress,
  type LearningItem,
  type MomentumSummary,
  type ProductiveCounts,
  type SkillKey,
  type StrandKey,
  type StrandMinutes,
} from "../../domain/types";
import {
  addMissionDays,
  missionDateStartIso,
  missionDayAt,
  toMissionDate,
} from "../../domain/mission";
import {
  assertDateKey,
  assertDocumentId,
  assertUserUid,
  activityCompletionRef,
  coachingNoteRef,
  coachingPreferenceRef,
  dailyLogRef,
  evidenceRef,
  idempotencyRef,
  itemProgressRef,
  languageItemRef,
  sessionRef,
  todayDateKey,
  userCollection,
  userPath,
} from "./paths";
import { getFirebaseAdminDb } from "./admin";
import {
  learningItemFromFirestore,
  progressFromFirestore,
  progressToFirestore,
} from "./progress";
import { normalizeLanguageSearch, resolveCanonicalLanguageItem } from "./language-items";
import { applyEvidenceToProgress, evidenceOutcomeFor } from "../../domain/mastery";
import { scheduleInitialReview } from "../../domain/review";
import {
  getLearningSnapshot as getRepositoryLearningSnapshot,
  getLearnerMissionDayModel,
  rebuildLearnerSummary,
  rebuildDerivedState,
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
import {
  getDailyCheckpointHistory,
  type ReadinessHistoryPoint,
  type SkillHistoryBySkill,
  type SkillHistoryPoint,
} from "./checkpoints";
import {
  canonicalActivityId,
  assertCheckpointItemsExist,
  getCompletedActivityIds,
  getRelevantLearningNotes,
  normalizeCoachingCheckpoint,
  type CoachingCheckpointInput,
  type LearningNoteView,
} from "./coaching-state";

type DailyLearnerCheckpoint = Awaited<ReturnType<typeof getDailyCheckpointHistory>>[number];

const DAY_MS = 86_400_000;
const CONFERENCE_CONTEXT_ID = "iw-fcv-2026";
const MAX_WORKSPACE_ITEMS = 100;
const MAX_WORKSPACE_DUE_ITEMS = 100;
const MAX_WORKSPACE_TARGET_ITEMS = 50;
const MAX_WORKSPACE_SCENARIOS = 50;
const MAX_WORKSPACE_SESSIONS = 20;
const MAX_WORKSPACE_ASSESSMENTS = 20;
const MAX_WORKSPACE_HISTORY_DAYS = 40;

export type CoachWriteSource = "pwa" | "chatgpt_mcp" | "assessment";

export type CoachLanguageItem = Pick<
  LearningItem,
  "id" | "type" | "korean" | "english" | "aliases" | "tags" | "difficulty" | "importance" | "conferenceRelevance"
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
  /** First-class coaching lifecycle fields; optional for historic sessions. */
  status?: CoachingSessionState;
  state?: CoachingSessionState;
  targetDurationSec?: number;
  elapsedSec?: number;
  remainingSec?: number;
  targetMode?: CoachingSessionMode;
  goals?: string[];
  missionDate?: string;
  missionDay?: number;
  phase?: string;
  pacingState?: string;
  strandSeconds?: StrandSeconds;
  completedActivityIds?: string[];
};

export const COACHING_SESSION_MODES = ["conversation", "fluency", "listening", "review", "mixed"] as const;
export type CoachingSessionMode = (typeof COACHING_SESSION_MODES)[number];
export const COACHING_SESSION_STATES = ["active", "finished", "interrupted"] as const;
export type CoachingSessionState = (typeof COACHING_SESSION_STATES)[number];
export type StrandSeconds = Record<StrandKey, number>;

export type StartCoachingSessionInput = {
  idempotencyKey: string;
  source: CoachWriteSource;
  /** Adapter receipt timestamp; the server still owns `startedAt`. */
  timestamp?: string;
  sessionId?: string;
  targetDurationSec: number;
  mode?: CoachingSessionMode;
  targetMode?: CoachingSessionMode;
  scenario?: string;
  goals?: readonly string[];
  phase?: string;
  pacingState?: string;
};

export type CoachingSessionView = CoachSession & {
  status: CoachingSessionState;
  state: CoachingSessionState;
  targetDurationSec: number;
  elapsedSec: number;
  remainingSec: number;
  targetMode: CoachingSessionMode;
  startedAt: string;
  missionDate: string;
  missionDay: number;
};

export type StartCoachingSessionResult = {
  duplicate: boolean;
  resumed: boolean;
  session: CoachingSessionView;
  recordedAt: string;
};

export type FinishCoachingSessionInput = {
  idempotencyKey: string;
  source: CoachWriteSource;
  /** Adapter receipt timestamp; the server still owns `finishedAt`. */
  timestamp?: string;
  sessionId: string;
  /** `finished` is the normal path; `interrupted` preserves resumable work. */
  status?: Exclude<CoachingSessionState, "active">;
  strandSeconds?: Partial<Record<StrandKey, number>>;
  metrics?: Record<string, unknown>;
  phase?: string;
  pacingState?: string;
  /** Explicit completion facts; they never fabricate minutes. */
  completedActivityIds?: readonly string[];
  activityIds?: readonly string[];
  /** Optional final continuity note. Notes remain outside scoring projections. */
  checkpoint?: CoachingCheckpointInput;
  finalCheckpoint?: CoachingCheckpointInput;
  checkpointNoteId?: string;
};

export type FinishCoachingSessionResult = {
  duplicate: boolean;
  session: CoachingSessionView;
  strandSeconds: StrandSeconds;
  completedActivityIds: string[];
  recordedAt: string;
  checkpoint?: { duplicate: boolean; noteId: string; recordedAt: string };
  snapshot?: Awaited<ReturnType<typeof getRepositoryLearningSnapshot>>;
  nextResumableAction?: Record<string, unknown> | null;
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

export type EvidenceBatchObservationInput = {
  itemId?: string;
  skill: SkillKey;
  type: EvidenceTypeValue;
  result?: EvidenceResultValue;
  confidence?: number;
  latencyMs?: number;
  sessionId?: string;
  notes?: string;
  elicitation?: EvidenceElicitation;
  supportLevel?: EvidenceSupportLevel;
  context?: EvidenceContext;
  selfCorrected?: boolean;
  errorCategory?: EvidenceErrorCategory;
  producedForm?: string;
  targetForm?: string;
  correctionLatencyMs?: number;
};

export type EvidenceBatchInput = {
  idempotencyKey: string;
  timestamp: string;
  sessionId?: string;
  source: CoachWriteSource;
  items: readonly EvidenceBatchObservationInput[];
};

export type EvidenceBatchResult = {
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

export type CoachHistoryPoint = {
  date: string;
  day: number;
  missionDay: number;
  readiness: number;
  readinessKnown: boolean;
  readinessConfidence: number;
  skills: Record<string, number | null>;
  skillConfidence: Record<string, number>;
  productiveCounts: ProductiveCounts;
  minutes: StrandMinutes;
  minutesByStrand: StrandMinutes;
  dueItems: number;
  momentum: MomentumSummary;
  metrics: {
    learningMinutes: number;
    koreanRatio?: number;
    englishEscapes: number;
    repairAttempts: number;
    successfulRepairs: number;
    productiveItemsObserved: number;
  };
};

export type LearnerWorkspace = {
  date: string;
  snapshot: Awaited<ReturnType<typeof getRepositoryLearningSnapshot>>;
  items: Array<CoachItem & { itemId: string }>;
  scenarios: Array<Record<string, unknown>>;
  sessions: CoachSession[];
  assessments: CoachAssessment[];
  conferenceContext: CoachConferenceContext;
  /** Compact merge for existing UI consumers; dates come only from checkpoints. */
  history: CoachHistoryPoint[];
  readinessHistory: ReadinessHistoryPoint[];
  skillHistory: SkillHistoryBySkill;
  coaching: {
    activeCheckpoint: LearningNoteView | null;
    notes: LearningNoteView[];
    completedActivityIds: string[];
    koreanExposurePreference?: string | number;
  };
};

type RecordLike = Record<string, unknown>;

type DueProgressRecord = {
  id: string;
  data: RecordLike;
  itemData?: RecordLike;
};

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

function missionDateEndIso(date: string): string {
  return new Date(Date.parse(missionDateStartIso(addMissionDays(date, 1))) - 1).toISOString();
}

/** Use the exact current instant for today; historical dates end at Manila midnight. */
function missionCutoffForDate(date: string, now = new Date()): string {
  const today = todayDateKey(now);
  if (date > today) throw new Error("Invalid future date");
  return date === today ? now.toISOString() : missionDateEndIso(date);
}

function assertNotFutureCutoff(timestamp: string, field = "asOf"): string {
  if (Date.parse(timestamp) > Date.now()) throw new Error(`Invalid future ${field}`);
  return timestamp;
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
    ...(item.aliases?.length ? { aliases: item.aliases.slice(0, 12) } : {}),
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

async function readDueProgressItems(
  firestore: Firestore,
  uid: string,
  asOf: string,
  limit: number,
): Promise<DueProgressRecord[]> {
  const progressSnapshot = await userCollection(firestore, uid, "itemProgress")
    .where("dueAt", "<=", Timestamp.fromDate(new Date(asOf)))
    .orderBy("dueAt", "asc")
    .limit(limit)
    .get();
  const itemSnapshots = await Promise.all(
    progressSnapshot.docs.map((snapshot) => languageItemRef(firestore, uid, snapshot.id).get()),
  );
  return progressSnapshot.docs.map((snapshot, index) => ({
    id: snapshot.id,
    data: serialized(snapshot.data()) as RecordLike,
    ...(itemSnapshots[index]?.exists
      ? { itemData: serialized(itemSnapshots[index].data() ?? {}) as RecordLike }
      : {}),
  }));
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

function evidenceBatchObservationView(input: EvidenceBatchObservationInput): EvidenceBatchObservationInput {
  const itemId = input.itemId === undefined ? undefined : safeId(input.itemId, "item ID");
  const sessionId = input.sessionId === undefined ? undefined : safeId(input.sessionId, "session ID");
  if (!Object.values(Skill).includes(input.skill)) throw new Error("Invalid skill");
  if (!Object.values(EvidenceType).includes(input.type)) throw new Error("Invalid evidence type");
  const effectiveResult = evidenceOutcomeFor({
    id: "validation",
    type: input.type,
    source: "pwa",
    createdAt: "1970-01-01T00:00:00.000Z",
    ...(input.result ? { result: input.result } : {}),
    ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
  });
  if (input.result !== undefined && input.result !== effectiveResult) {
    throw new Error("result must match evidence type");
  }
  if (input.confidence !== undefined && (!finiteNumber(input.confidence) || input.confidence < 0 || input.confidence > 1)) {
    throw new Error("Invalid confidence");
  }
  if (input.latencyMs !== undefined && (!Number.isInteger(input.latencyMs) || input.latencyMs < 0 || input.latencyMs > 600_000)) {
    throw new Error("Invalid latencyMs");
  }
  if (input.notes !== undefined && (typeof input.notes !== "string" || input.notes.length > 2_000)) {
    throw new Error("Invalid notes");
  }
  if (input.elicitation !== undefined && !Object.values(EvidenceElicitation).includes(input.elicitation)) throw new Error("Invalid elicitation");
  if (input.supportLevel !== undefined && (!Number.isInteger(input.supportLevel) || input.supportLevel < 0 || input.supportLevel > 3)) {
    throw new Error("Invalid supportLevel");
  }
  if (input.context !== undefined && !Object.values(EvidenceContext).includes(input.context)) throw new Error("Invalid context");
  if (input.selfCorrected !== undefined && typeof input.selfCorrected !== "boolean") throw new Error("Invalid selfCorrected");
  if (input.errorCategory !== undefined && !Object.values(EvidenceErrorCategory).includes(input.errorCategory)) throw new Error("Invalid errorCategory");
  if (input.errorCategory !== undefined && input.type !== EvidenceType.PRODUCTION_ERROR) throw new Error("errorCategory only applies to production_error");
  for (const [field, value] of [["producedForm", input.producedForm], ["targetForm", input.targetForm]] as const) {
    if (value !== undefined && (typeof value !== "string" || value.length > 500 || /[\u0000-\u001f\u007f]/.test(value))) {
      throw new Error(`Invalid ${field}`);
    }
  }
  if (input.correctionLatencyMs !== undefined && (!Number.isInteger(input.correctionLatencyMs) || input.correctionLatencyMs < 0 || input.correctionLatencyMs > 600_000)) {
    throw new Error("Invalid correctionLatencyMs");
  }
  if (input.correctionLatencyMs !== undefined && input.selfCorrected !== true) throw new Error("correctionLatencyMs requires selfCorrected");
  return {
    ...(itemId ? { itemId } : {}),
    skill: input.skill,
    type: input.type,
    ...(input.result !== undefined ? { result: input.result } : {}),
    ...(input.confidence !== undefined ? { confidence: input.confidence } : {}),
    ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(input.notes !== undefined ? { notes: input.notes } : {}),
    ...(input.elicitation !== undefined ? { elicitation: input.elicitation } : {}),
    ...(input.supportLevel !== undefined ? { supportLevel: input.supportLevel } : {}),
    ...(input.context !== undefined ? { context: input.context } : {}),
    ...(input.selfCorrected !== undefined ? { selfCorrected: input.selfCorrected } : {}),
    ...(input.errorCategory !== undefined ? { errorCategory: input.errorCategory } : {}),
    ...(input.producedForm !== undefined ? { producedForm: input.producedForm } : {}),
    ...(input.targetForm !== undefined ? { targetForm: input.targetForm } : {}),
    ...(input.correctionLatencyMs !== undefined ? { correctionLatencyMs: input.correctionLatencyMs } : {}),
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

async function assertEvidenceBatchItemsExist(
  firestore: Firestore,
  uid: string,
  items: readonly Pick<EvidenceBatchObservationInput, "itemId">[],
): Promise<void> {
  const itemIds = [...new Set(
    items
      .map((item) => item.itemId)
      .filter((itemId): itemId is string => typeof itemId === "string"),
  )];
  if (itemIds.length === 0) return;
  const snapshots = await Promise.all(itemIds.map((itemId) => languageItemRef(firestore, uid, itemId).get()));
  if (snapshots.some((snapshot) => !snapshot.exists)) throw new Error("Invalid itemId: learning item not found");
}

function progressForBatchFirestore(progress: ItemProgress): RecordLike {
  const result = progressToFirestore(progress) as RecordLike;
  for (const field of ["createdAt", "updatedAt", "dueAt", "lastEvidenceAt", "lastSuccessfulAt", "lastFailureAt"] as const) {
    if (typeof result[field] === "string") {
      const date = new Date(result[field] as string);
      if (Number.isNaN(date.getTime())) delete result[field];
      else result[field] = Timestamp.fromDate(date);
    }
    if (result[field] === undefined) delete result[field];
  }
  return result;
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
  timestamp?: string;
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
  const timestamp = value.timestamp === undefined ? undefined : isoValue(value.timestamp);
  if (value.timestamp !== undefined && timestamp === undefined) envelopeConflict("Idempotency record is incomplete");
  return {
    operation,
    idempotencyKey: String(value.idempotencyKey ?? ""),
    requestHash: expectedHash,
    status,
    ...(timestamp ? { timestamp } : {}),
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
  timestamp?: string,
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
      ...(timestamp ? { timestamp } : {}),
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
    "selfCorrections",
    "continuousKoreanSeconds",
    "clausesObserved",
    "targetItemsReused",
    "weakGrammar",
    "strengths",
  ];
  const result: Record<string, unknown> = {};
  for (const key of allowed) {
    if (value[key] !== undefined) result[key] = serialized(value[key]);
  }
  return result;
}

function strandSecondsFromValue(value: unknown): StrandSeconds | undefined {
  if (!isRecord(value)) return undefined;
  return Object.fromEntries(
    ALL_STRANDS.map((strand) => [
      strand,
      boundedInteger(value[strand], 0, 86_400),
    ]),
  ) as StrandSeconds;
}

function defaultStrandForMode(mode: CoachingSessionMode): StrandKey {
  switch (mode) {
    case "listening": return "input";
    case "review": return "study";
    case "fluency": return "fluency";
    case "conversation": return "output";
    case "mixed": return "output";
  }
}

function coachingSessionViewFromFirestore(
  id: string,
  value: RecordLike,
  now = new Date(),
): CoachingSessionView | null {
  const base = sessionView(id, value);
  const startedAt = isoValue(value.startedAt) ?? isoValue(value.timestamp) ?? isoValue(value.createdAt);
  if (!base || !startedAt || value.coachingSession !== true) return null;
  const modeValue = value.targetMode ?? value.mode;
  const targetMode = typeof modeValue === "string" && (COACHING_SESSION_MODES as readonly string[]).includes(modeValue)
    ? modeValue as CoachingSessionMode
    : base.targetMode ?? "conversation";
  const status = typeof value.status === "string" && (COACHING_SESSION_STATES as readonly string[]).includes(value.status)
    ? value.status as CoachingSessionState
    : base.status ?? "active";
  const targetDurationSec = boundedInteger(value.targetDurationSec, 1, 86_400, 3_600);
  const startedMillis = Date.parse(startedAt);
  const serverElapsed = Number.isNaN(startedMillis)
    ? 0
    : Math.max(0, Math.floor((now.getTime() - startedMillis) / 1_000));
  const storedElapsed = boundedInteger(value.elapsedSec ?? value.durationSec, 0, 86_400);
  const elapsedSec = status === "active" ? Math.max(storedElapsed, serverElapsed) : storedElapsed;
  const remainingSec = Math.max(0, targetDurationSec - elapsedSec);
  const missionDate = typeof value.missionDate === "string" ? value.missionDate : toMissionDate(startedAt);
  const missionDay = boundedInteger(value.missionDay, 0, 40, missionDayAt(startedAt));
  const strandSeconds = strandSecondsFromValue(value.strandSeconds) ?? {
    input: 0,
    study: 0,
    output: 0,
    fluency: 0,
  } satisfies StrandSeconds;
  return {
    ...base,
    id,
    startedAt,
    status,
    state: status,
    targetDurationSec,
    elapsedSec,
    remainingSec,
    targetMode,
    missionDate,
    missionDay,
    strandSeconds,
    ...(Array.isArray(value.goals) ? { goals: stringArray(value.goals, 10, 200) } : {}),
  };
}

function activeCoachingSessionRef(firestore: Firestore, uid: string): DocumentReference {
  // This pointer is server-owned operational state. It is intentionally kept
  // under state/ so browser clients cannot mutate or observe it directly.
  return firestore.doc(`${userPath(uid)}/state/activeCoachingSession`);
}

function coachingMode(value: string | undefined, field: string): CoachingSessionMode | undefined {
  if (value === undefined) return undefined;
  if (!(COACHING_SESSION_MODES as readonly string[]).includes(value)) throw new Error(`Invalid ${field}`);
  return value as CoachingSessionMode;
}

function normalizeCoachingMode(input: StartCoachingSessionInput): CoachingSessionMode {
  const mode = coachingMode(input.mode, "mode");
  const targetMode = coachingMode(input.targetMode, "targetMode");
  if (mode && targetMode && mode !== targetMode) throw new Error("mode and targetMode must agree");
  return mode ?? targetMode ?? "conversation";
}

function boundedText(value: string | undefined, field: string, max: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max || /[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error(`Invalid ${field}`);
  }
  return value.trim();
}

function normalizeGoals(value: readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 10) throw new Error("Invalid goals");
  return [...new Set(value.map((goal) => boundedText(goal, "goal", 200)!))];
}

function normalizeTargetDuration(value: number): number {
  if (!Number.isInteger(value) || value < 1 || value > 86_400) throw new Error("Invalid targetDurationSec");
  return value;
}

function normalizeStrandSecondsInput(
  value: Partial<Record<StrandKey, number>> | undefined,
): Partial<Record<StrandKey, number>> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error("Invalid strandSeconds");
  const result: Partial<Record<StrandKey, number>> = {};
  for (const key of Object.keys(value)) {
    if (!(ALL_STRANDS as readonly string[]).includes(key)) throw new Error("Invalid strandSeconds");
    const seconds = value[key as StrandKey];
    if (seconds === undefined || !Number.isInteger(seconds) || seconds < 0 || seconds > 86_400) throw new Error("Invalid strandSeconds");
    result[key as StrandKey] = seconds;
  }
  return result;
}

function reconcileStrandSeconds(
  requested: Partial<Record<StrandKey, number>> | undefined,
  elapsedSec: number,
  defaultStrand: StrandKey,
): StrandSeconds {
  const normalized = normalizeStrandSecondsInput(requested);
  const result = Object.fromEntries(ALL_STRANDS.map((strand) => [strand, normalized[strand] ?? 0])) as StrandSeconds;
  const total = ALL_STRANDS.reduce((sum, strand) => sum + result[strand], 0);
  if (total > elapsedSec) throw new Error("strandSeconds exceed authoritative elapsed duration");
  // An omitted or under-specified breakdown is reconciled to server time by
  // assigning the unallocated remainder to the session's natural strand.
  // This preserves total minutes without inventing extra duration.
  result[defaultStrand] += elapsedSec - total;
  return result;
}

function normalizeCoachingMetrics(value: Record<string, unknown> | undefined): Record<string, unknown> {
  if (value === undefined) return {};
  if (!isRecord(value)) throw new Error("Invalid metrics");
  const allowedMetrics: Record<string, unknown> = {};
  const integerFields = new Set([
    "englishEscapes",
    "repairAttempts",
    "successfulRepairs",
    "newItemsEncountered",
    "productiveItemsObserved",
    "responseLatencyMs",
    "comprehensionSuccesses",
    "comprehensionAttempts",
    "selfCorrections",
    "successfulRepairs",
    "continuousKoreanSec",
    "continuousKoreanSeconds",
    "clauses",
    "clausesObserved",
    "targetItemsReused",
    "listeningGistAttempts",
    "listeningGistSuccesses",
    "listeningDetailAttempts",
    "listeningDetailSuccesses",
    "listeningReplayCount",
    "listeningRecognizedItems",
    "listeningRepairRequests",
    "shadowingAttempts",
    "shadowingSuccesses",
  ]);
  const numericFields = new Set(["koreanRatio", ...integerFields]);
  for (const [rawKey, raw] of Object.entries(value)) {
    if (rawKey === "durationSec") continue;
    const key = rawKey === "continuousKoreanSec" ? "continuousKoreanSeconds"
      : rawKey === "clauses" ? "clausesObserved"
        : rawKey;
    if (numericFields.has(rawKey)) {
      if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || (integerFields.has(key) && !Number.isInteger(raw))) {
        throw new Error(`Invalid metrics.${key}`);
      }
      if (key === "koreanRatio" && raw > 1) throw new Error("Invalid metrics.koreanRatio");
      if (integerFields.has(key) && raw > 10_000) throw new Error(`Invalid metrics.${key}`);
      if (allowedMetrics[key] !== undefined) throw new Error(`Duplicate metrics.${key}`);
      allowedMetrics[key] = raw;
      continue;
    }
    if (rawKey === "weakGrammar" || rawKey === "strengths") {
      if (!Array.isArray(raw) || raw.length > 50 || raw.some((entry) => typeof entry !== "string" || entry.length > 200)) {
        throw new Error(`Invalid metrics.${key}`);
      }
      allowedMetrics[rawKey] = raw;
      continue;
    }
    // Unknown metrics are rejected to keep the durable session contract
    // bounded and to prevent score-like fields from entering the record.
    throw new Error(`Invalid metrics.${key}`);
  }
  const repairs = allowedMetrics.repairAttempts;
  const successfulRepairs = allowedMetrics.successfulRepairs;
  if (successfulRepairs !== undefined && (repairs === undefined || Number(successfulRepairs) > Number(repairs))) {
    throw new Error("successfulRepairs requires repairAttempts and cannot exceed it");
  }
  const comprehensionAttempts = allowedMetrics.comprehensionAttempts;
  const comprehensionSuccesses = allowedMetrics.comprehensionSuccesses;
  if (comprehensionSuccesses !== undefined && (comprehensionAttempts === undefined || Number(comprehensionSuccesses) > Number(comprehensionAttempts))) {
    throw new Error("comprehensionSuccesses requires comprehensionAttempts and cannot exceed it");
  }
  return allowedMetrics;
}

function normalizeCompletedActivityIds(value: readonly string[] | undefined): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 20) throw new Error("Invalid completedActivityIds");
  return [...new Set(value.map((activityId) => canonicalActivityId(activityId)))].sort();
}

function completionMissionDate(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  try {
    return assertDateKey(value);
  } catch {
    // Historic malformed sessions stay finishable; their completion falls
    // back to the server's finish-day rather than accepting an arbitrary date.
    return fallback;
  }
}

function persistedFinishResult(value: unknown): {
  sessionId: string;
  recordedAt: string;
  strandSeconds: StrandSeconds;
  completedActivityIds: string[];
  checkpoint?: { noteId: string; recordedAt: string };
} | null {
  if (!isRecord(value) || typeof value.sessionId !== "string" || typeof value.recordedAt !== "string") return null;
  const strandSeconds = strandSecondsFromValue(value.strandSeconds);
  if (!strandSeconds) return null;
  return {
    sessionId: value.sessionId,
    recordedAt: value.recordedAt,
    strandSeconds,
    completedActivityIds: stringArray(value.completedActivityIds, 20, 128),
    ...(isRecord(value.checkpoint) && typeof value.checkpoint.noteId === "string" && typeof value.checkpoint.recordedAt === "string"
      ? { checkpoint: { noteId: value.checkpoint.noteId, recordedAt: value.checkpoint.recordedAt } }
      : {}),
  };
}

async function readActiveCoachingSession(
  uid: string,
  firestore: Firestore,
  now = new Date(),
): Promise<CoachingSessionView | null> {
  const pointer = await activeCoachingSessionRef(firestore, uid).get();
  const pointerId = pointer.exists && typeof pointer.data()?.sessionId === "string"
    ? pointer.data()!.sessionId as string
    : undefined;
  if (pointerId) {
    const session = await sessionRef(firestore, uid, pointerId).get();
    if (session.exists) {
      const view = coachingSessionViewFromFirestore(pointerId, session.data() as RecordLike, now);
      if (view?.status === "active") return view;
    }
  }
  // Migration-safe fallback for sessions created before the pointer existed.
  // This is a single bounded collection read rather than an unrestricted path
  // or fuzzy search.
  const sessions = await userCollection(firestore, uid, "sessions")
    .where("coachingSession", "==", true)
    .limit(100)
    .get();
  return sessions.docs
    .map((snapshot) => coachingSessionViewFromFirestore(snapshot.id, snapshot.data() as RecordLike, now))
    .filter((view): view is CoachingSessionView => view?.status === "active")
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt) || right.id.localeCompare(left.id))[0] ?? null;
}

function legacySessionTypeForMode(mode: CoachingSessionMode): string {
  // The legacy projection accepts the existing SessionType values. `mixed`
  // remains visible as targetMode while the compatibility type is conversation.
  return mode === "mixed" ? "conversation" : mode;
}

function zeroStrandSeconds(): StrandSeconds {
  return { input: 0, study: 0, output: 0, fluency: 0 };
}

function startEnvelopeResult(value: unknown): { sessionId: string; recordedAt: string; resumed: boolean } | null {
  if (!isRecord(value) || typeof value.sessionId !== "string" || typeof value.recordedAt !== "string") return null;
  return {
    sessionId: value.sessionId,
    recordedAt: value.recordedAt,
    resumed: value.resumed === true,
  };
}

function nextResumableActionFromSnapshot(
  snapshot: Awaited<ReturnType<typeof getRepositoryLearningSnapshot>>,
): Record<string, unknown> | null {
  const checkpoint = snapshot.coaching?.activeCheckpoint?.checkpoint;
  if (!checkpoint) return null;
  return {
    activity: checkpoint.activity,
    nextAction: checkpoint.nextAction,
    pendingItemIds: checkpoint.pendingItemIds,
    introducedItemIds: checkpoint.introducedItemIds,
    ...(checkpoint.sessionId ? { sessionId: checkpoint.sessionId } : {}),
  };
}

/**
 * Start (or resume) one server-timed coaching session. The request timestamp
 * is audit context only; `startedAt` is captured by this server operation so
 * the model never has to calculate elapsed time.
 */
export async function startCoachingSession(
  uid: string,
  input: StartCoachingSessionInput,
  db?: Firestore,
): Promise<StartCoachingSessionResult> {
  const safeUid = assertUserUid(uid);
  safeSource(input.source);
  const firestore = db ?? getFirebaseAdminDb();
  const key = safeId(input.idempotencyKey, "idempotency key");
  const targetDurationSec = normalizeTargetDuration(input.targetDurationSec);
  const targetMode = normalizeCoachingMode(input);
  const goals = normalizeGoals(input.goals);
  const scenario = boundedText(input.scenario, "scenario", 200);
  const phase = boundedText(input.phase, "phase", 100);
  const pacingState = boundedText(input.pacingState, "pacingState", 100);
  if (input.timestamp !== undefined) validateOccurredAt(input.timestamp);
  const requestedSessionId = input.sessionId === undefined ? undefined : safeId(input.sessionId, "session ID");
  const startedAt = new Date().toISOString();
  const missionDate = toMissionDate(startedAt);
  const missionDay = missionDayAt(startedAt);
  const payloadHash = requestHash({
    operation: "start_coaching_session",
    sessionId: requestedSessionId,
    targetDurationSec,
    targetMode,
    scenario,
    goals,
    phase,
    pacingState,
    source: input.source,
  });
  const idempotency = idempotencyRef(firestore, safeUid, key);
  const pointer = activeCoachingSessionRef(firestore, safeUid);
  const requestedReference = requestedSessionId
    ? sessionRef(firestore, safeUid, requestedSessionId)
    : undefined;
  const knownActive = await readActiveCoachingSession(safeUid, firestore);
  const knownActiveReference = knownActive
    ? sessionRef(firestore, safeUid, knownActive.id)
    : undefined;

  const transactionResult = await firestore.runTransaction(async (transaction) => {
    const references = [idempotency, pointer];
    if (requestedReference && requestedReference.path !== knownActiveReference?.path) references.push(requestedReference);
    if (knownActiveReference && knownActiveReference.path !== requestedReference?.path) references.push(knownActiveReference);
    const snapshots = await transaction.getAll(...references);
    const idempotencySnapshot = snapshots[0]!;
    const pointerSnapshot = snapshots[1]!;
    if (idempotencySnapshot.exists) {
      const data = idempotencySnapshot.data() as RecordLike | undefined;
      if (data?.operation !== "start_coaching_session") throw new RetryIntegrityConflictError();
      assertRequestHash(data.requestHash, payloadHash);
      const stored = startEnvelopeResult(data.result);
      if (!stored) throw new RetryIntegrityConflictError("Idempotency record is incomplete");
      const storedReference = sessionRef(firestore, safeUid, stored.sessionId);
      const storedSnapshot = await transaction.get(storedReference);
      if (!storedSnapshot.exists) throw new RetryIntegrityConflictError("Coaching session is missing");
      const session = coachingSessionViewFromFirestore(stored.sessionId, storedSnapshot.data() as RecordLike);
      if (!session) throw new RetryIntegrityConflictError("Coaching session is malformed");
      return {
        duplicate: true,
        resumed: stored.resumed,
        session,
        recordedAt: stored.recordedAt,
      } satisfies StartCoachingSessionResult;
    }

    const pointerData = pointerSnapshot.exists ? pointerSnapshot.data() as RecordLike : undefined;
    const pointerSessionId = typeof pointerData?.sessionId === "string" ? pointerData.sessionId : undefined;
    // `knownActive` is an optimization only and can be stale when two starts
    // race. Re-read the pointer target inside this transaction so a retry sees
    // the session that won the pointer write and resumes it instead of
    // creating a second active session.
    let pointerSessionSnapshot: DocumentSnapshot | undefined;
    if (pointerSessionId) {
      let pointerReference: DocumentReference | undefined;
      try {
        pointerReference = sessionRef(firestore, safeUid, pointerSessionId);
      } catch {
        // A malformed legacy pointer is ignored; the bounded fallback below
        // can still recover a valid active coaching session.
      }
      if (pointerReference) {
        const pointerIndex = references.findIndex((reference) => reference.path === pointerReference!.path);
        pointerSessionSnapshot = pointerIndex >= 0
          ? snapshots[pointerIndex]
          : await transaction.get(pointerReference);
      }
    }
    const requestedIndex = requestedReference
      ? references.findIndex((reference) => reference.path === requestedReference.path)
      : -1;
    const knownActiveIndex = knownActiveReference
      ? references.findIndex((reference) => reference.path === knownActiveReference.path)
      : -1;
    const candidateSnapshots = [pointerSessionSnapshot, requestedIndex >= 0 ? snapshots[requestedIndex] : undefined, knownActiveIndex >= 0 ? snapshots[knownActiveIndex] : undefined];
    let active: { id: string; snapshot: DocumentSnapshot } | undefined;
    for (const snapshot of candidateSnapshots) {
      if (!snapshot?.exists) continue;
      const data = snapshot.data() as RecordLike;
      const id = typeof data.sessionId === "string" ? data.sessionId : snapshot.id;
      const view = coachingSessionViewFromFirestore(id, data);
      if (view?.status === "active") {
        active = { id, snapshot };
        break;
      }
    }
    if (active) {
      if (requestedSessionId && requestedSessionId !== active.id) {
        throw new Error("An active coaching session already exists");
      }
      const activeSession = coachingSessionViewFromFirestore(active.id, active.snapshot.data() as RecordLike);
      if (!activeSession) throw new Error("Active coaching session is malformed");
      const recordedAt = isoValue((active.snapshot.data() as RecordLike).createdAt) ?? startedAt;
      const result = { sessionId: active.id, recordedAt, resumed: true };
      transaction.set(pointer, { sessionId: active.id, updatedAt: Timestamp.fromDate(new Date(startedAt)) }, { merge: true });
      transaction.create(idempotency, {
        operation: "start_coaching_session",
        idempotencyKey: key,
        requestHash: payloadHash,
        status: "completed",
        result,
        createdAt: Timestamp.fromDate(new Date(startedAt)),
      });
      return {
        duplicate: false,
        resumed: true,
        session: activeSession,
        recordedAt,
      } satisfies StartCoachingSessionResult;
    }

    if (requestedIndex >= 0 && snapshots[requestedIndex]!.exists) {
      throw new RetryIntegrityConflictError("Session ID already exists");
    }
    const sessionId = requestedSessionId ?? randomUUID();
    const sessionReference = sessionRef(firestore, safeUid, sessionId);
    const strand = defaultStrandForMode(targetMode);
    const sessionData: RecordLike = {
      sessionId,
      coachingSession: true,
      sessionKind: "coaching",
      type: legacySessionTypeForMode(targetMode),
      mode: targetMode,
      targetMode,
      strand,
      source: input.source,
      timestamp: Timestamp.fromDate(new Date(startedAt)),
      startedAt: Timestamp.fromDate(new Date(startedAt)),
      createdAt: Timestamp.fromDate(new Date(startedAt)),
      status: "active",
      state: "active",
      targetDurationSec,
      elapsedSec: 0,
      remainingSec: targetDurationSec,
      durationSec: 0,
      strandSeconds: zeroStrandSeconds(),
      missionDate,
      missionDay,
      metrics: { durationSec: 0 },
      ...(scenario ? { scenario, scenarioId: scenario } : {}),
      ...(goals.length > 0 ? { goals } : {}),
      ...(phase ? { phase } : {}),
      ...(pacingState ? { pacingState } : {}),
    };
    const result = { sessionId, recordedAt: startedAt, resumed: false };
    transaction.create(sessionReference, sessionData);
    transaction.set(pointer, { sessionId, updatedAt: Timestamp.fromDate(new Date(startedAt)) }, { merge: true });
    transaction.create(idempotency, {
      operation: "start_coaching_session",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(startedAt)),
    });
    const session = coachingSessionViewFromFirestore(sessionId, sessionData, new Date(startedAt));
    if (!session) throw new Error("Coaching session could not be derived");
    return { duplicate: false, resumed: false, session, recordedAt: startedAt } satisfies StartCoachingSessionResult;
  });
  return transactionResult;
}

export async function getActiveCoachingSession(
  uid: string,
  db?: Firestore,
): Promise<CoachingSessionView | null> {
  const safeUid = assertUserUid(uid);
  return readActiveCoachingSession(safeUid, db ?? getFirebaseAdminDb());
}

/** Compatibility alias used by the compact MCP contract. */
export const getActiveSession = getActiveCoachingSession;

/**
 * Finish one active coaching session using server elapsed time. A breakdown
 * may distribute that time over multiple Four-Strands, but it can never add
 * time beyond the authoritative elapsed duration.
 */
export async function finishCoachingSession(
  uid: string,
  input: FinishCoachingSessionInput,
  db?: Firestore,
): Promise<FinishCoachingSessionResult> {
  const safeUid = assertUserUid(uid);
  safeSource(input.source);
  const firestore = db ?? getFirebaseAdminDb();
  const key = safeId(input.idempotencyKey, "idempotency key");
  const requestedSessionId = safeId(input.sessionId, "session ID");
  const status: Exclude<CoachingSessionState, "active"> = input.status ?? "finished";
  if (status !== "finished" && status !== "interrupted") throw new Error("Invalid session status");
  if (input.timestamp !== undefined) validateOccurredAt(input.timestamp);
  const requestedStrandSeconds = normalizeStrandSecondsInput(input.strandSeconds);
  const metrics = normalizeCoachingMetrics(input.metrics);
  const completedActivityIds = normalizeCompletedActivityIds(
    input.completedActivityIds ?? input.activityIds,
  );
  const finalCheckpointInput = input.finalCheckpoint ?? input.checkpoint;
  const checkpointNoteId = input.checkpointNoteId === undefined
    ? undefined
    : safeId(input.checkpointNoteId, "checkpoint note ID");
  if (checkpointNoteId && !finalCheckpointInput) throw new Error("checkpointNoteId requires finalCheckpoint");
  const finalCheckpoint = finalCheckpointInput
    ? normalizeCoachingCheckpoint({ ...finalCheckpointInput, sessionId: finalCheckpointInput.sessionId ?? requestedSessionId })
    : undefined;
  const resolvedCheckpointNoteId = finalCheckpoint
    ? checkpointNoteId ?? deterministicSubkey(key, "checkpoint-note", 0)
    : undefined;
  if (finalCheckpoint) {
    await assertCheckpointItemsExist(firestore, safeUid, [
      ...finalCheckpoint.introducedItemIds,
      ...finalCheckpoint.pendingItemIds,
    ]);
  }
  const payloadHash = requestHash({
    operation: "finish_coaching_session",
    sessionId: requestedSessionId,
    status,
    strandSeconds: requestedStrandSeconds,
    metrics,
    completedActivityIds,
    finalCheckpoint,
    checkpointNoteId: resolvedCheckpointNoteId,
    source: input.source,
  });
  const finishedAt = new Date().toISOString();
  const idempotency = idempotencyRef(firestore, safeUid, key);
  const sessionReference = sessionRef(firestore, safeUid, requestedSessionId);
  const pointer = activeCoachingSessionRef(firestore, safeUid);
  // A session belongs to its authoritative mission day even if it crosses
  // local midnight. This pre-read is only used to construct deterministic
  // completion IDs; the transaction below remains the source of truth and
  // rejects a missing/non-coaching session.
  const sessionBeforeFinish = await sessionReference.get();
  const completionDate = completionMissionDate(
    sessionBeforeFinish.exists ? sessionBeforeFinish.data()?.missionDate : undefined,
    toMissionDate(finishedAt),
  );
  const completionReferences = completedActivityIds.map((activityId) =>
    activityCompletionRef(firestore, safeUid, `complete-${completionDate}-${activityId}`),
  );
  const checkpointReference = resolvedCheckpointNoteId
    ? coachingNoteRef(firestore, safeUid, resolvedCheckpointNoteId)
    : undefined;
  const explicitSupersededReference = finalCheckpoint?.supersedesNoteId
    ? coachingNoteRef(firestore, safeUid, finalCheckpoint.supersedesNoteId)
    : undefined;
  const checkpointReferences = [
    ...(checkpointReference ? [checkpointReference] : []),
    ...(explicitSupersededReference && explicitSupersededReference.path !== checkpointReference?.path
      ? [explicitSupersededReference]
      : []),
  ];

  const transactionResult = await firestore.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(
      idempotency,
      sessionReference,
      pointer,
      ...completionReferences,
      ...checkpointReferences,
    );
    const idempotencySnapshot = snapshots[0]!;
    const sessionSnapshot = snapshots[1]!;
    const pointerSnapshot = snapshots[2]!;
    const checkpointOffset = 3 + completionReferences.length;
    const checkpointIndex = checkpointReference
      ? checkpointReferences.findIndex((reference) => reference.path === checkpointReference.path)
      : -1;
    const explicitSupersededIndex = explicitSupersededReference
      ? checkpointReferences.findIndex((reference) => reference.path === explicitSupersededReference.path)
      : -1;
    const checkpointSnapshot = checkpointIndex >= 0 ? snapshots[checkpointOffset + checkpointIndex] : undefined;
    const explicitSupersededSnapshot = explicitSupersededIndex >= 0
      ? snapshots[checkpointOffset + explicitSupersededIndex]
      : undefined;
    // New checkpoint notes carry a flat status specifically so supersession
    // does not depend on whichever 100 historical checkpoint documents a
    // legacy category query happens to return. Keep the category query as a
    // bounded migration fallback for notes written before checkpointStatus
    // existed, then de-duplicate the two result sets below.
    const activeCheckpointSnapshots = finalCheckpoint?.status === "active"
      ? await Promise.all([
        transaction.get(
          userCollection(firestore, safeUid, "coachingNotes")
            .where("checkpointStatus", "==", "active")
            .limit(100),
        ),
        transaction.get(
          userCollection(firestore, safeUid, "coachingNotes")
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
    if (idempotencySnapshot.exists) {
      const data = idempotencySnapshot.data() as RecordLike | undefined;
      if (data?.operation !== "finish_coaching_session") throw new RetryIntegrityConflictError();
      assertRequestHash(data.requestHash, payloadHash);
      const persisted = persistedFinishResult(data.result);
      if (!persisted) throw new RetryIntegrityConflictError("Idempotency record is incomplete");
      if (!sessionSnapshot.exists) throw new RetryIntegrityConflictError("Coaching session is missing");
      const session = coachingSessionViewFromFirestore(requestedSessionId, sessionSnapshot.data() as RecordLike);
      if (!session) throw new RetryIntegrityConflictError("Coaching session is malformed");
      return { duplicate: true, session, ...persisted };
    }
    if (!sessionSnapshot.exists) throw new Error("Coaching session not found");
    const existingData = sessionSnapshot.data() as RecordLike;
    if (existingData.coachingSession !== true) throw new Error("Session is not a coaching session");
    const startedAt = isoValue(existingData.startedAt) ?? isoValue(existingData.timestamp) ?? isoValue(existingData.createdAt);
    if (!startedAt) throw new Error("Coaching session has no server start time");
    const existingStatus = typeof existingData.status === "string" ? existingData.status : "active";
    if (existingStatus !== "active") {
      // A lost response can be safely reconstructed when the session carries
      // the same finish hash, even if the root idempotency receipt was pruned
      // or a previous process crashed after committing the session.
      if (existingData.finishRequestHash !== payloadHash) {
        throw new RetryIntegrityConflictError("Coaching session is already finished");
      }
      const existingStrands = strandSecondsFromValue(existingData.strandSeconds) ?? zeroStrandSeconds();
      const existingRecordedAt = isoValue(existingData.finishedAt) ?? finishedAt;
      const session = coachingSessionViewFromFirestore(requestedSessionId, existingData);
      if (!session) throw new Error("Coaching session is malformed");
      return {
        duplicate: true,
        session,
        sessionId: requestedSessionId,
        recordedAt: existingRecordedAt,
        strandSeconds: existingStrands,
        completedActivityIds: stringArray(existingData.completedActivityIds, 20, 128),
      };
    }
    const startedMillis = Date.parse(startedAt);
    const finishedMillis = Date.parse(finishedAt);
    const elapsedSec = Number.isNaN(startedMillis) || Number.isNaN(finishedMillis)
      ? 0
      : Math.min(86_400, Math.max(0, Math.floor((finishedMillis - startedMillis) / 1_000)));
    const modeValue = existingData.targetMode ?? existingData.mode;
    const mode = typeof modeValue === "string" && (COACHING_SESSION_MODES as readonly string[]).includes(modeValue)
      ? modeValue as CoachingSessionMode
      : "conversation";
    const strandSeconds = reconcileStrandSeconds(requestedStrandSeconds, elapsedSec, defaultStrandForMode(mode));
    const completedSnapshotByIndex = new Map(
      completionReferences.map((reference, index) => [index, snapshots[index + 3]!]),
    );
    const priorMetrics = isRecord(existingData.metrics) ? existingData.metrics : {};
    // Turn metrics are observable session evidence accumulated while active.
    // End-of-session values may refine the same bounded metric, but never
    // erase unrelated observed fields from earlier turns.
    const metricData: RecordLike = { ...priorMetrics, ...metrics, durationSec: elapsedSec };
    const updatedSession: RecordLike = {
      status,
      state: status,
      finishedAt: Timestamp.fromDate(new Date(finishedAt)),
      endedAt: Timestamp.fromDate(new Date(finishedAt)),
      elapsedSec,
      remainingSec: Math.max(0, boundedInteger(existingData.targetDurationSec, 1, 86_400, 3_600) - elapsedSec),
      durationSec: elapsedSec,
      strandSeconds,
      metrics: metricData,
      finishRequestHash: payloadHash,
      ...(resolvedCheckpointNoteId ? { checkpointNoteId: resolvedCheckpointNoteId } : {}),
      ...(input.phase !== undefined ? { phase: boundedText(input.phase, "phase", 100) } : {}),
      ...(input.pacingState !== undefined ? { pacingState: boundedText(input.pacingState, "pacingState", 100) } : {}),
      ...(completedActivityIds.length > 0 ? { completedActivityIds } : {}),
    };
    for (const [field, value] of Object.entries(metrics)) {
      if (field !== "durationSec") updatedSession[field] = value;
    }
    transaction.set(sessionReference, updatedSession, { merge: true });
    const pointerData = pointerSnapshot.exists ? pointerSnapshot.data() as RecordLike : undefined;
    if (pointerData?.sessionId === requestedSessionId) transaction.delete(pointer);
    for (const [index, activityId] of completedActivityIds.entries()) {
      const completionReference = completionReferences[index]!;
      const completionSnapshot = completedSnapshotByIndex.get(index)!;
      if (completionSnapshot.exists) continue;
      transaction.create(completionReference, {
        completionId: `complete-${completionDate}-${activityId}`,
        activityId,
        date: completionDate,
        source: input.source,
        timestamp: Timestamp.fromDate(new Date(finishedAt)),
        sessionId: requestedSessionId,
        createdAt: Timestamp.fromDate(new Date(finishedAt)),
      });
    }
    let durableCheckpoint: { noteId: string; recordedAt: string } | undefined;
    if (finalCheckpoint && checkpointReference && resolvedCheckpointNoteId) {
      if (checkpointSnapshot?.exists) throw new Error("Checkpoint note ID already exists");
      if (finalCheckpoint.supersedesNoteId === resolvedCheckpointNoteId) {
        throw new Error("Checkpoint cannot supersede itself");
      }
      const supersededIds = new Set<string>();
      if (finalCheckpoint.status === "active") {
        for (const activeSnapshot of activeCheckpointDocuments) {
          if (activeSnapshot.id === resolvedCheckpointNoteId) continue;
          const activeData = activeSnapshot.data() as RecordLike;
          const activeCheckpoint = isRecord(activeData.checkpoint) ? activeData.checkpoint : undefined;
          if (activeData.category !== "checkpoint" || activeCheckpoint?.status !== "active") continue;
          const activeTrack = typeof activeCheckpoint.track === "string" && activeCheckpoint.track.trim()
            ? activeCheckpoint.track
            : "coaching";
          if (activeTrack === finalCheckpoint.track || activeCheckpoint.supersedesNoteId === resolvedCheckpointNoteId) {
            supersededIds.add(activeSnapshot.id);
          }
        }
      }
      if (finalCheckpoint.supersedesNoteId) {
        if (!explicitSupersededSnapshot?.exists) throw new Error("Superseded checkpoint not found");
        supersededIds.add(finalCheckpoint.supersedesNoteId);
      }
      for (const supersededId of supersededIds) {
        const activeSnapshot = activeCheckpointDocuments.find((candidate) => candidate.id === supersededId);
        const sourceSnapshot = activeSnapshot ?? (
          explicitSupersededReference?.id === supersededId ? explicitSupersededSnapshot : undefined
        );
        if (!sourceSnapshot?.exists) continue;
        const prior = sourceSnapshot.data() as RecordLike;
        const priorCheckpoint = isRecord(prior.checkpoint) ? prior.checkpoint : undefined;
        if (prior.category !== "checkpoint" || priorCheckpoint?.status !== "active") continue;
        transaction.set(coachingNoteRef(firestore, safeUid, supersededId), {
          checkpoint: {
            ...priorCheckpoint,
            status: "completed",
            supersededByNoteId: resolvedCheckpointNoteId,
          },
          checkpointStatus: "completed",
          checkpointTrack: priorCheckpoint.track ?? "coaching",
          supersededByNoteId: resolvedCheckpointNoteId,
          updatedAt: Timestamp.fromDate(new Date(finishedAt)),
        }, { merge: true });
      }
      transaction.create(checkpointReference, {
        noteId: resolvedCheckpointNoteId,
        category: "checkpoint",
        missionDate: toMissionDate(finishedAt),
        source: input.source,
        checkpoint: finalCheckpoint,
        checkpointStatus: finalCheckpoint.status,
        checkpointTrack: finalCheckpoint.track ?? "coaching",
        createdAt: Timestamp.fromDate(new Date(finishedAt)),
        updatedAt: Timestamp.fromDate(new Date(finishedAt)),
      });
      durableCheckpoint = { noteId: resolvedCheckpointNoteId, recordedAt: finishedAt };
    }
    const persisted = {
      sessionId: requestedSessionId,
      recordedAt: finishedAt,
      strandSeconds,
      completedActivityIds,
      ...(durableCheckpoint ? { checkpoint: durableCheckpoint } : {}),
    };
    transaction.create(idempotency, {
      operation: "finish_coaching_session",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result: persisted,
      createdAt: Timestamp.fromDate(new Date(finishedAt)),
    });
    const session = coachingSessionViewFromFirestore(requestedSessionId, {
      ...existingData,
      ...updatedSession,
      timestamp: existingData.timestamp ?? Timestamp.fromDate(new Date(startedAt)),
      startedAt: existingData.startedAt ?? Timestamp.fromDate(new Date(startedAt)),
      targetMode: existingData.targetMode ?? mode,
      targetDurationSec: existingData.targetDurationSec ?? 3_600,
      missionDate: existingData.missionDate ?? toMissionDate(startedAt),
      missionDay: existingData.missionDay ?? missionDayAt(startedAt),
      coachingSession: true,
    }, new Date(finishedAt));
    if (!session) throw new Error("Coaching session could not be derived");
    return { duplicate: false, session, ...persisted };
  });

  // The lifecycle session, daily completion facts, checkpoint/supersession,
  // and retry receipt commit together above. Active sessions do not affect
  // derived state; this deterministic rebuild happens once after that durable
  // atomic boundary and is safely replayed on a lost response.
  await rebuildDerivedState(safeUid, firestore);
  const snapshot = await getRepositoryLearningSnapshot(safeUid, toMissionDate(finishedAt), firestore);
  const sessionSnapshot = await sessionReference.get();
  const session = coachingSessionViewFromFirestore(requestedSessionId, sessionSnapshot.data() as RecordLike, new Date());
  if (!session) throw new Error("Finished coaching session could not be read");
  return {
    duplicate: transactionResult.duplicate,
    session,
    strandSeconds: transactionResult.strandSeconds,
    completedActivityIds: transactionResult.completedActivityIds,
    recordedAt: transactionResult.recordedAt,
    ...(transactionResult.checkpoint
      ? { checkpoint: { duplicate: transactionResult.duplicate, ...transactionResult.checkpoint } }
      : {}),
    snapshot,
    nextResumableAction: nextResumableActionFromSnapshot(snapshot),
  };
}

function sessionView(id: string, value: RecordLike): CoachSession | null {
  const startedAt = isoValue(value.startedAt) ?? isoValue(value.timestamp) ?? isoValue(value.createdAt);
  const durationSec = finiteNumber(value.durationSec);
  const isCoachingSession = value.coachingSession === true || value.sessionKind === "coaching";
  if (!startedAt || durationSec === undefined || (durationSec <= 0 && !isCoachingSession)) return null;
  const metrics: Record<string, unknown> = {
    durationSec: boundedInteger(durationSec, 0, 86_400),
  };
  const storedMetrics = isRecord(value.metrics) ? value.metrics : {};
  const metric = (key: string): unknown => value[key] ?? storedMetrics[key];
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
    "selfCorrections",
    "continuousKoreanSeconds",
    "clausesObserved",
    "targetItemsReused",
    "listeningGistAttempts",
    "listeningGistSuccesses",
    "listeningDetailAttempts",
    "listeningDetailSuccesses",
    "listeningReplayCount",
    "listeningRecognizedItems",
    "listeningRepairRequests",
    "shadowingAttempts",
    "shadowingSuccesses",
  ]) {
    const legacyKey = key === "continuousKoreanSeconds" ? "continuousKoreanSec"
      : key === "clausesObserved" ? "clauses"
        : key;
    const observed = metric(key) ?? metric(legacyKey);
    if (observed !== undefined) metrics[key] = serialized(observed);
  }
  const status = typeof value.status === "string" && (COACHING_SESSION_STATES as readonly string[]).includes(value.status)
    ? value.status as CoachingSessionState
    : undefined;
  const targetMode = typeof value.targetMode === "string" && (COACHING_SESSION_MODES as readonly string[]).includes(value.targetMode)
    ? value.targetMode as CoachingSessionMode
    : undefined;
  const strandSeconds = strandSecondsFromValue(value.strandSeconds);
  const missionDate = typeof value.missionDate === "string" ? value.missionDate : undefined;
  const missionDay = finiteNumber(value.missionDay);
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
    ...(status ? { status, state: status } : {}),
    ...(targetMode ? { targetMode } : {}),
    ...(finiteNumber(value.targetDurationSec) !== undefined
      ? { targetDurationSec: boundedInteger(value.targetDurationSec, 1, 86_400) }
      : {}),
    ...(finiteNumber(value.elapsedSec) !== undefined ? { elapsedSec: boundedInteger(value.elapsedSec, 0, 86_400) } : {}),
    ...(finiteNumber(value.remainingSec) !== undefined ? { remainingSec: boundedInteger(value.remainingSec, 0, 86_400) } : {}),
    ...(Array.isArray(value.goals) ? { goals: stringArray(value.goals, 10, 200) } : {}),
    ...(missionDate ? { missionDate } : {}),
    ...(missionDay !== undefined ? { missionDay: boundedInteger(missionDay, 0, 40) } : {}),
    ...(typeof value.phase === "string" ? { phase: value.phase.slice(0, 100) } : {}),
    ...(typeof value.pacingState === "string" ? { pacingState: value.pacingState.slice(0, 100) } : {}),
    ...(strandSeconds ? { strandSeconds } : {}),
    ...(Array.isArray(value.completedActivityIds)
      ? { completedActivityIds: stringArray(value.completedActivityIds, 20, 128) }
      : {}),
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
  if (asOf !== undefined) throw new Error("get_due_items is current-only; omit asOf");
  const timestamp = requiredIso(undefined, "asOf");
  const count = safeLimit(limit, 100);
  const firestore = db ?? getFirebaseAdminDb();
  const due = await readDueProgressItems(firestore, safeUid, timestamp, count);
  const items = due
    .sort((left, right) => {
      const leftDue = isoValue(left.data.dueAt) ?? "";
      const rightDue = isoValue(right.data.dueAt) ?? "";
      return leftDue.localeCompare(rightDue) || left.id.localeCompare(right.id);
    })
    .map(({ id, data, itemData }) => joinedItem(id, itemData, data, timestamp));
  return { asOf: timestamp, count: items.length, items };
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
  const normalizedQuery = normalizeLanguageSearch(query.trim());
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
  const catalog = itemSnapshot.docs
    .map((snapshot) => ({ id: snapshot.id, data: serialized(snapshot.data()) as RecordLike }))
    .map((entry) => ({ ...entry, canonical: learningItemFromFirestore(entry.data, entry.id) }));
  // Exact Korean/English/alias resolution shares the catalog identity path
  // used by upsert and live coaching. Substring search remains a bounded
  // discovery convenience, but can never disagree about an exact item.
  const canonicalMatch = resolveCanonicalLanguageItem(
    catalog.map((entry) => entry.canonical),
    { ...(type ? { type } : {}), korean: query.trim(), english: query.trim(), aliases: [query.trim()] },
  )?.item.id;
  const matches = catalog
    .filter(({ id, data }) => {
      const item = itemView(id, data);
      const haystack = [item.korean, item.english, ...(item.aliases ?? []), ...item.tags]
        .map(normalizeLanguageSearch)
        .join("\n");
      return (!type || item.type === type) && (!normalizedTag || item.tags.some((value) => value.toLocaleLowerCase() === normalizedTag)) && haystack.includes(normalizedQuery);
    })
    .sort((left, right) => {
      const leftRank = left.id === canonicalMatch ? 0 : 1;
      const rightRank = right.id === canonicalMatch ? 0 : 1;
      return leftRank - rightRank || left.id.localeCompare(right.id);
    })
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
  const snapshots = await userCollection(firestore, safeUid, "sessions")
    .orderBy("timestamp", "desc")
    .limit(count)
    .get();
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
  const safeUid = assertUserUid(uid);
  const timestamp = assertNotFutureCutoff(requiredIso(asOf, "asOf"));
  // An explicit instant must replay the durable projection at that instant;
  // the date-only snapshot intentionally represents mission-day EOD.
  const snapshot = asOf === undefined
    ? await getRepositoryLearningSnapshot(safeUid, toMissionDate(timestamp), db)
    : await rebuildDerivedState(safeUid, db, timestamp);
  const readinessBreakdown = (snapshot as unknown as { readinessBreakdown?: unknown }).readinessBreakdown;
  const snapshotData = snapshot as unknown as RecordLike;
  const skillState = compactSkillState(
    snapshot.skills as unknown as RecordLike,
    snapshotData.skillRecords,
    snapshotData.projectionDiagnostics,
  );
  return {
    asOf: timestamp,
    readiness: {
      score: snapshot.readinessKnown === true ? snapshot.readiness : null,
      known: snapshot.readinessKnown === true,
      confidence: snapshot.readinessConfidence ?? 0,
      breakdown: readinessBreakdown ?? [],
    },
    skills: Object.fromEntries(
      Object.entries(skillState).map(([skill, state]) => [skill, state.score]),
    ) as Record<string, number | null>,
    skillRecords: snapshot.skillRecords ?? {},
    skillState,
    diagnostics: { skills: skillState },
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
  const timestamp = assertNotFutureCutoff(requiredIso(asOf, "asOf"));
  const cutoff = Date.parse(timestamp);
  const firestore = db ?? getFirebaseAdminDb();
  const mission = await getLearnerMissionDayModel(safeUid, timestamp, firestore);
  const currentDay = mission.actualStudyDay;
  const snapshots = await userCollection(firestore, safeUid, "assessments").get();
  const assessments = snapshots.docs
    .map((snapshot) => assessmentView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((value): value is CoachAssessment => {
      if (!value) return false;
      const observedAt = value.completedAt ?? value.startedAt;
      return observedAt !== undefined && Date.parse(observedAt) <= cutoff;
    });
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
  // Conference context is read directly by the coach workspace and is not an
  // input to the learner projection, so this write needs no full replay.
  return result;
}

async function readWorkspaceAssessments(
  firestore: Firestore,
  uid: string,
  asOf: string,
): Promise<CoachAssessment[]> {
  const snapshots = await userCollection(firestore, uid, "assessments")
    .where("startedAt", "<=", Timestamp.fromDate(new Date(asOf)))
    .orderBy("startedAt", "desc")
    .limit(MAX_WORKSPACE_ASSESSMENTS)
    .get();
  return snapshots.docs
    .map((snapshot) => assessmentView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((value): value is CoachAssessment => {
      if (!value) return false;
      const observedAt = value.completedAt ?? value.startedAt;
      return observedAt !== undefined && Date.parse(observedAt) <= Date.parse(asOf);
    })
    .sort((left, right) => (right.completedAt ?? right.startedAt ?? "").localeCompare(left.completedAt ?? left.startedAt ?? "") || left.assessmentId.localeCompare(right.assessmentId))
    .slice(0, MAX_WORKSPACE_ASSESSMENTS);
}

async function readWorkspaceSessions(
  firestore: Firestore,
  uid: string,
  asOf: string,
): Promise<CoachSession[]> {
  const snapshots = await userCollection(firestore, uid, "sessions")
    .where("timestamp", "<=", Timestamp.fromDate(new Date(asOf)))
    .orderBy("timestamp", "desc")
    .limit(MAX_WORKSPACE_SESSIONS)
    .get();
  return snapshots.docs
    .map((snapshot) => sessionView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((value): value is CoachSession => value !== null)
    .sort((left, right) => right.startedAt.localeCompare(left.startedAt) || left.id.localeCompare(right.id))
    .slice(0, MAX_WORKSPACE_SESSIONS);
}

async function readWorkspaceScenarios(
  firestore: Firestore,
  uid: string,
): Promise<Array<Record<string, unknown>>> {
  const snapshots = await userCollection(firestore, uid, "scenarios")
    .orderBy("conferenceRelevance", "desc")
    .limit(MAX_WORKSPACE_SCENARIOS)
    .get();
  return snapshots.docs
    .map((snapshot) => scenarioView(snapshot.id, serialized(snapshot.data()) as RecordLike))
    .filter((scenario) => scenario.active !== false)
    .sort((left, right) => Number(right.conferenceRelevance) - Number(left.conferenceRelevance) || String(left.id).localeCompare(String(right.id)))
    .slice(0, MAX_WORKSPACE_SCENARIOS);
}

function checkpointHistoryPoint(checkpoint: DailyLearnerCheckpoint): CoachHistoryPoint {
  const skills = Object.fromEntries(
    ALL_SKILLS.map((skill) => [skill, checkpoint.skillRecords[skill]?.score ?? null]),
  );
  const skillConfidence = Object.fromEntries(
    ALL_SKILLS.map((skill) => [skill, checkpoint.skillRecords[skill]?.confidence ?? 0]),
  );
  return {
    date: checkpoint.date,
    day: checkpoint.missionDay,
    missionDay: checkpoint.missionDay,
    readiness: checkpoint.readiness,
    readinessKnown: checkpoint.readinessKnown,
    readinessConfidence: checkpoint.readinessConfidence,
    skills,
    skillConfidence,
    productiveCounts: { ...checkpoint.productiveCounts },
    minutes: { ...checkpoint.minutes },
    minutesByStrand: { ...checkpoint.minutesByStrand },
    dueItems: checkpoint.dueItems,
    momentum: {
      ...checkpoint.momentum,
      byStrand: { ...checkpoint.momentum.byStrand },
      components: { ...checkpoint.momentum.components },
    },
    metrics: {
      learningMinutes: checkpoint.metrics.learningMinutes,
      ...(checkpoint.metrics.koreanRatio !== undefined ? { koreanRatio: checkpoint.metrics.koreanRatio } : {}),
      englishEscapes: checkpoint.metrics.englishEscapes,
      repairAttempts: checkpoint.metrics.repairAttempts,
      successfulRepairs: checkpoint.metrics.successfulRepairs,
      productiveItemsObserved: checkpoint.metrics.productiveItemsObserved,
    },
  };
}

function readinessHistoryFromCheckpoints(
  checkpoints: readonly DailyLearnerCheckpoint[],
): ReadinessHistoryPoint[] {
  return checkpoints.map((checkpoint) => ({
    date: checkpoint.date,
    missionDay: checkpoint.missionDay,
    readiness: checkpoint.readiness,
    score: checkpoint.readiness,
    readinessKnown: checkpoint.readinessKnown,
    readinessConfidence: checkpoint.readinessConfidence,
    confidence: checkpoint.readinessConfidence,
    revision: checkpoint.revision,
    finalized: checkpoint.finalized,
    updatedAt: checkpoint.updatedAt,
  }));
}

function skillHistoryFromCheckpoints(
  checkpoints: readonly DailyLearnerCheckpoint[],
): SkillHistoryBySkill {
  return Object.fromEntries(
    ALL_SKILLS.map((skill) => [
      skill,
      checkpoints.map((checkpoint): SkillHistoryPoint => {
        const record = checkpoint.skillRecords[skill];
        return {
          date: checkpoint.date,
          missionDay: checkpoint.missionDay,
          skill,
          score: record?.score ?? null,
          known: record?.known === true,
          confidence: record?.confidence ?? 0,
          evidenceCount: record?.evidenceCount ?? 0,
          revision: checkpoint.revision,
          finalized: checkpoint.finalized,
          updatedAt: checkpoint.updatedAt,
        };
      }),
    ]),
  ) as SkillHistoryBySkill;
}

function persistedItemId(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return safeId(value, "item ID");
  } catch {
    return undefined;
  }
}

function workspaceTargetItemIds(
  snapshot: Awaited<ReturnType<typeof getRepositoryLearningSnapshot>>,
): string[] {
  const today = snapshot.today as unknown as RecordLike;
  const planValues: unknown[] = [snapshot.nextBestAction];
  if (Array.isArray(today.strands)) {
    planValues.push(...today.strands.map((strand) => isRecord(strand) ? strand.activity : undefined));
  }
  for (const key of ["fullPlan", "minimumPlan"] as const) {
    const plan = today[key];
    if (isRecord(plan) && Array.isArray(plan.activities)) planValues.push(...plan.activities);
  }
  const ids: string[] = [];
  for (const value of planValues) {
    if (!isRecord(value) || !Array.isArray(value.itemIds)) continue;
    for (const itemId of value.itemIds) {
      const safeItemId = persistedItemId(itemId);
      if (safeItemId && !ids.includes(safeItemId)) ids.push(safeItemId);
      if (ids.length >= MAX_WORKSPACE_TARGET_ITEMS) return ids;
    }
  }
  return ids;
}

type LearnerWorkspaceOptions = {
  includeHistory?: boolean;
};

export async function getLearnerWorkspace(
  uid: string,
  date = todayDateKey(),
  db?: Firestore,
  options: LearnerWorkspaceOptions = {},
): Promise<LearnerWorkspace> {
  const safeUid = assertUserUid(uid);
  const safeDate = assertDateKey(date);
  const firestore = db ?? getFirebaseAdminDb();
  const asOf = missionCutoffForDate(safeDate);
  const snapshot = await getRepositoryLearningSnapshot(safeUid, safeDate, firestore);
  const historical = safeDate !== todayDateKey();
  const includeHistory = options.includeHistory !== false;
  // Historical summaries are transient projections. Current itemProgress rows
  // are deliberately not joined into the compact historical surface.
  const targetItemIds = historical ? [] : workspaceTargetItemIds(snapshot);
  const [itemSnapshots, progressSnapshots, dueProgress, scenarios, sessions, assessments, contextSnapshot, checkpointHistory, coachingNotes, completedActivityIds, coachingPreference] = await Promise.all([
    userCollection(firestore, safeUid, "languageItems")
      .orderBy(FieldPath.documentId())
      .limit(MAX_WORKSPACE_ITEMS)
      .get(),
    historical
      ? Promise.resolve(null)
      : userCollection(firestore, safeUid, "itemProgress")
        .orderBy(FieldPath.documentId())
        .limit(MAX_WORKSPACE_ITEMS)
        .get(),
    historical
      ? Promise.resolve([] as DueProgressRecord[])
      : readDueProgressItems(firestore, safeUid, asOf, MAX_WORKSPACE_DUE_ITEMS),
    readWorkspaceScenarios(firestore, safeUid),
    readWorkspaceSessions(firestore, safeUid, asOf),
    readWorkspaceAssessments(firestore, safeUid, asOf),
    readConferenceContextSnapshot(firestore, safeUid),
    includeHistory
      ? getDailyCheckpointHistory(safeUid, { endDate: safeDate, days: MAX_WORKSPACE_HISTORY_DAYS }, firestore)
      : Promise.resolve([] as DailyLearnerCheckpoint[]),
    historical
      ? Promise.resolve({ activeCheckpoint: null, notes: [] as LearningNoteView[] })
      : snapshot.coaching
        ? Promise.resolve({
          activeCheckpoint: snapshot.coaching.activeCheckpoint,
          notes: snapshot.coaching.recentNotes,
        })
        : getRelevantLearningNotes(safeUid, firestore),
    historical
      ? Promise.resolve([] as string[])
      : snapshot.today.completedActivityIds ?? getCompletedActivityIds(safeUid, safeDate, firestore),
    historical ? Promise.resolve(undefined) : coachingPreferenceRef(firestore, safeUid).get(),
  ]);
  const progressData = new Map<string, RecordLike>(
    (progressSnapshots?.docs ?? []).map((document) => [document.id, serialized(document.data()) as RecordLike]),
  );
  const itemData = new Map<string, RecordLike>(
    itemSnapshots.docs.map((document) => [document.id, serialized(document.data()) as RecordLike]),
  );
  const dueIds = dueProgress.map(({ id }) => id);
  for (const due of dueProgress) {
    if (due.itemData) itemData.set(due.id, due.itemData);
    progressData.set(due.id, due.data);
  }
  const missingTargetItemIds = targetItemIds.filter((itemId) => !itemData.has(itemId));
  const missingTargetProgressIds = targetItemIds.filter((itemId) => !progressData.has(itemId));
  const [targetItemSnapshots, targetProgressSnapshots] = await Promise.all([
    Promise.all(missingTargetItemIds.map((itemId) => languageItemRef(firestore, safeUid, itemId).get())),
    Promise.all(missingTargetProgressIds.map((itemId) => itemProgressRef(firestore, safeUid, itemId).get())),
  ]);
  for (const [index, itemId] of missingTargetItemIds.entries()) {
    const itemSnapshot = targetItemSnapshots[index];
    if (itemSnapshot?.exists) itemData.set(itemId, serialized(itemSnapshot.data() ?? {}) as RecordLike);
  }
  for (const [index, itemId] of missingTargetProgressIds.entries()) {
    const progressSnapshot = targetProgressSnapshots[index];
    if (progressSnapshot?.exists) progressData.set(itemId, serialized(progressSnapshot.data() ?? {}) as RecordLike);
  }
  if (historical) progressData.clear();
  const targetSet = new Set(targetItemIds);
  const dueIdsOutsideTargets = dueIds.filter((itemId) => !targetSet.has(itemId));
  const selectedIds = [...new Set([
    ...targetItemIds,
    ...dueIdsOutsideTargets.slice(0, Math.max(0, MAX_WORKSPACE_ITEMS - targetItemIds.length)),
    ...itemSnapshots.docs.map((document) => document.id),
  ])].slice(0, MAX_WORKSPACE_ITEMS);
  const items = selectedIds
    .sort((left, right) => left.localeCompare(right))
    .map((itemId) => ({ itemId, ...joinedItem(itemId, itemData.get(itemId), progressData.get(itemId), asOf) }));
  const history = checkpointHistory
    .slice(-MAX_WORKSPACE_HISTORY_DAYS)
    .map(checkpointHistoryPoint);
  return {
    date: safeDate,
    snapshot,
    items,
    scenarios,
    sessions,
    assessments,
    history,
    readinessHistory: readinessHistoryFromCheckpoints(checkpointHistory),
    skillHistory: skillHistoryFromCheckpoints(checkpointHistory),
    coaching: {
      activeCheckpoint: coachingNotes.activeCheckpoint,
      notes: coachingNotes.notes,
      completedActivityIds,
      ...(typeof coachingPreference?.data?.()?.koreanExposure === "string" || typeof coachingPreference?.data?.()?.koreanExposure === "number"
        ? { koreanExposurePreference: coachingPreference.data()!.koreanExposure as string | number }
        : {}),
    },
    conferenceContext: {
      source: contextSnapshot.exists ? "firestore" : "empty",
      context: conferenceContextView(contextSnapshot.exists ? serialized(contextSnapshot.data() ?? {}) as RecordLike : undefined),
    },
  };
}

const COACH_PHASES = [
  { id: "foundation", startDay: 1, endDay: 10, focus: ["polite introductions", "basic questions", "repair language"] },
  { id: "conversation", startDay: 11, endDay: 20, focus: ["follow-up questions", "daily narration", "spontaneous output"] },
  { id: "conference", startDay: 21, endDay: 30, focus: ["university Korean", "verified research context", "conference interaction"] },
  { id: "professor", startDay: 31, endDay: 35, focus: ["polite professor interaction", "research interest", "graceful exits"] },
  { id: "simulator", startDay: 36, endDay: 40, focus: ["conference simulation", "repair", "fluency and reuse"] },
] as const;

function coachPhaseForDay(day: number) {
  return COACH_PHASES.find((phase) => day >= phase.startDay && day <= phase.endDay) ?? (
    day < COACH_PHASES[0].startDay ? COACH_PHASES[0] : COACH_PHASES[COACH_PHASES.length - 1]
  );
}

function compactAction(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) return {};
  const allowed = [
    "id",
    "type",
    "strand",
    "title",
    "targetMinutes",
    "minimumMinutes",
    "reason",
    "explanation",
    "priority",
    "signals",
    "itemIds",
    "scenarioIds",
    "status",
  ] as const;
  const action: Record<string, unknown> = {};
  for (const key of allowed) {
    if (value[key] !== undefined) action[key] = serialized(value[key]);
  }
  return action;
}

function compactSkillState(
  skills: RecordLike,
  recordsValue: unknown,
  diagnosticsValue: unknown,
): Record<string, Record<string, unknown>> {
  const records = isRecord(recordsValue) ? recordsValue : {};
  const diagnosticsRoot = isRecord(diagnosticsValue) ? diagnosticsValue : {};
  const diagnostics = isRecord(diagnosticsRoot.skills) ? diagnosticsRoot.skills : {};
  return Object.fromEntries(Object.keys(skills).map((skill) => {
    const record = isRecord(records[skill]) ? records[skill] : {};
    const diagnostic = isRecord(diagnostics[skill]) ? diagnostics[skill] : {};
    const hasDiagnostic = Object.keys(diagnostic).length > 0;
    const known = hasDiagnostic ? diagnostic.known === true : record.known === true;
    const scoreValue = finiteNumber(hasDiagnostic ? diagnostic.score : record.score);
    const evidenceCount = boundedInteger(
      hasDiagnostic ? diagnostic.evidenceCount : record.evidenceCount,
      0,
      1_000_000,
    );
    const sessionCount = boundedInteger(
      hasDiagnostic ? diagnostic.sessionCount : record.sessionCount,
      0,
      1_000_000,
    );
    const successfulEvidenceCount = boundedInteger(
      hasDiagnostic ? diagnostic.successfulEvidenceCount : record.successfulEvidenceCount,
      0,
      1_000_000,
    );
    const failedEvidenceCount = boundedInteger(
      hasDiagnostic ? diagnostic.failedEvidenceCount : record.failedEvidenceCount,
      0,
      1_000_000,
    );
    const signalSummary = stringArray(
      hasDiagnostic ? diagnostic.signalSummary ?? diagnostic.majorSignals : undefined,
      4,
      300,
    );
    const signals = signalSummary.length > 0
      ? signalSummary
      : known
        ? [`${scoreValue ?? 0}/100 from ${evidenceCount + sessionCount} signal(s).`]
        : evidenceCount + sessionCount === 0
          ? ["No evidence-backed signal yet."]
          : ["Signal observed, but confidence remains insufficient."];
    return [skill, {
      score: known && scoreValue !== undefined ? scoreValue : null,
      known,
      confidence: boundedNumber(
        hasDiagnostic ? diagnostic.confidence : record.confidence,
        0,
        1,
      ),
      evidenceCount,
      // Clear public semantics while retaining `sessionCount` for clients
      // that read older snapshots.
      contributingSessionObservationCount: sessionCount,
      sessionCount,
      successfulEvidenceCount,
      failedEvidenceCount,
      contributingEvidenceCategories: stringArray(
        hasDiagnostic ? diagnostic.contributingEvidenceCategories : undefined,
        6,
        100,
      ),
      signalSummary: signals,
      majorSignals: signals,
      ...(isoValue(hasDiagnostic ? diagnostic.updatedAt : record.updatedAt)
        ? { updatedAt: isoValue(hasDiagnostic ? diagnostic.updatedAt : record.updatedAt) }
        : {}),
    }];
  }));
}

function compactTodayPlan(
  snapshot: Awaited<ReturnType<typeof getRepositoryLearningSnapshot>>,
  completedActivityIds: readonly string[] = [],
): Record<string, unknown> {
  return {
    date: snapshot.today.date,
    day: snapshot.today.day,
    plannedCalendarDay: snapshot.today.plannedCalendarDay,
    isDayZero: snapshot.today.isDayZero,
    focus: snapshot.today.focus.slice(0, 5),
    strands: snapshot.today.strands.map((strand) => ({
      strand: strand.strand,
      completedMinutes: strand.completedMinutes,
      targetMinutes: strand.targetMinutes,
      minimumMinutes: strand.minimumMinutes,
    })),
    completedActivityIds: [...completedActivityIds],
  };
}

function compactTargetItem(
  value: CoachItem & { itemId: string },
  asOf: string,
): Record<string, unknown> | null {
  if (!value.item) return null;
  const progress = value.progress;
  const dueAt = progress?.dueAt;
  const due = dueAt !== undefined && Date.parse(dueAt) <= Date.parse(asOf);
  return {
    itemId: value.itemId,
    type: value.item.type,
    korean: value.item.korean,
    english: value.item.english,
    tags: value.item.tags.slice(0, 8),
    conferenceRelevance: value.item.conferenceRelevance,
    stage: progress?.stage ?? "unseen",
    productiveMastery: progress?.productiveMastery ?? 0,
    automaticity: progress?.automaticity ?? 0,
    ...(dueAt ? { dueAt } : {}),
    reason: due ? "due" : (progress?.productiveMastery ?? 0) < 0.35 ? "productive gap" : "conference relevance",
  };
}

function compactTargets(
  workspace: LearnerWorkspace,
  asOf: string,
): { grammar: Array<Record<string, unknown>>; chunks: Array<Record<string, unknown>>; unavailable?: true } {
  if (workspace.date !== todayDateKey()) return { grammar: [], chunks: [], unavailable: true };
  const currentTargetIds = new Set(workspaceTargetItemIds(workspace.snapshot));
  const rank = (left: CoachItem & { itemId: string }, right: CoachItem & { itemId: string }): number => {
    const leftTarget = currentTargetIds.has(left.itemId);
    const rightTarget = currentTargetIds.has(right.itemId);
    if (leftTarget !== rightTarget) return leftTarget ? -1 : 1;
    const leftProgress = left.progress;
    const rightProgress = right.progress;
    const leftDue = leftProgress?.dueAt !== undefined && Date.parse(leftProgress.dueAt) <= Date.parse(asOf);
    const rightDue = rightProgress?.dueAt !== undefined && Date.parse(rightProgress.dueAt) <= Date.parse(asOf);
    if (leftDue !== rightDue) return leftDue ? -1 : 1;
    const leftProductive = leftProgress?.productiveMastery ?? 0;
    const rightProductive = rightProgress?.productiveMastery ?? 0;
    if (leftProductive !== rightProductive) return leftProductive - rightProductive;
    const leftRelevance = left.item?.conferenceRelevance ?? 0;
    const rightRelevance = right.item?.conferenceRelevance ?? 0;
    if (leftRelevance !== rightRelevance) return rightRelevance - leftRelevance;
    return left.itemId.localeCompare(right.itemId);
  };
  const select = (type: "grammar" | "chunk") => workspace.items
    .filter((item) => item.item?.type === type)
    .filter((item) => item.progress?.dueAt === undefined || Date.parse(item.progress.dueAt) <= Date.parse(asOf))
    .sort(rank)
    .map((item) => compactTargetItem(item, asOf))
    .filter((item): item is Record<string, unknown> => item !== null)
    .slice(0, 6);
  return { grammar: select("grammar"), chunks: select("chunk") };
}

function compactDueSummary(
  workspace: LearnerWorkspace,
  asOf: string,
): Record<string, unknown> {
  if (workspace.date !== todayDateKey()) {
    return {
      count: workspace.snapshot.dueItems,
      visibleCount: workspace.snapshot.dueItems,
      visibleItemCount: 0,
      overdueCount: 0,
      itemIds: [],
      unavailable: true,
    };
  }
  const due = workspace.items
    .filter((item) => item.progress?.dueAt !== undefined && Date.parse(item.progress.dueAt) <= Date.parse(asOf))
    .sort((left, right) => (left.progress?.dueAt ?? "").localeCompare(right.progress?.dueAt ?? "") || left.itemId.localeCompare(right.itemId));
  const overdue = due.filter((item) => (item.progress?.dueAt ?? "") < asOf);
  const visible = due.slice(0, 5);
  return {
    count: workspace.snapshot.dueItems,
    visibleCount: workspace.snapshot.dueItems,
    visibleItemCount: due.length,
    overdueCount: overdue.length,
    ...(visible[0]?.progress?.dueAt ? { nextDueAt: visible[0].progress.dueAt } : {}),
    itemIds: visible.map((item) => item.itemId),
    ...(visible.some((item) => !item.item)
      ? { missingItemIds: visible.filter((item) => !item.item).map((item) => item.itemId) }
      : {}),
  };
}

function compactConferencePriorities(workspace: LearnerWorkspace): Record<string, unknown> {
  const context = workspace.conferenceContext.context;
  const topics: string[] = [];
  if (typeof context.topic === "string") topics.push(context.topic.slice(0, 300));
  if (isRecord(context.research)) {
    for (const key of ["project", "projectName", "projectWhy", "projectMethod", "projectResult"] as const) {
      if (typeof context.research[key] === "string") topics.push((context.research[key] as string).slice(0, 300));
    }
  }
  const scenarios = workspace.scenarios
    .filter((scenario) => scenario.active !== false)
    .sort((left, right) => Number(right.conferenceRelevance ?? 0) - Number(left.conferenceRelevance ?? 0) || String(left.id).localeCompare(String(right.id)))
    .slice(0, 5)
    .map((scenario) => ({
      id: scenario.id,
      title: scenario.title,
      objective: typeof scenario.objective === "string" ? scenario.objective.slice(0, 500) : "",
      tags: Array.isArray(scenario.tags) ? scenario.tags.slice(0, 8) : [],
      conferenceRelevance: scenario.conferenceRelevance,
    }));
  return { topics: [...new Set(topics)].slice(0, 8), scenarios };
}

function compactConversationMetrics(workspace: LearnerWorkspace): Array<Record<string, unknown>> {
  return workspace.sessions
    .filter((session) => ["conversation", "assessment", "fluency"].includes(session.type))
    .slice(0, 5)
    .map((session) => ({
      sessionId: session.id,
      startedAt: session.startedAt,
      durationSec: session.durationSec,
      metrics: session.metrics,
      ...(session.scenario ? { scenario: session.scenario } : {}),
      ...(session.topic ? { topic: session.topic } : {}),
    }));
}

function compactUpcomingBoss(
  workspace: LearnerWorkspace,
  missionDay: number,
): Record<string, unknown> | null {
  const completedTypes = new Set(
    workspace.assessments
      .filter((assessment) => assessment.status === "completed" && assessment.evidenceIds.length > 0)
      .map((assessment) => assessment.type),
  );
  const next = MILESTONES.find((milestone) => milestone.day >= missionDay && !completedTypes.has(milestone.type))
    ?? MILESTONES.find((milestone) => !completedTypes.has(milestone.type));
  if (!next) return null;
  return {
    missionDay: next.day,
    type: next.type,
    title: next.title,
    daysUntil: Math.max(0, next.day - missionDay),
    status: next.day === missionDay ? "due" : "upcoming",
  };
}

export type CoachLearningSnapshot = {
  date: string;
  day: number;
  plannedCalendarDay: number;
  mission: {
    baselineStatus: "pending" | "recorded";
    baselineDate: string | null;
    actualStudyDay: number;
    plannedCalendarDay: number;
    isDayZero: boolean;
    currentStudyDate: string | null;
    lastStudyDate: string | null;
    catchUpRequired: false;
  };
  daysRemaining: number;
  phase: string;
  phaseFocus: readonly string[];
  /** Nullable model-facing readiness; unknown is null, never a measured zero. */
  readiness: number | null;
  readinessKnown: boolean;
  readinessConfidence: number;
  /** Nullable model-facing scores; unknown is null, never a measured zero. */
  skills: Record<string, number | null>;
  skillConfidence: Record<string, number>;
  skillState: Record<string, Record<string, unknown>>;
  weakest: string[];
  dueItems: number;
  /** Bounded deterministic known-but-fragile items; never an AI ranking. */
  fragileItems: Array<Record<string, unknown>>;
  today: Record<string, unknown>;
  nextBestAction: Record<string, unknown>;
  dueSummary: Record<string, unknown>;
  recentWins: string[];
  recentFailures: string[];
  recentProblems: string[];
  targets: { grammar: Array<Record<string, unknown>>; chunks: Array<Record<string, unknown>>; unavailable?: true };
  conferencePriorities: Record<string, unknown>;
  recentConversationMetrics: Array<Record<string, unknown>>;
  upcomingBoss: Record<string, unknown> | null;
  activeCheckpoint: LearningNoteView | null;
  recentNotes: LearningNoteView[];
  nextResumableAction: Record<string, unknown> | null;
};

/** Compact one-call coach context. Durable evidence and derived scores stay read-only here. */
export function compactLearningSnapshotFromWorkspace(
  workspace: LearnerWorkspace,
): CoachLearningSnapshot {
  const snapshot = workspace.snapshot;
  const phase = coachPhaseForDay(snapshot.day);
  const asOf = missionCutoffForDate(workspace.date);
  const snapshotData = snapshot as unknown as RecordLike;
  const skillState = compactSkillState(
    snapshot.skills as unknown as RecordLike,
    snapshotData.skillRecords,
    snapshotData.projectionDiagnostics,
  );
  const skillConfidence = Object.fromEntries(
    Object.entries(skillState).map(([skill, state]) => [skill, boundedNumber(state.confidence, 0, 1)]),
  );
  return {
    date: workspace.date,
    day: snapshot.day,
    plannedCalendarDay: snapshot.plannedCalendarDay,
    mission: {
      baselineStatus: snapshot.mission.baselineStatus,
      baselineDate: snapshot.mission.baselineDate,
      actualStudyDay: snapshot.mission.actualStudyDay,
      plannedCalendarDay: snapshot.mission.plannedCalendarDay,
      isDayZero: snapshot.mission.isDayZero,
      currentStudyDate: snapshot.mission.currentStudyDate,
      lastStudyDate: snapshot.mission.lastStudyDate,
      catchUpRequired: false,
    },
    daysRemaining: snapshot.daysRemaining,
    phase: phase.id,
    phaseFocus: phase.focus,
    readiness: snapshot.readinessKnown === true ? snapshot.readiness : null,
    readinessKnown: snapshot.readinessKnown === true,
    readinessConfidence: snapshot.readinessConfidence ?? 0,
    skills: Object.fromEntries(
      Object.entries(skillState).map(([skill, state]) => [skill, state.score]),
    ) as Record<string, number | null>,
    skillConfidence,
    skillState,
    weakest: [...snapshot.weakest],
    dueItems: snapshot.dueItems,
    fragileItems: Array.isArray(snapshot.fragileItems)
      ? snapshot.fragileItems.slice(0, 20).map((item) => ({ ...item }))
      : [],
    today: compactTodayPlan(snapshot, workspace.coaching.completedActivityIds),
    nextBestAction: compactAction(snapshot.nextBestAction),
    dueSummary: compactDueSummary(workspace, asOf),
    recentWins: snapshot.recentWins.slice(0, 5),
    recentFailures: snapshot.recentProblems.slice(0, 5),
    recentProblems: snapshot.recentProblems.slice(0, 5),
    targets: compactTargets(workspace, asOf),
    conferencePriorities: compactConferencePriorities(workspace),
    recentConversationMetrics: compactConversationMetrics(workspace),
    upcomingBoss: compactUpcomingBoss(workspace, snapshot.day),
    activeCheckpoint: workspace.coaching.activeCheckpoint,
    recentNotes: workspace.coaching.notes,
    nextResumableAction: workspace.coaching.activeCheckpoint?.checkpoint
      ? {
        activity: workspace.coaching.activeCheckpoint.checkpoint.activity,
        nextAction: workspace.coaching.activeCheckpoint.checkpoint.nextAction,
        pendingItemIds: workspace.coaching.activeCheckpoint.checkpoint.pendingItemIds,
        introducedItemIds: workspace.coaching.activeCheckpoint.checkpoint.introducedItemIds,
        ...(workspace.coaching.activeCheckpoint.checkpoint.sessionId
          ? { sessionId: workspace.coaching.activeCheckpoint.checkpoint.sessionId }
          : {}),
      }
      : null,
  };
}

export async function getLearningSnapshot(
  uid: string,
  date = todayDateKey(),
  db?: Firestore,
): Promise<CoachLearningSnapshot> {
  const workspace = await getLearnerWorkspace(uid, date, db, { includeHistory: false });
  return compactLearningSnapshotFromWorkspace(workspace);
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

function scoreMap(value: AssessmentScores, allowEmpty = false): Record<string, number> {
  const scores: Record<string, number> = {};
  for (const key of ASSESSMENT_RUBRIC_KEYS) {
    const score = finiteNumber(value[key]);
    if (score !== undefined) {
      if (score < 0 || score > 100) throw new Error(`Invalid ${key}`);
      scores[key] = score;
    }
  }
  if (Object.keys(scores).length === 0 && !allowEmpty) throw new Error("Invalid assessment scores");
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
  const type = assessmentType(input.type);
  // A score-free baseline is an explicit Day 0 completion marker. It never
  // creates evidence or derived scores; non-baseline assessments still need
  // at least one observable rubric score.
  const scores = scoreMap(input.scores, type === AssessmentType.BASELINE);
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
  const effectiveTimestamp = existingAssessment.exists
    ? isoValue((existingAssessment.data() as RecordLike | undefined)?.startedAt) ?? timestamp
    : timestamp;
  if (completedAt && Date.parse(completedAt) < Date.parse(effectiveTimestamp)) throw new Error("Invalid completedAt");
  const sessionChildKey = input.metrics ? deterministicSubkey(key, "session", 0) : undefined;
  // A stable burst ID may be attached to assessment evidence before the burst
  // is finalized. It is an auditable bounded reference, not a prerequisite.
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
    startedAt: Timestamp.fromDate(new Date(effectiveTimestamp)),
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
      source: "assessment",
      timestamp: effectiveTimestamp,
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
      source: "assessment",
      timestamp: effectiveTimestamp,
      sessionId,
      notes: `${bossBattle ? "boss battle" : "conversation assessment"}: ${type}; ${keyName}=${score}`,
    };
    const child = await recordEvidence(safeUid, evidenceInput, firestore);
    evidence.push(child);
    await markOperationChild(firestore, safeUid, key, operation, payloadHash, childKey);
  }

  const recordedAt = new Date().toISOString();
  const assessmentOverallScore = overallScore(scores);
  const assessmentData: RecordLike = {
    assessmentId,
    idempotencyKey: key,
    requestHash: payloadHash,
    type,
    missionDay: missionDayAt(effectiveTimestamp),
    startedAt: Timestamp.fromDate(new Date(effectiveTimestamp)),
    source: input.source,
    scores,
    evidenceIds: evidence.map((item) => item.evidenceId),
    ...(assessmentOverallScore !== undefined ? { overallScore: assessmentOverallScore } : {}),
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
    ...(assessmentOverallScore !== undefined ? { overallScore: assessmentOverallScore } : {}),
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

/**
 * Record up to 50 observable evidence events in one Firestore transaction.
 * Durable evidence, item cache updates, daily count, and retry envelope either
 * commit together or not at all; projection rebuild runs once after commit.
 */
export async function recordEvidenceBatch(
  uid: string,
  input: EvidenceBatchInput,
  db?: Firestore,
): Promise<EvidenceBatchResult> {
  const safeUid = assertUserUid(uid);
  safeSource(input.source);
  const key = safeId(input.idempotencyKey, "idempotency key");
  if (input.items.length < 1 || input.items.length > 50) throw new Error("Invalid evidence batch items");
  const timestamp = validateOccurredAt(input.timestamp);
  const sessionId = input.sessionId === undefined ? undefined : safeId(input.sessionId, "session ID");
  const items = input.items.map(evidenceBatchObservationView);
  const firestore = db ?? getFirebaseAdminDb();
  const operation = "record_evidence_batch";
  // Timestamp is server-owned and intentionally excluded from retry identity:
  // retry without caller-supplied time must resolve to original committed batch.
  const payloadHash = requestHash({
    operation,
    source: input.source,
    sessionId,
    items,
  });
  const existing = await inspectOperation(firestore, safeUid, key, operation, payloadHash);
  if (existing?.duplicate) {
    const duplicate = existing.envelope.result as unknown as EvidenceBatchResult | undefined;
    if (!duplicate) envelopeConflict("Idempotency record is incomplete");
    // A prior commit may have outlived its post-commit projection rebuild.
    await rebuildLearnerSummary(safeUid, firestore);
    return { ...duplicate, duplicate: true };
  }

  // Fast rejection before claiming idempotency. Transaction repeats this check
  // against the same snapshots so a missing item can never partially commit.
  await assertEvidenceBatchItemsExist(firestore, safeUid, items);
  // Evidence can be recorded before a stable micro-burst session is finalized.
  // Session IDs remain bounded references, but need not exist yet.

  const itemIds = [...new Set(
    items
      .map((item) => item.itemId)
      .filter((itemId): itemId is string => typeof itemId === "string"),
  )];
  const itemReferences = itemIds.map((itemId) => languageItemRef(firestore, safeUid, itemId));
  const progressReferences = itemIds.map((itemId) => itemProgressRef(firestore, safeUid, itemId));
  const evidenceDate = toMissionDate(timestamp);
  const evidenceDailyReference = dailyLogRef(firestore, safeUid, evidenceDate);
  const idempotencyReference = idempotencyRef(firestore, safeUid, key);
  const evidenceIds = items.map(() => randomUUID());
  const recordedAt = new Date().toISOString();
  const result = await firestore.runTransaction(async (transaction): Promise<EvidenceBatchResult> => {
    const snapshots = await transaction.getAll(
      idempotencyReference,
      ...itemReferences,
      ...progressReferences,
      evidenceDailyReference,
    );
    const existingIdempotency = snapshots[0]!;
    if (existingIdempotency.exists) {
      const envelope = readEnvelope(existingIdempotency.data(), operation, payloadHash);
      if (envelope.status === "completed" && envelope.result) {
        return { ...(envelope.result as unknown as EvidenceBatchResult), duplicate: true };
      }
      envelopeConflict("Idempotency record is incomplete");
    }

    const itemOffset = 1;
    const itemSnapshotById = new Map(itemIds.map((itemId, index) => [itemId, snapshots[itemOffset + index]!]))
    const progressOffset = itemOffset + itemIds.length;
    const progressSnapshotById = new Map(itemIds.map((itemId, index) => [itemId, snapshots[progressOffset + index]!]))
    const dailySnapshot = snapshots[progressOffset + itemIds.length]!;
    if ([...itemSnapshotById.values()].some((snapshot) => !snapshot.exists)) {
      throw new Error("Invalid itemId: learning item not found");
    }

    const progressByItem = new Map<string, ItemProgress | undefined>();
    for (const itemId of itemIds) {
      const snapshot = progressSnapshotById.get(itemId)!;
      progressByItem.set(
        itemId,
        snapshot.exists
          ? progressFromFirestore(snapshot.data() as RecordLike | undefined, itemId) as ItemProgress
          : undefined,
      );
    }

    const evidenceResults: RecordEvidenceResult[] = [];
    for (const [index, item] of items.entries()) {
      const itemId = typeof item.itemId === "string" ? item.itemId : undefined;
      const itemSessionId = typeof item.sessionId === "string" ? item.sessionId : sessionId;
      const evidenceResult = evidenceOutcomeFor({
        id: evidenceIds[index]!,
        type: item.type,
        ...(item.result ? { result: item.result } : {}),
        skill: item.skill,
        source: input.source,
        ...(item.errorCategory ? { errorCategory: item.errorCategory } : {}),
        createdAt: timestamp,
      });
      const evidence: EvidenceValue = {
        id: evidenceIds[index]!,
        type: item.type,
        ...(itemId ? { itemId } : {}),
        skill: item.skill,
        result: evidenceResult,
        ...(typeof item.confidence === "number" ? { confidence: item.confidence } : {}),
        ...(typeof item.latencyMs === "number" ? { latencyMs: item.latencyMs } : {}),
        ...(item.elicitation !== undefined ? { elicitation: item.elicitation } : {}),
        ...(item.supportLevel !== undefined ? { supportLevel: item.supportLevel } : {}),
        ...(item.context !== undefined ? { context: item.context } : {}),
        ...(item.selfCorrected !== undefined ? { selfCorrected: item.selfCorrected } : {}),
        ...(item.errorCategory !== undefined ? { errorCategory: item.errorCategory } : {}),
        ...(item.producedForm !== undefined ? { producedForm: item.producedForm } : {}),
        ...(item.targetForm !== undefined ? { targetForm: item.targetForm } : {}),
        ...(item.correctionLatencyMs !== undefined ? { correctionLatencyMs: item.correctionLatencyMs } : {}),
        source: input.source,
        ...(itemSessionId ? { sessionId: itemSessionId } : {}),
        ...(typeof item.notes === "string" ? { notes: item.notes } : {}),
        idempotencyKey: deterministicSubkey(key, "evidence", index),
        createdAt: timestamp,
      };
      const evidenceDocument = {
        evidenceId: evidence.id,
        idempotencyKey: evidence.idempotencyKey,
        type: evidence.type,
        result: evidence.result,
        skill: evidence.skill,
        source: evidence.source,
        timestamp: Timestamp.fromDate(new Date(timestamp)),
        createdAt: Timestamp.fromDate(new Date(recordedAt)),
        ...(itemId ? { itemId } : {}),
        ...(evidence.confidence !== undefined ? { confidence: evidence.confidence } : {}),
        ...(evidence.latencyMs !== undefined ? { latencyMs: evidence.latencyMs } : {}),
        ...(evidence.elicitation !== undefined ? { elicitation: evidence.elicitation } : {}),
        ...(evidence.supportLevel !== undefined ? { supportLevel: evidence.supportLevel } : {}),
        ...(evidence.context !== undefined ? { context: evidence.context } : {}),
        ...(evidence.selfCorrected !== undefined ? { selfCorrected: evidence.selfCorrected } : {}),
        ...(evidence.errorCategory !== undefined ? { errorCategory: evidence.errorCategory } : {}),
        ...(evidence.producedForm !== undefined ? { producedForm: evidence.producedForm } : {}),
        ...(evidence.targetForm !== undefined ? { targetForm: evidence.targetForm } : {}),
        ...(evidence.correctionLatencyMs !== undefined ? { correctionLatencyMs: evidence.correctionLatencyMs } : {}),
        ...(itemSessionId ? { sessionId: itemSessionId } : {}),
        ...(evidence.notes ? { notes: evidence.notes } : {}),
      } satisfies RecordLike;
      transaction.create(evidenceRef(firestore, safeUid, evidence.id), evidenceDocument);

      if (itemId) {
        const itemSnapshot = itemSnapshotById.get(itemId)!;
        const itemValue = learningItemFromFirestore(
          itemSnapshot.data() as RecordLike | undefined,
          itemId,
        );
        const currentProgress = progressByItem.get(itemId);
        const next = currentProgress
          ? applyEvidenceToProgress(currentProgress, evidence)
          : applyEvidenceToProgress(undefined, { ...evidence, itemId });
        if (next) {
          next.dueAt = scheduleInitialReview({
            item: itemValue,
            progress: next,
            asOf: timestamp,
            lastEvidence: evidence,
          }).dueAt;
          progressByItem.set(itemId, next);
        }
      }
      evidenceResults.push({
        duplicate: false,
        evidenceId: evidence.id,
        ...(itemId ? { itemId } : {}),
        itemProgressUpdated: Boolean(itemId),
        recordedAt,
      });
    }

    for (const itemId of itemIds) {
      const next = progressByItem.get(itemId);
      if (next) transaction.set(progressReferences[itemIds.indexOf(itemId)]!, progressForBatchFirestore(next), { merge: true });
    }

    const existingDailyData = dailySnapshot.exists
      ? dailySnapshot.data() as RecordLike | undefined
      : undefined;
    const existingMinutes = isRecord(existingDailyData?.minutesByStrand)
      ? existingDailyData.minutesByStrand
      : { input: 0, study: 0, output: 0, fluency: 0 };
    const existingSessionIds = Array.isArray(existingDailyData?.sessionIds)
      ? existingDailyData.sessionIds.filter((value): value is string => typeof value === "string")
      : [];
    transaction.set(evidenceDailyReference, {
      date: evidenceDate,
      missionDay: missionDayAt(timestamp),
      minutesByStrand: existingMinutes,
      sessionIds: existingSessionIds,
      evidenceCount: boundedInteger(existingDailyData?.evidenceCount, 0, 1_000_000) + items.length,
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    }, { merge: true });

    const batchResult: EvidenceBatchResult = {
      duplicate: false,
      idempotencyKey: key,
      evidence: evidenceResults,
      recordedAt,
    };
    transaction.create(idempotencyReference, {
      operation,
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result: batchResult,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return batchResult;
  });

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
  const claim = await claimOperation(firestore, safeUid, key, operation, payloadHash, timestamp);
  if (claim.duplicate) {
    const duplicate = claim.envelope.result as unknown as ReviewResultsResult | undefined;
    if (!duplicate) envelopeConflict("Idempotency record is incomplete");
    await rebuildLearnerSummary(safeUid, firestore);
    return { ...duplicate, duplicate: true };
  }
  const effectiveTimestamp = claim.envelope.timestamp ?? timestamp;
  const evidence: RecordEvidenceResult[] = [];
  try {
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
        timestamp: effectiveTimestamp,
        sessionId,
        notes: item.notes as string | undefined,
      }, firestore, { deferProjection: true });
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
  } catch (error) {
    // A child may have committed before a later child/root step failed. Repair
    // the derived cache once before surfacing the failure; retry remains safe.
    try {
      await rebuildLearnerSummary(safeUid, firestore);
    } catch {
      // Preserve the original operation error; the next idempotent retry heals.
    }
    throw error;
  }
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
