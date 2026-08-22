import { FirebaseRequestAuthError } from "./firebase-auth-shared";
import { isRetryIntegrityConflict, isRetryIntegrityInput } from "./retry-integrity";

export const PWA_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  Vary: "Authorization",
};

export function pwaJson(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: PWA_NO_STORE_HEADERS });
}

export function pwaAuthOrServerError(error: unknown, fallback: string): Response {
  if (error instanceof FirebaseRequestAuthError) {
    return pwaJson({ error: error.message }, error.status);
  }
  if (isRetryIntegrityConflict(error)) {
    return pwaJson({ error: error.message, code: error.code }, error.status);
  }
  if (isRetryIntegrityInput(error)) {
    return pwaJson({ error: error.message, code: error.code }, error.status);
  }
  return pwaJson({ error: fallback }, 500);
}

export async function readPwaJson(request: Request): Promise<unknown | null> {
  try {
    return await request.json();
  } catch {
    return null;
  }
}
