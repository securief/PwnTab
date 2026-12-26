import { useCallback, useEffect, useState } from 'preact/hooks';
import { createFirefoxLocalStorageAdapter } from '../../../lib/browser/storage';
import {
  createDefaultPostMessageConfig,
  createEmptyPostMessageLogStore,
  type PostMessageLogStore,
  type PostMessageLoggerConfig,
} from '../../../lib/domain/postmessage';
import { getErrorMessage } from '../../../lib/errors';
import {
  MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS,
  MESSAGE_TYPE_POSTMESSAGE_GET_STATE,
  MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG,
  sendExtensionMessage,
  type PostMessageStateSnapshot,
} from '../../../lib/messaging/messages';
import {
  createPostMessageConfigRepository,
  createPostMessageLogRepository,
} from '../../../lib/storage/postmessage-repository';

export type UsePostMessageLoggerState = {
  readonly config: PostMessageLoggerConfig;
  readonly store: PostMessageLogStore;
  readonly loading: boolean;
  readonly saving: boolean;
  readonly error: string | null;
  readonly refresh: () => Promise<void>;
  readonly updateConfig: (next: PostMessageLoggerConfig) => Promise<void>;
  readonly clearLogs: () => Promise<void>;
};

export function usePostMessageLogger(): UsePostMessageLoggerState {
  const [config, setConfig] = useState<PostMessageLoggerConfig>(() =>
    createDefaultPostMessageConfig(),
  );
  const [store, setStore] = useState<PostMessageLogStore>(() => createEmptyPostMessageLogStore());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (): Promise<void> => {
    try {
      const response = await sendExtensionMessage<PostMessageStateSnapshot>({
        type: MESSAGE_TYPE_POSTMESSAGE_GET_STATE,
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setConfig(response.data.config);
      setStore(response.data.store);
      setError(null);
    } catch (loadError: unknown) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();

    const storage = createFirefoxLocalStorageAdapter();
    const configRepo = createPostMessageConfigRepository(storage);
    const logRepo = createPostMessageLogRepository(storage);

    const unsubConfig = configRepo.subscribe((nextConfig) => {
      setConfig(nextConfig);
    });
    const unsubLogs = logRepo.subscribe((nextStore) => {
      setStore(nextStore);
    });

    return () => {
      unsubConfig();
      unsubLogs();
    };
  }, [refresh]);

  const updateConfig = useCallback(
    async (next: PostMessageLoggerConfig): Promise<void> => {
      setSaving(true);
      setError(null);
      try {
        const response = await sendExtensionMessage<PostMessageLoggerConfig>({
          type: MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG,
          payload: next,
        });
        if (!response.ok) {
          setError(response.error);
          return;
        }
        setConfig(response.data);
        // Reload state so any trimmed entries reflect immediately.
        await refresh();
      } catch (saveError: unknown) {
        setError(getErrorMessage(saveError));
      } finally {
        setSaving(false);
      }
    },
    [refresh],
  );

  const clearLogs = useCallback(async (): Promise<void> => {
    setSaving(true);
    setError(null);
    try {
      const response = await sendExtensionMessage<PostMessageLogStore>({
        type: MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS,
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setStore(response.data);
    } catch (clearError: unknown) {
      setError(getErrorMessage(clearError));
    } finally {
      setSaving(false);
    }
  }, []);

  return {
    config,
    store,
    loading,
    saving,
    error,
    refresh,
    updateConfig,
    clearLogs,
  };
}
