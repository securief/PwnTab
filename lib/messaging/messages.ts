import { z } from '../validation/zod';
import type {
  PostMessageCapturePayload,
  PostMessageLogStore,
  PostMessageLoggerConfig,
} from '../domain/postmessage';
import type {
  ToolboxExecutionReport,
  ToolboxExecutionRequest,
  ToolboxTargetTab,
} from '../domain/toolbox';
import {
  postMessageCapturePayloadSchema,
  postMessageLoggerConfigSchema,
} from '../validation/postmessage-schema';
import { toolboxExecutionRequestSchema } from '../validation/toolbox-schema';

export const MESSAGE_TYPE_POSTMESSAGE_CAPTURE = 'pwntab:postmessage:capture' as const;
export const MESSAGE_TYPE_POSTMESSAGE_GET_STATE = 'pwntab:postmessage:get-state' as const;
export const MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG = 'pwntab:postmessage:set-config' as const;
export const MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS = 'pwntab:postmessage:clear-logs' as const;
export const MESSAGE_TYPE_TOOLBOX_LIST_TABS = 'pwntab:toolbox:list-tabs' as const;
export const MESSAGE_TYPE_TOOLBOX_EXECUTE = 'pwntab:toolbox:execute' as const;

export type ExtensionMessage =
  | {
      readonly type: typeof MESSAGE_TYPE_POSTMESSAGE_CAPTURE;
      readonly payload: PostMessageCapturePayload;
    }
  | {
      readonly type: typeof MESSAGE_TYPE_POSTMESSAGE_GET_STATE;
    }
  | {
      readonly type: typeof MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG;
      readonly payload: PostMessageLoggerConfig;
    }
  | {
      readonly type: typeof MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS;
    }
  | {
      readonly type: typeof MESSAGE_TYPE_TOOLBOX_LIST_TABS;
    }
  | {
      readonly type: typeof MESSAGE_TYPE_TOOLBOX_EXECUTE;
      readonly payload: ToolboxExecutionRequest;
    };

export type MessageResponse<T> =
  | { readonly ok: true; readonly data: T }
  | { readonly ok: false; readonly error: string; readonly code?: string };

export type PostMessageStateSnapshot = {
  readonly config: PostMessageLoggerConfig;
  readonly store: PostMessageLogStore;
};

export type TrustedMessageSender = {
  readonly id?: string;
  readonly url?: string;
  readonly frameId?: number;
  readonly tab?: {
    readonly id?: number;
    readonly cookieStoreId?: string;
    readonly url?: string;
  };
};

const extensionMessageSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal(MESSAGE_TYPE_POSTMESSAGE_CAPTURE),
      payload: postMessageCapturePayloadSchema,
    })
    .strict(),
  z.object({ type: z.literal(MESSAGE_TYPE_POSTMESSAGE_GET_STATE) }).strict(),
  z
    .object({
      type: z.literal(MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG),
      payload: postMessageLoggerConfigSchema,
    })
    .strict(),
  z.object({ type: z.literal(MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS) }).strict(),
  z.object({ type: z.literal(MESSAGE_TYPE_TOOLBOX_LIST_TABS) }).strict(),
  z
    .object({
      type: z.literal(MESSAGE_TYPE_TOOLBOX_EXECUTE),
      payload: toolboxExecutionRequestSchema,
    })
    .strict(),
]);

export function parseExtensionMessage(
  raw: unknown,
):
  | { readonly ok: true; readonly message: ExtensionMessage }
  | { readonly ok: false; readonly error: string } {
  const result = extensionMessageSchema.safeParse(raw);
  if (!result.success) {
    return {
      ok: false,
      error: result.error.issues
        .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
        .join('; '),
    };
  }
  return { ok: true, message: result.data };
}

/**
 * Verifies a message came from an extension page owned by this extension (options/popup),
 * NOT from a content script or external extension.
 */
export function isExtensionPageSender(
  sender: TrustedMessageSender,
  extensionId: string,
  extensionOrigin: string,
): boolean {
  if (sender.id !== extensionId) {
    return false;
  }
  if (sender.tab !== undefined) {
    return false;
  }
  if (sender.url === undefined) {
    return false;
  }
  return sender.url.startsWith(extensionOrigin);
}

/**
 * Verifies a capture message came from a content script injected by this extension
 * into a real HTTP/HTTPS tab.
 */
export function isContentScriptSender(
  sender: TrustedMessageSender,
  extensionId: string,
):
  | {
      readonly ok: true;
      readonly tabId: number;
      readonly frameId: number;
      readonly cookieStoreId: string;
    }
  | { readonly ok: false; readonly reason: string } {
  if (sender.id !== extensionId) {
    return { ok: false, reason: 'Unexpected sender extension ID.' };
  }
  if (sender.tab?.id === undefined || sender.tab.id < 0) {
    return { ok: false, reason: 'Capture message must originate from a browser tab.' };
  }
  const sourceUrl = sender.url ?? sender.tab.url;
  if (sourceUrl === undefined) {
    return { ok: false, reason: 'Missing sender URL.' };
  }
  let protocol: string;
  try {
    protocol = new URL(sourceUrl).protocol;
  } catch {
    return { ok: false, reason: 'Invalid sender URL.' };
  }
  if (protocol !== 'http:' && protocol !== 'https:') {
    return { ok: false, reason: `Unsupported sender scheme "${protocol}".` };
  }

  return {
    ok: true,
    tabId: sender.tab.id,
    frameId: typeof sender.frameId === 'number' && sender.frameId >= 0 ? sender.frameId : 0,
    cookieStoreId:
      typeof sender.tab.cookieStoreId === 'string' && sender.tab.cookieStoreId.length > 0
        ? sender.tab.cookieStoreId
        : 'firefox-default',
  };
}

export async function sendExtensionMessage<T>(
  message: ExtensionMessage,
): Promise<MessageResponse<T>> {
  const response = (await browser.runtime.sendMessage(message)) as MessageResponse<T> | undefined;
  if (response === undefined || typeof response !== 'object' || !('ok' in response)) {
    return { ok: false, error: 'No response from PwnTab background script.' };
  }
  return response;
}

export type PostMessageGetStateResponse = MessageResponse<PostMessageStateSnapshot>;
export type PostMessageSetConfigResponse = MessageResponse<PostMessageLoggerConfig>;
export type PostMessageClearLogsResponse = MessageResponse<PostMessageLogStore>;
export type ToolboxListTabsResponse = MessageResponse<readonly ToolboxTargetTab[]>;
export type ToolboxExecuteResponse = MessageResponse<ToolboxExecutionReport>;
