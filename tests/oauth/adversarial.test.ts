import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";

test("OAuth token collections stay outside client-readable Firestore matches", async () => {
  const rules = await readFile(path.join(process.cwd(), "firestore.rules"), "utf8");

  assert.doesNotMatch(rules, /match \/(?:oauthAuthorizationCodes|oauthAccessTokens|oauthRefreshTokens)\//);
  assert.match(rules, /match \/\{document=\*\*\}[^]*allow read, write: if false;/);
});
