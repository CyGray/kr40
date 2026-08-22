"use client";

import { connectFirestoreEmulator, type Firestore } from "firebase/firestore";

import type {
  PwaEvidenceInput,
  PwaLearningSessionInput,
} from "../../api/pwa-schemas";
import type {
  LearningSnapshot,
  RecordEvidenceResult,
  RecordSessionResult,
} from "./repository";
import type {
  AssessmentObservationInput,
  AssessmentObservationResult,
  ConferenceContextInput,
  ConferenceContextWriteResult,
  LearnerWorkspace,
  ReviewResultsInput,
  ReviewResultsResult,
} from "./coach-repository";
import type { LearnerDataExport } from "./export";
import { currentKr40IdToken } from "./auth";
import { getFirebaseClient } from "./client";

export type FirebaseFirestoreEmulatorOptions = {
  host?: string;
  port?: number;
};

export type BootstrapResponse = {
  ok: true;
  uid: string;
  seedVersion: string;
  alreadySeeded: boolean;
  markerCreated: boolean;
  totalDocuments: number;
  seeded: {
    languageItems: number;
    curriculum: number;
    scenarios: number;
    baselineBossBattle: number;
  };
};

export type PwaLearningSessionRequest = Omit<
  PwaLearningSessionInput,
  "idempotencyKey" | "timestamp"
> &
  Partial<Pick<PwaLearningSessionInput, "idempotencyKey" | "timestamp">>;

export type PwaEvidenceRequest = Omit<
  PwaEvidenceInput,
  "idempotencyKey" | "timestamp"
> &
  Partial<Pick<PwaEvidenceInput, "idempotencyKey" | "timestamp">>;

export type PwaReviewResultsRequest = Omit<
  ReviewResultsInput,
  "idempotencyKey" | "timestamp" | "source"
> &
  Partial<Pick<ReviewResultsInput, "idempotencyKey" | "timestamp">>;

export type PwaConversationAssessmentRequest = Omit<
  AssessmentObservationInput,
  "idempotencyKey" | "timestamp" | "source"
> &
  Partial<Pick<AssessmentObservationInput, "idempotencyKey" | "timestamp">>;

export type PwaBossBattleRequest = PwaConversationAssessmentRequest;

export type PwaConferenceContextRequest = Omit<
  ConferenceContextInput,
  "idempotencyKey" | "timestamp" | "source"
> &
  Partial<Pick<ConferenceContextInput, "idempotencyKey" | "timestamp">>;

export type PwaLearningSnapshot = LearningSnapshot;
export type PwaLearnerWorkspace = LearnerWorkspace;
export type PwaLearnerDataExport = LearnerDataExport;

const connectedEmulatorDb = new WeakSet<object>();

function configuredFirestoreEndpoint(options?: FirebaseFirestoreEmulatorOptions): {
  host: string;
  port: number;
} | null {
  const configured = options?.host
    ?? process.env.NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_URL
    ?? process.env.NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST;
  const raw = configured?.trim();
  if (!raw) return null;

  const withoutScheme = raw.replace(/^https?:\/\//i, "");
  const match = /^(\[[^\]]+\]|[^:]+)(?::(\d+))?$/.exec(withoutScheme);
  const host = match?.[1]?.replace(/^\[|\]$/g, "") ?? withoutScheme;
  const parsedPort = match?.[2] ? Number(match[2]) : undefined;
  const port = options?.port
    ?? parsedPort
    ?? Number(process.env.NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_PORT ?? 8080);
  if (!host || !Number.isInteger(port) || port < 1 || port > 65_535) return null;
  return { host, port };
}

/** Connect browser Firestore to emulator only when public emulator config exists. */
export function connectKr40FirestoreEmulator(
  options?: FirebaseFirestoreEmulatorOptions,
): boolean {
  if (typeof window === "undefined") return false;
  const db = getFirebaseClient()?.db;
  const endpoint = configuredFirestoreEndpoint(options);
  if (!db || !endpoint) return false;
  if (connectedEmulatorDb.has(db)) return true;
  connectFirestoreEmulator(db, endpoint.host, endpoint.port);
  connectedEmulatorDb.add(db);
  return true;
}

export function getKr40Firestore(): Firestore | null {
  const db = getFirebaseClient()?.db ?? null;
  if (db) connectKr40FirestoreEmulator();
  return db;
}

function generatedIdempotencyKey(prefix: string): string {
  const uuid = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  return `${prefix}-${uuid}`;
}

/** Keep browser payloads free of server-owned identity/path/audit fields. */
function withoutServerOwnedFields<T extends object>(input: T): Omit<T, "uid" | "path" | "source"> {
  const safe = { ...input } as Record<string, unknown>;
  delete safe.uid;
  delete safe.path;
  delete safe.source;
  return safe as Omit<T, "uid" | "path" | "source">;
}

function safeClientError(status: number, fallback: string): Error {
  if (status === 400) return new Error("Invalid KR40 request");
  if (status === 401) return new Error("Firebase sign-in required");
  if (status === 403) return new Error("KR40 account not allowed");
  return new Error(fallback);
}

async function authenticatedJson<T>(
  path: string,
  init: { method: "GET" | "POST"; body?: string },
  fallback: string,
): Promise<T> {
  const idToken = await currentKr40IdToken(true);
  if (!idToken) throw new Error("Firebase sign-in required");

  const response = await fetch(path, {
    ...init,
    headers: {
      Authorization: `Bearer ${idToken}`,
      ...(init.body ? { "Content-Type": "application/json" } : {}),
    },
    cache: "no-store",
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok) throw safeClientError(response.status, fallback);
  return payload as T;
}

/** Call server bootstrap with a freshly verified Firebase ID token. */
export async function bootstrapCurrentUser(): Promise<BootstrapResponse> {
  return authenticatedJson<BootstrapResponse>(
    "/api/bootstrap",
    { method: "POST" },
    "KR40 bootstrap failed",
  );
}

export async function fetchLearningSnapshot(date?: string): Promise<PwaLearningSnapshot> {
  const query = date ? `?date=${encodeURIComponent(date)}` : "";
  return authenticatedJson<PwaLearningSnapshot>(
    `/api/learning/snapshot${query}`,
    { method: "GET" },
    "KR40 snapshot unavailable",
  );
}

export async function recordPwaLearningSession(
  input: PwaLearningSessionRequest,
): Promise<RecordSessionResult> {
  const body: PwaLearningSessionInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-session"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  };
  return authenticatedJson<RecordSessionResult>(
    "/api/learning/session",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 session could not be recorded",
  );
}

export async function recordPwaEvidence(input: PwaEvidenceRequest): Promise<RecordEvidenceResult> {
  const body: PwaEvidenceInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-evidence"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  };
  return authenticatedJson<RecordEvidenceResult>(
    "/api/learning/evidence",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 evidence could not be recorded",
  );
}

export async function fetchLearningWorkspace(date?: string): Promise<PwaLearnerWorkspace> {
  const query = date ? `?date=${encodeURIComponent(date)}` : "";
  return authenticatedJson<PwaLearnerWorkspace>(
    `/api/learning/workspace${query}`,
    { method: "GET" },
    "KR40 workspace unavailable",
  );
}

export async function recordPwaReviewResults(
  input: PwaReviewResultsRequest,
): Promise<ReviewResultsResult> {
  const body = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-reviews"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  } as ReviewResultsInput;
  return authenticatedJson<ReviewResultsResult>(
    "/api/learning/reviews",
    { method: "POST", body: JSON.stringify({ ...body }) },
    "KR40 reviews could not be recorded",
  );
}

export async function recordPwaConversationAssessment(
  input: PwaConversationAssessmentRequest,
): Promise<AssessmentObservationResult> {
  const body = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-assessment"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  } as AssessmentObservationInput;
  return authenticatedJson<AssessmentObservationResult>(
    "/api/learning/conversation-assessment",
    { method: "POST", body: JSON.stringify({ ...body }) },
    "KR40 conversation assessment could not be recorded",
  );
}

export async function recordPwaBossBattle(
  input: PwaBossBattleRequest,
): Promise<AssessmentObservationResult> {
  const body = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-boss"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  } as AssessmentObservationInput;
  return authenticatedJson<AssessmentObservationResult>(
    "/api/learning/boss-battle",
    { method: "POST", body: JSON.stringify({ ...body }) },
    "KR40 boss battle could not be recorded",
  );
}

export async function savePwaConferenceContext(
  input: PwaConferenceContextRequest,
): Promise<ConferenceContextWriteResult> {
  const body = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-context"),
    timestamp: input.timestamp ?? new Date().toISOString(),
  } as ConferenceContextInput;
  return authenticatedJson<ConferenceContextWriteResult>(
    "/api/learning/conference-context",
    { method: "POST", body: JSON.stringify({ ...body }) },
    "KR40 conference context could not be saved",
  );
}

export async function exportPwaLearnerData(): Promise<PwaLearnerDataExport> {
  return authenticatedJson<PwaLearnerDataExport>(
    "/api/export",
    { method: "GET" },
    "KR40 learner export unavailable",
  );
}

export const bootstrapKr40Data = bootstrapCurrentUser;
export const fetchLearnerSnapshot = fetchLearningSnapshot;
export const recordLearningSession = recordPwaLearningSession;
export const recordEvidence = recordPwaEvidence;
export const fetchLearnerWorkspace = fetchLearningWorkspace;
export const recordReviewResults = recordPwaReviewResults;
export const recordConversationAssessment = recordPwaConversationAssessment;
export const recordBossBattle = recordPwaBossBattle;
export const saveConferenceContext = savePwaConferenceContext;
export const exportLearnerData = exportPwaLearnerData;
