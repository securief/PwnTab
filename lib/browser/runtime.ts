/**
 * Minimal Firefox `browser.runtime` adapter.
 * Keeps extension runtime calls out of UI components and domain logic.
 */
export function getExtensionVersion(): string {
  return browser.runtime.getManifest().version;
}

export function getManifestVersion(): number {
  return browser.runtime.getManifest().manifest_version;
}

export function getExtensionUrl(path: string): string {
  return browser.runtime.getURL(path);
}

export async function openOptionsPage(): Promise<void> {
  await browser.runtime.openOptionsPage();
}

export function onExtensionInstalled(
  handler: (details: browser.runtime._OnInstalledDetails) => void,
): void {
  browser.runtime.onInstalled.addListener(handler);
}
