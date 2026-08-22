import {
  saveConferenceContext,
  type ConferenceContextInput,
} from "@/src/lib/firebase/coach-repository";
import { pwaConferenceContextSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const parsed = pwaConferenceContextSchema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);

    const input: ConferenceContextInput = {
      ...parsed.data,
      source: "pwa",
    };
    return pwaJson(await saveConferenceContext(uid, input));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 conference context could not be saved");
  }
}
