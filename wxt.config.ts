import preact from '@preact/preset-vite';
import { defineConfig } from 'wxt';

/**
 * Firefox-only WXT configuration for PwnTab.
 *
 * Manifest version: MV3 (explicitly targeted for Firefox 140+).
 * - Firefox MV3 keeps event-based `background.scripts` instead of Chromium service workers.
 * - Firefox 140+ supports `browser_specific_settings.gecko.data_collection_permissions`.
 * - Permissions (least privilege):
 *   - `storage`: persist versioned PwnTab preferences, container metadata, request/response rules,
 *     and independent global/per-container proxy configurations in browser.storage.local.
 *   - `contextualIdentities`: list, create, update, remove, and observe native Firefox containers.
 *   - `cookies`: required by Firefox specifically to pass `cookieStoreId` into `browser.tabs.create()`.
 *   - `webRequest` + `webRequestBlocking`: required by Firefox MV3 to synchronously modify
 *     per-container request headers (`onBeforeSendHeaders`), selectively remove response security
 *     headers (`onHeadersReceived`), and handle HTTP/HTTPS proxy 407 auth challenges (`onAuthRequired`).
 *   - `proxy`: required by Firefox for per-container and global routing via `browser.proxy.onRequest`
 *     and read-only conflict inspection via `browser.proxy.settings.get({})`. PwnTab never overwrites
 *     `browser.proxy.settings`.
 *   - `scripting`: required by Firefox MV3 for dynamic opt-in registration of the isolated
 *     PostMessage Logger content script (`browser.scripting.registerContentScripts`) and deliberate
 *     user-confirmed JS Toolbox executions (`browser.scripting.executeScript` with static functions).
 *     No static content scripts run automatically on every page by default.
 *   - `host_permissions` (HTTP and HTTPS origins): scoped strictly to HTTP/HTTPS requests so
 *     request/response/proxy policies apply to web traffic without requesting `<all_urls>` schemes
 *     like `file://` or `ftp://`. Browser internal pages and restricted origins remain uninterceptable.
 */
export default defineConfig({
  browser: 'firefox',
  manifestVersion: 3,
  vite: () => ({
    plugins: [preact()],
  }),
  manifest: {
    name: 'PwnTab',
    short_name: 'PwnTab',
    version: '0.1.1',
    description:
      'Firefox-only isolated browsing identity workspace for authorized web security testing.',
    permissions: [
      'storage',
      'contextualIdentities',
      'cookies',
      'webRequest',
      'webRequestBlocking',
      'proxy',
      'scripting',
    ],
    host_permissions: ['http://*/*', 'https://*/*'],
    icons: {
      16: 'icons/icon-16.png',
      32: 'icons/icon-32.png',
      48: 'icons/icon-48.png',
      96: 'icons/icon-96.png',
      128: 'icons/icon-128.png',
    },
    action: {
      default_title: 'PwnTab',
      default_icon: {
        16: 'icons/icon-16.png',
        32: 'icons/icon-32.png',
      },
    },
    browser_specific_settings: {
      gecko: {
        id: 'pwntab@pwntab.local',
        strict_min_version: '140.0',
        data_collection_permissions: {
          required: ['none'],
        },
      },
      gecko_android: {
        strict_min_version: '142.0',
      },
    },
  },
});
