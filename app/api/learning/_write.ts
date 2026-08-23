import {
  createRetryReceiptCache,
} from "@/src/server/retry-receipt";

export { RETRY_RECEIPT_MAX_ENTRIES, RETRY_RECEIPT_TTL_MS } from "@/src/server/retry-receipt";

/** Server-owned receipt time for one write attempt. */
const receiptCache = createRetryReceiptCache();

export function serverReceiptTimestamp(operation: string, idempotencyKey: string): string {
  return receiptCache.get(operation, idempotencyKey);
}
