import { Suspense } from "react";

import { Kr40OAuthConsent } from "@/components/kr40-oauth-consent";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export const metadata = {
  title: "Connect KR40",
  description: "Review access before connecting KR40 to ChatGPT.",
};

function OAuthConsentLoading() {
  return (
    <main
      style={{
        minHeight: "100svh",
        display: "grid",
        alignItems: "center",
        padding: "clamp(24px, 7vw, 72px) 18px",
        background: "var(--hanji)",
        color: "var(--ink)",
      }}
      aria-busy="true"
    >
      <div style={{ width: "min(100%, 680px)", margin: "0 auto" }}>
        <p
          style={{
            margin: 0,
            color: "var(--ink-tertiary)",
            fontSize: 11,
            fontWeight: 750,
            letterSpacing: "0.12em",
            textTransform: "uppercase",
          }}
        >
          KR40 · secure connection
        </p>
        <p style={{ margin: "12px 0 0", color: "var(--ink-secondary)" }}>
          Preparing authorization…
        </p>
      </div>
    </main>
  );
}

export default function OAuthAuthorizePage() {
  return (
    <Suspense fallback={<OAuthConsentLoading />}>
      <Kr40OAuthConsent />
    </Suspense>
  );
}
