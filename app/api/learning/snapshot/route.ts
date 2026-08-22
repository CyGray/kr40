import { getLearningSnapshot } from "@/src/lib/firebase/repository";
import { pwaAuthOrServerError, pwaJson } from "@/src/server/pwa-http";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaSnapshotQuerySchema } from "@/src/api/pwa-schemas";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const parsed = pwaSnapshotQuerySchema.safeParse(query);
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);
    const snapshot = await getLearningSnapshot(uid, parsed.data.date);
    return pwaJson(snapshot);
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 snapshot unavailable");
  }
}
