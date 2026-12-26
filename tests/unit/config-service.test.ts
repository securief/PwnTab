import { describe, expect, it } from 'vitest';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';
import { createConfigService } from '@/lib/services/config-service';
import { createConfigRepository } from '@/lib/storage/config-repository';

function createMemoryAdapter(): LocalStorageAdapter {
  const store = new Map<string, unknown>();
  return {
    get: (key) => Promise.resolve(store.get(key)),
    set: (key, value) => {
      store.set(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      store.delete(key);
      return Promise.resolve();
    },
    onChange: () => () => undefined,
  };
}

describe('createConfigService', () => {
  it('updates theme and preserves createdAt and containers', async () => {
    let clock = 1000;
    const repo = createConfigRepository(createMemoryAdapter(), () => clock);
    const service = createConfigService(repo);

    const first = await service.load();
    await repo.save({
      ...first.config,
      containers: [
        {
          id: 'id-admin',
          firefoxCookieStoreId: 'firefox-container-1',
          note: 'admin account',
          enabled: true,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });

    clock = 2500;
    const updated = await service.updateTheme('dark');
    expect(updated.preferences.theme).toBe('dark');
    expect(updated.createdAt).toBe(1000);
    expect(updated.updatedAt).toBe(2500);
    expect(updated.containers).toHaveLength(1);
  });

  it('skips redundant writes when theme is unchanged', async () => {
    let clock = 1000;
    const repo = createConfigRepository(createMemoryAdapter(), () => clock);
    const service = createConfigService(repo);

    await service.load();
    clock = 5000;
    const unchanged = await service.updateTheme('system');
    expect(unchanged.updatedAt).toBe(1000);
  });

  it('resetPreferences resets theme while preserving container metadata', async () => {
    let clock = 1000;
    const repo = createConfigRepository(createMemoryAdapter(), () => clock);
    const service = createConfigService(repo);

    const loaded = await service.load();
    await repo.save({
      ...loaded.config,
      preferences: { theme: 'dark' },
      containers: [
        {
          id: 'id-user',
          firefoxCookieStoreId: 'firefox-container-2',
          note: 'low priv',
          enabled: false,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });

    clock = 3000;
    const reset = await service.resetPreferences();
    expect(reset.preferences.theme).toBe('system');
    expect(reset.containers).toHaveLength(1);
    expect(reset.containers[0]?.note).toBe('low priv');
  });
});
