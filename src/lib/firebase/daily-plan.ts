import type { Firestore } from "firebase-admin/firestore";

import { curriculumTemplateForDay } from "../../data/kr40-seed";
import { deriveAdaptiveDailyPlan } from "../../domain/planner";
import {
  ALL_STRANDS,
  CurriculumActivityType,
  type AdaptiveDailyPlanInput,
  type CurriculumActivity,
  type CurriculumPlan,
  type NextBestActionDiagnostics,
  type StrandKey,
} from "../../domain/types";
import { toMissionDate } from "../../domain/mission";
import { assertDateKey, assertUserUid, curriculumRef, todayDateKey } from "./paths";
import { activityIdAliases } from "./coaching-state";

type RecordLike = Record<string, unknown>;

function isRecord(value: unknown): value is RecordLike {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.entries(value as RecordLike)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
    .join(",")}}`;
}

function planSemanticValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(planSemanticValue);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => key !== "generatedAt" && key !== "updatedAt")
      .map(([key, entry]) => [key, planSemanticValue(entry)]),
  );
}

function missionDateFor(value: string): string | undefined {
  try {
    return toMissionDate(value);
  } catch {
    return undefined;
  }
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function strand(value: unknown): StrandKey | undefined {
  return typeof value === "string" && (ALL_STRANDS as readonly string[]).includes(value)
    ? value as StrandKey
    : undefined;
}

function activityType(value: unknown, fallback: StrandKey): CurriculumActivity["type"] {
  if (typeof value === "string" && (Object.values(CurriculumActivityType) as readonly string[]).includes(value)) {
    return value as CurriculumActivity["type"];
  }
  return fallback;
}

function diagnostics(value: unknown): NextBestActionDiagnostics | undefined {
  if (!isRecord(value) || typeof value.priority !== "number") return undefined;
  const reasons = stringList(value.reasons);
  const sourceSignals = stringList(value.sourceSignals);
  const candidateSummary = stringList(value.candidateSummary);
  if (reasons.length === 0 && sourceSignals.length === 0 && candidateSummary.length === 0) return undefined;
  return { priority: value.priority, reasons, sourceSignals, candidateSummary };
}

function activityFromFirestore(value: unknown): CurriculumActivity | undefined {
  if (!isRecord(value)) return undefined;
  const activityStrand = strand(value.strand);
  if (!activityStrand || typeof value.id !== "string" || typeof value.title !== "string") return undefined;
  return {
    id: value.id,
    type: activityType(value.type, activityStrand),
    strand: activityStrand,
    title: value.title,
    targetMinutes: typeof value.targetMinutes === "number" ? value.targetMinutes : 40,
    minimumMinutes: typeof value.minimumMinutes === "number" ? value.minimumMinutes : 10,
    ...(typeof value.reason === "string" ? { reason: value.reason } : {}),
    ...(typeof value.priority === "number" ? { priority: value.priority } : {}),
    ...(stringList(value.itemIds).length > 0 ? { itemIds: stringList(value.itemIds) } : {}),
    ...(stringList(value.scenarioIds).length > 0 ? { scenarioIds: stringList(value.scenarioIds) } : {}),
    ...(typeof value.status === "string" ? { status: value.status as CurriculumActivity["status"] } : {}),
    ...(typeof value.explanation === "string" ? { explanation: value.explanation } : {}),
    ...(stringList(value.signals).length > 0 ? { signals: stringList(value.signals) } : {}),
    ...(diagnostics(value.diagnostics) ? { diagnostics: diagnostics(value.diagnostics) } : {}),
    ...(stringList(value.reasons).length > 0 ? { reasons: stringList(value.reasons) } : {}),
    ...(stringList(value.sourceSignals).length > 0 ? { sourceSignals: stringList(value.sourceSignals) } : {}),
    ...(stringList(value.candidateSummary).length > 0 ? { candidateSummary: stringList(value.candidateSummary) } : {}),
  };
}

/** Parse only the explicit curriculum shape; malformed plans fall back safely. */
export function curriculumPlanFromFirestore(
  value: RecordLike | undefined,
  date: string,
  missionDay: number,
): CurriculumPlan | undefined {
  if (!value || !Array.isArray(value.activities)) return undefined;
  const activities = value.activities
    .map(activityFromFirestore)
    .filter((entry): entry is CurriculumActivity => entry !== undefined);
  if (activities.length === 0) return undefined;
  const nextBestAction = activityFromFirestore(value.nextBestAction);
  const stretch = activityFromFirestore(value.stretch);
  return {
    id: typeof value.id === "string" ? value.id : `day-${String(missionDay).padStart(2, "0")}-adaptive`,
    date,
    missionDay,
    activities,
    ...(value.mode === "full" || value.mode === "minimum" ? { mode: value.mode } : {}),
    ...(typeof value.totalTargetMinutes === "number" ? { totalTargetMinutes: value.totalTargetMinutes } : {}),
    ...(value.minimumDay === true ? { minimumDay: true } : {}),
    ...(stringList(value.focus).length > 0 ? { focus: stringList(value.focus) } : {}),
    ...(value.adaptive === true ? { adaptive: true } : {}),
    ...(stringList(value.productiveReviewItemIds).length > 0
      ? { productiveReviewItemIds: stringList(value.productiveReviewItemIds) }
      : {}),
    ...(Array.isArray(value.adaptiveSignals) ? { adaptiveSignals: stringList(value.adaptiveSignals) } : {}),
    ...(nextBestAction ? { nextBestAction } : {}),
    ...(stretch ? { stretch } : {}),
    ...(typeof value.generatedAt === "string" ? { generatedAt: value.generatedAt } : {}),
    ...(typeof value.updatedAt === "string" ? { updatedAt: value.updatedAt } : {}),
  };
}

function defaultPlan(date: string, missionDay: number): CurriculumPlan {
  const safeDay = Math.max(1, Math.min(40, Math.trunc(missionDay)));
  return { ...curriculumTemplateForDay(safeDay), date, missionDay: safeDay };
}

export type DailyPlanProjectionInput = Omit<AdaptiveDailyPlanInput, "basePlan"> & {
  date: string;
  basePlan?: CurriculumPlan;
  /** Durable completion facts are separate from minutes and never imply score. */
  completedActivityIds?: readonly string[];
};

export type DualCurriculumPlan = CurriculumPlan & {
  fullPlan: CurriculumPlan;
  minimumPlan: CurriculumPlan;
};

/** Pure adapter entry point used by repository rebuilds and unit tests. */
export function deriveCurrentDailyPlan(input: DailyPlanProjectionInput): CurriculumPlan {
  const date = assertDateKey(input.date);
  const missionDay = Math.max(1, Math.min(40, Math.trunc(input.missionDay ?? 1)));
  const basePlan = input.basePlan ?? defaultPlan(date, missionDay);
  const plan = deriveAdaptiveDailyPlan({ ...input, basePlan, missionDay });
  return reconcileCompletedActivities(plan, input.completedActivityIds, input.today);
}

function completionMatchesActivity(
  activityId: string,
  completedActivityIds: ReadonlySet<string>,
): boolean {
  if (completedActivityIds.has(activityId)) return true;
  try {
    return activityIdAliases(activityId).some((alias) => completedActivityIds.has(alias));
  } catch {
    return false;
  }
}

/**
 * Keep the persisted curriculum status aligned with durable completion facts
 * and strand minutes. The read-model repository repeats this reconciliation
 * for old plans, while doing it here prevents raw curriculum reads from
 * advertising a completed activity as `not_started`.
 */
function reconcileCompletedActivities(
  plan: CurriculumPlan,
  completedActivityIds: readonly string[] | undefined,
  today: AdaptiveDailyPlanInput["today"],
): CurriculumPlan {
  if ((!completedActivityIds || completedActivityIds.length === 0) && !today) return plan;
  const completed = new Set(completedActivityIds ?? []);
  return {
    ...plan,
    activities: plan.activities.map((activity) => {
      const complete = completionMatchesActivity(activity.id, completed) ||
        (today?.[activity.strand] ?? 0) >= activity.targetMinutes;
      const inProgress = (today?.[activity.strand] ?? 0) > 0;
      return complete
        ? { ...activity, status: "completed" }
        : inProgress
          ? { ...activity, status: "in_progress" }
          : activity;
    }),
  };
}

/** Persist one current-day plan after deriving it entirely from durable state. */
export async function persistCurrentDailyPlan(
  uid: string,
  db: Firestore,
  input: DailyPlanProjectionInput,
): Promise<DualCurriculumPlan> {
  const safeUid = assertUserUid(uid);
  const fullPlan = deriveCurrentDailyPlan({
    ...input,
    mode: "full",
    planMode: "full",
    dayMode: "full",
    minimumDay: false,
    isMinimumDay: false,
    minimum: false,
  });
  const minimumPlan = deriveCurrentDailyPlan({
    ...input,
    basePlan: fullPlan,
    mode: "minimum",
    planMode: "minimum",
    dayMode: "minimum",
    minimumDay: true,
    isMinimumDay: true,
    minimum: true,
  });
  const persistedPlan: DualCurriculumPlan = {
    ...fullPlan,
    fullPlan,
    minimumPlan,
  };
  const planRef = curriculumRef(db, safeUid, fullPlan.date);
  const existingSnapshot = await planRef.get();
  const existing = existingSnapshot.exists ? existingSnapshot.data() : undefined;
  const existingUpdatedAt = isRecord(existing) && typeof existing.updatedAt === "string"
    ? existing.updatedAt
    : undefined;
  const timestampStale = fullPlan.date === todayDateKey() && (
    !existingUpdatedAt || missionDateFor(existingUpdatedAt) !== fullPlan.date
  );
  if (
    !existing ||
    stableJson(planSemanticValue(existing)) !== stableJson(planSemanticValue(persistedPlan)) ||
    timestampStale
  ) {
    await planRef.set(persistedPlan);
  }
  return persistedPlan;
}
