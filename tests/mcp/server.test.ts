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
      "upsert_language_items",
      "save_learning_note",
      "complete_daily_activity",
    ];

    assert.equal(names.length, 18);
    assert.equal(new Set(names).size, 18);
    for (const name of expectedNames) assert.ok(names.includes(name), `${name} must be registered`);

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
  } finally {
    await client.close();
  }
});
