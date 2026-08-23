import assert from "node:assert/strict";
import test from "node:test";

import { serverReceiptTimestamp } from "../../app/api/learning/_write";
import {
  createRetryReceiptCache,
  RETRY_RECEIPT_MAX_ENTRIES,
  RETRY_RECEIPT_TTL_MS,
} from "../../src/server/retry-receipt";

test("PWA adapter keeps server receipt timestamp stable for retry key", async () => {
  const key = `pwa-retry-${Date.now()}`;
  const first = serverReceiptTimestamp("evidence", key);
  await new Promise((resolve) => setTimeout(resolve, 2));
  const retry = serverReceiptTimestamp("evidence", key);
  const otherOperation = serverReceiptTimestamp("session", key);

  assert.equal(first, retry);
  assert.notEqual(first, otherOperation);
});

test("receipt cache expires entries after bounded retry TTL", () => {
  let now = 1_000;
  const cache = createRetryReceiptCache(() => now);
  const first = cache.get("evidence", "expires");

  now += RETRY_RECEIPT_TTL_MS - 1;
  assert.equal(cache.get("evidence", "expires"), first);

  now += 1;
  const afterExpiry = cache.get("evidence", "expires");
  assert.notEqual(afterExpiry, first);
  assert.equal(cache.size, 1);
});

test("receipt cache keeps bounded LRU entries and refreshes recency", () => {
  let now = 2_000;
  const cache = createRetryReceiptCache(() => now);
  const oldest = cache.get("evidence", "oldest");
  let fillerZero = "";

  for (let index = 0; index < RETRY_RECEIPT_MAX_ENTRIES - 1; index += 1) {
    now += 1;
    const timestamp = cache.get("evidence", `filler-${index}`);
    if (index === 0) fillerZero = timestamp;
  }
  assert.equal(cache.size, RETRY_RECEIPT_MAX_ENTRIES);

  now += 1;
  assert.equal(cache.get("evidence", "oldest"), oldest);
  now += 1;
  cache.get("evidence", "newest");

  assert.equal(cache.size, RETRY_RECEIPT_MAX_ENTRIES);
  now += 1;
  assert.equal(cache.get("evidence", "oldest"), oldest);
  now += 1;
  const reinserted = cache.get("evidence", "filler-0");
  assert.notEqual(reinserted, fillerZero);
  assert.equal(cache.get("evidence", "filler-0"), reinserted);
});

test("receipt cache keeps operation and key boundaries collision-free", () => {
  let now = 3_000;
  const cache = createRetryReceiptCache(() => now);
  const first = cache.get("a:b", "c");
  now += 1;
  const second = cache.get("a", "b:c");
  now += 1;
  const otherOperation = cache.get("session", "same-key");
  now += 1;
  const evidenceOperation = cache.get("evidence", "same-key");

  assert.notEqual(first, second);
  assert.notEqual(otherOperation, evidenceOperation);
  assert.equal(cache.get("a:b", "c"), first);
  assert.equal(cache.get("a", "b:c"), second);
});
