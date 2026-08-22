import { getLearnerWorkspace } from "@/src/lib/firebase/coach-repository";
import { pwaWorkspaceQuerySchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson } from "@/src/server/pwa-http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const query = Object.fromEntries(new URL(request.url).searchParams.entries());
    const parsed = pwaWorkspaceQuerySchema.safeParse(query);
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);
    return pwaJson(await getLearnerWorkspace(uid, parsed.data.date));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 workspace unavailable");
  }
}
