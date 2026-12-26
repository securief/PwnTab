import { describe, expect, it } from 'vitest';
import {
  applyRequestPolicy,
  compileContainerPolicies,
  compileRegex,
  hasControlCharacters,
  isSensitiveHeaderName,
  isValidHeaderName,
  normalizeHeaderName,
  reindexMatchReplaceRules,
  sortMatchReplaceRules,
  validateRegexFlags,
  type HeaderRule,
  type HttpHeaderEntry,
  type MatchReplaceRule,
} from '@/lib/domain/request-policy';

function makeContainer(overrides: {
  id?: string;
  cookieStoreId?: string;
  enabled?: boolean;
  headers?: HeaderRule[];
  matchReplaceRules?: MatchReplaceRule[];
}) {
  return {
    id: overrides.id ?? 'c-1',
    firefoxCookieStoreId: overrides.cookieStoreId ?? 'firefox-container-1',
    enabled: overrides.enabled ?? true,
    headers: overrides.headers ?? [],
    matchReplaceRules: overrides.matchReplaceRules ?? [],
  };
}

describe('header and regex validation helpers', () => {
  it('normalizes and validates HTTP header names', () => {
    expect(normalizeHeaderName('  X-Test-Header  ')).toBe('x-test-header');
    expect(isValidHeaderName('X-Custom_Header-1')).toBe(true);
    expect(isValidHeaderName('')).toBe(false);
    expect(isValidHeaderName('Invalid Header')).toBe(false);
    expect(isValidHeaderName('X-Bad:Name')).toBe(false);
    expect(isValidHeaderName('X-CRLF\r\n')).toBe(false);
    expect(isValidHeaderName('A'.repeat(129))).toBe(false);
  });

  it('detects control characters and sensitive header names', () => {
    expect(hasControlCharacters('normal value')).toBe(false);
    expect(hasControlCharacters('bad\r\nInjected: 1')).toBe(true);
    expect(hasControlCharacters('bad\0value')).toBe(true);

    expect(isSensitiveHeaderName('Authorization')).toBe(true);
    expect(isSensitiveHeaderName('cookie')).toBe(true);
    expect(isSensitiveHeaderName('X-API-Key')).toBe(true);
    expect(isSensitiveHeaderName('X-PwnTab-Test')).toBe(false);
  });

  it('validates and canonicalizes allowed regex flags', () => {
    expect(validateRegexFlags('')).toEqual({ ok: true, canonical: '' });
    expect(validateRegexFlags('ig')).toEqual({ ok: true, canonical: 'gi' });
    expect(validateRegexFlags('usmig')).toEqual({ ok: true, canonical: 'gimsu' });
    expect(validateRegexFlags('gg').ok).toBe(false);
    expect(validateRegexFlags('y').ok).toBe(false);
    expect(validateRegexFlags('d').ok).toBe(false);
    expect(validateRegexFlags('v').ok).toBe(false);
  });

  it('compiles valid regexes and rejects invalid patterns cleanly', () => {
    const ok = compileRegex('foo(\\d+)', 'ig');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.regex.flags).toBe('gi');
    }

    expect(compileRegex('', '').ok).toBe(false);
    expect(compileRegex('[unclosed', '').ok).toBe(false);
    expect(compileRegex('a'.repeat(513), '').ok).toBe(false);
  });

  it('sorts and reindexes Match & Replace rules deterministically', () => {
    const rules: MatchReplaceRule[] = [
      {
        id: 'b',
        pattern: 'b',
        replacement: 'B',
        flags: '',
        enabled: true,
        order: 10,
        target: 'request-header-value',
      },
      {
        id: 'a1',
        pattern: 'a',
        replacement: 'A',
        flags: '',
        enabled: true,
        order: 2,
        target: 'request-header-value',
      },
      {
        id: 'a2',
        pattern: 'c',
        replacement: 'C',
        flags: '',
        enabled: true,
        order: 2,
        target: 'request-header-value',
      },
    ];
    const sorted = sortMatchReplaceRules(rules);
    expect(sorted.map((r) => r.id)).toEqual(['a1', 'a2', 'b']);

    const reindexed = reindexMatchReplaceRules(sorted);
    expect(reindexed.map((r) => r.order)).toEqual([0, 1, 2]);
  });
});

describe('compileContainerPolicies', () => {
  it('isolates invalid header and regex rules while keeping valid rules active', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        headers: [
          { id: 'bad-name', name: 'Bad Name', value: 'x', enabled: true, action: 'set' },
          { id: 'bad-val', name: 'X-Bad', value: 'a\r\nb', enabled: true, action: 'set' },
          { id: 'disabled', name: 'X-Off', value: 'off', enabled: false, action: 'set' },
          { id: 'good', name: 'X-Good', value: 'ok', enabled: true, action: 'set' },
        ],
        matchReplaceRules: [
          {
            id: 'bad-regex',
            pattern: '(unclosed',
            replacement: 'x',
            flags: '',
            enabled: true,
            order: 0,
            target: 'request-header-value',
          },
          {
            id: 'bad-flag',
            pattern: 'abc',
            replacement: 'xyz',
            flags: 'y',
            enabled: true,
            order: 1,
            target: 'request-header-value',
          },
          {
            id: 'good-mr',
            pattern: 'foo',
            replacement: 'bar',
            flags: 'g',
            enabled: true,
            order: 2,
            target: 'request-header-value',
          },
        ],
      }),
    ]);

    expect(snapshot.diagnostics).toHaveLength(4);
    expect(snapshot.diagnostics.map((d) => d.ruleId)).toEqual([
      'bad-name',
      'bad-val',
      'bad-regex',
      'bad-flag',
    ]);

    const compiled = snapshot.byCookieStoreId.get('firefox-container-1');
    expect(compiled?.headers.map((h) => h.id)).toEqual(['good']);
    expect(compiled?.matchReplaceRules.map((m) => m.id)).toEqual(['good-mr']);
  });
});

describe('applyRequestPolicy', () => {
  it('appends new headers, replaces first match, and deduplicates subsequent matches', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        headers: [
          { id: '1', name: 'X-Custom', value: 'new-value', enabled: true, action: 'set' },
          { id: '2', name: 'X-Added', value: 'added', enabled: true, action: 'set' },
          { id: '3', name: 'X-Remove-Me', value: '', enabled: true, action: 'remove' },
        ],
      }),
    ]);

    const originalHeaders: readonly HttpHeaderEntry[] = [
      { name: 'Accept', value: '*/*' },
      { name: 'x-custom', value: 'first' },
      { name: 'X-Remove-Me', value: 'a' },
      { name: 'X-CUSTOM', value: 'second' },
      { name: 'x-remove-me', value: 'b' },
    ];
    const snapshotBefore = structuredClone(originalHeaders);

    const result = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: originalHeaders,
    });

    expect(result.changed).toBe(true);
    expect(result.failedRuleIds).toEqual([]);
    expect(result.headers).toEqual([
      { name: 'Accept', value: '*/*' },
      { name: 'X-Custom', value: 'new-value' },
      { name: 'X-Added', value: 'added' },
    ]);
    // Input array and entries must never be mutated.
    expect(originalHeaders).toEqual(snapshotBefore);
  });

  it('scopes header rules by resourceTypes when specified', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        headers: [
          {
            id: '1',
            name: 'X-Only-XHR',
            value: 'yes',
            enabled: true,
            action: 'set',
            resourceTypes: ['xmlhttprequest'],
          },
        ],
      }),
    ]);

    const mainFrame = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: [{ name: 'Accept', value: 'text/html' }],
    });
    expect(mainFrame.changed).toBe(false);

    const xhr = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'xmlhttprequest',
      headers: [{ name: 'Accept', value: 'application/json' }],
    });
    expect(xhr.changed).toBe(true);
    expect(xhr.headers).toContainEqual({ name: 'X-Only-XHR', value: 'yes' });
  });

  it('applies Match & Replace rules in ascending order before custom header rules', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        matchReplaceRules: [
          {
            id: 'step-2',
            pattern: 'stage-one',
            replacement: 'stage-two',
            flags: 'g',
            enabled: true,
            order: 2,
            target: 'request-header-value',
          },
          {
            id: 'step-1',
            pattern: 'role=([a-z]+)',
            replacement: 'role=stage-one-$1',
            flags: 'i',
            enabled: true,
            order: 1,
            target: 'request-header-value',
          },
        ],
        headers: [
          {
            id: 'override',
            name: 'X-Fixed',
            value: 'final-stage-one',
            enabled: true,
            action: 'set',
          },
        ],
      }),
    ]);

    const result = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: [
        { name: 'X-Meta', value: 'Role=admin' },
        { name: 'X-Fixed', value: 'initial' },
        { name: 'X-Binary', binaryValue: [1, 2, 3] },
      ],
    });

    expect(result.changed).toBe(true);
    // Match & Replace transforms X-Meta in order (step-1 then step-2).
    // Header `set` runs AFTER Match & Replace, so X-Fixed stays 'final-stage-one'.
    // Binary header without UTF-8 value is preserved untouched.
    expect(result.headers).toEqual([
      { name: 'X-Meta', value: 'role=stage-two-admin' },
      { name: 'X-Fixed', value: 'final-stage-one' },
      { name: 'X-Binary', binaryValue: [1, 2, 3] },
    ]);
  });

  it('resets global regex state deterministically across multiple headers and requests', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        matchReplaceRules: [
          {
            id: 'g-rule',
            pattern: 'token',
            replacement: 'TOKEN',
            flags: 'g',
            enabled: true,
            order: 0,
            target: 'request-header-value',
          },
        ],
      }),
    ]);

    const first = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: [
        { name: 'X-One', value: 'token and token' },
        { name: 'X-Two', value: 'token' },
      ],
    });
    const second = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: [{ name: 'X-Three', value: 'my token' }],
    });

    expect(first.headers).toEqual([
      { name: 'X-One', value: 'TOKEN and TOKEN' },
      { name: 'X-Two', value: 'TOKEN' },
    ]);
    expect(second.headers).toEqual([{ name: 'X-Three', value: 'my TOKEN' }]);
  });

  it('isolates a container that is disabled, untracked, or missing cookieStoreId', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        cookieStoreId: 'firefox-container-disabled',
        enabled: false,
        headers: [{ id: '1', name: 'X-Test', value: 'nope', enabled: true, action: 'set' }],
      }),
    ]);

    const headers = [{ name: 'Accept', value: '*/*' }];
    expect(
      applyRequestPolicy(snapshot, {
        cookieStoreId: undefined,
        resourceType: 'main_frame',
        headers,
      }).changed,
    ).toBe(false);
    expect(
      applyRequestPolicy(snapshot, {
        cookieStoreId: 'firefox-default',
        resourceType: 'main_frame',
        headers,
      }).changed,
    ).toBe(false);
    expect(
      applyRequestPolicy(snapshot, {
        cookieStoreId: 'firefox-container-disabled',
        resourceType: 'main_frame',
        headers,
      }).changed,
    ).toBe(false);
  });

  it('returns changed=false when a header rule is already satisfied or removed header is absent', () => {
    const snapshot = compileContainerPolicies([
      makeContainer({
        headers: [
          { id: '1', name: 'X-Same', value: '123', enabled: true, action: 'set' },
          { id: '2', name: 'X-Missing', value: '', enabled: true, action: 'remove' },
        ],
      }),
    ]);

    const result = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: [{ name: 'X-Same', value: '123' }],
    });
    expect(result.changed).toBe(false);
  });
});
