import type { NativeContainer } from '../domain/container';
import { getErrorMessage, PwnTabError } from '../errors';

export type ContainerChangeEvent =
  | { readonly type: 'created'; readonly container: NativeContainer }
  | { readonly type: 'updated'; readonly container: NativeContainer }
  | { readonly type: 'removed'; readonly container: NativeContainer };

export type NativeCreateContainerDetails = {
  readonly name: string;
  readonly color: string;
  readonly icon: string;
};

export type NativeUpdateContainerDetails = {
  readonly name?: string;
  readonly color?: string;
  readonly icon?: string;
};

/**
 * Adapter isolating Firefox's `browser.contextualIdentities` API.
 */
export type ContextualIdentitiesAdapter = {
  list(): Promise<readonly NativeContainer[]>;
  get(cookieStoreId: string): Promise<NativeContainer | null>;
  create(details: NativeCreateContainerDetails): Promise<NativeContainer>;
  update(cookieStoreId: string, details: NativeUpdateContainerDetails): Promise<NativeContainer>;
  remove(cookieStoreId: string): Promise<NativeContainer>;
  subscribe(listener: (event: ContainerChangeEvent) => void): () => void;
};

function mapIdentity(identity: browser.contextualIdentities.ContextualIdentity): NativeContainer {
  return {
    cookieStoreId: identity.cookieStoreId,
    name: identity.name,
    color: identity.color,
    colorCode: identity.colorCode,
    icon: identity.icon,
    ...(identity.iconUrl.length > 0 ? { iconUrl: identity.iconUrl } : {}),
  };
}

function isContextualIdentity(
  value: unknown,
): value is browser.contextualIdentities.ContextualIdentity {
  return typeof value === 'object' && value !== null && 'cookieStoreId' in value;
}

function assertApiAvailable(): typeof browser.contextualIdentities {
  if (typeof browser.contextualIdentities === 'undefined') {
    throw new PwnTabError(
      'CONTAINERS_UNAVAILABLE',
      'Firefox Containers (contextualIdentities) are unavailable. Check privacy.userContext.enabled in about:config.',
    );
  }
  return browser.contextualIdentities;
}

export function createFirefoxContextualIdentitiesAdapter(): ContextualIdentitiesAdapter {
  return {
    async list(): Promise<readonly NativeContainer[]> {
      const api = assertApiAvailable();
      let result: unknown;
      try {
        result = await api.query({});
      } catch (error) {
        throw new PwnTabError(
          'CONTAINERS_UNAVAILABLE',
          `Could not query Firefox containers: ${getErrorMessage(error)}`,
          error,
        );
      }

      // Firefox can return `false` when privacy.userContext.enabled is turned off.
      if (!Array.isArray(result)) {
        throw new PwnTabError(
          'CONTAINERS_UNAVAILABLE',
          'Firefox Containers are disabled in this browser profile.',
        );
      }

      return (result as browser.contextualIdentities.ContextualIdentity[]).map(mapIdentity);
    },

    async get(cookieStoreId: string): Promise<NativeContainer | null> {
      const api = assertApiAvailable();
      try {
        // Firefox resolves null/undefined at runtime when no container matches.
        const identity: unknown = await api.get(cookieStoreId);
        if (!isContextualIdentity(identity)) {
          return null;
        }
        return mapIdentity(identity);
      } catch (error) {
        throw new PwnTabError(
          'CONTAINER_OPERATION_FAILED',
          `Could not retrieve container "${cookieStoreId}": ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async create(details: NativeCreateContainerDetails): Promise<NativeContainer> {
      const api = assertApiAvailable();
      try {
        const created = await api.create({
          name: details.name,
          color: details.color,
          icon: details.icon,
        });
        return mapIdentity(created);
      } catch (error) {
        throw new PwnTabError(
          'CONTAINER_OPERATION_FAILED',
          `Could not create container "${details.name}": ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async update(
      cookieStoreId: string,
      details: NativeUpdateContainerDetails,
    ): Promise<NativeContainer> {
      const api = assertApiAvailable();
      const payload: browser.contextualIdentities._UpdateDetails = {};
      if (details.name !== undefined) {
        payload.name = details.name;
      }
      if (details.color !== undefined) {
        payload.color = details.color;
      }
      if (details.icon !== undefined) {
        payload.icon = details.icon;
      }

      try {
        const updated: unknown = await api.update(cookieStoreId, payload);
        if (!isContextualIdentity(updated)) {
          throw new PwnTabError(
            'CONTAINER_NOT_FOUND',
            `Container "${cookieStoreId}" no longer exists in Firefox.`,
          );
        }
        return mapIdentity(updated);
      } catch (error) {
        if (error instanceof PwnTabError) {
          throw error;
        }
        throw new PwnTabError(
          'CONTAINER_OPERATION_FAILED',
          `Could not update container "${cookieStoreId}": ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async remove(cookieStoreId: string): Promise<NativeContainer> {
      const api = assertApiAvailable();
      try {
        const removed: unknown = await api.remove(cookieStoreId);
        if (!isContextualIdentity(removed)) {
          throw new PwnTabError(
            'CONTAINER_NOT_FOUND',
            `Container "${cookieStoreId}" was already removed from Firefox.`,
          );
        }
        return mapIdentity(removed);
      } catch (error) {
        if (error instanceof PwnTabError) {
          throw error;
        }
        throw new PwnTabError(
          'CONTAINER_OPERATION_FAILED',
          `Could not remove container "${cookieStoreId}": ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    subscribe(listener: (event: ContainerChangeEvent) => void): () => void {
      if (typeof browser.contextualIdentities === 'undefined') {
        return () => undefined;
      }
      const api = browser.contextualIdentities;

      const handleCreated = (info: browser.contextualIdentities._OnCreatedChangeInfo): void => {
        listener({ type: 'created', container: mapIdentity(info.contextualIdentity) });
      };
      const handleUpdated = (info: browser.contextualIdentities._OnUpdatedChangeInfo): void => {
        listener({ type: 'updated', container: mapIdentity(info.contextualIdentity) });
      };
      const handleRemoved = (info: browser.contextualIdentities._OnRemovedChangeInfo): void => {
        listener({ type: 'removed', container: mapIdentity(info.contextualIdentity) });
      };

      api.onCreated.addListener(handleCreated);
      api.onUpdated.addListener(handleUpdated);
      api.onRemoved.addListener(handleRemoved);

      return () => {
        api.onCreated.removeListener(handleCreated);
        api.onUpdated.removeListener(handleUpdated);
        api.onRemoved.removeListener(handleRemoved);
      };
    },
  };
}
