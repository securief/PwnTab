import { useMemo, useState } from 'preact/hooks';
import { AppHeader } from '../../components/layout/AppHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Notice } from '../../components/ui/Notice';
import { useProxySettings } from '../../features/burp/hooks/useProxySettings';
import { ContainerIcon } from '../../features/containers/components/ContainerIcon';
import { useContainers } from '../../features/containers/hooks/useContainers';
import { useHostPermissions } from '../../features/request-rules/hooks/useHostPermissions';
import { useConfig } from '../../features/settings/hooks/useConfig';
import { getExtensionVersion } from '../../lib/browser/runtime';
import { CONTAINER_COLOR_LABELS, filterContainers } from '../../lib/domain/container';
import {
  formatProxyEndpointSummary,
  isValidProxyHost,
  isValidProxyPort,
} from '../../lib/domain/proxy';
import {
  createDefaultGlobalSecurityHeadersConfig,
  getActiveSecurityHeaderNames,
} from '../../lib/domain/security-headers';
import styles from './PopupApp.module.css';

export function PopupApp() {
  // Ensures stored light/dark preference applies immediately to the popup document.
  const { config } = useConfig();

  const { containers, loading, available, warning, error, openContainerTab, openManager } =
    useContainers();
  const {
    globalProxy,
    containerStore: proxyStore,
    conflictStatus,
    loading: proxyLoading,
    error: proxyError,
    setGlobalProxyEnabled,
  } = useProxySettings();
  const {
    granted: hostAccessGranted,
    requesting: requestingHostAccess,
    requestAccess,
  } = useHostPermissions();
  const [search, setSearch] = useState('');
  const version = getExtensionVersion();

  const filtered = useMemo(() => filterContainers(containers, search), [containers, search]);
  const globalSecHeaders = config?.securityHeaders ?? createDefaultGlobalSecurityHeadersConfig();
  const globalSecActive =
    globalSecHeaders.enabled && globalSecHeaders.headers.some((rule) => rule.enabled);
  const hasConfiguredProxy =
    isValidProxyHost(globalProxy.proxy.host.trim()) && isValidProxyPort(globalProxy.proxy.port);
  const proxySubtitle = globalProxy.enabled
    ? hasConfiguredProxy
      ? formatProxyEndpointSummary(globalProxy.proxy)
      : 'Endpoint not configured'
    : 'PwnTab only · Inherit connects direct';

  const handleOpenTab = (cookieStoreId: string): void => {
    void openContainerTab(cookieStoreId)
      .then(() => {
        window.close();
      })
      .catch(() => undefined);
  };

  const handleOpenManager = (target?: { create?: boolean }): void => {
    void openManager(target)
      .then(() => {
        window.close();
      })
      .catch(() => undefined);
  };

  return (
    <div class={styles.shell}>
      <AppHeader
        version={version}
        subtitle="Open a tab in a container"
        rightSlot={
          <div class={styles.headerActions}>
            {globalProxy.enabled ? (
              <Badge tone="accent" showDot>
                Proxy
              </Badge>
            ) : null}
            {globalSecActive ? (
              <Badge tone="warning" showDot>
                Sec-Off
              </Badge>
            ) : null}
            <Badge tone={available ? 'accent' : 'warning'}>{containers.length}</Badge>
          </div>
        }
      />

      {hostAccessGranted === false ? (
        <Notice tone="warning">
          <span>Site access required for request/response rules.</span>{' '}
          <Button
            variant="primary"
            disabled={requestingHostAccess}
            onClick={() => {
              void requestAccess();
            }}
          >
            {requestingHostAccess ? 'Requesting...' : 'Grant access'}
          </Button>
        </Notice>
      ) : null}
      {conflictStatus?.severity === 'warning' ? (
        <Notice tone="warning">{conflictStatus.summary}</Notice>
      ) : null}
      {warning !== null ? <Notice tone="warning">{warning}</Notice> : null}
      {proxyError !== null ? <Notice tone="danger">{proxyError}</Notice> : null}
      {error !== null ? <Notice tone="danger">{error}</Notice> : null}

      <section class={styles.proxyBar} aria-label="PwnTab global proxy control">
        <div class={styles.proxyInfo}>
          <div class={styles.proxyTitleRow}>
            <span class={styles.proxyTitle}>Global Proxy</span>
            <Badge tone={globalProxy.enabled ? 'accent' : 'neutral'} showDot={globalProxy.enabled}>
              {globalProxy.enabled ? 'Enabled' : 'Disabled'}
            </Badge>
          </div>
          <span class={styles.proxyMeta} title={proxySubtitle}>
            {proxySubtitle}
          </span>
        </div>
        <label class={styles.switchLabel}>
          <input
            type="checkbox"
            role="switch"
            class={styles.switchInput}
            checked={globalProxy.enabled}
            aria-checked={globalProxy.enabled}
            aria-label="Toggle PwnTab Global Proxy"
            disabled={proxyLoading}
            onChange={(event) => {
              void setGlobalProxyEnabled(event.currentTarget.checked);
            }}
          />
          <span class={styles.switchTrack} aria-hidden="true">
            <span class={styles.switchThumb} />
          </span>
        </label>
      </section>

      {available && containers.length >= 5 ? (
        <input
          type="search"
          class={styles.searchInput}
          placeholder="Filter containers..."
          aria-label="Filter containers"
          value={search}
          onInput={(event) => {
            setSearch(event.currentTarget.value);
          }}
        />
      ) : null}

      <main>
        {!available ? (
          <div class={styles.emptyState}>
            <p>Firefox Containers are disabled in this profile.</p>
            <Button
              variant="secondary"
              onClick={() => {
                handleOpenManager();
              }}
            >
              Open Manager
            </Button>
          </div>
        ) : loading ? (
          <div class={styles.emptyState}>Loading Firefox containers...</div>
        ) : filtered.length === 0 ? (
          <div class={styles.emptyState}>
            <p>
              {containers.length === 0
                ? 'No Firefox containers found yet.'
                : 'No containers match your filter.'}
            </p>
            {containers.length === 0 ? (
              <Button
                variant="primary"
                onClick={() => {
                  handleOpenManager({ create: true });
                }}
              >
                Create Container
              </Button>
            ) : null}
          </div>
        ) : (
          <ul class={styles.list} aria-label="Available containers">
            {filtered.map((container) => {
              const proxyEntry = proxyStore.entries[container.firefoxCookieStoreId];
              const proxyBadge = (() => {
                if (!container.enabled) {
                  return null;
                }
                if (proxyEntry?.mode === 'direct') {
                  return { tone: 'neutral' as const, label: 'Direct' };
                }
                if (proxyEntry?.mode === 'custom' && proxyEntry.enabled && proxyEntry.proxy) {
                  return { tone: 'accent' as const, label: proxyEntry.proxy.type.toUpperCase() };
                }
                return null;
              })();
              const strippedCount = getActiveSecurityHeaderNames(
                globalSecHeaders,
                container.securityHeaders,
                container.enabled,
              ).length;
              const activeRules =
                container.headers.filter((rule) => rule.enabled).length +
                container.matchReplaceRules.filter((rule) => rule.enabled).length;

              return (
                <li
                  key={container.id}
                  class={styles.row}
                  style={{ borderInlineStartColor: container.colorCode }}
                >
                  <button
                    type="button"
                    class={styles.openButton}
                    title={`Open new tab in ${container.name}`}
                    onClick={() => {
                      handleOpenTab(container.firefoxCookieStoreId);
                    }}
                  >
                    <span class={styles.iconBox}>
                      <ContainerIcon icon={container.icon} color={container.colorCode} size={16} />
                    </span>
                    <span class={styles.rowText}>
                      <span class={styles.rowTitleLine}>
                        <span class={styles.rowName}>{container.name}</span>
                        {!container.enabled ? (
                          <Badge tone="warning">Off</Badge>
                        ) : (
                          <>
                            {proxyBadge !== null ? (
                              <Badge tone={proxyBadge.tone}>{proxyBadge.label}</Badge>
                            ) : null}
                            {strippedCount > 0 ? (
                              <Badge tone="warning">-{String(strippedCount)} hdr</Badge>
                            ) : null}
                            {activeRules > 0 ? (
                              <Badge tone="accent">
                                {activeRules} rule{activeRules === 1 ? '' : 's'}
                              </Badge>
                            ) : null}
                          </>
                        )}
                      </span>
                      <span class={styles.rowMeta}>
                        {container.note.trim().length > 0
                          ? `${container.note.trim()} · ${CONTAINER_COLOR_LABELS[container.color]}`
                          : CONTAINER_COLOR_LABELS[container.color]}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </main>

      <footer class={styles.footer}>
        <Button
          variant="primary"
          onClick={() => {
            handleOpenManager({ create: true });
          }}
        >
          + New Container
        </Button>
        <Button
          variant="secondary"
          onClick={() => {
            handleOpenManager();
          }}
        >
          Manage
        </Button>
      </footer>
    </div>
  );
}
