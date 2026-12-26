import { useEffect, useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Notice } from '../../../components/ui/Notice';
import {
  DEFAULT_BURP_COLOR_HEADER,
  DEFAULT_BURP_NAME_HEADER,
  DEFAULT_BURP_NOTE_HEADER,
  type BurpHeaderConfig,
} from '../../../lib/domain/burp';
import {
  formatProxyEndpointSummary,
  type GlobalProxyConfig,
  type ProxyConflictStatus,
} from '../../../lib/domain/proxy';
import { validateBurpHeaderConfig } from '../../../lib/validation/config-schema';
import { validateGlobalProxyConfig } from '../../../lib/validation/proxy-schema';
import {
  ProxyEndpointFields,
  draftToEndpointCandidate,
  endpointToDraft,
  type ProxyEndpointDraft,
} from './ProxyEndpointFields';
import styles from './BurpSettings.module.css';

type GlobalBurpSettingsProps = {
  globalProxy: GlobalProxyConfig;
  conflictStatus: ProxyConflictStatus | null;
  proxySaving: boolean;
  proxyWarning: string | null;
  proxyError: string | null;
  onSaveGlobalProxy: (next: GlobalProxyConfig) => Promise<void>;
  onResetGlobalProxy: () => Promise<void>;
  onRefreshConflicts: () => Promise<void>;
  burpConfig: BurpHeaderConfig;
  burpSaving: boolean;
  onSaveBurpConfig: (next: BurpHeaderConfig) => Promise<void>;
};

export function GlobalBurpSettings({
  globalProxy,
  conflictStatus,
  proxySaving,
  proxyWarning,
  proxyError,
  onSaveGlobalProxy,
  onResetGlobalProxy,
  onRefreshConflicts,
  burpConfig,
  burpSaving,
  onSaveBurpConfig,
}: GlobalBurpSettingsProps) {
  const [proxyEnabled, setProxyEnabled] = useState(globalProxy.enabled);
  const [endpointDraft, setEndpointDraft] = useState<ProxyEndpointDraft>(() =>
    endpointToDraft(globalProxy.proxy, globalProxy.bypassList),
  );
  const [proxyFieldErrors, setProxyFieldErrors] = useState<Record<string, string>>({});
  const [proxyFeedback, setProxyFeedback] = useState<string | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const [burpDraft, setBurpDraft] = useState<BurpHeaderConfig>(burpConfig);
  const [burpFieldErrors, setBurpFieldErrors] = useState<Record<string, string>>({});
  const [burpFeedback, setBurpFeedback] = useState<string | null>(null);

  useEffect(() => {
    setProxyEnabled(globalProxy.enabled);
    setEndpointDraft(endpointToDraft(globalProxy.proxy, globalProxy.bypassList));
  }, [globalProxy]);

  useEffect(() => {
    setBurpDraft(burpConfig);
  }, [burpConfig]);

  const mapProxyFieldErrors = (rawErrors: Record<string, string>): Record<string, string> => {
    const mapped: Record<string, string> = {};
    for (const [key, value] of Object.entries(rawErrors)) {
      if (key.startsWith('proxy.')) {
        mapped[key.slice('proxy.'.length)] = value;
      } else if (key.startsWith('bypassList.')) {
        mapped.bypassList = value;
      } else {
        mapped[key] = value;
      }
    }
    return mapped;
  };

  const handleSaveProxy = (event: SubmitEvent): void => {
    event.preventDefault();
    setProxyFeedback(null);
    const { endpoint, bypassList } = draftToEndpointCandidate(endpointDraft);
    const candidate = {
      schemaVersion: 1,
      enabled: proxyEnabled,
      proxy: endpoint,
      bypassList,
      unscopedRequestBehavior: 'browser-default',
      updatedAt: Date.now(),
    };
    const validation = validateGlobalProxyConfig(candidate);
    if (!validation.ok) {
      setProxyFieldErrors(mapProxyFieldErrors(validation.fieldErrors));
      return;
    }
    setProxyFieldErrors({});
    void onSaveGlobalProxy(validation.data)
      .then(() => {
        setProxyFeedback(
          validation.data.enabled
            ? `Saved global proxy (${formatProxyEndpointSummary(validation.data.proxy)}).`
            : 'Saved global proxy settings (disabled).',
        );
      })
      .catch(() => undefined);
  };

  const handleToggleQuickProxy = (enabled: boolean): void => {
    setProxyFeedback(null);
    setProxyEnabled(enabled);
    const { endpoint, bypassList } = draftToEndpointCandidate(endpointDraft);
    const validation = validateGlobalProxyConfig({
      schemaVersion: 1,
      enabled,
      proxy: endpoint,
      bypassList,
      unscopedRequestBehavior: 'browser-default',
      updatedAt: Date.now(),
    });
    if (!validation.ok) {
      setProxyFieldErrors(mapProxyFieldErrors(validation.fieldErrors));
      return;
    }
    setProxyFieldErrors({});
    void onSaveGlobalProxy(validation.data)
      .then(() => {
        setProxyFeedback(enabled ? 'Global proxy enabled.' : 'Global proxy disabled.');
      })
      .catch(() => undefined);
  };

  const handleSaveBurp = (event: SubmitEvent): void => {
    event.preventDefault();
    setBurpFeedback(null);
    const validation = validateBurpHeaderConfig(burpDraft);
    if (!validation.ok) {
      setBurpFieldErrors(validation.fieldErrors);
      return;
    }
    setBurpFieldErrors({});
    void onSaveBurpConfig(validation.data)
      .then(() => {
        setBurpFeedback(
          validation.data.enabled
            ? 'Saved Burp identification headers (enabled).'
            : 'Saved Burp identification headers (disabled).',
        );
      })
      .catch(() => undefined);
  };

  const conflictBadgeTone =
    conflictStatus === null
      ? 'neutral'
      : conflictStatus.severity === 'warning'
        ? 'warning'
        : conflictStatus.severity === 'info'
          ? 'accent'
          : 'success';

  return (
    <div class={styles.stack}>
      {proxyWarning !== null ? <Notice tone="warning">{proxyWarning}</Notice> : null}
      {proxyError !== null ? <Notice tone="danger">{proxyError}</Notice> : null}

      <Card
        title="Proxy conflict check"
        description="Checks whether Firefox or another extension has proxy settings that could affect PwnTab routing. Your existing Firefox settings are never overwritten."
        headerAction={
          <Button
            variant="secondary"
            onClick={() => {
              void onRefreshConflicts();
            }}
          >
            Re-check
          </Button>
        }
      >
        {conflictStatus !== null ? (
          conflictStatus.severity === 'warning' ? (
            <Notice tone="warning">
              <div class={styles.conflictRow}>
                <div class={styles.conflictCopy}>
                  <strong>{conflictStatus.summary}</strong>
                  <span>{conflictStatus.details}</span>
                </div>
                <Badge tone={conflictBadgeTone} showDot>
                  {conflictStatus.proxyType ?? conflictStatus.kind}
                </Badge>
              </div>
            </Notice>
          ) : (
            <div class={styles.conflictRow}>
              <div class={styles.conflictCopy}>
                <strong>{conflictStatus.summary}</strong>
                <span class={styles.helper}>{conflictStatus.details}</span>
              </div>
              <Badge tone={conflictBadgeTone} showDot>
                {conflictStatus.proxyType ?? conflictStatus.kind}
              </Badge>
            </div>
          )
        ) : (
          <p class={styles.helper}>Checking Firefox proxy settings...</p>
        )}
      </Card>

      <Card
        title="Global Proxy Routing"
        description="Default proxy used by containers set to Inherit mode. Firefox background and non-container requests are always excluded."
        headerAction={
          <Badge tone={globalProxy.enabled ? 'accent' : 'neutral'} showDot>
            {globalProxy.enabled
              ? `Active · ${formatProxyEndpointSummary(globalProxy.proxy)}`
              : 'Disabled'}
          </Badge>
        }
      >
        <form class={styles.stack} onSubmit={handleSaveProxy} noValidate>
          <label class={styles.toggleRow}>
            <input
              type="checkbox"
              class={styles.checkbox}
              checked={proxyEnabled}
              disabled={proxySaving}
              onChange={(event) => {
                handleToggleQuickProxy(event.currentTarget.checked);
              }}
            />
            <span class={styles.toggleBody}>
              <span class={styles.toggleTitle}>Enable global proxy routing</span>
              <span class={styles.helper}>
                Routes HTTP/HTTPS traffic for containers in <strong>Inherit</strong> mode through
                the proxy below. Containers set to <strong>Custom</strong> or{' '}
                <strong>Direct</strong> keep their own setting.
              </span>
            </span>
          </label>

          <ProxyEndpointFields
            idPrefix="global-proxy"
            draft={endpointDraft}
            fieldErrors={proxyFieldErrors}
            disabled={proxySaving}
            onChange={setEndpointDraft}
          />

          {proxyFeedback !== null ? (
            <p role="status" class={styles.statusText}>
              {proxyFeedback}
            </p>
          ) : null}

          <div class={styles.actions}>
            <Button type="submit" variant="primary" disabled={proxySaving}>
              {proxySaving ? 'Saving...' : 'Save global proxy'}
            </Button>
            {confirmReset ? (
              <>
                <Button
                  variant="danger"
                  disabled={proxySaving}
                  onClick={() => {
                    void onResetGlobalProxy().then(() => {
                      setConfirmReset(false);
                      setProxyFeedback('Global proxy reset to disabled defaults.');
                    });
                  }}
                >
                  Confirm reset
                </Button>
                <Button
                  variant="secondary"
                  disabled={proxySaving}
                  onClick={() => {
                    setConfirmReset(false);
                  }}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                variant="secondary"
                disabled={proxySaving}
                onClick={() => {
                  setConfirmReset(true);
                }}
              >
                Reset global proxy
              </Button>
            )}
          </div>
        </form>
      </Card>

      <Card
        title="Burp Identification Headers"
        description="Optional opt-in request headers that identify which PwnTab container originated a request in Burp Suite Proxy history."
        headerAction={
          <Badge tone={burpConfig.enabled ? 'accent' : 'neutral'} showDot>
            {burpConfig.enabled ? 'Enabled' : 'Disabled'}
          </Badge>
        }
      >
        <form class={styles.stack} onSubmit={handleSaveBurp} noValidate>
          <Notice tone="warning">
            When enabled, these headers are sent to target servers as well as your proxy. Container
            names and notes may reveal testing context — leave disabled on untrusted targets or
            exclude sensitive containers individually.
          </Notice>

          <label class={styles.toggleRow}>
            <input
              type="checkbox"
              class={styles.checkbox}
              checked={burpDraft.enabled}
              disabled={burpSaving}
              onChange={(event) => {
                setBurpDraft((prev) => ({ ...prev, enabled: event.currentTarget.checked }));
              }}
            />
            <span class={styles.toggleBody}>
              <span class={styles.toggleTitle}>Enable Burp identification headers</span>
              <span class={styles.helper}>
                Applied after Match &amp; Replace and custom container header rules. Can be opted
                out per container.
              </span>
            </span>
          </label>

          <div class={styles.headerPair}>
            <label class={styles.toggleRow}>
              <input
                type="checkbox"
                class={styles.checkbox}
                checked={burpDraft.includeContainerName}
                disabled={burpSaving}
                onChange={(event) => {
                  setBurpDraft((prev) => ({
                    ...prev,
                    includeContainerName: event.currentTarget.checked,
                  }));
                }}
              />
              <span class={styles.toggleTitle}>Container name</span>
            </label>
            <div class={styles.field}>
              <input
                type="text"
                aria-label="Container name header"
                class={styles.input}
                placeholder={DEFAULT_BURP_NAME_HEADER}
                value={burpDraft.nameHeaderName}
                disabled={burpSaving}
                onInput={(event) => {
                  setBurpDraft((prev) => ({ ...prev, nameHeaderName: event.currentTarget.value }));
                }}
              />
              {burpFieldErrors.nameHeaderName !== undefined ? (
                <p role="alert" class={styles.errorText}>
                  {burpFieldErrors.nameHeaderName}
                </p>
              ) : null}
            </div>
          </div>

          <div class={styles.headerPair}>
            <label class={styles.toggleRow}>
              <input
                type="checkbox"
                class={styles.checkbox}
                checked={burpDraft.includeContainerColor}
                disabled={burpSaving}
                onChange={(event) => {
                  setBurpDraft((prev) => ({
                    ...prev,
                    includeContainerColor: event.currentTarget.checked,
                  }));
                }}
              />
              <span class={styles.toggleTitle}>Container color</span>
            </label>
            <div class={styles.field}>
              <input
                type="text"
                aria-label="Container color header"
                class={styles.input}
                placeholder={DEFAULT_BURP_COLOR_HEADER}
                value={burpDraft.colorHeaderName}
                disabled={burpSaving}
                onInput={(event) => {
                  setBurpDraft((prev) => ({
                    ...prev,
                    colorHeaderName: event.currentTarget.value,
                  }));
                }}
              />
              {burpFieldErrors.colorHeaderName !== undefined ? (
                <p role="alert" class={styles.errorText}>
                  {burpFieldErrors.colorHeaderName}
                </p>
              ) : null}
            </div>
          </div>

          <div class={styles.headerPair}>
            <label class={styles.toggleRow}>
              <input
                type="checkbox"
                class={styles.checkbox}
                checked={burpDraft.includeContainerNote}
                disabled={burpSaving}
                onChange={(event) => {
                  setBurpDraft((prev) => ({
                    ...prev,
                    includeContainerNote: event.currentTarget.checked,
                  }));
                }}
              />
              <span class={styles.toggleTitle}>Container note</span>
            </label>
            <div class={styles.field}>
              <input
                type="text"
                aria-label="Container note header"
                class={styles.input}
                placeholder={DEFAULT_BURP_NOTE_HEADER}
                value={burpDraft.noteHeaderName}
                disabled={burpSaving}
                onInput={(event) => {
                  setBurpDraft((prev) => ({ ...prev, noteHeaderName: event.currentTarget.value }));
                }}
              />
              {burpFieldErrors.noteHeaderName !== undefined ? (
                <p role="alert" class={styles.errorText}>
                  {burpFieldErrors.noteHeaderName}
                </p>
              ) : null}
            </div>
          </div>

          {burpFeedback !== null ? (
            <p role="status" class={styles.statusText}>
              {burpFeedback}
            </p>
          ) : null}

          <div class={styles.actions}>
            <Button type="submit" variant="primary" disabled={burpSaving}>
              {burpSaving ? 'Saving...' : 'Save Burp headers'}
            </Button>
          </div>
        </form>
      </Card>
    </div>
  );
}
