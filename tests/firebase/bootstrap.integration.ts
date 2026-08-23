import assert from "node:assert/strict";
import test from "node:test";

import { deleteApp, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

import {
  BOSS_BATTLES,
  CONFERENCE_CONTEXT_SEED,
  CURRICULUM_PLANS,
  DAY1_LANGUAGE_ITEMS,
  DAY1_SCENARIOS,
} from "../../src/data/kr40-seed";
import { seedKr40Day1 } from "../../src/server/bootstrap/seed";

test("Day 1 bootstrap is idempotent and does not duplicate reference docs", async (context) => {
  assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "Run this test through the Firestore emulator");

  const app = initializeApp({ projectId: "demo-kr40" }, `kr40-bootstrap-${process.pid}`);
  context.after(() => deleteApp(app));
  const db = getFirestore(app);
  const uid = "bootstrap-integration-user";

  const first = await seedKr40Day1(uid, db);
  assert.equal(first.alreadySeeded, false);
  assert.equal(first.markerCreated, true);
  assert.equal(first.seeded.languageItems, DAY1_LANGUAGE_ITEMS.length);
  assert.equal(first.seeded.curriculum, CURRICULUM_PLANS.length);
  assert.equal(first.seeded.scenarios, DAY1_SCENARIOS.length);
  assert.equal(first.seeded.baselineBossBattle, 1);
  assert.equal(first.seeded.milestoneBossBattles, BOSS_BATTLES.length - 1);
  assert.equal(first.seeded.conferenceContext, 1);

  const second = await seedKr40Day1(uid, db);
  assert.equal(second.alreadySeeded, true);
  assert.equal(second.markerCreated, false);
  assert.equal(second.totalDocuments, 0);

  await db.doc(`users/${uid}/scenarios/${DAY1_SCENARIOS[0]!.id}`).update({
    title: "Learner-edited scenario title",
  });
  const afterEdit = await seedKr40Day1(uid, db);
  assert.equal(afterEdit.totalDocuments, 0);
  assert.equal(
    (await db.doc(`users/${uid}/scenarios/${DAY1_SCENARIOS[0]!.id}`).get()).data()?.title,
    "Learner-edited scenario title",
  );

  assert.equal(
    (await db.collection(`users/${uid}/languageItems`).get()).size,
    DAY1_LANGUAGE_ITEMS.length,
  );
  assert.equal(
    (await db.collection(`users/${uid}/curriculum`).get()).size,
    CURRICULUM_PLANS.length,
  );
  assert.equal(
    (await db.doc(`users/${uid}/curriculum/2026-09-30`).get()).data()?.missionDay,
    40,
  );
  assert.equal(
    (await db.collection(`users/${uid}/scenarios`).get()).size,
    DAY1_SCENARIOS.length,
  );
  assert.equal((await db.doc(`users/${uid}/assessments/day1-baseline`).get()).data()?.bossBattle, true);
  for (const battle of BOSS_BATTLES) {
    const assessment = (await db.doc(`users/${uid}/assessments/${battle.assessmentId}`).get()).data();
    assert.equal(assessment?.status, "available");
    assert.deepEqual(assessment?.scores, {});
    assert.equal(assessment?.overallScore, undefined);
  }
  const conferenceContext = (await db.doc(`users/${uid}/conferenceContext/${CONFERENCE_CONTEXT_SEED.id}`).get()).data();
  assert.equal(conferenceContext?.contextId, CONFERENCE_CONTEXT_SEED.id);
  assert.equal(conferenceContext?.research?.project, "LS-Face");
  assert.equal((await db.doc(`users/${uid}/bootstrap/foundation-v2`).get()).data()?.status, "complete");
});
