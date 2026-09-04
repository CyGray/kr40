import "server-only";

import { createHash } from "node:crypto";
import { Timestamp, type Firestore } from "firebase-admin/firestore";

import {
  buildCoachingSessionPlan,
  buildListeningDrill,
  buildScenarioBundles,
  createFluencySprint,
  normalizeKoreanExposurePreference,
  recommendCoachingEnvelope,
  type CoachingEnvelope,
  type KoreanExposurePreference,
  type ListeningDrill,
  type ScenarioBundle,
} from "../../domain/coaching-modes";
import {
  EvidenceType,
  type EvidenceContext,
  type EvidenceElicitation,
  type EvidenceErrorCategory,
  type LearningItem,
  type LearningItemType,
  type SkillKey,
} from "../../domain/types";
import { getFirebaseAdminDb } from "./admin";
import {
  getActiveCoachingSession,
  getLearnerWorkspace,
  getLearningSnapshot as getCoachLearningSnapshot,
  recordEvidenceBatch,
  startCoachingSession,
  finishCoachingSession,
  type CoachSession,
  type CoachWriteSource,
  type CoachingSessionView,
  type EvidenceBatchObservationInput,
  type FinishCoachingSessionInput,
  type StartCoachingSessionInput,
} from "./coach-repository";
import {
  resolveCanonicalLanguageItem,
  upsertLanguageItems,
  type CanonicalLanguageItemQuery,
  type LanguageItemUpsert,
} from "./language-items";
import {
  assertDocumentId,
  assertUserUid,
  coachingDrillRef,
  coachingPreferenceRef,
  idempotencyRef,
  languageItemRef,
  sessionRef,
  userCollection,
} from "./paths";
import { learningItemFromFirestore } from "./progress";
import { assertRequestHash, requestHash } from "../../server/retry-integrity";

const MAX_CATALOG_ITEMS_FOR_COACHING = 500;
const MAX_TURN_OBSERVATIONS = 30;
const MAX_TURN_IDS_PER_SESSION = 120;

type RecordLike = Record<string, unknown>;

export type CoachingTurnItemInput = {
  itemId?: string;
  type?: LearningItemType;
  korean?: string;
  english?: string;
  aliases?: readonly string[];
  tags?: readonly string[];
  difficulty?: number;
  importance?: number;
  conferenceRelevance?: number;
};

export type CoachingTurnEvidenceInput = {
  skill?: SkillKey;
  type: EvidenceType;
  confidence?: number;
  latencyMs?: number;
  elicitation?: EvidenceElicitation;
  supportLevel?: 0 | 1 | 2 | 3;
  context?: EvidenceContext;
  selfCorrected?: boolean;
  errorCategory?: EvidenceErrorCategory;
  producedForm?: string;
  targetForm?: string;
  correctionLatencyMs?: number;
  notes?: string;
};

export type CoachingTurnMetrics = {
  koreanRatio?: number;
  englishEscapes?: number;
  responseLatencyMs?: number;
  continuousKoreanSec?: number;
  selfCorrections?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  clausesObserved?: number;
  productiveItemsObserved?: number;
};

export type RecordCoachingTurnInput = {
  idempotencyKey: string;
  sessionId: string;
  turnId: string;
  source: CoachWriteSource;
  timestamp: string;
  observations: readonly { item: CoachingTurnItemInput; evidence: CoachingTurnEvidenceInput }[];
  metrics?: CoachingTurnMetrics;
};

export type RecordCoachingTurnResult = {
  duplicate: boolean;
  sessionId: string;
  turnId: string;
  resolvedItemIds: string[];
  evidenceIds: string[];
  createdItemIds: string[];
  recordedAt: string;
  snapshot: Awaited<ReturnType<typeof getCoachLearningSnapshot>>;
};

export type CoachingPacket = {
  sessionId: string;
  missionDay: number;
  plannedCalendarDay: number;
  targetDurationSec: number;
  elapsedSec: number;
  remainingSec: number;
  state: string;
  phase?: string;
  focus: string;
  nextBestAction: Record<string, unknown>;
  activeCheckpoint: Record<string, unknown> | null;
  fragileItems: Array<Record<string, unknown>>;
  dueSummary: Record<string, unknown>;
  coachingEnvelope: CoachingEnvelope;
  scenarioBundles: ScenarioBundle[];
  fluencySprint: ReturnType<typeof createFluencySprint>;
  sessionPlan: ReturnType<typeof buildCoachingSessionPlan>;
  conferencePriorities: Record<string, unknown>;
  upcomingBoss: Record<string, unknown> | null;
};

export type StartLiveCoachingResult = Awaited<ReturnType<typeof startCoachingSession>> & {
  packet: CoachingPacket;
};

export type ListeningDrillResult = {
  drill: ListeningDrill;
  gistQuestion: string;
  detailQuestion: string;
  playback: {
    available: false;
    provider: "external_tts_required";
    instruction: string;
  };
};

export type ListeningAttemptInput = {
  idempotencyKey: string;
  drillId: string;
  sessionId?: string;
  phase: "gist" | "detail" | "shadowing";
  correct?: boolean;
  replayCount?: number;
  recognizedItemIds?: readonly string[];
  repairRequested?: boolean;
  shadowingResult?: "success" | "partial" | "failure";
  latencyMs?: number;
  notes?: string;
  source: CoachWriteSource;
  timestamp: string;
};

export type ListeningAttemptResult = {
  duplicate: boolean;
  drill: ListeningDrill;
  evidenceIds: string[];
  recordedAt: string;
  snapshot: Awaited<ReturnType<typeof getCoachLearningSnapshot>>;
};

function isRecord(value: unknown): value is RecordLike {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown, field: string, maximum: number): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  const result = value.trim();
  if (!result || result.length > maximum || /[\u0000-\u001f\u007f]/.test(result)) throw new Error(`Invalid ${field}`);
  return result;
}

function safeNumber(value: unknown, field: string, maximum: number): number | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > maximum) throw new Error(`Invalid ${field}`);
  return value;
}

function safeInteger(value: unknown, field: string, maximum: number): number | undefined {
  const result = safeNumber(value, field, maximum);
  if (result !== undefined && !Number.isInteger(result)) throw new Error(`Invalid ${field}`);
  return result;
}

function source(value: CoachWriteSource): CoachWriteSource {
  if (value !== "pwa" && value !== "chatgpt_mcp" && value !== "assessment") throw new Error("Invalid source");
  return value;
}

function childIdempotencyKey(root: string, suffix: string): string {
  const safeRoot = assertDocumentId(root, "idempotency key");
  const extension = `:${suffix}`;
  return `${safeRoot.slice(0, Math.max(1, 96 - extension.length))}${extension}`;
}

function iso(value: unknown): string | undefined {
  if (typeof value === "string" && !Number.isNaN(Date.parse(value))) return new Date(value).toISOString();
  if (isRecord(value) && typeof value.toDate === "function") {
    const date = value.toDate();
    if (date instanceof Date && !Number.isNaN(date.getTime())) return date.toISOString();
  }
  return undefined;
}

function stableDrillId(parts: RecordLike): string {
  const hash = createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 28);
  return `listening-${hash}`;
}

function normalizeTags(value: readonly string[] | undefined, type: LearningItemType): string[] {
  const defaultTags = type === "grammar"
    ? ["coaching", "mission", "grammar-core"]
    : ["coaching", "mission"];
  const entries = [...(value ?? []), ...defaultTags]
    .map((entry) => text(entry, "tags", 60))
    .filter((entry): entry is string => entry !== undefined);
  const unique = [...new Map(entries.map((entry) => [entry.normalize("NFKC").toLocaleLowerCase(), entry])).values()];
  return unique.slice(0, 20);
}

function materializeInlineItem(input: CoachingTurnItemInput): LanguageItemUpsert {
  if (!input.type || !input.korean) throw new Error("Inline coaching item requires type and korean");
  const korean = text(input.korean, "korean", 200)!;
  const aliases = (input.aliases ?? [])
    .map((entry) => text(entry, "aliases", 120))
    .filter((entry): entry is string => entry !== undefined)
    .slice(0, 12);
  // A minimal live turn may not know a reliable English gloss. Preserve that
  // fact instead of inventing a translation; later catalog enrichment can
  // replace this marker while the Korean identity stays stable.
  const english = text(input.english, "english", 400) ?? `[untranslated] ${korean}`;
  const difficulty = safeNumber(input.difficulty, "difficulty", 1) ?? 0.4;
  const importance = safeNumber(input.importance, "importance", 1) ?? 0.8;
  const conferenceRelevance = safeNumber(input.conferenceRelevance, "conferenceRelevance", 1) ?? 0.8;
  return {
    type: input.type,
    korean,
    english,
    aliases,
    tags: normalizeTags(input.tags, input.type),
    difficulty,
    importance,
    conferenceRelevance,
  };
}

function inlineQuery(input: CoachingTurnItemInput): CanonicalLanguageItemQuery {
  if (!input.type || !input.korean) throw new Error("Inline coaching item requires type and korean");
  return {
    type: input.type,
    korean: text(input.korean, "korean", 200),
    ...(input.english ? { english: text(input.english, "english", 400) } : {}),
    ...(input.aliases ? { aliases: input.aliases.map((entry) => text(entry, "aliases", 120)!).slice(0, 12) } : {}),
  };
}

function defaultSkill(itemType: LearningItemType, type: EvidenceType): SkillKey {
  if (type === EvidenceType.LISTENING_COMPREHENSION_SUCCESS || type === EvidenceType.LISTENING_COMPREHENSION_FAILURE) {
    return "listening";
  }
  if (type === EvidenceType.FLUENCY_SUCCESS) return "automaticity";
  if (type === EvidenceType.REPAIR_SUCCESS || type === EvidenceType.REPAIR_FAILURE) return "conference";
  return itemType === "lexeme" ? "productiveVocabulary" : "grammarChunks";
}

function normalizedTurnMetrics(input: CoachingTurnMetrics | undefined): CoachingTurnMetrics {
  if (!input) return {};
  const koreanRatio = safeNumber(input.koreanRatio, "metrics.koreanRatio", 1);
  const englishEscapes = safeInteger(input.englishEscapes, "metrics.englishEscapes", 10_000);
  const responseLatencyMs = safeInteger(input.responseLatencyMs, "metrics.responseLatencyMs", 600_000);
  const continuousKoreanSec = safeInteger(input.continuousKoreanSec, "metrics.continuousKoreanSec", 86_400);
  const selfCorrections = safeInteger(input.selfCorrections, "metrics.selfCorrections", 10_000);
  const repairAttempts = safeInteger(input.repairAttempts, "metrics.repairAttempts", 10_000);
  const successfulRepairs = safeInteger(input.successfulRepairs, "metrics.successfulRepairs", 10_000);
  const clausesObserved = safeInteger(input.clausesObserved, "metrics.clausesObserved", 10_000);
  const productiveItemsObserved = safeInteger(input.productiveItemsObserved, "metrics.productiveItemsObserved", 10_000);
  if (successfulRepairs !== undefined && repairAttempts === undefined) throw new Error("successfulRepairs requires repairAttempts");
  if (successfulRepairs !== undefined && repairAttempts !== undefined && successfulRepairs > repairAttempts) {
    throw new Error("successfulRepairs cannot exceed repairAttempts");
  }
  return {
    ...(koreanRatio !== undefined ? { koreanRatio } : {}),
    ...(englishEscapes !== undefined ? { englishEscapes } : {}),
    ...(responseLatencyMs !== undefined ? { responseLatencyMs } : {}),
    ...(continuousKoreanSec !== undefined ? { continuousKoreanSec } : {}),
    ...(selfCorrections !== undefined ? { selfCorrections } : {}),
    ...(repairAttempts !== undefined ? { repairAttempts } : {}),
    ...(successfulRepairs !== undefined ? { successfulRepairs } : {}),
    ...(clausesObserved !== undefined ? { clausesObserved } : {}),
    ...(productiveItemsObserved !== undefined ? { productiveItemsObserved } : {}),
  };
}

function numeric(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function mergeTurnMetrics(existing: RecordLike | undefined, incoming: CoachingTurnMetrics): RecordLike {
  const current = isRecord(existing) ? existing : {};
  const sumFields: Array<keyof CoachingTurnMetrics> = [
    "englishEscapes",
    "continuousKoreanSec",
    "selfCorrections",
    "repairAttempts",
    "successfulRepairs",
    "clausesObserved",
    "productiveItemsObserved",
  ];
  const result: RecordLike = { ...current };
  for (const field of sumFields) {
    if (incoming[field] !== undefined) result[field] = numeric(current[field]) + incoming[field]!;
  }
  if (incoming.responseLatencyMs !== undefined) {
    const samples = numeric(current.responseLatencySamples) + 1;
    const total = numeric(current.responseLatencyTotalMs) + incoming.responseLatencyMs;
    result.responseLatencySamples = samples;
    result.responseLatencyTotalMs = total;
    result.responseLatencyMs = Math.round(total / samples);
  }
  if (incoming.koreanRatio !== undefined) {
    const samples = numeric(current.koreanRatioSamples) + 1;
    const total = numeric(current.koreanRatioTotal) + incoming.koreanRatio;
    result.koreanRatioSamples = samples;
    result.koreanRatioTotal = total;
    result.koreanRatio = total / samples;
  }
  return result;
}

async function catalogItems(firestore: Firestore, uid: string): Promise<LearningItem[]> {
  const snapshot = await userCollection(firestore, uid, "languageItems")
    .limit(MAX_CATALOG_ITEMS_FOR_COACHING)
    .get();
  return snapshot.docs.map((document) =>
    learningItemFromFirestore(document.data() as RecordLike, document.id),
  );
}

/**
 * The coaching turn deliberately reads only its bounded set of explicit or
 * newly-resolved IDs outside the compact catalog.  This preserves bounded live
 * requests while ensuring that an established canonical item beyond the first
 * catalog page is never mistaken for a new item or assigned a guessed type.
 */
async function languageItemsById(
  firestore: Firestore,
  uid: string,
  itemIds: readonly string[],
): Promise<LearningItem[]> {
  const uniqueIds = [...new Set(itemIds)];
  if (uniqueIds.length === 0) return [];
  const snapshots = await firestore.getAll(
    ...uniqueIds.map((itemId) => languageItemRef(firestore, uid, itemId)),
  );
  return snapshots.flatMap((snapshot) => snapshot.exists
    ? [learningItemFromFirestore(snapshot.data() as RecordLike, snapshot.id)]
    : []);
}

function mergeUniqueItems(...groups: ReadonlyArray<readonly LearningItem[]>): LearningItem[] {
  const items = new Map<string, LearningItem>();
  for (const group of groups) {
    for (const item of group) items.set(item.id, item);
  }
  return [...items.values()];
}

async function resolveTurnItems(
  uid: string,
  input: RecordCoachingTurnInput,
  firestore: Firestore,
): Promise<{ itemIds: string[]; createdItemIds: string[]; itemTypes: LearningItemType[] }> {
  const inline = input.observations.filter((observation) => !observation.item.itemId);
  const before = await catalogItems(firestore, uid);
  const explicitIds = input.observations.flatMap((observation) =>
    observation.item.itemId ? [assertDocumentId(observation.item.itemId, "item ID")] : [],
  );
  const explicitItems = await languageItemsById(firestore, uid, explicitIds);
  let upserted: Array<{ itemId: string; created: boolean }> = [];
  let upsertedItems: LearningItem[] = [];
  if (inline.length > 0) {
    const items = inline.map((observation) => materializeInlineItem(observation.item));
    const result = await upsertLanguageItems(uid, {
      idempotencyKey: childIdempotencyKey(input.idempotencyKey, "catalog"),
      source: input.source,
      items,
    }, firestore);
    upserted = result.items;
    upsertedItems = await languageItemsById(firestore, uid, result.items.map((item) => item.itemId));
  }
  const after = mergeUniqueItems(before, explicitItems, upsertedItems);
  const itemIds: string[] = [];
  const itemTypes: LearningItemType[] = [];
  for (const observation of input.observations) {
    const requestedId = observation.item.itemId;
    if (requestedId) {
      itemIds.push(assertDocumentId(requestedId, "item ID"));
      const found = after.find((item) => item.id === requestedId);
      if (!found) throw new Error("Coaching item was not found");
      itemTypes.push(found.type);
      continue;
    }
    const match = resolveCanonicalLanguageItem(after, inlineQuery(observation.item));
    if (!match) throw new Error("Coaching item could not be resolved");
    itemIds.push(match.item.id);
    itemTypes.push(match.item.type);
  }
  return {
    itemIds,
    itemTypes,
    createdItemIds: upserted.filter((item) => item.created).map((item) => item.itemId).sort(),
  };
}

function coachingEvidenceItem(
  itemId: string,
  itemType: LearningItemType,
  input: CoachingTurnEvidenceInput,
): EvidenceBatchObservationInput {
  if (!Object.values(EvidenceType).includes(input.type)) throw new Error("Invalid evidence type");
  const confidence = safeNumber(input.confidence, "confidence", 1);
  const latencyMs = safeInteger(input.latencyMs, "latencyMs", 600_000);
  const supportLevel = input.supportLevel;
  if (supportLevel !== undefined && (!Number.isInteger(supportLevel) || supportLevel < 0 || supportLevel > 3)) {
    throw new Error("Invalid supportLevel");
  }
  const notes = text(input.notes, "notes", 2_000);
  const producedForm = text(input.producedForm, "producedForm", 500);
  const targetForm = text(input.targetForm, "targetForm", 500);
  const correctionLatencyMs = safeInteger(input.correctionLatencyMs, "correctionLatencyMs", 600_000);
  if (correctionLatencyMs !== undefined && input.selfCorrected !== true) throw new Error("correctionLatencyMs requires selfCorrected");
  if (input.errorCategory !== undefined && input.type !== EvidenceType.PRODUCTION_ERROR) {
    throw new Error("errorCategory only applies to production_error");
  }
  return {
    itemId,
    skill: input.skill ?? defaultSkill(itemType, input.type),
    type: input.type,
    ...(confidence !== undefined ? { confidence } : {}),
    ...(latencyMs !== undefined ? { latencyMs } : {}),
    ...(input.elicitation !== undefined ? { elicitation: input.elicitation } : {}),
    ...(supportLevel !== undefined ? { supportLevel } : {}),
    ...(input.context !== undefined ? { context: input.context } : {}),
    ...(input.selfCorrected !== undefined ? { selfCorrected: input.selfCorrected } : {}),
    ...(input.errorCategory !== undefined ? { errorCategory: input.errorCategory } : {}),
    ...(producedForm !== undefined ? { producedForm } : {}),
    ...(targetForm !== undefined ? { targetForm } : {}),
    ...(correctionLatencyMs !== undefined ? { correctionLatencyMs } : {}),
    ...(notes !== undefined ? { notes } : {}),
  };
}

function readOperationResult<T>(value: unknown, operation: string, payloadHash: string): T | undefined {
  if (!isRecord(value)) return undefined;
  if (value.operation !== operation) throw new Error("Idempotency key payload conflict");
  assertRequestHash(value.requestHash, payloadHash);
  if (value.status !== "completed" || !isRecord(value.result)) throw new Error("Idempotency record is incomplete");
  return value.result as T;
}

function compactFragileItems(snapshot: RecordLike): Array<Record<string, unknown>> {
  const raw = snapshot.fragileItems;
  return Array.isArray(raw)
    ? raw.filter(isRecord).slice(0, 20).map((item) => ({ ...item }))
    : [];
}

function knownKorean(workspace: Awaited<ReturnType<typeof getLearnerWorkspace>>): string[] {
  return workspace.items
    .filter((entry) => {
      const progress = entry.progress;
      return (progress?.receptiveMastery ?? 0) >= 0.2 || (progress?.productiveMastery ?? 0) >= 0.15;
    })
    .map((entry) => entry.item?.korean)
    .filter((value): value is string => typeof value === "string")
    .slice(0, 32);
}

function scenarioBundles(
  workspace: Awaited<ReturnType<typeof getLearnerWorkspace>>,
  fragile: readonly RecordLike[],
): ScenarioBundle[] {
  const fragileById = new Map(fragile.map((item) => [typeof item.itemId === "string" ? item.itemId : "", item]));
  const now = Date.now();
  const scenarios = workspace.scenarios.map((scenario) => ({
    id: typeof scenario.id === "string" ? scenario.id : "",
    title: typeof scenario.title === "string" ? scenario.title : undefined,
    tags: Array.isArray(scenario.tags) ? scenario.tags.filter((tag): tag is string => typeof tag === "string") : [],
    estimatedMinutes: typeof scenario.estimatedMinutes === "number" ? scenario.estimatedMinutes : undefined,
    conferenceRelevance: typeof scenario.conferenceRelevance === "number" ? scenario.conferenceRelevance : 0,
  }));
  return buildScenarioBundles(workspace.items.flatMap((entry) => {
    if (!entry.item) return [];
    const fragileItem = fragileById.get(entry.itemId);
    const due = Boolean(entry.progress?.dueAt && Date.parse(entry.progress.dueAt) <= now);
    if (!due && !fragileItem) return [];
    const scenario = scenarios.find((candidate) => candidate.tags.some((tag) => entry.item?.tags.includes(tag)));
    return [{
      itemId: entry.itemId,
      ...(scenario?.id ? { scenarioId: scenario.id } : {}),
      ...(scenario?.title ? { scenarioTitle: scenario.title } : {}),
      ...(scenario?.tags ? { scenarioTags: scenario.tags } : {}),
      ...(typeof fragileItem?.reason === "string" ? { reason: fragileItem.reason } : {}),
      strand: entry.item.type === "lexeme" ? "output" as const : "study" as const,
      due,
      fragile: Boolean(fragileItem),
      ...(scenario?.estimatedMinutes !== undefined ? { estimatedDurationMinutes: scenario.estimatedMinutes } : {}),
      missionRelevance: Math.max(entry.item.conferenceRelevance, scenario?.conferenceRelevance ?? 0),
      importance: entry.item.importance,
    }];
  }));
}

function focusFromSnapshot(snapshot: RecordLike): string {
  const action = isRecord(snapshot.nextBestAction) ? snapshot.nextBestAction : {};
  return typeof action.title === "string" && action.title.trim()
    ? action.title.slice(0, 240)
    : "the next evidence-supported mission task";
}

export async function getKoreanExposurePreference(
  uid: string,
  db?: Firestore,
): Promise<KoreanExposurePreference> {
  const safeUid = assertUserUid(uid);
  const snapshot = await coachingPreferenceRef(db ?? getFirebaseAdminDb(), safeUid).get();
  return normalizeKoreanExposurePreference(snapshot.exists ? snapshot.data()?.koreanExposure : undefined);
}

export async function saveKoreanExposurePreference(
  uid: string,
  input: { idempotencyKey: string; koreanExposure: KoreanExposurePreference | string | number; source: CoachWriteSource; timestamp: string },
  db?: Firestore,
): Promise<{ duplicate: boolean; koreanExposure: KoreanExposurePreference; recordedAt: string }> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const key = assertDocumentId(input.idempotencyKey, "idempotency key");
  const writeSource = source(input.source);
  const koreanExposure = normalizeKoreanExposurePreference(input.koreanExposure);
  const payloadHash = requestHash({ operation: "save_korean_exposure_preference", koreanExposure, source: writeSource });
  const preference = coachingPreferenceRef(firestore, safeUid);
  const idempotency = idempotencyRef(firestore, safeUid, key);
  const recordedAt = new Date().toISOString();
  return firestore.runTransaction(async (transaction) => {
    const existing = await transaction.get(idempotency);
    if (existing.exists) {
      const stored = readOperationResult<{ koreanExposure: KoreanExposurePreference; recordedAt: string }>(
        existing.data(),
        "save_korean_exposure_preference",
        payloadHash,
      );
      if (!stored) throw new Error("Idempotency record is incomplete");
      return { duplicate: true, ...stored };
    }
    const result = { koreanExposure, recordedAt };
    transaction.set(preference, {
      koreanExposure,
      source: writeSource,
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    }, { merge: true });
    transaction.create(idempotency, {
      operation: "save_korean_exposure_preference",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return { duplicate: false, ...result };
  });
}

export async function buildCoachingPacket(
  uid: string,
  session: CoachingSessionView,
  db?: Firestore,
): Promise<CoachingPacket> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const [snapshot, workspace, exposurePreference] = await Promise.all([
    getCoachLearningSnapshot(safeUid, session.missionDate, firestore),
    getLearnerWorkspace(safeUid, session.missionDate, firestore),
    getKoreanExposurePreference(safeUid, firestore),
  ]);
  const snapshotRecord = snapshot as unknown as RecordLike;
  const fragileItems = compactFragileItems(snapshotRecord);
  const bundles = scenarioBundles(workspace, fragileItems);
  const candidateTargetIds = [...new Set([
    ...fragileItems.map((item) => typeof item.itemId === "string" ? item.itemId : "").filter(Boolean),
    ...bundles.flatMap((bundle) => bundle.itemIds),
  ])].slice(0, 12);
  const envelope = recommendCoachingEnvelope({
    supportedKorean: knownKorean(workspace),
    safeWithoutGloss: knownKorean(workspace).slice(0, 16),
    safeWithContext: knownKorean(workspace).slice(0, 24),
    preferredRegister: "haeyo",
    newItemsPerTurn: 1,
  }, exposurePreference);
  const action = isRecord(snapshot.nextBestAction) ? snapshot.nextBestAction : {};
  const checkpoint = snapshot.activeCheckpoint && isRecord(snapshot.activeCheckpoint)
    ? snapshot.activeCheckpoint as unknown as Record<string, unknown>
    : null;
  return {
    sessionId: session.id,
    missionDay: session.missionDay,
    plannedCalendarDay: snapshot.plannedCalendarDay,
    targetDurationSec: session.targetDurationSec,
    elapsedSec: session.elapsedSec,
    remainingSec: session.remainingSec,
    state: session.state,
    ...(session.phase ? { phase: session.phase } : {}),
    focus: focusFromSnapshot(snapshotRecord),
    nextBestAction: action,
    activeCheckpoint: checkpoint,
    fragileItems,
    dueSummary: isRecord(snapshot.dueSummary) ? snapshot.dueSummary : {},
    coachingEnvelope: envelope,
    scenarioBundles: bundles,
    fluencySprint: createFluencySprint(candidateTargetIds),
    sessionPlan: buildCoachingSessionPlan({
      targetDurationSec: session.targetDurationSec,
      focus: focusFromSnapshot(snapshotRecord),
      dueCount: snapshot.dueItems,
      fragileCount: fragileItems.length,
      listeningAvailable: workspace.scenarios.some((scenario) => Array.isArray(scenario.prompts) && scenario.prompts.length > 0),
    }),
    conferencePriorities: isRecord(snapshot.conferencePriorities) ? snapshot.conferencePriorities : {},
    upcomingBoss: snapshot.upcomingBoss && isRecord(snapshot.upcomingBoss)
      ? snapshot.upcomingBoss
      : null,
  };
}

export async function startLiveCoachingSession(
  uid: string,
  input: StartCoachingSessionInput,
  db?: Firestore,
): Promise<StartLiveCoachingResult> {
  const result = await startCoachingSession(uid, input, db);
  return { ...result, packet: await buildCoachingPacket(uid, result.session, db) };
}

export async function getActiveLiveCoachingSession(
  uid: string,
  db?: Firestore,
): Promise<{ session: CoachingSessionView | null; packet: CoachingPacket | null }> {
  const session = await getActiveCoachingSession(uid, db);
  return { session, packet: session ? await buildCoachingPacket(uid, session, db) : null };
}

export async function recordCoachingTurn(
  uid: string,
  input: RecordCoachingTurnInput,
  db?: Firestore,
): Promise<RecordCoachingTurnResult> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const key = assertDocumentId(input.idempotencyKey, "idempotency key");
  const sessionId = assertDocumentId(input.sessionId, "session ID");
  const turnId = assertDocumentId(input.turnId, "turn ID");
  const writeSource = source(input.source);
  if (!Array.isArray(input.observations) || input.observations.length < 1 || input.observations.length > MAX_TURN_OBSERVATIONS) {
    throw new Error("Invalid coaching observations");
  }
  const metrics = normalizedTurnMetrics(input.metrics);
  const payloadHash = requestHash({
    operation: "record_coaching_turn",
    sessionId,
    turnId,
    observations: input.observations,
    metrics,
    source: writeSource,
  });
  const idempotency = idempotencyRef(firestore, safeUid, key);
  const existing = await idempotency.get();
  if (existing.exists) {
    const stored = readOperationResult<Omit<RecordCoachingTurnResult, "duplicate" | "snapshot">>(
      existing.data(),
      "record_coaching_turn",
      payloadHash,
    );
    if (!stored) throw new Error("Idempotency record is incomplete");
    return {
      ...stored,
      duplicate: true,
      snapshot: await getCoachLearningSnapshot(safeUid, undefined, firestore),
    };
  }

  const resolved = await resolveTurnItems(safeUid, { ...input, source: writeSource }, firestore);
  const evidenceItems = input.observations.map((observation, index) =>
    coachingEvidenceItem(resolved.itemIds[index]!, resolved.itemTypes[index]!, observation.evidence),
  );
  const batch = await recordEvidenceBatch(safeUid, {
    idempotencyKey: childIdempotencyKey(key, "evidence"),
    sessionId,
    source: writeSource,
    timestamp: input.timestamp,
    items: evidenceItems,
  }, firestore);
  const recordedAt = new Date().toISOString();
  const persisted = await firestore.runTransaction(async (transaction) => {
    const [root, session] = await Promise.all([transaction.get(idempotency), transaction.get(sessionRef(firestore, safeUid, sessionId))]);
    if (root.exists) {
      const stored = readOperationResult<Omit<RecordCoachingTurnResult, "duplicate" | "snapshot">>(
        root.data(),
        "record_coaching_turn",
        payloadHash,
      );
      if (!stored) throw new Error("Idempotency record is incomplete");
      return { ...stored, duplicate: true };
    }
    if (!session.exists || session.data()?.coachingSession !== true) throw new Error("Coaching session not found");
    const sessionData = session.data() as RecordLike;
    if (sessionData.status !== "active") throw new Error("Coaching session is not active");
    const existingTurnIds = Array.isArray(sessionData.turnIds)
      ? sessionData.turnIds.filter((value): value is string => typeof value === "string")
      : [];
    const turnIds = existingTurnIds.includes(turnId)
      ? existingTurnIds
      : [...existingTurnIds, turnId].slice(-MAX_TURN_IDS_PER_SESSION);
    const aggregate = mergeTurnMetrics(isRecord(sessionData.metrics) ? sessionData.metrics : undefined, metrics);
    const result = {
      sessionId,
      turnId,
      resolvedItemIds: resolved.itemIds,
      evidenceIds: batch.evidence.map((entry) => entry.evidenceId),
      createdItemIds: resolved.createdItemIds,
      recordedAt,
    };
    transaction.set(sessionRef(firestore, safeUid, sessionId), {
      turnIds,
      turnCount: numeric(sessionData.turnCount) + 1,
      metrics: aggregate,
      ...Object.fromEntries(Object.entries(aggregate).filter(([field]) => !field.endsWith("Total") && !field.endsWith("Samples"))),
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    }, { merge: true });
    transaction.create(idempotency, {
      operation: "record_coaching_turn",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return { ...result, duplicate: false };
  });
  return {
    ...persisted,
    snapshot: await getCoachLearningSnapshot(safeUid, undefined, firestore),
  };
}

export async function finishLiveCoachingSession(
  uid: string,
  input: FinishCoachingSessionInput,
  db?: Firestore,
): Promise<Awaited<ReturnType<typeof finishCoachingSession>>> {
  return finishCoachingSession(uid, input, db);
}

function itemIdList(value: unknown, limit: number): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    try {
      const id = assertDocumentId(entry, "item ID");
      if (!result.includes(id)) result.push(id);
    } catch {
      // Durable drill state may outlive a removed legacy item. Ignore that one
      // bounded reference instead of making a historical drill unreadable.
    }
    if (result.length >= limit) break;
  }
  return result;
}

function drillFromRecord(data: RecordLike, revealTranscript: boolean): ListeningDrill {
  return buildListeningDrill({
    id: typeof data.drillId === "string" ? data.drillId : "listening-drill",
    title: typeof data.title === "string" ? data.title : "Known-language listening drill",
    knownItemIds: itemIdList(data.knownItemIds, 24),
    fragileItemIds: itemIdList(data.fragileItemIds, 6),
    newItemIds: itemIdList(data.newItemIds, 2),
    ...(typeof data.transcript === "string" ? { transcript: data.transcript } : {}),
    transcriptVisible: revealTranscript && data.transcriptRevealed === true,
    shadowingAvailable: data.shadowingAvailable !== false,
  });
}

function selectListeningScenario(
  workspace: Awaited<ReturnType<typeof getLearnerWorkspace>>,
  requestedScenarioId: string | undefined,
): RecordLike | undefined {
  if (requestedScenarioId) return workspace.scenarios.find((scenario) => scenario.id === requestedScenarioId);
  return workspace.scenarios.find((scenario) => Array.isArray(scenario.prompts) && scenario.prompts.length > 0);
}

function normalizedKorean(value: string): string {
  return value.normalize("NFKC").replace(/[^\p{Script=Hangul}]/gu, "");
}

/**
 * Prefer a scenario utterance only when its actual Hangul content is covered
 * by evidence-supported Korean. Counting matching item strings is not enough:
 * one known word inside an otherwise-new sentence would make a false
 * "mostly known" listening drill.
 */
function transcriptForScenario(scenario: RecordLike | undefined, supported: readonly string[]): string | undefined {
  if (!scenario || !Array.isArray(scenario.prompts) || supported.length < 3) return undefined;
  const known = [...new Set(supported.map(normalizedKorean).filter((value) => value.length > 1))]
    .sort((left, right) => right.length - left.length || left.localeCompare(right));
  if (known.length < 3) return undefined;
  const prompts = scenario.prompts
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .slice(0, 12);
  const candidates = prompts.map((prompt) => {
    const normalized = normalizedKorean(prompt);
    const covered = Array.from({ length: normalized.length }, () => false);
    for (const term of known) {
      let start = normalized.indexOf(term);
      while (start >= 0) {
        for (let index = start; index < start + term.length; index += 1) covered[index] = true;
        start = normalized.indexOf(term, start + 1);
      }
    }
    const ratio = normalized.length === 0 ? 0 : covered.filter(Boolean).length / normalized.length;
    return { prompt, ratio };
  });
  return candidates
    .filter((candidate) => candidate.ratio >= 0.7)
    .sort((left, right) => right.ratio - left.ratio || left.prompt.localeCompare(right.prompt))[0]?.prompt;
}

/**
 * A conservative fallback is a sequence of three independently evidence-
 * supported expressions. It is a controlled recognition drill rather than a
 * fabricated sentence, so the service never sneaks unknown Korean into audio.
 */
function controlledKnownTranscript(supported: readonly string[]): string | undefined {
  const expressions = [...new Set(supported.map((value) => value.trim()).filter((value) => normalizedKorean(value).length > 1))]
    .slice(0, 4);
  return expressions.length >= 3 ? expressions.join(". ") : undefined;
}

export async function getListeningDrill(
  uid: string,
  input: { sessionId?: string; scenarioId?: string; targetDurationSec?: number },
  db?: Firestore,
): Promise<ListeningDrillResult> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const sessionId = input.sessionId === undefined ? undefined : assertDocumentId(input.sessionId, "session ID");
  const scenarioId = input.scenarioId === undefined ? undefined : assertDocumentId(input.scenarioId, "scenario ID");
  const targetDurationSec = safeInteger(input.targetDurationSec, "targetDurationSec", 1_200) ?? 300;
  const active = sessionId ? await sessionRef(firestore, safeUid, sessionId).get() : undefined;
  if (active && !active.exists) throw new Error("Coaching session not found");
  const sessionDate = active?.exists ? iso(active.data()?.missionDate) ?? iso(active.data()?.startedAt) : undefined;
  const date = sessionDate ? sessionDate.slice(0, 10) : undefined;
  const [workspace, snapshot] = await Promise.all([
    getLearnerWorkspace(safeUid, date, firestore),
    getCoachLearningSnapshot(safeUid, date, firestore),
  ]);
  const scenario = selectListeningScenario(workspace, scenarioId);
  if (scenarioId && !scenario) throw new Error("Listening scenario not found");
  const supported = knownKorean(workspace);
  const knownItemIds = workspace.items
    .filter((entry) => (entry.progress?.receptiveMastery ?? 0) >= 0.2 || (entry.progress?.productiveMastery ?? 0) >= 0.15)
    .map((entry) => entry.itemId)
    .slice(0, 12);
  const fragile = compactFragileItems(snapshot as unknown as RecordLike)
    .map((item) => typeof item.itemId === "string" ? item.itemId : "")
    .filter(Boolean)
    .slice(0, 2);
  const scenarioTranscript = transcriptForScenario(scenario, supported);
  const transcript = scenarioTranscript ?? controlledKnownTranscript(supported);
  const languageReady = transcript !== undefined;
  const title = languageReady && typeof scenario?.title === "string"
    ? `${scenario.title} · listening`
    : languageReady
      ? "Known-language listening drill"
      : "Listening readiness";
  const drillId = stableDrillId({ sessionId: sessionId ?? "none", scenarioId: scenarioId ?? scenario?.id ?? "auto", date: workspace.date, targetDurationSec });
  const drillRef = coachingDrillRef(firestore, safeUid, drillId);
  const createdAt = new Date().toISOString();
  const record = await firestore.runTransaction(async (transaction) => {
    const existing = await transaction.get(drillRef);
    if (existing.exists) return existing.data() as RecordLike;
    const next: RecordLike = {
      drillId,
      ...(sessionId ? { sessionId } : {}),
      ...(scenario?.id ? { scenarioId: scenario.id } : {}),
      title,
      targetDurationSec,
      knownItemIds,
      fragileItemIds: fragile,
      newItemIds: [],
      ...(transcript ? { transcript } : {}),
      transcriptRevealed: false,
      gistRecorded: false,
      detailRecorded: false,
      shadowingAvailable: true,
      createdAt: Timestamp.fromDate(new Date(createdAt)),
      updatedAt: Timestamp.fromDate(new Date(createdAt)),
    };
    transaction.create(drillRef, next);
    return next;
  });
  return {
    // A subsequent read may show the transcript only after the server-recorded
    // detail attempt flipped this durable gate. Before then, no caller gets a
    // script regardless of query parameters or client state.
    drill: drillFromRecord(record, record.transcriptRevealed === true),
    gistQuestion: languageReady
      ? "What is the main situation or familiar topic? Answer before seeing a transcript."
      : "First establish three evidence-supported Korean items; KR40 will not generate unknown-language listening audio.",
    detailQuestion: languageReady
      ? "What specific request, question, or key detail did you hear?"
      : "After supported Korean is available, retry this drill for a detail question.",
    playback: {
      available: false,
      provider: "external_tts_required",
      instruction: languageReady
        ? "This deployment has no configured server TTS provider. Play the opaque drill through a configured Korean TTS/audio provider; do not reveal its transcript before the detail attempt."
        : "No audio is generated until three Korean items have evidence-supported familiarity. This prevents an unknown-language transcript from being presented as listening practice.",
    },
  };
}

function listeningEvidenceItems(input: ListeningAttemptInput, drill: RecordLike): EvidenceBatchObservationInput[] {
  const items: EvidenceBatchObservationInput[] = [];
  const notes = text(input.notes, "notes", 1_200);
  const latencyMs = safeInteger(input.latencyMs, "latencyMs", 600_000);
  const replayCount = safeInteger(input.replayCount, "replayCount", 10);
  if (input.correct !== undefined) {
    items.push({
      skill: "listening",
      type: input.correct ? EvidenceType.LISTENING_COMPREHENSION_SUCCESS : EvidenceType.LISTENING_COMPREHENSION_FAILURE,
      ...(latencyMs !== undefined ? { latencyMs } : {}),
      ...(notes ? { notes } : {}),
    });
  }
  for (const itemId of itemIdList(input.recognizedItemIds, 20)) {
    items.push({ itemId, skill: "listening", type: EvidenceType.LISTENING_COMPREHENSION_SUCCESS, ...(latencyMs !== undefined ? { latencyMs } : {}) });
  }
  if (input.repairRequested === true) items.push({ skill: "conference", type: EvidenceType.REPAIR_SUCCESS, notes: "Listening repair request observed." });
  if (input.phase === "shadowing" && input.shadowingResult) {
    if (input.shadowingResult === "success") items.push({ skill: "automaticity", type: EvidenceType.FLUENCY_SUCCESS, ...(latencyMs !== undefined ? { latencyMs } : {}) });
    if (input.shadowingResult === "failure") items.push({ skill: "pronunciation", type: EvidenceType.PRODUCTION_ERROR, errorCategory: "pronunciation_uncertain", ...(notes ? { notes } : {}) });
  }
  void drill;
  void replayCount;
  return items;
}

/** Aggregate only measured listening facts onto an active linked session. */
function mergeListeningSessionMetrics(
  existing: RecordLike | undefined,
  input: ListeningAttemptInput,
): RecordLike {
  const metrics: RecordLike = { ...(isRecord(existing) ? existing : {}) };
  const increment = (field: string, amount = 1) => {
    metrics[field] = Math.min(10_000, numeric(metrics[field]) + amount);
  };
  const isComprehensionPhase = input.phase === "gist" || input.phase === "detail";
  if (isComprehensionPhase) {
    increment("comprehensionAttempts");
    if (input.correct === true) increment("comprehensionSuccesses");
  }
  if (input.phase === "gist") {
    increment("listeningGistAttempts");
    if (input.correct === true) increment("listeningGistSuccesses");
  }
  if (input.phase === "detail") {
    increment("listeningDetailAttempts");
    if (input.correct === true) increment("listeningDetailSuccesses");
  }
  if (input.replayCount !== undefined) increment("listeningReplayCount", input.replayCount);
  if (input.recognizedItemIds?.length) increment("listeningRecognizedItems", itemIdList(input.recognizedItemIds, 20).length);
  if (input.repairRequested === true) increment("listeningRepairRequests");
  if (input.phase === "shadowing") {
    increment("shadowingAttempts");
    if (input.shadowingResult === "success") increment("shadowingSuccesses");
  }
  return metrics;
}

export async function recordListeningAttempt(
  uid: string,
  input: ListeningAttemptInput,
  db?: Firestore,
): Promise<ListeningAttemptResult> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const key = assertDocumentId(input.idempotencyKey, "idempotency key");
  const drillId = assertDocumentId(input.drillId, "drill ID");
  const sessionId = input.sessionId === undefined ? undefined : assertDocumentId(input.sessionId, "session ID");
  const writeSource = source(input.source);
  if (input.phase !== "gist" && input.phase !== "detail" && input.phase !== "shadowing") throw new Error("Invalid listening phase");
  if (input.phase === "shadowing" && !input.shadowingResult) throw new Error("shadowingResult is required");
  if (input.phase !== "shadowing" && input.shadowingResult !== undefined) throw new Error("Invalid shadowingResult");
  const payloadHash = requestHash({
    operation: "record_listening_attempt",
    drillId,
    sessionId,
    phase: input.phase,
    correct: input.correct,
    replayCount: input.replayCount,
    recognizedItemIds: input.recognizedItemIds,
    repairRequested: input.repairRequested,
    shadowingResult: input.shadowingResult,
    latencyMs: input.latencyMs,
    notes: input.notes,
    source: writeSource,
  });
  const idempotency = idempotencyRef(firestore, safeUid, key);
  const existing = await idempotency.get();
  if (existing.exists) {
    const stored = readOperationResult<Omit<ListeningAttemptResult, "duplicate" | "drill" | "snapshot">>(
      existing.data(),
      "record_listening_attempt",
      payloadHash,
    );
    if (!stored) throw new Error("Idempotency record is incomplete");
    const drillSnapshot = await coachingDrillRef(firestore, safeUid, drillId).get();
    if (!drillSnapshot.exists) throw new Error("Listening drill not found");
    return {
      ...stored,
      duplicate: true,
      drill: drillFromRecord(drillSnapshot.data() as RecordLike, true),
      snapshot: await getCoachLearningSnapshot(safeUid, undefined, firestore),
    };
  }

  const drillRef = coachingDrillRef(firestore, safeUid, drillId);
  const drillSnapshot = await drillRef.get();
  if (!drillSnapshot.exists) throw new Error("Listening drill not found");
  const drill = drillSnapshot.data() as RecordLike;
  if (sessionId && drill.sessionId && sessionId !== drill.sessionId) throw new Error("Listening drill belongs to another session");
  if (input.phase === "detail" && drill.gistRecorded !== true) throw new Error("Record a gist attempt before detail");
  if (input.phase === "shadowing" && drill.detailRecorded !== true) throw new Error("Record a detail attempt before shadowing");
  const evidenceItems = listeningEvidenceItems(input, drill);
  const evidence = evidenceItems.length
    ? await recordEvidenceBatch(safeUid, {
      idempotencyKey: childIdempotencyKey(key, "evidence"),
      sessionId: sessionId ?? (typeof drill.sessionId === "string" ? drill.sessionId : undefined),
      source: writeSource,
      timestamp: input.timestamp,
      items: evidenceItems,
    }, firestore)
    : { evidence: [] };
  const linkedSessionId = sessionId ?? (typeof drill.sessionId === "string" ? drill.sessionId : undefined);
  const linkedSessionReference = linkedSessionId
    ? sessionRef(firestore, safeUid, linkedSessionId)
    : undefined;
  const recordedAt = new Date().toISOString();
  const persisted = await firestore.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(
      idempotency,
      drillRef,
      ...(linkedSessionReference ? [linkedSessionReference] : []),
    );
    const root = snapshots[0]!;
    const current = snapshots[1]!;
    const linkedSessionSnapshot = linkedSessionReference ? snapshots[2] : undefined;
    if (root.exists) {
      const stored = readOperationResult<Omit<ListeningAttemptResult, "duplicate" | "drill" | "snapshot">>(
        root.data(),
        "record_listening_attempt",
        payloadHash,
      );
      if (!stored) throw new Error("Idempotency record is incomplete");
      return { ...stored, duplicate: true };
    }
    if (!current.exists) throw new Error("Listening drill not found");
    const currentData = current.data() as RecordLike;
    if (input.phase === "detail" && currentData.gistRecorded !== true) throw new Error("Record a gist attempt before detail");
    if (input.phase === "shadowing" && currentData.detailRecorded !== true) throw new Error("Record a detail attempt before shadowing");
    const priorAttempts = Array.isArray(currentData.attempts) ? currentData.attempts.filter(isRecord).slice(-15) : [];
    const attempt = {
      phase: input.phase,
      ...(input.correct !== undefined ? { correct: input.correct } : {}),
      ...(input.replayCount !== undefined ? { replayCount: input.replayCount } : {}),
      ...(input.repairRequested !== undefined ? { repairRequested: input.repairRequested } : {}),
      ...(input.shadowingResult !== undefined ? { shadowingResult: input.shadowingResult } : {}),
      ...(input.latencyMs !== undefined ? { latencyMs: input.latencyMs } : {}),
      ...(input.recognizedItemIds ? { recognizedItemIds: itemIdList(input.recognizedItemIds, 20) } : {}),
      timestamp: Timestamp.fromDate(new Date(recordedAt)),
    };
    const result = {
      evidenceIds: evidence.evidence.map((entry) => entry.evidenceId),
      recordedAt,
    };
    transaction.set(drillRef, {
      ...(input.phase === "gist" ? { gistRecorded: true } : {}),
      ...(input.phase === "detail" ? { detailRecorded: true, transcriptRevealed: true } : {}),
      ...(input.phase === "shadowing" ? { shadowingRecorded: true } : {}),
      attempts: [...priorAttempts, attempt],
      updatedAt: Timestamp.fromDate(new Date(recordedAt)),
    }, { merge: true });
    if (linkedSessionReference && linkedSessionSnapshot?.exists) {
      const linkedSession = linkedSessionSnapshot.data() as RecordLike;
      if (linkedSession.coachingSession === true && linkedSession.status === "active") {
        transaction.set(linkedSessionReference, {
          metrics: mergeListeningSessionMetrics(
            isRecord(linkedSession.metrics) ? linkedSession.metrics : undefined,
            input,
          ),
          updatedAt: Timestamp.fromDate(new Date(recordedAt)),
        }, { merge: true });
      }
    }
    transaction.create(idempotency, {
      operation: "record_listening_attempt",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return { ...result, duplicate: false };
  });
  const finalDrill = await drillRef.get();
  return {
    ...persisted,
    drill: drillFromRecord(finalDrill.data() as RecordLike, true),
    snapshot: await getCoachLearningSnapshot(safeUid, undefined, firestore),
  };
}

export type LiveCoachingSessionHistory = Pick<CoachSession, "id" | "strandSeconds" | "status" | "startedAt" | "durationSec">;
