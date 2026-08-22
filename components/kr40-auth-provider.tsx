"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import type { User } from "firebase/auth";

import {
  currentKr40IdToken,
  isKr40AuthConfigured,
  observeKr40Auth,
  signInWithGoogle,
  signOutKr40,
} from "@/src/lib/firebase/auth";
import {
  bootstrapCurrentUser,
  type BootstrapResponse,
} from "@/src/lib/firebase/client-data";

export type Kr40AuthContextValue = {
  configured: boolean;
  status: "loading" | "unauthenticated" | "authenticated";
  loading: boolean;
  busy: boolean;
  user: User | null;
  error: string | null;
  lastBootstrap: BootstrapResponse | null;
  signInGoogle: () => Promise<User>;
  signIn: () => Promise<User>;
  signOut: () => Promise<void>;
  getIdToken: (forceRefresh?: boolean) => Promise<string | null>;
  bootstrap: () => Promise<BootstrapResponse>;
  clearError: () => void;
};

const Kr40AuthContext = createContext<Kr40AuthContextValue | null>(null);

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "KR40 authentication failed";
}

export function Kr40AuthProvider({ children }: { children: ReactNode }) {
  const configured = isKr40AuthConfigured();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastBootstrap, setLastBootstrap] = useState<BootstrapResponse | null>(null);

  useEffect(() => {
    const unsubscribe = observeKr40Auth(
      (nextUser) => {
        setUser(nextUser);
        setLoading(false);
        if (!nextUser) setLastBootstrap(null);
      },
      (authError) => {
        setError(authError.message);
        setLoading(false);
      },
    );
    return unsubscribe;
  }, []);

  const signIn = useCallback(async (): Promise<User> => {
    setBusy(true);
    setError(null);
    try {
      const nextUser = await signInWithGoogle();
      setUser(nextUser);
      return nextUser;
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, []);

  const signOut = useCallback(async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await signOutKr40();
      setUser(null);
      setLastBootstrap(null);
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, []);

  const bootstrap = useCallback(async (): Promise<BootstrapResponse> => {
    setBusy(true);
    setError(null);
    try {
      const result = await bootstrapCurrentUser();
      setLastBootstrap(result);
      return result;
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      throw new Error(message);
    } finally {
      setBusy(false);
    }
  }, []);

  const value = useMemo<Kr40AuthContextValue>(
    () => ({
      configured,
      status: loading ? "loading" : user ? "authenticated" : "unauthenticated",
      loading,
      busy,
      user,
      error,
      lastBootstrap,
      signInGoogle: signIn,
      signIn,
      signOut,
      getIdToken: currentKr40IdToken,
      bootstrap,
      clearError: () => setError(null),
    }),
    [configured, loading, busy, user, error, lastBootstrap, signIn, signOut, bootstrap],
  );

  return <Kr40AuthContext.Provider value={value}>{children}</Kr40AuthContext.Provider>;
}

export function useKr40Auth(): Kr40AuthContextValue {
  const context = useContext(Kr40AuthContext);
  if (!context) throw new Error("useKr40Auth must be used inside Kr40AuthProvider");
  return context;
}

export const FirebaseAuthProvider = Kr40AuthProvider;
