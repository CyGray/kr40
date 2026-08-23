import assert from "node:assert/strict";
import test from "node:test";
import type { DecodedIdToken } from "firebase-admin/auth";

import {
  FirebaseRequestAuthError,
  parseFirebaseBearerToken,
  verifyFirebaseIdToken,
} from "../../src/server/firebase-auth-shared";

const EMULATOR_ENV_KEYS = [
  "FIREBASE_AUTH_EMULATOR_HOST",
  "NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST",
  "NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_URL",
  "FIRESTORE_EMULATOR_HOST",
  "NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_HOST",
  "NEXT_PUBLIC_FIREBASE_FIRESTORE_EMULATOR_URL",
] as const;

async function withEnv<T>(overrides: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const previous = new Map<string, string | undefined>();
  for (const [name, value] of Object.entries(overrides)) {
    previous.set(name, process.env[name]);
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }

  try {
    return await fn();
  } finally {
    for (const [name, value] of previous) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  }
}

function productionEnv(uid?: string): Record<string, string | undefined> {
  return {
    NODE_ENV: "production",
    KR40_USER_UID: uid,
    ...Object.fromEntries(EMULATOR_ENV_KEYS.map((name) => [name, undefined])),
  };
}

function decodedToken(uid: string, provider?: string): DecodedIdToken {
  return {
    uid,
    firebase: provider ? { sign_in_provider: provider, identities: {} } : undefined,
  } as DecodedIdToken;
}

function request(authorization?: string): Request {
  return new Request("http://localhost/api/learning/snapshot", {
    headers: authorization ? { authorization } : undefined,
  });
}

test("Firebase bearer parser accepts only one bounded bearer token", () => {
  assert.equal(parseFirebaseBearerToken(request("Bearer abc123")), "abc123");
  assert.equal(parseFirebaseBearerToken(request("bearer abc123")), "abc123");
  assert.equal(parseFirebaseBearerToken(request("Basic abc123")), null);
  assert.equal(parseFirebaseBearerToken(request("Bearer abc 123")), null);
  assert.equal(parseFirebaseBearerToken(request("Bearer")), null);
  assert.equal(parseFirebaseBearerToken(request()), null);
});

test("auth failures carry safe status/code without provider details", () => {
  const error = new FirebaseRequestAuthError(403, "account_not_allowed", "KR40 account not allowed");
  assert.equal(error.status, 403);
  assert.equal(error.code, "account_not_allowed");
  assert.equal(error.message, "KR40 account not allowed");
});

test("Firebase verification checks revocation and sanitizes failed verification", async () => {
  let checkRevoked: boolean | undefined;

  await assert.rejects(
    verifyFirebaseIdToken(request("Bearer revoked-token"), {
      verifyIdToken: async (_token, revoked) => {
        checkRevoked = revoked;
        throw new Error("revoked token details must stay private");
      },
    }),
    (error: unknown) => {
      assert.ok(error instanceof FirebaseRequestAuthError);
      assert.equal(error.status, 401);
      assert.equal(error.code, "invalid_token");
      assert.equal(error.message, "Invalid Firebase ID token");
      return true;
    },
  );
  assert.equal(checkRevoked, true);
});

test("production personal auth fails closed when KR40_USER_UID is absent", async () => {
  await withEnv(productionEnv(), async () => {
    await assert.rejects(
      verifyFirebaseIdToken(request("Bearer valid-token"), {
        verifyIdToken: async () => decodedToken("production-user", "google.com"),
      }),
      (error: unknown) => {
        assert.ok(error instanceof FirebaseRequestAuthError);
        assert.equal(error.status, 500);
        assert.equal(error.code, "invalid_configuration");
        assert.equal(error.message, "KR40_USER_UID required in production");
        return true;
      },
    );
  });
});

test("production personal auth still fails closed when Firestore emulator env exists", async () => {
  await withEnv({
    ...productionEnv(),
    FIRESTORE_EMULATOR_HOST: "127.0.0.1:8080",
  }, async () => {
    await assert.rejects(
      verifyFirebaseIdToken(request("Bearer valid-token"), {
        verifyIdToken: async () => decodedToken("production-user", "google.com"),
      }),
      (error: unknown) => {
        assert.ok(error instanceof FirebaseRequestAuthError);
        assert.equal(error.status, 500);
        assert.equal(error.code, "invalid_configuration");
        return true;
      },
    );
  });
});

test("production personal auth rejects non-Google provider", async () => {
  await withEnv(productionEnv("production-user"), async () => {
    await assert.rejects(
      verifyFirebaseIdToken(request("Bearer valid-token"), {
        verifyIdToken: async () => decodedToken("production-user", "password"),
      }),
      (error: unknown) => {
        assert.ok(error instanceof FirebaseRequestAuthError);
        assert.equal(error.status, 403);
        assert.equal(error.code, "provider_not_allowed");
        assert.equal(error.message, "Google sign-in required");
        return true;
      },
    );
  });
});

test("production personal auth rejects missing provider even when emulator env exists", async () => {
  await withEnv({
    ...productionEnv("production-user"),
    FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
  }, async () => {
    await assert.rejects(
      verifyFirebaseIdToken(request("Bearer valid-token"), {
        verifyIdToken: async () => decodedToken("production-user"),
      }),
      (error: unknown) => {
        assert.ok(error instanceof FirebaseRequestAuthError);
        assert.equal(error.status, 403);
        assert.equal(error.code, "provider_not_allowed");
        return true;
      },
    );
  });
});

test("production personal auth accepts matching Google provider and UID", async () => {
  await withEnv(productionEnv("production-user"), async () => {
    const token = decodedToken("production-user", "google.com");
    const verified = await verifyFirebaseIdToken(request("Bearer valid-token"), {
      verifyIdToken: async () => token,
    });
    assert.equal(verified.uid, "production-user");
    assert.equal(verified.token, token);
  });
});

test("local auth keeps emulator and unit-test configuration flexible", async () => {
  await withEnv(
    {
      NODE_ENV: "test",
      KR40_USER_UID: undefined,
      FIREBASE_AUTH_EMULATOR_HOST: "127.0.0.1:9099",
    },
    async () => {
      const verified = await verifyFirebaseIdToken(request("Bearer local-token"), {
        verifyIdToken: async () => decodedToken("local-user", "password"),
      });
      assert.equal(verified.uid, "local-user");
    },
  );
});
