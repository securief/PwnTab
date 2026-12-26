export const EXECUTION_WORLDS = ['ISOLATED', 'MAIN'] as const;

export type ToolboxExecutionWorld = (typeof EXECUTION_WORLDS)[number];

export const TOOLBOX_RISK_LEVELS = ['read-only', 'mutating'] as const;

export type ToolboxRiskLevel = (typeof TOOLBOX_RISK_LEVELS)[number];

export const TOOLBOX_TOOL_IDS = [
  'page-context',
  'forms-and-inputs',
  'links-and-endpoints',
  'storage-keys',
  'messaging-surface',
  'window-globals',
  'selector-query',
  'send-postmessage',
  'reveal-hidden-inputs',
] as const;

export type ToolboxToolId = (typeof TOOLBOX_TOOL_IDS)[number];

export type ToolboxTargetTab = {
  readonly id: number;
  readonly windowId?: number;
  readonly title: string;
  readonly url: string;
  readonly origin: string;
  readonly cookieStoreId: string;
  readonly active: boolean;
  readonly eligible: boolean;
  readonly restrictionReason?: string;
};

export type ToolboxParamField = {
  readonly key: string;
  readonly label: string;
  readonly placeholder: string;
  readonly defaultValue: string;
  readonly kind: 'text' | 'textarea' | 'checkbox';
  readonly description?: string;
};

export type ToolboxToolDefinition = {
  readonly id: ToolboxToolId;
  readonly name: string;
  readonly category: string;
  readonly description: string;
  readonly riskLevel: ToolboxRiskLevel;
  readonly defaultWorld: ToolboxExecutionWorld;
  readonly allowedWorlds: readonly ToolboxExecutionWorld[];
  readonly params: readonly ToolboxParamField[];
};

export type ToolboxExecutionRequest = {
  readonly tabId: number;
  readonly toolId: ToolboxToolId;
  readonly world: ToolboxExecutionWorld;
  readonly allFrames: boolean;
  readonly params: Readonly<Record<string, string | boolean>>;
  readonly confirmed: boolean;
};

export type ToolboxFrameResult = {
  readonly frameId: number;
  readonly ok: boolean;
  readonly resultJson?: string;
  readonly truncated: boolean;
  readonly error?: string;
};

export type ToolboxExecutionReport = {
  readonly id: string;
  readonly toolId: ToolboxToolId;
  readonly toolName: string;
  readonly tabId: number;
  readonly tabOrigin: string;
  readonly cookieStoreId: string;
  readonly world: ToolboxExecutionWorld;
  readonly allFrames: boolean;
  readonly riskLevel: ToolboxRiskLevel;
  readonly durationMs: number;
  readonly executedAt: number;
  readonly frames: readonly ToolboxFrameResult[];
};

export const RESTRICTED_FIREFOX_HOSTS: ReadonlySet<string> = new Set([
  'addons.mozilla.org',
  'accounts.firefox.com',
  'accounts-static.cdn.mozilla.net',
  'content.cdn.mozilla.net',
  'discovery.addons.mozilla.org',
  'install.mozilla.org',
  'oauth.accounts.firefox.com',
  'profile.accounts.firefox.com',
  'support.mozilla.org',
  'sync.services.mozilla.com',
]);

export const TOOLBOX_TOOLS: readonly ToolboxToolDefinition[] = [
  {
    id: 'page-context',
    name: 'Page Context Snapshot',
    category: 'Context',
    description:
      'Collects URL, origin, title, referrer, security context, document readiness, frame count, and script counts.',
    riskLevel: 'read-only',
    defaultWorld: 'ISOLATED',
    allowedWorlds: ['ISOLATED', 'MAIN'],
    params: [],
  },
  {
    id: 'forms-and-inputs',
    name: 'Forms & Hidden Inputs',
    category: 'DOM & Forms',
    description:
      'Inventories forms (action, method, enctype) and hidden, disabled, or readonly input elements. Input values are masked unless explicitly requested.',
    riskLevel: 'read-only',
    defaultWorld: 'ISOLATED',
    allowedWorlds: ['ISOLATED'],
    params: [
      {
        key: 'includeValues',
        label: 'Include input values (may contain CSRF tokens or secrets)',
        placeholder: '',
        defaultValue: 'false',
        kind: 'checkbox',
      },
    ],
  },
  {
    id: 'links-and-endpoints',
    name: 'Links, Scripts & Endpoints',
    category: 'Surface',
    description:
      'Extracts bounded lists of anchor hrefs, script sources, iframe sources, and form actions discovered in the DOM.',
    riskLevel: 'read-only',
    defaultWorld: 'ISOLATED',
    allowedWorlds: ['ISOLATED'],
    params: [
      {
        key: 'filter',
        label: 'Substring filter (optional)',
        placeholder: 'api, admin, auth...',
        defaultValue: '',
        kind: 'text',
      },
    ],
  },
  {
    id: 'storage-keys',
    name: 'Web Storage Key Inventory',
    category: 'Storage',
    description:
      'Lists localStorage and sessionStorage key names and character lengths only. Raw values are never returned to avoid leaking tokens.',
    riskLevel: 'read-only',
    defaultWorld: 'ISOLATED',
    allowedWorlds: ['ISOLATED', 'MAIN'],
    params: [],
  },
  {
    id: 'messaging-surface',
    name: 'PostMessage & Frame Surface',
    category: 'Messaging',
    description:
      'Inspects opener/parent/top relationships, child frame origins/sandbox flags, and whether an inline window.onmessage handler is assigned.',
    riskLevel: 'read-only',
    defaultWorld: 'MAIN',
    allowedWorlds: ['ISOLATED', 'MAIN'],
    params: [],
  },
  {
    id: 'window-globals',
    name: 'Window Globals Search',
    category: 'MAIN World',
    description:
      'Runs in Firefox MAIN world to list window own-property names matching a filter (for identifying page-defined JS globals or frameworks).',
    riskLevel: 'read-only',
    defaultWorld: 'MAIN',
    allowedWorlds: ['MAIN'],
    params: [
      {
        key: 'filter',
        label: 'Name substring filter (optional)',
        placeholder: 'app, config, __...',
        defaultValue: '',
        kind: 'text',
      },
    ],
  },
  {
    id: 'selector-query',
    name: 'DOM Selector Query',
    category: 'DOM & Forms',
    description:
      'Runs document.querySelectorAll with a CSS selector and returns bounded tag names, key attributes, and truncated text previews.',
    riskLevel: 'read-only',
    defaultWorld: 'ISOLATED',
    allowedWorlds: ['ISOLATED'],
    params: [
      {
        key: 'selector',
        label: 'CSS selector',
        placeholder: 'input[type="hidden"], iframe[src], [data-role]',
        defaultValue: 'iframe, form, input[type="hidden"]',
        kind: 'text',
      },
    ],
  },
  {
    id: 'send-postmessage',
    name: 'Send Test window.postMessage',
    category: 'Messaging',
    description:
      'Sends a single JSON postMessage payload to the selected frame window. Use with the PostMessage Logger to verify handler behavior.',
    riskLevel: 'mutating',
    defaultWorld: 'MAIN',
    allowedWorlds: ['MAIN'],
    params: [
      {
        key: 'targetOrigin',
        label: 'Target origin',
        placeholder: 'https://example.com or *',
        defaultValue: '*',
        kind: 'text',
        description: 'Specify an exact origin whenever possible instead of wildcard *.',
      },
      {
        key: 'payloadJson',
        label: 'JSON payload',
        placeholder: '{"pwntabProbe": true}',
        defaultValue: '{"pwntabProbe": true}',
        kind: 'textarea',
      },
    ],
  },
  {
    id: 'reveal-hidden-inputs',
    name: 'Highlight Hidden / Disabled Inputs',
    category: 'DOM & Forms',
    description:
      'Visibly outlines hidden, disabled, or readonly inputs in the target DOM so they stand out during authorized manual testing.',
    riskLevel: 'mutating',
    defaultWorld: 'ISOLATED',
    allowedWorlds: ['ISOLATED'],
    params: [
      {
        key: 'enableDisabled',
        label: 'Remove disabled/readonly attributes on inputs',
        placeholder: '',
        defaultValue: 'false',
        kind: 'checkbox',
      },
    ],
  },
];

export function getToolboxToolById(id: ToolboxToolId): ToolboxToolDefinition {
  const found = TOOLBOX_TOOLS.find((tool) => tool.id === id);
  if (found === undefined) {
    throw new Error(`Unknown toolbox tool: ${id}`);
  }
  return found;
}

export function isWorldAllowedForTool(
  tool: ToolboxToolDefinition,
  world: ToolboxExecutionWorld,
): boolean {
  return tool.allowedWorlds.includes(world);
}

/**
 * Evaluates whether a tab URL is eligible for Firefox MV3 `scripting.executeScript`
 * under PwnTab's least-privilege HTTP/HTTPS host scope.
 */
export function evaluateTabScriptability(rawUrl: string | undefined): {
  readonly eligible: boolean;
  readonly origin: string;
  readonly restrictionReason?: string;
} {
  if (rawUrl === undefined || rawUrl.trim().length === 0) {
    return {
      eligible: false,
      origin: '',
      restrictionReason: 'Tab URL is unavailable (missing permission or internal page).',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      eligible: false,
      origin: '',
      restrictionReason: 'Tab URL could not be parsed.',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      eligible: false,
      origin: parsed.protocol === 'about:' ? 'about:' : parsed.origin,
      restrictionReason: `Scheme "${parsed.protocol}" is outside PwnTab's http/https scope.`,
    };
  }

  if (RESTRICTED_FIREFOX_HOSTS.has(parsed.hostname.toLowerCase())) {
    return {
      eligible: false,
      origin: parsed.origin,
      restrictionReason: `Firefox restricts extension script injection on ${parsed.hostname}.`,
    };
  }

  return {
    eligible: true,
    origin: parsed.origin,
  };
}
