import type { ToolboxExecutionWorld } from '../domain/toolbox';
import { getErrorMessage, PwnTabError } from '../errors';

export type RegisterContentScriptOptions = {
  readonly id: string;
  readonly js: readonly string[];
  readonly matches: readonly string[];
  readonly allFrames: boolean;
  readonly runAt: 'document_start' | 'document_end' | 'document_idle';
  readonly world: 'ISOLATED' | 'MAIN';
  readonly persistAcrossSessions: boolean;
};

export type ExecuteFunctionOptions = {
  readonly tabId: number;
  readonly allFrames: boolean;
  readonly world: ToolboxExecutionWorld;
  readonly func: (...args: unknown[]) => unknown;
  readonly args?: readonly unknown[];
};

export type ScriptFrameInjectionResult = {
  readonly frameId: number;
  readonly result?: unknown;
  readonly error?: string;
};

/**
 * Adapter isolating Firefox MV3 `browser.scripting` calls.
 *
 * Never executes arbitrary strings (`eval`, `new Function`, or remote code).
 * All JS Toolbox executions pass static, self-contained functions via `func` + JSON-serializable `args`.
 */
export type ScriptingAdapter = {
  isAvailable(): boolean;
  getRegisteredScriptIds(ids?: readonly string[]): Promise<readonly string[]>;
  registerContentScript(options: RegisterContentScriptOptions): Promise<void>;
  unregisterContentScript(id: string): Promise<void>;
  executeFunction(options: ExecuteFunctionOptions): Promise<readonly ScriptFrameInjectionResult[]>;
};

export function createFirefoxScriptingAdapter(): ScriptingAdapter {
  const available = (): boolean => typeof browser.scripting !== 'undefined';

  return {
    isAvailable: available,

    async getRegisteredScriptIds(ids?: readonly string[]): Promise<readonly string[]> {
      if (!available()) {
        return [];
      }
      try {
        const scripts = await browser.scripting.getRegisteredContentScripts(
          ids !== undefined ? { ids: [...ids] } : undefined,
        );
        return scripts.map((script) => script.id);
      } catch (error) {
        throw new PwnTabError(
          'POSTMESSAGE_OPERATION_FAILED',
          `Could not inspect registered content scripts: ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async registerContentScript(options: RegisterContentScriptOptions): Promise<void> {
      if (!available()) {
        throw new PwnTabError(
          'SCRIPTING_UNAVAILABLE',
          'Firefox scripting API is unavailable in this browser context.',
        );
      }
      try {
        await browser.scripting.registerContentScripts([
          {
            id: options.id,
            js: [...options.js],
            matches: [...options.matches],
            allFrames: options.allFrames,
            runAt: options.runAt,
            world: options.world,
            persistAcrossSessions: options.persistAcrossSessions,
          },
        ]);
      } catch (error) {
        throw new PwnTabError(
          'POSTMESSAGE_OPERATION_FAILED',
          `Could not register content script: ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async unregisterContentScript(id: string): Promise<void> {
      if (!available()) {
        return;
      }
      try {
        const existing = await browser.scripting.getRegisteredContentScripts({ ids: [id] });
        if (existing.length === 0) {
          return;
        }
        await browser.scripting.unregisterContentScripts({ ids: [id] });
      } catch (error) {
        throw new PwnTabError(
          'POSTMESSAGE_OPERATION_FAILED',
          `Could not unregister content script: ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async executeFunction(
      options: ExecuteFunctionOptions,
    ): Promise<readonly ScriptFrameInjectionResult[]> {
      if (!available()) {
        throw new PwnTabError(
          'SCRIPTING_UNAVAILABLE',
          'Firefox scripting API is unavailable in this browser context.',
        );
      }

      try {
        const injection = {
          target: {
            tabId: options.tabId,
            allFrames: options.allFrames,
          },
          world: options.world,
          func: options.func,
          ...(options.args !== undefined ? { args: [...options.args] } : {}),
        } as browser.scripting.ScriptInjection<unknown[], unknown>;

        const results = await browser.scripting.executeScript(injection);
        return results.map((item) => {
          const maybeError = (item as { error?: unknown }).error;
          if (maybeError !== undefined) {
            return {
              frameId: item.frameId,
              error: getErrorMessage(maybeError),
            };
          }
          return {
            frameId: item.frameId,
            result: item.result,
          };
        });
      } catch (error) {
        throw new PwnTabError(
          'SCRIPTING_EXECUTION_FAILED',
          `Script execution failed: ${getErrorMessage(error)}`,
          error,
        );
      }
    },
  };
}
