import "server-only";

import {
  Timestamp,
  type DocumentReference,
  type Firestore,
} from "firebase-admin/firestore";

import {
  BOSS_BATTLES,
  CONFERENCE_CONTEXT_SEED,
  CURRICULUM_PLANS,
  DAY1_LANGUAGE_ITEMS,
  DAY1_SCENARIOS,
  KR40_DAY1_SEED_TIMESTAMP,
  KR40_DAY1_SEED_VERSION,
} from "../../data/kr40-seed";
import { assertUserUid } from "../../lib/firebase/paths";
import { getFirebaseAdminDb } from "../../lib/firebase/admin";

export type BootstrapSeedCounts = {
  languageItems: number;
  curriculum: number;
  scenarios: number;
  baselineBossBattle: number;
  milestoneBossBattles: number;
  conferenceContext: number;
};

export type BootstrapSeedResult = {
  uid: string;
  seedVersion: string;
  alreadySeeded: boolean;
  markerCreated: boolean;
  seeded: BootstrapSeedCounts;
  totalDocuments: number;
};

const SEED_DATE = new Date(KR40_DAY1_SEED_TIMESTAMP);
const SEED_TIMESTAMP = Timestamp.fromDate(SEED_DATE);

function userDocument(
  db: Firestore,
  uid: string,
  collection: string,
  id: string,
): DocumentReference {
  return db.doc(`users/${uid}/${collection}/${id}`);
}

function metadata(): Record<string, unknown> {
  return {
    seedVersion: KR40_DAY1_SEED_VERSION,
    seedSource: "kr40-foundation",
    createdAt: SEED_TIMESTAMP,
    updatedAt: SEED_TIMESTAMP,
  };
}

function languageItemData(item: (typeof DAY1_LANGUAGE_ITEMS)[number]): Record<string, unknown> {
  const fields = { ...item } as Record<string, unknown>;
  delete fields.id;
  return { ...fields, ...metadata() };
}

function scenarioData(scenario: (typeof DAY1_SCENARIOS)[number]): Record<string, unknown> {
  const { id, ...fields } = scenario;
  return { scenarioId: id, ...fields, ...metadata() };
}

function curriculumData(plan: (typeof CURRICULUM_PLANS)[number]): Record<string, unknown> {
  return { ...plan, ...metadata() };
}

function bossBattleData(bossBattle: (typeof BOSS_BATTLES)[number]): Record<string, unknown> {
  return {
    assessmentId: bossBattle.assessmentId,
    type: bossBattle.type,
    missionDay: bossBattle.missionDay,
    startedAt: SEED_TIMESTAMP,
    source: "system",
    scores: {},
    scenarioId: bossBattle.scenarioId,
    title: bossBattle.title,
    description: bossBattle.description,
    objective: bossBattle.objective,
    rubric: [...bossBattle.rubric],
    prompt: bossBattle.prompt,
    status: bossBattle.status,
    bossBattle: true,
    ...metadata(),
  };
}

function conferenceContextData(): Record<string, unknown> {
  return {
    contextId: CONFERENCE_CONTEXT_SEED.id,
    ...CONFERENCE_CONTEXT_SEED,
    ...metadata(),
  };
}

function markerReference(db: Firestore, uid: string): DocumentReference {
  return userDocument(db, uid, "bootstrap", KR40_DAY1_SEED_VERSION);
}

/**
 * Seed compact mission content, Days 1–40 curriculum plans, milestones, and
 * conference context once per user. Existing documents are untouched, so
 * retry cannot reset learner edits or derived state. A transaction makes
 * concurrent first requests converge on one complete seed marker.
 */
export async function seedKr40Day1(
  uid: string,
  db: Firestore = getFirebaseAdminDb(),
): Promise<BootstrapSeedResult> {
  const safeUid = assertUserUid(uid);
  const documents: Array<{
    kind: keyof BootstrapSeedCounts;
    ref: DocumentReference;
    data: Record<string, unknown>;
  }> = [
    ...DAY1_LANGUAGE_ITEMS.map((item) => ({
      kind: "languageItems" as const,
      ref: userDocument(db, safeUid, "languageItems", item.id),
      data: languageItemData(item),
    })),
    ...CURRICULUM_PLANS.map((plan) => ({
      kind: "curriculum" as const,
      ref: userDocument(db, safeUid, "curriculum", plan.date),
      data: curriculumData(plan),
    })),
    ...DAY1_SCENARIOS.map((scenario) => ({
      kind: "scenarios" as const,
      ref: userDocument(db, safeUid, "scenarios", scenario.id),
      data: scenarioData(scenario),
    })),
    ...BOSS_BATTLES.map((bossBattle) => ({
      kind: bossBattle.type === "baseline"
        ? ("baselineBossBattle" as const)
        : ("milestoneBossBattles" as const),
      ref: userDocument(db, safeUid, "assessments", bossBattle.assessmentId),
      data: bossBattleData(bossBattle),
    })),
    {
      kind: "conferenceContext" as const,
      ref: userDocument(db, safeUid, "conferenceContext", CONFERENCE_CONTEXT_SEED.id),
      data: conferenceContextData(),
    },
  ];
  const markerRef = markerReference(db, safeUid);

  return db.runTransaction(async (transaction) => {
    const snapshots = await transaction.getAll(
      ...documents.map(({ ref }) => ref),
      markerRef,
    );
    const markerSnapshot = snapshots[snapshots.length - 1]!;
    const seeded: BootstrapSeedCounts = {
      languageItems: 0,
      curriculum: 0,
      scenarios: 0,
      baselineBossBattle: 0,
      milestoneBossBattles: 0,
      conferenceContext: 0,
    };

    documents.forEach((document, index) => {
      if (snapshots[index]!.exists) return;
      transaction.create(document.ref, document.data);
      seeded[document.kind] += 1;
    });

    const markerCreated = !markerSnapshot.exists;
    if (markerCreated) {
      transaction.create(markerRef, {
        ...metadata(),
        status: "complete",
        uid: safeUid,
        counts: { ...seeded },
      });
    }

    const totalDocuments = Object.values(seeded).reduce((sum, count) => sum + count, 0);
    return {
      uid: safeUid,
      seedVersion: KR40_DAY1_SEED_VERSION,
      alreadySeeded: totalDocuments === 0,
      markerCreated,
      seeded,
      totalDocuments,
    };
  });
}

export const bootstrapKr40User = seedKr40Day1;
