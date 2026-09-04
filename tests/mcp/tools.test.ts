import assert from "node:assert/strict";
import test from "node:test";

import {
  runRecordBossBattle,
  runRecordConversationAssessment,
  runRecordEvidence,
  runRecordEvidenceBatch,
  runRecordLearningSession,
  runCompleteDailyActivity,
  runFinishCoachingSession,
  runGetActiveSession,
  runGetDueItems,
  runGetListeningDrill,
  runRecordCoachingTurn,
  runRecordListeningAttempt,
  runRecordReviewResults,
  runSaveLearningNote,
  runStartCoachingSession,
  runUpsertLanguageItems,
  type McpToolDependencies,
} from "../../src/mcp/tools";

test("MCP tool adapter injects server source and timestamp for review batches", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-tools-test-user";
  let captured: Record<string, unknown> | undefined;
  const dependencies = {
    recordReviewResults: async (_uid: string, input: Record<string, unknown>) => {
      captured = input;
      return {
        duplicate: false,
        idempotencyKey: String(input.idempotencyKey),
        evidence: [],
        recordedAt: "2026-08-22T01:00:00.000Z",
      };
    },
  } as unknown as McpToolDependencies;

  try {
    const response = await runRecordReviewResults({
      idempotencyKey: "review-tools-001",
      items: [{ itemId: "day1-research", skill: "speaking", type: "spontaneous_production_success" }],
    }, dependencies);
    assert.equal(response.isError, undefined);
    assert.equal((captured as { source?: string }).source, "chatgpt_mcp");
    assert.equal(typeof (captured as { timestamp?: string }).timestamp, "string");
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP batch adapter owns source and timestamp", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-batch-tools-user";
  let captured: Record<string, unknown> | undefined;
  const dependencies = {
    recordEvidenceBatch: async (_uid: string, input: Record<string, unknown>) => {
      captured = input;
      return { duplicate: false, idempotencyKey: String(input.idempotencyKey), evidence: [], recordedAt: input.timestamp };
    },
  } as unknown as McpToolDependencies;
  try {
    const response = await runRecordEvidenceBatch({
      idempotencyKey: "mcp-batch-tools-001",
      items: [{ itemId: "day1-research", skill: "speaking", type: "spontaneous_production_success" }],
    }, dependencies);
    assert.equal(response.isError, undefined);
    assert.equal((captured as { source?: string }).source, "chatgpt_mcp");
    assert.equal(typeof (captured as { timestamp?: string }).timestamp, "string");
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP adapter keeps server receipt timestamp stable for retry key", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-stable-timestamp-user";
  const timestamps: string[] = [];
  const dependencies = {
    recordEvidence: async (_uid: string, input: Record<string, unknown>) => {
      timestamps.push(String(input.timestamp));
      return { duplicate: timestamps.length > 1 };
    },
  } as unknown as McpToolDependencies;
  const args = {
    idempotencyKey: `mcp-stable-timestamp-${Date.now()}`,
    itemId: "day1-research",
    skill: "speaking",
    type: "spontaneous_production_success",
  } as const;

  try {
    await runRecordEvidence(args, dependencies);
    await new Promise((resolve) => setTimeout(resolve, 2));
    await runRecordEvidence(args, dependencies);
    assert.equal(timestamps.length, 2);
    assert.equal(timestamps[0], timestamps[1]);
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP read adapter returns sanitized backend errors", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-tools-test-user";
  const dependencies = {
    getDueItems: async () => {
      throw new Error("Firestore secret path should not escape");
    },
  } as unknown as McpToolDependencies;
  try {
    const response = await runGetDueItems({}, dependencies);
    assert.equal(response.isError, true);
    assert.deepEqual(response.content, [{ type: "text", text: "KR40 backend request failed" }]);
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP write adapters force server UID, source, and timestamp for every write", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-write-user";
  const captures: Array<{ operation: string; uid: string; input: Record<string, unknown> }> = [];
  const capture = (operation: string) => async (uid: string, input: Record<string, unknown>) => {
    captures.push({ operation, uid, input });
    return { duplicate: false, operation };
  };
  const dependencies = {
    recordLearningSession: capture("session"),
    recordEvidence: capture("evidence"),
    recordReviewResults: capture("review"),
    recordConversationAssessment: capture("assessment"),
    recordBossBattle: capture("boss"),
  } as unknown as McpToolDependencies;

  try {
    const responses = await Promise.all([
      runRecordLearningSession({
        idempotencyKey: "mcp-session-source",
        type: "conversation",
        strand: "output",
        durationSec: 60,
      }, dependencies),
      runRecordEvidence({
        idempotencyKey: "mcp-evidence-source",
        itemId: "day1-research",
        skill: "speaking",
        type: "spontaneous_production_success",
      }, dependencies),
      runRecordReviewResults({
        idempotencyKey: "mcp-review-source",
        items: [{ itemId: "day1-research", skill: "productiveVocabulary", type: "prompted_recall_success" }],
      }, dependencies),
      runRecordConversationAssessment({
        idempotencyKey: "mcp-assessment-source",
        type: "professor_conversation",
        scores: { comprehension: 80 },
      }, dependencies),
      runRecordBossBattle({
        idempotencyKey: "mcp-boss-source",
        type: "final_simulation",
        scores: { initiative: 70 },
      }, dependencies),
    ]);
    assert.equal(responses.every((response) => response.isError === undefined), true);
    assert.deepEqual(captures.map((capture) => capture.operation).sort(), [
      "assessment",
      "boss",
      "evidence",
      "review",
      "session",
    ]);
    for (const { uid, input } of captures) {
      assert.equal(uid, "mcp-write-user");
      assert.equal(input.source, "chatgpt_mcp");
      assert.equal(typeof input.timestamp, "string");
      assert.equal(Object.hasOwn(input, "uid"), false);
      assert.equal(Object.hasOwn(input, "path"), false);
    }
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("compact live-coaching adapters own identity, timing metadata, and finish mapping", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-live-coaching-user";
  const captures: Array<{ operation: string; uid: string; input?: Record<string, unknown> }> = [];
  const capture = (operation: string) => async (uid: string, input: Record<string, unknown>) => {
    captures.push({ operation, uid, input });
    return { operation, duplicate: false };
  };
  const dependencies = {
    startCoachingSession: capture("start"),
    getActiveSession: async (uid: string) => {
      captures.push({ operation: "active", uid });
      return { session: null, packet: null };
    },
    recordCoachingTurn: capture("turn"),
    finishCoachingSession: capture("finish"),
    getListeningDrill: async (uid: string, input: Record<string, unknown>) => {
      captures.push({ operation: "drill", uid, input });
      return { drillId: "drill-001", transcriptVisible: false };
    },
    recordListeningAttempt: capture("listening-attempt"),
  } as unknown as McpToolDependencies;

  try {
    const responses = await Promise.all([
      runStartCoachingSession({
        idempotencyKey: "mcp-coach-start-001",
        targetDurationSec: 3_600,
        mode: "mixed",
      }, dependencies),
      runGetActiveSession({}, dependencies),
      runRecordCoachingTurn({
        idempotencyKey: "mcp-coach-turn-001",
        sessionId: "coach-session-001",
        turnId: "coach-turn-001",
        observations: [{
          item: { itemId: "day1-research" },
          evidence: {
            type: "production_error",
            elicitation: "free",
            context: "free_narration",
            errorCategory: "morphology",
            producedForm: "마고",
            targetForm: "마시고",
          },
        }],
      }, dependencies),
      runFinishCoachingSession({
        idempotencyKey: "mcp-coach-finish-001",
        sessionId: "coach-session-001",
        strandSeconds: { input: 600, study: 900, output: 1_500, fluency: 600 },
        metrics: { continuousKoreanSec: 90, repairAttempts: 1, successfulRepairs: 1 },
      }, dependencies),
      runGetListeningDrill({ sessionId: "coach-session-001" }, dependencies),
      runRecordListeningAttempt({
        idempotencyKey: "mcp-listening-attempt-001",
        drillId: "drill-001",
        sessionId: "coach-session-001",
        phase: "gist",
        correct: true,
        replayCount: 0,
      }, dependencies),
    ]);
    assert.equal(responses.every((response) => response.isError === undefined), true);
    assert.deepEqual(captures.map((capture) => capture.operation).sort(), [
      "active",
      "drill",
      "finish",
      "listening-attempt",
      "start",
      "turn",
    ]);
    for (const captureEntry of captures) {
      assert.equal(captureEntry.uid, "mcp-live-coaching-user");
      if (!captureEntry.input) continue;
      assert.equal(Object.hasOwn(captureEntry.input, "uid"), false);
      assert.equal(Object.hasOwn(captureEntry.input, "path"), false);
    }
    for (const operation of ["start", "turn", "finish", "listening-attempt"]) {
      const input = captures.find((entry) => entry.operation === operation)?.input;
      assert.equal(input?.source, "chatgpt_mcp");
      assert.equal(typeof input?.timestamp, "string");
    }
    const finish = captures.find((entry) => entry.operation === "finish")?.input;
    assert.equal(finish?.status, "finished");
    assert.equal((finish?.metrics as { continuousKoreanSeconds?: number }).continuousKoreanSeconds, 90);
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP catalog, checkpoint, and activity adapters own identity and timestamps", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-coaching-state-user";
  const captures: Array<{ operation: string; uid: string; input: Record<string, unknown> }> = [];
  const capture = (operation: string) => async (uid: string, input: Record<string, unknown>) => {
    captures.push({ operation, uid, input });
    return { duplicate: false, operation };
  };
  const dependencies = {
    upsertLanguageItems: capture("catalog"),
    saveLearningNote: capture("note"),
    completeDailyActivity: capture("activity"),
  } as unknown as McpToolDependencies;

  try {
    const responses = await Promise.all([
      runUpsertLanguageItems({
        idempotencyKey: "mcp-catalog-001",
        items: [{
          type: "lexeme",
          korean: "공부하다",
          english: "to study",
          tags: ["foundation"],
          difficulty: 0.2,
          importance: 0.9,
          conferenceRelevance: 0.7,
        }],
      }, dependencies),
      runSaveLearningNote({
        idempotencyKey: "mcp-note-001",
        category: "checkpoint",
        checkpoint: {
          activity: "Day 1 Burst 4",
          nextAction: "Attempt retrieval.",
          status: "active",
        },
      }, dependencies),
      runCompleteDailyActivity({
        idempotencyKey: "mcp-activity-001",
        activityId: "day-01-output",
      }, dependencies),
    ]);
    assert.equal(responses.every((response) => response.isError === undefined), true);
    assert.deepEqual(captures.map((capture) => capture.operation).sort(), ["activity", "catalog", "note"]);
    for (const { operation, uid, input } of captures) {
      assert.equal(uid, "mcp-coaching-state-user");
      assert.equal(input.source, "chatgpt_mcp");
      assert.equal(Object.hasOwn(input, "uid"), false);
      assert.equal(Object.hasOwn(input, "path"), false);
      if (operation !== "catalog") assert.equal(typeof input.timestamp, "string");
    }
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP write adapters reject caller paths and derived score fields before backend call", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-malformed-user";
  let calls = 0;
  const dependencies = {
    recordEvidence: async () => {
      calls += 1;
      return {};
    },
  } as unknown as McpToolDependencies;

  try {
    const response = await runRecordEvidence({
      idempotencyKey: "mcp-malformed",
      itemId: "day1-research",
      skill: "speaking",
      type: "spontaneous_production_success",
      uid: "other-user",
      path: "users/other-user/evidence/secret",
      mastery: 100,
      readiness: 100,
    } as never, dependencies);
    assert.equal(response.isError, true);
    assert.deepEqual(response.content, [{ type: "text", text: "KR40 backend request failed" }]);
    assert.equal(calls, 0);
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});

test("MCP write adapter sanitizes backend errors and never returns provider paths", async () => {
  const previousUid = process.env.KR40_USER_UID;
  process.env.KR40_USER_UID = "mcp-error-user";
  const dependencies = {
    recordEvidence: async () => {
      throw new Error("PERMISSION_DENIED users/mcp-error-user/idempotency/secret");
    },
  } as unknown as McpToolDependencies;
  try {
    const response = await runRecordEvidence({
      idempotencyKey: "mcp-error",
      itemId: "day1-research",
      skill: "speaking",
      type: "spontaneous_production_success",
    }, dependencies);
    assert.equal(response.isError, true);
    assert.deepEqual(response.content, [{ type: "text", text: "KR40 backend request failed" }]);
    assert.doesNotMatch(response.content[0]?.type === "text" ? response.content[0].text : "", /users\//);
  } finally {
    if (previousUid === undefined) delete process.env.KR40_USER_UID;
    else process.env.KR40_USER_UID = previousUid;
  }
});
