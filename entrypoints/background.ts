import { createFirefoxContextualIdentitiesAdapter } from '../lib/browser/contextual-identities';
import { createFirefoxHostPermissionsAdapter } from '../lib/browser/permissions';
import { onExtensionInstalled } from '../lib/browser/runtime';
import { createFirefoxScriptingAdapter } from '../lib/browser/scripting';
import { createFirefoxLocalStorageAdapter } from '../lib/browser/storage';
import { createFirefoxTabsAdapter } from '../lib/browser/tabs';
import { createFirefoxWebRequestAdapter } from '../lib/browser/web-request';
import { logger } from '../lib/logger';
import { getConfigRepository, getConfigService } from '../lib/services/config-service';
import { getContainerService } from '../lib/services/container-service';
import { createMessageRouter } from '../lib/services/message-router';
import { createPostMessageService } from '../lib/services/postmessage-service';
import { createDefaultProxyRoutingService } from '../lib/services/proxy-service';
import { createRequestPolicyService } from '../lib/services/request-policy-service';
import { createToolboxService } from '../lib/services/toolbox-service';
import {
  createPostMessageConfigRepository,
  createPostMessageLogRepository,
} from '../lib/storage/postmessage-repository';

export default defineBackground(() => {
  const contextualIdentities = createFirefoxContextualIdentitiesAdapter();
  const hostPermissions = createFirefoxHostPermissionsAdapter();
  const webRequestAdapter = createFirefoxWebRequestAdapter();
  const scriptingAdapter = createFirefoxScriptingAdapter();
  const tabsAdapter = createFirefoxTabsAdapter();
  const localStorageAdapter = createFirefoxLocalStorageAdapter();

  const requestPolicyService = createRequestPolicyService(
    getConfigRepository(),
    webRequestAdapter,
    hostPermissions,
    contextualIdentities,
  );

  const proxyRoutingService = createDefaultProxyRoutingService({
    webRequestAdapter,
    hostPermissions,
  });

  const postMessageService = createPostMessageService(
    createPostMessageConfigRepository(localStorageAdapter),
    createPostMessageLogRepository(localStorageAdapter),
    scriptingAdapter,
    hostPermissions,
  );

  const toolboxService = createToolboxService(tabsAdapter, scriptingAdapter, hostPermissions);

  const extensionOrigin = browser.runtime.getURL('');
  const messageRouter = createMessageRouter({
    extensionId: browser.runtime.id,
    extensionOrigin,
    postMessageService,
    toolboxService,
  });

  const triggerSync = (reason: string): void => {
    void getContainerService()
      .syncFromNative()
      .then((result) => {
        if (result.warning !== undefined) {
          logger.warn(`Container sync (${reason}) warning`, result.warning);
        }
      })
      .catch((error: unknown) => {
        logger.error(`Container sync (${reason}) failed`, error);
      });
  };

  // Register listeners synchronously at startup so lifecycle, container, proxy, messaging, and HTTP request events are never missed.
  requestPolicyService.start();
  proxyRoutingService.start();
  postMessageService.start();

  browser.runtime.onMessage.addListener((message: unknown, sender) => {
    return messageRouter.handleMessage(message, {
      ...(sender.id !== undefined ? { id: sender.id } : {}),
      ...(sender.url !== undefined ? { url: sender.url } : {}),
      ...(sender.frameId !== undefined ? { frameId: sender.frameId } : {}),
      ...(sender.tab !== undefined
        ? {
            tab: {
              ...(sender.tab.id !== undefined ? { id: sender.tab.id } : {}),
              ...(sender.tab.cookieStoreId !== undefined
                ? { cookieStoreId: sender.tab.cookieStoreId }
                : {}),
              ...(sender.tab.url !== undefined ? { url: sender.tab.url } : {}),
            },
          }
        : {}),
    });
  });

  onExtensionInstalled((details) => {
    logger.info('Extension lifecycle event', details.reason);
    void getConfigService()
      .load()
      .then((result) => {
        if (result.warning !== undefined) {
          logger.warn('Configuration loaded with warning', result.warning);
        } else {
          logger.info('Configuration ready', result.status);
        }
        requestPolicyService.updateFromConfig(result.config);
        proxyRoutingService.updateConfigSnapshot(result.config);
        triggerSync(details.reason);
      })
      .catch((error: unknown) => {
        logger.error('Failed to initialize configuration on install', error);
      });
  });

  contextualIdentities.subscribe((event) => {
    logger.info('Native container event', event.type);
    triggerSync(`native:${event.type}`);
  });

  logger.info('Background initialized');
});
