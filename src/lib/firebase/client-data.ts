"use client";

import { connectFirestoreEmulator, type Firestore } from "firebase/firestore";

import type {
  PwaEvidenceInput,
  PwaFinishCoachingSessionInput,
  PwaKoreanExposureInput,
  PwaLearningSessionInput,
  PwaRecordCoachingTurnInput,
  PwaRecordListeningAttemptInput,
  PwaStartCoachingSessionInput,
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
  "idempotencyKey"
> &
  Partial<Pick<PwaLearningSessionInput, "idempotencyKey">>;

export type PwaEvidenceRequest = Omit<
  PwaEvidenceInput,
  "idempotencyKey"
> &
  Partial<Pick<PwaEvidenceInput, "idempotencyKey">>;

export type PwaStartCoachingSessionRequest = Omit<PwaStartCoachingSessionInput, "idempotencyKey"> &
  Partial<Pick<PwaStartCoachingSessionInput, "idempotencyKey">>;
export type PwaRecordCoachingTurnRequest = Omit<PwaRecordCoachingTurnInput, "idempotencyKey"> &
  Partial<Pick<PwaRecordCoachingTurnInput, "idempotencyKey">>;
export type PwaFinishCoachingSessionRequest = Omit<PwaFinishCoachingSessionInput, "idempotencyKey"> &
  Partial<Pick<PwaFinishCoachingSessionInput, "idempotencyKey">>;
export type PwaRecordListeningAttemptRequest = Omit<PwaRecordListeningAttemptInput, "idempotencyKey"> &
  Partial<Pick<PwaRecordListeningAttemptInput, "idempotencyKey">>;
export type PwaKoreanExposureRequest = Omit<PwaKoreanExposureInput, "idempotencyKey"> &
  Partial<Pick<PwaKoreanExposureInput, "idempotencyKey">>;
export type PwaLiveCoachingResponse = Record<string, unknown>;

export type PwaReviewResultsRequest = Omit<
  ReviewResultsInput,
  "idempotencyKey" | "timestamp" | "source"
> &
  Partial<Pick<ReviewResultsInput, "idempotencyKey">>;

export type PwaConversationAssessmentRequest = Omit<
  AssessmentObservationInput,
  "idempotencyKey" | "timestamp" | "source" | "completedAt"
> &
  Partial<Pick<AssessmentObservationInput, "idempotencyKey">>;

export type PwaBossBattleRequest = PwaConversationAssessmentRequest;

export type PwaConferenceContextRequest = Omit<
  ConferenceContextInput,
  "idempotencyKey" | "timestamp" | "source"
> &
  Partial<Pick<ConferenceContextInput, "idempotencyKey">>;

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

/** Generate browser-owned retry identity; server owns receipt timestamp. */
export const createPwaIdempotencyKey = generatedIdempotencyKey;

/** Keep browser payloads free of server-owned identity/path/audit fields. */
function withoutServerOwnedFields<T extends object>(input: T): Omit<T, "uid" | "path" | "source" | "timestamp"> {
  const safe = { ...input } as Record<string, unknown>;
  delete safe.uid;
  delete safe.path;
  delete safe.source;
  // Ignore legacy/runtime timestamp fields even when caller bypasses TypeScript.
  delete safe.timestamp;
  return safe as Omit<T, "uid" | "path" | "source" | "timestamp">;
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
  };
  return authenticatedJson<RecordEvidenceResult>(
    "/api/learning/evidence",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 evidence could not be recorded",
  );
}

/** Preferred authenticated live-coaching API surface; server owns all timing. */
export async function startPwaCoachingSession(input: PwaStartCoachingSessionRequest): Promise<PwaLiveCoachingResponse> {
  const body: PwaStartCoachingSessionInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-coaching-start"),
  };
  return authenticatedJson<PwaLiveCoachingResponse>(
    "/api/learning/coaching/start",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 coaching session could not be started",
  );
}

export async function fetchPwaActiveCoachingSession(): Promise<PwaLiveCoachingResponse> {
  return authenticatedJson<PwaLiveCoachingResponse>(
    "/api/learning/coaching/active",
    { method: "GET" },
    "KR40 active coaching session unavailable",
  );
}

export async function recordPwaCoachingTurn(input: PwaRecordCoachingTurnRequest): Promise<PwaLiveCoachingResponse> {
  const body: PwaRecordCoachingTurnInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-coaching-turn"),
  };
  return authenticatedJson<PwaLiveCoachingResponse>(
    "/api/learning/coaching/turn",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 coaching turn could not be recorded",
  );
}

export async function finishPwaCoachingSession(input: PwaFinishCoachingSessionRequest): Promise<PwaLiveCoachingResponse> {
  const body: PwaFinishCoachingSessionInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-coaching-finish"),
  };
  return authenticatedJson<PwaLiveCoachingResponse>(
    "/api/learning/coaching/finish",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 coaching session could not be finished",
  );
}

export async function savePwaKoreanExposurePreference(input: PwaKoreanExposureRequest): Promise<PwaLiveCoachingResponse> {
  const body: PwaKoreanExposureInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-korean-exposure"),
  };
  return authenticatedJson<PwaLiveCoachingResponse>(
    "/api/learning/coaching/exposure",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 Korean exposure preference could not be saved",
  );
}

export async function getPwaListeningDrill(query: { sessionId?: string; scenarioId?: string; targetDurationSec?: number } = {}): Promise<PwaLiveCoachingResponse> {
  const params = new URLSearchParams();
  if (query.sessionId) params.set("sessionId", query.sessionId);
  if (query.scenarioId) params.set("scenarioId", query.scenarioId);
  if (query.targetDurationSec !== undefined) params.set("targetDurationSec", String(query.targetDurationSec));
  const suffix = params.size ? `?${params.toString()}` : "";
  return authenticatedJson<PwaLiveCoachingResponse>(
    `/api/learning/listening/drill${suffix}`,
    { method: "GET" },
    "KR40 listening drill unavailable",
  );
}

export async function recordPwaListeningAttempt(input: PwaRecordListeningAttemptRequest): Promise<PwaLiveCoachingResponse> {
  const body: PwaRecordListeningAttemptInput = {
    ...withoutServerOwnedFields(input),
    idempotencyKey: input.idempotencyKey ?? generatedIdempotencyKey("pwa-listening-attempt"),
  };
  return authenticatedJson<PwaLiveCoachingResponse>(
    "/api/learning/listening/attempt",
    { method: "POST", body: JSON.stringify(body) },
    "KR40 listening attempt could not be recorded",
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
export const startCoachingSession = startPwaCoachingSession;
export const getActiveCoachingSession = fetchPwaActiveCoachingSession;
export const recordCoachingTurn = recordPwaCoachingTurn;
export const finishCoachingSession = finishPwaCoachingSession;
export const getListeningDrill = getPwaListeningDrill;
export const recordListeningAttempt = recordPwaListeningAttempt;
