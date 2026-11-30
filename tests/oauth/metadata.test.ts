import assert from "node:assert/strict";
import test from "node:test";

import {
  authorizationServerMetadata,
  oauthMetadataOptionsResponse,
  oauthMetadataResponse,
  protectedResourceMetadata,
} from "../../src/server/oauth/metadata";

const origin = "https://kr.kyleuy.com";

test("authorization-server metadata advertises exact OAuth 2.1 PKCE/CIMD contract", () => {
  assert.deepEqual(authorizationServerMetadata(origin), {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    scopes_supported: ["kr40:read", "kr40:write"],
    client_id_metadata_document_supported: true,
    response_modes_supported: ["query"],
    resource_indicators_supported: true,
    authorization_response_iss_parameter_supported: true,
  });
});

test("protected-resource metadata binds MCP resource and authorization server", () => {
  assert.deepEqual(protectedResourceMetadata(origin), {
    resource: `${origin}/mcp`,
    authorization_servers: [origin],
    scopes_supported: ["kr40:read", "kr40:write"],
    bearer_methods_supported: ["header"],
  });
});

test("OAuth metadata responses are cache-resistant and expose safe CORS", async () => {
  const response = oauthMetadataResponse(authorizationServerMetadata(origin));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  assert.deepEqual(await response.json(), authorizationServerMetadata(origin));

  const options = oauthMetadataOptionsResponse();
  assert.equal(options.status, 204);
  assert.equal(options.headers.get("access-control-allow-methods"), "GET, OPTIONS");
  assert.equal(options.headers.get("access-control-max-age"), "86400");
});
