import { EVIDENCE_QUALITY_TUNING } from "./tuning";
import {
  EvidenceContext,
  EvidenceResult,
  EvidenceType,
} from "./types";
import {
  deriveItemProgress,
  evidenceObservationMetadata,
  evidenceOutcomeFor,
} from "./mastery";
import type {
  Evidence,
  FragileFailureSummary,
  FragileItem,
  ItemProgress,
  LearningItem,
} from "./types";

/** Pure input for bounded, evidence-derived fragile-item output. */
export interface FragileItemsInput {
  evidence: readonly Evidence[];
  itemProgress?: readonly ItemProgress[];
  items?: readonly LearningItem[];
  maxItems?: number;
}

const CONTEXT_RANK: Readonly<Record<EvidenceContext, number>> = {
  [EvidenceContext.ISOLATED]: 0,
  [EvidenceContext.CONTROLLED_SENTENCE]: 1,
  [EvidenceContext.CONVERSATION]: 2,
  [EvidenceContext.FREE_NARRATION]: 3,
  [EvidenceContext.FAST_NARRATION]: 4,
};

function timeOf(event: Evidence): number {
  const parsed = Date.parse(event.createdAt);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function compareEvidence(left: Evidence, right: Evidence): number {
  return timeOf(left) - timeOf(right) || left.id.localeCompare(right.id);
}

function latestFirst(left: Evidence, right: Evidence): number {
  return compareEvidence(right, left);
}

function evidenceContext(event: Evidence) {
  return evidenceObservationMetadata(event).context;
}

function isSuccess(event: Evidence): boolean {
  return evidenceOutcomeFor(event) === EvidenceResult.SUCCESS;
}

function isConfirmedFailure(event: Evidence): boolean {
  // Partial/STT-uncertain observations stay auditable but cannot manufacture
  // a fragile item by themselves.
  return evidenceOutcomeFor(event) === EvidenceResult.FAILURE;
}

function productiveObservation(event: Evidence): boolean {
  return event.type === EvidenceType.PROMPTED_RECALL_SUCCESS ||
    event.type === EvidenceType.PROMPTED_RECALL_FAILURE ||
    event.type === EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS ||
    event.type === EvidenceType.PRODUCTION_ERROR ||
    event.type === EvidenceType.FLUENCY_SUCCESS ||
    event.type === EvidenceType.REPAIR_SUCCESS ||
    event.type === EvidenceType.REPAIR_FAILURE;
}

function evidenceSummary(event: Evidence): FragileFailureSummary {
  const metadata = evidenceObservationMetadata(event);
  return {
    evidenceId: event.id,
    type: event.type,
    createdAt: event.createdAt,
    result: evidenceOutcomeFor(event),
    ...(metadata.context !== undefined ? { context: metadata.context } : {}),
    ...(metadata.errorCategory !== undefined ? { errorCategory: metadata.errorCategory } : {}),
    ...(metadata.producedForm !== undefined ? { producedForm: metadata.producedForm } : {}),
    ...(metadata.targetForm !== undefined ? { targetForm: metadata.targetForm } : {}),
    ...(metadata.selfCorrected !== undefined ? { selfCorrected: metadata.selfCorrected } : {}),
    ...(metadata.elicitation !== undefined ? { elicitation: metadata.elicitation } : {}),
    ...(metadata.supportLevel !== undefined ? { supportLevel: metadata.supportLevel } : {}),
    ...(event.latencyMs !== undefined ? { latencyMs: event.latencyMs } : {}),
  };
}

function contextLabel(context: EvidenceContext | undefined): string {
  return (context ?? "unknown").replace(/_/g, " ");
}

function recommendedContext(
  failureContext: EvidenceContext | undefined,
  successfulContext: EvidenceContext | undefined,
): EvidenceContext {
  if (failureContext === EvidenceContext.FAST_NARRATION) return EvidenceContext.FREE_NARRATION;
  if (failureContext === EvidenceContext.FREE_NARRATION) return EvidenceContext.CONVERSATION;
  if (failureContext === EvidenceContext.CONVERSATION) return EvidenceContext.CONTROLLED_SENTENCE;
  if (failureContext === EvidenceContext.CONTROLLED_SENTENCE) return EvidenceContext.ISOLATED;
  if (failureContext === EvidenceContext.ISOLATED) return EvidenceContext.CONTROLLED_SENTENCE;
  if (successfulContext === EvidenceContext.FAST_NARRATION || successfulContext === EvidenceContext.FREE_NARRATION) {
    return EvidenceContext.CONVERSATION;
  }
  return EvidenceContext.CONTROLLED_SENTENCE;
}

function maxItems(value: number | undefined): number {
  const maximum = value ?? EVIDENCE_QUALITY_TUNING.fragile.maxItems;
  if (!Number.isInteger(maximum) || maximum < 1) return EVIDENCE_QUALITY_TUNING.fragile.maxItems;
  return Math.min(maximum, EVIDENCE_QUALITY_TUNING.fragile.maxItems);
}

function failureReason(
  latestFailure: Evidence,
  latestFailureContext: EvidenceContext | undefined,
  successfulContext: EvidenceContext | undefined,
  failures: readonly Evidence[],
  successes: readonly Evidence[],
  progress: ItemProgress,
): string {
  const failureRank = latestFailureContext === undefined ? -1 : CONTEXT_RANK[latestFailureContext];
  const successRank = successfulContext === undefined ? -1 : CONTEXT_RANK[successfulContext];
  const highLoadFailure = failureRank >= CONTEXT_RANK[EvidenceContext.CONVERSATION];
  const hasLoadTransition = highLoadFailure && successfulContext !== undefined && successRank < failureRank;
  const selfCorrections = progress.selfCorrectionCount ?? 0;
  const lowAutomaticity = progress.productiveMastery >= EVIDENCE_QUALITY_TUNING.fragile.productiveMastery &&
    progress.automaticity < EVIDENCE_QUALITY_TUNING.fragile.automaticity;

  if (hasLoadTransition) {
    return `Known in ${contextLabel(successfulContext)} but failed under ${contextLabel(latestFailureContext)}.`;
  }
  if (lowAutomaticity) {
    return "Productive knowledge is ahead of automaticity; retrieval becomes unreliable under load.";
  }
  if (selfCorrections > 0) {
    return `Repeated repair is needed (${selfCorrections} self-correction${selfCorrections === 1 ? "" : "s"}).`;
  }
  if (failures.length >= EVIDENCE_QUALITY_TUNING.fragile.repeatedFailureCount) {
    return `Repeated confirmed failures (${failures.length}) indicate an unstable item.`;
  }
  if (successes.length > 0 && successes.every((event) => {
    const metadata = evidenceObservationMetadata(event);
    return metadata.elicitation !== undefined && metadata.elicitation !== "free";
  })) {
    return "Succeeds with support but has not yet held during cold retrieval.";
  }
  return `Known item has a recent ${latestFailure.type.replace(/_/g, " ")} failure.`;
}

/**
 * Derive a bounded list of known-but-load-sensitive items.  The function only
 * consumes persisted observations and derived progress; it does not assign a
 * score or use fuzzy/AI ranking.  Ordering is newest confirmed failure first,
 * then stable item id, so replaying the same evidence is byte-for-byte stable.
 */
export function deriveFragileItems(input: FragileItemsInput): FragileItem[] {
  const byItem = new Map<string, Evidence[]>();
  for (const event of input.evidence) {
    if (!event.itemId || !productiveObservation(event)) continue;
    const events = byItem.get(event.itemId) ?? [];
    events.push(event);
    byItem.set(event.itemId, events);
  }
  const progressByItem = new Map((input.itemProgress ?? []).map((progress) => [progress.itemId, progress]));
  const candidates: Array<{ item: FragileItem; at: number }> = [];

  for (const [itemId, rawEvents] of byItem.entries()) {
    const events = rawEvents.slice().sort(compareEvidence);
    const failures = events.filter(isConfirmedFailure).sort(latestFirst);
    if (failures.length === 0) continue;
    const successes = events.filter(isSuccess).sort(compareEvidence);
    const derived = deriveItemProgress(itemId, events);
    const progress = progressByItem.get(itemId) ?? derived;
    const latestFailure = failures[0]!;
    const latestFailureContext = evidenceContext(latestFailure);
    const beforeFailure = successes.filter((event) => compareEvidence(event, latestFailure) < 0);
    const successfulContext = beforeFailure
      .filter((event) => evidenceContext(event) !== undefined)
      .map(evidenceContext)
      .at(-1);
    const hasKnownProductiveSignal = progress.productiveMastery >= EVIDENCE_QUALITY_TUNING.fragile.productiveMastery ||
      progress.spontaneousProductionCount > 0 ||
      progress.recallCount > 0;
    if (!hasKnownProductiveSignal) continue;

    const failureRank = latestFailureContext === undefined ? -1 : CONTEXT_RANK[latestFailureContext];
    const successfulRank = successfulContext === undefined ? -1 : CONTEXT_RANK[successfulContext];
    const loadSensitive = failureRank >= CONTEXT_RANK[EvidenceContext.CONVERSATION] &&
      successfulContext !== undefined && successfulRank < failureRank;
    const lowAutomaticity = progress.productiveMastery >= EVIDENCE_QUALITY_TUNING.fragile.productiveMastery &&
      progress.automaticity < EVIDENCE_QUALITY_TUNING.fragile.automaticity &&
      successes.length >= EVIDENCE_QUALITY_TUNING.fragile.minimumSuccesses;
    const repeatedFailure = failures.length >= EVIDENCE_QUALITY_TUNING.fragile.repeatedFailureCount && successes.length > 0;
    const selfCorrected = (progress.selfCorrectionCount ?? 0) > 0 && successes.length > 0;
    const supportedOnly = successes.length > 0 && successes.every((event) => {
      const metadata = evidenceObservationMetadata(event);
      return metadata.elicitation !== undefined && metadata.elicitation !== "free";
    });
    if (!loadSensitive && !lowAutomaticity && !repeatedFailure && !selfCorrected && !supportedOnly) continue;

    const fragile: FragileItem = {
      itemId,
      reason: failureReason(
        latestFailure,
        latestFailureContext,
        successfulContext,
        failures,
        successes,
        progress,
      ),
      latestFailure: evidenceSummary(latestFailure),
      ...(successfulContext !== undefined ? { lastSuccessfulContext: successfulContext } : {}),
      recommendedContext: recommendedContext(latestFailureContext, successfulContext),
    };
    candidates.push({ item: fragile, at: timeOf(latestFailure) });
  }

  return candidates
    .sort((left, right) => right.at - left.at || left.item.itemId.localeCompare(right.item.itemId))
    .slice(0, maxItems(input.maxItems))
    .map(({ item }) => item);
}

export const deriveFragileItemList = deriveFragileItems;
export const getFragileItems = deriveFragileItems;
