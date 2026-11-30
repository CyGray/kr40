import { randomBytes } from "node:crypto";

import { assertUserUid } from "../../lib/firebase/paths";
import { fetchClientMetadata, validateClientMetadataUrl, type ClientMetadata } from "./client-metadata";
import {
  OAUTH_CODE_TTL_SECONDS,
  OAUTH_SCOPES,
  getConfidentialOAuthClient,
  getOAuthOrigin,
  normalizeRedirectUri,
  oauthResource,
  parseOAuthScopes,
  type OAuthScope,
} from "./config";
import { OAuthProtocolError } from "./errors";
import { isValidS256Challenge } from "./pkce";
import { createAuthorizationCodeRecord } from "./store";
import { getRegisteredGeminiClient, isGeminiRegisteredId } from "./registration";
import type {
  AuthorizationRequestParams,
  IssueAuthorizationCodeInput,
  IssuedAuthorizationCode,
  OAuthClientOptions,
  ValidatedAuthorizationRequest,
} from "./types";

function parameter(params: AuthorizationRequestParams, name: string): string | undefined {
  if (params instanceof URLSearchParams) {
    const values = params.getAll(name);
    if (values.length > 1) throw new OAuthProtocolError("invalid_request", `Duplicate ${name}`);
    return values[0]?.trim() || undefined;
  }
  const raw = params[name];
  return raw?.trim() || undefined;
}

function required(params: AuthorizationRequestParams, name: string): string {
  const value = parameter(params, name);
  if (!value) throw new OAuthProtocolError("invalid_request", `${name} is required`);
  return value;
}

function stateValue(params: AuthorizationRequestParams): string | undefined {
  const state = parameter(params, "state");
  if (state && state.length > 2048) throw new OAuthProtocolError("invalid_request", "state is too long");
  return state;
}

/** Validate all authorization inputs before the consent UI is shown. */
export async function validateAuthorizationRequest(
  params: AuthorizationRequestParams,
  options: OAuthClientOptions = {},
): Promise<ValidatedAuthorizationRequest> {
  let origin: string;
  try {
    origin = getOAuthOrigin(options.origin);
  } catch {
    throw new OAuthProtocolError("invalid_request", "Invalid OAuth issuer");
  }
  const issuer = origin;
  const resource = oauthResource(origin);

  const responseType = required(params, "response_type");
  if (responseType !== "code") throw new OAuthProtocolError("unsupported_response_type", "Only response_type=code is supported");

  const clientId = required(params, "client_id");
  const confidentialClient = getConfidentialOAuthClient();
  const isConfidentialClient = confidentialClient !== undefined && confidentialClient.clientId === clientId;
  const registered = isGeminiRegisteredId(clientId) ? await getRegisteredGeminiClient(clientId, options.db) : undefined;
  if (isGeminiRegisteredId(clientId) && !registered) {
    throw new OAuthProtocolError("invalid_request", "Unknown registered public client");
  }

  const redirectUri = required(params, "redirect_uri");
  let clientMetadata: ClientMetadata;
  if (isConfidentialClient) {
    const registeredRedirect = normalizeRedirectUri(redirectUri);
    if (!registeredRedirect || !confidentialClient.redirectUris.includes(registeredRedirect)) {
      throw new OAuthProtocolError("invalid_request", "redirect_uri is not registered for this client");
    }
    clientMetadata = { clientId, redirectUris: confidentialClient.redirectUris };
  } else if (registered) {
    if (!registered.redirectUris.includes(redirectUri)) {
      throw new OAuthProtocolError("invalid_request", "redirect_uri is not registered for this client");
    }
    clientMetadata = { clientId, redirectUris: registered.redirectUris, scope: registered.scope };
  } else {
    try {
      validateClientMetadataUrl(clientId);
    } catch {
      throw new OAuthProtocolError("invalid_request", "client_id must be a valid ChatGPT client metadata URL");
    }
    try {
      clientMetadata = await fetchClientMetadata(clientId, { fetchFn: options.fetchFn });
    } catch {
      throw new OAuthProtocolError("invalid_request", "Client metadata is invalid or unavailable");
    }
    if (!clientMetadata.redirectUris.includes(redirectUri)) {
      throw new OAuthProtocolError("invalid_request", "redirect_uri is not registered for this client");
    }
  }

  const codeChallenge = required(params, "code_challenge");
  if (!isValidS256Challenge(codeChallenge)) {
    throw new OAuthProtocolError("invalid_request", "S256 code_challenge is required");
  }
  if (parameter(params, "code_challenge_method") !== "S256") {
    throw new OAuthProtocolError("invalid_request", "code_challenge_method=S256 is required");
  }

  // RFC 8707 resource is optional for the configured client; omission still
  // binds the grant to KR40's canonical MCP resource.
  const requestedResource = isConfidentialClient || registered
    ? parameter(params, "resource") ?? resource
    : required(params, "resource");
  if (requestedResource !== resource) throw new OAuthProtocolError("invalid_request", "Invalid resource");

  let scope: OAuthScope[];
  try {
    scope = parseOAuthScopes(parameter(params, "scope"));
  } catch {
    throw new OAuthProtocolError("invalid_scope", "Requested scope is not supported");
  }
  if (clientMetadata.scope && scope.some((value) => !clientMetadata.scope!.includes(value))) {
    throw new OAuthProtocolError("invalid_scope", "Requested scope is not allowed for this client");
  }
  if (scope.length !== OAUTH_SCOPES.length || OAUTH_SCOPES.some((value) => !scope.includes(value))) {
    throw new OAuthProtocolError(
      "invalid_scope",
      "KR40 requires both read and write access",
    );
  }

  return {
    responseType: "code",
    clientId,
    redirectUri,
    codeChallenge,
    codeChallengeMethod: "S256",
    scope,
    resource,
    issuer,
    state: stateValue(params),
    clientMetadata,
  };
}

/** Issue a one-use code after the consent UI has authenticated the server user. */
export async function issueAuthorizationCode(
  input: IssueAuthorizationCodeInput,
): Promise<IssuedAuthorizationCode> {
  const uid = assertUserUid(input.uid);
  const now = input.now ?? new Date();
  const code = `kr40_code_${randomBytes(32).toString("base64url")}`;
  await createAuthorizationCodeRecord(code, input.validatedRequest, uid, now, input.db);
  return {
    code,
    redirectUri: input.validatedRequest.redirectUri,
    state: input.validatedRequest.state,
    issuer: input.validatedRequest.issuer,
    expiresAt: new Date(now.getTime() + OAUTH_CODE_TTL_SECONDS * 1000),
  };
}

/** Build a query redirect containing RFC 9207 iss and the validated state. */
export function buildAuthorizationSuccessRedirect(
  request: ValidatedAuthorizationRequest,
  code: string,
): string {
  const redirect = new URL(request.redirectUri);
  redirect.searchParams.set("code", code);
  if (request.state !== undefined) redirect.searchParams.set("state", request.state);
  redirect.searchParams.set("iss", request.issuer);
  return redirect.href;
}
