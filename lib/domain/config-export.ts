import type { PwnTabConfig } from './config';
import type { ContainerProxyEntry, ContainerProxyStore, GlobalProxyConfig, ProxyEndpoint } from './proxy';

export const CONFIG_EXPORT_FORMAT = 'pwntab-config-export' as const;
export const CONFIG_EXPORT_VERSION = 1 as const;
export const MAX_CONFIG_IMPORT_BYTES = 5 * 1024 * 1024;

export type ConfigExportBundle = {
  readonly format: typeof CONFIG_EXPORT_FORMAT;
  readonly exportVersion: typeof CONFIG_EXPORT_VERSION;
  readonly exportedAt: number;
  readonly config: PwnTabConfig;
  readonly globalProxy: GlobalProxyConfig;
  readonly containerProxies: ContainerProxyStore;
};

export type BuildConfigExportOptions = {
  readonly includeProxyCredentials?: boolean;
  readonly now?: number;
};

export type ConfigImportSummary = {
  readonly exportedAt: number;
  readonly containerCount: number;
  readonly headerRuleCount: number;
  readonly matchReplaceRuleCount: number;
  readonly globalProxyEnabled: boolean;
  readonly containerProxyOverrideCount: number;
  readonly containsProxyCredentials: boolean;
};

function stripEndpointAuth(endpoint: ProxyEndpoint): ProxyEndpoint {
  if (endpoint.auth === undefined) {
    return endpoint;
  }
  const { auth: _auth, ...rest } = endpoint;
  return rest;
}

function hasEndpointAuth(endpoint: ProxyEndpoint | undefined): boolean {
  return (
    endpoint?.auth !== undefined &&
    (endpoint.auth.username.length > 0 || endpoint.auth.password.length > 0)
  );
}

function sanitizeGlobalProxy(
  globalProxy: GlobalProxyConfig,
  includeCredentials: boolean,
): GlobalProxyConfig {
  if (includeCredentials) {
    return globalProxy;
  }
  return {
    ...globalProxy,
    proxy: stripEndpointAuth(globalProxy.proxy),
  };
}

function sanitizeContainerProxyEntry(
  entry: ContainerProxyEntry,
  includeCredentials: boolean,
): ContainerProxyEntry {
  if (includeCredentials || entry.proxy === undefined) {
    return entry;
  }
  return {
    ...entry,
    proxy: stripEndpointAuth(entry.proxy),
  };
}

export function buildConfigExportBundle(
  parts: {
    readonly config: PwnTabConfig;
    readonly globalProxy: GlobalProxyConfig;
    readonly containerProxies: ContainerProxyStore;
  },
  options: BuildConfigExportOptions = {},
): ConfigExportBundle {
  const includeCredentials = options.includeProxyCredentials === true;
  const sanitizedEntries: Record<string, ContainerProxyEntry> = {};

  for (const [key, entry] of Object.entries(parts.containerProxies.entries)) {
    sanitizedEntries[key] = sanitizeContainerProxyEntry(entry, includeCredentials);
  }

  return {
    format: CONFIG_EXPORT_FORMAT,
    exportVersion: CONFIG_EXPORT_VERSION,
    exportedAt: options.now ?? Date.now(),
    config: parts.config,
    globalProxy: sanitizeGlobalProxy(parts.globalProxy, includeCredentials),
    containerProxies: {
      schemaVersion: parts.containerProxies.schemaVersion,
      entries: sanitizedEntries,
      updatedAt: parts.containerProxies.updatedAt,
    },
  };
}

export function serializeConfigExport(bundle: ConfigExportBundle): string {
  return `${JSON.stringify(bundle, null, 2)}\n`;
}

export function buildConfigExportFilename(now: number = Date.now()): string {
  const datePart = new Date(now).toISOString().slice(0, 10);
  return `pwntab-config-${datePart}.json`;
}

export function summarizeConfigImport(bundle: ConfigExportBundle): ConfigImportSummary {
  let headerRuleCount = 0;
  let matchReplaceRuleCount = 0;

  for (const container of bundle.config.containers) {
    headerRuleCount += container.headers.length;
    matchReplaceRuleCount += container.matchReplaceRules.length;
  }

  const containerProxyEntries = Object.values(bundle.containerProxies.entries);
  const containsProxyCredentials =
    hasEndpointAuth(bundle.globalProxy.proxy) ||
    containerProxyEntries.some((entry) => hasEndpointAuth(entry.proxy));

  return {
    exportedAt: bundle.exportedAt,
    containerCount: bundle.config.containers.length,
    headerRuleCount,
    matchReplaceRuleCount,
    globalProxyEnabled: bundle.globalProxy.enabled,
    containerProxyOverrideCount: containerProxyEntries.length,
    containsProxyCredentials,
  };
}
