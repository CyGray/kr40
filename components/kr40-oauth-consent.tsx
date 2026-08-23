"use client";

import { useMemo, useState } from "react";
import { useSearchParams, type ReadonlyURLSearchParams } from "next/navigation";

import { useKr40Auth } from "./kr40-auth-provider";

export const OAUTH_QUERY_KEYS = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
  "state",
  "scope",
  "resource",
] as const;

export type OAuthQueryKey = (typeof OAUTH_QUERY_KEYS)[number];

export type OAuthAuthorizationParams = Partial<Record<OAuthQueryKey, string>>;

const REQUIRED_QUERY_KEYS: readonly OAuthQueryKey[] = [
  "response_type",
  "client_id",
  "redirect_uri",
  "code_challenge",
  "code_challenge_method",
];

const READ_SCOPE_LABELS: Record<string, string> = {
  read: "Read learning state",
  "kr40.read": "Read learning state",
  "kr40:read": "Read learning state",
  "mcp.read": "Read learning state",
  "mcp:read": "Read learning state",
};

const WRITE_SCOPE_LABELS: Record<string, string> = {
  write: "Record learning evidence",
  "kr40.write": "Record learning evidence",
  "kr40:write": "Record learning evidence",
  "mcp.write": "Record learning evidence",
  "mcp:write": "Record learning evidence",
};

export function readOAuthAuthorizationParams(
  searchParams: URLSearchParams | ReadonlyURLSearchParams,
): OAuthAuthorizationParams {
  const values: OAuthAuthorizationParams = {};
  for (const key of OAUTH_QUERY_KEYS) {
    const value = searchParams.get(key);
    if (value !== null) values[key] = value;
  }
  return values;
}

export function missingOAuthQueryKeys(params: OAuthAuthorizationParams): OAuthQueryKey[] {
  return REQUIRED_QUERY_KEYS.filter((key) => !params[key]);
}

export function requestedOAuthScopes(scope: string | undefined): string[] {
  if (!scope) return ["read", "write"];
  return scope
    .split(/[\s]+/u)
    .map((value) => value.trim())
    .filter(Boolean)
    .slice(0, 24);
}

function readableScope(scope: string): string {
  const normalized = scope.toLowerCase();
  return (
    READ_SCOPE_LABELS[normalized] ??
    WRITE_SCOPE_LABELS[normalized] ??
    scope
  );
}

function scopeKind(scope: string): "read" | "write" | "other" {
  const normalized = scope.toLowerCase();
  if (READ_SCOPE_LABELS[normalized]) return "read";
  if (WRITE_SCOPE_LABELS[normalized]) return "write";
  return "other";
}

export function clientIdentity(clientId: string | undefined): string {
  if (!clientId) return "Client application";
  if (/^(?:chatgpt|openai)(?:[._:-]|$)/iu.test(clientId)) return "ChatGPT";
  try {
    if (new URL(clientId).hostname.toLowerCase() === "chatgpt.com") return "ChatGPT";
  } catch {
    // Opaque client IDs stay visible as supplied (with display-length bound).
  }
  return clientId.length > 100 ? `${clientId.slice(0, 97)}…` : clientId;
}

function safeAccountLabel(displayName: string | null, email: string | null): string {
  const value = displayName?.trim() || email?.trim() || "Google account";
  return value.length > 120 ? `${value.slice(0, 117)}…` : value;
}

type ConsentStatus = "idle" | "signing-in" | "submitting" | "cancelling";

type OAuthResponse = {
  redirectUrl?: unknown;
  redirect_url?: unknown;
};

const pageStyle: React.CSSProperties = {
  minHeight: "100svh",
  display: "grid",
  alignItems: "center",
  padding: "clamp(24px, 7vw, 72px) 18px",
  background: "var(--hanji)",
  color: "var(--ink)",
};

const contentStyle: React.CSSProperties = {
  width: "min(100%, 680px)",
  margin: "0 auto",
};

const headerStyle: React.CSSProperties = {
  display: "grid",
  gap: 8,
  paddingBottom: 28,
  borderBottom: "1px solid var(--line-strong)",
};

const eyebrowStyle: React.CSSProperties = {
  margin: 0,
  color: "var(--ink-tertiary)",
  fontSize: 11,
  fontWeight: 750,
  letterSpacing: "0.12em",
  lineHeight: 1.3,
  textTransform: "uppercase",
};

const headingStyle: React.CSSProperties = {
  margin: 0,
  fontFamily: "var(--font-display)",
  fontSize: "clamp(34px, 8vw, 58px)",
  fontWeight: 500,
  letterSpacing: "-0.07em",
  lineHeight: 0.96,
};

const ledeStyle: React.CSSProperties = {
  maxWidth: 560,
  margin: "8px 0 0",
  color: "var(--ink-secondary)",
  fontSize: 14,
  lineHeight: 1.55,
};

const sectionStyle: React.CSSProperties = {
  display: "grid",
  gap: 14,
  padding: "24px 0",
  borderBottom: "1px solid var(--line)",
};

const labelStyle: React.CSSProperties = {
  margin: 0,
  color: "var(--ink-tertiary)",
  fontSize: 11,
  fontWeight: 750,
  letterSpacing: "0.1em",
  textTransform: "uppercase",
};

const actionRowStyle: React.CSSProperties = {
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  gap: 12,
  paddingTop: 24,
};

const primaryButtonStyle: React.CSSProperties = {
  minHeight: 46,
  padding: "10px 18px",
  border: "1px solid var(--research-jade)",
  borderRadius: 8,
  background: "var(--research-jade)",
  color: "#fffdf8",
  fontSize: 13,
  fontWeight: 750,
  cursor: "pointer",
};

const quietButtonStyle: React.CSSProperties = {
  minHeight: 46,
  padding: "10px 16px",
  border: "1px solid var(--line-strong)",
  borderRadius: 8,
  background: "transparent",
  color: "var(--ink-secondary)",
  fontSize: 13,
  fontWeight: 700,
  cursor: "pointer",
};

function ConsentFallback() {
  return (
    <main style={pageStyle} aria-busy="true">
      <div style={contentStyle}>
        <p style={eyebrowStyle}>KR40 · secure connection</p>
        <p style={{ ...ledeStyle, marginTop: 12 }}>Preparing authorization…</p>
      </div>
    </main>
  );
}

function RequestProblem({
  children,
  onCancel,
}: {
  children: React.ReactNode;
  onCancel?: () => void;
}) {
  return (
    <main style={pageStyle}>
      <div style={contentStyle}>
        <header style={headerStyle}>
          <p style={eyebrowStyle}>KR40 · secure connection</p>
          <h1 style={headingStyle}>Can&apos;t connect</h1>
          <p style={ledeStyle}>{children}</p>
          {onCancel ? (
            <div style={actionRowStyle}>
              <button type="button" onClick={onCancel} style={quietButtonStyle}>
                Cancel
              </button>
            </div>
          ) : null}
        </header>
      </div>
    </main>
  );
}

export function Kr40OAuthConsent() {
  const searchParams = useSearchParams();
  const { configured, loading, busy, user, signIn, getIdToken } = useKr40Auth();
  const [status, setStatus] = useState<ConsentStatus>("idle");
  const [message, setMessage] = useState<string | null>(null);

  const params = useMemo(
    () => readOAuthAuthorizationParams(searchParams),
    [searchParams],
  );
  const missing = useMemo(() => missingOAuthQueryKeys(params), [params]);
  const scopes = useMemo(() => requestedOAuthScopes(params.scope), [params.scope]);

  if (loading) return <ConsentFallback />;
  if (missing.length > 0) {
    return (
      <RequestProblem>
        This authorization request is incomplete. Return to ChatGPT and start the connection again.
      </RequestProblem>
    );
  }

  const displayClient = clientIdentity(params.client_id);
  const accountLabel = user ? safeAccountLabel(user.displayName, user.email) : null;
  const isBusy = busy || status !== "idle";

  async function handleSignIn() {
    setMessage(null);
    setStatus("signing-in");
    try {
      await signIn();
    } catch {
      setMessage("Google sign-in did not complete. Try again.");
    } finally {
      setStatus("idle");
    }
  }

  async function postDecision(action: "approve" | "cancel") {
    setMessage(null);
    setStatus(action === "approve" ? "submitting" : "cancelling");

    try {
      const token = action === "approve" ? await getIdToken(true) : null;
      if (action === "approve" && !token) {
        setMessage("Your Google session expired. Sign in again to continue.");
        return;
      }

      const response = await fetch("/api/oauth/authorize", {
        method: "POST",
        credentials: "same-origin",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ action, ...params }),
        cache: "no-store",
      });

      let result: OAuthResponse = {};
      try {
        result = (await response.json()) as OAuthResponse;
      } catch {
        result = {};
      }

      const redirectUrl =
        typeof result.redirectUrl === "string"
          ? result.redirectUrl
          : typeof result.redirect_url === "string"
            ? result.redirect_url
            : null;
      if (!response.ok || !redirectUrl) {
        setMessage(
          action === "cancel"
            ? "This request cannot be cancelled safely. You can close this window."
            : "KR40 could not complete this connection. Try again.",
        );
        return;
      }

      window.location.assign(redirectUrl);
    } catch {
      setMessage(
        action === "cancel"
          ? "This request cannot be cancelled safely. You can close this window."
          : "KR40 could not complete this connection. Check your connection and try again.",
      );
    } finally {
      setStatus("idle");
    }
  }

  if (!configured) {
    return (
      <RequestProblem onCancel={() => void postDecision("cancel")}>
        KR40 sign-in is not configured for this build. Contact the person who shared this connection.
      </RequestProblem>
    );
  }

  return (
    <main style={pageStyle}>
      <div style={contentStyle}>
        <header style={headerStyle}>
          <p style={eyebrowStyle}>KR40 · secure connection</p>
          <h1 style={headingStyle}>Connect your learning space</h1>
          <p style={ledeStyle}>
            {displayClient} wants to use your KR40 account. Review access before continuing.
          </p>
        </header>

        <section style={sectionStyle} aria-labelledby="oauth-client-heading">
          <p id="oauth-client-heading" style={labelStyle}>Application</p>
          <div style={{ display: "grid", gap: 3 }}>
            <strong style={{ fontSize: 18, fontWeight: 700 }}>{displayClient}</strong>
            {params.client_id && displayClient !== params.client_id ? (
              <span style={{ color: "var(--ink-tertiary)", fontSize: 12 }}>
                Client ID · {params.client_id}
              </span>
            ) : null}
          </div>
        </section>

        <section style={sectionStyle} aria-labelledby="oauth-access-heading">
          <p id="oauth-access-heading" style={labelStyle}>Requested access</p>
          {scopes.length > 0 ? (
            <ul
              style={{
                display: "grid",
                gap: 10,
                margin: 0,
                padding: 0,
                listStyle: "none",
              }}
            >
              {scopes.map((scope) => (
                <li
                  key={scope}
                  style={{
                    display: "flex",
                    alignItems: "baseline",
                    gap: 10,
                    color: "var(--ink-secondary)",
                    fontSize: 14,
                  }}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      width: 7,
                      height: 7,
                      flex: "none",
                      marginTop: 2,
                      borderRadius: "50%",
                      background:
                        scopeKind(scope) === "write" ? "var(--seal)" : "var(--research-jade)",
                    }}
                  />
                  <span>{readableScope(scope)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p style={{ ...ledeStyle, margin: 0 }}>Basic account connection only.</p>
          )}
          <p style={{ ...ledeStyle, margin: 0, fontSize: 12 }}>
            KR40 keeps your account under your control. You can disconnect it from ChatGPT.
          </p>
        </section>

        <section style={{ ...sectionStyle, borderBottom: 0 }} aria-labelledby="oauth-account-heading">
          <p id="oauth-account-heading" style={labelStyle}>Your account</p>
          {user ? (
            <p style={{ margin: 0, color: "var(--ink-secondary)", fontSize: 14 }}>
              Signed in as <strong style={{ color: "var(--ink)" }}>{accountLabel}</strong>
            </p>
          ) : (
            <div style={{ display: "grid", gap: 10 }}>
              <p style={{ ...ledeStyle, margin: 0 }}>
                Sign in with Google to approve this connection.
              </p>
              <div style={actionRowStyle}>
                <button
                  type="button"
                  onClick={handleSignIn}
                  disabled={isBusy}
                  style={{ ...primaryButtonStyle, opacity: isBusy ? 0.65 : 1 }}
                >
                  {status === "signing-in" || busy ? "Signing in…" : "Continue with Google"}
                </button>
                <button
                  type="button"
                  onClick={() => void postDecision("cancel")}
                  disabled={isBusy}
                  style={{ ...quietButtonStyle, opacity: isBusy ? 0.65 : 1 }}
                >
                  {status === "cancelling" ? "Cancelling…" : "Cancel"}
                </button>
              </div>
            </div>
          )}

          {user ? (
            <div style={actionRowStyle}>
              <button
                type="button"
                onClick={() => void postDecision("approve")}
                disabled={isBusy}
                style={{ ...primaryButtonStyle, opacity: isBusy ? 0.65 : 1 }}
              >
                {status === "submitting" ? "Connecting…" : "Continue"}
              </button>
              <button
                type="button"
                onClick={() => void postDecision("cancel")}
                disabled={isBusy}
                style={{ ...quietButtonStyle, opacity: isBusy ? 0.65 : 1 }}
              >
                {status === "cancelling" ? "Cancelling…" : "Cancel"}
              </button>
            </div>
          ) : null}

          <p aria-live="polite" style={{ ...ledeStyle, minHeight: 22, margin: 0, fontSize: 12 }}>
            {message}
          </p>
        </section>

        <footer style={{ color: "var(--ink-faint)", fontSize: 11, lineHeight: 1.45 }}>
          <p style={{ margin: 0 }}>Authorization happens on KR40&apos;s secure origin.</p>
        </footer>
      </div>
    </main>
  );
}

export default Kr40OAuthConsent;
