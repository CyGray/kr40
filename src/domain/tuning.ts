import type { EvidenceType, SkillKey } from "./types";

/**
 * Small, reviewable knobs for deterministic adaptation. Keep formulas in the
 * planner; keep values here so a tuning change cannot hide in a branch.
 */
export const PLANNER_TUNING = {
  outputNeglectRatio: 0.75,
  receptiveProductiveGap: 0.25,
  weakestSkillMinimumRatio: 0.25,
  conferencePhaseDay: 21,
  finalSimulationDay: 36,
  bossNearDays: 7,
  bossProximityDays: 3,
  cooldownSessionCount: 3,
  diversitySessionCount: 2,
  maxReviewQueueItems: 20,
  /** Planner inputs are adapters' recent windows, never lifetime history. */
  recentEvidenceWindow: 50,
  recentSessionWindow: 25,
  recentHistoryWindow: 20,
  maxRecentFailureItems: 20,
  maxCatchUpMinutes: 40,
  duePileThreshold: 20,
  multiNeglectThreshold: 2,
} as const;

export const MOMENTUM_WEIGHTS = {
  consistency: 0.45,
  volume: 0.35,
  balance: 0.2,
} as const;

export const READINESS_TUNING_WEIGHTS: Readonly<Record<SkillKey, number>> = {
  speaking: 0.25,
  listening: 0.2,
  conference: 0.2,
  productiveVocabulary: 0.15,
  automaticity: 0.1,
  grammarChunks: 0.05,
  pronunciation: 0.05,
};

/**
 * A skill percentage represents broad usable proficiency, not the hit rate of
 * a tiny practice sample. Item drills therefore count as narrow evidence,
 * while assessment and session observations generalize more strongly.
 */
export const SKILL_PROFICIENCY_TUNING = {
  evidenceWeightForFullScale: 12,
  contextsForFullBreadth: 4,
  minimumBreadthFactor: 0.8,
  itemEvidenceReach: 0.2,
  standaloneEvidenceReach: 0.35,
  sessionEvidenceReach: 0.5,
  assessmentEvidenceReach: 1,
} as const;

export interface MasteryEvidenceDelta {
  receptive: number;
  productive: number;
  automaticity: number;
}

/** Existing evidence deltas, centralized without changing their values. */
export const MASTERY_EVIDENCE_DELTAS: Readonly<Record<EvidenceType, MasteryEvidenceDelta>> = {
  encounter: { receptive: 0, productive: 0, automaticity: 0 },
  recognition_success: { receptive: 0.12, productive: 0.02, automaticity: 0 },
  recognition_failure: { receptive: -0.08, productive: -0.04, automaticity: 0 },
  prompted_recall_success: { receptive: 0.04, productive: 0.15, automaticity: 0.02 },
  prompted_recall_failure: { receptive: -0.04, productive: -0.1, automaticity: -0.04 },
  spontaneous_production_success: { receptive: 0.03, productive: 0.18, automaticity: 0.12 },
  production_error: { receptive: 0, productive: -0.12, automaticity: -0.1 },
  listening_comprehension_success: { receptive: 0.12, productive: 0, automaticity: 0.01 },
  listening_comprehension_failure: { receptive: -0.1, productive: 0, automaticity: -0.02 },
  fluency_success: { receptive: 0.02, productive: 0.05, automaticity: 0.16 },
  repair_success: { receptive: 0.01, productive: 0.05, automaticity: 0.03 },
  repair_failure: { receptive: 0, productive: -0.04, automaticity: -0.03 },
};
