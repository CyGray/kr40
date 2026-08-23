/**
 * Process-local receipt cache bounds. Durable Firestore idempotency remains
 * authoritative; this cache only bridges ambiguous short-lived retries.
 */
export const RETRY_RECEIPT_TTL_MS = 15 * 60 * 1000;
export const RETRY_RECEIPT_MAX_ENTRIES = 2_048;

type Receipt = {
  timestamp: string;
  expiresAt: number;
};

export type RetryReceiptCache = {
  get(operation: string, idempotencyKey: string): string;
  readonly size: number;
};

function cacheKey(operation: string, idempotencyKey: string): string {
  // JSON tuple keeps operation/key boundaries unambiguous. A delimiter would
  // let pairs such as ("a:b", "c") and ("a", "b:c") share one receipt.
  return JSON.stringify([operation, idempotencyKey]);
}

/**
 * Build bounded process-local server receipt timestamp cache.
 *
 * [now] is an internal clock seam for deterministic tests. Production callers
 * use the default server clock; request payloads never supply receipt time.
 */
export function createRetryReceiptCache(now: () => number = Date.now): RetryReceiptCache {
  const receipts = new Map<string, Receipt>();

  function pruneExpired(nowMs: number): void {
    for (const [key, receipt] of receipts) {
      if (receipt.expiresAt <= nowMs) receipts.delete(key);
    }
  }

  function get(operation: string, idempotencyKey: string): string {
    const nowMs = now();
    pruneExpired(nowMs);

    const key = cacheKey(operation, idempotencyKey);
    const existing = receipts.get(key);
    if (existing && existing.expiresAt > nowMs) {
      // Map insertion order supplies LRU ordering. Preserve original expiry
      // while moving active entry to most-recent position.
      receipts.delete(key);
      receipts.set(key, existing);
      return existing.timestamp;
    }
    if (existing) receipts.delete(key);

    const timestamp = new Date(nowMs).toISOString();
    receipts.set(key, {
      timestamp,
      expiresAt: nowMs + RETRY_RECEIPT_TTL_MS,
    });
    while (receipts.size > RETRY_RECEIPT_MAX_ENTRIES) {
      const oldest = receipts.keys().next().value;
      if (oldest === undefined) break;
      receipts.delete(oldest);
    }
    return timestamp;
  }

  return {
    get,
    get size(): number {
      return receipts.size;
    },
  };
}
