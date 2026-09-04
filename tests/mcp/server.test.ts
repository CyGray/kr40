import assert from "node:assert/strict";
import test from "node:test";

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";

import { createKr40McpServer } from "../../src/mcp/server";

test("MCP registry exposes the complete KR40 coaching persistence surface", async () => {
  const server = createKr40McpServer();
  const client = new Client({ name: "kr40-registry-test", version: "1.0.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await server.connect(serverTransport);
  await client.connect(clientTransport);
  try {
    const listed = await client.listTools();
    const tools = listed.tools;
    const names = tools.map((tool) => tool.name);
    const expectedNames = [
      "get_learning_snapshot",
      "get_today_plan",
      "get_skill_breakdown",
      "get_due_items",
      "get_item_progress",
      "search_language_items",
      "get_recent_sessions",
      "get_milestone_progress",
      "get_conference_context",
      "get_active_session",
      "record_learning_session",
      "record_evidence",
      "record_evidence_batch",
      "record_review_results",
      "record_conversation_assessment",
      "record_boss_battle",
      "upsert_language_items",
      "complete_daily_activity",
      "save_learning_note",
      "start_coaching_session",
      "record_coaching_turn",
      "finish_coaching_session",
      "get_listening_drill",
      "record_listening_attempt",
    ];

    assert.deepEqual([...names].sort(), [...expectedNames].sort());

    for (const tool of tools) {
      assert.equal(tool.inputSchema.type, "object", `${tool.name} must expose an object input schema`);
      assert.equal(tool.inputSchema.additionalProperties, false, `${tool.name} must reject unknown fields`);
    }

    const note = tools.find((tool) => tool.name === "save_learning_note");
    assert.ok(note);
    assert.equal(note.inputSchema.type, "object");
    assert.equal(note.inputSchema.additionalProperties, false);
    const noteProperties = note.inputSchema.properties ?? {};
    assert.deepEqual(
      Object.keys(noteProperties).sort(),
      ["category", "checkpoint", "idempotencyKey", "noteId", "text"],
    );
    assert.deepEqual(note.inputSchema.required, ["idempotencyKey", "category"]);
    assert.ok((note.description?.length ?? 0) > 0);

    for (const name of ["upsert_language_items", "complete_daily_activity"]) {
      const tool = tools.find((entry) => entry.name === name);
      assert.ok(tool);
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.ok((tool.description?.length ?? 0) > 0);
    }

    for (const name of [
      "start_coaching_session",
      "get_active_session",
      "record_coaching_turn",
      "finish_coaching_session",
      "get_listening_drill",
      "record_listening_attempt",
    ]) {
      const tool = tools.find((entry) => entry.name === name);
      assert.ok(tool, `${name} must be registered`);
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.inputSchema.additionalProperties, false);
      assert.ok((tool.description?.length ?? 0) > 80);
    }

    for (const name of ["record_conversation_assessment", "record_boss_battle"]) {
      const tool = tools.find((entry) => entry.name === name);
      assert.ok(tool);
      assert.deepEqual(
        Object.keys(tool.inputSchema.properties ?? {}).sort(),
        ["assessmentId", "idempotencyKey", "metrics", "notes", "scenarioId", "scores", "source", "sessionId", "type"].sort(),
      );
    }
  } finally {
    await client.close();
  }
});
