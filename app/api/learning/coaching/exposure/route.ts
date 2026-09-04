import { saveKoreanExposurePreference } from "@/src/lib/firebase/live-coaching";
import { pwaKoreanExposureSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";
import { serverReceiptTimestamp } from "../../_write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const parsed = pwaKoreanExposureSchema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);
    return pwaJson(await saveKoreanExposurePreference(uid, {
      ...parsed.data,
      source: "pwa",
      timestamp: serverReceiptTimestamp("korean-exposure", parsed.data.idempotencyKey),
    }));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 Korean exposure preference could not be saved");
  }
}
