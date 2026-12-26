import { getErrorMessage, PwnTabError } from '../errors';
import {
  isContentScriptSender,
  isExtensionPageSender,
  MESSAGE_TYPE_POSTMESSAGE_CAPTURE,
  MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS,
  MESSAGE_TYPE_POSTMESSAGE_GET_STATE,
  MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG,
  MESSAGE_TYPE_TOOLBOX_EXECUTE,
  MESSAGE_TYPE_TOOLBOX_LIST_TABS,
  parseExtensionMessage,
  type MessageResponse,
  type TrustedMessageSender,
} from '../messaging/messages';
import type { PostMessageService } from './postmessage-service';
import type { ToolboxService } from './toolbox-service';

export type MessageRouterDependencies = {
  readonly extensionId: string;
  readonly extensionOrigin: string;
  readonly postMessageService: PostMessageService;
  readonly toolboxService: ToolboxService;
};

export type MessageRouter = {
  handleMessage(
    rawMessage: unknown,
    sender: TrustedMessageSender,
  ): Promise<MessageResponse<unknown>>;
};

/**
 * Enforces strict sender isolation between untrusted content scripts and privileged
 * extension UI pages before dispatching validated messages.
 */
export function createMessageRouter(deps: MessageRouterDependencies): MessageRouter {
  return {
    async handleMessage(
      rawMessage: unknown,
      sender: TrustedMessageSender,
    ): Promise<MessageResponse<unknown>> {
      const parsed = parseExtensionMessage(rawMessage);
      if (!parsed.ok) {
        return {
          ok: false,
          code: 'MESSAGE_VALIDATION_FAILED',
          error: parsed.error,
        };
      }

      const { message } = parsed;

      try {
        if (message.type === MESSAGE_TYPE_POSTMESSAGE_CAPTURE) {
          const verified = isContentScriptSender(sender, deps.extensionId);
          if (!verified.ok) {
            return {
              ok: false,
              code: 'MESSAGE_UNAUTHORIZED',
              error: verified.reason,
            };
          }
          const recorded = await deps.postMessageService.recordCapture(
            {
              tabId: verified.tabId,
              frameId: verified.frameId,
              cookieStoreId: verified.cookieStoreId,
            },
            message.payload,
          );
          return {
            ok: true,
            data: { recorded: recorded !== null },
          };
        }

        // All remaining operations are privileged and restricted to PwnTab extension pages.
        if (!isExtensionPageSender(sender, deps.extensionId, deps.extensionOrigin)) {
          return {
            ok: false,
            code: 'MESSAGE_UNAUTHORIZED',
            error: 'Privileged operation is restricted to PwnTab extension pages.',
          };
        }

        switch (message.type) {
          case MESSAGE_TYPE_POSTMESSAGE_GET_STATE: {
            const state = await deps.postMessageService.getState();
            return { ok: true, data: state };
          }
          case MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG: {
            const saved = await deps.postMessageService.setConfig(message.payload);
            return { ok: true, data: saved };
          }
          case MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS: {
            const cleared = await deps.postMessageService.clearLogs();
            return { ok: true, data: cleared };
          }
          case MESSAGE_TYPE_TOOLBOX_LIST_TABS: {
            const tabs = await deps.toolboxService.listTargetTabs();
            return { ok: true, data: tabs };
          }
          case MESSAGE_TYPE_TOOLBOX_EXECUTE: {
            const report = await deps.toolboxService.execute(message.payload);
            return { ok: true, data: report };
          }
        }
      } catch (error) {
        if (error instanceof PwnTabError) {
          return {
            ok: false,
            code: error.code,
            error: error.message,
          };
        }
        return {
          ok: false,
          code: 'RUNTIME_ERROR',
          error: getErrorMessage(error),
        };
      }
    },
  };
}
