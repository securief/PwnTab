import { useCallback, useEffect, useState } from 'preact/hooks';
import { MAX_TOOLBOX_HISTORY_ENTRIES } from '../../../lib/constants';
import type {
  ToolboxExecutionReport,
  ToolboxExecutionRequest,
  ToolboxTargetTab,
} from '../../../lib/domain/toolbox';
import { getErrorMessage } from '../../../lib/errors';
import {
  MESSAGE_TYPE_TOOLBOX_EXECUTE,
  MESSAGE_TYPE_TOOLBOX_LIST_TABS,
  sendExtensionMessage,
} from '../../../lib/messaging/messages';

export type UseToolboxState = {
  readonly tabs: readonly ToolboxTargetTab[];
  readonly history: readonly ToolboxExecutionReport[];
  readonly loadingTabs: boolean;
  readonly executing: boolean;
  readonly error: string | null;
  readonly refreshTabs: () => Promise<void>;
  readonly executeTool: (
    request: ToolboxExecutionRequest,
  ) => Promise<ToolboxExecutionReport | null>;
  readonly clearHistory: () => void;
};

export function useToolbox(): UseToolboxState {
  const [tabs, setTabs] = useState<readonly ToolboxTargetTab[]>([]);
  const [history, setHistory] = useState<readonly ToolboxExecutionReport[]>([]);
  const [loadingTabs, setLoadingTabs] = useState(true);
  const [executing, setExecuting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshTabs = useCallback(async (): Promise<void> => {
    setLoadingTabs(true);
    try {
      const response = await sendExtensionMessage<readonly ToolboxTargetTab[]>({
        type: MESSAGE_TYPE_TOOLBOX_LIST_TABS,
      });
      if (!response.ok) {
        setError(response.error);
        return;
      }
      setTabs(response.data);
      setError(null);
    } catch (loadError: unknown) {
      setError(getErrorMessage(loadError));
    } finally {
      setLoadingTabs(false);
    }
  }, []);

  useEffect(() => {
    void refreshTabs();
  }, [refreshTabs]);

  const executeTool = useCallback(
    async (request: ToolboxExecutionRequest): Promise<ToolboxExecutionReport | null> => {
      setExecuting(true);
      setError(null);
      try {
        const response = await sendExtensionMessage<ToolboxExecutionReport>({
          type: MESSAGE_TYPE_TOOLBOX_EXECUTE,
          payload: request,
        });
        if (!response.ok) {
          setError(response.error);
          return null;
        }
        setHistory((prev) => [response.data, ...prev].slice(0, MAX_TOOLBOX_HISTORY_ENTRIES));
        return response.data;
      } catch (execError: unknown) {
        setError(getErrorMessage(execError));
        return null;
      } finally {
        setExecuting(false);
      }
    },
    [],
  );

  const clearHistory = useCallback((): void => {
    setHistory([]);
  }, []);

  return {
    tabs,
    history,
    loadingTabs,
    executing,
    error,
    refreshTabs,
    executeTool,
    clearHistory,
  };
}
