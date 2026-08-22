"use client";

import { getApp, getApps, initializeApp, type FirebaseApp } from "firebase/app";
import { getAuth, type Auth } from "firebase/auth";
import { getFirestore, type Firestore } from "firebase/firestore";
import type { FirebaseOptions } from "firebase/app";

const CLIENT_APP_NAME = "kr40-client";

export type FirebaseClientServices = {
  app: FirebaseApp;
  auth: Auth;
  db: Firestore;
};

function clientConfig(): FirebaseOptions {
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
    measurementId: process.env.NEXT_PUBLIC_FIREBASE_MEASUREMENT_ID,
  };
}

function hasRequiredClientConfig(config: FirebaseOptions): boolean {
  return Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);
}

/**
 * Browser Firebase is optional at build time. Missing public config returns null;
 * initialization happens only when this client-only module is imported.
 */
export function getFirebaseClient(): FirebaseClientServices | null {
  const config = clientConfig();
  if (!hasRequiredClientConfig(config)) return null;

  const app = getApps().some((candidate) => candidate.name === CLIENT_APP_NAME)
    ? getApp(CLIENT_APP_NAME)
    : initializeApp(config, CLIENT_APP_NAME);

  return {
    app,
    auth: getAuth(app),
    db: getFirestore(app),
  };
}

export function isFirebaseClientConfigured(): boolean {
  return hasRequiredClientConfig(clientConfig());
}

export const firebaseClient = getFirebaseClient();
export const firebaseApp = firebaseClient?.app ?? null;
export const firebaseAuth = firebaseClient?.auth ?? null;
export const firebaseDb = firebaseClient?.db ?? null;
