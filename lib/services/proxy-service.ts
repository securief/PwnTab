import { createFirefoxProxyAdapter, type ProxyAdapter } from '../browser/proxy';
import {
  getConfigRepository,
  getContainerProxyRepository,
  getGlobalProxyRepository,
} from './config-service';
import type { HostPermissionsAdapter } from '../browser/permissions';
import type { ProxyOnRequestDetails, ProxyOnRequestResult } from '../browser/proxy';
import type {
  AuthRequiredDetails,
  AuthRequiredResult,
  WebRequestAdapter,
} from '../browser/web-request';
import type { PwnTabConfig } from '../domain/config';
import {
  classifyProxyConflict,
  createDefaultContainerProxyStore,
  createDefaultGlobalProxyConfig,
  resolveProxyAuthCredentials,
  resolveProxyForRequest,
  type ContainerProxyEntry,
  type ContainerProxyStore,
  type GlobalProxyConfig,
  type ProxyConflictStatus,
} from '../domain/proxy';
import { getErrorMessage } from '../errors';
import { logger } from '../logger';
import type { ConfigRepository } from '../storage/config-repository';
import type { ContainerProxyRepository, GlobalProxyRepository } from '../storage/proxy-repository';

const MAX_AUTH_ATTEMPT_TRACKING = 512;

export type ProxyRoutingService = {
  /**
   * Synchronously registers `browser.proxy.onRequest`, `proxy.onError`,
   * `webRequest.onAuthRequired`, and `proxy.settings.onChange` listeners.
   */
  start(): void;
  updateGlobalSnapshot(config: GlobalProxyConfig): void;
  updateContainerStoreSnapshot(store: ContainerProxyStore): void;
  updateConfigSnapshot(config: PwnTabConfig): void;
  handleProxyRequest(
    details: ProxyOnRequestDetails,
  ): ProxyOnRequestResult | Promise<ProxyOnRequestResult>;
  handleAuthRequired(
    details: AuthRequiredDetails,
  ): AuthRequiredResult | Promise<AuthRequiredResult | undefined> | undefined;
  checkConflictStatus(): Promise<ProxyConflictStatus>;
  dispose(): void;
};

export type ProxyRoutingServiceDeps = {
  readonly proxyAdapter: ProxyAdapter;
  readonly webRequestAdapter: WebRequestAdapter;
  readonly configRepository: ConfigRepository;
  readonly globalProxyRepository: GlobalProxyRepository;
  readonly containerProxyRepository: ContainerProxyRepository;
  readonly hostPermissions?: HostPermissionsAdapter;
};

export function createProxyRoutingService(deps: ProxyRoutingServiceDeps): ProxyRoutingService {
  let globalConfig: GlobalProxyConfig = createDefaultGlobalProxyConfig();
  let containerStore: ContainerProxyStore = createDefaultContainerProxyStore();
  let containerEnabledMap = new Map<string, boolean>();
  let snapshotReady = false;
  let globalVersion = 0;
  let containerVersion = 0;
  let configVersion = 0;
  let initialLoadPromise: Promise<void> | null = null;
  let started = false;

  const authAttemptedRequestIds = new Set<string>();
  const authAttemptOrder: string[] = [];

  let unsubscribeProxyRequest: (() => void) | null = null;
  let unsubscribeProxyError: (() => void) | null = null;
  let unsubscribeAuthRequired: (() => void) | null = null;
  let unsubscribeSettingsChange: (() => void) | null = null;
  let unsubscribeGlobalStorage: (() => void) | null = null;
  let unsubscribeContainerStorage: (() => void) | null = null;
  let unsubscribeConfigStorage: (() => void) | null = null;
  let unsubscribePermissions: (() => void) | null = null;

  const markAuthAttempted = (requestId: string): boolean => {
    if (authAttemptedRequestIds.has(requestId)) {
      return false;
    }
    authAttemptedRequestIds.add(requestId);
    authAttemptOrder.push(requestId);
    if (authAttemptOrder.length > MAX_AUTH_ATTEMPT_TRACKING) {
      const oldest = authAttemptOrder.shift();
      if (oldest !== undefined) {
        authAttemptedRequestIds.delete(oldest);
      }
    }
    return true;
  };

  const updateGlobalSnapshot = (next: GlobalProxyConfig): void => {
    globalVersion += 1;
    globalConfig = next;
    logger.info(
      'Global proxy snapshot updated',
      `enabled=${String(next.enabled)}, type=${next.proxy.type}, bypassCount=${String(next.bypassList.length)}, unscoped=${next.unscopedRequestBehavior}`,
    );
  };

  const updateContainerStoreSnapshot = (next: ContainerProxyStore): void => {
    containerVersion += 1;
    containerStore = next;
    const count = Object.keys(next.entries).length;
    logger.info('Container proxy snapshot updated', `overrides=${String(count)}`);
  };

  const updateConfigSnapshot = (config: PwnTabConfig): void => {
    configVersion += 1;
    const nextMap = new Map<string, boolean>();
    for (const container of config.containers) {
      nextMap.set(container.firefoxCookieStoreId, container.enabled);
    }
    containerEnabledMap = nextMap;
  };

  const isContainerEnabled = (cookieStoreId: string | undefined): boolean => {
    if (cookieStoreId === undefined || cookieStoreId.length === 0) {
      return true;
    }
    // Untracked native containers (`firefox-container-*`) default to enabled so
    // global `inherit` proxy routing still applies to them when global proxy is turned on.
    // Non-container contexts (`firefox-default`, `firefox-private`, undefined) are excluded
    // in `resolveProxyForRequest`.
    return containerEnabledMap.get(cookieStoreId) ?? true;
  };

  const evaluateProxySynchronously = (details: ProxyOnRequestDetails): ProxyOnRequestResult => {
    const cookieStoreId = details.cookieStoreId?.trim();
    const containerEntry =
      cookieStoreId !== undefined && cookieStoreId.length > 0
        ? containerStore.entries[cookieStoreId]
        : undefined;

    const decision = resolveProxyForRequest(
      globalConfig,
      containerEntry,
      isContainerEnabled(cookieStoreId),
      {
        url: details.url,
        cookieStoreId: details.cookieStoreId,
      },
    );

    if (decision.action === 'proxy') {
      return decision.proxyInfo;
    }
    if (decision.action === 'direct') {
      return { type: 'direct' };
    }
    return undefined;
  };

  const evaluateAuthSynchronously = (
    details: AuthRequiredDetails,
  ): AuthRequiredResult | undefined => {
    if (!details.isProxy) {
      return undefined;
    }
    if (!markAuthAttempted(details.requestId)) {
      // Avoid infinite 407 retry loops when credentials are rejected.
      return undefined;
    }

    const cookieStoreId = details.cookieStoreId?.trim();
    const containerEntry =
      cookieStoreId !== undefined && cookieStoreId.length > 0
        ? containerStore.entries[cookieStoreId]
        : undefined;

    const credentials = resolveProxyAuthCredentials(
      globalConfig,
      containerEntry,
      isContainerEnabled(cookieStoreId),
      {
        url: details.url,
        cookieStoreId: details.cookieStoreId,
        challengerHost: details.challengerHost,
        challengerPort: details.challengerPort,
        isProxy: details.isProxy,
      },
    );

    if (credentials === null) {
      return undefined;
    }

    // Never log proxy credentials.
    return {
      authCredentials: {
        username: credentials.username,
        password: credentials.password,
      },
    };
  };

  const handleProxyRequest = (
    details: ProxyOnRequestDetails,
  ): ProxyOnRequestResult | Promise<ProxyOnRequestResult> => {
    if (!snapshotReady && initialLoadPromise !== null) {
      return initialLoadPromise.then(() => evaluateProxySynchronously(details));
    }
    return evaluateProxySynchronously(details);
  };

  const handleAuthRequired = (
    details: AuthRequiredDetails,
  ): AuthRequiredResult | Promise<AuthRequiredResult | undefined> | undefined => {
    if (!details.isProxy) {
      return undefined;
    }
    if (!snapshotReady && initialLoadPromise !== null) {
      return initialLoadPromise.then(() => evaluateAuthSynchronously(details));
    }
    return evaluateAuthSynchronously(details);
  };

  const attachNetworkListeners = (): void => {
    unsubscribeProxyRequest?.();
    unsubscribeProxyRequest = deps.proxyAdapter.onRequest(handleProxyRequest);

    unsubscribeAuthRequired?.();
    unsubscribeAuthRequired = deps.webRequestAdapter.onAuthRequired(handleAuthRequired);
  };

  const checkConflictStatus = async (): Promise<ProxyConflictStatus> => {
    try {
      const snapshot = await deps.proxyAdapter.getSettings();
      return classifyProxyConflict(snapshot);
    } catch (error) {
      logger.warn('Could not read Firefox proxy settings', getErrorMessage(error));
      return classifyProxyConflict(null);
    }
  };

  return {
    start(): void {
      if (started) {
        return;
      }
      started = true;

      // Register listeners synchronously before any async storage read.
      attachNetworkListeners();

      unsubscribeProxyError = deps.proxyAdapter.onError((message) => {
        logger.warn('Firefox proxy.onError', message);
      });

      unsubscribeSettingsChange = deps.proxyAdapter.onSettingsChanged((snapshot) => {
        const status = classifyProxyConflict(snapshot);
        if (status.severity === 'warning') {
          logger.warn('Firefox proxy settings conflict detected', status.kind);
        }
      });

      unsubscribeGlobalStorage = deps.globalProxyRepository.subscribe((next) => {
        updateGlobalSnapshot(next);
      });

      unsubscribeContainerStorage = deps.containerProxyRepository.subscribe((next) => {
        updateContainerStoreSnapshot(next);
      });

      unsubscribeConfigStorage = deps.configRepository.subscribe((next) => {
        updateConfigSnapshot(next);
      });

      if (deps.hostPermissions !== undefined) {
        unsubscribePermissions = deps.hostPermissions.subscribe(() => {
          attachNetworkListeners();
        });
      }

      const globalVersionAtStart = globalVersion;
      const containerVersionAtStart = containerVersion;
      const configVersionAtStart = configVersion;

      initialLoadPromise = Promise.all([
        deps.globalProxyRepository.load(),
        deps.containerProxyRepository.load(),
        deps.configRepository.load(),
      ])
        .then(([globalRes, containerRes, configRes]) => {
          if (!started) {
            return;
          }
          if (globalVersion === globalVersionAtStart) {
            updateGlobalSnapshot(globalRes.data);
          }
          if (containerVersion === containerVersionAtStart) {
            updateContainerStoreSnapshot(containerRes.data);
          }
          if (configVersion === configVersionAtStart) {
            updateConfigSnapshot(configRes.config);
          }
          snapshotReady = true;
        })
        .catch((error: unknown) => {
          snapshotReady = true;
          logger.error('Failed to initialize proxy routing snapshots', getErrorMessage(error));
        })
        .finally(() => {
          initialLoadPromise = null;
        });
    },

    updateGlobalSnapshot,
    updateContainerStoreSnapshot,
    updateConfigSnapshot,
    handleProxyRequest,
    handleAuthRequired,
    checkConflictStatus,

    dispose(): void {
      started = false;
      initialLoadPromise = null;
      authAttemptedRequestIds.clear();
      authAttemptOrder.length = 0;
      unsubscribeProxyRequest?.();
      unsubscribeProxyRequest = null;
      unsubscribeProxyError?.();
      unsubscribeProxyError = null;
      unsubscribeAuthRequired?.();
      unsubscribeAuthRequired = null;
      unsubscribeSettingsChange?.();
      unsubscribeSettingsChange = null;
      unsubscribeGlobalStorage?.();
      unsubscribeGlobalStorage = null;
      unsubscribeContainerStorage?.();
      unsubscribeContainerStorage = null;
      unsubscribeConfigStorage?.();
      unsubscribeConfigStorage = null;
      unsubscribePermissions?.();
      unsubscribePermissions = null;
    },
  };
}

export type ProxySettingsService = {
  loadGlobal(): Promise<{
    readonly config: GlobalProxyConfig;
    readonly warning?: string;
  }>;
  saveGlobal(config: GlobalProxyConfig): Promise<GlobalProxyConfig>;
  resetGlobal(): Promise<GlobalProxyConfig>;
  loadContainerStore(): Promise<{
    readonly store: ContainerProxyStore;
    readonly warning?: string;
  }>;
  saveContainerEntry(entry: ContainerProxyEntry): Promise<ContainerProxyStore>;
  removeContainerEntry(cookieStoreId: string): Promise<ContainerProxyStore>;
  checkConflictStatus(): Promise<ProxyConflictStatus>;
  subscribeGlobal(listener: (config: GlobalProxyConfig) => void): () => void;
  subscribeContainers(listener: (store: ContainerProxyStore) => void): () => void;
  subscribeSettingsChange(listener: (status: ProxyConflictStatus) => void): () => void;
};

export function createProxySettingsService(deps: {
  readonly proxyAdapter: ProxyAdapter;
  readonly globalProxyRepository: GlobalProxyRepository;
  readonly containerProxyRepository: ContainerProxyRepository;
}): ProxySettingsService {
  return {
    async loadGlobal() {
      const result = await deps.globalProxyRepository.load();
      return {
        config: result.data,
        ...(result.warning !== undefined ? { warning: result.warning } : {}),
      };
    },

    saveGlobal: (config) => deps.globalProxyRepository.save(config),
    resetGlobal: () => deps.globalProxyRepository.reset(),

    async loadContainerStore() {
      const result = await deps.containerProxyRepository.load();
      return {
        store: result.data,
        ...(result.warning !== undefined ? { warning: result.warning } : {}),
      };
    },

    saveContainerEntry: (entry) => deps.containerProxyRepository.upsert(entry),
    removeContainerEntry: (cookieStoreId) => deps.containerProxyRepository.remove(cookieStoreId),

    async checkConflictStatus() {
      try {
        const snapshot = await deps.proxyAdapter.getSettings();
        return classifyProxyConflict(snapshot);
      } catch (error) {
        logger.warn('Could not read Firefox proxy settings', getErrorMessage(error));
        return classifyProxyConflict(null);
      }
    },

    subscribeGlobal: (listener) => deps.globalProxyRepository.subscribe(listener),
    subscribeContainers: (listener) => deps.containerProxyRepository.subscribe(listener),
    subscribeSettingsChange: (listener) =>
      deps.proxyAdapter.onSettingsChanged((snapshot) => {
        listener(classifyProxyConflict(snapshot));
      }),
  };
}

let defaultProxySettingsService: ProxySettingsService | null = null;

export function getProxySettingsService(): ProxySettingsService {
  defaultProxySettingsService ??= createProxySettingsService({
    proxyAdapter: createFirefoxProxyAdapter(),
    globalProxyRepository: getGlobalProxyRepository(),
    containerProxyRepository: getContainerProxyRepository(),
  });
  return defaultProxySettingsService;
}

export function createDefaultProxyRoutingService(deps: {
  readonly webRequestAdapter: WebRequestAdapter;
  readonly hostPermissions?: HostPermissionsAdapter;
}): ProxyRoutingService {
  return createProxyRoutingService({
    proxyAdapter: createFirefoxProxyAdapter(),
    webRequestAdapter: deps.webRequestAdapter,
    configRepository: getConfigRepository(),
    globalProxyRepository: getGlobalProxyRepository(),
    containerProxyRepository: getContainerProxyRepository(),
    ...(deps.hostPermissions !== undefined ? { hostPermissions: deps.hostPermissions } : {}),
  });
}
