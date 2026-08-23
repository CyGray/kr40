import assert from "node:assert/strict";
import test from "node:test";

import { validateAuthorizationRequest } from "../../src/server/oauth/authorize";

const clientId = "https://chatgpt.com/.well-known/cimd.json";
const redirectUri = "https://chatgpt.com/oauth/callback";
const resource = "https://kr.kyleuy.com/mcp";
const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

function metadataResponse(overrides: Record<string, unknown> = {}): Response {
  return new Response(JSON.stringify({
    client_id: clientId,
    redirect_uris: [redirectUri],
    token_endpoint_auth_method: "none",
    response_types: ["code"],
    grant_types: ["authorization_code"],
    ...overrides,
  }), { status: 200, headers: { "content-type": "application/json" } });
}

function fetchMetadata(response = metadataResponse()): typeof fetch {
  return async () => response;
}

const valid = {
  response_type: "code",
  client_id: clientId,
  redirect_uri: redirectUri,
  code_challenge: challenge,
  code_challenge_method: "S256",
  state: "opaque-state",
  scope: "kr40:read kr40:write",
  resource,
};

test("authorization validation requires exact resource, redirect, PKCE, and public CIMD", async () => {
  const result = await validateAuthorizationRequest(valid, {
    origin: "https://kr.kyleuy.com",
    fetchFn: fetchMetadata(),
  });
  assert.equal(result.clientId, clientId);
  assert.equal(result.redirectUri, redirectUri);
  assert.deepEqual(result.scope, ["kr40:read", "kr40:write"]);
  assert.equal(result.resource, resource);
  assert.equal(result.state, "opaque-state");
});

test("authorization validation rejects malformed, replayable-looking, and confused-deputy inputs", async () => {
  const cases: Array<[string, Record<string, string> | URLSearchParams, RegExp]> = [
    ["wrong response type", { ...valid, response_type: "token" }, /response_type=code/],
    ["plain PKCE", { ...valid, code_challenge_method: "plain" }, /code_challenge_method=S256/],
    ["wrong resource", { ...valid, resource: "https://evil.example/mcp" }, /Invalid resource/],
    ["unregistered redirect", { ...valid, redirect_uri: "https://chatgpt.com/other" }, /redirect_uri is not registered/],
    ["unknown scope", { ...valid, scope: "kr40:admin" }, /Requested scope is not supported/],
    ["incomplete scope", { ...valid, scope: "kr40:read" }, /requires both read and write/],
  ];

  for (const [label, input, message] of cases) {
    await assert.rejects(
      validateAuthorizationRequest(input, {
        origin: "https://kr.kyleuy.com",
        fetchFn: fetchMetadata(),
      }),
      message,
      label,
    );
  }

  const duplicateState = new URLSearchParams();
  for (const [key, value] of Object.entries(valid)) duplicateState.append(key, value);
  duplicateState.append("state", "second-state");
  await assert.rejects(
    validateAuthorizationRequest(duplicateState, {
      origin: "https://kr.kyleuy.com",
      fetchFn: fetchMetadata(),
    }),
    /Duplicate state/,
  );
});

test("authorization validation rejects confidential or mismatched CIMD metadata", async () => {
  await assert.rejects(
    validateAuthorizationRequest(valid, {
      origin: "https://kr.kyleuy.com",
      fetchFn: fetchMetadata(metadataResponse({ token_endpoint_auth_method: "client_secret_basic" })),
    }),
    /Client metadata is invalid or unavailable/,
  );
  await assert.rejects(
    validateAuthorizationRequest(valid, {
      origin: "https://kr.kyleuy.com",
      fetchFn: fetchMetadata(metadataResponse({ client_id: "https://chatgpt.com/other.json" })),
    }),
    /Client metadata is invalid or unavailable/,
  );
});
