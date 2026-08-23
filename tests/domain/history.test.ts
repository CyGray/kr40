import assert from "node:assert/strict";
import test from "node:test";

import {
  EvidenceSource,
  EvidenceType,
  deriveLearnerSummary,
  deriveProjectionDiagnostics,
  buildDailyLearnerCheckpoint,
  dailyCheckpointSemanticFingerprint,
  type Evidence,
  type LearningItem,
  type LearningSession,
} from "../../src/domain";

const asOf = "2026-08-24T04:00:00.000Z";

function item(id: string, type: LearningItem["type"] = "chunk"): LearningItem {
  return {
    id,
    type,
    korean: "연구에 관심이 있어요",
    english: "I am interested in research",
    tags: ["research", "conference"],
    difficulty: 0.4,
    importance: 0.9,
    conferenceRelevance: 0.9,
  };
}

test("checkpoint fingerprint excludes revision and timestamps", () => {
  const summary = deriveLearnerSummary({ sessions: [], evidence: [], itemProgress: [], asOf });
  const first = buildDailyLearnerCheckpoint({
    date: "2026-08-24",
    asOf,
    summary,
  });
  const second = buildDailyLearnerCheckpoint({
    date: "2026-08-24",
    asOf: "2026-08-24T05:00:00.000Z",
    summary,
    revision: 9,
    createdAt: "2026-08-24T01:00:00.000Z",
    updatedAt: "2026-08-24T05:00:00.000Z",
  });
  assert.equal(first.semanticFingerprint, second.semanticFingerprint);
  assert.equal(
    dailyCheckpointSemanticFingerprint(first),
    dailyCheckpointSemanticFingerprint(second),
  );
});
test("diagnostics keep unknown skills honest and explain observed categories", () => {
  const evidence: Evidence = {
    id: "e-production",
    type: EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS,
    itemId: "research",
    skill: "speaking",
    source: EvidenceSource.CHATGPT_MCP,
    createdAt: asOf,
  };
  const summary = deriveLearnerSummary({
    sessions: [],
    evidence: [evidence],
    items: [item("research")],
    itemProgress: [],
    asOf,
  });
  const diagnostics = deriveProjectionDiagnostics({
    summary,
    evidence: [evidence],
    items: [item("research")],
    asOf,
  });
  assert.equal(diagnostics.skills.speaking.known, true);
  assert.ok(diagnostics.skills.speaking.contributingEvidenceCategories.includes("spontaneous-production"));
  assert.equal(diagnostics.skills.listening.known, false);
  assert.equal(diagnostics.skills.listening.score, null);
  assert.equal(diagnostics.skills.listening.evidenceCount, 0);
  assert.deepEqual(diagnostics.skills.listening.contributingEvidenceCategories, []);
  assert.match(diagnostics.skills.listening.majorSignals[0]!, /No evidence-backed signal/);
});

test("checkpoint metrics aggregate only target-day sessions", () => {
  const sessions: LearningSession[] = [
    {
      id: "today",
      type: "conversation",
      source: EvidenceSource.CHATGPT_MCP,
      strand: "output",
      startedAt: asOf,
      metrics: { durationSec: 600, koreanRatio: 0.8, repairAttempts: 2, successfulRepairs: 1 },
    },
    {
      id: "other-day",
      type: "input",
      source: EvidenceSource.CHATGPT_MCP,
      strand: "input",
      startedAt: "2026-08-23T04:00:00.000Z",
      metrics: { durationSec: 600 },
    },
  ];
  const summary = deriveLearnerSummary({ sessions, evidence: [], itemProgress: [], asOf });
  const checkpoint = buildDailyLearnerCheckpoint({
    date: "2026-08-24",
    asOf,
    summary,
    sessions,
  });
  assert.equal(checkpoint.metrics.sessionCount, 1);
  assert.equal(checkpoint.metrics.durationSec, 600);
  assert.equal(checkpoint.metrics.repairAttempts, 2);
  assert.equal(checkpoint.metrics.koreanRatio, 0.8);
});
