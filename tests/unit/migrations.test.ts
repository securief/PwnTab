import { describe, expect, it } from 'vitest';
import { createDefaultConfig } from '@/lib/domain/config';
import {
  migrateConfig,
  migrateV1ToV2,
  migrateV2ToV3,
  migrateV3ToV4,
} from '@/lib/storage/migrations';

describe('migrateConfig', () => {
  it('returns valid v4 configuration unchanged without setting migrated', () => {
    const config = createDefaultConfig(1_700_000_000_000);
    const outcome = migrateConfig(config);
    expect(outcome).toEqual({ ok: true, config, migrated: false });
  });

  it('migrates valid v1 configuration deterministically through v2 and v3 to v4', () => {
    const v1 = {
      schemaVersion: 1 as const,
      preferences: { theme: 'dark' as const },
      createdAt: 1_700_000_000_000,
      updatedAt: 1_700_000_001_000,
    };
    const outcome = migrateConfig(v1);
    expect(outcome).toEqual({
      ok: true,
      migrated: true,
      config: migrateV3ToV4(migrateV2ToV3(migrateV1ToV2(v1))),
    });
    if (outcome.ok) {
      expect(outcome.config.schemaVersion).toBe(4);
      expect(outcome.config.preferences.theme).toBe('dark');
      expect(outcome.config.burp.enabled).toBe(false);
      expect(outcome.config.securityHeaders.enabled).toBe(false);
      expect(outcome.config.containers).toEqual([]);
      expect(outcome.config.createdAt).toBe(1_700_000_000_000);
      expect(outcome.config.updatedAt).toBe(1_700_000_001_000);
    }
  });

  it('migrates valid v2 configuration deterministically to v4 preserving container metadata', () => {
    const v2 = {
      schemaVersion: 2 as const,
      preferences: { theme: 'light' as const },
      containers: [
        {
          id: 'id-1',
          firefoxCookieStoreId: 'firefox-container-1',
          note: 'admin',
          enabled: false,
          createdAt: 100,
          updatedAt: 200,
        },
      ],
      createdAt: 100,
      updatedAt: 200,
    };
    const outcome = migrateConfig(v2);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.migrated).toBe(true);
      expect(outcome.config.schemaVersion).toBe(4);
      expect(outcome.config.containers).toEqual([
        {
          id: 'id-1',
          firefoxCookieStoreId: 'firefox-container-1',
          note: 'admin',
          enabled: false,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: { mode: 'inherit', headers: [] },
          createdAt: 100,
          updatedAt: 200,
        },
      ]);
    }
  });

  it('migrates valid v3 configuration deterministically to v4 preserving rules', () => {
    const v3 = {
      schemaVersion: 3 as const,
      preferences: { theme: 'dark' as const },
      containers: [
        {
          id: 'id-3',
          firefoxCookieStoreId: 'firefox-container-3',
          note: 'tester',
          enabled: true,
          headers: [
            { id: 'h-1', name: 'X-Role', value: 'admin', enabled: true, action: 'set' as const },
          ],
          matchReplaceRules: [],
          createdAt: 100,
          updatedAt: 200,
        },
      ],
      createdAt: 100,
      updatedAt: 200,
    };
    const outcome = migrateConfig(v3);
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.migrated).toBe(true);
      expect(outcome.config.schemaVersion).toBe(4);
      expect(outcome.config.burp.enabled).toBe(false);
      expect(outcome.config.securityHeaders.enabled).toBe(false);
      expect(outcome.config.containers[0]?.headers).toHaveLength(1);
      expect(outcome.config.containers[0]?.sendBurpHeaders).toBe(true);
      expect(outcome.config.containers[0]?.securityHeaders).toEqual({
        mode: 'inherit',
        headers: [],
      });
    }
  });

  it('rejects non-object inputs', () => {
    expect(migrateConfig(null).ok).toBe(false);
    expect(migrateConfig('invalid').ok).toBe(false);
    expect(migrateConfig([]).ok).toBe(false);
    expect(migrateConfig(42).ok).toBe(false);
  });

  it('rejects missing or invalid schemaVersion', () => {
    expect(migrateConfig({ preferences: { theme: 'dark' } }).ok).toBe(false);
    expect(migrateConfig({ schemaVersion: 0 }).ok).toBe(false);
    expect(migrateConfig({ schemaVersion: '1' }).ok).toBe(false);
    expect(migrateConfig({ schemaVersion: 1.5 }).ok).toBe(false);
  });

  it('rejects unsupported future schemaVersion with clear message', () => {
    const outcome = migrateConfig({
      schemaVersion: 5,
      preferences: { theme: 'dark' },
      containers: [],
      createdAt: 100,
      updatedAt: 100,
    });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toContain('Unsupported future schemaVersion 5');
    }
  });

  it('rejects malformed v1, v2, v3, and v4 payloads', () => {
    expect(
      migrateConfig({
        schemaVersion: 1,
        preferences: { theme: 'invalid-theme' },
        createdAt: 100,
        updatedAt: 100,
      }).ok,
    ).toBe(false);

    expect(
      migrateConfig({
        schemaVersion: 2,
        preferences: { theme: 'dark' },
        containers: 'not-an-array',
        createdAt: 100,
        updatedAt: 100,
      }).ok,
    ).toBe(false);

    expect(
      migrateConfig({
        schemaVersion: 3,
        preferences: { theme: 'dark' },
        containers: 'not-an-array',
        createdAt: 100,
        updatedAt: 100,
      }).ok,
    ).toBe(false);

    expect(
      migrateConfig({
        schemaVersion: 4,
        preferences: { theme: 'dark' },
        containers: 'not-an-array',
        createdAt: 100,
        updatedAt: 100,
      }).ok,
    ).toBe(false);
  });
});
