import { z } from './zod';
import {
  MAX_POSTMESSAGE_ENTRIES_CAP,
  MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP,
  MAX_POSTMESSAGE_URL_LENGTH,
  MIN_POSTMESSAGE_ENTRIES_CAP,
  MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP,
  POSTMESSAGE_SCHEMA_VERSION,
} from '../constants';
import {
  POSTMESSAGE_SOURCE_RELATIONS,
  type PostMessageCapturePayload,
  type PostMessageLogEntry,
  type PostMessageLogStore,
  type PostMessageLoggerConfig,
} from '../domain/postmessage';
import type { ValidationResult } from './config-schema';

function formatIssues(error: z.ZodError): {
  error: string;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  const parts: string[] = [];
  for (const issue of error.issues) {
    const key = issue.path.join('.') || 'root';
    fieldErrors[key] ??= issue.message;
    parts.push(`${key}: ${issue.message}`);
  }
  return { error: parts.join('; '), fieldErrors };
}

export const postMessageSourceRelationSchema = z.enum(POSTMESSAGE_SOURCE_RELATIONS);

export const postMessageLoggerConfigSchema = z
  .object({
    schemaVersion: z.literal(POSTMESSAGE_SCHEMA_VERSION),
    enabled: z.boolean(),
    captureAllFrames: z.boolean(),
    maxEntries: z
      .number()
      .int()
      .min(
        MIN_POSTMESSAGE_ENTRIES_CAP,
        `Max entries must be at least ${String(MIN_POSTMESSAGE_ENTRIES_CAP)}.`,
      )
      .max(
        MAX_POSTMESSAGE_ENTRIES_CAP,
        `Max entries must be ${String(MAX_POSTMESSAGE_ENTRIES_CAP)} or fewer.`,
      ),
    maxPayloadChars: z
      .number()
      .int()
      .min(
        MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP,
        `Max payload size must be at least ${String(MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP)} chars.`,
      )
      .max(
        MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP,
        `Max payload size must be ${String(MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP)} chars or fewer.`,
      ),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const postMessageCapturePayloadSchema = z
  .object({
    origin: z.string().max(MAX_POSTMESSAGE_URL_LENGTH),
    destinationOrigin: z.string().max(MAX_POSTMESSAGE_URL_LENGTH),
    destinationUrl: z.string().max(MAX_POSTMESSAGE_URL_LENGTH + 4),
    sourceRelation: postMessageSourceRelationSchema,
    isTopFrame: z.boolean(),
    dataType: z.string().min(1).max(64),
    payloadPreview: z.string().max(MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP + 4),
    payloadTruncated: z.boolean(),
    timestamp: z.number().int().nonnegative(),
  })
  .strict();

export const postMessageLogEntrySchema = postMessageCapturePayloadSchema
  .extend({
    id: z.string().min(1).max(128),
    tabId: z.number().int().nonnegative(),
    frameId: z.number().int().nonnegative(),
    cookieStoreId: z.string().min(1).max(128),
  })
  .strict();

export const postMessageLogStoreSchema = z
  .object({
    schemaVersion: z.literal(POSTMESSAGE_SCHEMA_VERSION),
    entries: z.array(postMessageLogEntrySchema).max(MAX_POSTMESSAGE_ENTRIES_CAP),
    droppedCount: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export function validatePostMessageLoggerConfig(
  input: unknown,
): ValidationResult<PostMessageLoggerConfig> {
  const result = postMessageLoggerConfigSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: result.data };
}

export function validatePostMessageCapturePayload(
  input: unknown,
): ValidationResult<PostMessageCapturePayload> {
  const result = postMessageCapturePayloadSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: result.data };
}

export function validatePostMessageLogStore(input: unknown): ValidationResult<PostMessageLogStore> {
  const result = postMessageLogStoreSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: result.data };
}

export function validatePostMessageLogEntry(input: unknown): ValidationResult<PostMessageLogEntry> {
  const result = postMessageLogEntrySchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: result.data };
}
