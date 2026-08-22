import {
  CONFERENCE_RELEVANCE_THRESHOLD,
  CONFERENCE_REVIEW_INTERVAL_CAP_DAYS,
  FAILED_REVIEW_INTERVAL_DAYS,
  MISSION_END_DATE,
  MISSION_START_DATE,
  MISSION_REVIEW_INTERVAL_CAP_DAYS,
  REVIEW_INTERVAL_DAYS,
} from "./constants";
import { evidenceResultForType } from "./mastery";
import { addMissionDays, daysBetweenMissionDates, missionDateStartIso, toMissionDate } from "./mission";
import type { DateLike } from "./mission";
import { clampUnit, nonNegativeInteger } from "./numbers";
import { EvidenceResult, EvidenceType, MasteryStage } from "./types";
import type { Evidence, ItemProgress, LearningItem, ISODate, ISODateTime } from "./types";

export interface ReviewScheduleOptions {
  missionCapDays?: number;
  conferenceCapDays?: number;
  conferenceRelevanceThreshold?: number;
  failedIntervalDays?: number;
}

export interface ReviewScheduleInput {
  item: LearningItem;
  progress: ItemProgress;
  asOf?: DateLike;
  now?: DateLike;
  lastEvidence?: Evidence;
  options?: ReviewScheduleOptions;
}

export interface ReviewSchedule {
  dueAt: ISODateTime;
  dueDate: ISODate;
  intervalDays: number;
  baseIntervalDays: number;
  stage: MasteryStage;
  conferenceAdjusted: boolean;
  missionCapped: boolean;
}

function relevanceOf(item: LearningItem): number {
  // Stored domain values are [0, 1]; accepting percentages keeps migrations forgiving.
  return clampUnit(item.conferenceRelevance > 1 ? item.conferenceRelevance / 100 : item.conferenceRelevance);
}

function failedEvidence(progress: ItemProgress, evidence?: Evidence): boolean {
  return (
    (evidence !== undefined && evidenceResultForType(evidence.type) === EvidenceResult.FAILURE) ||
    evidence?.type === EvidenceType.RECOGNITION_FAILURE ||
    evidence?.type === EvidenceType.PROMPTED_RECALL_FAILURE ||
    evidence?.type === EvidenceType.PRODUCTION_ERROR ||
    evidence?.type === EvidenceType.LISTENING_COMPREHENSION_FAILURE ||
    evidence?.type === EvidenceType.REPAIR_FAILURE ||
    progress.lastEvidenceResult === EvidenceResult.FAILURE
  );
}

export function initialReviewIntervalDays(
  item: LearningItem,
  progress: ItemProgress,
  lastEvidence?: Evidence,
  options: ReviewScheduleOptions = {},
): number {
  const failedInterval = Math.max(1, nonNegativeInteger(options.failedIntervalDays ?? FAILED_REVIEW_INTERVAL_DAYS));
  if (failedEvidence(progress, lastEvidence)) return failedInterval;

  const base = REVIEW_INTERVAL_DAYS[progress.stage];
  const relevance = relevanceOf(item);
  const conferenceThreshold = clampUnit(
    options.conferenceRelevanceThreshold ?? CONFERENCE_RELEVANCE_THRESHOLD,
  );
  const conferenceAdjusted = relevance >= conferenceThreshold;
  const conferenceCap = Math.max(
    1,
    nonNegativeInteger(options.conferenceCapDays ?? CONFERENCE_REVIEW_INTERVAL_CAP_DAYS),
  );
  const missionCap = Math.max(
    1,
    nonNegativeInteger(options.missionCapDays ?? MISSION_REVIEW_INTERVAL_CAP_DAYS),
  );
  return Math.max(1, Math.min(base, conferenceAdjusted ? conferenceCap : missionCap));
}

export const getInitialReviewIntervalDays = initialReviewIntervalDays;

export function scheduleInitialReview(input: ReviewScheduleInput): ReviewSchedule;
export function scheduleInitialReview(
  item: LearningItem,
  progress: ItemProgress,
  asOf: DateLike,
  lastEvidence?: Evidence,
  options?: ReviewScheduleOptions,
): ReviewSchedule;
export function scheduleInitialReview(
  inputOrItem: ReviewScheduleInput | LearningItem,
  progress?: ItemProgress,
  asOfArg?: DateLike,
  lastEvidence?: Evidence,
  options?: ReviewScheduleOptions,
): ReviewSchedule {
  const input: ReviewScheduleInput = "item" in inputOrItem
    ? inputOrItem
    : { item: inputOrItem, progress: progress!, asOf: asOfArg!, lastEvidence, options };
  const asOf = input.asOf ?? input.now;
  if (asOf === undefined) throw new TypeError("scheduleInitialReview requires asOf/now");
  const localDate = toMissionDate(asOf);
  const baseIntervalDays = REVIEW_INTERVAL_DAYS[input.progress.stage];
  const intervalBeforeMissionCap = initialReviewIntervalDays(
    input.item,
    input.progress,
    input.lastEvidence,
    input.options,
  );
  const relevance = relevanceOf(input.item);
  const conferenceThreshold = clampUnit(
    input.options?.conferenceRelevanceThreshold ?? CONFERENCE_RELEVANCE_THRESHOLD,
  );
  const conferenceAdjusted = relevance >= conferenceThreshold && !failedEvidence(input.progress, input.lastEvidence);

  let intervalDays = intervalBeforeMissionCap;
  let missionCapped = false;
  if (localDate >= MISSION_START_DATE && localDate < MISSION_END_DATE) {
    const daysToMissionEnd = daysBetweenMissionDates(localDate, MISSION_END_DATE);
    const capped = Math.min(intervalDays, Math.max(1, daysToMissionEnd));
    missionCapped = capped !== intervalDays;
    intervalDays = capped;
  }

  const dueDate = addMissionDays(localDate, intervalDays);
  return {
    dueAt: missionDateStartIso(dueDate),
    dueDate,
    intervalDays,
    baseIntervalDays,
    stage: input.progress.stage,
    conferenceAdjusted,
    missionCapped,
  };
}

export const scheduleReview = scheduleInitialReview;
export const getNextReview = scheduleInitialReview;
