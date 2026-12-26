import { useCallback, useEffect, useState } from 'preact/hooks';
import type {
  CreateContainerInput,
  ManagedContainer,
  UpdateContainerInput,
} from '../../../lib/domain/container';
import { getErrorMessage } from '../../../lib/errors';
import { getContainerService } from '../../../lib/services/container-service';

export type UseContainersState = {
  readonly containers: readonly ManagedContainer[];
  readonly loading: boolean;
  readonly available: boolean;
  readonly mutating: boolean;
  readonly warning: string | null;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
  readonly createContainer: (input: CreateContainerInput) => Promise<ManagedContainer>;
  readonly updateContainer: (
    cookieStoreId: string,
    input: UpdateContainerInput,
  ) => Promise<ManagedContainer>;
  readonly duplicateContainer: (cookieStoreId: string) => Promise<ManagedContainer>;
  readonly removeContainer: (cookieStoreId: string) => Promise<void>;
  readonly openContainerTab: (cookieStoreId: string) => Promise<void>;
  readonly openManager: (target?: { readonly create?: boolean }) => Promise<void>;
  readonly clearError: () => void;
};

export function useContainers(): UseContainersState {
  const [containers, setContainers] = useState<readonly ManagedContainer[]>([]);
  const [loading, setLoading] = useState(true);
  const [available, setAvailable] = useState(true);
  const [mutating, setMutating] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async (showSpinner = false): Promise<void> => {
    if (showSpinner) {
      setLoading(true);
    }
    try {
      const result = await getContainerService().list();
      setContainers(result.containers);
      setAvailable(result.available);
      setWarning(result.warning ?? null);
    } catch (loadError: unknown) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const service = getContainerService();

    const sync = (): void => {
      void service
        .list()
        .then((result) => {
          if (!active) {
            return;
          }
          setContainers(result.containers);
          setAvailable(result.available);
          setWarning(result.warning ?? null);
          setLoading(false);
        })
        .catch((loadError: unknown) => {
          if (!active) {
            return;
          }
          setError(getErrorMessage(loadError));
          setLoading(false);
        });
    };

    sync();

    const unsubscribe = service.subscribe(() => {
      sync();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  const refresh = useCallback(async (): Promise<void> => {
    setError(null);
    await loadList(true);
  }, [loadList]);

  const createContainer = useCallback(
    async (input: CreateContainerInput): Promise<ManagedContainer> => {
      setMutating(true);
      setError(null);
      try {
        const created = await getContainerService().create(input);
        await loadList(false);
        return created;
      } catch (mutationError: unknown) {
        const message = getErrorMessage(mutationError);
        setError(message);
        throw mutationError;
      } finally {
        setMutating(false);
      }
    },
    [loadList],
  );

  const updateContainer = useCallback(
    async (cookieStoreId: string, input: UpdateContainerInput): Promise<ManagedContainer> => {
      setMutating(true);
      setError(null);
      try {
        const updated = await getContainerService().update(cookieStoreId, input);
        await loadList(false);
        return updated;
      } catch (mutationError: unknown) {
        const message = getErrorMessage(mutationError);
        setError(message);
        throw mutationError;
      } finally {
        setMutating(false);
      }
    },
    [loadList],
  );

  const duplicateContainer = useCallback(
    async (cookieStoreId: string): Promise<ManagedContainer> => {
      setMutating(true);
      setError(null);
      try {
        const duplicated = await getContainerService().duplicate(cookieStoreId);
        await loadList(false);
        return duplicated;
      } catch (mutationError: unknown) {
        const message = getErrorMessage(mutationError);
        setError(message);
        throw mutationError;
      } finally {
        setMutating(false);
      }
    },
    [loadList],
  );

  const removeContainer = useCallback(
    async (cookieStoreId: string): Promise<void> => {
      setMutating(true);
      setError(null);
      try {
        await getContainerService().remove(cookieStoreId);
        await loadList(false);
      } catch (mutationError: unknown) {
        const message = getErrorMessage(mutationError);
        setError(message);
        throw mutationError;
      } finally {
        setMutating(false);
      }
    },
    [loadList],
  );

  const openContainerTab = useCallback(async (cookieStoreId: string): Promise<void> => {
    setError(null);
    try {
      await getContainerService().openTab(cookieStoreId);
    } catch (openError: unknown) {
      const message = getErrorMessage(openError);
      setError(message);
      throw openError;
    }
  }, []);

  const openManager = useCallback(async (target?: { readonly create?: boolean }): Promise<void> => {
    setError(null);
    await getContainerService().openManager(target);
  }, []);

  const clearError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    containers,
    loading,
    available,
    mutating,
    warning,
    error,
    refresh,
    createContainer,
    updateContainer,
    duplicateContainer,
    removeContainer,
    openContainerTab,
    openManager,
    clearError,
  };
}
