import { describe, expect, it, vi } from 'vitest';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import { CONTAINER_PROXIES_STORAGE_KEY, GLOBAL_PROXY_STORAGE_KEY } from '@/lib/constants';
import { createDefaultGlobalProxyConfig, createDefaultProxyEndpoint } from '@/lib/domain/proxy';
import {
  createContainerProxyRepository,
  createGlobalProxyRepository,
} from '@/lib/storage/proxy-repository';
import { validateContainerProxyEntry, validateProxyEndpoint } from '@/lib/validation/proxy-schema';

function createMemoryStorage() {
  const store = new Map<string, unknown>();
  const listeners = new Map<string, Set<(newValue: unknown) => void>>();
  const adapter: LocalStorageAdapter = {
    get: (key) => Promise.resolve(store.get(key)),
    set: (key, value) => {
      store.set(key, value);
      for (const listener of listeners.get(key) ?? []) {
        listener(value);
      }
      return Promise.resolve();
    },
    remove: (key) => {
      store.delete(key);
      for (const listener of listeners.get(key) ?? []) {
        listener(undefined);
      }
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

describe('proxy schema validation', () => {
  it('rejects auth credentials on SOCKS4 and invalid ports', () => {
    const socks4Auth = validateProxyEndpoint({
      type: 'socks4',
      host: '127.0.0.1',
      port: 1080,
      proxyDNS: true,
      auth: { username: 'user', password: 'pw' },
    });
    expect(socks4Auth.ok).toBe(false);

    const badPort = validateProxyEndpoint({
      type: 'http',
      host: '127.0.0.1',
      port: 70000,
      proxyDNS: false,
    });
    expect(badPort.ok).toBe(false);

    const customWithoutProxy = validateContainerProxyEntry({
      firefoxCookieStoreId: 'firefox-container-1',
      mode: 'custom',
      enabled: true,
      bypassList: [],
      updatedAt: 1000,
    });
    expect(customWithoutProxy.ok).toBe(false);
  });

  it('persists global and per-container proxy configurations independently', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { adapter, store } = createMemoryStorage();
    const globalRepo = createGlobalProxyRepository(adapter, () => 1000);
    const containerRepo = createContainerProxyRepository(adapter, () => 2000);

    await globalRepo.save({
      ...createDefaultGlobalProxyConfig(1000),
      enabled: true,
      proxy: createDefaultProxyEndpoint({ type: 'http', host: '127.0.0.1', port: 8080 }),
    });

    await containerRepo.upsert({
      firefoxCookieStoreId: 'firefox-container-1',
      mode: 'custom',
      enabled: true,
      proxy: createDefaultProxyEndpoint({
        type: 'socks5',
        host: '127.0.0.1',
        port: 9050,
        proxyDNS: true,
      }),
      bypassList: ['internal.test'],
      updatedAt: 2000,
    });

    // Corrupting global proxy key must NOT corrupt or wipe container proxy entries.
    store.set(GLOBAL_PROXY_STORAGE_KEY, { broken: true });
    const loadedGlobal = await globalRepo.load();
    const loadedContainers = await containerRepo.load();

    expect(loadedGlobal.status).toBe('recovered_invalid');
    expect(loadedGlobal.data.enabled).toBe(false);
    expect(loadedContainers.status).toBe('loaded');
    expect(loadedContainers.data.entries['firefox-container-1']?.proxy?.port).toBe(9050);
    expect(store.has(CONTAINER_PROXIES_STORAGE_KEY)).toBe(true);
    expect(warnSpy).toHaveBeenCalled();

    await containerRepo.remove('firefox-container-1');
    const afterRemove = await containerRepo.load();
    expect(afterRemove.data.entries).toEqual({});
  });
});
