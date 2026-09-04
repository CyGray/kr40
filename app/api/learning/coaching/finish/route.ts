import {
  finishLiveCoachingSession,
} from "@/src/lib/firebase/live-coaching";
import type { FinishCoachingSessionInput } from "@/src/lib/firebase/coach-repository";
import { pwaFinishCoachingSessionSchema } from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";
import { serverReceiptTimestamp } from "../../_write";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function POST(request: Request): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const parsed = pwaFinishCoachingSessionSchema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);
    const checkpoint = parsed.data.checkpoint;
    const input: FinishCoachingSessionInput = {
      idempotencyKey: parsed.data.idempotencyKey,
      sessionId: parsed.data.sessionId,
      status: parsed.data.outcome,
      strandSeconds: parsed.data.strandSeconds,
      ...(parsed.data.metrics ? {
        metrics: {
          ...parsed.data.metrics,
          ...(parsed.data.metrics.continuousKoreanSec !== undefined
            ? { continuousKoreanSeconds: parsed.data.metrics.continuousKoreanSec }
            : {}),
        },
      } : {}),
      ...(parsed.data.activityIds ? { completedActivityIds: parsed.data.activityIds } : {}),
      ...(checkpoint ? {
        finalCheckpoint: {
          activity: checkpoint.activity,
          ...(checkpoint.introducedItemIds ? { introducedItemIds: checkpoint.introducedItemIds } : {}),
          ...(checkpoint.pendingItemIds ? { pendingItemIds: checkpoint.pendingItemIds } : {}),
          nextAction: checkpoint.nextAction,
          ...(checkpoint.track ? { track: checkpoint.track } : {}),
          ...(checkpoint.supersedesNoteId ? { supersedesNoteId: checkpoint.supersedesNoteId } : {}),
          ...(checkpoint.status ? { status: checkpoint.status } : {}),
        },
        ...(checkpoint.noteId ? { checkpointNoteId: checkpoint.noteId } : {}),
      } : {}),
      source: "pwa",
      timestamp: serverReceiptTimestamp("coaching-finish", parsed.data.idempotencyKey),
    };
    return pwaJson(await finishLiveCoachingSession(uid, input));
  } catch (error) {
    return pwaAuthOrServerError(error, "KR40 coaching session could not be finished");
  }
}
