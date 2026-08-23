import {
  buildAuthorizationSuccessRedirect,
  issueAuthorizationCode,
  validateAuthorizationRequest,
  oauthIssuer,
} from "@/src/server/oauth";
import {
  FirebaseRequestAuthError,
  verifyFirebaseIdToken,
} from "@/src/server/firebase-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
  Vary: "Authorization, Origin",
};

const AUTHORIZATION_REQUEST_KEYS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const;

export type OAuthAuthorizationRequest = {
  response_type: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  state?: string;
  scope?: string;
  resource?: string;
};

type AuthorizationAction = "approve" | "cancel";
type JsonRecord = Record<string, unknown>;

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: NO_STORE_HEADERS });
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function staticError(status: 400 | 401 | 403 | 415 | 500, message = "Invalid request"): Response {
  return json({ error: message }, status);
}

/** Browser calls must be JSON; reject cross-origin POSTs before auth work. */
export function hasSaneAuthorizeRequestHeaders(request: Request): boolean {
  const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
  if (contentType !== "application/json") return false;

  const origin = request.headers.get("origin")?.trim();
  if (!origin) return true;
  try {
    return new URL(origin).origin === new URL(request.url).origin;
  } catch {
    return false;
  }
}

function stringValue(record: JsonRecord, key: string): string | undefined {
  const value = record[key];
  return typeof value === "string" ? value : undefined;
}

function hasOnlyExpectedKeys(record: JsonRecord, allowed: readonly string[]): boolean {
  return Object.keys(record).every((key) => allowed.includes(key));
}

function validRedirectUri(value: string): boolean {
  try {
    const parsed = new URL(value);
    if (parsed.username || parsed.password || parsed.hash) return false;
    return parsed.protocol === "https:" || (parsed.protocol === "http:" && isLocalhost(parsed.hostname));
  } catch {
    return false;
  }
}

function isLocalhost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  return normalized === "localhost" || normalized === "127.0.0.1" || normalized === "[::1]" || normalized === "::1";
}

function boundedString(value: string | undefined, maxLength: number): boolean {
  return value === undefined || (value.length > 0 && value.length <= maxLength);
}

/** Parse standard OAuth query values without accepting caller UID or arbitrary fields. */
export function parseAuthorizeRequest(value: unknown): OAuthAuthorizationRequest | null {
  if (!isRecord(value)) return null;

  let candidate: JsonRecord;
  if (isRecord(value.request)) {
    if (!hasOnlyExpectedKeys(value, ["action", "request"])) return null;
    candidate = value.request;
  } else {
    if (!hasOnlyExpectedKeys(value, ["action", ...AUTHORIZATION_REQUEST_KEYS])) return null;
    candidate = { ...value };
    delete candidate.action;
  }
  const allowedCandidateKeys = AUTHORIZATION_REQUEST_KEYS as readonly string[];
  if (!hasOnlyExpectedKeys(candidate, allowedCandidateKeys)) return null;
  if ("uid" in value || "userId" in value || "callerUid" in value) return null;

  const request: Partial<OAuthAuthorizationRequest> = {};
  for (const key of AUTHORIZATION_REQUEST_KEYS) {
    const field = stringValue(candidate, key);
    if (field !== undefined) request[key] = field;
  }

  if (
    !request.response_type ||
    !request.client_id ||
    !request.redirect_uri ||
    !request.code_challenge ||
    !request.code_challenge_method
  ) {
    return null;
  }
  if (request.response_type !== "code" || request.code_challenge_method !== "S256") return null;
  if (!validRedirectUri(request.redirect_uri)) return null;
  if (!boundedString(request.client_id, 256) || !boundedString(request.redirect_uri, 2048)) return null;
  if (!boundedString(request.code_challenge, 512) || !boundedString(request.state, 2048)) return null;
  if (!boundedString(request.scope, 2048) || !boundedString(request.resource, 2048)) return null;

  return request as OAuthAuthorizationRequest;
}

function actionFromBody(value: unknown): AuthorizationAction | null {
  if (!isRecord(value)) return null;
  const action = value.action;
  return action === "approve" || action === "cancel" ? action : null;
}

function redirectFrom(value: unknown, fallback: string): string {
  if (!isRecord(value)) return fallback;
  for (const key of ["redirect_uri", "redirectUri", "redirectURL", "redirectUrl"]) {
    const candidate = value[key];
    if (typeof candidate === "string" && validRedirectUri(candidate)) return candidate;
  }
  return fallback;
}

function safeRedirect(value: string, base: string): string | null {
  if (!validRedirectUri(value) || !validRedirectUri(base)) return null;
  try {
    const candidate = new URL(value);
    const expected = new URL(base);
    if (candidate.origin !== expected.origin || candidate.pathname !== expected.pathname) return null;
    return candidate.toString();
  } catch {
    return null;
  }
}

function errorRedirect(
  redirectUri: string,
  error: "access_denied",
  state: string | undefined,
  issuer: string,
): string | null {
  if (!validRedirectUri(redirectUri)) return null;
  try {
    const redirect = new URL(redirectUri);
    redirect.searchParams.set("error", error);
    if (state) redirect.searchParams.set("state", state);
    redirect.searchParams.set("iss", issuer);
    return redirect.toString();
  } catch {
    return null;
  }
}

function validationOrigin(request: Request): string {
  return oauthIssuer(request);
}

function successRedirect(
  issued: unknown,
  validatedRequest: unknown,
  request: OAuthAuthorizationRequest,
): string | null {
  const base = redirectFrom(validatedRequest, request.redirect_uri);
  const issuer = isRecord(validatedRequest) && typeof validatedRequest.issuer === "string"
    ? validatedRequest.issuer
    : undefined;
  if (!isRecord(issued)) {
    if (typeof issued === "string" && /^https?:\/\//iu.test(issued)) return safeRedirect(issued, base);
    if (typeof issued === "string") return appendCode(base, issued, request.state, issuer);
    return null;
  }

  const directRedirect =
    typeof issued.redirect_url === "string"
      ? issued.redirect_url
      : typeof issued.redirectUrl === "string"
        ? issued.redirectUrl
        : null;
  if (directRedirect) return safeRedirect(directRedirect, base);

  const code =
    typeof issued.code === "string"
      ? issued.code
      : typeof issued.authorization_code === "string"
        ? issued.authorization_code
        : typeof issued.authorizationCode === "string"
          ? issued.authorizationCode
          : null;
  if (code && typeof validatedRequest === "object" && validatedRequest !== null) {
    try {
      return buildAuthorizationSuccessRedirect(validatedRequest as Parameters<typeof buildAuthorizationSuccessRedirect>[0], code);
    } catch {
      return appendCode(base, code, request.state, issuer);
    }
  }
  return code ? appendCode(base, code, request.state, issuer) : null;
}

function appendCode(base: string, code: string, state: string | undefined, issuer?: string): string | null {
  if (!validRedirectUri(base) || !code || code.length > 4096) return null;
  try {
    const redirect = new URL(base);
    redirect.searchParams.set("code", code);
    if (state) redirect.searchParams.set("state", state);
    if (issuer) redirect.searchParams.set("iss", issuer);
    return redirect.toString();
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!hasSaneAuthorizeRequestHeaders(request)) {
    const contentType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    return staticError(contentType !== "application/json" ? 415 : 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return staticError(400);
  }

  const action = actionFromBody(body);
  const authorizationRequest = parseAuthorizeRequest(body);
  if (!action || !authorizationRequest) return staticError(400);

  try {
    if (action === "cancel") {
      const validated = await validateAuthorizationRequest(authorizationRequest, { origin: validationOrigin(request) });
      const redirectUri = redirectFrom(validated, authorizationRequest.redirect_uri);
      const redirectUrl = errorRedirect(
        redirectUri,
        "access_denied",
        authorizationRequest.state,
        validated.issuer,
      );
      return redirectUrl ? json({ redirect_url: redirectUrl }) : staticError(400);
    }

    const { uid } = await verifyFirebaseIdToken(request);
    const validated = await validateAuthorizationRequest(authorizationRequest, { origin: validationOrigin(request) });
    const issued = await issueAuthorizationCode({ uid, validatedRequest: validated });
    const redirectUrl = successRedirect(issued, validated, authorizationRequest);
    return redirectUrl ? json({ redirect_url: redirectUrl }) : staticError(500, "KR40 connection unavailable");
  } catch (error) {
    if (error instanceof FirebaseRequestAuthError) return json({ error: error.message }, error.status);
    return staticError(400);
  }
}
