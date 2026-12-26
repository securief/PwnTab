import { isValidHeaderName, normalizeHeaderName, type HttpHeaderEntry } from './request-policy';

export type SecurityHeaderPreset = {
  readonly name: string;
  readonly impact: string;
  readonly severity: 'high' | 'medium';
};

/**
 * Built-in catalog of security response headers users can explicitly opt in to removing.
 * All presets are DISABLED by default because stripping them weakens browser protections.
 */
export const SECURITY_HEADER_PRESETS: readonly SecurityHeaderPreset[] = [
  {
    name: 'Content-Security-Policy',
    impact:
      'Disables script/resource injection restrictions; significantly increases XSS exposure.',
    severity: 'high',
  },
  {
    name: 'Content-Security-Policy-Report-Only',
    impact:
      'Suppresses CSP violation reporting headers (for testing without altering enforcement).',
    severity: 'medium',
  },
  {
    name: 'X-Frame-Options',
    impact: 'Allows pages to be embedded in iframes; enables clickjacking tests and attacks.',
    severity: 'high',
  },
  {
    name: 'X-Content-Type-Options',
    impact: 'Re-enables browser MIME-type sniffing, increasing script/content confusion risk.',
    severity: 'medium',
  },
  {
    name: 'X-XSS-Protection',
    impact: 'Removes legacy browser XSS filter hint header (rarely enforced in modern Firefox).',
    severity: 'medium',
  },
  {
    name: 'Strict-Transport-Security',
    impact:
      'Strips HSTS header from new responses (existing cached HSTS entries in Firefox remain).',
    severity: 'high',
  },
  {
    name: 'Cross-Origin-Opener-Policy',
    impact: 'Relaxes browsing-context isolation for cross-origin window.opener testing.',
    severity: 'medium',
  },
  {
    name: 'Cross-Origin-Embedder-Policy',
    impact: 'Relaxes cross-origin resource embedding restrictions.',
    severity: 'medium',
  },
  {
    name: 'Cross-Origin-Resource-Policy',
    impact: 'Allows cross-origin loading of responses that normally block it.',
    severity: 'medium',
  },
  {
    name: 'Referrer-Policy',
    impact: 'Falls back to Firefox default referrer behavior, potentially leaking full URLs.',
    severity: 'medium',
  },
  {
    name: 'Permissions-Policy',
    impact: 'Removes server-declared browser feature restrictions for frames and origins.',
    severity: 'medium',
  },
] as const;

const PRESET_BY_NORMALIZED_NAME = new Map<string, SecurityHeaderPreset>(
  SECURITY_HEADER_PRESETS.map((preset) => [normalizeHeaderName(preset.name), preset]),
);

export type SecurityHeaderRule = {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  readonly preset: boolean;
};

export type GlobalSecurityHeadersConfig = {
  readonly enabled: boolean;
  readonly headers: readonly SecurityHeaderRule[];
};

export const CONTAINER_SECURITY_HEADERS_MODES = ['inherit', 'custom', 'disabled'] as const;

export type ContainerSecurityHeadersMode = (typeof CONTAINER_SECURITY_HEADERS_MODES)[number];

export type ContainerSecurityHeadersConfig = {
  readonly mode: ContainerSecurityHeadersMode;
  readonly headers: readonly SecurityHeaderRule[];
};

export type CompiledSecurityHeaderSnapshot = {
  readonly byCookieStoreId: ReadonlyMap<string, ReadonlySet<string>>;
  readonly globalFallback: ReadonlySet<string> | null;
  readonly globalEnabled: boolean;
};

export type ResponseHeaderContext = {
  readonly cookieStoreId?: string | undefined;
  readonly responseHeaders: readonly HttpHeaderEntry[];
};

export type ResponseHeaderTransformResult = {
  readonly changed: boolean;
  readonly headers: readonly HttpHeaderEntry[];
  readonly removedCount: number;
};

export function getSecurityHeaderPreset(name: string): SecurityHeaderPreset | undefined {
  return PRESET_BY_NORMALIZED_NAME.get(normalizeHeaderName(name));
}

export function createPresetSecurityHeaderRules(): readonly SecurityHeaderRule[] {
  return SECURITY_HEADER_PRESETS.map((preset) => ({
    id: `preset-${normalizeHeaderName(preset.name)}`,
    name: preset.name,
    enabled: false,
    preset: true,
  }));
}

export function createDefaultGlobalSecurityHeadersConfig(): GlobalSecurityHeadersConfig {
  return {
    enabled: false,
    headers: createPresetSecurityHeaderRules(),
  };
}

export function createDefaultContainerSecurityHeadersConfig(): ContainerSecurityHeadersConfig {
  return {
    mode: 'inherit',
    headers: [],
  };
}

function buildHeaderSet(rules: readonly SecurityHeaderRule[]): ReadonlySet<string> {
  const names = new Set<string>();
  for (const rule of rules) {
    if (!rule.enabled) {
      continue;
    }
    const trimmed = rule.name.trim();
    if (!isValidHeaderName(trimmed)) {
      continue;
    }
    names.add(normalizeHeaderName(trimmed));
  }
  return names;
}

/**
 * Compiles global and per-container response security-header removal rules into an
 * immutable hot-path snapshot for `browser.webRequest.onHeadersReceived`.
 */
export function compileSecurityHeaderSnapshot(
  globalConfig: GlobalSecurityHeadersConfig,
  containers: readonly {
    readonly firefoxCookieStoreId: string;
    readonly enabled: boolean;
    readonly securityHeaders: ContainerSecurityHeadersConfig;
  }[],
): CompiledSecurityHeaderSnapshot {
  const globalSet = globalConfig.enabled ? buildHeaderSet(globalConfig.headers) : new Set<string>();
  const byCookieStoreId = new Map<string, ReadonlySet<string>>();

  for (const container of containers) {
    if (!container.enabled || container.securityHeaders.mode === 'disabled') {
      byCookieStoreId.set(container.firefoxCookieStoreId, new Set<string>());
      continue;
    }
    if (container.securityHeaders.mode === 'custom') {
      byCookieStoreId.set(
        container.firefoxCookieStoreId,
        buildHeaderSet(container.securityHeaders.headers),
      );
      continue;
    }
    // `inherit`: follow global policy.
    byCookieStoreId.set(container.firefoxCookieStoreId, globalSet);
  }

  return {
    byCookieStoreId,
    globalFallback: globalSet.size > 0 ? globalSet : null,
    globalEnabled: globalConfig.enabled,
  };
}

/**
 * Pure, non-mutating removal of explicitly enabled security response headers.
 * Matches header names case-insensitively and removes all duplicate occurrences.
 */
export function applyResponseSecurityHeaderPolicy(
  snapshot: CompiledSecurityHeaderSnapshot,
  context: ResponseHeaderContext,
): ResponseHeaderTransformResult {
  const cookieStoreId = context.cookieStoreId?.trim();
  const targetSet =
    cookieStoreId !== undefined && cookieStoreId.length > 0
      ? snapshot.byCookieStoreId.has(cookieStoreId)
        ? (snapshot.byCookieStoreId.get(cookieStoreId) ?? null)
        : snapshot.globalFallback
      : null;

  if (targetSet === null || targetSet.size === 0) {
    return {
      changed: false,
      headers: context.responseHeaders,
      removedCount: 0,
    };
  }

  const nextHeaders = context.responseHeaders.filter(
    (header) => !targetSet.has(normalizeHeaderName(header.name)),
  );
  const removedCount = context.responseHeaders.length - nextHeaders.length;
  if (removedCount === 0) {
    return {
      changed: false,
      headers: context.responseHeaders,
      removedCount: 0,
    };
  }

  return {
    changed: true,
    headers: nextHeaders,
    removedCount,
  };
}

/**
 * Counts how many effective security headers are configured to be stripped for a container.
 */
export function getActiveSecurityHeaderNames(
  globalConfig: GlobalSecurityHeadersConfig,
  containerConfig: ContainerSecurityHeadersConfig,
  containerEnabled: boolean,
): readonly string[] {
  if (!containerEnabled || containerConfig.mode === 'disabled') {
    return [];
  }
  const source =
    containerConfig.mode === 'custom'
      ? containerConfig.headers
      : globalConfig.enabled
        ? globalConfig.headers
        : [];
  return source
    .filter((rule) => rule.enabled && isValidHeaderName(rule.name.trim()))
    .map((rule) => rule.name.trim());
}
