import type { SkillKey, StrandKey } from "./types";

export const MISSION_ID = "kr40-iw-fcv-2026";
export const MISSION_TIMEZONE = "Asia/Manila";
export const MISSION_START_DATE = "2026-08-22";
export const MISSION_END_DATE = "2026-09-30";
export const CONFERENCE_START_DATE = "2026-09-30";
export const CONFERENCE_END_DATE = "2026-10-05";
export const CONFERENCE_DATE = CONFERENCE_START_DATE;
export const MISSION_DAYS = 40;
export const MISSION = {
  id: MISSION_ID,
  timezone: MISSION_TIMEZONE,
  startDate: MISSION_START_DATE,
  endDate: MISSION_END_DATE,
  conferenceStartDate: CONFERENCE_START_DATE,
  conferenceEndDate: CONFERENCE_END_DATE,
  totalDays: MISSION_DAYS,
} as const;

export const FOUR_STRANDS = ["input", "study", "output", "fluency"] as const satisfies readonly StrandKey[];
export const STRAND_TARGET_MINUTES: Readonly<Record<StrandKey, number>> = {
  input: 40,
  study: 40,
  output: 40,
  fluency: 40,
};
export const STRAND_MINIMUM_MINUTES: Readonly<Record<StrandKey, number>> = {
  input: 10,
  study: 10,
  output: 10,
  fluency: 10,
};
export const FOUR_STRAND_TARGET_MINUTES = STRAND_TARGET_MINUTES;
export const FOUR_STRAND_MINIMUM_MINUTES = STRAND_MINIMUM_MINUTES;
export const FULL_DAY_TARGET_MINUTES = 160;
export const MINIMUM_DAY_TARGET_MINUTES = 40;

/** Internal mission-readiness weights. Sum is exactly 1. */
export const READINESS_WEIGHTS: Readonly<Record<SkillKey, number>> = {
  speaking: 0.25,
  listening: 0.2,
  conference: 0.2,
  productiveVocabulary: 0.15,
  automaticity: 0.1,
  grammarChunks: 0.05,
  pronunciation: 0.05,
};
export const CONFERENCE_READINESS_WEIGHTS = READINESS_WEIGHTS;
export const SKILL_READINESS_WEIGHTS = READINESS_WEIGHTS;

/** Base review intervals from KR40 study context. */
export const REVIEW_INTERVAL_DAYS = {
  unseen: 1,
  encountered: 1,
  recognizable: 2,
  recallable: 4,
  productive: 7,
  automatic: 14,
} as const;

/** Keep initial reviews useful during finite mission, especially for conference items. */
export const MISSION_REVIEW_INTERVAL_CAP_DAYS = 7;
export const CONFERENCE_REVIEW_INTERVAL_CAP_DAYS = 3;
export const CONFERENCE_RELEVANCE_THRESHOLD = 0.7;
export const FAILED_REVIEW_INTERVAL_DAYS = 1;
