import { describe, expect, it } from 'vitest';
import {
  appendPostMessageLogEntry,
  createDefaultPostMessageConfig,
  createEmptyPostMessageFilter,
  createEmptyPostMessageLogStore,
  filterPostMessageLogs,
  formatPostMessageExport,
  sanitizeObservedUrl,
  serializePostMessagePayload,
  type PostMessageLogEntry,
} from '@/lib/domain/postmessage';
import {
  validatePostMessageCapturePayload,
  validatePostMessageLoggerConfig,
  validatePostMessageLogStore,
} from '@/lib/validation/postmessage-schema';

function makeEntry(overrides: Partial<PostMessageLogEntry> = {}): PostMessageLogEntry {
  return {
    id: 'entry-1',
    tabId: 1,
    frameId: 0,
    cookieStoreId: 'firefox-container-1',
    origin: 'https://sender.example',
    destinationOrigin: 'https://receiver.example',
    destinationUrl: 'https://receiver.example/app',
    sourceRelation: 'parent',
    isTopFrame: false,
    dataType: 'object',
    payloadPreview: '{"action":"ping"}',
    payloadTruncated: false,
    timestamp: 1_700_000_000_000,
    ...overrides,
  };
}

describe('postmessage domain helpers', () => {
  it('serializes strings, objects, symbols, bigints, errors, and binary views safely', () => {
    expect(serializePostMessagePayload('hello')).toEqual({
      dataType: 'string',
      preview: 'hello',
      truncated: false,
    });

    const circular: Record<string, unknown> = { ok: true, big: 42n, sym: Symbol('s') };
    circular.self = circular;
    const res = serializePostMessagePayload(circular);
    expect(res.dataType).toBe('object');
    expect(res.preview).toContain('[Circular]');
    expect(res.preview).toContain('[BigInt 42]');
    expect(res.preview).toContain('[Symbol s]');

    const errRes = serializePostMessagePayload(new TypeError('boom'));
    expect(errRes.dataType).toBe('error');
    expect(errRes.preview).toContain('TypeError');
    expect(errRes.preview).toContain('boom');

    const bufRes = serializePostMessagePayload(new Uint8Array([1, 2, 3, 4]));
    expect(bufRes.dataType).toBe('Uint8Array');
    expect(bufRes.preview).toContain('byteLength=4');
  });

  it('truncates oversized payloads and marks truncated flag', () => {
    const res = serializePostMessagePayload('x'.repeat(500), 64);
    expect(res.truncated).toBe(true);
    expect(res.preview.length).toBe(65);
    expect(res.preview.endsWith('…')).toBe(true);
  });

  it('bounds log ring buffer and tracks dropped count', () => {
    let store = createEmptyPostMessageLogStore(100);
    store = appendPostMessageLogEntry(store, makeEntry({ id: 'a', timestamp: 1 }), 2, 101);
    store = appendPostMessageLogEntry(store, makeEntry({ id: 'b', timestamp: 2 }), 2, 102);
    store = appendPostMessageLogEntry(store, makeEntry({ id: 'c', timestamp: 3 }), 2, 103);

    expect(store.entries.map((e) => e.id)).toEqual(['c', 'b']);
    expect(store.droppedCount).toBe(1);
    expect(store.updatedAt).toBe(103);
  });

  it('filters by query, origin, source relation, container, and cross-origin flag', () => {
    const entries = [
      makeEntry({
        id: 'same',
        origin: 'https://app.example',
        destinationOrigin: 'https://app.example',
        sourceRelation: 'self',
        cookieStoreId: 'firefox-container-1',
        payloadPreview: '{"msg":"internal"}',
      }),
      makeEntry({
        id: 'cross',
        origin: 'https://evil.example',
        destinationOrigin: 'https://app.example',
        sourceRelation: 'opener',
        cookieStoreId: 'firefox-container-2',
        payloadPreview: '{"token":"abc"}',
      }),
    ];

    expect(
      filterPostMessageLogs(entries, {
        ...createEmptyPostMessageFilter(),
        crossOriginOnly: true,
      }).map((e) => e.id),
    ).toEqual(['cross']);

    expect(
      filterPostMessageLogs(entries, {
        ...createEmptyPostMessageFilter(),
        sourceRelation: 'self',
      }).map((e) => e.id),
    ).toEqual(['same']);

    expect(
      filterPostMessageLogs(entries, {
        ...createEmptyPostMessageFilter(),
        cookieStoreId: 'firefox-container-2',
      }).map((e) => e.id),
    ).toEqual(['cross']);

    expect(
      filterPostMessageLogs(entries, {
        ...createEmptyPostMessageFilter(),
        query: 'INTERNAL',
      }).map((e) => e.id),
    ).toEqual(['same']);
  });

  it('strips URL fragments when sanitizing observed URLs and exports valid JSON', () => {
    expect(sanitizeObservedUrl('https://example.com/path?a=1#secret')).toBe(
      'https://example.com/path?a=1',
    );
    const exported = JSON.parse(formatPostMessageExport([makeEntry()], 1_700_000_000_000)) as {
      format: string;
      entryCount: number;
    };
    expect(exported.format).toBe('pwntab-postmessage-log');
    expect(exported.entryCount).toBe(1);
  });

  it('validates config, capture payload, and log store schemas strictly', () => {
    const config = createDefaultPostMessageConfig(1000);
    expect(validatePostMessageLoggerConfig(config).ok).toBe(true);
    expect(validatePostMessageLoggerConfig({ ...config, maxEntries: 5 }).ok).toBe(false);
    expect(validatePostMessageLoggerConfig({ ...config, extra: true }).ok).toBe(false);

    const entry = makeEntry();
    expect(
      validatePostMessageCapturePayload({
        origin: entry.origin,
        destinationOrigin: entry.destinationOrigin,
        destinationUrl: entry.destinationUrl,
        sourceRelation: entry.sourceRelation,
        isTopFrame: entry.isTopFrame,
        dataType: entry.dataType,
        payloadPreview: entry.payloadPreview,
        payloadTruncated: entry.payloadTruncated,
        timestamp: entry.timestamp,
      }).ok,
    ).toBe(true);

    expect(
      validatePostMessageLogStore({
        schemaVersion: 1,
        entries: [entry],
        droppedCount: 0,
        updatedAt: 1000,
      }).ok,
    ).toBe(true);
  });
});
