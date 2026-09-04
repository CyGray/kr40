import type { EvidenceContext, EvidenceElicitation, EvidenceType, SkillKey } from "./types";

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

/**
 * Deterministic evidence-quality knobs.  These values describe the strength
 * of an observed attempt; they are deliberately kept outside MCP/adapters so
 * callers can never turn them into direct mastery setters.
 */
export const EVIDENCE_QUALITY_TUNING = {
  elicitationMultiplier: {
    free: 1,
    semantic_prompt: 0.8,
    translation_prompt: 0.65,
    partial_hint: 0.45,
    after_correction: 0.35,
    immediate_repeat: 0.2,
  } satisfies Record<EvidenceElicitation, number>,
  supportMultiplier: {
    0: 1,
    1: 0.8,
    2: 0.55,
    3: 0.3,
  } satisfies Record<0 | 1 | 2 | 3, number>,
  /** A speech repair is evidence of useful recovery, but not cold production. */
  selfCorrectionMultiplier: 0.6,
  selfCorrectionAutomaticityMultiplier: 0.7,
  /** Unclear speech recognition is retained but cannot count as a confirmed error. */
  uncertainErrorMultiplier: 0.2,
  partialResultMultiplier: 0.5,
  /** Context load multiplier for automaticity deltas. */
  contextAutomaticityMultiplier: {
    isolated: 0.25,
    controlled_sentence: 0.45,
    conversation: 0.75,
    free_narration: 1,
    fast_narration: 1,
  } satisfies Record<EvidenceContext, number>,
  /** Latency is only applied when the observation actually includes latency. */
  latency: {
    fastMs: 700,
    comfortableMs: 1_500,
    slowMs: 3_000,
    ceilingMs: 5_000,
    fastMultiplier: 1,
    comfortableMultiplier: 0.8,
    slowMultiplier: 0.55,
    ceilingMultiplier: 0.25,
  },
  /** Minimum signal needed before an item is considered known-but-fragile. */
  fragile: {
    productiveMastery: 0.25,
    automaticity: 0.45,
    minimumSuccesses: 1,
    repeatedFailureCount: 2,
    maxItems: 20,
  },
} as const;
