import { cx } from '../../../components/ui/cx';
import {
  COMMON_LOCAL_BYPASS_ENTRIES,
  PROXY_TYPES,
  PROXY_TYPE_LABELS,
  parseBypassListText,
  supportsProxyAuth,
  supportsProxyDNS,
  type ProxyEndpoint,
  type ProxyType,
} from '../../../lib/domain/proxy';
import styles from './BurpSettings.module.css';

export type ProxyEndpointDraft = {
  type: ProxyType;
  host: string;
  portText: string;
  proxyDNS: boolean;
  username: string;
  password: string;
  bypassText: string;
};

export function endpointToDraft(
  endpoint: ProxyEndpoint,
  bypassList: readonly string[],
): ProxyEndpointDraft {
  return {
    type: endpoint.type,
    host: endpoint.host,
    portText: String(endpoint.port),
    proxyDNS: endpoint.proxyDNS,
    username: endpoint.auth?.username ?? '',
    password: endpoint.auth?.password ?? '',
    bypassText: bypassList.join('\n'),
  };
}

export function draftToEndpointCandidate(draft: ProxyEndpointDraft): {
  endpoint: Record<string, unknown>;
  bypassList: readonly string[];
} {
  const parsedPort = /^\d+$/.test(draft.portText.trim())
    ? Number.parseInt(draft.portText.trim(), 10)
    : Number.NaN;
  const hasAuth = draft.username.length > 0 || draft.password.length > 0;
  return {
    endpoint: {
      type: draft.type,
      host: draft.host.trim(),
      port: parsedPort,
      proxyDNS: supportsProxyDNS(draft.type) ? draft.proxyDNS : false,
      ...(hasAuth ? { auth: { username: draft.username, password: draft.password } } : {}),
    },
    bypassList: parseBypassListText(draft.bypassText),
  };
}

type ProxyEndpointFieldsProps = {
  idPrefix: string;
  draft: ProxyEndpointDraft;
  fieldErrors: Record<string, string>;
  disabled?: boolean;
  onChange: (next: ProxyEndpointDraft) => void;
};

export function ProxyEndpointFields({
  idPrefix,
  draft,
  fieldErrors,
  disabled = false,
  onChange,
}: ProxyEndpointFieldsProps) {
  const authSupported = supportsProxyAuth(draft.type);
  const dnsSupported = supportsProxyDNS(draft.type);

  const handleAddLocalBypass = (): void => {
    const existing = parseBypassListText(draft.bypassText);
    const seen = new Set(existing.map((entry) => entry.toLowerCase()));
    const merged = [...existing];
    for (const candidate of COMMON_LOCAL_BYPASS_ENTRIES) {
      if (!seen.has(candidate.toLowerCase())) {
        merged.push(candidate);
      }
    }
    onChange({ ...draft, bypassText: merged.join('\n') });
  };

  return (
    <div class={styles.stack}>
      <div class={styles.endpointGrid}>
        <div class={styles.field}>
          <label htmlFor={`${idPrefix}-type`} class={styles.label}>
            Protocol
          </label>
          <select
            id={`${idPrefix}-type`}
            class={styles.select}
            value={draft.type}
            disabled={disabled}
            onChange={(event) => {
              const nextType = event.currentTarget.value as ProxyType;
              onChange({
                ...draft,
                type: nextType,
                proxyDNS: supportsProxyDNS(nextType) ? true : false,
                ...(supportsProxyAuth(nextType) ? {} : { username: '', password: '' }),
              });
            }}
          >
            {PROXY_TYPES.map((type) => (
              <option key={type} value={type}>
                {PROXY_TYPE_LABELS[type]}
              </option>
            ))}
          </select>
        </div>

        <div class={styles.field}>
          <label htmlFor={`${idPrefix}-host`} class={styles.label}>
            Host
          </label>
          <input
            id={`${idPrefix}-host`}
            type="text"
            class={cx(
              styles.input,
              styles.mono,
              fieldErrors.host !== undefined && styles.inputInvalid,
            )}
            placeholder="127.0.0.1"
            value={draft.host}
            disabled={disabled}
            aria-invalid={fieldErrors.host !== undefined}
            onInput={(event) => {
              onChange({ ...draft, host: event.currentTarget.value });
            }}
          />
          {fieldErrors.host !== undefined ? (
            <p role="alert" class={styles.errorText}>
              {fieldErrors.host}
            </p>
          ) : null}
        </div>

        <div class={styles.field}>
          <label htmlFor={`${idPrefix}-port`} class={styles.label}>
            Port
          </label>
          <input
            id={`${idPrefix}-port`}
            type="number"
            min={1}
            max={65535}
            class={cx(
              styles.input,
              styles.mono,
              fieldErrors.port !== undefined && styles.inputInvalid,
            )}
            placeholder="8080"
            value={draft.portText}
            disabled={disabled}
            aria-invalid={fieldErrors.port !== undefined}
            onInput={(event) => {
              onChange({ ...draft, portText: event.currentTarget.value });
            }}
          />
          {fieldErrors.port !== undefined ? (
            <p role="alert" class={styles.errorText}>
              {fieldErrors.port}
            </p>
          ) : null}
        </div>
      </div>

      {dnsSupported ? (
        <label class={styles.toggleRow}>
          <input
            type="checkbox"
            class={styles.checkbox}
            checked={draft.proxyDNS}
            disabled={disabled}
            onChange={(event) => {
              onChange({ ...draft, proxyDNS: event.currentTarget.checked });
            }}
          />
          <span class={styles.toggleBody}>
            <span class={styles.toggleTitle}>Resolve DNS through proxy</span>
            <span class={styles.helper}>
              Sends hostname lookups through the SOCKS proxy instead of your local DNS resolver to
              help prevent DNS leaks.
            </span>
          </span>
        </label>
      ) : (
        <p class={styles.helper}>
          HTTP and HTTPS proxies handle destination hostnames automatically.
        </p>
      )}

      <fieldset class={styles.fieldset}>
        <legend class={styles.legend}>Proxy authentication (optional)</legend>
        {authSupported ? (
          <>
            <div class={styles.row}>
              <div class={styles.field}>
                <label htmlFor={`${idPrefix}-user`} class={styles.label}>
                  Username
                </label>
                <input
                  id={`${idPrefix}-user`}
                  type="text"
                  autoComplete="off"
                  class={cx(
                    styles.input,
                    fieldErrors['auth.username'] !== undefined && styles.inputInvalid,
                  )}
                  value={draft.username}
                  disabled={disabled}
                  onInput={(event) => {
                    onChange({ ...draft, username: event.currentTarget.value });
                  }}
                />
                {fieldErrors['auth.username'] !== undefined ? (
                  <p role="alert" class={styles.errorText}>
                    {fieldErrors['auth.username']}
                  </p>
                ) : null}
              </div>

              <div class={styles.field}>
                <label htmlFor={`${idPrefix}-pass`} class={styles.label}>
                  Password
                </label>
                <input
                  id={`${idPrefix}-pass`}
                  type="password"
                  autoComplete="new-password"
                  class={styles.input}
                  value={draft.password}
                  disabled={disabled}
                  onInput={(event) => {
                    onChange({ ...draft, password: event.currentTarget.value });
                  }}
                />
              </div>
            </div>
            {fieldErrors.auth !== undefined ? (
              <p role="alert" class={styles.errorText}>
                {fieldErrors.auth}
              </p>
            ) : null}
            <p class={styles.helper}>
              {draft.type === 'socks5'
                ? 'Sent when connecting to the SOCKS5 proxy.'
                : 'Sent for proxy authentication challenges matching this host and port.'}{' '}
              Stored locally without encryption; never logged.
            </p>
          </>
        ) : (
          <p class={styles.helper}>
            SOCKS4 does not support authentication in Firefox. Switch to SOCKS5, HTTP, or HTTPS if
            your proxy requires credentials.
          </p>
        )}
      </fieldset>

      <div class={styles.field}>
        <div class={styles.bypassHeader}>
          <label htmlFor={`${idPrefix}-bypass`} class={styles.label}>
            Bypass list (comma or newline separated)
          </label>
          <button
            type="button"
            class={styles.smallButton}
            disabled={disabled}
            onClick={handleAddLocalBypass}
          >
            + Add local hosts
          </button>
        </div>
        <textarea
          id={`${idPrefix}-bypass`}
          class={cx(styles.textarea, fieldErrors.bypassList !== undefined && styles.inputInvalid)}
          placeholder={
            'Leave empty to proxy local targets like 127.0.0.1\nExample: *.internal, 10.0.0.0/8, <local>'
          }
          value={draft.bypassText}
          disabled={disabled}
          onInput={(event) => {
            onChange({ ...draft, bypassText: event.currentTarget.value });
          }}
        />
        {fieldErrors.bypassList !== undefined ? (
          <p role="alert" class={styles.errorText}>
            {fieldErrors.bypassList}
          </p>
        ) : (
          <p class={styles.helper}>
            Supports hostnames, IPs, IPv4 CIDRs (<code>10.0.0.0/8</code>), <code>*.domain</code>,{' '}
            <code>host:port</code>, and <code>&lt;local&gt;</code>. Empty by default so Burp can
            intercept local targets.
          </p>
        )}
      </div>
    </div>
  );
}
