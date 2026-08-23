import {
  MISSION_DAYS,
  MISSION_END_DATE,
  MISSION_START_DATE,
  MISSION_TIMEZONE,
} from "./constants";

export type DateLike = Date | string | number;

export type MissionActivityKind = "baseline" | "study";

/** A dated activity, where an omitted kind is a study activity. */
export interface MissionActivityDate {
  date: DateLike;
  kind?: MissionActivityKind;
  /** `type` is accepted for adapters that already use activity-type naming. */
  type?: MissionActivityKind;
}

export type MissionActivityInput = DateLike | MissionActivityDate;

export interface MissionDayModelInput {
  /** The mission-local date at which the model is evaluated. */
  asOf: DateLike;
  /** Baseline or study activities. Plain dates are study activities. */
  activityDates?: readonly MissionActivityInput[];
  /** Optional separate baseline records for stores that do not mix activity kinds. */
  baselineDates?: readonly DateLike[];
  /** Optional separate study records for stores that do not mix activity kinds. */
  studyDates?: readonly DateLike[];
}

export type MissionDayModelBaselineStatus = "pending" | "recorded";

/**
 * Mission progress keeps the planned calendar and actual practice counters
 * separate. A calendar day does not become a study day unless a non-baseline
 * activity occurred on it; skipped dates therefore never create catch-up debt.
 */
export interface MissionDayModel {
  /** Manila-local date used for this calculation. */
  asOfDate: string;
  /** Immutable plan/milestone day from the calendar (Aug 22 = 1, Sep 30 = 40). */
  plannedCalendarDay: number;
  /** True until the first non-baseline study date. */
  isDayZero: boolean;
  baselineStatus: MissionDayModelBaselineStatus;
  baselineDate: string | null;
  /** One-based index of the sorted unique study dates, capped at 40. */
  actualStudyDay: number;
  studyDates: readonly string[];
  /** The evaluated date only when it is an active study date. */
  currentStudyDate: string | null;
  /** Latest active study date at or before `asOfDate`. */
  lastStudyDate: string | null;
  /** Calendar days left in the planned mission, not a study backlog. */
  calendarDaysRemaining: number;
  /** Alias retained for consumers that use the existing snapshot field name. */
  daysRemaining: number;
  /** Missed calendar days are not debt and never turn into catch-up minutes. */
  hasBacklog: false;
  backlogDays: 0;
  catchUpDays: 0;
  catchUpRequired: false;
}

const DATE_PART_FORMATTER = new Intl.DateTimeFormat("en-US", {
  timeZone: MISSION_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

function toDate(value: DateLike): Date {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (Number.isNaN(date.getTime())) throw new RangeError(`Invalid date: ${String(value)}`);
  return date;
}

/** Normalize a date input and reject malformed YYYY-MM-DD values. */
function toValidatedMissionDate(value: DateLike): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    dateToUtcDay(value);
  }
  return toMissionDate(value);
}

/** Convert instant to Manila local calendar date without relying on host timezone. */
export function toMissionDate(value: DateLike): string {
  const parts = DATE_PART_FORMATTER.formatToParts(toDate(value));
  const values = Object.fromEntries(parts.map(({ type, value: part }) => [type, part]));
  return `${values.year}-${values.month}-${values.day}`;
}

function dateToUtcDay(date: string): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) throw new RangeError(`Invalid mission date: ${date}`);
  const timestamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const parsed = new Date(timestamp);
  if (
    parsed.getUTCFullYear() !== Number(match[1]) ||
    parsed.getUTCMonth() !== Number(match[2]) - 1 ||
    parsed.getUTCDate() !== Number(match[3])
  ) {
    throw new RangeError(`Invalid mission date: ${date}`);
  }
  return timestamp;
}

export function addMissionDays(date: string, days: number): string {
  const next = new Date(dateToUtcDay(date) + Math.trunc(days) * 86_400_000);
  return next.toISOString().slice(0, 10);
}

export function daysBetweenMissionDates(from: string, to: string): number {
  return Math.round((dateToUtcDay(to) - dateToUtcDay(from)) / 86_400_000);
}

/**
 * Return 0 before mission, 1..40 during mission, 40 after mission.
 * Clamping keeps UI/API consumers from needing a second post-mission branch.
 */
export function missionDayAt(value: DateLike): number {
  const day = daysBetweenMissionDates(MISSION_START_DATE, toMissionDate(value)) + 1;
  return Math.min(MISSION_DAYS, Math.max(0, day));
}

export const getMissionDay = missionDayAt;
export const missionDayForDate = missionDayAt;

export function daysRemainingAt(value: DateLike): number {
  return Math.max(0, MISSION_DAYS - missionDayAt(value));
}

export const getDaysRemaining = daysRemainingAt;

export function isMissionActiveAt(value: DateLike): boolean {
  const date = toMissionDate(value);
  return date >= MISSION_START_DATE && date <= MISSION_END_DATE;
}

function isMissionActivityDate(value: MissionActivityInput): value is MissionActivityDate {
  return typeof value === "object" && value !== null && !(value instanceof Date);
}

function activityDateAndKind(value: MissionActivityInput): { date: string; kind: MissionActivityKind } {
  if (!isMissionActivityDate(value)) {
    return { date: toValidatedMissionDate(value), kind: "study" };
  }

  const kind = value.kind ?? value.type ?? "study";
  if (value.kind !== undefined && value.type !== undefined && value.kind !== value.type) {
    throw new RangeError("Mission activity kind and type must agree");
  }
  if (kind !== "baseline" && kind !== "study") {
    throw new RangeError(`Invalid mission activity kind: ${String(kind)}`);
  }
  return { date: toValidatedMissionDate(value.date), kind };
}

function latestDate(dates: readonly string[]): string | null {
  return dates.length === 0 ? null : dates[dates.length - 1]!;
}

/**
 * Derive mission-day semantics from an evaluation date and activity history.
 *
 * `plannedCalendarDay` remains the calendar/milestone day. `actualStudyDay`
 * counts sorted unique non-baseline activity dates at or before the evaluated
 * date, so a first study session on Aug 23 is actual Day 1 while the plan is
 * calendar Day 2. Baseline activity is reported separately and does not count
 * as study. Missing dates do not create backlog or catch-up work.
 */
export function missionDayModelAt(input: MissionDayModelInput): MissionDayModel;
export function missionDayModelAt(
  asOf: DateLike,
  activityDates?: readonly MissionActivityInput[],
): MissionDayModel;
export function missionDayModelAt(
  inputOrAsOf: MissionDayModelInput | DateLike,
  positionalActivityDates: readonly MissionActivityInput[] = [],
): MissionDayModel {
  const input: MissionDayModelInput = typeof inputOrAsOf === "object" &&
      inputOrAsOf !== null && !(inputOrAsOf instanceof Date)
    ? inputOrAsOf as MissionDayModelInput
    : { asOf: inputOrAsOf as DateLike, activityDates: positionalActivityDates };
  const asOfDate = toValidatedMissionDate(input.asOf);
  const plannedCalendarDay = missionDayAt(asOfDate);
  const baselineDates = new Set<string>();
  const studyDates = new Set<string>();

  const addActivity = (value: MissionActivityInput): void => {
    const activity = activityDateAndKind(value);
    if (activity.date > asOfDate) return;
    if (activity.kind === "baseline") {
      baselineDates.add(activity.date);
      return;
    }
    // Study-day ordinals belong to the 40-day mission window. A pre-mission
    // practice record can remain durable evidence, but it must not silently
    // consume a KR40 study milestone.
    if (activity.date >= MISSION_START_DATE && activity.date <= MISSION_END_DATE) {
      studyDates.add(activity.date);
    }
  };

  for (const value of input.activityDates ?? []) addActivity(value);
  for (const value of input.baselineDates ?? []) {
    const date = toValidatedMissionDate(value);
    if (date <= asOfDate) baselineDates.add(date);
  }
  for (const value of input.studyDates ?? []) addActivity(value);

  const sortedStudyDates = [...studyDates].sort();
  const sortedBaselineDates = [...baselineDates].sort();
  const actualStudyDay = Math.min(MISSION_DAYS, sortedStudyDates.length);
  const currentStudyDate = studyDates.has(asOfDate) ? asOfDate : null;
  const lastStudyDate = latestDate(sortedStudyDates);
  const calendarDaysRemaining = daysRemainingAt(asOfDate);

  return {
    asOfDate,
    plannedCalendarDay,
    isDayZero: actualStudyDay === 0,
    baselineStatus: sortedBaselineDates.length > 0 ? "recorded" : "pending",
    baselineDate: latestDate(sortedBaselineDates),
    actualStudyDay,
    studyDates: sortedStudyDates,
    currentStudyDate,
    lastStudyDate,
    calendarDaysRemaining,
    daysRemaining: calendarDaysRemaining,
    hasBacklog: false,
    backlogDays: 0,
    catchUpDays: 0,
    catchUpRequired: false,
  };
}

export const getMissionDayModel = missionDayModelAt;

/** Midnight in Manila, represented as an ISO instant for persistence. */
export function missionDateStartIso(date: string): string {
  return new Date(`${date}T00:00:00+08:00`).toISOString();
}
