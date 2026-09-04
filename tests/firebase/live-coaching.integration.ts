import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import {
  getListeningDrill,
  recordCoachingTurn,
  recordListeningAttempt,
  saveKoreanExposurePreference,
  startLiveCoachingSession,
} from "../../src/lib/firebase/live-coaching";
import { seedKr40Day1 } from "../../src/server/bootstrap/seed";

function appName(label: string): string {
  return `kr40-${label}-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

test("live coaching resolves canonical items once, preserves observation quality, and returns an evidence-derived packet", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");
  const app = initializeApp({ projectId: "demo-kr40" }, appName("live-coaching-turn"));
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `live-coaching-turn-${process.pid}-${Date.now()}`;
  await seedKr40Day1(uid, db);

  const preference = await saveKoreanExposurePreference(uid, {
    idempotencyKey: "live-exposure-001",
    koreanExposure: 35,
    source: "pwa",
    timestamp: new Date().toISOString(),
  }, db);
  assert.equal(preference.koreanExposure, 35);

  const started = await startLiveCoachingSession(uid, {
    idempotencyKey: "live-start-001",
    source: "chatgpt_mcp",
    timestamp: new Date().toISOString(),
    targetDurationSec: 3_600,
    mode: "mixed",
    scenario: "research introduction",
  }, db);
  assert.equal(started.packet.sessionId, started.session.id);
  assert.equal(started.packet.coachingEnvelope.targetKoreanRatio, 0.35);
  assert.equal(
    started.packet.sessionPlan.segments.at(-1)?.endSec,
    3_600,
  );
  assert.ok(Array.isArray(started.packet.fragileItems));

  const languageItemsBefore = await db.collection(`users/${uid}/languageItems`).get();
  const firstTimestamp = new Date(Date.now() - 10_000).toISOString();
  const first = await recordCoachingTurn(uid, {
    idempotencyKey: "live-turn-success-001",
    sessionId: started.session.id,
    turnId: "turn-success-001",
    source: "chatgpt_mcp",
    timestamp: firstTimestamp,
    observations: [{
      item: { type: "lexeme", korean: "연구", english: "research" },
      evidence: {
        type: "spontaneous_production_success",
        elicitation: "free",
        supportLevel: 0,
        context: "isolated",
        latencyMs: 1_500,
      },
    }],
    metrics: { koreanRatio: 0.7, responseLatencyMs: 1_500, productiveItemsObserved: 1 },
  }, db);
  assert.deepEqual(first.resolvedItemIds, ["day1-research"]);
  assert.deepEqual(first.createdItemIds, []);
  assert.equal(first.evidenceIds.length, 1);
  assert.equal((await db.collection(`users/${uid}/languageItems`).get()).size, languageItemsBefore.size);

  const secondInput = {
    idempotencyKey: "live-turn-failure-001",
    sessionId: started.session.id,
    turnId: "turn-failure-001",
    source: "chatgpt_mcp" as const,
    timestamp: new Date(Date.now() - 8_000).toISOString(),
    observations: [{
      item: { type: "lexeme" as const, korean: "연구", aliases: ["research"] },
      evidence: {
        type: "production_error" as const,
        elicitation: "free" as const,
        supportLevel: 0 as const,
        context: "free_narration" as const,
        errorCategory: "morphology" as const,
        producedForm: "연구해요요",
        targetForm: "연구해요",
        selfCorrected: false,
      },
    }],
    metrics: { englishEscapes: 1, selfCorrections: 0, clausesObserved: 2 },
  };
  const second = await recordCoachingTurn(uid, secondInput, db);
  const retried = await recordCoachingTurn(uid, secondInput, db);
  assert.deepEqual(second.resolvedItemIds, ["day1-research"]);
  assert.deepEqual(second.createdItemIds, []);
  assert.equal(retried.duplicate, true);
  assert.deepEqual(retried.evidenceIds, second.evidenceIds);

  const persistedEvidence = await db.doc(`users/${uid}/evidence/${second.evidenceIds[0]}`).get();
  assert.equal(persistedEvidence.data()?.elicitation, "free");
  assert.equal(persistedEvidence.data()?.context, "free_narration");
  assert.equal(persistedEvidence.data()?.errorCategory, "morphology");
  assert.equal(persistedEvidence.data()?.producedForm, "연구해요요");
  assert.equal(persistedEvidence.data()?.targetForm, "연구해요");
  assert.ok(second.snapshot.fragileItems?.some((item) => item.itemId === "day1-research"));
});

test("listening keeps its transcript gated through gist, records attempts idempotently, and only reveals after detail", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");
  const app = initializeApp({ projectId: "demo-kr40" }, appName("live-listening"));
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = `live-listening-${process.pid}-${Date.now()}`;
  await seedKr40Day1(uid, db);

  const notReady = await getListeningDrill(uid, { scenarioId: "day1-self-introduction" }, db);
  assert.equal(notReady.drill.transcriptAvailable, false);
  assert.match(notReady.playback.instruction, /No audio is generated until three Korean items/);

  const started = await startLiveCoachingSession(uid, {
    idempotencyKey: "listening-start-001",
    source: "pwa",
    timestamp: new Date().toISOString(),
    targetDurationSec: 900,
    mode: "listening",
  }, db);
  // Establish three genuinely evidence-supported items before asking KR40 to
  // construct audio. The listening service must not turn seed content into
  // pretend-known language merely because it exists in the catalog.
  await recordCoachingTurn(uid, {
    idempotencyKey: "listening-known-language-001",
    sessionId: started.session.id,
    turnId: "listening-known-language-001",
    source: "pwa",
    timestamp: new Date().toISOString(),
    observations: [
      "day1-student",
      "day1-university",
      "day1-research",
    ].map((itemId) => ({
      item: { itemId },
      evidence: {
        type: "spontaneous_production_success" as const,
        elicitation: "free" as const,
        supportLevel: 0 as const,
        context: "controlled_sentence" as const,
      },
    })),
  }, db);
  const drill = await getListeningDrill(uid, {
    sessionId: started.session.id,
    scenarioId: "day1-self-introduction",
  }, db);
  assert.equal(drill.playback.provider, "external_tts_required");
  assert.equal(drill.drill.transcriptState, "gated");
  assert.equal(Object.hasOwn(drill.drill, "transcript"), false);
  await assert.rejects(
    () => recordListeningAttempt(uid, {
      idempotencyKey: "listening-detail-too-soon-001",
      drillId: drill.drill.id,
      sessionId: started.session.id,
      phase: "detail",
      correct: false,
      source: "pwa",
      timestamp: new Date().toISOString(),
    }, db),
    /gist attempt before detail/,
  );

  const gistInput = {
    idempotencyKey: "listening-gist-001",
    drillId: drill.drill.id,
    sessionId: started.session.id,
    phase: "gist" as const,
    correct: true,
    replayCount: 0,
    repairRequested: false,
    source: "pwa" as const,
    timestamp: new Date().toISOString(),
  };
  const gist = await recordListeningAttempt(uid, gistInput, db);
  const retriedGist = await recordListeningAttempt(uid, gistInput, db);
  assert.equal(gist.drill.transcriptState, "gated");
  assert.equal(Object.hasOwn(gist.drill, "transcript"), false);
  assert.equal(retriedGist.duplicate, true);

  const detail = await recordListeningAttempt(uid, {
    idempotencyKey: "listening-detail-001",
    drillId: drill.drill.id,
    sessionId: started.session.id,
    phase: "detail",
    correct: true,
    replayCount: 1,
    recognizedItemIds: ["day1-research"],
    repairRequested: true,
    source: "pwa",
    timestamp: new Date().toISOString(),
  }, db);
  assert.equal(detail.drill.transcriptState, "revealed");
  assert.equal(typeof detail.drill.transcript, "string");
  assert.ok(detail.evidenceIds.length >= 2);
  const activeSession = await db.doc(`users/${uid}/sessions/${started.session.id}`).get();
  assert.equal(activeSession.data()?.metrics?.listeningGistAttempts, 1);
  assert.equal(activeSession.data()?.metrics?.listeningGistSuccesses, 1);
  assert.equal(activeSession.data()?.metrics?.listeningDetailAttempts, 1);
  assert.equal(activeSession.data()?.metrics?.listeningDetailSuccesses, 1);
  assert.equal(activeSession.data()?.metrics?.listeningReplayCount, 1);
  assert.equal(activeSession.data()?.metrics?.listeningRecognizedItems, 1);
  assert.equal(activeSession.data()?.metrics?.listeningRepairRequests, 1);
  const resumedDrill = await getListeningDrill(uid, {
    sessionId: started.session.id,
    scenarioId: "day1-self-introduction",
  }, db);
  assert.equal(resumedDrill.drill.transcriptState, "revealed");
  assert.equal(typeof resumedDrill.drill.transcript, "string");
});
