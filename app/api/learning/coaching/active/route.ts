import { getActiveLiveCoachingSession } from "@/src/lib/firebase/live-coaching";
import { pwaGetActiveSessionSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson } from "@/src/server/pwa-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    if (!pwaGetActiveSessionSchema.safeParse(query).success) return pwaJson({ error: "Invalid request" }, 400);
    return pwaJson(await getActiveLiveCoachingSession(uid));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 active coaching session unavailable");
  }
}
