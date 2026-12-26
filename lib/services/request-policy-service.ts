import type { ContextualIdentitiesAdapter } from '../browser/contextual-identities';
import type { HostPermissionsAdapter } from '../browser/permissions';
import type {
  BeforeSendHeadersDetails,
  BeforeSendHeadersResult,
  HeadersReceivedDetails,
  HeadersReceivedResult,
  WebRequestAdapter,
} from '../browser/web-request';
import type { PwnTabConfig } from '../domain/config';
import {
  applyRequestPolicy,
  compileContainerPolicies,
  type CompiledPolicySnapshot,
  type RuleDiagnostic,
} from '../domain/request-policy';
import {
  applyResponseSecurityHeaderPolicy,
  compileSecurityHeaderSnapshot,
  type CompiledSecurityHeaderSnapshot,
} from '../domain/security-headers';
import { getErrorMessage } from '../errors';
import { logger } from '../logger';
import type { ConfigRepository } from '../storage/config-repository';

type NativeIdentityInfo = {
  readonly name: string;
  readonly color: string;
};

export type RequestPolicyService = {
  /**
   * Synchronously attaches webRequest listeners and begins loading the config snapshot.
   * Safe to call once during background startup so early requests are not missed.
   */
  start(): void;
  /**
   * Recompiles in-memory request & response header snapshots immediately from a validated config.
   */
  updateFromConfig(config: PwnTabConfig): void;
  /**
   * Evaluates a single `onBeforeSendHeaders` event against the in-memory snapshot.
   * Runs synchronously on the hot path after initial startup load.
   */
  handleBeforeSendHeaders(
    details: BeforeSendHeadersDetails,
  ): BeforeSendHeadersResult | Promise<BeforeSendHeadersResult | undefined> | undefined;
  /**
   * Evaluates a single `onHeadersReceived` event to strip explicitly enabled security headers.
   * Runs synchronously on the hot path after initial startup load.
   */
  handleHeadersReceived(
    details: HeadersReceivedDetails,
  ): HeadersReceivedResult | Promise<HeadersReceivedResult | undefined> | undefined;
  /**
   * Returns diagnostics for rules skipped during the latest compilation.
   */
  getDiagnostics(): readonly RuleDiagnostic[];
  /**
   * Detaches all listeners registered by `start()`.
   */
  dispose(): void;
};

const EMPTY_REQUEST_SNAPSHOT: CompiledPolicySnapshot = {
  byCookieStoreId: new Map(),
  diagnostics: [],
};

const EMPTY_RESPONSE_SNAPSHOT: CompiledSecurityHeaderSnapshot = {
  byCookieStoreId: new Map(),
  globalFallback: null,
  globalEnabled: false,
};

export function createRequestPolicyService(
  repository: ConfigRepository,
  webRequest: WebRequestAdapter,
  hostPermissions?: HostPermissionsAdapter,
  contextualIdentities?: ContextualIdentitiesAdapter,
): RequestPolicyService {
  let latestConfig: PwnTabConfig | null = null;
  let nativeIdentityMap = new Map<string, NativeIdentityInfo>();
  let requestSnapshot: CompiledPolicySnapshot = EMPTY_REQUEST_SNAPSHOT;
  let responseSnapshot: CompiledSecurityHeaderSnapshot = EMPTY_RESPONSE_SNAPSHOT;
  let snapshotReady = false;
  let snapshotVersion = 0;
  let initialLoadPromise: Promise<void> | null = null;
  let unsubscribeBeforeSend: (() => void) | null = null;
  let unsubscribeHeadersReceived: (() => void) | null = null;
  let unsubscribeConfig: (() => void) | null = null;
  let unsubscribePermissions: (() => void) | null = null;
  let unsubscribeNative: (() => void) | null = null;
  let started = false;

  const compileSnapshots = (config: PwnTabConfig): void => {
    const compiledRequest = compileContainerPolicies(
      config.containers.map((container) => {
        const native = nativeIdentityMap.get(container.firefoxCookieStoreId);
        return {
          ...container,
          ...(native !== undefined ? { name: native.name, color: native.color } : {}),
        };
      }),
      config.burp,
    );
    requestSnapshot = compiledRequest;
    responseSnapshot = compileSecurityHeaderSnapshot(config.securityHeaders, config.containers);
    snapshotReady = true;

    let activeHeaderRules = 0;
    let activeMatchReplaceRules = 0;
    let activeBurpHeaders = 0;
    for (const policy of compiledRequest.byCookieStoreId.values()) {
      if (!policy.enabled) {
        continue;
      }
      activeHeaderRules += policy.headers.length;
      activeMatchReplaceRules += policy.matchReplaceRules.length;
      activeBurpHeaders += policy.burpHeaders.length;
    }

    // Log counts only — never header names, values, or container notes.
    logger.info(
      'Request policies compiled',
      `containers=${String(compiledRequest.byCookieStoreId.size)}, headerRules=${String(activeHeaderRules)}, matchReplaceRules=${String(activeMatchReplaceRules)}, burpHeaders=${String(activeBurpHeaders)}, securityRemovalGlobal=${String(responseSnapshot.globalEnabled)}`,
    );

    if (compiledRequest.diagnostics.length > 0) {
      logger.warn(
        'Skipped invalid request policy rules during compilation',
        `${String(compiledRequest.diagnostics.length)} rule(s) isolated`,
      );
    }
  };

  const updateFromConfig = (config: PwnTabConfig): void => {
    snapshotVersion += 1;
    latestConfig = config;
    compileSnapshots(config);
  };

  const evaluateRequestSynchronously = (
    details: BeforeSendHeadersDetails,
  ): BeforeSendHeadersResult | undefined => {
    if (details.requestHeaders === undefined || details.cookieStoreId === undefined) {
      return undefined;
    }

    const result = applyRequestPolicy(requestSnapshot, {
      cookieStoreId: details.cookieStoreId,
      resourceType: details.type,
      headers: details.requestHeaders,
    });

    if (result.failedRuleIds.length > 0) {
      // Log only rule IDs — never header names or values.
      logger.warn('Isolated request rule failure', `ruleIds=${result.failedRuleIds.join(',')}`);
    }

    if (!result.changed) {
      return undefined;
    }

    return { requestHeaders: result.headers };
  };

  const evaluateResponseSynchronously = (
    details: HeadersReceivedDetails,
  ): HeadersReceivedResult | undefined => {
    if (details.responseHeaders === undefined) {
      return undefined;
    }

    const result = applyResponseSecurityHeaderPolicy(responseSnapshot, {
      cookieStoreId: details.cookieStoreId,
      responseHeaders: details.responseHeaders,
    });

    if (!result.changed) {
      return undefined;
    }

    return { responseHeaders: result.headers };
  };

  const handleBeforeSendHeaders = (
    details: BeforeSendHeadersDetails,
  ): BeforeSendHeadersResult | Promise<BeforeSendHeadersResult | undefined> | undefined => {
    if (details.requestHeaders === undefined || details.cookieStoreId === undefined) {
      return undefined;
    }

    if (!snapshotReady && initialLoadPromise !== null) {
      return initialLoadPromise.then(() => evaluateRequestSynchronously(details));
    }

    return evaluateRequestSynchronously(details);
  };

  const handleHeadersReceived = (
    details: HeadersReceivedDetails,
  ): HeadersReceivedResult | Promise<HeadersReceivedResult | undefined> | undefined => {
    if (details.responseHeaders === undefined) {
      return undefined;
    }

    if (!snapshotReady && initialLoadPromise !== null) {
      return initialLoadPromise.then(() => evaluateResponseSynchronously(details));
    }

    return evaluateResponseSynchronously(details);
  };

  const attachWebRequestListeners = (): void => {
    unsubscribeBeforeSend?.();
    unsubscribeBeforeSend = webRequest.onBeforeSendHeaders(handleBeforeSendHeaders);

    unsubscribeHeadersReceived?.();
    unsubscribeHeadersReceived = webRequest.onHeadersReceived(handleHeadersReceived);
  };

  const checkHostPermissions = (): void => {
    if (hostPermissions === undefined) {
      return;
    }
    void hostPermissions
      .check()
      .then((granted) => {
        if (!granted) {
          logger.warn(
            'HTTP/HTTPS host permissions are not granted',
            'Grant site access in PwnTab or Firefox Add-on Permissions so request and security-header policies can run.',
          );
        }
      })
      .catch((error: unknown) => {
        logger.warn('Could not check host permissions', getErrorMessage(error));
      });
  };

  return {
    start(): void {
      if (started) {
        return;
      }
      started = true;

      // Register listeners synchronously before any async storage read.
      attachWebRequestListeners();
      unsubscribeConfig = repository.subscribe((nextConfig) => {
        updateFromConfig(nextConfig);
      });

      if (contextualIdentities !== undefined) {
        unsubscribeNative = contextualIdentities.subscribe((event) => {
          if (event.type === 'removed') {
            nativeIdentityMap.delete(event.container.cookieStoreId);
          } else {
            nativeIdentityMap.set(event.container.cookieStoreId, {
              name: event.container.name,
              color: event.container.color,
            });
          }
          if (latestConfig !== null) {
            compileSnapshots(latestConfig);
          }
        });
      }

      if (hostPermissions !== undefined) {
        checkHostPermissions();
        unsubscribePermissions = hostPermissions.subscribe(() => {
          attachWebRequestListeners();
          checkHostPermissions();
        });
      }

      const versionAtStart = snapshotVersion;
      const loadConfig = repository.load();
      const loadIdentities =
        contextualIdentities !== undefined
          ? contextualIdentities.list().catch((error: unknown) => {
              logger.warn('Could not preload native container identities', getErrorMessage(error));
              return null;
            })
          : Promise.resolve(null);

      initialLoadPromise = Promise.all([loadConfig, loadIdentities])
        .then(([loaded, identities]) => {
          if (!started) {
            return;
          }
          if (identities !== null) {
            const nextMap = new Map<string, NativeIdentityInfo>();
            for (const item of identities) {
              nextMap.set(item.cookieStoreId, { name: item.name, color: item.color });
            }
            nativeIdentityMap = nextMap;
          }
          if (snapshotVersion === versionAtStart) {
            updateFromConfig(loaded.config);
          } else if (latestConfig !== null) {
            compileSnapshots(latestConfig);
          }
        })
        .catch((error: unknown) => {
          snapshotReady = true;
          logger.error('Failed to load request policy configuration', getErrorMessage(error));
        })
        .finally(() => {
          initialLoadPromise = null;
        });
    },

    updateFromConfig,

    handleBeforeSendHeaders,

    handleHeadersReceived,

    getDiagnostics: () => requestSnapshot.diagnostics,

    dispose(): void {
      started = false;
      initialLoadPromise = null;
      unsubscribeBeforeSend?.();
      unsubscribeBeforeSend = null;
      unsubscribeHeadersReceived?.();
      unsubscribeHeadersReceived = null;
      unsubscribeConfig?.();
      unsubscribeConfig = null;
      unsubscribePermissions?.();
      unsubscribePermissions = null;
      unsubscribeNative?.();
      unsubscribeNative = null;
    },
  };
}
