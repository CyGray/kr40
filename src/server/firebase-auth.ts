import "server-only";

import { getAuth, type DecodedIdToken } from "firebase-admin/auth";

import { getFirebaseAdmin } from "../lib/firebase/admin";
import {
  verifyFirebaseIdToken as verifyFirebaseIdTokenWithDependencies,
  type FirebaseAuthVerificationDependencies,
  type FirebaseIdTokenVerifier,
  type VerifiedFirebaseUser,
} from "./firebase-auth-shared";

export { FirebaseRequestAuthError, parseFirebaseBearerToken } from "./firebase-auth-shared";
export type { FirebaseIdTokenVerifier, VerifiedFirebaseUser } from "./firebase-auth-shared";

export type FirebaseAuthDependencies = {
  verifyIdToken?: FirebaseIdTokenVerifier;
};

function verifyWithFirebaseAdmin(token: string, checkRevoked: boolean): Promise<DecodedIdToken> {
  return getAuth(getFirebaseAdmin()).verifyIdToken(token, checkRevoked);
}

/**
 * Verify Firebase ID token with Admin SDK and resolve UID from verified claims.
 * Optional KR40_USER_UID restriction remains server-owned.
 */
export async function verifyFirebaseIdToken(
  request: Request,
  dependencies: FirebaseAuthDependencies = {},
): Promise<VerifiedFirebaseUser> {
  const verifierDependencies: FirebaseAuthVerificationDependencies = {
    verifyIdToken: dependencies.verifyIdToken ?? verifyWithFirebaseAdmin,
  };
  return verifyFirebaseIdTokenWithDependencies(request, verifierDependencies);
}

export const verifyFirebaseBearerToken = verifyFirebaseIdToken;
