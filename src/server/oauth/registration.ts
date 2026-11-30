import { randomBytes } from "node:crypto";
import { Timestamp, type Firestore } from "firebase-admin/firestore";

import { getOAuthOrigin, OAUTH_SCOPES, oauthScopesString } from "./config";
import { OAuthProtocolError, oauthErrorResponse } from "./errors";
import { hashOAuthSecret } from "./store";

// Google Gemini Apps can self-register public OAuth clients with PKCE.
// Never permit an arbitrary caller-supplied redirect destination.
const COLLECTION = "oauthRegisteredPublicClients";
const CLIENT_PREFIX = "kr40_gemini_";
const MAX_BODY_BYTES = 16 * 1024;
const MAX_REDIRECTS = 8;
const MAX_URI_LENGTH = 2048;

export type RegisteredPublicClient = {
  clientId: string;
  redirectUris: string[];
  scope: string[];
};

async function database(db?: Firestore): Promise<Firestore> {
  if (db) return db;
  const { getFirebaseAdminDb } = await import("../../lib/firebase/admin");
  return getFirebaseAdminDb();
}

function invalid(message: string): never {
  throw new OAuthProtocolError("invalid_request", message);
}

function validArray(value: unknown, choices: readonly string[], required: string): boolean {
  return Array.isArray(value) &&
    value.length > 0 && value.length <= choices.length &&
    value.every((item) => typeof item === "string" && choices.includes(item)) &&
    new Set(value).size === value.length && value.includes(required);
}

/** DCR is restricted to Google's user-bound callbacks for this precise host. */
export function validateGeminiRedirect(raw: unknown, origin: string): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_URI_LENGTH) {
    return invalid("Invalid redirect_uri");
  }
  let uri: URL;
  try { uri = new URL(raw); } catch { return invalid("Invalid redirect_uri"); }
  const domain = new URL(origin).hostname.replace(/[^a-zA-Z0-9]/g, "_");
  if (uri.protocol !== "https:" || uri.hostname !== "oauth-redirect.googleusercontent.com" ||
      (uri.port && uri.port !== "443") || uri.username || uri.password || uri.search || uri.hash ||
      !/^\/r\/[a-zA-Z0-9_-]{8,220}$/.test(uri.pathname) ||
      !uri.pathname.endsWith("-" + domain)) {
    return invalid("Only Google-hosted KR40 Gemini OAuth callbacks are allowed");
  }
  return uri.href;
}

function parseRegistration(input: unknown, origin: string): { redirectUris: string[]; scope: string[] } {
  if (!input || typeof input !== "object" || Array.isArray(input)) return invalid("Invalid client metadata");
  const body = input as Record<string, unknown>;
  if (!Array.isArray(body.redirect_uris) || body.redirect_uris.length < 1 ||
      body.redirect_uris.length > MAX_REDIRECTS) return invalid("redirect_uris are required");
  const redirectUris = body.redirect_uris.map((uri) => validateGeminiRedirect(uri, origin));
  if (new Set(redirectUris).size !== redirectUris.length) return invalid("Duplicate redirect_uri");
  if (body.token_endpoint_auth_method !== undefined && body.token_endpoint_auth_method !== "none") {
    return invalid("Only public clients without client secrets are supported");
  }
  if (body.application_type !== undefined && body.application_type !== "web") return invalid("Only web clients are supported");
  if (body.grant_types !== undefined &&
      !validArray(body.grant_types, ["authorization_code", "refresh_token"], "authorization_code")) {
    return invalid("Unsupported grant_types");
  }
  if (body.response_types !== undefined && !validArray(body.response_types, ["code"], "code")) {
    return invalid("Unsupported response_types");
  }
  if (body.scope !== undefined && (typeof body.scope !== "string" ||
      new Set(body.scope.trim().split(/\s+/)).size !== OAUTH_SCOPES.length ||
      !OAUTH_SCOPES.every((item) => body.scope === oauthScopesString(OAUTH_SCOPES) ||
        (body.scope as string).trim().split(/\s+/).includes(item)))) {
    return invalid("KR40 requires kr40:read kr40:write");
  }
  return { redirectUris, scope: [...OAUTH_SCOPES] };
}

export async function registerGeminiClient(
  input: unknown, origin: string, db?: Firestore, now = new Date(),
): Promise<RegisteredPublicClient & { issuedAt: number }> {
  const parsed = parseRegistration(input, origin);
  const clientId = CLIENT_PREFIX + randomBytes(24).toString("base64url");
  const firestore = await database(db);
  await firestore.doc(COLLECTION + "/" + hashOAuthSecret(clientId)).create({
    kind: "dynamic_public_client",
    clientId,
    redirectUris: parsed.redirectUris,
    scope: parsed.scope,
    createdAt: Timestamp.fromMillis(now.getTime()),
  });
  return { clientId, ...parsed, issuedAt: Math.floor(now.getTime() / 1000) };
}

export function isGeminiRegisteredId(clientId: string): boolean {
  return clientId.startsWith(CLIENT_PREFIX);
}

export async function getRegisteredGeminiClient(clientId: string, db?: Firestore): Promise<RegisteredPublicClient | undefined> {
  if (!isGeminiRegisteredId(clientId) || clientId.length > 128) return undefined;
  const firestore = await database(db);
  const snapshot = await firestore.doc(COLLECTION + "/" + hashOAuthSecret(clientId)).get();
  if (!snapshot.exists) return undefined;
  const data = snapshot.data();
  if (data?.kind !== "dynamic_public_client" || data.clientId !== clientId ||
      !Array.isArray(data.redirectUris) || !Array.isArray(data.scope)) return undefined;
  return { clientId, redirectUris: data.redirectUris as string[], scope: data.scope as string[] };
}

export async function handleGeminiRegistration(request: Request, db?: Firestore): Promise<Response> {
  try {
    if (request.headers.get("content-type")?.split(";")[0].toLowerCase().trim() !== "application/json") {
      return invalid("Content-Type must be application/json");
    }
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY_BYTES) return invalid("Registration request too large");
    const raw = await request.text();
    if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return invalid("Registration request too large");
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return invalid("Malformed JSON"); }
    const registered = await registerGeminiClient(body, getOAuthOrigin(request), db);
    return Response.json({
      client_id: registered.clientId,
      client_id_issued_at: registered.issuedAt,
      redirect_uris: registered.redirectUris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      scope: oauthScopesString(OAUTH_SCOPES),
    }, { status: 201, headers: { "Cache-Control": "no-store", "Pragma": "no-cache" } });
  } catch (error) {
    if (error instanceof OAuthProtocolError) return oauthErrorResponse(error);
    console.error("OAuth dynamic client registration failed");
    return oauthErrorResponse(new OAuthProtocolError("server_error", "Registration unavailable", 500));
  }
}
