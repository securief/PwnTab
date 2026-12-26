import type { LocalStorageAdapter } from '../browser/storage';
import { CONTAINER_PROXIES_STORAGE_KEY, GLOBAL_PROXY_STORAGE_KEY } from '../constants';
import {
  createDefaultContainerProxyStore,
  createDefaultGlobalProxyConfig,
  type ContainerProxyEntry,
  type ContainerProxyStore,
  type GlobalProxyConfig,
} from '../domain/proxy';
import { getErrorMessage, PwnTabError } from '../errors';
import { logger } from '../logger';
import {
  validateContainerProxyEntry,
  validateContainerProxyStore,
  validateGlobalProxyConfig,
} from '../validation/proxy-schema';

export type ProxyLoadStatus = 'loaded' | 'initialized' | 'recovered_invalid' | 'recovered_corrupt';

export type ProxyLoadResult<T> = {
  readonly data: T;
  readonly status: ProxyLoadStatus;
  readonly warning?: string;
};

export type GlobalProxyRepository = {
  load(): Promise<ProxyLoadResult<GlobalProxyConfig>>;
  save(config: GlobalProxyConfig): Promise<GlobalProxyConfig>;
  reset(): Promise<GlobalProxyConfig>;
  subscribe(listener: (config: GlobalProxyConfig) => void): () => void;
};

export type ContainerProxyRepository = {
  load(): Promise<ProxyLoadResult<ContainerProxyStore>>;
  save(store: ContainerProxyStore): Promise<ContainerProxyStore>;
  upsert(entry: ContainerProxyEntry): Promise<ContainerProxyStore>;
  remove(cookieStoreId: string): Promise<ContainerProxyStore>;
  reset(): Promise<ContainerProxyStore>;
  subscribe(listener: (store: ContainerProxyStore) => void): () => void;
};

/**
 * Persists global proxy settings independently under `pwntab.proxy.global`.
 * Never logs proxy credentials.
 */
export function createGlobalProxyRepository(
  storage: LocalStorageAdapter,
  now: () => number = () => Date.now(),
): GlobalProxyRepository {
  async function persist(config: GlobalProxyConfig): Promise<void> {
    try {
      await storage.set(GLOBAL_PROXY_STORAGE_KEY, config);
    } catch (error) {
      throw new PwnTabError(
        'STORAGE_WRITE_FAILED',
        `Failed to persist global proxy configuration: ${getErrorMessage(error)}`,
        error,
      );
    }
  }

  return {
    async load(): Promise<ProxyLoadResult<GlobalProxyConfig>> {
      let raw: unknown;
      try {
        raw = await storage.get(GLOBAL_PROXY_STORAGE_KEY);
      } catch (error) {
        logger.error('Failed to read global proxy configuration', getErrorMessage(error));
        return {
          data: createDefaultGlobalProxyConfig(now()),
          status: 'recovered_corrupt',
          warning: 'Global proxy storage could not be read. Using disabled defaults.',
        };
      }

      if (raw === undefined) {
        const defaults = createDefaultGlobalProxyConfig(now());
        try {
          await persist(defaults);
        } catch (error) {
          logger.warn('Could not initialize global proxy defaults', getErrorMessage(error));
        }
        return { data: defaults, status: 'initialized' };
      }

      const validation = validateGlobalProxyConfig(raw);
      if (!validation.ok) {
        logger.warn('Invalid global proxy configuration detected; using disabled defaults');
        return {
          data: createDefaultGlobalProxyConfig(now()),
          status: 'recovered_invalid',
          warning: 'Stored global proxy configuration was invalid. Disabled defaults are active.',
        };
      }

      return { data: validation.data, status: 'loaded' };
    },

    async save(config: GlobalProxyConfig): Promise<GlobalProxyConfig> {
      const candidate: GlobalProxyConfig = {
        ...config,
        updatedAt: now(),
      };
      const validation = validateGlobalProxyConfig(candidate);
      if (!validation.ok) {
        throw new PwnTabError('PROXY_VALIDATION_FAILED', validation.error);
      }
      await persist(validation.data);
      return validation.data;
    },

    async reset(): Promise<GlobalProxyConfig> {
      const defaults = createDefaultGlobalProxyConfig(now());
      await persist(defaults);
      return defaults;
    },

    subscribe(listener: (config: GlobalProxyConfig) => void): () => void {
      return storage.onChange(GLOBAL_PROXY_STORAGE_KEY, (newValue) => {
        if (newValue === undefined) {
          listener(createDefaultGlobalProxyConfig(now()));
          return;
        }
        const validation = validateGlobalProxyConfig(newValue);
        if (validation.ok) {
          listener(validation.data);
        } else {
          logger.warn('Ignored invalid global proxy storage update');
        }
      });
    },
  };
}

/**
 * Persists per-container proxy configurations independently under `pwntab.proxy.containers`.
 * Never logs proxy credentials.
 */
export function createContainerProxyRepository(
  storage: LocalStorageAdapter,
  now: () => number = () => Date.now(),
): ContainerProxyRepository {
  let writeQueue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = writeQueue.then(task, task);
    writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function persist(store: ContainerProxyStore): Promise<void> {
    try {
      await storage.set(CONTAINER_PROXIES_STORAGE_KEY, store);
    } catch (error) {
      throw new PwnTabError(
        'STORAGE_WRITE_FAILED',
        `Failed to persist container proxy configurations: ${getErrorMessage(error)}`,
        error,
      );
    }
  }

  const loadInternal = async (): Promise<ProxyLoadResult<ContainerProxyStore>> => {
    let raw: unknown;
    try {
      raw = await storage.get(CONTAINER_PROXIES_STORAGE_KEY);
    } catch (error) {
      logger.error('Failed to read container proxy configurations', getErrorMessage(error));
      return {
        data: createDefaultContainerProxyStore(now()),
        status: 'recovered_corrupt',
        warning: 'Container proxy storage could not be read. Using inherit defaults.',
      };
    }

    if (raw === undefined) {
      const defaults = createDefaultContainerProxyStore(now());
      try {
        await persist(defaults);
      } catch (error) {
        logger.warn('Could not initialize container proxy store', getErrorMessage(error));
      }
      return { data: defaults, status: 'initialized' };
    }

    const validation = validateContainerProxyStore(raw);
    if (!validation.ok) {
      logger.warn('Invalid container proxy store detected; using inherit defaults');
      return {
        data: createDefaultContainerProxyStore(now()),
        status: 'recovered_invalid',
        warning:
          'Stored per-container proxy configuration was invalid. Inherit defaults are active.',
      };
    }

    return { data: validation.data, status: 'loaded' };
  };

  return {
    load: loadInternal,

    save(store: ContainerProxyStore): Promise<ContainerProxyStore> {
      return enqueue(async () => {
        const candidate: ContainerProxyStore = {
          ...store,
          updatedAt: now(),
        };
        const validation = validateContainerProxyStore(candidate);
        if (!validation.ok) {
          throw new PwnTabError('PROXY_VALIDATION_FAILED', validation.error);
        }
        await persist(validation.data);
        return validation.data;
      });
    },

    upsert(entry: ContainerProxyEntry): Promise<ContainerProxyStore> {
      return enqueue(async () => {
        const timestamp = now();
        const entryValidation = validateContainerProxyEntry({
          ...entry,
          updatedAt: timestamp,
        });
        if (!entryValidation.ok) {
          throw new PwnTabError('PROXY_VALIDATION_FAILED', entryValidation.error);
        }

        const loaded = await loadInternal();
        const nextStore: ContainerProxyStore = {
          schemaVersion: 1,
          entries: {
            ...loaded.data.entries,
            [entryValidation.data.firefoxCookieStoreId]: entryValidation.data,
          },
          updatedAt: timestamp,
        };
        await persist(nextStore);
        return nextStore;
      });
    },

    remove(cookieStoreId: string): Promise<ContainerProxyStore> {
      return enqueue(async () => {
        const loaded = await loadInternal();
        if (!(cookieStoreId in loaded.data.entries)) {
          return loaded.data;
        }
        const { [cookieStoreId]: _removed, ...rest } = loaded.data.entries;
        const nextStore: ContainerProxyStore = {
          schemaVersion: 1,
          entries: rest,
          updatedAt: now(),
        };
        await persist(nextStore);
        return nextStore;
      });
    },

    reset(): Promise<ContainerProxyStore> {
      return enqueue(async () => {
        const defaults = createDefaultContainerProxyStore(now());
        await persist(defaults);
        return defaults;
      });
    },

    subscribe(listener: (store: ContainerProxyStore) => void): () => void {
      return storage.onChange(CONTAINER_PROXIES_STORAGE_KEY, (newValue) => {
        if (newValue === undefined) {
          listener(createDefaultContainerProxyStore(now()));
          return;
        }
        const validation = validateContainerProxyStore(newValue);
        if (validation.ok) {
          listener(validation.data);
        } else {
          logger.warn('Ignored invalid container proxy storage update');
        }
      });
    },
  };
}
