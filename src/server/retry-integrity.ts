import { createHash } from "node:crypto";

import {
  MISSION_START_DATE,
  MISSION_END_DATE,
} from "../domain/constants";

/** Small grace around mission boundaries for timezone edges and late entry. */
const OCCURRED_AT_START_GRACE_MS = 36 * 60 * 60 * 1000;
const OCCURRED_AT_END_GRACE_MS = 72 * 60 * 60 * 1000;

export class RetryIntegrityConflictError extends Error {
  readonly code = "retry_integrity_conflict";
  readonly status = 409;
  readonly safe = true;

  constructor(message = "Idempotency key payload conflict") {
    super(message);
    this.name = "RetryIntegrityConflictError";
  }
}

export class RetryIntegrityInputError extends Error {
  readonly code = "invalid_request";
  readonly status = 400;
  readonly safe = true;

  constructor(message = "Invalid request") {
    super(message);
    this.name = "RetryIntegrityInputError";
  }
}

export function isRetryIntegrityConflict(error: unknown): error is RetryIntegrityConflictError {
  return error instanceof RetryIntegrityConflictError;
}

export function isRetryIntegrityInput(error: unknown): error is RetryIntegrityInputError {
  return error instanceof RetryIntegrityInputError;
}

function canonicalValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("Invalid request payload");
    return Object.is(value, -0) ? 0 : value;
  }
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(canonicalValue);
  if (typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, item]) => item !== undefined)
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
        .map(([key, item]) => [key, canonicalValue(item)]),
    );
  }
  throw new Error("Invalid request payload");
}

export function canonicalRequestJson(value: unknown): string {
  return JSON.stringify(canonicalValue(value));
}

export function requestHash(value: unknown): string {
  return createHash("sha256").update(canonicalRequestJson(value), "utf8").digest("hex");
}

function missionBoundaryIso(date: string): number {
  return new Date(`${date}T00:00:00.000+08:00`).getTime();
}

const OCCURRED_AT_MIN_MS = missionBoundaryIso(MISSION_START_DATE) - OCCURRED_AT_START_GRACE_MS;
const OCCURRED_AT_MAX_MS = missionBoundaryIso(MISSION_END_DATE) + 86_400_000 + OCCURRED_AT_END_GRACE_MS;

/** Normalize caller occurredAt and reject timestamps outside finite KR40 window. */
export function validateOccurredAt(value: string, field = "timestamp"): string {
  if (typeof value !== "string") throw new RetryIntegrityInputError(`Invalid ${field}`);
  const date = new Date(value);
  const time = date.getTime();
  if (Number.isNaN(time) || time < OCCURRED_AT_MIN_MS || time > OCCURRED_AT_MAX_MS) {
    throw new RetryIntegrityInputError(`Invalid ${field}`);
  }
  return date.toISOString();
}

export function assertRequestHash(existing: unknown, expected: string): void {
  if (existing !== expected) throw new RetryIntegrityConflictError();
}
