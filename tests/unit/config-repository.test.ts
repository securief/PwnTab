import { describe, expect, it, vi } from 'vitest';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import { CONFIG_STORAGE_KEY } from '@/lib/constants';
import { createDefaultConfig } from '@/lib/domain/config';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';
import { createConfigRepository } from '@/lib/storage/config-repository';

function createMemoryStorage(initial?: Record<string, unknown>): {
  adapter: LocalStorageAdapter;
  store: Map<string, unknown>;
} {
  const store = new Map<string, unknown>(Object.entries(initial ?? {}));
  const listeners = new Map<string, Set<(newValue: unknown) => void>>();

  const emit = (key: string, value: unknown): void => {
    const set = listeners.get(key);
    if (set === undefined) {
      return;
    }
    for (const listener of set) {
      listener(value);
    }
  };

  const adapter: LocalStorageAdapter = {
    get: (key) => Promise.resolve(store.get(key)),
    set: (key, value) => {
      store.set(key, value);
      emit(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      store.delete(key);
      emit(key, undefined);
      return Promise.resolve();
    },
    onChange: (key, listener) => {
      const set = listeners.get(key) ?? new Set<(newValue: unknown) => void>();
      set.add(listener);
      listeners.set(key, set);
      return () => {
        set.delete(listener);
      };
    },
  };

  return { adapter, store };
}

describe('createConfigRepository', () => {
  it('initializes and persists defaults when storage is empty', async () => {
    const { adapter, store } = createMemoryStorage();
    const repo = createConfigRepository(adapter, () => 1_700_000_000_000);

    const result = await repo.load();
    expect(result.status).toBe('initialized');
    expect(result.config).toEqual(createDefaultConfig(1_700_000_000_000));
    expect(store.get(CONFIG_STORAGE_KEY)).toEqual(result.config);
  });

  it('migrates and persists stored v1 configuration to v4 on load', async () => {
    const v1 = {
      schemaVersion: 1 as const,
      preferences: { theme: 'dark' as const },
      createdAt: 100,
      updatedAt: 200,
    };
    const { adapter, store } = createMemoryStorage({ [CONFIG_STORAGE_KEY]: v1 });
    const repo = createConfigRepository(adapter, () => 300);

    const result = await repo.load();
    expect(result.status).toBe('loaded');
    expect(result.config).toEqual({
      ...createDefaultConfig(100),
      preferences: { theme: 'dark' },
      updatedAt: 200,
    });
    expect(store.get(CONFIG_STORAGE_KEY)).toEqual(result.config);
  });

  it('loads an existing valid v4 configuration', async () => {
    const stored = {
      ...createDefaultConfig(100),
      preferences: { theme: 'dark' as const },
      updatedAt: 200,
    };
    const { adapter } = createMemoryStorage({ [CONFIG_STORAGE_KEY]: stored });
    const repo = createConfigRepository(adapter, () => 300);

    const result = await repo.load();
    expect(result.status).toBe('loaded');
    expect(result.config).toEqual(stored);
    expect(result.warning).toBeUndefined();
  });

  it('falls back to defaults without overwriting invalid stored data', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const corrupt = { schemaVersion: 4, preferences: { theme: 'nope' } };
    const { adapter, store } = createMemoryStorage({ [CONFIG_STORAGE_KEY]: corrupt });
    const repo = createConfigRepository(adapter, () => 500);

    const result = await repo.load();
    expect(result.status).toBe('recovered_invalid');
    expect(result.warning).toBeDefined();
    expect(result.config).toEqual(createDefaultConfig(500));
    expect(store.get(CONFIG_STORAGE_KEY)).toEqual(corrupt);
    expect(warnSpy).toHaveBeenCalled();
  });

  it('recovers gracefully when storage.get throws', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const adapter: LocalStorageAdapter = {
      get: () => Promise.reject(new Error('disk error')),
      set: () => Promise.resolve(),
      remove: () => Promise.resolve(),
      onChange: () => () => undefined,
    };
    const repo = createConfigRepository(adapter, () => 700);

    const result = await repo.load();
    expect(result.status).toBe('recovered_corrupt');
    expect(result.warning).toBeDefined();
    expect(result.config).toEqual(createDefaultConfig(700));
    expect(errorSpy).toHaveBeenCalled();
  });

  it('updates updatedAt on save and persists validated data', async () => {
    const { adapter, store } = createMemoryStorage();
    let clock = 1000;
    const repo = createConfigRepository(adapter, () => clock);

    const initial = await repo.load();
    clock = 2000;
    const saved = await repo.save({
      ...initial.config,
      preferences: { theme: 'light' },
    });

    expect(saved.createdAt).toBe(1000);
    expect(saved.updatedAt).toBe(2000);
    expect(saved.preferences.theme).toBe('light');
    expect(store.get(CONFIG_STORAGE_KEY)).toEqual(saved);
  });

  it('rejects invalid config on save without writing', async () => {
    const { adapter, store } = createMemoryStorage();
    const repo = createConfigRepository(adapter, () => 1000);

    await expect(
      repo.save({
        ...createDefaultConfig(100),
        preferences: { theme: 'invalid' as 'light' },
      }),
    ).rejects.toThrow(/validation failed/i);
    expect(store.has(CONFIG_STORAGE_KEY)).toBe(false);
  });

  it('resets configuration back to defaults', async () => {
    const { adapter } = createMemoryStorage({
      [CONFIG_STORAGE_KEY]: {
        ...createDefaultConfig(100),
        preferences: { theme: 'dark' },
        containers: [
          {
            id: 'c1',
            firefoxCookieStoreId: 'firefox-container-1',
            note: 'keep?',
            enabled: true,
            sendBurpHeaders: true,
            headers: [],
            matchReplaceRules: [],
            securityHeaders: createDefaultContainerSecurityHeadersConfig(),
            createdAt: 100,
            updatedAt: 200,
          },
        ],
        updatedAt: 200,
      },
    });
    const repo = createConfigRepository(adapter, () => 999);

    const reset = await repo.reset();
    expect(reset).toEqual(createDefaultConfig(999));
  });

  it('notifies subscribers on valid updates and ignores invalid ones', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { adapter } = createMemoryStorage();
    const repo = createConfigRepository(adapter, () => 400);
    const received: string[] = [];

    const unsubscribe = repo.subscribe((cfg) => {
      received.push(cfg.preferences.theme);
    });

    await adapter.set(CONFIG_STORAGE_KEY, createDefaultConfig(400));
    await adapter.set(CONFIG_STORAGE_KEY, { broken: true });
    await adapter.remove(CONFIG_STORAGE_KEY);
    unsubscribe();
    await adapter.set(CONFIG_STORAGE_KEY, {
      ...createDefaultConfig(400),
      preferences: { theme: 'dark' },
      updatedAt: 500,
    });

    expect(received).toEqual(['system', 'system']);
    expect(warnSpy).toHaveBeenCalledTimes(1);
  });
});
