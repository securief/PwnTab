export const PROXY_TYPES = ['http', 'https', 'socks4', 'socks5'] as const;

export type ProxyType = (typeof PROXY_TYPES)[number];

export const PROXY_TYPE_LABELS: Readonly<Record<ProxyType, string>> = {
  http: 'HTTP',
  https: 'HTTPS',
  socks4: 'SOCKS4',
  socks5: 'SOCKS5',
};

export const CONTAINER_PROXY_MODES = ['inherit', 'custom', 'direct'] as const;

export type ContainerProxyMode = (typeof CONTAINER_PROXY_MODES)[number];

export const CONTAINER_PROXY_MODE_LABELS: Readonly<Record<ContainerProxyMode, string>> = {
  inherit: 'Inherit global proxy',
  custom: 'Custom proxy',
  direct: 'Direct (bypass proxy)',
};

export const UNSCOPED_REQUEST_BEHAVIORS = ['browser-default', 'direct', 'use-global'] as const;

export type UnscopedRequestBehavior = (typeof UNSCOPED_REQUEST_BEHAVIORS)[number];

export const UNSCOPED_REQUEST_BEHAVIOR_LABELS: Readonly<Record<UnscopedRequestBehavior, string>> = {
  'browser-default': 'Firefox default (recommended)',
  direct: 'Direct (bypass proxy)',
  'use-global': 'Use global proxy',
};

export const COMMON_LOCAL_BYPASS_ENTRIES: readonly string[] = ['localhost', '127.0.0.1', '::1'];

export const MAX_PROXY_HOST_LENGTH = 253;
export const MAX_PROXY_AUTH_LENGTH = 256;
export const MAX_BYPASS_ENTRY_LENGTH = 256;

export type ProxyAuth = {
  readonly username: string;
  readonly password: string;
};

export type ProxyEndpoint = {
  readonly type: ProxyType;
  readonly host: string;
  readonly port: number;
  /**
   * Resolve DNS through the proxy server for SOCKS4/SOCKS5 to avoid local DNS leaks.
   * Ignored for HTTP/HTTPS proxies (hostnames are already sent to the proxy).
   */
  readonly proxyDNS: boolean;
  readonly auth?: ProxyAuth | undefined;
};

/**
 * Independently persisted global proxy configuration (`pwntab.proxy.global`).
 * Acts as the default for containers in `inherit` mode.
 */
export type GlobalProxyConfig = {
  readonly schemaVersion: 1;
  readonly enabled: boolean;
  readonly proxy: ProxyEndpoint;
  readonly bypassList: readonly string[];
  /**
   * Explicit handling for requests where Firefox does not supply a resolvable `cookieStoreId`
   * (for example, background browser requests or `tabId === -1` system traffic).
   */
  readonly unscopedRequestBehavior: UnscopedRequestBehavior;
  readonly updatedAt: number;
};

/**
 * Per-container proxy configuration stored in `pwntab.proxy.containers`,
 * keyed by Firefox `cookieStoreId`.
 */
export type ContainerProxyEntry = {
  readonly firefoxCookieStoreId: string;
  readonly mode: ContainerProxyMode;
  /**
   * Controls whether `custom` mode actively routes requests through `proxy`.
   * When false in `custom` mode, PwnTab falls back to Firefox default proxy behavior.
   */
  readonly enabled: boolean;
  readonly proxy?: ProxyEndpoint | undefined;
  readonly bypassList: readonly string[];
  readonly updatedAt: number;
};

export type ContainerProxyStore = {
  readonly schemaVersion: 1;
  readonly entries: Readonly<Record<string, ContainerProxyEntry>>;
  readonly updatedAt: number;
};

/**
 * Exact shape accepted by Firefox's `browser.proxy.onRequest` return value.
 * Note: Firefox represents SOCKS5 as `type: "socks"`.
 */
export type FirefoxProxyInfo =
  | { readonly type: 'direct' }
  | {
      readonly type: 'http' | 'https' | 'socks' | 'socks4';
      readonly host: string;
      readonly port: number;
      readonly proxyDNS?: boolean;
      readonly proxyAuthorizationHeader?: string;
      readonly username?: string;
      readonly password?: string;
    };

export type ProxyRoutingRequest = {
  readonly url: string;
  readonly cookieStoreId?: string | undefined;
};

export type ProxyRoutingDecision =
  | {
      readonly action: 'proxy';
      readonly proxyInfo: FirefoxProxyInfo;
      readonly source: 'global' | 'container';
      readonly endpoint: ProxyEndpoint;
    }
  | {
      readonly action: 'direct';
      readonly source:
        | 'container-direct'
        | 'global-disabled'
        | 'bypass-global'
        | 'bypass-container'
        | 'unscoped-direct';
    }
  | {
      readonly action: 'browser-default';
      readonly source:
        | 'global-disabled'
        | 'container-disabled'
        | 'container-proxy-disabled'
        | 'container-proxy-missing'
        | 'unscoped-browser-default'
        | 'invalid-url';
    };

export type ProxyAuthChallengeDetails = {
  readonly url: string;
  readonly cookieStoreId?: string | undefined;
  readonly challengerHost: string;
  readonly challengerPort: number;
  readonly isProxy: boolean;
};

export type BrowserProxyLevelOfControl =
  | 'not_controllable'
  | 'controlled_by_other_extensions'
  | 'controllable_by_this_extension'
  | 'controlled_by_this_extension';

export type BrowserProxySettingsSnapshot = {
  readonly levelOfControl: string;
  readonly proxyType?: string | undefined;
  readonly http?: string | undefined;
  readonly ssl?: string | undefined;
  readonly socks?: string | undefined;
  readonly autoConfigUrl?: string | undefined;
  readonly passthrough?: string | undefined;
};

export type ProxyConflictKind =
  | 'none'
  | 'unavailable'
  | 'other_extension'
  | 'policy_locked'
  | 'browser_manual'
  | 'browser_autoconfig'
  | 'browser_system';

export type ProxyConflictSeverity = 'ok' | 'info' | 'warning';

export type ProxyConflictStatus = {
  readonly kind: ProxyConflictKind;
  readonly severity: ProxyConflictSeverity;
  readonly summary: string;
  readonly details: string;
  readonly levelOfControl?: string | undefined;
  readonly proxyType?: string | undefined;
};

const CONTROL_CHAR_PATTERN = /[\r\n\0\s]/;
const IPV4_PATTERN = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const HOSTNAME_PATTERN =
  /^[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(\.[a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)*\.?$/;
const IPV6_CHARS_PATTERN = /^[0-9a-fA-F:]+$/;

export function createDefaultProxyEndpoint(overrides?: Partial<ProxyEndpoint>): ProxyEndpoint {
  const type = overrides?.type ?? 'http';
  return {
    type,
    host: overrides?.host ?? '127.0.0.1',
    port: overrides?.port ?? 8080,
    proxyDNS: overrides?.proxyDNS ?? (type === 'socks4' || type === 'socks5'),
    ...(overrides?.auth !== undefined ? { auth: overrides.auth } : {}),
  };
}

export function createDefaultGlobalProxyConfig(now: number = Date.now()): GlobalProxyConfig {
  return {
    schemaVersion: 1,
    enabled: false,
    proxy: createDefaultProxyEndpoint(),
    bypassList: [],
    unscopedRequestBehavior: 'browser-default',
    updatedAt: now,
  };
}

export function createDefaultContainerProxyStore(now: number = Date.now()): ContainerProxyStore {
  return {
    schemaVersion: 1,
    entries: {},
    updatedAt: now,
  };
}

export function createDefaultContainerProxyEntry(
  firefoxCookieStoreId: string,
  now: number = Date.now(),
): ContainerProxyEntry {
  return {
    firefoxCookieStoreId,
    mode: 'inherit',
    enabled: true,
    bypassList: [],
    updatedAt: now,
  };
}

export function supportsProxyAuth(type: ProxyType): boolean {
  return type === 'http' || type === 'https' || type === 'socks5';
}

export function supportsProxyDNS(type: ProxyType): boolean {
  return type === 'socks4' || type === 'socks5';
}

function parseIpv4ToUint32(value: string): number | null {
  const match = IPV4_PATTERN.exec(value);
  if (match === null) {
    return null;
  }
  const octets = [
    Number.parseInt(match[1] ?? '', 10),
    Number.parseInt(match[2] ?? '', 10),
    Number.parseInt(match[3] ?? '', 10),
    Number.parseInt(match[4] ?? '', 10),
  ];
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) {
    return null;
  }
  return (
    (((octets[0] ?? 0) << 24) |
      ((octets[1] ?? 0) << 16) |
      ((octets[2] ?? 0) << 8) |
      (octets[3] ?? 0)) >>>
    0
  );
}

export function stripIpv6Brackets(host: string): string {
  if (host.startsWith('[') && host.endsWith(']')) {
    return host.slice(1, -1);
  }
  return host;
}

function isValidIpv6(value: string): boolean {
  const raw = stripIpv6Brackets(value);
  if (raw.length === 0 || !raw.includes(':') || !IPV6_CHARS_PATTERN.test(raw)) {
    return false;
  }
  if (raw.includes(':::')) {
    return false;
  }
  try {
    // Delegate full RFC 4291 IPv6 validation to the platform URL parser.
    const parsed = new URL(`http://[${raw}]/`);
    return parsed.hostname.startsWith('[') && parsed.hostname.endsWith(']');
  } catch {
    return false;
  }
}

export function isValidProxyHost(rawHost: string): boolean {
  if (rawHost.length === 0 || rawHost.length > MAX_PROXY_HOST_LENGTH) {
    return false;
  }
  if (CONTROL_CHAR_PATTERN.test(rawHost)) {
    return false;
  }
  if (rawHost.includes('://') || rawHost.includes('/') || rawHost.includes('@')) {
    return false;
  }
  const unbracketed = stripIpv6Brackets(rawHost);
  if (unbracketed.includes(':')) {
    return isValidIpv6(rawHost);
  }
  if (IPV4_PATTERN.test(unbracketed)) {
    return parseIpv4ToUint32(unbracketed) !== null;
  }
  return HOSTNAME_PATTERN.test(unbracketed);
}

export function isValidProxyPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function parseBypassHostAndPort(entry: string): { hostPart: string; port: number | null } | null {
  if (entry.startsWith('[')) {
    const closeIdx = entry.indexOf(']');
    if (closeIdx === -1) {
      return null;
    }
    const hostPart = entry.slice(0, closeIdx + 1);
    const rest = entry.slice(closeIdx + 1);
    if (rest.length === 0) {
      return { hostPart, port: null };
    }
    if (!rest.startsWith(':')) {
      return null;
    }
    const portText = rest.slice(1);
    if (!/^\d+$/.test(portText)) {
      return null;
    }
    const port = Number.parseInt(portText, 10);
    return isValidProxyPort(port) ? { hostPart, port } : null;
  }

  // Raw IPv6 without brackets (e.g. ::1 or 2001:db8::1)
  const colonCount = (entry.match(/:/g) ?? []).length;
  if (colonCount > 1) {
    return { hostPart: entry, port: null };
  }
  if (colonCount === 1) {
    const colonIdx = entry.indexOf(':');
    const hostPart = entry.slice(0, colonIdx);
    const portText = entry.slice(colonIdx + 1);
    if (hostPart.length === 0 || !/^\d+$/.test(portText)) {
      return null;
    }
    const port = Number.parseInt(portText, 10);
    return isValidProxyPort(port) ? { hostPart, port } : null;
  }

  return { hostPart: entry, port: null };
}

export function isValidBypassEntry(rawEntry: string): boolean {
  const entry = rawEntry.trim();
  if (entry.length === 0 || entry.length > MAX_BYPASS_ENTRY_LENGTH) {
    return false;
  }
  if (CONTROL_CHAR_PATTERN.test(entry)) {
    return false;
  }
  if (entry.toLowerCase() === '<local>') {
    return true;
  }
  if (entry === '*') {
    return false;
  }

  // IPv4 CIDR (e.g. 10.0.0.0/8)
  if (entry.includes('/')) {
    const parts = entry.split('/');
    if (parts.length !== 2) {
      return false;
    }
    const ipPart = parts[0] ?? '';
    const prefixPart = parts[1] ?? '';
    if (!/^\d+$/.test(prefixPart)) {
      return false;
    }
    const prefix = Number.parseInt(prefixPart, 10);
    return parseIpv4ToUint32(ipPart) !== null && prefix >= 0 && prefix <= 32;
  }

  const parsed = parseBypassHostAndPort(entry);
  if (parsed === null) {
    return false;
  }

  const host = parsed.hostPart;
  if (host.startsWith('*.')) {
    return isValidProxyHost(host.slice(2));
  }
  if (host.startsWith('.')) {
    return isValidProxyHost(host.slice(1));
  }
  return isValidProxyHost(host);
}

/**
 * Splits a comma- or newline-delimited bypass string into normalized unique entries.
 */
export function parseBypassListText(text: string): readonly string[] {
  const seen = new Set<string>();
  const entries: string[] = [];
  for (const part of text.split(/[,\r\n]+/)) {
    const trimmed = part.trim();
    if (trimmed.length === 0) {
      continue;
    }
    const key = trimmed.toLowerCase();
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    entries.push(trimmed);
  }
  return entries;
}

function getEffectivePort(parsedUrl: URL): number {
  if (parsedUrl.port.length > 0) {
    return Number.parseInt(parsedUrl.port, 10);
  }
  if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'wss:') {
    return 443;
  }
  return 80;
}

function normalizeHostname(hostname: string): string {
  return stripIpv6Brackets(hostname).toLowerCase().replace(/\.$/, '');
}

function matchesBypassEntry(parsedUrl: URL, rawEntry: string): boolean {
  const entry = rawEntry.trim();
  if (entry.length === 0) {
    return false;
  }

  const targetHost = normalizeHostname(parsedUrl.hostname);
  const targetPort = getEffectivePort(parsedUrl);

  if (entry.toLowerCase() === '<local>') {
    return !targetHost.includes('.');
  }

  // IPv4 CIDR matching
  if (entry.includes('/')) {
    const [ipText = '', prefixText = ''] = entry.split('/');
    const network = parseIpv4ToUint32(ipText);
    const targetIp = parseIpv4ToUint32(targetHost);
    const prefix = Number.parseInt(prefixText, 10);
    if (
      network === null ||
      targetIp === null ||
      !Number.isInteger(prefix) ||
      prefix < 0 ||
      prefix > 32
    ) {
      return false;
    }
    if (prefix === 0) {
      return true;
    }
    const mask = (0xffffffff << (32 - prefix)) >>> 0;
    return (targetIp & mask) === (network & mask);
  }

  const parsedEntry = parseBypassHostAndPort(entry);
  if (parsedEntry === null) {
    return false;
  }
  if (parsedEntry.port !== null && parsedEntry.port !== targetPort) {
    return false;
  }

  const ruleHost = parsedEntry.hostPart.toLowerCase();
  if (ruleHost.startsWith('*.')) {
    const suffix = ruleHost.slice(2).replace(/\.$/, '');
    return targetHost === suffix || targetHost.endsWith(`.${suffix}`);
  }
  if (ruleHost.startsWith('.')) {
    const suffix = ruleHost.slice(1).replace(/\.$/, '');
    return targetHost === suffix || targetHost.endsWith(`.${suffix}`);
  }

  return targetHost === normalizeHostname(ruleHost);
}

export function matchesBypassList(url: string, bypassList: readonly string[]): boolean {
  if (bypassList.length === 0) {
    return false;
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return false;
  }
  return bypassList.some((entry) => matchesBypassEntry(parsedUrl, entry));
}

/**
 * UTF-8-safe Base64 encoding for HTTP Basic `Proxy-Authorization` headers.
 * Avoids throwing on non-Latin1 characters (unlike raw `btoa`).
 */
export function encodeBasicProxyAuth(username: string, password: string): string {
  const bytes = new TextEncoder().encode(`${username}:${password}`);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return `Basic ${btoa(binary)}`;
}

/**
 * Converts a validated PwnTab ProxyEndpoint into Firefox's `proxy.ProxyInfo` shape.
 * - Maps `socks5` to Firefox's `type: "socks"`.
 * - Includes `proxyDNS` only for SOCKS4/SOCKS5 proxies.
 * - Includes `proxyAuthorizationHeader` for HTTP/HTTPS auth.
 * - Includes `username`/`password` for SOCKS5 auth.
 */
export function toFirefoxProxyInfo(endpoint: ProxyEndpoint): FirefoxProxyInfo {
  const host = stripIpv6Brackets(endpoint.host.trim());
  const auth =
    endpoint.auth !== undefined &&
    (endpoint.auth.username.length > 0 || endpoint.auth.password.length > 0)
      ? endpoint.auth
      : undefined;

  if (endpoint.type === 'socks5') {
    return {
      type: 'socks',
      host,
      port: endpoint.port,
      proxyDNS: endpoint.proxyDNS,
      ...(auth !== undefined ? { username: auth.username, password: auth.password } : {}),
    };
  }

  if (endpoint.type === 'socks4') {
    return {
      type: 'socks4',
      host,
      port: endpoint.port,
      proxyDNS: endpoint.proxyDNS,
    };
  }

  return {
    type: endpoint.type,
    host,
    port: endpoint.port,
    ...(auth !== undefined
      ? {
          proxyAuthorizationHeader: encodeBasicProxyAuth(auth.username, auth.password),
        }
      : {}),
  };
}

function isEndpointUsable(endpoint: ProxyEndpoint | undefined): endpoint is ProxyEndpoint {
  if (endpoint === undefined) {
    return false;
  }
  return isValidProxyHost(endpoint.host.trim()) && isValidProxyPort(endpoint.port);
}

const FIREFOX_CONTAINER_COOKIE_STORE_PREFIX = 'firefox-container-';

export function isContainerCookieStoreId(cookieStoreId: string | undefined): boolean {
  if (cookieStoreId === undefined) {
    return false;
  }
  const normalized = cookieStoreId.trim();
  return (
    normalized.startsWith(FIREFOX_CONTAINER_COOKIE_STORE_PREFIX) &&
    normalized.length > FIREFOX_CONTAINER_COOKIE_STORE_PREFIX.length
  );
}

/**
 * Deterministic pure routing decision for `browser.proxy.onRequest`.
 *
 * Precedence:
 * 1. Validate request URL.
 * 2. Non-container requests (missing `cookieStoreId`, `firefox-default`, `firefox-private`, etc.)
 *    -> `browser-default` (never affected by PwnTab's global or container proxy).
 * 3. Disabled container in PwnTab (`containerEnabled === false`) -> `browser-default`.
 * 4. Container mode:
 *    - `direct` -> `{ type: 'direct' }`
 *    - `custom` -> if enabled & valid, check container bypass list, else route through container proxy
 *    - `inherit` (or no entry) -> if global enabled & valid, check global bypass list, else route through global proxy
 */
export function resolveProxyForRequest(
  globalConfig: GlobalProxyConfig,
  containerEntry: ContainerProxyEntry | undefined,
  containerEnabled: boolean,
  request: ProxyRoutingRequest,
): ProxyRoutingDecision {
  try {
    new URL(request.url);
  } catch {
    return { action: 'browser-default', source: 'invalid-url' };
  }

  if (!isContainerCookieStoreId(request.cookieStoreId)) {
    // Only Firefox container tabs (`firefox-container-*`) may use PwnTab proxy routing.
    // Normal tabs (`firefox-default`), private tabs (`firefox-private`), and browser/system
    // requests without a cookieStoreId are left completely unaffected.
    return { action: 'browser-default', source: 'unscoped-browser-default' };
  }

  if (!containerEnabled) {
    return { action: 'browser-default', source: 'container-disabled' };
  }

  const mode: ContainerProxyMode = containerEntry?.mode ?? 'inherit';

  if (mode === 'direct') {
    return { action: 'direct', source: 'container-direct' };
  }

  if (mode === 'custom' && containerEntry !== undefined) {
    if (!containerEntry.enabled) {
      return { action: 'browser-default', source: 'container-proxy-disabled' };
    }
    if (!isEndpointUsable(containerEntry.proxy)) {
      return { action: 'browser-default', source: 'container-proxy-missing' };
    }
    if (matchesBypassList(request.url, containerEntry.bypassList)) {
      return { action: 'direct', source: 'bypass-container' };
    }
    return {
      action: 'proxy',
      proxyInfo: toFirefoxProxyInfo(containerEntry.proxy),
      source: 'container',
      endpoint: containerEntry.proxy,
    };
  }

  // `inherit`: use global proxy configuration; bypass directly when PwnTab global proxy is disabled.
  if (!globalConfig.enabled) {
    return { action: 'direct', source: 'global-disabled' };
  }
  if (!isEndpointUsable(globalConfig.proxy)) {
    return { action: 'browser-default', source: 'global-disabled' };
  }
  if (matchesBypassList(request.url, globalConfig.bypassList)) {
    return { action: 'direct', source: 'bypass-global' };
  }
  return {
    action: 'proxy',
    proxyInfo: toFirefoxProxyInfo(globalConfig.proxy),
    source: 'global',
    endpoint: globalConfig.proxy,
  };
}

/**
 * Resolves HTTP/HTTPS proxy credentials for a 407 `onAuthRequired` challenge.
 * Verifies the challenger host and port match the active proxy endpoint so credentials
 * are never leaked to an unrelated server.
 */
export function resolveProxyAuthCredentials(
  globalConfig: GlobalProxyConfig,
  containerEntry: ContainerProxyEntry | undefined,
  containerEnabled: boolean,
  details: ProxyAuthChallengeDetails,
): ProxyAuth | null {
  if (!details.isProxy) {
    return null;
  }

  const decision = resolveProxyForRequest(globalConfig, containerEntry, containerEnabled, {
    url: details.url,
    cookieStoreId: details.cookieStoreId,
  });
  if (decision.action !== 'proxy') {
    return null;
  }

  const { endpoint } = decision;
  if (endpoint.type !== 'http' && endpoint.type !== 'https') {
    return null;
  }
  const { auth } = endpoint;
  if (auth === undefined || (auth.username.length === 0 && auth.password.length === 0)) {
    return null;
  }

  const expectedHost = normalizeHostname(endpoint.host);
  const challengerHost = normalizeHostname(details.challengerHost);
  if (expectedHost !== challengerHost || endpoint.port !== details.challengerPort) {
    return null;
  }

  return auth;
}

/**
 * Classifies Firefox's current `browser.proxy.settings.get({})` snapshot into a clear,
 * user-facing conflict status without modifying any browser settings.
 */
export function classifyProxyConflict(
  snapshot: BrowserProxySettingsSnapshot | null,
): ProxyConflictStatus {
  if (snapshot === null) {
    return {
      kind: 'unavailable',
      severity: 'warning',
      summary: 'Unable to check Firefox proxy settings',
      details:
        'PwnTab could not inspect Firefox network settings. Confirm proxy access is enabled and reload the extension.',
    };
  }

  if (snapshot.levelOfControl === 'controlled_by_other_extensions') {
    return {
      kind: 'other_extension',
      severity: 'warning',
      summary: 'Another extension controls Firefox proxy settings',
      details:
        'Another extension currently manages Firefox network proxy settings. PwnTab leaves those settings unchanged; disable the other proxy extension if routing behaves unexpectedly.',
      levelOfControl: snapshot.levelOfControl,
      proxyType: snapshot.proxyType,
    };
  }

  if (snapshot.levelOfControl === 'not_controllable') {
    return {
      kind: 'policy_locked',
      severity: 'warning',
      summary: 'Firefox proxy settings are locked by policy',
      details:
        'A browser or organization policy prevents extensions from managing proxy settings. PwnTab routing may be overridden.',
      levelOfControl: snapshot.levelOfControl,
      proxyType: snapshot.proxyType,
    };
  }

  if (snapshot.proxyType === 'manual') {
    return {
      kind: 'browser_manual',
      severity: 'warning',
      summary: 'Firefox manual proxy is configured',
      details:
        'Firefox has a manual proxy configured in Network Settings. PwnTab does not overwrite it; requests set to Direct or Firefox default may still be affected by your manual proxy.',
      levelOfControl: snapshot.levelOfControl,
      proxyType: snapshot.proxyType,
    };
  }

  if (snapshot.proxyType === 'autoConfig') {
    return {
      kind: 'browser_autoconfig',
      severity: 'warning',
      summary: 'Firefox auto-config (PAC) proxy is active',
      details:
        'Firefox is using a proxy auto-configuration URL. PwnTab does not overwrite it; requests outside PwnTab proxy rules will continue using that configuration.',
      levelOfControl: snapshot.levelOfControl,
      proxyType: snapshot.proxyType,
    };
  }

  if (snapshot.proxyType === 'system' || snapshot.proxyType === 'autoDetect') {
    return {
      kind: 'browser_system',
      severity: 'info',
      summary: `Firefox uses ${snapshot.proxyType === 'system' ? 'system' : 'auto-detected'} proxy settings`,
      details:
        'PwnTab leaves your Firefox proxy settings unchanged. Requests not routed by PwnTab follow your system or auto-detected proxy.',
      levelOfControl: snapshot.levelOfControl,
      proxyType: snapshot.proxyType,
    };
  }

  return {
    kind: 'none',
    severity: 'ok',
    summary: 'No proxy conflict detected',
    details: 'PwnTab routes container traffic per request without changing Firefox proxy settings.',
    levelOfControl: snapshot.levelOfControl,
    proxyType: snapshot.proxyType,
  };
}

export function formatProxyEndpointSummary(endpoint: ProxyEndpoint): string {
  const host =
    endpoint.host.includes(':') && !endpoint.host.startsWith('[')
      ? `[${endpoint.host}]`
      : endpoint.host;
  return `${endpoint.type.toUpperCase()} ${host}:${String(endpoint.port)}`;
}
