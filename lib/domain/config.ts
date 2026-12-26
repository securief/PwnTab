import { createDefaultBurpHeaderConfig, type BurpHeaderConfig } from './burp';
import type {
  PwnTabContainerMeta,
  PwnTabContainerMetaV2,
  PwnTabContainerMetaV3,
} from './container';
import {
  createDefaultGlobalSecurityHeadersConfig,
  type GlobalSecurityHeadersConfig,
} from './security-headers';

export const THEME_MODES = ['system', 'light', 'dark'] as const;

export type ThemeMode = (typeof THEME_MODES)[number];

export type PwnTabPreferences = {
  readonly theme: ThemeMode;
};

export type PwnTabConfigV1 = {
  readonly schemaVersion: 1;
  readonly preferences: PwnTabPreferences;
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type PwnTabConfigV2 = {
  readonly schemaVersion: 2;
  readonly preferences: PwnTabPreferences;
  readonly containers: readonly PwnTabContainerMetaV2[];
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type PwnTabConfigV3 = {
  readonly schemaVersion: 3;
  readonly preferences: PwnTabPreferences;
  readonly containers: readonly PwnTabContainerMetaV3[];
  readonly createdAt: number;
  readonly updatedAt: number;
};

/**
 * Primary PwnTab configuration persisted in `pwntab.config` (schema v4).
 * Proxy configurations are intentionally separated in `pwntab.proxy.global` and `pwntab.proxy.containers`.
 */
export type PwnTabConfig = {
  readonly schemaVersion: 4;
  readonly preferences: PwnTabPreferences;
  readonly burp: BurpHeaderConfig;
  readonly securityHeaders: GlobalSecurityHeadersConfig;
  readonly containers: readonly PwnTabContainerMeta[];
  readonly createdAt: number;
  readonly updatedAt: number;
};

export type ConfigLoadStatus = 'loaded' | 'initialized' | 'recovered_invalid' | 'recovered_corrupt';

export type ConfigLoadResult = {
  readonly config: PwnTabConfig;
  readonly status: ConfigLoadStatus;
  readonly warning?: string;
};

export function createDefaultConfig(now: number = Date.now()): PwnTabConfig {
  return {
    schemaVersion: 4,
    preferences: {
      theme: 'system',
    },
    burp: createDefaultBurpHeaderConfig(),
    securityHeaders: createDefaultGlobalSecurityHeadersConfig(),
    containers: [],
    createdAt: now,
    updatedAt: now,
  };
}
