import { deriveItemProgress } from "../../domain/mastery";
import type { Evidence, ItemProgress, LearningItem } from "../../domain/types";

/** Firestore adapter types; mastery/review behavior lives in src/domain. */
export type FirestoreProgress = Partial<ItemProgress> & { itemId: string };

function iso(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "object" && value !== null && "toDate" in value) {
    const toDate = (value as { toDate?: unknown }).toDate;
    if (typeof toDate === "function") {
      const date = toDate.call(value);
      if (date instanceof Date) return date.toISOString();
    }
  }
  return undefined;
}

export function progressFromFirestore(value: Record<string, unknown> | undefined, itemId: string): FirestoreProgress {
  const progress: FirestoreProgress = { ...(value ?? {}), itemId };
  for (const key of ["createdAt", "updatedAt", "dueAt", "lastEvidenceAt", "lastSuccessfulAt", "lastFailureAt"] as const) {
    const parsed = iso(progress[key]);
    if (parsed) progress[key] = parsed;
    else delete progress[key];
  }
  return progress;
}

export function progressToFirestore(progress: ItemProgress): Record<string, unknown> {
  const result: Record<string, unknown> = { ...progress };
  // Firestore rejects undefined properties. New quality/context fields are
  // deliberately optional so legacy rows remain readable; strip every absent
  // top-level field rather than relying on each caller to know the evolving
  // ItemProgress shape.
  for (const [key, value] of Object.entries(result)) {
    if (value === undefined) delete result[key];
  }
  return result;
}

/** Rebuild one cache row from append-only evidence; never mutates input. */
export function progressFromEvidence(
  itemId: string,
  evidence: readonly Evidence[],
): ItemProgress {
  return deriveItemProgress(itemId, evidence);
}

/** Stable item-id ordering used when rebuilding a whole progress cache. */
export function progressItemIdsFromEvidence(evidence: readonly Evidence[]): string[] {
  return [...new Set(
    evidence
      .map((event) => event.itemId)
      .filter((itemId): itemId is string => typeof itemId === "string"),
  )].sort();
}

export function learningItemFromFirestore(
  value: Record<string, unknown> | undefined,
  itemId: string,
): LearningItem {
  return {
    id: itemId,
    type: value?.type === "chunk" || value?.type === "grammar" ? value.type : "lexeme",
    korean: typeof value?.korean === "string" ? value.korean : "",
    english: typeof value?.english === "string" ? value.english : "",
    ...(Array.isArray(value?.aliases)
      ? { aliases: value.aliases.filter((alias): alias is string => typeof alias === "string").slice(0, 20) }
      : {}),
    tags: Array.isArray(value?.tags) ? value.tags.filter((tag): tag is string => typeof tag === "string") : [],
    difficulty: typeof value?.difficulty === "number" ? value.difficulty : 0,
    importance: typeof value?.importance === "number" ? value.importance : 0,
    conferenceRelevance: typeof value?.conferenceRelevance === "number" ? value.conferenceRelevance : 0,
    ...(iso(value?.createdAt) ? { createdAt: iso(value?.createdAt) } : {}),
    ...(iso(value?.updatedAt) ? { updatedAt: iso(value?.updatedAt) } : {}),
  };
}
