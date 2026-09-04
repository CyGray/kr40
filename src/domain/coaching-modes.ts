import type { StrandKey } from "./types";

/**
 * Read-model contracts for live coaching modes.
 *
 * These helpers intentionally accept observable/domain facts and return
 * bounded instructions. They never assign mastery, readiness, or progress;
 * those values remain projections of the evidence ledger.
 */

export const KOREAN_EXPOSURE_PRESETS = [10, 20, 35, 50, 75, "korean-first"] as const;
export type KoreanExposurePreference = (typeof KOREAN_EXPOSURE_PRESETS)[number];

export type CoachingRegister = "haeyo" | "formal" | "plain";

export type CoachingEnvelopeInput = {
  preferredRegister?: CoachingRegister;
  safeWithoutGloss?: readonly string[];
  safeWithContext?: readonly string[];
  newItemsPerTurn?: number;
  targetKoreanRatio?: number;
  romanization?: boolean;
  retrievalFirst?: boolean;
  showAnswerBeforeAttempt?: boolean;
  exposurePreference?: KoreanExposurePreference | string | number;
  supportedKorean?: readonly string[];
};

export type CoachingEnvelope = {
  preferredRegister: CoachingRegister;
  safeWithoutGloss: string[];
  safeWithContext: string[];
  newItemsPerTurn: number;
  targetKoreanRatio: number;
  romanization: false;
  retrievalFirst: true;
  showAnswerBeforeAttempt: false;
  exposurePreference: KoreanExposurePreference;
  preferenceSource: "user" | "adaptive-default";
};

const DEFAULT_EXPOSURE: KoreanExposurePreference = 20;
const DEFAULT_MAX_SAFE_ITEMS = 32;
const MAX_ITEM_TEXT_LENGTH = 120;

function boundedNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function boundedInteger(value: unknown, fallback: number, min: number, max: number): number {
  return Math.round(boundedNumber(value, fallback, min, max));
}

function cleanTextList(value: unknown, limit = DEFAULT_MAX_SAFE_ITEMS): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const text = entry.trim().slice(0, MAX_ITEM_TEXT_LENGTH);
    if (!text || seen.has(text)) continue;
    seen.add(text);
    result.push(text);
    if (result.length >= limit) break;
  }
  return result;
}

/** Convert user-facing settings and stored legacy values to one safe preset. */
export function normalizeKoreanExposurePreference(
  value: unknown,
  fallback: KoreanExposurePreference = DEFAULT_EXPOSURE,
): KoreanExposurePreference {
  if (value === "korean-first" || value === "korean_first" || value === "Korean-first") return "korean-first";
  if (typeof value === "number" && Number.isFinite(value)) {
    const rounded = Math.round(value);
    return KOREAN_EXPOSURE_PRESETS.includes(rounded as KoreanExposurePreference)
      ? rounded as KoreanExposurePreference
      : fallback;
  }
  if (typeof value === "string") {
    const cleaned = value.trim().toLocaleLowerCase().replace(/\s+/g, "");
    if (cleaned === "korean-first" || cleaned === "korean_first") return "korean-first";
    const percent = Number.parseInt(cleaned.replace(/%$/, ""), 10);
    if (Number.isFinite(percent) && KOREAN_EXPOSURE_PRESETS.includes(percent as KoreanExposurePreference)) {
      return percent as KoreanExposurePreference;
    }
  }
  return fallback;
}

export function koreanRatioForExposure(preference: KoreanExposurePreference): number {
  return preference === "korean-first" ? 1 : preference / 100;
}

/**
 * Keep only language that the evidence-derived read model has made safe to
 * reuse. A string is not considered safe merely because it is beginner-level.
 */
export function supportedKoreanFromEvidence(
  values: readonly string[] | undefined,
  limit = DEFAULT_MAX_SAFE_ITEMS,
): string[] {
  return cleanTextList(values, Math.max(1, Math.min(DEFAULT_MAX_SAFE_ITEMS, Math.round(limit))));
}

/**
 * Build the compact coaching envelope returned to a live coach. Explicit user
 * exposure always wins over an adaptive recommendation supplied by the server.
 */
export function recommendCoachingEnvelope(
  input: CoachingEnvelopeInput = {},
  userPreference?: KoreanExposurePreference | string | number,
): CoachingEnvelope {
  const hasUserPreference = userPreference !== undefined || input.exposurePreference !== undefined;
  const exposurePreference = normalizeKoreanExposurePreference(
    userPreference ?? input.exposurePreference,
  );
  const supported = supportedKoreanFromEvidence(input.supportedKorean);
  const safeWithoutGloss = cleanTextList(input.safeWithoutGloss ?? supported);
  const safeWithContext = cleanTextList(input.safeWithContext ?? supported);
  return {
    preferredRegister: input.preferredRegister ?? "haeyo",
    safeWithoutGloss,
    safeWithContext,
    newItemsPerTurn: boundedInteger(input.newItemsPerTurn, 1, 0, 2),
    targetKoreanRatio: koreanRatioForExposure(exposurePreference),
    // These defaults are non-negotiable coaching safety rules.
    romanization: false,
    retrievalFirst: true,
    showAnswerBeforeAttempt: false,
    exposurePreference,
    preferenceSource: hasUserPreference ? "user" : "adaptive-default",
  };
}

export type FragileItemView = {
  itemId: string;
  reason: string;
  latestFailure?: string;
  lastSuccessfulContext?: string;
  recommendedContext?: string;
};

export type ScenarioBundleCandidate = {
  itemId: string;
  scenarioId?: string;
  scenarioTitle?: string;
  scenarioTags?: readonly string[];
  reason?: string;
  strand?: StrandKey;
  due?: boolean;
  fragile?: boolean;
  estimatedDurationMinutes?: number;
  missionRelevance?: number;
  importance?: number;
};

export type ScenarioBundle = {
  id: string;
  title: string;
  itemIds: string[];
  reason: string;
  /** Alias retained for clients that use the UI wording. */
  why: string;
  estimatedDurationMinutes: number;
  strand: StrandKey;
  missionRelevance: number;
};

export type ScenarioBundleOptions = {
  maxBundles?: number;
  maxItemsPerBundle?: number;
};

function stableText(value: string): string {
  return value.trim().toLocaleLowerCase().replace(/\s+/g, " ");
}

function titleFromScenarioKey(key: string): string {
  const title = key
    .replace(/^(id|tag):/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase())
    .trim();
  return title || "Mission scenario";
}

function bundleKey(candidate: ScenarioBundleCandidate): string {
  if (candidate.scenarioId?.trim()) return `id:${stableText(candidate.scenarioId)}`;
  if (candidate.scenarioTitle?.trim()) return `title:${stableText(candidate.scenarioTitle)}`;
  const tag = candidate.scenarioTags?.find((value) => typeof value === "string" && value.trim());
  return tag ? `tag:${stableText(tag)}` : "mission:general";
}

function bundleStrand(candidates: readonly ScenarioBundleCandidate[]): StrandKey {
  const counts = new Map<StrandKey, number>();
  for (const candidate of candidates) {
    if (!candidate.strand) continue;
    counts.set(candidate.strand, (counts.get(candidate.strand) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([leftKey, leftCount], [rightKey, rightCount]) => rightCount - leftCount || leftKey.localeCompare(rightKey))[0]?.[0]
    ?? "output";
}

function candidatePriority(candidate: ScenarioBundleCandidate): number {
  return (candidate.fragile ? 4 : 0)
    + (candidate.due ? 2 : 0)
    + boundedNumber(candidate.missionRelevance, 0, 0, 1)
    + boundedNumber(candidate.importance, 0, 0, 1);
}

/**
 * Cluster due and fragile evidence into short, coherent mission scenarios.
 * Items without either signal are omitted so this read model cannot become a
 * second generic inventory or introduce arbitrary AI rankings.
 */
export function buildScenarioBundles(
  candidates: readonly ScenarioBundleCandidate[],
  options: ScenarioBundleOptions = {},
): ScenarioBundle[] {
  const maxBundles = boundedInteger(options.maxBundles, 6, 1, 12);
  const maxItems = boundedInteger(options.maxItemsPerBundle, 8, 1, 12);
  const groups = new Map<string, ScenarioBundleCandidate[]>();

  for (const candidate of candidates) {
    const itemId = candidate.itemId.trim();
    if (!itemId || (!candidate.due && !candidate.fragile)) continue;
    const key = bundleKey(candidate);
    const group = groups.get(key) ?? [];
    if (!group.some((entry) => entry.itemId === itemId)) group.push({ ...candidate, itemId });
    groups.set(key, group);
  }

  return [...groups.entries()]
    .sort(([leftKey, left], [rightKey, right]) => {
      const leftPriority = Math.max(...left.map(candidatePriority), 0);
      const rightPriority = Math.max(...right.map(candidatePriority), 0);
      return rightPriority - leftPriority || leftKey.localeCompare(rightKey);
    })
    .slice(0, maxBundles)
    .map(([key, group]) => {
      const ordered = [...group]
        .sort((left, right) => candidatePriority(right) - candidatePriority(left) || left.itemId.localeCompare(right.itemId))
        .slice(0, maxItems);
      const dueCount = ordered.filter((candidate) => candidate.due).length;
      const fragileCount = ordered.filter((candidate) => candidate.fragile).length;
      const reasons = [...new Set(ordered.map((candidate) => candidate.reason?.trim()).filter(Boolean))].slice(0, 3) as string[];
      const reason = reasons.join("; ")
        || (dueCount && fragileCount
          ? "Due and fragile under conversational load."
          : fragileCount
            ? "Known language that needs a harder context."
            : "Due for evidence-based retrieval.");
      const providedDuration = ordered
        .map((candidate) => candidate.estimatedDurationMinutes)
        .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
      const estimatedDurationMinutes = providedDuration.length
        ? boundedInteger(providedDuration.reduce((total, value) => total + value, 0) / providedDuration.length, 8, 3, 20)
        : boundedInteger(6 + ordered.length * 2, 8, 3, 20);
      const titleCandidate = ordered.find((candidate) => candidate.scenarioTitle?.trim())?.scenarioTitle?.trim();
      const relevance = ordered.reduce((total, candidate) => total + boundedNumber(candidate.missionRelevance, 0, 0, 1), 0) / Math.max(1, ordered.length);
      return {
        id: `scenario-bundle-${key.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "") || "general"}`,
        title: titleCandidate || titleFromScenarioKey(key),
        itemIds: ordered.map((candidate) => candidate.itemId),
        reason,
        why: reason,
        estimatedDurationMinutes,
        strand: bundleStrand(ordered),
        missionRelevance: Math.round(relevance * 100) / 100,
      };
    });
}

export type FluencySprintRound = {
  label: "4" | "3" | "2";
  durationMinutes: number;
  instruction: string;
};

export type FluencySprintMetricKey =
  | "durationSec"
  | "responseLatencyMs"
  | "koreanRatio"
  | "englishEscapes"
  | "selfCorrections"
  | "successfulRepairs"
  | "successfulReuse"
  | "clauses"
  | "productiveItemsObserved";

export type FluencySprintMetrics = {
  durationSec?: number;
  responseLatencyMs?: number;
  koreanRatio?: number;
  englishEscapes?: number;
  selfCorrections?: number;
  successfulRepairs?: number;
  successfulReuse?: number;
  clauses?: number;
  productiveItemsObserved?: number;
};

export type FluencySprint = {
  id: string;
  title: string;
  strand: "fluency";
  targetItemIds: string[];
  rounds: FluencySprintRound[];
  estimatedDurationMinutes: number;
  metricSchema: readonly FluencySprintMetricKey[];
  instruction: string;
};

export const FLUENCY_SPRINT_METRIC_SCHEMA: readonly FluencySprintMetricKey[] = [
  "durationSec",
  "responseLatencyMs",
  "koreanRatio",
  "englishEscapes",
  "selfCorrections",
  "successfulRepairs",
  "successfulReuse",
  "clauses",
  "productiveItemsObserved",
];

export function createFluencySprint(
  targetItemIds: readonly string[] = [],
  options: { id?: string; title?: string } = {},
): FluencySprint {
  const itemIds = cleanTextList(targetItemIds, 12);
  return {
    id: options.id?.trim() || "fluency-sprint-4-3-2",
    title: options.title?.trim() || "Fluency Sprint · 4 / 3 / 2",
    strand: "fluency",
    targetItemIds: itemIds,
    rounds: [
      { label: "4", durationMinutes: 4, instruction: "Tell the story with room to breathe; keep the meaning moving." },
      { label: "3", durationMinutes: 3, instruction: "Retell the same story in less time; keep the key items." },
      { label: "2", durationMinutes: 2, instruction: "Retell once more at pace; prioritize automatic retrieval over new grammar." },
    ],
    estimatedDurationMinutes: 12,
    metricSchema: FLUENCY_SPRINT_METRIC_SCHEMA,
    instruction: "Reuse familiar language. Measure speed and resilience, not new content.",
  };
}

const FLUENCY_NON_NEGATIVE_KEYS: readonly (keyof FluencySprintMetrics)[] = [
  "durationSec",
  "responseLatencyMs",
  "englishEscapes",
  "selfCorrections",
  "successfulRepairs",
  "successfulReuse",
  "clauses",
  "productiveItemsObserved",
];

/** Sanitize observable sprint metrics before a client renders them. */
export function normalizeFluencySprintMetrics(value: unknown): FluencySprintMetrics {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const result: FluencySprintMetrics = {};
  for (const key of FLUENCY_NON_NEGATIVE_KEYS) {
    if (typeof source[key] === "number" && Number.isFinite(source[key])) {
      result[key] = Math.min(86_400, Math.max(0, Math.round(source[key] as number))) as never;
    }
  }
  if (typeof source.koreanRatio === "number" && Number.isFinite(source.koreanRatio)) {
    result.koreanRatio = Math.min(1, Math.max(0, source.koreanRatio));
  }
  return result;
}

export type ListeningStepId = "first_listen" | "gist" | "replay" | "detail" | "transcript_reveal" | "shadowing";

export type ListeningDrillStep = {
  id: ListeningStepId;
  label: string;
  required: boolean;
  locked?: boolean;
};

export type ListeningDrill = {
  id: string;
  title: string;
  targetItemIds: string[];
  knownItemIds: string[];
  fragileItemIds: string[];
  newItemIds: string[];
  knownLanguageRatio: number;
  mostlyKnown: boolean;
  maxNewItems: 2;
  transcriptAvailable: boolean;
  transcript?: string;
  transcriptState: "gated" | "revealed";
  steps: ListeningDrillStep[];
  shadowingAvailable: boolean;
};

export type ListeningDrillInput = {
  id: string;
  title: string;
  knownItemIds?: readonly string[];
  fragileItemIds?: readonly string[];
  newItemIds?: readonly string[];
  transcript?: string;
  transcriptVisible?: boolean;
  shadowingAvailable?: boolean;
};

export const LISTENING_DRILL_SEQUENCE: readonly ListeningDrillStep[] = [
  { id: "first_listen", label: "First listen", required: true },
  { id: "gist", label: "Gist question", required: true },
  { id: "replay", label: "Optional replay", required: false },
  { id: "detail", label: "Detail question", required: true },
  { id: "transcript_reveal", label: "Transcript after attempt", required: true, locked: true },
  { id: "shadowing", label: "Optional shadowing", required: false },
];

/**
 * Construct a listening drill whose language is primarily known. New items
 * are capped at two and are omitted when there is not enough known language
 * to keep the activity comprehensible.
 */
export function buildListeningDrill(input: ListeningDrillInput): ListeningDrill {
  const knownItemIds = cleanTextList(input.knownItemIds, 24);
  const fragileItemIds = cleanTextList(input.fragileItemIds, 6).filter((itemId) => !knownItemIds.includes(itemId));
  const requestedNew = cleanTextList(input.newItemIds, 2).filter((itemId) => !knownItemIds.includes(itemId) && !fragileItemIds.includes(itemId));
  const newItemIds = knownItemIds.length >= 3 ? requestedNew.slice(0, 2) : [];
  const targetItemIds = [...knownItemIds, ...fragileItemIds, ...newItemIds].slice(0, 32);
  const knownLanguageRatio = targetItemIds.length
    ? (knownItemIds.length + fragileItemIds.length) / targetItemIds.length
    : 0;
  const transcriptAvailable = typeof input.transcript === "string" && input.transcript.trim().length > 0;
  const revealed = Boolean(input.transcriptVisible && transcriptAvailable);
  return {
    id: input.id.trim() || "listening-drill",
    title: input.title.trim() || "Known-language listening drill",
    targetItemIds,
    knownItemIds,
    fragileItemIds,
    newItemIds,
    knownLanguageRatio: Math.round(knownLanguageRatio * 100) / 100,
    // Four-Strands listening can tolerate a small amount of stretch while
    // remaining primarily familiar; fragile evidence is counted as known
    // language because it is already supported, just not stable under load.
    mostlyKnown: targetItemIds.length > 0 && knownLanguageRatio >= 0.7,
    maxNewItems: 2,
    transcriptAvailable,
    ...(revealed && input.transcript ? { transcript: input.transcript.trim().slice(0, 8_000) } : {}),
    transcriptState: revealed ? "revealed" : "gated",
    steps: LISTENING_DRILL_SEQUENCE.map((step) => ({
      ...step,
      locked: step.id === "transcript_reveal" ? !revealed : step.locked,
    })),
    shadowingAvailable: input.shadowingAvailable !== false,
  };
}

export type ListeningAttemptMetrics = {
  firstListenGistCorrect?: boolean;
  detailCorrect?: boolean;
  replayCount?: number;
  recognizedItemIds?: string[];
  repairRequested?: boolean;
  shadowingCompleted?: boolean;
  shadowingAccuracy?: number;
};

export function normalizeListeningAttemptMetrics(value: unknown): ListeningAttemptMetrics {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const source = value as Record<string, unknown>;
  const result: ListeningAttemptMetrics = {};
  if (typeof source.firstListenGistCorrect === "boolean") result.firstListenGistCorrect = source.firstListenGistCorrect;
  if (typeof source.detailCorrect === "boolean") result.detailCorrect = source.detailCorrect;
  if (typeof source.replayCount === "number" && Number.isFinite(source.replayCount)) result.replayCount = boundedInteger(source.replayCount, 0, 0, 20);
  if (typeof source.repairRequested === "boolean") result.repairRequested = source.repairRequested;
  if (typeof source.shadowingCompleted === "boolean") result.shadowingCompleted = source.shadowingCompleted;
  if (typeof source.shadowingAccuracy === "number" && Number.isFinite(source.shadowingAccuracy)) result.shadowingAccuracy = boundedNumber(source.shadowingAccuracy, 0, 0, 1);
  const recognized = cleanTextList(source.recognizedItemIds, 32);
  if (recognized.length) result.recognizedItemIds = recognized;
  return result;
}

export type CoachingSessionState = "active" | "paused" | "finished" | "interrupted";

export type ActiveCoachingSessionView = {
  sessionId: string;
  startedAt: string;
  targetDurationSec: number;
  state: CoachingSessionState;
  phase?: string;
  focus?: string;
  goals?: string[];
  scenarioId?: string;
  /** Server snapshot, when available, is preferred for paused/finished state. */
  authoritativeElapsedSec?: number;
  authoritativeRemainingSec?: number;
};

export type CoachingCheckpointView = {
  noteId?: string;
  activity?: string;
  nextAction?: string;
  pendingItemIds?: string[];
  introducedItemIds?: string[];
  sessionId?: string;
  createdAt?: string;
};

export type CoachingSessionClock = {
  elapsedSec: number;
  remainingSec: number;
  progress: number;
  state: CoachingSessionState;
};

/** Derive a display clock from the server-owned start timestamp and duration. */
export function coachingSessionClock(
  session: ActiveCoachingSessionView,
  now = Date.now(),
): CoachingSessionClock {
  const targetDurationSec = boundedInteger(session.targetDurationSec, 0, 0, 86_400);
  const serverElapsed = boundedInteger(session.authoritativeElapsedSec, -1, 0, targetDurationSec);
  const parsedStart = Date.parse(session.startedAt);
  const liveElapsed = Number.isFinite(parsedStart)
    ? boundedInteger((now - parsedStart) / 1_000, 0, 0, targetDurationSec)
    : 0;
  const elapsedSec = serverElapsed >= 0
    ? serverElapsed
    : session.state === "paused" || session.state === "finished" || session.state === "interrupted"
      ? 0
      : liveElapsed;
  const remainingFromServer = boundedInteger(session.authoritativeRemainingSec, -1, 0, targetDurationSec);
  const remainingSec = remainingFromServer >= 0
    ? remainingFromServer
    : Math.max(0, targetDurationSec - elapsedSec);
  return {
    elapsedSec,
    remainingSec,
    progress: targetDurationSec ? Math.min(1, Math.max(0, elapsedSec / targetDurationSec)) : 0,
    state: session.state,
  };
}

export function formatCoachingClock(seconds: number): string {
  const safe = boundedInteger(seconds, 0, 0, 86_400);
  const minutes = Math.floor(safe / 60);
  const remainder = safe % 60;
  return `${String(minutes).padStart(2, "0")}:${String(remainder).padStart(2, "0")}`;
}

export type CoachingSessionPlanSegment = {
  startSec: number;
  endSec: number;
  label: string;
  strand: StrandKey;
  instruction: string;
};

export type CoachingSessionPlan = {
  targetDurationSec: number;
  adaptive: true;
  segments: CoachingSessionPlanSegment[];
  adjustmentRule: string;
};

export type CoachingSessionPlanInput = {
  targetDurationSec: number;
  focus?: string;
  dueCount?: number;
  fragileCount?: number;
  listeningAvailable?: boolean;
};

export type CoachingSessionStrandBreakdown = {
  sessionId: string;
  strandSeconds: Partial<Record<StrandKey, number>>;
};

/**
 * Build a compact starting route for a live coaching session. The route is a
 * deterministic recommendation: evidence observed during the session may
 * move time between segments, while the server remains authoritative for
 * duration and accounting.
 */
export function buildCoachingSessionPlan(input: CoachingSessionPlanInput): CoachingSessionPlan {
  const targetDurationSec = boundedInteger(input.targetDurationSec, 3_600, 60, 86_400);
  const pressure = Math.min(2, Math.max(0, (input.dueCount ?? 0) > 0 ? 1 : 0) + ((input.fragileCount ?? 0) > 0 ? 1 : 0));
  const listeningAvailable = input.listeningAvailable !== false;
  const templates: Array<Omit<CoachingSessionPlanSegment, "startSec" | "endSec"> & { weight: number }> = [
    {
      label: "Cold retrieval",
      strand: "output",
      instruction: input.focus ? `Start with an unprepared turn on ${input.focus}.` : "Start with an unprepared turn; do not study first.",
      weight: 7 + pressure,
    },
    {
      label: "Spontaneous narration",
      strand: "output",
      instruction: "Keep meaning moving; capture gaps and repairs without stopping the conversation.",
      weight: 20 + pressure * 3,
    },
    {
      label: "Productive reuse",
      strand: "study",
      instruction: "Recycle one high-value chunk or grammar frame inside a new sentence.",
      weight: 10,
    },
    {
      label: "Listening",
      strand: "input",
      instruction: listeningAvailable ? "Listen for gist, then detail; reveal the transcript only after an attempt." : "Use known-language shadowing while a listening drill is unavailable.",
      weight: listeningAvailable ? 10 : 6,
    },
    {
      label: "Fluency sprint",
      strand: "fluency",
      instruction: "Repeat familiar language with progressively less time: 4 / 3 / 2.",
      weight: 8,
    },
    {
      label: "Final free-production challenge",
      strand: "output",
      instruction: "Close with one free turn and a bounded checkpoint note.",
      weight: 5,
    },
  ];
  const totalWeight = templates.reduce((total, template) => total + template.weight, 0);
  const rawDurations = templates.map((template) => targetDurationSec * template.weight / totalWeight);
  const durations = rawDurations.map((value) => Math.max(1, Math.floor(value)));
  let remainder = targetDurationSec - durations.reduce((total, value) => total + value, 0);
  for (let index = 0; remainder > 0; index = (index + 1) % durations.length, remainder -= 1) durations[index] += 1;
  // Very short sessions still need a coherent route; merge no segments, but
  // keep every end boundary monotonic and exactly reconcile the target.
  let cursor = 0;
  const segments = templates.map((template, index) => {
    const startSec = cursor;
    const endSec = index === templates.length - 1 ? targetDurationSec : cursor + durations[index];
    cursor = endSec;
    return {
      startSec,
      endSec,
      label: template.label,
      strand: template.strand,
      instruction: template.instruction,
    };
  });
  return {
    targetDurationSec,
    adaptive: true,
    segments,
    adjustmentRule: "Advance when the target is stable; spend the next segment where observable breakdown or repair evidence appears.",
  };
}

export type CoachingReadModels = {
  coachingEnvelope?: CoachingEnvelope;
  fragileItems?: FragileItemView[];
  scenarioBundles?: ScenarioBundle[];
  fluencySprint?: FluencySprint;
  fluencyMetrics?: FluencySprintMetrics;
  listeningDrills?: ListeningDrill[];
  listeningAttempts?: ListeningAttemptMetrics[];
  activeSession?: ActiveCoachingSessionView | null;
  koreanExposurePreference?: KoreanExposurePreference;
  activeCheckpoint?: CoachingCheckpointView | null;
  sessionStrandBreakdowns?: CoachingSessionStrandBreakdown[];
};

function recordValue(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function stringValue(value: unknown, fallback = ""): string {
  return typeof value === "string" && value.trim() ? value.trim() : fallback;
}

function stringArray(value: unknown, limit = 32): string[] {
  return cleanTextList(value, limit);
}

function strandValue(value: unknown): StrandKey | undefined {
  return value === "input" || value === "study" || value === "output" || value === "fluency" ? value : undefined;
}

/**
 * Parse optional coaching read models from a workspace response. Historical
 * workspaces simply return an empty object; every field is bounded before it
 * reaches a component. Transcript text is retained only for an explicitly
 * revealed drill.
 */
export function coachingReadModelsFromUnknown(value: unknown): CoachingReadModels {
  const root = recordValue(value);
  // During rollout, deployments may place the packet at workspace root,
  // snapshot root, or a dedicated coaching/readModels envelope. Merge those
  // locations with the most specific packet last so old workspaces remain
  // readable while Terra can migrate the response shape incrementally.
  const snapshot = recordValue(root.snapshot);
  const source = {
    ...snapshot,
    ...root,
    ...recordValue(root.coaching),
    ...recordValue(root.coachingModes),
    ...recordValue(root.readModels),
  };
  const result: CoachingReadModels = {};

  const rawEnvelope = recordValue(source.coachingEnvelope ?? root.coachingEnvelope ?? source.envelope);
  const preferenceValue = source.koreanExposurePreference ?? root.koreanExposurePreference ?? rawEnvelope.exposurePreference;
  if (Object.keys(rawEnvelope).length || preferenceValue !== undefined) {
    const preference = normalizeKoreanExposurePreference(preferenceValue);
    result.koreanExposurePreference = preference;
    result.coachingEnvelope = recommendCoachingEnvelope({
      ...rawEnvelope,
      supportedKorean: stringArray(rawEnvelope.supportedKorean ?? rawEnvelope.safeWithoutGloss),
    }, preference);
  }

  const rawFragileItems = source.fragileItems ?? root.fragileItems;
  const fragileItems = Array.isArray(rawFragileItems)
    ? (rawFragileItems as unknown[]).flatMap((entry: unknown) => {
      const item = recordValue(entry);
      const itemId = stringValue(item.itemId ?? item.id);
      if (!itemId) return [];
      return [{
        itemId,
        reason: stringValue(item.reason, "Evidence-derived breakdown under load."),
        ...(stringValue(item.latestFailure) ? { latestFailure: stringValue(item.latestFailure) } : {}),
        ...(stringValue(item.lastSuccessfulContext) ? { lastSuccessfulContext: stringValue(item.lastSuccessfulContext) } : {}),
        ...(stringValue(item.recommendedContext) ? { recommendedContext: stringValue(item.recommendedContext) } : {}),
      }];
    }).slice(0, 24)
    : [];
  if (fragileItems.length || Array.isArray(rawFragileItems)) result.fragileItems = fragileItems;

  const rawScenarioBundles = source.scenarioBundles ?? root.scenarioBundles;
  const scenarioBundles = Array.isArray(rawScenarioBundles)
    ? (rawScenarioBundles as unknown[]).flatMap((entry: unknown) => {
      const bundle = recordValue(entry);
      const id = stringValue(bundle.id);
      const itemIds = stringArray(bundle.itemIds ?? bundle.targetedItemIds, 12);
      if (!id || !itemIds.length) return [];
      const strand = strandValue(bundle.strand) ?? "output";
      const estimated = boundedInteger(bundle.estimatedDurationMinutes ?? bundle.estimatedMinutes, 8, 3, 20);
      const relevance = boundedNumber(bundle.missionRelevance, 0, 0, 1);
      const reason = stringValue(bundle.reason ?? bundle.why, "Evidence-derived scenario bundle.");
      return [{
        id,
        title: stringValue(bundle.title, "Mission scenario"),
        itemIds,
        reason,
        why: reason,
        estimatedDurationMinutes: estimated,
        strand,
        missionRelevance: Math.round(relevance * 100) / 100,
      }];
    }).slice(0, 12)
    : [];
  if (scenarioBundles.length || Array.isArray(rawScenarioBundles)) result.scenarioBundles = scenarioBundles;

  const rawSprint = recordValue(source.fluencySprint ?? root.fluencySprint);
  if (Object.keys(rawSprint).length) {
    const sprintOptions: { id?: string; title?: string } = {};
    const sprintId = stringValue(rawSprint.id);
    const sprintTitle = stringValue(rawSprint.title);
    if (sprintId) sprintOptions.id = sprintId;
    if (sprintTitle) sprintOptions.title = sprintTitle;
    const fallback = createFluencySprint(stringArray(rawSprint.targetItemIds, 12), sprintOptions);
    const rounds = Array.isArray(rawSprint.rounds)
      ? (rawSprint.rounds as unknown[]).flatMap((entry: unknown) => {
        const round = recordValue(entry);
        const label: FluencySprintRound["label"] | undefined = round.label === "4" || round.label === "3" || round.label === "2" ? round.label : undefined;
        if (!label) return [];
        return [{
          label,
          durationMinutes: boundedInteger(round.durationMinutes, Number(label), 1, 10),
          instruction: stringValue(round.instruction, "Retell familiar language with less time."),
        }];
      }).slice(0, 3)
      : [];
    result.fluencySprint = rounds.length === 3 ? { ...fallback, rounds } : fallback;
  }
  const rawFluencyMetrics = source.fluencyMetrics ?? root.fluencyMetrics;
  if (rawFluencyMetrics !== undefined) result.fluencyMetrics = normalizeFluencySprintMetrics(rawFluencyMetrics);

  const rawDrills = source.listeningDrills ?? root.listeningDrills;
  if (Array.isArray(rawDrills)) {
    result.listeningDrills = rawDrills.flatMap((entry) => {
      const drill = recordValue(entry);
      const id = stringValue(drill.id);
      if (!id) return [];
      const transcriptVisible = drill.transcriptState === "revealed" || drill.transcriptVisible === true;
      return [buildListeningDrill({
        id,
        title: stringValue(drill.title, "Known-language listening drill"),
        knownItemIds: stringArray(drill.knownItemIds, 24),
        fragileItemIds: stringArray(drill.fragileItemIds, 6),
        newItemIds: stringArray(drill.newItemIds, 2),
        ...(stringValue(drill.transcript) ? { transcript: stringValue(drill.transcript) } : {}),
        transcriptVisible,
        shadowingAvailable: drill.shadowingAvailable !== false,
      })];
    }).slice(0, 8);
  }
  const rawAttempts = source.listeningAttempts ?? root.listeningAttempts;
  if (Array.isArray(rawAttempts)) result.listeningAttempts = rawAttempts.slice(0, 24).map(normalizeListeningAttemptMetrics);

  const rawSession = recordValue(source.activeSession ?? root.activeSession);
  if (Object.keys(rawSession).length) {
    const state = rawSession.state === "paused" || rawSession.state === "finished" || rawSession.state === "interrupted" ? rawSession.state : "active";
    const sessionId = stringValue(rawSession.sessionId ?? rawSession.id);
    const startedAt = stringValue(rawSession.startedAt ?? rawSession.startTime);
    if (sessionId && startedAt) {
      result.activeSession = {
        sessionId,
        startedAt,
        targetDurationSec: boundedInteger(rawSession.targetDurationSec ?? rawSession.targetDuration, 3_600, 0, 86_400),
        state,
        ...(stringValue(rawSession.phase) ? { phase: stringValue(rawSession.phase) } : {}),
        ...(stringValue(rawSession.focus) ? { focus: stringValue(rawSession.focus) } : {}),
        ...(stringArray(rawSession.goals, 8).length ? { goals: stringArray(rawSession.goals, 8) } : {}),
        ...(stringValue(rawSession.scenarioId) ? { scenarioId: stringValue(rawSession.scenarioId) } : {}),
        ...(typeof rawSession.elapsedSec === "number" ? { authoritativeElapsedSec: boundedInteger(rawSession.elapsedSec, 0, 0, 86_400) } : {}),
        ...(typeof rawSession.remainingSec === "number" ? { authoritativeRemainingSec: boundedInteger(rawSession.remainingSec, 0, 0, 86_400) } : {}),
      };
    }
  } else if (source.activeSession === null || root.activeSession === null) {
    result.activeSession = null;
  }

  const rawCheckpoint = recordValue(source.activeCheckpoint ?? root.activeCheckpoint ?? recordValue(root.coaching).activeCheckpoint);
  if (Object.keys(rawCheckpoint).length) {
    const checkpoint = recordValue(rawCheckpoint.checkpoint ?? rawCheckpoint);
    result.activeCheckpoint = {
      ...(stringValue(rawCheckpoint.noteId ?? rawCheckpoint.id) ? { noteId: stringValue(rawCheckpoint.noteId ?? rawCheckpoint.id) } : {}),
      ...(stringValue(checkpoint.activity) ? { activity: stringValue(checkpoint.activity) } : {}),
      ...(stringValue(checkpoint.nextAction) ? { nextAction: stringValue(checkpoint.nextAction) } : {}),
      ...(stringArray(checkpoint.pendingItemIds, 24).length ? { pendingItemIds: stringArray(checkpoint.pendingItemIds, 24) } : {}),
      ...(stringArray(checkpoint.introducedItemIds, 24).length ? { introducedItemIds: stringArray(checkpoint.introducedItemIds, 24) } : {}),
      ...(stringValue(checkpoint.sessionId) ? { sessionId: stringValue(checkpoint.sessionId) } : {}),
      ...(stringValue(rawCheckpoint.createdAt) ? { createdAt: stringValue(rawCheckpoint.createdAt) } : {}),
    };
  } else if (source.activeCheckpoint === null || root.activeCheckpoint === null) {
    result.activeCheckpoint = null;
  }

  const rawBreakdowns = source.sessionStrandBreakdowns ?? root.sessionStrandBreakdowns;
  if (Array.isArray(rawBreakdowns)) {
    result.sessionStrandBreakdowns = rawBreakdowns.flatMap((entry) => {
      const breakdown = recordValue(entry);
      const sessionId = stringValue(breakdown.sessionId ?? breakdown.id);
      const rawSeconds = recordValue(breakdown.strandSeconds ?? breakdown.strandDurationSec);
      if (!sessionId) return [];
      const strandSeconds: Partial<Record<StrandKey, number>> = {};
      for (const strand of ["input", "study", "output", "fluency"] as const) {
        if (typeof rawSeconds[strand] === "number" && Number.isFinite(rawSeconds[strand])) strandSeconds[strand] = boundedInteger(rawSeconds[strand], 0, 0, 86_400);
      }
      return [{ sessionId, strandSeconds }];
    }).slice(0, 24);
  }

  return result;
}
