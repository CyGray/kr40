import type { DecodedIdToken } from "firebase-admin/auth";

import { assertUserUid } from "../lib/firebase/paths";

export type FirebaseAuthErrorCode =
  | "missing_token"
  | "invalid_token"
  | "account_not_allowed"
  | "invalid_configuration"
  | "provider_not_allowed";

export class FirebaseRequestAuthError extends Error {
  readonly status: 401 | 403 | 500;
  readonly code: FirebaseAuthErrorCode;

  constructor(
    status: 401 | 403 | 500,
    code: FirebaseAuthErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "FirebaseRequestAuthError";
    this.status = status;
    this.code = code;
  }
}

/** Parse only Authorization: Bearer <Firebase ID token>; never inspect body UID. */
export function parseFirebaseBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization")?.trim() ?? "";
  const match = /^Bearer\s+([^\s]+)$/i.exec(header);
  if (!match) return null;
  const token = match[1]!.trim();
  return token.length > 0 && token.length <= 16_384 ? token : null;
}

export type VerifiedFirebaseUser = {
  uid: string;
  token: DecodedIdToken;
};

export type FirebaseIdTokenVerifier = (
  token: string,
  checkRevoked: boolean,
) => Promise<DecodedIdToken>;

export type FirebaseAuthVerificationDependencies = {
  verifyIdToken: FirebaseIdTokenVerifier;
};

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function isFirebaseEmulatorConfigured(): boolean {
  return Boolean(
    envValue("FIREBASE_AUTH_EMULATOR_HOST") ||
      envValue("FIRESTORE_EMULATOR_HOST"),
  );
}

function isProductionPersonalMode(): boolean {
  return process.env.NODE_ENV === "production" && !isFirebaseEmulatorConfigured();
}

function configuredAllowedUid(): string | undefined {
  const raw = envValue("KR40_USER_UID");
  if (!raw) {
    if (isProductionPersonalMode()) {
      throw new FirebaseRequestAuthError(
        500,
        "invalid_configuration",
        "KR40_USER_UID required in production",
      );
    }
    return undefined;
  }
  try {
    return assertUserUid(raw);
  } catch {
    throw new FirebaseRequestAuthError(
      500,
      "invalid_configuration",
      "KR40 auth configuration invalid",
    );
  }
}

function assertGoogleProvider(decoded: DecodedIdToken): void {
  if (!isProductionPersonalMode()) return;

  const provider = decoded.firebase?.sign_in_provider;
  if (provider !== undefined && provider !== "google.com") {
    throw new FirebaseRequestAuthError(403, "provider_not_allowed", "Google sign-in required");
  }
}

/**
 * Verify request claims using injected Admin verifier and resolve UID from claims.
 * Server callers inject Firebase Admin; pure policy stays testable without server-only imports.
 */
export async function verifyFirebaseIdToken(
  request: Request,
  dependencies: FirebaseAuthVerificationDependencies,
): Promise<VerifiedFirebaseUser> {
  const token = parseFirebaseBearerToken(request);
  if (!token) {
    throw new FirebaseRequestAuthError(401, "missing_token", "Firebase sign-in required");
  }

  let decoded: DecodedIdToken;
  try {
    decoded = await dependencies.verifyIdToken(token, true);
  } catch {
    throw new FirebaseRequestAuthError(401, "invalid_token", "Invalid Firebase ID token");
  }

  assertGoogleProvider(decoded);

  let uid: string;
  try {
    uid = assertUserUid(decoded.uid);
  } catch {
    throw new FirebaseRequestAuthError(401, "invalid_token", "Invalid Firebase ID token");
  }

  const allowedUid = configuredAllowedUid();
  if (allowedUid && allowedUid !== uid) {
    throw new FirebaseRequestAuthError(403, "account_not_allowed", "KR40 account not allowed");
  }

  return { uid, token: decoded };
}
