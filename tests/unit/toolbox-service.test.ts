import { describe, expect, it, vi } from 'vitest';
import type { HostPermissionsAdapter } from '@/lib/browser/permissions';
import type { ScriptingAdapter } from '@/lib/browser/scripting';
import type { TabsAdapter } from '@/lib/browser/tabs';
import { evaluateTabScriptability } from '@/lib/domain/toolbox';
import { createToolboxService } from '@/lib/services/toolbox-service';
import { validateToolboxExecutionRequest } from '@/lib/validation/toolbox-schema';

function createMocks(options?: {
  tabUrl?: string;
  hostGranted?: boolean;
  scriptingAvailable?: boolean;
}) {
  const tabs: TabsAdapter = {
    create: vi.fn().mockResolvedValue({ id: 1 }),
    query: vi.fn().mockResolvedValue([
      {
        id: 1,
        title: 'Target App',
        url: 'https://target.example/home',
        cookieStoreId: 'firefox-container-1',
        active: true,
      },
      {
        id: 2,
        title: 'Add-ons',
        url: 'https://addons.mozilla.org/en-US/firefox/',
        cookieStoreId: 'firefox-default',
        active: false,
      },
    ]),
    get: vi.fn().mockResolvedValue(
      options?.tabUrl === undefined
        ? {
            id: 1,
            title: 'Target App',
            url: 'https://target.example/home',
            cookieStoreId: 'firefox-container-1',
            active: true,
          }
        : {
            id: 1,
            title: 'Tab',
            url: options.tabUrl,
            cookieStoreId: 'firefox-default',
            active: true,
          },
    ),
  };

  const executeFunction = vi.fn().mockResolvedValue([
    { frameId: 0, result: { ok: true, count: 3 } },
    { frameId: 4, error: 'Cross-origin frame inaccessible' },
  ]);

  const scripting: ScriptingAdapter = {
    isAvailable: vi.fn(() => options?.scriptingAvailable ?? true),
    getRegisteredScriptIds: vi.fn().mockResolvedValue([]),
    registerContentScript: vi.fn().mockResolvedValue(undefined),
    unregisterContentScript: vi.fn().mockResolvedValue(undefined),
    executeFunction,
  };

  const hostPermissions: HostPermissionsAdapter = {
    check: vi.fn().mockResolvedValue(options?.hostGranted ?? true),
    request: vi.fn().mockResolvedValue(options?.hostGranted ?? true),
    subscribe: vi.fn(() => () => undefined),
  };

  return {
    tabs,
    scripting,
    executeFunction,
    hostPermissions,
    service: createToolboxService(tabs, scripting, hostPermissions, () => 1000),
  };
}

describe('JS Toolbox validation & service boundaries', () => {
  it('classifies eligible HTTP/HTTPS tabs vs restricted Firefox schemes and hosts', () => {
    expect(evaluateTabScriptability('https://target.example/a').eligible).toBe(true);
    expect(evaluateTabScriptability('http://127.0.0.1:8080/').eligible).toBe(true);
    expect(evaluateTabScriptability('about:debugging').eligible).toBe(false);
    expect(evaluateTabScriptability('moz-extension://abc/options.html').eligible).toBe(false);
    expect(evaluateTabScriptability('file:///etc/passwd').eligible).toBe(false);
    expect(evaluateTabScriptability('https://addons.mozilla.org/en-US/').eligible).toBe(false);
    expect(evaluateTabScriptability('https://accounts.firefox.com/').eligible).toBe(false);
    expect(evaluateTabScriptability(undefined).eligible).toBe(false);
  });

  it('requires explicit confirmation and enforces allowed execution worlds', () => {
    const unconfirmed = validateToolboxExecutionRequest({
      tabId: 1,
      toolId: 'page-context',
      world: 'ISOLATED',
      allFrames: false,
      params: {},
      confirmed: false,
    });
    expect(unconfirmed.ok).toBe(false);

    const wrongWorld = validateToolboxExecutionRequest({
      tabId: 1,
      toolId: 'window-globals',
      world: 'ISOLATED',
      allFrames: false,
      params: {},
      confirmed: true,
    });
    expect(wrongWorld.ok).toBe(false);

    const badJson = validateToolboxExecutionRequest({
      tabId: 1,
      toolId: 'send-postmessage',
      world: 'MAIN',
      allFrames: false,
      params: { targetOrigin: 'https://target.example', payloadJson: '{bad' },
      confirmed: true,
    });
    expect(badJson.ok).toBe(false);

    const badOrigin = validateToolboxExecutionRequest({
      tabId: 1,
      toolId: 'send-postmessage',
      world: 'MAIN',
      allFrames: false,
      params: { targetOrigin: 'javascript:alert(1)', payloadJson: '{}' },
      confirmed: true,
    });
    expect(badOrigin.ok).toBe(false);
  });

  it('executes confirmed static tool functions and reports per-frame errors', async () => {
    const { service, executeFunction } = createMocks();
    const report = await service.execute({
      tabId: 1,
      toolId: 'page-context',
      world: 'ISOLATED',
      allFrames: true,
      params: {},
      confirmed: true,
    });

    expect(executeFunction).toHaveBeenCalledOnce();
    expect(report.tabOrigin).toBe('https://target.example');
    expect(report.cookieStoreId).toBe('firefox-container-1');
    expect(report.frames).toHaveLength(2);
    expect(report.frames[0]?.ok).toBe(true);
    expect(report.frames[1]?.ok).toBe(false);
    expect(report.frames[1]?.error).toContain('Cross-origin');
  });

  it('blocks execution when host permissions are missing or target tab is restricted', async () => {
    const noHost = createMocks({ hostGranted: false });
    await expect(
      noHost.service.execute({
        tabId: 1,
        toolId: 'page-context',
        world: 'ISOLATED',
        allFrames: false,
        params: {},
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: 'SCRIPTING_TARGET_RESTRICTED' });

    const restricted = createMocks({ tabUrl: 'https://addons.mozilla.org/' });
    await expect(
      restricted.service.execute({
        tabId: 1,
        toolId: 'page-context',
        world: 'ISOLATED',
        allFrames: false,
        params: {},
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: 'SCRIPTING_TARGET_RESTRICTED' });

    const unavailable = createMocks({ scriptingAvailable: false });
    await expect(
      unavailable.service.execute({
        tabId: 1,
        toolId: 'page-context',
        world: 'ISOLATED',
        allFrames: false,
        params: {},
        confirmed: true,
      }),
    ).rejects.toMatchObject({ code: 'SCRIPTING_UNAVAILABLE' });
  });

  it('lists target tabs with eligibility flags', async () => {
    const { service } = createMocks();
    const list = await service.listTargetTabs();
    expect(list).toHaveLength(2);
    expect(list[0]?.eligible).toBe(true);
    expect(list[1]?.eligible).toBe(false);
  });
});
