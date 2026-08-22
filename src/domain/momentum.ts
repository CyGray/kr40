import {
  FOUR_STRANDS,
  FULL_DAY_TARGET_MINUTES,
  STRAND_TARGET_MINUTES,
} from "./constants";
import { addMissionDays, toMissionDate } from "./mission";
import { roundScore } from "./numbers";
import type {
  DailyLog,
  LearningSession,
  MomentumSummary,
  StrandKey,
  StrandMinutes,
} from "./types";

export interface MomentumInput {
  sessions?: readonly LearningSession[];
  dailyLogs?: readonly DailyLog[];
  asOf: string | Date | number;
}

const WEIGHTS = {
  consistency: 0.45,
  volume: 0.35,
  balance: 0.2,
} as const;

function emptyMinutes(): StrandMinutes {
  return { input: 0, study: 0, output: 0, fluency: 0 };
}

function safeMinutes(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.max(0, value)
    : 0;
}

function sessionMinutes(session: LearningSession): number {
  const durationSec = session.metrics?.durationSec ?? 0;
  // Daily logs use whole minutes; one short recorded session still counts.
  return durationSec > 0 ? Math.max(1, Math.round(durationSec / 60)) : 0;
}

function inWindow(date: string, start: string, end: string): boolean {
  return date >= start && date <= end;
}

function labelFor(score: number, days: number): string {
  if (days === 0) return "Ready to launch";
  if (score >= 80) return "Strong momentum";
  if (score >= 50) return "Building momentum";
  return "Momentum starting";
}

/**
 * Derive seven-day momentum from durable sessions (or, for pure callers, logs).
 * Formula is deliberately visible and stable: 45% consistency, 35% volume,
 * 20% Four-Strands balance.
 */
export function deriveSevenDayMomentum(input: MomentumInput): MomentumSummary {
  const end = toMissionDate(input.asOf);
  const start = addMissionDays(end, -6);
  const byStrand = emptyMinutes();
  const activeDates = new Set<string>();
  const sessions = input.sessions ?? [];

  for (const session of sessions) {
    const date = toMissionDate(session.startedAt);
    if (!inWindow(date, start, end)) continue;
    const minutes = sessionMinutes(session);
    if (minutes <= 0) continue;
    byStrand[session.strand ?? "output"] += minutes;
    activeDates.add(date);
  }

  // Logs fallback keeps function useful for consumers that only have the
  // durable daily projection. Repository rebuilds pass sessions, avoiding any
  // risk of counting both representations.
  if (sessions.length === 0) {
    for (const log of input.dailyLogs ?? []) {
      if (!inWindow(log.date, start, end)) continue;
      const dayTotal = FOUR_STRANDS.reduce(
        (sum, strand) => sum + safeMinutes(log.minutesByStrand[strand]),
        0,
      );
      if (dayTotal <= 0) continue;
      activeDates.add(log.date);
      for (const strand of FOUR_STRANDS) {
        byStrand[strand] += safeMinutes(log.minutesByStrand[strand]);
      }
    }
  }

  const learningMinutes = FOUR_STRANDS.reduce(
    (sum, strand) => sum + byStrand[strand],
    0,
  );
  const consistency = (activeDates.size / 7) * 100;
  const volume = Math.min(1, learningMinutes / (7 * FULL_DAY_TARGET_MINUTES)) * 100;
  const weeklyRatios = FOUR_STRANDS.map((strand) =>
    Math.min(1, byStrand[strand] / (7 * STRAND_TARGET_MINUTES[strand])),
  );
  const maxRatio = Math.max(...weeklyRatios, 0);
  const balance = maxRatio <= 0
    ? 0
    : (Math.min(...weeklyRatios) / maxRatio) * 100;
  const score = roundScore(
    consistency * WEIGHTS.consistency +
      volume * WEIGHTS.volume +
      balance * WEIGHTS.balance,
  );

  return {
    score,
    consistencyDays: activeDates.size,
    learningMinutes,
    targetMinutes: 7 * FULL_DAY_TARGET_MINUTES,
    byStrand,
    components: {
      consistency: roundScore(consistency),
      volume: roundScore(volume),
      balance: roundScore(balance),
      weights: WEIGHTS,
    },
    label: labelFor(score, activeDates.size),
  };
}

export const deriveMomentum = deriveSevenDayMomentum;
export const calculateSevenDayMomentum = deriveSevenDayMomentum;
export const derive7DayMomentum = deriveSevenDayMomentum;

/** Useful for tests and callers that need deterministic strand totals. */
export function projectSessionMinutes(durationSec: number): number {
  return durationSec > 0 ? Math.max(1, Math.round(durationSec / 60)) : 0;
}

export function emptyStrandMinutes(): StrandMinutes {
  return emptyMinutes();
}

export type MomentumStrand = StrandKey;
