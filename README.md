# PwnTab

PwnTab is a **Firefox-only** WebExtension for managing isolated browsing identities and applying per-container HTTP request policies for authorized web security testing.

> **Current status: Release-ready v0.1.0 (Phase 10 QA completed).**
> Container management, custom request headers (`set`/`remove`), regex-based Match & Replace for request-header values, opt-in Burp identification headers, global + per-container Firefox proxy routing via `browser.proxy.onRequest`, read-only proxy conflict detection, selective response security-header removal, an isolated `window.postMessage` Logger, and a manual-only JS Toolbox are implemented. Config Import/Export is intentionally deferred to a future release (not implemented in v0.1.0).

## Tech Stack

- **Target browser:** Mozilla Firefox only (`strict_min_version: 140.0`, Manifest V3)
- **Framework:** [WXT](https://wxt.dev/)
- **Language:** TypeScript (strict mode, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`)
- **UI:** Preact + scoped CSS Modules + native `light-dark()` theming
- **Validation:** Zod
- **Unit & integration tests:** Vitest
- **Browser automation:** Playwright with Firefox (via Firefox Remote Debugging Protocol)
- **Extension linting / QA:** `web-ext`
- **Package manager / script runner:** Bun (used instead of pnpm on this workstation due to local NVM firewall behavior with pnpm)

## Prerequisites

- **Bun** `>= 1.4`
- **Mozilla Firefox** `>= 140.0`
- Optional: Playwright Firefox browser binary (`bunx playwright install firefox`)

## Setup & Scripts

```bash
bun install
bun run dev           # Start WXT dev server targeting Firefox
bun run build:firefox # Build production extension into .output/firefox-mv3
bun run zip:firefox   # Package Firefox zip artifact into .output/
bun run typecheck     # Run wxt prepare + tsc --noEmit
bun run lint          # Run ESLint across source and tests
bun run lint:firefox  # Run Mozilla web-ext lint on .output/firefox-mv3
bun run format        # Format code with Prettier
bun run format:check  # Check formatting with Prettier
bun run test          # Run Vitest unit & integration tests
bun run test:watch    # Run Vitest in watch mode
bun run test:e2e      # Load built extension & test live container APIs in Firefox
```

## Loading in Firefox Manually

1. Build the extension: `bun run build:firefox`
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on...**.
4. Select `.output/firefox-mv3/manifest.json`.

## Permissions & Privacy

Phase 8–9 requests only the permissions required for container management, HTTP/HTTPS request & response header policies, `browser.proxy.onRequest` routing, opt-in PostMessage logging, and deliberate JS Toolbox execution:

| Permission / Setting                             | Reason                                                                                                                                                                                                                                |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storage`                                        | Persists versioned PwnTab config (`pwntab.config`, schema `v4`), proxy stores (`pwntab.proxy.global`, `pwntab.proxy.containers`, `v1`), and PostMessage logger stores (`pwntab.postmessage.config`, `pwntab.postmessage.logs`, `v1`). |
| `contextualIdentities`                           | Lists, creates, updates, duplicates, deletes, and observes native Firefox containers (`browser.contextualIdentities.*`).                                                                                                              |
| `cookies`                                        | Required by Firefox WebExtensions specifically to pass `cookieStoreId` into `browser.tabs.create()` and read `tab.cookieStoreId` in `browser.tabs.query()`.                                                                           |
| `webRequest` + `webRequestBlocking`              | Required by Firefox MV3 to modify request headers (`onBeforeSendHeaders`), strip security response headers (`onHeadersReceived`), and handle HTTP proxy 407 auth (`onAuthRequired`).                                                  |
| `proxy`                                          | Required by Firefox for global & per-container routing via `browser.proxy.onRequest` and read-only conflict inspection via `browser.proxy.settings.get({})`.                                                                          |
| `scripting`                                      | Required by Firefox MV3 for dynamic opt-in registration of the isolated PostMessage content script (`registerContentScripts`) and user-confirmed JS Toolbox executions (`executeScript` with static functions).                       |
| `host_permissions` (`http://*/*`, `https://*/*`) | Scoped to HTTP and HTTPS requests only (excludes `file://`, `ftp://`, and internal browser pages).                                                                                                                                    |
| `data_collection_permissions.required: ["none"]` | Declares zero remote data collection; all state stays local on the device.                                                                                                                                                            |

No `tabs` or `<all_urls>` permissions are requested. PwnTab never calls `browser.proxy.settings.set()` or overwrites user proxy settings.

> **Firefox MV3 site access note:** Unlike MV2 extensions (such as PwnFoxy), Firefox MV3 allows users to revoke or leave `host_permissions` (`http://*/*`, `https://*/*`) ungranted on install/reload. If custom request headers do not appear on site requests, grant HTTP/HTTPS access via PwnTab's **Grant site access** banner or `about:addons` → **PwnTab** → **Permissions**.

## Per-Container Request Manipulation

- **Custom Request Headers:** Structured per-container editor supporting multiple `set` and `remove` rules, enable/disable toggles, editing, delete confirmation, optional `resourceTypes` scoping, RFC 9110 header name validation, CR/LF/NUL rejection, and UI masking for sensitive header names (`Authorization`, `Cookie`, `Proxy-Authorization`, `X-API-Key`, etc.).
- **Deterministic Duplicate Handling:**
  - Header names are compared case-insensitively.
  - `remove` deletes all matching occurrences.
  - `set` replaces the first matching occurrence in place (using the rule's configured name) and removes any subsequent duplicates; if absent, it appends the header.
- **Match & Replace (Request Header Values Only):**
  - Pre-validated, precompiled regular expressions executed in deterministic ascending `order` (with Move Up/Down controls).
  - Supports flags `g`, `i`, `m`, `s`, `u` (sticky `y` and unsupported flags are rejected).
  - Targets UTF-8 request-header values only (`binaryValue` headers are preserved untouched; request bodies, URLs, header names, and response headers are not modified).
  - Runs before custom header `set`/`remove` rules.
- **Isolation & Fail-Safe Execution:**
  - Matches requests strictly via Firefox's `details.cookieStoreId` (never by tab URL or container name).
  - Disabled containers and disabled rules are skipped.
  - Invalid rules are isolated during compilation and skipped so they never break unrelated rules or browsing.
  - Blocking `onBeforeSendHeaders` reads only an in-memory compiled snapshot (no storage reads or async calls on hot paths) and never logs header values.

## Burp Integration & Per-Container Proxy Routing

- **Global & per-container proxy routing via `browser.proxy.onRequest`:**
  - Resolves container identity strictly via `details.cookieStoreId`.
  - Per-container modes: `inherit` (uses global proxy), `custom` (container-specific proxy & bypass list), and `direct` (returns `{ type: 'direct' }`).
  - Supports **HTTP**, **HTTPS**, **SOCKS4**, and **SOCKS5** (mapped to Firefox's `type: "socks"`).
  - Supports `proxyDNS` for SOCKS4/SOCKS5 to prevent DNS leaks.
  - Supports proxy authentication for HTTP/HTTPS (`proxyAuthorizationHeader` + bounded 407 `onAuthRequired` matching challenger host/port) and SOCKS5 (`username`/`password`). SOCKS4 authentication is explicitly rejected.
  - Bypass rules support hostnames, IPs, IPv4 CIDRs (`10.0.0.0/8`), `*.domain`, `.domain`, `host:port`, and `<local>`.
  - Requests lacking a resolvable `cookieStoreId` follow the explicit global `unscopedRequestBehavior` setting (`browser-default`, `direct`, or `use-global`).
- **Conflict detection (read-only):** Inspects `browser.proxy.settings.get({})` and listens to `browser.proxy.settings.onChange` to warn about other proxy extensions, enterprise policy locks, manual Firefox proxies, or PAC auto-config URLs. Never overwrites user proxy settings.
- **Independent persistence:**
  - `pwntab.proxy.global` (`schemaVersion: 1`)
  - `pwntab.proxy.containers` (`schemaVersion: 1`)
- **Opt-in Burp identification headers:** Disabled by default; configurable header names for container name (`X-PwnTab-Container`), color (`X-PwnTab-Color`), and note (`X-PwnTab-Note`), sanitized against CR/LF/NUL injection and applied after Match & Replace and custom header rules. Containers can opt out individually.

## Security Header Remover

- Uses `browser.webRequest.onHeadersReceived` (`blocking`, `responseHeaders`) scoped to `http://*/*` and `https://*/*`.
- Disabled by default both globally and per container (`inherit`, `custom`, `disabled`).
- Includes built-in presets (`Content-Security-Policy`, `Content-Security-Policy-Report-Only`, `X-Frame-Options`, `X-Content-Type-Options`, `X-XSS-Protection`, `Strict-Transport-Security`, `Cross-Origin-Opener-Policy`, `Cross-Origin-Embedder-Policy`, `Cross-Origin-Resource-Policy`, `Referrer-Policy`, `Permissions-Policy`) plus custom header names.
- Displays prominent warnings that removing security headers weakens XSS/clickjacking/MIME/HSTS protections and is not safe for normal browsing.

## Container Management Features

- **Toolbar popup:** Searchable container selector displaying icon, color indicator, color label, name, note, enabled state, and active proxy/rule badges. Click any container to open a new tab inside it, use the global proxy toggle, or click **+ New Container** / **Manage** to open the Options workspace.
- **Options workspace (full tab):** Clearly separates **Containers** from **Global Settings**.
  - Create, rename, recolor, change icon, duplicate (with collision-free naming), edit notes, toggle PwnTab enabled state, open tab, and delete (with explicit confirmation warning about Firefox cookie/tab removal).
  - Live synchronization with native Firefox `contextualIdentities` events (`onCreated`, `onUpdated`, `onRemoved`) so containers created, modified, or deleted outside PwnTab stay in sync.
  - Graceful fallback UI when `privacy.userContext.enabled` is disabled in Firefox.
- **Global Settings:** Light/dark/system theme, schema `v4` status, **Reset global preferences** (preserves container rules and proxy configs), and active permission overview.

## Architecture

```text
pwntab/
├── assets/
│   ├── icons/pwntab.svg          # Source brand SVG icon
│   └── styles/                   # CSS cascade layers, theme tokens, base styles
├── components/
│   ├── layout/AppHeader.tsx      # Shared PwnTab header
│   └── ui/                       # Reusable UI primitives (Badge, Button, Card, Notice, cx)
├── entrypoints/
│   ├── background.ts             # Event-driven lifecycle & native container sync
│   ├── popup/                    # Toolbar container selector popup
│   └── options/                  # Full-tab Containers & Global Settings workspace
├── features/
│   ├── containers/               # ContainerIcon, ContainerForm, ContainersWorkspace, useContainers
│   └── settings/                 # AppearanceSettings and useConfig
├── lib/
│   ├── browser/                  # Firefox-only adapters (contextualIdentities, tabs, storage, runtime, theme)
│   ├── domain/                   # Browser-/UI-independent domain types and pure reconciliation logic
│   ├── services/                 # Application services (config & container orchestration)
│   ├── storage/                  # Versioned config repository and deterministic v1 -> v2 migration
│   ├── validation/               # Zod schemas for configs and container inputs
│   ├── constants.ts
│   ├── errors.ts
│   └── logger.ts
├── public/icons/                 # Rasterized PNG icons (16/32/48/96/128)
└── tests/
    ├── unit/                     # Vitest unit & integration tests
    └── e2e/                      # Playwright Firefox load + live contextualIdentities E2E test
```

## Configuration & Storage

- **Storage API:** `browser.storage.local`
- **Primary key:** `pwntab.config` (schema `v4`, deterministically migrated `v1` → `v2` → `v3` → `v4`)
- **Independent proxy keys:** `pwntab.proxy.global` (`v1`) and `pwntab.proxy.containers` (`v1`)
- **Container identity rule:** Firefox remains the source of truth for native container identity (`name`, `color`, `icon`, `cookieStoreId`). PwnTab stores only its own metadata (`id`, `firefoxCookieStoreId`, `note`, `enabled`, `sendBurpHeaders`, `headers`, `matchReplaceRules`, `securityHeaders`, `createdAt`, `updatedAt`).

## PostMessage Logger

- Uses a runtime-registered WXT content script (`entrypoints/postmessage.content/index.ts`, `registration: 'runtime'`) running in Firefox's **`ISOLATED`** world (`runAt: 'document_start'`).
- **Disabled by default**: nothing is injected into pages until the user explicitly clicks **Enable Capture**.
- Captures message `origin`, `destinationOrigin`, sanitized `destinationUrl`, `sourceRelation` (`self`, `parent`, `top`, `opener`, `child-or-other`, `null`, `inaccessible`), `isTopFrame`, `dataType`, bounded `payloadPreview` (with circular-reference protection), `payloadTruncated`, and `timestamp`.
- Stored locally in a bounded ring buffer (`pwntab.postmessage.logs`, configurable 10–1000 entries, 256–16384 chars/payload) with dropped-entry counter, filtering, clear confirmation, and JSON export.
- Strict sender isolation in `lib/services/message-router.ts`: content scripts may only send validated `pwntab:postmessage:capture` messages and cannot invoke privileged control or toolbox operations.

## JS Toolbox

- Uses Firefox MV3 `browser.scripting.executeScript({ target, world, func, args })` with **static, self-contained functions** (never `eval`, `new Function`, or remote executable code).
- Supports explicit **Execution World** selection (`ISOLATED` content-script world vs `MAIN` page world) and **Frame Scope** (`top frame only` vs `all frames`) with mandatory **user confirmation** before every execution.
- Restricted origins (`about:`, `moz-extension:`, `file:`, `addons.mozilla.org`, `accounts.firefox.com`, etc.) are flagged and blocked before execution.
- Never executes scripts automatically on page load.
- Built-in actions: Page Context Snapshot, Forms & Hidden Inputs (values masked by default), Links/Scripts/Endpoints, Web Storage Key Inventory (key names & lengths only), PostMessage & Frame Surface, Window Globals Search (`MAIN`), DOM Selector Query, Send Test `window.postMessage` (`MAIN`, mutating), and Highlight Hidden/Disabled Inputs (`ISOLATED`, mutating).

## Known Limitations

- Config Import/Export is not implemented yet.
- Firefox `userScripts.execute()` is not available on PwnTab's declared minimum version (`140.0`; requires Firefox `153+`), so JS Toolbox deliberately executes curated static functions via `browser.scripting.executeScript`.
- Tabs already open before enabling PostMessage capture must be reloaded to attach the listener.
- Proxy credentials (if entered) are stored unencrypted in Firefox's local `browser.storage.local`. They are masked in the UI and never logged.
- Returning `{ type: 'direct' }` from `browser.proxy.onRequest` does not override a manual proxy forced in Firefox's global Network Settings.
- To proxy `localhost` / `127.0.0.1` in Firefox, enable `network.proxy.allow_hijacking_localhost` in `about:config` (Firefox blocks localhost proxying by default).
- Request/response/proxy interception is scoped to `http://*/*` and `https://*/*`. Request bodies, WebSocket handshakes (`ws://`/`wss://`), browser internal pages, and Firefox-restricted origins (e.g. `addons.mozilla.org`, `accounts.firefox.com`) cannot be intercepted.
- Firefox enforces browser-level restrictions on modifying certain forbidden headers.
- Verified on Playwright Firefox 162.0.1: `browser.webRequest.onHeadersReceived` successfully strips `X-Content-Type-Options` per container, while `Content-Security-Policy` and `X-Frame-Options` remained unchanged in that build even when omitted or blanked in `responseHeaders`. Verify against your target Firefox channel before relying on CSP/X-Frame-Options stripping.
- Verified on Playwright Firefox 162: `browser.contextualIdentities.update(..., { color: 'turquoise' })` may return `color: 'cyan'` from Firefox internally; PwnTab maps `'cyan'` back to `'turquoise'` when normalizing native identities.
- Container deletion permanently deletes that container's cookies and open tabs inside Firefox (PwnTab requires explicit confirmation before deleting).
- `browser_specific_settings.gecko.id` (`pwntab@pwntab.local`) is a local development ID and should be finalized before AMO distribution.
- `web-ext lint` warns on upstream `zod` (`new Function` capability check) and `preact` internals, as well as Firefox for Android `142+` minimum version for `data_collection_permissions` (PwnTab targets Firefox Desktop `140+`).
