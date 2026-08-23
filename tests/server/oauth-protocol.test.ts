import assert from "node:assert/strict";
import test from "node:test";

import { codeChallengeForVerifier, verifyS256CodeVerifier } from "../../src/server/oauth/pkce";
import { authorizationServerMetadata, protectedResourceMetadata } from "../../src/server/oauth/metadata";

const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";

test("OAuth protocol uses RFC 7636 S256 and rejects verifier tampering", () => {
  const challenge = codeChallengeForVerifier(verifier);
  assert.equal(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  assert.equal(verifyS256CodeVerifier(verifier, challenge), true);
  assert.equal(verifyS256CodeVerifier(`${verifier}x`, challenge), false);
});

test("OAuth metadata binds issuer, MCP resource, and supported scopes", () => {
  const issuer = "https://kr.kyleuy.com";
  const authorization = authorizationServerMetadata(issuer);
  const resource = protectedResourceMetadata(issuer);
  assert.equal(authorization.issuer, issuer);
  assert.equal(authorization.token_endpoint, `${issuer}/oauth/token`);
  assert.deepEqual(authorization.token_endpoint_auth_methods_supported, ["none"]);
  assert.equal(resource.resource, `${issuer}/mcp`);
  assert.deepEqual(resource.authorization_servers, [issuer]);
});
