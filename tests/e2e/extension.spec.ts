import { readFileSync } from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { expect, firefox, test } from '@playwright/test';

const EXTENSION_DIR = path.resolve(process.cwd(), '.output', 'firefox-mv3');
const EXPECTED_GECKO_ID = 'pwntab@pwntab.local';

type RdpMessage = {
  from?: string;
  type?: string;
  addonsActor?: string;
  addon?: { id?: string };
  addons?: { id?: string; actor?: string }[];
  actor?: string;
  target?: { consoleActor?: string; url?: string };
  resultID?: string;
  result?: unknown;
  exceptionMessage?: string;
  error?: string;
  message?: string;
};

function sendRdpPacket(socket: net.Socket, payload: Record<string, unknown>): void {
  const raw = Buffer.from(JSON.stringify(payload), 'utf8');
  socket.write(`${String(raw.length)}:${raw.toString('utf8')}`);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (address === null || typeof address === 'string') {
        server.close();
        reject(new Error('Could not allocate an ephemeral port.'));
        return;
      }
      const { port } = address;
      server.close((closeError) => {
        if (closeError !== undefined) {
          reject(closeError);
          return;
        }
        resolve(port);
      });
    });
  });
}

function listenHttp(server: http.Server): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr === null || typeof addr === 'string') {
        reject(new Error('Could not bind HTTP server.'));
        return;
      }
      resolve(addr.port);
    });
  });
}

function closeHttp(server: http.Server): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => {
      resolve();
    });
  });
}

function createTestHttpProxy(options?: { requiredAuth?: string }): {
  server: http.Server;
  seenUrls: string[];
  seenAuthHeaders: (string | undefined)[];
} {
  const seenUrls: string[] = [];
  const seenAuthHeaders: (string | undefined)[] = [];

  const server = http.createServer((req, res) => {
    const authHeader = req.headers['proxy-authorization'];
    seenAuthHeaders.push(authHeader);

    if (options?.requiredAuth !== undefined && authHeader !== options.requiredAuth) {
      res.writeHead(407, { 'Proxy-Authenticate': 'Basic realm="PwnTabTest"' });
      res.end('proxy auth required');
      return;
    }

    const reqUrl = req.url ?? '';
    seenUrls.push(reqUrl);

    let parsed: URL;
    try {
      parsed = new URL(reqUrl);
    } catch {
      res.writeHead(400);
      res.end('bad proxy request');
      return;
    }

    const forwardHeaders: http.OutgoingHttpHeaders = { ...req.headers };
    delete forwardHeaders['proxy-authorization'];
    delete forwardHeaders['proxy-connection'];

    const upstreamReq = http.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: req.method,
        headers: forwardHeaders,
      },
      (upstreamRes) => {
        res.writeHead(upstreamRes.statusCode ?? 502, upstreamRes.headers);
        upstreamRes.pipe(res);
      },
    );
    upstreamReq.on('error', () => {
      res.writeHead(502);
      res.end('bad gateway');
    });
    req.pipe(upstreamReq);
  });

  return { server, seenUrls, seenAuthHeaders };
}

/**
 * Minimal SOCKS5 test server that records the ATYP and requested host/port to verify `proxyDNS: true`
 * sends domain names through the proxy rather than resolving locally.
 */
function createTestSocks5Server(targetPort: number): {
  server: net.Server;
  seenDomains: string[];
} {
  const seenDomains: string[] = [];

  const server = net.createServer((clientSocket) => {
    let stage: 'greeting' | 'connect' | 'tunnel' = 'greeting';
    let buffer = Buffer.alloc(0);

    clientSocket.on('data', (chunk: Buffer) => {
      if (stage === 'tunnel') {
        return;
      }
      buffer = Buffer.concat([buffer, chunk]);

      if (stage === 'greeting') {
        if (buffer.length < 2) {
          return;
        }
        const methodCount = buffer[1] ?? 0;
        if (buffer.length < 2 + methodCount) {
          return;
        }
        buffer = buffer.subarray(2 + methodCount);
        stage = 'connect';
        // Reply: SOCKS5, no-auth (0x00)
        clientSocket.write(Buffer.from([0x05, 0x00]));
        if (buffer.length === 0) {
          return;
        }
      }

      if (buffer.length < 5) {
        return;
      }
      const atyp = buffer[3];
      let addrEnd: number;
      let host: string;
      if (atyp === 0x03) {
        const len = buffer[4] ?? 0;
        if (buffer.length < 5 + len + 2) {
          return;
        }
        host = buffer.subarray(5, 5 + len).toString('utf8');
        addrEnd = 5 + len + 2;
      } else if (atyp === 0x01) {
        if (buffer.length < 10) {
          return;
        }
        host = `${String(buffer[4])}.${String(buffer[5])}.${String(buffer[6])}.${String(buffer[7])}`;
        addrEnd = 10;
      } else {
        clientSocket.end();
        return;
      }

      seenDomains.push(host);
      const initialPayload = buffer.subarray(addrEnd);
      stage = 'tunnel';

      const upstream = net.connect({ host: '127.0.0.1', port: targetPort }, () => {
        // Success reply: VER=5, REP=0, RSV=0, ATYP=1, BND=0.0.0.0:0
        clientSocket.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 0, 0, 0, 0, 0, 0]));
        if (initialPayload.length > 0) {
          upstream.write(initialPayload);
        }
        clientSocket.pipe(upstream);
        upstream.pipe(clientSocket);
      });
      upstream.on('error', () => {
        clientSocket.destroy();
      });
      clientSocket.on('error', () => {
        upstream.destroy();
      });
    });
  });

  return { server, seenDomains };
}

class RdpClient {
  private readonly socket: net.Socket;
  private buffer = Buffer.alloc(0);
  private readonly waiters: {
    predicate: (message: RdpMessage) => boolean;
    resolve: (message: RdpMessage) => void;
    reject: (error: Error) => void;
  }[] = [];

  private constructor(socket: net.Socket) {
    this.socket = socket;
    socket.on('data', (chunk: Buffer) => {
      this.handleData(chunk);
    });
    socket.once('error', (err) => {
      this.failAll(err);
    });
    socket.once('close', () => {
      this.failAll(new Error('Firefox RDP socket closed unexpectedly.'));
    });
  }

  static async connect(port: number): Promise<RdpClient> {
    let lastError: unknown;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      try {
        const socket = await new Promise<net.Socket>((resolve, reject) => {
          const candidate = net.connect({ host: '127.0.0.1', port });
          candidate.once('connect', () => {
            resolve(candidate);
          });
          candidate.once('error', reject);
        });
        const client = new RdpClient(socket);
        await client.waitFor((msg) => msg.from === 'root');
        return client;
      } catch (error) {
        lastError = error;
        await new Promise((resolve) => {
          setTimeout(resolve, 250);
        });
      }
    }
    throw lastError instanceof Error
      ? lastError
      : new Error('Failed to connect to Firefox remote debugging server.');
  }

  private failAll(error: Error): void {
    while (this.waiters.length > 0) {
      const waiter = this.waiters.shift();
      waiter?.reject(error);
    }
  }

  private handleData(chunk: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    while (this.buffer.length > 0) {
      const colonIndex = this.buffer.indexOf(':');
      if (colonIndex === -1) {
        break;
      }
      const lengthText = this.buffer.subarray(0, colonIndex).toString('ascii');
      const messageLength = Number.parseInt(lengthText, 10);
      if (!Number.isFinite(messageLength) || messageLength < 0) {
        this.failAll(new Error(`Invalid RDP frame length: ${lengthText}`));
        return;
      }
      const frameEnd = colonIndex + 1 + messageLength;
      if (this.buffer.length < frameEnd) {
        break;
      }
      const jsonText = this.buffer.subarray(colonIndex + 1, frameEnd).toString('utf8');
      this.buffer = this.buffer.subarray(frameEnd);
      const message = JSON.parse(jsonText) as RdpMessage;

      const matchIndex = this.waiters.findIndex((w) => w.predicate(message));
      if (matchIndex !== -1) {
        const [waiter] = this.waiters.splice(matchIndex, 1);
        waiter?.resolve(message);
      }
    }
  }

  waitFor(predicate: (message: RdpMessage) => boolean, timeoutMs = 15_000): Promise<RdpMessage> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex((w) => w.resolve === wrappedResolve);
        if (idx !== -1) {
          this.waiters.splice(idx, 1);
        }
        reject(new Error('Timed out waiting for Firefox RDP response.'));
      }, timeoutMs);

      const wrappedResolve = (message: RdpMessage): void => {
        clearTimeout(timer);
        if (message.error !== undefined) {
          reject(new Error(`Firefox RDP error: ${message.error} (${message.message ?? ''})`));
          return;
        }
        resolve(message);
      };

      const wrappedReject = (error: Error): void => {
        clearTimeout(timer);
        reject(error);
      };

      this.waiters.push({ predicate, resolve: wrappedResolve, reject: wrappedReject });
    });
  }

  async request(
    payload: Record<string, unknown>,
    predicate?: (message: RdpMessage) => boolean,
  ): Promise<RdpMessage> {
    const expectedFrom = typeof payload.to === 'string' ? payload.to : undefined;
    const matcher = predicate ?? ((msg: RdpMessage) => msg.from === expectedFrom);
    const pending = this.waitFor(matcher);
    sendRdpPacket(this.socket, payload);
    return pending;
  }

  close(): void {
    this.socket.destroy();
  }
}

test('built Firefox MV3 extension enforces per-container headers, Burp headers, proxy.onRequest routing, and security header removal', async () => {
  const manifestPath = path.join(EXTENSION_DIR, 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    manifest_version: number;
    permissions: string[];
    host_permissions?: string[];
    background?: { scripts?: string[]; service_worker?: string };
    options_ui?: { open_in_tab?: boolean };
    browser_specific_settings?: { gecko?: { id?: string; strict_min_version?: string } };
  };

  expect(manifest.manifest_version).toBe(3);
  expect(manifest.permissions).toEqual([
    'storage',
    'contextualIdentities',
    'cookies',
    'webRequest',
    'webRequestBlocking',
    'proxy',
    'scripting',
  ]);
  expect(manifest.host_permissions).toEqual(['http://*/*', 'https://*/*']);
  expect(manifest.background?.scripts).toEqual(['background.js']);
  expect(manifest.background?.service_worker).toBeUndefined();
  expect(manifest.options_ui?.open_in_tab).toBe(true);
  expect(manifest.browser_specific_settings?.gecko?.id).toBe(EXPECTED_GECKO_ID);
  expect(manifest.browser_specific_settings?.gecko?.strict_min_version).toBe('140.0');

  const receivedEchoes = new Map<string, http.IncomingHttpHeaders>();
  const receivedMainFrames = new Map<string, http.IncomingHttpHeaders>();
  const clientReports = new Map<string, { csp: string; xfo: string; xcto: string }>();

  const targetServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
    if (reqUrl.pathname === '/report') {
      const label = reqUrl.searchParams.get('label') ?? 'unknown';
      clientReports.set(label, {
        csp: reqUrl.searchParams.get('csp') ?? '',
        xfo: reqUrl.searchParams.get('xfo') ?? '',
        xcto: reqUrl.searchParams.get('xcto') ?? '',
      });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    if (reqUrl.pathname === '/redirect') {
      const label = reqUrl.searchParams.get('label') ?? 'unknown';
      res.writeHead(302, {
        Location: `/probe?label=${encodeURIComponent(label)}`,
      });
      res.end();
      return;
    }
    if (reqUrl.pathname === '/echo') {
      const label = reqUrl.searchParams.get('label') ?? 'unknown';
      receivedEchoes.set(label, req.headers);
      res.writeHead(200, {
        'content-type': 'application/json',
        'Content-Security-Policy': "default-src 'self'",
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    if (reqUrl.pathname === '/probe.js') {
      const label = reqUrl.searchParams.get('label') ?? 'unknown';
      res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' });
      res.end(`fetch('/echo?label=${encodeURIComponent(label)}', {
        headers: {
          'X-Drop-Me': 'should-be-removed-in-A',
          'X-Transform': 'role=guest;mode=dev'
        }
      }).then((r) => {
        const q = new URLSearchParams({
          label: ${JSON.stringify(label)},
          csp: r.headers.get('content-security-policy') ?? 'MISSING',
          xfo: r.headers.get('x-frame-options') ?? 'MISSING',
          xcto: r.headers.get('x-content-type-options') ?? 'MISSING',
        });
        return fetch('/report?' + q.toString());
      }).catch(() => {});`);
      return;
    }
    if (reqUrl.pathname === '/probe') {
      const label = reqUrl.searchParams.get('label') ?? 'unknown';
      receivedMainFrames.set(label, req.headers);
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'Content-Security-Policy': "default-src 'self'",
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(
        `<!doctype html><html><body><script src="/probe.js?label=${encodeURIComponent(label)}"></script></body></html>`,
      );
      return;
    }
    res.writeHead(404);
    res.end('not found');
  });

  const targetPort = await listenHttp(targetServer);
  const baseUrl = `http://127.0.0.1:${String(targetPort)}`;

  const expectedBasicAuth = `Basic ${Buffer.from('pwntab:e2e-secret', 'utf8').toString('base64')}`;
  const globalProxy = createTestHttpProxy();
  const globalProxyPort = await listenHttp(globalProxy.server);

  const customAuthProxy = createTestHttpProxy({ requiredAuth: expectedBasicAuth });
  const customAuthProxyPort = await listenHttp(customAuthProxy.server);

  const socks5 = createTestSocks5Server(targetPort);
  const socks5Port = await new Promise<number>((resolve, reject) => {
    socks5.server.once('error', reject);
    socks5.server.listen(0, '127.0.0.1', () => {
      const addr = socks5.server.address();
      if (addr === null || typeof addr === 'string') {
        reject(new Error('Could not bind SOCKS5 test server.'));
        return;
      }
      resolve(addr.port);
    });
  });

  const debugPort = await getFreePort();
  const browser = await firefox.launch({
    headless: true,
    args: ['-start-debugger-server', String(debugPort)],
    firefoxUserPrefs: {
      'devtools.debugger.remote-enabled': true,
      'devtools.debugger.prompt-connection': false,
      'xpinstall.signatures.required': false,
      'privacy.userContext.enabled': true,
      'privacy.userContext.ui.enabled': true,
      // Allow proxying loopback addresses during E2E tests
      'network.proxy.allow_hijacking_localhost': true,
    },
  });

  const context = await browser.newContext();
  await context.newPage();

  const client = await RdpClient.connect(debugPort);
  try {
    const root = await client.request({ to: 'root', type: 'getRoot' });
    const installed = await client.request({
      to: root.addonsActor,
      type: 'installTemporaryAddon',
      addonPath: EXTENSION_DIR,
    });
    expect(installed.addon?.id).toBe(EXPECTED_GECKO_ID);

    const addonsList = await client.request({ to: 'root', type: 'listAddons' });
    const pwntabDescriptor = addonsList.addons?.find((a) => a.id === EXPECTED_GECKO_ID);
    const watcher = await client.request({
      to: pwntabDescriptor?.actor,
      type: 'getWatcher',
    });

    const targetAvailable = client.waitFor(
      (msg) =>
        msg.from === watcher.actor &&
        msg.type === 'target-available-form' &&
        typeof msg.target?.consoleActor === 'string' &&
        typeof msg.target.url === 'string' &&
        msg.target.url.startsWith('moz-extension://'),
    );
    await client.request({
      to: watcher.actor,
      type: 'watchTargets',
      targetType: 'frame',
    });
    const targetMsg = await targetAvailable;
    const consoleActor = targetMsg.target?.consoleActor;
    expect(typeof consoleActor).toBe('string');

    await new Promise((resolve) => {
      setTimeout(resolve, 300);
    });

    const startedEval = await client.request({
      to: consoleActor,
      type: 'evaluateJSAsync',
      text: `globalThis.__pwntabE2E = (async () => {
        let step = 'setup';
        const seenResponseHeaders = {};
        const seenResponseMeta = {};
        const bgLogs = [];
        const probeRespLogs = [];
        const origWarn = console.warn;
        const origInfo = console.info;
        console.warn = (...args) => { bgLogs.push(['warn', ...args]); origWarn(...args); };
        console.info = (...args) => { bgLogs.push(['info', ...args]); origInfo(...args); };
        const headerListener = (details) => {
          if (details.url.includes('/echo?label=')) {
            const label = new URL(details.url).searchParams.get('label');
            seenResponseHeaders[label] = (details.responseHeaders || []).map((h) => h.name.toLowerCase());
            seenResponseMeta[label] = { cookieStoreId: details.cookieStoreId, tabId: details.tabId, proxyInfo: details.proxyInfo ?? null };
          }
        };
        try {
          browser.webRequest.onResponseStarted.addListener(
            headerListener,
            { urls: ['http://127.0.0.1/*', 'http://pwntab-dns.invalid/*'] },
            ['responseHeaders'],
          );

          step = 'proxy.settings.get';
          const settingsBefore = await browser.proxy.settings.get({});

          step = 'create-containers';
          const containerA = await browser.contextualIdentities.create({
            name: 'PwnTab E2E A',
            color: 'red',
            icon: 'briefcase',
          });
          const containerB = await browser.contextualIdentities.create({
            name: 'PwnTab E2E B',
            color: 'blue',
            icon: 'circle',
          });
          const containerDirect = await browser.contextualIdentities.create({
            name: 'PwnTab E2E Direct',
            color: 'green',
            icon: 'tree',
          });
          const containerSocks = await browser.contextualIdentities.create({
            name: 'PwnTab E2E Socks',
            color: 'purple',
            icon: 'fence',
          });

          // Let background contextualIdentities sync finish before writing test config.
          await new Promise((r) => setTimeout(r, 250));

          step = 'configure-storage';
          const now = Date.now();
          await browser.storage.local.set({
            'pwntab.config': {
              schemaVersion: 4,
              preferences: { theme: 'system' },
              burp: {
                enabled: true,
                includeContainerName: true,
                includeContainerColor: true,
                includeContainerNote: true,
                nameHeaderName: 'X-PwnTab-Container',
                colorHeaderName: 'X-PwnTab-Color',
                noteHeaderName: 'X-PwnTab-Note',
              },
              securityHeaders: {
                enabled: false,
                headers: [],
              },
              containers: [
                {
                  id: 'e2e-a',
                  firefoxCookieStoreId: containerA.cookieStoreId,
                  note: 'admin-note',
                  enabled: true,
                  sendBurpHeaders: true,
                  headers: [
                    { id: 'h-a-1', name: 'X-PwnTab-Role', value: 'admin', enabled: true, action: 'set' },
                    { id: 'h-a-2', name: 'X-Drop-Me', value: '', enabled: true, action: 'remove' },
                  ],
                  matchReplaceRules: [
                    {
                      id: 'm-a-1',
                      pattern: 'role=([a-z]+)',
                      replacement: 'role=elevated-$1',
                      flags: 'i',
                      enabled: true,
                      order: 0,
                      target: 'request-header-value',
                    },
                  ],
                  securityHeaders: {
                    mode: 'custom',
                    headers: [
                      { id: 's-1', name: 'X-Content-Type-Options', enabled: true, preset: true },
                    ],
                  },
                  createdAt: now,
                  updatedAt: now,
                },
                {
                  id: 'e2e-b',
                  firefoxCookieStoreId: containerB.cookieStoreId,
                  note: '',
                  enabled: true,
                  sendBurpHeaders: false,
                  headers: [
                    { id: 'h-b-1', name: 'X-PwnTab-Role', value: 'viewer', enabled: true, action: 'set' },
                  ],
                  matchReplaceRules: [],
                  securityHeaders: { mode: 'inherit', headers: [] },
                  createdAt: now,
                  updatedAt: now,
                },
                {
                  id: 'e2e-direct',
                  firefoxCookieStoreId: containerDirect.cookieStoreId,
                  note: '',
                  enabled: true,
                  sendBurpHeaders: false,
                  headers: [],
                  matchReplaceRules: [],
                  securityHeaders: { mode: 'disabled', headers: [] },
                  createdAt: now,
                  updatedAt: now,
                },
                {
                  id: 'e2e-socks',
                  firefoxCookieStoreId: containerSocks.cookieStoreId,
                  note: '',
                  enabled: true,
                  sendBurpHeaders: false,
                  headers: [],
                  matchReplaceRules: [],
                  securityHeaders: { mode: 'disabled', headers: [] },
                  createdAt: now,
                  updatedAt: now,
                },
              ],
              createdAt: now,
              updatedAt: now,
            },
            'pwntab.proxy.global': {
              schemaVersion: 1,
              enabled: true,
              proxy: {
                type: 'http',
                host: '127.0.0.1',
                port: ${String(globalProxyPort)},
                proxyDNS: false,
              },
              bypassList: [],
              unscopedRequestBehavior: 'browser-default',
              updatedAt: now,
            },
            'pwntab.proxy.containers': {
              schemaVersion: 1,
              entries: {
                [containerA.cookieStoreId]: {
                  firefoxCookieStoreId: containerA.cookieStoreId,
                  mode: 'custom',
                  enabled: true,
                  proxy: {
                    type: 'http',
                    host: '127.0.0.1',
                    port: ${String(customAuthProxyPort)},
                    proxyDNS: false,
                    auth: { username: 'pwntab', password: 'e2e-secret' },
                  },
                  bypassList: [],
                  updatedAt: now,
                },
                [containerDirect.cookieStoreId]: {
                  firefoxCookieStoreId: containerDirect.cookieStoreId,
                  mode: 'direct',
                  enabled: true,
                  bypassList: [],
                  updatedAt: now,
                },
                [containerSocks.cookieStoreId]: {
                  firefoxCookieStoreId: containerSocks.cookieStoreId,
                  mode: 'custom',
                  enabled: true,
                  proxy: {
                    type: 'socks5',
                    host: '127.0.0.1',
                    port: ${String(socks5Port)},
                    proxyDNS: true,
                  },
                  bypassList: [],
                  updatedAt: now,
                },
              },
              updatedAt: now,
            },
          });

          await new Promise((r) => setTimeout(r, 200));

          step = 'tabs.create';
          const tabA = await browser.tabs.create({
            cookieStoreId: containerA.cookieStoreId,
            url: '${baseUrl}/redirect?label=A',
            active: false,
          });
          const tabB = await browser.tabs.create({
            cookieStoreId: containerB.cookieStoreId,
            url: '${baseUrl}/redirect?label=B',
            active: false,
          });
          const tabDirect = await browser.tabs.create({
            cookieStoreId: containerDirect.cookieStoreId,
            url: '${baseUrl}/probe?label=Direct',
            active: false,
          });
          const tabSocks = await browser.tabs.create({
            cookieStoreId: containerSocks.cookieStoreId,
            url: 'http://pwntab-dns.invalid:${String(targetPort)}/echo?label=Socks',
            active: false,
          });

          await new Promise((r) => setTimeout(r, 1800));

          const storedCfgBefore = await browser.storage.local.get('pwntab.config');
          const storedABefore = storedCfgBefore['pwntab.config']?.containers?.find((c) => c.id === 'e2e-a') ?? null;

          step = 'cleanup';
          browser.webRequest.onResponseStarted.removeListener(headerListener);
          await browser.tabs.remove([tabA.id, tabB.id, tabDirect.id, tabSocks.id]);
          await browser.contextualIdentities.remove(containerA.cookieStoreId);
          await browser.contextualIdentities.remove(containerB.cookieStoreId);
          await browser.contextualIdentities.remove(containerDirect.cookieStoreId);
          await browser.contextualIdentities.remove(containerSocks.cookieStoreId);

          const settingsAfter = await browser.proxy.settings.get({});

          globalThis.__pwntabE2EResult = JSON.stringify({
            ok: true,
            settingsNotModified: settingsBefore.value?.proxyType === settingsAfter.value?.proxyType,
            levelOfControl: settingsBefore.levelOfControl,
            seenResponseHeaders,
            seenResponseMeta,
            containerAStoreId: containerA.cookieStoreId,
            storedAContainer: storedABefore,
            probeRespLogs,
            bgLogs,
            hasOnHeadersReceived: typeof browser.webRequest.onHeadersReceived !== 'undefined',
          });
        } catch (err) {
          browser.webRequest.onResponseStarted.removeListener(headerListener);
          globalThis.__pwntabE2EResult = JSON.stringify({ ok: false, step, error: String(err) });
        }
      })()`,
    });
    expect(startedEval.exceptionMessage).toBeUndefined();

    let rawJson: string | null = null;
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const check = await client.request(
        {
          to: consoleActor,
          type: 'evaluateJSAsync',
          text: `globalThis.__pwntabE2EResult ?? ''`,
        },
        (msg) => msg.from === consoleActor && msg.type === 'evaluationResult',
      );
      if (typeof check.result === 'string' && check.result.length > 0) {
        rawJson = check.result;
        break;
      }
      await new Promise((resolve) => {
        setTimeout(resolve, 150);
      });
    }

    expect(rawJson).not.toBeNull();
    const parsed = JSON.parse(rawJson ?? '{}') as {
      ok: boolean;
      step?: string;
      error?: string;
      settingsNotModified?: boolean;
      levelOfControl?: string;
      seenResponseHeaders?: Record<string, string[]>;
    };

    expect(parsed.ok, `[step=${parsed.step ?? 'unknown'}] ${parsed.error ?? ''}`).toBe(true);
    expect(parsed.settingsNotModified).toBe(true);

    // Custom HTTP proxy A (with Basic auth) received redirect, main_frame, and subresource fetch!
    const diag = JSON.stringify({
      customUrls: customAuthProxy.seenUrls,
      customAuthCount: customAuthProxy.seenAuthHeaders.length,
      globalUrls: globalProxy.seenUrls,
      socksDomains: socks5.seenDomains,
      seenResponseHeaders: parsed.seenResponseHeaders,
    });
    expect(
      customAuthProxy.seenUrls.some((u) => u.includes('/redirect?label=A')),
      diag,
    ).toBe(true);
    expect(
      customAuthProxy.seenUrls.some((u) => u.includes('/probe?label=A')),
      diag,
    ).toBe(true);
    expect(
      customAuthProxy.seenUrls.some((u) => u.includes('/probe.js?label=A')),
      diag,
    ).toBe(true);
    expect(
      customAuthProxy.seenUrls.some((u) => u.includes('/echo?label=A')),
      diag,
    ).toBe(true);
    expect(customAuthProxy.seenAuthHeaders.includes(expectedBasicAuth), diag).toBe(true);

    // Global HTTP proxy B received inherit container B traffic, NOT A or Direct!
    expect(
      globalProxy.seenUrls.some((u) => u.includes('/redirect?label=B')),
      diag,
    ).toBe(true);
    expect(
      globalProxy.seenUrls.some((u) => u.includes('/probe?label=B')),
      diag,
    ).toBe(true);
    expect(
      globalProxy.seenUrls.some((u) => u.includes('/probe.js?label=B')),
      diag,
    ).toBe(true);
    expect(
      globalProxy.seenUrls.some((u) => u.includes('/echo?label=B')),
      diag,
    ).toBe(true);
    expect(
      globalProxy.seenUrls.some((u) => u.includes('label=A')),
      diag,
    ).toBe(false);
    expect(
      globalProxy.seenUrls.some((u) => u.includes('label=Direct')),
      diag,
    ).toBe(false);

    // Direct container reached target server bypassing global proxy!
    expect(receivedMainFrames.get('Direct')).toBeDefined();
    expect(receivedEchoes.get('Direct')).toBeDefined();

    // SOCKS5 proxyDNS=true sent the non-existent domain name directly to the SOCKS5 server!
    expect(socks5.seenDomains).toContain('pwntab-dns.invalid');
    expect(receivedEchoes.get('Socks')).toBeDefined();

    // Burp identification headers sent ONLY for container A (container B opted out)!
    const echoA = receivedEchoes.get('A');
    expect(echoA?.['x-pwntab-role']).toBe('admin');
    expect(echoA?.['x-pwntab-container']).toBe('PwnTab E2E A');
    expect(echoA?.['x-pwntab-color']).toBe('red');
    expect(echoA?.['x-pwntab-note']).toBe('admin-note');
    expect(echoA?.['x-drop-me']).toBeUndefined();
    expect(echoA?.['x-transform']).toBe('role=elevated-guest;mode=dev');

    const echoB = receivedEchoes.get('B');
    expect(echoB?.['x-pwntab-role']).toBe('viewer');
    expect(echoB?.['x-pwntab-container']).toBeUndefined();
    expect(echoB?.['x-pwntab-color']).toBeUndefined();
    expect(echoB?.['x-pwntab-note']).toBeUndefined();

    // Selective security response-header removal verified in real Firefox DOM (fetch response headers)!
    const reportDiag = JSON.stringify({
      clientReports: Object.fromEntries(clientReports.entries()),
      seenResponseHeaders: parsed.seenResponseHeaders,
      parsed,
    });
    expect(clientReports.get('A'), reportDiag).toEqual({
      csp: "default-src 'self'",
      xfo: 'DENY',
      xcto: 'MISSING',
    });
    expect(clientReports.get('B'), reportDiag).toEqual({
      csp: "default-src 'self'",
      xfo: 'DENY',
      xcto: 'nosniff',
    });
  } finally {
    client.close();
    await context.close();
    await browser.close();
    await Promise.all([
      closeHttp(targetServer),
      closeHttp(globalProxy.server),
      closeHttp(customAuthProxy.server),
      new Promise<void>((resolve) => {
        socks5.server.close(() => {
          resolve();
        });
      }),
    ]);
  }
});
