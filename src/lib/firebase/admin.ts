import "server-only";

import { cert, getApps, initializeApp, type App, type AppOptions } from "firebase-admin/app";
import { getFirestore, type Firestore } from "firebase-admin/firestore";

const ADMIN_APP_NAME = "kr40-admin";

export type FirebaseAdminServices = {
  app: App;
  db: Firestore;
};

let cachedServices: FirebaseAdminServices | undefined;

function firstEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return undefined;
}

function adminOptions(): AppOptions {
  const projectId = firstEnv(
    "FIREBASE_ADMIN_PROJECT_ID",
    "FIREBASE_PROJECT_ID",
    "NEXT_PUBLIC_FIREBASE_PROJECT_ID",
  );
  const clientEmail = firstEnv("FIREBASE_ADMIN_CLIENT_EMAIL", "FIREBASE_CLIENT_EMAIL");
  const privateKey = firstEnv("FIREBASE_ADMIN_PRIVATE_KEY", "FIREBASE_PRIVATE_KEY")?.replace(
    /\\n/g,
    "\n",
  );
  const options: AppOptions = {};
  if (projectId) options.projectId = projectId;

  if (clientEmail && privateKey && projectId) {
    options.credential = cert({ projectId, clientEmail, privateKey });
  }

  return options;
}

/** Lazy server-only Firebase Admin initialization. Never import this module client-side. */
export function getFirebaseAdmin(): App {
  if (cachedServices) return cachedServices.app;

  const existing = getApps().find((app) => app.name === ADMIN_APP_NAME);
  const app = existing ?? initializeApp(adminOptions(), ADMIN_APP_NAME);
  cachedServices = { app, db: getFirestore(app) };
  return app;
}

export function getFirebaseAdminDb(): Firestore {
  if (cachedServices) return cachedServices.db;
  getFirebaseAdmin();
  return cachedServices!.db;
}

/** Test/dev hook; no production code needs to call this. */
export function resetFirebaseAdminCache(): void {
  cachedServices = undefined;
}
