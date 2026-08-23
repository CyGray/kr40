import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  getMcpUserUid,
  verifyMcpBearerToken,
} from "../../src/server/mcp-auth";

function restoreEnv(name: string, previous: string | undefined): void {
  if (previous === undefined) delete process.env[name];
  else process.env[name] = previous;
}

test("MCP bearer auth fails closed and binds only server-owned UID", async () => {
  const previousToken = process.env.KR40_MCP_BEARER_TOKEN;
  const previousUid = process.env.KR40_USER_UID;
  delete process.env.KR40_MCP_BEARER_TOKEN;
  delete process.env.KR40_USER_UID;
  try {
    assert.equal(await verifyMcpBearerToken(new Request("http://localhost/mcp"), "secret"), undefined);

    process.env.KR40_MCP_BEARER_TOKEN = "secret-token";
    process.env.KR40_USER_UID = "mcp-auth-owner";
    const authInfo = await verifyMcpBearerToken(
      new Request("http://localhost/mcp", {
        headers: { authorization: "Bearer attacker-token", "x-kr40-uid": "other-user" },
      }),
      "secret-token",
    );
    assert.equal(authInfo?.clientId, "kr40-mcp-client");
    assert.deepEqual(authInfo?.extra, { uid: "mcp-auth-owner" });
    assert.equal(getMcpUserUid(), "mcp-auth-owner");
    assert.equal(await verifyMcpBearerToken(new Request("http://localhost/mcp"), "wrong-token"), undefined);
  } finally {
    restoreEnv("KR40_MCP_BEARER_TOKEN", previousToken);
    restoreEnv("KR40_USER_UID", previousUid);
  }
});

test("invalid server UID rejects MCP auth instead of selecting a caller path", async () => {
  const previousToken = process.env.KR40_MCP_BEARER_TOKEN;
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_MCP_BEARER_TOKEN = "secret-token";
  process.env.KR40_USER_UID = "users/other-user";
  try {
    await assert.rejects(
      verifyMcpBearerToken(new Request("http://localhost/mcp"), "secret-token"),
      /Invalid KR40 user UID/,
    );
  } finally {
    restoreEnv("KR40_MCP_BEARER_TOKEN", previousToken);
    restoreEnv("KR40_USER_UID", previousUid);
  }
});

test("MCP route and Next headers keep authenticated responses out of caches", async () => {
  const routeSource = await readFile(path.resolve(process.cwd(), "app/mcp/route.ts"), "utf8");
  const nextConfigSource = await readFile(path.resolve(process.cwd(), "next.config.ts"), "utf8");

  assert.match(routeSource, /headers\.set\("Cache-Control", "no-store"\)/);
  assert.match(routeSource, /headers\.set\("Pragma", "no-cache"\)/);
  assert.match(routeSource, /headers\.set\("Vary", "Authorization"\)/);
  assert.match(nextConfigSource, /source: "\/mcp"/);
  assert.match(nextConfigSource, /source: "\/mcp\/:path\*"/);
  assert.match(nextConfigSource, /value: "no-store, max-age=0"/);
  assert.match(nextConfigSource, /key: "Vary"/);
});
