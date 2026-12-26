import { CONFIG_SCHEMA_VERSION } from '../constants';
import { createDefaultBurpHeaderConfig } from '../domain/burp';
import type {
  PwnTabConfig,
  PwnTabConfigV1,
  PwnTabConfigV2,
  PwnTabConfigV3,
} from '../domain/config';
import {
  createDefaultContainerSecurityHeadersConfig,
  createDefaultGlobalSecurityHeadersConfig,
} from '../domain/security-headers';
import {
  validateConfig,
  validateConfigV1,
  validateConfigV2,
  validateConfigV3,
} from '../validation/config-schema';

export type MigrationOutcome =
  | { readonly ok: true; readonly config: PwnTabConfig; readonly migrated: boolean }
  | { readonly ok: false; readonly reason: string };

type RawRecord = Record<string, unknown>;

function isPlainRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Deterministic v1 -> v2 migration: introduces per-container PwnTab metadata list.
 */
export function migrateV1ToV2(v1: PwnTabConfigV1): PwnTabConfigV2 {
  return {
    schemaVersion: 2,
    preferences: v1.preferences,
    containers: [],
    createdAt: v1.createdAt,
    updatedAt: v1.updatedAt,
  };
}

/**
 * Deterministic v2 -> v3 migration: introduces per-container custom request headers and Match & Replace rules.
 */
export function migrateV2ToV3(v2: PwnTabConfigV2): PwnTabConfigV3 {
  return {
    schemaVersion: 3,
    preferences: v2.preferences,
    containers: v2.containers.map((container) => ({
      ...container,
      headers: [],
      matchReplaceRules: [],
    })),
    createdAt: v2.createdAt,
    updatedAt: v2.updatedAt,
  };
}

/**
 * Deterministic v3 -> v4 migration: introduces opt-in Burp identification headers and
 * Security Header Remover settings (both disabled by default).
 */
export function migrateV3ToV4(v3: PwnTabConfigV3): PwnTabConfig {
  return {
    schemaVersion: 4,
    preferences: v3.preferences,
    burp: createDefaultBurpHeaderConfig(),
    securityHeaders: createDefaultGlobalSecurityHeadersConfig(),
    containers: v3.containers.map((container) => ({
      ...container,
      sendBurpHeaders: true,
      securityHeaders: createDefaultContainerSecurityHeadersConfig(),
    })),
    createdAt: v3.createdAt,
    updatedAt: v3.updatedAt,
  };
}

/**
 * Deterministic migration pipeline for stored PwnTab configurations.
 */
export function migrateConfig(raw: unknown): MigrationOutcome {
  if (!isPlainRecord(raw)) {
    return { ok: false, reason: 'Stored configuration is not a plain object.' };
  }

  const version = raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    return { ok: false, reason: 'Missing or invalid schemaVersion.' };
  }

  if (version > CONFIG_SCHEMA_VERSION) {
    return {
      ok: false,
      reason: `Unsupported future schemaVersion ${String(version)} (max supported: ${String(CONFIG_SCHEMA_VERSION)}).`,
    };
  }

  if (version === 1) {
    const validatedV1 = validateConfigV1(raw);
    if (!validatedV1.ok) {
      return { ok: false, reason: validatedV1.error };
    }
    const migrated = migrateV3ToV4(migrateV2ToV3(migrateV1ToV2(validatedV1.data)));
    const revalidated = validateConfig(migrated);
    if (!revalidated.ok) {
      return { ok: false, reason: revalidated.error };
    }
    return { ok: true, config: revalidated.data, migrated: true };
  }

  if (version === 2) {
    const validatedV2 = validateConfigV2(raw);
    if (!validatedV2.ok) {
      return { ok: false, reason: validatedV2.error };
    }
    const migrated = migrateV3ToV4(migrateV2ToV3(validatedV2.data));
    const revalidated = validateConfig(migrated);
    if (!revalidated.ok) {
      return { ok: false, reason: revalidated.error };
    }
    return { ok: true, config: revalidated.data, migrated: true };
  }

  if (version === 3) {
    const validatedV3 = validateConfigV3(raw);
    if (!validatedV3.ok) {
      return { ok: false, reason: validatedV3.error };
    }
    const migrated = migrateV3ToV4(validatedV3.data);
    const revalidated = validateConfig(migrated);
    if (!revalidated.ok) {
      return { ok: false, reason: revalidated.error };
    }
    return { ok: true, config: revalidated.data, migrated: true };
  }

  const validated = validateConfig(raw);
  if (!validated.ok) {
    return { ok: false, reason: validated.error };
  }

  return { ok: true, config: validated.data, migrated: false };
}
