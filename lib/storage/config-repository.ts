import type { LocalStorageAdapter } from '../browser/storage';
import { CONFIG_STORAGE_KEY } from '../constants';
import { createDefaultConfig, type ConfigLoadResult, type PwnTabConfig } from '../domain/config';
import { getErrorMessage, PwnTabError } from '../errors';
import { logger } from '../logger';
import { validateConfig } from '../validation/config-schema';
import { migrateConfig } from './migrations';

export type ConfigRepository = {
  load(): Promise<ConfigLoadResult>;
  save(config: PwnTabConfig): Promise<PwnTabConfig>;
  reset(): Promise<PwnTabConfig>;
  subscribe(listener: (config: PwnTabConfig) => void): () => void;
};

export function createConfigRepository(
  storage: LocalStorageAdapter,
  now: () => number = () => Date.now(),
): ConfigRepository {
  async function persist(config: PwnTabConfig): Promise<void> {
    try {
      await storage.set(CONFIG_STORAGE_KEY, config);
    } catch (error) {
      throw new PwnTabError(
        'STORAGE_WRITE_FAILED',
        `Failed to persist configuration: ${getErrorMessage(error)}`,
        error,
      );
    }
  }

  return {
    async load(): Promise<ConfigLoadResult> {
      let raw: unknown;
      try {
        raw = await storage.get(CONFIG_STORAGE_KEY);
      } catch (error) {
        logger.error('Failed to read configuration from local storage', error);
        return {
          config: createDefaultConfig(now()),
          status: 'recovered_corrupt',
          warning: 'Local storage could not be read. Using temporary default settings.',
        };
      }

      if (raw === undefined) {
        const defaults = createDefaultConfig(now());
        try {
          await persist(defaults);
        } catch (error) {
          logger.warn(
            'Could not initialize default configuration in storage',
            getErrorMessage(error),
          );
        }
        return {
          config: defaults,
          status: 'initialized',
        };
      }

      const migration = migrateConfig(raw);
      if (!migration.ok) {
        logger.warn(
          'Invalid stored configuration detected; falling back to defaults',
          migration.reason,
        );
        const defaults = createDefaultConfig(now());
        return {
          config: defaults,
          status: 'recovered_invalid',
          warning: `Stored configuration was invalid and defaults are active (${migration.reason}).`,
        };
      }

      if (migration.migrated) {
        try {
          await persist(migration.config);
        } catch (error) {
          logger.warn('Could not persist migrated configuration', getErrorMessage(error));
        }
      }

      return {
        config: migration.config,
        status: 'loaded',
      };
    },

    async save(config: PwnTabConfig): Promise<PwnTabConfig> {
      const candidate: PwnTabConfig = {
        ...config,
        updatedAt: now(),
      };
      const validation = validateConfig(candidate);
      if (!validation.ok) {
        throw new PwnTabError(
          'CONFIG_VALIDATION_FAILED',
          `Configuration validation failed: ${validation.error}`,
        );
      }
      await persist(validation.data);
      return validation.data;
    },

    async reset(): Promise<PwnTabConfig> {
      const defaults = createDefaultConfig(now());
      await persist(defaults);
      return defaults;
    },

    subscribe(listener: (config: PwnTabConfig) => void): () => void {
      return storage.onChange(CONFIG_STORAGE_KEY, (newValue) => {
        if (newValue === undefined) {
          listener(createDefaultConfig(now()));
          return;
        }
        const migration = migrateConfig(newValue);
        if (migration.ok) {
          listener(migration.config);
        } else {
          logger.warn('Ignored invalid storage change update', migration.reason);
        }
      });
    },
  };
}
