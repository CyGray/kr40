import assert from "node:assert/strict";
import test from "node:test";

import { pwaAuthOrServerError } from "../../src/server/pwa-http";
import {
  canonicalRequestJson,
  requestHash,
  RetryIntegrityConflictError,
  validateOccurredAt,
} from "../../src/server/retry-integrity";
import { runGetDueItems } from "../../src/mcp/tools";
import type { McpToolDependencies } from "../../src/mcp/tools";

test("retry payload canonicalization sorts object keys but preserves batch order", () => {
  assert.equal(
    canonicalRequestJson({ b: 2, a: { y: true, x: 1 } }),
    canonicalRequestJson({ a: { x: 1, y: true }, b: 2 }),
  );
  assert.equal(
    requestHash({ items: [{ itemId: "one" }, { itemId: "two" }] }) ===
      requestHash({ items: [{ itemId: "two" }, { itemId: "one" }] }),
    false,
  );
});

test("occurredAt accepts mission timezone edge grace and rejects arbitrary dates", () => {
  assert.equal(validateOccurredAt("2026-08-21T16:00:00.000Z"), "2026-08-21T16:00:00.000Z");
  assert.equal(validateOccurredAt("2026-09-30T15:59:59.999Z"), "2026-09-30T15:59:59.999Z");
  assert.throws(() => validateOccurredAt("2020-01-01T00:00:00.000Z"), /Invalid timestamp/);
  assert.throws(() => validateOccurredAt("2030-01-01T00:00:00.000Z"), /Invalid timestamp/);
});

test("PWA maps retry conflicts to safe HTTP 409", async () => {
  const response = pwaAuthOrServerError(new RetryIntegrityConflictError(), "fallback");
  assert.equal(response.status, 409);
  assert.equal(response.headers.get("Cache-Control"), "no-store, max-age=0");
  assert.equal(response.headers.get("Vary"), "Authorization");
  assert.deepEqual(await response.json(), {
    error: "Idempotency key payload conflict",
    code: "retry_integrity_conflict",
  });
});

test("PWA hides unknown backend details behind no-store fallback", async () => {
  const response = pwaAuthOrServerError(
    new Error("PERMISSION_DENIED users/owner/idempotency/private-token"),
    "KR40 learner export unavailable",
  );
  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), { error: "KR40 learner export unavailable" });
  assert.equal(response.headers.get("Cache-Control"), "no-store, max-age=0");
});

test("MCP exposes typed retry conflict but sanitizes unknown backend errors", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "retry-integrity-mcp-user";
  try {
    const conflictDependencies = {
      getDueItems: async () => {
        throw new RetryIntegrityConflictError();
      },
    } as unknown as McpToolDependencies;
    const conflict = await runGetDueItems({}, conflictDependencies);
    assert.equal(conflict.isError, true);
    assert.deepEqual(conflict.content, [{ type: "text", text: "Idempotency key payload conflict" }]);

    const providerDependencies = {
      getDueItems: async () => {
        throw new Error("PERMISSION_DENIED users/retry-integrity-mcp-user/idempotency/secret");
      },
    } as unknown as McpToolDependencies;
    const provider = await runGetDueItems({}, providerDependencies);
    assert.equal(provider.isError, true);
    assert.deepEqual(provider.content, [{ type: "text", text: "KR40 backend request failed" }]);
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});
