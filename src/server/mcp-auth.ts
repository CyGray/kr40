import { createHash, timingSafeEqual } from "node:crypto";
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js";

import { assertUserUid } from "../lib/firebase/paths";
import { verifyOpaqueAccessToken } from "./oauth";

const MCP_SCOPES = ["kr40:read", "kr40:write"];

function envValue(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value || undefined;
}

function tokensMatch(actual: string, expected: string): boolean {
  const actualBytes = createHash("sha256").update(actual).digest();
  const expectedBytes = createHash("sha256").update(expected).digest();
  return timingSafeEqual(actualBytes, expectedBytes);
}

function looksLikeOpaqueAccessToken(value: string): boolean {
  return /^kr40_at_[A-Za-z0-9_-]{43}$/.test(value);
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
export async function verifyMcpBearerToken(
  request: Request,
  bearerToken?: string,
): Promise<AuthInfo | undefined> {
  const expected = envValue("KR40_MCP_BEARER_TOKEN");
  const uid = envValue("KR40_USER_UID");
  if (!bearerToken) return undefined;

  if (expected && uid && tokensMatch(bearerToken, expected)) {
    assertUserUid(uid);
    return {
      token: bearerToken,
      clientId: "kr40-mcp-client",
      scopes: MCP_SCOPES,
      extra: { uid },
    };
  }

  // Reject malformed OAuth shapes before spending a Firestore document read.
  if (!looksLikeOpaqueAccessToken(bearerToken)) return undefined;

  return verifyOpaqueAccessToken(bearerToken, request)
    .then((claims) => {
      if (!claims) return undefined;
      const configuredUid = envValue("KR40_USER_UID");
      if (!configuredUid) return undefined;
      try {
        if (claims.uid !== assertUserUid(configuredUid)) return undefined;
      } catch {
        return undefined;
      }
      return {
        token: bearerToken,
        clientId: claims.clientId,
        scopes: claims.scopes,
        expiresAt: Math.floor(claims.expiresAt.getTime() / 1000),
        extra: { uid: claims.uid, resource: claims.resource },
      };
    })
    .catch(() => undefined);
}

export const verifyMcpToken = verifyMcpBearerToken;
