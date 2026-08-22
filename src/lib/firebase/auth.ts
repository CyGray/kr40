"use client";

import {
  connectAuthEmulator,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type Auth,
  type Unsubscribe,
  type User,
} from "firebase/auth";

import { getFirebaseClient, isFirebaseClientConfigured } from "./client";

export type FirebaseAuthEmulatorOptions = {
  /** Host with or without scheme, for example `127.0.0.1:9099`. */
  host?: string;
};

const connectedEmulatorAuth = new WeakSet<object>();

function emulatorHost(options?: FirebaseAuthEmulatorOptions): string | undefined {
  const configured = options?.host
    ?? process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL
    ?? process.env.NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST;
  const value = configured?.trim();
  if (!value) return undefined;
  return /^https?:\/\//i.test(value) ? value : `http://${value}`;
}

function authInstance(): Auth | null {
  return getFirebaseClient()?.auth ?? null;
}

/**
 * Connect browser Auth to the emulator when explicitly configured. Production
 * stays untouched because no emulator env var means no connection attempt.
 */
export function connectKr40AuthEmulator(options?: FirebaseAuthEmulatorOptions): boolean {
  if (typeof window === "undefined") return false;
  const auth = authInstance();
  const host = emulatorHost(options);
  if (!auth || !host) return false;
  if (connectedEmulatorAuth.has(auth)) return true;
  connectAuthEmulator(auth, host, { disableWarnings: true });
  connectedEmulatorAuth.add(auth);
  return true;
}

export function getKr40Auth(): Auth | null {
  return authInstance();
}

export function isKr40AuthConfigured(): boolean {
  return isFirebaseClientConfigured();
}

export function observeKr40Auth(
  onChange: (user: User | null) => void,
  onError?: (error: Error) => void,
): Unsubscribe {
  const auth = authInstance();
  if (!auth) {
    onChange(null);
    return () => undefined;
  }
  connectKr40AuthEmulator();
  return onAuthStateChanged(auth, onChange, onError);
}

export async function signInWithGoogle(): Promise<User> {
  const auth = authInstance();
  if (!auth) throw new Error("Firebase client is not configured");
  connectKr40AuthEmulator();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const credential = await signInWithPopup(auth, provider);
  return credential.user;
}

export async function signOutKr40(): Promise<void> {
  const auth = authInstance();
  if (auth) await signOut(auth);
}

export function currentKr40User(): User | null {
  return authInstance()?.currentUser ?? null;
}

export async function currentKr40IdToken(forceRefresh = false): Promise<string | null> {
  const user = currentKr40User();
  return user ? user.getIdToken(forceRefresh) : null;
}

export const observeAuthState = observeKr40Auth;
export const signOutCurrentUser = signOutKr40;
export const getFirebaseIdToken = currentKr40IdToken;
export const signInGoogle = signInWithGoogle;
export const getIdToken = currentKr40IdToken;
