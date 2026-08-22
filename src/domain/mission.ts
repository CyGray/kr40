import {
  MISSION_DAYS,
  MISSION_END_DATE,
  MISSION_START_DATE,
  MISSION_TIMEZONE,
} from "./constants";

export type DateLike = Date | string | number;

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

/** Midnight in Manila, represented as an ISO instant for persistence. */
export function missionDateStartIso(date: string): string {
  return new Date(`${date}T00:00:00+08:00`).toISOString();
}

