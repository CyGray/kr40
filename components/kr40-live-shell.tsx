"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  getBaselineSnapshot,
  type PlanActivityView,
  type Kr40Snapshot,
} from "@/app/lib/kr40-baseline";
import {
  adaptLearningSnapshot,
  type AssessmentIntent,
  type ConferenceDraft,
  type EvidenceIntent,
  type Kr40AssessmentView,
  type Kr40Controller,
  type Kr40DataStatus,
  type LogMinutesIntent,
  type ReviewIntent,
  type SessionIntent,
  type Kr40ViewData,
} from "@/app/lib/kr40-view-model";
import { useKr40Auth } from "@/components/kr40-auth-provider";
import { Kr40Shell } from "@/components/kr40-shell";
import { Kr40SignIn } from "@/components/kr40-sign-in";
import {
  fetchLearnerWorkspace,
  recordBossBattle,
  recordConversationAssessment,
  recordEvidence,
  recordLearningSession,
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

function strandValue(value: unknown): StrandKey {
  return typeof value === "string" && (Object.values(FourStrand) as readonly string[]).includes(value)
    ? value as StrandKey
    : FourStrand.OUTPUT;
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

function planActivitiesFromSnapshot(raw: PwaLearnerWorkspace["snapshot"]): Partial<Record<StrandKey, PlanActivityView>> {
  const activities: Partial<Record<StrandKey, PlanActivityView>> = {};
  for (const strand of raw.today.strands) {
    const activity = recordValue(strand.activity);
    const title = typeof activity.title === "string" && activity.title.trim() ? activity.title : undefined;
    if (!title) continue;
    activities[strand.strand] = {
      title,
      ...(typeof activity.reason === "string" ? { reason: activity.reason } : {}),
      ...(typeof activity.explanation === "string" ? { explanation: activity.explanation } : {}),
    };
  }
  return activities;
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
  ] as const) {
    if (typeof value[key] === "number" && Number.isFinite(value[key])) metrics[key] = value[key] as never;
  }
  if (Array.isArray(value.weakGrammar)) metrics.weakGrammar = stringList(value.weakGrammar);
  if (Array.isArray(value.strengths)) metrics.strengths = stringList(value.strengths);
  return metrics;
}

function workspaceData(workspace: PwaLearnerWorkspace, ownerUid: string): Kr40ViewData {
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

  return { ownerUid, items, itemProgress, scenarios, sessions, assessments, conferenceDraft };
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
        const workspace = await fetchLearnerWorkspace();
        if (cancelled) return;
        const snapshot = adaptLearningSnapshot(snapshotToDomain(workspace.snapshot), {
          date: workspace.date,
          planActivities: planActivitiesFromSnapshot(workspace.snapshot),
          completedBossBattleTypes: completedBossBattleTypes(workspace),
        });
        setState({ ownerUid, snapshot, status: snapshot.hasEvidence ? "ready" : "baseline", error: null, data: workspaceData(workspace, ownerUid) });
      } catch (error) {
        if (cancelled) return;
        const offline = typeof navigator !== "undefined" && navigator.onLine === false;
        setState({ ownerUid, snapshot: baseline, status: offline ? "offline" : "error", error: errorText(error) });
      }
    }

    void load();
    return () => { cancelled = true; };
  }, [authLoading, authStatus, baseline, bootstrap, configured, refreshToken, uid]);

  const runAction = useCallback(async (key: string, operation: () => Promise<unknown>) => {
    if (pending.current.has(key)) return;
    pending.current.add(key);
    redrawPending((value) => value + 1);
    setActionError(null);
    setLastAction(null);
    try {
      await operation();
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
    () => recordLearningSession({
      type: intent.strand,
      strand: intent.strand,
      durationSec: Math.max(1, Math.round(intent.minutes * 60)),
      notes: "Quick log from Today.",
    }),
  ), [runAction]);

  const onRecordSession = useCallback((intent: SessionIntent) => runAction(
    intent.type === "conversation" && intent.scenarioId
      ? `assess-${intent.scenarioId}`
      : `session-${intent.type}-${intent.scenarioId ?? intent.strand ?? "general"}`,
    () => recordLearningSession({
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

  const onRecordReview = useCallback((intent: ReviewIntent) => runAction(
    `review-${intent.itemId}-${intent.type}`,
    () => recordReviewResults({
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
    `assess-${intent.scenarioId}`,
    () => recordConversationAssessment(assessmentPayload(intent)),
  ), [runAction]);

  const onRealBossBattle = useCallback((intent: AssessmentIntent) => runAction(
    `boss-${intent.assessmentType ?? "checkpoint"}-${intent.scenarioId}`,
    () => recordBossBattle(assessmentPayload(intent)),
  ), [runAction]);

  const onRecordEvidence = useCallback((intent: EvidenceIntent) => runAction(
    actionKeyForEvidence(intent),
    () => recordEvidence({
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
    async () => {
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
        ...(Object.keys(me).length ? { me } : {}),
        ...(Object.keys(research).length ? { research } : {}),
      });
    },
  ), [runAction]);

  const controller = useMemo<Kr40Controller>(() => ({
    onLogMinutes,
    onRecordSession,
    onAssessScenario: onRealAssessment,
    onRecordBossBattle: onRealBossBattle,
    onRecordReview,
    onRecordEvidence,
    onSaveConferenceDraft,
    onRetry: async () => setRefreshToken((value) => value + 1),
    isPending: (key) => pending.current.has(key),
    actionError,
    lastAction,
  }), [actionError, lastAction, onLogMinutes, onRecordEvidence, onRealAssessment, onRealBossBattle, onRecordReview, onRecordSession, onSaveConferenceDraft]);

  const signedOut = !authLoading && (authStatus !== "authenticated" || !configured || !uid);
  const ownerMatches = state.ownerUid === uid;
  const visibleStatus: Kr40DataStatus = signedOut
    ? "signed_out"
    : !ownerMatches || state.status === "signed_out"
      ? "loading"
      : state.status;
  const visibleSnapshot = signedOut || !ownerMatches ? baseline : state.snapshot;
  const visibleData = signedOut || !ownerMatches ? undefined : state.data;

  return (
    <>
      {signedOut ? (
        <section className="kr40-auth-prompt" aria-labelledby="kr40-auth-heading">
          <div>
            <p className="section-label">Personal evidence ledger</p>
            <h1 id="kr40-auth-heading">Sign in to start your private KR40 route.</h1>
            <p>Reference guidance stays available below. Your evidence, sessions, and derived progress load only after Firebase sign-in.</p>
          </div>
          <Kr40SignIn bootstrapOnSignIn={false} />
        </section>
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
