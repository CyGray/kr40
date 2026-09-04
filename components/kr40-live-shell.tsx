"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  type ExecutionMode,
  getBaselineSnapshot,
  type PlanActivityView,
  type Kr40Snapshot,
} from "@/app/lib/kr40-baseline";
import {
  adaptLearningSnapshot,
  type AssessmentIntent,
  type CoachingSessionIntent,
  type ConferenceDraft,
  type EvidenceIntent,
  type Kr40AssessmentView,
  type Kr40Controller,
  type Kr40DataStatus,
  type Kr40ExecutionPlanView,
  type Kr40HistoryPoint,
  type Kr40HistorySkillValue,
  type Kr40HistorySkillPoint,
  type LogMinutesIntent,
  type ReviewIntent,
  type SessionIntent,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { useKr40Auth } from "@/components/kr40-auth-provider";
import { Kr40LoginScreen } from "@/components/kr40-login-screen";
import { Kr40Shell } from "@/components/kr40-shell";
import {
  createPwaIdempotencyKey,
  fetchPwaActiveCoachingSession,
  fetchLearnerWorkspace,
  recordBossBattle,
  recordConversationAssessment,
  recordEvidence,
  recordLearningSession,
  startPwaCoachingSession,
  recordReviewResults,
  saveConferenceContext,
  type PwaLearnerWorkspace,
} from "@/src/lib/firebase/client-data";
import {
  AssessmentType,
  EvidenceSource,
  FourStrand,
  LearningItemType,
  MasteryStage,
  ScenarioCategory,
  SessionType,
  type CurriculumActivity,
  type Assessment,
  type AssessmentType as AssessmentTypeValue,
  type ItemProgress,
  type LearningItem,
  type LearningSession,
  type LearningSnapshot,
  type Scenario,
  type SkillKey,
  type StrandKey,
} from "@/src/domain/types";
import { emptyItemProgress } from "@/src/domain/mastery";
import { coachingReadModelsFromUnknown } from "@/src/domain/coaching-modes";

type LiveState = {
  ownerUid: string | null;
  snapshot: Kr40Snapshot;
  status: Kr40DataStatus;
  error: string | null;
  data?: Kr40ViewData;
};

function recordValue(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function textValue(value: unknown, fallback: string): string {
  return typeof value === "string" && value.trim() ? value : fallback;
}

function numberValue(value: unknown, fallback: number, min = 0, max = 86_400): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, Math.round(value)))
    : fallback;
}

function strandValue(value: unknown, fallback: StrandKey = FourStrand.OUTPUT): StrandKey {
  return typeof value === "string" && (Object.values(FourStrand) as readonly string[]).includes(value)
    ? value as StrandKey
    : fallback;
}

function snapshotToDomain(raw: PwaLearnerWorkspace["snapshot"]): LearningSnapshot {
  const action = recordValue(raw.nextBestAction);
  const nextBestAction: CurriculumActivity = {
    id: textValue(action.id, "snapshot-next-action"),
    type: "output",
    strand: strandValue(action.strand),
    title: textValue(action.title, "Record a baseline self-introduction"),
    targetMinutes: numberValue(action.targetMinutes, 10, 1, 240),
    minimumMinutes: numberValue(action.minimumMinutes, 10, 1, 240),
    reason: textValue(action.reason, "Evidence must exist before KR40 can adapt."),
    ...(typeof action.priority === "number" ? { priority: action.priority } : {}),
    ...(typeof action.explanation === "string" ? { explanation: action.explanation } : {}),
  };

  return {
    missionDay: numberValue(raw.day, 1, 1, 40),
    daysRemaining: numberValue(raw.daysRemaining, 40, 0, 40),
    readiness: numberValue(raw.readiness, 0, 0, 100),
    ...(raw.readinessKnown !== undefined ? { readinessKnown: raw.readinessKnown === true } : {}),
    ...(typeof raw.readinessConfidence === "number"
      ? { readinessConfidence: Math.min(1, Math.max(0, raw.readinessConfidence)) }
      : {}),
    skills: raw.skills,
    ...(raw.skillRecords ? { skillRecords: raw.skillRecords } : {}),
    weakest: raw.weakest,
    dueItems: numberValue(raw.dueItems, 0, 0, 1_000_000),
    ...(raw.dueItemIds ? { dueItemIds: raw.dueItemIds } : {}),
    ...(raw.evidenceCount !== undefined ? { evidenceCount: raw.evidenceCount } : {}),
    ...(raw.sessionCount !== undefined ? { sessionCount: raw.sessionCount } : {}),
    recentProblems: raw.recentProblems,
    recentWins: raw.recentWins,
    today: raw.today.minutes,
    nextBestAction,
    ...(raw.momentum ? { momentum: raw.momentum } : {}),
    ...(raw.productiveCounts ? { productiveCounts: raw.productiveCounts } : {}),
    ...(raw.updatedAt ? { updatedAt: raw.updatedAt } : {}),
  };
}

function activityView(value: unknown, fallbackStrand?: StrandKey): PlanActivityView | undefined {
  const activity = recordValue(value);
  const strand = strandValue(activity.strand, fallbackStrand);
  const title = typeof activity.title === "string" && activity.title.trim() ? activity.title : undefined;
  if (!title) return undefined;
  const list = (candidate: unknown): string[] => Array.isArray(candidate)
    ? candidate.filter((entry): entry is string => typeof entry === "string").slice(0, 20)
    : [];
  return {
    ...(typeof activity.id === "string" ? { id: activity.id } : {}),
    strand,
    title,
    ...(typeof activity.reason === "string" ? { reason: activity.reason } : {}),
    ...(typeof activity.explanation === "string" ? { explanation: activity.explanation } : {}),
    ...(typeof activity.targetMinutes === "number" ? { targetMinutes: numberValue(activity.targetMinutes, 40, 1, 240) } : {}),
    ...(typeof activity.minimumMinutes === "number" ? { minimumMinutes: numberValue(activity.minimumMinutes, 10, 1, 240) } : {}),
    ...(typeof activity.priority === "number" ? { priority: activity.priority } : {}),
    ...(typeof activity.status === "string" ? { status: activity.status } : {}),
    ...(list(activity.signals).length ? { signals: list(activity.signals) } : {}),
    ...(list(activity.itemIds).length ? { itemIds: list(activity.itemIds) } : {}),
    ...(list(activity.scenarioIds).length ? { scenarioIds: list(activity.scenarioIds) } : {}),
  };
}

function activitiesFromUnknown(value: unknown): Partial<Record<StrandKey, PlanActivityView>> {
  const result: Partial<Record<StrandKey, PlanActivityView>> = {};
  if (Array.isArray(value)) {
    for (const entry of value) {
      const activity = activityView(entry);
      if (activity) result[activity.strand ?? FourStrand.OUTPUT] = activity;
    }
    return result;
  }
  const record = recordValue(value);
  for (const [key, entry] of Object.entries(record)) {
    const fallback = (Object.values(FourStrand) as readonly string[]).includes(key) ? key as StrandKey : undefined;
    const activity = activityView(entry, fallback);
    if (activity) result[activity.strand ?? FourStrand.OUTPUT] = activity;
  }
  return result;
}

function activitiesFromTodayStrands(value: unknown): Partial<Record<StrandKey, PlanActivityView>> {
  const result: Partial<Record<StrandKey, PlanActivityView>> = {};
  if (!Array.isArray(value)) return result;
  for (const entry of value) {
    const strandRecord = recordValue(entry);
    const strand = strandValue(strandRecord.strand);
    const activity = activityView(strandRecord.activity, strand);
    if (activity) result[strand] = activity;
  }
  return result;
}

function planViewFromSource(source: unknown, mode: ExecutionMode): Kr40ExecutionPlanView | undefined {
  const sourceRecord = recordValue(source);
  const activities = activitiesFromUnknown(
    Array.isArray(source)
      ? source
      : sourceRecord.activities ?? sourceRecord.strands ?? source,
  );
  if (!Object.keys(activities).length) return undefined;
  const totalTargetMinutes = typeof sourceRecord.totalTargetMinutes === "number"
    ? numberValue(sourceRecord.totalTargetMinutes, mode === "minimum" ? 40 : 160, 1, 1_000)
    : mode === "minimum" ? 40 : 160;
  return {
    mode,
    totalTargetMinutes,
    ...(sourceRecord.minimumDay === true ? { minimumDay: true } : {}),
    ...(Array.isArray(sourceRecord.focus) ? { focus: sourceRecord.focus.filter((entry): entry is string => typeof entry === "string") } : {}),
    activities,
  };
}

function executionPlansFromSnapshot(raw: PwaLearnerWorkspace["snapshot"]): Partial<Record<ExecutionMode, Kr40ExecutionPlanView>> {
  const root = recordValue(raw as unknown);
  const today = recordValue(raw.today as unknown);
  const currentActivities = activitiesFromTodayStrands(today.strands);
  const fullSource = today.fullPlan ?? today.full ?? today.fullActivities ?? root.fullPlan ?? root.full ?? today.activities;
  const minimumSource = today.minimumPlan ?? today.minimum ?? today.minimumActivities ?? root.minimumPlan ?? root.minimum;
  const full = planViewFromSource(fullSource, "full") ?? (Object.keys(currentActivities).length
    ? { mode: "full", totalTargetMinutes: 160, activities: currentActivities }
    : undefined);
  const providedMinimum = planViewFromSource(minimumSource, "minimum");
  const minimum = providedMinimum ?? (full
    ? {
        mode: "minimum" as const,
        totalTargetMinutes: 40,
        minimumDay: true,
        activities: Object.fromEntries(
          Object.entries(full.activities).map(([key, activity]) => [key, activity ? {
            ...activity,
            targetMinutes: activity.minimumMinutes ?? 10,
          } : activity]),
        ) as Partial<Record<StrandKey, PlanActivityView>>,
      }
    : undefined);
  return {
    ...(full ? { full } : {}),
    ...(minimum ? { minimum } : {}),
  };
}

function planActivitiesFromSnapshot(raw: PwaLearnerWorkspace["snapshot"]): Partial<Record<StrandKey, PlanActivityView>> {
  return executionPlansFromSnapshot(raw).full?.activities ?? {};
}

const HISTORY_SKILLS: readonly SkillKey[] = [
  "listening",
  "speaking",
  "productiveVocabulary",
  "grammarChunks",
  "automaticity",
  "pronunciation",
  "conference",
];

const HISTORY_COUNT_KEYS = ["recognized", "recallable", "productive", "automatic"] as const;

function finiteHistoryNumber(value: unknown, min = 0, max = 86_400): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : undefined;
}

function historyNumberMap<T extends string>(value: unknown, keys: readonly T[], max = 86_400): Partial<Record<T, number>> {
  const source = recordValue(value);
  const result: Partial<Record<T, number>> = {};
  for (const key of keys) {
    const number = finiteHistoryNumber(source[key], 0, max);
    if (number !== undefined) result[key] = number;
  }
  return result;
}

function historySkillValue(value: unknown, metadata: unknown): Kr40HistorySkillPoint | number | null | undefined {
  const source = recordValue(value);
  const metadataRecord = recordValue(metadata);
  const hasValue = value !== undefined;
  const hasMetadata = Object.keys(metadataRecord).length > 0;
  if (!hasValue && !hasMetadata) return undefined;

  const scoreCandidate = Object.prototype.hasOwnProperty.call(source, "score")
    ? source.score
    : Object.prototype.hasOwnProperty.call(source, "value")
      ? source.value
      : Object.prototype.hasOwnProperty.call(metadataRecord, "score")
        ? metadataRecord.score
        : value;
  const score = scoreCandidate === null
    ? null
    : finiteHistoryNumber(scoreCandidate, 0, 100);
  const known = typeof source.known === "boolean"
    ? source.known
    : typeof metadataRecord.known === "boolean"
      ? metadataRecord.known
      : score !== undefined && score !== null;
  const confidence = finiteHistoryNumber(
    source.confidence ?? metadataRecord.confidence,
    0,
    1,
  );

  if (!hasMetadata && Object.keys(source).length === 0 && (typeof value === "number" || value === null)) {
    return value;
  }
  return {
    ...(score !== undefined ? { score } : {}),
    ...(known !== undefined ? { known } : {}),
    ...(confidence === undefined ? {} : { confidence }),
  };
}

function historyPointFromUnknown(value: unknown): Kr40HistoryPoint | undefined {
  const source = recordValue(value);
  const date = validString(source.date) ?? validString(source.missionDate) ?? validString(source.checkpointDate);
  if (!date) return undefined;

  const day = finiteHistoryNumber(source.day ?? source.missionDay, 1, 40);
  const readinessValue = source.readiness;
  const readiness = readinessValue === null
    ? null
    : finiteHistoryNumber(readinessValue, 0, 100);
  const readinessConfidence = finiteHistoryNumber(source.readinessConfidence, 0, 1);
  const rawSkills = recordValue(source.skills);
  const rawSkillRecords = recordValue(source.skillRecords);
  const rawSkillConfidence = recordValue(source.skillConfidence);
  const skills: Partial<Record<SkillKey, Kr40HistorySkillValue>> = {};
  for (const skill of HISTORY_SKILLS) {
    const confidenceValue = rawSkillConfidence[skill];
    const metadata = {
      ...recordValue(rawSkillRecords[skill]),
      ...(typeof confidenceValue === "number" ? { confidence: confidenceValue } : recordValue(confidenceValue)),
    };
    const skillValue = historySkillValue(rawSkills[skill], metadata);
    if (skillValue !== undefined) skills[skill] = skillValue;
  }

  const productiveCounts = historyNumberMap(source.productiveCounts, HISTORY_COUNT_KEYS, 1_000_000_000);
  const minutes = historyNumberMap(source.minutes ?? source.minutesByStrand, Object.values(FourStrand) as StrandKey[], 1_440);
  const rawMetrics = recordValue(source.metrics);
  const metricKeys = [
    "learningMinutes",
    "koreanRatio",
    "englishEscapes",
    "repairAttempts",
    "successfulRepairs",
    "productiveItemsObserved",
  ] as const;
  const metrics: Partial<Record<(typeof metricKeys)[number], number>> = {};
  for (const key of metricKeys) {
    const max = key === "koreanRatio" ? 100 : key === "learningMinutes" ? 1_440 : 1_000_000_000;
    const number = finiteHistoryNumber(rawMetrics[key], 0, max);
    if (number !== undefined) metrics[key] = number;
  }

  return {
    date,
    ...(day === undefined ? {} : { day: Math.round(day) }),
    ...(readinessValue === null || readiness !== undefined ? { readiness } : {}),
    ...(typeof source.readinessKnown === "boolean" ? { readinessKnown: source.readinessKnown } : {}),
    ...(readinessConfidence === undefined ? {} : { readinessConfidence }),
    ...(Object.keys(skills).length ? { skills } : {}),
    ...(Object.keys(productiveCounts).length ? { productiveCounts } : {}),
    ...(Object.keys(minutes).length ? { minutes } : {}),
    ...(Object.keys(metrics).length ? { metrics } : {}),
  };
}

function historyEntries(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const source = recordValue(value);
  for (const key of ["checkpoints", "points", "entries", "history"] as const) {
    if (Array.isArray(source[key])) return source[key] as unknown[];
  }
  return [];
}

function historyFromWorkspace(workspace: PwaLearnerWorkspace): Kr40HistoryPoint[] {
  const root = recordValue(workspace as unknown);
  return historyEntries(root.history)
    .flatMap((point) => {
      const parsed = historyPointFromUnknown(point);
      return parsed ? [parsed] : [];
    });
}

function validString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value : undefined;
}

function numberInRange(value: unknown, fallback: number, min = 0, max = 1): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.min(max, Math.max(min, value))
    : fallback;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function sessionMetrics(value: Record<string, unknown>, durationSec: number): NonNullable<LearningSession["metrics"]> {
  const metrics: NonNullable<LearningSession["metrics"]> = { durationSec };
  for (const key of [
    "koreanRatio",
    "englishEscapes",
    "repairAttempts",
    "successfulRepairs",
    "newItemsEncountered",
    "productiveItemsObserved",
    "responseLatencyMs",
    "comprehensionSuccesses",
    "comprehensionAttempts",
    "continuousKoreanSeconds",
    "clausesObserved",
    "selfCorrections",
    "listeningGistAttempts",
    "listeningGistSuccesses",
    "listeningDetailAttempts",
    "listeningDetailSuccesses",
    "listeningReplayCount",
    "listeningRecognizedItems",
    "listeningRepairRequests",
    "shadowingAttempts",
    "shadowingSuccesses",
  ] as const) {
    if (typeof value[key] === "number" && Number.isFinite(value[key])) metrics[key] = value[key] as never;
  }
  if (Array.isArray(value.weakGrammar)) metrics.weakGrammar = stringList(value.weakGrammar);
  if (Array.isArray(value.strengths)) metrics.strengths = stringList(value.strengths);
  return metrics;
}

function workspaceData(
  workspace: PwaLearnerWorkspace,
  ownerUid: string,
  liveCoaching?: Record<string, unknown>,
): Kr40ViewData {
  const items: LearningItem[] = [];
  const itemProgress: Record<string, ItemProgress> = {};
  for (const entry of workspace.items) {
    const itemValue = entry.item;
    const itemId = validString(entry.itemId) ?? validString(itemValue?.id);
    if (!itemId || !itemValue) continue;
    const type = Object.values(LearningItemType).includes(itemValue.type)
      ? itemValue.type
      : LearningItemType.LEXEME;
    items.push({
      id: itemId,
      type,
      korean: validString(itemValue.korean) ?? "",
      english: validString(itemValue.english) ?? "",
      tags: stringList(itemValue.tags),
      difficulty: numberInRange(itemValue.difficulty, 0),
      importance: numberInRange(itemValue.importance, 0),
      conferenceRelevance: numberInRange(itemValue.conferenceRelevance, 0),
      ...(validString(itemValue.notes) ? { notes: validString(itemValue.notes) } : {}),
    });
    if (entry.progress) {
      const rawProgress = entry.progress as Partial<ItemProgress>;
      const base = emptyItemProgress(itemId);
      const stage = typeof rawProgress.stage === "string" && (Object.values(MasteryStage) as readonly string[]).includes(rawProgress.stage)
        ? rawProgress.stage
        : base.stage;
      itemProgress[itemId] = {
        ...base,
        ...rawProgress,
        itemId,
        stage,
        spontaneousProductionDates: Array.isArray(rawProgress.spontaneousProductionDates) ? rawProgress.spontaneousProductionDates : [],
        evidenceIds: Array.isArray(rawProgress.evidenceIds) ? rawProgress.evidenceIds : [],
      };
    }
  }

  const scenarios: Scenario[] = workspace.scenarios.flatMap((value) => {
    const category = validString(value.category);
    if (!category || !(Object.values(ScenarioCategory) as readonly string[]).includes(category)) return [];
    const id = validString(value.id);
    if (!id) return [];
    return [{
      id,
      category: category as Scenario["category"],
      title: validString(value.title) ?? id,
      objective: validString(value.objective) ?? "",
      prompts: stringList(value.prompts),
      tags: stringList(value.tags),
      difficulty: numberInRange(value.difficulty, 0),
      conferenceRelevance: numberInRange(value.conferenceRelevance, 0),
      ...(typeof value.estimatedMinutes === "number" ? { estimatedMinutes: Math.max(1, Math.round(value.estimatedMinutes)) } : {}),
      active: value.active !== false,
      ...(validString(value.notes) ? { notes: validString(value.notes) } : {}),
    }];
  });

  const sessions: LearningSession[] = workspace.sessions.flatMap((value) => {
    const type = validString(value.type);
    const source = validString(value.source);
    const startedAt = validString(value.startedAt);
    if (!type || !source || !startedAt || !(Object.values(SessionType) as readonly string[]).includes(type) || !(Object.values(EvidenceSource) as readonly string[]).includes(source)) return [];
    const strand = validString(value.strand);
    const durationSec = Math.max(1, Math.round(value.durationSec));
    return [{
      id: value.id,
      type: type as LearningSession["type"],
      source: source as LearningSession["source"],
      startedAt,
      metrics: sessionMetrics(value.metrics ?? {}, durationSec),
      ...(strand && (Object.values(FourStrand) as readonly string[]).includes(strand) ? { strand: strand as StrandKey } : {}),
      ...(validString(value.scenario) ? { scenarioId: validString(value.scenario) } : {}),
      ...(validString(value.notes) ? { notes: validString(value.notes) } : {}),
    }];
  });

  const assessments: Kr40AssessmentView[] = workspace.assessments.flatMap((value) => {
    const type = validString(value.type);
    const startedAt = validString(value.startedAt);
    if (!type || !startedAt || !(Object.values(AssessmentType) as readonly string[]).includes(type)) return [];
    return [{
      id: value.assessmentId,
      type: type as Assessment["type"],
      missionDay: Math.max(0, Math.min(40, Math.round(value.missionDay))),
      startedAt,
      ...(validString(value.completedAt) ? { completedAt: validString(value.completedAt) } : {}),
      ...(validString(value.sessionId) ? { sessionId: validString(value.sessionId) } : {}),
      ...(validString(value.scenarioId) ? { scenarioId: validString(value.scenarioId) } : {}),
      scores: value.scores as Assessment["scores"],
      ...(typeof value.overallScore === "number" ? { overallScore: value.overallScore } : {}),
      evidenceIds: value.evidenceIds,
      bossBattle: value.bossBattle,
      ...(validString(value.status) ? { status: validString(value.status) } : {}),
      ...(validString(value.notes) ? { notes: validString(value.notes) } : {}),
    }];
  });

  const context = workspace.conferenceContext.context as Record<string, unknown>;
  const me = recordValue(context.me);
  const research = recordValue(context.research);
  const conferenceDraft: ConferenceDraft = {};
  const contextValue = (key: string, nested: Record<string, unknown>) => typeof nested[key] === "string" ? nested[key] as string : typeof context[key] === "string" ? context[key] as string : undefined;
  for (const key of ["name", "university", "field", "connection"] as const) {
    const value = contextValue(key, me);
    if (value) conferenceDraft[key] = value;
  }
  for (const [draftKey, contextKey] of [["projectName", "projectName"], ["projectWhy", "projectWhy"], ["projectMethod", "projectMethod"], ["projectResult", "projectResult"]] as const) {
    const value = contextValue(contextKey, research);
    if (value) conferenceDraft[draftKey] = value;
  }

  const executionPlans = executionPlansFromSnapshot(workspace.snapshot);
  const history = historyFromWorkspace(workspace);
  const live = recordValue(liveCoaching);
  const packet = recordValue(live.packet);
  const session = recordValue(live.session);
  const coachingReadModels = coachingReadModelsFromUnknown({
    ...workspace,
    ...packet,
    activeSession: Object.keys(session).length
      ? { ...session, ...(typeof packet.focus === "string" ? { focus: packet.focus } : {}) }
      : null,
    sessionStrandBreakdowns: workspace.sessions
      .filter((candidate) => candidate.strandSeconds !== undefined)
      .map((candidate) => ({ sessionId: candidate.id, strandSeconds: candidate.strandSeconds })),
  });
  return {
    ownerUid,
    items,
    itemProgress,
    scenarios,
    sessions,
    assessments,
    conferenceDraft,
    ...(Object.keys(executionPlans).length ? { executionPlans } : {}),
    ...(history.length ? { history } : {}),
    ...coachingReadModels,
  };
}

function completedBossBattleTypes(workspace: PwaLearnerWorkspace): string[] {
  return workspace.assessments
    .filter((assessment) => assessment.bossBattle && (
      assessment.status === "completed"
      || Boolean(assessment.completedAt)
      || assessment.evidenceIds.length > 0
      || assessment.overallScore !== undefined
    ))
    .map((assessment) => assessment.type);
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message ? error.message : "KR40 could not sync the evidence ledger.";
}

function actionKeyForEvidence(intent: EvidenceIntent): string {
  return `evidence-${intent.itemId ?? intent.skill ?? "skill"}-${intent.type}`;
}

function assessmentPayload(intent: AssessmentIntent): {
  type: AssessmentTypeValue;
  scenarioId: string;
  scores: { responseQuality: number; koreanRatio?: number };
  metrics: {
    durationSec: number;
    koreanRatio?: number;
    englishEscapes?: number;
    repairAttempts?: number;
    successfulRepairs?: number;
    weakGrammar?: string[];
    strengths?: string[];
  };
  notes?: string;
} {
  const koreanRatio = intent.koreanRatio === undefined ? undefined : Math.min(1, Math.max(0, intent.koreanRatio));
  const responseNotes = intent.response.trim().slice(0, 1_800);
  return {
    type: (intent.assessmentType ?? AssessmentType.GUIDED_CONVERSATION) as AssessmentTypeValue,
    scenarioId: intent.scenarioId,
    scores: {
      responseQuality: Math.min(100, Math.max(0, Math.round(intent.selfRating * 20))),
      ...(koreanRatio === undefined ? {} : { koreanRatio: Math.round(koreanRatio * 100) }),
    },
    metrics: {
      durationSec: Math.max(1, Math.round(intent.durationSec ?? 60)),
      ...(koreanRatio === undefined ? {} : { koreanRatio }),
      ...(intent.englishEscapes === undefined ? {} : { englishEscapes: Math.max(0, Math.round(intent.englishEscapes)) }),
      ...(intent.repairAttempts === undefined ? {} : { repairAttempts: Math.max(0, Math.round(intent.repairAttempts)) }),
      ...(intent.successfulRepairs === undefined ? {} : { successfulRepairs: Math.max(0, Math.round(intent.successfulRepairs)) }),
      ...(intent.weakGrammar?.length ? { weakGrammar: intent.weakGrammar } : {}),
      ...(intent.strengths?.length ? { strengths: intent.strengths } : {}),
    },
    ...(responseNotes || intent.notes ? { notes: [intent.notes, responseNotes ? `Turn notes: ${responseNotes}` : undefined].filter(Boolean).join("\n").slice(0, 2_000) } : {}),
  };
}

function LiveShell({ initialView }: { initialView?: Parameters<typeof Kr40Shell>[0]["initialView"] }) {
  const auth = useKr40Auth();
  const { configured, loading: authLoading, status: authStatus, user, bootstrap } = auth;
  const baseline = useMemo(() => getBaselineSnapshot(), []);
  const [state, setState] = useState<LiveState>({ ownerUid: null, snapshot: baseline, status: "loading", error: null });
  const [refreshToken, setRefreshToken] = useState(0);
  const bootstrapUid = useRef<string | null>(null);
  const pending = useRef(new Set<string>());
  const actionIdempotencyKeys = useRef(new Map<string, string>());
  const [, redrawPending] = useState(0);
  const [actionError, setActionError] = useState<string | null>(null);
  const [lastAction, setLastAction] = useState<string | null>(null);
  const uid = user?.uid ?? null;

  useEffect(() => {
    let cancelled = false;

    if (authLoading || authStatus === "loading") {
      return () => { cancelled = true; };
    }

    if (!configured || authStatus !== "authenticated" || !uid) {
      bootstrapUid.current = null;
      return () => { cancelled = true; };
    }
    const ownerUid = uid;

    async function load() {
      try {
        if (bootstrapUid.current !== uid) {
          await bootstrap();
          if (cancelled) return;
          bootstrapUid.current = uid;
        }
        const [workspace, active] = await Promise.all([
          fetchLearnerWorkspace(),
          fetchPwaActiveCoachingSession().catch(() => ({ session: null, packet: null })),
        ]);
        if (cancelled) return;
        const snapshot = adaptLearningSnapshot(snapshotToDomain(workspace.snapshot), {
          date: workspace.date,
          planActivities: planActivitiesFromSnapshot(workspace.snapshot),
          completedBossBattleTypes: completedBossBattleTypes(workspace),
        });
        setState({
          ownerUid,
          snapshot,
          status: snapshot.hasEvidence ? "ready" : "baseline",
          error: null,
          data: workspaceData(workspace, ownerUid, active),
        });
      } catch (error) {
        if (cancelled) return;
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        setState({ ownerUid, snapshot: baseline, status: offline ? "offline" : "error", error: errorText(error) });
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [authLoading, authStatus, baseline, bootstrap, configured, refreshToken, uid]);

  const runAction = useCallback(async (key: string, operation: (idempotencyKey: string) => Promise<unknown>) => {
    if (pending.current.has(key)) return;
    const idempotencyKey = actionIdempotencyKeys.current.get(key)
      ?? createPwaIdempotencyKey("pwa-action");
    actionIdempotencyKeys.current.set(key, idempotencyKey);
    pending.current.add(key);
    redrawPending((value) => value + 1);
    setActionError(null);
    setLastAction(null);
    try {
      await operation(idempotencyKey);
      // Keep key across failed attempts; successful action can start fresh.
      actionIdempotencyKeys.current.delete(key);
      setLastAction(key);
      setRefreshToken((value) => value + 1);
    } catch (error) {
      setActionError(errorText(error));
      throw error;
    } finally {
      pending.current.delete(key);
      redrawPending((value) => value + 1);
    }
  }, []);

  const onLogMinutes = useCallback((intent: LogMinutesIntent) => runAction(
    `log-${intent.strand}-${intent.minutes}`,
    (idempotencyKey) => recordLearningSession({
      idempotencyKey,
      type: intent.strand,
      strand: intent.strand,
      durationSec: Math.max(1, Math.round(intent.minutes * 60)),
      notes: "Quick log from Today.",
    }),
  ), [runAction]);

  const onRecordSession = useCallback((intent: SessionIntent) => runAction(
    `session-${intent.type}-${intent.scenarioId ?? intent.strand ?? "general"}`,
    (idempotencyKey) => recordLearningSession({
      idempotencyKey,
      type: intent.type,
      strand: intent.strand ?? FourStrand.OUTPUT,
      durationSec: Math.max(1, Math.round(intent.durationSec)),
      ...(intent.koreanRatio !== undefined ? { koreanRatio: intent.koreanRatio } : {}),
      ...(intent.englishEscapes !== undefined ? { englishEscapes: intent.englishEscapes } : {}),
      ...(intent.repairAttempts !== undefined ? { repairAttempts: intent.repairAttempts } : {}),
      ...(intent.successfulRepairs !== undefined ? { successfulRepairs: intent.successfulRepairs } : {}),
      ...(intent.weakGrammar?.length ? { weakGrammar: intent.weakGrammar } : {}),
      ...(intent.strengths?.length ? { strengths: intent.strengths } : {}),
      ...(intent.scenarioId ? { scenario: intent.scenarioId } : {}),
      ...(intent.notes ? { notes: intent.notes } : {}),
    }),
  ), [runAction]);

  const onStartCoachingSession = useCallback((intent: CoachingSessionIntent) => runAction(
    "coaching-session-start",
    (idempotencyKey) => startPwaCoachingSession({
      idempotencyKey,
      targetDurationSec: Math.min(14_400, Math.max(60, Math.round(intent.targetDurationSec ?? 3_600))),
      mode: intent.mode ?? "mixed",
      ...(intent.scenario ? { scenario: intent.scenario } : {}),
      ...(intent.goals?.length ? { goals: intent.goals.slice(0, 8) } : {}),
    }),
  ), [runAction]);

  const onRecordReview = useCallback((intent: ReviewIntent) => runAction(
    `review-${intent.itemId}-${intent.type}`,
    (idempotencyKey) => recordReviewResults({
      idempotencyKey,
      items: [{
        itemId: intent.itemId,
        skill: intent.skill,
        type: intent.type,
        ...(intent.confidence === undefined ? {} : { confidence: intent.confidence }),
        ...(intent.latencyMs === undefined ? {} : { latencyMs: intent.latencyMs }),
        ...(intent.notes ? { notes: intent.notes } : {}),
      }],
    }),
  ), [runAction]);

  const onRealAssessment = useCallback((intent: AssessmentIntent) => runAction(
    `assessment-${intent.scenarioId}`,
    (idempotencyKey) => recordConversationAssessment({ ...assessmentPayload(intent), idempotencyKey }),
  ), [runAction]);

  const onRealBossBattle = useCallback((intent: AssessmentIntent) => runAction(
    `boss-${intent.assessmentType ?? "checkpoint"}-${intent.scenarioId}`,
    (idempotencyKey) => recordBossBattle({ ...assessmentPayload(intent), idempotencyKey }),
  ), [runAction]);

  const onRecordEvidence = useCallback((intent: EvidenceIntent) => runAction(
    actionKeyForEvidence(intent),
    (idempotencyKey) => recordEvidence({
      idempotencyKey,
      itemId: intent.itemId,
      skill: intent.skill ?? (intent.itemId ? "productiveVocabulary" : "speaking") as SkillKey,
      type: intent.type,
      result: intent.result,
      confidence: intent.confidence,
      latencyMs: intent.latencyMs,
      ...(intent.notes ? { notes: intent.notes } : {}),
    }),
  ), [runAction]);

  const onSaveConferenceDraft = useCallback((draft: ConferenceDraft) => runAction(
    "conference-draft",
    async (idempotencyKey) => {
      const me = Object.fromEntries(
        Object.entries({
          name: draft.name,
          university: draft.university,
          field: draft.field,
          connection: draft.connection,
        }).filter(([, value]) => typeof value === "string" && value.trim()),
      );
      const research = Object.fromEntries(
        Object.entries({
          projectName: draft.projectName,
          projectWhy: draft.projectWhy,
          projectMethod: draft.projectMethod,
          projectResult: draft.projectResult,
        }).filter(([, value]) => typeof value === "string" && value.trim()),
      );
      if (!Object.keys(me).length && !Object.keys(research).length) {
        throw new Error("Enter at least one verified detail before saving.");
      }
      await saveConferenceContext({
        idempotencyKey,
        ...(Object.keys(me).length ? { me } : {}),
        ...(Object.keys(research).length ? { research } : {}),
      });
    },
  ), [runAction]);

  const controller = useMemo<Kr40Controller>(() => ({
    onLogMinutes,
    onRecordSession,
    onStartCoachingSession,
    onAssessScenario: onRealAssessment,
    onRecordBossBattle: onRealBossBattle,
    onRecordReview,
    onRecordEvidence,
    onSaveConferenceDraft,
    onRetry: async () => setRefreshToken((value) => value + 1),
    isPending: (key) => pending.current.has(key),
    actionError,
    lastAction,
  }), [actionError, lastAction, onLogMinutes, onRecordEvidence, onRealAssessment, onRealBossBattle, onRecordReview, onRecordSession, onSaveConferenceDraft, onStartCoachingSession]);

  const [previewBaseline, setPreviewBaseline] = useState(false);
  const signedOut = !authLoading && (authStatus !== "authenticated" || !configured || !uid);
  const ownerMatches = state.ownerUid === uid;
  const visibleStatus: Kr40DataStatus = signedOut
    ? "signed_out"
    : !ownerMatches || state.status === "signed_out"
      ? "loading"
      : state.status;
  const visibleSnapshot = signedOut || !ownerMatches ? baseline : state.snapshot;
  const visibleData = signedOut || !ownerMatches ? undefined : state.data;

  if (signedOut && !previewBaseline) {
    return <Kr40LoginScreen onPreviewBaseline={() => setPreviewBaseline(true)} />;
  }

  return (
    <>
      {signedOut && previewBaseline ? (
        <aside className="preview-baseline-banner" role="status">
          <span>Viewing KR40 in read-only baseline mode.</span>
          <button type="button" onClick={() => setPreviewBaseline(false)}>
            Return to Sign In
          </button>
        </aside>
      ) : null}
      <Kr40Shell key={`${uid ?? "signed-out"}:${authStatus}:${authLoading ? "loading" : "settled"}:${configured ? "configured" : "unconfigured"}`} initialView={initialView} snapshot={visibleSnapshot} status={visibleStatus} controller={controller} data={visibleData} />
    </>
  );
}

/** Page entry point. Root layout owns the provider so every route shares auth state. */
export function Kr40LiveShell({ initialView }: { initialView?: Parameters<typeof Kr40Shell>[0]["initialView"] }) {
  const { configured, loading, status, user } = useKr40Auth();
  const authEpochKey = `${user?.uid ?? "signed-out"}:${status}:${loading ? "loading" : "settled"}:${configured ? "configured" : "unconfigured"}`;
  return <LiveShell key={authEpochKey} initialView={initialView} />;
}

export default Kr40LiveShell;
