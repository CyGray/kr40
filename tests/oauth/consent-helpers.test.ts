import assert from "node:assert/strict";
import test from "node:test";

import {
  clientIdentity,
  missingOAuthQueryKeys,
  readOAuthAuthorizationParams,
  requestedOAuthScopes,
} from "../../components/kr40-oauth-consent";

test("OAuth consent helper keeps only known authorization parameters", () => {
  const params = readOAuthAuthorizationParams(new URLSearchParams({
    response_type: "code",
    client_id: "https://chatgpt.com/client.json",
    redirect_uri: "https://chatgpt.com/callback",
    code_challenge: "challenge",
    code_challenge_method: "S256",
    state: "opaque-state",
    resource: "https://kr.kyleuy.com/mcp",
    attacker_path: "users/other-user",
  }));

  assert.deepEqual(params, {
    response_type: "code",
    client_id: "https://chatgpt.com/client.json",
    redirect_uri: "https://chatgpt.com/callback",
    code_challenge: "challenge",
    code_challenge_method: "S256",
    state: "opaque-state",
    resource: "https://kr.kyleuy.com/mcp",
  });
});

test("OAuth consent helper identifies incomplete PKCE requests", () => {
  assert.deepEqual(
    missingOAuthQueryKeys({
      response_type: "code",
      client_id: "client",
      redirect_uri: "https://client.example/callback",
    }),
    ["code_challenge", "code_challenge_method"],
  );
  assert.deepEqual(missingOAuthQueryKeys({}), [
    "response_type",
    "client_id",
    "redirect_uri",
    "code_challenge",
    "code_challenge_method",
  ]);
});

test("OAuth scope display is bounded and client labels do not expose unbounded IDs", () => {
  assert.deepEqual(requestedOAuthScopes("read   write\tread"), ["read", "write", "read"]);
  assert.deepEqual(requestedOAuthScopes(undefined), ["read", "write"]);
  assert.equal(clientIdentity("chatgpt-cimd-client"), "ChatGPT");
  assert.equal(clientIdentity("x".repeat(101)), `${"x".repeat(97)}…`);
});
