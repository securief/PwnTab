import type { HeaderRule, MatchReplaceRule } from './request-policy';
import {
  createDefaultContainerSecurityHeadersConfig,
  type ContainerSecurityHeadersConfig,
} from './security-headers';

export const CONTAINER_COLORS = [
  'blue',
  'turquoise',
  'green',
  'yellow',
  'orange',
  'red',
  'pink',
  'purple',
  'toolbar',
] as const;

export type ContainerColor = (typeof CONTAINER_COLORS)[number];

export const CONTAINER_COLOR_CODES: Readonly<Record<ContainerColor, string>> = {
  blue: '#37adff',
  turquoise: '#00c79a',
  green: '#51cd00',
  yellow: '#ffcb00',
  orange: '#ff9f00',
  red: '#ff613d',
  pink: '#ff4bda',
  purple: '#af51f5',
  toolbar: '#7c8798',
};

export const CONTAINER_COLOR_LABELS: Readonly<Record<ContainerColor, string>> = {
  blue: 'Blue',
  turquoise: 'Turquoise',
  green: 'Green',
  yellow: 'Yellow',
  orange: 'Orange',
  red: 'Red',
  pink: 'Pink',
  purple: 'Purple',
  toolbar: 'Gray',
};

export const CONTAINER_ICONS = [
  'fingerprint',
  'briefcase',
  'dollar',
  'cart',
  'circle',
  'gift',
  'vacation',
  'food',
  'fruit',
  'pet',
  'tree',
  'chill',
  'fence',
] as const;

export type ContainerIcon = (typeof CONTAINER_ICONS)[number];

export const CONTAINER_ICON_LABELS: Readonly<Record<ContainerIcon, string>> = {
  fingerprint: 'Fingerprint',
  briefcase: 'Briefcase',
  dollar: 'Dollar',
  cart: 'Cart',
  circle: 'Circle',
  gift: 'Gift',
  vacation: 'Vacation',
  food: 'Food',
  fruit: 'Fruit',
  pet: 'Pet',
  tree: 'Tree',
  chill: 'Chill',
  fence: 'Fence',
};

export const DEFAULT_CONTAINER_COLOR: ContainerColor = 'blue';
export const DEFAULT_CONTAINER_ICON: ContainerIcon = 'fingerprint';

/**
 * Snapshot of a native Firefox contextual identity.
 * Firefox remains the source of truth for name, color, icon, and cookieStoreId.
 */
export type NativeContainer = {
  readonly cookieStoreId: string;
  readonly name: string;
  readonly color: string;
  readonly colorCode: string;
  readonly icon: string;
  readonly iconUrl?: string;
};

export type PwnTabContainerMetaV2 = {
  readonly id: string;
  readonly firefoxCookieStoreId: string;
  readonly note: string;
  readonly enabled: boolean;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type PwnTabContainerMetaV3 = {
  readonly id: string;
  readonly firefoxCookieStoreId: string;
  readonly note: string;
  readonly enabled: boolean;
  readonly headers: readonly HeaderRule[];
  readonly matchReplaceRules: readonly MatchReplaceRule[];
  readonly createdAt: number;
  readonly updatedAt: number;
};

/**
 * PwnTab-owned metadata persisted in local storage (schema v4).
 * Linked to Firefox exclusively via firefoxCookieStoreId; uses a stable internal id.
 * Per-container proxy configuration is stored independently under `pwntab.proxy.containers`.
 */
export type PwnTabContainerMeta = {
  readonly id: string;
  readonly firefoxCookieStoreId: string;
  readonly note: string;
  readonly enabled: boolean;
  readonly sendBurpHeaders: boolean;
  readonly headers: readonly HeaderRule[];
  readonly matchReplaceRules: readonly MatchReplaceRule[];
  readonly securityHeaders: ContainerSecurityHeadersConfig;
  readonly createdAt: number;
  readonly updatedAt: number;
};

/**
 * Combined runtime view merging native Firefox identity with PwnTab metadata.
 */
export type ManagedContainer = {
  readonly id: string;
  readonly firefoxCookieStoreId: string;
  readonly name: string;
  readonly color: ContainerColor;
  readonly colorCode: string;
  readonly icon: ContainerIcon;
  readonly iconUrl?: string;
  readonly note: string;
  readonly enabled: boolean;
  readonly sendBurpHeaders: boolean;
  readonly headers: readonly HeaderRule[];
  readonly matchReplaceRules: readonly MatchReplaceRule[];
  readonly securityHeaders: ContainerSecurityHeadersConfig;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type CreateContainerInput = {
  readonly name: string;
  readonly color: ContainerColor;
  readonly icon: ContainerIcon;
  readonly note: string;
  readonly enabled: boolean;
  readonly sendBurpHeaders?: boolean;
};

export type UpdateContainerInput = {
  readonly name?: string;
  readonly color?: ContainerColor;
  readonly icon?: ContainerIcon;
  readonly note?: string;
  readonly enabled?: boolean;
  readonly sendBurpHeaders?: boolean;
  readonly headers?: readonly HeaderRule[];
  readonly matchReplaceRules?: readonly MatchReplaceRule[];
  readonly securityHeaders?: ContainerSecurityHeadersConfig;
};

export type ContainerReconciliationResult = {
  readonly containers: readonly ManagedContainer[];
  readonly metadata: readonly PwnTabContainerMeta[];
  readonly changed: boolean;
  readonly addedCount: number;
  readonly removedCount: number;
};

const COLOR_SET: ReadonlySet<string> = new Set(CONTAINER_COLORS);
const ICON_SET: ReadonlySet<string> = new Set(CONTAINER_ICONS);

/**
 * Firefox returns `'cyan'` internally for `'turquoise'` containers in newer builds.
 */
const NATIVE_COLOR_ALIASES: Readonly<Record<string, ContainerColor>> = {
  cyan: 'turquoise',
};

export function isValidContainerColor(value: string): value is ContainerColor {
  return COLOR_SET.has(value);
}

export function isValidContainerIcon(value: string): value is ContainerIcon {
  return ICON_SET.has(value);
}

export function normalizeContainerColor(value: string): ContainerColor {
  const normalized = value.trim().toLowerCase();
  if (isValidContainerColor(normalized)) {
    return normalized;
  }
  return NATIVE_COLOR_ALIASES[normalized] ?? DEFAULT_CONTAINER_COLOR;
}

export function normalizeContainerIcon(value: string): ContainerIcon {
  return isValidContainerIcon(value) ? value : DEFAULT_CONTAINER_ICON;
}

export function getContainerColorCode(color: ContainerColor, nativeCode?: string): string {
  if (nativeCode !== undefined && /^#[0-9a-fA-F]{6}$/.test(nativeCode)) {
    return nativeCode;
  }
  return CONTAINER_COLOR_CODES[color];
}

export function normalizeContainerName(name: string): string {
  return name.trim();
}

export function buildDuplicateContainerName(
  sourceName: string,
  existingNames: readonly string[],
  maxLength = 64,
): string {
  const taken = new Set(existingNames.map((item) => item.trim().toLowerCase()));
  const base = sourceName.trim() || 'Container';

  const fit = (suffix: string): string => {
    const available = Math.max(1, maxLength - suffix.length);
    return `${base.slice(0, available).trimEnd()}${suffix}`;
  };

  const firstCandidate = fit(' Copy');
  if (!taken.has(firstCandidate.toLowerCase())) {
    return firstCandidate;
  }

  for (let index = 2; index < 1000; index += 1) {
    const candidate = fit(` Copy ${String(index)}`);
    if (!taken.has(candidate.toLowerCase())) {
      return candidate;
    }
  }

  return fit(` ${String(Date.now())}`);
}

export function filterContainers(
  containers: readonly ManagedContainer[],
  query: string,
): readonly ManagedContainer[] {
  const normalized = query.trim().toLowerCase();
  if (normalized.length === 0) {
    return containers;
  }
  return containers.filter(
    (container) =>
      container.name.toLowerCase().includes(normalized) ||
      container.note.toLowerCase().includes(normalized) ||
      container.color.toLowerCase().includes(normalized) ||
      container.firefoxCookieStoreId.toLowerCase().includes(normalized),
  );
}

/**
 * Reconciles native Firefox contextual identities with stored PwnTab metadata.
 *
 * - Containers created outside PwnTab receive a fresh stable internal ID and default metadata.
 * - Containers deleted outside PwnTab are pruned from PwnTab metadata.
 * - Native identity attributes (name, color, icon, colorCode) always come from Firefox.
 */
export function reconcileContainers(
  nativeContainers: readonly NativeContainer[],
  storedMetadata: readonly PwnTabContainerMeta[],
  generateId: () => string,
  now: number,
): ContainerReconciliationResult {
  const metaByStoreId = new Map<string, PwnTabContainerMeta>();
  let hadDuplicateStored = false;

  for (const meta of storedMetadata) {
    if (metaByStoreId.has(meta.firefoxCookieStoreId)) {
      hadDuplicateStored = true;
      continue;
    }
    metaByStoreId.set(meta.firefoxCookieStoreId, meta);
  }

  const seenNativeIds = new Set<string>();
  const nextMetadata: PwnTabContainerMeta[] = [];
  const merged: ManagedContainer[] = [];
  let addedCount = 0;

  for (const native of nativeContainers) {
    if (seenNativeIds.has(native.cookieStoreId)) {
      continue;
    }
    seenNativeIds.add(native.cookieStoreId);

    const existing = metaByStoreId.get(native.cookieStoreId);
    const meta: PwnTabContainerMeta =
      existing ??
      (() => {
        addedCount += 1;
        return {
          id: generateId(),
          firefoxCookieStoreId: native.cookieStoreId,
          note: '',
          enabled: true,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: now,
          updatedAt: now,
        };
      })();

    nextMetadata.push(meta);

    const color = normalizeContainerColor(native.color);
    const icon = normalizeContainerIcon(native.icon);
    merged.push({
      id: meta.id,
      firefoxCookieStoreId: native.cookieStoreId,
      name: native.name,
      color,
      colorCode: getContainerColorCode(color, native.colorCode),
      icon,
      ...(native.iconUrl !== undefined ? { iconUrl: native.iconUrl } : {}),
      note: meta.note,
      enabled: meta.enabled,
      sendBurpHeaders: meta.sendBurpHeaders,
      headers: meta.headers,
      matchReplaceRules: meta.matchReplaceRules,
      securityHeaders: meta.securityHeaders,
      createdAt: meta.createdAt,
      updatedAt: meta.updatedAt,
    });
  }

  const removedCount = metaByStoreId.size - (nextMetadata.length - addedCount);
  const changed = addedCount > 0 || removedCount > 0 || hadDuplicateStored;

  return {
    containers: merged,
    metadata: nextMetadata,
    changed,
    addedCount,
    removedCount,
  };
}
