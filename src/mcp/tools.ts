import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import {
  getLearningSnapshot,
  getTodayPlan,
  recordEvidence,
  recordLearningSession,
  type EvidenceInput,
  type LearningSessionInput,
} from "../lib/firebase/repository";
import { getMcpUserUid } from "../server/mcp-auth";
import {
  getLearningSnapshotSchema,
  getTodayPlanSchema,
  recordEvidenceSchema,
  recordLearningSessionSchema,
  timestampOrNow,
  type GetLearningSnapshotInput,
  type GetTodayPlanInput,
  type RecordEvidenceInput,
  type RecordLearningSessionInput,
} from "./schemas";

export type McpToolDependencies = {
  getLearningSnapshot: typeof getLearningSnapshot;
  getTodayPlan: typeof getTodayPlan;
  recordLearningSession: typeof recordLearningSession;
  recordEvidence: typeof recordEvidence;
};

const defaultDependencies: McpToolDependencies = {
  getLearningSnapshot,
  getTodayPlan,
  recordLearningSession,
  recordEvidence,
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
  const message = error instanceof Error && error.message.startsWith("Invalid")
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
      timestamp: timestampOrNow(input.timestamp),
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
      timestamp: timestampOrNow(input.timestamp),
    };
    return jsonResult(await dependencies.recordEvidence(getMcpUserUid(), repositoryInput));
  } catch (error) {
    return errorResult(error);
  }
}
