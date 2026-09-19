import assert from "node:assert/strict";
import test from "node:test";

import { validateAuthorizationRequest } from "../../src/server/oauth/authorize";
import { authorizationServerMetadata } from "../../src/server/oauth/metadata";
import { createAuthorizationCodeRecord } from "../../src/server/oauth/store";
import { handleOAuthTokenRequest } from "../../src/server/oauth/token";
import type { ValidatedAuthorizationRequest } from "../../src/server/oauth/types";
import { FakeFirestore } from "./fake-firestore";

const clientId = "kr40-gemini-custom-app";
const clientSecret = "gemini-client-secret-0123456789abcdef";
const redirectUri = "https://gemini.google.com/oauth-redirect";
const origin = "https://kr.kyleuy.com";
const resource = "https://kr.kyleuy.com/mcp";
const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const now = new Date("2026-09-19T06:00:00.000Z");

const authorizationRequest = {
  response_type: "code",
  client_id: clientId,
  redirect_uri: redirectUri,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "gemini-state",
  scope: "kr40:read kr40:write",
  resource,
};

const validatedRequest: ValidatedAuthorizationRequest = {
  responseType: "code",
  clientId,
  redirectUri,
  codeChallenge: challenge,
  codeChallengeMethod: "S256",
  scope: ["kr40:read", "kr40:write"],
  resource,
  issuer: origin,
  clientMetadata: { clientId, redirectUris: [redirectUri] },
};

function configure(clientIdValue = clientId, secret = clientSecret, redirects = redirectUri): void {
  process.env.KR40_OAUTH_CLIENT_ID = clientIdValue;
  process.env.KR40_OAUTH_CLIENT_SECRET = secret;
  process.env.KR40_OAUTH_REDIRECT_URIS = redirects;
}

function unconfigure(): void {
  delete process.env.KR40_OAUTH_CLIENT_ID;
  delete process.env.KR40_OAUTH_CLIENT_SECRET;
  delete process.env.KR40_OAUTH_REDIRECT_URIS;
}

function basicHeader(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`, "utf8").toString("base64")}`;
}

function formRequest(fields: Record<string, string>, headers: Record<string, string> = {}): Request {
  return new Request(`${origin}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields),
  });
}

async function body(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

test("configured client authorizes without CIMD metadata and accepts an omitted resource", async () => {
  configure();
  const noFetch: typeof fetch = async () => {
    throw new Error("client metadata must not be fetched for the configured client");
  };

  const result = await validateAuthorizationRequest(authorizationRequest, { origin, fetchFn: noFetch });
  assert.equal(result.clientId, clientId);
  assert.equal(result.redirectUri, redirectUri);
  assert.equal(result.resource, resource);
  assert.deepEqual(result.scope, ["kr40:read", "kr40:write"]);

  const withoutResource: Record<string, string> = { ...authorizationRequest };
  delete withoutResource.resource;
  const omitted = await validateAuthorizationRequest(withoutResource, { origin, fetchFn: noFetch });
  assert.equal(omitted.resource, resource);

  const mismatched = await validateAuthorizationRequest(
    { ...authorizationRequest, resource: "https://evil.example/mcp" },
    { origin, fetchFn: noFetch },
  ).then(() => null, (error: Error) => error.message);
  assert.match(String(mismatched), /Invalid resource/);
  unconfigure();
});

test("configured client rejects unregistered redirect URIs while CIMD clients keep working", async () => {
  configure();

  await assert.rejects(
    validateAuthorizationRequest({ ...authorizationRequest, redirect_uri: "https://evil.example/callback" }, {
      origin,
    }),
    /redirect_uri is not registered for this client/,
  );
  await assert.rejects(
    validateAuthorizationRequest({ ...authorizationRequest, redirect_uri: "http://localhost:3000/callback" }, {
      origin,
    }),
    /redirect_uri is not registered for this client/,
  );

  const chatgptClientId = "https://chatgpt.com/.well-known/cimd.json";
  const chatgptRedirect = "https://chatgpt.com/oauth/callback";
  const cimd = await validateAuthorizationRequest({
    ...authorizationRequest,
    client_id: chatgptClientId,
    redirect_uri: chatgptRedirect,
  }, {
    origin,
    fetchFn: async () => new Response(JSON.stringify({
      client_id: chatgptClientId,
      redirect_uris: [chatgptRedirect],
      token_endpoint_auth_method: "none",
    }), { status: 200, headers: { "content-type": "application/json" } }),
  });
  assert.equal(cimd.clientId, chatgptClientId);

  await assert.rejects(
    validateAuthorizationRequest({ ...authorizationRequest, client_id: "https://evil.example/cimd.json" }, { origin }),
    /valid ChatGPT client metadata URL/,
  );
  unconfigure();
});

test("metadata advertises client_secret authentication only when the client is configured", () => {
  unconfigure();
  assert.deepEqual(authorizationServerMetadata(origin).token_endpoint_auth_methods_supported, ["none"]);
  assert.equal(authorizationServerMetadata(origin).client_id_metadata_document_supported, true);

  configure();
  assert.deepEqual(
    authorizationServerMetadata(origin).token_endpoint_auth_methods_supported,
    ["none", "client_secret_basic", "client_secret_post"],
  );
  unconfigure();
});

test("token endpoint requires the configured client secret and issues rotating tokens", async () => {
  configure();
  const fake = new FakeFirestore();
  const code = "kr40_code_gemini-exchange";
  await createAuthorizationCodeRecord(code, validatedRequest, "oauth-test-user", now, fake.asFirestore());

  const issued = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  }, { authorization: basicHeader(clientId, clientSecret) }), { db: fake.asFirestore(), now });
  assert.equal(issued.status, 200);
  const first = await body(issued);
  assert.equal(first.resource, resource);
  assert.match(String(first.access_token), /^kr40_at_/);

  const incorrect = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  }, { authorization: basicHeader(clientId, "wrong-client-secret-0123456789") }), { db: fake.asFirestore(), now });
  assert.equal(incorrect.status, 401);
  assert.equal((await body(incorrect)).error, "invalid_client");

  const anonymous = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
  }), { db: fake.asFirestore(), now });
  assert.equal(anonymous.status, 401);
  assert.equal((await body(anonymous)).error, "invalid_client");

  const rotated = await handleOAuthTokenRequest(formRequest({
    grant_type: "refresh_token",
    client_id: clientId,
    refresh_token: String(first.refresh_token),
    client_secret: clientSecret,
  }), { db: fake.asFirestore(), now: new Date(now.getTime() + 1000) });
  assert.equal(rotated.status, 200);
  const second = await body(rotated);
  assert.notEqual(second.refresh_token, first.refresh_token);

  const publicClient = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: "https://chatgpt.com/.well-known/cimd.json",
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    resource,
  }, { authorization: basicHeader("https://chatgpt.com/.well-known/cimd.json", clientSecret) }), {
    db: fake.asFirestore(),
    now,
  });
  assert.equal(publicClient.status, 401);
  assert.equal((await body(publicClient)).error, "invalid_client");
  unconfigure();
});

test("incomplete confidential client configuration fails closed", async () => {
  unconfigure();
  process.env.KR40_OAUTH_CLIENT_ID = clientId;
  assert.deepEqual(authorizationServerMetadata(origin).token_endpoint_auth_methods_supported, ["none"]);
  await assert.rejects(
    validateAuthorizationRequest(authorizationRequest, { origin }),
    /must be set together/,
  );

  process.env.KR40_OAUTH_CLIENT_SECRET = "short";
  await assert.rejects(
    validateAuthorizationRequest(authorizationRequest, { origin }),
    /Invalid confidential OAuth client secret/,
  );

  process.env.KR40_OAUTH_CLIENT_SECRET = clientSecret;
  assert.deepEqual(authorizationServerMetadata(origin).token_endpoint_auth_methods_supported, ["none"]);
  await assert.rejects(
    validateAuthorizationRequest(authorizationRequest, { origin }),
    /must list the registered client redirect URIs/,
  );

  const failed = await handleOAuthTokenRequest(formRequest({
    grant_type: "authorization_code",
    client_id: clientId,
  }));
  assert.equal(failed.status, 500);
  assert.equal((await body(failed)).error, "server_error");
  unconfigure();
});
