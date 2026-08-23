import { createHash, randomBytes } from "node:crypto";
import {
  Timestamp,
  type DocumentData,
  type DocumentSnapshot,
  type Firestore,
  type Transaction,
} from "firebase-admin/firestore";

import { assertUserUid } from "../../lib/firebase/paths";
import {
  OAUTH_ACCESS_TTL_SECONDS,
  OAUTH_CODE_TTL_SECONDS,
  OAUTH_REFRESH_TTL_SECONDS,
  isOAuthScope,
  type OAuthScope,
} from "./config";
import { OAuthProtocolError } from "./errors";
import { verifyS256CodeVerifier } from "./pkce";
import type { OAuthTokenClaims, ValidatedAuthorizationRequest } from "./types";

const OAUTH_CODE_COLLECTION = "oauthAuthorizationCodes";
const OAUTH_ACCESS_COLLECTION = "oauthAccessTokens";
const OAUTH_REFRESH_COLLECTION = "oauthRefreshTokens";

type AuthorizationCodeRecord = {
  kind: "authorization_code";
  uid: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
  scopes: OAuthScope[];
  resource: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  usedAt?: Timestamp;
};

type AccessTokenRecord = {
  kind: "access_token";
  uid: string;
  clientId: string;
  scopes: OAuthScope[];
  resource: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
};

type RefreshTokenRecord = {
  kind: "refresh_token";
  uid: string;
  clientId: string;
  scopes: OAuthScope[];
  resource: string;
  familyId: string;
  createdAt: Timestamp;
  expiresAt: Timestamp;
  rotatedAt?: Timestamp;
};

export type OAuthTokenPair = {
  accessToken: string;
  refreshToken: string;
  accessExpiresAt: Date;
  refreshExpiresAt: Date;
  scopes: OAuthScope[];
  resource: string;
  uid: string;
  clientId: string;
};

export function hashOAuthSecret(secret: string): string {
  return createHash("sha256").update(secret, "utf8").digest("hex");
}

function randomOpaqueToken(prefix: "at" | "rt" | "code"): string {
  return `kr40_${prefix}_${randomBytes(32).toString("base64url")}`;
}

function ref(db: Firestore, collection: string, secret: string) {
  return db.doc(`${collection}/${hashOAuthSecret(secret)}`);
}

async function defaultDb(): Promise<Firestore> {
  // Keep pure protocol/unit tests free of the server-only Admin import; routes
  // resolve this lazily only when no injected Firestore is supplied.
  const { getFirebaseAdminDb } = await import("../../lib/firebase/admin");
  return getFirebaseAdminDb();
}

function timestamp(date: Date): Timestamp {
  return Timestamp.fromMillis(date.getTime());
}

function millis(value: unknown): number | undefined {
  if (value instanceof Timestamp) return value.toMillis();
  if (value instanceof Date) return value.getTime();
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? undefined : parsed;
  }
  if (value && typeof value === "object" && "toMillis" in value && typeof value.toMillis === "function") {
    const parsed = value.toMillis();
    return typeof parsed === "number" && Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function recordScopes(value: unknown): OAuthScope[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.some((scope) => typeof scope !== "string" || !isOAuthScope(scope))) return undefined;
  return value as OAuthScope[];
}

function protocolInvalidGrant(): OAuthProtocolError {
  return new OAuthProtocolError("invalid_grant", "Authorization grant is invalid or expired");
}

function codeRecord(snapshot: DocumentSnapshot): AuthorizationCodeRecord {
  const data = snapshot.data() as DocumentData | undefined;
  const scopes = recordScopes(data?.scopes);
  if (!data || data.kind !== "authorization_code" || typeof data.uid !== "string" ||
      typeof data.clientId !== "string" || typeof data.redirectUri !== "string" ||
      typeof data.codeChallenge !== "string" || data.codeChallengeMethod !== "S256" ||
      !scopes || typeof data.resource !== "string" || millis(data.expiresAt) === undefined) {
    throw protocolInvalidGrant();
  }
  return data as AuthorizationCodeRecord;
}

function refreshRecord(snapshot: DocumentSnapshot): RefreshTokenRecord {
  const data = snapshot.data() as DocumentData | undefined;
  const scopes = recordScopes(data?.scopes);
  if (!data || data.kind !== "refresh_token" || typeof data.uid !== "string" ||
      typeof data.clientId !== "string" || typeof data.resource !== "string" ||
      typeof data.familyId !== "string" || !scopes || millis(data.expiresAt) === undefined) {
    throw protocolInvalidGrant();
  }
  return data as RefreshTokenRecord;
}

function tokenPair(
  uid: string,
  clientId: string,
  scopes: OAuthScope[],
  resource: string,
  now: Date,
  familyId = randomBytes(16).toString("hex"),
): { pair: OAuthTokenPair; accessRecord: AccessTokenRecord; refreshRecord: RefreshTokenRecord; accessToken: string; refreshToken: string } {
  const accessToken = randomOpaqueToken("at");
  const refreshToken = randomOpaqueToken("rt");
  const accessExpiresAt = new Date(now.getTime() + OAUTH_ACCESS_TTL_SECONDS * 1000);
  const refreshExpiresAt = new Date(now.getTime() + OAUTH_REFRESH_TTL_SECONDS * 1000);
  const createdAt = timestamp(now);
  const accessRecord: AccessTokenRecord = {
    kind: "access_token",
    uid,
    clientId,
    scopes,
    resource,
    createdAt,
    expiresAt: timestamp(accessExpiresAt),
  };
  const refreshRecord: RefreshTokenRecord = {
    kind: "refresh_token",
    uid,
    clientId,
    scopes,
    resource,
    familyId,
    createdAt,
    expiresAt: timestamp(refreshExpiresAt),
  };
  return {
    pair: { accessToken, refreshToken, accessExpiresAt, refreshExpiresAt, scopes, resource, uid, clientId },
    accessRecord,
    refreshRecord,
    accessToken,
    refreshToken,
  };
}

// Firestore transactions need references from the same database instance. This
// helper avoids embedding raw secrets in document IDs or document data.
function createTokenDocumentsForDb(transaction: Transaction, db: Firestore, generated: ReturnType<typeof tokenPair>): void {
  transaction.create(ref(db, OAUTH_ACCESS_COLLECTION, generated.accessToken), generated.accessRecord);
  transaction.create(ref(db, OAUTH_REFRESH_COLLECTION, generated.refreshToken), generated.refreshRecord);
}

export async function createAuthorizationCodeRecord(
  rawCode: string,
  request: ValidatedAuthorizationRequest,
  uid: string,
  now = new Date(),
  db?: Firestore,
): Promise<void> {
  const firestore = db ?? await defaultDb();
  assertUserUid(uid);
  if (!rawCode || rawCode.length > 256) throw new Error("Invalid authorization code");
  const record: AuthorizationCodeRecord = {
    kind: "authorization_code",
    uid,
    clientId: request.clientId,
    redirectUri: request.redirectUri,
    codeChallenge: request.codeChallenge,
    codeChallengeMethod: "S256",
    scopes: request.scope,
    resource: request.resource,
    createdAt: timestamp(now),
    expiresAt: timestamp(new Date(now.getTime() + OAUTH_CODE_TTL_SECONDS * 1000)),
  };
  await firestore.doc(`${OAUTH_CODE_COLLECTION}/${hashOAuthSecret(rawCode)}`).create(record);
}

export async function redeemAuthorizationCode(input: {
  code: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
  resource: string;
  scope?: OAuthScope[];
  now?: Date;
  db?: Firestore;
}): Promise<OAuthTokenPair> {
  const db = input.db ?? await defaultDb();
  const now = input.now ?? new Date();
  return db.runTransaction(async (transaction) => {
    const codeRef = ref(db, OAUTH_CODE_COLLECTION, input.code);
    const snapshot = await transaction.get(codeRef);
    if (!snapshot.exists) throw protocolInvalidGrant();
    const record = codeRecord(snapshot);
    if (record.usedAt || millis(record.expiresAt) === undefined || millis(record.expiresAt)! <= now.getTime()) {
      throw protocolInvalidGrant();
    }
    if (record.clientId !== input.clientId || record.redirectUri !== input.redirectUri ||
        record.resource !== input.resource ||
        !verifyS256CodeVerifier(input.codeVerifier, record.codeChallenge)) {
      throw protocolInvalidGrant();
    }
    if (input.scope !== undefined && input.scope.some((scope) => !record.scopes.includes(scope))) {
      throw new OAuthProtocolError("invalid_scope", "Requested scope exceeds the authorization grant");
    }
    assertUserUid(record.uid);
    const scopes = input.scope && input.scope.length > 0 ? input.scope : record.scopes;
    const generated = tokenPair(record.uid, record.clientId, scopes, record.resource, now);
    transaction.update(codeRef, { usedAt: timestamp(now) });
    createTokenDocumentsForDb(transaction, db, generated);
    return generated.pair;
  });
}

export async function redeemRefreshToken(input: {
  refreshToken: string;
  clientId: string;
  resource: string;
  scope?: OAuthScope[];
  now?: Date;
  db?: Firestore;
}): Promise<OAuthTokenPair> {
  const db = input.db ?? await defaultDb();
  const now = input.now ?? new Date();
  return db.runTransaction(async (transaction) => {
    const refreshRef = ref(db, OAUTH_REFRESH_COLLECTION, input.refreshToken);
    const snapshot = await transaction.get(refreshRef);
    if (!snapshot.exists) throw protocolInvalidGrant();
    const record = refreshRecord(snapshot);
    if (record.rotatedAt || millis(record.expiresAt) === undefined || millis(record.expiresAt)! <= now.getTime() ||
      record.clientId !== input.clientId || record.resource !== input.resource) {
      throw protocolInvalidGrant();
    }
    if (input.scope && input.scope.some((scope) => !record.scopes.includes(scope))) {
      throw new OAuthProtocolError("invalid_scope", "Requested scope exceeds the refresh grant");
    }
    assertUserUid(record.uid);
    const scopes = input.scope && input.scope.length > 0 ? input.scope : record.scopes;
    const generated = tokenPair(record.uid, record.clientId, scopes, record.resource, now, record.familyId);
    // Rotation is atomic with issuance; a second request sees rotatedAt and fails.
    transaction.update(refreshRef, { rotatedAt: timestamp(now) });
    createTokenDocumentsForDb(transaction, db, generated);
    return generated.pair;
  });
}

export async function verifyOAuthAccessToken(input: {
  accessToken: string;
  resource: string;
  now?: Date;
  db?: Firestore;
}): Promise<OAuthTokenClaims | undefined> {
  if (!input.accessToken || input.accessToken.length > 256) return undefined;
  const db = input.db ?? await defaultDb();
  const snapshot = await ref(db, OAUTH_ACCESS_COLLECTION, input.accessToken).get();
  if (!snapshot.exists) return undefined;
  const data = snapshot.data() as DocumentData | undefined;
  const scopes = recordScopes(data?.scopes);
  const expiresAt = millis(data?.expiresAt);
  if (!data || data.kind !== "access_token" || typeof data.uid !== "string" ||
      typeof data.clientId !== "string" || !scopes || data.resource !== input.resource ||
      expiresAt === undefined || expiresAt <= (input.now ?? new Date()).getTime()) return undefined;
  assertUserUid(data.uid);
  return { uid: data.uid, clientId: data.clientId, scopes, resource: data.resource, expiresAt: new Date(expiresAt) };
}

export const oauthCollections = {
  authorizationCodes: OAUTH_CODE_COLLECTION,
  accessTokens: OAUTH_ACCESS_COLLECTION,
  refreshTokens: OAUTH_REFRESH_COLLECTION,
} as const;
