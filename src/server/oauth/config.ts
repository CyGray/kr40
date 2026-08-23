export const OAUTH_SCOPES = ["kr40:read", "kr40:write"] as const;
export type OAuthScope = (typeof OAUTH_SCOPES)[number];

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
