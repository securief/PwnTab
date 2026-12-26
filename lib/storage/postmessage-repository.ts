import type { LocalStorageAdapter } from '../browser/storage';
import { POSTMESSAGE_CONFIG_STORAGE_KEY, POSTMESSAGE_LOGS_STORAGE_KEY } from '../constants';
import {
  createDefaultPostMessageConfig,
  createEmptyPostMessageLogStore,
  type PostMessageLogStore,
  type PostMessageLoggerConfig,
} from '../domain/postmessage';
import { getErrorMessage, PwnTabError } from '../errors';
import { logger } from '../logger';
import {
  validatePostMessageLoggerConfig,
  validatePostMessageLogStore,
} from '../validation/postmessage-schema';

export type PostMessageConfigRepository = {
  load(): Promise<PostMessageLoggerConfig>;
  save(config: PostMessageLoggerConfig): Promise<PostMessageLoggerConfig>;
  subscribe(listener: (config: PostMessageLoggerConfig) => void): () => void;
};

export type PostMessageLogRepository = {
  load(): Promise<PostMessageLogStore>;
  save(store: PostMessageLogStore): Promise<PostMessageLogStore>;
  clear(): Promise<PostMessageLogStore>;
  subscribe(listener: (store: PostMessageLogStore) => void): () => void;
};

export function createPostMessageConfigRepository(
  storage: LocalStorageAdapter,
  now: () => number = () => Date.now(),
): PostMessageConfigRepository {
  return {
    async load(): Promise<PostMessageLoggerConfig> {
      try {
        const raw = await storage.get(POSTMESSAGE_CONFIG_STORAGE_KEY);
        if (raw === undefined) {
          return createDefaultPostMessageConfig(now());
        }
        const validated = validatePostMessageLoggerConfig(raw);
        if (!validated.ok) {
          logger.warn('Invalid stored PostMessage config; using defaults', validated.error);
          return createDefaultPostMessageConfig(now());
        }
        return validated.data;
      } catch (error) {
        logger.error('Failed to read PostMessage config', error);
        return createDefaultPostMessageConfig(now());
      }
    },

    async save(config: PostMessageLoggerConfig): Promise<PostMessageLoggerConfig> {
      const candidate: PostMessageLoggerConfig = {
        ...config,
        updatedAt: now(),
      };
      const validated = validatePostMessageLoggerConfig(candidate);
      if (!validated.ok) {
        throw new PwnTabError('POSTMESSAGE_VALIDATION_FAILED', validated.error);
      }
      try {
        await storage.set(POSTMESSAGE_CONFIG_STORAGE_KEY, validated.data);
      } catch (error) {
        throw new PwnTabError(
          'STORAGE_WRITE_FAILED',
          `Failed to save PostMessage config: ${getErrorMessage(error)}`,
          error,
        );
      }
      return validated.data;
    },

    subscribe(listener: (config: PostMessageLoggerConfig) => void): () => void {
      return storage.onChange(POSTMESSAGE_CONFIG_STORAGE_KEY, (newValue) => {
        if (newValue === undefined) {
          listener(createDefaultPostMessageConfig(now()));
          return;
        }
        const validated = validatePostMessageLoggerConfig(newValue);
        if (validated.ok) {
          listener(validated.data);
        } else {
          logger.warn('Ignored invalid PostMessage config change', validated.error);
        }
      });
    },
  };
}

export function createPostMessageLogRepository(
  storage: LocalStorageAdapter,
  now: () => number = () => Date.now(),
): PostMessageLogRepository {
  return {
    async load(): Promise<PostMessageLogStore> {
      try {
        const raw = await storage.get(POSTMESSAGE_LOGS_STORAGE_KEY);
        if (raw === undefined) {
          return createEmptyPostMessageLogStore(now());
        }
        const validated = validatePostMessageLogStore(raw);
        if (!validated.ok) {
          logger.warn('Invalid stored PostMessage logs; resetting in-memory view', validated.error);
          return createEmptyPostMessageLogStore(now());
        }
        return validated.data;
      } catch (error) {
        logger.error('Failed to read PostMessage logs', error);
        return createEmptyPostMessageLogStore(now());
      }
    },

    async save(store: PostMessageLogStore): Promise<PostMessageLogStore> {
      const candidate: PostMessageLogStore = {
        ...store,
        updatedAt: now(),
      };
      const validated = validatePostMessageLogStore(candidate);
      if (!validated.ok) {
        throw new PwnTabError('POSTMESSAGE_VALIDATION_FAILED', validated.error);
      }
      try {
        await storage.set(POSTMESSAGE_LOGS_STORAGE_KEY, validated.data);
      } catch (error) {
        throw new PwnTabError(
          'STORAGE_WRITE_FAILED',
          `Failed to save PostMessage logs: ${getErrorMessage(error)}`,
          error,
        );
      }
      return validated.data;
    },

    async clear(): Promise<PostMessageLogStore> {
      const empty = createEmptyPostMessageLogStore(now());
      try {
        await storage.set(POSTMESSAGE_LOGS_STORAGE_KEY, empty);
      } catch (error) {
        throw new PwnTabError(
          'STORAGE_WRITE_FAILED',
          `Failed to clear PostMessage logs: ${getErrorMessage(error)}`,
          error,
        );
      }
      return empty;
    },

    subscribe(listener: (store: PostMessageLogStore) => void): () => void {
      return storage.onChange(POSTMESSAGE_LOGS_STORAGE_KEY, (newValue) => {
        if (newValue === undefined) {
          listener(createEmptyPostMessageLogStore(now()));
          return;
        }
        const validated = validatePostMessageLogStore(newValue);
        if (validated.ok) {
          listener(validated.data);
        } else {
          logger.warn('Ignored invalid PostMessage log update', validated.error);
        }
      });
    },
  };
}
