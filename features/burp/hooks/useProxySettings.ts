import { useCallback, useEffect, useState } from 'preact/hooks';
import {
  createDefaultContainerProxyStore,
  createDefaultGlobalProxyConfig,
  type ContainerProxyEntry,
  type ContainerProxyStore,
  type GlobalProxyConfig,
  type ProxyConflictStatus,
} from '../../../lib/domain/proxy';
import { getErrorMessage } from '../../../lib/errors';
import { getProxySettingsService } from '../../../lib/services/proxy-service';

export type UseProxySettingsState = {
  readonly globalProxy: GlobalProxyConfig;
  readonly containerStore: ContainerProxyStore;
  readonly conflictStatus: ProxyConflictStatus | null;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly warning: string | null;
  readonly error: string | null;
  readonly saveGlobalProxy: (next: GlobalProxyConfig) => Promise<void>;
  readonly setGlobalProxyEnabled: (enabled: boolean) => Promise<void>;
  readonly resetGlobalProxy: () => Promise<void>;
  readonly saveContainerProxy: (entry: ContainerProxyEntry) => Promise<void>;
  readonly removeContainerProxy: (cookieStoreId: string) => Promise<void>;
  readonly refreshConflicts: () => Promise<void>;
  readonly clearError: () => void;
};

export function useProxySettings(): UseProxySettingsState {
  const [globalProxy, setGlobalProxy] = useState<GlobalProxyConfig>(() =>
    createDefaultGlobalProxyConfig(),
  );
  const [containerStore, setContainerStore] = useState<ContainerProxyStore>(() =>
    createDefaultContainerProxyStore(),
  );
  const [conflictStatus, setConflictStatus] = useState<ProxyConflictStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const service = getProxySettingsService();

    void Promise.all([
      service.loadGlobal(),
      service.loadContainerStore(),
      service.checkConflictStatus(),
    ])
      .then(([globalRes, containerRes, conflict]) => {
        if (!active) {
          return;
        }
        setGlobalProxy(globalRes.config);
        setContainerStore(containerRes.store);
        setConflictStatus(conflict);
        const warnings = [globalRes.warning, containerRes.warning].filter(
          (item): item is string => item !== undefined,
        );
        setWarning(warnings.length > 0 ? warnings.join(' ') : null);
      })
      .catch((loadError: unknown) => {
        if (!active) {
          return;
        }
        setError(getErrorMessage(loadError));
      })
      .finally(() => {
        if (active) {
          setLoading(false);
        }
      });

    const unsubGlobal = service.subscribeGlobal((next) => {
      if (active) {
        setGlobalProxy(next);
      }
    });
    const unsubContainers = service.subscribeContainers((next) => {
      if (active) {
        setContainerStore(next);
      }
    });
    const unsubSettings = service.subscribeSettingsChange((status) => {
      if (active) {
        setConflictStatus(status);
      }
    });

    return () => {
      active = false;
      unsubGlobal();
      unsubContainers();
      unsubSettings();
    };
  }, []);

  const saveGlobalProxy = useCallback(async (next: GlobalProxyConfig): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const saved = await getProxySettingsService().saveGlobal(next);
      setGlobalProxy(saved);
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError));
      throw saveError;
    } finally {
      setSaving(false);
    }
  }, []);

  const setGlobalProxyEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      const previous = globalProxy;
      const optimistic: GlobalProxyConfig = {
        ...previous,
        enabled,
      };
      setGlobalProxy(optimistic);
      setSaving(true);
      setError(null);
      try {
        const saved = await getProxySettingsService().saveGlobal(optimistic);
        setGlobalProxy(saved);
      } catch (saveError: unknown) {
        setGlobalProxy(previous);
        setError(`Failed to update Global Proxy: ${getErrorMessage(saveError)}`);
      } finally {
        setSaving(false);
      }
    },
    [globalProxy],
  );

  const resetGlobalProxy = useCallback(async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const reset = await getProxySettingsService().resetGlobal();
      setGlobalProxy(reset);
    } catch (resetError: unknown) {
      setError(getErrorMessage(resetError));
      throw resetError;
    } finally {
      setSaving(false);
    }
  }, []);

  const saveContainerProxy = useCallback(async (entry: ContainerProxyEntry): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const savedStore = await getProxySettingsService().saveContainerEntry(entry);
      setContainerStore(savedStore);
    } catch (saveError: unknown) {
      setError(getErrorMessage(saveError));
      throw saveError;
    } finally {
      setSaving(false);
    }
  }, []);

  const removeContainerProxy = useCallback(async (cookieStoreId: string): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const savedStore = await getProxySettingsService().removeContainerEntry(cookieStoreId);
      setContainerStore(savedStore);
    } catch (removeError: unknown) {
      setError(getErrorMessage(removeError));
      throw removeError;
    } finally {
      setSaving(false);
    }
  }, []);

  const refreshConflicts = useCallback(async (): Promise<void> => {
    const status = await getProxySettingsService().checkConflictStatus();
    setConflictStatus(status);
  }, []);

  const clearError = useCallback((): void => {
    setError(null);
  }, []);

  return {
    globalProxy,
    containerStore,
    conflictStatus,
    loading,
    saving,
    warning,
    error,
    saveGlobalProxy,
    setGlobalProxyEnabled,
    resetGlobalProxy,
    saveContainerProxy,
    removeContainerProxy,
    refreshConflicts,
    clearError,
  };
}
