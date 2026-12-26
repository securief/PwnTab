import {
  DEFAULT_POSTMESSAGE_MAX_ENTRIES,
  DEFAULT_POSTMESSAGE_MAX_PAYLOAD_CHARS,
  MAX_POSTMESSAGE_URL_LENGTH,
  POSTMESSAGE_SCHEMA_VERSION,
} from '../constants';

export const POSTMESSAGE_SOURCE_RELATIONS = [
  'self',
  'parent',
  'top',
  'opener',
  'child-or-other',
  'null',
  'inaccessible',
] as const;

export type PostMessageSourceRelation = (typeof POSTMESSAGE_SOURCE_RELATIONS)[number];

export type PostMessageLoggerConfig = {
  readonly schemaVersion: typeof POSTMESSAGE_SCHEMA_VERSION;
  readonly enabled: boolean;
  readonly captureAllFrames: boolean;
  readonly maxEntries: number;
  readonly maxPayloadChars: number;
  readonly updatedAt: number;
};

export type PostMessageCapturePayload = {
  readonly origin: string;
  readonly destinationOrigin: string;
  readonly destinationUrl: string;
  readonly sourceRelation: PostMessageSourceRelation;
  readonly isTopFrame: boolean;
  readonly dataType: string;
  readonly payloadPreview: string;
  readonly payloadTruncated: boolean;
  readonly timestamp: number;
};

export type PostMessageLogEntry = {
  readonly id: string;
  readonly tabId: number;
  readonly frameId: number;
  readonly cookieStoreId: string;
  readonly origin: string;
  readonly destinationOrigin: string;
  readonly destinationUrl: string;
  readonly sourceRelation: PostMessageSourceRelation;
  readonly isTopFrame: boolean;
  readonly dataType: string;
  readonly payloadPreview: string;
  readonly payloadTruncated: boolean;
  readonly timestamp: number;
};

export type PostMessageLogStore = {
  readonly schemaVersion: typeof POSTMESSAGE_SCHEMA_VERSION;
  readonly entries: readonly PostMessageLogEntry[];
  readonly droppedCount: number;
  readonly updatedAt: number;
};

export type PostMessageFilter = {
  readonly query: string;
  readonly origin: string;
  readonly destinationOrigin: string;
  readonly cookieStoreId: string;
  readonly sourceRelation: PostMessageSourceRelation | 'all';
  readonly crossOriginOnly: boolean;
};

export type SerializedPayloadResult = {
  readonly dataType: string;
  readonly preview: string;
  readonly truncated: boolean;
};

const MAX_SERIALIZE_DEPTH = 6;
const MAX_ARRAY_ITEMS = 50;
const MAX_OBJECT_KEYS = 50;

export function createDefaultPostMessageConfig(now: number = Date.now()): PostMessageLoggerConfig {
  return {
    schemaVersion: POSTMESSAGE_SCHEMA_VERSION,
    enabled: false,
    captureAllFrames: true,
    maxEntries: DEFAULT_POSTMESSAGE_MAX_ENTRIES,
    maxPayloadChars: DEFAULT_POSTMESSAGE_MAX_PAYLOAD_CHARS,
    updatedAt: now,
  };
}

export function createEmptyPostMessageLogStore(now: number = Date.now()): PostMessageLogStore {
  return {
    schemaVersion: POSTMESSAGE_SCHEMA_VERSION,
    entries: [],
    droppedCount: 0,
    updatedAt: now,
  };
}

export function createEmptyPostMessageFilter(): PostMessageFilter {
  return {
    query: '',
    origin: '',
    destinationOrigin: '',
    cookieStoreId: 'all',
    sourceRelation: 'all',
    crossOriginOnly: false,
  };
}

export function truncateText(
  value: string,
  maxChars: number,
): { readonly text: string; readonly truncated: boolean } {
  if (maxChars <= 0) {
    return { text: '', truncated: value.length > 0 };
  }
  if (value.length <= maxChars) {
    return { text: value, truncated: false };
  }
  return {
    text: `${value.slice(0, maxChars)}…`,
    truncated: true,
  };
}

export function sanitizeObservedUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (trimmed.length === 0) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    const cleaned = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    return truncateText(cleaned, MAX_POSTMESSAGE_URL_LENGTH).text;
  } catch {
    return truncateText(trimmed, MAX_POSTMESSAGE_URL_LENGTH).text;
  }
}

function classifyValue(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  if (value instanceof Error) {
    return 'error';
  }
  if (value instanceof ArrayBuffer) {
    return 'ArrayBuffer';
  }
  if (ArrayBuffer.isView(value)) {
    return value.constructor.name || 'TypedArray';
  }
  return typeof value;
}

function normalizeForSerialization(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value === undefined ? '[undefined]' : null;
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return `[BigInt ${value.toString()}]`;
  }
  if (typeof value === 'symbol') {
    return `[Symbol ${value.description ?? ''}]`;
  }
  if (typeof value === 'function') {
    return `[Function ${value.name || 'anonymous'}]`;
  }
  if (typeof value !== 'object') {
    return '[Unsupported value]';
  }

  if (seen.has(value)) {
    return '[Circular]';
  }
  if (depth >= MAX_SERIALIZE_DEPTH) {
    return '[Max depth reached]';
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? '[Invalid Date]' : value.toISOString();
  }
  if (value instanceof RegExp) {
    return value.toString();
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: value.message,
    };
  }
  if (value instanceof ArrayBuffer) {
    return `[ArrayBuffer byteLength=${String(value.byteLength)}]`;
  }
  if (ArrayBuffer.isView(value)) {
    return `[${value.constructor.name || 'TypedArray'} byteLength=${String(value.byteLength)}]`;
  }

  seen.add(value);

  if (Array.isArray(value)) {
    const slice = value.slice(0, MAX_ARRAY_ITEMS);
    const items = slice.map((item) => normalizeForSerialization(item, depth + 1, seen));
    if (value.length > MAX_ARRAY_ITEMS) {
      items.push(`[+${String(value.length - MAX_ARRAY_ITEMS)} more items]`);
    }
    return items;
  }

  const out: Record<string, unknown> = {};
  let keys: string[];
  try {
    keys = Object.keys(value);
  } catch {
    return '[Inaccessible object]';
  }

  const limitedKeys = keys.slice(0, MAX_OBJECT_KEYS);
  for (const key of limitedKeys) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    try {
      const prop = (value as Record<string, unknown>)[key];
      out[key] = normalizeForSerialization(prop, depth + 1, seen);
    } catch {
      out[key] = '[Inaccessible property]';
    }
  }
  if (keys.length > MAX_OBJECT_KEYS) {
    out.__truncatedKeys = keys.length - MAX_OBJECT_KEYS;
  }
  return out;
}

/**
 * Safely serializes an untrusted postMessage payload with bounded recursion,
 * circular-reference protection, and output character limits.
 */
export function serializePostMessagePayload(
  value: unknown,
  maxChars: number = DEFAULT_POSTMESSAGE_MAX_PAYLOAD_CHARS,
): SerializedPayloadResult {
  const dataType = classifyValue(value);
  let serialized: string;
  try {
    if (typeof value === 'string') {
      serialized = value;
    } else {
      const normalized = normalizeForSerialization(value, 0, new WeakSet<object>());
      serialized = JSON.stringify(normalized, null, 2);
    }
  } catch {
    serialized = '[Unserializable payload]';
  }

  const truncated = truncateText(serialized, maxChars);
  return {
    dataType,
    preview: truncated.text,
    truncated: truncated.truncated,
  };
}

/**
 * Appends a single entry to the bounded ring buffer, keeping the newest `maxEntries` entries.
 */
export function appendPostMessageLogEntry(
  store: PostMessageLogStore,
  entry: PostMessageLogEntry,
  maxEntries: number,
  now: number = Date.now(),
): PostMessageLogStore {
  const bound = Math.max(1, maxEntries);
  const combined = [entry, ...store.entries];
  if (combined.length <= bound) {
    return {
      schemaVersion: POSTMESSAGE_SCHEMA_VERSION,
      entries: combined,
      droppedCount: store.droppedCount,
      updatedAt: now,
    };
  }
  const dropped = combined.length - bound;
  return {
    schemaVersion: POSTMESSAGE_SCHEMA_VERSION,
    entries: combined.slice(0, bound),
    droppedCount: store.droppedCount + dropped,
    updatedAt: now,
  };
}

export function isCrossOriginMessage(entry: PostMessageLogEntry): boolean {
  if (entry.origin.length === 0 || entry.destinationOrigin.length === 0) {
    return false;
  }
  return entry.origin !== entry.destinationOrigin;
}

export function filterPostMessageLogs(
  entries: readonly PostMessageLogEntry[],
  filter: PostMessageFilter,
): readonly PostMessageLogEntry[] {
  const query = filter.query.trim().toLowerCase();
  const originFilter = filter.origin.trim().toLowerCase();
  const destFilter = filter.destinationOrigin.trim().toLowerCase();

  return entries.filter((entry) => {
    if (filter.cookieStoreId !== 'all' && entry.cookieStoreId !== filter.cookieStoreId) {
      return false;
    }
    if (filter.sourceRelation !== 'all' && entry.sourceRelation !== filter.sourceRelation) {
      return false;
    }
    if (filter.crossOriginOnly && !isCrossOriginMessage(entry)) {
      return false;
    }
    if (originFilter.length > 0 && !entry.origin.toLowerCase().includes(originFilter)) {
      return false;
    }
    if (destFilter.length > 0 && !entry.destinationOrigin.toLowerCase().includes(destFilter)) {
      return false;
    }
    if (query.length > 0) {
      const haystack = [
        entry.origin,
        entry.destinationOrigin,
        entry.destinationUrl,
        entry.payloadPreview,
        entry.dataType,
        entry.sourceRelation,
        entry.cookieStoreId,
      ]
        .join('\n')
        .toLowerCase();
      if (!haystack.includes(query)) {
        return false;
      }
    }
    return true;
  });
}

export function formatPostMessageExport(
  entries: readonly PostMessageLogEntry[],
  exportedAt: number = Date.now(),
): string {
  return JSON.stringify(
    {
      format: 'pwntab-postmessage-log',
      schemaVersion: POSTMESSAGE_SCHEMA_VERSION,
      exportedAt: new Date(exportedAt).toISOString(),
      entryCount: entries.length,
      entries,
    },
    null,
    2,
  );
}
