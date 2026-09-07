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
import { applyEvidenceToProgress, evidenceOutcomeFor } from "../../domain/mastery";
import {
  FOUR_STRANDS,
  FULL_DAY_TARGET_MINUTES,
  MINIMUM_DAY_TARGET_MINUTES,
  STRAND_MINIMUM_MINUTES,
  STRAND_TARGET_MINUTES,
} from "../../domain/constants";
import {
  addMissionDays,
  missionDateStartIso,
  missionDayAt,
  missionDayModelAt,
  toMissionDate,
  type MissionDayModel,
} from "../../domain/mission";
import {
  deriveLearnerSummary,
  deriveItemProgress,
  projectSessionMinutes,
  type LearnerProjectionInput,
} from "../../domain";
import { calculateConferenceReadiness } from "../../domain/readiness";
import { scheduleInitialReview } from "../../domain/review";
import {
  deriveProjectionDiagnostics,
  type ProjectionDiagnostics,
} from "../../domain/history";
import {
  createDailyCheckpoint,
  DailyCheckpointImmutableError,
} from "./checkpoints";
import {
  ALL_SKILLS,
  EvidenceContext,
  EvidenceElicitation,
  EvidenceErrorCategory,
  EvidenceResult,
  EvidenceType,
  FourStrand,
  SessionType,
  Skill,
  type Evidence,
  type EvidenceSupportLevel,
  type EvidenceResult as EvidenceResultType,
  type EvidenceType as EvidenceTypeValue,
  type ItemProgress,
  type LearningItem,
  type LearningSession,
  type LearnerSummary,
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
import {
  curriculumPlanFromFirestore,
  deriveCurrentDailyPlan,
  persistCurrentDailyPlan,
} from "./daily-plan";
import {
  assertRequestHash,
  requestHash,
  validateOccurredAt,
  RetryIntegrityConflictError,
} from "../../server/retry-integrity";
import {
  activityIdAliases,
  canonicalActivityId,
  getCompletedActivityIds,
  getRelevantLearningNotes,
  type LearningNoteView,
} from "./coaching-state";

export type FirestoreMap = Record<string, unknown>;

export type LearningSnapshot = {
  date: string;
  /** Actual one-based study day; 0 is the separate Day 0 baseline state. */
  day: number;
  /** Immutable calendar/milestone day (Aug 22 = 1) retained alongside `day`. */
  plannedCalendarDay: number;
  /** Explicit timeline makes baseline, skips, and catch-up policy inspectable. */
  mission: MissionDayModel;
  daysRemaining: number;
  readiness: number;
  readinessKnown?: boolean;
  readinessConfidence?: number;
  skills: SkillScores;
  skillRecords?: LearnerSummary["skillRecords"];
  weakest: SkillKey[];
  dueItems: number;
  dueItemIds?: string[];
  evidenceCount?: number;
  sessionCount?: number;
  recentProblems: string[];
  recentWins: string[];
  today: TodayPlan;
  /** Convenience aliases; canonical nesting remains `today.fullPlan/minimumPlan`. */
  fullPlan: TodayExecutionPlan;
  minimumPlan: TodayExecutionPlan;
  nextBestAction: FirestoreMap;
  momentum?: LearnerSummary["momentum"];
  productiveCounts?: LearnerSummary["productiveCounts"];
  fragileItems?: LearnerSummary["fragileItems"];
  /** Bounded durable coaching continuity, never an input to projections. */
  coaching?: {
    activeCheckpoint: LearningNoteView | null;
    recentNotes: LearningNoteView[];
  };
  updatedAt?: string;
  projectionDiagnostics?: ProjectionDiagnostics;
};

export type TodayPlanStrand = {
  strand: StrandKey;
  targetMinutes: number;
  minimumMinutes: number;
  completedMinutes: number;
  activity: FirestoreMap;
};

export type TodayExecutionPlan = FirestoreMap & {
  mode: "full" | "minimum";
  totalTargetMinutes: number;
  minimumDay?: boolean;
  focus: string[];
  activities: FirestoreMap[];
};

export type TodayPlan = {
  date: string;
  /** Actual one-based study day; 0 means a Day 0 baseline plan. */
  day: number;
  plannedCalendarDay: number;
  activeStudyDay: number;
  isDayZero: boolean;
  source: "firestore" | "baseline";
  focus: string[];
  targetMinutes: number;
  minimumMinutes: number;
  minutes: StrandMinutes;
  strands: TodayPlanStrand[];
  /** Both execution modes are server-derived; top-level fields remain full-day backcompat. */
  fullPlan: TodayExecutionPlan;
  minimumPlan: TodayExecutionPlan;
  /** Durable completion facts; they are intentionally independent of minutes. */
  completedActivityIds?: string[];
};

export type LearningSessionInput = {
  idempotencyKey: string;
  sessionId?: string;
  type: SessionTypeValue;
  strand: StrandKey;
  /** Audited write origins; MCP adapter still supplies chatgpt_mcp. */
  source: "pwa" | "chatgpt_mcp" | "assessment";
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
  /** Audited write origins; MCP adapter still supplies chatgpt_mcp. */
  source: "pwa" | "chatgpt_mcp" | "assessment";
  timestamp: string;
  sessionId?: string;
  notes?: string;
  /** Observable retrieval conditions; never caller-supplied derived state. */
  elicitation?: EvidenceElicitation;
  supportLevel?: EvidenceSupportLevel;
  context?: EvidenceContext;
  selfCorrected?: boolean;
  errorCategory?: EvidenceErrorCategory;
  producedForm?: string;
  targetForm?: string;
  correctionLatencyMs?: number;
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
  const records = summary && isRecord(summary.skillRecords) ? summary.skillRecords : {};
  const hasRecords = ALL_SKILLS.some(
    (skill) => isRecord(records[skill]) && records[skill].known === true,
  );
  const derivedSummary = summary?.version === 2;
  const hasScores = hasRecords || (!derivedSummary && ALL_SKILLS.some((skill) => scoreValue(raw[skill]) !== undefined));
  const scores = Object.fromEntries(
    ALL_SKILLS.map((skill) => [skill, scoreValue(records[skill]) ?? scoreValue(raw[skill]) ?? 0]),
  ) as unknown as SkillScores;
  return { scores, hasScores };
}

function missionDateFor(value: string): string | undefined {
  try {
    return toMissionDate(value);
  } catch {
    return undefined;
  }
}

/**
 * An explicit cutoff is a historical replay once it is behind the server
 * clock, even when it is still within today's Manila mission date. Historical
 * replays may repair cache-safe rows, but must not publish stale global state.
 */
function isHistoricalCutoff(asOf: string | undefined, serverNow: number): boolean {
  if (asOf === undefined) return false;
  const cutoff = Date.parse(asOf);
  return !Number.isNaN(cutoff) && cutoff < serverNow;
}

/** End of mission-local date, represented as instant; never host/UTC 23:59. */
function missionDateEndIso(date: string): string {
  const nextStart = Date.parse(missionDateStartIso(addMissionDays(date, 1)));
  return new Date(nextStart - 1).toISOString();
}

function minutesForStrand(log: FirestoreMap | null, strand: StrandKey): number {
  if (!log) return 0;
  const nested = isRecord(log.minutesByStrand) ? log.minutesByStrand[strand] : undefined;
  const direct = log[strand];
  const directMinutes = isRecord(direct) ? direct.minutes : direct;
  return boundedInteger(nested ?? directMinutes, 0, 1_440);
}

function activityForStrand(
  plan: FirestoreMap | null,
  strand: StrandKey,
  completedActivityIds: ReadonlySet<string> = new Set(),
  completedMinutes = 0,
): FirestoreMap {
  const activities = plan && Array.isArray(plan.activities) ? plan.activities : [];
  const stored = activities.find((activity) => isRecord(activity) && activity.strand === strand);
  const activity: FirestoreMap = {
    ...BASELINE_ACTIVITIES[strand],
    ...(isRecord(stored) ? stored : {}),
    strand,
    targetMinutes: STRAND_TARGET_MINUTES[strand],
    minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
  };
  const activityId = typeof activity.id === "string" ? activity.id : undefined;
  const markedComplete = activityId !== undefined && completionMatchesActivity(activityId, completedActivityIds);
  const status = markedComplete || completedMinutes >= STRAND_TARGET_MINUTES[strand]
    ? "completed"
    : completedMinutes > 0
      ? "in_progress"
      : activity.status;
  return {
    ...activity,
    ...(status ? { status } : {}),
  };
}

function normalizeExecutionActivity(
  value: unknown,
  strand: StrandKey,
  mode: "full" | "minimum",
): FirestoreMap {
  const source = isRecord(value) ? value : BASELINE_ACTIVITIES[strand];
  const sourceId = typeof source.id === "string" ? source.id : `baseline-${strand}`;
  return {
    ...BASELINE_ACTIVITIES[strand],
    ...source,
    id: mode === "minimum" && !sourceId.startsWith("minimum-")
      ? `minimum-${strand}-${sourceId}`
      : sourceId,
    strand,
    targetMinutes: mode === "minimum" ? STRAND_MINIMUM_MINUTES[strand] : STRAND_TARGET_MINUTES[strand],
    minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    ...(mode === "minimum" ? {
      signals: [...new Set([
        ...(Array.isArray(source.signals) ? source.signals.filter((entry): entry is string => typeof entry === "string") : []),
        "minimum-day",
      ])],
    } : {}),
  };
}

function completionMatchesActivity(
  activityId: unknown,
  completedActivityIds: ReadonlySet<string>,
): boolean {
  if (typeof activityId !== "string") return false;
  if (completedActivityIds.has(activityId)) return true;
  try {
    return activityIdAliases(activityId).some((alias) => completedActivityIds.has(alias));
  } catch {
    return false;
  }
}

function normalizeExecutionPlan(
  plan: FirestoreMap | null,
  mode: "full" | "minimum",
  fallback?: TodayExecutionPlan,
  completedActivityIds: ReadonlySet<string> = new Set(),
  completedMinutes: Partial<StrandMinutes> = {},
): TodayExecutionPlan {
  const nestedKey = mode === "full" ? "fullPlan" : "minimumPlan";
  const nested = plan && isRecord(plan[nestedKey]) ? plan[nestedKey] as FirestoreMap : undefined;
  const source = nested ?? (mode === "full" ? plan : fallback);
  const activities = source && Array.isArray(source.activities)
    ? source.activities
    : FOUR_STRANDS.map((strand) => BASELINE_ACTIVITIES[strand]);
  const normalizedActivities = FOUR_STRANDS.map((strand) => {
    const candidate = activities.find((activity) => isRecord(activity) && activity.strand === strand);
    const normalized = normalizeExecutionActivity(candidate, strand, mode);
    const targetMinutes = typeof normalized.targetMinutes === "number" ? normalized.targetMinutes : STRAND_TARGET_MINUTES[strand];
    const complete = completionMatchesActivity(normalized.id, completedActivityIds) ||
      (completedMinutes[strand] ?? 0) >= targetMinutes;
    const inProgress = (completedMinutes[strand] ?? 0) > 0;
    return complete
      ? { ...normalized, status: "completed" }
      : inProgress
        ? { ...normalized, status: "in_progress" }
        : normalized;
  });
  return {
    ...(source ?? {}),
    mode,
    totalTargetMinutes: mode === "minimum" ? MINIMUM_DAY_TARGET_MINUTES : FULL_DAY_TARGET_MINUTES,
    ...(mode === "minimum" ? { minimumDay: true } : {}),
    focus: stringList(source?.focus ?? plan?.focus),
    activities: normalizedActivities,
  };
}

function normalizeTodayPlan(
  date: string,
  plan: FirestoreMap | null,
  log: FirestoreMap | null,
  mission: MissionDayModel,
  completedActivityIds: readonly string[] = [],
): TodayPlan {
  const minutes = Object.fromEntries(
    FOUR_STRANDS.map((strand) => [strand, minutesForStrand(log, strand)]),
  ) as unknown as StrandMinutes;
  // A completed diagnostic is Day 0, not a silently re-numbered Day 1. Until
  // there is an actual study date, expose only the baseline execution shape.
  const executionPlan = mission.isDayZero ? null : plan;
  const completed = new Set(completedActivityIds);
  const fullPlan = normalizeExecutionPlan(executionPlan, "full", undefined, completed, minutes);
  const minimumPlan = normalizeExecutionPlan(executionPlan, "minimum", fullPlan, completed, minutes);
  return {
    date,
    day: mission.actualStudyDay,
    plannedCalendarDay: mission.plannedCalendarDay,
    activeStudyDay: mission.actualStudyDay,
    isDayZero: mission.isDayZero,
    source: executionPlan ? "firestore" : "baseline",
    focus: fullPlan.focus,
    targetMinutes: FULL_DAY_TARGET_MINUTES,
    minimumMinutes: MINIMUM_DAY_TARGET_MINUTES,
    minutes,
    fullPlan,
    minimumPlan,
    ...(completedActivityIds.length > 0 ? { completedActivityIds: [...completedActivityIds] } : {}),
    strands: FOUR_STRANDS.map((strand) => ({
      strand,
      targetMinutes: STRAND_TARGET_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
      completedMinutes: minutes[strand],
      activity: activityForStrand(fullPlan, strand, completed, minutes[strand]),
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

function assertWriteSource(source: string): asserts source is "pwa" | "chatgpt_mcp" | "assessment" {
  if (source !== "pwa" && source !== "chatgpt_mcp" && source !== "assessment") {
    throw new Error("Invalid source");
  }
}

function assertEvidenceValues(input: EvidenceInput): void {
  assertWriteSource(input.source);
  if (!Object.values(Skill).includes(input.skill)) throw new Error("Invalid skill");
  if (!Object.values(EvidenceType).includes(input.type)) throw new Error("Invalid evidence type");
  if (input.result !== undefined && !Object.values(EvidenceResult).includes(input.result)) {
    throw new Error("Invalid evidence result");
  }
  const effectiveResult = evidenceOutcomeFor({
    id: "validation",
    type: input.type,
    source: input.source,
    createdAt: "1970-01-01T00:00:00.000Z",
    ...(input.result ? { result: input.result } : {}),
    ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
  });
  if (input.result !== undefined && input.result !== effectiveResult) {
    throw new Error("Invalid evidence result for type");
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

function idempotencyConflict(message = "Idempotency key payload conflict"): never {
  throw new RetryIntegrityConflictError(message);
}

function progressForFirestore(progress: ItemProgress): FirestoreMap {
  const result = progressToFirestore(progress) as FirestoreMap;
  for (const field of ["createdAt", "updatedAt", "dueAt", "lastEvidenceAt", "lastSuccessfulAt", "lastFailureAt"] as const) {
    if (typeof result[field] === "string") result[field] = parseTimestamp(result[field] as string);
    if (result[field] === undefined) delete result[field];
  }
  return result;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function evidenceFromFirestore(data: FirestoreMap): Evidence | null {
  const id = stringValue(data.evidenceId);
  const type = data.type;
  const source = data.source;
  const createdAt = stringValue(data.timestamp) ?? stringValue(data.createdAt);
  if (
    !id ||
    typeof type !== "string" ||
    !Object.values(EvidenceType).includes(type as EvidenceTypeValue) ||
    typeof source !== "string" ||
    !createdAt
  ) {
    return null;
  }
  const evidence: Evidence = {
    id,
    type: type as EvidenceTypeValue,
    source: source as Evidence["source"],
    createdAt,
    ...(stringValue(data.itemId) ? { itemId: stringValue(data.itemId) } : {}),
    ...(stringValue(data.skill) ? { skill: data.skill as SkillKey } : {}),
    ...(stringValue(data.result) ? { result: data.result as EvidenceResultType } : {}),
    ...(typeof data.confidence === "number" ? { confidence: data.confidence } : {}),
    ...(typeof data.latencyMs === "number" ? { latencyMs: data.latencyMs } : {}),
    ...(stringValue(data.sessionId) ? { sessionId: stringValue(data.sessionId) } : {}),
    ...(stringValue(data.notes) ? { notes: stringValue(data.notes) } : {}),
    ...(stringValue(data.idempotencyKey) ? { idempotencyKey: stringValue(data.idempotencyKey) } : {}),
    ...(typeof data.elicitation === "string" && Object.values(EvidenceElicitation).includes(data.elicitation as EvidenceElicitation)
      ? { elicitation: data.elicitation as EvidenceElicitation }
      : {}),
    ...(typeof data.supportLevel === "number" && Number.isInteger(data.supportLevel) && data.supportLevel >= 0 && data.supportLevel <= 3
      ? { supportLevel: data.supportLevel as EvidenceSupportLevel }
      : {}),
    ...(typeof data.context === "string" && Object.values(EvidenceContext).includes(data.context as EvidenceContext)
      ? { context: data.context as EvidenceContext }
      : {}),
    ...(typeof data.selfCorrected === "boolean" ? { selfCorrected: data.selfCorrected } : {}),
    ...(typeof data.errorCategory === "string" && Object.values(EvidenceErrorCategory).includes(data.errorCategory as EvidenceErrorCategory)
      ? { errorCategory: data.errorCategory as EvidenceErrorCategory }
      : {}),
    ...(typeof data.producedForm === "string" ? { producedForm: data.producedForm } : {}),
    ...(typeof data.targetForm === "string" ? { targetForm: data.targetForm } : {}),
    ...(typeof data.correctionLatencyMs === "number" ? { correctionLatencyMs: data.correctionLatencyMs } : {}),
  };
  return evidence;
}

function sessionFromFirestore(data: FirestoreMap): LearningSession | null {
  const id = stringValue(data.sessionId);
  const type = data.type;
  const source = data.source;
  const startedAt = stringValue(data.timestamp) ?? stringValue(data.createdAt);
  const endedAt = stringValue(data.endedAt);
  const strand = stringValue(data.strand);
  const durationSec = typeof data.durationSec === "number" ? data.durationSec : 0;
  const isCoachingSession = data.coachingSession === true || data.sessionKind === "coaching";
  // An open coaching session is a timer, not a completed learning event. It
  // must not increment session counts or strand minutes until finish commits.
  if (isCoachingSession && data.status === "active") return null;
  if (!id || typeof type !== "string" || typeof source !== "string" || !startedAt || (durationSec <= 0 && !isCoachingSession)) {
    return null;
  }
  const nestedMetrics = isRecord(data.metrics) ? data.metrics : {};
  const metricNumber = (key: string): number | undefined =>
    typeof data[key] === "number"
      ? data[key] as number
      : typeof nestedMetrics[key] === "number"
        ? nestedMetrics[key] as number
        : undefined;
  const metricStrings = (key: string): string[] | undefined =>
    Array.isArray(data[key]) ? stringArray(data[key])
      : Array.isArray(nestedMetrics[key]) ? stringArray(nestedMetrics[key])
        : undefined;
  const continuousKoreanSeconds = metricNumber("continuousKoreanSeconds") ?? metricNumber("continuousKoreanSec");
  const clausesObserved = metricNumber("clausesObserved") ?? metricNumber("clauses");
  const metrics = {
    durationSec,
    ...(metricNumber("koreanRatio") !== undefined ? { koreanRatio: metricNumber("koreanRatio") } : {}),
    ...(metricNumber("englishEscapes") !== undefined ? { englishEscapes: metricNumber("englishEscapes") } : {}),
    ...(metricNumber("repairAttempts") !== undefined ? { repairAttempts: metricNumber("repairAttempts") } : {}),
    ...(metricNumber("successfulRepairs") !== undefined ? { successfulRepairs: metricNumber("successfulRepairs") } : {}),
    ...(metricNumber("newItemsEncountered") !== undefined ? { newItemsEncountered: metricNumber("newItemsEncountered") } : {}),
    ...(metricNumber("productiveItemsObserved") !== undefined ? { productiveItemsObserved: metricNumber("productiveItemsObserved") } : {}),
    ...(metricNumber("responseLatencyMs") !== undefined ? { responseLatencyMs: metricNumber("responseLatencyMs") } : {}),
    ...(metricNumber("comprehensionSuccesses") !== undefined ? { comprehensionSuccesses: metricNumber("comprehensionSuccesses") } : {}),
    ...(metricNumber("comprehensionAttempts") !== undefined ? { comprehensionAttempts: metricNumber("comprehensionAttempts") } : {}),
    ...(metricNumber("selfCorrections") !== undefined ? { selfCorrections: metricNumber("selfCorrections") } : {}),
    ...(continuousKoreanSeconds !== undefined
      ? { continuousKoreanSeconds }
      : {}),
    ...(clausesObserved !== undefined
      ? { clausesObserved }
      : {}),
    ...(metricStrings("weakGrammar") ? { weakGrammar: metricStrings("weakGrammar") } : {}),
    ...(metricStrings("strengths") ? { strengths: metricStrings("strengths") } : {}),
    ...(isRecord(data.strandSeconds) ? { strandSeconds: data.strandSeconds } : {}),
  };
  return {
    id,
    type: type as LearningSession["type"],
    source: source as LearningSession["source"],
    startedAt,
    metrics,
    ...(strand ? { strand: strand as StrandKey } : {}),
    ...(stringValue(data.scenarioId) || stringValue(data.scenario)
      ? { scenarioId: stringValue(data.scenarioId) ?? stringValue(data.scenario) }
      : {}),
    ...(stringValue(data.activityId) ? { activityId: stringValue(data.activityId) } : {}),
    ...(stringValue(data.topic) ? { topic: stringValue(data.topic) } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(stringValue(data.notes) ? { notes: stringValue(data.notes) } : {}),
  };
}

type StoredDailyLog = {
  date: string;
  missionDay: number;
  minutesByStrand: StrandMinutes;
  sessionIds?: string[];
  evidenceCount?: number;
  completed?: boolean;
  updatedAt?: string;
};

function dailyLogFromFirestore(data: FirestoreMap): StoredDailyLog | null {
  const date = stringValue(data.date);
  if (!date) return null;
  const nested = isRecord(data.minutesByStrand) ? data.minutesByStrand : {};
  const minutesByStrand = Object.fromEntries(
    FOUR_STRANDS.map((strand) => [strand, boundedInteger(nested[strand], 0, 1_440)]),
  ) as unknown as StrandMinutes;
  return {
    date,
    missionDay: boundedInteger(data.missionDay, 0, 40),
    minutesByStrand,
    sessionIds: stringArray(data.sessionIds),
    evidenceCount: boundedInteger(data.evidenceCount, 0, 1_000_000),
    completed: data.completed === true,
    ...(stringValue(data.updatedAt) ? { updatedAt: stringValue(data.updatedAt) } : {}),
  };
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
    .join(",")}}`;
}

function sameFirestoreValue(left: unknown, right: unknown): boolean {
  return stableJson(serializeFirestoreValue(left)) === stableJson(serializeFirestoreValue(right));
}

async function readProjectionInput(
  firestore: Firestore,
  uid: string,
  asOf?: string,
): Promise<LearnerProjectionInput & {
  progress: ItemProgress[];
  evidence: Evidence[];
  sessions: LearningSession[];
  items: LearningItem[];
  /** Completed baseline assessments are Day 0, never implicit study days. */
  baselineDates: string[];
  baselineEvidenceIds: string[];
  baselineSessionIds: string[];
  /** Durable non-baseline practice dates used for actual-study-day numbering. */
  studyDates: string[];
  hasDurableActivity: boolean;
}> {
  const [
    evidenceSnapshots,
    sessionSnapshots,
    itemSnapshots,
    progressSnapshots,
    logSnapshots,
    assessmentSnapshots,
    activityCompletionSnapshots,
  ] = await Promise.all([
    userCollection(firestore, uid, "evidence").get(),
    userCollection(firestore, uid, "sessions").get(),
    userCollection(firestore, uid, "languageItems").get(),
    userCollection(firestore, uid, "itemProgress").get(),
    userCollection(firestore, uid, "dailyLogs").get(),
    userCollection(firestore, uid, "assessments").get(),
    userCollection(firestore, uid, "activityCompletions").get(),
  ]);
  const cutoff = Date.parse(asOf ?? new Date().toISOString());
  const atOrBeforeCutoff = (value: string): boolean => {
    const timestamp = Date.parse(value);
    return !Number.isNaN(timestamp) && timestamp <= cutoff;
  };
  const evidence = evidenceSnapshots.docs
    .map((snapshot) => evidenceFromFirestore(serializeFirestoreValue(snapshot.data()) as FirestoreMap))
    .filter((value): value is Evidence => value !== null)
    .filter((value) => atOrBeforeCutoff(value.createdAt))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const sessions = sessionSnapshots.docs
    .map((snapshot) => sessionFromFirestore(serializeFirestoreValue(snapshot.data()) as FirestoreMap))
    .filter((value): value is LearningSession => value !== null)
    .filter((value) => atOrBeforeCutoff(value.endedAt ?? value.startedAt))
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt) || left.id.localeCompare(right.id));
  const completedBaselines = assessmentSnapshots.docs
    .map((snapshot) => serializeFirestoreValue(snapshot.data()) as FirestoreMap)
    .filter((assessment) => assessment.type === "baseline" && assessment.status === "completed")
    .filter((assessment) => {
      const observedAt = stringValue(assessment.completedAt) ?? stringValue(assessment.startedAt);
      return observedAt !== undefined && atOrBeforeCutoff(observedAt);
    });
  const baselineDates = completedBaselines
    .map((assessment) => stringValue(assessment.completedAt) ?? stringValue(assessment.startedAt))
    .filter((timestamp): timestamp is string => timestamp !== undefined)
    .map(missionDateFor)
    .filter((date): date is string => date !== undefined)
    .sort();
  const baselineEvidenceIds = completedBaselines.flatMap((assessment) => stringArray(assessment.evidenceIds));
  const baselineSessionIds = completedBaselines
    .map((assessment) => stringValue(assessment.sessionId))
    .filter((session): session is string => session !== undefined);
  const baselineEvidenceIdSet = new Set(baselineEvidenceIds);
  const baselineSessionIdSet = new Set(baselineSessionIds);
  // A completion can be the only trustworthy fact from a short burst when
  // its duration is unavailable. It starts/resumes a study day, but remains
  // outside evidence, item progress, skill scoring, and minute aggregation.
  const activityCompletionDates = activityCompletionSnapshots.docs
    .map((snapshot) => serializeFirestoreValue(snapshot.data()) as FirestoreMap)
    .map((completion) => {
      const activityId = stringValue(completion.activityId);
      const occurredAt = stringValue(completion.timestamp) ?? stringValue(completion.createdAt);
      if (!activityId || !occurredAt || !atOrBeforeCutoff(occurredAt)) return undefined;
      try {
        canonicalActivityId(activityId);
        return missionDateFor(occurredAt);
      } catch {
        return undefined;
      }
    })
    .filter((date): date is string => date !== undefined);
  const studyDates = [
    ...sessions
      .filter((session) => !baselineSessionIdSet.has(session.id))
      .map((session) => missionDateFor(session.startedAt)),
    ...evidence
      .filter((event) => !baselineEvidenceIdSet.has(event.id))
      .filter((event) => !event.sessionId || !baselineSessionIdSet.has(event.sessionId))
      .map((event) => missionDateFor(event.createdAt)),
    ...activityCompletionDates,
  ]
    .filter((date): date is string => date !== undefined)
    .sort();
  const items = itemSnapshots.docs.map((snapshot) => {
    const data = serializeFirestoreValue(snapshot.data()) as FirestoreMap;
    return learningItemFromFirestore(data, snapshot.id);
  });
  const storedProgress = progressSnapshots.docs.map((snapshot) =>
    progressFromFirestore(
      serializeFirestoreValue(snapshot.data()) as FirestoreMap,
      snapshot.id,
    ) as ItemProgress,
  );
  const dailyLogs = logSnapshots.docs
    .map((snapshot) => dailyLogFromFirestore(serializeFirestoreValue(snapshot.data()) as FirestoreMap))
    .filter((value): value is NonNullable<ReturnType<typeof dailyLogFromFirestore>> => value !== null)
    .filter((log) => atOrBeforeCutoff(missionDateStartIso(log.date)))
    .filter((log) => !log.updatedAt || atOrBeforeCutoff(log.updatedAt))
    .map((log) => ({
      date: log.date,
      missionDay: log.missionDay,
      minutesByStrand: log.minutesByStrand,
      sessionIds: log.sessionIds,
      evidenceCount: log.evidenceCount,
      completed: log.completed,
      ...(log.updatedAt ? { updatedAt: log.updatedAt } : {}),
    }));
  // Default projection instant is server-now. Event labels describe occurred
  // time, not current clock; using latest label freezes due/day transitions.
  const durableAsOf = asOf ?? new Date().toISOString();

  return {
    sessions,
    evidence,
    items,
    itemProgress: storedProgress,
    dailyLogs,
    asOf: timestampString(durableAsOf),
    progress: storedProgress,
    baselineDates,
    baselineEvidenceIds: [...new Set(baselineEvidenceIds)].sort(),
    baselineSessionIds: [...new Set(baselineSessionIds)].sort(),
    studyDates: [...new Set(studyDates)],
    hasDurableActivity: evidenceSnapshots.size > 0 ||
      sessionSnapshots.size > 0 ||
      completedBaselines.length > 0 ||
      activityCompletionDates.length > 0,
  };
}

type ProjectionInput = Awaited<ReturnType<typeof readProjectionInput>>;

function missionTimelineForInput(input: {
  asOf: string;
  baselineDates: readonly string[];
  studyDates: readonly string[];
}): MissionDayModel {
  return missionDayModelAt({
    asOf: input.asOf,
    baselineDates: input.baselineDates,
    studyDates: input.studyDates,
  });
}

/** Day 0 is a diagnostic state; the first coaching plan remains Day 1. */
function planDayForMission(mission: MissionDayModel): number {
  return Math.max(1, mission.actualStudyDay);
}

function progressFromDurableEvidence(
  input: Pick<LearnerProjectionInput, "evidence" | "items">,
): ItemProgress[] {
  const itemMap = new Map((input.items ?? []).map((item) => [item.id, item]));
  const itemIds = [...new Set(
    input.evidence
      .map((event) => event.itemId)
      .filter((itemId): itemId is string => typeof itemId === "string"),
  )].sort();
  return itemIds.map((itemId) => {
    const events = input.evidence.filter((event) => event.itemId === itemId);
    const progress = deriveItemProgress(itemId, events);
    const orderedEvents = events
      .slice()
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt) || left.id.localeCompare(right.id));
    const firstEvidence = orderedEvents[0];
    const lastEvidence = orderedEvents.at(-1);
    // Match the transactional first-write shape so rebuilding unchanged
    // evidence does not rewrite an equivalent progress cache row.
    if (firstEvidence) progress.createdAt = firstEvidence.createdAt;
    const item = itemMap.get(itemId) ?? learningItemFromFirestore(undefined, itemId);
    if (lastEvidence) {
      const review = scheduleInitialReview({
        item,
        progress,
        asOf: lastEvidence.createdAt,
        lastEvidence,
      });
      progress.dueAt = review.dueAt;
    }
    return progress;
  });
}

type SessionStrandSeconds = Partial<Record<StrandKey, number>>;

function sessionStrandSeconds(session: LearningSession): SessionStrandSeconds | undefined {
  const metrics = session.metrics as (Record<string, unknown> | undefined);
  const breakdown = metrics?.strandSeconds;
  if (!isRecord(breakdown)) return undefined;
  const result: SessionStrandSeconds = {};
  for (const strand of FOUR_STRANDS) {
    const value = breakdown[strand];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0) result[strand] = value;
  }
  return Object.keys(result).length > 0 ? result : undefined;
}

/** Convert one authoritative session duration into whole minutes by strand. */
function projectSessionStrandMinutes(session: LearningSession): StrandMinutes {
  const durationSec = Math.max(0, Number(session.metrics?.durationSec ?? 0));
  const requested = sessionStrandSeconds(session);
  if (!requested) {
    const minutes = { input: 0, study: 0, output: 0, fluency: 0 } as StrandMinutes;
    minutes[session.strand ?? FourStrand.OUTPUT] = projectSessionMinutes(durationSec);
    return minutes;
  }
  const rawTotal = FOUR_STRANDS.reduce((sum, strand) => sum + Math.max(0, requested[strand] ?? 0), 0);
  const scale = rawTotal > durationSec && rawTotal > 0 ? durationSec / rawTotal : 1;
  const seconds = Object.fromEntries(
    FOUR_STRANDS.map((strand) => [strand, Math.max(0, (requested[strand] ?? 0) * scale)]),
  ) as unknown as StrandMinutes;
  const minutes = Object.fromEntries(
    FOUR_STRANDS.map((strand) => [strand, Math.floor(seconds[strand] / 60)]),
  ) as unknown as StrandMinutes;
  const projectedTotal = projectSessionMinutes(durationSec);
  let remainder = Math.max(0, projectedTotal - FOUR_STRANDS.reduce((sum, strand) => sum + minutes[strand], 0));
  const preferred = session.strand ?? FourStrand.OUTPUT;
  const ranked = [...FOUR_STRANDS].sort((left, right) => {
    if (left === preferred) return -1;
    if (right === preferred) return 1;
    return (seconds[right] % 60) - (seconds[left] % 60) || left.localeCompare(right);
  });
  for (const strand of ranked) {
    if (remainder <= 0) break;
    minutes[strand] += 1;
    remainder -= 1;
  }
  return minutes;
}

function dailyLogsFromDurableActivity(
  input: Pick<LearnerProjectionInput, "sessions" | "evidence"> & {
    baselineEvidenceIds?: readonly string[];
    baselineSessionIds?: readonly string[];
  },
): Array<{
  date: string;
  missionDay: number;
  minutesByStrand: StrandMinutes;
  sessionIds: string[];
  evidenceCount: number;
  completed: boolean;
}> {
  const baselineEvidenceIds = new Set(input.baselineEvidenceIds ?? []);
  const baselineSessionIds = new Set(input.baselineSessionIds ?? []);
  const sessions = input.sessions.filter((session) => !baselineSessionIds.has(session.id));
  const evidence = input.evidence
    .filter((event) => !baselineEvidenceIds.has(event.id))
    .filter((event) => !event.sessionId || !baselineSessionIds.has(event.sessionId));
  const sessionByDate = new Map<string, LearningSession[]>();
  for (const session of sessions) {
    const date = toMissionDate(session.startedAt);
    const list = sessionByDate.get(date) ?? [];
    list.push(session);
    sessionByDate.set(date, list);
  }
  const evidenceCountByDate = new Map<string, number>();
  for (const event of evidence) {
    const date = toMissionDate(event.createdAt);
    evidenceCountByDate.set(date, (evidenceCountByDate.get(date) ?? 0) + 1);
  }
  const dates = new Set([...sessionByDate.keys(), ...evidenceCountByDate.keys()]);
  return [...dates].sort().map((date) => {
    const minutesByStrand: StrandMinutes = { input: 0, study: 0, output: 0, fluency: 0 };
    const sessionIds = new Set<string>();
    for (const session of sessionByDate.get(date) ?? []) {
      const sessionMinutes = projectSessionStrandMinutes(session);
      for (const strand of FOUR_STRANDS) minutesByStrand[strand] += sessionMinutes[strand];
      sessionIds.add(session.id);
    }
    const completed = FOUR_STRANDS.every(
      (strand) => minutesByStrand[strand] >= STRAND_TARGET_MINUTES[strand],
    );
    return {
      date,
      missionDay: missionDayAt(`${date}T12:00:00+08:00`),
      minutesByStrand,
      sessionIds: [...sessionIds].sort(),
      evidenceCount: evidenceCountByDate.get(date) ?? 0,
      completed,
    };
  });
}

async function persistDerivedProgress(
  firestore: Firestore,
  uid: string,
  input: LearnerProjectionInput & { progress: ItemProgress[] },
  derivedProgress: readonly ItemProgress[],
): Promise<void> {
  const cutoff = Date.parse(input.asOf);
  const isVisibleAtCutoff = (progress: ItemProgress): boolean => {
    if (!progress.lastEvidenceAt) return true;
    const timestamp = Date.parse(progress.lastEvidenceAt);
    return Number.isNaN(timestamp) || timestamp <= cutoff;
  };
  const visibleExistingIds = new Set(input.progress.filter(isVisibleAtCutoff).map((progress) => progress.itemId));
  const nextIds = new Set(derivedProgress.map((progress) => progress.itemId));
  const writes: Array<
    | { kind: "set"; progress: ItemProgress }
    | { kind: "delete"; itemId: string }
  > = [];
  const existingById = new Map(input.progress.map((progress) => [progress.itemId, progress]));
  for (const progress of derivedProgress) {
    const existing = existingById.get(progress.itemId);
    // Historical repair must not overwrite cache row whose latest durable
    // evidence lies after requested cutoff.
    if (existing && !isVisibleAtCutoff(existing)) continue;
    if (!existing || !sameFirestoreValue(progressForFirestore(existing), progressForFirestore(progress))) {
      writes.push({ kind: "set", progress });
    }
  }
  for (const itemId of visibleExistingIds) {
    if (!nextIds.has(itemId)) writes.push({ kind: "delete", itemId });
  }
  // Firestore caps a batch at 500 writes. Keep margin for future metadata.
  for (let offset = 0; offset < writes.length; offset += 450) {
    const currentBatch = firestore.batch();
    for (const write of writes.slice(offset, offset + 450)) {
      if (write.kind === "set") {
        currentBatch.set(
          itemProgressRef(firestore, uid, write.progress.itemId),
          progressForFirestore(write.progress),
        );
      } else {
        currentBatch.delete(itemProgressRef(firestore, uid, write.itemId));
      }
    }
    await currentBatch.commit();
  }
}

async function persistDerivedDailyLogs(
  firestore: Firestore,
  uid: string,
  existingLogs: readonly StoredDailyLog[],
  logs: readonly ReturnType<typeof dailyLogsFromDurableActivity>[number][],
  asOf: string,
): Promise<void> {
  const durableDates = new Set(logs.map((log) => log.date));
  const existingByDate = new Map(existingLogs.map((log) => [log.date, log]));
  const writes: Array<
    | { kind: "set"; log: ReturnType<typeof dailyLogsFromDurableActivity>[number] }
    | { kind: "delete"; date: string }
  > = logs
    .filter((log) => {
      const existing = existingByDate.get(log.date);
      if (!existing) return true;
      const existingUpdatedAt = existing.updatedAt ? Date.parse(existing.updatedAt) : Number.NaN;
      const cutoff = Date.parse(asOf);
      if (!Number.isNaN(existingUpdatedAt) && !Number.isNaN(cutoff) && existingUpdatedAt > cutoff) return false;
      return !sameFirestoreValue(
        {
          date: existing.date,
          missionDay: existing.missionDay,
          minutesByStrand: existing.minutesByStrand,
          sessionIds: existing.sessionIds ?? [],
          evidenceCount: existing.evidenceCount ?? 0,
          completed: existing.completed === true,
        },
        {
          date: log.date,
          missionDay: log.missionDay,
          minutesByStrand: log.minutesByStrand,
          sessionIds: log.sessionIds,
          evidenceCount: log.evidenceCount,
          completed: log.completed,
        },
      );
    })
    .map((log) => ({ kind: "set", log }));
  for (const existing of existingLogs) {
    if (!durableDates.has(existing.date)) {
      const existingUpdatedAt = existing.updatedAt ? Date.parse(existing.updatedAt) : Number.NaN;
      const cutoff = Date.parse(asOf);
      // Historical rebuilds must not delete a log written after their cutoff.
      if (
        Number.isNaN(existingUpdatedAt) ||
        Number.isNaN(cutoff) ||
        existingUpdatedAt <= cutoff
      ) writes.push({ kind: "delete", date: existing.date });
    }
  }

  // Firestore caps a batch at 500 writes. Keep margin for metadata additions.
  for (let offset = 0; offset < writes.length; offset += 450) {
    const batch = firestore.batch();
    for (const write of writes.slice(offset, offset + 450)) {
      if (write.kind === "set") {
        batch.set(dailyLogRef(firestore, uid, write.log.date), {
          ...write.log,
          updatedAt: Timestamp.fromDate(new Date(asOf)),
        }, { merge: true });
      } else {
        batch.delete(dailyLogRef(firestore, uid, write.date));
      }
    }
    await batch.commit();
  }
}

function summarySemanticValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(summarySemanticValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "updatedAt" && key !== "asOf")
      .map(([key, entry]) => [key, summarySemanticValue(entry)]),
  );
}

function summarySemanticallyEqual(left: FirestoreMap | null, right: FirestoreMap): boolean {
  return left !== null && stableJson(summarySemanticValue(left)) === stableJson(summarySemanticValue(right));
}

/**
 * Rebuild compact learner state from durable evidence and sessions.
 *
 * Summary and item progress are caches. Re-running with unchanged durable
 * inputs produces equivalent values and never increments counters.
 */
async function rebuildLearnerSummaryFromInput(
  uid: string,
  firestore: Firestore,
  input: ProjectionInput,
  historicalCutoff: boolean,
  completedActivityIds?: readonly string[],
): Promise<LearnerSummary> {
  const mission = missionTimelineForInput(input);
  const planDay = planDayForMission(mission);
  const derivedProgress = progressFromDurableEvidence(input);
  const derivedDailyLogs = dailyLogsFromDurableActivity(input);
  const summary = deriveLearnerSummary({
    ...input,
    itemProgress: derivedProgress,
    dailyLogs: derivedDailyLogs,
    missionDay: planDay,
  });
  const currentDate = toMissionDate(input.asOf);
  const [currentPlanSnapshot, existingSummarySnapshot] = await Promise.all([
    curriculumRef(firestore, uid, currentDate).get(),
    summaryRef(firestore, uid).get(),
  ]);
  const currentPlan = curriculumPlanFromFirestore(
    serializeSnapshotData(currentPlanSnapshot) ?? undefined,
    currentDate,
    planDay,
  );
  const projectionDiagnostics = deriveProjectionDiagnostics({
    skillRecords: summary.skillRecords,
    evidence: input.evidence,
    sessions: input.sessions,
    items: input.items,
    asOf: input.asOf,
  });
  // Historical replay is fully transient. Do not recreate any derived cache
  // from a truncated event stream; an unqualified current rebuild repairs all
  // cache rows from the complete durable stream.
  if (!historicalCutoff) {
    await persistDerivedProgress(firestore, uid, input, derivedProgress);
    await persistDerivedDailyLogs(firestore, uid, input.dailyLogs ?? [], derivedDailyLogs, input.asOf);
  }
  const summaryPayload = { ...summary, projectionDiagnostics };
  const existingSummary = serializeSnapshotData(existingSummarySnapshot);
  const existingSummaryDate = stringValue(existingSummary?.updatedAt);
  // A no-write mission-day rollover still needs a fresh server-time stamp.
  // Do not advance a historical explicit rebuild over the current summary.
  const currentServerDate = todayDateKey();
  const summaryTimestampStale = currentDate === currentServerDate && (
    !existingSummaryDate || missionDateFor(existingSummaryDate) !== currentDate
  );
  // An explicit past cutoff is a transient read/replay operation. It must
  // never publish a stale global summary; current repair calls omit asOf.
  if (!historicalCutoff && (!summarySemanticallyEqual(existingSummary, summaryPayload) || summaryTimestampStale)) {
    await summaryRef(firestore, uid).set(summaryPayload);
  }
  if (!historicalCutoff && !mission.isDayZero) {
    const planCompletedActivityIds = completedActivityIds ?? await getCompletedActivityIds(uid, currentDate, firestore);
    await persistCurrentDailyPlan(uid, firestore, {
      date: currentDate,
      asOf: input.asOf,
      basePlan: currentPlan,
      missionDay: planDay,
      skillRecords: summary.skillRecords,
      itemProgress: derivedProgress,
      items: input.items,
      dueItemIds: summary.dueItemIds,
      today: derivedDailyLogs.find((log) => log.date === currentDate)?.minutesByStrand,
      recentSessions: input.sessions,
      recentEvidence: input.evidence,
      completedActivityIds: planCompletedActivityIds,
    });
  }
  // Rebuild may replay an old event stream. Historical replay leaves all
  // derived caches and checkpoints untouched; only current rebuilds publish a
  // checkpoint and may revise today's record.
  if (!historicalCutoff) {
    try {
      await createDailyCheckpoint(uid, {
        date: currentDate,
        asOf: input.asOf,
        summary,
        dailyLog: derivedDailyLogs.find((log) => log.date === currentDate),
        sessions: input.sessions,
        evidence: input.evidence,
        items: input.items,
        diagnostics: projectionDiagnostics,
      }, firestore);
    } catch (error) {
      if (!(error instanceof DailyCheckpointImmutableError)) throw error;
    }
  }
  return summary;
}

/** Rebuild compact learner state from the complete durable evidence stream. */
export async function rebuildLearnerSummary(
  uid: string,
  db?: Firestore,
  asOf?: string,
): Promise<LearnerSummary> {
  assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const rebuildStartedAt = Date.now();
  const normalizedAsOf = asOf === undefined ? undefined : timestampString(asOf);
  const historicalCutoff = isHistoricalCutoff(normalizedAsOf, rebuildStartedAt);
  const input = await readProjectionInput(firestore, uid, normalizedAsOf);
  return rebuildLearnerSummaryFromInput(uid, firestore, input, historicalCutoff);
}

/** Explicit repair entry point for deleted/stale derived state. */
export async function rebuildDerivedState(
  uid: string,
  db?: Firestore,
  asOf?: string,
): Promise<LearnerSummary> {
  return rebuildLearnerSummary(uid, db, asOf);
}

export const rebuildSummary = rebuildLearnerSummary;

function learningSnapshotFromData(
  date: string,
  summaryData: FirestoreMap | null,
  planData: FirestoreMap | null,
  logData: FirestoreMap | null,
  mission: MissionDayModel,
  completedActivityIds: readonly string[] = [],
): LearningSnapshot {
  const today = normalizeTodayPlan(date, planData, logData, mission, completedActivityIds);
  const { scores, hasScores } = summarySkillScores(summaryData);
  const storedReadiness = scoreValue(summaryData?.readiness);
  const readiness = summaryData?.version === 2 && storedReadiness !== undefined
    ? storedReadiness
    : calculateConferenceReadiness(scores);
  const storedWeakest = stringList(summaryData?.weakest, 3).filter(
    (skill): skill is SkillKey => (ALL_SKILLS as readonly string[]).includes(skill),
  );
  const weakest = storedWeakest.length > 0
    ? storedWeakest
    : hasScores
      ? [...ALL_SKILLS].sort((left, right) => scores[left] - scores[right]).slice(0, 3)
      : [];
  const storedNextAction = summaryData?.nextBestAction;
  const planNextAction = planData?.nextBestAction;
  const derivedNextBestAction = isRecord(storedNextAction)
    ? storedNextAction
    : isRecord(planNextAction)
      ? planNextAction
      : today.strands.find(({ strand }) => strand === FourStrand.OUTPUT)!.activity;
  const nextBestAction = mission.isDayZero
    ? today.strands.find(({ strand }) => strand === FourStrand.OUTPUT)!.activity
    : derivedNextBestAction;
  const updatedAt = typeof summaryData?.updatedAt === "string" ? summaryData.updatedAt : undefined;
  const readinessKnown = summaryData?.readinessKnown === true || (!summaryData?.version && hasScores);
  const readinessConfidence = finiteNumber(summaryData?.readinessConfidence);
  const fragileItems = Array.isArray(summaryData?.fragileItems)
    ? summaryData.fragileItems.filter((value): value is Record<string, unknown> => isRecord(value)).slice(0, 20)
    : undefined;

  return {
    date,
    day: mission.actualStudyDay,
    plannedCalendarDay: mission.plannedCalendarDay,
    mission,
    daysRemaining: mission.daysRemaining,
    readiness,
    readinessKnown,
    ...(readinessConfidence !== undefined ? { readinessConfidence } : {}),
    skills: scores,
    ...(isRecord(summaryData?.skillRecords) ? { skillRecords: summaryData.skillRecords as LearnerSummary["skillRecords"] } : {}),
    weakest,
    dueItems: boundedInteger(summaryData?.dueItems, 0, 1_000_000),
    dueItemIds: stringList(summaryData?.dueItemIds, 1000),
    ...(finiteNumber(summaryData?.evidenceCount) !== undefined
      ? { evidenceCount: boundedInteger(summaryData?.evidenceCount, 0, 1_000_000) }
      : {}),
    ...(finiteNumber(summaryData?.sessionCount) !== undefined
      ? { sessionCount: boundedInteger(summaryData?.sessionCount, 0, 1_000_000) }
      : {}),
    recentProblems: stringList(summaryData?.recentProblems),
    recentWins: stringList(summaryData?.recentWins),
    today,
    fullPlan: today.fullPlan,
    minimumPlan: today.minimumPlan,
    nextBestAction,
    ...(isRecord(summaryData?.momentum)
      ? { momentum: summaryData.momentum as unknown as LearnerSummary["momentum"] }
      : {}),
    ...(isRecord(summaryData?.productiveCounts)
      ? { productiveCounts: summaryData.productiveCounts as unknown as LearnerSummary["productiveCounts"] }
      : {}),
    ...(fragileItems ? { fragileItems: fragileItems as unknown as NonNullable<LearnerSummary["fragileItems"]> } : {}),
    ...(Array.isArray(summaryData?.readinessBreakdown)
      ? { readinessBreakdown: summaryData.readinessBreakdown as LearnerSummary["readinessBreakdown"] }
      : {}),
    ...(isRecord(summaryData?.projectionDiagnostics)
      ? { projectionDiagnostics: summaryData.projectionDiagnostics as unknown as ProjectionDiagnostics }
      : {}),
    ...(updatedAt ? { updatedAt } : {}),
  };
}

async function readSnapshotData(
  firestore: Firestore,
  uid: string,
  date: string,
): Promise<{ summaryData: FirestoreMap | null; planData: FirestoreMap | null; logData: FirestoreMap | null }> {
  const [summary, plan, log] = await Promise.all([
    summaryRef(firestore, uid).get(),
    curriculumRef(firestore, uid, date).get(),
    dailyLogRef(firestore, uid, date).get(),
  ]);
  return {
    summaryData: serializeSnapshotData(summary),
    planData: serializeSnapshotData(plan),
    logData: serializeSnapshotData(log),
  };
}

async function currentProjectionNeedsRefresh(
  date: string,
  summaryData: FirestoreMap | null,
  planData: FirestoreMap | null,
  progress: readonly ItemProgress[],
): Promise<boolean> {
  if (!summaryData || summaryData.version !== 2) return true;
  if (!planData || planData.date !== date) return true;
  const summaryUpdatedAt = typeof summaryData.updatedAt === "string" ? summaryData.updatedAt : undefined;
  const planUpdatedAt = typeof planData.updatedAt === "string" ? planData.updatedAt : undefined;
  if (!summaryUpdatedAt || missionDateFor(summaryUpdatedAt) !== date) return true;
  if (!planUpdatedAt || missionDateFor(planUpdatedAt) !== date) return true;

  // Due state changes with the clock even when no durable write occurs. The
  // caller already loaded the complete progress projection, so compare it
  // directly instead of issuing a second due-item collection query.
  const now = Date.now();
  const dueIds = progress
    .filter((entry) => entry.dueAt !== undefined && Date.parse(entry.dueAt) <= now)
    .map((entry) => entry.itemId)
    .sort();
  const cachedDueIds = stringList(summaryData.dueItemIds, 1_000_000).sort();
  return dueIds.length !== boundedInteger(summaryData.dueItems, 0, 1_000_000) ||
    stableJson(dueIds) !== stableJson(cachedDueIds);
}

function planMatchesActiveStudyDay(planData: FirestoreMap | null, planDay: number): boolean {
  return planData !== null && boundedInteger(planData.missionDay, -1, 40, -1) === planDay;
}

async function getHistoricalLearningSnapshot(
  uid: string,
  date: string,
  firestore: Firestore,
): Promise<LearningSnapshot> {
  const asOf = missionDateEndIso(date);
  const input = await readProjectionInput(firestore, uid, asOf);
  const mission = missionTimelineForInput(input);
  const planDay = planDayForMission(mission);
  const stored = await readSnapshotData(firestore, uid, date);
  const completedActivityIds = await getCompletedActivityIds(uid, date, firestore);
  const storedSummaryDate = stringValue(stored.summaryData?.updatedAt);
  const storedSummaryIsForAnotherDate = Boolean(
    storedSummaryDate && missionDateFor(storedSummaryDate) !== date,
  );
  if (!input.hasDurableActivity && !storedSummaryIsForAnotherDate) {
    // No event stream means seeded/legacy summary is only available truth.
    // Keep this narrow fallback; once durable activity exists, derive cutoff
    // state below instead of mixing a current summary with a past plan.
    return learningSnapshotFromData(
      date,
      stored.summaryData,
      stored.planData,
      stored.logData,
      mission,
      completedActivityIds,
    );
  }

  const derivedProgress = progressFromDurableEvidence(input);
  const derivedDailyLogs = dailyLogsFromDurableActivity(input);
  const summary = deriveLearnerSummary({
    ...input,
    itemProgress: derivedProgress,
    dailyLogs: derivedDailyLogs,
    missionDay: planDay,
  });
  const storedPlan = curriculumPlanFromFirestore(
    stored.planData ?? undefined,
    date,
    planDay,
  );
  const storedPlanAt = storedPlan?.updatedAt ?? storedPlan?.generatedAt;
  const basePlan = storedPlan && (
    !storedPlanAt || Date.parse(storedPlanAt) <= Date.parse(asOf)
  ) ? storedPlan : undefined;
  const transientPlan = deriveCurrentDailyPlan({
    date,
    asOf,
    basePlan,
    missionDay: planDay,
    skillRecords: summary.skillRecords,
    itemProgress: derivedProgress,
    items: input.items,
    dueItems: summary.dueItems,
    dueItemIds: summary.dueItemIds,
    today: derivedDailyLogs.find((log) => log.date === date)?.minutesByStrand,
    recentDailyLogs: derivedDailyLogs,
    recentSessions: input.sessions,
    recentEvidence: input.evidence,
    completedActivityIds,
  });
  const derivedLog = derivedDailyLogs.find((log) => log.date === date);
  return learningSnapshotFromData(
    date,
    summary as unknown as FirestoreMap,
    transientPlan as unknown as FirestoreMap,
    derivedLog ? ({ ...derivedLog } as unknown as FirestoreMap) : null,
    mission,
    completedActivityIds,
  );
}

async function getLearningSnapshotInternal(
  uid: string,
  date: string,
  db: Firestore | undefined,
  includeCoaching: boolean,
): Promise<LearningSnapshot> {
  assertUserUid(uid);
  assertDateKey(date);
  const firestore = db ?? getFirebaseAdminDb();
  const currentDate = todayDateKey();
  if (date !== currentDate) return getHistoricalLearningSnapshot(uid, date, firestore);

  // Plans are indexed by actual practice, not merely the wall calendar. Read
  // the compact durable timeline before trusting a cached calendar-derived
  // plan so late starts and skipped dates do not silently move milestones.
  const input = await readProjectionInput(firestore, uid);
  const mission = missionTimelineForInput(input);
  const planDay = planDayForMission(mission);
  let current = await readSnapshotData(firestore, uid, date);
  const [projectionNeedsRefresh, completedActivityIds] = await Promise.all([
    currentProjectionNeedsRefresh(date, current.summaryData, current.planData, input.progress),
    getCompletedActivityIds(uid, date, firestore),
  ]);
  if (
    projectionNeedsRefresh ||
    (!mission.isDayZero && !planMatchesActiveStudyDay(current.planData, planDay))
  ) {
    await rebuildLearnerSummaryFromInput(uid, firestore, input, false, completedActivityIds);
    current = await readSnapshotData(firestore, uid, date);
  }
  const coaching = includeCoaching
    ? await getRelevantLearningNotes(uid, firestore)
    : { activeCheckpoint: null, notes: [] as LearningNoteView[] };
  const snapshot = learningSnapshotFromData(
    date,
    current.summaryData,
    current.planData,
    current.logData,
    mission,
    completedActivityIds,
  );
  return {
    ...snapshot,
    ...(includeCoaching
      ? { coaching: { activeCheckpoint: coaching.activeCheckpoint, recentNotes: coaching.notes } }
      : {}),
  };
}

export async function getLearningSnapshot(uid: string, date = todayDateKey(), db?: Firestore): Promise<LearningSnapshot> {
  return getLearningSnapshotInternal(uid, date, db, true);
}

export async function getTodayPlan(uid: string, date = todayDateKey(), db?: Firestore): Promise<TodayPlan> {
  return (await getLearningSnapshotInternal(uid, date, db, false)).today;
}

/**
 * Read the explicit Day 0 / actual-study-day timeline without changing any
 * derived state. Coach and milestone surfaces share this instead of doing
 * their own date-offset arithmetic.
 */
export async function getLearnerMissionDayModel(
  uid: string,
  asOf?: string,
  db?: Firestore,
): Promise<MissionDayModel> {
  assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const input = await readProjectionInput(
    firestore,
    uid,
    asOf === undefined ? undefined : timestampString(asOf),
  );
  return missionTimelineForInput(input);
}

export async function recordLearningSession(
  uid: string,
  input: LearningSessionInput,
  db?: Firestore,
): Promise<RecordSessionResult> {
  assertUserUid(uid);
  assertWriteSource(input.source);
  if (!Object.values(SessionType).includes(input.type)) throw new Error("Invalid session type");
  if (!Object.values(FourStrand).includes(input.strand)) throw new Error("Invalid strand");
  const firestore = db ?? getFirebaseAdminDb();
  const key = idempotencyKey(input.idempotencyKey);
  const requestedSessionId = sessionId(input.sessionId);
  const timestamp = validateOccurredAt(input.timestamp);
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
  const logDate = toMissionDate(timestamp);
  const projectedMinutes = projectSessionMinutes(durationSec);
  // `timestamp` is server-owned by public adapters; exclude it so a retry
  // stamped a few milliseconds later still resolves to the original result.
  const payloadHash = requestHash({
    operation: "record_learning_session",
    sessionId: requestedSessionId,
    type: input.type,
    strand: input.strand,
    source: input.source,
    durationSec,
    koreanRatio,
    englishEscapes,
    repairAttempts,
    successfulRepairs,
    newItemsEncountered,
    productiveItemsObserved,
    weakGrammar,
    strengths,
    topic: input.topic,
    scenario: input.scenario,
    notes: input.notes,
  });
  const idemRef = idempotencyRef(firestore, uid, key);
  const targetDailyRef = dailyLogRef(firestore, uid, logDate);

  const result = await firestore.runTransaction(async (transaction) => {
    const idemSnapshot = await transaction.get(idemRef);
    if (idemSnapshot.exists) {
      const data = idemSnapshot.data() as FirestoreMap | undefined;
      if (data?.operation !== "record_learning_session") idempotencyConflict();
      assertRequestHash(data?.requestHash, payloadHash);
      const result = operationResult<RecordSessionResult>(data, "record_learning_session");
      if (!result) idempotencyConflict("Idempotency record is incomplete");
      return { ...result, duplicate: true };
    }

    const resolvedSessionId = requestedSessionId ?? randomUUID();
    const targetRef = sessionRef(firestore, uid, resolvedSessionId);
    const existingSession = await transaction.get(targetRef);
    const existingDailyLog = await transaction.get(targetDailyRef);
    if (existingSession.exists) {
      const existing = existingSession.data() as FirestoreMap | undefined;
      if (existing?.idempotencyKey !== key) idempotencyConflict("Session ID already exists");
    }

    const existingDailyData = existingDailyLog.exists
      ? (existingDailyLog.data() as FirestoreMap | undefined)
      : undefined;
    const existingMinutes = isRecord(existingDailyData?.minutesByStrand)
      ? existingDailyData.minutesByStrand
      : {};
    const existingSessionIds = stringArray(existingDailyData?.sessionIds);
    const alreadyProjected = existingSessionIds.includes(resolvedSessionId);
    const minutesByStrand = Object.fromEntries(
      FOUR_STRANDS.map((strand) => [
        strand,
        boundedInteger(existingMinutes[strand], 0, 1_000_000) +
          (alreadyProjected || strand !== input.strand ? 0 : projectedMinutes),
      ]),
    ) as unknown as StrandMinutes;
    const nextSessionIds = alreadyProjected
      ? existingSessionIds
      : [...existingSessionIds, resolvedSessionId].sort();
    const allComplete = FOUR_STRANDS.every(
      (strand) => minutesByStrand[strand] >= STRAND_TARGET_MINUTES[strand],
    );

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
    transaction.set(targetDailyRef, {
      date: logDate,
      missionDay: missionDayAt(timestamp),
      minutesByStrand,
      sessionIds: nextSessionIds,
      completed: allComplete,
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    }, { merge: true });
    transaction.set(idemRef, {
      operation: "record_learning_session",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result: { sessionId: resolvedSessionId, recordedAt },
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return { duplicate: false, sessionId: resolvedSessionId, recordedAt };
  });
  await rebuildLearnerSummary(uid, firestore);
  return result;
}

export async function recordEvidence(
  uid: string,
  input: EvidenceInput,
  db?: Firestore,
  options?: { deferProjection?: boolean },
): Promise<RecordEvidenceResult> {
  assertUserUid(uid);
  assertEvidenceValues(input);
  const firestore = db ?? getFirebaseAdminDb();
  const key = idempotencyKey(input.idempotencyKey);
  const resolvedItemId = itemId(input.itemId);
  const resolvedSessionId = sessionId(input.sessionId);
  const timestamp = validateOccurredAt(input.timestamp);
  const timestampValue = parseTimestamp(timestamp);
  const result = evidenceOutcomeFor({
    id: "pending",
    type: input.type,
    source: input.source,
    createdAt: timestamp,
    ...(input.result ? { result: input.result } : {}),
    ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
  });
  if (input.confidence !== undefined) ratio(input.confidence, "confidence");
  if (input.latencyMs !== undefined) nonNegativeInteger(input.latencyMs, "latencyMs", 600_000);
  if (input.notes !== undefined && input.notes.length > 2_000) throw new Error("Invalid notes");
  // Same retry rule as sessions: server receipt time is not payload intent.
  const payloadHash = requestHash({
    operation: "record_evidence",
    itemId: resolvedItemId,
    skill: input.skill,
    type: input.type,
    result,
    confidence: input.confidence,
    latencyMs: input.latencyMs,
    elicitation: input.elicitation,
    supportLevel: input.supportLevel,
    context: input.context,
    selfCorrected: input.selfCorrected,
    errorCategory: input.errorCategory,
    producedForm: input.producedForm,
    targetForm: input.targetForm,
    correctionLatencyMs: input.correctionLatencyMs,
    source: input.source,
    sessionId: resolvedSessionId,
    notes: input.notes,
  });

  const dbEvidenceId = randomUUID();
  const idemRef = idempotencyRef(firestore, uid, key);
  const progressRef = resolvedItemId ? itemProgressRef(firestore, uid, resolvedItemId) : null;
  const languageItemDocumentRef = resolvedItemId ? languageItemRef(firestore, uid, resolvedItemId) : null;
  const evidenceDocumentRef = evidenceRef(firestore, uid, dbEvidenceId);
  const evidenceDate = toMissionDate(timestamp);
  const evidenceDailyRef = dailyLogRef(firestore, uid, evidenceDate);

  const recordResult = await firestore.runTransaction(async (transaction) => {
    const idemSnapshot = await transaction.get(idemRef);
    if (idemSnapshot.exists) {
      const data = idemSnapshot.data() as FirestoreMap | undefined;
      if (data?.operation !== "record_evidence") idempotencyConflict();
      assertRequestHash(data?.requestHash, payloadHash);
      const result = operationResult<RecordEvidenceResult>(data, "record_evidence");
      if (!result) idempotencyConflict("Idempotency record is incomplete");
      return { ...result, duplicate: true };
    }

    const existingProgress = progressRef ? await transaction.get(progressRef) : null;
    const languageItemSnapshot = languageItemDocumentRef ? await transaction.get(languageItemDocumentRef) : null;
    const existingEvidenceDaily = await transaction.get(evidenceDailyRef);
    if (resolvedItemId && !languageItemSnapshot?.exists) {
      throw new Error("Invalid itemId: learning item not found");
    }
    // Evidence may arrive while a micro-burst is still open. A validated
    // session ID is therefore a pending reference until its later finalization.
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
      elicitation: input.elicitation,
      supportLevel: input.supportLevel,
      context: input.context,
      selfCorrected: input.selfCorrected,
      errorCategory: input.errorCategory,
      producedForm: input.producedForm,
      targetForm: input.targetForm,
      correctionLatencyMs: input.correctionLatencyMs,
    };
    for (const field of [
      "itemId", "confidence", "latencyMs", "sessionId", "notes", "elicitation", "supportLevel", "context",
      "selfCorrected", "errorCategory", "producedForm", "targetForm", "correctionLatencyMs",
    ] as const) {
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
        elicitation: input.elicitation,
        supportLevel: input.supportLevel,
        context: input.context,
        selfCorrected: input.selfCorrected,
        errorCategory: input.errorCategory,
        producedForm: input.producedForm,
        targetForm: input.targetForm,
        correctionLatencyMs: input.correctionLatencyMs,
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
      const review = scheduleInitialReview({ item, progress: next, asOf: timestamp, lastEvidence: evidence });
      next.dueAt = review.dueAt;
      transaction.set(progressRef, progressForFirestore(next), { merge: true });
      itemProgressUpdated = true;
    }

    transaction.set(evidenceDocumentRef, evidenceData);
    const existingDailyData = existingEvidenceDaily.exists
      ? (existingEvidenceDaily.data() as FirestoreMap | undefined)
      : undefined;
    transaction.set(evidenceDailyRef, {
      date: evidenceDate,
      missionDay: missionDayAt(timestamp),
      minutesByStrand: isRecord(existingDailyData?.minutesByStrand)
        ? existingDailyData.minutesByStrand
        : { input: 0, study: 0, output: 0, fluency: 0 },
      sessionIds: stringArray(existingDailyData?.sessionIds),
      evidenceCount: boundedInteger(existingDailyData?.evidenceCount, 0, 1_000_000) + 1,
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    }, { merge: true });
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
      requestHash: payloadHash,
      status: "completed",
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
  if (!options?.deferProjection) await rebuildLearnerSummary(uid, firestore);
  return recordResult;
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
