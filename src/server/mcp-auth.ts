import { timingSafeEqual } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

import { assertUserUid } from "../lib/firebase/paths";

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function tokensMatch(actual: string, expected: string): boolean {
  const actualBytes = Buffer.from(actual);
  const expectedBytes = Buffer.from(expected);
  return actualBytes.length === expectedBytes.length && timingSafeEqual(actualBytes, expectedBytes);
}

/** Server-owned UID. MCP callers never provide or select this value. */
export function getMcpUserUid(): string {
  const uid = envValue("KR40_USER_UID");
  if (!uid) throw new Error("KR40_USER_UID is not configured");
  return assertUserUid(uid);
}

/**
 * Bearer verifier for mcp-handler. Missing env configuration rejects requests at
 * runtime but does not make Next.js build/import fail.
 */
export function verifyMcpBearerToken(_request: Request, bearerToken?: string): AuthInfo | undefined {
  const expected = envValue("KR40_MCP_BEARER_TOKEN");
  const uid = envValue("KR40_USER_UID");
  if (!expected || !uid || !bearerToken || !tokensMatch(bearerToken, expected)) return undefined;

  assertUserUid(uid);
  return {
    token: bearerToken,
    clientId: "kr40-mcp-client",
    scopes: [],
    extra: { uid },
  };
}

export const verifyMcpToken = verifyMcpBearerToken;
