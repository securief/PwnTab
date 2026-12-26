import type { HttpHeaderEntry } from '../domain/request-policy';

/**
 * Intercepted HTTP/HTTPS URL patterns matching the declared manifest `host_permissions`.
 * Intentionally excludes non-HTTP schemes such as `file://` and `ftp://`.
 */
export const HTTP_REQUEST_URL_PATTERNS: readonly string[] = ['http://*/*', 'https://*/*'];

export type BeforeSendHeadersDetails = {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly tabId: number;
  readonly type: string;
  readonly cookieStoreId?: string | undefined;
  readonly requestHeaders?: readonly HttpHeaderEntry[] | undefined;
};

export type BeforeSendHeadersResult = {
  readonly requestHeaders?: readonly HttpHeaderEntry[];
};

export type BeforeSendHeadersListener = (
  details: BeforeSendHeadersDetails,
) => BeforeSendHeadersResult | Promise<BeforeSendHeadersResult | undefined> | undefined;

export type HeadersReceivedDetails = {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly tabId: number;
  readonly type: string;
  readonly statusCode: number;
  readonly cookieStoreId?: string | undefined;
  readonly responseHeaders?: readonly HttpHeaderEntry[] | undefined;
};

export type HeadersReceivedResult = {
  readonly responseHeaders?: readonly HttpHeaderEntry[];
};

export type HeadersReceivedListener = (
  details: HeadersReceivedDetails,
) => HeadersReceivedResult | Promise<HeadersReceivedResult | undefined> | undefined;

export type AuthRequiredDetails = {
  readonly requestId: string;
  readonly url: string;
  readonly tabId: number;
  readonly cookieStoreId?: string | undefined;
  readonly isProxy: boolean;
  readonly scheme: string;
  readonly challengerHost: string;
  readonly challengerPort: number;
};

export type AuthRequiredResult = {
  readonly authCredentials?: {
    readonly username: string;
    readonly password: string;
  };
};

export type AuthRequiredListener = (
  details: AuthRequiredDetails,
) => AuthRequiredResult | Promise<AuthRequiredResult | undefined> | undefined;

/**
 * Adapter isolating Firefox's blocking `browser.webRequest` APIs:
 * - `onBeforeSendHeaders` (custom request headers, Match & Replace, Burp identification headers)
 * - `onHeadersReceived` (selective security response-header removal)
 * - `onAuthRequired` (HTTP/HTTPS proxy 407 authentication challenges)
 */
export type WebRequestAdapter = {
  onBeforeSendHeaders(listener: BeforeSendHeadersListener): () => void;
  onHeadersReceived(listener: HeadersReceivedListener): () => void;
  onAuthRequired(listener: AuthRequiredListener): () => void;
};

function mapHeaderEntries(headers: readonly HttpHeaderEntry[]): browser.webRequest.HttpHeaders {
  return headers.map((header) => {
    if (header.binaryValue !== undefined) {
      return {
        name: header.name,
        ...(header.value !== undefined ? { value: header.value } : {}),
        binaryValue: [...header.binaryValue],
      };
    }
    return {
      name: header.name,
      ...(header.value !== undefined ? { value: header.value } : {}),
    };
  });
}

export function createFirefoxWebRequestAdapter(): WebRequestAdapter {
  return {
    onBeforeSendHeaders(listener: BeforeSendHeadersListener): () => void {
      if (typeof browser.webRequest === 'undefined') {
        return () => undefined;
      }

      const handleBeforeSendHeaders = (
        details: browser.webRequest._OnBeforeSendHeadersDetails,
      ):
        | browser.webRequest.BlockingResponse
        | Promise<browser.webRequest.BlockingResponse>
        | undefined => {
        const result = listener({
          requestId: details.requestId,
          url: details.url,
          method: details.method,
          tabId: details.tabId,
          type: details.type,
          cookieStoreId: details.cookieStoreId,
          requestHeaders: details.requestHeaders,
        });

        if (result === undefined) {
          return undefined;
        }
        if (result instanceof Promise) {
          return result.then((resolved) => {
            if (resolved?.requestHeaders === undefined) {
              return {};
            }
            return { requestHeaders: mapHeaderEntries(resolved.requestHeaders) };
          });
        }
        if (result.requestHeaders === undefined) {
          return undefined;
        }
        return { requestHeaders: mapHeaderEntries(result.requestHeaders) };
      };

      browser.webRequest.onBeforeSendHeaders.addListener(
        handleBeforeSendHeaders,
        { urls: [...HTTP_REQUEST_URL_PATTERNS] },
        ['blocking', 'requestHeaders'],
      );

      return () => {
        browser.webRequest.onBeforeSendHeaders.removeListener(handleBeforeSendHeaders);
      };
    },

    onHeadersReceived(listener: HeadersReceivedListener): () => void {
      if (typeof browser.webRequest === 'undefined') {
        return () => undefined;
      }

      const handleHeadersReceived = (
        details: browser.webRequest._OnHeadersReceivedDetails,
      ):
        | browser.webRequest.BlockingResponse
        | Promise<browser.webRequest.BlockingResponse>
        | undefined => {
        const result = listener({
          requestId: details.requestId,
          url: details.url,
          method: details.method,
          tabId: details.tabId,
          type: details.type,
          statusCode: details.statusCode,
          cookieStoreId: details.cookieStoreId,
          responseHeaders: details.responseHeaders,
        });

        if (result === undefined) {
          return undefined;
        }
        if (result instanceof Promise) {
          return result.then((resolved) => {
            if (resolved?.responseHeaders === undefined) {
              return {};
            }
            return { responseHeaders: mapHeaderEntries(resolved.responseHeaders) };
          });
        }
        if (result.responseHeaders === undefined) {
          return undefined;
        }
        return { responseHeaders: mapHeaderEntries(result.responseHeaders) };
      };

      browser.webRequest.onHeadersReceived.addListener(
        handleHeadersReceived,
        { urls: [...HTTP_REQUEST_URL_PATTERNS] },
        ['blocking', 'responseHeaders'],
      );

      return () => {
        browser.webRequest.onHeadersReceived.removeListener(handleHeadersReceived);
      };
    },

    onAuthRequired(listener: AuthRequiredListener): () => void {
      if (typeof browser.webRequest === 'undefined') {
        return () => undefined;
      }

      const handleAuthRequired = (
        details: browser.webRequest._OnAuthRequiredDetails,
      ):
        | browser.webRequest.BlockingResponse
        | Promise<browser.webRequest.BlockingResponse>
        | undefined => {
        if (!details.isProxy) {
          return undefined;
        }

        const result = listener({
          requestId: details.requestId,
          url: details.url,
          tabId: details.tabId,
          cookieStoreId: details.cookieStoreId,
          isProxy: details.isProxy,
          scheme: details.scheme,
          challengerHost: details.challenger.host,
          challengerPort: details.challenger.port,
        });

        if (result === undefined) {
          return undefined;
        }
        if (result instanceof Promise) {
          return result.then((resolved) => {
            if (resolved?.authCredentials === undefined) {
              return {};
            }
            return { authCredentials: resolved.authCredentials };
          });
        }
        if (result.authCredentials === undefined) {
          return undefined;
        }
        return { authCredentials: result.authCredentials };
      };

      browser.webRequest.onAuthRequired.addListener(
        handleAuthRequired,
        { urls: [...HTTP_REQUEST_URL_PATTERNS] },
        ['blocking'],
      );

      return () => {
        browser.webRequest.onAuthRequired.removeListener(handleAuthRequired);
      };
    },
  };
}
