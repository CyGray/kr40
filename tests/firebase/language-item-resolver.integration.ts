import assert from "node:assert/strict";
import test from "node:test";

import {
  normalizeLanguageIdentity,
  resolveCanonicalLanguageItem,
  resolveLanguageItem,
  stableLanguageItemId,
} from "../../src/lib/firebase/language-items";
import type { LearningItem } from "../../src/domain";

const grammar: LearningItem = {
  id: stableLanguageItemId("grammar", "-아/어서"),
  type: "grammar",
  korean: "-아/어서",
  english: "because / so",
  aliases: ["아 어서", "reason-result connector"],
  tags: ["grammar-core"],
  difficulty: 0.2,
  importance: 0.8,
  conferenceRelevance: 0.4,
};

const lexeme: LearningItem = {
  id: stableLanguageItemId("lexeme", "마시다"),
  type: "lexeme",
  korean: "마시다",
  english: "to drink",
  aliases: ["마셔"],
  tags: ["everyday"],
  difficulty: 0.1,
  importance: 0.8,
  conferenceRelevance: 0,
};

test("resolver matches Korean exact text and item id without fuzzy search", () => {
  assert.equal(resolveLanguageItem([lexeme], { type: "lexeme", korean: "마시다" })?.id, lexeme.id);
  assert.equal(resolveLanguageItem([lexeme], { itemId: lexeme.id })?.id, lexeme.id);
  assert.equal(resolveLanguageItem([lexeme], { type: "lexeme", korean: "마시" }), undefined);
});

test("resolver matches Korean and English aliases deterministically", () => {
  assert.equal(resolveLanguageItem([lexeme], { type: "lexeme", korean: "마셔" })?.id, lexeme.id);
  assert.equal(resolveLanguageItem([lexeme], { type: "lexeme", english: "to drink" })?.id, lexeme.id);
  assert.equal(resolveCanonicalLanguageItem({ type: "lexeme", aliases: ["to drink"] }, [lexeme])?.match, "alias_exact");
});

test("grammar punctuation and spacing normalize to one identity", () => {
  assert.equal(
    normalizeLanguageIdentity("grammar", "-아/어서"),
    normalizeLanguageIdentity("grammar", "아 어서"),
  );
  assert.equal(resolveLanguageItem([grammar], { type: "grammar", korean: "아 어서" })?.id, grammar.id);
  assert.equal(resolveLanguageItem([grammar], { type: "lexeme", korean: "아 어서" }), undefined);
});

test("resolver picks one canonical item when legacy data contains duplicate aliases", () => {
  const duplicate: LearningItem = { ...lexeme, id: "legacy-lexeme" };
  const resolved = resolveCanonicalLanguageItem(
    [duplicate, lexeme],
    { type: "lexeme", korean: "마시다" },
  );
  assert.equal(resolved?.item.id, "legacy-lexeme");
});
