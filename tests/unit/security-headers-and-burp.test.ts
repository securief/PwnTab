import { describe, expect, it } from 'vitest';
import {
  buildBurpIdentificationHeaders,
  createDefaultBurpHeaderConfig,
  sanitizeHeaderValue,
} from '@/lib/domain/burp';
import { applyRequestPolicy, compileContainerPolicies } from '@/lib/domain/request-policy';
import {
  applyResponseSecurityHeaderPolicy,
  compileSecurityHeaderSnapshot,
  createDefaultContainerSecurityHeadersConfig,
  createDefaultGlobalSecurityHeadersConfig,
} from '@/lib/domain/security-headers';

describe('Burp identification headers', () => {
  it('stays disabled by default and sanitizes CR/LF/NUL/non-ASCII values', () => {
    expect(sanitizeHeaderValue('Admin\r\nX-Injected: evil\0  ✅')).toBe('Admin X-Injected: evil');

    const defaults = createDefaultBurpHeaderConfig();
    expect(
      buildBurpIdentificationHeaders(defaults, {
        name: 'Admin',
        color: 'red',
        note: 'secret note',
        sendBurpHeaders: true,
      }),
    ).toEqual([]);
  });

  it('applies opt-in Burp headers after Match & Replace and custom header rules', () => {
    const burpConfig = {
      ...createDefaultBurpHeaderConfig(),
      enabled: true,
      includeContainerName: true,
      includeContainerColor: true,
      includeContainerNote: true,
    };

    const snapshot = compileContainerPolicies(
      [
        {
          id: 'c-1',
          firefoxCookieStoreId: 'firefox-container-1',
          name: 'Admin',
          color: 'red',
          note: 'tier-1\naccount',
          sendBurpHeaders: true,
          enabled: true,
          headers: [
            {
              id: 'h-1',
              name: 'X-PwnTab-Color',
              value: 'overridden-by-burp-step',
              enabled: true,
              action: 'set',
            },
          ],
          matchReplaceRules: [],
        },
        {
          id: 'c-2',
          firefoxCookieStoreId: 'firefox-container-2',
          name: 'Quiet',
          color: 'blue',
          note: 'no-burp',
          sendBurpHeaders: false,
          enabled: true,
          headers: [],
          matchReplaceRules: [],
        },
      ],
      burpConfig,
    );

    const resA = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      resourceType: 'main_frame',
      headers: [{ name: 'Accept', value: '*/*' }],
    });
    expect(resA.changed).toBe(true);
    expect(resA.headers).toEqual([
      { name: 'Accept', value: '*/*' },
      { name: 'X-PwnTab-Color', value: 'red' },
      { name: 'X-PwnTab-Container', value: 'Admin' },
      { name: 'X-PwnTab-Note', value: 'tier-1 account' },
    ]);

    const resB = applyRequestPolicy(snapshot, {
      cookieStoreId: 'firefox-container-2',
      resourceType: 'main_frame',
      headers: [{ name: 'Accept', value: '*/*' }],
    });
    expect(resB.changed).toBe(false);
  });
});

describe('Security header remover', () => {
  it('leaves all headers intact by default', () => {
    const snapshot = compileSecurityHeaderSnapshot(createDefaultGlobalSecurityHeadersConfig(), [
      {
        firefoxCookieStoreId: 'firefox-container-1',
        enabled: true,
        securityHeaders: createDefaultContainerSecurityHeadersConfig(),
      },
    ]);

    const res = applyResponseSecurityHeaderPolicy(snapshot, {
      cookieStoreId: 'firefox-container-1',
      responseHeaders: [
        { name: 'Content-Security-Policy', value: "default-src 'self'" },
        { name: 'X-Frame-Options', value: 'DENY' },
      ],
    });
    expect(res.changed).toBe(false);
  });

  it('removes headers case-insensitively with global inherit, custom override, and disabled modes', () => {
    const globalConfig = {
      enabled: true,
      headers: [
        {
          id: 'p-csp',
          name: 'Content-Security-Policy',
          enabled: true,
          preset: true,
        },
      ],
    };

    const snapshot = compileSecurityHeaderSnapshot(globalConfig, [
      {
        firefoxCookieStoreId: 'c-inherit',
        enabled: true,
        securityHeaders: { mode: 'inherit', headers: [] },
      },
      {
        firefoxCookieStoreId: 'c-custom',
        enabled: true,
        securityHeaders: {
          mode: 'custom',
          headers: [
            { id: 'c-xfo', name: 'X-Frame-Options', enabled: true, preset: true },
            { id: 'c-cust', name: 'X-Custom-Sec', enabled: true, preset: false },
          ],
        },
      },
      {
        firefoxCookieStoreId: 'c-disabled',
        enabled: true,
        securityHeaders: { mode: 'disabled', headers: [] },
      },
      {
        firefoxCookieStoreId: 'c-off',
        enabled: false,
        securityHeaders: { mode: 'inherit', headers: [] },
      },
    ]);

    const inputHeaders = [
      { name: 'content-security-policy', value: "default-src 'none'" },
      { name: 'Content-Security-Policy', value: 'upgrade-insecure-requests' },
      { name: 'X-Frame-Options', value: 'DENY' },
      { name: 'x-custom-sec', value: 'strict' },
      { name: 'Content-Type', value: 'text/html' },
    ];

    // Inherit removes both duplicate CSP occurrences, preserves others
    const inheritRes = applyResponseSecurityHeaderPolicy(snapshot, {
      cookieStoreId: 'c-inherit',
      responseHeaders: inputHeaders,
    });
    expect(inheritRes.removedCount).toBe(2);
    expect(inheritRes.headers.map((h) => h.name)).toEqual([
      'X-Frame-Options',
      'x-custom-sec',
      'Content-Type',
    ]);

    // Custom removes X-Frame-Options and X-Custom-Sec, keeps CSP
    const customRes = applyResponseSecurityHeaderPolicy(snapshot, {
      cookieStoreId: 'c-custom',
      responseHeaders: inputHeaders,
    });
    expect(customRes.removedCount).toBe(2);
    expect(customRes.headers.map((h) => h.name)).toEqual([
      'content-security-policy',
      'Content-Security-Policy',
      'Content-Type',
    ]);

    // Disabled mode and disabled container preserve all headers
    expect(
      applyResponseSecurityHeaderPolicy(snapshot, {
        cookieStoreId: 'c-disabled',
        responseHeaders: inputHeaders,
      }).changed,
    ).toBe(false);
    expect(
      applyResponseSecurityHeaderPolicy(snapshot, {
        cookieStoreId: 'c-off',
        responseHeaders: inputHeaders,
      }).changed,
    ).toBe(false);

    // Original input array must never be mutated
    expect(inputHeaders).toHaveLength(5);
  });
});
