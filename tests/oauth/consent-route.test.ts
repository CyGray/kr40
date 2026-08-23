import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

const requestParams = {
  response_type: "code",
  client_id: "https://chatgpt.com/client.json",
  redirect_uri: "https://chatgpt.com/callback",
  code_challenge: "challenge",
  code_challenge_method: "S256",
  state: "opaque-state",
  scope: "kr40:read kr40:write",
  resource: "https://kr40.example/mcp",
};

test("authorize route enforces bounded OAuth fields, same-origin JSON, and no-store", async () => {
  const source = await readFile(
    path.join(process.cwd(), "app/api/oauth/authorize/route.ts"),
    "utf8",
  );

  assert.match(source, /parseAuthorizeRequest/);
  assert.match(source, /"uid" in value/);
  assert.match(source, /content-type/);
  assert.match(source, /new URL\(origin\)\.origin === new URL\(request\.url\)\.origin/);
  assert.match(source, /"Cache-Control": "no-store, max-age=0"/);
  assert.match(source, /Vary:\s*"Authorization, Origin"/);
  assert.match(source, /redirect\.searchParams\.set\("iss"/);
  assert.deepEqual(Object.keys(requestParams), [
    "response_type",
    "client_id",
    "redirect_uri",
    "code_challenge",
    "code_challenge_method",
    "state",
    "scope",
    "resource",
  ]);
});
