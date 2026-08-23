import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const root = process.cwd();

test("OAuth connector runbook names exact KR40 endpoint and public-client PKCE setup", async () => {
  const readme = await readFile(path.join(root, "README.md"), "utf8");

  assert.match(readme, /https:\/\/kr\.kyleuy\.com\/mcp/);
  assert.match(readme, /Authentication: OAuth/);
  assert.match(readme, /public-client\/CIMD flow with PKCE/);
  assert.match(readme, /S256/);
  assert.match(readme, /Do not enter a client secret, bearer token/);
  assert.match(readme, /exact registered redirect URIs/);
  assert.match(readme, /refresh tokens rotate/);
});

test("OAuth example config keeps signing material out while documenting the optional confidential client pair", async () => {
  const envExample = await readFile(path.join(root, ".env.example"), "utf8");

  assert.match(envExample, /^KR40_PUBLIC_ORIGIN=\s*$/m);
  assert.match(envExample, /opaque server-managed state\/tokens/i);
  assert.match(envExample, /^KR40_OAUTH_CLIENT_ID=\s*$/m);
  assert.match(envExample, /^KR40_OAUTH_CLIENT_SECRET=\s*$/m);
  assert.match(envExample, /keep the secret server-only/i);
  assert.doesNotMatch(envExample, /OAUTH_(?:SIGNING|TOKEN|PRIVATE_KEY)/i);
});
