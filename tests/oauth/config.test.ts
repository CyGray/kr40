import assert from "node:assert/strict";
import test from "node:test";

import {
  getOAuthOrigin,
  normalizeOAuthOrigin,
  oauthIssuer,
  oauthResource,
  parseOAuthScopes,
} from "../../src/server/oauth/config";

function withEnv(name: string, value: string | undefined, fn: () => void): void {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test("OAuth origin is exact, credential-free, and path-free", () => {
  assert.equal(normalizeOAuthOrigin("https://kr.kyleuy.com/"), "https://kr.kyleuy.com");
  assert.equal(normalizeOAuthOrigin("http://localhost:80/"), "http://localhost");
  for (const raw of [
    "https://kr.kyleuy.com/oauth",
    "https://user:pass@kr.kyleuy.com/",
    "https://kr.kyleuy.com/?debug=1",
    "not a URL",
  ]) {
    assert.throws(() => normalizeOAuthOrigin(raw), /Invalid OAuth public origin/);
  }
});

test("configured public origin controls issuer/resource, never caller UID/path", () => {
  withEnv("KR40_PUBLIC_ORIGIN", "https://kr.kyleuy.com/", () => {
    const request = new Request("https://attacker.example/anything");
    assert.equal(getOAuthOrigin(request), "https://kr.kyleuy.com");
    assert.equal(oauthIssuer(request), "https://kr.kyleuy.com");
    assert.equal(oauthResource(request), "https://kr.kyleuy.com/mcp");
  });
});

test("OAuth scopes default to full KR40 access and reject unknown, duplicate, or ambiguous values", () => {
  assert.deepEqual(parseOAuthScopes(undefined), ["kr40:read", "kr40:write"]);
  assert.deepEqual(parseOAuthScopes("kr40:read kr40:write"), ["kr40:read", "kr40:write"]);
  for (const raw of ["unknown", "kr40:read kr40:read", "kr40:read  kr40:write"]) {
    assert.throws(() => parseOAuthScopes(raw), /Invalid OAuth scope/);
  }
});
