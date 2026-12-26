import type { BrowserProxySettingsSnapshot, FirefoxProxyInfo } from '../domain/proxy';
import { HTTP_REQUEST_URL_PATTERNS } from './web-request';

export type ProxyOnRequestDetails = {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly tabId: number;
  readonly type: string;
  readonly cookieStoreId?: string | undefined;
  readonly incognito?: boolean | undefined;
  readonly fromCache?: boolean | undefined;
};

export type ProxyOnRequestResult = FirefoxProxyInfo | readonly FirefoxProxyInfo[] | undefined;

export type ProxyOnRequestListener = (
  details: ProxyOnRequestDetails,
) => ProxyOnRequestResult | Promise<ProxyOnRequestResult>;

/**
 * Adapter isolating Firefox's `browser.proxy` API.
 *
 * IMPORTANT: PwnTab NEVER calls `browser.proxy.settings.set()` or `.clear()`.
 * - Per-container and global routing uses `browser.proxy.onRequest`.
 * - `browser.proxy.settings.get({})` is strictly read-only for conflict detection.
 */
export type ProxyAdapter = {
  isAvailable(): boolean;
  onRequest(listener: ProxyOnRequestListener): () => void;
  onError(listener: (message: string) => void): () => void;
  getSettings(): Promise<BrowserProxySettingsSnapshot | null>;
  onSettingsChanged(listener: (snapshot: BrowserProxySettingsSnapshot) => void): () => void;
};

function mapSettingsResult(
  details: browser.types._GetReturnDetails | browser.types._OnChangeDetails,
): BrowserProxySettingsSnapshot {
  const rawValue = details.value as browser.proxy.ProxyConfig | undefined;
  return {
    levelOfControl: details.levelOfControl,
    proxyType: rawValue?.proxyType,
    http: rawValue?.http,
    ssl: rawValue?.ssl,
    socks: rawValue?.socks,
    autoConfigUrl: rawValue?.autoConfigUrl,
    passthrough: rawValue?.passthrough,
  };
}

export function createFirefoxProxyAdapter(): ProxyAdapter {
  const isAvailable = (): boolean => typeof browser.proxy !== 'undefined';

  return {
    isAvailable,

    onRequest(listener: ProxyOnRequestListener): () => void {
      if (!isAvailable()) {
        return () => undefined;
      }

      // `@types/firefox-webext-browser` types `proxy.onRequest` listener return as `void`,
      // whereas Firefox's runtime contract accepts `ProxyInfo | ProxyInfo[] | undefined` (or Promise).
      const handleRequest = (
        details: browser.proxy._OnRequestDetails,
      ): ProxyOnRequestResult | Promise<ProxyOnRequestResult> =>
        listener({
          requestId: details.requestId,
          url: details.url,
          method: details.method,
          tabId: details.tabId,
          type: details.type,
          cookieStoreId: details.cookieStoreId,
          incognito: details.incognito,
          fromCache: details.fromCache,
        });

      const typedHandler = handleRequest as unknown as (
        details: browser.proxy._OnRequestDetails,
      ) => void;

      browser.proxy.onRequest.addListener(typedHandler, {
        urls: [...HTTP_REQUEST_URL_PATTERNS],
      });

      return () => {
        browser.proxy.onRequest.removeListener(typedHandler);
      };
    },

    onError(listener: (message: string) => void): () => void {
      if (!isAvailable() || typeof browser.proxy.onError === 'undefined') {
        return () => undefined;
      }

      const handleError = (error: Error): void => {
        listener(error.message);
      };

      browser.proxy.onError.addListener(handleError);
      return () => {
        browser.proxy.onError.removeListener(handleError);
      };
    },

    async getSettings(): Promise<BrowserProxySettingsSnapshot | null> {
      if (!isAvailable() || typeof browser.proxy.settings === 'undefined') {
        return null;
      }
      const details = await browser.proxy.settings.get({});
      return mapSettingsResult(details);
    },

    onSettingsChanged(listener: (snapshot: BrowserProxySettingsSnapshot) => void): () => void {
      if (!isAvailable() || typeof browser.proxy.settings === 'undefined') {
        return () => undefined;
      }

      const handleChange = (details: browser.types._OnChangeDetails): void => {
        listener(mapSettingsResult(details));
      };

      browser.proxy.settings.onChange.addListener(handleChange);
      return () => {
        browser.proxy.settings.onChange.removeListener(handleChange);
      };
    },
  };
}
