import assert from "node:assert/strict";
import test from "node:test";

import {
  createReconciliationReport,
  parseReviewedManifest,
  reconcileHistoricalEvidence,
  type ReconciliationDocument,
} from "../../scripts/reconcile-historical-evidence";

function item(id: string, korean: string, extra: Record<string, unknown> = {}): ReconciliationDocument {
  return { id, data: { korean, ...extra } };
}

function evidence(id: string, data: Record<string, unknown>): ReconciliationDocument {
  return { id, data };
}

test("exact explicit metadata produces one deterministic proposal", () => {
  const result = reconcileHistoricalEvidence({
    uid: "reconcile-user",
    languageItems: [item("item-research", "연구")],
    evidence: [evidence("evidence-1", { metadata: { itemKorean: "연구" } })],
  });

  assert.deepEqual(result.proposals, [{
    evidenceId: "evidence-1",
    itemId: "item-research",
    source: "metadata",
    fields: ["metadata.itemKorean"],
  }]);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(result.alreadyLinkedEvidenceIds, []);
  assert.equal(result.fingerprint.length, 64);
});

test("ambiguous exact text and absent metadata are left unmapped", () => {
  const result = reconcileHistoricalEvidence({
    uid: "reconcile-user",
    languageItems: [item("item-a", "같음"), item("item-b", "같음")],
    evidence: [
      evidence("evidence-ambiguous", { itemKorean: "같음", notes: "같음" }),
      evidence("evidence-no-map", { notes: "연구" }),
    ],
  });

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.unresolved, [
    { evidenceId: "evidence-ambiguous", reason: "ambiguous-exact-match", fields: ["root.itemKorean"] },
    { evidenceId: "evidence-no-map", reason: "no-explicit-metadata" },
  ]);
});

test("reviewed manifest is exact and conflicting metadata does not override it", () => {
  const manifest = parseReviewedManifest({
    version: 1,
    uid: "reconcile-user",
    links: { "evidence-manifest": "item-research" },
  }, "reconcile-user");
  const result = reconcileHistoricalEvidence({
    uid: "reconcile-user",
    languageItems: [item("item-research", "연구"), item("item-other", "다른")],
    evidence: [evidence("evidence-manifest", { metadata: { itemKorean: "다른" } })],
    manifest,
  });

  assert.deepEqual(result.proposals, []);
  assert.deepEqual(result.unresolved, [{
    evidenceId: "evidence-manifest",
    reason: "conflicting-explicit-links",
    fields: ["manifest", "metadata.itemKorean"],
  }]);
});

test("rerunning the same snapshot is idempotent and existing links are not proposed", () => {
  const input = {
    uid: "reconcile-user",
    languageItems: [item("item-research", "연구")],
    evidence: [
      evidence("evidence-linked", { itemId: "item-research" }),
      evidence("evidence-missing", { metadata: { itemId: "item-research" } }),
    ],
  } as const;
  const first = reconcileHistoricalEvidence(input);
  const second = reconcileHistoricalEvidence(input);
  assert.deepEqual(second, first);
  assert.deepEqual(first.alreadyLinkedEvidenceIds, ["evidence-linked"]);
  assert.deepEqual(first.proposals.map(({ evidenceId, itemId }) => ({ evidenceId, itemId })), [
    { evidenceId: "evidence-missing", itemId: "item-research" },
  ]);

  const report = createReconciliationReport(input, "dry-run", "2026-08-23T00:00:00.000Z");
  assert.equal(report.firestore.writes, 0);
  assert.equal(report.firestore.deletes, 0);
  assert.equal(report.counts.proposed, 1);
});
