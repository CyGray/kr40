import type { Firestore } from "firebase-admin/firestore";

export type Stored = Record<string, unknown>;

export class FakeFirestore {
  readonly docs = new Map<string, Stored>();

  doc(path: string) {
    return {
      path,
      create: async (data: Stored) => {
        if (this.docs.has(path)) throw new Error("already exists");
        this.docs.set(path, { ...data });
      },
      get: async () => this.snapshot(path),
    };
  }

  snapshot(path: string) {
    const value = this.docs.get(path);
    return {
      exists: value !== undefined,
      data: () => value,
    };
  }

  async runTransaction<T>(callback: (transaction: {
    get: (ref: { path: string }) => Promise<ReturnType<FakeFirestore["snapshot"]>>;
    update: (ref: { path: string }, data: Stored) => void;
    create: (ref: { path: string }, data: Stored) => void;
  }) => Promise<T>): Promise<T> {
    return callback({
      get: async (ref) => this.snapshot(ref.path),
      update: (ref, data) => {
        const existing = this.docs.get(ref.path);
        if (!existing) throw new Error("missing document");
        this.docs.set(ref.path, { ...existing, ...data });
      },
      create: (ref, data) => {
        if (this.docs.has(ref.path)) throw new Error("already exists");
        this.docs.set(ref.path, { ...data });
      },
    });
  }

  asFirestore(): Firestore {
    return this as unknown as Firestore;
  }
}
