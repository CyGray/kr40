import { READINESS_WEIGHTS } from "./constants";
import { clampScore, roundScore } from "./numbers";
import type {
  ReadinessBreakdown,
  ReadinessResult,
  SkillKey,
  SkillScores,
} from "./types";

/** Calculate mission KPI from skill scores, never assigning mastery directly. */
export function calculateConferenceReadiness(
  scores: Partial<SkillScores>,
): number {
  return calculateConferenceReadinessResult(scores).score;
}

export function calculateConferenceReadinessResult(
  scores: Partial<SkillScores>,
): ReadinessResult {
  const breakdown: ReadinessBreakdown[] = (Object.keys(READINESS_WEIGHTS) as SkillKey[]).map(
    (skill) => {
      const score = clampScore(Number(scores[skill] ?? 0));
      const weight = READINESS_WEIGHTS[skill];
      return { skill, score, weight, contribution: score * weight };
    },
  );
  return {
    score: roundScore(breakdown.reduce((sum, part) => sum + part.contribution, 0)),
    breakdown,
  };
}

export const getConferenceReadiness = calculateConferenceReadiness;
export const calculateReadiness = calculateConferenceReadiness;

