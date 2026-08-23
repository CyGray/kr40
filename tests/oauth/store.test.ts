import assert from "node:assert/strict";
import test from "node:test";

import {
  createAuthorizationCodeRecord,
  hashOAuthSecret,
  oauthCollections,
  redeemAuthorizationCode,
  redeemRefreshToken,
  verifyOAuthAccessToken,
} from "../../src/server/oauth/store";
import type { ValidatedAuthorizationRequest } from "../../src/server/oauth/types";
import { FakeFirestore } from "./fake-firestore";

const db = () => new FakeFirestore();
const now = new Date("2026-08-23T06:00:00.000Z");
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const request: ValidatedAuthorizationRequest = {
  responseType: "code",
  clientId: "https://chatgpt.com/.well-known/cimd.json",
  redirectUri: "https://chatgpt.com/oauth/callback",
  codeChallenge: challenge,
  codeChallengeMethod: "S256",
  scope: ["kr40:read", "kr40:write"],
  resource: "https://kr.kyleuy.com/mcp",
  issuer: "https://kr.kyleuy.com",
  state: "state-opaque",
  clientMetadata: {
    clientId: "https://chatgpt.com/.well-known/cimd.json",
    redirectUris: ["https://chatgpt.com/oauth/callback"],
  },
};

test("authorization codes are opaque, client/redirect/resource/PKCE-bound, and single-use", async () => {
  const fake = db();
  const code = "kr40_code_test-single-use";
  await createAuthorizationCodeRecord(code, request, "oauth-test-user", now, fake.asFirestore());

  const path = `${oauthCollections.authorizationCodes}/${hashOAuthSecret(code)}`;
  assert.equal(fake.docs.has(path), true);
  assert.equal(fake.docs.has(`${oauthCollections.authorizationCodes}/${code}`), false);

  await assert.rejects(
    redeemAuthorizationCode({
      code,
      clientId: request.clientId,
      redirectUri: "https://chatgpt.com/other-callback",
      codeVerifier: verifier,
      resource: request.resource,
      now,
      db: fake.asFirestore(),
    }),
    /Authorization grant is invalid or expired/,
  );
  await assert.rejects(
    redeemAuthorizationCode({
      code,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeVerifier: `${verifier}x`,
      resource: request.resource,
      now,
      db: fake.asFirestore(),
    }),
    /Authorization grant is invalid or expired/,
  );

  const pair = await redeemAuthorizationCode({
    code,
    clientId: request.clientId,
    redirectUri: request.redirectUri,
    codeVerifier: verifier,
    resource: request.resource,
    now,
    db: fake.asFirestore(),
  });
  assert.match(pair.accessToken, /^kr40_at_/);
  assert.match(pair.refreshToken, /^kr40_rt_/);
  assert.notEqual(pair.accessToken, pair.refreshToken);

  await assert.rejects(
    redeemAuthorizationCode({
      code,
      clientId: request.clientId,
      redirectUri: request.redirectUri,
      codeVerifier: verifier,
      resource: request.resource,
      now: new Date(now.getTime() + 1),
      db: fake.asFirestore(),
    }),
    /Authorization grant is invalid or expired/,
  );
});

test("refresh rotation rejects replay and access tokens expire/resource-bind", async () => {
  const fake = db();
  const code = "kr40_code_refresh-rotation";
  await createAuthorizationCodeRecord(code, request, "oauth-test-user", now, fake.asFirestore());
  const first = await redeemAuthorizationCode({
    code,
    clientId: request.clientId,
    redirectUri: request.redirectUri,
    codeVerifier: verifier,
    resource: request.resource,
    now,
    db: fake.asFirestore(),
  });

  const claims = await verifyOAuthAccessToken({
    accessToken: first.accessToken,
    resource: request.resource,
    now,
    db: fake.asFirestore(),
  });
  assert.equal(claims?.uid, "oauth-test-user");
  assert.equal(
    await verifyOAuthAccessToken({
      accessToken: first.accessToken,
      resource: "https://wrong.example/mcp",
      now,
      db: fake.asFirestore(),
    }),
    undefined,
  );
  assert.equal(
    await verifyOAuthAccessToken({
      accessToken: first.accessToken,
      resource: request.resource,
      now: new Date(now.getTime() + 60 * 60 * 1000),
      db: fake.asFirestore(),
    }),
    undefined,
  );

  const rotated = await redeemRefreshToken({
    refreshToken: first.refreshToken,
    clientId: request.clientId,
    resource: request.resource,
    now,
    db: fake.asFirestore(),
  });
  assert.notEqual(rotated.refreshToken, first.refreshToken);
  await assert.rejects(
    redeemRefreshToken({
      refreshToken: first.refreshToken,
      clientId: request.clientId,
      resource: request.resource,
      now: new Date(now.getTime() + 1),
      db: fake.asFirestore(),
    }),
    /Authorization grant is invalid or expired/,
  );
});
