import type { HostPermissionsAdapter } from '../browser/permissions';
import type { ScriptingAdapter } from '../browser/scripting';
import { POSTMESSAGE_CONTENT_SCRIPT_FILE, POSTMESSAGE_CONTENT_SCRIPT_ID } from '../constants';
import {
  appendPostMessageLogEntry,
  createDefaultPostMessageConfig,
  createEmptyPostMessageLogStore,
  sanitizeObservedUrl,
  truncateText,
  type PostMessageCapturePayload,
  type PostMessageLogEntry,
  type PostMessageLogStore,
  type PostMessageLoggerConfig,
} from '../domain/postmessage';
import { getErrorMessage, PwnTabError } from '../errors';
import { logger } from '../logger';
import type {
  PostMessageConfigRepository,
  PostMessageLogRepository,
} from '../storage/postmessage-repository';
import { validatePostMessageLoggerConfig } from '../validation/postmessage-schema';

export type PostMessageCaptureContext = {
  readonly tabId: number;
  readonly frameId: number;
  readonly cookieStoreId: string;
};

export type PostMessageService = {
  start(): void;
  getState(): Promise<{
    readonly config: PostMessageLoggerConfig;
    readonly store: PostMessageLogStore;
  }>;
  setConfig(nextConfig: PostMessageLoggerConfig): Promise<PostMessageLoggerConfig>;
  recordCapture(
    context: PostMessageCaptureContext,
    payload: PostMessageCapturePayload,
  ): Promise<PostMessageLogEntry | null>;
  clearLogs(): Promise<PostMessageLogStore>;
  syncRegistration(): Promise<void>;
  dispose(): void;
};

function createLogEntryId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `pm-${String(Date.now())}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createPostMessageService(
  configRepo: PostMessageConfigRepository,
  logRepo: PostMessageLogRepository,
  scripting: ScriptingAdapter,
  hostPermissions?: HostPermissionsAdapter,
  now: () => number = () => Date.now(),
): PostMessageService {
  let currentConfig: PostMessageLoggerConfig = createDefaultPostMessageConfig(now());
  let currentStore: PostMessageLogStore = createEmptyPostMessageLogStore(now());
  let loaded = false;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let unsubscribeConfig: (() => void) | null = null;
  let unsubscribePermissions: (() => void) | null = null;
  let started = false;
  let registrationChain: Promise<void> = Promise.resolve();

  const ensureLoaded = async (): Promise<void> => {
    if (loaded) {
      return;
    }
    const [config, store] = await Promise.all([configRepo.load(), logRepo.load()]);
    currentConfig = config;
    currentStore = store;
    loaded = true;
  };

  const schedulePersistLogs = (): void => {
    if (persistTimer !== null) {
      return;
    }
    persistTimer = setTimeout(() => {
      persistTimer = null;
      void logRepo.save(currentStore).catch((error: unknown) => {
        logger.warn('Failed to persist PostMessage logs', getErrorMessage(error));
      });
    }, 150);
  };

  const syncRegistrationInternal = async (): Promise<void> => {
    await ensureLoaded();
    if (!scripting.isAvailable()) {
      return;
    }

    // Always unregister first so frame/enabled changes never leave duplicate registrations.
    await scripting.unregisterContentScript(POSTMESSAGE_CONTENT_SCRIPT_ID);

    if (!currentConfig.enabled) {
      return;
    }

    if (hostPermissions !== undefined) {
      const granted = await hostPermissions.check();
      if (!granted) {
        logger.warn('PostMessage Logger enabled but HTTP/HTTPS host permissions are not granted');
        return;
      }
    }

    await scripting.registerContentScript({
      id: POSTMESSAGE_CONTENT_SCRIPT_ID,
      js: [POSTMESSAGE_CONTENT_SCRIPT_FILE],
      matches: ['http://*/*', 'https://*/*'],
      allFrames: currentConfig.captureAllFrames,
      runAt: 'document_start',
      world: 'ISOLATED',
      persistAcrossSessions: false,
    });
  };

  const syncRegistration = (): Promise<void> => {
    const next = registrationChain.then(syncRegistrationInternal, syncRegistrationInternal);
    registrationChain = next.catch(() => undefined);
    return next;
  };

  return {
    start(): void {
      if (started) {
        return;
      }
      started = true;

      void ensureLoaded()
        .then(() => syncRegistration())
        .catch((error: unknown) => {
          logger.warn('Failed to initialize PostMessage Logger', getErrorMessage(error));
        });

      unsubscribeConfig = configRepo.subscribe((nextConfig) => {
        currentConfig = nextConfig;
        loaded = true;
        void syncRegistration().catch((error: unknown) => {
          logger.warn(
            'Failed to sync PostMessage content script registration',
            getErrorMessage(error),
          );
        });
      });

      if (hostPermissions !== undefined) {
        unsubscribePermissions = hostPermissions.subscribe(() => {
          void syncRegistration().catch((error: unknown) => {
            logger.warn(
              'Failed to re-sync PostMessage registration on permission change',
              getErrorMessage(error),
            );
          });
        });
      }
    },

    async getState() {
      await ensureLoaded();
      return {
        config: currentConfig,
        store: currentStore,
      };
    },

    async setConfig(nextConfig: PostMessageLoggerConfig): Promise<PostMessageLoggerConfig> {
      const validated = validatePostMessageLoggerConfig(nextConfig);
      if (!validated.ok) {
        throw new PwnTabError('POSTMESSAGE_VALIDATION_FAILED', validated.error);
      }
      await ensureLoaded();
      const saved = await configRepo.save(validated.data);
      currentConfig = saved;

      // Trim existing in-memory entries immediately if maxEntries was lowered.
      if (currentStore.entries.length > saved.maxEntries) {
        if (persistTimer !== null) {
          clearTimeout(persistTimer);
          persistTimer = null;
        }
        const dropped = currentStore.entries.length - saved.maxEntries;
        currentStore = {
          ...currentStore,
          entries: currentStore.entries.slice(0, saved.maxEntries),
          droppedCount: currentStore.droppedCount + dropped,
          updatedAt: now(),
        };
        await logRepo.save(currentStore);
      }

      await syncRegistration();
      return saved;
    },

    async recordCapture(
      context: PostMessageCaptureContext,
      payload: PostMessageCapturePayload,
    ): Promise<PostMessageLogEntry | null> {
      await ensureLoaded();
      if (!currentConfig.enabled) {
        return null;
      }

      const clippedPayload = truncateText(payload.payloadPreview, currentConfig.maxPayloadChars);
      const entry: PostMessageLogEntry = {
        id: createLogEntryId(),
        tabId: context.tabId,
        frameId: context.frameId,
        cookieStoreId: context.cookieStoreId,
        origin: payload.origin,
        destinationOrigin: payload.destinationOrigin,
        destinationUrl: sanitizeObservedUrl(payload.destinationUrl),
        sourceRelation: payload.sourceRelation,
        isTopFrame: payload.isTopFrame,
        dataType: payload.dataType,
        payloadPreview: clippedPayload.text,
        payloadTruncated: payload.payloadTruncated || clippedPayload.truncated,
        timestamp: payload.timestamp,
      };

      currentStore = appendPostMessageLogEntry(
        currentStore,
        entry,
        currentConfig.maxEntries,
        now(),
      );
      schedulePersistLogs();
      return entry;
    },

    async clearLogs(): Promise<PostMessageLogStore> {
      if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      const cleared = await logRepo.clear();
      currentStore = cleared;
      loaded = true;
      return cleared;
    },

    syncRegistration,

    dispose(): void {
      if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      unsubscribeConfig?.();
      unsubscribeConfig = null;
      unsubscribePermissions?.();
      unsubscribePermissions = null;
      started = false;
    },
  };
}
