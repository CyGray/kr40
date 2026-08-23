import { createHash, timingSafeEqual } from "node:crypto";

const CODE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const S256_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function isValidCodeVerifier(value: string): boolean {
  return CODE_VERIFIER_PATTERN.test(value);
}

export function isValidS256Challenge(value: string): boolean {
  return S256_CHALLENGE_PATTERN.test(value);
}

export function codeChallengeForVerifier(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

/** Compare PKCE values in constant time after normalizing to fixed-size digests. */
export function verifyS256CodeVerifier(verifier: string, expectedChallenge: string): boolean {
  if (!isValidCodeVerifier(verifier) || !isValidS256Challenge(expectedChallenge)) return false;
  const actual = createHash("sha256").update(codeChallengeForVerifier(verifier), "ascii").digest();
  const expected = createHash("sha256").update(expectedChallenge, "ascii").digest();
  return timingSafeEqual(actual, expected);
}
