import { createHash, timingSafeEqual } from "node:crypto";
import type { Firestore } from "firebase-admin/firestore";

import { validateClientMetadataUrl } from "./client-metadata";
import { getRegisteredGeminiClient, isGeminiRegisteredId } from "./registration";
import {
  OAUTH_ACCESS_TTL_SECONDS,
  OAUTH_SCOPES,
  getConfidentialOAuthClient,
  getOAuthOrigin,
  oauthResource,
  oauthScopesString,
  parseOAuthScopes,
  type ConfidentialOAuthClient,
  type OAuthScope,
} from "./config";
import { OAuthProtocolError, oauthErrorResponse } from "./errors";
import { redeemAuthorizationCode, redeemRefreshToken, verifyOAuthAccessToken, type OAuthTokenPair } from "./store";
import type { OAuthTokenClaims } from "./types";

const MAX_TOKEN_REQUEST_BYTES = 16 * 1024;

export type OAuthTokenHandlerOptions = {
  db?: Firestore;
  now?: Date;
};

function formValue(form: URLSearchParams, name: string): string | undefined {
  const values = form.getAll(name);
  if (values.length > 1) throw new OAuthProtocolError("invalid_request", `Duplicate ${name}`);
  return values[0]?.trim() || undefined;
}

function required(form: URLSearchParams, name: string): string {
  const value = formValue(form, name);
  if (!value) throw new OAuthProtocolError("invalid_request", `${name} is required`);
  return value;
}

function parseRequestedScope(value: string | undefined): OAuthScope[] | undefined {
  if (value === undefined) return undefined;
  try {
    const scopes = parseOAuthScopes(value);
    if (scopes.length !== OAUTH_SCOPES.length || OAUTH_SCOPES.some((scope) => !scopes.includes(scope))) {
      throw new Error("Incomplete KR40 scope");
    }
    return scopes;
  } catch {
    throw new OAuthProtocolError("invalid_scope", "Requested scope is not supported");
  }
}

function assertPublicClientRequest(request: Request, form: URLSearchParams): void {
  if (request.headers.get("authorization")) throw new OAuthProtocolError("invalid_client", "Public clients must not use client authentication");
  for (const field of ["client_secret", "client_assertion", "client_assertion_type"]) {
    if (formValue(form, field) !== undefined) throw new OAuthProtocolError("invalid_client", "Public clients must not send client credentials");
  }
}

function secretsMatch(actual: string, expected: string): boolean {
  const actualBytes = createHash("sha256").update(actual, "utf8").digest();
  const expectedBytes = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(actualBytes, expectedBytes);
}

/** RFC 6749 §2.3.1 allows form-encoding both halves of the Basic credential. */
function decodeClientCredential(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function basicCredentials(request: Request): { clientId: string; clientSecret: string } | undefined {
  const header = request.headers.get("authorization")?.trim();
  if (!header) return undefined;
  const match = /^Basic[ \t]+(.+)$/iu.exec(header);
  if (!match) throw new OAuthProtocolError("invalid_client", "Unsupported client authentication method");
  const decoded = Buffer.from(match[1]!, "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  if (separator < 0) throw new OAuthProtocolError("invalid_client", "Invalid client authentication");
  return {
    clientId: decodeClientCredential(decoded.slice(0, separator)),
    clientSecret: decodeClientCredential(decoded.slice(separator + 1)),
  };
}

function assertConfidentialClient(
  request: Request,
  form: URLSearchParams,
  client: ConfidentialOAuthClient,
): void {
  const basic = basicCredentials(request);
  const formSecret = formValue(form, "client_secret");
  if (basic && formSecret !== undefined) {
    throw new OAuthProtocolError("invalid_client", "Multiple client authentication methods are not allowed");
  }
  if (basic) {
    if (basic.clientId !== client.clientId || !secretsMatch(basic.clientSecret, client.clientSecret)) {
      throw new OAuthProtocolError("invalid_client", "Invalid client credentials");
    }
    return;
  }
  if (formSecret === undefined) {
    throw new OAuthProtocolError("invalid_client", "Client authentication is required");
  }
  if (!secretsMatch(formSecret, client.clientSecret)) {
    throw new OAuthProtocolError("invalid_client", "Invalid client credentials");
  }
}

function assertClientId(clientId: string): void {
  try {
    validateClientMetadataUrl(clientId);
  } catch {
    throw new OAuthProtocolError("invalid_client", "Invalid public client");
  }
}

function tokenResponse(pair: OAuthTokenPair): Response {
  const body: Record<string, string | number> = {
    access_token: pair.accessToken,
    token_type: "Bearer",
    expires_in: OAUTH_ACCESS_TTL_SECONDS,
    refresh_token: pair.refreshToken,
    scope: oauthScopesString(pair.scopes),
    resource: pair.resource,
  };
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
      "Content-Type": "application/json",
    },
  });
}

async function readForm(request: Request): Promise<URLSearchParams> {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0].trim().toLowerCase();
  if (contentType !== "application/x-www-form-urlencoded") {
    throw new OAuthProtocolError("invalid_request", "Token request must use form-urlencoded body");
  }
  const declaredLength = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declaredLength) && declaredLength > MAX_TOKEN_REQUEST_BYTES) {
    throw new OAuthProtocolError("invalid_request", "Token request is too large");
  }
  const body = await request.text();
  if (new TextEncoder().encode(body).byteLength > MAX_TOKEN_REQUEST_BYTES) {
    throw new OAuthProtocolError("invalid_request", "Token request is too large");
  }
  return new URLSearchParams(body);
}

/** OAuth 2.1 authorization_code and rotating refresh_token exchange. */
export async function handleOAuthTokenRequest(
  request: Request,
  options: OAuthTokenHandlerOptions = {},
): Promise<Response> {
  try {
    const form = await readForm(request);
    const grantType = required(form, "grant_type");
    const clientId = required(form, "client_id");
    const confidentialClient = getConfidentialOAuthClient();
    const isConfidentialClient = confidentialClient !== undefined && confidentialClient.clientId === clientId;
    const registered = isGeminiRegisteredId(clientId) ? await getRegisteredGeminiClient(clientId, options.db) : undefined;
    if (isConfidentialClient) {
      assertConfidentialClient(request, form, confidentialClient);
    } else {
      assertPublicClientRequest(request, form);
      if (isGeminiRegisteredId(clientId)) {
        if (!registered) throw new OAuthProtocolError("invalid_client", "Unknown registered public client");
      } else {
        assertClientId(clientId);
      }
    }
    const origin = getOAuthOrigin(request);
    // The grant record already binds the canonical resource; RFC 8707 omission
    // is accepted for the configured client, a mismatched value never is.
    const resource = isConfidentialClient || registered
      ? formValue(form, "resource") ?? oauthResource(origin)
      : required(form, "resource");
    if (resource !== oauthResource(origin)) {
      throw new OAuthProtocolError("invalid_grant", "Invalid resource");
    }
    const requestedScope = parseRequestedScope(formValue(form, "scope"));
    const now = options.now ?? new Date();

    if (grantType === "authorization_code") {
      const code = required(form, "code");
      const redirectUri = required(form, "redirect_uri");
      const codeVerifier = required(form, "code_verifier");
      // The grant record is the authority for redirect/client metadata; no
      // network metadata fetch is needed at token time.
      const pair = await redeemAuthorizationCode({
        code,
        clientId,
        redirectUri,
        codeVerifier,
        resource,
        scope: requestedScope,
        now,
        db: options.db,
      });
      return tokenResponse(pair);
    }

    if (grantType === "refresh_token") {
      const refreshToken = required(form, "refresh_token");
      if (formValue(form, "redirect_uri") !== undefined || formValue(form, "code_verifier") !== undefined) {
        throw new OAuthProtocolError("invalid_request", "Invalid refresh token request");
      }
      const pair = await redeemRefreshToken({
        refreshToken,
        clientId,
        resource,
        scope: requestedScope,
        now,
        db: options.db,
      });
      return tokenResponse(pair);
    }
    throw new OAuthProtocolError("unsupported_grant_type", "Unsupported grant_type");
  } catch (error) {
    if (error instanceof OAuthProtocolError) return oauthErrorResponse(error);
    // Provider errors are intentionally not returned to clients.
    console.error("OAuth token operation failed");
    return oauthErrorResponse(new OAuthProtocolError("server_error", "OAuth server error", 500));
  }
}

/** Verify a bearer token for the MCP resource; callers must handle provider failures. */
export async function verifyOpaqueAccessToken(
  accessToken: string,
  requestOrResource: Request | string,
  db?: Firestore,
): Promise<OAuthTokenClaims | undefined> {
  const resource = typeof requestOrResource === "string" ? requestOrResource : oauthResource(requestOrResource);
  return verifyOAuthAccessToken({ accessToken, resource, db });
}

export { oauthErrorResponse };
export { OAuthProtocolError } from "./errors";
export type { OAuthTokenClaims } from "./types";
