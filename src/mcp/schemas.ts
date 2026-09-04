import { z } from "zod";

import { evidenceOutcomeFor } from "../domain/mastery";
import type {
  AssessmentType as AssessmentTypeValue,
  EvidenceType,
  LearningItemType as LearningItemTypeValue,
  SessionType as SessionTypeValue,
  StrandKey,
} from "../domain/types";

const ISO_TIMESTAMP = z.string().datetime({ offset: true }).max(64);
const DATE_KEY = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD")
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, "Invalid date");
const DOCUMENT_ID = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/, "Invalid document ID")
  .refine((value) => value !== "." && value !== "..", "Invalid document ID");
const BATCH_ID = DOCUMENT_ID.refine((value) => value.length <= 96, "Batch idempotency key too long");
const SOURCE = z.literal("chatgpt_mcp").default("chatgpt_mcp");

export const evidenceTypeSchema = z.enum([
  "encounter",
  "recognition_success",
  "recognition_failure",
  "prompted_recall_success",
  "prompted_recall_failure",
  "spontaneous_production_success",
  "production_error",
  "listening_comprehension_success",
  "listening_comprehension_failure",
  "fluency_success",
  "repair_success",
  "repair_failure",
]) satisfies z.ZodType<EvidenceType>;

export const skillSchema = z.enum([
  "listening",
  "speaking",
  "productiveVocabulary",
  "grammarChunks",
  "automaticity",
  "pronunciation",
  "conference",
]);

export const sessionTypeSchema = z.enum([
  "input",
  "study",
  "output",
  "fluency",
  "conversation",
  "review",
  "assessment",
  "other",
]) satisfies z.ZodType<SessionTypeValue>;

export const strandSchema = z.enum([
  "input",
  "study",
  "output",
  "fluency",
]) satisfies z.ZodType<StrandKey>;

export const learningItemTypeSchema = z.enum([
  "lexeme",
  "chunk",
  "grammar",
]) satisfies z.ZodType<LearningItemTypeValue>;

export const assessmentTypeSchema = z.enum([
  "baseline",
  "self_introduction",
  "guided_conversation",
  "everyday_conversation",
  "academic_interests",
  "ls_face_explanation",
  "professor_conversation",
  "conference_simulation",
  "final_simulation",
]) satisfies z.ZodType<AssessmentTypeValue>;

export const resultSchema = z.enum(["success", "failure", "partial", "neutral"]);

/**
 * Coaching observations describe how language was elicited rather than
 * accepting a caller-owned score. They remain optional on legacy evidence so
 * historical records stay valid.
 */
export const elicitationSchema = z.enum([
  "free",
  "semantic_prompt",
  "translation_prompt",
  "partial_hint",
  "after_correction",
  "immediate_repeat",
]);

export const productionContextSchema = z.enum([
  "isolated",
  "controlled_sentence",
  "conversation",
  "free_narration",
  "fast_narration",
]);

export const errorCategorySchema = z.enum([
  "grammar",
  "morphology",
  "particle",
  "vocabulary_gap",
  "register",
  "tense",
  "retrieval",
  "stt_uncertain",
  "pronunciation_uncertain",
]);

const supportLevelSchema = z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3)]);

/** Shared bounded observation fields. They record what happened, never a score. */
const evidenceObservationDetailFields = {
  elicitation: elicitationSchema.optional(),
  supportLevel: supportLevelSchema.optional(),
  context: productionContextSchema.optional(),
  selfCorrected: z.boolean().optional(),
  errorCategory: errorCategorySchema.optional(),
  producedForm: z.string().trim().min(1).max(500).optional(),
  targetForm: z.string().trim().min(1).max(500).optional(),
  correctionLatencyMs: z.number().int().min(0).max(600_000).optional(),
};

function expectedEvidenceResult(input: { type: EvidenceType; result?: "success" | "failure" | "partial" | "neutral"; errorCategory?: z.infer<typeof errorCategorySchema> }) {
  return evidenceOutcomeFor({
    id: "schema-validation",
    type: input.type,
    source: "chatgpt_mcp",
    createdAt: "1970-01-01T00:00:00.000Z",
    ...(input.result ? { result: input.result } : {}),
    ...(input.errorCategory ? { errorCategory: input.errorCategory } : {}),
  });
}

function validateEvidenceObservation(
  input: { type: EvidenceType; result?: "success" | "failure" | "partial" | "neutral"; errorCategory?: z.infer<typeof errorCategorySchema>; correctionLatencyMs?: number; selfCorrected?: boolean },
  context: z.RefinementCtx,
): void {
  if (input.result !== undefined && input.result !== expectedEvidenceResult(input)) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["result"], message: "result must match the observed evidence outcome" });
  }
  if (input.errorCategory && input.type !== "production_error") {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["errorCategory"], message: "errorCategory only applies to production_error" });
  }
  if (input.correctionLatencyMs !== undefined && input.selfCorrected !== true) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["correctionLatencyMs"], message: "correctionLatencyMs requires selfCorrected" });
  }
}

export const coachingModeSchema = z.enum([
  "conversation",
  "fluency",
  "listening",
  "review",
  "mixed",
]);

const coachingMetricsSchema = z
  .object({
    koreanRatio: z.number().min(0).max(1).optional(),
    englishEscapes: z.number().int().min(0).max(10_000).optional(),
    responseLatencyMs: z.number().int().min(0).max(600_000).optional(),
    continuousKoreanSec: z.number().int().min(0).max(86_400).optional(),
    selfCorrections: z.number().int().min(0).max(10_000).optional(),
    repairAttempts: z.number().int().min(0).max(10_000).optional(),
    successfulRepairs: z.number().int().min(0).max(10_000).optional(),
    clausesObserved: z.number().int().min(0).max(10_000).optional(),
    productiveItemsObserved: z.number().int().min(0).max(10_000).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.successfulRepairs !== undefined && value.repairAttempts === undefined) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["successfulRepairs"],
        message: "successfulRepairs requires repairAttempts",
      });
    }
    if (value.successfulRepairs !== undefined && value.repairAttempts !== undefined &&
      value.successfulRepairs > value.repairAttempts) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["successfulRepairs"],
        message: "successfulRepairs cannot exceed repairAttempts",
      });
    }
  });

/** Compact inline identity. Server resolution decides whether it maps to an
 * existing canonical item or needs a bounded catalog addition. */
const coachingTurnItemSchema = z
  .object({
    itemId: DOCUMENT_ID.optional(),
    type: learningItemTypeSchema.optional(),
    korean: z.string().trim().min(1).max(200).optional(),
    english: z.string().trim().min(1).max(400).optional(),
    aliases: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).max(20).optional(),
    difficulty: z.number().min(0).max(1).optional(),
    importance: z.number().min(0).max(1).optional(),
    conferenceRelevance: z.number().min(0).max(1).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (!value.itemId && !(value.type && value.korean)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["item"],
        message: "Provide itemId or both type and korean for canonical resolution",
      });
    }
    if (value.itemId && (value.type || value.korean || value.english || value.aliases || value.tags ||
      value.difficulty !== undefined || value.importance !== undefined || value.conferenceRelevance !== undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["itemId"],
        message: "itemId cannot be combined with inline item fields",
      });
    }
  });

const coachingObservationSchema = z
  .object({
    item: coachingTurnItemSchema,
    evidence: z
      .object({
        skill: skillSchema.optional(),
        type: evidenceTypeSchema,
        confidence: z.number().min(0).max(1).optional(),
        latencyMs: z.number().int().min(0).max(600_000).optional(),
        ...evidenceObservationDetailFields,
        notes: z.string().trim().min(1).max(2_000).optional(),
      })
      .strict()
      .superRefine((value, context) => {
        validateEvidenceObservation(value, context);
      }),
  })
  .strict();

const strandSecondsSchema = z
  .object({
    input: z.number().int().min(0).max(86_400),
    study: z.number().int().min(0).max(86_400),
    output: z.number().int().min(0).max(86_400),
    fluency: z.number().int().min(0).max(86_400),
  })
  .strict();

const finalCheckpointSchema = z
  .object({
    noteId: DOCUMENT_ID.optional(),
    activity: z.string().trim().min(1).max(160),
    introducedItemIds: z.array(DOCUMENT_ID).max(20).optional(),
    pendingItemIds: z.array(DOCUMENT_ID).max(20).optional(),
    nextAction: z.string().trim().min(1).max(700),
    track: z.string().trim().min(1).max(80).optional(),
    supersedesNoteId: DOCUMENT_ID.optional(),
    status: z.enum(["active", "completed"]).optional(),
  })
  .strict();

export const getLearningSnapshotSchema = z
  .object({
    date: DATE_KEY.optional(),
  })
  .strict();

export const getTodayPlanSchema = z
  .object({
    date: DATE_KEY.optional(),
  })
  .strict();

export const getDueItemsSchema = z
  .object({
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const getItemProgressSchema = z
  .object({
    itemId: DOCUMENT_ID,
  })
  .strict();

export const searchLanguageItemsSchema = z
  .object({
    query: z.string().trim().min(1).max(200),
    type: learningItemTypeSchema.optional(),
    tag: z.string().trim().min(1).max(100).optional(),
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

/** Compact mission catalog writes only; callers never choose item ids or paths. */
const languageItemUpsertSchema = z
  .object({
    type: learningItemTypeSchema,
    korean: z.string().trim().min(1).max(200),
    english: z.string().trim().min(1).max(400),
    aliases: z.array(z.string().trim().min(1).max(120)).max(12).optional(),
    tags: z.array(z.string().trim().min(1).max(60)).min(1).max(20),
    difficulty: z.number().min(0).max(1),
    importance: z.number().min(0).max(1),
    conferenceRelevance: z.number().min(0).max(1),
  })
  .strict();

export const upsertLanguageItemsSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    items: z.array(languageItemUpsertSchema).min(1).max(20),
  })
  .strict();

const checkpointDetailsSchema = z
  .object({
    activity: z.string().trim().min(1).max(160),
    introducedItemIds: z.array(DOCUMENT_ID).max(20).optional(),
    pendingItemIds: z.array(DOCUMENT_ID).max(20).optional(),
    nextAction: z.string().trim().min(1).max(700),
    sessionId: DOCUMENT_ID.optional(),
    status: z.enum(["active", "completed"]).optional(),
  })
  .strict();

/**
 * MCP SDK tool metadata must be an object schema. Keep the cross-field
 * refinement below for execution, but register this object form so clients
 * receive the actual bounded fields rather than an empty fallback schema.
 */
export const saveLearningNoteToolSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    noteId: DOCUMENT_ID.optional(),
    category: z.enum(["checkpoint", "coaching_observation", "study_constraint", "unresolved_issue"]),
    text: z.string().trim().min(1).max(1_200).optional(),
    checkpoint: checkpointDetailsSchema.optional(),
  })
  .strict();

/** Bounded coaching memory, not a diary and never a mastery input. */
export const saveLearningNoteSchema = saveLearningNoteToolSchema
  .superRefine((value, context) => {
    if (value.category === "checkpoint" && !value.checkpoint) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["checkpoint"], message: "Checkpoint details are required" });
    }
    if (value.category !== "checkpoint" && !value.text) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["text"], message: "Note text is required" });
    }
    if (value.category !== "checkpoint" && value.checkpoint) {
      context.addIssue({ code: z.ZodIssueCode.custom, path: ["checkpoint"], message: "Checkpoint only applies to checkpoint notes" });
    }
  });

export const completeDailyActivitySchema = z
  .object({
    idempotencyKey: BATCH_ID,
    activityId: z.string()
      // `day1-output` is a preserved Day 1 seed ID; all new plan IDs use
      // `day-01-output`. The server canonicalizes the two spellings.
      .regex(/^(?:day-\d{2}|day\d{1,2})-(input|study|output|fluency)$/)
      .refine((value) => {
        const match = /^(?:day-(\d{2})|day(\d{1,2}))-(input|study|output|fluency)$/.exec(value);
        const day = Number(match?.[1] ?? match?.[2]);
        return day >= 1 && day <= 40;
      }, "Activity day must be between 1 and 40"),
    sessionId: DOCUMENT_ID.optional(),
  })
  .strict();

export const getRecentSessionsSchema = z
  .object({
    limit: z.number().int().min(1).max(100).optional(),
  })
  .strict();

export const getSkillBreakdownSchema = z
  .object({
    asOf: ISO_TIMESTAMP.optional(),
  })
  .strict();

export const getMilestoneProgressSchema = z
  .object({
    asOf: ISO_TIMESTAMP.optional(),
  })
  .strict();

export const getConferenceContextSchema = z.object({}).strict();

/** Start or resume one server-timed live coaching session. */
export const startCoachingSessionSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    sessionId: DOCUMENT_ID.optional(),
    targetDurationSec: z.number().int().min(60).max(14_400).default(3_600),
    mode: coachingModeSchema.default("mixed"),
    scenario: z.string().trim().min(1).max(200).optional(),
    goals: z.array(z.string().trim().min(1).max(240)).max(8).optional(),
    phase: z.string().trim().min(1).max(100).optional(),
    pacingState: z.string().trim().min(1).max(100).optional(),
  })
  .strict();

/** One active session is a user-scoped server read; callers cannot select UID. */
export const getActiveSessionSchema = z.object({}).strict();

/**
 * The preferred bounded write for an ordinary ChatGPT coaching turn. Inline
 * language identity is resolved server-side, observations become append-first
 * evidence, and projections rebuild once after the whole turn succeeds.
 */
export const recordCoachingTurnSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    sessionId: DOCUMENT_ID,
    turnId: DOCUMENT_ID,
    observations: z.array(coachingObservationSchema).min(1).max(30),
    metrics: coachingMetricsSchema.optional(),
  })
  .strict();

/** Finalization accepts observed strand time, never a caller-supplied total duration. */
export const finishCoachingSessionSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    sessionId: DOCUMENT_ID,
    outcome: z.enum(["finished", "interrupted"]).default("finished"),
    strandSeconds: strandSecondsSchema,
    metrics: coachingMetricsSchema.optional(),
    activityIds: z.array(
      z.string()
        .regex(/^(?:day-\d{2}|day\d{1,2})-(input|study|output|fluency)$/)
        .max(32),
    ).max(4).optional(),
    checkpoint: finalCheckpointSchema.optional(),
  })
  .strict();

/**
 * This request deliberately exposes no transcript. The server returns only
 * playback metadata and questions until a detail attempt has been recorded.
 */
export const getListeningDrillSchema = z
  .object({
    sessionId: DOCUMENT_ID.optional(),
    scenarioId: DOCUMENT_ID.optional(),
    targetDurationSec: z.number().int().min(60).max(1_200).default(300),
  })
  .strict();

/** Tool discovery keeps the strict object shape; execution adds phase rules. */
export const recordListeningAttemptToolSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    drillId: DOCUMENT_ID,
    sessionId: DOCUMENT_ID.optional(),
    phase: z.enum(["gist", "detail", "shadowing"]),
    correct: z.boolean().optional(),
    replayCount: z.number().int().min(0).max(10).optional(),
    recognizedItemIds: z.array(DOCUMENT_ID).max(20).optional(),
    repairRequested: z.boolean().optional(),
    shadowingResult: z.enum(["success", "partial", "failure"]).optional(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    notes: z.string().trim().min(1).max(1_200).optional(),
  })
  .strict();

export const recordListeningAttemptSchema = recordListeningAttemptToolSchema
  .superRefine((value, context) => {
    if (value.phase === "shadowing" && !value.shadowingResult) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shadowingResult"],
        message: "shadowingResult is required for a shadowing attempt",
      });
    }
    if (value.phase !== "shadowing" && value.shadowingResult) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["shadowingResult"],
        message: "shadowingResult only applies to a shadowing attempt",
      });
    }
  });

export const recordLearningSessionToolSchema = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    sessionId: DOCUMENT_ID.optional(),
    type: sessionTypeSchema,
    strand: strandSchema,
    source: SOURCE,
    durationSec: z.number().int().min(1).max(86_400),
    koreanRatio: z.number().min(0).max(1).optional(),
    englishEscapes: z.number().int().min(0).max(10_000).optional(),
    repairAttempts: z.number().int().min(0).max(10_000).optional(),
    successfulRepairs: z.number().int().min(0).max(10_000).optional(),
    newItemsEncountered: z.number().int().min(0).max(10_000).optional(),
    productiveItemsObserved: z.number().int().min(0).max(10_000).optional(),
    weakGrammar: z.array(z.string().max(200)).max(50).optional(),
    strengths: z.array(z.string().max(200)).max(50).optional(),
    topic: z.string().max(200).optional(),
    scenario: z.string().max(200).optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

export const recordLearningSessionSchema = recordLearningSessionToolSchema.refine(
  (input) =>
    input.successfulRepairs === undefined ||
    (input.repairAttempts !== undefined && input.successfulRepairs <= input.repairAttempts),
  {
    message: "successfulRepairs requires repairAttempts and cannot exceed it",
    path: ["successfulRepairs"],
  },
);

export const recordEvidenceToolSchema = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    itemId: DOCUMENT_ID.optional(),
    skill: skillSchema,
    type: evidenceTypeSchema,
    result: resultSchema.optional(),
    confidence: z.number().min(0).max(1).optional(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    source: SOURCE,
    sessionId: DOCUMENT_ID.optional(),
    notes: z.string().max(2_000).optional(),
    ...evidenceObservationDetailFields,
  })
  .strict();

export const recordEvidenceSchema = recordEvidenceToolSchema.superRefine(validateEvidenceObservation);

const evidenceBatchObservationSchema = z
  .object({
    itemId: DOCUMENT_ID.optional(),
    skill: skillSchema,
    type: evidenceTypeSchema,
    result: resultSchema.optional(),
    confidence: z.number().min(0).max(1).optional(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    sessionId: DOCUMENT_ID.optional(),
    notes: z.string().max(2_000).optional(),
    ...evidenceObservationDetailFields,
  })
  .strict()
  .superRefine(validateEvidenceObservation);

/**
 * Batch adapter deliberately omits source/timestamp: MCP owns both fields.
 * One root key makes the complete batch the retry unit.
 */
export const recordEvidenceBatchSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    sessionId: DOCUMENT_ID.optional(),
    items: z.array(evidenceBatchObservationSchema).min(1).max(50),
  })
  .strict();

const reviewObservationSchema = z
  .object({
    itemId: DOCUMENT_ID,
    skill: skillSchema,
    type: evidenceTypeSchema,
    confidence: z.number().min(0).max(1).optional(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

export const recordReviewResultsSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    source: SOURCE,
    sessionId: DOCUMENT_ID.optional(),
    items: z.array(reviewObservationSchema).min(1).max(50),
  })
  .strict();

const assessmentScoresSchema = z
  .object({
    comprehension: z.number().min(0).max(100).optional(),
    responseQuality: z.number().min(0).max(100).optional(),
    responseLatency: z.number().min(0).max(100).optional(),
    grammar: z.number().min(0).max(100).optional(),
    vocabulary: z.number().min(0).max(100).optional(),
    naturalness: z.number().min(0).max(100).optional(),
    koreanRatio: z.number().min(0).max(100).optional(),
    repairAbility: z.number().min(0).max(100).optional(),
    initiative: z.number().min(0).max(100).optional(),
  })
  .strict();

const assessmentMetricsSchema = z
  .object({
    durationSec: z.number().int().min(1).max(86_400),
    koreanRatio: z.number().min(0).max(1).optional(),
    englishEscapes: z.number().int().min(0).max(10_000).optional(),
    repairAttempts: z.number().int().min(0).max(10_000).optional(),
    successfulRepairs: z.number().int().min(0).max(10_000).optional(),
    newItemsEncountered: z.number().int().min(0).max(10_000).optional(),
    productiveItemsObserved: z.number().int().min(0).max(10_000).optional(),
    responseLatencyMs: z.number().int().min(0).max(600_000).optional(),
    comprehensionSuccesses: z.number().int().min(0).max(10_000).optional(),
    comprehensionAttempts: z.number().int().min(0).max(10_000).optional(),
    weakGrammar: z.array(z.string().max(200)).max(50).optional(),
    strengths: z.array(z.string().max(200)).max(50).optional(),
  })
  .strict()
  .refine(
    (value) => value.successfulRepairs === undefined ||
      (value.repairAttempts !== undefined && value.successfulRepairs <= value.repairAttempts),
    "successfulRepairs requires repairAttempts and cannot exceed it",
  )
  .refine(
    (value) => value.comprehensionSuccesses === undefined ||
      (value.comprehensionAttempts !== undefined && value.comprehensionSuccesses <= value.comprehensionAttempts),
    "comprehensionSuccesses requires comprehensionAttempts and cannot exceed it",
  );

const assessmentObservationToolSchema = z
  .object({
    idempotencyKey: BATCH_ID,
    assessmentId: DOCUMENT_ID.optional(),
    type: assessmentTypeSchema,
    source: SOURCE,
    sessionId: DOCUMENT_ID.optional(),
    scenarioId: DOCUMENT_ID.optional(),
    scores: assessmentScoresSchema,
    metrics: assessmentMetricsSchema.optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

/**
 * MCP discovery needs an object schema. Apply cross-field score validation at
 * execution time so clients receive the actual bounded assessment fields.
 */
export const recordConversationAssessmentToolSchema = assessmentObservationToolSchema;
export const recordBossBattleToolSchema = assessmentObservationToolSchema;

const assessmentObservationSchema = assessmentObservationToolSchema
  .superRefine((value, context) => {
    if (value.type !== "baseline" && !Object.values(value.scores).some((score) => score !== undefined)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scores"],
        message: "At least one assessment score is required outside a score-free baseline marker",
      });
    }
  });

export const recordConversationAssessmentSchema = assessmentObservationSchema;
export const recordBossBattleSchema = assessmentObservationSchema;

export type GetLearningSnapshotInput = z.infer<typeof getLearningSnapshotSchema>;
export type GetTodayPlanInput = z.infer<typeof getTodayPlanSchema>;
export type GetDueItemsInput = z.infer<typeof getDueItemsSchema>;
export type GetItemProgressInput = z.infer<typeof getItemProgressSchema>;
export type SearchLanguageItemsInput = z.infer<typeof searchLanguageItemsSchema>;
export type UpsertLanguageItemsInput = z.input<typeof upsertLanguageItemsSchema>;
export type SaveLearningNoteInput = z.input<typeof saveLearningNoteSchema>;
export type CompleteDailyActivityInput = z.input<typeof completeDailyActivitySchema>;
export type GetRecentSessionsInput = z.infer<typeof getRecentSessionsSchema>;
export type GetSkillBreakdownInput = z.infer<typeof getSkillBreakdownSchema>;
export type GetMilestoneProgressInput = z.infer<typeof getMilestoneProgressSchema>;
export type GetConferenceContextInput = z.infer<typeof getConferenceContextSchema>;
export type StartCoachingSessionInput = z.input<typeof startCoachingSessionSchema>;
export type GetActiveSessionInput = z.infer<typeof getActiveSessionSchema>;
export type RecordCoachingTurnInput = z.input<typeof recordCoachingTurnSchema>;
export type FinishCoachingSessionInput = z.input<typeof finishCoachingSessionSchema>;
export type GetListeningDrillInput = z.input<typeof getListeningDrillSchema>;
export type RecordListeningAttemptInput = z.input<typeof recordListeningAttemptSchema>;
// Tool callers send the schema input shape; defaults (notably source) are
// applied by Zod, then the adapter overwrites server-owned fields.
export type RecordLearningSessionInput = z.input<typeof recordLearningSessionSchema>;
export type RecordEvidenceInput = z.input<typeof recordEvidenceSchema>;
export type RecordEvidenceBatchInput = z.input<typeof recordEvidenceBatchSchema>;
export type RecordReviewResultsInput = z.input<typeof recordReviewResultsSchema>;
export type RecordConversationAssessmentInput = z.input<typeof recordConversationAssessmentSchema>;
export type RecordBossBattleInput = z.input<typeof recordBossBattleSchema>;
