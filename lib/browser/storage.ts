/**
 * Minimal Firefox `browser.storage.local` adapter.
 * Isolates all direct WebExtension storage API calls from domain and UI layers.
 */
export type LocalStorageAdapter = {
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  remove(key: string): Promise<void>;
  onChange(key: string, listener: (newValue: unknown) => void): () => void;
};

export function createFirefoxLocalStorageAdapter(): LocalStorageAdapter {
  return {
    async get(key: string): Promise<unknown> {
      const result = await browser.storage.local.get(key);
      return result[key];
    },

    async set(key: string, value: unknown): Promise<void> {
      await browser.storage.local.set({ [key]: value });
    },

    async remove(key: string): Promise<void> {
      await browser.storage.local.remove(key);
    },

    onChange(key: string, listener: (newValue: unknown) => void): () => void {
      const handleChanged = (
        changes: Record<string, browser.storage.StorageChange>,
        areaName: string,
      ): void => {
        if (areaName !== 'local') {
          return;
        }
        const change = changes[key];
        if (change !== undefined) {
          listener(change.newValue);
        }
      };

      browser.storage.onChanged.addListener(handleChanged);
      return () => {
        browser.storage.onChanged.removeListener(handleChanged);
      };
    },
  };
}
