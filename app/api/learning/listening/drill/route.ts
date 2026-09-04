import { getListeningDrill } from "@/src/lib/firebase/live-coaching";
import { pwaGetListeningDrillSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson } from "@/src/server/pwa-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const query: Record<string, unknown> = Object.fromEntries(new URL(request.url).searchParams.entries());
    if (typeof query.targetDurationSec === "string" && /^\d+$/.test(query.targetDurationSec)) {
      query.targetDurationSec = Number(query.targetDurationSec);
    }
    const parsed = pwaGetListeningDrillSchema.safeParse(query);
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);
    return pwaJson(await getListeningDrill(uid, parsed.data));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 listening drill unavailable");
  }
}
