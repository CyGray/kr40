/**
 * Framework-independent KR40 domain types.
 *
 * Firestore adapters may add serialization details around these types. The
 * domain itself only deals in JSON-compatible values and ISO date strings.
 */

export type ISODate = string;
export type ISODateTime = string;

/** Values in this type are intended to stay within [0, 1]. */
export type UnitInterval = number;

/** Values in this type are intended to stay within [0, 100]. */
export type Score100 = number;

export const LearningItemType = {
  LEXEME: "lexeme",
  CHUNK: "chunk",
  GRAMMAR: "grammar",
} as const;
export type LearningItemType =
  (typeof LearningItemType)[keyof typeof LearningItemType];
export const ItemType = LearningItemType;
export type ItemType = LearningItemType;

export const MasteryStage = {
  UNSEEN: "unseen",
  ENCOUNTERED: "encountered",
  RECOGNIZABLE: "recognizable",
  RECALLABLE: "recallable",
  PRODUCTIVE: "productive",
  AUTOMATIC: "automatic",
} as const;
export type MasteryStage = (typeof MasteryStage)[keyof typeof MasteryStage];

export const EvidenceType = {
  ENCOUNTER: "encounter",
  RECOGNITION_SUCCESS: "recognition_success",
  RECOGNITION_FAILURE: "recognition_failure",
  PROMPTED_RECALL_SUCCESS: "prompted_recall_success",
  PROMPTED_RECALL_FAILURE: "prompted_recall_failure",
  SPONTANEOUS_PRODUCTION_SUCCESS: "spontaneous_production_success",
  PRODUCTION_ERROR: "production_error",
  LISTENING_COMPREHENSION_SUCCESS: "listening_comprehension_success",
  LISTENING_COMPREHENSION_FAILURE: "listening_comprehension_failure",
  FLUENCY_SUCCESS: "fluency_success",
  REPAIR_SUCCESS: "repair_success",
  REPAIR_FAILURE: "repair_failure",
} as const;
export type EvidenceType = (typeof EvidenceType)[keyof typeof EvidenceType];

export const EvidenceResult = {
  SUCCESS: "success",
  FAILURE: "failure",
  PARTIAL: "partial",
  NEUTRAL: "neutral",
} as const;
export type EvidenceResult =
  (typeof EvidenceResult)[keyof typeof EvidenceResult];

/**
 * How much retrieval support was present when an observation was made.
 * These are observation labels, not learner-controlled scores.  The scoring
 * layer uses them to weight the evidence that was actually observed.
 */
export const EvidenceElicitation = {
  FREE: "free",
  SEMANTIC_PROMPT: "semantic_prompt",
  TRANSLATION_PROMPT: "translation_prompt",
  PARTIAL_HINT: "partial_hint",
  AFTER_CORRECTION: "after_correction",
  IMMEDIATE_REPEAT: "immediate_repeat",
} as const;
export type EvidenceElicitation =
  (typeof EvidenceElicitation)[keyof typeof EvidenceElicitation];
/** Short alias for callers that refer to the field simply as elicitation. */
export type Elicitation = EvidenceElicitation;

export type EvidenceSupportLevel = 0 | 1 | 2 | 3;
export type SupportLevel = EvidenceSupportLevel;

/** Context/load labels are ordered from lowest to highest production load. */
export const EvidenceContext = {
  ISOLATED: "isolated",
  CONTROLLED_SENTENCE: "controlled_sentence",
  CONVERSATION: "conversation",
  FREE_NARRATION: "free_narration",
  FAST_NARRATION: "fast_narration",
} as const;
export type EvidenceContext =
  (typeof EvidenceContext)[keyof typeof EvidenceContext];
/** Alias used by projection consumers that call this context difficulty. */
export type EvidenceContextDifficulty = EvidenceContext;

export const EvidenceErrorCategory = {
  GRAMMAR: "grammar",
  MORPHOLOGY: "morphology",
  PARTICLE: "particle",
  VOCABULARY_GAP: "vocabulary_gap",
  REGISTER: "register",
  TENSE: "tense",
  RETRIEVAL: "retrieval",
  STT_UNCERTAIN: "stt_uncertain",
  PRONUNCIATION_UNCERTAIN: "pronunciation_uncertain",
} as const;
export type EvidenceErrorCategory =
  (typeof EvidenceErrorCategory)[keyof typeof EvidenceErrorCategory];
export type ErrorCategory = EvidenceErrorCategory;

export const EvidenceSource = {
  PWA: "pwa",
  CHATGPT_MCP: "chatgpt_mcp",
  ASSESSMENT: "assessment",
  SYSTEM: "system",
} as const;
export type EvidenceSource =
  (typeof EvidenceSource)[keyof typeof EvidenceSource];

export const FourStrand = {
  INPUT: "input",
  STUDY: "study",
  OUTPUT: "output",
  FLUENCY: "fluency",
} as const;
export type StrandKey = (typeof FourStrand)[keyof typeof FourStrand];
export type Strand = StrandKey;

export const Skill = {
  LISTENING: "listening",
  SPEAKING: "speaking",
  PRODUCTIVE_VOCABULARY: "productiveVocabulary",
  GRAMMAR_CHUNKS: "grammarChunks",
  AUTOMATICITY: "automaticity",
  PRONUNCIATION: "pronunciation",
  CONFERENCE: "conference",
} as const;
export type SkillKey = (typeof Skill)[keyof typeof Skill];
export type SkillName = SkillKey;

export const SessionType = {
  INPUT: "input",
  STUDY: "study",
  OUTPUT: "output",
  FLUENCY: "fluency",
  CONVERSATION: "conversation",
  REVIEW: "review",
  ASSESSMENT: "assessment",
  OTHER: "other",
} as const;
export type SessionType = (typeof SessionType)[keyof typeof SessionType];

export const AssessmentType = {
  BASELINE: "baseline",
  SELF_INTRODUCTION: "self_introduction",
  GUIDED_CONVERSATION: "guided_conversation",
  EVERYDAY_CONVERSATION: "everyday_conversation",
  ACADEMIC_INTERESTS: "academic_interests",
  LS_FACE_EXPLANATION: "ls_face_explanation",
  PROFESSOR_CONVERSATION: "professor_conversation",
  CONFERENCE_SIMULATION: "conference_simulation",
  FINAL_SIMULATION: "final_simulation",
} as const;
export type AssessmentType =
  (typeof AssessmentType)[keyof typeof AssessmentType];

export const ScenarioCategory = {
  EVERYDAY: "everyday",
  SMALL_TALK: "small-talk",
  UNIVERSITY: "university",
  RESEARCH: "research",
  PROFESSOR: "professor",
  IW_FCV: "iw-fcv",
  REPAIR: "repair",
} as const;
export type ScenarioCategory =
  (typeof ScenarioCategory)[keyof typeof ScenarioCategory];

export const ActivityStatus = {
  NOT_STARTED: "not_started",
  IN_PROGRESS: "in_progress",
  COMPLETED: "completed",
  SKIPPED: "skipped",
} as const;
export type ActivityStatus =
  (typeof ActivityStatus)[keyof typeof ActivityStatus];

export const CurriculumActivityType = {
  INPUT: "input",
  STUDY: "study",
  OUTPUT: "output",
  FLUENCY: "fluency",
  REVIEW: "review",
  SCENARIO: "scenario",
} as const;
export type CurriculumActivityType =
  (typeof CurriculumActivityType)[keyof typeof CurriculumActivityType];

export const ALL_SKILLS = [
  Skill.LISTENING,
  Skill.SPEAKING,
  Skill.PRODUCTIVE_VOCABULARY,
  Skill.GRAMMAR_CHUNKS,
  Skill.AUTOMATICITY,
  Skill.PRONUNCIATION,
  Skill.CONFERENCE,
] as const satisfies readonly SkillKey[];

export const ALL_STRANDS = [
  FourStrand.INPUT,
  FourStrand.STUDY,
  FourStrand.OUTPUT,
  FourStrand.FLUENCY,
] as const satisfies readonly StrandKey[];

export interface LearningItem {
  id: string;
  type: LearningItemType;
  korean: string;
  english: string;
  /** Search-only Korean/English variants; never a second mastery record. */
  aliases?: string[];
  tags: string[];
  /** Relative item difficulty. Domain consumers should normalize to [0, 1]. */
  difficulty: UnitInterval;
  /** Relative learning importance. Domain consumers should normalize to [0, 1]. */
  importance: UnitInterval;
  /** Mission-specific relevance. Domain consumers should normalize to [0, 1]. */
  conferenceRelevance: UnitInterval;
  notes?: string;
  createdAt?: ISODateTime;
  updatedAt?: ISODateTime;
}

/** Alias used by adapters that call items language items. */
export type LanguageItem = LearningItem;

export interface ItemProgress {
  itemId: string;
  receptiveMastery: UnitInterval;
  productiveMastery: UnitInterval;
  automaticity: UnitInterval;
  stage: MasteryStage;

  encounterCount: number;
  recognitionCount: number;
  recognitionFailureCount: number;
  recallCount: number;
  recallFailureCount: number;
  spontaneousProductionCount: number;
  productionErrorCount: number;
  listeningComprehensionCount: number;
  listeningComprehensionFailureCount: number;
  fluencySuccessCount: number;
  repairSuccessCount: number;
  repairFailureCount: number;

  consecutiveSuccesses: number;
  spontaneousProductionDates: ISODateTime[];

  /** Applied event ids provide a local idempotency guard; evidence remains canonical. */
  evidenceIds: string[];
  idempotencyKeys?: string[];
  /** Counts and context observations are derived, optional for old progress rows. */
  selfCorrectionCount?: number;
  sttUncertainCount?: number;
  contextSuccessCounts?: Partial<Record<EvidenceContext, number>>;
  contextFailureCounts?: Partial<Record<EvidenceContext, number>>;
  lastSuccessfulContext?: EvidenceContext;
  lastSuccessfulAt?: ISODateTime;
  lastFailureContext?: EvidenceContext;
  lastFailureAt?: ISODateTime;
  lastFailureEvidenceId?: string;
  dueAt?: ISODateTime;
  lastEvidenceAt?: ISODateTime;
  lastEvidenceType?: EvidenceType;
  lastEvidenceResult?: EvidenceResult;
  createdAt?: ISODateTime;
  updatedAt?: ISODateTime;
}

/** Typed observation details carried in metadata for backwards compatibility. */
export interface EvidenceObservationMetadata {
  elicitation?: EvidenceElicitation;
  supportLevel?: EvidenceSupportLevel;
  context?: EvidenceContext;
  selfCorrected?: boolean;
  errorCategory?: EvidenceErrorCategory;
  producedForm?: string;
  targetForm?: string;
  correctionLatencyMs?: number;
}

export interface EvidenceMetadata extends EvidenceObservationMetadata {
  [key: string]: string | number | boolean | null | undefined;
}

export interface Evidence {
  id: string;
  type: EvidenceType;
  /** Item-less evidence can update skill/session state but not item mastery. */
  itemId?: string;
  skill?: SkillKey;
  result?: EvidenceResult;
  confidence?: UnitInterval;
  latencyMs?: number;
  source: EvidenceSource;
  sessionId?: string;
  notes?: string;
  idempotencyKey?: string;
  createdAt: ISODateTime;
  /**
   * The fields below are accepted at the top level as well as in metadata so
   * adapters can migrate incrementally.  Metadata remains the canonical
   * persisted extension point for legacy callers.
   */
  elicitation?: EvidenceElicitation;
  supportLevel?: EvidenceSupportLevel;
  context?: EvidenceContext;
  selfCorrected?: boolean;
  errorCategory?: EvidenceErrorCategory;
  producedForm?: string;
  targetForm?: string;
  correctionLatencyMs?: number;
  metadata?: EvidenceMetadata;
}

export interface FragileFailureSummary {
  evidenceId: string;
  type: EvidenceType;
  createdAt: ISODateTime;
  result: EvidenceResult;
  context?: EvidenceContext;
  errorCategory?: EvidenceErrorCategory;
  producedForm?: string;
  targetForm?: string;
  selfCorrected?: boolean;
  elicitation?: EvidenceElicitation;
  supportLevel?: EvidenceSupportLevel;
  latencyMs?: number;
}

/**
 * Evidence-derived item that is known in lighter conditions but unreliable
 * under load.  This is intentionally a small explanation object, not a
 * ranking or a manually assignable score.
 */
export interface FragileItem {
  itemId: string;
  reason: string;
  latestFailure: FragileFailureSummary;
  lastSuccessfulContext?: EvidenceContext;
  recommendedContext: EvidenceContext;
}

export interface SessionMetrics {
  durationSec: number;
  koreanRatio?: UnitInterval;
  englishEscapes?: number;
  repairAttempts?: number;
  successfulRepairs?: number;
  newItemsEncountered?: number;
  productiveItemsObserved?: number;
  responseLatencyMs?: number;
  /** Optional live-coaching signals used only as deterministic observations. */
  continuousKoreanSeconds?: number;
  clausesObserved?: number;
  selfCorrections?: number;
  comprehensionSuccesses?: number;
  comprehensionAttempts?: number;
  listeningGistAttempts?: number;
  listeningGistSuccesses?: number;
  listeningDetailAttempts?: number;
  listeningDetailSuccesses?: number;
  listeningReplayCount?: number;
  listeningRecognizedItems?: number;
  listeningRepairRequests?: number;
  shadowingAttempts?: number;
  shadowingSuccesses?: number;
  weakGrammar?: string[];
  strengths?: string[];
}

export interface LearningSession {
  id: string;
  type: SessionType;
  source: EvidenceSource;
  strand?: StrandKey;
  scenarioId?: string;
  assessmentId?: string;
  /** Optional durable labels used only for planner diversity/cooldown. */
  activityId?: string;
  topic?: string;
  startedAt: ISODateTime;
  endedAt?: ISODateTime;
  metrics?: SessionMetrics;
  evidenceIds?: string[];
  notes?: string;
}

export interface StrandMinutes {
  input: number;
  study: number;
  output: number;
  fluency: number;
}

export interface StrandActivityLog {
  minutes: number;
  targetMinutes: number;
  minimumMinutes: number;
  status: ActivityStatus;
  sessionIds?: string[];
}

export interface DailyLog {
  /** Manila local calendar date, formatted YYYY-MM-DD. */
  date: ISODate;
  missionDay: number;
  minutesByStrand: StrandMinutes;
  activities?: Record<StrandKey, StrandActivityLog>;
  sessionIds?: string[];
  evidenceCount?: number;
  completed?: boolean;
  notes?: string;
  updatedAt?: ISODateTime;
}

export interface SkillScoreRecord {
  score: Score100;
  evidenceCount?: number;
  updatedAt?: ISODateTime;
}

/**
 * Evidence-backed skill record used by the projection layer.
 *
 * `score: null` means no observable signal exists yet.  Consumers must use
 * `known`/`confidence` instead of treating an unobserved skill as a real zero.
 */
export interface DerivedSkillRecord {
  skill: SkillKey;
  score: Score100 | null;
  confidence: UnitInterval;
  evidenceCount: number;
  /**
   * Number of session-metric observations that contributed to this specific
   * skill projection. This is not the learner's total number of sessions.
   * Kept under its historical name for persisted-data compatibility.
   */
  sessionCount: number;
  successfulEvidenceCount: number;
  failedEvidenceCount: number;
  known: boolean;
  updatedAt?: ISODateTime;
}

export type SkillRecords = Record<SkillKey, DerivedSkillRecord>;

export interface SkillScores {
  listening: Score100;
  speaking: Score100;
  productiveVocabulary: Score100;
  grammarChunks: Score100;
  automaticity: Score100;
  pronunciation: Score100;
  conference: Score100;
}

export type SkillBreakdown = SkillScores;

export interface AssessmentRubricScores {
  comprehension?: Score100;
  responseQuality?: Score100;
  responseLatency?: Score100;
  grammar?: Score100;
  vocabulary?: Score100;
  naturalness?: Score100;
  koreanRatio?: Score100;
  repairAbility?: Score100;
  initiative?: Score100;
}

export interface Assessment {
  id: string;
  type: AssessmentType;
  missionDay: number;
  startedAt: ISODateTime;
  completedAt?: ISODateTime;
  sessionId?: string;
  scenarioId?: string;
  scores: AssessmentRubricScores;
  overallScore?: Score100;
  evidenceIds?: string[];
  notes?: string;
}

export interface Scenario {
  id: string;
  category: ScenarioCategory;
  title: string;
  objective: string;
  prompts: string[];
  tags: string[];
  difficulty: UnitInterval;
  conferenceRelevance: UnitInterval;
  estimatedMinutes?: number;
  active?: boolean;
  notes?: string;
}

export interface CurriculumActivity {
  id: string;
  type: CurriculumActivityType;
  strand: StrandKey;
  title: string;
  targetMinutes: number;
  minimumMinutes: number;
  reason?: string;
  priority?: number;
  itemIds?: string[];
  scenarioIds?: string[];
  status?: ActivityStatus;
  /** Human-readable deterministic explanation for why action was selected. */
  explanation?: string;
  /** Stable machine-readable signals used to audit planner decisions. */
  signals?: string[];
  /** Structured audit trail for the Next Best Action selector. */
  diagnostics?: NextBestActionDiagnostics;
  /** Convenience mirrors for clients that do not unpack diagnostics. */
  reasons?: string[];
  sourceSignals?: string[];
  candidateSummary?: string[];
}

export type DailyPlanMode = "full" | "minimum";

export interface NextBestActionDiagnostics {
  priority: number;
  reasons: string[];
  sourceSignals: string[];
  candidateSummary: string[];
}

/** Optional planner history entry for adapters with richer session records. */
export interface PlannerHistoryEntry {
  activityId?: string;
  scenarioId?: string;
  topic?: string;
  strand?: StrandKey;
}

export interface CurriculumPlan {
  id: string;
  date: ISODate;
  missionDay: number;
  focus?: string[];
  activities: CurriculumActivity[];
  /** Full plan = 160 target minutes; minimum plan = 40 target minutes. */
  mode?: DailyPlanMode;
  totalTargetMinutes?: number;
  minimumDay?: boolean;
  /** Derived daily-plan fields. Base phase plans may omit them. */
  adaptive?: boolean;
  productiveReviewItemIds?: string[];
  nextBestAction?: CurriculumActivity;
  stretch?: CurriculumActivity;
  adaptiveSignals?: string[];
  generatedAt?: ISODateTime;
  updatedAt?: ISODateTime;
}

export interface BossProximity {
  daysUntil: number;
  assessmentId?: string;
  /** Optional mission relevance supplied by the caller; never an AI score. */
  conferenceRelevance?: UnitInterval;
}

/** Pure input for deterministic adaptation of a canonical phase plan. */
export interface AdaptiveDailyPlanInput {
  basePlan: CurriculumPlan;
  asOf: ISODateTime;
  /** Override only when the caller is replaying a plan for another mission day. */
  missionDay?: number;
  mode?: DailyPlanMode;
  planMode?: DailyPlanMode;
  dayMode?: DailyPlanMode;
  minimumDay?: boolean;
  isMinimumDay?: boolean;
  minimum?: boolean;
  skillRecords: SkillRecords;
  itemProgress?: readonly ItemProgress[];
  items?: readonly LearningItem[];
  dueItemIds?: readonly string[];
  dueItems?: number;
  today?: StrandMinutes;
  recentSessions?: readonly LearningSession[];
  recentEvidence?: readonly Evidence[];
  recentDailyLogs?: readonly DailyLog[];
  dailyLogs?: readonly DailyLog[];
  missedDays?: number;
  missedDayCount?: number;
  missedMinutes?: number;
  minimumDays?: number;
  mvdDays?: number;
  recentActivityIds?: readonly string[];
  recentActivities?: readonly string[];
  recentScenarioIds?: readonly string[];
  recentTopics?: readonly string[];
  recentActivityHistory?: readonly PlannerHistoryEntry[];
  recentHistory?: readonly PlannerHistoryEntry[];
  recentFailures?: readonly string[];
  recentWins?: readonly string[];
  phase?: string;
  conferenceRelevance?: UnitInterval;
  nextBoss?: BossProximity;
}

export interface ReadinessBreakdown {
  skill: SkillKey;
  score: Score100;
  weight: number;
  contribution: number;
}

export interface ReadinessResult {
  score: Score100;
  breakdown: ReadinessBreakdown[];
}

export interface LearningSnapshot {
  missionDay: number;
  daysRemaining: number;
  readiness: Score100;
  readinessKnown?: boolean;
  readinessConfidence?: UnitInterval;
  skills: SkillScores;
  skillRecords?: SkillRecords;
  weakest: SkillKey[];
  dueItems: number;
  dueItemIds?: string[];
  evidenceCount?: number;
  sessionCount?: number;
  recentProblems?: string[];
  recentWins?: string[];
  today: StrandMinutes;
  nextBestAction?: CurriculumActivity;
  readinessBreakdown?: ReadinessBreakdown[];
  momentum?: MomentumSummary;
  productiveCounts?: ProductiveCounts;
  fragileItems?: FragileItem[];
  updatedAt?: ISODateTime;
}

export interface ProductiveCounts {
  recognized: number;
  recallable: number;
  productive: number;
  automatic: number;
  productiveItemIds?: string[];
}

export interface MomentumComponents {
  consistency: number;
  volume: number;
  balance: number;
  weights: {
    consistency: 0.45;
    volume: 0.35;
    balance: 0.2;
  };
}

/** Seven-day momentum, all component scores expressed 0..100. */
export interface MomentumSummary {
  score: Score100;
  consistencyDays: number;
  learningMinutes: number;
  targetMinutes: number;
  byStrand: StrandMinutes;
  components: MomentumComponents;
  label: string;
}

export interface DerivedReadiness {
  /** Null until at least one evidence-backed skill contributes. */
  score: Score100 | null;
  confidence: UnitInterval;
  /** Requires confidence-qualified observations covering 40% of fixed rubric weight. */
  known: boolean;
  /** Always retains every mission skill; unknown skills contribute no score. */
  breakdown: ReadinessBreakdown[];
}

/** One deterministic readiness checkpoint replayed from durable activity. */
/** Persisted compact read model. Durable evidence/sessions remain canonical. */
export interface LearnerSummary {
  version: 2;
  skills: SkillScores;
  skillRecords: SkillRecords;
  readiness: Score100;
  readinessKnown: boolean;
  readinessConfidence: UnitInterval;
  readinessBreakdown: ReadinessBreakdown[];
  evidenceCount: number;
  sessionCount: number;
  dueItems: number;
  dueItemIds: string[];
  productiveCounts: ProductiveCounts;
  fragileItems?: FragileItem[];
  recentProblems: string[];
  recentWins: string[];
  momentum: MomentumSummary;
  weakest: SkillKey[];
  nextBestAction: CurriculumActivity;
  updatedAt: ISODateTime;
}
