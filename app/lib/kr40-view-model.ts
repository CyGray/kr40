import { FourStrand } from "@/src/domain/types";
import type {
  Assessment,
  EvidenceResult,
  EvidenceType,
  ItemProgress,
  LearningItem,
  LearningSession,
  LearningSnapshot,
  Scenario,
  SkillKey,
  StrandKey,
} from "@/src/domain/types";

import {
  canonicalBossBattleForDay,
  CANONICAL_MILESTONES,
  type ExecutionMode,
  type PlanActivityView,
  type BossBattle,
  type Kr40Snapshot,
} from "@/app/lib/kr40-baseline";
import type {
  ActiveCoachingSessionView,
  CoachingEnvelope,
  CoachingCheckpointView,
  CoachingSessionStrandBreakdown,
  FluencySprint,
  FluencySprintMetrics,
  FragileItemView,
  ListeningDrill,
  ListeningAttemptMetrics,
  ScenarioBundle,
} from "@/src/domain/coaching-modes";

/**
 * UI data status. These states describe what the interface can honestly show;
 * they do not imply anything about learner mastery.
 */
export type Kr40DataStatus =
  | "baseline"
  | "loading"
  | "ready"
  | "offline"
  | "error"
  | "signed_out";

export interface LogMinutesIntent {
  strand: StrandKey;
  minutes: number;
}

export interface ReviewIntent {
  itemId: string;
  skill: SkillKey;
  type: EvidenceType;
  confidence?: number;
  latencyMs?: number;
  notes?: string;
}

export interface EvidenceIntent {
  itemId?: string;
  skill?: SkillKey;
  type: EvidenceType;
  result?: EvidenceResult;
  confidence?: number;
  latencyMs?: number;
  notes?: string;
}

export interface SessionIntent {
  type: "input" | "study" | "output" | "fluency" | "conversation" | "review" | "assessment" | "other";
  strand?: StrandKey;
  scenarioId?: string;
  durationSec: number;
  koreanRatio?: number;
  englishEscapes?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  weakGrammar?: string[];
  strengths?: string[];
  notes?: string;
}

/** Starts/resumes only a server-timed coaching lifecycle; no duration is set here. */
export interface CoachingSessionIntent {
  targetDurationSec?: number;
  mode?: "conversation" | "fluency" | "listening" | "review" | "mixed";
  scenario?: string;
  goals?: string[];
}

export interface AssessmentIntent {
  scenarioId: string;
  selfRating: number;
  response: string;
  assessmentType?: "baseline" | "self_introduction" | "guided_conversation" | "everyday_conversation" | "academic_interests" | "ls_face_explanation" | "professor_conversation" | "conference_simulation" | "final_simulation";
  durationSec?: number;
  koreanRatio?: number;
  englishEscapes?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  weakGrammar?: string[];
  strengths?: string[];
  notes?: string;
}

export interface ConferenceDraft {
  name?: string;
  university?: string;
  field?: string;
  connection?: string;
  projectName?: string;
  projectWhy?: string;
  projectMethod?: string;
  projectResult?: string;
}

export type Kr40AssessmentView = Assessment & {
  status?: string;
  bossBattle?: boolean;
};

export interface Kr40ExecutionPlanView {
  mode: ExecutionMode;
  totalTargetMinutes: number;
  minimumDay?: boolean;
  focus?: string[];
  activities: Partial<Record<StrandKey, PlanActivityView>>;
}

export type Kr40HistorySkillValue = number | null | Kr40HistorySkillPoint;

export interface Kr40HistorySkillPoint {
  score?: number | null;
  known?: boolean;
  confidence?: number;
}

export type Kr40ProductiveCountKey = "recognized" | "recallable" | "productive" | "automatic";

export interface Kr40HistoryMetrics {
  learningMinutes?: number;
  koreanRatio?: number;
  englishEscapes?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  productiveItemsObserved?: number;
}

/** One persisted checkpoint. Missing points stay missing; views never fill them in. */
export interface Kr40HistoryPoint {
  date: string;
  day?: number;
  readiness?: number | null;
  readinessKnown?: boolean;
  readinessConfidence?: number;
  skills?: Partial<Record<SkillKey, Kr40HistorySkillValue>>;
  productiveCounts?: Partial<Record<Kr40ProductiveCountKey, number>>;
  minutes?: Partial<Record<StrandKey, number>>;
  metrics?: Kr40HistoryMetrics;
}

/** Stable controller boundary for the PWA/projection integration. */
export interface Kr40Controller {
  onLogMinutes?: (intent: LogMinutesIntent) => void | Promise<void>;
  onRecordReview?: (intent: ReviewIntent) => void | Promise<void>;
  onRecordEvidence?: (intent: EvidenceIntent) => void | Promise<void>;
  onRecordSession?: (intent: SessionIntent) => void | Promise<void>;
  onStartCoachingSession?: (intent: CoachingSessionIntent) => void | Promise<void>;
  onAssessScenario?: (intent: AssessmentIntent) => void | Promise<void>;
  onRecordBossBattle?: (intent: AssessmentIntent) => void | Promise<void>;
  onSaveConferenceDraft?: (draft: ConferenceDraft) => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
  isPending?: (key: string) => boolean;
  actionError?: string | null;
  lastAction?: string | null;
}

/** Optional read models supplied by a projection/auth adapter. */
export interface Kr40ViewData {
  /** Auth owner for private read-model data; lets views discard stale account state. */
  ownerUid?: string;
  items?: LearningItem[];
  itemProgress?: Record<string, ItemProgress>;
  scenarios?: Scenario[];
  sessions?: LearningSession[];
  assessments?: Kr40AssessmentView[];
  conferenceDraft?: ConferenceDraft;
  executionPlans?: Partial<Record<ExecutionMode, Kr40ExecutionPlanView>>;
  history?: Kr40HistoryPoint[];
  /** Optional derived read models supplied by the coaching-session adapter. */
  coachingEnvelope?: CoachingEnvelope;
  fragileItems?: FragileItemView[];
  scenarioBundles?: ScenarioBundle[];
  fluencySprint?: FluencySprint;
  fluencyMetrics?: FluencySprintMetrics;
  listeningDrills?: ListeningDrill[];
  listeningAttempts?: ListeningAttemptMetrics[];
  activeSession?: ActiveCoachingSessionView | null;
  sessionStrandBreakdowns?: CoachingSessionStrandBreakdown[];
  /** UI-only preference; persistence belongs to the authenticated adapter. */
  koreanExposurePreference?: string | number;
  activeCheckpoint?: CoachingCheckpointView | null;
}

export interface Kr40ViewProps {
  snapshot: Kr40Snapshot;
  status: Kr40DataStatus;
  controller?: Kr40Controller;
  data?: Kr40ViewData;
}

export const STRAND_LABELS: Record<StrandKey, string> = {
  input: "Input",
  study: "Study",
  output: "Output",
  fluency: "Fluency",
};

export const STRAND_NOTES: Record<StrandKey, string> = {
  input: "Listen for gist, check meaning, listen again.",
  study: "Learn useful chunks and one generative structure.",
  output: "Attempt speech before studying for it.",
  fluency: "Repeat familiar language with less preparation.",
};

export const SKILL_LABELS: Record<SkillKey, string> = {
  listening: "Listening",
  speaking: "Speaking",
  productiveVocabulary: "Productive vocabulary",
  grammarChunks: "Grammar & chunks",
  automaticity: "Automaticity",
  pronunciation: "Pronunciation",
  conference: "Conference Korean",
};

export const STATUS_COPY: Record<Exclude<Kr40DataStatus, "ready">, { label: string; detail: string }> = {
  baseline: {
    label: "Baseline state",
    detail: "No evidence recorded. Start with observable practice; KR40 will derive state from it.",
  },
  loading: {
    label: "Syncing evidence ledger",
    detail: "Reading current learner state. Derived scores stay hidden until the read completes.",
  },
  offline: {
    label: "Offline reference mode",
    detail: "Static mission guidance remains available. Writes need a connected controller.",
  },
  error: {
    label: "Evidence read unavailable",
    detail: "Showing only known-safe reference content. No mastery value was invented.",
  },
  signed_out: {
    label: "Signed out",
    detail: "Reference screens remain available. Sign in to load personal evidence and queue writes.",
  },
};

export function statusFromSnapshot(snapshot: Kr40Snapshot): Kr40DataStatus {
  return snapshot.hasEvidence ? "ready" : "baseline";
}

export function itemStage(
  itemId: string,
  itemProgress: Record<string, ItemProgress> | undefined,
): ItemProgress["stage"] {
  return itemProgress?.[itemId]?.stage ?? "unseen";
}

export function itemIsDue(
  itemId: string,
  itemProgress: Record<string, ItemProgress> | undefined,
  dueItemIds: string[] | undefined,
  now = Date.now(),
): boolean {
  if (dueItemIds?.includes(itemId)) return true;
  const dueAt = itemProgress?.[itemId]?.dueAt;
  return typeof dueAt === "string" && Date.parse(dueAt) <= now;
}

function nextBossBattleForEvidence(
  day: number,
  completedTypes: readonly string[],
): BossBattle {
  const normalizedDay = Math.max(1, Math.min(40, Math.round(day)));
  const completed = new Set(completedTypes);
  const milestone = CANONICAL_MILESTONES.find((item) => item.day >= normalizedDay && !completed.has(item.type))
    ?? CANONICAL_MILESTONES.find((item) => !completed.has(item.type))
    ?? CANONICAL_MILESTONES[CANONICAL_MILESTONES.length - 1];
  const battle = canonicalBossBattleForDay(milestone.day);
  return {
    ...battle,
    day: milestone.day,
    type: milestone.type,
    title: milestone.title,
    daysAway: Math.max(0, milestone.day - normalizedDay),
  };
}

/**
 * Adapt the framework-independent snapshot DTO to the Home/view DTO. The
 * adapter only carries values already present in the projection; it never
 * computes or assigns mastery in the UI layer.
 */
export function adaptLearningSnapshot(
  domain: LearningSnapshot,
  options?: {
    date?: string;
    planActivities?: Partial<Record<StrandKey, PlanActivityView>>;
    completedBossBattleTypes?: readonly string[];
  },
): Kr40Snapshot {
  const hasEvidence =
    domain.readinessKnown === true ||
    Object.values(domain.skillRecords ?? {}).some((record) => record?.known) ||
    Object.values(domain.skills).some((score) => score > 0);

  const next = domain.nextBestAction;
  const strands = (Object.keys(STRAND_LABELS) as StrandKey[]).map((key) => ({
    key,
    label: STRAND_LABELS[key],
    minutes: domain.today[key],
    targetMinutes: 40,
    minimumMinutes: 10,
    note: STRAND_NOTES[key],
  }));

  const weakest = (domain.weakest.length ? domain.weakest : ["speaking", "listening", "conference"] as SkillKey[]).slice(0, 3);
  const readinessKnown = domain.readinessKnown ?? hasEvidence;
  const weakestAreas = weakest.map((skill) => ({
    label: SKILL_LABELS[skill],
    score: domain.skills[skill],
    evidence: domain.recentProblems?.[0] ?? (hasEvidence ? "Derived from evidence ledger" : "Baseline needed"),
  }));

  const skills = (Object.keys(SKILL_LABELS) as SkillKey[]).map((skill) => {
    const record = domain.skillRecords?.[skill];
    const confidence = record ? Math.round(record.confidence * 100) : undefined;
    const known = record?.known ?? (record ? record.evidenceCount > 0 : domain.skills[skill] > 0);
    return {
      label: SKILL_LABELS[skill],
      value: domain.skills[skill],
      known,
      ...(confidence !== undefined ? { confidence } : {}),
      note: record?.known
        ? `${record.evidenceCount} evidence · ${confidence ?? 0}% confidence`
        : known
          ? "Derived score · confidence pending"
          : hasEvidence
          ? "No direct signal yet"
          : "awaiting evidence",
    };
  });

  const counts = domain.productiveCounts ?? {
    recognized: 0,
    recallable: 0,
    productive: 0,
    automatic: 0,
  };

  return {
    domain,
    hasEvidence,
    day: domain.missionDay,
    totalDays: 40,
    daysRemaining: domain.daysRemaining,
    ...(options?.date ? { missionDate: options.date } : {}),
    readiness: domain.readiness,
    readinessKnown,
    ...(domain.readinessConfidence !== undefined ? { readinessConfidence: domain.readinessConfidence } : {}),
    readinessNote: readinessKnown
      ? domain.readinessConfidence !== undefined
        ? `Derived readiness · ${Math.round(domain.readinessConfidence * 100)}% confidence.`
        : "Derived from observed skill evidence; confidence stays visible in Progress."
      : hasEvidence
        ? "Partial evidence recorded; readiness is awaiting enough signal."
        : "Run the baseline to establish an evidence-backed starting point.",
    sourceLabel: domain.updatedAt ? "Projection synced" : hasEvidence ? "Hydrated domain snapshot" : "No evidence recorded",
    strands,
    ...(options?.planActivities ? { planActivities: options.planActivities } : {}),
    nextAction: {
      title: next?.title ?? "Record a baseline self-introduction",
      detail: next?.explanation ?? "Speak for 60 seconds without studying first. Note pauses, English escapes, and repair attempts.",
      reason: next?.reason ?? "Evidence must exist before KR40 can adapt.",
      minutes: next?.targetMinutes ?? 10,
      strand: STRAND_LABELS[next?.strand ?? FourStrand.OUTPUT],
    },
    weakestAreas,
    momentum: {
      label: domain.momentum?.label ?? (hasEvidence ? "Building momentum" : "Ready to launch"),
      consistencyDays: domain.momentum?.consistencyDays ?? 0,
      learningMinutes: domain.momentum?.learningMinutes ?? 0,
      targetMinutes: domain.momentum?.targetMinutes ?? 1120,
      note: domain.momentum
        ? `${domain.momentum.score}/100 momentum · Four-Strands balance remains visible.`
        : "A minimum day is 40 minutes: 10 per strand. Missed days do not erase evidence.",
    },
    nextBossBattle: options?.completedBossBattleTypes
      ? nextBossBattleForEvidence(domain.missionDay, options.completedBossBattleTypes)
      : canonicalBossBattleForDay(domain.missionDay),
    skills,
    productiveCounts: counts,
  };
}
