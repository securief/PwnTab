import { describe, expect, it, vi } from 'vitest';
import {
  createDefaultPostMessageConfig,
  createEmptyPostMessageLogStore,
} from '@/lib/domain/postmessage';
import {
  MESSAGE_TYPE_POSTMESSAGE_CAPTURE,
  MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS,
  MESSAGE_TYPE_POSTMESSAGE_GET_STATE,
  MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG,
  MESSAGE_TYPE_TOOLBOX_EXECUTE,
  MESSAGE_TYPE_TOOLBOX_LIST_TABS,
} from '@/lib/messaging/messages';
import { createMessageRouter } from '@/lib/services/message-router';
import type { PostMessageService } from '@/lib/services/postmessage-service';
import type { ToolboxService } from '@/lib/services/toolbox-service';

const EXTENSION_ID = 'pwntab@pwntab.local';
const EXTENSION_ORIGIN = 'moz-extension://test-uuid/';

function createMocks() {
  const getState = vi.fn().mockResolvedValue({
    config: createDefaultPostMessageConfig(1),
    store: createEmptyPostMessageLogStore(1),
  });
  const setConfig = vi.fn().mockImplementation((cfg) => Promise.resolve(cfg));
  const recordCapture = vi.fn().mockResolvedValue(null);
  const clearLogs = vi.fn().mockResolvedValue(createEmptyPostMessageLogStore(2));

  const postMessageService: PostMessageService = {
    start: vi.fn(),
    getState,
    setConfig,
    recordCapture,
    clearLogs,
    syncRegistration: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn(),
  };

  const listTargetTabs = vi.fn().mockResolvedValue([]);
  const execute = vi.fn().mockResolvedValue({
    id: 'r1',
    toolId: 'page-context',
    toolName: 'Page Context Snapshot',
    tabId: 10,
    tabOrigin: 'https://example.com',
    cookieStoreId: 'firefox-default',
    world: 'ISOLATED',
    allFrames: false,
    riskLevel: 'read-only',
    durationMs: 2,
    executedAt: 100,
    frames: [],
  });

  const toolboxService: ToolboxService = {
    listTargetTabs,
    execute,
  };

  const router = createMessageRouter({
    extensionId: EXTENSION_ID,
    extensionOrigin: EXTENSION_ORIGIN,
    postMessageService,
    toolboxService,
  });

  return { router, getState, setConfig, recordCapture, clearLogs, listTargetTabs, execute };
}

const sampleCapturePayload = {
  origin: 'https://sender.example',
  destinationOrigin: 'https://receiver.example',
  destinationUrl: 'https://receiver.example/page',
  sourceRelation: 'parent' as const,
  isTopFrame: false,
  dataType: 'string',
  payloadPreview: 'hello',
  payloadTruncated: false,
  timestamp: 1000,
};

describe('createMessageRouter sender isolation', () => {
  it('allows validated capture messages from HTTP/HTTPS content scripts', async () => {
    const { router, recordCapture } = createMocks();
    const res = await router.handleMessage(
      { type: MESSAGE_TYPE_POSTMESSAGE_CAPTURE, payload: sampleCapturePayload },
      {
        id: EXTENSION_ID,
        frameId: 2,
        url: 'https://receiver.example/page',
        tab: { id: 7, cookieStoreId: 'firefox-container-3' },
      },
    );

    expect(res.ok).toBe(true);
    expect(recordCapture).toHaveBeenCalledWith(
      { tabId: 7, frameId: 2, cookieStoreId: 'firefox-container-3' },
      sampleCapturePayload,
    );
  });

  it('rejects capture messages from non-extension IDs or non-HTTP(S) schemes', async () => {
    const { router, recordCapture } = createMocks();

    const wrongId = await router.handleMessage(
      { type: MESSAGE_TYPE_POSTMESSAGE_CAPTURE, payload: sampleCapturePayload },
      {
        id: 'other-extension@evil',
        url: 'https://receiver.example/page',
        tab: { id: 1 },
      },
    );
    expect(wrongId.ok).toBe(false);
    expect(wrongId.ok ? '' : wrongId.code).toBe('MESSAGE_UNAUTHORIZED');

    const badScheme = await router.handleMessage(
      { type: MESSAGE_TYPE_POSTMESSAGE_CAPTURE, payload: sampleCapturePayload },
      {
        id: EXTENSION_ID,
        url: 'about:blank',
        tab: { id: 1 },
      },
    );
    expect(badScheme.ok).toBe(false);
    expect(badScheme.ok ? '' : badScheme.code).toBe('MESSAGE_UNAUTHORIZED');
    expect(recordCapture).not.toHaveBeenCalled();
  });

  it('blocks content scripts from invoking privileged background operations', async () => {
    const { router, getState, setConfig, clearLogs, listTargetTabs, execute } = createMocks();
    const contentSender = {
      id: EXTENSION_ID,
      url: 'https://attacker.example/',
      tab: { id: 9, cookieStoreId: 'firefox-default' },
    };

    const privilegedMessages = [
      { type: MESSAGE_TYPE_POSTMESSAGE_GET_STATE },
      { type: MESSAGE_TYPE_POSTMESSAGE_CLEAR_LOGS },
      {
        type: MESSAGE_TYPE_POSTMESSAGE_SET_CONFIG,
        payload: createDefaultPostMessageConfig(1),
      },
      { type: MESSAGE_TYPE_TOOLBOX_LIST_TABS },
      {
        type: MESSAGE_TYPE_TOOLBOX_EXECUTE,
        payload: {
          tabId: 9,
          toolId: 'page-context',
          world: 'ISOLATED',
          allFrames: false,
          params: {},
          confirmed: true,
        },
      },
    ];

    for (const msg of privilegedMessages) {
      const res = await router.handleMessage(msg, contentSender);
      expect(res.ok).toBe(false);
      expect(res.ok ? '' : res.code).toBe('MESSAGE_UNAUTHORIZED');
    }

    expect(getState).not.toHaveBeenCalled();
    expect(clearLogs).not.toHaveBeenCalled();
    expect(setConfig).not.toHaveBeenCalled();
    expect(listTargetTabs).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it('allows privileged operations only from PwnTab extension pages', async () => {
    const { router, getState, listTargetTabs } = createMocks();
    const optionsSender = {
      id: EXTENSION_ID,
      url: `${EXTENSION_ORIGIN}options.html`,
    };

    const stateRes = await router.handleMessage(
      { type: MESSAGE_TYPE_POSTMESSAGE_GET_STATE },
      optionsSender,
    );
    expect(stateRes.ok).toBe(true);
    expect(getState).toHaveBeenCalledOnce();

    const tabsRes = await router.handleMessage(
      { type: MESSAGE_TYPE_TOOLBOX_LIST_TABS },
      optionsSender,
    );
    expect(tabsRes.ok).toBe(true);
    expect(listTargetTabs).toHaveBeenCalledOnce();
  });

  it('rejects malformed message payloads with MESSAGE_VALIDATION_FAILED', async () => {
    const { router } = createMocks();
    const res = await router.handleMessage(
      { type: 'pwntab:unknown' },
      { id: EXTENSION_ID, url: `${EXTENSION_ORIGIN}options.html` },
    );
    expect(res.ok).toBe(false);
    expect(res.ok ? '' : res.code).toBe('MESSAGE_VALIDATION_FAILED');
  });
});
