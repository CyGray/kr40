import { EvidenceResult, EvidenceType, MasteryStage } from "./types";
import { clampUnit } from "./numbers";
import { EVIDENCE_QUALITY_TUNING, MASTERY_EVIDENCE_DELTAS } from "./tuning";
import {
  EvidenceContext,
  EvidenceElicitation,
  EvidenceErrorCategory,
} from "./types";
import type {
  Evidence,
  EvidenceObservationMetadata,
  ItemProgress,
  ISODateTime,
} from "./types";

type EvidenceDelta = (typeof MASTERY_EVIDENCE_DELTAS)[EvidenceType];

function deltaFor(evidence: Evidence): EvidenceDelta {
  return MASTERY_EVIDENCE_DELTAS[evidence.type];
}

const ELICITATIONS = new Set<string>(Object.values(EvidenceElicitation));
const CONTEXTS = new Set<string>(Object.values(EvidenceContext));
const ERROR_CATEGORIES = new Set<string>(Object.values(EvidenceErrorCategory));

function asElicitation(value: unknown): EvidenceObservationMetadata["elicitation"] {
  return typeof value === "string" && ELICITATIONS.has(value)
    ? value as EvidenceObservationMetadata["elicitation"]
    : undefined;
}

function asContext(value: unknown): EvidenceObservationMetadata["context"] {
  return typeof value === "string" && CONTEXTS.has(value)
    ? value as EvidenceObservationMetadata["context"]
    : undefined;
}

function asErrorCategory(value: unknown): EvidenceObservationMetadata["errorCategory"] {
  return typeof value === "string" && ERROR_CATEGORIES.has(value)
    ? value as EvidenceObservationMetadata["errorCategory"]
    : undefined;
}

function asSupportLevel(value: unknown): EvidenceObservationMetadata["supportLevel"] {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= 3
    ? value as EvidenceObservationMetadata["supportLevel"]
    : undefined;
}

function asNonNegativeNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

/**
 * Read the typed observation extension from either migration location.  New
 * adapters may write fields at the top level; older adapters keep them in
 * `metadata`.  Top-level fields win when both are present.
 */
export function evidenceObservationMetadata(evidence: Evidence): EvidenceObservationMetadata {
  const metadata = evidence.metadata;
  const result: EvidenceObservationMetadata = {
    elicitation: asElicitation(metadata?.elicitation),
    supportLevel: asSupportLevel(metadata?.supportLevel),
    context: asContext(metadata?.context),
    selfCorrected: typeof metadata?.selfCorrected === "boolean" ? metadata.selfCorrected : undefined,
    errorCategory: asErrorCategory(metadata?.errorCategory),
    producedForm: typeof metadata?.producedForm === "string" ? metadata.producedForm : undefined,
    targetForm: typeof metadata?.targetForm === "string" ? metadata.targetForm : undefined,
    correctionLatencyMs: asNonNegativeNumber(metadata?.correctionLatencyMs),
  };

  if (evidence.elicitation !== undefined) result.elicitation = asElicitation(evidence.elicitation);
  if (evidence.supportLevel !== undefined) result.supportLevel = asSupportLevel(evidence.supportLevel);
  if (evidence.context !== undefined) result.context = asContext(evidence.context);
  if (evidence.selfCorrected !== undefined) result.selfCorrected = evidence.selfCorrected;
  if (evidence.errorCategory !== undefined) result.errorCategory = asErrorCategory(evidence.errorCategory);
  if (evidence.producedForm !== undefined) result.producedForm = evidence.producedForm;
  if (evidence.targetForm !== undefined) result.targetForm = evidence.targetForm;
  if (evidence.correctionLatencyMs !== undefined) {
    result.correctionLatencyMs = asNonNegativeNumber(evidence.correctionLatencyMs);
  }
  return Object.fromEntries(
    Object.entries(result).filter(([, value]) => value !== undefined),
  ) as EvidenceObservationMetadata;
}

export const getEvidenceObservationMetadata = evidenceObservationMetadata;

/**
 * Return the deterministic strength of the observed attempt.  A missing
 * extension means legacy evidence and intentionally retains the old weight.
 */
export function evidenceStrengthFor(evidence: Evidence): number {
  const metadata = evidenceObservationMetadata(evidence);
  const elicitation = metadata.elicitation
    ? EVIDENCE_QUALITY_TUNING.elicitationMultiplier[metadata.elicitation]
    : 1;
  const support = metadata.supportLevel === undefined
    ? 1
    : EVIDENCE_QUALITY_TUNING.supportMultiplier[metadata.supportLevel];
  return clampUnit(Math.min(elicitation, support));
}

export const evidenceWeightFor = evidenceStrengthFor;

/**
 * STT/pronunciation uncertainty is retained as a partial observation rather
 * than being collapsed into a confirmed production failure.  A caller-provided
 * `partial` result is also meaningful, while legacy result labels remain type
 * derived for compatibility.
 */
export function evidenceOutcomeFor(evidence: Evidence): EvidenceResult {
  const metadata = evidenceObservationMetadata(evidence);
  if (
    metadata.errorCategory === EvidenceErrorCategory.STT_UNCERTAIN ||
    metadata.errorCategory === EvidenceErrorCategory.PRONUNCIATION_UNCERTAIN
  ) {
    return EvidenceResult.PARTIAL;
  }
  if (evidence.result === EvidenceResult.PARTIAL) return EvidenceResult.PARTIAL;
  return evidenceResultForType(evidence.type);
}

export const effectiveEvidenceResult = evidenceOutcomeFor;

function latencyMultiplier(evidence: Evidence, metadata: EvidenceObservationMetadata): number {
  const latency = asNonNegativeNumber(evidence.latencyMs) ?? metadata.correctionLatencyMs;
  if (latency === undefined) return 1;
  const tuning = EVIDENCE_QUALITY_TUNING.latency;
  if (latency <= tuning.fastMs) return tuning.fastMultiplier;
  if (latency <= tuning.comfortableMs) return tuning.comfortableMultiplier;
  if (latency <= tuning.slowMs) return tuning.slowMultiplier;
  if (latency <= tuning.ceilingMs) return tuning.ceilingMultiplier;
  return tuning.ceilingMultiplier;
}

function contextMultiplier(metadata: EvidenceObservationMetadata): number {
  return metadata.context === undefined
    ? 1
    : EVIDENCE_QUALITY_TUNING.contextAutomaticityMultiplier[metadata.context];
}

function resultMagnitude(evidence: Evidence, outcome: EvidenceResult): number {
  if (outcome === EvidenceResult.PARTIAL) {
    const metadata = evidenceObservationMetadata(evidence);
    const uncertain = metadata.errorCategory === EvidenceErrorCategory.STT_UNCERTAIN ||
      metadata.errorCategory === EvidenceErrorCategory.PRONUNCIATION_UNCERTAIN;
    return uncertain
      ? EVIDENCE_QUALITY_TUNING.uncertainErrorMultiplier
      : EVIDENCE_QUALITY_TUNING.partialResultMultiplier;
  }
  return 1;
}

/** Evidence type is the observation; result is its deterministic audit label. */
export function evidenceResultForType(type: EvidenceType): EvidenceResult {
  switch (type) {
    case EvidenceType.ENCOUNTER:
      return EvidenceResult.NEUTRAL;
    case EvidenceType.RECOGNITION_SUCCESS:
    case EvidenceType.PROMPTED_RECALL_SUCCESS:
    case EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS:
    case EvidenceType.LISTENING_COMPREHENSION_SUCCESS:
    case EvidenceType.FLUENCY_SUCCESS:
    case EvidenceType.REPAIR_SUCCESS:
      return EvidenceResult.SUCCESS;
    case EvidenceType.RECOGNITION_FAILURE:
    case EvidenceType.PROMPTED_RECALL_FAILURE:
    case EvidenceType.PRODUCTION_ERROR:
    case EvidenceType.LISTENING_COMPREHENSION_FAILURE:
    case EvidenceType.REPAIR_FAILURE:
      return EvidenceResult.FAILURE;
  }
}

export function emptyItemProgress(itemId: string, createdAt?: ISODateTime): ItemProgress {
  return {
    itemId,
    receptiveMastery: 0,
    productiveMastery: 0,
    automaticity: 0,
    stage: MasteryStage.UNSEEN,
    encounterCount: 0,
    recognitionCount: 0,
    recognitionFailureCount: 0,
    recallCount: 0,
    recallFailureCount: 0,
    spontaneousProductionCount: 0,
    productionErrorCount: 0,
    listeningComprehensionCount: 0,
    listeningComprehensionFailureCount: 0,
    fluencySuccessCount: 0,
    repairSuccessCount: 0,
    repairFailureCount: 0,
    consecutiveSuccesses: 0,
    spontaneousProductionDates: [],
    evidenceIds: [],
    idempotencyKeys: [],
    selfCorrectionCount: 0,
    sttUncertainCount: 0,
    contextSuccessCounts: {},
    contextFailureCounts: {},
    ...(createdAt ? { createdAt, updatedAt: createdAt } : {}),
  };
}

function normalizeProgress(progress: Partial<ItemProgress>, itemId: string): ItemProgress {
  const base = emptyItemProgress(itemId, progress.createdAt);
  return {
    ...base,
    ...progress,
    itemId,
    spontaneousProductionDates: [...(progress.spontaneousProductionDates ?? [])],
    evidenceIds: [...(progress.evidenceIds ?? [])],
    idempotencyKeys: [...(progress.idempotencyKeys ?? [])],
    contextSuccessCounts: { ...(progress.contextSuccessCounts ?? {}) },
    contextFailureCounts: { ...(progress.contextFailureCounts ?? {}) },
  };
}

function copyProgress(progress: Partial<ItemProgress>, itemId: string): ItemProgress {
  return {
    ...normalizeProgress(progress, itemId),
  };
}

function laterDate(a: string | undefined, b: string): boolean {
  if (!a) return true;
  const aTime = Date.parse(a);
  const bTime = Date.parse(b);
  return Number.isNaN(aTime) || (!Number.isNaN(bTime) && bTime >= aTime);
}

function countEvent(
  progress: ItemProgress,
  evidence: Evidence,
  outcome: EvidenceResult,
  metadata: EvidenceObservationMetadata,
): void {
  switch (evidence.type) {
    case EvidenceType.ENCOUNTER:
      progress.encounterCount += 1;
      break;
    case EvidenceType.RECOGNITION_SUCCESS:
      progress.recognitionCount += 1;
      break;
    case EvidenceType.RECOGNITION_FAILURE:
      progress.recognitionFailureCount += 1;
      break;
    case EvidenceType.PROMPTED_RECALL_SUCCESS:
      progress.recallCount += 1;
      break;
    case EvidenceType.PROMPTED_RECALL_FAILURE:
      progress.recallFailureCount += 1;
      break;
    case EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS:
      progress.spontaneousProductionCount += 1;
      progress.spontaneousProductionDates.push(evidence.createdAt);
      break;
    case EvidenceType.PRODUCTION_ERROR:
      progress.productionErrorCount += 1;
      break;
    case EvidenceType.LISTENING_COMPREHENSION_SUCCESS:
      progress.listeningComprehensionCount += 1;
      break;
    case EvidenceType.LISTENING_COMPREHENSION_FAILURE:
      progress.listeningComprehensionFailureCount += 1;
      break;
    case EvidenceType.FLUENCY_SUCCESS:
      progress.fluencySuccessCount += 1;
      break;
    case EvidenceType.REPAIR_SUCCESS:
      progress.repairSuccessCount += 1;
      break;
    case EvidenceType.REPAIR_FAILURE:
      progress.repairFailureCount += 1;
      break;
  }

  if (metadata.selfCorrected === true) {
    progress.selfCorrectionCount = (progress.selfCorrectionCount ?? 0) + 1;
    // A corrected production is meaningful repair evidence, but it is not
    // counted as a cold production.  The flag itself is an observable repair
    // signal, including when the event records the original production error.
    if (
      evidence.type === EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS ||
      evidence.type === EvidenceType.PRODUCTION_ERROR ||
      evidence.type === EvidenceType.FLUENCY_SUCCESS
    ) {
      progress.repairSuccessCount += 1;
    }
  }

  if (
    metadata.errorCategory === EvidenceErrorCategory.STT_UNCERTAIN ||
    metadata.errorCategory === EvidenceErrorCategory.PRONUNCIATION_UNCERTAIN
  ) {
    progress.sttUncertainCount = (progress.sttUncertainCount ?? 0) + 1;
  }

  if (metadata.context !== undefined) {
    if (outcome === EvidenceResult.SUCCESS) {
      progress.contextSuccessCounts = {
        ...(progress.contextSuccessCounts ?? {}),
        [metadata.context]: (progress.contextSuccessCounts?.[metadata.context] ?? 0) + 1,
      };
    } else if (outcome === EvidenceResult.FAILURE) {
      progress.contextFailureCounts = {
        ...(progress.contextFailureCounts ?? {}),
        [metadata.context]: (progress.contextFailureCounts?.[metadata.context] ?? 0) + 1,
      };
    }
  }
}

/**
 * Apply one observed evidence event. Pure, deterministic, and idempotent for
 * repeated evidence id/idempotencyKey. No function in this module accepts a
 * direct mastery assignment.
 */
export function applyEvidenceToProgress(
  progress: Partial<ItemProgress>,
  evidence: Evidence,
): ItemProgress;
export function applyEvidenceToProgress(
  progress: undefined,
  evidence: Evidence & { itemId: string },
): ItemProgress;
export function applyEvidenceToProgress(
  progress: Partial<ItemProgress> | undefined,
  evidence: Evidence,
): ItemProgress | undefined {
  if (!evidence.itemId) return progress as ItemProgress | undefined;
  if (progress?.itemId && progress.itemId !== evidence.itemId) return progress as ItemProgress;

  const next = copyProgress(progress ?? emptyItemProgress(evidence.itemId, evidence.createdAt), evidence.itemId);
  const idempotencyKey = evidence.idempotencyKey;
  if (
    next.evidenceIds.includes(evidence.id) ||
    (idempotencyKey !== undefined && next.idempotencyKeys?.includes(idempotencyKey))
  ) {
    return next;
  }

  const delta = deltaFor(evidence);
  const metadata = evidenceObservationMetadata(evidence);
  const evidenceResult = evidenceOutcomeFor(evidence);
  const confidence = clampUnit(evidence.confidence ?? 1);
  const magnitude = evidenceStrengthFor(evidence) * resultMagnitude(evidence, evidenceResult);
  const selfCorrection = metadata.selfCorrected === true;
  const automaticityMagnitude = contextMultiplier(metadata) * latencyMultiplier(evidence, metadata);
  const productiveMagnitude = selfCorrection
    ? EVIDENCE_QUALITY_TUNING.selfCorrectionMultiplier
    : 1;
  const repairedAutomaticityMagnitude = selfCorrection
    ? EVIDENCE_QUALITY_TUNING.selfCorrectionAutomaticityMultiplier
    : 1;
  next.receptiveMastery = clampUnit(next.receptiveMastery + delta.receptive * confidence * magnitude);
  next.productiveMastery = clampUnit(
    next.productiveMastery + delta.productive * confidence * magnitude * productiveMagnitude,
  );
  next.automaticity = clampUnit(
    next.automaticity + delta.automaticity * confidence * magnitude * automaticityMagnitude * repairedAutomaticityMagnitude,
  );
  countEvent(next, evidence, evidenceResult, metadata);

  if (evidenceResult === EvidenceResult.SUCCESS) next.consecutiveSuccesses += 1;
  if (evidenceResult === EvidenceResult.FAILURE) next.consecutiveSuccesses = 0;
  next.evidenceIds.push(evidence.id);
  if (idempotencyKey !== undefined && !next.idempotencyKeys?.includes(idempotencyKey)) {
    next.idempotencyKeys = [...(next.idempotencyKeys ?? []), idempotencyKey];
  }

  if (laterDate(next.lastEvidenceAt, evidence.createdAt)) {
    next.lastEvidenceAt = evidence.createdAt;
    next.lastEvidenceType = evidence.type;
    next.lastEvidenceResult = evidenceResult;
  }
  if (evidenceResult === EvidenceResult.SUCCESS && metadata.context !== undefined) {
    if (laterDate(next.lastSuccessfulAt, evidence.createdAt)) {
      next.lastSuccessfulAt = evidence.createdAt;
      next.lastSuccessfulContext = metadata.context;
    }
  } else if (evidenceResult === EvidenceResult.FAILURE) {
    if (laterDate(next.lastFailureAt, evidence.createdAt)) {
      next.lastFailureAt = evidence.createdAt;
      next.lastFailureEvidenceId = evidence.id;
      next.lastFailureContext = metadata.context;
    }
  }
  if (laterDate(next.updatedAt, evidence.createdAt)) next.updatedAt = evidence.createdAt;
  next.stage = deriveMasteryStage(next);
  return next;
}

export const updateItemProgressFromEvidence = applyEvidenceToProgress;
export const updateProgressFromEvidence = applyEvidenceToProgress;
export const applyEvidence = applyEvidenceToProgress;

/** Derive stage from observable counters and bounded mastery vectors. */
export function deriveMasteryStage(progress: ItemProgress): MasteryStage {
  const hasEvidence = (progress.evidenceIds?.length ?? 0) > 0 || progress.encounterCount > 0;
  if (!hasEvidence) return MasteryStage.UNSEEN;
  if (
    progress.automaticity >= 0.7 &&
    progress.productiveMastery >= 0.6 &&
    progress.fluencySuccessCount >= 2 &&
    progress.consecutiveSuccesses >= 3
  ) {
    return MasteryStage.AUTOMATIC;
  }
  if (progress.spontaneousProductionCount > 0 && progress.productiveMastery >= 0.15) {
    return MasteryStage.PRODUCTIVE;
  }
  if (progress.recallCount > 0 && progress.productiveMastery >= 0.1) {
    return MasteryStage.RECALLABLE;
  }
  if (progress.recognitionCount > 0 && progress.receptiveMastery >= 0.1) {
    return MasteryStage.RECOGNIZABLE;
  }
  return MasteryStage.ENCOUNTERED;
}

export const getMasteryStage = deriveMasteryStage;

function compareEvidence(a: Evidence, b: Evidence): number {
  const aTime = Date.parse(a.createdAt);
  const bTime = Date.parse(b.createdAt);
  if (aTime !== bTime) return aTime - bTime;
  return a.id.localeCompare(b.id);
}

/** Rebuild item state from append-only evidence. Same input always gives same output. */
export function deriveItemProgress(itemId: string, evidence: readonly Evidence[]): ItemProgress {
  return evidence
    .filter((event) => event.itemId === itemId)
    .slice()
    .sort(compareEvidence)
    .reduce<ItemProgress>(
      (progress, event) => applyEvidenceToProgress(progress, event),
      emptyItemProgress(itemId),
    );
}

export const deriveItemProgressFromEvidence = deriveItemProgress;
