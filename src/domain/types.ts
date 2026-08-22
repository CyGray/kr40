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
  dueAt?: ISODateTime;
  lastEvidenceAt?: ISODateTime;
  lastEvidenceType?: EvidenceType;
  lastEvidenceResult?: EvidenceResult;
  createdAt?: ISODateTime;
  updatedAt?: ISODateTime;
}

export interface EvidenceMetadata {
  [key: string]: string | number | boolean | null;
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
  metadata?: EvidenceMetadata;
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
  comprehensionSuccesses?: number;
  comprehensionAttempts?: number;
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
}

export interface CurriculumPlan {
  id: string;
  date: ISODate;
  missionDay: number;
  focus?: string[];
  activities: CurriculumActivity[];
  generatedAt?: ISODateTime;
  updatedAt?: ISODateTime;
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
  skills: SkillScores;
  weakest: SkillKey[];
  dueItems: number;
  dueItemIds?: string[];
  recentProblems?: string[];
  recentWins?: string[];
  today: StrandMinutes;
  nextBestAction?: CurriculumActivity;
  readinessBreakdown?: ReadinessBreakdown[];
  updatedAt?: ISODateTime;
}
