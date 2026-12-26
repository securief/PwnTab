import { HTTP_REQUEST_URL_PATTERNS } from './web-request';

export type HostPermissionsStatus = {
  readonly granted: boolean;
  readonly origins: readonly string[];
};

/**
 * Adapter isolating Firefox `browser.permissions` checks for HTTP/HTTPS host access.
 *
 * In Firefox Manifest V3, `host_permissions` can be revoked by the user or left ungranted
 * after reload/update, in which case `browser.webRequest` listeners silently receive no events.
 */
export type HostPermissionsAdapter = {
  check(): Promise<boolean>;
  request(): Promise<boolean>;
  subscribe(listener: () => void): () => void;
};

const REQUIRED_ORIGINS: browser.permissions.Permissions = {
  origins: [...HTTP_REQUEST_URL_PATTERNS],
};

export function createFirefoxHostPermissionsAdapter(): HostPermissionsAdapter {
  return {
    async check(): Promise<boolean> {
      if (typeof browser.permissions === 'undefined') {
        return false;
      }
      return browser.permissions.contains(REQUIRED_ORIGINS);
    },

    async request(): Promise<boolean> {
      if (typeof browser.permissions === 'undefined') {
        return false;
      }
      return browser.permissions.request(REQUIRED_ORIGINS);
    },

    subscribe(listener: () => void): () => void {
      if (typeof browser.permissions === 'undefined') {
        return () => undefined;
      }
      const handleChange = (): void => {
        listener();
      };
      browser.permissions.onAdded.addListener(handleChange);
      browser.permissions.onRemoved.addListener(handleChange);
      return () => {
        browser.permissions.onAdded.removeListener(handleChange);
        browser.permissions.onRemoved.removeListener(handleChange);
      };
    },
  };
}
