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
  recordEvidenceBatchSchema,
  recordEvidenceToolSchema,
  recordBossBattleToolSchema,
  recordConversationAssessmentToolSchema,
  recordLearningSessionToolSchema,
  recordReviewResultsSchema,
  searchLanguageItemsSchema,
  upsertLanguageItemsSchema,
  completeDailyActivitySchema,
  saveLearningNoteToolSchema,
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
  runRecordEvidenceBatch,
  runRecordEvidence,
  runRecordLearningSession,
  runRecordReviewResults,
  runSearchLanguageItems,
  runUpsertLanguageItems,
  runCompleteDailyActivity,
  runSaveLearningNote,
} from "./tools";

export function registerMcpTools(server: McpServer): void {
  server.registerTool(
    "get_learning_snapshot",
    {
      title: "Get KR40 learning snapshot",
      description: "Use when starting or resuming coaching: return compact phase, derived skill scores/confidence, explicit null/unknown skill state, weakest areas, today strands, next-best action with reasons, due summary, recent wins/failures, targets, conference priorities, conversation metrics, and upcoming boss. Do not use for raw Firestore or full item dumps; read-only, evidence-derived output.",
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
      description: "Use when choosing executable work for one mission date: return Four-Strands activities, targets, minimums, progress, and deterministic reasons. Do not use to record completion or change planning state; read-only and server-derived.",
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
      description: "Use after one practice session to record duration and observable metrics; retry with same idempotency key is safe. Do not use to set mastery, readiness, skill scores, or arbitrary identity/path; source is server-owned and timestamp is validated.",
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
      description: "Use for one observed language event (recognition, recall, production, listening, fluency, or repair); server derives result and progress, retries are idempotent. Do not use to assign mastery/readiness/skill scores or write arbitrary item paths; source is server-owned and timestamp is validated.",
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
    "record_evidence_batch",
    {
      title: "Record KR40 evidence batch",
      description: "Use when one coaching turn yields multiple observable evidence events (maximum 50): commit whole batch atomically, validate all item IDs first, and rebuild projection once. Do not use to set mastery/readiness/skill scores or write arbitrary paths; MCP owns source, timestamp, and retry identity.",
      inputSchema: recordEvidenceBatchSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordEvidenceBatch(args),
  );

  server.registerTool(
    "get_due_items",
    {
      title: "Get KR40 due learning items",
      description: "Use when selecting current review work: return a bounded server-time due queue with Korean text and safe derived progress. Do not use for historical replay or to mutate due dates, progress, scores, or Firestore paths; read-only.",
      inputSchema: getDueItemsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetDueItems(args),
  );

  server.registerTool(
    "get_item_progress",
    {
      title: "Get KR40 item progress",
      description: "Use when coaching one known lexeme, chunk, or grammar item: read its text and derived receptive/productive/automaticity and review state. Do not use for arbitrary document reads or score writes; read-only.",
      inputSchema: getItemProgressSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetItemProgress(args),
  );

  server.registerTool(
    "search_language_items",
    {
      title: "Search KR40 language items",
      description: "Use when finding bounded mission language by Korean/English text, tag, or item type; return safe item DTOs and derived progress. Do not use as unrestricted Firestore search or to change item content/progress; read-only.",
      inputSchema: searchLanguageItemsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runSearchLanguageItems(args),
  );

  server.registerTool(
    "upsert_language_items",
    {
      title: "Upsert KR40 mission language items",
      description: "Use before recording item-bound evidence when a compact, mission-relevant Korean lexeme, chunk, or grammar item is missing. Create/enrich up to 20 canonical items with server-generated stable IDs; retries are idempotent and aliases make useful Korean/English search resilient. Do not use for arbitrary Firestore content, direct mastery, or generic dictionary management.",
      inputSchema: upsertLanguageItemsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runUpsertLanguageItems(args),
  );

  server.registerTool(
    "complete_daily_activity",
    {
      title: "Complete a KR40 daily activity",
      description: "Use only when Kyle completed a named current-plan Four-Strands activity but duration is unavailable or already recorded separately. This stores completion as a retry-safe fact and never invents minutes, mastery, readiness, or skill scores.",
      inputSchema: completeDailyActivitySchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runCompleteDailyActivity(args),
  );

  server.registerTool(
    "save_learning_note",
    {
      title: "Save a KR40 coaching checkpoint or bounded note",
      description: "Use when a coaching turn pauses or yields a durable coaching observation, temporary constraint, or unresolved issue. Checkpoints carry the exact next action and introduced/pending item IDs; notes never alter evidence, mastery, readiness, or skill scores. Retry with the same idempotency key is safe.",
      inputSchema: saveLearningNoteToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runSaveLearningNote(args),
  );

  server.registerTool(
    "get_recent_sessions",
    {
      title: "Get recent KR40 sessions",
      description: "Use when reviewing recent practice evidence: return bounded sessions and observable metrics without retry internals. Do not use to edit sessions, infer direct scores, or read arbitrary paths; read-only.",
      inputSchema: getRecentSessionsSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetRecentSessions(args),
  );

  server.registerTool(
    "get_skill_breakdown",
    {
      title: "Get KR40 skill breakdown",
      description: "Use when coaching from skill-level progress: read seven evidence-derived skills, confidence, explicit unknown state, compact evidence/session counts, signal categories/summaries, weakest areas, readiness breakdown, momentum, and productive counts. Do not use to assign or override any score; read-only.",
      inputSchema: getSkillBreakdownSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetSkillBreakdown(args),
  );

  server.registerTool(
    "get_milestone_progress",
    {
      title: "Get KR40 milestone progress",
      description: "Use when checking milestone readiness or selecting the next boss battle: read canonical Day 1–40 checkpoints and recorded observations. Do not use to mark a battle complete or mutate derived scores; read-only.",
      inputSchema: getMilestoneProgressSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetMilestoneProgress(args),
  );

  server.registerTool(
    "get_conference_context",
    {
      title: "Get KR40 conference context",
      description: "Use when planning professor, research, networking, or repair practice: read sanitized conference context and active scenarios. Do not use for arbitrary personal-data or Firestore reads, and do not mutate context; read-only.",
      inputSchema: getConferenceContextSchema,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runGetConferenceContext(args),
  );

  server.registerTool(
    "record_review_results",
    {
      title: "Record KR40 review results",
      description: "Use for bounded review observations tied to existing items; one idempotency key makes retries safe and progress remains deterministic/server-derived. Do not use to set scores, due dates, or arbitrary item IDs; source is server-owned and timestamp is validated.",
      inputSchema: recordReviewResultsSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordReviewResults(args),
  );

  server.registerTool(
    "record_conversation_assessment",
    {
      title: "Record KR40 conversation assessment",
      description: "Use after one coached conversation to store rubric observations and matching evidence/session metrics; writes are evidence-first, idempotent, and safe to resume after an interrupted attempt. A score-free `baseline` call is allowed only to record Day 0 completion and creates no evidence or derived score. Do not use to assign mastery, readiness, or skill scores.",
      inputSchema: recordConversationAssessmentToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordConversationAssessment(args),
  );

  server.registerTool(
    "record_boss_battle",
    {
      title: "Record KR40 boss battle",
      description: "Use after one canonical Day 1–40 milestone simulation to store observable rubric evidence and optional metrics. Do not use for arbitrary assessments or direct mastery/readiness/skill-score writes; retries are idempotent.",
      inputSchema: recordBossBattleToolSchema,
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    (args) => runRecordBossBattle(args),
  );
}

export function createKr40McpServer(): McpServer {
  const server = new McpServer(
    { name: "kr40", version: "1.0.7" },
    { capabilities: { tools: {} } },
  );
  registerMcpTools(server);
  return server;
}

export const createMcpServer = createKr40McpServer;
