import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";

const PROJECT_ID = "demo-kr40";
const OWNER_UID = "rules-owner";
const OTHER_UID = "rules-other";
const OWNER_ROOT = `users/${OWNER_UID}`;

function firestoreEmulatorAddress(): { host: string; port: number } {
  const configured = process.env.FIRESTORE_EMULATOR_HOST ?? "127.0.0.1:8080";
  const separator = configured.lastIndexOf(":");
  if (separator <= 0) return { host: configured, port: 8080 };
  const host = configured.slice(0, separator);
  const port = Number(configured.slice(separator + 1));
  return { host, port: Number.isInteger(port) && port > 0 ? port : 8080 };
}

const readableOwnerPaths = [
  OWNER_ROOT,
  `${OWNER_ROOT}/languageItems/item-1`,
  `${OWNER_ROOT}/curriculum/2026-08-22`,
  `${OWNER_ROOT}/scenarios/scenario-1`,
  `${OWNER_ROOT}/assessments/assessment-1`,
  `${OWNER_ROOT}/conferenceContext/default`,
  `${OWNER_ROOT}/bootstrap/day1-v1`,
  `${OWNER_ROOT}/evidence/evidence-1`,
  `${OWNER_ROOT}/sessions/session-1`,
  `${OWNER_ROOT}/dailyLogs/2026-08-22`,
  `${OWNER_ROOT}/checkpoints/2026-08-22`,
  `${OWNER_ROOT}/itemProgress/item-1`,
  `${OWNER_ROOT}/coachingNotes/checkpoint-1`,
  `${OWNER_ROOT}/activityCompletions/complete-1`,
  `${OWNER_ROOT}/state/summary`,
  `${OWNER_ROOT}/state/conference`,
] as const;

const fixtureData: Readonly<Record<string, Record<string, unknown>>> = {
  [OWNER_ROOT]: { profile: "owner-only" },
  [`${OWNER_ROOT}/languageItems/item-1`]: { type: "lexeme", korean: "연구" },
  [`${OWNER_ROOT}/curriculum/2026-08-22`]: { date: "2026-08-22", activities: [] },
  [`${OWNER_ROOT}/scenarios/scenario-1`]: { scenarioId: "scenario-1", title: "Research" },
  [`${OWNER_ROOT}/assessments/assessment-1`]: { assessmentId: "assessment-1", scores: {} },
  [`${OWNER_ROOT}/conferenceContext/default`]: { projectName: "Verified project" },
  [`${OWNER_ROOT}/bootstrap/day1-v1`]: { status: "complete", uid: OWNER_UID },
  [`${OWNER_ROOT}/evidence/evidence-1`]: { evidenceId: "evidence-1", result: "success" },
  [`${OWNER_ROOT}/sessions/session-1`]: { sessionId: "session-1", durationSec: 60 },
  [`${OWNER_ROOT}/dailyLogs/2026-08-22`]: { date: "2026-08-22", minutesByStrand: {} },
  [`${OWNER_ROOT}/checkpoints/2026-08-22`]: { date: "2026-08-22", readiness: 20, finalized: false },
  [`${OWNER_ROOT}/itemProgress/item-1`]: { itemId: "item-1", stage: "productive" },
  [`${OWNER_ROOT}/coachingNotes/checkpoint-1`]: { category: "checkpoint", checkpoint: { status: "active" } },
  [`${OWNER_ROOT}/activityCompletions/complete-1`]: { activityId: "day-01-output", date: "2026-08-23" },
  [`${OWNER_ROOT}/state/summary`]: { version: 2, readiness: 10 },
  [`${OWNER_ROOT}/state/conference`]: { projectName: "Verified project" },
  [`${OWNER_ROOT}/state/coachingPreference`]: { koreanExposure: 35 },
  [`${OWNER_ROOT}/coachingDrills/drill-1`]: { transcript: "private drill script" },
  [`${OWNER_ROOT}/state/private`]: { secret: true },
};

let environment: RulesTestEnvironment | undefined;

function ownerDb() {
  assert.ok(environment, "rules test environment is initialized");
  return environment.authenticatedContext(OWNER_UID).firestore();
}

async function seedFixtures(): Promise<void> {
  assert.ok(environment, "rules test environment is initialized");
  await environment.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await Promise.all(
      Object.entries(fixtureData).map(([documentPath, data]) => db.doc(documentPath).set(data)),
    );
  });
}

test.before(async () => {
  const rules = await readFile(path.resolve(process.cwd(), "firestore.rules"), "utf8");
  const emulator = firestoreEmulatorAddress();
  environment = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: emulator.host,
      port: emulator.port,
      rules,
    },
  });
});

test.after(async () => {
  await environment?.cleanup();
  environment = undefined;
});

test.beforeEach(async () => {
  await environment?.clearFirestore();
});

test("signed-in user reads own root, seeded, durable, and derived documents only", async () => {
  await seedFixtures();
  const db = ownerDb();

  for (const documentPath of readableOwnerPaths) {
    await assertSucceeds(db.doc(documentPath).get());
  }

  await assertFails(db.doc(`${OWNER_ROOT}/state/private`).get());
  await assertFails(db.doc(`${OWNER_ROOT}/state/coachingPreference`).get());
  await assertFails(db.doc(`${OWNER_ROOT}/coachingDrills/drill-1`).get());
  await assertFails(db.doc(`${OWNER_ROOT}/unknown/private`).get());
});

test("cross-user and arbitrary UID/path reads are denied", async () => {
  await seedFixtures();
  const db = ownerDb();

  for (const documentPath of readableOwnerPaths) {
    const crossUserPath = documentPath.replace(OWNER_ROOT, `users/${OTHER_UID}`);
    await assertFails(db.doc(crossUserPath).get());
  }

  await assertFails(db.doc(`users/${OTHER_UID}/languageItems/item-1`).set({ guessed: true }));
  await assertFails(db.doc(`${OWNER_ROOT}/private/guessed`).get());
  await assertFails(db.doc(`${OWNER_ROOT}/languageItems/item-1/private/nested`).get());
});

test("unauthenticated reads are denied for every known and guessed path", async () => {
  await seedFixtures();
  assert.ok(environment, "rules test environment is initialized");
  const db = environment.unauthenticatedContext().firestore();

  for (const documentPath of readableOwnerPaths) {
    await assertFails(db.doc(documentPath).get());
  }

  await assertFails(db.doc(`${OWNER_ROOT}/unknown/private`).get());
});

test("browser cannot append, update, or delete sessions and evidence", async () => {
  await seedFixtures();
  const db = ownerDb();

  await assertFails(db.doc(`${OWNER_ROOT}/sessions/new-session`).set({ durationSec: 60 }));
  await assertFails(db.doc(`${OWNER_ROOT}/sessions/session-1`).update({ durationSec: 120 }));
  await assertFails(db.doc(`${OWNER_ROOT}/sessions/session-1`).delete());

  await assertFails(db.doc(`${OWNER_ROOT}/evidence/new-evidence`).set({ result: "success" }));
  await assertFails(db.doc(`${OWNER_ROOT}/evidence/evidence-1`).update({ result: "failure" }));
  await assertFails(db.doc(`${OWNER_ROOT}/evidence/evidence-1`).delete());
});

test("browser cannot write derived, bootstrap, or reference collections", async () => {
  await seedFixtures();
  const db = ownerDb();
  const deniedWrites: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
    [`${OWNER_ROOT}/dailyLogs/2026-08-23`, { date: "2026-08-23" }],
    [`${OWNER_ROOT}/dailyLogs/2026-08-22`, { minutesByStrand: { output: 999 } }],
    [`${OWNER_ROOT}/checkpoints/2026-08-23`, { date: "2026-08-23", readiness: 100 }],
    [`${OWNER_ROOT}/checkpoints/2026-08-22`, { readiness: 100 }],
    [`${OWNER_ROOT}/itemProgress/item-2`, { itemId: "item-2", stage: "automatic" }],
    [`${OWNER_ROOT}/coachingNotes/checkpoint-2`, { category: "checkpoint", checkpoint: { status: "active" } }],
    [`${OWNER_ROOT}/activityCompletions/complete-2`, { activityId: "day-01-output", date: "2026-08-23" }],
    [`${OWNER_ROOT}/state/summary`, { readiness: 100 }],
    [`${OWNER_ROOT}/state/coachingPreference`, { koreanExposure: "korean-first" }],
    [`${OWNER_ROOT}/coachingDrills/drill-2`, { transcript: "forged" }],
    [`${OWNER_ROOT}/idempotency/retry-1`, { operation: "record_evidence" }],
    [`${OWNER_ROOT}/bootstrap/day2-v1`, { status: "complete" }],
    [`${OWNER_ROOT}/languageItems/item-2`, { type: "chunk", korean: "잘 모르겠어요" }],
    [`${OWNER_ROOT}/curriculum/2026-08-23`, { date: "2026-08-23" }],
    [`${OWNER_ROOT}/scenarios/scenario-2`, { scenarioId: "scenario-2" }],
    [`${OWNER_ROOT}/assessments/assessment-2`, { assessmentId: "assessment-2", scores: {} }],
    [`${OWNER_ROOT}/conferenceContext/default`, { projectName: "tampered" }],
  ];

  for (const [documentPath, data] of deniedWrites) {
    await assertFails(db.doc(documentPath).set(data));
  }

  await assertFails(db.doc(`${OWNER_ROOT}/state/summary`).update({ readiness: 100 }));
  await assertFails(db.doc(`${OWNER_ROOT}/state/conference`).update({ projectName: "tampered" }));
  await assertFails(db.doc(`${OWNER_ROOT}/state/coachingPreference`).update({ koreanExposure: 75 }));
  await assertFails(db.doc(`${OWNER_ROOT}/coachingDrills/drill-1`).update({ transcript: "forged" }));
  await assertFails(db.doc(`${OWNER_ROOT}/itemProgress/item-1`).delete());
  await assertFails(db.doc(`${OWNER_ROOT}/checkpoints/2026-08-22`).delete());
});

test("checkpoint history is owner-readable but cross-user and browser mutations stay denied", async () => {
  await seedFixtures();
  const db = ownerDb();

  await assertSucceeds(db.doc(`${OWNER_ROOT}/checkpoints/2026-08-22`).get());
  await assertFails(db.doc(`users/${OTHER_UID}/checkpoints/2026-08-22`).get());
  await assertFails(db.doc(`users/${OTHER_UID}/checkpoints/2026-08-22`).set({ readiness: 100 }));
  await assertFails(db.doc(`${OWNER_ROOT}/checkpoints/2026-08-22`).set({ readiness: 100 }));
  await assertFails(db.doc(`${OWNER_ROOT}/checkpoints/2026-08-22`).update({ readiness: 100 }));
  await assertFails(db.doc(`${OWNER_ROOT}/checkpoints/2026-08-22`).delete());
});

test("browser writes are denied for every user-owned document, including idempotency", async () => {
  await seedFixtures();
  const db = ownerDb();

  for (const documentPath of readableOwnerPaths) {
    await assertFails(db.doc(documentPath).set({
      uid: OTHER_UID,
      source: "pwa",
      score: 100,
      tampered: true,
    }));
    await assertFails(db.doc(documentPath).update({
      uid: OTHER_UID,
      source: "pwa",
      score: 100,
    }));
    await assertFails(db.doc(documentPath).delete());
  }

  await assertFails(db.collection(`${OWNER_ROOT}/idempotency`).get());
  await assertFails(db.collection(`${OWNER_ROOT}/idempotency`).add({
    operation: "record_evidence",
    uid: OWNER_UID,
  }));
});

test("unknown collections, nested paths, and idempotency documents stay private", async () => {
  await seedFixtures();
  const db = ownerDb();
  const guessedPaths = [
    `${OWNER_ROOT}/notACollection/secret`,
    `${OWNER_ROOT}/languageItems/item-1/private/nested`,
    `${OWNER_ROOT}/state/summary/private/nested`,
    `${OWNER_ROOT}/state/coachingPreference`,
    `${OWNER_ROOT}/coachingDrills/drill-1`,
    `${OWNER_ROOT}/idempotency/retry-1`,
    `users/${OTHER_UID}/idempotency/retry-1`,
  ];

  for (const documentPath of guessedPaths) {
    await assertFails(db.doc(documentPath).get());
    await assertFails(db.doc(documentPath).set({
      uid: OTHER_UID,
      path: documentPath,
      source: "chatgpt_mcp",
      score: 100,
    }));
  }
});

test("malformed browser documents never become writable", async () => {
  const db = ownerDb();
  const malformedWrites = [
    `${OWNER_ROOT}/languageItems/malformed`,
    `${OWNER_ROOT}/curriculum/malformed`,
    `${OWNER_ROOT}/scenarios/malformed`,
    `${OWNER_ROOT}/assessments/malformed`,
    `${OWNER_ROOT}/conferenceContext/malformed`,
    `${OWNER_ROOT}/sessions/malformed`,
    `${OWNER_ROOT}/evidence/malformed`,
    `${OWNER_ROOT}/dailyLogs/malformed`,
    `${OWNER_ROOT}/itemProgress/malformed`,
    `${OWNER_ROOT}/state/malformed`,
    `${OWNER_ROOT}/coachingDrills/malformed`,
    `${OWNER_ROOT}/idempotency/malformed`,
    `${OWNER_ROOT}/bootstrap/malformed`,
  ];

  for (const documentPath of malformedWrites) {
    await assertFails(db.doc(documentPath).set({ malformed: true, nested: { arbitrary: [] } }));
  }
});
