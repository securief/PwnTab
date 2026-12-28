import { describe, expect, it } from 'vitest';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import {
  buildConfigExportBundle,
  buildConfigExportFilename,
  CONFIG_EXPORT_FORMAT,
  CONFIG_EXPORT_VERSION,
  MAX_CONFIG_IMPORT_BYTES,
  serializeConfigExport,
  summarizeConfigImport,
} from '@/lib/domain/config-export';
import { createDefaultConfig } from '@/lib/domain/config';
import {
  createDefaultContainerProxyStore,
  createDefaultGlobalProxyConfig,
  createDefaultProxyEndpoint,
} from '@/lib/domain/proxy';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';
import { createConfigExportService } from '@/lib/services/config-export-service';
import { createConfigRepository } from '@/lib/storage/config-repository';
import {
  createContainerProxyRepository,
  createGlobalProxyRepository,
} from '@/lib/storage/proxy-repository';
import { parseAndValidateConfigImport } from '@/lib/validation/config-export-schema';

function createMemoryStorage(): LocalStorageAdapter {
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

function buildSampleParts() {
  const config = {
    ...createDefaultConfig(1000),
    preferences: { theme: 'dark' as const },
    containers: [
      {
        id: 'c-1',
        firefoxCookieStoreId: 'firefox-container-1',
        note: 'Auth test account',
        enabled: true,
        sendBurpHeaders: true,
        headers: [
          {
            id: 'h-1',
            name: 'X-Test-Header',
            value: 'alpha',
            enabled: true,
            action: 'set' as const,
          },
        ],
        matchReplaceRules: [
          {
            id: 'mr-1',
            pattern: 'foo',
            replacement: 'bar',
            flags: 'g',
            enabled: true,
            order: 0,
            target: 'request-header-value' as const,
          },
        ],
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
        createdAt: 1000,
        updatedAt: 1000,
      },
    ],
  };

  const globalProxy = {
    ...createDefaultGlobalProxyConfig(1000),
    enabled: true,
    proxy: createDefaultProxyEndpoint({
      type: 'http',
      host: '127.0.0.1',
      port: 8080,
      auth: { username: 'alice', password: 'secret-password' },
    }),
  };

  const containerProxies = {
    ...createDefaultContainerProxyStore(1000),
    entries: {
      'firefox-container-1': {
        firefoxCookieStoreId: 'firefox-container-1',
        mode: 'custom' as const,
        enabled: true,
        proxy: createDefaultProxyEndpoint({
          type: 'socks5',
          host: '127.0.0.1',
          port: 1080,
          proxyDNS: true,
          auth: { username: 'bob', password: 'socks-password' },
        }),
        bypassList: ['localhost'],
        updatedAt: 1000,
      },
    },
  };

  return { config, globalProxy, containerProxies };
}

describe('config export/import', () => {
  it('strips proxy credentials by default and preserves them when opted in', () => {
    const parts = buildSampleParts();

    const sanitized = buildConfigExportBundle(parts, { now: 2000 });
    expect(sanitized.format).toBe(CONFIG_EXPORT_FORMAT);
    expect(sanitized.exportVersion).toBe(CONFIG_EXPORT_VERSION);
    expect(sanitized.globalProxy.proxy.auth).toBeUndefined();
    expect(sanitized.containerProxies.entries['firefox-container-1']?.proxy?.auth).toBeUndefined();
    expect(summarizeConfigImport(sanitized).containsProxyCredentials).toBe(false);

    const withCreds = buildConfigExportBundle(parts, {
      includeProxyCredentials: true,
      now: 2000,
    });
    expect(withCreds.globalProxy.proxy.auth).toEqual({
      username: 'alice',
      password: 'secret-password',
    });
    expect(withCreds.containerProxies.entries['firefox-container-1']?.proxy?.auth).toEqual({
      username: 'bob',
      password: 'socks-password',
    });
    expect(summarizeConfigImport(withCreds).containsProxyCredentials).toBe(true);
  });

  it('round-trips exported JSON through parseAndValidateConfigImport', () => {
    const parts = buildSampleParts();
    const bundle = buildConfigExportBundle(parts, { includeProxyCredentials: true, now: 2000 });
    const json = serializeConfigExport(bundle);
    const result = parseAndValidateConfigImport(json);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.bundle).toEqual(bundle);
    expect(summarizeConfigImport(result.bundle)).toEqual({
      exportedAt: 2000,
      containerCount: 1,
      headerRuleCount: 1,
      matchReplaceRuleCount: 1,
      globalProxyEnabled: true,
      containerProxyOverrideCount: 1,
      containsProxyCredentials: true,
    });
  });

  it('migrates older v1 config payloads embedded in an export bundle', () => {
    const raw = JSON.stringify({
      format: CONFIG_EXPORT_FORMAT,
      exportVersion: CONFIG_EXPORT_VERSION,
      exportedAt: 1500,
      config: {
        schemaVersion: 1,
        preferences: { theme: 'light' },
        createdAt: 100,
        updatedAt: 200,
      },
      globalProxy: createDefaultGlobalProxyConfig(1500),
      containerProxies: createDefaultContainerProxyStore(1500),
    });

    const result = parseAndValidateConfigImport(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.bundle.config.schemaVersion).toBe(4);
    expect(result.bundle.config.preferences.theme).toBe('light');
  });

  it('rejects empty, oversized, malformed JSON, wrong format, and invalid proxy data', () => {
    expect(parseAndValidateConfigImport('').ok).toBe(false);
    expect(parseAndValidateConfigImport('x'.repeat(MAX_CONFIG_IMPORT_BYTES + 1)).ok).toBe(false);
    expect(parseAndValidateConfigImport('{not json').ok).toBe(false);
    expect(parseAndValidateConfigImport('{"foo":"bar"}').ok).toBe(false);

    const badProxy = JSON.stringify({
      format: CONFIG_EXPORT_FORMAT,
      exportVersion: CONFIG_EXPORT_VERSION,
      exportedAt: 1500,
      config: createDefaultConfig(1500),
      globalProxy: {
        ...createDefaultGlobalProxyConfig(1500),
        proxy: { type: 'http', host: 'http://invalid', port: 8080, proxyDNS: false },
      },
      containerProxies: createDefaultContainerProxyStore(1500),
    });
    expect(parseAndValidateConfigImport(badProxy).ok).toBe(false);
  });

  it('formats export filenames deterministically', () => {
    expect(buildConfigExportFilename(Date.UTC(2026, 11, 28, 12, 0, 0))).toBe(
      'pwntab-config-2026-12-28.json',
    );
  });

  it('exports and imports across config and proxy repositories', async () => {
    const sourceStorage = createMemoryStorage();
    const targetStorage = createMemoryStorage();

    const parts = buildSampleParts();
    const sourceConfigRepo = createConfigRepository(sourceStorage, () => 1000);
    const sourceGlobalProxyRepo = createGlobalProxyRepository(sourceStorage, () => 1000);
    const sourceContainerProxyRepo = createContainerProxyRepository(sourceStorage, () => 1000);

    await sourceConfigRepo.save(parts.config);
    await sourceGlobalProxyRepo.save(parts.globalProxy);
    await sourceContainerProxyRepo.save(parts.containerProxies);

    const sourceService = createConfigExportService(
      {
        configRepository: sourceConfigRepo,
        globalProxyRepository: sourceGlobalProxyRepo,
        containerProxyRepository: sourceContainerProxyRepo,
      },
      () => 5000,
    );

    const payload = await sourceService.exportConfig({ includeProxyCredentials: false });
    const parsed = parseAndValidateConfigImport(payload.json);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    const targetConfigRepo = createConfigRepository(targetStorage, () => 6000);
    const targetGlobalProxyRepo = createGlobalProxyRepository(targetStorage, () => 6000);
    const targetContainerProxyRepo = createContainerProxyRepository(targetStorage, () => 6000);

    const targetService = createConfigExportService({
      configRepository: targetConfigRepo,
      globalProxyRepository: targetGlobalProxyRepo,
      containerProxyRepository: targetContainerProxyRepo,
    });

    const summary = await targetService.importConfig(parsed.bundle);
    expect(summary.containerCount).toBe(1);

    const loadedConfig = await targetConfigRepo.load();
    const loadedGlobalProxy = await targetGlobalProxyRepo.load();
    const loadedContainerProxies = await targetContainerProxyRepo.load();

    expect(loadedConfig.config.preferences.theme).toBe('dark');
    expect(loadedConfig.config.containers[0]?.headers[0]?.name).toBe('X-Test-Header');
    expect(loadedGlobalProxy.data.enabled).toBe(true);
    expect(loadedGlobalProxy.data.proxy.auth).toBeUndefined();
    expect(loadedContainerProxies.data.entries['firefox-container-1']?.proxy?.port).toBe(1080);
  });
});
