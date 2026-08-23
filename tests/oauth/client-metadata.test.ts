import assert from "node:assert/strict";
import test from "node:test";

import {
  fetchClientMetadata,
  validateClientMetadataUrl,
} from "../../src/server/oauth/client-metadata";

const clientId = "https://chatgpt.com/.well-known/cimd.json";

test("CIMD allows only HTTPS ChatGPT hosts and rejects lookalike origins", () => {
  assert.equal(validateClientMetadataUrl(clientId).hostname, "chatgpt.com");
  for (const raw of [
    "http://chatgpt.com/client.json",
    "https://connect.chatgpt.com/client.json",
    "https://chatgpt.com.evil.example/client.json",
    "https://evilchatgpt.com/client.json",
    "https://user:pass@chatgpt.com/client.json",
    "https://chatgpt.com:444/client.json",
    "https://chatgpt.com/client.json#fragment",
  ]) {
    assert.throws(() => validateClientMetadataUrl(raw), /Invalid client_id/);
  }
});

test("CIMD fetch binds metadata client ID, public auth, and exact HTTPS redirects", async () => {
  const response = new Response(JSON.stringify({
    client_id: clientId,
    redirect_uris: ["https://chatgpt.com/oauth/callback"],
    token_endpoint_auth_method: "none",
    response_types: ["code"],
    grant_types: ["authorization_code"],
  }), { headers: { "content-type": "application/json" } });
  const metadata = await fetchClientMetadata(clientId, {
    fetchFn: async (url, init) => {
      assert.equal(url, clientId);
      assert.equal(init?.redirect, "manual");
      return response;
    },
  });
  assert.deepEqual(metadata, {
    clientId,
    redirectUris: ["https://chatgpt.com/oauth/callback"],
    scope: undefined,
  });
});

test("CIMD rejects client mismatch, confidential auth, and non-ChatGPT redirects", async () => {
  const fetchFor = (body: Record<string, unknown>) => async () =>
    new Response(JSON.stringify(body), { status: 200 });

  await assert.rejects(
    fetchClientMetadata(clientId, {
      fetchFn: fetchFor({
        client_id: "https://chatgpt.com/other.json",
        redirect_uris: ["https://chatgpt.com/oauth/callback"],
        token_endpoint_auth_method: "none",
      }),
    }),
    /client_id mismatch/,
  );

  await assert.rejects(
    fetchClientMetadata(clientId, {
      fetchFn: fetchFor({
        client_id: clientId,
        redirect_uris: ["https://chatgpt.com/oauth/callback"],
        token_endpoint_auth_method: "client_secret_basic",
      }),
    }),
    /Public client authentication required/,
  );

  await assert.rejects(
    fetchClientMetadata(clientId, {
      fetchFn: fetchFor({
        client_id: clientId,
        redirect_uris: ["https://evil.example/callback"],
        token_endpoint_auth_method: "none",
      }),
    }),
    /Invalid redirect_uri/,
  );
});

test("CIMD redirects are bounded and revalidated against allowed host", async () => {
  let calls = 0;
  await assert.rejects(
    fetchClientMetadata(clientId, {
      fetchFn: async () => {
        calls += 1;
        return new Response(null, {
          status: 302,
          headers: { location: "https://evil.example/client.json" },
        });
      },
    }),
    /Invalid client_id/,
  );
  assert.equal(calls, 1);
});
