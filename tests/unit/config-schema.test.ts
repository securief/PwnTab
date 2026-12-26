import { describe, expect, it } from 'vitest';
import { CONFIG_SCHEMA_VERSION, MAX_CONTAINER_NAME_LENGTH } from '@/lib/constants';
import { createDefaultConfig } from '@/lib/domain/config';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';
import {
  themeModeSchema,
  validateConfig,
  validateCreateContainerInput,
  validateHeaderRule,
  validateMatchReplaceRule,
  validateUpdateContainerInput,
} from '@/lib/validation/config-schema';

describe('themeModeSchema', () => {
  it('accepts valid theme modes', () => {
    expect(themeModeSchema.parse('system')).toBe('system');
    expect(themeModeSchema.parse('light')).toBe('light');
    expect(themeModeSchema.parse('dark')).toBe('dark');
  });

  it('rejects invalid theme modes', () => {
    expect(themeModeSchema.safeParse('sepia').success).toBe(false);
    expect(themeModeSchema.safeParse('').success).toBe(false);
    expect(themeModeSchema.safeParse(null).success).toBe(false);
  });
});

describe('validateConfig (v4)', () => {
  it('accepts a valid v4 configuration with container metadata and rules', () => {
    const config = {
      ...createDefaultConfig(1_700_000_000_000),
      containers: [
        {
          id: 'id-1',
          firefoxCookieStoreId: 'firefox-container-1',
          note: 'admin@target.local',
          enabled: true,
          sendBurpHeaders: true,
          headers: [
            {
              id: 'h-1',
              name: 'X-Role',
              value: 'admin',
              enabled: true,
              action: 'set' as const,
            },
          ],
          matchReplaceRules: [
            {
              id: 'm-1',
              pattern: 'foo',
              replacement: 'bar',
              flags: 'ig',
              enabled: true,
              order: 0,
              target: 'request-header-value' as const,
            },
          ],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1_700_000_000_000,
          updatedAt: 1_700_000_000_000,
        },
      ],
    };
    const result = validateConfig(config);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.schemaVersion).toBe(CONFIG_SCHEMA_VERSION);
      expect(result.data.containers).toHaveLength(1);
      expect(result.data.containers[0]?.matchReplaceRules[0]?.flags).toBe('gi');
    }
  });

  it('rejects unknown extra fields because schema is strict', () => {
    const result = validateConfig({
      ...createDefaultConfig(100),
      preferences: { theme: 'dark', unexpected: true },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('preferences');
    }
  });

  it('rejects malformed container metadata entries', () => {
    const result = validateConfig({
      ...createDefaultConfig(100),
      containers: [
        {
          id: '',
          firefoxCookieStoreId: 'firefox-container-1',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 100,
          updatedAt: 100,
        },
      ],
    });
    expect(result.ok).toBe(false);
  });

  it('rejects wrong schemaVersion', () => {
    const result = validateConfig({
      schemaVersion: 99,
      preferences: { theme: 'system' },
      containers: [],
      createdAt: 100,
      updatedAt: 100,
    });
    expect(result.ok).toBe(false);
  });
});

describe('request rule validation', () => {
  it('validates header rules and rejects invalid names or control characters', () => {
    expect(
      validateHeaderRule({
        id: 'h-1',
        name: 'X-Test',
        value: 'ok',
        enabled: true,
        action: 'set',
      }).ok,
    ).toBe(true);

    expect(
      validateHeaderRule({
        id: 'h-2',
        name: 'X-Remove',
        value: 'ignored',
        enabled: true,
        action: 'remove',
      }),
    ).toMatchObject({ ok: true, data: { value: '' } });

    const invalidName = validateHeaderRule({
      id: 'h-3',
      name: 'Invalid Header',
      value: 'ok',
      enabled: true,
      action: 'set',
    });
    expect(invalidName.ok).toBe(false);

    const crlfValue = validateHeaderRule({
      id: 'h-4',
      name: 'X-Inject',
      value: 'ok\r\nX-Evil: 1',
      enabled: true,
      action: 'set',
    });
    expect(crlfValue.ok).toBe(false);

    const crlfName = validateHeaderRule({
      id: 'h-5',
      name: 'X-Inject\r\n',
      value: 'ok',
      enabled: true,
      action: 'set',
    });
    expect(crlfName.ok).toBe(false);
  });

  it('validates match-replace rules and rejects invalid regexes or flags', () => {
    const valid = validateMatchReplaceRule({
      id: 'm-1',
      pattern: 'Firefox/(\\d+)',
      replacement: 'Custom/$1',
      flags: 'ig',
      enabled: true,
      order: 0,
      target: 'request-header-value',
    });
    expect(valid.ok).toBe(true);
    if (valid.ok) {
      expect(valid.data.flags).toBe('gi');
    }

    expect(
      validateMatchReplaceRule({
        id: 'm-2',
        pattern: '[unclosed',
        replacement: 'x',
        flags: '',
        enabled: true,
        order: 0,
        target: 'request-header-value',
      }).ok,
    ).toBe(false);

    expect(
      validateMatchReplaceRule({
        id: 'm-3',
        pattern: 'abc',
        replacement: 'x\nInjected: 1',
        flags: '',
        enabled: true,
        order: 0,
        target: 'request-header-value',
      }).ok,
    ).toBe(false);
  });
});

describe('container input validation', () => {
  it('trims container name and accepts valid create input', () => {
    const result = validateCreateContainerInput({
      name: '  Admin  ',
      color: 'red',
      icon: 'briefcase',
      note: 'High privilege test account',
      enabled: true,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.name).toBe('Admin');
    }
  });

  it('returns fieldErrors for blank name and invalid color/icon', () => {
    const result = validateCreateContainerInput({
      name: '   ',
      color: 'neon',
      icon: 'skull',
      note: '',
      enabled: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.name).toBeDefined();
      expect(result.fieldErrors.color).toBeDefined();
      expect(result.fieldErrors.icon).toBeDefined();
    }
  });

  it('rejects container names exceeding max length', () => {
    const result = validateCreateContainerInput({
      name: 'a'.repeat(MAX_CONTAINER_NAME_LENGTH + 1),
      color: 'blue',
      icon: 'circle',
      note: '',
      enabled: true,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.fieldErrors.name).toBeDefined();
    }
  });

  it('accepts partial update input without undefined leaks', () => {
    const result = validateUpdateContainerInput({
      note: 'Updated reminder',
      enabled: false,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data).toEqual({ note: 'Updated reminder', enabled: false });
      expect('name' in result.data).toBe(false);
    }
  });
});
