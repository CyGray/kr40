import { z } from "zod";

import { evidenceResultForType } from "../domain/mastery";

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

export const pwaSnapshotQuerySchema = z
  .object({ date: DATE_KEY.optional() })
  .strict();

const pwaLearningSessionFields = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    sessionId: DOCUMENT_ID.optional(),
    type: z.enum([
      "input",
      "study",
      "output",
      "fluency",
      "conversation",
      "review",
      "assessment",
      "other",
    ]),
    strand: z.enum(["input", "study", "output", "fluency"]),
    timestamp: ISO_TIMESTAMP,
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

export const pwaLearningSessionSchema = pwaLearningSessionFields.refine(
  (input) =>
    input.successfulRepairs === undefined ||
    (input.repairAttempts !== undefined && input.successfulRepairs <= input.repairAttempts),
  {
    message: "successfulRepairs requires repairAttempts and cannot exceed it",
    path: ["successfulRepairs"],
  },
);

const pwaEvidenceFields = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    itemId: DOCUMENT_ID.optional(),
    skill: z.enum([
      "listening",
      "speaking",
      "productiveVocabulary",
      "grammarChunks",
      "automaticity",
      "pronunciation",
      "conference",
    ]),
    type: z.enum([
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
    ]),
    result: z.enum(["success", "failure", "partial", "neutral"]).optional(),
    confidence: z.number().min(0).max(1).optional(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    timestamp: ISO_TIMESTAMP,
    sessionId: DOCUMENT_ID.optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

export const pwaEvidenceSchema = pwaEvidenceFields.refine(
  (input) => input.result === undefined || input.result === evidenceResultForType(input.type),
  { message: "result must match evidence type", path: ["result"] },
);

const pwaReviewObservationSchema = z
  .object({
    itemId: DOCUMENT_ID,
    skill: z.enum([
      "listening",
      "speaking",
      "productiveVocabulary",
      "grammarChunks",
      "automaticity",
      "pronunciation",
      "conference",
    ]),
    type: z.enum([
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
    ]),
    confidence: z.number().min(0).max(1).optional(),
    latencyMs: z.number().int().min(0).max(600_000).optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

/** PWA review writes carry observations only; source/result/progress stay server-derived. */
export const pwaReviewResultsSchema = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    timestamp: ISO_TIMESTAMP,
    sessionId: DOCUMENT_ID.optional(),
    items: z.array(pwaReviewObservationSchema).min(1).max(50),
  })
  .strict();

const pwaAssessmentScoresSchema = z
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
  .strict()
  .refine(
    (value) => Object.values(value).some((score) => score !== undefined),
    "At least one assessment score required",
  );

const pwaAssessmentMetricsSchema = z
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

const pwaAssessmentFields = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    assessmentId: DOCUMENT_ID.optional(),
    type: z.enum([
      "baseline",
      "self_introduction",
      "guided_conversation",
      "everyday_conversation",
      "academic_interests",
      "ls_face_explanation",
      "professor_conversation",
      "conference_simulation",
      "final_simulation",
    ]),
    timestamp: ISO_TIMESTAMP,
    completedAt: ISO_TIMESTAMP.optional(),
    sessionId: DOCUMENT_ID.optional(),
    scenarioId: DOCUMENT_ID.optional(),
    scores: pwaAssessmentScoresSchema,
    metrics: pwaAssessmentMetricsSchema.optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

const pwaAssessmentSchema = pwaAssessmentFields.refine(
  (input) => input.completedAt === undefined || Date.parse(input.completedAt) >= Date.parse(input.timestamp),
  { message: "completedAt cannot precede timestamp", path: ["completedAt"] },
);

export const pwaConversationAssessmentSchema = pwaAssessmentSchema;
export const pwaBossBattleSchema = pwaAssessmentSchema;

const pwaConferenceMeSchema = z
  .object({
    name: z.string().max(500).optional(),
    origin: z.string().max(500).optional(),
    university: z.string().max(500).optional(),
    field: z.string().max(500).optional(),
    koreanStudy: z.string().max(500).optional(),
    connection: z.string().max(500).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Conference me patch cannot be empty");

const pwaConferenceResearchSchema = z
  .object({
    project: z.string().max(1_000).optional(),
    projectName: z.string().max(1_000).optional(),
    why: z.string().max(1_000).optional(),
    projectWhy: z.string().max(1_000).optional(),
    method: z.string().max(1_000).optional(),
    projectMethod: z.string().max(1_000).optional(),
    result: z.string().max(1_000).optional(),
    projectResult: z.string().max(1_000).optional(),
    dataset: z.string().max(1_000).optional(),
    experiment: z.string().max(1_000).optional(),
    results: z.string().max(1_000).optional(),
    performance: z.string().max(1_000).optional(),
    contribution: z.string().max(1_000).optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Conference research patch cannot be empty");

export const pwaConferenceContextSchema = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    timestamp: ISO_TIMESTAMP,
    me: pwaConferenceMeSchema.optional(),
    research: pwaConferenceResearchSchema.optional(),
    people: z.array(z.string().max(300)).max(50).optional(),
    topic: z.string().max(500).optional(),
  })
  .strict()
  .refine(
    (value) => value.me !== undefined || value.research !== undefined || value.people !== undefined || value.topic !== undefined,
    "Conference context update cannot be empty",
  );

export const pwaWorkspaceQuerySchema = pwaSnapshotQuerySchema;
export const pwaExportQuerySchema = z.object({}).strict();

export type PwaSnapshotQuery = z.infer<typeof pwaSnapshotQuerySchema>;
export type PwaLearningSessionInput = z.infer<typeof pwaLearningSessionSchema>;
export type PwaEvidenceInput = z.infer<typeof pwaEvidenceSchema>;
export type PwaReviewResultsInput = z.infer<typeof pwaReviewResultsSchema>;
export type PwaConversationAssessmentInput = z.infer<typeof pwaConversationAssessmentSchema>;
export type PwaBossBattleInput = z.infer<typeof pwaBossBattleSchema>;
export type PwaConferenceContextInput = z.infer<typeof pwaConferenceContextSchema>;
export type PwaWorkspaceQuery = z.infer<typeof pwaWorkspaceQuerySchema>;
export type PwaExportQuery = z.infer<typeof pwaExportQuerySchema>;
