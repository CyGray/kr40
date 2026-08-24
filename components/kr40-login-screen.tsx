"use client";

import { useState } from "react";
import { useKr40Auth } from "./kr40-auth-provider";
import { Icon } from "./kr40-icons";

export type Kr40LoginScreenProps = {
  /** Optional callback to view the app in read-only baseline mode */
  onPreviewBaseline?: () => void;
};

export function Kr40LoginScreen({ onPreviewBaseline }: Kr40LoginScreenProps) {
  const { configured, loading, busy, error, signIn, bootstrap } = useKr40Auth();
  const [feedback, setFeedback] = useState<string | null>(null);

  async function handleGoogleSignIn() {
    setFeedback(null);
    try {
      await signIn();
      await bootstrap();
    } catch {
      // Error handled in auth context
    }
  }

  return (
    <div className="login-viewport">
      <main className="login-card" aria-labelledby="login-heading">
        {/* Brand Stamp & Title */}
        <div className="login-header">
          <div className="login-brand" aria-label="KR40 Korean study plan">
            <span className="brand-mark login-brand-mark" aria-hidden="true">40</span>
            <span className="login-wordmark">KR40</span>
          </div>
          <h1 id="login-heading" className="login-title">
            Korean for IW-FCV 2026
          </h1>
          <p className="login-subtitle">
            40-day focused Korean conversation workspace.
          </p>
        </div>

        {/* Auth Action Section */}
        <div className="login-action-box">
          {!configured ? (
            <div className="login-notice" role="status">
              <Icon name="clipboard" size={16} />
              <span>Firebase sign-in is not configured for this build.</span>
            </div>
          ) : loading ? (
            <div className="login-loading" role="status">
              <span className="login-spinner" aria-hidden="true" />
              <span>Checking session…</span>
            </div>
          ) : (
            <div className="login-form">
              <button
                type="button"
                className="google-signin-btn"
                onClick={handleGoogleSignIn}
                disabled={busy}
              >
                <svg className="google-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                  />
                </svg>
                <span>{busy ? "Signing in…" : "Continue with Google"}</span>
              </button>

              {error ? (
                <p className="login-error" role="alert">
                  {error}
                </p>
              ) : null}

              {feedback ? (
                <p className="login-feedback" role="status">
                  {feedback}
                </p>
              ) : null}
            </div>
          )}
        </div>

        {/* Feature Highlights */}
        <div className="login-pillars" aria-label="Study plan features">
          <div className="pillar-item">
            <span className="pillar-icon" aria-hidden="true">
              <Icon name="target" size={16} />
            </span>
            <div>
              <strong>Targeted for IW-FCV</strong>
              <p>Research talk, introductions, and conference repair.</p>
            </div>
          </div>
          <div className="pillar-item">
            <span className="pillar-icon" aria-hidden="true">
              <Icon name="pulse" size={16} />
            </span>
            <div>
              <strong>Four Strands Balance</strong>
              <p>Input, study, output, and fluency daily with 10m floor.</p>
            </div>
          </div>
          <div className="pillar-item">
            <span className="pillar-icon" aria-hidden="true">
              <Icon name="clipboard" size={16} />
            </span>
            <div>
              <strong>Evidence-Based Mastery</strong>
              <p>Auditable progress and spaced repetition reviews.</p>
            </div>
          </div>
        </div>

        {/* Footer / Preview Mode */}
        {onPreviewBaseline ? (
          <div className="login-footer">
            <button
              type="button"
              className="preview-baseline-btn"
              onClick={onPreviewBaseline}
            >
              Explore baseline reference mode <Icon name="arrow-up-right" size={14} />
            </button>
          </div>
        ) : null}
      </main>
    </div>
  );
}

export default Kr40LoginScreen;
