import { getErrorMessage, PwnTabError } from '../errors';

export type OpenTabOptions = {
  readonly cookieStoreId?: string;
  readonly url?: string;
  readonly active?: boolean;
};

export type BrowserTabInfo = {
  readonly id?: number;
  readonly windowId?: number;
  readonly title?: string;
  readonly url?: string;
  readonly cookieStoreId?: string;
  readonly active: boolean;
};

/**
 * Minimal Firefox `browser.tabs` adapter.
 * Creating a tab with `cookieStoreId` requires `cookies` + `contextualIdentities`
 * permissions in Firefox, but does NOT require the `tabs` permission.
 * Reading `url`/`title` for HTTP/HTTPS tabs works via `host_permissions` (HTTP and HTTPS origins).
 */
export type TabsAdapter = {
  create(options: OpenTabOptions): Promise<{ readonly id?: number }>;
  query(): Promise<readonly BrowserTabInfo[]>;
  get(tabId: number): Promise<BrowserTabInfo | null>;
};

function mapTab(tab: browser.tabs.Tab): BrowserTabInfo {
  return {
    ...(tab.id !== undefined ? { id: tab.id } : {}),
    ...(tab.windowId !== undefined ? { windowId: tab.windowId } : {}),
    ...(tab.title !== undefined ? { title: tab.title } : {}),
    ...(tab.url !== undefined ? { url: tab.url } : {}),
    ...(tab.cookieStoreId !== undefined ? { cookieStoreId: tab.cookieStoreId } : {}),
    active: tab.active,
  };
}

export function createFirefoxTabsAdapter(): TabsAdapter {
  return {
    async create(options: OpenTabOptions): Promise<{ readonly id?: number }> {
      const createProperties: browser.tabs._CreateCreateProperties = {
        active: options.active ?? true,
      };
      if (options.cookieStoreId !== undefined) {
        createProperties.cookieStoreId = options.cookieStoreId;
      }
      if (options.url !== undefined) {
        createProperties.url = options.url;
      }

      try {
        const tab = await browser.tabs.create(createProperties);
        return tab.id !== undefined ? { id: tab.id } : {};
      } catch (error) {
        throw new PwnTabError(
          'TAB_OPERATION_FAILED',
          `Could not open tab: ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async query(): Promise<readonly BrowserTabInfo[]> {
      try {
        const tabs = await browser.tabs.query({});
        return tabs.map(mapTab);
      } catch (error) {
        throw new PwnTabError(
          'TAB_OPERATION_FAILED',
          `Could not list tabs: ${getErrorMessage(error)}`,
          error,
        );
      }
    },

    async get(tabId: number): Promise<BrowserTabInfo | null> {
      try {
        const tab = await browser.tabs.get(tabId);
        return mapTab(tab);
      } catch {
        return null;
      }
    },
  };
}
