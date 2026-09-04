/**
 * Deterministic history/checkpoint projections.
 *
 * Checkpoints are read-model records. Durable evidence and sessions remain
 * canonical; this module only packages already-derived state for history
 * consumers and explains where each observed skill signal came from.
 */

import { STRAND_TARGET_MINUTES, FOUR_STRANDS } from "./constants";
import { deriveSkillRecords } from "./planner";
import { missionDayAt, toMissionDate } from "./mission";
import { projectSessionMinutes } from "./momentum";
import {
  ALL_SKILLS,
  EvidenceType,
  Skill,
  type DailyLog,
  type DerivedSkillRecord,
  type Evidence,
  type ISODate,
  type ISODateTime,
  type LearningItem,
  type LearningSession,
  type LearnerSummary,
  type MomentumSummary,
  type ProductiveCounts,
  type SkillKey,
  type SkillRecords,
  type SkillScores,
  type StrandMinutes,
} from "./types";

export type CheckpointEvidenceCategory =
  | "recognition"
  | "prompted-recall"
  | "spontaneous-production"
  | "listening-comprehension"
  | "fluency"
  | "repair";

export interface ProjectionSkillDiagnostic {
  skill: SkillKey;
  score: number | null;
  known: boolean;
  confidence: number;
  evidenceCount: number;
  sessionCount: number;
  successfulEvidenceCount: number;
  failedEvidenceCount: number;
  /** Stable, compact labels for evidence that contributed to this skill. */
  contributingEvidenceCategories: CheckpointEvidenceCategory[];
  /** Stable human-readable explanation; never used as a scoring input. */
  majorSignals: string[];
  /** Alias useful to clients that call these signal summaries. */
  signalSummary: string[];
}

export interface ProjectionDiagnostics {
  asOf?: ISODateTime;
  skills: Record<SkillKey, ProjectionSkillDiagnostic>;
}

export interface DailyCheckpointMetrics {
  sessionCount: number;
  evidenceCount: number;
  durationSec: number;
  learningMinutes: number;
  englishEscapes: number;
  repairAttempts: number;
  successfulRepairs: number;
  newItemsEncountered: number;
  productiveItemsObserved: number;
  comprehensionAttempts: number;
  comprehensionSuccesses: number;
  koreanRatio?: number;
  responseLatencyMs?: number;
  completed: boolean;
}

export interface DailyLearnerCheckpoint {
  date: ISODate;
  missionDay: number;
  readiness: number;
  readinessKnown: boolean;
  readinessConfidence: number;
  skills: SkillScores;
  skillRecords: SkillRecords;
  productiveCounts: ProductiveCounts;
  dueItems: number;
  dueItemIds: string[];
  momentum: MomentumSummary;
  minutes: StrandMinutes;
  /** Kept alongside `minutes` for parity with dailyLogs and easy adapters. */
  minutesByStrand: StrandMinutes;
  metrics: DailyCheckpointMetrics;
  diagnostics: ProjectionDiagnostics;
  createdAt: ISODateTime;
  updatedAt: ISODateTime;
  /** Starts at one; increments only when semantic projection changes. */
  revision: number;
  /** Explicitly finalized history cannot be rewritten. */
  finalized: boolean;
  /** Internal audit value; excludes revision/timestamps/finalized. */
  semanticFingerprint: string;
}

export type DailyCheckpoint = DailyLearnerCheckpoint;
export type LearnerCheckpoint = DailyLearnerCheckpoint;

export interface DailyCheckpointProjectionInput {
  date: ISODate;
  asOf: ISODateTime;
  summary: LearnerSummary;
  dailyLog?: Pick<DailyLog, "minutesByStrand" | "completed">;
  sessions?: readonly LearningSession[];
  evidence?: readonly Evidence[];
  items?: readonly LearningItem[];
  minutes?: StrandMinutes;
  metrics?: Partial<DailyCheckpointMetrics>;
  diagnostics?: ProjectionDiagnostics;
  createdAt?: ISODateTime;
  updatedAt?: ISODateTime;
  revision?: number;
  finalized?: boolean;
}

export interface ProjectionDiagnosticsInput {
  skillRecords?: SkillRecords;
  summary?: Pick<LearnerSummary, "skillRecords">;
  evidence?: readonly Evidence[];
  sessions?: readonly LearningSession[];
  items?: readonly LearningItem[];
  asOf?: ISODateTime;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function nonNegative(value: unknown): number {
  const number = finite(value);
  return number === undefined ? 0 : Math.max(0, number);
}

function rounded(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function zeroMinutes(): StrandMinutes {
  return { input: 0, study: 0, output: 0, fluency: 0 };
}

function copyMinutes(value: Partial<StrandMinutes> | undefined): StrandMinutes {
  return Object.fromEntries(
    FOUR_STRANDS.map((strand) => [strand, Math.max(0, Math.round(nonNegative(value?.[strand])))]),
  ) as unknown as StrandMinutes;
}

function minutesFromSessions(
  date: ISODate,
  sessions: readonly LearningSession[] | undefined,
): StrandMinutes {
  const minutes = zeroMinutes();
  for (const session of sessions ?? []) {
    if (safeMissionDate(session.startedAt) !== date) continue;
    const durationSec = nonNegative(session.metrics?.durationSec);
    const metrics = session.metrics as Record<string, unknown> | undefined;
    const breakdown = metrics?.strandSeconds;
    if (!breakdown || typeof breakdown !== "object" || Array.isArray(breakdown)) {
      minutes[session.strand ?? "output"] += projectSessionMinutes(durationSec);
      continue;
    }
    const seconds = Object.fromEntries(
      FOUR_STRANDS.map((strand) => {
        const value = (breakdown as Record<string, unknown>)[strand];
        return [strand, typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0];
      }),
    ) as unknown as StrandMinutes;
    const rawTotal = FOUR_STRANDS.reduce((sum, strand) => sum + seconds[strand], 0);
    if (rawTotal > durationSec && rawTotal > 0) {
      const scale = durationSec / rawTotal;
      for (const strand of FOUR_STRANDS) seconds[strand] *= scale;
    }
    for (const strand of FOUR_STRANDS) minutes[strand] += Math.floor(seconds[strand] / 60);
    let remainder = Math.max(0, projectSessionMinutes(durationSec) - FOUR_STRANDS.reduce((sum, strand) => sum + Math.floor(seconds[strand] / 60), 0));
    const preferred = session.strand ?? "output";
    const ranked = [...FOUR_STRANDS].sort((left, right) =>
      (left === preferred ? -1 : right === preferred ? 1 : 0) ||
      (seconds[right] % 60) - (seconds[left] % 60) || left.localeCompare(right));
    for (const strand of ranked) {
      if (remainder <= 0) break;
      minutes[strand] += 1;
      remainder -= 1;
    }
  }
  return minutes;
}

function safeMissionDate(value: string): string | undefined {
  try {
    return toMissionDate(value);
  } catch {
    return undefined;
  }
}

function itemHasTag(item: LearningItem | undefined, ...tags: string[]): boolean {
  if (!item) return false;
  const known = new Set(item.tags.map((tag) => tag.toLowerCase().trim()));
  return tags.some((tag) => known.has(tag));
}

function conferenceItem(item: LearningItem | undefined): boolean {
  return Boolean(
    item &&
      (item.conferenceRelevance >= 0.7 ||
        itemHasTag(item, "conference", "professor", "research", "academic", "iw-fcv")),
  );
}

function pronunciationEvidence(event: Evidence, item: LearningItem | undefined): boolean {
  return event.metadata?.pronunciation === true ||
    event.metadata?.pronunciationCompatible === true ||
    event.metadata?.pronunciationEvidence === true ||
    event.metadata?.observation === "pronunciation" ||
    event.metadata?.observation === "phonetic" ||
    itemHasTag(item, "pronunciation", "phonetic");
}

function categoriesForEvent(
  event: Evidence,
  item: LearningItem | undefined,
): Array<{ skill: SkillKey; category: CheckpointEvidenceCategory }> {
  switch (event.type) {
    case EvidenceType.RECOGNITION_SUCCESS:
    case EvidenceType.RECOGNITION_FAILURE:
      return [
        { skill: Skill.LISTENING, category: "recognition" },
        ...(item?.type === "chunk" || item?.type === "grammar"
          ? [{ skill: Skill.GRAMMAR_CHUNKS, category: "recognition" as const }]
          : event.skill === Skill.GRAMMAR_CHUNKS
            ? [{ skill: Skill.GRAMMAR_CHUNKS, category: "recognition" as const }]
            : []),
      ];
    case EvidenceType.PROMPTED_RECALL_SUCCESS:
    case EvidenceType.PROMPTED_RECALL_FAILURE:
      return item?.type === "grammar"
        ? [{ skill: Skill.GRAMMAR_CHUNKS, category: "prompted-recall" }]
        : item?.type === "chunk"
          ? [
              { skill: Skill.PRODUCTIVE_VOCABULARY, category: "prompted-recall" },
              { skill: Skill.GRAMMAR_CHUNKS, category: "prompted-recall" },
            ]
          : [{ skill: Skill.PRODUCTIVE_VOCABULARY, category: "prompted-recall" }];
    case EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS:
    case EvidenceType.PRODUCTION_ERROR:
      return [
        { skill: Skill.SPEAKING, category: "spontaneous-production" },
        ...(item?.type === "chunk" || item?.type === "lexeme"
          ? [{ skill: Skill.PRODUCTIVE_VOCABULARY, category: "spontaneous-production" as const }]
          : []),
        ...(item?.type === "chunk" || item?.type === "grammar"
          ? [{ skill: Skill.GRAMMAR_CHUNKS, category: "spontaneous-production" as const }]
          : []),
        ...(conferenceItem(item)
          ? [{ skill: Skill.CONFERENCE, category: "spontaneous-production" as const }]
          : []),
        ...(pronunciationEvidence(event, item)
          ? [{ skill: Skill.PRONUNCIATION, category: "spontaneous-production" as const }]
          : []),
      ];
    case EvidenceType.LISTENING_COMPREHENSION_SUCCESS:
    case EvidenceType.LISTENING_COMPREHENSION_FAILURE:
      return [
        { skill: Skill.LISTENING, category: "listening-comprehension" },
        ...(item?.type === "grammar"
          ? [{ skill: Skill.GRAMMAR_CHUNKS, category: "listening-comprehension" as const }]
          : []),
      ];
    case EvidenceType.FLUENCY_SUCCESS:
      return [
        { skill: Skill.AUTOMATICITY, category: "fluency" },
        { skill: Skill.SPEAKING, category: "fluency" },
        ...(pronunciationEvidence(event, item)
          ? [{ skill: Skill.PRONUNCIATION, category: "fluency" as const }]
          : []),
      ];
    case EvidenceType.REPAIR_SUCCESS:
    case EvidenceType.REPAIR_FAILURE:
      return [
        { skill: Skill.SPEAKING, category: "repair" },
        { skill: Skill.CONFERENCE, category: "repair" },
      ];
    case EvidenceType.ENCOUNTER:
      return [];
  }
}

function sessionCategories(session: LearningSession): Array<{ skill: SkillKey; category: string }> {
  const metrics = session.metrics;
  if (!metrics) return [];
  const categories: Array<{ skill: SkillKey; category: string }> = [];
  if (finite(metrics.koreanRatio) !== undefined) {
    categories.push({ skill: Skill.SPEAKING, category: "session:korean-ratio" });
    if (session.scenarioId || session.type === "conversation") {
      categories.push({ skill: Skill.CONFERENCE, category: "session:korean-ratio" });
    }
  }
  if (
    nonNegative(metrics.comprehensionAttempts) > 0 &&
    finite(metrics.comprehensionSuccesses) !== undefined
  ) {
    categories.push({ skill: Skill.LISTENING, category: "session:comprehension" });
  }
  if (finite(metrics.productiveItemsObserved) !== undefined) {
    categories.push({ skill: Skill.PRODUCTIVE_VOCABULARY, category: "session:productive-items" });
  }
  if (nonNegative(metrics.repairAttempts) > 0 && finite(metrics.successfulRepairs) !== undefined) {
    categories.push({ skill: Skill.SPEAKING, category: "session:repair" });
    categories.push({ skill: Skill.CONFERENCE, category: "session:repair" });
  }
  if (finite(metrics.responseLatencyMs) !== undefined) {
    categories.push({ skill: Skill.AUTOMATICITY, category: "session:response-latency" });
  }
  return categories;
}

function signalSummary(record: DerivedSkillRecord): string[] {
  if (!record.known && record.evidenceCount === 0 && record.sessionCount === 0) {
    return ["No evidence-backed signal yet."];
  }
  if (!record.known) {
    return ["Signal observed, but confidence remains insufficient."];
  }
  const result = [`${record.score ?? 0}/100 from ${record.evidenceCount + record.sessionCount} signal(s).`];
  if (record.successfulEvidenceCount > 0) {
    result.push(`${record.successfulEvidenceCount} successful evidence signal(s).`);
  }
  if (record.failedEvidenceCount > 0) {
    result.push(`${record.failedEvidenceCount} failed evidence signal(s).`);
  }
  if (record.sessionCount > 0) {
    result.push(`${record.sessionCount} session metric signal(s).`);
  }
  return result.slice(0, 4);
}

/** Explain observed skill signals without changing any score or readiness. */
export function deriveProjectionDiagnostics(input: ProjectionDiagnosticsInput): ProjectionDiagnostics {
  const items = input.items ?? [];
  const evidence = input.evidence ?? [];
  const sessions = input.sessions ?? [];
  const records = input.skillRecords ?? input.summary?.skillRecords ?? deriveSkillRecords({
    evidence,
    sessions,
    items,
  });
  const categories = new Map<SkillKey, Set<string>>(
    ALL_SKILLS.map((skill) => [skill, new Set<string>()]),
  );
  const itemMap = new Map(items.map((item) => [item.id, item]));
  for (const event of evidence) {
    for (const target of categoriesForEvent(event, event.itemId ? itemMap.get(event.itemId) : undefined)) {
      categories.get(target.skill)?.add(target.category);
    }
  }
  for (const session of sessions) {
    for (const target of sessionCategories(session)) categories.get(target.skill)?.add(target.category);
  }
  const skills = Object.fromEntries(
    ALL_SKILLS.map((skill) => {
      const record = records[skill];
      const contributingEvidenceCategories = [...(categories.get(skill) ?? new Set<string>())]
        .filter((value): value is CheckpointEvidenceCategory =>
          ["recognition", "prompted-recall", "spontaneous-production", "listening-comprehension", "fluency", "repair"]
            .includes(value),
        )
        .sort();
      const summary = signalSummary(record);
      return [skill, {
        skill,
        score: record.score,
        known: record.known,
        confidence: record.confidence,
        evidenceCount: record.evidenceCount,
        sessionCount: record.sessionCount,
        successfulEvidenceCount: record.successfulEvidenceCount,
        failedEvidenceCount: record.failedEvidenceCount,
        contributingEvidenceCategories,
        majorSignals: summary,
        signalSummary: summary,
      } satisfies ProjectionSkillDiagnostic];
    }),
  ) as Record<SkillKey, ProjectionSkillDiagnostic>;
  return {
    ...(input.asOf ? { asOf: input.asOf } : {}),
    skills,
  };
}

export const buildProjectionDiagnostics = deriveProjectionDiagnostics;
export const diagnoseProjection = deriveProjectionDiagnostics;

function sumMetric(
  sessions: readonly LearningSession[],
  field: keyof NonNullable<LearningSession["metrics"]>,
): number {
  return sessions.reduce((sum, session) => sum + nonNegative(session.metrics?.[field]), 0);
}

/** Aggregate only durable activity belonging to one mission-local date. */
export function deriveDailyCheckpointMetrics(input: {
  date: ISODate;
  minutes: StrandMinutes;
  sessions?: readonly LearningSession[];
  evidence?: readonly Evidence[];
  completed?: boolean;
}): DailyCheckpointMetrics {
  const sessions = (input.sessions ?? []).filter((session) => safeMissionDate(session.startedAt) === input.date);
  const evidence = (input.evidence ?? []).filter((event) => safeMissionDate(event.createdAt) === input.date);
  const ratios = sessions
    .map((session) => finite(session.metrics?.koreanRatio))
    .filter((value): value is number => value !== undefined);
  const latencies = sessions
    .map((session) => finite(session.metrics?.responseLatencyMs))
    .filter((value): value is number => value !== undefined);
  const durationSec = Math.round(sumMetric(sessions, "durationSec"));
  const learningMinutes = sessions.reduce(
    (sum, session) => sum + projectSessionMinutes(nonNegative(session.metrics?.durationSec)),
    0,
  );
  const completed = input.completed ?? FOUR_STRANDS.every(
    (strand) => input.minutes[strand] >= STRAND_TARGET_MINUTES[strand],
  );
  return {
    sessionCount: sessions.length,
    evidenceCount: evidence.length,
    durationSec,
    learningMinutes,
    englishEscapes: Math.round(sumMetric(sessions, "englishEscapes")),
    repairAttempts: Math.round(sumMetric(sessions, "repairAttempts")),
    successfulRepairs: Math.round(sumMetric(sessions, "successfulRepairs")),
    newItemsEncountered: Math.round(sumMetric(sessions, "newItemsEncountered")),
    productiveItemsObserved: Math.round(sumMetric(sessions, "productiveItemsObserved")),
    comprehensionAttempts: Math.round(sumMetric(sessions, "comprehensionAttempts")),
    comprehensionSuccesses: Math.round(sumMetric(sessions, "comprehensionSuccesses")),
    ...(ratios.length > 0 ? { koreanRatio: rounded(ratios.reduce((a, b) => a + b, 0) / ratios.length) } : {}),
    ...(latencies.length > 0 ? { responseLatencyMs: rounded(latencies.reduce((a, b) => a + b, 0) / latencies.length) } : {}),
    completed,
  };
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .sort(([left], [right]) => left.localeCompare(right));
  return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`).join(",")}}`;
}

export function dailyCheckpointSemanticPayload(
  checkpoint: Pick<DailyLearnerCheckpoint,
    | "date"
    | "missionDay"
    | "readiness"
    | "readinessKnown"
    | "readinessConfidence"
    | "skills"
    | "skillRecords"
    | "productiveCounts"
    | "dueItems"
    | "dueItemIds"
    | "momentum"
    | "minutes"
    | "metrics"
    | "diagnostics">,
): Record<string, unknown> {
  // `asOf` explains when diagnostics were produced, but is not learner
  // semantics; changing only that timestamp must remain idempotent.
  const diagnostics = checkpoint.diagnostics && checkpoint.diagnostics.skills
    ? { skills: checkpoint.diagnostics.skills }
    : { skills: {} };
  return {
    date: checkpoint.date,
    missionDay: checkpoint.missionDay,
    readiness: checkpoint.readiness,
    readinessKnown: checkpoint.readinessKnown,
    readinessConfidence: checkpoint.readinessConfidence,
    skills: checkpoint.skills,
    skillRecords: checkpoint.skillRecords,
    productiveCounts: checkpoint.productiveCounts,
    dueItems: checkpoint.dueItems,
    dueItemIds: checkpoint.dueItemIds,
    momentum: checkpoint.momentum,
    minutes: checkpoint.minutes,
    metrics: checkpoint.metrics,
    diagnostics,
  };
}

/** Stable semantic value; timestamps/revision/finalization are intentionally excluded. */
export function dailyCheckpointSemanticFingerprint(
  checkpoint: Pick<DailyLearnerCheckpoint,
    | "date"
    | "missionDay"
    | "readiness"
    | "readinessKnown"
    | "readinessConfidence"
    | "skills"
    | "skillRecords"
    | "productiveCounts"
    | "dueItems"
    | "dueItemIds"
    | "momentum"
    | "minutes"
    | "metrics"
    | "diagnostics">,
): string {
  return stableJson(dailyCheckpointSemanticPayload(checkpoint));
}

/** Build checkpoint content; persistence/revision policy lives in Firebase adapter. */
export function buildDailyLearnerCheckpoint(input: DailyCheckpointProjectionInput): DailyLearnerCheckpoint {
  const minutes = copyMinutes(
    input.minutes ?? input.dailyLog?.minutesByStrand ?? minutesFromSessions(input.date, input.sessions),
  );
  const metrics = {
    ...deriveDailyCheckpointMetrics({
      date: input.date,
      minutes,
      sessions: input.sessions,
      evidence: input.evidence,
      completed: input.dailyLog?.completed,
    }),
    ...(input.metrics ?? {}),
  } as DailyCheckpointMetrics;
  const diagnostics = input.diagnostics ?? deriveProjectionDiagnostics({
    skillRecords: input.summary.skillRecords,
    evidence: input.evidence,
    sessions: input.sessions,
    items: input.items,
    asOf: input.asOf,
  });
  const checkpoint: DailyLearnerCheckpoint = {
    date: input.date,
    missionDay: input.summary.updatedAt ? missionDayAt(`${input.date}T12:00:00+08:00`) : missionDayAt(input.asOf),
    readiness: input.summary.readiness,
    readinessKnown: input.summary.readinessKnown,
    readinessConfidence: input.summary.readinessConfidence,
    skills: input.summary.skills,
    skillRecords: input.summary.skillRecords,
    productiveCounts: input.summary.productiveCounts,
    dueItems: input.summary.dueItems,
    dueItemIds: [...input.summary.dueItemIds].sort(),
    momentum: input.summary.momentum,
    minutes,
    minutesByStrand: { ...minutes },
    metrics,
    diagnostics,
    createdAt: input.createdAt ?? input.asOf,
    updatedAt: input.updatedAt ?? input.asOf,
    revision: Math.max(1, Math.trunc(input.revision ?? 1)),
    finalized: input.finalized ?? false,
    semanticFingerprint: "",
  };
  checkpoint.semanticFingerprint = dailyCheckpointSemanticFingerprint(checkpoint);
  return checkpoint;
}

export const createDailyLearnerCheckpoint = buildDailyLearnerCheckpoint;
export const deriveDailyCheckpoint = buildDailyLearnerCheckpoint;
export const buildDailyCheckpoint = buildDailyLearnerCheckpoint;
export const fingerprintDailyCheckpoint = dailyCheckpointSemanticFingerprint;
