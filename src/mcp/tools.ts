import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type {
  getTodayPlan,
  recordEvidence,
  recordLearningSession,
  EvidenceInput,
  LearningSessionInput,
} from "../lib/firebase/repository";
import type {
  getConferenceContext,
  getDueItems,
  getItemProgress,
  getMilestoneProgress,
  getRecentSessions,
  getSkillBreakdown,
  recordBossBattle,
  recordConversationAssessment,
  recordEvidenceBatch,
  recordReviewResults,
  searchLanguageItems,
  AssessmentObservationInput,
  EvidenceBatchInput,
  ReviewResultsInput,
} from "../lib/firebase/coach-repository";
import type { getLearningSnapshot as getCoachLearningSnapshot } from "../lib/firebase/coach-repository";
import { getMcpUserUid } from "../server/mcp-auth";
import { isRetryIntegrityConflict, isRetryIntegrityInput } from "../server/retry-integrity";
import {
  createRetryReceiptCache,
} from "../server/retry-receipt";

export { RETRY_RECEIPT_MAX_ENTRIES, RETRY_RECEIPT_TTL_MS } from "../server/retry-receipt";
import {
  getLearningSnapshotSchema,
  getTodayPlanSchema,
  getConferenceContextSchema,
  getDueItemsSchema,
  getItemProgressSchema,
  getMilestoneProgressSchema,
  getRecentSessionsSchema,
  getSkillBreakdownSchema,
  recordEvidenceSchema,
  recordEvidenceBatchSchema,
  recordBossBattleSchema,
  recordConversationAssessmentSchema,
  recordLearningSessionSchema,
  recordReviewResultsSchema,
  searchLanguageItemsSchema,
  type GetConferenceContextInput,
  type GetDueItemsInput,
  type GetItemProgressInput,
  type GetLearningSnapshotInput,
  type GetMilestoneProgressInput,
  type GetRecentSessionsInput,
  type GetSkillBreakdownInput,
  type GetTodayPlanInput,
  type RecordBossBattleInput,
  type RecordConversationAssessmentInput,
  type RecordEvidenceInput,
  type RecordEvidenceBatchInput,
  type RecordLearningSessionInput,
  type RecordReviewResultsInput,
  type SearchLanguageItemsInput,
} from "./schemas";

// Lower repositories hash timestamp for single writes. Keep first server
// receipt time per retry key so changing wall clock cannot create a conflict.
const receiptCache = createRetryReceiptCache();

function serverReceiptTimestamp(operation: string, idempotencyKey: string): string {
  return receiptCache.get(operation, idempotencyKey);
}

export type McpToolDependencies = {
  getLearningSnapshot: typeof getCoachLearningSnapshot;
  getTodayPlan: typeof getTodayPlan;
  recordLearningSession: typeof recordLearningSession;
  recordEvidence: typeof recordEvidence;
  recordEvidenceBatch: typeof recordEvidenceBatch;
  getDueItems: typeof getDueItems;
  getItemProgress: typeof getItemProgress;
  searchLanguageItems: typeof searchLanguageItems;
  getRecentSessions: typeof getRecentSessions;
  getSkillBreakdown: typeof getSkillBreakdown;
  getMilestoneProgress: typeof getMilestoneProgress;
  getConferenceContext: typeof getConferenceContext;
  recordReviewResults: typeof recordReviewResults;
  recordConversationAssessment: typeof recordConversationAssessment;
  recordBossBattle: typeof recordBossBattle;
};

const defaultDependencies: McpToolDependencies = {
  getLearningSnapshot: (...args: Parameters<typeof getCoachLearningSnapshot>) =>
    import("../lib/firebase/coach-repository").then(({ getLearningSnapshot: fn }) => fn(...args)),
  getTodayPlan: (...args: Parameters<typeof getTodayPlan>) =>
    import("../lib/firebase/repository").then(({ getTodayPlan: fn }) => fn(...args)),
  recordLearningSession: (...args: Parameters<typeof recordLearningSession>) =>
    import("../lib/firebase/repository").then(({ recordLearningSession: fn }) => fn(...args)),
  recordEvidence: (...args: Parameters<typeof recordEvidence>) =>
    import("../lib/firebase/repository").then(({ recordEvidence: fn }) => fn(...args)),
  recordEvidenceBatch: (...args: Parameters<typeof recordEvidenceBatch>) =>
    import("../lib/firebase/coach-repository").then(({ recordEvidenceBatch: fn }) => fn(...args)),
  getDueItems: (...args: Parameters<typeof getDueItems>) =>
    import("../lib/firebase/coach-repository").then(({ getDueItems: fn }) => fn(...args)),
  getItemProgress: (...args: Parameters<typeof getItemProgress>) =>
    import("../lib/firebase/coach-repository").then(({ getItemProgress: fn }) => fn(...args)),
  searchLanguageItems: (...args: Parameters<typeof searchLanguageItems>) =>
    import("../lib/firebase/coach-repository").then(({ searchLanguageItems: fn }) => fn(...args)),
  getRecentSessions: (...args: Parameters<typeof getRecentSessions>) =>
    import("../lib/firebase/coach-repository").then(({ getRecentSessions: fn }) => fn(...args)),
  getSkillBreakdown: (...args: Parameters<typeof getSkillBreakdown>) =>
    import("../lib/firebase/coach-repository").then(({ getSkillBreakdown: fn }) => fn(...args)),
  getMilestoneProgress: (...args: Parameters<typeof getMilestoneProgress>) =>
    import("../lib/firebase/coach-repository").then(({ getMilestoneProgress: fn }) => fn(...args)),
  getConferenceContext: (...args: Parameters<typeof getConferenceContext>) =>
    import("../lib/firebase/coach-repository").then(({ getConferenceContext: fn }) => fn(...args)),
  recordReviewResults: (...args: Parameters<typeof recordReviewResults>) =>
    import("../lib/firebase/coach-repository").then(({ recordReviewResults: fn }) => fn(...args)),
  recordConversationAssessment: (...args: Parameters<typeof recordConversationAssessment>) =>
    import("../lib/firebase/coach-repository").then(({ recordConversationAssessment: fn }) => fn(...args)),
  recordBossBattle: (...args: Parameters<typeof recordBossBattle>) =>
    import("../lib/firebase/coach-repository").then(({ recordBossBattle: fn }) => fn(...args)),
};

function jsonResult(value: unknown): CallToolResult {
  const structuredContent =
    typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { value };
  return {
    content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent,
  };
}

function errorResult(error: unknown): CallToolResult {
  const message = isRetryIntegrityConflict(error) || isRetryIntegrityInput(error)
    ? error.message
    : "KR40 backend request failed";
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

export async function runGetLearningSnapshot(
  args: GetLearningSnapshotInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getLearningSnapshotSchema.parse(args);
    return jsonResult(await dependencies.getLearningSnapshot(getMcpUserUid(), input.date));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetTodayPlan(
  args: GetTodayPlanInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getTodayPlanSchema.parse(args);
    return jsonResult(await dependencies.getTodayPlan(getMcpUserUid(), input.date));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runRecordLearningSession(
  args: RecordLearningSessionInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = recordLearningSessionSchema.parse(args);
    const repositoryInput: LearningSessionInput = {
      ...input,
      source: "chatgpt_mcp",
      timestamp: serverReceiptTimestamp("session", input.idempotencyKey),
    };
    return jsonResult(await dependencies.recordLearningSession(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runRecordEvidence(
  args: RecordEvidenceInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = recordEvidenceSchema.parse(args);
    const repositoryInput: EvidenceInput = {
      ...input,
      source: "chatgpt_mcp",
      timestamp: serverReceiptTimestamp("evidence", input.idempotencyKey),
    };
    return jsonResult(await dependencies.recordEvidence(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runRecordEvidenceBatch(
  args: RecordEvidenceBatchInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = recordEvidenceBatchSchema.parse(args);
    const repositoryInput: EvidenceBatchInput = {
      idempotencyKey: input.idempotencyKey,
      sessionId: input.sessionId,
      items: input.items,
      source: "chatgpt_mcp",
      timestamp: serverReceiptTimestamp("evidence-batch", input.idempotencyKey),
    };
    return jsonResult(await dependencies.recordEvidenceBatch(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetDueItems(
  args: GetDueItemsInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getDueItemsSchema.parse(args);
    return jsonResult(await dependencies.getDueItems(getMcpUserUid(), undefined, input.limit));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetItemProgress(
  args: GetItemProgressInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getItemProgressSchema.parse(args);
    return jsonResult(await dependencies.getItemProgress(getMcpUserUid(), input.itemId));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runSearchLanguageItems(
  args: SearchLanguageItemsInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = searchLanguageItemsSchema.parse(args);
    return jsonResult(await dependencies.searchLanguageItems(
      getMcpUserUid(),
      input.query,
      input.type,
      input.tag,
      input.limit,
    ));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetRecentSessions(
  args: GetRecentSessionsInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getRecentSessionsSchema.parse(args);
    return jsonResult(await dependencies.getRecentSessions(getMcpUserUid(), input.limit));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetSkillBreakdown(
  args: GetSkillBreakdownInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getSkillBreakdownSchema.parse(args);
    return jsonResult(await dependencies.getSkillBreakdown(getMcpUserUid(), input.asOf));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetMilestoneProgress(
  args: GetMilestoneProgressInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getMilestoneProgressSchema.parse(args);
    return jsonResult(await dependencies.getMilestoneProgress(getMcpUserUid(), input.asOf));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runGetConferenceContext(
  args: GetConferenceContextInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = getConferenceContextSchema.parse(args);
    void input;
    return jsonResult(await dependencies.getConferenceContext(getMcpUserUid()));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runRecordReviewResults(
  args: RecordReviewResultsInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = recordReviewResultsSchema.parse(args);
    const repositoryInput: ReviewResultsInput = {
      ...input,
      source: "chatgpt_mcp",
      timestamp: serverReceiptTimestamp("reviews", input.idempotencyKey),
    };
    return jsonResult(await dependencies.recordReviewResults(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runRecordConversationAssessment(
  args: RecordConversationAssessmentInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = recordConversationAssessmentSchema.parse(args);
    const repositoryInput: AssessmentObservationInput = {
      ...input,
      source: "chatgpt_mcp",
      timestamp: serverReceiptTimestamp("conversation-assessment", input.idempotencyKey),
    };
    return jsonResult(await dependencies.recordConversationAssessment(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}

export async function runRecordBossBattle(
  args: RecordBossBattleInput,
  dependencies: McpToolDependencies = defaultDependencies,
): Promise<CallToolResult> {
  try {
    const input = recordBossBattleSchema.parse(args);
    const repositoryInput: AssessmentObservationInput = {
      ...input,
      source: "chatgpt_mcp",
      timestamp: serverReceiptTimestamp("boss-battle", input.idempotencyKey),
    };
    return jsonResult(await dependencies.recordBossBattle(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}
