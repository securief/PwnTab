import { describe, expect, it } from 'vitest';
import {
  classifyProxyConflict,
  createDefaultGlobalProxyConfig,
  createDefaultProxyEndpoint,
  encodeBasicProxyAuth,
  isValidBypassEntry,
  isValidProxyHost,
  matchesBypassList,
  parseBypassListText,
  resolveProxyAuthCredentials,
  resolveProxyForRequest,
  toFirefoxProxyInfo,
  type ContainerProxyEntry,
} from '@/lib/domain/proxy';

describe('proxy domain helpers', () => {
  it('validates proxy hosts and rejects schemes, paths, and whitespace', () => {
    expect(isValidProxyHost('127.0.0.1')).toBe(true);
    expect(isValidProxyHost('proxy.internal.local')).toBe(true);
    expect(isValidProxyHost('::1')).toBe(true);
    expect(isValidProxyHost('[::1]')).toBe(true);
    expect(isValidProxyHost('2001:db8::1')).toBe(true);

    expect(isValidProxyHost('')).toBe(false);
    expect(isValidProxyHost('http://127.0.0.1')).toBe(false);
    expect(isValidProxyHost('127.0.0.1/path')).toBe(false);
    expect(isValidProxyHost('user@127.0.0.1')).toBe(false);
    expect(isValidProxyHost('127.0.0.1 8080')).toBe(false);
    expect(isValidProxyHost('999.0.0.1')).toBe(false);
    expect(isValidProxyHost('2001:::1')).toBe(false);
  });

  it('validates and matches bypass entries accurately', () => {
    expect(isValidBypassEntry('<local>')).toBe(true);
    expect(isValidBypassEntry('localhost')).toBe(true);
    expect(isValidBypassEntry('127.0.0.1:8080')).toBe(true);
    expect(isValidBypassEntry('[::1]:8080')).toBe(true);
    expect(isValidBypassEntry('*.internal.test')).toBe(true);
    expect(isValidBypassEntry('.corp.test')).toBe(true);
    expect(isValidBypassEntry('10.0.0.0/8')).toBe(true);
    expect(isValidBypassEntry('*')).toBe(false);
    expect(isValidBypassEntry('10.0.0.0/99')).toBe(false);

    expect(parseBypassListText('localhost, 127.0.0.1\nLOCALHOST, ::1')).toEqual([
      'localhost',
      '127.0.0.1',
      '::1',
    ]);

    expect(matchesBypassList('http://intranet/admin', ['<local>'])).toBe(true);
    expect(matchesBypassList('http://example.com/', ['<local>'])).toBe(false);
    expect(matchesBypassList('https://api.internal.test/', ['*.internal.test'])).toBe(true);
    expect(matchesBypassList('https://internal.test/', ['*.internal.test'])).toBe(true);
    expect(matchesBypassList('https://notinternal.test/', ['*.internal.test'])).toBe(false);
    expect(matchesBypassList('http://127.0.0.1:3000/a', ['127.0.0.1:3000'])).toBe(true);
    expect(matchesBypassList('http://127.0.0.1:4000/a', ['127.0.0.1:3000'])).toBe(false);
    expect(matchesBypassList('http://10.20.30.40/a', ['10.0.0.0/8'])).toBe(true);
    expect(matchesBypassList('http://192.168.1.5/a', ['10.0.0.0/8'])).toBe(false);
    expect(matchesBypassList('http://[::1]:8080/', ['[::1]:8080'])).toBe(true);
    expect(matchesBypassList('not-a-url', ['localhost'])).toBe(false);
  });

  it('maps proxy types to exact Firefox ProxyInfo shapes including socks5 -> socks', () => {
    expect(
      toFirefoxProxyInfo(
        createDefaultProxyEndpoint({
          type: 'http',
          host: '127.0.0.1',
          port: 8080,
          auth: { username: 'alice', password: 'pässwörd' },
        }),
      ),
    ).toEqual({
      type: 'http',
      host: '127.0.0.1',
      port: 8080,
      proxyAuthorizationHeader: encodeBasicProxyAuth('alice', 'pässwörd'),
    });

    expect(
      toFirefoxProxyInfo(
        createDefaultProxyEndpoint({
          type: 'https',
          host: 'proxy.example.test',
          port: 8443,
        }),
      ),
    ).toEqual({
      type: 'https',
      host: 'proxy.example.test',
      port: 8443,
    });

    expect(
      toFirefoxProxyInfo(
        createDefaultProxyEndpoint({
          type: 'socks5',
          host: '127.0.0.1',
          port: 1080,
          proxyDNS: true,
          auth: { username: 'bob', password: 'secret' },
        }),
      ),
    ).toEqual({
      type: 'socks',
      host: '127.0.0.1',
      port: 1080,
      proxyDNS: true,
      username: 'bob',
      password: 'secret',
    });

    expect(
      toFirefoxProxyInfo(
        createDefaultProxyEndpoint({
          type: 'socks4',
          host: '[::1]',
          port: 1081,
          proxyDNS: false,
        }),
      ),
    ).toEqual({
      type: 'socks4',
      host: '::1',
      port: 1081,
      proxyDNS: false,
    });
  });

  it('resolves inherit, custom, direct, bypass, disabled, and unscoped requests deterministically', () => {
    const globalConfig = {
      ...createDefaultGlobalProxyConfig(1000),
      enabled: true,
      proxy: createDefaultProxyEndpoint({ type: 'http', host: '127.0.0.1', port: 8080 }),
      bypassList: ['bypass.local'],
    };

    const customEntry: ContainerProxyEntry = {
      firefoxCookieStoreId: 'firefox-container-1',
      mode: 'custom',
      enabled: true,
      proxy: createDefaultProxyEndpoint({
        type: 'socks5',
        host: '127.0.0.1',
        port: 9050,
        proxyDNS: true,
      }),
      bypassList: ['direct.container.test'],
      updatedAt: 1000,
    };

    // inherit -> global
    expect(
      resolveProxyForRequest(globalConfig, undefined, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-2',
      }),
    ).toMatchObject({
      action: 'proxy',
      source: 'global',
      proxyInfo: { type: 'http', host: '127.0.0.1', port: 8080 },
    });

    // inherit + global disabled -> direct bypass
    expect(
      resolveProxyForRequest({ ...globalConfig, enabled: false }, undefined, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-2',
      }),
    ).toEqual({ action: 'direct', source: 'global-disabled' });

    // custom still uses its own proxy when global proxy is disabled
    expect(
      resolveProxyForRequest({ ...globalConfig, enabled: false }, customEntry, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
      }),
    ).toMatchObject({
      action: 'proxy',
      source: 'container',
      proxyInfo: { type: 'socks', host: '127.0.0.1', port: 9050, proxyDNS: true },
    });

    // inherit + global bypass -> direct
    expect(
      resolveProxyForRequest(globalConfig, undefined, true, {
        url: 'https://bypass.local/',
        cookieStoreId: 'firefox-container-2',
      }),
    ).toEqual({ action: 'direct', source: 'bypass-global' });

    // custom -> container proxy
    expect(
      resolveProxyForRequest(globalConfig, customEntry, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
      }),
    ).toMatchObject({
      action: 'proxy',
      source: 'container',
      proxyInfo: { type: 'socks', host: '127.0.0.1', port: 9050, proxyDNS: true },
    });

    // custom + container bypass -> direct
    expect(
      resolveProxyForRequest(globalConfig, customEntry, true, {
        url: 'https://direct.container.test/',
        cookieStoreId: 'firefox-container-1',
      }),
    ).toEqual({ action: 'direct', source: 'bypass-container' });

    // custom disabled -> browser-default
    expect(
      resolveProxyForRequest(globalConfig, { ...customEntry, enabled: false }, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
      }),
    ).toEqual({ action: 'browser-default', source: 'container-proxy-disabled' });

    // direct -> direct
    expect(
      resolveProxyForRequest(
        globalConfig,
        {
          firefoxCookieStoreId: 'firefox-container-3',
          mode: 'direct',
          enabled: true,
          bypassList: [],
          updatedAt: 1000,
        },
        true,
        { url: 'https://target.test/', cookieStoreId: 'firefox-container-3' },
      ),
    ).toEqual({ action: 'direct', source: 'container-direct' });

    // container disabled in PwnTab -> browser-default
    expect(
      resolveProxyForRequest(globalConfig, customEntry, false, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
      }),
    ).toEqual({ action: 'browser-default', source: 'container-disabled' });

    // Non-container requests (missing cookieStoreId, firefox-default, firefox-private)
    // are ALWAYS excluded from PwnTab proxy routing, regardless of stored
    // unscopedRequestBehavior or global proxy enabled state.
    expect(
      resolveProxyForRequest(globalConfig, undefined, true, { url: 'https://ocsp.test/' }),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(globalConfig, undefined, true, {
        url: 'https://regular-tab.test/',
        cookieStoreId: 'firefox-default',
      }),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(globalConfig, undefined, true, {
        url: 'https://private-tab.test/',
        cookieStoreId: 'firefox-private',
      }),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(
        { ...globalConfig, enabled: false },
        undefined,
        true,
        {
          url: 'https://regular-tab.test/',
          cookieStoreId: 'firefox-default',
        },
      ),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(globalConfig, customEntry, true, {
        url: 'https://regular-tab.test/',
        cookieStoreId: 'firefox-default',
      }),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(
        { ...globalConfig, unscopedRequestBehavior: 'direct' },
        undefined,
        true,
        { url: 'https://ocsp.test/' },
      ),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(
        { ...globalConfig, unscopedRequestBehavior: 'use-global' },
        undefined,
        true,
        { url: 'https://ocsp.test/' },
      ),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });

    expect(
      resolveProxyForRequest(
        { ...globalConfig, enabled: false, unscopedRequestBehavior: 'use-global' },
        undefined,
        true,
        { url: 'https://ocsp.test/' },
      ),
    ).toEqual({ action: 'browser-default', source: 'unscoped-browser-default' });
  });

  it('resolves proxy auth credentials only when challenger host and port match', () => {
    const globalConfig = {
      ...createDefaultGlobalProxyConfig(1000),
      enabled: true,
      proxy: createDefaultProxyEndpoint({
        type: 'http',
        host: '127.0.0.1',
        port: 8080,
        auth: { username: 'tester', password: 'secret' },
      }),
    };

    expect(
      resolveProxyAuthCredentials(globalConfig, undefined, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
        challengerHost: '127.0.0.1',
        challengerPort: 8080,
        isProxy: true,
      }),
    ).toEqual({ username: 'tester', password: 'secret' });

    // Different port -> never leak credentials
    expect(
      resolveProxyAuthCredentials(globalConfig, undefined, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
        challengerHost: '127.0.0.1',
        challengerPort: 9999,
        isProxy: true,
      }),
    ).toBeNull();

    // Origin auth (isProxy=false) -> never send proxy credentials
    expect(
      resolveProxyAuthCredentials(globalConfig, undefined, true, {
        url: 'https://target.test/',
        cookieStoreId: 'firefox-container-1',
        challengerHost: '127.0.0.1',
        challengerPort: 8080,
        isProxy: false,
      }),
    ).toBeNull();
  });

  it('classifies Firefox proxy settings conflict states', () => {
    expect(classifyProxyConflict(null).kind).toBe('unavailable');
    expect(
      classifyProxyConflict({
        levelOfControl: 'controlled_by_other_extensions',
        proxyType: 'manual',
      }).kind,
    ).toBe('other_extension');
    expect(
      classifyProxyConflict({ levelOfControl: 'not_controllable', proxyType: 'manual' }).kind,
    ).toBe('policy_locked');
    expect(
      classifyProxyConflict({
        levelOfControl: 'controllable_by_this_extension',
        proxyType: 'manual',
      }).kind,
    ).toBe('browser_manual');
    expect(
      classifyProxyConflict({
        levelOfControl: 'controllable_by_this_extension',
        proxyType: 'autoConfig',
      }).kind,
    ).toBe('browser_autoconfig');
    expect(
      classifyProxyConflict({
        levelOfControl: 'controllable_by_this_extension',
        proxyType: 'system',
      }).kind,
    ).toBe('browser_system');
    expect(
      classifyProxyConflict({ levelOfControl: 'controllable_by_this_extension', proxyType: 'none' })
        .kind,
    ).toBe('none');
  });
});
