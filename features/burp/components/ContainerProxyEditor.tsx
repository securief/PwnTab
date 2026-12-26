import { useEffect, useState } from 'preact/hooks';
import { Button } from '../../../components/ui/Button';
import { cx } from '../../../components/ui/cx';
import { Notice } from '../../../components/ui/Notice';
import {
  CONTAINER_PROXY_MODES,
  CONTAINER_PROXY_MODE_LABELS,
  createDefaultProxyEndpoint,
  formatProxyEndpointSummary,
  type ContainerProxyEntry,
  type ContainerProxyMode,
  type GlobalProxyConfig,
  type ProxyConflictStatus,
} from '../../../lib/domain/proxy';
import { validateContainerProxyEntry } from '../../../lib/validation/proxy-schema';
import {
  ProxyEndpointFields,
  draftToEndpointCandidate,
  endpointToDraft,
  type ProxyEndpointDraft,
} from './ProxyEndpointFields';
import styles from './BurpSettings.module.css';

type ContainerProxyEditorProps = {
  cookieStoreId: string;
  containerEnabled: boolean;
  entry: ContainerProxyEntry | undefined;
  globalProxy: GlobalProxyConfig;
  conflictStatus: ProxyConflictStatus | null;
  saving?: boolean;
  onSaveEntry: (entry: ContainerProxyEntry) => Promise<void>;
  onResetToInherit: (cookieStoreId: string) => Promise<void>;
};

export function ContainerProxyEditor({
  cookieStoreId,
  containerEnabled,
  entry,
  globalProxy,
  conflictStatus,
  saving = false,
  onSaveEntry,
  onResetToInherit,
}: ContainerProxyEditorProps) {
  const [mode, setMode] = useState<ContainerProxyMode>(entry?.mode ?? 'inherit');
  const [customEnabled, setCustomEnabled] = useState(entry?.enabled ?? true);
  const [endpointDraft, setEndpointDraft] = useState<ProxyEndpointDraft>(() =>
    endpointToDraft(entry?.proxy ?? createDefaultProxyEndpoint(), entry?.bypassList ?? []),
  );
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setMode(entry?.mode ?? 'inherit');
    setCustomEnabled(entry?.enabled ?? true);
    setEndpointDraft(
      endpointToDraft(entry?.proxy ?? createDefaultProxyEndpoint(), entry?.bypassList ?? []),
    );
    setFieldErrors({});
  }, [cookieStoreId, entry]);

  const mapErrors = (rawErrors: Record<string, string>): Record<string, string> => {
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

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    setFeedback(null);

    if (mode === 'inherit') {
      setFieldErrors({});
      void onResetToInherit(cookieStoreId)
        .then(() => {
          setFeedback('Container now inherits the global proxy configuration.');
        })
        .catch(() => undefined);
      return;
    }

    if (mode === 'direct') {
      setFieldErrors({});
      const candidate: ContainerProxyEntry = {
        firefoxCookieStoreId: cookieStoreId,
        mode: 'direct',
        enabled: true,
        bypassList: [],
        updatedAt: Date.now(),
      };
      void onSaveEntry(candidate)
        .then(() => {
          setFeedback('Container set to Direct (bypass proxy).');
        })
        .catch(() => undefined);
      return;
    }

    const { endpoint, bypassList } = draftToEndpointCandidate(endpointDraft);
    const validation = validateContainerProxyEntry({
      firefoxCookieStoreId: cookieStoreId,
      mode: 'custom',
      enabled: customEnabled,
      proxy: endpoint,
      bypassList,
      updatedAt: Date.now(),
    });
    if (!validation.ok) {
      setFieldErrors(mapErrors(validation.fieldErrors));
      return;
    }
    setFieldErrors({});
    void onSaveEntry(validation.data)
      .then(() => {
        setFeedback(
          validation.data.enabled && validation.data.proxy !== undefined
            ? `Saved custom proxy (${formatProxyEndpointSummary(validation.data.proxy)}).`
            : 'Saved custom proxy (disabled — falls back to Firefox default).',
        );
      })
      .catch(() => undefined);
  };

  return (
    <form class={styles.stack} onSubmit={handleSubmit} noValidate>
      {!containerEnabled && mode !== 'inherit' ? (
        <Notice tone="warning">
          This container is disabled in PwnTab. Enable it above for its proxy override to apply.
        </Notice>
      ) : null}

      {conflictStatus?.severity === 'warning' ? (
        <Notice tone="warning">
          <strong>{conflictStatus.summary}.</strong> {conflictStatus.details}
        </Notice>
      ) : null}

      <fieldset class={styles.fieldset}>
        <legend class={styles.legend}>Routing mode</legend>
        <div class={styles.modeGroup}>
          {CONTAINER_PROXY_MODES.map((option) => (
            <label
              key={option}
              class={cx(styles.modeOption, mode === option && styles.modeOptionActive)}
            >
              <input
                type="radio"
                name={`proxy-mode-${cookieStoreId}`}
                value={option}
                checked={mode === option}
                disabled={saving}
                onChange={() => {
                  setMode(option);
                  setFeedback(null);
                  setFieldErrors({});
                }}
              />
              <span>{CONTAINER_PROXY_MODE_LABELS[option]}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {mode === 'inherit' ? (
        <p class={styles.helper}>
          {globalProxy.enabled
            ? `Uses the global proxy (${formatProxyEndpointSummary(globalProxy.proxy)}) and global bypass list.`
            : 'Global proxy is currently disabled, so requests use Firefox default network settings.'}
        </p>
      ) : null}

      {mode === 'direct' ? (
        <p class={styles.helper}>
          Bypasses PwnTab&apos;s global proxy for this container. Note: a manual proxy forced in
          Firefox Network Settings may still apply.
        </p>
      ) : null}

      {mode === 'custom' ? (
        <>
          <label class={styles.toggleRow}>
            <input
              type="checkbox"
              class={styles.checkbox}
              checked={customEnabled}
              disabled={saving}
              onChange={(event) => {
                setCustomEnabled(event.currentTarget.checked);
              }}
            />
            <span class={styles.toggleBody}>
              <span class={styles.toggleTitle}>Enable custom proxy for this container</span>
              <span class={styles.helper}>
                When disabled, this container falls back to Firefox default proxy behavior without
                losing your saved host/port settings.
              </span>
            </span>
          </label>

          <ProxyEndpointFields
            idPrefix={`container-proxy-${cookieStoreId}`}
            draft={endpointDraft}
            fieldErrors={fieldErrors}
            disabled={saving}
            onChange={setEndpointDraft}
          />
        </>
      ) : null}

      {feedback !== null ? (
        <p role="status" class={styles.statusText}>
          {feedback}
        </p>
      ) : null}

      <div class={styles.actions}>
        <Button type="submit" variant="primary" disabled={saving}>
          {saving ? 'Saving...' : 'Save proxy routing'}
        </Button>
      </div>
    </form>
  );
}
