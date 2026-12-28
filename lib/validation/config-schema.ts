import { z } from './zod';
import {
  CONFIG_SCHEMA_VERSION,
  MAX_CONTAINER_NAME_LENGTH,
  MAX_CONTAINER_NOTE_LENGTH,
  MAX_SECURITY_HEADERS,
} from '../constants';
import type { BurpHeaderConfig } from '../domain/burp';
import {
  THEME_MODES,
  type PwnTabConfig,
  type PwnTabConfigV1,
  type PwnTabConfigV2,
  type PwnTabConfigV3,
} from '../domain/config';
import {
  CONTAINER_COLORS,
  CONTAINER_ICONS,
  type CreateContainerInput,
  type UpdateContainerInput,
} from '../domain/container';
import {
  HEADER_RULE_ACTIONS,
  HEADER_RULE_RESOURCE_TYPES,
  MAX_HEADER_NAME_LENGTH,
  MAX_HEADER_VALUE_LENGTH,
  MAX_MATCH_PATTERN_LENGTH,
  MAX_MATCH_REPLACEMENT_LENGTH,
  compileRegex,
  hasControlCharacters,
  isValidHeaderName,
  validateRegexFlags,
  type HeaderRule,
  type MatchReplaceRule,
} from '../domain/request-policy';
import {
  CONTAINER_SECURITY_HEADERS_MODES,
  type ContainerSecurityHeadersConfig,
  type GlobalSecurityHeadersConfig,
  type SecurityHeaderRule,
} from '../domain/security-headers';

export const themeModeSchema = z.enum(THEME_MODES);

export const containerColorSchema = z.enum(CONTAINER_COLORS);
export const containerIconSchema = z.enum(CONTAINER_ICONS);

export const headerRuleActionSchema = z.enum(HEADER_RULE_ACTIONS);
export const headerRuleResourceTypeSchema = z.enum(HEADER_RULE_RESOURCE_TYPES);

export const headerRuleNameSchema = z
  .string()
  .refine(
    (value) => !hasControlCharacters(value),
    'Header name must not contain CR, LF, or NUL characters.',
  )
  .trim()
  .min(1, 'Header name is required.')
  .max(
    MAX_HEADER_NAME_LENGTH,
    `Header name must be ${String(MAX_HEADER_NAME_LENGTH)} characters or fewer.`,
  )
  .refine(isValidHeaderName, 'Use valid HTTP header name characters (RFC 9110 token).');

export const headerRuleValueSchema = z
  .string()
  .max(
    MAX_HEADER_VALUE_LENGTH,
    `Header value must be ${String(MAX_HEADER_VALUE_LENGTH)} characters or fewer.`,
  )
  .refine(
    (value) => !hasControlCharacters(value),
    'Header value must not contain CR, LF, or NUL characters.',
  );

export const headerRuleSchema = z
  .object({
    id: z.string().min(1),
    name: headerRuleNameSchema,
    value: headerRuleValueSchema,
    enabled: z.boolean(),
    action: headerRuleActionSchema,
    resourceTypes: z.array(headerRuleResourceTypeSchema).optional(),
  })
  .strict();

export const matchReplaceRuleSchema = z
  .object({
    id: z.string().min(1),
    pattern: z
      .string()
      .min(1, 'Regex pattern is required.')
      .max(
        MAX_MATCH_PATTERN_LENGTH,
        `Regex pattern must be ${String(MAX_MATCH_PATTERN_LENGTH)} characters or fewer.`,
      ),
    replacement: z
      .string()
      .max(
        MAX_MATCH_REPLACEMENT_LENGTH,
        `Replacement must be ${String(MAX_MATCH_REPLACEMENT_LENGTH)} characters or fewer.`,
      )
      .refine(
        (value) => !hasControlCharacters(value),
        'Replacement must not contain CR, LF, or NUL characters.',
      ),
    flags: z.string().superRefine((flags, ctx) => {
      const result = validateRegexFlags(flags);
      if (!result.ok) {
        ctx.addIssue({ code: 'custom', message: result.reason });
      }
    }),
    enabled: z.boolean(),
    order: z.number().int().nonnegative(),
    target: z.literal('request-header-value'),
  })
  .strict()
  .superRefine((rule, ctx) => {
    const compiled = compileRegex(rule.pattern, rule.flags);
    if (!compiled.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['pattern'],
        message: compiled.reason,
      });
    }
  });

/**
 * Storage schema for Match & Replace rules keeps structurally valid rules even if a single
 * regex becomes invalid (for example from an edited/imported config) so loading does not wipe
 * unrelated containers or valid rules. Invalid rules are isolated during compilation.
 */
const storedMatchReplaceRuleSchema = z
  .object({
    id: z.string().min(1),
    pattern: z.string(),
    replacement: z.string(),
    flags: z.string(),
    enabled: z.boolean(),
    order: z.number().int().nonnegative(),
    target: z.literal('request-header-value'),
  })
  .strict();

/**
 * Storage schema for header rules keeps structurally valid entries so a single malformed rule
 * cannot invalidate the entire stored config. Invalid rules are isolated during compilation.
 */
const storedHeaderRuleSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    value: z.string(),
    enabled: z.boolean(),
    action: headerRuleActionSchema,
    resourceTypes: z.array(headerRuleResourceTypeSchema).optional(),
  })
  .strict();

export const pwnTabPreferencesSchema = z
  .object({
    theme: themeModeSchema,
  })
  .strict();

export const burpHeaderConfigSchema = z
  .object({
    enabled: z.boolean(),
    includeContainerName: z.boolean(),
    includeContainerColor: z.boolean(),
    includeContainerNote: z.boolean(),
    nameHeaderName: headerRuleNameSchema,
    colorHeaderName: headerRuleNameSchema,
    noteHeaderName: headerRuleNameSchema,
  })
  .strict();

export const securityHeaderRuleSchema = z
  .object({
    id: z.string().min(1),
    name: headerRuleNameSchema,
    enabled: z.boolean(),
    preset: z.boolean(),
  })
  .strict();

const storedSecurityHeaderRuleSchema = z
  .object({
    id: z.string().min(1),
    name: z.string(),
    enabled: z.boolean(),
    preset: z.boolean(),
  })
  .strict();

export const globalSecurityHeadersConfigSchema = z
  .object({
    enabled: z.boolean(),
    headers: z.array(storedSecurityHeaderRuleSchema).max(MAX_SECURITY_HEADERS),
  })
  .strict();

export const containerSecurityHeadersModeSchema = z.enum(CONTAINER_SECURITY_HEADERS_MODES);

export const containerSecurityHeadersConfigSchema = z
  .object({
    mode: containerSecurityHeadersModeSchema,
    headers: z.array(storedSecurityHeaderRuleSchema).max(MAX_SECURITY_HEADERS),
  })
  .strict();

export const pwnTabContainerMetaV2Schema = z
  .object({
    id: z.string().min(1),
    firefoxCookieStoreId: z.string().min(1),
    note: z.string().max(MAX_CONTAINER_NOTE_LENGTH),
    enabled: z.boolean(),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const pwnTabContainerMetaV3Schema = z
  .object({
    id: z.string().min(1),
    firefoxCookieStoreId: z.string().min(1),
    note: z.string().max(MAX_CONTAINER_NOTE_LENGTH),
    enabled: z.boolean(),
    headers: z.array(storedHeaderRuleSchema),
    matchReplaceRules: z.array(storedMatchReplaceRuleSchema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const pwnTabContainerMetaV4Schema = z
  .object({
    id: z.string().min(1),
    firefoxCookieStoreId: z.string().min(1),
    note: z.string().max(MAX_CONTAINER_NOTE_LENGTH),
    enabled: z.boolean(),
    sendBurpHeaders: z.boolean(),
    headers: z.array(storedHeaderRuleSchema),
    matchReplaceRules: z.array(storedMatchReplaceRuleSchema),
    securityHeaders: containerSecurityHeadersConfigSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const pwnTabConfigV1Schema = z
  .object({
    schemaVersion: z.literal(1),
    preferences: pwnTabPreferencesSchema,
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const pwnTabConfigV2Schema = z
  .object({
    schemaVersion: z.literal(2),
    preferences: pwnTabPreferencesSchema,
    containers: z.array(pwnTabContainerMetaV2Schema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const pwnTabConfigV3Schema = z
  .object({
    schemaVersion: z.literal(3),
    preferences: pwnTabPreferencesSchema,
    containers: z.array(pwnTabContainerMetaV3Schema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const pwnTabConfigV4Schema = z
  .object({
    schemaVersion: z.literal(CONFIG_SCHEMA_VERSION),
    preferences: pwnTabPreferencesSchema,
    burp: burpHeaderConfigSchema,
    securityHeaders: globalSecurityHeadersConfigSchema,
    containers: z.array(pwnTabContainerMetaV4Schema),
    createdAt: z.number().int().nonnegative(),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const containerNameSchema = z
  .string()
  .trim()
  .min(1, 'Container name is required.')
  .max(
    MAX_CONTAINER_NAME_LENGTH,
    `Container name must be ${String(MAX_CONTAINER_NAME_LENGTH)} characters or fewer.`,
  );

export const containerNoteSchema = z
  .string()
  .max(
    MAX_CONTAINER_NOTE_LENGTH,
    `Note must be ${String(MAX_CONTAINER_NOTE_LENGTH)} characters or fewer.`,
  );

export const createContainerInputSchema = z
  .object({
    name: containerNameSchema,
    color: containerColorSchema,
    icon: containerIconSchema,
    note: containerNoteSchema,
    enabled: z.boolean(),
    sendBurpHeaders: z.boolean().optional(),
  })
  .strict();

export const updateContainerInputSchema = z
  .object({
    name: containerNameSchema.optional(),
    color: containerColorSchema.optional(),
    icon: containerIconSchema.optional(),
    note: containerNoteSchema.optional(),
    enabled: z.boolean().optional(),
    sendBurpHeaders: z.boolean().optional(),
    headers: z.array(headerRuleSchema).optional(),
    matchReplaceRules: z.array(matchReplaceRuleSchema).optional(),
    securityHeaders: containerSecurityHeadersConfigSchema.optional(),
  })
  .strict();

export type ValidationResult<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string; readonly fieldErrors: Record<string, string> };

function formatZodIssues(error: z.ZodError): {
  error: string;
  fieldErrors: Record<string, string>;
} {
  const fieldErrors: Record<string, string> = {};
  const parts: string[] = [];

  for (const issue of error.issues) {
    const pathKey = issue.path.join('.') || 'root';
    fieldErrors[pathKey] ??= issue.message;
    parts.push(`${pathKey}: ${issue.message}`);
  }

  return { error: parts.join('; '), fieldErrors };
}

function normalizeHeaderRule(raw: z.infer<typeof storedHeaderRuleSchema>): HeaderRule {
  return {
    id: raw.id,
    name: raw.name,
    value: raw.action === 'remove' ? '' : raw.value,
    enabled: raw.enabled,
    action: raw.action,
    ...(raw.resourceTypes !== undefined && raw.resourceTypes.length > 0
      ? { resourceTypes: raw.resourceTypes }
      : {}),
  };
}

function normalizeMatchReplaceRule(
  raw: z.infer<typeof storedMatchReplaceRuleSchema>,
): MatchReplaceRule {
  const flagResult = validateRegexFlags(raw.flags);
  return {
    id: raw.id,
    pattern: raw.pattern,
    replacement: raw.replacement,
    flags: flagResult.ok ? flagResult.canonical : raw.flags,
    enabled: raw.enabled,
    order: raw.order,
    target: raw.target,
  };
}

export function validateConfigV1(input: unknown): ValidationResult<PwnTabConfigV1> {
  const result = pwnTabConfigV1Schema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return { ok: true, data: result.data };
}

export function validateConfigV2(input: unknown): ValidationResult<PwnTabConfigV2> {
  const result = pwnTabConfigV2Schema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return { ok: true, data: result.data };
}

function normalizeSecurityHeaderRule(
  raw: z.infer<typeof storedSecurityHeaderRuleSchema>,
): SecurityHeaderRule {
  return {
    id: raw.id,
    name: raw.name.trim(),
    enabled: raw.enabled,
    preset: raw.preset,
  };
}

export function validateConfigV3(input: unknown): ValidationResult<PwnTabConfigV3> {
  const result = pwnTabConfigV3Schema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return {
    ok: true,
    data: {
      schemaVersion: result.data.schemaVersion,
      preferences: result.data.preferences,
      containers: result.data.containers.map((container) => ({
        id: container.id,
        firefoxCookieStoreId: container.firefoxCookieStoreId,
        note: container.note,
        enabled: container.enabled,
        headers: container.headers.map(normalizeHeaderRule),
        matchReplaceRules: container.matchReplaceRules.map(normalizeMatchReplaceRule),
        createdAt: container.createdAt,
        updatedAt: container.updatedAt,
      })),
      createdAt: result.data.createdAt,
      updatedAt: result.data.updatedAt,
    },
  };
}

export function validateConfig(input: unknown): ValidationResult<PwnTabConfig> {
  const result = pwnTabConfigV4Schema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  const normalized: PwnTabConfig = {
    schemaVersion: result.data.schemaVersion,
    preferences: result.data.preferences,
    burp: {
      enabled: result.data.burp.enabled,
      includeContainerName: result.data.burp.includeContainerName,
      includeContainerColor: result.data.burp.includeContainerColor,
      includeContainerNote: result.data.burp.includeContainerNote,
      nameHeaderName: result.data.burp.nameHeaderName.trim(),
      colorHeaderName: result.data.burp.colorHeaderName.trim(),
      noteHeaderName: result.data.burp.noteHeaderName.trim(),
    },
    securityHeaders: {
      enabled: result.data.securityHeaders.enabled,
      headers: result.data.securityHeaders.headers.map(normalizeSecurityHeaderRule),
    },
    containers: result.data.containers.map((container) => ({
      id: container.id,
      firefoxCookieStoreId: container.firefoxCookieStoreId,
      note: container.note,
      enabled: container.enabled,
      sendBurpHeaders: container.sendBurpHeaders,
      headers: container.headers.map(normalizeHeaderRule),
      matchReplaceRules: container.matchReplaceRules.map(normalizeMatchReplaceRule),
      securityHeaders: {
        mode: container.securityHeaders.mode,
        headers: container.securityHeaders.headers.map(normalizeSecurityHeaderRule),
      },
      createdAt: container.createdAt,
      updatedAt: container.updatedAt,
    })),
    createdAt: result.data.createdAt,
    updatedAt: result.data.updatedAt,
  };
  return { ok: true, data: normalized };
}

export function validateBurpHeaderConfig(input: unknown): ValidationResult<BurpHeaderConfig> {
  const result = burpHeaderConfigSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return {
    ok: true,
    data: {
      ...result.data,
      nameHeaderName: result.data.nameHeaderName.trim(),
      colorHeaderName: result.data.colorHeaderName.trim(),
      noteHeaderName: result.data.noteHeaderName.trim(),
    },
  };
}

export function validateSecurityHeaderRule(input: unknown): ValidationResult<SecurityHeaderRule> {
  const result = securityHeaderRuleSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return { ok: true, data: normalizeSecurityHeaderRule(result.data) };
}

export function validateGlobalSecurityHeadersConfig(
  input: unknown,
): ValidationResult<GlobalSecurityHeadersConfig> {
  const result = globalSecurityHeadersConfigSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return {
    ok: true,
    data: {
      enabled: result.data.enabled,
      headers: result.data.headers.map(normalizeSecurityHeaderRule),
    },
  };
}

export function validateContainerSecurityHeadersConfig(
  input: unknown,
): ValidationResult<ContainerSecurityHeadersConfig> {
  const result = containerSecurityHeadersConfigSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return {
    ok: true,
    data: {
      mode: result.data.mode,
      headers: result.data.headers.map(normalizeSecurityHeaderRule),
    },
  };
}

export function validateHeaderRule(input: unknown): ValidationResult<HeaderRule> {
  const result = headerRuleSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return { ok: true, data: normalizeHeaderRule(result.data) };
}

export function validateMatchReplaceRule(input: unknown): ValidationResult<MatchReplaceRule> {
  const result = matchReplaceRuleSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  return { ok: true, data: normalizeMatchReplaceRule(result.data) };
}

export function validateCreateContainerInput(
  input: unknown,
): ValidationResult<CreateContainerInput> {
  const result = createContainerInputSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  const data: CreateContainerInput = {
    name: result.data.name,
    color: result.data.color,
    icon: result.data.icon,
    note: result.data.note,
    enabled: result.data.enabled,
    ...(result.data.sendBurpHeaders !== undefined
      ? { sendBurpHeaders: result.data.sendBurpHeaders }
      : {}),
  };
  return { ok: true, data };
}

export function validateUpdateContainerInput(
  input: unknown,
): ValidationResult<UpdateContainerInput> {
  const result = updateContainerInputSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatZodIssues(result.error) };
  }
  const data: UpdateContainerInput = {
    ...(result.data.name !== undefined ? { name: result.data.name } : {}),
    ...(result.data.color !== undefined ? { color: result.data.color } : {}),
    ...(result.data.icon !== undefined ? { icon: result.data.icon } : {}),
    ...(result.data.note !== undefined ? { note: result.data.note } : {}),
    ...(result.data.enabled !== undefined ? { enabled: result.data.enabled } : {}),
    ...(result.data.sendBurpHeaders !== undefined
      ? { sendBurpHeaders: result.data.sendBurpHeaders }
      : {}),
    ...(result.data.headers !== undefined
      ? { headers: result.data.headers.map(normalizeHeaderRule) }
      : {}),
    ...(result.data.matchReplaceRules !== undefined
      ? { matchReplaceRules: result.data.matchReplaceRules.map(normalizeMatchReplaceRule) }
      : {}),
    ...(result.data.securityHeaders !== undefined
      ? {
          securityHeaders: {
            mode: result.data.securityHeaders.mode,
            headers: result.data.securityHeaders.headers.map(normalizeSecurityHeaderRule),
          },
        }
      : {}),
  };
  return { ok: true, data };
}
