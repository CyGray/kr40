import type { Firestore } from "firebase-admin/firestore";

import { curriculumTemplateForDay } from "../../data/kr40-seed";
import { deriveAdaptiveDailyPlan } from "../../domain/planner";
import {
  ALL_STRANDS,
  CurriculumActivityType,
  type AdaptiveDailyPlanInput,
  type CurriculumActivity,
  type CurriculumPlan,
  type StrandKey,
} from "../../domain/types";
import { assertDateKey, assertUserUid, curriculumRef } from "./paths";

type RecordLike = Record<string, unknown>;

function isRecord(value: unknown): value is RecordLike {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  return {
    id: typeof value.id === "string" ? value.id : `day-${String(missionDay).padStart(2, "0")}-adaptive`,
    date,
    missionDay,
    activities,
    ...(stringList(value.focus).length > 0 ? { focus: stringList(value.focus) } : {}),
    ...(value.adaptive === true ? { adaptive: true } : {}),
    ...(stringList(value.productiveReviewItemIds).length > 0
      ? { productiveReviewItemIds: stringList(value.productiveReviewItemIds) }
      : {}),
    ...(Array.isArray(value.adaptiveSignals) ? { adaptiveSignals: stringList(value.adaptiveSignals) } : {}),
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
};

/** Pure adapter entry point used by repository rebuilds and unit tests. */
export function deriveCurrentDailyPlan(input: DailyPlanProjectionInput): CurriculumPlan {
  const date = assertDateKey(input.date);
  const missionDay = Math.max(1, Math.min(40, Math.trunc(input.missionDay ?? 1)));
  const basePlan = input.basePlan ?? defaultPlan(date, missionDay);
  return deriveAdaptiveDailyPlan({ ...input, basePlan, missionDay });
}

/** Persist one current-day plan after deriving it entirely from durable state. */
export async function persistCurrentDailyPlan(
  uid: string,
  db: Firestore,
  input: DailyPlanProjectionInput,
): Promise<CurriculumPlan> {
  const safeUid = assertUserUid(uid);
  const plan = deriveCurrentDailyPlan(input);
  await curriculumRef(db, safeUid, plan.date).set(plan);
  return plan;
}
