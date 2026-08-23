export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "invalid_scope"
  | "unauthorized_client"
  | "unsupported_response_type"
  | "unsupported_grant_type"
  | "server_error";

export class OAuthProtocolError extends Error {
  readonly status: 400 | 401 | 500;
  readonly error: OAuthErrorCode;
  readonly errorDescription?: string;

  constructor(
    error: OAuthErrorCode,
    errorDescription: string,
    status: 400 | 401 | 500 = error === "invalid_client" ? 401 : 400,
  ) {
    super(errorDescription);
    this.name = "OAuthProtocolError";
    this.error = error;
    this.errorDescription = errorDescription;
    this.status = status;
  }
}

export function oauthErrorResponse(error: OAuthProtocolError | OAuthErrorCode): Response {
  const protocolError = typeof error === "string"
    ? new OAuthProtocolError(error, "OAuth request failed")
    : error;
  const body: Record<string, string> = { error: protocolError.error };
  if (protocolError.errorDescription) body.error_description = protocolError.errorDescription;
  const headers = new Headers({
    "Cache-Control": "no-store",
    Pragma: "no-cache",
    "Content-Type": "application/json",
  });
  return new Response(JSON.stringify(body), { status: protocolError.status, headers });
}
