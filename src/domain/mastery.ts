import { EvidenceResult, EvidenceType, MasteryStage } from "./types";
import { clampUnit } from "./numbers";
import type { Evidence, ItemProgress, ISODateTime } from "./types";

interface EvidenceDelta {
  receptive: number;
  productive: number;
  automaticity: number;
}

function deltaFor(evidence: Evidence): EvidenceDelta {
  switch (evidence.type) {
    case EvidenceType.RECOGNITION_SUCCESS:
      return { receptive: 0.12, productive: 0.02, automaticity: 0 };
    case EvidenceType.RECOGNITION_FAILURE:
      return { receptive: -0.08, productive: -0.04, automaticity: 0 };
    case EvidenceType.PROMPTED_RECALL_SUCCESS:
      return { receptive: 0.04, productive: 0.15, automaticity: 0.02 };
    case EvidenceType.PROMPTED_RECALL_FAILURE:
      return { receptive: -0.04, productive: -0.1, automaticity: -0.04 };
    case EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS:
      return { receptive: 0.03, productive: 0.18, automaticity: 0.12 };
    case EvidenceType.PRODUCTION_ERROR:
      return { receptive: 0, productive: -0.12, automaticity: -0.1 };
    case EvidenceType.LISTENING_COMPREHENSION_SUCCESS:
      return { receptive: 0.12, productive: 0, automaticity: 0.01 };
    case EvidenceType.LISTENING_COMPREHENSION_FAILURE:
      return { receptive: -0.1, productive: 0, automaticity: -0.02 };
    case EvidenceType.FLUENCY_SUCCESS:
      return { receptive: 0.02, productive: 0.05, automaticity: 0.16 };
    case EvidenceType.REPAIR_SUCCESS:
      return { receptive: 0.01, productive: 0.05, automaticity: 0.03 };
    case EvidenceType.REPAIR_FAILURE:
      return { receptive: 0, productive: -0.04, automaticity: -0.03 };
    case EvidenceType.ENCOUNTER:
      return { receptive: 0, productive: 0, automaticity: 0 };
  }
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

function countEvent(progress: ItemProgress, evidence: Evidence): void {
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
  const evidenceResult = evidenceResultForType(evidence.type);
  const confidence = clampUnit(evidence.confidence ?? 1);
  next.receptiveMastery = clampUnit(next.receptiveMastery + delta.receptive * confidence);
  next.productiveMastery = clampUnit(next.productiveMastery + delta.productive * confidence);
  next.automaticity = clampUnit(next.automaticity + delta.automaticity * confidence);
  countEvent(next, evidence);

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
