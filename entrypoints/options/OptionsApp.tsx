import { useMemo, useState } from 'preact/hooks';
import { AppHeader } from '../../components/layout/AppHeader';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { cx } from '../../components/ui/cx';
import { Notice } from '../../components/ui/Notice';
import { GlobalBurpSettings } from '../../features/burp/components/GlobalBurpSettings';
import { useProxySettings } from '../../features/burp/hooks/useProxySettings';
import { ContainersWorkspace } from '../../features/containers/components/ContainersWorkspace';
import { useContainers } from '../../features/containers/hooks/useContainers';
import { PostMessageLogger } from '../../features/postmessage/components/PostMessageLogger';
import { GlobalSecurityHeadersEditor } from '../../features/security-headers/components/SecurityHeadersEditor';
import { AppearanceSettings } from '../../features/settings/components/AppearanceSettings';
import { useConfig } from '../../features/settings/hooks/useConfig';
import { JsToolbox } from '../../features/toolbox/components/JsToolbox';
import { getExtensionVersion } from '../../lib/browser/runtime';
import { APP_TAGLINE, MIN_FIREFOX_VERSION } from '../../lib/constants';
import { createDefaultBurpHeaderConfig } from '../../lib/domain/burp';
import { createDefaultGlobalSecurityHeadersConfig } from '../../lib/domain/security-headers';
import styles from './OptionsApp.module.css';

type OptionsTab = 'containers' | 'burp' | 'security' | 'postmessage' | 'toolbox' | 'settings';

const ROADMAP_ITEMS = [
  { label: 'Container Management', done: true },
  { label: 'Custom Request Headers', done: true },
  { label: 'Match & Replace Rules', done: true },
  { label: 'Burp Proxy Integration', done: true },
  { label: 'Security Header Remover', done: true },
  { label: 'PostMessage Logger', done: true },
  { label: 'JS Toolbox', done: true },
  { label: 'Config Import / Export', done: false },
] as const;

function formatTimestamp(ms: number | undefined): string {
  if (ms === undefined) {
    return '—';
  }
  return new Date(ms).toLocaleString();
}

export function OptionsApp() {
  const initialRoute = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const createParam = params.get('action') === 'new';
    const tab: OptionsTab =
      tabParam === 'settings' ||
      tabParam === 'burp' ||
      tabParam === 'security' ||
      tabParam === 'postmessage' ||
      tabParam === 'toolbox'
        ? tabParam
        : 'containers';
    return {
      tab,
      createMode: createParam,
    };
  }, []);

  const [activeTab, setActiveTab] = useState<OptionsTab>(initialRoute.tab);
  const [confirmingReset, setConfirmingReset] = useState(false);

  const {
    config,
    status,
    warning,
    error,
    saving,
    systemTheme,
    setTheme,
    updateBurpConfig,
    updateSecurityHeaders,
    resetConfig,
  } = useConfig();

  const proxySettings = useProxySettings();
  const { containers } = useContainers();

  const version = getExtensionVersion();

  const burpConfig = config?.burp ?? createDefaultBurpHeaderConfig();
  const securityHeadersConfig =
    config?.securityHeaders ?? createDefaultGlobalSecurityHeadersConfig();
  const activeGlobalSecHeaders = securityHeadersConfig.enabled
    ? securityHeadersConfig.headers.filter((rule) => rule.enabled).length
    : 0;

  const handleConfirmReset = (): void => {
    void resetConfig().then(() => {
      setConfirmingReset(false);
    });
  };

  return (
    <div class={styles.page}>
      <AppHeader
        version={version}
        subtitle={APP_TAGLINE}
        large
        rightSlot={
          <Badge tone="accent" showDot>
            v{version}
          </Badge>
        }
      />

      <nav class={styles.tabs} aria-label="Workspace sections">
        <button
          type="button"
          class={cx(styles.tab, activeTab === 'containers' && styles.tabActive)}
          aria-current={activeTab === 'containers' ? 'page' : undefined}
          onClick={() => {
            setActiveTab('containers');
          }}
        >
          Containers
        </button>
        <button
          type="button"
          class={cx(styles.tab, activeTab === 'burp' && styles.tabActive)}
          aria-current={activeTab === 'burp' ? 'page' : undefined}
          onClick={() => {
            setActiveTab('burp');
          }}
        >
          Burp &amp; Proxy
        </button>
        <button
          type="button"
          class={cx(styles.tab, activeTab === 'security' && styles.tabActive)}
          aria-current={activeTab === 'security' ? 'page' : undefined}
          onClick={() => {
            setActiveTab('security');
          }}
        >
          Security Headers
        </button>
        <button
          type="button"
          class={cx(styles.tab, activeTab === 'postmessage' && styles.tabActive)}
          aria-current={activeTab === 'postmessage' ? 'page' : undefined}
          onClick={() => {
            setActiveTab('postmessage');
          }}
        >
          PostMessage
        </button>
        <button
          type="button"
          class={cx(styles.tab, activeTab === 'toolbox' && styles.tabActive)}
          aria-current={activeTab === 'toolbox' ? 'page' : undefined}
          onClick={() => {
            setActiveTab('toolbox');
          }}
        >
          JS Toolbox
        </button>
        <button
          type="button"
          class={cx(styles.tab, activeTab === 'settings' && styles.tabActive)}
          aria-current={activeTab === 'settings' ? 'page' : undefined}
          onClick={() => {
            setActiveTab('settings');
          }}
        >
          Global Settings
        </button>
      </nav>

      <main class={styles.stack}>
        {activeTab === 'containers' ? (
          <ContainersWorkspace
            initialCreateMode={initialRoute.createMode}
            globalSecurityHeaders={securityHeadersConfig}
          />
        ) : activeTab === 'burp' ? (
          <GlobalBurpSettings
            globalProxy={proxySettings.globalProxy}
            conflictStatus={proxySettings.conflictStatus}
            proxySaving={proxySettings.saving}
            proxyWarning={proxySettings.warning}
            proxyError={proxySettings.error}
            onSaveGlobalProxy={proxySettings.saveGlobalProxy}
            onResetGlobalProxy={proxySettings.resetGlobalProxy}
            onRefreshConflicts={proxySettings.refreshConflicts}
            burpConfig={burpConfig}
            burpSaving={saving}
            onSaveBurpConfig={updateBurpConfig}
          />
        ) : activeTab === 'security' ? (
          <>
            {warning !== null ? <Notice tone="warning">{warning}</Notice> : null}
            {error !== null ? <Notice tone="danger">{error}</Notice> : null}
            <Card
              title="Global Security Header Remover"
              description="Selective removal of HTTP response security headers for authorized web security testing. Disabled by default."
              headerAction={
                <Badge tone={activeGlobalSecHeaders > 0 ? 'warning' : 'neutral'} showDot>
                  {activeGlobalSecHeaders > 0
                    ? `${String(activeGlobalSecHeaders)} stripped globally`
                    : securityHeadersConfig.enabled
                      ? 'On (0 selected)'
                      : 'Disabled'}
                </Badge>
              }
            >
              <GlobalSecurityHeadersEditor
                config={securityHeadersConfig}
                saving={saving || config === null}
                onSave={updateSecurityHeaders}
              />
            </Card>
          </>
        ) : activeTab === 'postmessage' ? (
          <PostMessageLogger containers={containers} />
        ) : activeTab === 'toolbox' ? (
          <JsToolbox containers={containers} />
        ) : (
          <>
            {warning !== null ? <Notice tone="warning">{warning}</Notice> : null}
            {error !== null ? <Notice tone="danger">{error}</Notice> : null}

            <Card
              title="Appearance"
              description="Global theme applied across PwnTab popup and settings surfaces."
            >
              <AppearanceSettings
                theme={config?.preferences.theme ?? 'system'}
                systemTheme={systemTheme}
                disabled={saving || config === null}
                name="options-theme"
                onChange={(nextTheme) => {
                  void setTheme(nextTheme);
                }}
              />
            </Card>

            <Card
              title="Local storage"
              description="All PwnTab settings and container rules stay locally on this device."
              headerAction={<Badge tone="neutral">{status}</Badge>}
            >
              <dl class={styles.details}>
                <div class={styles.detailRow}>
                  <dt class={styles.detailLabel}>Tracked Containers</dt>
                  <dd class={cx(styles.detailValue, styles.mono)}>
                    {config?.containers.length ?? 0}
                  </dd>
                </div>
                <div class={styles.detailRow}>
                  <dt class={styles.detailLabel}>Last Updated</dt>
                  <dd class={styles.detailValue}>{formatTimestamp(config?.updatedAt)}</dd>
                </div>
              </dl>

              {confirmingReset ? (
                <div class={styles.actions}>
                  <span class={styles.bodyText}>
                    Reset global preferences, Burp header toggles, and global security header
                    removal to defaults? Container rules and proxy configs are kept.
                  </span>
                  <Button variant="danger" disabled={saving} onClick={handleConfirmReset}>
                    Confirm reset
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={saving}
                    onClick={() => {
                      setConfirmingReset(false);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              ) : (
                <div class={styles.actions}>
                  <Button
                    variant="secondary"
                    disabled={saving || config === null}
                    onClick={() => {
                      setConfirmingReset(true);
                    }}
                  >
                    Reset global preferences
                  </Button>
                </div>
              )}
            </Card>

            <Card
              title="About PwnTab"
              description="Local-first Firefox extension for isolated container identities and authorized web security testing."
              headerAction={<Badge tone="success">Local-first</Badge>}
            >
              <dl class={styles.details}>
                <div class={styles.detailRow}>
                  <dt class={styles.detailLabel}>Version</dt>
                  <dd class={cx(styles.detailValue, styles.mono)}>{version}</dd>
                </div>
                <div class={styles.detailRow}>
                  <dt class={styles.detailLabel}>Minimum Firefox</dt>
                  <dd class={cx(styles.detailValue, styles.mono)}>{MIN_FIREFOX_VERSION}+</dd>
                </div>
                <div class={styles.detailRow}>
                  <dt class={styles.detailLabel}>Site Access</dt>
                  <dd class={styles.detailValue}>HTTP &amp; HTTPS websites only</dd>
                </div>
                <div class={styles.detailRow}>
                  <dt class={styles.detailLabel}>Data Collection</dt>
                  <dd class={styles.detailValue}>None (all data stays on this device)</dd>
                </div>
              </dl>
            </Card>

            <Card
              title="Feature status"
              description="Overview of features included in this version."
            >
              <ul class={styles.roadmapGrid}>
                {ROADMAP_ITEMS.map((item) => (
                  <li key={item.label} class={styles.roadmapItem}>
                    <span>{item.label}</span>
                    <Badge tone={item.done ? 'success' : 'neutral'}>
                      {item.done ? 'Active' : 'Planned'}
                    </Badge>
                  </li>
                ))}
              </ul>
            </Card>
          </>
        )}
      </main>
    </div>
  );
}
