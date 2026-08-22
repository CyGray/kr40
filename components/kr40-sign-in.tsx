"use client";

import { useState } from "react";

import { useKr40Auth } from "./kr40-auth-provider";

export type Kr40SignInProps = {
  className?: string;
  /** Bootstrap Day 1 immediately after a successful Google sign-in. */
  bootstrapOnSignIn?: boolean;
};

export function Kr40SignIn({ className, bootstrapOnSignIn = true }: Kr40SignInProps) {
  const {
    configured,
    loading,
    busy,
    user,
    error,
    lastBootstrap,
    signIn,
    signOut,
    bootstrap,
  } = useKr40Auth();
  const [message, setMessage] = useState<string | null>(null);

  async function handleSignIn() {
    setMessage(null);
    try {
      await signIn();
      if (bootstrapOnSignIn) {
        const result = await bootstrap();
        setMessage(
          result.alreadySeeded
            ? "KR40 Day 1 data already ready."
            : "KR40 Day 1 data ready.",
        );
      }
    } catch {
      // Provider keeps a concise error for the accessible status below.
    }
  }

  async function handleBootstrap() {
    setMessage(null);
    try {
      const result = await bootstrap();
      setMessage(
        result.alreadySeeded
          ? "KR40 Day 1 data already ready."
          : "KR40 Day 1 data ready.",
      );
    } catch {
      // Provider keeps the error; no raw server details are rendered here.
    }
  }

  async function handleSignOut() {
    setMessage(null);
    try {
      await signOut();
    } catch {
      // Provider owns the error state.
    }
  }

  if (!configured) {
    return (
      <div className={className} role="status">
        Firebase sign-in is not configured for this build.
      </div>
    );
  }

  if (loading) {
    return <div className={className} role="status">Checking KR40 sign-in…</div>;
  }

  if (!user) {
    return (
      <div className={className}>
        <button type="button" onClick={handleSignIn} disabled={busy}>
          {busy ? "Signing in…" : "Continue with Google"}
        </button>
        {error ? <p role="alert">{error}</p> : null}
      </div>
    );
  }

  const displayName = user.displayName || user.email || "signed-in learner";
  return (
    <div className={className}>
      <p role="status">Signed in as {displayName}.</p>
      <div>
        <button type="button" onClick={handleBootstrap} disabled={busy}>
          {busy ? "Preparing Day 1…" : lastBootstrap ? "Refresh Day 1" : "Prepare Day 1"}
        </button>
        <button type="button" onClick={handleSignOut} disabled={busy}>
          Sign out
        </button>
      </div>
      {message ? <p role="status">{message}</p> : null}
      {error ? <p role="alert">{error}</p> : null}
    </div>
  );
}

export default Kr40SignIn;
