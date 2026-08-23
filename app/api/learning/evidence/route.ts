import {
  recordEvidence,
  type EvidenceInput,
} from "@/src/lib/firebase/repository";
import { pwaEvidenceSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";
import { serverReceiptTimestamp } from "../_write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const parsed = pwaEvidenceSchema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);

    const input: EvidenceInput = {
      ...parsed.data,
      source: "pwa",
      timestamp: serverReceiptTimestamp("evidence", parsed.data.idempotencyKey),
    };
    return pwaJson(await recordEvidence(uid, input));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 evidence could not be recorded");
  }
}
