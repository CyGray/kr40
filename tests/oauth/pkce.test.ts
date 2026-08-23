import assert from "node:assert/strict";
import test from "node:test";

import {
  codeChallengeForVerifier,
  isValidCodeVerifier,
  isValidS256Challenge,
  verifyS256CodeVerifier,
} from "../../src/server/oauth/pkce";

const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

test("PKCE S256 matches RFC verifier/challenge and rejects tampering", () => {
  assert.equal(isValidCodeVerifier(verifier), true);
  assert.equal(isValidS256Challenge(challenge), true);
  assert.equal(codeChallengeForVerifier(verifier), challenge);
  assert.equal(verifyS256CodeVerifier(verifier, challenge), true);
  assert.equal(verifyS256CodeVerifier(`${verifier}x`, challenge), false);
  assert.equal(verifyS256CodeVerifier(verifier, `${challenge.slice(0, -1)}x`), false);
});

test("PKCE rejects plain method shapes and malformed verifier/challenge lengths", () => {
  assert.equal(isValidCodeVerifier("short"), false);
  assert.equal(isValidCodeVerifier("!".repeat(43)), false);
  assert.equal(isValidS256Challenge("short"), false);
  assert.equal(isValidS256Challenge("=".repeat(43)), false);
  assert.equal(verifyS256CodeVerifier("short", challenge), false);
  assert.equal(verifyS256CodeVerifier(verifier, "=".repeat(43)), false);
});
