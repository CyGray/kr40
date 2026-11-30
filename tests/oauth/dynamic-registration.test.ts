import assert from "node:assert/strict";
import test from "node:test";

import { FakeFirestore } from "./fake-firestore";
import {
  getRegisteredGeminiClient,
  handleGeminiRegistration,
  validateGeminiRedirect,
} from "../../src/server/oauth/registration";
import {
  issueAuthorizationCode,
  validateAuthorizationRequest,
} from "../../src/server/oauth/authorize";
import { handleOAuthTokenRequest } from "../../src/server/oauth/token";

const origin = "https://kr.kyleuy.com";
const redirectUri = "https://oauth-redirect.googleusercontent.com/r/user_bound_custom-mcp-118244053983896679832-kr_kyleuy_com";
const wrongRedirect = "https://oauth-redirect.googleusercontent.com/r/evil-sibling-other_domain";
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const now = new Date("2026-11-13T09:15:00Z");

function registration(input: Record<string, unknown>, db: FakeFirestore): Promise<Response> {
  return handleGeminiRegistration(new Request(origin + "/oauth/register", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(input),
  }), db.asFirestore());
}

function form(fields: Record<string, string>): Request {
  return new Request(origin + "/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
}

const goodRegistration = {
  redirect_uris: [redirectUri],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
  scope: "kr40:read kr40:write",
};

test("Gemini DCR registers a durable public OAuth client with exact Google callback and no secret", async () => {
  const db = new FakeFirestore();
  const response = await registration(goodRegistration, db);
  assert.equal(response.status, 201);
  assert.equal(response.headers.get("cache-control"), "no-store");
  const result = await response.json();
  assert.match(result.client_id, /^kr40_gemini_[A-Za-z0-9_-]{32}$/);
  assert.deepEqual(result.redirect_uris, [redirectUri]);
  assert.equal(result.token_endpoint_auth_method, "none");
  assert.equal("client_secret" in result, false);
  assert.deepEqual((await getRegisteredGeminiClient(result.client_id, db.asFirestore()))?.redirectUris, [redirectUri]);
  assert.equal(await getRegisteredGeminiClient("kr40_gemini_notregistered", db.asFirestore()), undefined);
});

test("Gemini DCR rejects non-Google, cross-site, duplicate and secret-dependent registrations", async () => {
  const db = new FakeFirestore();
  for (const changed of [
    { redirect_uris: ["https://evil.example/callback"] },
    { redirect_uris: [wrongRedirect] },
    { redirect_uris: [redirectUri, redirectUri] },
    { token_endpoint_auth_method: "client_secret_basic" },
    { grant_types: ["client_credentials"] },
    { response_types: ["token"] },
    { scope: "kr40:read" },
  ]) {
    const result = await registration({ ...goodRegistration, ...changed }, db);
    assert.equal(result.status, 400, JSON.stringify(changed));
  }
  assert.equal(db.docs.size, 0);
  assert.equal(validateGeminiRedirect(redirectUri, origin), redirectUri);
});

test("Gemini public DCR client can authorize, redeem and refresh with S256 PKCE and zero manual credentials", async () => {
  const db = new FakeFirestore();
  const response = await registration(goodRegistration, db);
  const registered = await response.json();
  const clientId = registered.client_id as string;
  const params = {
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
    scope: "kr40:read kr40:write",
    // Gemini may omit RFC8707 resource; grant still binds to the canonical MCP URL.
  };
  const validated = await validateAuthorizationRequest(params, { origin, db: db.asFirestore() });
  assert.equal(validated.resource, origin + "/mcp");
  await assert.rejects(
    validateAuthorizationRequest({ ...params, redirect_uri: wrongRedirect }, { origin, db: db.asFirestore() }),
    /redirect_uri is not registered/,
  );
  await assert.rejects(
    validateAuthorizationRequest({ ...params, code_challenge_method: "plain" }, { origin, db: db.asFirestore() }),
    /code_challenge_method=S256/,
  );

  const issued = await issueAuthorizationCode({ validatedRequest: validated, uid: "oauth-gemini-user", db: db.asFirestore(), now });
  const bad = await handleOAuthTokenRequest(form({
    grant_type: "authorization_code",
    client_id: clientId,
    code: issued.code,
    redirect_uri: redirectUri,
    code_verifier: verifier + "bad",
  }), { db: db.asFirestore(), now });
  assert.equal(bad.status, 400);

  const redeemed = await handleOAuthTokenRequest(form({
    grant_type: "authorization_code",
    client_id: clientId,
    code: issued.code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  }), { db: db.asFirestore(), now });
  assert.equal(redeemed.status, 200);
  const tokens = await redeemed.json();
  assert.match(tokens.access_token, /^kr40_at_/);
  assert.match(tokens.refresh_token, /^kr40_rt_/);
  assert.equal(tokens.resource, origin + "/mcp");

  const replay = await handleOAuthTokenRequest(form({
    grant_type: "authorization_code",
    client_id: clientId,
    code: issued.code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  }), { db: db.asFirestore(), now });
  assert.equal(replay.status, 400);

  const refresh = await handleOAuthTokenRequest(form({
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: tokens.refresh_token,
  }), { db: db.asFirestore(), now: new Date(now.getTime() + 1000) });
  assert.equal(refresh.status, 200);
  assert.notEqual((await refresh.json()).refresh_token, tokens.refresh_token);
});

test("DCR cannot exchange a different client's code or use client-secret authentication", async () => {
  const db = new FakeFirestore();
  const first = await (await registration(goodRegistration, db)).json();
  const second = await (await registration(goodRegistration, db)).json();
  const validated = await validateAuthorizationRequest({
    response_type: "code",
    client_id: first.client_id,
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: "S256",
  }, { origin, db: db.asFirestore() });
  const issued = await issueAuthorizationCode({ validatedRequest: validated, uid: "oauth-gemini-user", db: db.asFirestore(), now });
  const payload = {
    grant_type: "authorization_code",
    client_id: second.client_id as string,
    code: issued.code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  };
  const wrong = await handleOAuthTokenRequest(form(payload), { db: db.asFirestore(), now });
  assert.equal(wrong.status, 400);
  const secret = await handleOAuthTokenRequest(form({ ...payload, client_id: first.client_id, client_secret: "unexpected" }), {
    db: db.asFirestore(), now,
  });
  assert.equal(secret.status, 401);
  const unknown = await handleOAuthTokenRequest(form({ ...payload, client_id: "kr40_gemini_fake" }), {
    db: db.asFirestore(), now,
  });
  assert.equal(unknown.status, 401);
});
