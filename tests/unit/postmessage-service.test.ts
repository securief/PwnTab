import { describe, expect, it, vi } from 'vitest';
import type { HostPermissionsAdapter } from '@/lib/browser/permissions';
import type { ScriptingAdapter } from '@/lib/browser/scripting';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import { POSTMESSAGE_CONTENT_SCRIPT_ID } from '@/lib/constants';
import { createDefaultPostMessageConfig } from '@/lib/domain/postmessage';
import { createPostMessageService } from '@/lib/services/postmessage-service';
import {
  createPostMessageConfigRepository,
  createPostMessageLogRepository,
} from '@/lib/storage/postmessage-repository';

function createMemoryStorage(): LocalStorageAdapter {
  const data = new Map<string, unknown>();
  return {
    get: (key) => Promise.resolve(data.get(key)),
    set: (key, value) => {
      data.set(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      data.delete(key);
      return Promise.resolve();
    },
    onChange: () => () => undefined,
  };
}

function createMockScripting() {
  const registerContentScript = vi.fn().mockResolvedValue(undefined);
  const unregisterContentScript = vi.fn().mockResolvedValue(undefined);
  const scripting: ScriptingAdapter = {
    isAvailable: vi.fn(() => true),
    getRegisteredScriptIds: vi.fn().mockResolvedValue([]),
    registerContentScript,
    unregisterContentScript,
    executeFunction: vi.fn().mockResolvedValue([]),
  };
  return { scripting, registerContentScript, unregisterContentScript };
}

function createMockPermissions(granted: boolean): HostPermissionsAdapter {
  return {
    check: vi.fn().mockResolvedValue(granted),
    request: vi.fn().mockResolvedValue(granted),
    subscribe: vi.fn(() => () => undefined),
  };
}

describe('createPostMessageService', () => {
  it('stays unregistered when disabled and registers ISOLATED script when enabled with permission', async () => {
    const storage = createMemoryStorage();
    const { scripting, registerContentScript, unregisterContentScript } = createMockScripting();
    const permissions = createMockPermissions(true);
    const service = createPostMessageService(
      createPostMessageConfigRepository(storage, () => 100),
      createPostMessageLogRepository(storage, () => 100),
      scripting,
      permissions,
      () => 100,
    );

    await service.syncRegistration();
    expect(registerContentScript).not.toHaveBeenCalled();

    await service.setConfig({
      ...createDefaultPostMessageConfig(100),
      enabled: true,
      captureAllFrames: false,
    });

    expect(unregisterContentScript).toHaveBeenCalledWith(POSTMESSAGE_CONTENT_SCRIPT_ID);
    expect(registerContentScript).toHaveBeenCalledWith(
      expect.objectContaining({
        id: POSTMESSAGE_CONTENT_SCRIPT_ID,
        world: 'ISOLATED',
        allFrames: false,
        persistAcrossSessions: false,
      }),
    );

    service.dispose();
  });

  it('does not register content script when HTTP/HTTPS host permissions are missing', async () => {
    const storage = createMemoryStorage();
    const { scripting, registerContentScript } = createMockScripting();
    const permissions = createMockPermissions(false);
    const service = createPostMessageService(
      createPostMessageConfigRepository(storage, () => 100),
      createPostMessageLogRepository(storage, () => 100),
      scripting,
      permissions,
      () => 100,
    );

    await service.setConfig({
      ...createDefaultPostMessageConfig(100),
      enabled: true,
    });

    expect(registerContentScript).not.toHaveBeenCalled();
    service.dispose();
  });

  it('ignores captures while disabled, clips payloads, and trims on lowered maxEntries', async () => {
    const storage = createMemoryStorage();
    const { scripting } = createMockScripting();
    const service = createPostMessageService(
      createPostMessageConfigRepository(storage, () => 100),
      createPostMessageLogRepository(storage, () => 100),
      scripting,
      createMockPermissions(true),
      () => 100,
    );

    const basePayload = {
      origin: 'https://a.example',
      destinationOrigin: 'https://b.example',
      destinationUrl: 'https://b.example/x#frag',
      sourceRelation: 'parent' as const,
      isTopFrame: false,
      dataType: 'string',
      payloadPreview: 'x'.repeat(600),
      payloadTruncated: false,
      timestamp: 1000,
    };

    const ignored = await service.recordCapture(
      { tabId: 1, frameId: 0, cookieStoreId: 'firefox-default' },
      basePayload,
    );
    expect(ignored).toBeNull();

    await service.setConfig({
      ...createDefaultPostMessageConfig(100),
      enabled: true,
      maxEntries: 12,
      maxPayloadChars: 256,
    });

    for (let i = 0; i < 12; i += 1) {
      const recorded = await service.recordCapture(
        { tabId: 1, frameId: 0, cookieStoreId: 'firefox-container-1' },
        basePayload,
      );
      expect(recorded).not.toBeNull();
      expect(recorded?.payloadTruncated).toBe(true);
      expect(recorded?.destinationUrl).toBe('https://b.example/x');
    }

    await service.setConfig({
      ...createDefaultPostMessageConfig(200),
      enabled: true,
      maxEntries: 10,
      maxPayloadChars: 256,
    });

    const state = await service.getState();
    expect(state.store.entries.length).toBe(10);
    expect(state.store.droppedCount).toBe(2);

    const cleared = await service.clearLogs();
    expect(cleared.entries).toEqual([]);
    expect(cleared.droppedCount).toBe(0);
    service.dispose();
  });
});
