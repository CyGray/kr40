import {
  recordReviewResults,
  type ReviewResultsInput,
} from "@/src/lib/firebase/coach-repository";
import { pwaReviewResultsSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";
import { serverReceiptTimestamp } from "../_write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const parsed = pwaReviewResultsSchema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);

    const input: ReviewResultsInput = {
      ...parsed.data,
      source: "pwa",
      timestamp: serverReceiptTimestamp("reviews", parsed.data.idempotencyKey),
    };
    return pwaJson(await recordReviewResults(uid, input));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 reviews could not be recorded");
  }
}
