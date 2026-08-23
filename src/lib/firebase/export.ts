import { FieldPath, type Firestore } from "firebase-admin/firestore";

import {
  assertUserUid,
  conferenceContextRef,
  summaryRef,
  userCollection,
} from "./paths";
import { getFirebaseAdminDb } from "./admin";

type ExportCollectionName =
  | "items"
  | "evidence"
  | "progress"
  | "sessions"
  | "assessments"
  | "dailyLogs"
  | "scenarios"
  | "curriculum"
  | "checkpoints"
  | "coachingNotes"
  | "activityCompletions";

export type LearnerExportDocument = {
  id: string;
  data: Record<string, unknown>;
};

export type LearnerDataExport = {
  schema: "kr40.learner-data";
  version: 1;
  exportedAt: string;
  items: LearnerExportDocument[];
  evidence: LearnerExportDocument[];
  progress: LearnerExportDocument[];
  sessions: LearnerExportDocument[];
  assessments: LearnerExportDocument[];
  dailyLogs: LearnerExportDocument[];
  scenarios: LearnerExportDocument[];
  curriculum: LearnerExportDocument[];
  checkpoints: LearnerExportDocument[];
  coachingNotes: LearnerExportDocument[];
  activityCompletions: LearnerExportDocument[];
  conferenceContext: Record<string, unknown> | null;
  summary: Record<string, unknown> | null;
  truncated: Partial<Record<ExportCollectionName, boolean>>;
};

export type LearnerDataExportOptions = {
  /** Test/replay hook; production callers may omit this. */
  exportedAt?: string;
  limits?: Partial<Record<ExportCollectionName, number>>;
};

const DEFAULT_LIMITS: Readonly<Record<ExportCollectionName, number>> = {
  items: 500,
  evidence: 5_000,
  progress: 500,
  sessions: 500,
  assessments: 100,
  dailyLogs: 100,
  scenarios: 100,
  curriculum: 40,
  checkpoints: 40,
  coachingNotes: 100,
  activityCompletions: 200,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function jsonSafe(value: unknown): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.map(jsonSafe);
  if (typeof value === "object") {
    const maybeTimestamp = value as { toDate?: unknown };
    if (typeof maybeTimestamp.toDate === "function") {
      const date = maybeTimestamp.toDate.call(value);
      if (date instanceof Date) return date.toISOString();
    }
    if (value instanceof Uint8Array) {
      return Buffer.from(value).toString("base64");
    }
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, entry]) => {
        if (entry === undefined || typeof entry === "function") return [];
        return [[key, jsonSafe(entry)]];
      }),
    );
  }
  return null;
}

const ALWAYS_PRIVATE_EXPORT_KEYS = new Set([
  "idempotencyKey",
  "idempotencyKeys",
  "requestHash",
  "requestId",
  "replayOf",
  "replayCount",
  "retryCount",
  "replayed",
  "duplicate",
  "internal",
  "internalReplay",
  "internalMetadata",
]);

const OPERATION_ENVELOPE_KEYS = new Set([
  "operationEnvelope",
  "replayEnvelope",
  "internalEnvelope",
  "replayMetadata",
  "operationMetadata",
  "envelope",
  "replay",
]);

const PRIVATE_EXPORT_KEY_PATTERN = /token|secret|password|credential|authorization|cookie|private|apikey|bearer|admin|operation|idempotency|requesthash|requestid|replay|internal|semanticfingerprint/i;

function isPrivateExportKey(key: string): boolean {
  const normalized = key.replace(/[^a-z0-9]/gi, "").toLowerCase();
  return (
    ALWAYS_PRIVATE_EXPORT_KEYS.has(key) ||
    ALWAYS_PRIVATE_EXPORT_KEYS.has(normalized) ||
    OPERATION_ENVELOPE_KEYS.has(key) ||
    OPERATION_ENVELOPE_KEYS.has(normalized) ||
    key.toLowerCase() === "operation" ||
    PRIVATE_EXPORT_KEY_PATTERN.test(normalized)
  );
}

/** Remove replay/operation metadata without hiding legitimate learner fields. */
function scrubExportOperationalFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(scrubExportOperationalFields);
  if (!isRecord(value)) return value;

  return Object.fromEntries(
    Object.entries(value).flatMap(([key, entry]) => {
      if (isPrivateExportKey(key)) return [];
      return [[key, scrubExportOperationalFields(entry)]];
    }),
  );
}

function exportDocument(snapshot: { id: string; data: () => unknown }): LearnerExportDocument {
  const safe = scrubExportOperationalFields(jsonSafe(snapshot.data()));
  return {
    id: snapshot.id,
    data: isRecord(safe) ? safe : {},
  };
}

function safeLimit(
  requested: number | undefined,
  fallback: number,
): number {
  if (requested === undefined) return fallback;
  if (!Number.isInteger(requested) || requested < 1) throw new Error("Invalid export limit");
  return Math.min(requested, 5_000);
}

function sortDocuments(documents: LearnerExportDocument[]): LearnerExportDocument[] {
  return documents.slice().sort((left, right) => left.id.localeCompare(right.id));
}

/**
 * Read-only, allow-listed JSON export. It intentionally excludes idempotency,
 * bootstrap markers, arbitrary paths, and Firebase credentials/secrets.
 */
export async function exportLearnerData(
  uid: string,
  db?: Firestore,
  options: LearnerDataExportOptions = {},
): Promise<LearnerDataExport> {
  const safeUid = assertUserUid(uid);
  const firestore = db ?? getFirebaseAdminDb();
  const names: readonly ExportCollectionName[] = [
    "items",
    "evidence",
    "progress",
    "sessions",
    "assessments",
    "dailyLogs",
    "scenarios",
    "curriculum",
    "checkpoints",
    "coachingNotes",
    "activityCompletions",
  ];
  const collectionMap = {
    items: "languageItems",
    evidence: "evidence",
    progress: "itemProgress",
    sessions: "sessions",
    assessments: "assessments",
    dailyLogs: "dailyLogs",
    scenarios: "scenarios",
    curriculum: "curriculum",
    checkpoints: "checkpoints",
    coachingNotes: "coachingNotes",
    activityCompletions: "activityCompletions",
  } as const;
  const limits = Object.fromEntries(
    names.map((name) => [name, safeLimit(options.limits?.[name], DEFAULT_LIMITS[name])]),
  ) as Record<ExportCollectionName, number>;
  const [collectionSnapshots, conferenceSnapshot, summarySnapshot] = await Promise.all([
    Promise.all(names.map((name) =>
      userCollection(firestore, safeUid, collectionMap[name])
        .orderBy(FieldPath.documentId())
        .limit(limits[name] + 1)
        .get(),
    )),
    conferenceContextRef(firestore, safeUid).get(),
    summaryRef(firestore, safeUid).get(),
  ]);
  const collections = Object.fromEntries(names.map((name, index) => {
    const documents = sortDocuments(collectionSnapshots[index]!.docs.map(exportDocument));
    return [name, documents.slice(0, limits[name])];
  })) as Record<ExportCollectionName, LearnerExportDocument[]>;
  const truncated = Object.fromEntries(names
    .filter((name, index) => collectionSnapshots[index]!.size > limits[name])
    .map((name) => [name, true])) as Partial<Record<ExportCollectionName, boolean>>;
  const exportedAt = options.exportedAt ?? new Date().toISOString();
  if (typeof exportedAt !== "string" || exportedAt.length > 64 || Number.isNaN(Date.parse(exportedAt))) {
    throw new Error("Invalid export timestamp");
  }
  const conference = scrubExportOperationalFields(jsonSafe(conferenceSnapshot.exists ? conferenceSnapshot.data() : null));
  const summary = scrubExportOperationalFields(jsonSafe(summarySnapshot.exists ? summarySnapshot.data() : null));
  return {
    schema: "kr40.learner-data",
    version: 1,
    exportedAt: new Date(exportedAt).toISOString(),
    ...collections,
    conferenceContext: isRecord(conference) ? conference : null,
    summary: isRecord(summary) ? summary : null,
    truncated,
  };
}
