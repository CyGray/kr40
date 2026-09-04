import { CONFERENCE_RELEVANCE_THRESHOLD, FULL_DAY_TARGET_MINUTES, READINESS_WEIGHTS, STRAND_MINIMUM_MINUTES, STRAND_TARGET_MINUTES } from "./constants";
import { deriveItemProgress, evidenceObservationMetadata, evidenceOutcomeFor, evidenceStrengthFor } from "./mastery";
import { deriveFragileItems } from "./fragility";
import { deriveSevenDayMomentum } from "./momentum";
import { clampScore, clampUnit, roundScore } from "./numbers";
import { missionDayAt, toMissionDate } from "./mission";
import { PLANNER_TUNING, SKILL_PROFICIENCY_TUNING } from "./tuning";
import type {
  AdaptiveDailyPlanInput,
  CurriculumActivity,
  CurriculumPlan,
  DailyLog,
  DailyPlanMode,
  BossProximity,
  DerivedReadiness,
  DerivedSkillRecord,
  Evidence,
  EvidenceResult,
  ItemProgress,
  LearningItem,
  LearningSession,
  LearnerSummary,
  MomentumSummary,
  PlannerHistoryEntry,
  ProductiveCounts,
  ReadinessBreakdown,
  SkillKey,
  SkillRecords,
  SkillScores,
  StrandKey,
  StrandMinutes,
} from "./types";
import { ALL_SKILLS, ALL_STRANDS, EvidenceType, Skill } from "./types";

export interface LearnerProjectionInput {
  sessions: readonly LearningSession[];
  evidence: readonly Evidence[];
  itemProgress?: readonly ItemProgress[];
  items?: readonly LearningItem[];
  dailyLogs?: readonly DailyLog[];
  nextBoss?: BossProximity;
  asOf: string;
  /**
   * Active study-day ordinal supplied by the mission timeline. The planner
   * keeps its existing calendar fallback for pure/unit callers that do not
   * have durable timeline context.
   */
  missionDay?: number;
}

interface Observation {
  score: number;
  confidence: number;
  /** How safely this observation generalizes beyond its exact practice task. */
  proficiencyReach: number;
  contextKey: string;
  evidence: boolean;
  success?: boolean;
  at: string;
}

type ObservationMap = Record<SkillKey, Observation[]>;

interface EvidenceTarget {
  skill: SkillKey;
  /** Semantic fit. It reduces confidence; it never changes the observed result. */
  strength: number;
}

function emptyObservationMap(): ObservationMap {
  return Object.fromEntries(ALL_SKILLS.map((skill) => [skill, []])) as unknown as ObservationMap;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function ratio(value: number | undefined): number | undefined {
  return value === undefined ? undefined : clampUnit(value);
}

function addObservation(
  map: ObservationMap,
  skill: SkillKey,
  score: number,
  confidence: number,
  at: string,
  evidence: boolean,
  success?: boolean,
  proficiencyReach = 1,
  contextKey = "unknown",
): void {
  map[skill].push({
    score: clampUnit(score),
    confidence: clampUnit(confidence),
    proficiencyReach: clampUnit(proficiencyReach),
    contextKey,
    evidence,
    success,
    at,
  });
}

function evidenceProficiencyReach(event: Evidence): number {
  if (event.source === "assessment") return SKILL_PROFICIENCY_TUNING.assessmentEvidenceReach;
  if (event.itemId) return SKILL_PROFICIENCY_TUNING.itemEvidenceReach;
  if (event.sessionId) return SKILL_PROFICIENCY_TUNING.sessionEvidenceReach;
  return SKILL_PROFICIENCY_TUNING.standaloneEvidenceReach;
}

function evidenceContextKey(event: Evidence): string {
  const context = evidenceObservationMetadata(event).context;
  if (event.itemId) return `item:${event.itemId}|context:${context ?? "unknown"}`;
  if (event.sessionId) return `session:${event.sessionId}`;
  return `evidence:${event.type}`;
}

function eventScore(result: EvidenceResult | undefined): number {
  if (result === "success") return 1;
  if (result === "failure") return 0;
  return 0.5;
}

function defaultEvidenceConfidence(event: Evidence): number {
  // Missing confidence is still useful observation, but not certainty.
  return clampUnit(event.confidence ?? 0.75);
}

function itemHasTag(item: LearningItem | undefined, ...wanted: string[]): boolean {
  if (!item) return false;
  const tags = new Set(item.tags.map((tag) => tag.trim().toLowerCase()));
  return wanted.some((tag) => tags.has(tag));
}

function isConferenceRelevant(item: LearningItem | undefined): boolean {
  return Boolean(
    item &&
      (item.conferenceRelevance >= CONFERENCE_RELEVANCE_THRESHOLD ||
        itemHasTag(item, "conference", "professor", "research", "academic", "iw-fcv")),
  );
}

/**
 * Pronunciation is deliberately opt-in. A normal production/fluency event
 * proves productive language, not sound quality; callers must tag compatible
 * evidence explicitly (or tag the linked item).
 */
function isPronunciationCompatible(event: Evidence, item: LearningItem | undefined): boolean {
  const metadata = event.metadata;
  const tagged = metadata?.pronunciation === true ||
    metadata?.pronunciationCompatible === true ||
    metadata?.pronunciationEvidence === true ||
    metadata?.observation === "pronunciation" ||
    metadata?.observation === "phonetic" ||
    itemHasTag(item, "pronunciation", "phonetic");
  return tagged;
}

function itemTargets(item: LearningItem | undefined): EvidenceTarget[] {
  if (!item) return [];
  switch (item.type) {
    case "lexeme":
      return [{ skill: Skill.PRODUCTIVE_VOCABULARY, strength: 0.9 }];
    case "grammar":
      return [{ skill: Skill.GRAMMAR_CHUNKS, strength: 0.85 }];
    case "chunk":
      return [
        { skill: Skill.PRODUCTIVE_VOCABULARY, strength: 0.8 },
        { skill: Skill.GRAMMAR_CHUNKS, strength: 0.7 },
      ];
  }
  return [];
}

function targetForCaller(
  event: Evidence,
  allowed: readonly SkillKey[],
): SkillKey | undefined {
  return event.skill && allowed.includes(event.skill) ? event.skill : undefined;
}

/**
 * Map an evidence event to skills it can actually observe. The optional
 * caller-selected skill is only a hint inside a type-compatible set; it can
 * never turn recognition into productive mastery or assign pronunciation.
 */
function semanticEvidenceTargets(event: Evidence, item: LearningItem | undefined): EvidenceTarget[] {
  const itemTargetsForEvent = itemTargets(item);
  const target = (skill: SkillKey, strength: number): EvidenceTarget => ({ skill, strength });
  const withItemTargets = (fallback: EvidenceTarget[]): EvidenceTarget[] => {
    const targets = itemTargetsForEvent.length > 0 ? itemTargetsForEvent : fallback;
    const caller = event.skill && targets.find((candidate) => candidate.skill === event.skill);
    // Caller skill can select a semantically valid target, but cannot add one.
    return caller ? [caller] : targets;
  };

  switch (event.type) {
    case EvidenceType.ENCOUNTER:
      // Exposure updates item progress, not demonstrated skill records.
      return [];
    case EvidenceType.RECOGNITION_SUCCESS:
    case EvidenceType.RECOGNITION_FAILURE: {
      const targets: EvidenceTarget[] = [target(Skill.LISTENING, 0.6)];
      if (item?.type === "grammar") targets.push(target(Skill.GRAMMAR_CHUNKS, 0.55));
      if (item?.type === "chunk") targets.push(target(Skill.GRAMMAR_CHUNKS, 0.45));
      if (!item && event.skill === Skill.GRAMMAR_CHUNKS) {
        targets.push(target(Skill.GRAMMAR_CHUNKS, 0.4));
      }
      const caller = targetForCaller(event, [Skill.LISTENING, Skill.GRAMMAR_CHUNKS]);
      return caller ? targets.filter((candidate) => candidate.skill === caller) : targets;
    }
    case EvidenceType.PROMPTED_RECALL_SUCCESS:
    case EvidenceType.PROMPTED_RECALL_FAILURE: {
      const targets = withItemTargets([
        target(Skill.PRODUCTIVE_VOCABULARY, 0.7),
        target(Skill.GRAMMAR_CHUNKS, 0.65),
      ]);
      const caller = targetForCaller(event, [Skill.PRODUCTIVE_VOCABULARY, Skill.GRAMMAR_CHUNKS]);
      return caller ? targets.filter((candidate) => candidate.skill === caller) : targets;
    }
    case EvidenceType.SPONTANEOUS_PRODUCTION_SUCCESS:
    case EvidenceType.PRODUCTION_ERROR: {
      const targets: EvidenceTarget[] = [target(Skill.SPEAKING, 0.95)];
      targets.push(...itemTargetsForEvent);
      if (isConferenceRelevant(item)) targets.push(target(Skill.CONFERENCE, 0.65));
      if (isPronunciationCompatible(event, item)) targets.push(target(Skill.PRONUNCIATION, 0.55));
      return targets;
    }
    case EvidenceType.LISTENING_COMPREHENSION_SUCCESS:
    case EvidenceType.LISTENING_COMPREHENSION_FAILURE: {
      const targets: EvidenceTarget[] = [target(Skill.LISTENING, 0.95)];
      if (item?.type === "grammar") targets.push(target(Skill.GRAMMAR_CHUNKS, 0.25));
      return targets;
    }
    case EvidenceType.FLUENCY_SUCCESS: {
      const targets: EvidenceTarget[] = [
        target(Skill.AUTOMATICITY, 0.95),
        target(Skill.SPEAKING, 0.55),
      ];
      if (isPronunciationCompatible(event, item)) targets.push(target(Skill.PRONUNCIATION, 0.55));
      return targets;
    }
    case EvidenceType.REPAIR_SUCCESS:
    case EvidenceType.REPAIR_FAILURE:
      return [target(Skill.SPEAKING, 0.8), target(Skill.CONFERENCE, 0.7)];
  }
}

function addEvidenceObservations(
  map: ObservationMap,
  evidence: readonly Evidence[],
  items: readonly LearningItem[] = [],
): void {
  const itemMap = new Map(items.map((item) => [item.id, item]));
  for (const event of evidence) {
    const result = evidenceOutcomeFor(event);
    // Encounter is durable exposure, not a demonstrated skill outcome.
    if (result === "neutral") continue;
    const item = event.itemId ? itemMap.get(event.itemId) : undefined;
    const observationStrength = evidenceStrengthFor(event);
    for (const target of semanticEvidenceTargets(event, item)) {
      addObservation(
        map,
        target.skill,
        eventScore(result) * observationStrength,
        defaultEvidenceConfidence(event) * target.strength * observationStrength,
        event.createdAt,
        true,
        result === "success" ? true : result === "failure" ? false : undefined,
        evidenceProficiencyReach(event),
        evidenceContextKey(event),
      );
    }
  }
}

function addSessionObservations(map: ObservationMap, sessions: readonly LearningSession[]): void {
  for (const session of sessions) {
    const metrics = session.metrics;
    if (!metrics) continue;
    const at = session.endedAt ?? session.startedAt;
    const koreanRatio = ratio(finite(metrics.koreanRatio));
    if (koreanRatio !== undefined) {
      addObservation(map, Skill.SPEAKING, koreanRatio, 0.6, at, false, undefined, 1, `session:${session.id}`);
      if (session.scenarioId || session.type === "conversation") {
        addObservation(map, Skill.CONFERENCE, koreanRatio, 0.35, at, false, undefined, 1, `session:${session.id}`);
      }
    }

    const comprehensionAttempts = finite(metrics.comprehensionAttempts);
    const comprehensionSuccesses = finite(metrics.comprehensionSuccesses);
    if (
      comprehensionAttempts !== undefined &&
      comprehensionAttempts > 0 &&
      comprehensionSuccesses !== undefined
    ) {
      addObservation(
        map,
        Skill.LISTENING,
        comprehensionSuccesses / comprehensionAttempts,
        0.7,
        at,
        false,
        undefined,
        1,
        `session:${session.id}`,
      );
    }

    const productiveItems = finite(metrics.productiveItemsObserved);
    if (productiveItems !== undefined) {
      addObservation(
        map,
        Skill.PRODUCTIVE_VOCABULARY,
        Math.min(1, productiveItems / 20),
        0.55,
        at,
        false,
        undefined,
        1,
        `session:${session.id}`,
      );
    }

    const repairAttempts = finite(metrics.repairAttempts);
    const successfulRepairs = finite(metrics.successfulRepairs);
    if (repairAttempts !== undefined && repairAttempts > 0 && successfulRepairs !== undefined) {
      const repairRatio = successfulRepairs / repairAttempts;
      addObservation(map, Skill.SPEAKING, repairRatio, 0.45, at, false, undefined, 1, `session:${session.id}`);
      addObservation(map, Skill.CONFERENCE, repairRatio, 0.3, at, false, undefined, 1, `session:${session.id}`);
    }

    const latency = finite(metrics.responseLatencyMs);
    if (latency !== undefined) {
      addObservation(map, Skill.AUTOMATICITY, 1 - Math.min(1, latency / 5_000), 0.45, at, false, undefined, 1, `session:${session.id}`);
    }

    const englishEscapes = finite(metrics.englishEscapes);
    if (englishEscapes !== undefined) {
      addObservation(
        map,
        Skill.AUTOMATICITY,
        1 - Math.min(1, Math.max(0, englishEscapes) / 10),
        0.35,
        at,
        false,
        undefined,
        1,
        `session:${session.id}|english-escapes`,
      );
    }

    const continuousKoreanSeconds = finite(metrics.continuousKoreanSeconds);
    if (continuousKoreanSeconds !== undefined) {
      addObservation(
        map,
        Skill.AUTOMATICITY,
        Math.min(1, Math.max(0, continuousKoreanSeconds) / 60),
        0.4,
        at,
        false,
        undefined,
        1,
        `session:${session.id}|continuous-korean`,
      );
    }

    const clausesObserved = finite(metrics.clausesObserved);
    if (clausesObserved !== undefined) {
      addObservation(
        map,
        Skill.AUTOMATICITY,
        Math.min(1, Math.max(0, clausesObserved) / 8),
        0.35,
        at,
        false,
        undefined,
        1,
        `session:${session.id}|clauses`,
      );
    }
  }
}

function recordFromObservations(skill: SkillKey, observations: readonly Observation[]): DerivedSkillRecord {
  if (observations.length === 0) {
    return {
      skill,
      score: null,
      confidence: 0,
      evidenceCount: 0,
      sessionCount: 0,
      successfulEvidenceCount: 0,
      failedEvidenceCount: 0,
      known: false,
    };
  }

  const totalConfidence = observations.reduce((sum, observation) => sum + observation.confidence, 0);
  const evidenceCount = observations.filter((observation) => observation.evidence).length;
  const sessionCount = observations.filter((observation) => !observation.evidence).length;
  const successfulEvidenceCount = observations.filter(
    (observation) => observation.evidence && observation.success === true,
  ).length;
  const failedEvidenceCount = observations.filter(
    (observation) => observation.evidence && observation.success === false,
  ).length;
  const latest = observations
    .map((observation) => observation.at)
    .sort()
    .at(-1);
  // An explicitly zero-confidence event is not a usable skill observation.
  // Keep its audit count, but do not manufacture a precise zero score.
  if (totalConfidence <= 1e-9) {
    return {
      skill,
      score: null,
      confidence: 0,
      evidenceCount,
      sessionCount,
      successfulEvidenceCount,
      failedEvidenceCount,
      known: false,
      ...(latest ? { updatedAt: latest } : {}),
    };
  }
  const proficiencyWeight = observations.reduce(
    (sum, observation) => sum + observation.confidence * observation.proficiencyReach,
    0,
  );
  const weightedScore = observations.reduce(
    (sum, observation) => sum + observation.score * observation.confidence * observation.proficiencyReach,
    0,
  );
  const averageConfidence = totalConfidence / observations.length;
  // A single observation is useful but should not read as a settled skill.
  const sampleCoverage = 1 - 1 / (observations.length + 1);
  const evidenceCoverage = clampUnit(
    proficiencyWeight / SKILL_PROFICIENCY_TUNING.evidenceWeightForFullScale,
  );
  const contextCount = new Set(observations.map((observation) => observation.contextKey)).size;
  const breadthCoverage = SKILL_PROFICIENCY_TUNING.minimumBreadthFactor +
    (1 - SKILL_PROFICIENCY_TUNING.minimumBreadthFactor) *
      clampUnit(contextCount / SKILL_PROFICIENCY_TUNING.contextsForFullBreadth);
  const observedPerformance = weightedScore / Math.max(proficiencyWeight, 1e-9);
  return {
    skill,
    score: roundScore(observedPerformance * evidenceCoverage * breadthCoverage * 100),
    confidence: clampUnit(averageConfidence * sampleCoverage),
    evidenceCount,
    sessionCount,
    successfulEvidenceCount,
    failedEvidenceCount,
    known: true,
    ...(latest ? { updatedAt: latest } : {}),
  };
}

/** Derive all skill records without assigning direct mastery or readiness. */
export function deriveSkillRecords(
  input: Pick<LearnerProjectionInput, "evidence" | "sessions" | "items">,
): SkillRecords {
  const observations = emptyObservationMap();
  addEvidenceObservations(observations, input.evidence, input.items);
  addSessionObservations(observations, input.sessions);
  const records = Object.fromEntries(
    ALL_SKILLS.map((skill) => [skill, recordFromObservations(skill, observations[skill])]),
  ) as SkillRecords;
  return records;
}

export const deriveSkills = deriveSkillRecords;
export const deriveSkillBreakdown = deriveSkillRecords;
export const deriveSkillRecordsFromEvidence = deriveSkillRecords;

export function skillScoresFromRecords(records: SkillRecords): SkillScores {
  return Object.fromEntries(
    ALL_SKILLS.map((skill) => [skill, records[skill].score ?? 0]),
  ) as unknown as SkillScores;
}

// A readiness headline is useful only once observations cover a meaningful
// portion of the mission rubric. The score itself always keeps the complete
// fixed denominator; these thresholds only decide whether it is labelled
// known, so one successful event can never become 100% readiness.
const READINESS_RECORD_CONFIDENCE_THRESHOLD = 0.15;
const READINESS_KNOWN_WEIGHT_THRESHOLD = 0.4;

export function deriveReadiness(records: SkillRecords): DerivedReadiness {
  const breakdown: ReadinessBreakdown[] = ALL_SKILLS.map((skill) => {
    const record = records[skill];
    const score = clampScore(record.score ?? 0);
    const weight = READINESS_WEIGHTS[skill];
    return { skill, score, weight, contribution: score * weight };
  });
  const confidenceQualified = ALL_SKILLS.filter(
    (skill) => records[skill].known && records[skill].confidence >= READINESS_RECORD_CONFIDENCE_THRESHOLD,
  );
  const observedWeight = confidenceQualified.reduce(
    (sum, skill) => sum + READINESS_WEIGHTS[skill],
    0,
  );
  if (observedWeight <= 0) {
    return { score: null, confidence: 0, known: false, breakdown };
  }
  // Keep unknown skills in the denominator. Do not renormalize over only the
  // observed records: an isolated speaking success is at most its 25% rubric
  // contribution, with the rest remaining explicitly unknown.
  const score = roundScore(
    ALL_SKILLS.reduce((sum, skill) => sum + (records[skill].score ?? 0) * READINESS_WEIGHTS[skill], 0),
  );
  const confidence = clampUnit(
    ALL_SKILLS.reduce(
      (sum, skill) => sum + records[skill].confidence * READINESS_WEIGHTS[skill],
      0,
    ),
  );
  return {
    score,
    confidence,
    known: observedWeight >= READINESS_KNOWN_WEIGHT_THRESHOLD,
    breakdown,
  };
}

export const deriveConferenceReadiness = deriveReadiness;

function stageRank(stage: ItemProgress["stage"]): number {
  switch (stage) {
    case "automatic": return 5;
    case "productive": return 4;
    case "recallable": return 3;
    case "recognizable": return 2;
    case "encountered": return 1;
    default: return 0;
  }
}

export function deriveProductiveCounts(progress: readonly ItemProgress[]): ProductiveCounts {
  const recognized = progress.filter(
    (item) => stageRank(item.stage) >= 2 || item.recognitionCount > 0 || item.listeningComprehensionCount > 0,
  ).length;
  const recallable = progress.filter(
    (item) => stageRank(item.stage) >= 3 || item.recallCount > 0,
  ).length;
  const productiveItems = progress.filter(
    (item) => stageRank(item.stage) >= 4 || item.spontaneousProductionCount > 0,
  );
  const automatic = progress.filter(
    (item) => stageRank(item.stage) >= 5 || item.automaticity >= 0.7,
  ).length;
  return {
    recognized,
    recallable,
    productive: productiveItems.length,
    automatic,
    productiveItemIds: productiveItems.map((item) => item.itemId).sort(),
  };
}

export const deriveProductiveItemCounts = deriveProductiveCounts;

function asOfMillis(asOf: string): number {
  const result = Date.parse(asOf);
  return Number.isNaN(result) ? 0 : result;
}

export function deriveDueItems(
  progress: readonly ItemProgress[],
  asOf: string,
): { dueItems: number; dueItemIds: string[] } {
  const now = asOfMillis(asOf);
  const due = progress
    .filter((item) => item.dueAt !== undefined && Date.parse(item.dueAt) <= now)
    .sort((left, right) => left.itemId.localeCompare(right.itemId));
  return { dueItems: due.length, dueItemIds: due.map((item) => item.itemId) };
}

export const deriveDueItemCount = deriveDueItems;

function itemLabel(event: Evidence, items: ReadonlyMap<string, LearningItem>): string {
  const item = event.itemId ? items.get(event.itemId) : undefined;
  return item?.korean || event.itemId || event.skill || event.type;
}

function addUnique(target: string[], value: string, limit: number): void {
  if (!value || target.includes(value) || target.length >= limit) return;
  target.push(value);
}

function evidenceRecencyKey(event: Evidence): string {
  return event.itemId
    ? `item:${event.itemId}|skill:${event.skill ?? ""}`
    : `skill:${event.skill ?? event.type}`;
}

export function deriveRecentSignals(
  sessions: readonly LearningSession[],
  evidence: readonly Evidence[],
  items: readonly LearningItem[] = [],
  limit = 5,
): { recentWins: string[]; recentProblems: string[] } {
  const wins: string[] = [];
  const problems: string[] = [];
  const itemMap = new Map(items.map((item) => [item.id, item]));
  const orderedSessions = sessions
    .slice()
    .sort((left, right) => asOfMillis(right.endedAt ?? right.startedAt) - asOfMillis(left.endedAt ?? left.startedAt))
    .slice(0, PLANNER_TUNING.recentSessionWindow);
  for (const session of orderedSessions) {
    for (const win of session.metrics?.strengths ?? []) addUnique(wins, win, limit);
    for (const problem of session.metrics?.weakGrammar ?? []) addUnique(problems, problem, limit);
  }
  const orderedEvidence = evidence.slice().sort((left, right) => {
    const dateOrder = asOfMillis(right.createdAt) - asOfMillis(left.createdAt);
    return dateOrder || right.id.localeCompare(left.id);
  }).slice(0, PLANNER_TUNING.recentEvidenceWindow);
  // One current result per item/skill. Older failures must not keep driving
  // repair after a later success for same observation target.
  const latestByTarget = new Map<string, Evidence>();
  for (const event of orderedEvidence) {
    const key = evidenceRecencyKey(event);
    if (!latestByTarget.has(key)) latestByTarget.set(key, event);
  }
  for (const event of orderedEvidence) {
    if (latestByTarget.get(evidenceRecencyKey(event)) !== event) continue;
    const label = itemLabel(event, itemMap);
    const result = evidenceOutcomeFor(event);
    if (result === "success") {
      addUnique(wins, `${event.type.replaceAll("_", " ")}: ${label}`, limit);
    } else if (result === "failure") {
      addUnique(problems, `${event.type.replaceAll("_", " ")}: ${label}`, limit);
    }
  }
  return { recentWins: wins, recentProblems: problems };
}

export const deriveWeakestAreas = (
  records: SkillRecords,
  limit = 3,
): SkillKey[] => ALL_SKILLS
  .filter((skill) => records[skill].known)
  .sort((left, right) => {
    const scoreOrder = (records[left].score ?? 0) - (records[right].score ?? 0);
    return scoreOrder || left.localeCompare(right);
  })
  .slice(0, limit);

const SKILL_TO_STRAND: Readonly<Record<SkillKey, StrandKey>> = {
  listening: "input",
  speaking: "output",
  productiveVocabulary: "output",
  grammarChunks: "study",
  automaticity: "fluency",
  pronunciation: "output",
  conference: "output",
};

function strandForWeakest(weakest: readonly SkillKey[], today: StrandMinutes): SkillKey | undefined {
  return weakest
    .slice()
    .sort((left, right) => {
      const minuteOrder = today[SKILL_TO_STRAND[left]] - today[SKILL_TO_STRAND[right]];
      return minuteOrder || left.localeCompare(right);
    })
    .at(0);
}

function activity(
  id: string,
  type: CurriculumActivity["type"],
  strand: StrandKey,
  title: string,
  reason: string,
  explanation: string,
  signals: string[],
  priority: number,
): CurriculumActivity {
  return {
    id,
    type,
    strand,
    title,
    targetMinutes: STRAND_TARGET_MINUTES[strand],
    minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    reason,
    explanation,
    signals,
    priority,
    status: "not_started",
  };
}

function missionCriticalItem(item: LearningItem): boolean {
  return item.conferenceRelevance >= CONFERENCE_RELEVANCE_THRESHOLD ||
    item.importance >= 0.85 ||
    itemHasTag(item, "conference", "professor", "research", "academic", "iw-fcv");
}

function outputIsNeglected(today: StrandMinutes): boolean {
  const otherMaximum = Math.max(today.input, today.study, today.fluency);
  return today.output < STRAND_MINIMUM_MINUTES.output ||
    (otherMaximum >= STRAND_MINIMUM_MINUTES.output && today.output < otherMaximum * PLANNER_TUNING.outputNeglectRatio);
}

function hasLargeReceptiveProductiveGap(input: NextBestActionInput): boolean {
  const progress = input.itemProgress ?? [];
  if (progress.length > 0) {
    const gap = progress.reduce(
      (sum, item) => sum + Math.max(0, item.receptiveMastery - item.productiveMastery),
      0,
    ) / progress.length;
    return gap >= PLANNER_TUNING.receptiveProductiveGap;
  }
  const listening = input.skillRecords[Skill.LISTENING];
  const productive = input.skillRecords[Skill.PRODUCTIVE_VOCABULARY];
  return listening.known && productive.known &&
    (listening.score ?? 0) - (productive.score ?? 0) >= 25;
}

function dueItemsForAction(input: NextBestActionInput): LearningItem[] {
  if (input.dueItems <= 0 || !input.items || input.items.length === 0) return [];
  const dueIds = new Set(
    input.dueItemIds ??
      input.itemProgress?.filter((item) => item.dueAt !== undefined).map((item) => item.itemId) ??
      [],
  );
  return input.items.filter((item) => dueIds.has(item.id));
}

function conferenceAction(
  id: string,
  title: string,
  reason: string,
  explanation: string,
  signals: string[],
  priority: number,
  strand: StrandKey = "output",
): CurriculumActivity {
  return activity(id, "scenario", strand, title, reason, explanation, signals, priority);
}

export interface NextBestActionInput {
  dueItems: number;
  dueItemIds?: readonly string[];
  itemProgress?: readonly ItemProgress[];
  items?: readonly LearningItem[];
  weakest: readonly SkillKey[];
  skillRecords: SkillRecords;
  today: StrandMinutes;
  missionDay: number;
  momentum?: MomentumSummary;
  recentSessions?: readonly LearningSession[];
  recentActivityIds?: readonly string[];
  recentActivities?: readonly string[];
  recentScenarioIds?: readonly string[];
  recentTopics?: readonly string[];
  recentActivityHistory?: readonly PlannerHistoryEntry[];
  recentHistory?: readonly PlannerHistoryEntry[];
  recentEvidence?: readonly Evidence[];
  recentFailures?: readonly string[];
  recentWins?: readonly string[];
  conferenceRelevance?: number;
  nextBoss?: { daysUntil: number; assessmentId?: string; conferenceRelevance?: number };
}

function historyEntries(input: NextBestActionInput): PlannerHistoryEntry[] {
  const explicit = [
    ...(input.recentActivityHistory ?? []),
    ...(input.recentHistory ?? []),
  ];
  const sessions = (input.recentSessions ?? [])
    .slice()
    .sort((left, right) => asOfMillis(right.endedAt ?? right.startedAt) - asOfMillis(left.endedAt ?? left.startedAt))
    .slice(0, PLANNER_TUNING.recentSessionWindow)
    .map((session) => ({
    ...(session.activityId ? { activityId: session.activityId } : {}),
    ...(session.scenarioId ? { scenarioId: session.scenarioId } : {}),
    ...(session.topic ? { topic: session.topic } : {}),
    ...(session.strand ? { strand: session.strand } : {}),
    }));
  const ids = [
    ...(input.recentActivityIds ?? []),
    ...(input.recentActivities ?? []),
  ].map((activityId) => ({ activityId }));
  const scenarios = (input.recentScenarioIds ?? []).map((scenarioId) => ({ scenarioId }));
  const topics = (input.recentTopics ?? []).map((topic) => ({ topic }));
  // Adapters provide these collections newest-first. Keep only bounded recent
  // context; planner cooldown must not be held hostage by lifetime history.
  return [...explicit, ...sessions, ...ids, ...scenarios, ...topics]
    .slice(0, PLANNER_TUNING.recentHistoryWindow);
}

function actionTopic(action: CurriculumActivity): string {
  return action.id
    .replace(/^next-/, "")
    .replace(/^adaptive-/, "")
    .replace(/-(?:retrieval|conversation|dialogue|repeat|chunks|output|input|study|fluency|simulation)$/, "")
    .toLowerCase();
}

function actionIsRecent(action: CurriculumActivity, input: NextBestActionInput): boolean {
  const history = historyEntries(input);
  const activityIds = new Set(history.map((entry) => entry.activityId).filter(Boolean));
  if (activityIds.has(action.id)) return true;
  const scenarioIds = new Set(history.map((entry) => entry.scenarioId).filter(Boolean));
  if (history.some((entry) => entry.scenarioId === action.id || entry.activityId === action.id)) return true;
  if ((action.scenarioIds ?? []).some((scenarioId) => scenarioIds.has(scenarioId))) return true;
  const topic = actionTopic(action);
  const topics = history
    .map((entry) => entry.topic ?? entry.scenarioId)
    .filter((value): value is string => Boolean(value))
    .map((value) => value.toLowerCase().replace(/[^a-z0-9]+/g, "-"));
  if (topic && topics.some((recent) => recent === topic || recent.includes(topic) || topic.includes(recent))) return true;
  const actionId = action.id.toLowerCase();
  if (history.some((entry) => {
    const recent = (entry.activityId ?? entry.scenarioId ?? "").toLowerCase();
    return recent !== "" && (recent === actionId || recent.includes(actionId) || actionId.includes(recent));
  })) return true;
  // A same-strand run is a diversity problem even when old adapters only
  // persist strand/session data. Unlabelled strand-only sessions stay neutral.
  const sameStrand = history.filter((entry) => entry.strand === action.strand);
  return sameStrand.length >= PLANNER_TUNING.diversitySessionCount ||
    (sameStrand.length > 0 && sameStrand.some((entry) => entry.activityId || entry.scenarioId || entry.topic));
}

function actionIsUrgent(action: CurriculumActivity): boolean {
  const signals = new Set(action.signals ?? []);
  return signals.has("mission-critical-due") || signals.has("simulation-priority") || signals.has("boss-proximity");
}

function candidateSummary(
  action: CurriculumActivity,
  input: NextBestActionInput,
  extra: readonly string[] = [],
): string[] {
  const weakest = input.weakest[0] ?? "none";
  const minimumStrand = ALL_STRANDS
    .slice()
    .sort((left, right) => input.today[left] - input.today[right] || left.localeCompare(right))[0];
  const missionCriticalDue = dueItemsForAction(input).filter(missionCriticalItem).length;
  return [
    `candidate:final-simulation:${input.missionDay >= PLANNER_TUNING.finalSimulationDay ? "eligible" : "deferred"}`,
    `candidate:boss:${input.nextBoss && input.nextBoss.daysUntil <= PLANNER_TUNING.bossProximityDays ? "eligible" : "deferred"}`,
    `candidate:conference-critical:${missionCriticalDue > 0 ? "eligible" : "deferred"}`,
    `candidate:output-retrieval:${outputIsNeglected(input.today) ? "eligible" : "deferred"}`,
    `candidate:due-review:${input.dueItems > 0 ? "eligible" : "deferred"}`,
    `candidate:weakest-skill:${weakest}`,
    `selected:${action.id}`,
    `priority:${action.priority ?? 99}`,
    `due-items:${Math.max(0, Math.trunc(input.dueItems))}`,
    `weakest:${weakest}`,
    `least-complete:${minimumStrand}`,
    `mission-day:${Math.max(1, Math.trunc(input.missionDay))}`,
    ...extra,
  ];
}

function withDiagnostics(
  action: CurriculumActivity,
  input: NextBestActionInput,
  extraCandidates: readonly string[] = [],
): CurriculumActivity {
  const reasons = [...new Set([
    ...(action.reason ? [action.reason] : []),
    ...(action.explanation ? [action.explanation] : []),
  ])];
  const sourceSignals = [...new Set(action.signals ?? [])];
  const diagnostics = {
    priority: action.priority ?? 99,
    reasons,
    sourceSignals,
    candidateSummary: candidateSummary(action, input, extraCandidates),
  };
  return {
    ...action,
    diagnostics,
    reasons,
    sourceSignals,
    candidateSummary: diagnostics.candidateSummary,
  };
}

function diverseAlternative(input: NextBestActionInput, selected: CurriculumActivity): CurriculumActivity {
  const history = historyEntries(input);
  const recentStrands = new Set(
    history
      .slice(0, PLANNER_TUNING.cooldownSessionCount)
      .map((entry) => entry.strand)
      .filter((strand): strand is StrandKey => Boolean(strand)),
  );
  const strand = ALL_STRANDS
    .filter((candidate) => candidate !== selected.strand && !recentStrands.has(candidate))
    .sort((left, right) => input.today[left] - input.today[right] || left.localeCompare(right))[0] ??
    ALL_STRANDS
      .filter((candidate) => candidate !== selected.strand)
      .sort((left, right) => input.today[left] - input.today[right] || left.localeCompare(right))[0] ??
    selected.strand;
  const commonSignals = [...new Set([...(selected.signals ?? []), "recommendation-cooldown", "strand-diversity"] )];
  const alternate = strand === "input"
    ? activity("next-input-dialogue-diverse", "input", "input", "Listen to a short Korean dialogue", "Input is the least-complete non-repeated strand.", "Cooldown avoids repeating the same recent recommendation while preserving Four-Strands balance.", commonSignals, Math.max(3, selected.priority ?? 3))
    : strand === "study"
      ? activity("next-study-chunks-diverse", "study", "study", "Retrieve useful Korean chunks", "Study is the least-complete non-repeated strand.", "Cooldown avoids repeating the same recent recommendation while preserving Four-Strands balance.", commonSignals, Math.max(3, selected.priority ?? 3))
      : strand === "fluency"
        ? activity("next-fluency-repeat-diverse", "fluency", "fluency", "Repeat familiar speech faster", "Fluency is the least-complete non-repeated strand.", "Cooldown avoids repeating the same recent recommendation while preserving Four-Strands balance.", commonSignals, Math.max(3, selected.priority ?? 3))
        : activity("next-output-conversation-diverse", "output", "output", input.missionDay > PLANNER_TUNING.conferencePhaseDay ? "Run a conference conversation" : "Practice a short Korean conversation", "Output is the least-complete non-repeated strand.", "Cooldown avoids repeating the same recent recommendation while preserving Four-Strands balance.", commonSignals, Math.max(3, selected.priority ?? 3));
  return alternate;
}

/** Pick one deterministic, explainable action from observed state. */
function deriveNextBestActionRaw(input: NextBestActionInput): CurriculumActivity {
  const weakestSkill = strandForWeakest(input.weakest, input.today);
  const minimumStrand = ALL_STRANDS
    .slice()
    .sort((left, right) => input.today[left] - input.today[right] || left.localeCompare(right))
    .at(0) as StrandKey;
  const minimumRatio = input.today[minimumStrand] / STRAND_TARGET_MINUTES[minimumStrand];
  const outputNeglected = outputIsNeglected(input.today);
  const receptiveProductiveGap = hasLargeReceptiveProductiveGap(input);
  const dueItems = dueItemsForAction(input);
  const missionCriticalDue = dueItems.filter(missionCriticalItem).length;

  // The final mission window is a hard curriculum constraint. A generic due
  // flashcard cannot displace simulation/fluency here; critical due items are
  // carried as an auditable signal for the simulation prompt.
  if (input.missionDay >= PLANNER_TUNING.finalSimulationDay) {
    return conferenceAction(
      "next-final-conference-simulation",
      "Run a conference simulation",
      missionCriticalDue > 0
        ? `${missionCriticalDue} mission-critical due item${missionCriticalDue === 1 ? "" : "s"} should be retrieved inside the simulation.`
        : "Days 36–40 prioritize conference simulation and fluent retrieval.",
      "The final mission window favors timed simulation and fluency over new grammar or generic flashcard review.",
      [
        "days-36-40",
        "simulation-priority",
        "fluency-priority",
        ...(missionCriticalDue > 0 ? ["mission-critical-due"] : []),
      ],
      1,
      "fluency",
    );
  }

  // After Day 20, conference relevance rises. A critical due item gets an
  // output action so retrieval remains productive rather than passive study.
  if (input.missionDay >= PLANNER_TUNING.conferencePhaseDay && missionCriticalDue > 0) {
    return conferenceAction(
      "next-conference-critical-retrieval",
      "Use a conference-critical item in a response",
      `${missionCriticalDue} conference-critical due item${missionCriticalDue === 1 ? "" : "s"} need${missionCriticalDue === 1 ? "s" : ""} productive retrieval.`,
      "Mission relevance and due pressure are handled with spoken conference output, not recognition-only review.",
      ["conference-priority", "mission-critical-due", "productive-retrieval"],
      1,
    );
  }

  // Output neglect and a large receptive/productive gap both outrank generic
  // due review. This is the central anti-flashcard rule in the study plan.
  if (input.nextBoss && input.nextBoss.daysUntil <= PLANNER_TUNING.bossProximityDays) {
    return conferenceAction(
      "next-boss-simulation",
      "Practice the next boss scenario",
      `The next boss is ${Math.max(0, Math.trunc(input.nextBoss.daysUntil))} day${input.nextBoss.daysUntil === 1 ? "" : "s"} away; rehearse retrieval under pressure.`,
      "Boss proximity raises scenario practice without adding catch-up minutes or displacing the Four-Strands floors.",
      ["boss-near", "boss-proximity", "scenario-priority"],
      1,
      "fluency",
    );
  }

  if (outputNeglected || receptiveProductiveGap) {
    const signals = [
      ...(outputNeglected ? ["output-neglected"] : []),
      ...(receptiveProductiveGap ? ["receptive-productive-gap", "productive-retrieval"] : []),
      ...(input.dueItems > 0 ? ["due-items-deferred"] : []),
    ];
    return conferenceAction(
      input.missionDay >= PLANNER_TUNING.conferencePhaseDay ? "next-conference-output" : "next-output-retrieval",
      input.missionDay >= PLANNER_TUNING.conferencePhaseDay ? "Run a conference conversation" : "Retrieve language aloud",
      outputNeglected
        ? "Output is materially behind the other strands; productive speaking comes before generic due review."
        : "Receptive knowledge is ahead of productive use; retrieve language aloud before more recognition.",
      input.missionDay >= PLANNER_TUNING.conferencePhaseDay
        ? "Conference-relevant output converts known language into observable productive evidence."
        : "Speaking/retrieval closes the receptive/productive gap without adding passive recognition work.",
      signals,
      1,
    );
  }

  if (
    input.missionDay >= PLANNER_TUNING.conferencePhaseDay &&
    (input.today.output < STRAND_TARGET_MINUTES.output || (input.conferenceRelevance ?? 0) >= CONFERENCE_RELEVANCE_THRESHOLD)
  ) {
    return conferenceAction(
      "next-conference-output",
      "Run a conference conversation",
      "After Day 20, mission relevance shifts toward professor and research output.",
      "Conference-relevant output now outranks adding more generic study while output remains below target.",
      [
        "conference-priority",
        ...(input.today.output < STRAND_TARGET_MINUTES.output ? ["output-below-target"] : ["conference-relevance"]),
        "mission-day-21-plus",
      ],
      2,
    );
  }

  const recentFailureCount = Math.min(
    PLANNER_TUNING.maxRecentFailureItems,
    input.recentFailures?.length ?? 0,
  ) +
    recentFailureTargetCount(input.recentEvidence) +
    recentSessionProblems(input.recentSessions);
  if (recentFailureCount > 0) {
    return conferenceAction(
      "next-repair-retrieval",
      "Repair a recent speaking failure",
      "Recent failure evidence should become another productive retrieval attempt.",
      "Failures and session problems feed the next action so the learner rehearses recovery instead of only collecting new input.",
      ["recent-failure", "repair", "productive-retrieval"],
      2,
    );
  }

  if (input.dueItems > 0) {
    return activity(
      "next-due-review",
      "review",
      "study",
      "Review due items",
      `${input.dueItems} item${input.dueItems === 1 ? "" : "s"} due; retrieval prevents decay.`,
      missionCriticalDue > 0
        ? "Mission-critical due items receive priority while all Four Strands have meaningful activity."
        : "Due-item pressure outranks new study while all Four Strands have meaningful activity.",
      ["due-items", "review-before-new", ...(missionCriticalDue > 0 ? ["mission-critical-due"] : [])],
      missionCriticalDue > 0 ? 1 : 2,
    );
  }

  if (weakestSkill && input.skillRecords[weakestSkill].known && minimumRatio >= PLANNER_TUNING.weakestSkillMinimumRatio) {
    const strand = SKILL_TO_STRAND[weakestSkill];
    const label = weakestSkill === Skill.PRODUCTIVE_VOCABULARY
      ? "productive vocabulary"
      : weakestSkill === Skill.GRAMMAR_CHUNKS
        ? "grammar and chunks"
        : weakestSkill;
    return activity(
      `next-${strand}-${weakestSkill}`,
      strand === "study" ? "study" : strand === "input" ? "input" : strand === "fluency" ? "fluency" : "output",
      strand,
      `Practice ${label}`,
      `Lowest observed skill: ${label} (${input.skillRecords[weakestSkill].score ?? 0}/100).`,
      "Skill weakness is observed from durable evidence; action targets matching Four-Strand practice.",
      ["weakest-skill", weakestSkill],
      2,
    );
  }

  if (minimumStrand === "input") {
    return activity(
      "next-input-dialogue",
      "input",
      "input",
      "Listen to a short Korean dialogue",
      "Input is today’s most neglected strand.",
      "Input minutes trail other strands, so listening restores Four-Strands balance.",
      ["neglected-strand", "input"],
      3,
    );
  }
  if (minimumStrand === "study") {
    return activity(
      "next-study-chunks",
      "study",
      "study",
      "Retrieve useful Korean chunks",
      "Deliberate study is today’s most neglected strand.",
      "Study minutes trail other strands; retrieve chunks instead of collecting passive vocabulary.",
      ["neglected-strand", "study"],
      3,
    );
  }
  if (minimumStrand === "fluency") {
    return activity(
      "next-fluency-repeat",
      "fluency",
      "fluency",
      "Repeat familiar speech faster",
      "Fluency is today’s most neglected strand.",
      "Fluency minutes trail other strands; repeat known language with less preparation.",
      ["neglected-strand", "fluency"],
      3,
    );
  }
  return activity(
    "next-output-conversation",
    "output",
    "output",
    input.missionDay >= PLANNER_TUNING.conferencePhaseDay ? "Run a conference conversation" : "Practice a short Korean conversation",
    "Output keeps productive ability ahead of passive recognition.",
    input.missionDay >= PLANNER_TUNING.conferencePhaseDay
      ? "Mission day now favors conference/research output and simulation."
      : "Output converts today’s knowledge into observable productive evidence.",
    ["output", input.missionDay >= PLANNER_TUNING.conferencePhaseDay ? "conference-priority" : "productive-practice"],
    3,
  );
}

/** Add cooldown/diversity only after urgent mission choices are selected. */
export function deriveNextBestAction(input: NextBestActionInput): CurriculumActivity {
  const selected = deriveNextBestActionRaw(input);
  if (!actionIsUrgent(selected) && actionIsRecent(selected, input)) {
    const alternate = diverseAlternative(input, selected);
    return withDiagnostics(alternate, input, [`cooldown-avoided:${selected.id}`]);
  }
  return withDiagnostics(selected, input);
}

export const nextBestAction = deriveNextBestAction;
export const explainNextBestAction = deriveNextBestAction;

function zeroStrandMinutes(): StrandMinutes {
  return { input: 0, study: 0, output: 0, fluency: 0 };
}

function dueProgressForPlan(input: AdaptiveDailyPlanInput): ItemProgress[] {
  const progress = input.itemProgress ?? [];
  const dueIds = new Set(
    input.dueItemIds ?? deriveDueItems(progress, input.asOf).dueItemIds,
  );
  const byId = new Map(progress.map((item) => [item.itemId, item]));
  const itemIds = [...dueIds].sort();
  return itemIds.map((itemId) => byId.get(itemId)).filter(
    (item): item is ItemProgress => item !== undefined,
  );
}

function productiveReviewQueue(input: AdaptiveDailyPlanInput): string[] {
  const itemMap = new Map((input.items ?? []).map((item) => [item.id, item]));
  const progress = dueProgressForPlan(input);
  const ranked = progress
    .slice()
    .sort((left, right) => {
      const leftItem = itemMap.get(left.itemId);
      const rightItem = itemMap.get(right.itemId);
      const relevance = (rightItem?.conferenceRelevance ?? 0) - (leftItem?.conferenceRelevance ?? 0);
      if (relevance !== 0) return relevance;
      const gap = (right.receptiveMastery - right.productiveMastery) -
        (left.receptiveMastery - left.productiveMastery);
      if (gap !== 0) return gap;
      const due = (left.dueAt ?? "").localeCompare(right.dueAt ?? "");
      return due || left.itemId.localeCompare(right.itemId);
    })
    .map((item) => item.itemId);
  const rankedSet = new Set(ranked);
  const explicitDue = (input.dueItemIds ?? []).filter((itemId) => !rankedSet.has(itemId)).sort();
  return [...ranked, ...explicitDue]
    // Review queue is bounded. Missed time is a signal, never a debt to dump
    // into today's target minutes.
    .slice(0, PLANNER_TUNING.maxReviewQueueItems);
}

function planMode(input: AdaptiveDailyPlanInput): DailyPlanMode {
  if (input.mode === "minimum" || input.planMode === "minimum" || input.dayMode === "minimum" || input.minimumDay || input.isMinimumDay || input.minimum) {
    return "minimum";
  }
  return input.mode ?? input.planMode ?? input.dayMode ?? input.basePlan.mode ?? "full";
}

function dayTotal(minutes: StrandMinutes): number {
  return ALL_STRANDS.reduce((sum, strand) => sum + Math.max(0, minutes[strand]), 0);
}

function historicalCatchUpSignals(input: AdaptiveDailyPlanInput, today: StrandMinutes, dueItems: number): string[] {
  const logs = input.recentDailyLogs ?? input.dailyLogs ?? [];
  const currentDate = toMissionDate(input.asOf);
  const priorLogs = logs.filter((log) => log.date < currentDate);
  const explicitMissed = Math.max(0, Math.floor(input.missedDays ?? input.missedDayCount ?? 0));
  const missed = explicitMissed > 0
    ? explicitMissed
    : priorLogs.filter((log) => dayTotal(log.minutesByStrand) <= 0).length;
  const explicitMinimum = Math.max(0, Math.floor(input.minimumDays ?? input.mvdDays ?? 0));
  const minimumDays = explicitMinimum > 0
    ? explicitMinimum
    : priorLogs.filter((log) => {
        const total = dayTotal(log.minutesByStrand);
        return total > 0 && total < FULL_DAY_TARGET_MINUTES;
      }).length;
  const neglected = ALL_STRANDS.filter((strand) => today[strand] < STRAND_MINIMUM_MINUTES[strand]).length;
  const signals = [
    ...(missed > 0 ? ["missed-day", "catch-up-needed"] : []),
    ...(minimumDays > 0 ? ["minimum-day-history"] : []),
    ...(neglected >= PLANNER_TUNING.multiNeglectThreshold ? ["multi-neglect"] : []),
    ...(dueItems > PLANNER_TUNING.duePileThreshold ? ["due-pile", "review-overload"] : []),
    ...(input.missedMinutes !== undefined && input.missedMinutes > PLANNER_TUNING.maxCatchUpMinutes
      ? ["missed-minutes-capped"]
      : []),
  ];
  return [...new Set(signals)];
}

function missionPhase(missionDay: number): string {
  if (missionDay <= 10) return "foundation";
  if (missionDay <= 20) return "conversation";
  if (missionDay <= 30) return "conference";
  if (missionDay <= 35) return "professor";
  return "simulation";
}

function minimumActivityForPlanStrand(
  base: CurriculumActivity,
  strand: StrandKey,
  nextBestAction: CurriculumActivity,
  reviewItemIds: readonly string[],
  input: AdaptiveDailyPlanInput,
): CurriculumActivity {
  if (nextBestAction.strand === strand) {
    return {
      ...nextBestAction,
      targetMinutes: STRAND_MINIMUM_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    };
  }
  // Persisted minimum plans are valid replay inputs; do not keep prefixing
  // their ids or changing their chosen 10-minute activity.
  if (base.signals?.includes("minimum-day")) {
    return {
      ...base,
      targetMinutes: STRAND_MINIMUM_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    };
  }
  if (strand === "study" && reviewItemIds.length > 0) {
    return {
      ...base,
      id: "minimum-study-review",
      type: "review",
      title: "Review the smallest useful due set",
      reason: `${reviewItemIds.length} due item${reviewItemIds.length === 1 ? "" : "s"} fit a focused 10-minute review.`,
      explanation: "Minimum Day caps review volume and keeps one short productive retrieval block.",
      signals: uniqueSignals([...(base.signals ?? []), "minimum-day", "productive-review-queue"]),
      itemIds: [...reviewItemIds],
      targetMinutes: STRAND_MINIMUM_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    };
  }
  if (strand === "fluency" && (input.nextBoss?.daysUntil ?? 99) <= PLANNER_TUNING.bossProximityDays) {
    return {
      ...base,
      id: "minimum-fluency-boss-rehearsal",
      type: "scenario",
      title: "Rehearse the next boss scenario",
      reason: "A short boss rehearsal makes urgent retrieval familiar.",
      explanation: "Minimum Day preserves forward mission work with one focused simulation block.",
      signals: uniqueSignals([...(base.signals ?? []), "minimum-day", "boss-proximity"]),
      targetMinutes: STRAND_MINIMUM_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    };
  }
  return {
    ...base,
    id: `minimum-${strand}-${base.id}`,
    title: strand === "input"
      ? "Listen to one short Korean dialogue"
      : strand === "study"
        ? "Retrieve useful Korean chunks"
        : strand === "output"
          ? "Say useful Korean aloud"
          : "Repeat familiar Korean faster",
    reason: `${strand} gets its focused 10-minute minimum block; missed time is not added to today's target.`,
    explanation: "Minimum Day selects one bounded activity per strand and keeps the total at 40 minutes.",
    signals: uniqueSignals([...(base.signals ?? []), "minimum-day", "four-strand-floor"]),
    targetMinutes: STRAND_MINIMUM_MINUTES[strand],
    minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
  };
}

function fallbackPlanActivity(strand: StrandKey): CurriculumActivity {
  const type = strand === "input" || strand === "study" || strand === "output" || strand === "fluency"
    ? strand
    : "output";
  return {
    id: `adaptive-${strand}`,
    type,
    strand,
    title: strand === "input"
      ? "Listen to useful Korean"
      : strand === "study"
        ? "Retrieve useful Korean chunks"
        : strand === "output"
          ? "Practice a short Korean conversation"
          : "Repeat familiar speech faster",
    targetMinutes: STRAND_TARGET_MINUTES[strand],
    minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
    status: "not_started",
  };
}

function activityForPlanStrand(
  basePlan: AdaptiveDailyPlanInput["basePlan"],
  strand: StrandKey,
): CurriculumActivity {
  return basePlan.activities.find((candidate) => candidate.strand === strand) ?? fallbackPlanActivity(strand);
}

/** Preserve planner signal order while making persisted-plan replays idempotent. */
function uniqueSignals(signals: readonly string[]): string[] {
  return [...new Set(signals)];
}

function recentFailureItemIds(evidence: readonly Evidence[] | undefined): string[] {
  const ordered = (evidence ?? [])
    .slice()
    .sort((left, right) => asOfMillis(right.createdAt) - asOfMillis(left.createdAt) || right.id.localeCompare(left.id))
    .slice(0, PLANNER_TUNING.recentEvidenceWindow);
  const latestByTarget = new Map<string, Evidence>();
  for (const event of ordered) {
    const key = evidenceRecencyKey(event);
    if (!latestByTarget.has(key)) latestByTarget.set(key, event);
  }
  return [...new Set(
    ordered
      .filter((event) => latestByTarget.get(evidenceRecencyKey(event)) === event)
      .filter((event) => evidenceOutcomeFor(event) === "failure" && event.itemId)
      .map((event) => event.itemId as string),
  )].slice(0, PLANNER_TUNING.maxRecentFailureItems);
}

function recentFailureTargetCount(evidence: readonly Evidence[] | undefined): number {
  const ordered = (evidence ?? [])
    .slice()
    .sort((left, right) => asOfMillis(right.createdAt) - asOfMillis(left.createdAt) || right.id.localeCompare(left.id))
    .slice(0, PLANNER_TUNING.recentEvidenceWindow);
  const latestByTarget = new Map<string, Evidence>();
  for (const event of ordered) {
    const key = evidenceRecencyKey(event);
    if (!latestByTarget.has(key)) latestByTarget.set(key, event);
  }
  return [...latestByTarget.values()]
    .filter((event) => evidenceOutcomeFor(event) === "failure")
    .length;
}

function recentSessionProblems(sessions: readonly LearningSession[] | undefined): number {
  return (sessions ?? []).slice()
    .sort((left, right) => asOfMillis(right.endedAt ?? right.startedAt) - asOfMillis(left.endedAt ?? left.startedAt))
    .slice(0, PLANNER_TUNING.recentSessionWindow)
    .filter((session) => {
    const metrics = session.metrics;
    return (metrics?.weakGrammar?.length ?? 0) > 0 ||
      (metrics?.englishEscapes ?? 0) > 0 ||
      ((metrics?.repairAttempts ?? 0) > (metrics?.successfulRepairs ?? 0));
    }).length;
}

function recentSessionWins(sessions: readonly LearningSession[] | undefined): number {
  return (sessions ?? []).slice()
    .sort((left, right) => asOfMillis(right.endedAt ?? right.startedAt) - asOfMillis(left.endedAt ?? left.startedAt))
    .slice(0, PLANNER_TUNING.recentSessionWindow)
    .reduce((count, session) => count + (session.metrics?.strengths?.length ?? 0), 0);
}

/** Generate a reproducible adaptive Four-Strands plan from durable state. */
export function deriveAdaptiveDailyPlan(input: AdaptiveDailyPlanInput): CurriculumPlan {
  const missionDay = Math.max(1, Math.min(40, Math.trunc(input.missionDay ?? input.basePlan.missionDay)));
  const today = input.today ?? zeroStrandMinutes();
  const mode = planMode(input);
  const dueProgress = dueProgressForPlan(input);
  const reviewItemIds = productiveReviewQueue(input);
  const dueItems = Math.max(
    0,
    Math.trunc(input.dueItems ?? 0),
    input.dueItemIds?.length ?? 0,
    dueProgress.length,
  );
  const weakest = deriveWeakestAreas(input.skillRecords, 3);
  const itemRelevance = (input.items ?? []).reduce(
    (maximum, item) => Math.max(maximum, item.conferenceRelevance),
    0,
  );
  const conferenceRelevance = clampUnit(
    Math.max(input.conferenceRelevance ?? 0, input.nextBoss?.conferenceRelevance ?? 0, itemRelevance),
  );
  const nextBestAction = deriveNextBestAction({
    dueItems,
    dueItemIds: reviewItemIds,
    itemProgress: input.itemProgress,
    items: input.items,
    weakest,
    skillRecords: input.skillRecords,
    today,
    missionDay,
    recentSessions: input.recentSessions,
    recentActivityIds: input.recentActivityIds,
    recentActivities: input.recentActivities,
    recentScenarioIds: input.recentScenarioIds,
    recentTopics: input.recentTopics,
    recentActivityHistory: input.recentActivityHistory,
    recentHistory: input.recentHistory,
    recentEvidence: input.recentEvidence,
    recentFailures: input.recentFailures,
    recentWins: input.recentWins,
    conferenceRelevance,
    nextBoss: input.nextBoss,
  });
  const failures = recentFailureItemIds(input.recentEvidence);
  const failureTargets = recentFailureTargetCount(input.recentEvidence);
  const sessionProblems = recentSessionProblems(input.recentSessions);
  const wins = (input.recentWins?.length ?? 0) + recentSessionWins(input.recentSessions);
  const confidenceSignals = weakest
    .filter((skill) => input.skillRecords[skill].confidence < 0.35)
    .map((skill) => `low-confidence:${skill}`);
  const catchUpSignals = historicalCatchUpSignals(input, today, dueItems);
  const phase = input.phase ?? missionPhase(missionDay);
  const queueCapped = dueItems > reviewItemIds.length;
  const planSignals = [
    "adaptive-plan",
    `plan-mode:${mode}`,
    `phase:${phase}`,
    `mission-day-${missionDay}`,
    `next-action:${nextBestAction.id}`,
    ...(reviewItemIds.length > 0 ? ["productive-review-queue"] : []),
    ...(queueCapped ? ["review-cap", "review-overload-capped"] : []),
    ...(failureTargets > 0 ? ["recent-failure"] : []),
    ...(input.recentFailures && input.recentFailures.length > 0 ? ["recent-failure"] : []),
    ...(sessionProblems > 0 ? ["recent-session-problem"] : []),
    ...(wins > 0 ? ["recent-win", "reuse-strength"] : []),
    ...(missionDay >= PLANNER_TUNING.conferencePhaseDay && conferenceRelevance >= CONFERENCE_RELEVANCE_THRESHOLD ? ["conference-priority"] : []),
    ...(missionDay >= PLANNER_TUNING.finalSimulationDay ? ["simulation-priority", "fluency-priority"] : []),
    ...(input.nextBoss && input.nextBoss.daysUntil <= PLANNER_TUNING.bossNearDays ? ["boss-near"] : []),
    ...(mode === "minimum" ? ["minimum-day", "four-strand-floor", "catch-up-not-dumped"] : ["full-day", "forward-mission-work"]),
    ...catchUpSignals,
    ...(nextBestAction.signals ?? []),
    ...confidenceSignals,
  ];
  const queueStrand = nextBestAction.strand === "output" ? "output" : "study";
  const activities = ALL_STRANDS.map((strand) => {
    const base = activityForPlanStrand(input.basePlan, strand);
    const actionMatches = nextBestAction.strand === strand;
    const itemIds = strand === queueStrand && reviewItemIds.length > 0
      ? [...reviewItemIds]
      : base.itemIds;
    const selectedBase = mode === "minimum"
      ? minimumActivityForPlanStrand(base, strand, nextBestAction, reviewItemIds, input)
      : base;
    const signals = uniqueSignals([
      ...(selectedBase.signals ?? []),
      ...(actionMatches ? [...(nextBestAction.signals ?? []), "next-best-action"] : []),
      ...(strand === queueStrand && reviewItemIds.length > 0 ? ["productive-review-queue"] : []),
      ...(strand === "output" && failures.length > 0 ? ["recent-failure"] : []),
      ...(strand === "output" && sessionProblems > 0 ? ["recent-session-problem"] : []),
      ...(mode === "minimum" ? ["minimum-day"] : []),
    ]);
    return {
      ...selectedBase,
      targetMinutes: mode === "minimum" ? STRAND_MINIMUM_MINUTES[strand] : STRAND_TARGET_MINUTES[strand],
      minimumMinutes: STRAND_MINIMUM_MINUTES[strand],
      ...(itemIds ? { itemIds } : {}),
      ...(actionMatches
        ? {
            type: nextBestAction.type,
            title: nextBestAction.title,
            reason: nextBestAction.reason,
            explanation: nextBestAction.explanation,
            priority: nextBestAction.priority,
            diagnostics: nextBestAction.diagnostics,
            reasons: nextBestAction.reasons,
            sourceSignals: nextBestAction.sourceSignals,
            candidateSummary: nextBestAction.candidateSummary,
          }
        : {}),
      ...(signals.length > 0 ? { signals } : {}),
      status: base.status ?? "not_started",
    };
  });
  const stretch = input.nextBoss && input.nextBoss.daysUntil <= PLANNER_TUNING.bossProximityDays || missionDay >= PLANNER_TUNING.finalSimulationDay
    ? activity(
        "adaptive-stretch-fluency",
        "scenario",
        "fluency",
        "Optional: repeat the simulation once more",
        "A short extra repetition makes the next boss or final simulation less novel.",
        "Stretch is optional and never displaces the four required 40-minute strands.",
        ["optional-stretch", ...(missionDay >= PLANNER_TUNING.finalSimulationDay ? ["simulation-priority"] : ["boss-near"])],
        4,
      )
    : undefined;
  return {
    ...input.basePlan,
    missionDay,
    adaptive: true,
    mode,
    totalTargetMinutes: mode === "minimum" ? 40 : FULL_DAY_TARGET_MINUTES,
    minimumDay: mode === "minimum",
    activities,
    productiveReviewItemIds: reviewItemIds,
    nextBestAction,
    ...(stretch ? { stretch } : {}),
    adaptiveSignals: uniqueSignals(planSignals),
    generatedAt: input.asOf,
    updatedAt: input.asOf,
  };
}

export const buildAdaptiveDailyPlan = deriveAdaptiveDailyPlan;
export const generateAdaptiveDailyPlan = deriveAdaptiveDailyPlan;

function unknownSafeProgress(progress: readonly ItemProgress[] | undefined): readonly ItemProgress[] {
  return progress ?? [];
}

function progressFromProjectionEvidence(evidence: readonly Evidence[]): ItemProgress[] {
  return [...new Set(
    evidence
      .map((event) => event.itemId)
      .filter((itemId): itemId is string => typeof itemId === "string"),
  )]
    .sort()
    .map((itemId) => deriveItemProgress(itemId, evidence));
}

export function deriveLearnerSummary(input: LearnerProjectionInput): LearnerSummary {
  const skillRecords = deriveSkillRecords(input);
  const skills = skillScoresFromRecords(skillRecords);
  const readiness = deriveReadiness(skillRecords);
  const progress = input.itemProgress ?? progressFromProjectionEvidence(input.evidence);
  const fragileItems = deriveFragileItems({
    evidence: input.evidence,
    itemProgress: progress,
    items: input.items,
  });
  const due = deriveDueItems(unknownSafeProgress(progress), input.asOf);
  const productiveCounts = deriveProductiveCounts(unknownSafeProgress(progress));
  const momentum = deriveSevenDayMomentum({
    sessions: input.sessions,
    dailyLogs: input.dailyLogs,
    asOf: input.asOf,
  });
  const weakest = ALL_SKILLS
    .filter((skill) => skillRecords[skill].known)
    .sort((left, right) => {
      const scoreOrder = (skillRecords[left].score ?? 0) - (skillRecords[right].score ?? 0);
      return scoreOrder || left.localeCompare(right);
    })
    .slice(0, 3);
  const today = input.dailyLogs?.find((log) => log.date === toMissionDate(input.asOf))?.minutesByStrand ?? {
    input: 0,
    study: 0,
    output: 0,
    fluency: 0,
  };
  const nextBestAction = deriveNextBestAction({
    dueItems: due.dueItems,
    dueItemIds: due.dueItemIds,
    itemProgress: progress,
    items: input.items,
    weakest,
    skillRecords,
    today,
    missionDay: input.missionDay ?? missionDayAt(input.asOf),
    momentum,
    recentSessions: input.sessions,
    recentEvidence: input.evidence,
    nextBoss: input.nextBoss,
    conferenceRelevance: (input.items ?? []).reduce(
      (maximum, item) => Math.max(maximum, item.conferenceRelevance),
      0,
    ),
  });
  const signals = deriveRecentSignals(input.sessions, input.evidence, input.items);
  return {
    version: 2,
    skills,
    skillRecords,
    readiness: readiness.score ?? 0,
    readinessKnown: readiness.known,
    readinessConfidence: readiness.confidence,
    readinessBreakdown: readiness.breakdown,
    evidenceCount: input.evidence.length,
    sessionCount: input.sessions.length,
    dueItems: due.dueItems,
    dueItemIds: due.dueItemIds,
    productiveCounts,
    fragileItems,
    recentProblems: signals.recentProblems,
    recentWins: signals.recentWins,
    momentum,
    weakest,
    nextBestAction,
    updatedAt: input.asOf,
  };
}

export const deriveSummary = deriveLearnerSummary;
export const deriveLearnerProjection = deriveLearnerSummary;
export const buildLearnerSummary = deriveLearnerSummary;
