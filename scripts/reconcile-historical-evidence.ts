/**
 * KR40 historical evidence reconciliation proposal CLI.
 *
 * This is an Admin-only, read-only Firestore pass for one intentionally
 * configured UID. It reads users/{uid}/evidence and users/{uid}/languageItems,
 * then proposes links only when an explicit itemId/itemKorean/canonicalItem
 * field (or a reviewed manifest entry) resolves to exactly one current item.
 * It never reads note text for matching and never writes, deletes, or updates
 * evidence, sessions, itemProgress, summaries, or any other Firestore data.
 *
 * The UID is server configuration, not a CLI argument:
 *   KR40_RECONCILIATION_UID=... (preferred) or KR40_USER_UID=...
 *
 * Usage (PowerShell):
 *   $env:KR40_RECONCILIATION_UID = "configured-user"
 *   npx tsx --conditions=react-server scripts/reconcile-historical-evidence.ts
 *   npx tsx --conditions=react-server scripts/reconcile-historical-evidence.ts --manifest .\reviewed-links.json
 *   npx tsx --conditions=react-server scripts/reconcile-historical-evidence.ts --apply --output .\audit.json
 *
 * The default is dry-run and emits a bounded JSON report to stdout. --apply
 * only writes that report to the local --output JSON path (default:
 * reconcile-historical-evidence-report.json); it does not apply links to
 * Firestore. A reviewed manifest has this shape:
 *   {"version":1,"uid":"configured-user","links":{"evidence-id":"item-id"}}
 *
 * Reruns are deterministic for the same Firestore snapshot and manifest. The
 * report fingerprint lets operators compare reruns without exposing document
 * contents or credentials. Keep service-account material in the normal Admin
 * SDK configuration; this script never prints it.
 */

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { Firestore } from "firebase-admin/firestore";

import { assertDocumentId, assertUserUid, userCollection } from "../src/lib/firebase/paths";

const MAX_DOCUMENTS = 10_000;
const MAX_MANIFEST_BYTES = 1_000_000;
const MAX_ARGUMENT_LENGTH = 1_024;
const DEFAULT_OUTPUT_PATH = "reconcile-historical-evidence-report.json";
const OPERATION = "kr40.historical-evidence-reconciliation";

type JsonRecord = Record<string, unknown>;

export type ReconciliationDocument = {
  readonly id: string;
  readonly data: JsonRecord;
};

export type ReviewedManifest = {
  readonly version: 1;
  readonly uid?: string;
  readonly links: Readonly<Record<string, string>>;
};

export type LinkProposal = {
  readonly evidenceId: string;
  readonly itemId: string;
  readonly source: "metadata" | "manifest";
  /** Field names only; values are intentionally absent from reports. */
  readonly fields: readonly string[];
};

export type UnresolvedReason =
  | "no-explicit-metadata"
  | "invalid-explicit-metadata"
  | "no-exact-match"
  | "ambiguous-exact-match"
  | "conflicting-explicit-links"
  | "existing-item-not-found"
  | "manifest-item-not-found"
  | "manifest-conflicts-with-existing-link";

export type UnresolvedEvidence = {
  readonly evidenceId: string;
  readonly reason: UnresolvedReason;
  /** Field names only; values are intentionally absent from reports. */
  readonly fields?: readonly string[];
};

export type ReconciliationResult = {
  readonly uid: string;
  readonly proposals: readonly LinkProposal[];
  readonly alreadyLinkedEvidenceIds: readonly string[];
  readonly unresolved: readonly UnresolvedEvidence[];
  readonly fingerprint: string;
};

export type ReconciliationReport = {
  readonly version: 1;
  readonly operation: typeof OPERATION;
  readonly mode: "dry-run" | "apply-report";
  readonly generatedAt: string;
  readonly uid: string;
  readonly firestore: {
    readonly readCollections: readonly ["evidence", "languageItems"];
    readonly writes: 0;
    readonly deletes: 0;
  };
  readonly evidenceScanned: number;
  readonly languageItemsScanned: number;
  readonly alreadyLinkedEvidenceIds: readonly string[];
  readonly proposals: readonly LinkProposal[];
  readonly unresolved: readonly UnresolvedEvidence[];
  readonly counts: {
    readonly alreadyLinked: number;
    readonly proposed: number;
    readonly unresolved: number;
  };
  readonly manifest: {
    readonly provided: boolean;
    readonly entries: number;
  };
  readonly fingerprint: string;
};

export type ReconciliationInput = {
  readonly uid: string;
  readonly evidence: readonly ReconciliationDocument[];
  readonly languageItems: readonly ReconciliationDocument[];
  readonly manifest?: ReviewedManifest;
};

type ExplicitKey =
  | "itemId"
  | "languageItemId"
  | "canonicalItemId"
  | "itemKorean"
  | "canonicalItem";

type ExplicitClaim = {
  readonly field: string;
  readonly key: ExplicitKey;
  readonly value: string;
  readonly candidates: ReadonlySet<string>;
};

type CliOptions = {
  readonly apply: boolean;
  readonly manifestPath?: string;
  readonly outputPath: string;
  readonly help: boolean;
};

const DIRECT_ID_KEYS: readonly ExplicitKey[] = ["itemId", "languageItemId", "canonicalItemId"];
const EXPLICIT_KEYS: readonly ExplicitKey[] = [
  ...DIRECT_ID_KEYS,
  "itemKorean",
  "canonicalItem",
];

function hasOwn(record: JsonRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function recordValue(value: unknown): JsonRecord | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as JsonRecord
    : undefined;
}

function stringValue(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function sortedStrings(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function stableJson(value: unknown): string {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  return `{${Object.entries(value as JsonRecord)
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
    .join(",")}}`;
}

function fingerprint(value: unknown): string {
  return createHash("sha256").update(stableJson(value)).digest("hex");
}

function validateDocuments(
  documents: readonly ReconciliationDocument[],
  collectionName: "evidence" | "languageItems",
): ReconciliationDocument[] {
  if (documents.length > MAX_DOCUMENTS) {
    throw new Error(`${collectionName} exceeds the ${MAX_DOCUMENTS}-document bound`);
  }
  const seen = new Set<string>();
  return documents
    .map((document) => {
      if (!recordValue(document) || typeof document.id !== "string") {
        throw new Error(`Invalid ${collectionName} document`);
      }
      const id = assertDocumentId(document.id, `${collectionName} document ID`);
      if (seen.has(id)) throw new Error(`Duplicate ${collectionName} document ID`);
      seen.add(id);
      if (!recordValue(document.data)) throw new Error(`Invalid ${collectionName} document data`);
      return { id, data: document.data };
    })
    .sort((left, right) => left.id.localeCompare(right.id));
}

function explicitSources(data: JsonRecord): Array<{ prefix: string; record: JsonRecord }> {
  const sources: Array<{ prefix: string; record: JsonRecord }> = [{ prefix: "root", record: data }];
  const metadata = recordValue(data.metadata);
  if (metadata) sources.push({ prefix: "metadata", record: metadata });
  return sources;
}

function candidateIdsFor(
  key: ExplicitKey,
  value: string,
  items: readonly ReconciliationDocument[],
  itemsById: ReadonlyMap<string, ReconciliationDocument>,
): string[] {
  if (DIRECT_ID_KEYS.includes(key)) return itemsById.has(value) ? [value] : [];

  if (key === "itemKorean") {
    return sortedStrings(items
      .filter((item) => item.data.korean === value || item.data.itemKorean === value)
      .map((item) => item.id));
  }

  // canonicalItem is still exact-only: an ID or an explicit canonical field,
  // never a normalized/substring/English/note match.
  return sortedStrings(items
    .filter((item) => item.id === value || item.data.canonicalItem === value || item.data.canonicalItemId === value)
    .map((item) => item.id));
}

function collectClaims(
  data: JsonRecord,
  items: readonly ReconciliationDocument[],
  itemsById: ReadonlyMap<string, ReconciliationDocument>,
): { claims: ExplicitClaim[]; malformedFields: string[] } {
  const claims: ExplicitClaim[] = [];
  const malformedFields: string[] = [];
  for (const { prefix, record } of explicitSources(data)) {
    for (const key of EXPLICIT_KEYS) {
      if (!hasOwn(record, key)) continue;
      const value = stringValue(record[key]);
      const field = `${prefix}.${key}`;
      if (!value) {
        malformedFields.push(field);
        continue;
      }
      claims.push({
        field,
        key,
        value,
        candidates: new Set(candidateIdsFor(key, value, items, itemsById)),
      });
    }
  }
  return { claims, malformedFields: sortedStrings(malformedFields) };
}

function intersection(sets: readonly ReadonlySet<string>[]): Set<string> {
  if (sets.length === 0) return new Set();
  const [first, ...rest] = sets;
  return new Set([...first].filter((candidate) => rest.every((set) => set.has(candidate))));
}

function unresolved(
  evidenceId: string,
  reason: UnresolvedReason,
  fields: readonly string[] = [],
): UnresolvedEvidence {
  return fields.length > 0 ? { evidenceId, reason, fields } : { evidenceId, reason };
}

/**
 * Propose links without mutating any input. This pure function is the safety
 * boundary used by the CLI and unit tests.
 */
export function reconcileHistoricalEvidence(input: ReconciliationInput): ReconciliationResult {
  const uid = assertUserUid(input.uid);
  const evidence = validateDocuments(input.evidence, "evidence");
  const languageItems = validateDocuments(input.languageItems, "languageItems");
  const itemsById = new Map(languageItems.map((item) => [item.id, item]));
  const evidenceIds = new Set(evidence.map((document) => document.id));

  if (input.manifest) {
    for (const evidenceId of Object.keys(input.manifest.links)) {
      if (!evidenceIds.has(evidenceId)) {
        throw new Error("Reviewed manifest references an evidence document outside the scan");
      }
    }
    if (input.manifest.uid !== undefined && input.manifest.uid !== uid) {
      throw new Error("Reviewed manifest UID does not match configured UID");
    }
  }

  const proposals: LinkProposal[] = [];
  const alreadyLinkedEvidenceIds: string[] = [];
  const unresolvedEvidence: UnresolvedEvidence[] = [];

  for (const document of evidence) {
    const evidenceId = document.id;
    const storedItemValue = document.data.itemId;
    const manifestItemId = input.manifest?.links[evidenceId];

    if (storedItemValue !== undefined && storedItemValue !== null) {
      if (typeof storedItemValue !== "string" || storedItemValue.length === 0) {
        unresolvedEvidence.push(unresolved(evidenceId, "invalid-explicit-metadata", ["root.itemId"]));
        continue;
      }
      if (!itemsById.has(storedItemValue)) {
        unresolvedEvidence.push(unresolved(evidenceId, "existing-item-not-found", ["root.itemId"]));
        continue;
      }
      if (manifestItemId !== undefined && manifestItemId !== storedItemValue) {
        unresolvedEvidence.push(unresolved(evidenceId, "manifest-conflicts-with-existing-link", ["root.itemId", "manifest"]));
      } else {
        alreadyLinkedEvidenceIds.push(evidenceId);
      }
      continue;
    }

    const { claims, malformedFields } = collectClaims(document.data, languageItems, itemsById);
    const fieldNames = sortedStrings([
      ...claims.map((claim) => claim.field),
      ...malformedFields,
      ...(manifestItemId === undefined ? [] : ["manifest"]),
    ]);
    if (malformedFields.length > 0) {
      unresolvedEvidence.push(unresolved(evidenceId, "invalid-explicit-metadata", fieldNames));
      continue;
    }

    const candidateSets: ReadonlySet<string>[] = claims.map((claim) => claim.candidates);
    if (manifestItemId !== undefined) {
      if (!itemsById.has(manifestItemId)) {
        unresolvedEvidence.push(unresolved(evidenceId, "manifest-item-not-found", fieldNames));
        continue;
      }
      candidateSets.push(new Set([manifestItemId]));
    }

    if (candidateSets.length === 0) {
      unresolvedEvidence.push(unresolved(evidenceId, "no-explicit-metadata"));
      continue;
    }
    if (candidateSets.some((set) => set.size === 0)) {
      unresolvedEvidence.push(unresolved(evidenceId, "no-exact-match", fieldNames));
      continue;
    }

    const matches = intersection(candidateSets);
    if (matches.size === 0) {
      unresolvedEvidence.push(unresolved(evidenceId, "conflicting-explicit-links", fieldNames));
      continue;
    }
    if (matches.size !== 1) {
      unresolvedEvidence.push(unresolved(evidenceId, "ambiguous-exact-match", fieldNames));
      continue;
    }

    proposals.push({
      evidenceId,
      itemId: [...matches][0]!,
      source: manifestItemId === undefined ? "metadata" : "manifest",
      fields: fieldNames,
    });
  }

  proposals.sort((left, right) => left.evidenceId.localeCompare(right.evidenceId));
  alreadyLinkedEvidenceIds.sort((left, right) => left.localeCompare(right));
  unresolvedEvidence.sort((left, right) => left.evidenceId.localeCompare(right.evidenceId));
  const stableResult = {
    uid,
    proposals,
    alreadyLinkedEvidenceIds,
    unresolved: unresolvedEvidence,
  };
  return { ...stableResult, fingerprint: fingerprint(stableResult) };
}

/** Short alias for callers that prefer the operation's output terminology. */
export const proposeHistoricalLinks = reconcileHistoricalEvidence;

function manifestLinksValue(value: JsonRecord): unknown {
  if (hasOwn(value, "links")) return value.links;
  if (hasOwn(value, "mapping")) return value.mapping;
  const directEntries = Object.entries(value).filter(([key]) => !["version", "uid"].includes(key));
  return directEntries.length > 0 ? Object.fromEntries(directEntries) : {};
}

function manifestLinkEntry(
  evidenceId: unknown,
  itemId: unknown,
  links: Map<string, string>,
): void {
  if (typeof evidenceId !== "string" || typeof itemId !== "string" || !evidenceId || !itemId) {
    throw new Error("Reviewed manifest links require evidenceId and itemId strings");
  }
  const safeEvidenceId = assertDocumentId(evidenceId, "manifest evidence ID");
  const safeItemId = assertDocumentId(itemId, "manifest item ID");
  const existing = links.get(safeEvidenceId);
  if (existing !== undefined && existing !== safeItemId) {
    throw new Error("Reviewed manifest contains conflicting links for one evidence document");
  }
  links.set(safeEvidenceId, safeItemId);
}

/** Parse and validate the documented reviewed-manifest shape. */
export function parseReviewedManifest(value: unknown, expectedUid?: string): ReviewedManifest {
  const root = recordValue(value);
  if (!root) throw new Error("Reviewed manifest must be a JSON object");
  const version = root.version === undefined ? 1 : root.version;
  if (version !== 1) throw new Error("Reviewed manifest version must be 1");
  const uid = root.uid === undefined ? undefined : root.uid;
  if (uid !== undefined) {
    if (typeof uid !== "string") throw new Error("Reviewed manifest UID must be a string");
    assertUserUid(uid);
    if (expectedUid !== undefined && uid !== expectedUid) {
      throw new Error("Reviewed manifest UID does not match configured UID");
    }
  }

  const rawLinks = manifestLinksValue(root);
  const links = new Map<string, string>();
  if (Array.isArray(rawLinks)) {
    if (rawLinks.length > MAX_DOCUMENTS) throw new Error("Reviewed manifest exceeds the document bound");
    for (const entry of rawLinks) {
      const object = recordValue(entry);
      if (!object) throw new Error("Reviewed manifest link entries must be objects");
      manifestLinkEntry(
        object.evidenceId ?? object.evidence,
        object.itemId ?? object.languageItemId,
        links,
      );
    }
  } else {
    const object = recordValue(rawLinks);
    if (!object) throw new Error("Reviewed manifest links must be an object or array");
    const entries = Object.entries(object);
    if (entries.length > MAX_DOCUMENTS) throw new Error("Reviewed manifest exceeds the document bound");
    for (const [evidenceId, itemId] of entries) manifestLinkEntry(evidenceId, itemId, links);
  }

  return {
    version: 1,
    ...(uid === undefined ? {} : { uid }),
    links: Object.fromEntries([...links.entries()].sort(([left], [right]) => left.localeCompare(right))),
  };
}

export async function readReviewedManifest(path: string, expectedUid?: string): Promise<ReviewedManifest> {
  const safePath = validatePathArgument(path, "manifest path");
  const contents = await readFile(safePath, "utf8");
  if (Buffer.byteLength(contents, "utf8") > MAX_MANIFEST_BYTES) {
    throw new Error("Reviewed manifest exceeds the 1 MB bound");
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    throw new Error("Reviewed manifest is not valid JSON");
  }
  return parseReviewedManifest(parsed, expectedUid);
}

function validatePathArgument(value: string, field: string): string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_ARGUMENT_LENGTH || value.includes("\0")) {
    throw new Error(`Invalid ${field}`);
  }
  return value;
}

function configuredUid(): string {
  const reconciliationUid = process.env.KR40_RECONCILIATION_UID?.trim();
  const applicationUid = process.env.KR40_USER_UID?.trim();
  if (reconciliationUid && applicationUid && reconciliationUid !== applicationUid) {
    throw new Error("KR40_RECONCILIATION_UID and KR40_USER_UID disagree");
  }
  const uid = reconciliationUid || applicationUid;
  if (!uid) throw new Error("Set KR40_RECONCILIATION_UID (or KR40_USER_UID) before running this CLI");
  return assertUserUid(uid);
}

export const USAGE = `KR40 historical evidence reconciliation (Admin-only, read-only Firestore)

Required configuration:
  KR40_RECONCILIATION_UID (preferred) or KR40_USER_UID

Options:
  --manifest <path>  Read a reviewed JSON map; never modifies it.
  --apply            Write only a local JSON audit report; never writes Firestore.
  --output <path>    Local JSON report path (apply only; defaults to ${DEFAULT_OUTPUT_PATH}).
  --dry-run          Explicitly select the default mode.
  --help             Show this usage text.

Matching is exact and metadata-only. Notes are never searched. Ambiguous,
missing, conflicting, or invalid links are reported and left untouched.`;

function optionValue(argv: readonly string[], index: number, flag: string): [string, number] {
  const value = argv[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`${flag} requires a path`);
  return [validatePathArgument(value, `${flag} path`), index + 1];
}

export function parseCliArguments(argv: readonly string[]): CliOptions {
  let apply = false;
  let manifestPath: string | undefined;
  let outputPath = DEFAULT_OUTPUT_PATH;
  let help = false;
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    switch (argument) {
      case "--help":
        help = true;
        break;
      case "--dry-run":
        if (apply) throw new Error("--dry-run cannot be combined with --apply");
        break;
      case "--apply":
        apply = true;
        break;
      case "--manifest": {
        const [value, nextIndex] = optionValue(argv, index, "--manifest");
        manifestPath = value;
        index = nextIndex;
        break;
      }
      case "--output": {
        const [value, nextIndex] = optionValue(argv, index, "--output");
        outputPath = value;
        index = nextIndex;
        break;
      }
      default:
        throw new Error(`Unknown option: ${argument}`);
    }
  }
  if (help && argv.length > 1) throw new Error("--help cannot be combined with other options");
  if (!apply && outputPath !== DEFAULT_OUTPUT_PATH) {
    throw new Error("--output requires --apply; dry-run writes no local files");
  }
  return { apply, ...(manifestPath === undefined ? {} : { manifestPath }), outputPath, help };
}

async function readBoundedCollection(
  firestore: Firestore,
  uid: string,
  collectionName: "evidence" | "languageItems",
): Promise<ReconciliationDocument[]> {
  const snapshots = await userCollection<JsonRecord>(firestore, uid, collectionName)
    .orderBy("__name__")
    .limit(MAX_DOCUMENTS + 1)
    .get();
  if (snapshots.size > MAX_DOCUMENTS) {
    throw new Error(`${collectionName} exceeds the ${MAX_DOCUMENTS}-document bound`);
  }
  return snapshots.docs.map((snapshot) => ({
    id: snapshot.id,
    data: snapshot.data() ?? {},
  }));
}

export async function scanConfiguredUser(
  firestore: Firestore,
  uid: string,
): Promise<Pick<ReconciliationInput, "evidence" | "languageItems">> {
  const safeUid = assertUserUid(uid);
  const [evidence, languageItems] = await Promise.all([
    readBoundedCollection(firestore, safeUid, "evidence"),
    readBoundedCollection(firestore, safeUid, "languageItems"),
  ]);
  return { evidence, languageItems };
}

export function createReconciliationReport(
  input: ReconciliationInput,
  mode: ReconciliationReport["mode"] = "dry-run",
  generatedAt = new Date().toISOString(),
): ReconciliationReport {
  const result = reconcileHistoricalEvidence(input);
  if (Number.isNaN(Date.parse(generatedAt))) throw new Error("Invalid report timestamp");
  return {
    version: 1,
    operation: OPERATION,
    mode,
    generatedAt: new Date(generatedAt).toISOString(),
    uid: result.uid,
    firestore: { readCollections: ["evidence", "languageItems"], writes: 0, deletes: 0 },
    evidenceScanned: input.evidence.length,
    languageItemsScanned: input.languageItems.length,
    alreadyLinkedEvidenceIds: result.alreadyLinkedEvidenceIds,
    proposals: result.proposals,
    unresolved: result.unresolved,
    counts: {
      alreadyLinked: result.alreadyLinkedEvidenceIds.length,
      proposed: result.proposals.length,
      unresolved: result.unresolved.length,
    },
    manifest: {
      provided: input.manifest !== undefined,
      entries: input.manifest ? Object.keys(input.manifest.links).length : 0,
    },
    fingerprint: result.fingerprint,
  };
}

export async function writeLocalReport(path: string, report: ReconciliationReport): Promise<void> {
  const safePath = validatePathArgument(path, "output path");
  if (!safePath.toLocaleLowerCase().endsWith(".json")) throw new Error("Output path must end in .json");
  await writeFile(safePath, `${JSON.stringify(report, null, 2)}\n`, { encoding: "utf8", flag: "w" });
}

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<ReconciliationReport | null> {
  const options = parseCliArguments(argv);
  if (options.help) return null;
  const uid = configuredUid();
  const manifest = options.manifestPath
    ? await readReviewedManifest(options.manifestPath, uid)
    : undefined;
  const { getFirebaseAdminDb } = await import("../src/lib/firebase/admin");
  const scanned = await scanConfiguredUser(getFirebaseAdminDb(), uid);
  const report = createReconciliationReport(
    { uid, ...scanned, ...(manifest === undefined ? {} : { manifest }) },
    options.apply ? "apply-report" : "dry-run",
  );
  if (options.apply) {
    if (options.manifestPath && resolve(options.outputPath) === resolve(options.manifestPath)) {
      throw new Error("--output cannot overwrite the reviewed manifest");
    }
    await writeLocalReport(options.outputPath, report);
  }
  return report;
}

function safeErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : "Reconciliation failed";
  if (/credential|private\s*key|secret|token|password|authorization|bearer|client[_ -]?email|api[_ -]?key/i.test(message)) {
    return "Admin read failed; sensitive details were redacted";
  }
  return message.slice(0, 300);
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return resolve(entry) === resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMainModule()) {
  void runCli()
    .then((report) => {
      if (report) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      else process.stdout.write(`${USAGE}\n`);
    })
    .catch((error: unknown) => {
      process.exitCode = 1;
      process.stderr.write(`${JSON.stringify({ error: "reconciliation_failed", message: safeErrorMessage(error) })}\n`);
    });
}
