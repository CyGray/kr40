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

/** Bounded resolver input shared by catalog writes, search, and coaching. */
export type CanonicalLanguageItemQuery = Partial<LanguageItemUpsert> & {
  itemId?: string;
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

/**
 * Normalize an item identity without applying fuzzy matching.  Grammar
 * punctuation (`-`, `/`, parentheses, and spacing) is intentionally folded by
 * the same compact normalizer, so `-아/어서` and `아 어서` resolve to one
 * canonical identity while genuinely different forms remain distinct.
 */
export function normalizeLanguageIdentity(type: LearningItemType, value: string): string {
  // Keep `type` in the signature to make the domain boundary explicit and to
  // leave room for future type-specific normalization without changing the
  // resolver contract.  All three item types currently share NFKC matching.
  void type;
  return normalizeLanguageSearch(value);
}

export type CanonicalLanguageItemMatch =
  | "item_id"
  | "korean_exact"
  | "korean_alias"
  | "english_exact"
  | "english_alias"
  | "alias_exact";

export interface CanonicalLanguageItemResolution {
  item: LearningItem;
  match: CanonicalLanguageItemMatch;
}

function normalizedQueryValue(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = normalizeLanguageSearch(value.trim());
  return normalized || undefined;
}

function itemAliases(item: LearningItem): string[] {
  return Array.isArray(item.aliases)
    ? item.aliases.filter((alias): alias is string => typeof alias === "string")
    : [];
}

function candidateMatch(
  candidate: LearningItem,
  query: CanonicalLanguageItemQuery,
): { rank: number; match: CanonicalLanguageItemMatch } | undefined {
  if (query.itemId !== undefined && candidate.id === query.itemId) {
    return query.type === undefined || candidate.type === query.type
      ? { rank: 0, match: "item_id" }
      : undefined;
  }
  if (query.itemId !== undefined) return undefined;
  if (query.type !== undefined && candidate.type !== query.type) return undefined;

  const requestedKorean = normalizedQueryValue(query.korean);
  const requestedEnglish = normalizedQueryValue(query.english);
  const requestedAliases = (query.aliases ?? [])
    .map(normalizedQueryValue)
    .filter((value): value is string => value !== undefined);
  if (!requestedKorean && !requestedEnglish && requestedAliases.length === 0) return undefined;

  const canonicalKorean = normalizeLanguageIdentity(candidate.type, candidate.korean);
  const canonicalEnglish = normalizeLanguageSearch(candidate.english);
  const aliases = itemAliases(candidate).map((alias) => normalizeLanguageIdentity(candidate.type, alias));
  if (requestedKorean && canonicalKorean === requestedKorean) return { rank: 1, match: "korean_exact" };
  if (requestedKorean && aliases.includes(requestedKorean)) return { rank: 2, match: "korean_alias" };
  if (requestedEnglish && canonicalEnglish === requestedEnglish) return { rank: 3, match: "english_exact" };
  if (requestedEnglish && aliases.includes(requestedEnglish)) return { rank: 4, match: "english_alias" };
  if (requestedAliases.some((alias) => canonicalKorean === alias || canonicalEnglish === alias || aliases.includes(alias))) {
    return { rank: 5, match: "alias_exact" };
  }
  return undefined;
}

/**
 * Resolve a bounded canonical item by exact Korean/English/alias identity.
 * There is deliberately no substring, edit-distance, or unrestricted database
 * search here.  If legacy data contains twins, the best exact match wins and
 * ties use stable id ordering, making retries and rebuilds deterministic.
 */
export function resolveCanonicalLanguageItem(
  candidates: readonly LearningItem[],
  query: CanonicalLanguageItemQuery,
): CanonicalLanguageItemResolution | undefined;
export function resolveCanonicalLanguageItem(
  query: CanonicalLanguageItemQuery,
  candidates: readonly LearningItem[],
): CanonicalLanguageItemResolution | undefined;
export function resolveCanonicalLanguageItem(
  first: readonly LearningItem[] | CanonicalLanguageItemQuery,
  second: CanonicalLanguageItemQuery | readonly LearningItem[],
): CanonicalLanguageItemResolution | undefined {
  const firstIsCandidates = Array.isArray(first);
  const candidates: readonly LearningItem[] = firstIsCandidates
    ? first as readonly LearningItem[]
    : second as readonly LearningItem[];
  const query: CanonicalLanguageItemQuery = firstIsCandidates
    ? second as CanonicalLanguageItemQuery
    : first as CanonicalLanguageItemQuery;
  const ranked = candidates
    .map((candidate) => {
      const match = candidateMatch(candidate, query);
      return match ? { candidate, ...match } : undefined;
    })
    .filter((value): value is { candidate: LearningItem; rank: number; match: CanonicalLanguageItemMatch } => value !== undefined)
    .sort((left, right) => left.rank - right.rank || left.candidate.id.localeCompare(right.candidate.id));
  const best = ranked[0];
  return best ? { item: best.candidate, match: best.match } : undefined;
}

/** Result-only convenience for callers that only need the canonical item. */
export function resolveLanguageItem(
  candidates: readonly LearningItem[],
  query: CanonicalLanguageItemQuery,
): LearningItem | undefined;
export function resolveLanguageItem(
  query: CanonicalLanguageItemQuery,
  candidates: readonly LearningItem[],
): LearningItem | undefined;
export function resolveLanguageItem(
  first: readonly LearningItem[] | CanonicalLanguageItemQuery,
  second: CanonicalLanguageItemQuery | readonly LearningItem[],
): LearningItem | undefined {
  const firstIsCandidates = Array.isArray(first);
  return firstIsCandidates
    ? resolveCanonicalLanguageItem(first as readonly LearningItem[], second as CanonicalLanguageItemQuery)?.item
    : resolveCanonicalLanguageItem(first as CanonicalLanguageItemQuery, second as readonly LearningItem[])?.item;
}

export const findCanonicalLanguageItem = resolveLanguageItem;

export function resolveCanonicalLanguageItemId(
  candidates: readonly LearningItem[],
  query: CanonicalLanguageItemQuery,
): string | undefined;
export function resolveCanonicalLanguageItemId(
  query: CanonicalLanguageItemQuery,
  candidates: readonly LearningItem[],
): string | undefined;
export function resolveCanonicalLanguageItemId(
  first: readonly LearningItem[] | CanonicalLanguageItemQuery,
  second: CanonicalLanguageItemQuery | readonly LearningItem[],
): string | undefined {
  const firstIsCandidates = Array.isArray(first);
  return (firstIsCandidates
    ? resolveCanonicalLanguageItem(first as readonly LearningItem[], second as CanonicalLanguageItemQuery)
    : resolveCanonicalLanguageItem(first as CanonicalLanguageItemQuery, second as readonly LearningItem[]))?.item.id;
}

function languageIdentity(type: LearningItemType, korean: string): string {
  const normalized = normalizeLanguageIdentity(type, korean);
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
async function upsertLanguageItemsInternal(
  uid: string,
  input: UpsertLanguageItemsInput,
  db: Firestore = getFirebaseAdminDb(),
  existingItems?: readonly LearningItem[],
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
  const idempotency = idempotencyRef(db, safeUid, key);
  const existingOperation = await idempotency.get();
  if (existingOperation.exists) {
    const data = existingOperation.data() as Record<string, unknown> | undefined;
    if (data?.operation !== "upsert_language_items") throw new Error("Idempotency key payload conflict");
    assertRequestHash(data?.requestHash, payloadHash);
    const result = operationResult(data);
    if (!result) throw new Error("Idempotency record is incomplete");
    return { ...result, duplicate: true };
  }
  const existing = existingItems !== undefined
    ? [...existingItems]
    : (await userCollection(db, safeUid, "languageItems").get()).docs.map((document) =>
      learningItemFromFirestore(document.data() as Record<string, unknown>, document.id),
    );
  const resolvedGroups = new Map<string, { existing?: LearningItem; requested: StoredItem[] }>();
  // Resolve sequentially against existing and earlier requested items so two
  // differently formatted aliases in one batch cannot create twins.
  const resolverCandidates: LearningItem[] = [...existing];
  for (const requestedItem of requested) {
    const resolvedItem = resolveCanonicalLanguageItem(resolverCandidates, requestedItem);
    const resolvedId = resolvedItem?.item.id ?? requestedItem.id;
    const group = resolvedGroups.get(resolvedId);
    if (group) {
      group.requested.push(requestedItem);
    } else {
      resolvedGroups.set(resolvedId, { existing: resolvedItem?.item, requested: [requestedItem] });
    }
    if (!resolvedItem) resolverCandidates.push(requestedItem);
  }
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

export async function upsertLanguageItems(
  uid: string,
  input: UpsertLanguageItemsInput,
  db: Firestore = getFirebaseAdminDb(),
): Promise<UpsertLanguageItemsResult> {
  return upsertLanguageItemsInternal(uid, input, db);
}

/** Internal server-side variant for callers that already loaded the complete catalog. */
export async function upsertLanguageItemsWithCatalog(
  uid: string,
  input: UpsertLanguageItemsInput,
  db: Firestore,
  existingItems: readonly LearningItem[],
): Promise<UpsertLanguageItemsResult> {
  return upsertLanguageItemsInternal(uid, input, db, existingItems);
}
