import { isValidHeaderName, MAX_HEADER_VALUE_LENGTH } from './request-policy';

export const DEFAULT_BURP_NAME_HEADER = 'X-PwnTab-Container';
export const DEFAULT_BURP_COLOR_HEADER = 'X-PwnTab-Color';
export const DEFAULT_BURP_NOTE_HEADER = 'X-PwnTab-Note';

/**
 * Global configuration for opt-in Burp identification headers.
 * Disabled by default so PwnTab never leaks container metadata to targets unexpectedly.
 */
export type BurpHeaderConfig = {
  readonly enabled: boolean;
  readonly includeContainerName: boolean;
  readonly includeContainerColor: boolean;
  readonly includeContainerNote: boolean;
  readonly nameHeaderName: string;
  readonly colorHeaderName: string;
  readonly noteHeaderName: string;
};

export type BurpHeaderIdentity = {
  readonly name: string;
  readonly color: string;
  readonly note: string;
  readonly sendBurpHeaders: boolean;
};

export type CompiledBurpHeader = {
  readonly name: string;
  readonly value: string;
};

export function createDefaultBurpHeaderConfig(): BurpHeaderConfig {
  return {
    enabled: false,
    includeContainerName: true,
    includeContainerColor: true,
    includeContainerNote: false,
    nameHeaderName: DEFAULT_BURP_NAME_HEADER,
    colorHeaderName: DEFAULT_BURP_COLOR_HEADER,
    noteHeaderName: DEFAULT_BURP_NOTE_HEADER,
  };
}

/**
 * Sanitizes container metadata into a safe HTTP header value:
 * - replaces CR/LF with spaces (prevents header splitting)
 * - strips NUL and other ASCII control characters
 * - strips non-ASCII characters outside printable Latin-1 range (Firefox HTTP header safety)
 * - collapses repeated spaces and caps length
 */
export function sanitizeHeaderValue(value: string): string {
  const sanitized = value
    .replaceAll(/[\r\n]+/g, ' ')
    .replaceAll(/[^\x20-\x7e\xa0-\xff]/g, '')
    .trim();
  return sanitized.slice(0, MAX_HEADER_VALUE_LENGTH);
}

/**
 * Resolves the identification headers to attach for a specific container.
 * Returns an empty array when global or per-container Burp headers are disabled.
 */
export function buildBurpIdentificationHeaders(
  config: BurpHeaderConfig,
  container: BurpHeaderIdentity,
): readonly CompiledBurpHeader[] {
  if (!config.enabled || !container.sendBurpHeaders) {
    return [];
  }

  const headers: CompiledBurpHeader[] = [];

  if (config.includeContainerName) {
    const headerName = config.nameHeaderName.trim();
    const value = sanitizeHeaderValue(container.name);
    if (isValidHeaderName(headerName) && value.length > 0) {
      headers.push({ name: headerName, value });
    }
  }

  if (config.includeContainerColor) {
    const headerName = config.colorHeaderName.trim();
    const value = sanitizeHeaderValue(container.color);
    if (isValidHeaderName(headerName) && value.length > 0) {
      headers.push({ name: headerName, value });
    }
  }

  if (config.includeContainerNote) {
    const headerName = config.noteHeaderName.trim();
    const value = sanitizeHeaderValue(container.note);
    if (isValidHeaderName(headerName) && value.length > 0) {
      headers.push({ name: headerName, value });
    }
  }

  return headers;
}
