import {
  recordListeningAttempt,
  type ListeningAttemptInput,
} from "@/src/lib/firebase/live-coaching";
import { pwaRecordListeningAttemptSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";
import { serverReceiptTimestamp } from "../../_write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const parsed = pwaRecordListeningAttemptSchema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);
    const input: ListeningAttemptInput = {
      ...parsed.data,
      source: "pwa",
      timestamp: serverReceiptTimestamp("listening-attempt", parsed.data.idempotencyKey),
    };
    return pwaJson(await recordListeningAttempt(uid, input));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 listening attempt could not be recorded");
  }
}
