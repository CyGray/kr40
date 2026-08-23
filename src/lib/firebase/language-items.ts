import "server-only";

import { createHash } from "node:crypto";
import { Timestamp, type Firestore } from "firebase-admin/firestore";

import type { LearningItem, LearningItemType } from "../../domain/types";
import {
  assertDocumentId,
  assertUserUid,
  idempotencyRef,
  languageItemRef,
  userCollection,
} from "./paths";
import { learningItemFromFirestore } from "./progress";
import { getFirebaseAdminDb } from "./admin";
import { assertRequestHash, requestHash } from "../../server/retry-integrity";

const MAX_ITEMS_PER_WRITE = 20;
const MAX_TAGS = 20;
const MAX_ALIASES = 12;

export type LanguageItemUpsert = Pick<
  LearningItem,
  "type" | "korean" | "english" | "difficulty" | "importance" | "conferenceRelevance"
> & {
  tags: readonly string[];
  aliases?: readonly string[];
};

export type UpsertLanguageItemsInput = {
  idempotencyKey: string;
  source: "pwa" | "chatgpt_mcp" | "assessment";
  items: readonly LanguageItemUpsert[];
};

export type UpsertLanguageItemsResult = {
  duplicate: boolean;
  idempotencyKey: string;
  items: Array<{ itemId: string; created: boolean }>;
  recordedAt: string;
};

type StoredItem = LearningItem & { aliases: string[] };

function cleanText(value: unknown, field: string, max: number): string {
  if (typeof value !== "string") throw new Error(`Invalid ${field}`);
  const text = value.trim();
  if (!text || text.length > max || /[\u0000-\u001f\u007f]/.test(text)) {
    throw new Error(`Invalid ${field}`);
  }
  return text;
}

function unitValue(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function uniqueText(values: unknown, field: string, maximum: number, itemMaximum: number): string[] {
  if (!Array.isArray(values) || values.length > maximum) throw new Error(`Invalid ${field}`);
  const unique = new Map<string, string>();
  for (const value of values) {
    const text = cleanText(value, field, itemMaximum);
    unique.set(normalizeLanguageSearch(text), text);
  }
  return [...unique.values()];
}

/** NFKC + case/spacing/punctuation-insensitive matching for a compact catalog. */
export function normalizeLanguageSearch(value: string): string {
  return value
    .normalize("NFKC")
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}_]+/gu, "");
}

function languageIdentity(type: LearningItemType, korean: string): string {
  const normalized = normalizeLanguageSearch(korean);
  if (!normalized) throw new Error("Invalid Korean");
  return `${type}:${normalized}`;
}

/** Stable only from canonical language identity; callers never choose document ids. */
export function stableLanguageItemId(type: LearningItemType, korean: string): string {
  const digest = createHash("sha256").update(languageIdentity(type, korean)).digest("hex").slice(0, 24);
  return `li-${type}-${digest}`;
}

function normalizeItem(input: LanguageItemUpsert): StoredItem {
  if (input.type !== "lexeme" && input.type !== "chunk" && input.type !== "grammar") {
    throw new Error("Invalid language item type");
  }
  const korean = cleanText(input.korean, "korean", 200);
  const aliases = uniqueText(input.aliases ?? [], "aliases", MAX_ALIASES, 120)
    .filter((alias) => normalizeLanguageSearch(alias) !== normalizeLanguageSearch(korean));
  return {
    id: stableLanguageItemId(input.type, korean),
    type: input.type,
    korean,
    english: cleanText(input.english, "english", 400),
    aliases,
    tags: uniqueText(input.tags, "tags", MAX_TAGS, 60),
    difficulty: unitValue(input.difficulty, "difficulty"),
    importance: unitValue(input.importance, "importance"),
    conferenceRelevance: unitValue(input.conferenceRelevance, "conferenceRelevance"),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function storedAliases(item: LearningItem): string[] {
  return Array.isArray(item.aliases) ? item.aliases.filter((alias) => typeof alias === "string") : [];
}

function sameLogicalItem(left: StoredItem, right: LearningItem): boolean {
  if (left.type !== right.type) return false;
  const inputIdentity = normalizeLanguageSearch(left.korean);
  return inputIdentity === normalizeLanguageSearch(right.korean) || storedAliases(right)
    .some((alias) => inputIdentity === normalizeLanguageSearch(alias));
}

function mergeSearchFields(
  existing: LearningItem,
  requestedItems: readonly StoredItem[],
): Record<string, unknown> | null {
  const requestedAliases = requestedItems.flatMap((requested) => [
    ...requested.aliases,
    // If an existing seed used a different canonical spelling, preserve this
    // canonical request as a searchable alias instead of creating a twin.
    ...(normalizeLanguageSearch(requested.korean) === normalizeLanguageSearch(existing.korean)
      ? []
      : [requested.korean]),
  ]);
  const aliases = [...new Map(
    [...storedAliases(existing), ...requestedAliases]
      .map((alias) => [normalizeLanguageSearch(alias), alias] as const),
  ).values()].slice(0, MAX_ALIASES);
  const tags = [...new Map(
    [...existing.tags, ...requestedItems.flatMap((requested) => requested.tags)]
      .map((tag) => [normalizeLanguageSearch(tag), tag] as const),
  ).values()].slice(0, MAX_TAGS);
  const aliasesChanged = aliases.join("\u0000") !== storedAliases(existing).join("\u0000");
  const tagsChanged = tags.join("\u0000") !== existing.tags.join("\u0000");
  return aliasesChanged || tagsChanged ? { aliases, tags } : null;
}

/**
 * Identical canonical inputs in one bounded batch are one logical item. Keep
 * the first item's canonical content (the same retry order is preserved) and
 * merge only safe search metadata from its duplicates.
 */
function mergeRequestedItems(requestedItems: readonly StoredItem[]): StoredItem {
  const primary = requestedItems[0]!;
  const aliases = [...new Map(
    requestedItems
      .flatMap((item) => item.aliases)
      .map((alias) => [normalizeLanguageSearch(alias), alias] as const),
  ).values()].slice(0, MAX_ALIASES);
  const tags = [...new Map(
    requestedItems
      .flatMap((item) => item.tags)
      .map((tag) => [normalizeLanguageSearch(tag), tag] as const),
  ).values()].slice(0, MAX_TAGS);
  return { ...primary, aliases, tags };
}

function operationResult(data: Record<string, unknown> | undefined): UpsertLanguageItemsResult | null {
  const result = data?.result;
  if (!isRecord(result) || !Array.isArray(result.items) || typeof result.recordedAt !== "string") return null;
  const items = result.items.map((value) => {
    if (!isRecord(value) || typeof value.itemId !== "string" || typeof value.created !== "boolean") return null;
    return { itemId: value.itemId, created: value.created };
  });
  return items.every((item) => item !== null)
    ? {
      duplicate: false,
      idempotencyKey: typeof result.idempotencyKey === "string" ? result.idempotencyKey : "",
      items: items as Array<{ itemId: string; created: boolean }>,
      recordedAt: result.recordedAt,
    }
    : null;
}

/**
 * Create or enrich a bounded mission item batch. Existing canonical content is
 * never overwritten by an alias request; aliases/tags are only merged.
 */
export async function upsertLanguageItems(
  uid: string,
  input: UpsertLanguageItemsInput,
  db: Firestore = getFirebaseAdminDb(),
): Promise<UpsertLanguageItemsResult> {
  const safeUid = assertUserUid(uid);
  const key = assertDocumentId(input.idempotencyKey, "idempotency key");
  if (input.source !== "pwa" && input.source !== "chatgpt_mcp" && input.source !== "assessment") {
    throw new Error("Invalid source");
  }
  if (input.items.length < 1 || input.items.length > MAX_ITEMS_PER_WRITE) {
    throw new Error("Invalid language item batch");
  }
  const requested = input.items.map(normalizeItem);
  const payloadHash = requestHash({
    operation: "upsert_language_items",
    source: input.source,
    items: requested.map((item) => ({
      type: item.type,
      korean: item.korean,
      english: item.english,
      aliases: item.aliases,
      tags: item.tags,
      difficulty: item.difficulty,
      importance: item.importance,
      conferenceRelevance: item.conferenceRelevance,
    })),
  });
  const existingSnapshot = await userCollection(db, safeUid, "languageItems").get();
  const existing = existingSnapshot.docs.map((document) =>
    learningItemFromFirestore(document.data() as Record<string, unknown>, document.id),
  );
  const resolved = requested.map((item) => {
    const matches = existing.filter((candidate) => sameLogicalItem(item, candidate));
    return { requested: item, existing: matches.length === 1 ? matches[0] : undefined };
  });
  const resolvedGroups = new Map<string, { existing?: LearningItem; requested: StoredItem[] }>();
  for (const entry of resolved) {
    const resolvedId = entry.existing?.id ?? entry.requested.id;
    const group = resolvedGroups.get(resolvedId);
    if (group) {
      group.requested.push(entry.requested);
    } else {
      resolvedGroups.set(resolvedId, { existing: entry.existing, requested: [entry.requested] });
    }
  }
  const idempotency = idempotencyRef(db, safeUid, key);

  return db.runTransaction(async (transaction) => {
    const duplicate = await transaction.get(idempotency);
    if (duplicate.exists) {
      const data = duplicate.data() as Record<string, unknown> | undefined;
      if (data?.operation !== "upsert_language_items") throw new Error("Idempotency key payload conflict");
      assertRequestHash(data?.requestHash, payloadHash);
      const result = operationResult(data);
      if (!result) throw new Error("Idempotency record is incomplete");
      return { ...result, duplicate: true };
    }

    const groups = [...resolvedGroups.entries()];
    const refs = groups.map(([resolvedId]) => languageItemRef(db, safeUid, resolvedId));
    const snapshots = await transaction.getAll(...refs);
    const recordedAt = new Date().toISOString();
    const results: Array<{ itemId: string; created: boolean }> = [];
    for (const [index, [, entry]] of groups.entries()) {
      const ref = refs[index]!;
      const primary = mergeRequestedItems(entry.requested);
      const snapshot = snapshots[index]!;
      const current = snapshot.exists
        ? learningItemFromFirestore(snapshot.data() as Record<string, unknown>, ref.id)
        : undefined;
      if (current) {
        const merged = mergeSearchFields(current, entry.requested);
        if (merged) transaction.set(ref, { ...merged, updatedAt: Timestamp.fromDate(new Date(recordedAt)) }, { merge: true });
        results.push({ itemId: ref.id, created: false });
      } else {
        transaction.create(ref, {
          type: primary.type,
          korean: primary.korean,
          english: primary.english,
          aliases: primary.aliases,
          tags: primary.tags,
          difficulty: primary.difficulty,
          importance: primary.importance,
          conferenceRelevance: primary.conferenceRelevance,
          source: input.source,
          createdAt: Timestamp.fromDate(new Date(recordedAt)),
          updatedAt: Timestamp.fromDate(new Date(recordedAt)),
        });
        results.push({ itemId: ref.id, created: true });
      }
    }
    const result: UpsertLanguageItemsResult = {
      duplicate: false,
      idempotencyKey: key,
      items: results,
      recordedAt,
    };
    transaction.create(idempotency, {
      operation: "upsert_language_items",
      idempotencyKey: key,
      requestHash: payloadHash,
      status: "completed",
      result,
      createdAt: Timestamp.fromDate(new Date(recordedAt)),
    });
    return result;
  });
}
