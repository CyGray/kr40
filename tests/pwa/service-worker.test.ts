import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";

import manifest from "../../app/manifest";

const root = process.cwd();
const serviceWorkerSource = readFileSync(join(root, "public", "sw.js"), "utf8");
const conferenceReferenceSource = readFileSync(
  join(root, "public", "conference-reference.html"),
  "utf8",
);

function loadServiceWorkerPolicy() {
  const self = {
    location: { origin: "https://kr40.test" },
    addEventListener() {
      // Policy tests do not run lifecycle or fetch events.
    },
  };

  const context = { self, Headers, Request, Response, URL };
  vm.runInNewContext(
    `${serviceWorkerSource}\nself.__pwaTest = { SAFE_SHELL, isNeverCachePath, isSafeRequest, isCacheableResponse };`,
    context,
  );

  return (self as typeof self & { __pwaTest?: unknown }).__pwaTest as {
    SAFE_SHELL: string[];
    isNeverCachePath(pathname: string): boolean;
    isSafeRequest(request: Request, url: URL): boolean;
    isCacheableResponse(response: Response): boolean;
  };
}

function request(pathname: string, init?: RequestInit) {
  return new Request(`https://kr40.test${pathname}`, init);
}

test("manifest remains installable and scoped to KR40", () => {
  const value = manifest();

  assert.equal(value.id, "/");
  assert.equal(value.start_url, "/");
  assert.equal(value.scope, "/");
  assert.equal(value.display, "standalone");
  assert.ok(value.icons?.some((icon) => icon.sizes === "192x192"));
  assert.ok(value.icons?.some((icon) => icon.sizes === "512x512"));
});

test("service worker rejects private routes, credentials, writes, and private responses", () => {
  const policy = loadServiceWorkerPolicy();
  const sameOrigin = new URL("https://kr40.test/");

  for (const pathname of ["/api", "/api/learning/snapshot", "/mcp", "/mcp/tools", "/auth", "/oauth/token", "/login"]) {
    assert.equal(policy.isNeverCachePath(pathname), true, pathname);
    assert.equal(policy.isSafeRequest(request(pathname), new URL(`https://kr40.test${pathname}`)), false, pathname);
  }

  assert.equal(policy.isSafeRequest(request("/", { method: "POST" }), sameOrigin), false);
  assert.equal(
    policy.isSafeRequest(
      request("/", { headers: { Authorization: "Bearer secret" } }),
      sameOrigin,
    ),
    false,
  );
  assert.equal(
    policy.isSafeRequest(request("/", { headers: { Cookie: "session=secret" } }), sameOrigin),
    false,
  );
  assert.equal(
    policy.isSafeRequest(request("/", { method: "GET" }), new URL("https://other.test/")),
    false,
  );
  assert.equal(policy.isSafeRequest(request("/"), sameOrigin), true);
  assert.equal(policy.isSafeRequest(request("/?token=secret"), new URL("https://kr40.test/?token=secret")), false);

  assert.equal(
    policy.isCacheableResponse(new Response("private", { headers: { "Cache-Control": "private" } })),
    false,
  );
  assert.equal(
    policy.isCacheableResponse(new Response("secret", { headers: { "Cache-Control": "no-store" } })),
    false,
  );
  assert.equal(
    policy.isCacheableResponse(new Response("secret", { headers: { "Set-Cookie": "session=secret" } })),
    false,
  );
  assert.equal(
    policy.isCacheableResponse(new Response("secret", { headers: { Vary: "Authorization" } })),
    false,
  );
  assert.equal(policy.isCacheableResponse(new Response("safe")), true);
});

test("offline conference reference is explicit in safe shell", () => {
  const policy = loadServiceWorkerPolicy();

  assert.equal(policy.SAFE_SHELL.includes("/conference-reference.html"), true);
  assert.match(conferenceReferenceSource, /id="me-heading"/);
  assert.match(conferenceReferenceSource, /id="professor-heading"/);
  assert.match(conferenceReferenceSource, /id="repair-heading"/);
  assert.match(conferenceReferenceSource, /LS-Face/);
  assert.match(conferenceReferenceSource, /LBPH/);
  assert.match(conferenceReferenceSource, /SFace/);
  assert.match(conferenceReferenceSource, /fact-safe rule/i);
});
