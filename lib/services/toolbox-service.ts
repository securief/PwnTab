import type { HostPermissionsAdapter } from '../browser/permissions';
import type { ScriptingAdapter } from '../browser/scripting';
import type { TabsAdapter } from '../browser/tabs';
import { MAX_TOOLBOX_RESULT_CHARS } from '../constants';
import {
  evaluateTabScriptability,
  getToolboxToolById,
  type ToolboxExecutionReport,
  type ToolboxExecutionRequest,
  type ToolboxFrameResult,
  type ToolboxTargetTab,
  type ToolboxToolId,
} from '../domain/toolbox';
import { truncateText } from '../domain/postmessage';
import { PwnTabError } from '../errors';
import { validateToolboxExecutionRequest } from '../validation/toolbox-schema';

/**
 * Self-contained functions injected via Firefox MV3 `browser.scripting.executeScript({ func, args })`.
 * Every function must be completely self-contained (no outer closures, no eval, no new Function).
 */
function runPageContext(): Record<string, unknown> {
  return {
    title: document.title,
    url: window.location.href,
    origin: window.location.origin,
    referrer: document.referrer,
    readyState: document.readyState,
    characterSet: document.characterSet,
    isSecureContext: window.isSecureContext,
    isTopFrame: window === window.top,
    frameCount: window.frames.length,
    scriptCount: document.scripts.length,
    formCount: document.forms.length,
    linkCount: document.links.length,
  };
}

function runFormsAndInputs(includeValuesRaw: unknown): Record<string, unknown> {
  const includeValues = includeValuesRaw === true;
  const forms = Array.from(document.forms)
    .slice(0, 50)
    .map((form, index) => ({
      index,
      id: form.id || undefined,
      method: (form.method || 'GET').toUpperCase(),
      action: form.action || '',
      enctype: form.enctype || '',
      inputCount: form.elements.length,
    }));

  const specialInputs = Array.from(
    document.querySelectorAll(
      'input[type="hidden"], input[disabled], input[readonly], textarea[readonly], select[disabled]',
    ),
  )
    .slice(0, 100)
    .map((el) => {
      const input = el as HTMLInputElement;
      const flags: string[] = [];
      if (input.type === 'hidden') flags.push('hidden');
      if (input.disabled) flags.push('disabled');
      if (input.readOnly) flags.push('readonly');
      return {
        tag: el.tagName.toLowerCase(),
        type: input.type || '',
        name: input.name || '',
        id: input.id || '',
        flags,
        valueLength: typeof input.value === 'string' ? input.value.length : 0,
        value: includeValues ? input.value.slice(0, 200) : '[masked]',
      };
    });

  return {
    totalForms: document.forms.length,
    forms,
    specialInputCount: specialInputs.length,
    valuesMasked: !includeValues,
    specialInputs,
  };
}

function runLinksAndEndpoints(filterRaw: unknown): Record<string, unknown> {
  const needle = typeof filterRaw === 'string' ? filterRaw.trim().toLowerCase() : '';
  const match = (value: string): boolean =>
    value.length > 0 && (needle.length === 0 || value.toLowerCase().includes(needle));

  const collect = (selector: string, attr: string): string[] => {
    const seen = new Set<string>();
    const items: string[] = [];
    for (const el of Array.from(document.querySelectorAll(selector))) {
      const raw = el.getAttribute(attr) ?? '';
      if (!match(raw) || seen.has(raw)) {
        continue;
      }
      seen.add(raw);
      items.push(raw);
      if (items.length >= 100) {
        break;
      }
    }
    return items;
  };

  return {
    filter: needle || null,
    links: collect('a[href]', 'href'),
    scripts: collect('script[src]', 'src'),
    iframes: collect('iframe[src]', 'src'),
    forms: collect('form[action]', 'action'),
  };
}

function runStorageKeys(): Record<string, unknown> {
  const readKeys = (storage: Storage): Record<string, unknown> => {
    try {
      const keys = Object.keys(storage)
        .sort()
        .slice(0, 100)
        .map((key) => ({
          key,
          valueLength: (storage.getItem(key) ?? '').length,
        }));
      return {
        accessible: true,
        totalKeys: storage.length,
        keys,
      };
    } catch (error) {
      return {
        accessible: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  return {
    origin: window.location.origin,
    localStorage: readKeys(window.localStorage),
    sessionStorage: readKeys(window.sessionStorage),
  };
}

function runMessagingSurface(): Record<string, unknown> {
  const iframes = Array.from(document.querySelectorAll('iframe'))
    .slice(0, 50)
    .map((frame, index) => ({
      index,
      src: frame.getAttribute('src') ?? '',
      sandbox: frame.getAttribute('sandbox') ?? null,
      allow: frame.getAttribute('allow') ?? null,
    }));

  let hasOpener: boolean;
  try {
    hasOpener = window.opener !== null;
  } catch {
    hasOpener = true;
  }

  let hasInlineOnMessage: boolean;
  try {
    hasInlineOnMessage = typeof window.onmessage === 'function';
  } catch {
    hasInlineOnMessage = false;
  }

  return {
    origin: window.location.origin,
    isTopFrame: window === window.top,
    hasParent: window !== window.parent,
    hasOpener,
    childFrameCount: window.frames.length,
    hasInlineOnMessage,
    iframes,
  };
}

function runWindowGlobals(filterRaw: unknown): Record<string, unknown> {
  const needle = typeof filterRaw === 'string' ? filterRaw.trim().toLowerCase() : '';
  const allKeys = Object.getOwnPropertyNames(window);
  const matched = allKeys
    .filter((key) => needle.length === 0 || key.toLowerCase().includes(needle))
    .slice(0, 200)
    .map((key) => {
      try {
        const val = (window as unknown as Record<string, unknown>)[key];
        return { key, type: typeof val };
      } catch {
        return { key, type: 'inaccessible' };
      }
    });

  return {
    totalOwnProperties: allKeys.length,
    filter: needle || null,
    returnedCount: matched.length,
    globals: matched,
  };
}

function runSelectorQuery(selectorRaw: unknown): Record<string, unknown> {
  const selector = typeof selectorRaw === 'string' ? selectorRaw.trim() : '';
  if (selector.length === 0) {
    return { error: 'Selector is empty.' };
  }
  const nodes = Array.from(document.querySelectorAll(selector));
  const matches = nodes.slice(0, 50).map((el, index) => ({
    index,
    tag: el.tagName.toLowerCase(),
    id: el.id || undefined,
    name: el.getAttribute('name') ?? undefined,
    type: el.getAttribute('type') ?? undefined,
    href: el.getAttribute('href') ?? undefined,
    src: el.getAttribute('src') ?? undefined,
    textPreview: el.textContent.trim().slice(0, 120),
  }));

  return {
    selector,
    totalMatches: nodes.length,
    returnedCount: matches.length,
    matches,
  };
}

function runSendPostMessage(
  targetOriginRaw: unknown,
  payloadJsonRaw: unknown,
): Record<string, unknown> {
  const targetOrigin = typeof targetOriginRaw === 'string' ? targetOriginRaw.trim() : '';
  const payloadJson = typeof payloadJsonRaw === 'string' ? payloadJsonRaw : '';
  const parsed: unknown = JSON.parse(payloadJson);
  window.postMessage(parsed, targetOrigin);
  return {
    sent: true,
    targetOrigin,
    senderOrigin: window.location.origin,
    payloadType: parsed === null ? 'null' : Array.isArray(parsed) ? 'array' : typeof parsed,
  };
}

function runRevealHiddenInputs(enableDisabledRaw: unknown): Record<string, unknown> {
  const enableDisabled = enableDisabledRaw === true;
  let highlightedCount = 0;
  let unlockedCount = 0;

  for (const el of Array.from(
    document.querySelectorAll(
      'input[type="hidden"], input[disabled], input[readonly], button[disabled]',
    ),
  )) {
    const htmlEl = el as HTMLElement;
    htmlEl.style.outline = '2px dashed #f59e0b';
    htmlEl.style.outlineOffset = '2px';
    highlightedCount += 1;

    if (enableDisabled) {
      if (htmlEl.hasAttribute('disabled')) {
        htmlEl.removeAttribute('disabled');
        unlockedCount += 1;
      }
      if (htmlEl.hasAttribute('readonly')) {
        htmlEl.removeAttribute('readonly');
        unlockedCount += 1;
      }
    }
  }

  return {
    highlightedCount,
    enableDisabled,
    unlockedCount,
  };
}

type ToolRunner = {
  readonly func: (...args: unknown[]) => unknown;
  readonly buildArgs: (params: Readonly<Record<string, string | boolean>>) => readonly unknown[];
};

const TOOL_RUNNERS: Readonly<Record<ToolboxToolId, ToolRunner>> = {
  'page-context': {
    func: runPageContext,
    buildArgs: () => [],
  },
  'forms-and-inputs': {
    func: runFormsAndInputs,
    buildArgs: (params) => [params.includeValues === true || params.includeValues === 'true'],
  },
  'links-and-endpoints': {
    func: runLinksAndEndpoints,
    buildArgs: (params) => [typeof params.filter === 'string' ? params.filter : ''],
  },
  'storage-keys': {
    func: runStorageKeys,
    buildArgs: () => [],
  },
  'messaging-surface': {
    func: runMessagingSurface,
    buildArgs: () => [],
  },
  'window-globals': {
    func: runWindowGlobals,
    buildArgs: (params) => [typeof params.filter === 'string' ? params.filter : ''],
  },
  'selector-query': {
    func: runSelectorQuery,
    buildArgs: (params) => [typeof params.selector === 'string' ? params.selector : ''],
  },
  'send-postmessage': {
    func: runSendPostMessage,
    buildArgs: (params) => [
      typeof params.targetOrigin === 'string' ? params.targetOrigin : '',
      typeof params.payloadJson === 'string' ? params.payloadJson : '{}',
    ],
  },
  'reveal-hidden-inputs': {
    func: runRevealHiddenInputs,
    buildArgs: (params) => [params.enableDisabled === true || params.enableDisabled === 'true'],
  },
};

function createReportId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tb-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
}

function formatFrameResult(raw: unknown): { readonly json: string; readonly truncated: boolean } {
  let serialized: string;
  try {
    serialized = JSON.stringify(raw, null, 2);
  } catch {
    serialized = JSON.stringify({ error: 'Result could not be serialized as JSON.' });
  }
  const clipped = truncateText(serialized, MAX_TOOLBOX_RESULT_CHARS);
  return {
    json: clipped.text,
    truncated: clipped.truncated,
  };
}

export type ToolboxService = {
  listTargetTabs(): Promise<readonly ToolboxTargetTab[]>;
  execute(request: ToolboxExecutionRequest): Promise<ToolboxExecutionReport>;
};

export function createToolboxService(
  tabs: TabsAdapter,
  scripting: ScriptingAdapter,
  hostPermissions?: HostPermissionsAdapter,
  now: () => number = () => Date.now(),
): ToolboxService {
  return {
    async listTargetTabs(): Promise<readonly ToolboxTargetTab[]> {
      const browserTabs = await tabs.query();
      return browserTabs
        .filter(
          (tab): tab is typeof tab & { id: number } => typeof tab.id === 'number' && tab.id >= 0,
        )
        .map((tab) => {
          const check = evaluateTabScriptability(tab.url);
          return {
            id: tab.id,
            ...(tab.windowId !== undefined ? { windowId: tab.windowId } : {}),
            title: tab.title ?? '(Untitled tab)',
            url: tab.url ?? '',
            origin: check.origin,
            cookieStoreId: tab.cookieStoreId ?? 'firefox-default',
            active: tab.active,
            eligible: check.eligible,
            ...(check.restrictionReason !== undefined
              ? { restrictionReason: check.restrictionReason }
              : {}),
          };
        });
    },

    async execute(rawRequest: ToolboxExecutionRequest): Promise<ToolboxExecutionReport> {
      const validated = validateToolboxExecutionRequest(rawRequest);
      if (!validated.ok) {
        throw new PwnTabError('MESSAGE_VALIDATION_FAILED', validated.error);
      }

      if (!scripting.isAvailable()) {
        throw new PwnTabError(
          'SCRIPTING_UNAVAILABLE',
          'Firefox scripting API is unavailable. Ensure the "scripting" permission is active.',
        );
      }

      if (hostPermissions !== undefined) {
        const granted = await hostPermissions.check();
        if (!granted) {
          throw new PwnTabError(
            'SCRIPTING_TARGET_RESTRICTED',
            'HTTP/HTTPS site access is not granted. Grant site access before running JS Toolbox actions.',
          );
        }
      }

      const tab = await tabs.get(validated.data.tabId);
      if (tab === null) {
        throw new PwnTabError(
          'SCRIPTING_TARGET_RESTRICTED',
          `Tab ${String(validated.data.tabId)} no longer exists.`,
        );
      }

      const eligibility = evaluateTabScriptability(tab.url);
      if (!eligibility.eligible) {
        throw new PwnTabError(
          'SCRIPTING_TARGET_RESTRICTED',
          eligibility.restrictionReason ?? 'This tab cannot be scripted.',
        );
      }

      const tool = getToolboxToolById(validated.data.toolId);
      const runner = TOOL_RUNNERS[validated.data.toolId];
      const startedAt = now();

      const rawFrames = await scripting.executeFunction({
        tabId: validated.data.tabId,
        allFrames: validated.data.allFrames,
        world: validated.data.world,
        func: runner.func,
        args: runner.buildArgs(validated.data.params),
      });

      const finishedAt = now();
      const frames: ToolboxFrameResult[] = rawFrames.map((frame) => {
        if (frame.error !== undefined) {
          return {
            frameId: frame.frameId,
            ok: false,
            truncated: false,
            error: frame.error,
          };
        }
        const formatted = formatFrameResult(frame.result);
        return {
          frameId: frame.frameId,
          ok: true,
          resultJson: formatted.json,
          truncated: formatted.truncated,
        };
      });

      return {
        id: createReportId(),
        toolId: tool.id,
        toolName: tool.name,
        tabId: validated.data.tabId,
        tabOrigin: eligibility.origin,
        cookieStoreId: tab.cookieStoreId ?? 'firefox-default',
        world: validated.data.world,
        allFrames: validated.data.allFrames,
        riskLevel: tool.riskLevel,
        durationMs: Math.max(0, finishedAt - startedAt),
        executedAt: finishedAt,
        frames,
      };
    },
  };
}
