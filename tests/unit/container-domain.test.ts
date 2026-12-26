import { describe, expect, it } from 'vitest';
import {
  buildDuplicateContainerName,
  filterContainers,
  getContainerColorCode,
  normalizeContainerColor,
  normalizeContainerIcon,
  reconcileContainers,
  type NativeContainer,
  type PwnTabContainerMeta,
} from '@/lib/domain/container';
import { createDefaultContainerSecurityHeadersConfig } from '@/lib/domain/security-headers';

describe('container domain helpers', () => {
  it('normalizes unknown color/icon names to safe defaults and maps Firefox color aliases', () => {
    expect(normalizeContainerColor('turquoise')).toBe('turquoise');
    expect(normalizeContainerColor('cyan')).toBe('turquoise');
    expect(normalizeContainerColor('CYAN')).toBe('turquoise');
    expect(normalizeContainerColor('unknown-color')).toBe('blue');
    expect(normalizeContainerIcon('cart')).toBe('cart');
    expect(normalizeContainerIcon('unknown-icon')).toBe('fingerprint');
  });

  it('prefers valid hex colorCode from Firefox over fallback map', () => {
    expect(getContainerColorCode('blue', '#123456')).toBe('#123456');
    expect(getContainerColorCode('blue', 'not-a-hex')).toBe('#37adff');
    expect(getContainerColorCode('red')).toBe('#ff613d');
  });

  it('builds unique duplicate names without collisions', () => {
    expect(buildDuplicateContainerName('Admin', ['Admin'])).toBe('Admin Copy');
    expect(buildDuplicateContainerName('Admin', ['Admin', 'Admin Copy'])).toBe('Admin Copy 2');
    expect(buildDuplicateContainerName('Admin', ['admin', 'admin copy', 'admin copy 2'])).toBe(
      'Admin Copy 3',
    );
  });

  it('truncates long duplicate names to stay within max length', () => {
    const longName = 'A'.repeat(64);
    const duplicate = buildDuplicateContainerName(longName, [longName], 64);
    expect(duplicate.length).toBeLessThanOrEqual(64);
    expect(duplicate.endsWith(' Copy')).toBe(true);
  });
});

describe('reconcileContainers', () => {
  it('creates metadata for containers added outside PwnTab and prunes deleted ones', () => {
    let idCounter = 0;
    const generateId = () => `id-${String(++idCounter)}`;

    const native: NativeContainer[] = [
      {
        cookieStoreId: 'firefox-container-1',
        name: 'Admin Renamed',
        color: 'red',
        colorCode: '#ff613d',
        icon: 'briefcase',
      },
      {
        cookieStoreId: 'firefox-container-3',
        name: 'External Container',
        color: 'green',
        colorCode: '#51cd00',
        icon: 'tree',
      },
    ];

    const stored: PwnTabContainerMeta[] = [
      {
        id: 'stable-admin',
        firefoxCookieStoreId: 'firefox-container-1',
        note: 'admin@target.local',
        enabled: false,
        sendBurpHeaders: true,
        headers: [],
        matchReplaceRules: [],
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
        createdAt: 100,
        updatedAt: 200,
      },
      {
        id: 'deleted-id',
        firefoxCookieStoreId: 'firefox-container-2',
        note: 'stale note',
        enabled: true,
        sendBurpHeaders: true,
        headers: [],
        matchReplaceRules: [],
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
        createdAt: 100,
        updatedAt: 100,
      },
    ];

    const result = reconcileContainers(native, stored, generateId, 500);
    expect(result.changed).toBe(true);
    expect(result.addedCount).toBe(1);
    expect(result.removedCount).toBe(1);
    expect(result.metadata).toHaveLength(2);

    const admin = result.containers[0];
    expect(admin?.id).toBe('stable-admin');
    expect(admin?.name).toBe('Admin Renamed');
    expect(admin?.note).toBe('admin@target.local');
    expect(admin?.enabled).toBe(false);

    const external = result.containers[1];
    expect(external?.id).toBe('id-1');
    expect(external?.firefoxCookieStoreId).toBe('firefox-container-3');
    expect(external?.note).toBe('');
    expect(external?.enabled).toBe(true);
  });

  it('reports changed=false when native and stored containers match cleanly', () => {
    const native: NativeContainer[] = [
      {
        cookieStoreId: 'firefox-container-1',
        name: 'User',
        color: 'blue',
        colorCode: '#37adff',
        icon: 'fingerprint',
      },
    ];
    const stored: PwnTabContainerMeta[] = [
      {
        id: 'stable-1',
        firefoxCookieStoreId: 'firefox-container-1',
        note: '',
        enabled: true,
        sendBurpHeaders: true,
        headers: [],
        matchReplaceRules: [],
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
        createdAt: 100,
        updatedAt: 100,
      },
    ];
    const result = reconcileContainers(native, stored, () => 'unused', 500);
    expect(result.changed).toBe(false);
    expect(result.addedCount).toBe(0);
    expect(result.removedCount).toBe(0);
  });

  it('deduplicates duplicate stored metadata entries by cookieStoreId', () => {
    const native: NativeContainer[] = [
      {
        cookieStoreId: 'firefox-container-1',
        name: 'User',
        color: 'blue',
        colorCode: '#37adff',
        icon: 'fingerprint',
      },
    ];
    const stored: PwnTabContainerMeta[] = [
      {
        id: 'first',
        firefoxCookieStoreId: 'firefox-container-1',
        note: 'first note',
        enabled: true,
        sendBurpHeaders: true,
        headers: [],
        matchReplaceRules: [],
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
        createdAt: 100,
        updatedAt: 100,
      },
      {
        id: 'second',
        firefoxCookieStoreId: 'firefox-container-1',
        note: 'duplicate note',
        enabled: false,
        sendBurpHeaders: true,
        headers: [],
        matchReplaceRules: [],
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
        createdAt: 101,
        updatedAt: 101,
      },
    ];
    const result = reconcileContainers(native, stored, () => 'unused', 500);
    expect(result.changed).toBe(true);
    expect(result.metadata).toHaveLength(1);
    expect(result.metadata[0]?.id).toBe('first');
  });

  it('filters containers by name, note, color, or cookieStoreId', () => {
    const reconciled = reconcileContainers(
      [
        {
          cookieStoreId: 'firefox-container-1',
          name: 'Admin',
          color: 'red',
          colorCode: '#ff613d',
          icon: 'briefcase',
        },
        {
          cookieStoreId: 'firefox-container-2',
          name: 'Guest',
          color: 'blue',
          colorCode: '#37adff',
          icon: 'circle',
        },
      ],
      [
        {
          id: 'id-1',
          firefoxCookieStoreId: 'firefox-container-1',
          note: 'boss@example.test',
          enabled: true,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'id-2',
          firefoxCookieStoreId: 'firefox-container-2',
          note: 'readonly user',
          enabled: true,
          sendBurpHeaders: true,
          headers: [],
          matchReplaceRules: [],
          securityHeaders: createDefaultContainerSecurityHeadersConfig(),
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      () => 'fallback',
      1,
    );

    expect(filterContainers(reconciled.containers, '')).toHaveLength(2);
    expect(filterContainers(reconciled.containers, 'BOSS')).toHaveLength(1);
    expect(filterContainers(reconciled.containers, 'blue')[0]?.name).toBe('Guest');
    expect(filterContainers(reconciled.containers, 'container-1')[0]?.name).toBe('Admin');
  });
});
