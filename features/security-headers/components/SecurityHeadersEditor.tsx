import { useEffect, useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { cx } from '../../../components/ui/cx';
import { Notice } from '../../../components/ui/Notice';
import { normalizeHeaderName } from '../../../lib/domain/request-policy';
import {
  CONTAINER_SECURITY_HEADERS_MODES,
  createPresetSecurityHeaderRules,
  getSecurityHeaderPreset,
  type ContainerSecurityHeadersConfig,
  type ContainerSecurityHeadersMode,
  type GlobalSecurityHeadersConfig,
  type SecurityHeaderRule,
} from '../../../lib/domain/security-headers';
import { validateSecurityHeaderRule } from '../../../lib/validation/config-schema';
import styles from './SecurityHeadersEditor.module.css';

const MODE_LABELS: Readonly<Record<ContainerSecurityHeadersMode, string>> = {
  inherit: 'Inherit global setting',
  custom: 'Custom per-container list',
  disabled: 'Disabled (keep all headers)',
};

function mergeWithPresets(existing: readonly SecurityHeaderRule[]): readonly SecurityHeaderRule[] {
  const presets = createPresetSecurityHeaderRules();
  const byName = new Map<string, SecurityHeaderRule>(
    existing.map((rule) => [normalizeHeaderName(rule.name), rule]),
  );
  const merged: SecurityHeaderRule[] = presets.map((preset) => {
    const found = byName.get(normalizeHeaderName(preset.name));
    byName.delete(normalizeHeaderName(preset.name));
    return found ?? preset;
  });
  for (const remaining of byName.values()) {
    merged.push(remaining);
  }
  return merged;
}

type SecurityHeaderListProps = {
  headers: readonly SecurityHeaderRule[];
  featureEnabled: boolean;
  saving: boolean;
  onChangeHeaders: (next: readonly SecurityHeaderRule[]) => void;
};

function SecurityHeaderList({
  headers,
  featureEnabled,
  saving,
  onChangeHeaders,
}: SecurityHeaderListProps) {
  const [customName, setCustomName] = useState('');
  const [customError, setCustomError] = useState<string | null>(null);

  const handleToggle = (id: string, enabled: boolean): void => {
    onChangeHeaders(headers.map((rule) => (rule.id === id ? { ...rule, enabled } : rule)));
  };

  const handleRemoveCustom = (id: string): void => {
    onChangeHeaders(headers.filter((rule) => rule.id !== id));
  };

  const handleAddCustom = (event: SubmitEvent): void => {
    event.preventDefault();
    const candidate = {
      id: `custom-${crypto.randomUUID()}`,
      name: customName,
      enabled: true,
      preset: false,
    };
    const validation = validateSecurityHeaderRule(candidate);
    if (!validation.ok) {
      setCustomError(validation.error);
      return;
    }
    const normalized = normalizeHeaderName(validation.data.name);
    if (headers.some((rule) => normalizeHeaderName(rule.name) === normalized)) {
      setCustomError(`"${validation.data.name}" is already in the list.`);
      return;
    }
    setCustomError(null);
    setCustomName('');
    onChangeHeaders([...headers, validation.data]);
  };

  return (
    <div class={styles.stack}>
      <ul class={styles.list} aria-label="Security response headers">
        {headers.map((rule) => {
          const preset = getSecurityHeaderPreset(rule.name);
          const activelyRemoving = featureEnabled && rule.enabled;
          return (
            <li key={rule.id} class={cx(styles.row, activelyRemoving && styles.rowActive)}>
              <div class={styles.rowLead}>
                <input
                  type="checkbox"
                  class={styles.checkbox}
                  checked={rule.enabled}
                  disabled={saving}
                  aria-label={`Remove response header ${rule.name}`}
                  onChange={(event) => {
                    handleToggle(rule.id, event.currentTarget.checked);
                  }}
                />
                <div class={styles.rowText}>
                  <div class={styles.rowTitle}>
                    <span class={styles.mono}>{rule.name}</span>
                    {activelyRemoving ? (
                      <Badge tone="warning">Stripped</Badge>
                    ) : rule.enabled ? (
                      <Badge tone="neutral">Queued (feature off)</Badge>
                    ) : null}
                    {preset?.severity === 'high' ? <Badge tone="danger">High impact</Badge> : null}
                    {!rule.preset ? <Badge tone="neutral">Custom</Badge> : null}
                  </div>
                  <span class={styles.helper}>
                    {preset !== undefined
                      ? preset.impact
                      : 'Custom response header removed case-insensitively when enabled.'}
                  </span>
                </div>
              </div>
              {!rule.preset ? (
                <button
                  type="button"
                  class={cx(styles.smallButton, styles.smallDanger)}
                  disabled={saving}
                  onClick={() => {
                    handleRemoveCustom(rule.id);
                  }}
                >
                  Remove
                </button>
              ) : null}
            </li>
          );
        })}
      </ul>

      <form class={styles.addForm} onSubmit={handleAddCustom} noValidate>
        <input
          type="text"
          class={styles.input}
          placeholder="Add custom response header (e.g. X-Custom-Policy)"
          aria-label="Custom response header name"
          value={customName}
          disabled={saving}
          onInput={(event) => {
            setCustomName(event.currentTarget.value);
            if (customError !== null) {
              setCustomError(null);
            }
          }}
        />
        <Button type="submit" variant="secondary" disabled={saving}>
          + Add header
        </Button>
      </form>
      {customError !== null ? (
        <p role="alert" class={styles.errorText}>
          {customError}
        </p>
      ) : null}
    </div>
  );
}

type GlobalSecurityHeadersEditorProps = {
  config: GlobalSecurityHeadersConfig;
  saving?: boolean;
  onSave: (next: GlobalSecurityHeadersConfig) => Promise<void>;
};

export function GlobalSecurityHeadersEditor({
  config,
  saving = false,
  onSave,
}: GlobalSecurityHeadersEditorProps) {
  const [feedback, setFeedback] = useState<string | null>(null);
  const headers = mergeWithPresets(config.headers);
  const activeCount = config.enabled ? headers.filter((rule) => rule.enabled).length : 0;

  const commit = (next: GlobalSecurityHeadersConfig, message: string): void => {
    setFeedback(null);
    void onSave(next)
      .then(() => {
        setFeedback(message);
      })
      .catch(() => undefined);
  };

  return (
    <div class={styles.stack}>
      <Notice tone={activeCount > 0 ? 'danger' : 'warning'}>
        <strong>Security Warning:</strong> Removing response security headers (such as CSP,
        X-Frame-Options, or HSTS) weakens browser protections against XSS, clickjacking, MIME
        sniffing, and downgrade attacks. <strong>This is NOT safe for normal browsing</strong> —
        keep it disabled globally or enable it only inside dedicated authorized testing containers.
      </Notice>

      <label class={styles.toggleRow}>
        <input
          type="checkbox"
          class={styles.checkbox}
          checked={config.enabled}
          disabled={saving}
          onChange={(event) => {
            const enabled = event.currentTarget.checked;
            commit(
              { enabled, headers },
              enabled
                ? 'Global Security Header Remover enabled.'
                : 'Global Security Header Remover disabled.',
            );
          }}
        />
        <span class={styles.toggleBody}>
          <span class={styles.toggleTitle}>Enable global security response-header removal</span>
          <span class={styles.helper}>
            Applies to HTTP/HTTPS responses for containers set to <strong>Inherit</strong> mode.
            Disabled by default.
          </span>
        </span>
      </label>

      {feedback !== null ? (
        <p role="status" class={styles.statusText}>
          {feedback}
        </p>
      ) : null}

      <SecurityHeaderList
        headers={headers}
        featureEnabled={config.enabled}
        saving={saving}
        onChangeHeaders={(nextHeaders) => {
          commit({ enabled: config.enabled, headers: nextHeaders }, 'Saved security header list.');
        }}
      />
    </div>
  );
}

type ContainerSecurityHeadersEditorProps = {
  containerId: string;
  containerEnabled: boolean;
  config: ContainerSecurityHeadersConfig;
  globalConfig: GlobalSecurityHeadersConfig;
  saving?: boolean;
  onSave: (next: ContainerSecurityHeadersConfig) => Promise<void>;
};

export function ContainerSecurityHeadersEditor({
  containerId,
  containerEnabled,
  config,
  globalConfig,
  saving = false,
  onSave,
}: ContainerSecurityHeadersEditorProps) {
  const [mode, setMode] = useState<ContainerSecurityHeadersMode>(config.mode);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setMode(config.mode);
  }, [containerId, config.mode]);

  const mergedHeaders = mergeWithPresets(config.headers);
  const globalActiveCount = globalConfig.enabled
    ? globalConfig.headers.filter((rule) => rule.enabled).length
    : 0;

  const commit = (next: ContainerSecurityHeadersConfig, message: string): void => {
    setFeedback(null);
    void onSave(next)
      .then(() => {
        setFeedback(message);
      })
      .catch(() => undefined);
  };

  return (
    <div class={styles.stack}>
      {!containerEnabled && mode !== 'disabled' ? (
        <Notice tone="warning">
          This container is disabled in PwnTab. Enable it above for response header removal to
          apply.
        </Notice>
      ) : null}

      <div class={styles.modeGroup} role="radiogroup" aria-label="Security header removal mode">
        {CONTAINER_SECURITY_HEADERS_MODES.map((option) => (
          <label
            key={option}
            class={cx(styles.modeOption, mode === option && styles.modeOptionActive)}
          >
            <input
              type="radio"
              name={`sec-hdr-mode-${containerId}`}
              value={option}
              checked={mode === option}
              disabled={saving}
              onChange={() => {
                setMode(option);
                commit(
                  {
                    mode: option,
                    headers: option === 'custom' ? mergedHeaders : config.headers,
                  },
                  `Updated security header mode to ${MODE_LABELS[option]}.`,
                );
              }}
            />
            <span>{MODE_LABELS[option]}</span>
          </label>
        ))}
      </div>

      {mode === 'inherit' ? (
        <p class={styles.helper}>
          {globalActiveCount > 0
            ? `Currently inheriting global removal of ${String(globalActiveCount)} security header(s).`
            : 'Global security header removal is disabled, so all security headers are preserved.'}
        </p>
      ) : null}

      {mode === 'disabled' ? (
        <p class={styles.helper}>
          All response security headers are preserved in this container, even if global removal is
          enabled.
        </p>
      ) : null}

      {mode === 'custom' ? (
        <>
          <Notice tone="warning">
            Only enable the exact response headers needed for your authorized test in this
            container. Stripping CSP, X-Frame-Options, or HSTS is unsafe for normal browsing.
          </Notice>
          <SecurityHeaderList
            headers={mergedHeaders}
            featureEnabled={containerEnabled}
            saving={saving}
            onChangeHeaders={(nextHeaders) => {
              commit({ mode: 'custom', headers: nextHeaders }, 'Saved container security headers.');
            }}
          />
        </>
      ) : null}

      {feedback !== null ? (
        <p role="status" class={styles.statusText}>
          {feedback}
        </p>
      ) : null}
    </div>
  );
}
