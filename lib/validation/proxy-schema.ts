import { z } from './zod';
import { MAX_BYPASS_RULES, PROXY_CONFIG_SCHEMA_VERSION } from '../constants';
import {
  CONTAINER_PROXY_MODES,
  MAX_BYPASS_ENTRY_LENGTH,
  MAX_PROXY_AUTH_LENGTH,
  PROXY_TYPES,
  UNSCOPED_REQUEST_BEHAVIORS,
  isValidBypassEntry,
  isValidProxyHost,
  isValidProxyPort,
  supportsProxyAuth,
  type ContainerProxyEntry,
  type ContainerProxyStore,
  type GlobalProxyConfig,
  type ProxyEndpoint,
} from '../domain/proxy';
import type { ValidationResult } from './config-schema';

function formatIssues(error: z.ZodError): {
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

export const proxyTypeSchema = z.enum(PROXY_TYPES);
export const containerProxyModeSchema = z.enum(CONTAINER_PROXY_MODES);
export const unscopedRequestBehaviorSchema = z.enum(UNSCOPED_REQUEST_BEHAVIORS);

export const proxyHostSchema = z
  .string()
  .trim()
  .min(1, 'Proxy host is required.')
  .refine(
    isValidProxyHost,
    'Enter a valid hostname, IPv4, or IPv6 address (without scheme or path).',
  );

export const proxyPortSchema = z
  .number()
  .int('Port must be a whole number.')
  .refine(isValidProxyPort, 'Port must be between 1 and 65535.');

export const proxyAuthSchema = z
  .object({
    username: z
      .string()
      .max(
        MAX_PROXY_AUTH_LENGTH,
        `Username must be ${String(MAX_PROXY_AUTH_LENGTH)} characters or fewer.`,
      ),
    password: z
      .string()
      .max(
        MAX_PROXY_AUTH_LENGTH,
        `Password must be ${String(MAX_PROXY_AUTH_LENGTH)} characters or fewer.`,
      ),
  })
  .strict();

export const proxyEndpointSchema = z
  .object({
    type: proxyTypeSchema,
    host: proxyHostSchema,
    port: proxyPortSchema,
    proxyDNS: z.boolean(),
    auth: proxyAuthSchema.optional(),
  })
  .strict()
  .superRefine((endpoint, ctx) => {
    const hasAuth =
      endpoint.auth !== undefined &&
      (endpoint.auth.username.length > 0 || endpoint.auth.password.length > 0);
    if (hasAuth && !supportsProxyAuth(endpoint.type)) {
      ctx.addIssue({
        code: 'custom',
        path: ['auth'],
        message: 'SOCKS4 does not support authentication. Switch to SOCKS5, HTTP, or HTTPS.',
      });
    }
    if (
      endpoint.auth !== undefined &&
      endpoint.auth.password.length > 0 &&
      endpoint.auth.username.length === 0
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['auth', 'username'],
        message: 'Username is required when a proxy password is provided.',
      });
    }
  });

export const bypassEntrySchema = z
  .string()
  .trim()
  .min(1, 'Bypass entry cannot be empty.')
  .max(
    MAX_BYPASS_ENTRY_LENGTH,
    `Bypass entry must be ${String(MAX_BYPASS_ENTRY_LENGTH)} characters or fewer.`,
  )
  .refine(
    isValidBypassEntry,
    'Use a hostname, IP, CIDR (e.g. 10.0.0.0/8), *.domain, host:port, or <local>.',
  );

export const bypassListSchema = z
  .array(bypassEntrySchema)
  .max(MAX_BYPASS_RULES, `At most ${String(MAX_BYPASS_RULES)} bypass rules are supported.`);

export const globalProxyConfigSchema = z
  .object({
    schemaVersion: z.literal(PROXY_CONFIG_SCHEMA_VERSION),
    enabled: z.boolean(),
    proxy: proxyEndpointSchema,
    bypassList: bypassListSchema,
    unscopedRequestBehavior: unscopedRequestBehaviorSchema,
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

export const containerProxyEntrySchema = z
  .object({
    firefoxCookieStoreId: z.string().min(1),
    mode: containerProxyModeSchema,
    enabled: z.boolean(),
    proxy: proxyEndpointSchema.optional(),
    bypassList: bypassListSchema,
    updatedAt: z.number().int().nonnegative(),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.mode === 'custom' && entry.enabled && entry.proxy === undefined) {
      ctx.addIssue({
        code: 'custom',
        path: ['proxy'],
        message: 'Configure a proxy host and port for custom mode.',
      });
    }
  });

export const containerProxyStoreSchema = z
  .object({
    schemaVersion: z.literal(PROXY_CONFIG_SCHEMA_VERSION),
    entries: z.record(z.string().min(1), containerProxyEntrySchema),
    updatedAt: z.number().int().nonnegative(),
  })
  .strict();

function normalizeEndpoint(raw: z.infer<typeof proxyEndpointSchema>): ProxyEndpoint {
  const hasAuth =
    raw.auth !== undefined && (raw.auth.username.length > 0 || raw.auth.password.length > 0);
  return {
    type: raw.type,
    host: raw.host.trim(),
    port: raw.port,
    proxyDNS: raw.type === 'socks4' || raw.type === 'socks5' ? raw.proxyDNS : false,
    ...(hasAuth && raw.auth !== undefined
      ? { auth: { username: raw.auth.username, password: raw.auth.password } }
      : {}),
  };
}

function normalizeEntry(raw: z.infer<typeof containerProxyEntrySchema>): ContainerProxyEntry {
  return {
    firefoxCookieStoreId: raw.firefoxCookieStoreId,
    mode: raw.mode,
    enabled: raw.enabled,
    ...(raw.proxy !== undefined ? { proxy: normalizeEndpoint(raw.proxy) } : {}),
    bypassList: raw.bypassList.map((item) => item.trim()),
    updatedAt: raw.updatedAt,
  };
}

export function validateProxyEndpoint(input: unknown): ValidationResult<ProxyEndpoint> {
  const result = proxyEndpointSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: normalizeEndpoint(result.data) };
}

export function validateGlobalProxyConfig(input: unknown): ValidationResult<GlobalProxyConfig> {
  const result = globalProxyConfigSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return {
    ok: true,
    data: {
      schemaVersion: result.data.schemaVersion,
      enabled: result.data.enabled,
      proxy: normalizeEndpoint(result.data.proxy),
      bypassList: result.data.bypassList.map((item) => item.trim()),
      unscopedRequestBehavior: result.data.unscopedRequestBehavior,
      updatedAt: result.data.updatedAt,
    },
  };
}

export function validateContainerProxyEntry(input: unknown): ValidationResult<ContainerProxyEntry> {
  const result = containerProxyEntrySchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  return { ok: true, data: normalizeEntry(result.data) };
}

export function validateContainerProxyStore(input: unknown): ValidationResult<ContainerProxyStore> {
  const result = containerProxyStoreSchema.safeParse(input);
  if (!result.success) {
    return { ok: false, ...formatIssues(result.error) };
  }
  const normalizedEntries: Record<string, ContainerProxyEntry> = {};
  for (const [key, entry] of Object.entries(result.data.entries)) {
    normalizedEntries[key] = normalizeEntry(entry);
  }
  return {
    ok: true,
    data: {
      schemaVersion: result.data.schemaVersion,
      entries: normalizedEntries,
      updatedAt: result.data.updatedAt,
    },
  };
}
