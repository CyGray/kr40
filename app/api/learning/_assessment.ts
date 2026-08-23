import {
  recordBossBattle,
  recordConversationAssessment,
  type AssessmentObservationInput,
} from "@/src/lib/firebase/coach-repository";
import {
  pwaBossBattleSchema,
  pwaConversationAssessmentSchema,
} from "@/src/api/pwa-schemas";
import { verifyFirebaseIdToken } from "@/src/server/firebase-auth";
import { pwaAuthOrServerError, pwaJson, readPwaJson } from "@/src/server/pwa-http";
import { serverReceiptTimestamp } from "./_write";

export async function handlePwaAssessment(
  request: Request,
  bossBattle: boolean,
): Promise<Response> {
  try {
    const { uid } = await verifyFirebaseIdToken(request);
    const schema = bossBattle ? pwaBossBattleSchema : pwaConversationAssessmentSchema;
    const parsed = schema.safeParse(await readPwaJson(request));
    if (!parsed.success) return pwaJson({ error: "Invalid request" }, 400);

    const input: AssessmentObservationInput = {
      ...parsed.data,
      source: "pwa",
      timestamp: serverReceiptTimestamp(bossBattle ? "boss-battle" : "conversation-assessment", parsed.data.idempotencyKey),
    };
    const result = bossBattle
      ? await recordBossBattle(uid, input)
      : await recordConversationAssessment(uid, input);
    return pwaJson(result);
  } catch (error) {
    return pwaAuthOrServerError(
      error,
      bossBattle
        ? "KR40 boss battle could not be recorded"
        : "KR40 conversation assessment could not be recorded",
    );
  }
}
