import { useEffect, useMemo, useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { cx } from '../../../components/ui/cx';
import { Notice } from '../../../components/ui/Notice';
import {
  CONTAINER_COLOR_LABELS,
  CONTAINER_ICON_LABELS,
  DEFAULT_CONTAINER_COLOR,
  DEFAULT_CONTAINER_ICON,
  filterContainers,
  type CreateContainerInput,
  type ManagedContainer,
} from '../../../lib/domain/container';
import { formatProxyEndpointSummary } from '../../../lib/domain/proxy';
import type { HeaderRule, MatchReplaceRule } from '../../../lib/domain/request-policy';
import {
  createDefaultGlobalSecurityHeadersConfig,
  getActiveSecurityHeaderNames,
  type ContainerSecurityHeadersConfig,
  type GlobalSecurityHeadersConfig,
} from '../../../lib/domain/security-headers';
import { ContainerProxyEditor } from '../../burp/components/ContainerProxyEditor';
import { useProxySettings } from '../../burp/hooks/useProxySettings';
import { HeaderRulesEditor } from '../../request-rules/components/HeaderRulesEditor';
import { MatchReplaceEditor } from '../../request-rules/components/MatchReplaceEditor';
import { useHostPermissions } from '../../request-rules/hooks/useHostPermissions';
import { ContainerSecurityHeadersEditor } from '../../security-headers/components/SecurityHeadersEditor';
import { useContainers } from '../hooks/useContainers';
import { ContainerForm, type ContainerFormValues } from './ContainerForm';
import { ContainerIcon } from './ContainerIcon';
import styles from './ContainersWorkspace.module.css';

type ContainersWorkspaceProps = {
  initialCreateMode?: boolean;
  globalSecurityHeaders?: GlobalSecurityHeadersConfig;
};

const NEW_CONTAINER_DEFAULTS: ContainerFormValues = {
  name: '',
  color: DEFAULT_CONTAINER_COLOR,
  icon: DEFAULT_CONTAINER_ICON,
  note: '',
  enabled: true,
  sendBurpHeaders: true,
};

function formatTimestamp(ms: number): string {
  return new Date(ms).toLocaleString();
}

export function ContainersWorkspace({
  initialCreateMode = false,
  globalSecurityHeaders = createDefaultGlobalSecurityHeadersConfig(),
}: ContainersWorkspaceProps) {
  const {
    containers,
    loading,
    available,
    mutating,
    warning,
    error,
    refresh,
    createContainer,
    updateContainer,
    duplicateContainer,
    removeContainer,
    openContainerTab,
    clearError,
  } = useContainers();

  const {
    granted: hostAccessGranted,
    requesting: requestingHostAccess,
    error: hostAccessError,
    requestAccess: requestHostAccess,
  } = useHostPermissions();

  const {
    globalProxy,
    containerStore: proxyContainerStore,
    conflictStatus: proxyConflictStatus,
    saving: proxySaving,
    error: proxyError,
    saveContainerProxy,
    removeContainerProxy,
  } = useProxySettings();

  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(initialCreateMode);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [confirmingDeleteId, setConfirmingDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const filtered = useMemo(() => filterContainers(containers, search), [containers, search]);

  useEffect(() => {
    if (creating) {
      return;
    }
    if (selectedId !== null && containers.some((item) => item.id === selectedId)) {
      return;
    }
    const first = containers[0];
    setSelectedId(first !== undefined ? first.id : null);
  }, [containers, creating, selectedId]);

  const selected: ManagedContainer | null = useMemo(() => {
    if (creating || selectedId === null) {
      return null;
    }
    return containers.find((item) => item.id === selectedId) ?? null;
  }, [containers, creating, selectedId]);

  const showFeedback = (message: string): void => {
    setFeedback(message);
  };

  const handleCreate = async (values: CreateContainerInput): Promise<void> => {
    const created = await createContainer(values);
    setCreating(false);
    setSelectedId(created.id);
    setConfirmingDeleteId(null);
    showFeedback(`Created container "${created.name}".`);
  };

  const handleUpdate = async (values: CreateContainerInput): Promise<void> => {
    if (selected === null) {
      return;
    }
    const updated = await updateContainer(selected.firefoxCookieStoreId, values);
    showFeedback(`Saved changes to "${updated.name}".`);
  };

  const handleDuplicate = (): void => {
    if (selected === null) {
      return;
    }
    void duplicateContainer(selected.firefoxCookieStoreId)
      .then((copy) => {
        setCreating(false);
        setSelectedId(copy.id);
        setConfirmingDeleteId(null);
        showFeedback(`Duplicated as "${copy.name}".`);
      })
      .catch(() => undefined);
  };

  const handleDelete = (): void => {
    if (selected === null) {
      return;
    }
    const removedName = selected.name;
    void removeContainer(selected.firefoxCookieStoreId)
      .then(() => {
        setConfirmingDeleteId(null);
        setSelectedId(null);
        showFeedback(`Deleted container "${removedName}".`);
      })
      .catch(() => undefined);
  };

  const handleOpenTab = (): void => {
    if (selected === null) {
      return;
    }
    void openContainerTab(selected.firefoxCookieStoreId).catch(() => undefined);
  };

  const handleSaveHeaders = async (headers: readonly HeaderRule[]): Promise<void> => {
    if (selected === null) {
      return;
    }
    await updateContainer(selected.firefoxCookieStoreId, { headers });
  };

  const handleSaveMatchReplace = async (
    matchReplaceRules: readonly MatchReplaceRule[],
  ): Promise<void> => {
    if (selected === null) {
      return;
    }
    await updateContainer(selected.firefoxCookieStoreId, { matchReplaceRules });
  };

  const handleSaveSecurityHeaders = async (
    securityHeaders: ContainerSecurityHeadersConfig,
  ): Promise<void> => {
    if (selected === null) {
      return;
    }
    await updateContainer(selected.firefoxCookieStoreId, { securityHeaders });
  };

  const selectedProxyEntry =
    selected !== null ? proxyContainerStore.entries[selected.firefoxCookieStoreId] : undefined;
  const selectedProxyBadge = (() => {
    if (selected === null) {
      return { tone: 'neutral' as const, label: 'Inherit' };
    }
    if (!selected.enabled) {
      return { tone: 'neutral' as const, label: 'Container off' };
    }
    const mode = selectedProxyEntry?.mode ?? 'inherit';
    if (mode === 'direct') {
      return { tone: 'neutral' as const, label: 'Direct' };
    }
    if (mode === 'custom') {
      if (!selectedProxyEntry?.enabled || selectedProxyEntry.proxy === undefined) {
        return { tone: 'warning' as const, label: 'Custom (off)' };
      }
      return {
        tone: 'accent' as const,
        label: `Custom · ${formatProxyEndpointSummary(selectedProxyEntry.proxy)}`,
      };
    }
    if (globalProxy.enabled) {
      return {
        tone: 'accent' as const,
        label: `Inherit · ${formatProxyEndpointSummary(globalProxy.proxy)}`,
      };
    }
    return { tone: 'neutral' as const, label: 'Inherit (off)' };
  })();

  const selectedActiveSecurityHeaders =
    selected !== null
      ? getActiveSecurityHeaderNames(
          globalSecurityHeaders,
          selected.securityHeaders,
          selected.enabled,
        )
      : [];

  return (
    <div class={styles.editorColumn}>
      {hostAccessGranted === false ? (
        <Notice tone="warning">
          <div class={styles.actionBar}>
            <span>
              Site access is required for custom headers, Match &amp; Replace, and security-header
              rules on HTTP/HTTPS websites.
            </span>
            <Button
              variant="primary"
              disabled={requestingHostAccess}
              onClick={() => {
                void requestHostAccess();
              }}
            >
              {requestingHostAccess ? 'Requesting...' : 'Grant site access'}
            </Button>
          </div>
        </Notice>
      ) : null}
      {hostAccessError !== null ? <Notice tone="danger">{hostAccessError}</Notice> : null}
      {proxyError !== null ? <Notice tone="danger">{proxyError}</Notice> : null}
      {warning !== null ? <Notice tone="warning">{warning}</Notice> : null}
      {error !== null ? <Notice tone="danger">{error}</Notice> : null}

      {!available ? (
        <Card
          title="Firefox Containers are unavailable"
          description="PwnTab requires Firefox Contextual Identities to manage isolated browsing containers."
        >
          <p class={styles.metaValue}>
            Enable <code>privacy.userContext.enabled</code> in <code>about:config</code>, then click
            Refresh.
          </p>
          <div class={styles.actionBar}>
            <Button
              variant="primary"
              onClick={() => {
                void refresh();
              }}
            >
              Refresh
            </Button>
          </div>
        </Card>
      ) : (
        <div class={styles.layout}>
          <aside class={styles.sidebar} aria-label="Containers list">
            <div class={styles.sidebarHeader}>
              <div class={styles.sidebarTitleGroup}>
                <h2 class={styles.sidebarTitle}>Containers</h2>
                <Badge tone="neutral">{containers.length}</Badge>
              </div>
              <Button
                variant="primary"
                disabled={mutating}
                onClick={() => {
                  clearError();
                  setFeedback(null);
                  setConfirmingDeleteId(null);
                  setCreating(true);
                }}
              >
                + New
              </Button>
            </div>

            <input
              type="search"
              class={styles.searchInput}
              placeholder="Filter by name, note, or color..."
              aria-label="Filter containers"
              value={search}
              onInput={(event) => {
                setSearch(event.currentTarget.value);
              }}
            />

            {loading ? (
              <div class={styles.emptyState}>Loading Firefox containers...</div>
            ) : filtered.length === 0 ? (
              <div class={styles.emptyState}>
                <span>
                  {containers.length === 0
                    ? 'No containers exist in this Firefox profile yet.'
                    : 'No containers match your filter.'}
                </span>
                {containers.length === 0 ? (
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setCreating(true);
                    }}
                  >
                    Create first container
                  </Button>
                ) : null}
              </div>
            ) : (
              <ul class={styles.list}>
                {filtered.map((container) => {
                  const isActive = !creating && selected?.id === container.id;
                  return (
                    <li key={container.id}>
                      <button
                        type="button"
                        class={cx(styles.listItem, isActive && styles.listItemActive)}
                        style={{ borderInlineStartColor: container.colorCode }}
                        aria-current={isActive ? 'true' : undefined}
                        onClick={() => {
                          clearError();
                          setFeedback(null);
                          setConfirmingDeleteId(null);
                          setCreating(false);
                          setSelectedId(container.id);
                        }}
                      >
                        <span class={styles.itemIcon}>
                          <ContainerIcon
                            icon={container.icon}
                            color={container.colorCode}
                            size={16}
                          />
                        </span>
                        <span class={styles.itemText}>
                          <span class={styles.itemTopRow}>
                            <span class={styles.itemName}>{container.name}</span>
                            {container.enabled ? null : <Badge tone="warning">Off</Badge>}
                          </span>
                          <span class={styles.itemMeta}>
                            {container.note.trim().length > 0
                              ? container.note.trim()
                              : `${CONTAINER_COLOR_LABELS[container.color]} · ${CONTAINER_ICON_LABELS[container.icon]}`}
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </aside>

          <section class={styles.editorColumn} aria-label="Container editor">
            {creating ? (
              <Card
                title="Create new container"
                description="Creates a native Firefox container and initializes PwnTab metadata locally."
              >
                <ContainerForm
                  initialValues={NEW_CONTAINER_DEFAULTS}
                  submitLabel="Create container"
                  submitting={mutating}
                  onSubmit={handleCreate}
                  onCancel={() => {
                    clearError();
                    setCreating(false);
                  }}
                />
              </Card>
            ) : selected !== null ? (
              <>
                <Card>
                  <div class={styles.editorHeader}>
                    <div class={styles.editorIdentity}>
                      <span
                        class={styles.editorIconWrap}
                        style={{ borderColor: selected.colorCode }}
                      >
                        <ContainerIcon icon={selected.icon} color={selected.colorCode} size={22} />
                      </span>
                      <div class={styles.editorTitleGroup}>
                        <h2 class={styles.editorTitle}>{selected.name}</h2>
                        <div class={styles.editorBadges}>
                          <Badge tone={selected.enabled ? 'success' : 'warning'} showDot>
                            {selected.enabled ? 'Enabled' : 'Disabled'}
                          </Badge>
                          <Badge tone="neutral">{CONTAINER_COLOR_LABELS[selected.color]}</Badge>
                          <Badge tone="neutral">{CONTAINER_ICON_LABELS[selected.icon]}</Badge>
                        </div>
                      </div>
                    </div>

                    <div class={styles.actionBar}>
                      <Button variant="primary" disabled={mutating} onClick={handleOpenTab}>
                        Open tab
                      </Button>
                      <Button variant="secondary" disabled={mutating} onClick={handleDuplicate}>
                        Duplicate
                      </Button>
                      <Button
                        variant="danger"
                        disabled={mutating}
                        onClick={() => {
                          setConfirmingDeleteId(selected.id);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </div>

                  {confirmingDeleteId === selected.id ? (
                    <div class={styles.deleteConfirm} role="alert">
                      <span>
                        Delete <strong>{selected.name}</strong>? Firefox will also close its tabs
                        and erase cookies stored in this container.
                      </span>
                      <div class={styles.actionBar}>
                        <Button variant="danger" disabled={mutating} onClick={handleDelete}>
                          Confirm delete
                        </Button>
                        <Button
                          variant="secondary"
                          disabled={mutating}
                          onClick={() => {
                            setConfirmingDeleteId(null);
                          }}
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {feedback !== null ? (
                    <p role="status" class={styles.statusMessage}>
                      {feedback}
                    </p>
                  ) : null}

                  <ContainerForm
                    key={selected.id}
                    initialValues={{
                      name: selected.name,
                      color: selected.color,
                      icon: selected.icon,
                      note: selected.note,
                      enabled: selected.enabled,
                      sendBurpHeaders: selected.sendBurpHeaders,
                    }}
                    submitLabel="Save changes"
                    submitting={mutating}
                    showResetOnDirty
                    onSubmit={handleUpdate}
                  />
                </Card>

                <Card
                  title="Proxy Routing"
                  description="Choose how this container routes HTTP/HTTPS traffic."
                  headerAction={
                    <Badge tone={selectedProxyBadge.tone}>{selectedProxyBadge.label}</Badge>
                  }
                >
                  <ContainerProxyEditor
                    key={`proxy-${selected.id}`}
                    cookieStoreId={selected.firefoxCookieStoreId}
                    containerEnabled={selected.enabled}
                    entry={selectedProxyEntry}
                    globalProxy={globalProxy}
                    conflictStatus={proxyConflictStatus}
                    saving={proxySaving}
                    onSaveEntry={saveContainerProxy}
                    onResetToInherit={removeContainerProxy}
                  />
                </Card>

                <Card
                  title="Custom Request Headers"
                  description="Add, override, or remove HTTP request headers for this container only."
                  headerAction={
                    <Badge
                      tone={
                        selected.enabled && selected.headers.some((rule) => rule.enabled)
                          ? 'accent'
                          : 'neutral'
                      }
                    >
                      {selected.headers.filter((rule) => rule.enabled).length}/
                      {selected.headers.length} active
                    </Badge>
                  }
                >
                  <HeaderRulesEditor
                    key={`headers-${selected.id}`}
                    containerEnabled={selected.enabled}
                    rules={selected.headers}
                    saving={mutating}
                    onSaveRules={handleSaveHeaders}
                  />
                </Card>

                <Card
                  title="Match & Replace"
                  description="Regex-based replacements applied in order to request header values only."
                  headerAction={
                    <Badge
                      tone={
                        selected.enabled && selected.matchReplaceRules.some((rule) => rule.enabled)
                          ? 'accent'
                          : 'neutral'
                      }
                    >
                      {selected.matchReplaceRules.filter((rule) => rule.enabled).length}/
                      {selected.matchReplaceRules.length} active
                    </Badge>
                  }
                >
                  <MatchReplaceEditor
                    key={`mr-${selected.id}`}
                    containerEnabled={selected.enabled}
                    rules={selected.matchReplaceRules}
                    saving={mutating}
                    onSaveRules={handleSaveMatchReplace}
                  />
                </Card>

                <Card
                  title="Security Header Remover"
                  description="Selectively strip response security headers (CSP, X-Frame-Options, etc.) for this container only."
                  headerAction={
                    <Badge tone={selectedActiveSecurityHeaders.length > 0 ? 'warning' : 'neutral'}>
                      {selectedActiveSecurityHeaders.length > 0
                        ? `${String(selectedActiveSecurityHeaders.length)} stripped`
                        : 'Protected'}
                    </Badge>
                  }
                >
                  <ContainerSecurityHeadersEditor
                    key={`sec-${selected.id}`}
                    containerId={selected.id}
                    containerEnabled={selected.enabled}
                    config={selected.securityHeaders}
                    globalConfig={globalSecurityHeaders}
                    saving={mutating}
                    onSave={handleSaveSecurityHeaders}
                  />
                </Card>

                <Card compact title="Container details">
                  <dl class={styles.metaGrid}>
                    <div class={styles.metaRow}>
                      <dt class={styles.metaLabel}>Created</dt>
                      <dd class={styles.metaValue}>{formatTimestamp(selected.createdAt)}</dd>
                    </div>
                    <div class={styles.metaRow}>
                      <dt class={styles.metaLabel}>Last Updated</dt>
                      <dd class={styles.metaValue}>{formatTimestamp(selected.updatedAt)}</dd>
                    </div>
                  </dl>
                </Card>
              </>
            ) : (
              <Card
                title="Select a container"
                description="Choose a container from the list or create a new one to edit its identity and notes."
              >
                <div class={styles.actionBar}>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setCreating(true);
                    }}
                  >
                    + New container
                  </Button>
                </div>
              </Card>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
