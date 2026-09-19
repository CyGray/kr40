export const OAUTH_SCOPES = ["kr40:read", "kr40:write"] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

const CONFIDENTIAL_CLIENT_ID_MAX_LENGTH = 128;
const CONFIDENTIAL_CLIENT_SECRET_MIN_LENGTH = 16;
const CONFIDENTIAL_REDIRECT_LIMIT = 8;
const CONFIDENTIAL_REDIRECT_MAX_LENGTH = 2048;

export const OAUTH_CODE_TTL_SECONDS = 5 * 60;
export const OAUTH_ACCESS_TTL_SECONDS = 60 * 60;
export const OAUTH_REFRESH_TTL_SECONDS = 30 * 24 * 60 * 60;

function value(name: string): string | undefined {
  const result = process.env[name]?.trim();
  return result || undefined;
}

/** Normalize an origin; OAuth metadata must never contain a path or credentials. */
export function normalizeOAuthOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("Invalid OAuth public origin");
  }
  if ((url.protocol !== "https:" && url.protocol !== "http:") || url.username || url.password) {
    throw new Error("Invalid OAuth public origin");
  }
  const loopback = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "[::1]" || url.hostname === "::1";
  if (url.protocol === "http:" && !loopback) throw new Error("OAuth public origin must use HTTPS");
  if (url.pathname !== "/" || url.search || url.hash) throw new Error("Invalid OAuth public origin");
  if (url.protocol === "https:" && url.port === "443") url.port = "";
  if (url.protocol === "http:" && url.port === "80") url.port = "";
  return url.origin;
}

export type OAuthOriginInput = Request | URL | string | undefined;

/** KR40_PUBLIC_ORIGIN wins; otherwise use the request origin. */
export function getOAuthOrigin(input?: OAuthOriginInput): string {
  const configured = value("KR40_PUBLIC_ORIGIN");
  if (configured) return normalizeOAuthOrigin(configured);

  if (input instanceof URL) return normalizeOAuthOrigin(input.origin);
  if (typeof input === "string") return normalizeOAuthOrigin(new URL(input).origin);
  if (input && typeof input === "object" && "url" in input) {
    return normalizeOAuthOrigin(new URL(input.url).origin);
  }
  throw new Error("OAuth public origin unavailable");
}

export function oauthIssuer(input?: OAuthOriginInput): string {
  return getOAuthOrigin(input);
}

export function oauthResource(input?: OAuthOriginInput): string {
  return `${getOAuthOrigin(input)}/mcp`;
}

export function oauthScopesString(scopes: readonly OAuthScope[]): string {
  return scopes.join(" ");
}

export function parseOAuthScopes(raw: string | undefined): OAuthScope[] {
  const value = raw?.trim();
  if (!value) return ["kr40:read", "kr40:write"];
  if (value.length > 512 || /\s{2,}/.test(value)) throw new Error("Invalid OAuth scope");
  const parts = value.split(" ");
  const result: OAuthScope[] = [];
  for (const part of parts) {
    if (!(OAUTH_SCOPES as readonly string[]).includes(part)) throw new Error("Invalid OAuth scope");
    if (result.includes(part as OAuthScope)) throw new Error("Invalid OAuth scope");
    result.push(part as OAuthScope);
  }
  return result;
}

export function isOAuthScope(value: string): value is OAuthScope {
  return (OAUTH_SCOPES as readonly string[]).includes(value);
}

export type ConfidentialOAuthClient = {
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
};

/** Normalize a redirect URI so allow-listing is exact but format-stable. */
export function normalizeRedirectUri(raw: string): string | undefined {
  if (raw.length === 0 || raw.length > CONFIDENTIAL_REDIRECT_MAX_LENGTH) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return undefined;
  }
  if (url.protocol !== "https:" || url.username || url.password || url.hash) return undefined;
  return url.href;
}

function confidentialRedirectUris(raw: string | undefined): string[] {
  const values = (raw ?? "").split(/[\s,]+/u).filter(Boolean);
  if (values.length === 0 || values.length > CONFIDENTIAL_REDIRECT_LIMIT) {
    throw new Error("KR40_OAUTH_REDIRECT_URIS must list the registered client redirect URIs");
  }
  const redirectUris: string[] = [];
  for (const value of values) {
    const normalized = normalizeRedirectUri(value);
    if (!normalized) throw new Error("Invalid confidential OAuth redirect URI");
    redirectUris.push(normalized);
  }
  return redirectUris;
}

/**
 * User-defined confidential client for non-CIMD clients (for example a Gemini
 * custom MCP app). The id and secret are configured together and server-only.
 */
export function getConfidentialOAuthClient(): ConfidentialOAuthClient | undefined {
  const clientId = value("KR40_OAUTH_CLIENT_ID");
  const clientSecret = value("KR40_OAUTH_CLIENT_SECRET");
  if (!clientId && !clientSecret) return undefined;
  if (!clientId || !clientSecret) {
    throw new Error("KR40_OAUTH_CLIENT_ID and KR40_OAUTH_CLIENT_SECRET must be set together");
  }
  if (clientId.length > CONFIDENTIAL_CLIENT_ID_MAX_LENGTH || /[\s:/]/u.test(clientId)) {
    throw new Error("Invalid confidential OAuth client id");
  }
  if (clientSecret.length < CONFIDENTIAL_CLIENT_SECRET_MIN_LENGTH) {
    throw new Error("Invalid confidential OAuth client secret");
  }
  return { clientId, clientSecret, redirectUris: confidentialRedirectUris(value("KR40_OAUTH_REDIRECT_URIS")) };
}

/** Metadata must never fail on missing configuration: report support only when usable. */
export function hasConfidentialOAuthClient(): boolean {
  try {
    return getConfidentialOAuthClient() !== undefined;
  } catch {
    return false;
  }
}
