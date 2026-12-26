import { describe, expect, it, vi } from 'vitest';
import type {
  ContainerChangeEvent,
  ContextualIdentitiesAdapter,
} from '@/lib/browser/contextual-identities';
import type { LocalStorageAdapter } from '@/lib/browser/storage';
import type { TabsAdapter } from '@/lib/browser/tabs';
import { CONTAINER_COLOR_CODES, type NativeContainer } from '@/lib/domain/container';
import { PwnTabError } from '@/lib/errors';
import { createContainerService } from '@/lib/services/container-service';
import { createConfigRepository } from '@/lib/storage/config-repository';

function createFakeEnv(initialNative: NativeContainer[] = []) {
  const store = new Map<string, unknown>();
  const storageListeners = new Map<string, Set<(newValue: unknown) => void>>();
  const nativeMap = new Map<string, NativeContainer>(
    initialNative.map((item) => [item.cookieStoreId, item]),
  );
  const nativeListeners = new Set<(event: ContainerChangeEvent) => void>();
  const createdTabs: { cookieStoreId?: string; url?: string; active?: boolean }[] = [];

  let nextStoreNum = 1;
  let nextIdNum = 1;
  let clock = 1000;

  const emitStorage = (key: string, value: unknown): void => {
    for (const listener of storageListeners.get(key) ?? []) {
      listener(value);
    }
  };

  const storage: LocalStorageAdapter = {
    get: (key) => Promise.resolve(store.get(key)),
    set: (key, value) => {
      store.set(key, value);
      emitStorage(key, value);
      return Promise.resolve();
    },
    remove: (key) => {
      store.delete(key);
      emitStorage(key, undefined);
      return Promise.resolve();
    },
    onChange: (key, listener) => {
      const set = storageListeners.get(key) ?? new Set<(newValue: unknown) => void>();
      set.add(listener);
      storageListeners.set(key, set);
      return () => {
        set.delete(listener);
      };
    },
  };

  const emitNative = (event: ContainerChangeEvent): void => {
    for (const listener of nativeListeners) {
      listener(event);
    }
  };

  const contextualIdentities: ContextualIdentitiesAdapter = {
    list: () => Promise.resolve([...nativeMap.values()]),
    get: (id) => Promise.resolve(nativeMap.get(id) ?? null),
    create: (details) => {
      const cookieStoreId = `firefox-container-${String(nextStoreNum++)}`;
      const color = details.color as keyof typeof CONTAINER_COLOR_CODES;
      const created: NativeContainer = {
        cookieStoreId,
        name: details.name,
        color: details.color,
        colorCode: CONTAINER_COLOR_CODES[color],
        icon: details.icon,
      };
      nativeMap.set(cookieStoreId, created);
      emitNative({ type: 'created', container: created });
      return Promise.resolve(created);
    },
    update: (cookieStoreId, details) => {
      const existing = nativeMap.get(cookieStoreId);
      if (existing === undefined) {
        return Promise.reject(new PwnTabError('CONTAINER_NOT_FOUND', 'Not found'));
      }
      const nextColor = details.color ?? existing.color;
      const updated: NativeContainer = {
        ...existing,
        name: details.name ?? existing.name,
        color: nextColor,
        colorCode: CONTAINER_COLOR_CODES[nextColor as keyof typeof CONTAINER_COLOR_CODES],
        icon: details.icon ?? existing.icon,
      };
      nativeMap.set(cookieStoreId, updated);
      emitNative({ type: 'updated', container: updated });
      return Promise.resolve(updated);
    },
    remove: (cookieStoreId) => {
      const existing = nativeMap.get(cookieStoreId);
      if (existing === undefined) {
        return Promise.reject(new PwnTabError('CONTAINER_NOT_FOUND', 'Not found'));
      }
      nativeMap.delete(cookieStoreId);
      emitNative({ type: 'removed', container: existing });
      return Promise.resolve(existing);
    },
    subscribe: (listener) => {
      nativeListeners.add(listener);
      return () => {
        nativeListeners.delete(listener);
      };
    },
  };

  const tabs: TabsAdapter = {
    create: (options) => {
      createdTabs.push(options);
      return Promise.resolve({ id: createdTabs.length });
    },
    query: () => Promise.resolve([]),
    get: () => Promise.resolve(null),
  };

  const repository = createConfigRepository(storage, () => clock);
  const service = createContainerService({
    repository,
    contextualIdentities,
    tabs,
    generateId: () => `uuid-${String(nextIdNum++)}`,
    now: () => clock,
  });

  return {
    service,
    repository,
    contextualIdentities,
    storage,
    nativeMap,
    createdTabs,
    emitNative,
    advanceClock: (ms: number) => {
      clock += ms;
    },
  };
}

describe('createContainerService (integration)', () => {
  it('supports create, update, duplicate, openTab, and remove lifecycle', async () => {
    const env = createFakeEnv();

    const created = await env.service.create({
      name: '  Admin  ',
      color: 'red',
      icon: 'briefcase',
      note: 'admin@target.test',
      enabled: true,
    });

    expect(created.name).toBe('Admin');
    expect(created.color).toBe('red');
    expect(created.icon).toBe('briefcase');
    expect(created.note).toBe('admin@target.test');
    expect(created.enabled).toBe(true);

    env.advanceClock(1000);
    const updated = await env.service.update(created.firefoxCookieStoreId, {
      name: 'Super Admin',
      color: 'purple',
      icon: 'fingerprint',
      note: 'updated note',
      enabled: false,
      headers: [{ id: 'hdr-1', name: 'X-Role', value: 'admin', enabled: true, action: 'set' }],
      matchReplaceRules: [
        {
          id: 'mr-1',
          pattern: 'foo',
          replacement: 'bar',
          flags: 'g',
          enabled: true,
          order: 0,
          target: 'request-header-value',
        },
      ],
    });

    expect(updated.id).toBe(created.id);
    expect(updated.name).toBe('Super Admin');
    expect(updated.color).toBe('purple');
    expect(updated.note).toBe('updated note');
    expect(updated.enabled).toBe(false);
    expect(updated.headers).toHaveLength(1);
    expect(updated.matchReplaceRules).toHaveLength(1);
    expect(updated.updatedAt).toBe(2000);

    const copy = await env.service.duplicate(created.firefoxCookieStoreId);
    expect(copy.id).not.toBe(created.id);
    expect(copy.firefoxCookieStoreId).not.toBe(created.firefoxCookieStoreId);
    expect(copy.name).toBe('Super Admin Copy');
    expect(copy.color).toBe('purple');
    expect(copy.icon).toBe('fingerprint');
    expect(copy.note).toBe('updated note');
    expect(copy.enabled).toBe(false);
    // Cloned rules must receive fresh IDs so edits do not collide with the source container.
    expect(copy.headers).toHaveLength(1);
    expect(copy.headers[0]?.id).not.toBe('hdr-1');
    expect(copy.headers[0]?.name).toBe('X-Role');
    expect(copy.matchReplaceRules).toHaveLength(1);
    expect(copy.matchReplaceRules[0]?.id).not.toBe('mr-1');
    expect(copy.matchReplaceRules[0]?.pattern).toBe('foo');

    await env.service.openTab(copy.firefoxCookieStoreId);
    expect(env.createdTabs).toEqual([{ cookieStoreId: copy.firefoxCookieStoreId, active: true }]);

    await env.service.remove(created.firefoxCookieStoreId);
    const listed = await env.service.list();
    expect(listed.containers.map((c) => c.name)).toEqual(['Super Admin Copy']);
  });

  it('syncs containers created, renamed, and deleted outside PwnTab', async () => {
    const env = createFakeEnv([
      {
        cookieStoreId: 'firefox-container-99',
        name: 'Preexisting',
        color: 'orange',
        colorCode: '#ff9f00',
        icon: 'cart',
      },
    ]);

    const first = await env.service.list();
    expect(first.containers).toHaveLength(1);
    const stableId = first.containers[0]?.id;

    // External rename
    env.nativeMap.set('firefox-container-99', {
      cookieStoreId: 'firefox-container-99',
      name: 'Renamed Externally',
      color: 'green',
      colorCode: '#51cd00',
      icon: 'tree',
    });

    // External create
    env.nativeMap.set('firefox-container-100', {
      cookieStoreId: 'firefox-container-100',
      name: 'Created Externally',
      color: 'pink',
      colorCode: '#ff4bda',
      icon: 'gift',
    });

    const afterExternalAdd = await env.service.syncFromNative();
    expect(afterExternalAdd.containers).toHaveLength(2);
    expect(afterExternalAdd.containers[0]?.id).toBe(stableId);
    expect(afterExternalAdd.containers[0]?.name).toBe('Renamed Externally');
    expect(afterExternalAdd.containers[1]?.name).toBe('Created Externally');

    // External delete
    env.nativeMap.delete('firefox-container-99');
    const afterExternalDelete = await env.service.syncFromNative();
    expect(afterExternalDelete.containers.map((c) => c.name)).toEqual(['Created Externally']);
  });

  it('rolls back native container creation if persisting metadata fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const env = createFakeEnv();
    vi.spyOn(env.storage, 'set').mockRejectedValue(new Error('quota exceeded'));

    await expect(
      env.service.create({
        name: 'Will Fail',
        color: 'blue',
        icon: 'circle',
        note: '',
        enabled: true,
      }),
    ).rejects.toThrow(/quota exceeded/i);

    expect(env.nativeMap.size).toBe(0);
    expect(errorSpy).toHaveBeenCalled();
  });

  it('reports unavailable gracefully when contextualIdentities is disabled', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const env = createFakeEnv();
    vi.spyOn(env.contextualIdentities, 'list').mockRejectedValue(
      new PwnTabError('CONTAINERS_UNAVAILABLE', 'Containers disabled'),
    );

    const result = await env.service.list();
    expect(result.available).toBe(false);
    expect(result.containers).toEqual([]);
    expect(result.warning).toContain('Containers disabled');
    expect(warnSpy).toHaveBeenCalled();
  });

  it('rejects openTab when container was removed outside PwnTab', async () => {
    const env = createFakeEnv();
    await expect(env.service.openTab('firefox-container-missing')).rejects.toThrow(
      /removed from Firefox/i,
    );
    expect(env.createdTabs).toHaveLength(0);
  });

  it('prunes metadata cleanly when remove is called for an already-deleted container', async () => {
    const env = createFakeEnv([
      {
        cookieStoreId: 'firefox-container-42',
        name: 'Ghost',
        color: 'blue',
        colorCode: '#37adff',
        icon: 'circle',
      },
    ]);

    await env.service.list();
    env.nativeMap.delete('firefox-container-42');

    await env.service.remove('firefox-container-42');
    const stored = await env.repository.load();
    expect(stored.config.containers).toEqual([]);
  });
});
