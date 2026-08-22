import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import {
  getConferenceContextSchema,
  getDueItemsSchema,
  getItemProgressSchema,
  getLearningSnapshotSchema,
  getMilestoneProgressSchema,
  getRecentSessionsSchema,
  getSkillBreakdownSchema,
  getTodayPlanSchema,
  recordBossBattleSchema,
  recordConversationAssessmentSchema,
  recordEvidenceToolSchema,
  recordLearningSessionToolSchema,
  recordReviewResultsSchema,
  searchLanguageItemsSchema,
} from "./schemas";
import {
  runGetConferenceContext,
  runGetDueItems,
  runGetItemProgress,
  runGetLearningSnapshot,
  runGetMilestoneProgress,
  runGetRecentSessions,
  runGetSkillBreakdown,
  runGetTodayPlan,
  runRecordBossBattle,
  runRecordConversationAssessment,
  runRecordEvidence,
  runRecordLearningSession,
  runRecordReviewResults,
  runSearchLanguageItems,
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

  server.registerTool(
    "get_due_items",
    {
      title: "Get KR40 due learning items",
      description: "Return only items whose review dueAt is at or before asOf, joined with Korean item text and safe progress counters.",
      inputSchema: getDueItemsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetDueItems(args),
  );

  server.registerTool(
    "get_item_progress",
    {
      title: "Get KR40 item progress",
      description: "Read one first-class lexeme, chunk, or grammar item with its derived receptive, productive, automaticity, stage, and review state.",
      inputSchema: getItemProgressSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetItemProgress(args),
  );

  server.registerTool(
    "search_language_items",
    {
      title: "Search KR40 language items",
      description: "Search Korean, English, tags, and item type; return safe item DTOs with derived progress when present.",
      inputSchema: searchLanguageItemsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runSearchLanguageItems(args),
  );

  server.registerTool(
    "get_recent_sessions",
    {
      title: "Get recent KR40 sessions",
      description: "Return recent auditable practice sessions and observable metrics without idempotency internals.",
      inputSchema: getRecentSessionsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetRecentSessions(args),
  );

  server.registerTool(
    "get_skill_breakdown",
    {
      title: "Get KR40 skill breakdown",
      description: "Read seven evidence-derived mission skills, confidence, weakest areas, readiness breakdown, momentum, and productive counts.",
      inputSchema: getSkillBreakdownSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetSkillBreakdown(args),
  );

  server.registerTool(
    "get_milestone_progress",
    {
      title: "Get KR40 milestone progress",
      description: "Read canonical Day 1–40 boss-battle checkpoints and recorded assessment observations; no score mutation is possible.",
      inputSchema: getMilestoneProgressSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetMilestoneProgress(args),
  );

  server.registerTool(
    "get_conference_context",
    {
      title: "Get KR40 conference context",
      description: "Read safe personal conference context and active professor, research, IW-FCV, and repair scenarios for conversation practice.",
      inputSchema: getConferenceContextSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetConferenceContext(args),
  );

  server.registerTool(
    "record_review_results",
    {
      title: "Record KR40 review results",
      description: "Append a bounded batch of observable item review events using one idempotency key; result and progress remain deterministic and server-derived.",
      inputSchema: recordReviewResultsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordReviewResults(args),
  );

  server.registerTool(
    "record_conversation_assessment",
    {
      title: "Record KR40 conversation assessment",
      description: "Store rubric observations and emit matching evidence events; never writes mastery, readiness, or skill scores directly.",
      inputSchema: recordConversationAssessmentSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordConversationAssessment(args),
  );

  server.registerTool(
    "record_boss_battle",
    {
      title: "Record KR40 boss battle",
      description: "Record one canonical milestone observation, optionally with session metrics, and emit evidence for projection without mutating derived scores directly.",
      inputSchema: recordBossBattleSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordBossBattle(args),
  );
}

export function createKr40McpServer(): McpServer {
  const server = new McpServer(
    { name: "kr40", version: "0.5.0" },
    { capabilities: { tools: {} } },
  );
  registerMcpTools(server);
  return server;
}

export const createMcpServer = createKr40McpServer;
