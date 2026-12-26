import { createFirefoxLocalStorageAdapter } from '../browser/storage';
import { createDefaultBurpHeaderConfig, type BurpHeaderConfig } from '../domain/burp';
import type { ConfigLoadResult, PwnTabConfig, ThemeMode } from '../domain/config';
import {
  createDefaultGlobalSecurityHeadersConfig,
  type GlobalSecurityHeadersConfig,
} from '../domain/security-headers';
import { PwnTabError } from '../errors';
import { createConfigRepository, type ConfigRepository } from '../storage/config-repository';
import {
  createContainerProxyRepository,
  createGlobalProxyRepository,
  type ContainerProxyRepository,
  type GlobalProxyRepository,
} from '../storage/proxy-repository';
import {
  validateBurpHeaderConfig,
  validateGlobalSecurityHeadersConfig,
} from '../validation/config-schema';

export type ConfigService = {
  load(): Promise<ConfigLoadResult>;
  updateTheme(theme: ThemeMode): Promise<PwnTabConfig>;
  updateBurpConfig(burp: BurpHeaderConfig): Promise<PwnTabConfig>;
  updateSecurityHeaders(securityHeaders: GlobalSecurityHeadersConfig): Promise<PwnTabConfig>;
  resetPreferences(): Promise<PwnTabConfig>;
  resetAll(): Promise<PwnTabConfig>;
  subscribe(listener: (config: PwnTabConfig) => void): () => void;
};

export function createConfigService(repository: ConfigRepository): ConfigService {
  return {
    load: () => repository.load(),

    async updateTheme(theme: ThemeMode): Promise<PwnTabConfig> {
      const { config } = await repository.load();
      if (config.preferences.theme === theme) {
        return config;
      }
      return repository.save({
        ...config,
        preferences: {
          ...config.preferences,
          theme,
        },
      });
    },

    async updateBurpConfig(burp: BurpHeaderConfig): Promise<PwnTabConfig> {
      const validation = validateBurpHeaderConfig(burp);
      if (!validation.ok) {
        throw new PwnTabError('CONFIG_VALIDATION_FAILED', validation.error);
      }
      const { config } = await repository.load();
      return repository.save({
        ...config,
        burp: validation.data,
      });
    },

    async updateSecurityHeaders(
      securityHeaders: GlobalSecurityHeadersConfig,
    ): Promise<PwnTabConfig> {
      const validation = validateGlobalSecurityHeadersConfig(securityHeaders);
      if (!validation.ok) {
        throw new PwnTabError('CONFIG_VALIDATION_FAILED', validation.error);
      }
      const { config } = await repository.load();
      return repository.save({
        ...config,
        securityHeaders: validation.data,
      });
    },

    async resetPreferences(): Promise<PwnTabConfig> {
      const { config } = await repository.load();
      return repository.save({
        ...config,
        preferences: {
          theme: 'system',
        },
        burp: createDefaultBurpHeaderConfig(),
        securityHeaders: createDefaultGlobalSecurityHeadersConfig(),
      });
    },

    resetAll: () => repository.reset(),

    subscribe: (listener) => repository.subscribe(listener),
  };
}

let sharedRepository: ConfigRepository | null = null;
let defaultService: ConfigService | null = null;
let sharedGlobalProxyRepository: GlobalProxyRepository | null = null;
let sharedContainerProxyRepository: ContainerProxyRepository | null = null;

export function getConfigRepository(): ConfigRepository {
  sharedRepository ??= createConfigRepository(createFirefoxLocalStorageAdapter());
  return sharedRepository;
}

export function getConfigService(): ConfigService {
  defaultService ??= createConfigService(getConfigRepository());
  return defaultService;
}

export function getGlobalProxyRepository(): GlobalProxyRepository {
  sharedGlobalProxyRepository ??= createGlobalProxyRepository(createFirefoxLocalStorageAdapter());
  return sharedGlobalProxyRepository;
}

export function getContainerProxyRepository(): ContainerProxyRepository {
  sharedContainerProxyRepository ??= createContainerProxyRepository(
    createFirefoxLocalStorageAdapter(),
  );
  return sharedContainerProxyRepository;
}
