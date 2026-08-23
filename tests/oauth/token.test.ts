import assert from "node:assert/strict";
import test from "node:test";

import { handleOAuthTokenRequest } from "../../src/server/oauth/token";
import { OAUTH_CODE_TTL_SECONDS } from "../../src/server/oauth/config";
import { createAuthorizationCodeRecord } from "../../src/server/oauth/store";
import type { ValidatedAuthorizationRequest } from "../../src/server/oauth/types";
import { FakeFirestore } from "./fake-firestore";

const clientId = "https://chatgpt.com/.well-known/cimd.json";
const redirectUri = "https://chatgpt.com/oauth/callback";
const resource = "https://kr.kyleuy.com/mcp";
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const now = new Date("2026-08-23T06:00:00.000Z");
const validatedRequest: ValidatedAuthorizationRequest = {
  responseType: "code",
  clientId,
  redirectUri,
  codeChallenge: challenge,
  codeChallengeMethod: "S256",
  scope: ["kr40:read", "kr40:write"],
  resource,
  issuer: "https://kr.kyleuy.com",
  clientMetadata: { clientId, redirectUris: [redirectUri] },
};

function formRequest(fields: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request("https://kr.kyleuy.com/oauth/token", {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      ...headers,
    },
    body: new URLSearchParams(fields),
  });
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

test("token endpoint rejects malformed media type, public-client credentials, and unsupported grants", async () => {
  const wrongMedia = await handleOAuthTokenRequest(new Request("https://kr.kyleuy.com/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  }));
  assert.equal(wrongMedia.status, 400);
  assert.equal((await body(wrongMedia)).error, "invalid_request");
  assert.equal(wrongMedia.headers.get("cache-control"), "no-store");

  const basic = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    resource,
  }, { authorization: "Basic dXNlcjpwYXNz" }));
  assert.equal(basic.status, 401);
  assert.equal((await body(basic)).error, "invalid_client");

  const secret = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    resource,
    client_secret: "should-never-be-accepted",
  }));
  assert.equal(secret.status, 401);
  assert.equal((await body(secret)).error, "invalid_client");

  const unsupported = await handleOAuthTokenRequest(formRequest({
    grant_type: "client_credentials",
    client_id: clientId,
    resource,
  }));
  assert.equal(unsupported.status, 400);
  assert.equal((await body(unsupported)).error, "unsupported_grant_type");

  const incompleteScope = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    resource,
    scope: "kr40:read",
  }));
  assert.equal(incompleteScope.status, 400);
  assert.equal((await body(incompleteScope)).error, "invalid_scope");
});

test("token endpoint issues opaque tokens, enforces resource/PKCE, and prevents code replay", async () => {
  const fake = new FakeFirestore();
  const code = "kr40_code_token-exchange";
  await createAuthorizationCodeRecord(code, validatedRequest, "oauth-test-user", now, fake.asFirestore());

  const response = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource,
  }), { db: fake.asFirestore(), now });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("pragma"), "no-cache");
  const issued = await body(response);
  assert.match(String(issued.access_token), /^kr40_at_/);
  assert.match(String(issued.refresh_token), /^kr40_rt_/);
  assert.equal(issued.token_type, "Bearer");
  assert.equal(issued.resource, resource);

  const replay = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource,
  }), { db: fake.asFirestore(), now: new Date(now.getTime() + 1) });
  assert.equal(replay.status, 400);
  assert.equal((await body(replay)).error, "invalid_grant");

  const wrongResourceCode = "kr40_code_wrong-resource";
  await createAuthorizationCodeRecord(wrongResourceCode, validatedRequest, "oauth-test-user", now, fake.asFirestore());
  const wrongResource = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code: wrongResourceCode,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource: "https://evil.example/mcp",
  }), { db: fake.asFirestore(), now });
  assert.equal(wrongResource.status, 400);
  assert.equal((await body(wrongResource)).error, "invalid_grant");
});

test("token endpoint rotates refresh tokens and rejects expired authorization codes", async () => {
  const fake = new FakeFirestore();
  const code = "kr40_code_refresh-endpoint";
  await createAuthorizationCodeRecord(code, validatedRequest, "oauth-test-user", now, fake.asFirestore());
  const issued = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource,
  }), { db: fake.asFirestore(), now });
  const first = await body(issued);

  const rotated = await handleOAuthTokenRequest(formRequest({
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: String(first.refresh_token),
    resource,
  }), { db: fake.asFirestore(), now: new Date(now.getTime() + 1) });
  assert.equal(rotated.status, 200);
  const second = await body(rotated);
  assert.notEqual(second.refresh_token, first.refresh_token);

  const replay = await handleOAuthTokenRequest(formRequest({
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: String(first.refresh_token),
    resource,
  }), { db: fake.asFirestore(), now: new Date(now.getTime() + 2) });
  assert.equal(replay.status, 400);
  assert.equal((await body(replay)).error, "invalid_grant");

  const expiredCode = "kr40_code_expired-endpoint";
  await createAuthorizationCodeRecord(expiredCode, validatedRequest, "oauth-test-user", now, fake.asFirestore());
  const expired = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code: expiredCode,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource,
  }), {
    db: fake.asFirestore(),
    now: new Date(now.getTime() + (OAUTH_CODE_TTL_SECONDS * 1000) + 1),
  });
  assert.equal(expired.status, 400);
  assert.equal((await body(expired)).error, "invalid_grant");
});
