import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  getLearningSnapshotSchema,
  getTodayPlanSchema,
  recordEvidenceToolSchema,
  recordLearningSessionToolSchema,
} from "./schemas";
import {
  runGetLearningSnapshot,
  runGetTodayPlan,
  runRecordEvidence,
  runRecordLearningSession,
} from "./tools";

export function registerMcpTools(server: McpServer): void {
  server.registerTool(
    "get_learning_snapshot",
    {
      title: "Get KR40 learning snapshot",
      description: "Read current KR40 summary, today plan, and today activity progress.",
      inputSchema: getLearningSnapshotSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runGetLearningSnapshot(args),
  );

  server.registerTool(
    "get_today_plan",
    {
      title: "Get KR40 today plan",
      description: "Read executable KR40 plan and activity progress for one date.",
      inputSchema: getTodayPlanSchema,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runGetTodayPlan(args),
  );

  server.registerTool(
    "record_learning_session",
    {
      title: "Record KR40 learning session",
      description: "Append one auditable learning-session record; retries are idempotent.",
      inputSchema: recordLearningSessionToolSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runRecordLearningSession(args),
  );

  server.registerTool(
    "record_evidence",
    {
      title: "Record KR40 learning evidence",
      description: "Append observable evidence and derive item progress transactionally; retries are idempotent.",
      inputSchema: recordEvidenceToolSchema,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (args) => runRecordEvidence(args),
  );
}

export function createKr40McpServer(): McpServer {
  const server = new McpServer(
    { name: "kr40", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );
  registerMcpTools(server);
  return server;
}

export const createMcpServer = createKr40McpServer;
