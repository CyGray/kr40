import { z } from "zod";

import { evidenceResultForType } from "../domain/mastery";
import type {
  EvidenceType,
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

export const resultSchema = z.enum(["success", "failure", "partial", "neutral"]);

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

export const recordLearningSessionToolSchema = z
  .object({
    idempotencyKey: DOCUMENT_ID,
    sessionId: DOCUMENT_ID.optional(),
    type: sessionTypeSchema,
    strand: strandSchema,
    source: SOURCE,
    timestamp: ISO_TIMESTAMP.optional(),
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
    timestamp: ISO_TIMESTAMP.optional(),
    sessionId: DOCUMENT_ID.optional(),
    notes: z.string().max(2_000).optional(),
  })
  .strict();

export const recordEvidenceSchema = recordEvidenceToolSchema.refine(
  (input) => input.result === undefined || input.result === evidenceResultForType(input.type),
  { message: "result must match evidence type", path: ["result"] },
);

export type GetLearningSnapshotInput = z.infer<typeof getLearningSnapshotSchema>;
export type GetTodayPlanInput = z.infer<typeof getTodayPlanSchema>;
export type RecordLearningSessionInput = z.infer<typeof recordLearningSessionSchema>;
export type RecordEvidenceInput = z.infer<typeof recordEvidenceSchema>;

export function timestampOrNow(value: string | undefined): string {
  return value ?? new Date().toISOString();
}
