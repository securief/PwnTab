import { describe, expect, it, vi } from 'vitest';
import type { HostPermissionsAdapter } from '@/lib/browser/permissions';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import type {
  BeforeSendHeadersListener,
  HeadersReceivedListener,
  WebRequestAdapter,
} from '@/lib/browser/web-request';
import { CONFIG_STORAGE_KEY } from '@/lib/constants';
import { createDefaultConfig, type PwnTabConfig } from '@/lib/domain/config';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';
import { createRequestPolicyService } from '@/lib/services/request-policy-service';
import { createConfigRepository } from '@/lib/storage/config-repository';

function createFakeRuntime() {
  const store = new Map<string, unknown>();
  const storageListeners = new Map<string, Set<(newValue: unknown) => void>>();
  const webRequestListeners = new Set<BeforeSendHeadersListener>();
  const responseListeners = new Set<HeadersReceivedListener>();
  const permissionListeners = new Set<() => void>();
  let hostAccessGranted = true;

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

  const webRequest: WebRequestAdapter = {
    onBeforeSendHeaders: (listener) => {
      webRequestListeners.add(listener);
      return () => {
        webRequestListeners.delete(listener);
      };
    },
    onHeadersReceived: (listener) => {
      responseListeners.add(listener);
      return () => {
        responseListeners.delete(listener);
      };
    },
    onAuthRequired: () => () => undefined,
  };

  const hostPermissions: HostPermissionsAdapter = {
    check: () => Promise.resolve(hostAccessGranted),
    request: () => {
      hostAccessGranted = true;
      for (const listener of permissionListeners) {
        listener();
      }
      return Promise.resolve(true);
    },
    subscribe: (listener) => {
      permissionListeners.add(listener);
      return () => {
        permissionListeners.delete(listener);
      };
    },
  };

  const emitPermissionChange = (granted: boolean): void => {
    hostAccessGranted = granted;
    for (const listener of permissionListeners) {
      listener();
    }
  };

  const dispatchRequest = (details: {
    cookieStoreId?: string;
    type?: string;
    requestHeaders?: { name: string; value?: string }[];
  }) => {
    const [listener] = webRequestListeners;
    if (listener === undefined) {
      throw new Error('No webRequest listener registered');
    }
    return listener({
      requestId: 'req-1',
      url: 'https://example.test/api',
      method: 'GET',
      tabId: 1,
      type: details.type ?? 'xmlhttprequest',
      cookieStoreId: details.cookieStoreId,
      requestHeaders: details.requestHeaders ?? [{ name: 'User-Agent', value: 'Firefox/140' }],
    });
  };

  return {
    store,
    storage,
    webRequest,
    webRequestListeners,
    hostPermissions,
    emitPermissionChange,
    dispatchRequest,
  };
}

describe('createRequestPolicyService (integration)', () => {
  it('registers webRequest listener synchronously and updates snapshot on storage changes', async () => {
    const env = createFakeRuntime();
    const repo = createConfigRepository(env.storage, () => 1000);
    const service = createRequestPolicyService(repo, env.webRequest, env.hostPermissions);

    service.start();
    // Listener must be registered synchronously before awaiting storage load.
    expect(env.webRequestListeners.size).toBe(1);
    // Allow initial empty-storage initialization to settle before testing live update.
    await Promise.resolve();
    await Promise.resolve();

    const config: PwnTabConfig = {
      ...createDefaultConfig(1000),
      containers: [
        {
          id: 'c-a',
          firefoxCookieStoreId: 'firefox-container-1',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [
            { id: 'h-1', name: 'X-Role', value: 'admin', enabled: true, action: 'set' },
            { id: 'h-2', name: 'X-Drop', value: '', enabled: true, action: 'remove' },
          ],
          matchReplaceRules: [
            {
              id: 'm-1',
              pattern: 'Firefox/(\\d+)',
              replacement: 'PwnTab-FF/$1',
              flags: '',
              enabled: true,
              order: 0,
              target: 'request-header-value',
            },
          ],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
        {
          id: 'c-b',
          firefoxCookieStoreId: 'firefox-container-2',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [{ id: 'h-3', name: 'X-Role', value: 'viewer', enabled: true, action: 'set' }],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    };

    await env.storage.set(CONFIG_STORAGE_KEY, config);

    const containerA = env.dispatchRequest({
      cookieStoreId: 'firefox-container-1',
      requestHeaders: [
        { name: 'User-Agent', value: 'Firefox/140' },
        { name: 'X-Drop', value: 'remove-me' },
      ],
    });
    expect(containerA instanceof Promise).toBe(false);
    expect(
      containerA && !(containerA instanceof Promise) ? containerA.requestHeaders : undefined,
    ).toEqual([
      { name: 'User-Agent', value: 'PwnTab-FF/140' },
      { name: 'X-Role', value: 'admin' },
    ]);

    const containerB = env.dispatchRequest({
      cookieStoreId: 'firefox-container-2',
      requestHeaders: [
        { name: 'User-Agent', value: 'Firefox/140' },
        { name: 'X-Drop', value: 'keep-me' },
      ],
    });
    expect(
      containerB && !(containerB instanceof Promise) ? containerB.requestHeaders : undefined,
    ).toEqual([
      { name: 'User-Agent', value: 'Firefox/140' },
      { name: 'X-Drop', value: 'keep-me' },
      { name: 'X-Role', value: 'viewer' },
    ]);

    const defaultContainer = env.dispatchRequest({
      cookieStoreId: 'firefox-default',
      requestHeaders: [{ name: 'User-Agent', value: 'Firefox/140' }],
    });
    expect(defaultContainer).toBeUndefined();

    service.dispose();
    expect(env.webRequestListeners.size).toBe(0);
  });

  it('awaits initial storage load during MV3 event-script cold start then runs synchronously', async () => {
    const env = createFakeRuntime();
    let resolveLoad!: (value: unknown) => void;
    const delayedStorage: LocalStorageAdapter = {
      ...env.storage,
      get: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    };
    const repo = createConfigRepository(delayedStorage, () => 1000);
    const service = createRequestPolicyService(repo, env.webRequest, env.hostPermissions);

    service.start();

    const pending = env.dispatchRequest({
      cookieStoreId: 'firefox-container-1',
      requestHeaders: [{ name: 'Accept', value: '*/*' }],
    });
    expect(pending instanceof Promise).toBe(true);

    resolveLoad({
      ...createDefaultConfig(1000),
      containers: [
        {
          id: 'c-1',
          firefoxCookieStoreId: 'firefox-container-1',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [{ id: 'h-1', name: 'X-Wake', value: 'applied', enabled: true, action: 'set' }],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });

    const resolved = await pending;
    expect(resolved?.requestHeaders).toEqual([
      { name: 'Accept', value: '*/*' },
      { name: 'X-Wake', value: 'applied' },
    ]);

    // Subsequent requests must execute synchronously without allocating a Promise.
    const syncResult = env.dispatchRequest({
      cookieStoreId: 'firefox-container-1',
      requestHeaders: [{ name: 'Accept', value: '*/*' }],
    });
    expect(syncResult instanceof Promise).toBe(false);
    expect(
      syncResult && !(syncResult instanceof Promise) ? syncResult.requestHeaders : undefined,
    ).toEqual([
      { name: 'Accept', value: '*/*' },
      { name: 'X-Wake', value: 'applied' },
    ]);

    service.dispose();
  });

  it('re-attaches webRequest listener without duplicates when host permissions change', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const env = createFakeRuntime();
    const repo = createConfigRepository(env.storage, () => 1000);
    const service = createRequestPolicyService(repo, env.webRequest, env.hostPermissions);

    service.start();
    expect(env.webRequestListeners.size).toBe(1);

    env.emitPermissionChange(false);
    await Promise.resolve();
    expect(env.webRequestListeners.size).toBe(1);
    expect(warnSpy).toHaveBeenCalled();

    env.emitPermissionChange(true);
    await Promise.resolve();
    expect(env.webRequestListeners.size).toBe(1);

    service.dispose();
  });

  it('isolates malformed stored rules and never logs header values', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const env = createFakeRuntime();
    const repo = createConfigRepository(env.storage, () => 1000);
    const service = createRequestPolicyService(repo, env.webRequest, env.hostPermissions);

    service.start();
    // Allow initial empty-storage initialization to settle before writing malformed rules.
    await Promise.resolve();
    await Promise.resolve();
    const secretValue = 'Bearer super-secret-token-value-12345';
    await env.storage.set(CONFIG_STORAGE_KEY, {
      ...createDefaultConfig(1000),
      containers: [
        {
          id: 'c-1',
          firefoxCookieStoreId: 'firefox-container-1',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [
            {
              id: 'h-secret',
              name: 'Authorization',
              value: secretValue,
              enabled: true,
              action: 'set',
            },
            {
              id: 'h-bad',
              name: 'Bad Header',
              value: 'secret-never-logged',
              enabled: true,
              action: 'set',
            },
          ],
          matchReplaceRules: [
            {
              id: 'm-bad',
              pattern: '[broken',
              replacement: 'replacement-never-logged',
              flags: '',
              enabled: true,
              order: 0,
              target: 'request-header-value',
            },
          ],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });

    expect(service.getDiagnostics()).toHaveLength(2);
    const result = env.dispatchRequest({
      cookieStoreId: 'firefox-container-1',
      requestHeaders: [{ name: 'Accept', value: '*/*' }],
    });
    expect(result && !(result instanceof Promise) ? result.requestHeaders : undefined).toEqual([
      { name: 'Accept', value: '*/*' },
      { name: 'Authorization', value: secretValue },
    ]);

    const loggedText = warnSpy.mock.calls.flat().map(String).join(' ');
    expect(loggedText).not.toContain(secretValue);
    expect(loggedText).not.toContain('secret-never-logged');
    expect(loggedText).not.toContain('replacement-never-logged');

    service.dispose();
  });

  it('does not let a slow initial load overwrite a newer storage update', async () => {
    const env = createFakeRuntime();
    let resolveLoad!: (value: unknown) => void;
    const delayedStorage: LocalStorageAdapter = {
      ...env.storage,
      get: () =>
        new Promise((resolve) => {
          resolveLoad = resolve;
        }),
    };
    const repo = createConfigRepository(delayedStorage, () => 1000);
    const service = createRequestPolicyService(repo, env.webRequest, env.hostPermissions);

    service.start();

    const newerConfig: PwnTabConfig = {
      ...createDefaultConfig(2000),
      containers: [
        {
          id: 'c-new',
          firefoxCookieStoreId: 'firefox-container-1',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [{ id: 'h-new', name: 'X-Version', value: 'new', enabled: true, action: 'set' }],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 2000,
          updatedAt: 2000,
        },
      ],
    };
    await delayedStorage.set(CONFIG_STORAGE_KEY, newerConfig);

    // Resolve older load after subscriber update already arrived.
    resolveLoad({
      ...createDefaultConfig(1000),
      containers: [
        {
          id: 'c-old',
          firefoxCookieStoreId: 'firefox-container-1',
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [{ id: 'h-old', name: 'X-Version', value: 'old', enabled: true, action: 'set' }],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1000,
          updatedAt: 1000,
        },
      ],
    });
    await Promise.resolve();
    await Promise.resolve();

    const res = env.dispatchRequest({
      cookieStoreId: 'firefox-container-1',
      requestHeaders: [],
    });
    expect(res && !(res instanceof Promise) ? res.requestHeaders : undefined).toEqual([
      { name: 'X-Version', value: 'new' },
    ]);
    service.dispose();
  });
});
