import { describe, expect, it, vi } from 'vitest';
import type { ProxyAdapter, ProxyOnRequestListener } from '@/lib/browser/proxy';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import type { AuthRequiredListener, WebRequestAdapter } from '@/lib/browser/web-request';
import { CONFIG_STORAGE_KEY } from '@/lib/constants';
import { createDefaultConfig } from '@/lib/domain/config';
import { createDefaultGlobalProxyConfig, createDefaultProxyEndpoint } from '@/lib/domain/proxy';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';
import { createProxyRoutingService } from '@/lib/services/proxy-service';
import { createConfigRepository } from '@/lib/storage/config-repository';
import {
  createContainerProxyRepository,
  createGlobalProxyRepository,
} from '@/lib/storage/proxy-repository';

function createFakeProxyEnv() {
  const store = new Map<string, unknown>();
  const storageListeners = new Map<string, Set<(newValue: unknown) => void>>();
  const proxyListeners = new Set<ProxyOnRequestListener>();
  const authListeners = new Set<AuthRequiredListener>();

  const storage: LocalStorageAdapter = {
    get: (key) => Promise.resolve(store.get(key)),
    set: (key, value) => {
      store.set(key, value);
      for (const listener of storageListeners.get(key) ?? []) {
        listener(value);
      }
      return Promise.resolve();
    },
    remove: (key) => {
      store.delete(key);
      for (const listener of storageListeners.get(key) ?? []) {
        listener(undefined);
      }
      return Promise.resolve();
    },
    onChange: (key, listener) => {
      const set = storageListeners.get(key) ?? new Set<(newValue: unknown) => void>();
      set.add(listener);
      storageListeners.set(key, set);
      return () => {
        set.delete(listener);
      };
    },
  };

  const proxyAdapter: ProxyAdapter = {
    isAvailable: () => true,
    onRequest: (listener) => {
      proxyListeners.add(listener);
      return () => {
        proxyListeners.delete(listener);
      };
    },
    onError: () => () => undefined,
    getSettings: () =>
      Promise.resolve({ levelOfControl: 'controllable_by_this_extension', proxyType: 'none' }),
    onSettingsChanged: () => () => undefined,
  };

  const webRequestAdapter: WebRequestAdapter = {
    onBeforeSendHeaders: () => () => undefined,
    onHeadersReceived: () => () => undefined,
    onAuthRequired: (listener) => {
      authListeners.add(listener);
      return () => {
        authListeners.delete(listener);
      };
    },
  };

  const configRepository = createConfigRepository(storage, () => 1000);
  const globalProxyRepository = createGlobalProxyRepository(storage, () => 1000);
  const containerProxyRepository = createContainerProxyRepository(storage, () => 1000);

  const service = createProxyRoutingService({
    proxyAdapter,
    webRequestAdapter,
    configRepository,
    globalProxyRepository,
    containerProxyRepository,
  });

  return {
    storage,
    service,
    proxyListeners,
    authListeners,
    globalProxyRepository,
    containerProxyRepository,
  };
}

describe('createProxyRoutingService (integration)', () => {
  it('registers listeners synchronously and routes per-container requests independently', async () => {
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const env = createFakeProxyEnv();
    env.service.start();

    expect(env.proxyListeners.size).toBe(1);
    expect(env.authListeners.size).toBe(1);

    await Promise.resolve();
    await Promise.resolve();

    await env.globalProxyRepository.save({
      ...createDefaultGlobalProxyConfig(1000),
      enabled: true,
      proxy: createDefaultProxyEndpoint({
        type: 'http',
        host: '127.0.0.1',
        port: 8080,
        auth: { username: 'globalUser', password: 'super-secret-global-password' },
      }),
    });

    await env.containerProxyRepository.upsert({
      firefoxCookieStoreId: 'firefox-container-custom',
      mode: 'custom',
      enabled: true,
      proxy: createDefaultProxyEndpoint({
        type: 'socks5',
        host: '127.0.0.1',
        port: 1080,
        proxyDNS: true,
      }),
      bypassList: [],
      updatedAt: 1000,
    });

    await env.containerProxyRepository.upsert({
      firefoxCookieStoreId: 'firefox-container-direct',
      mode: 'direct',
      enabled: true,
      bypassList: [],
      updatedAt: 1000,
    });

    await env.storage.set(CONFIG_STORAGE_KEY, {
      ...createDefaultConfig(1000),
      containers: [
        {
          id: 'c-disabled',
          firefoxCookieStoreId: 'firefox-container-disabled',
          note: '',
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

    const [proxyHandler] = env.proxyListeners;
    const [authHandler] = env.authListeners;
    if (proxyHandler === undefined || authHandler === undefined) {
      throw new Error('Expected proxy and auth handlers to be registered');
    }

    // Inherit -> global HTTP proxy with preemptive auth header
    const inheritResult = proxyHandler({
      requestId: 'r-1',
      url: 'https://target.test/a',
      method: 'GET',
      tabId: 1,
      type: 'main_frame',
      cookieStoreId: 'firefox-container-inherit',
    });
    expect(inheritResult).toMatchObject({ type: 'http', host: '127.0.0.1', port: 8080 });

    // Custom -> SOCKS5 mapped to Firefox `socks`
    expect(
      proxyHandler({
        requestId: 'r-2',
        url: 'https://target.test/b',
        method: 'GET',
        tabId: 2,
        type: 'xmlhttprequest',
        cookieStoreId: 'firefox-container-custom',
      }),
    ).toEqual({ type: 'socks', host: '127.0.0.1', port: 1080, proxyDNS: true });

    // Direct -> explicit direct
    expect(
      proxyHandler({
        requestId: 'r-3',
        url: 'https://target.test/c',
        method: 'GET',
        tabId: 3,
        type: 'image',
        cookieStoreId: 'firefox-container-direct',
      }),
    ).toEqual({ type: 'direct' });

    // Disabled container -> browser default (undefined)
    expect(
      proxyHandler({
        requestId: 'r-4',
        url: 'https://target.test/d',
        method: 'GET',
        tabId: 4,
        type: 'main_frame',
        cookieStoreId: 'firefox-container-disabled',
      }),
    ).toBeUndefined();

    // Non-container tabs (`firefox-default`, `firefox-private`) and unscoped requests
    // must never be affected by PwnTab's global proxy.
    expect(
      proxyHandler({
        requestId: 'r-default',
        url: 'https://target.test/default',
        method: 'GET',
        tabId: 5,
        type: 'main_frame',
        cookieStoreId: 'firefox-default',
      }),
    ).toBeUndefined();

    expect(
      proxyHandler({
        requestId: 'r-private',
        url: 'https://target.test/private',
        method: 'GET',
        tabId: 6,
        type: 'main_frame',
        cookieStoreId: 'firefox-private',
      }),
    ).toBeUndefined();

    expect(
      proxyHandler({
        requestId: 'r-unscoped',
        url: 'https://target.test/system',
        method: 'GET',
        tabId: -1,
        type: 'other',
      }),
    ).toBeUndefined();

    // 407 challenge succeeds once, then stops retrying for the same requestId.
    const firstChallenge = authHandler({
      requestId: 'auth-1',
      url: 'https://target.test/',
      tabId: 1,
      cookieStoreId: 'firefox-container-inherit',
      isProxy: true,
      scheme: 'Basic',
      challengerHost: '127.0.0.1',
      challengerPort: 8080,
    });
    expect(firstChallenge).toEqual({
      authCredentials: { username: 'globalUser', password: 'super-secret-global-password' },
    });

    const retryChallenge = authHandler({
      requestId: 'auth-1',
      url: 'https://target.test/',
      tabId: 1,
      cookieStoreId: 'firefox-container-inherit',
      isProxy: true,
      scheme: 'Basic',
      challengerHost: '127.0.0.1',
      challengerPort: 8080,
    });
    expect(retryChallenge).toBeUndefined();

    // Credentials must never appear in logs.
    const logged = infoSpy.mock.calls.flat().map(String).join(' ');
    expect(logged).not.toContain('super-secret-global-password');

    // Toggling global proxy off immediately switches `inherit` to direct while preserving `custom` and `direct`.
    await env.globalProxyRepository.save({
      ...createDefaultGlobalProxyConfig(1000),
      enabled: false,
      proxy: createDefaultProxyEndpoint({
        type: 'http',
        host: '127.0.0.1',
        port: 8080,
      }),
    });

    expect(
      proxyHandler({
        requestId: 'r-5',
        url: 'https://target.test/e',
        method: 'GET',
        tabId: 1,
        type: 'main_frame',
        cookieStoreId: 'firefox-container-inherit',
      }),
    ).toEqual({ type: 'direct' });

    expect(
      proxyHandler({
        requestId: 'r-6',
        url: 'https://target.test/f',
        method: 'GET',
        tabId: 2,
        type: 'xmlhttprequest',
        cookieStoreId: 'firefox-container-custom',
      }),
    ).toEqual({ type: 'socks', host: '127.0.0.1', port: 1080, proxyDNS: true });

    expect(
      proxyHandler({
        requestId: 'r-7',
        url: 'https://target.test/g',
        method: 'GET',
        tabId: 3,
        type: 'image',
        cookieStoreId: 'firefox-container-direct',
      }),
    ).toEqual({ type: 'direct' });

    env.service.dispose();
    expect(env.proxyListeners.size).toBe(0);
    expect(env.authListeners.size).toBe(0);
  });
});
