import {
  createFirefoxContextualIdentitiesAdapter,
  type ContextualIdentitiesAdapter,
} from '../browser/contextual-identities';
import { getExtensionUrl } from '../browser/runtime';
import { createFirefoxTabsAdapter, type TabsAdapter } from '../browser/tabs';
import {
  buildDuplicateContainerName,
  reconcileContainers,
  type CreateContainerInput,
  type ManagedContainer,
  type PwnTabContainerMeta,
  type UpdateContainerInput,
} from '../domain/container';
import { createDefaultContainerSecurityHeadersConfig } from '../domain/security-headers';
import { getErrorMessage, PwnTabError } from '../errors';
import { logger } from '../logger';
import type { ConfigRepository } from '../storage/config-repository';
import type { ContainerProxyRepository } from '../storage/proxy-repository';
import {
  validateCreateContainerInput,
  validateUpdateContainerInput,
} from '../validation/config-schema';
import { getConfigRepository, getContainerProxyRepository } from './config-service';

export type ContainerListResult = {
  readonly containers: readonly ManagedContainer[];
  readonly available: boolean;
  readonly warning?: string;
};

export type ContainerService = {
  list(): Promise<ContainerListResult>;
  create(input: CreateContainerInput): Promise<ManagedContainer>;
  update(cookieStoreId: string, input: UpdateContainerInput): Promise<ManagedContainer>;
  duplicate(cookieStoreId: string): Promise<ManagedContainer>;
  remove(cookieStoreId: string): Promise<void>;
  openTab(cookieStoreId: string): Promise<void>;
  openManager(target?: { readonly create?: boolean }): Promise<void>;
  syncFromNative(): Promise<ContainerListResult>;
  subscribe(listener: () => void): () => void;
};

export type ContainerServiceDeps = {
  readonly repository: ConfigRepository;
  readonly containerProxyRepository?: ContainerProxyRepository;
  readonly contextualIdentities: ContextualIdentitiesAdapter;
  readonly tabs: TabsAdapter;
  readonly generateId?: () => string;
  readonly now?: () => number;
};

function defaultGenerateId(): string {
  return crypto.randomUUID();
}

export function createContainerService(deps: ContainerServiceDeps): ContainerService {
  const generateId = deps.generateId ?? defaultGenerateId;
  const now = deps.now ?? (() => Date.now());

  // Serialize storage write/reconcile mutations so rapid Firefox container events never race.
  let operationQueue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const next = operationQueue.then(task, task);
    operationQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async function reconcileInternal(): Promise<ContainerListResult> {
    let nativeContainers;
    try {
      nativeContainers = await deps.contextualIdentities.list();
    } catch (error) {
      const warning =
        error instanceof PwnTabError
          ? error.message
          : `Firefox containers are unavailable: ${getErrorMessage(error)}`;
      logger.warn('Could not list native Firefox containers', warning);
      return {
        containers: [],
        available: false,
        warning,
      };
    }

    const loaded = await deps.repository.load();
    const reconciled = reconcileContainers(
      nativeContainers,
      loaded.config.containers,
      generateId,
      now(),
    );

    if (reconciled.changed) {
      try {
        await deps.repository.save({
          ...loaded.config,
          containers: reconciled.metadata,
        });
      } catch (error) {
        logger.warn('Could not persist reconciled container metadata', getErrorMessage(error));
        return {
          containers: reconciled.containers,
          available: true,
          warning:
            loaded.warning ??
            'Container changes were loaded, but local metadata could not be saved.',
        };
      }
    }

    return {
      containers: reconciled.containers,
      available: true,
      ...(loaded.warning !== undefined ? { warning: loaded.warning } : {}),
    };
  }

  return {
    list: () => enqueue(reconcileInternal),

    syncFromNative: () => enqueue(reconcileInternal),

    create(input: CreateContainerInput): Promise<ManagedContainer> {
      return enqueue(async () => {
        const validation = validateCreateContainerInput(input);
        if (!validation.ok) {
          throw new PwnTabError('CONTAINER_VALIDATION_FAILED', validation.error);
        }

        const native = await deps.contextualIdentities.create({
          name: validation.data.name,
          color: validation.data.color,
          icon: validation.data.icon,
        });

        const timestamp = now();
        const loaded = await deps.repository.load();
        const existingNative = await deps.contextualIdentities.list();
        const meta: PwnTabContainerMeta = {
          id: generateId(),
          firefoxCookieStoreId: native.cookieStoreId,
          note: validation.data.note,
          enabled: validation.data.enabled,
          sendBurpHeaders: validation.data.sendBurpHeaders ?? true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: timestamp,
          updatedAt: timestamp,
        };

        const filteredExisting = loaded.config.containers.filter(
          (item) => item.firefoxCookieStoreId !== native.cookieStoreId,
        );
        const reconciled = reconcileContainers(
          existingNative,
          [...filteredExisting, meta],
          generateId,
          timestamp,
        );

        try {
          await deps.repository.save({
            ...loaded.config,
            containers: reconciled.metadata,
          });
        } catch (error) {
          // Avoid leaving an orphaned native container when metadata persistence fails.
          logger.error(
            'Failed to persist metadata for newly created container; rolling back',
            error,
          );
          try {
            await deps.contextualIdentities.remove(native.cookieStoreId);
          } catch (rollbackError) {
            logger.error('Rollback removal of native container failed', rollbackError);
          }
          throw error;
        }

        const created = reconciled.containers.find(
          (item) => item.firefoxCookieStoreId === native.cookieStoreId,
        );
        if (created === undefined) {
          throw new PwnTabError(
            'CONTAINER_OPERATION_FAILED',
            'Container was created but could not be resolved after synchronization.',
          );
        }
        return created;
      });
    },

    update(cookieStoreId: string, input: UpdateContainerInput): Promise<ManagedContainer> {
      return enqueue(async () => {
        const validation = validateUpdateContainerInput(input);
        if (!validation.ok) {
          throw new PwnTabError('CONTAINER_VALIDATION_FAILED', validation.error);
        }

        const nativeList = await deps.contextualIdentities.list();
        const currentNative = nativeList.find((item) => item.cookieStoreId === cookieStoreId);
        if (currentNative === undefined) {
          throw new PwnTabError(
            'CONTAINER_NOT_FOUND',
            'This container no longer exists in Firefox. Refresh the list to sync.',
          );
        }

        const nativeChanges: { name?: string; color?: string; icon?: string } = {};
        if (validation.data.name !== undefined && validation.data.name !== currentNative.name) {
          nativeChanges.name = validation.data.name;
        }
        if (validation.data.color !== undefined && validation.data.color !== currentNative.color) {
          nativeChanges.color = validation.data.color;
        }
        if (validation.data.icon !== undefined && validation.data.icon !== currentNative.icon) {
          nativeChanges.icon = validation.data.icon;
        }

        if (Object.keys(nativeChanges).length > 0) {
          await deps.contextualIdentities.update(cookieStoreId, nativeChanges);
        }

        const updatedNativeList =
          Object.keys(nativeChanges).length > 0
            ? await deps.contextualIdentities.list()
            : nativeList;

        const loaded = await deps.repository.load();
        const timestamp = now();
        const baseReconciled = reconcileContainers(
          updatedNativeList,
          loaded.config.containers,
          generateId,
          timestamp,
        );

        const nextMetadata = baseReconciled.metadata.map((item) => {
          if (item.firefoxCookieStoreId !== cookieStoreId) {
            return item;
          }
          return {
            ...item,
            note: validation.data.note ?? item.note,
            enabled: validation.data.enabled ?? item.enabled,
            sendBurpHeaders: validation.data.sendBurpHeaders ?? item.sendBurpHeaders,
            headers: validation.data.headers ?? item.headers,
            matchReplaceRules: validation.data.matchReplaceRules ?? item.matchReplaceRules,
            securityHeaders: validation.data.securityHeaders ?? item.securityHeaders,
            updatedAt: timestamp,
          };
        });

        await deps.repository.save({
          ...loaded.config,
          containers: nextMetadata,
        });

        const finalReconciled = reconcileContainers(
          updatedNativeList,
          nextMetadata,
          generateId,
          timestamp,
        );
        const updated = finalReconciled.containers.find(
          (item) => item.firefoxCookieStoreId === cookieStoreId,
        );
        if (updated === undefined) {
          throw new PwnTabError(
            'CONTAINER_NOT_FOUND',
            'Container was removed from Firefox while updating.',
          );
        }
        return updated;
      });
    },

    duplicate(cookieStoreId: string): Promise<ManagedContainer> {
      return enqueue(async () => {
        const result = await reconcileInternal();
        if (!result.available) {
          throw new PwnTabError(
            'CONTAINERS_UNAVAILABLE',
            result.warning ?? 'Firefox Containers are unavailable.',
          );
        }

        const source = result.containers.find(
          (item) => item.firefoxCookieStoreId === cookieStoreId,
        );
        if (source === undefined) {
          throw new PwnTabError(
            'CONTAINER_NOT_FOUND',
            'Source container no longer exists in Firefox.',
          );
        }

        const duplicateName = buildDuplicateContainerName(
          source.name,
          result.containers.map((item) => item.name),
        );

        const native = await deps.contextualIdentities.create({
          name: duplicateName,
          color: source.color,
          icon: source.icon,
        });

        const timestamp = now();
        const loaded = await deps.repository.load();
        const updatedNative = await deps.contextualIdentities.list();
        const duplicateMeta: PwnTabContainerMeta = {
          id: generateId(),
          firefoxCookieStoreId: native.cookieStoreId,
          note: source.note,
          enabled: source.enabled,
          sendBurpHeaders: source.sendBurpHeaders,
          headers: source.headers.map((rule) => ({
            ...rule,
            id: generateId(),
            ...(rule.resourceTypes !== undefined ? { resourceTypes: [...rule.resourceTypes] } : {}),
          })),
          matchReplaceRules: source.matchReplaceRules.map((rule) => ({
            ...rule,
            id: generateId(),
          })),
          securityHeaders: {
            mode: source.securityHeaders.mode,
            headers: source.securityHeaders.headers.map((rule) => ({
              ...rule,
              id: generateId(),
            })),
          },
          createdAt: timestamp,
          updatedAt: timestamp,
        };

        const reconciled = reconcileContainers(
          updatedNative,
          [
            ...loaded.config.containers.filter(
              (item) => item.firefoxCookieStoreId !== native.cookieStoreId,
            ),
            duplicateMeta,
          ],
          generateId,
          timestamp,
        );

        try {
          await deps.repository.save({
            ...loaded.config,
            containers: reconciled.metadata,
          });
        } catch (error) {
          try {
            await deps.contextualIdentities.remove(native.cookieStoreId);
          } catch (rollbackError) {
            logger.error('Rollback removal of duplicated container failed', rollbackError);
          }
          throw error;
        }

        const created = reconciled.containers.find(
          (item) => item.firefoxCookieStoreId === native.cookieStoreId,
        );
        if (created === undefined) {
          throw new PwnTabError(
            'CONTAINER_OPERATION_FAILED',
            'Duplicated container could not be resolved after synchronization.',
          );
        }
        return created;
      });
    },

    remove(cookieStoreId: string): Promise<void> {
      return enqueue(async () => {
        try {
          await deps.contextualIdentities.remove(cookieStoreId);
        } catch (error) {
          // If it was already removed externally, still prune PwnTab metadata cleanly.
          if (!(error instanceof PwnTabError) || error.code !== 'CONTAINER_NOT_FOUND') {
            throw error;
          }
        }

        const loaded = await deps.repository.load();
        const nextMetadata = loaded.config.containers.filter(
          (item) => item.firefoxCookieStoreId !== cookieStoreId,
        );
        if (nextMetadata.length !== loaded.config.containers.length) {
          await deps.repository.save({
            ...loaded.config,
            containers: nextMetadata,
          });
        }

        if (deps.containerProxyRepository !== undefined) {
          try {
            await deps.containerProxyRepository.remove(cookieStoreId);
          } catch (proxyError) {
            logger.warn(
              'Could not prune removed container proxy entry',
              getErrorMessage(proxyError),
            );
          }
        }
      });
    },

    async openTab(cookieStoreId: string): Promise<void> {
      const nativeList = await deps.contextualIdentities.list();
      const exists = nativeList.some((item) => item.cookieStoreId === cookieStoreId);
      if (!exists) {
        throw new PwnTabError(
          'CONTAINER_NOT_FOUND',
          'This container was removed from Firefox. Refresh the list to sync.',
        );
      }
      await deps.tabs.create({ cookieStoreId, active: true });
    },

    async openManager(target): Promise<void> {
      const params = new URLSearchParams();
      if (target?.create === true) {
        params.set('action', 'new');
      }
      const query = params.toString();
      const url = getExtensionUrl(query.length > 0 ? `/options.html?${query}` : '/options.html');
      await deps.tabs.create({ url, active: true });
    },

    subscribe(listener: () => void): () => void {
      const unsubNative = deps.contextualIdentities.subscribe(() => {
        listener();
      });
      const unsubStorage = deps.repository.subscribe(() => {
        listener();
      });
      return () => {
        unsubNative();
        unsubStorage();
      };
    },
  };
}

let defaultContainerService: ContainerService | null = null;

export function getContainerService(): ContainerService {
  defaultContainerService ??= createContainerService({
    repository: getConfigRepository(),
    containerProxyRepository: getContainerProxyRepository(),
    contextualIdentities: createFirefoxContextualIdentitiesAdapter(),
    tabs: createFirefoxTabsAdapter(),
  });
  return defaultContainerService;
}
