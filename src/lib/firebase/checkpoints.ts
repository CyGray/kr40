import "server-only";

import { FieldPath, Timestamp, type Firestore } from "firebase-admin/firestore";

import {
  ALL_SKILLS,
  EvidenceResult,
  EvidenceSource,
  EvidenceType,
  FourStrand,
  SessionType,
  deriveItemProgress,
  deriveLearnerSummary,
  missionDayAt,
  scheduleInitialReview,
  toMissionDate,
  type DailyLog,
  type Evidence,
  type EvidenceMetadata,
  type ItemProgress,
  type LearningItem,
  type LearningSession,
  type LearnerSummary,
  type SkillKey,
  type StrandKey,
  type StrandMinutes,
} from "../../domain";
import {
  buildDailyLearnerCheckpoint,
  dailyCheckpointSemanticFingerprint,
  type DailyCheckpointProjectionInput,
  type DailyLearnerCheckpoint,
  type ProjectionDiagnostics,
} from "../../domain/history";
import { learningItemFromFirestore } from "./progress";
import { getFirebaseAdminDb } from "./admin";
import {
  assertDateKey,
  assertUserUid,
  checkpointRef,
  checkpointsCollection,
  todayDateKey,
} from "./paths";

export type FirestoreMap = Record<string, unknown>;

export interface CreateDailyCheckpointOptions {
  date?: string;
  asOf?: string;
  db?: Firestore;
  /** Rebuild supplies summary/input directly, avoiding a second projection. */
  summary?: LearnerSummary;
  dailyLog?: Pick<DailyLog, "minutesByStrand" | "completed">;
  sessions?: readonly LearningSession[];
  evidence?: readonly Evidence[];
  items?: readonly LearningItem[];
  minutes?: StrandMinutes;
  metrics?: DailyCheckpointProjectionInput["metrics"];
  diagnostics?: ProjectionDiagnostics;
  finalized?: boolean;
}

export interface HistoryQueryOptions {
  asOf?: string;
  endDate?: string;
  days?: number;
  db?: Firestore;
}

export interface ReadinessHistoryPoint {
  date: string;
  missionDay: number;
  readiness: number;
  score: number;
  readinessKnown: boolean;
  readinessConfidence: number;
  confidence: number;
  revision: number;
  finalized: boolean;
  updatedAt: string;
}

export interface SkillHistoryPoint {
  date: string;
  missionDay: number;
  skill: SkillKey;
  score: number | null;
  known: boolean;
  confidence: number;
  evidenceCount: number;
  revision: number;
  finalized: boolean;
  updatedAt: string;
}

export type SkillHistoryBySkill = Record<SkillKey, SkillHistoryPoint[]>;

export interface DailyCheckpointWriteResult extends DailyLearnerCheckpoint {
  checkpoint: DailyLearnerCheckpoint;
  created: boolean;
  updated: boolean;
  duplicate: boolean;
  status: "created" | "updated" | "unchanged";
}

export interface DailyCheckpointFinalizeResult extends DailyLearnerCheckpoint {
  checkpoint: DailyLearnerCheckpoint;
  duplicate: boolean;
}

export class DailyCheckpointImmutableError extends Error {
  readonly code = "daily_checkpoint_immutable";
  readonly date: string;

  constructor(date: string, reason: "finalized" | "past") {
    super(
      reason === "finalized"
        ? `Daily checkpoint ${date} is finalized and cannot be rewritten`
        : `Daily checkpoint ${date} is past and cannot be rewritten; create a new current-day checkpoint instead`,
    );
    this.name = "DailyCheckpointImmutableError";
    this.date = date;
  }
}

function isRecord(value: unknown): value is FirestoreMap {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function iso(value: unknown): string | undefined {
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  if (value instanceof Date) return value.toISOString();
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (isRecord(value) && typeof value.toDate === "function") {
    const date = value.toDate();
    if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  return undefined;
}

function serialize(value: unknown): unknown {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(serialize);
  if (isRecord(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, serialize(entry)]));
  }
  return value;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function numberValue(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function boundedInt(value: unknown, fallback = 0): number {
  return Math.max(0, Math.round(numberValue(value, fallback)));
}

function stringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function sourceValue(value: unknown): EvidenceSource {
  return Object.values(EvidenceSource).includes(value as EvidenceSource)
    ? value as EvidenceSource
    : EvidenceSource.SYSTEM;
}

function parseEvidence(data: FirestoreMap, fallbackId: string): Evidence | null {
  const id = stringValue(data.evidenceId) ?? fallbackId;
  const type = stringValue(data.type);
  const createdAt = iso(data.timestamp) ?? iso(data.createdAt);
  if (!type || !createdAt || !Object.values(EvidenceType).includes(type as EvidenceType)) return null;
  const skill = stringValue(data.skill);
  const metadata = isRecord(data.metadata)
    ? Object.fromEntries(
        Object.entries(data.metadata).filter(([, value]) =>
          value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean",
        ),
      ) as EvidenceMetadata
    : undefined;
  return {
    id,
    type: type as EvidenceType,
    source: sourceValue(data.source),
    createdAt,
    ...(stringValue(data.itemId) ? { itemId: stringValue(data.itemId) } : {}),
    ...(skill && (ALL_SKILLS as readonly string[]).includes(skill) ? { skill: skill as SkillKey } : {}),
    ...(Object.values(EvidenceResult).includes(data.result as EvidenceResult)
      ? { result: data.result as EvidenceResult }
      : {}),
    ...(typeof data.confidence === "number" ? { confidence: data.confidence } : {}),
    ...(typeof data.latencyMs === "number" ? { latencyMs: data.latencyMs } : {}),
    ...(stringValue(data.sessionId) ? { sessionId: stringValue(data.sessionId) } : {}),
    ...(stringValue(data.notes) ? { notes: stringValue(data.notes) } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

function parseSession(data: FirestoreMap, fallbackId: string): LearningSession | null {
  const id = stringValue(data.sessionId) ?? fallbackId;
  const type = stringValue(data.type);
  const startedAt = iso(data.timestamp) ?? iso(data.startedAt) ?? iso(data.createdAt);
  const endedAt = iso(data.endedAt);
  const isCoachingSession = data.coachingSession === true || data.sessionKind === "coaching";
  if (isCoachingSession && data.status === "active") return null;
  if (!type || !startedAt || !Object.values(SessionType).includes(type as SessionType)) return null;
  const strand = stringValue(data.strand);
  const metrics = {
    durationSec: boundedInt(data.durationSec),
    ...(typeof data.koreanRatio === "number" ? { koreanRatio: data.koreanRatio } : {}),
    ...(typeof data.englishEscapes === "number" ? { englishEscapes: data.englishEscapes } : {}),
    ...(typeof data.repairAttempts === "number" ? { repairAttempts: data.repairAttempts } : {}),
    ...(typeof data.successfulRepairs === "number" ? { successfulRepairs: data.successfulRepairs } : {}),
    ...(typeof data.newItemsEncountered === "number" ? { newItemsEncountered: data.newItemsEncountered } : {}),
    ...(typeof data.productiveItemsObserved === "number" ? { productiveItemsObserved: data.productiveItemsObserved } : {}),
    ...(typeof data.responseLatencyMs === "number" ? { responseLatencyMs: data.responseLatencyMs } : {}),
    ...(typeof data.comprehensionSuccesses === "number" ? { comprehensionSuccesses: data.comprehensionSuccesses } : {}),
    ...(typeof data.comprehensionAttempts === "number" ? { comprehensionAttempts: data.comprehensionAttempts } : {}),
    ...(Array.isArray(data.weakGrammar) ? { weakGrammar: stringArray(data.weakGrammar) } : {}),
    ...(Array.isArray(data.strengths) ? { strengths: stringArray(data.strengths) } : {}),
    ...(isRecord(data.strandSeconds) ? { strandSeconds: data.strandSeconds } : {}),
  };
  return {
    id,
    type: type as LearningSession["type"],
    source: sourceValue(data.source),
    startedAt,
    metrics,
    ...(strand && Object.values(FourStrand).includes(strand as StrandKey)
      ? { strand: strand as LearningSession["strand"] }
      : {}),
    ...(stringValue(data.scenarioId) || stringValue(data.scenario)
      ? { scenarioId: stringValue(data.scenarioId) ?? stringValue(data.scenario) }
      : {}),
    ...(stringValue(data.activityId) ? { activityId: stringValue(data.activityId) } : {}),
    ...(stringValue(data.topic) ? { topic: stringValue(data.topic) } : {}),
    ...(endedAt ? { endedAt } : {}),
    ...(stringValue(data.notes) ? { notes: stringValue(data.notes) } : {}),
  };
}

function asOfMillis(asOf: string): number {
  const value = Date.parse(asOf);
  if (Number.isNaN(value)) throw new Error("Invalid checkpoint asOf timestamp");
  return value;
}

function atOrBefore(value: string, asOf: string): boolean {
  return Date.parse(value) <= asOfMillis(asOf);
}

function projectSessionStrandMinutes(session: LearningSession): StrandMinutes {
  const strands = ["input", "study", "output", "fluency"] as const;
  const durationSec = Math.max(0, numberValue(session.metrics?.durationSec));
  const metrics = session.metrics as Record<string, unknown> | undefined;
  const breakdown = isRecord(metrics?.strandSeconds) ? metrics.strandSeconds : undefined;
  if (!breakdown) {
    const minutes = { input: 0, study: 0, output: 0, fluency: 0 } as StrandMinutes;
    const strand = session.strand ?? FourStrand.OUTPUT;
    minutes[strand] = durationSec > 0 ? Math.max(1, Math.round(durationSec / 60)) : 0;
    return minutes;
  }
  const seconds = Object.fromEntries(
    strands.map((strand) => [
      strand,
      Math.max(0, numberValue(breakdown[strand])),
    ]),
  ) as unknown as StrandMinutes;
  const rawTotal = Object.values(seconds).reduce((sum, value) => sum + value, 0);
  if (rawTotal > durationSec && rawTotal > 0) {
    const scale = durationSec / rawTotal;
    for (const strand of ["input", "study", "output", "fluency"] as const) seconds[strand] *= scale;
  }
  const minutes = Object.fromEntries(
    strands.map((strand) => [strand, Math.floor(seconds[strand] / 60)]),
  ) as unknown as StrandMinutes;
  let remainder = Math.max(0, (durationSec > 0 ? Math.max(1, Math.round(durationSec / 60)) : 0) - Object.values(minutes).reduce((sum, value) => sum + value, 0));
  const preferred = session.strand ?? FourStrand.OUTPUT;
  const ranked = (["input", "study", "output", "fluency"] as const).slice().sort((left, right) =>
    (left === preferred ? -1 : right === preferred ? 1 : 0) || (seconds[right] % 60) - (seconds[left] % 60) || left.localeCompare(right));
  for (const strand of ranked) {
    if (remainder <= 0) break;
    minutes[strand] += 1;
    remainder -= 1;
  }
  return minutes;
}

function dailyLogsFromActivity(
  sessions: readonly LearningSession[],
  evidence: readonly Evidence[],
): DailyLog[] {
  const dates = new Set<string>();
  for (const session of sessions) dates.add(toMissionDate(session.startedAt));
  for (const event of evidence) dates.add(toMissionDate(event.createdAt));
  return [...dates].sort().map((date) => {
    const minutesByStrand: StrandMinutes = { input: 0, study: 0, output: 0, fluency: 0 };
    const sessionIds = sessions
      .filter((session) => toMissionDate(session.startedAt) === date)
      .map((session) => {
        const sessionMinutes = projectSessionStrandMinutes(session);
        for (const strand of ["input", "study", "output", "fluency"] as const) {
          minutesByStrand[strand] += sessionMinutes[strand];
        }
        return session.id;
      })
      .sort();
    const evidenceCount = evidence.filter((event) => toMissionDate(event.createdAt) === date).length;
    return {
      date,
      missionDay: missionDayAt(`${date}T12:00:00+08:00`),
      minutesByStrand,
      sessionIds,
      evidenceCount,
      completed: false,
    };
  });
}

function deriveProgress(evidence: readonly Evidence[], items: readonly LearningItem[]): ItemProgress[] {
  const itemMap = new Map(items.map((item) => [item.id, item]));
  return [...new Set(evidence.map((event) => event.itemId).filter((id): id is string => Boolean(id)))].sort().map((itemId) => {
    const events = evidence.filter((event) => event.itemId === itemId);
    const progress = deriveItemProgress(itemId, events);
    const lastEvidence = events
      .slice()
      .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id))
      .at(-1);
    if (lastEvidence) {
      const item = itemMap.get(itemId) ?? learningItemFromFirestore(undefined, itemId);
      progress.dueAt = scheduleInitialReview({ item, progress, asOf: lastEvidence.createdAt, lastEvidence }).dueAt;
    }
    return progress;
  });
}

function fallbackMinutes(): StrandMinutes {
  return { input: 0, study: 0, output: 0, fluency: 0 };
}

function normalizeStoredSummary(
  value: FirestoreMap | undefined,
  asOf: string,
  items: readonly LearningItem[],
): LearnerSummary {
  const empty = deriveLearnerSummary({
    sessions: [],
    evidence: [],
    items,
    itemProgress: [],
    dailyLogs: [],
    asOf,
  });
  if (!value) return empty;
  return {
    ...empty,
    ...value,
    skills: isRecord(value.skills) ? { ...empty.skills, ...value.skills } : empty.skills,
    skillRecords: isRecord(value.skillRecords) ? value.skillRecords as LearnerSummary["skillRecords"] : empty.skillRecords,
    productiveCounts: isRecord(value.productiveCounts)
      ? value.productiveCounts as unknown as LearnerSummary["productiveCounts"]
      : empty.productiveCounts,
    momentum: isRecord(value.momentum) ? value.momentum as unknown as LearnerSummary["momentum"] : empty.momentum,
    dueItemIds: stringArray(value.dueItemIds),
    weakest: stringArray(value.weakest) as LearnerSummary["weakest"],
    nextBestAction: isRecord(value.nextBestAction)
      ? value.nextBestAction as unknown as LearnerSummary["nextBestAction"]
      : empty.nextBestAction,
    updatedAt: iso(value.updatedAt) ?? empty.updatedAt,
  } as LearnerSummary;
}

async function loadProjectionContext(
  firestore: Firestore,
  uid: string,
  date: string,
  asOf: string,
): Promise<{
  summary: LearnerSummary;
  dailyLog?: Pick<DailyLog, "minutesByStrand" | "completed">;
  sessions: LearningSession[];
  evidence: Evidence[];
  items: LearningItem[];
}> {
  const [summarySnapshot, evidenceSnapshot, sessionSnapshot, itemSnapshot] = await Promise.all([
    firestore.doc(`users/${uid}/state/summary`).get(),
    firestore.collection(`users/${uid}/evidence`).get(),
    firestore.collection(`users/${uid}/sessions`).get(),
    firestore.collection(`users/${uid}/languageItems`).get(),
  ]);
  const evidence = evidenceSnapshot.docs
    .map((doc) => parseEvidence(serialize(doc.data()) as FirestoreMap, doc.id))
    .filter((value): value is Evidence => value !== null)
    .filter((event) => atOrBefore(event.createdAt, asOf))
    .sort((left, right) => left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  const sessions = sessionSnapshot.docs
    .map((doc) => parseSession(serialize(doc.data()) as FirestoreMap, doc.id))
    .filter((value): value is LearningSession => value !== null)
    .filter((session) => atOrBefore(session.endedAt ?? session.startedAt, asOf))
    .sort((left, right) => left.startedAt.localeCompare(right.startedAt) || left.id.localeCompare(right.id));
  const items = itemSnapshot.docs.map((doc) => learningItemFromFirestore(serialize(doc.data()) as FirestoreMap, doc.id));
  const hadDurableActivity = evidenceSnapshot.size > 0 || sessionSnapshot.size > 0;
  const summaryData = serialize(summarySnapshot.data()) as FirestoreMap | undefined;
  const dailyLogs = dailyLogsFromActivity(sessions, evidence);
  const summary = hadDurableActivity
    ? deriveLearnerSummary({
        sessions,
        evidence,
        items,
        itemProgress: deriveProgress(evidence, items),
        dailyLogs,
        asOf,
      })
    : summaryData
      ? normalizeStoredSummary(summaryData, asOf, items)
      : deriveLearnerSummary({ sessions: [], evidence: [], items, itemProgress: [], dailyLogs: [], asOf });
  const derivedLog = dailyLogs.find((log) => log.date === date);
  const logMinutes = derivedLog?.minutesByStrand;
  const dailyLog = {
    minutesByStrand: {
      ...fallbackMinutes(),
      ...Object.fromEntries(Object.entries(logMinutes ?? {}).map(([key, value]) => [key, boundedInt(value)])),
    } as StrandMinutes,
    completed: derivedLog?.completed === true,
  };
  return { summary, dailyLog, sessions, evidence, items };
}

function normalizeAsOf(value: string | undefined, date: string): string {
  if (value) {
    const timestamp = new Date(value);
    if (Number.isNaN(timestamp.getTime())) throw new Error("Invalid checkpoint asOf timestamp");
    return timestamp.toISOString();
  }
  return new Date(`${date}T12:00:00+08:00`).toISOString();
}

function firestoreLike(value: unknown): value is Firestore {
  return isRecord(value) && typeof value.collection === "function" && typeof value.doc === "function";
}

function resolveCreateArgs(
  dateOrOptions: string | CreateDailyCheckpointOptions | undefined,
  asOfOrDb: string | Firestore | CreateDailyCheckpointOptions | undefined,
  dbArg: Firestore | undefined,
): { options: CreateDailyCheckpointOptions; firestore: Firestore; date: string; asOf: string } {
  const options: CreateDailyCheckpointOptions = typeof dateOrOptions === "string"
    ? isRecord(asOfOrDb) && !firestoreLike(asOfOrDb)
      ? { date: dateOrOptions, ...(asOfOrDb as CreateDailyCheckpointOptions) }
      : { date: dateOrOptions }
    : { ...(dateOrOptions ?? {}) };
  let firestore = options.db ?? dbArg;
  if (firestoreLike(asOfOrDb)) firestore = asOfOrDb;
  const date = assertDateKey(options.date ?? (options.asOf ? toMissionDate(options.asOf) : todayDateKey()));
  const rawAsOf = typeof asOfOrDb === "string" ? asOfOrDb : options.asOf;
  const asOf = normalizeAsOf(rawAsOf, date);
  return { options, firestore: firestore ?? getFirebaseAdminDb(), date, asOf };
}

function exposeResult(
  checkpoint: DailyLearnerCheckpoint,
  flags: Pick<DailyCheckpointWriteResult, "created" | "updated" | "duplicate" | "status">,
): DailyCheckpointWriteResult {
  return {
    ...checkpoint,
    checkpoint,
    ...flags,
  };
}

function checkpointToFirestore(checkpoint: DailyLearnerCheckpoint): FirestoreMap {
  return { ...checkpoint, minutesByStrand: { ...checkpoint.minutes } };
}

function checkpointFromFirestore(data: FirestoreMap, id?: string): DailyLearnerCheckpoint {
  const date = stringValue(data.date) ?? id ?? "";
  const minutesRaw = isRecord(data.minutes) ? data.minutes : isRecord(data.minutesByStrand) ? data.minutesByStrand : {};
  const minutes = {
    input: boundedInt(minutesRaw.input),
    study: boundedInt(minutesRaw.study),
    output: boundedInt(minutesRaw.output),
    fluency: boundedInt(minutesRaw.fluency),
  } as StrandMinutes;
  const asOf = iso(data.updatedAt) ?? new Date(0).toISOString();
  const checkpoint = {
    ...(data as unknown as DailyLearnerCheckpoint),
    date,
    missionDay: boundedInt(data.missionDay),
    readiness: numberValue(data.readiness),
    readinessKnown: data.readinessKnown === true,
    readinessConfidence: numberValue(data.readinessConfidence),
    minutes,
    minutesByStrand: { ...minutes },
    dueItems: boundedInt(data.dueItems),
    dueItemIds: stringArray(data.dueItemIds).sort(),
    revision: Math.max(1, boundedInt(data.revision, 1)),
    finalized: data.finalized === true,
    createdAt: iso(data.createdAt) ?? asOf,
    updatedAt: asOf,
  } as DailyLearnerCheckpoint;
  checkpoint.semanticFingerprint = stringValue(data.semanticFingerprint) ?? dailyCheckpointSemanticFingerprint(checkpoint);
  return checkpoint;
}

export function parseDailyCheckpoint(data: FirestoreMap, id?: string): DailyLearnerCheckpoint {
  return checkpointFromFirestore(data, id);
}

async function buildCandidate(
  firestore: Firestore,
  uid: string,
  date: string,
  asOf: string,
  options: CreateDailyCheckpointOptions,
): Promise<DailyLearnerCheckpoint> {
  const context = options.summary
    ? {
        summary: options.summary,
        dailyLog: options.dailyLog,
        sessions: [...(options.sessions ?? [])],
        evidence: [...(options.evidence ?? [])],
        items: [...(options.items ?? [])],
      }
    : await loadProjectionContext(firestore, uid, date, asOf);
  return buildDailyLearnerCheckpoint({
    date,
    asOf,
    summary: context.summary,
    dailyLog: context.dailyLog,
    sessions: context.sessions,
    evidence: context.evidence,
    items: context.items,
    minutes: options.minutes,
    metrics: options.metrics,
    diagnostics: options.diagnostics,
    finalized: options.finalized,
  });
}

/**
 * Create/update one checkpoint. Only current-day semantic changes revise an
 * existing document; historical/finalized changes throw explicitly.
 */
export async function createDailyCheckpoint(
  uid: string,
  date?: string,
  db?: Firestore,
): Promise<DailyCheckpointWriteResult>;
export async function createDailyCheckpoint(
  uid: string,
  date: string,
  asOf: string,
  db?: Firestore,
): Promise<DailyCheckpointWriteResult>;
export async function createDailyCheckpoint(
  uid: string,
  date: string,
  options: CreateDailyCheckpointOptions,
  db?: Firestore,
): Promise<DailyCheckpointWriteResult>;
export async function createDailyCheckpoint(
  uid: string,
  options?: CreateDailyCheckpointOptions,
  db?: Firestore,
): Promise<DailyCheckpointWriteResult>;
export async function createDailyCheckpoint(
  uid: string,
  dateOrOptions?: string | CreateDailyCheckpointOptions,
  asOfOrDb?: string | Firestore | CreateDailyCheckpointOptions,
  dbArg?: Firestore,
): Promise<DailyCheckpointWriteResult> {
  assertUserUid(uid);
  const { options, firestore, date, asOf } = resolveCreateArgs(dateOrOptions, asOfOrDb, dbArg);
  const candidate = await buildCandidate(firestore, uid, date, asOf, options);
  // Finalization follows server mission date, never caller's historical asOf.
  // Backfills are immutable immediately; only today's checkpoint can revise.
  const serverMissionDate = todayDateKey();
  if (serverMissionDate !== date) candidate.finalized = true;
  else if (options.finalized !== undefined) candidate.finalized = options.finalized;
  const ref = checkpointRef(firestore, uid, date);
  return firestore.runTransaction(async (transaction) => {
    const existingSnapshot = await transaction.get(ref);
    if (!existingSnapshot.exists) {
      transaction.set(ref, checkpointToFirestore(candidate));
      return exposeResult(candidate, { created: true, updated: false, duplicate: false, status: "created" });
    }
    const existing = checkpointFromFirestore(serialize(existingSnapshot.data()) as FirestoreMap, date);
    const existingFingerprint = existing.semanticFingerprint || dailyCheckpointSemanticFingerprint(existing);
    if (existingFingerprint === candidate.semanticFingerprint) {
      if (candidate.finalized && !existing.finalized) {
        const finalized = { ...existing, finalized: true, updatedAt: candidate.updatedAt };
        transaction.set(ref, checkpointToFirestore(finalized));
        return exposeResult(finalized, { created: false, updated: true, duplicate: false, status: "updated" });
      }
      return exposeResult(existing, { created: false, updated: false, duplicate: true, status: "unchanged" });
    }
    if (existing.finalized) throw new DailyCheckpointImmutableError(date, "finalized");
    if (serverMissionDate !== date) throw new DailyCheckpointImmutableError(date, "past");
    const updatedAt = Date.parse(candidate.updatedAt) >= Date.parse(existing.updatedAt)
      ? candidate.updatedAt
      : existing.updatedAt;
    const updated: DailyLearnerCheckpoint = {
      ...candidate,
      createdAt: existing.createdAt,
      updatedAt,
      revision: existing.revision + 1,
      finalized: false,
    };
    updated.semanticFingerprint = dailyCheckpointSemanticFingerprint(updated);
    transaction.set(ref, checkpointToFirestore(updated));
    return exposeResult(updated, { created: false, updated: true, duplicate: false, status: "updated" });
  });
}

export const upsertDailyCheckpoint = createDailyCheckpoint;

export async function finalizeDailyCheckpoint(
  uid: string,
  date: string,
  db?: Firestore,
  asOf?: string,
): Promise<DailyCheckpointFinalizeResult>;
export async function finalizeDailyCheckpoint(
  uid: string,
  date: string,
  asOf: string,
  db?: Firestore,
): Promise<DailyCheckpointFinalizeResult>;
export async function finalizeDailyCheckpoint(
  uid: string,
  date: string,
  dbOrAsOf?: Firestore | string,
  asOfOrDb?: string | Firestore,
): Promise<DailyCheckpointFinalizeResult> {
  assertUserUid(uid);
  assertDateKey(date);
  const firestore = firestoreLike(dbOrAsOf)
    ? dbOrAsOf
    : firestoreLike(asOfOrDb)
      ? asOfOrDb
      : getFirebaseAdminDb();
  const asOf = typeof dbOrAsOf === "string" ? dbOrAsOf : typeof asOfOrDb === "string" ? asOfOrDb : undefined;
  const updatedAt = normalizeAsOf(asOf, date);
  const ref = checkpointRef(firestore, uid, date);
  return firestore.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error(`Daily checkpoint ${date} not found`);
    const existing = checkpointFromFirestore(serialize(snapshot.data()) as FirestoreMap, date);
    if (existing.finalized) return { ...existing, checkpoint: existing, duplicate: true };
    const finalized = { ...existing, finalized: true, updatedAt };
    transaction.set(ref, checkpointToFirestore(finalized));
    return { ...finalized, checkpoint: finalized, duplicate: false };
  });
}

function resolveHistoryArgs(
  input: string | HistoryQueryOptions | undefined,
  dbArg: Firestore | undefined,
): { options: HistoryQueryOptions; firestore: Firestore; endDate: string; days: number } {
  const options: HistoryQueryOptions = typeof input === "string"
    ? (/^\d{4}-\d{2}-\d{2}$/.test(input) ? { endDate: input } : { asOf: input })
    : { ...(input ?? {}) };
  const firestore = options.db ?? dbArg ?? getFirebaseAdminDb();
  const endDate = assertDateKey(options.endDate ?? (options.asOf ? toMissionDate(options.asOf) : todayDateKey()));
  const days = options.days ?? 40;
  if (!Number.isInteger(days) || days < 1 || days > 40) throw new Error("History range must be between 1 and 40 days");
  return { options, firestore, endDate, days };
}

async function readHistoryCheckpoints(
  uid: string,
  input?: string | HistoryQueryOptions,
  dbArg?: Firestore,
): Promise<DailyLearnerCheckpoint[]> {
  assertUserUid(uid);
  const { firestore, endDate, days } = resolveHistoryArgs(input, dbArg);
  const startDate = new Date(`${endDate}T00:00:00.000Z`);
  startDate.setUTCDate(startDate.getUTCDate() - days + 1);
  const start = startDate.toISOString().slice(0, 10);
  const snapshot = await checkpointsCollection(firestore, uid)
    .where(FieldPath.documentId(), ">=", start)
    .where(FieldPath.documentId(), "<=", endDate)
    .get();
  return snapshot.docs
    .map((doc) => checkpointFromFirestore(serialize(doc.data()) as FirestoreMap, doc.id))
    .filter((checkpoint) => checkpoint.date >= start && checkpoint.date <= endDate)
    .sort((left, right) => left.date.localeCompare(right.date));
}

function copyCheckpoint(checkpoint: DailyLearnerCheckpoint): DailyLearnerCheckpoint {
  // Checkpoints contain JSON-compatible domain values. Clone before exposing
  // history so consumers cannot mutate adapter-owned nested arrays/records.
  return JSON.parse(JSON.stringify(checkpoint)) as DailyLearnerCheckpoint;
}

/** Return sparse, date-sorted checkpoint records; never synthesizes missing days. */
export async function getDailyCheckpointHistory(
  uid: string,
  input?: string | HistoryQueryOptions,
  db?: Firestore,
): Promise<DailyLearnerCheckpoint[]> {
  return (await readHistoryCheckpoints(uid, input, db)).map(copyCheckpoint);
}

export const getCheckpointHistory = getDailyCheckpointHistory;

export async function getReadinessHistory(
  uid: string,
  input?: string | HistoryQueryOptions,
  db?: Firestore,
): Promise<ReadinessHistoryPoint[]> {
  const checkpoints = await readHistoryCheckpoints(uid, input, db);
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

export async function getSkillHistory(
  uid: string,
  skill: SkillKey,
  input?: string | HistoryQueryOptions,
  db?: Firestore,
): Promise<SkillHistoryPoint[]>;
export async function getSkillHistory(
  uid: string,
  input?: string | HistoryQueryOptions,
  db?: Firestore,
): Promise<SkillHistoryBySkill>;
export async function getSkillHistory(
  uid: string,
  skillOrInput?: SkillKey | string | HistoryQueryOptions,
  inputOrDb?: string | HistoryQueryOptions | Firestore,
  dbArg?: Firestore,
): Promise<SkillHistoryPoint[] | SkillHistoryBySkill> {
  const isSkill = typeof skillOrInput === "string" && (ALL_SKILLS as readonly string[]).includes(skillOrInput);
  const skill = isSkill ? skillOrInput as SkillKey : undefined;
  const input = isSkill
    ? typeof inputOrDb === "object" && !firestoreLike(inputOrDb)
      ? inputOrDb as HistoryQueryOptions
      : typeof inputOrDb === "string" ? inputOrDb : undefined
    : skillOrInput as string | HistoryQueryOptions | undefined;
  const db = isSkill
    ? firestoreLike(inputOrDb) ? inputOrDb : dbArg
    : firestoreLike(inputOrDb) ? inputOrDb : dbArg;
  const checkpoints = await readHistoryCheckpoints(uid, input, db);
  const point = (checkpoint: DailyLearnerCheckpoint, target: SkillKey): SkillHistoryPoint => {
    const record = checkpoint.skillRecords[target];
    return {
      date: checkpoint.date,
      missionDay: checkpoint.missionDay,
      skill: target,
      score: record.score,
      known: record.known,
      confidence: record.confidence,
      evidenceCount: record.evidenceCount,
      revision: checkpoint.revision,
      finalized: checkpoint.finalized,
      updatedAt: checkpoint.updatedAt,
    };
  };
  if (skill) return checkpoints.map((checkpoint) => point(checkpoint, skill));
  return Object.fromEntries(ALL_SKILLS.map((target) => [target, checkpoints.map((checkpoint) => point(checkpoint, target))])) as SkillHistoryBySkill;
}

export const getReadinessTrend = getReadinessHistory;
export const getSkillTrend = getSkillHistory;
