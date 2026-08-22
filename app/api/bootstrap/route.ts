import { bootstrapKr40User } from "@/src/server/bootstrap/seed";
import {
  FirebaseRequestAuthError,
  verifyFirebaseIdToken,
} from "@/src/server/firebase-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  Vary: "Authorization",
};

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: NO_STORE_HEADERS });
}

/**
 * Verify Firebase ID token server-side, derive UID from verified claims, then
 * seed only that user's Day 1 reference data. Request bodies never choose UID.
 */
export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const result = await bootstrapKr40User(uid);
    return json({ ok: true, ...result });
  } catch (error) {
    if (error instanceof FirebaseRequestAuthError) return json({ error: error.message }, error.status);
    // Keep stack traces and service-account details server-side.
    return json({ error: "KR40 bootstrap failed" }, 500);
  }
}
