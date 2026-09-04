import assert from "node:assert/strict";
import test from "node:test";

import {
  buildCoachingSessionPlan,
  buildListeningDrill,
  buildScenarioBundles,
  coachingReadModelsFromUnknown,
  coachingSessionClock,
  createFluencySprint,
  formatCoachingClock,
  normalizeFluencySprintMetrics,
  recommendCoachingEnvelope,
} from "../../src/domain/coaching-modes";

test("coaching envelope keeps the user exposure preference authoritative", () => {
  const envelope = recommendCoachingEnvelope({
    exposurePreference: 75,
    targetKoreanRatio: 0.95,
    supportedKorean: [" 연구 ", "연구", "다시 말씀해 주세요"],
  }, 10);

  assert.equal(envelope.preferredRegister, "haeyo");
  assert.equal(envelope.exposurePreference, 10);
  assert.equal(envelope.targetKoreanRatio, 0.1);
  assert.deepEqual(envelope.safeWithoutGloss, ["연구", "다시 말씀해 주세요"]);
  assert.equal(envelope.romanization, false);
  assert.equal(envelope.retrievalFirst, true);
  assert.equal(envelope.showAnswerBeforeAttempt, false);
  assert.equal(envelope.preferenceSource, "user");
});

test("scenario bundles group only due or fragile items and keep deterministic bounds", () => {
  const bundles = buildScenarioBundles([
    { itemId: "food", scenarioId: "restaurant", scenarioTitle: "Restaurant", due: true, strand: "output", reason: "Due today", estimatedDurationMinutes: 10, missionRelevance: 0.9 },
    { itemId: "place", scenarioId: "restaurant", scenarioTitle: "Restaurant", fragile: true, strand: "output", reason: "Breaks in narration", estimatedDurationMinutes: 8, missionRelevance: 0.8 },
    { itemId: "ignored", scenarioId: "restaurant", strand: "output" },
    { itemId: "professor", scenarioId: "professor", scenarioTitle: "Professor", fragile: true, strand: "fluency", reason: "Needs fast retrieval" },
  ], { maxBundles: 1, maxItemsPerBundle: 1 });

  assert.equal(bundles.length, 1);
  assert.equal(bundles[0].title, "Restaurant");
  assert.deepEqual(bundles[0].itemIds, ["place"]);
  assert.equal(bundles[0].strand, "output");
  assert.equal(bundles[0].estimatedDurationMinutes, 8);
  assert.match(bundles[0].reason, /Breaks in narration/);
});

test("fluency sprint exposes 4/3/2 rounds and observable metrics", () => {
  const sprint = createFluencySprint(["연구", "논문"]);
  assert.deepEqual(sprint.rounds.map((round) => round.label), ["4", "3", "2"]);
  assert.deepEqual(sprint.targetItemIds, ["연구", "논문"]);
  assert.ok(sprint.metricSchema.includes("responseLatencyMs"));
  assert.ok(sprint.metricSchema.includes("successfulReuse"));

  const metrics = normalizeFluencySprintMetrics({ durationSec: -4, koreanRatio: 1.4, englishEscapes: 3.4, ignored: 99 });
  assert.deepEqual(metrics, { durationSec: 0, koreanRatio: 1, englishEscapes: 3 });
});

test("listening drill caps new language and gates transcript until an explicit reveal", () => {
  const gated = buildListeningDrill({
    id: "restaurant-listen",
    title: "At the restaurant",
    knownItemIds: ["식당", "먹다", "마시다", "어서"],
    fragileItemIds: ["에서"],
    newItemIds: ["계산서", "추천", "ignored"],
    transcript: "식당에서 먹어요.",
  });
  assert.equal(gated.mostlyKnown, true);
  assert.equal(gated.newItemIds.length, 2);
  assert.equal(gated.transcriptState, "gated");
  assert.equal(gated.transcript, undefined);
  assert.equal(gated.steps.find((step) => step.id === "transcript_reveal")?.locked, true);

  const revealed = buildListeningDrill({
    id: gated.id,
    title: gated.title,
    knownItemIds: gated.knownItemIds,
    fragileItemIds: gated.fragileItemIds,
    newItemIds: gated.newItemIds,
    transcript: "식당에서 먹어요.",
    transcriptVisible: true,
  });
  assert.equal(revealed.transcriptState, "revealed");
  assert.equal(revealed.transcript, "식당에서 먹어요.");
  assert.equal(revealed.steps.find((step) => step.id === "transcript_reveal")?.locked, false);
});

test("session plan reconciles every segment to the server target and clock stays bounded", () => {
  const plan = buildCoachingSessionPlan({ targetDurationSec: 3_600, focus: "LS-Face", fragileCount: 2, dueCount: 1 });
  assert.equal(plan.targetDurationSec, 3_600);
  assert.equal(plan.segments[0].startSec, 0);
  assert.equal(plan.segments.at(-1)?.endSec, 3_600);
  assert.ok(plan.segments.every((segment, index) => index === 0 || segment.startSec === plan.segments[index - 1].endSec));

  const clock = coachingSessionClock({
    sessionId: "s1",
    startedAt: "2026-08-22T00:00:00.000Z",
    targetDurationSec: 3_600,
    state: "active",
    authoritativeElapsedSec: 120,
  }, Date.parse("2026-08-22T00:30:00.000Z"));
  assert.deepEqual(clock, { elapsedSec: 120, remainingSec: 3_480, progress: 120 / 3_600, state: "active" });
  assert.equal(formatCoachingClock(3_480), "58:00");
});

test("workspace read-model parser keeps gated transcripts hidden", () => {
  const readModels = coachingReadModelsFromUnknown({
    coachingEnvelope: { exposurePreference: 35, safeWithoutGloss: ["연구"] },
    fragileItems: [{ itemId: "past", reason: "Fails in narration" }],
    listeningDrills: [{ id: "d1", title: "Known", knownItemIds: ["연구", "논문", "학회"], newItemIds: ["기회"], transcript: "숨겨진 문장" }],
    activeSession: { id: "s1", startedAt: "2026-08-22T00:00:00.000Z", targetDurationSec: 600, state: "active" },
  });

  assert.equal(readModels.coachingEnvelope?.exposurePreference, 35);
  assert.equal(readModels.fragileItems?.[0].itemId, "past");
  assert.equal(readModels.listeningDrills?.[0].transcript, undefined);
  assert.equal(readModels.activeSession?.sessionId, "s1");
});
