import { useMemo, useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Notice } from '../../../components/ui/Notice';
import {
  MAX_POSTMESSAGE_ENTRIES_CAP,
  MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP,
  MIN_POSTMESSAGE_ENTRIES_CAP,
  MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP,
} from '../../../lib/constants';
import type { ManagedContainer } from '../../../lib/domain/container';
import {
  createEmptyPostMessageFilter,
  filterPostMessageLogs,
  formatPostMessageExport,
  isCrossOriginMessage,
  POSTMESSAGE_SOURCE_RELATIONS,
  type PostMessageFilter,
  type PostMessageSourceRelation,
} from '../../../lib/domain/postmessage';
import { useHostPermissions } from '../../request-rules/hooks/useHostPermissions';
import { usePostMessageLogger } from '../hooks/usePostMessageLogger';
import styles from './PostMessageLogger.module.css';

type PostMessageLoggerProps = {
  containers: readonly ManagedContainer[];
};

function formatTime(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    fractionalSecondDigits: 3,
  });
}

export function PostMessageLogger({ containers }: PostMessageLoggerProps) {
  const { config, store, loading, saving, error, refresh, updateConfig, clearLogs } =
    usePostMessageLogger();
  const {
    granted: hostAccessGranted,
    requesting: requestingHostAccess,
    requestAccess,
  } = useHostPermissions();

  const [filter, setFilter] = useState<PostMessageFilter>(() => createEmptyPostMessageFilter());
  const [confirmClear, setConfirmClear] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const containerNameByStoreId = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of containers) {
      map.set(c.firefoxCookieStoreId, c.name);
    }
    return map;
  }, [containers]);

  const filteredEntries = useMemo(
    () => filterPostMessageLogs(store.entries, filter),
    [store.entries, filter],
  );

  const uniqueStoreIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of store.entries) {
      ids.add(entry.cookieStoreId);
    }
    return Array.from(ids).sort();
  }, [store.entries]);

  const handleToggleEnabled = (): void => {
    void updateConfig({
      ...config,
      enabled: !config.enabled,
    });
  };

  const handleToggleAllFrames = (): void => {
    void updateConfig({
      ...config,
      captureAllFrames: !config.captureAllFrames,
    });
  };

  const handleMaxEntriesChange = (raw: string): void => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      return;
    }
    const bounded = Math.min(
      MAX_POSTMESSAGE_ENTRIES_CAP,
      Math.max(MIN_POSTMESSAGE_ENTRIES_CAP, parsed),
    );
    void updateConfig({
      ...config,
      maxEntries: bounded,
    });
  };

  const handleMaxPayloadChange = (raw: string): void => {
    const parsed = Number.parseInt(raw, 10);
    if (!Number.isFinite(parsed)) {
      return;
    }
    const bounded = Math.min(
      MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP,
      Math.max(MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP, parsed),
    );
    void updateConfig({
      ...config,
      maxPayloadChars: bounded,
    });
  };

  const handleExport = (): void => {
    const json = formatPostMessageExport(filteredEntries);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `pwntab-postmessage-log-${new Date().toISOString().slice(0, 19).replace(/:/g, '-')}.json`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
    setExportStatus(`Exported ${String(filteredEntries.length)} log entry(ies) locally.`);
  };

  return (
    <div class={styles.stack}>
      {hostAccessGranted === false ? (
        <Notice tone="warning">
          HTTP/HTTPS site access is required to register the isolated PostMessage listener.{' '}
          <Button
            variant="primary"
            disabled={requestingHostAccess}
            onClick={() => {
              void requestAccess();
            }}
          >
            {requestingHostAccess ? 'Requesting...' : 'Grant site access'}
          </Button>
        </Notice>
      ) : null}

      {error !== null ? <Notice tone="danger">{error}</Notice> : null}

      <Card
        title="PostMessage Logger"
        description="Captures window.postMessage traffic between pages and iframes. Disabled by default; all captured messages stay local on this device."
        headerAction={
          <Badge tone={config.enabled ? 'success' : 'neutral'} showDot>
            {config.enabled ? 'Capturing' : 'Disabled'}
          </Badge>
        }
      >
        <div class={styles.toolbar}>
          <div class={styles.actionGroup}>
            <Button
              variant={config.enabled ? 'danger' : 'primary'}
              disabled={saving || loading}
              onClick={handleToggleEnabled}
            >
              {config.enabled ? 'Disable Capture' : 'Enable Capture'}
            </Button>
            <label class={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={config.captureAllFrames}
                disabled={saving || loading}
                onChange={handleToggleAllFrames}
              />
              Capture iframes (all frames)
            </label>
          </div>
          <div class={styles.actionGroup}>
            <Badge tone="neutral">
              {store.entries.length} / {config.maxEntries} stored
            </Badge>
            {store.droppedCount > 0 ? (
              <Badge tone="warning">{store.droppedCount} dropped</Badge>
            ) : null}
          </div>
        </div>

        <div class={styles.controlsGrid}>
          <label class={styles.field}>
            <span class={styles.label}>
              Max stored entries ({MIN_POSTMESSAGE_ENTRIES_CAP}–{MAX_POSTMESSAGE_ENTRIES_CAP})
            </span>
            <input
              type="number"
              class={styles.input}
              min={MIN_POSTMESSAGE_ENTRIES_CAP}
              max={MAX_POSTMESSAGE_ENTRIES_CAP}
              value={config.maxEntries}
              disabled={saving || loading}
              onChange={(event) => {
                handleMaxEntriesChange(event.currentTarget.value);
              }}
            />
          </label>
          <label class={styles.field}>
            <span class={styles.label}>
              Max payload size in chars ({MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP}–
              {MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP})
            </span>
            <input
              type="number"
              class={styles.input}
              min={MIN_POSTMESSAGE_PAYLOAD_CHARS_CAP}
              max={MAX_POSTMESSAGE_PAYLOAD_CHARS_CAP}
              step={256}
              value={config.maxPayloadChars}
              disabled={saving || loading}
              onChange={(event) => {
                handleMaxPayloadChange(event.currentTarget.value);
              }}
            />
          </label>
        </div>

        <p class={styles.hint}>
          Capture runs isolated from page scripts and has no access to cookies, proxy settings, or
          other extensions. Reload tabs that were already open before enabling capture.
        </p>
      </Card>

      <Card
        title="Captured Messages"
        description="Stored locally with automatic size limits. Exported JSON files may contain sensitive data from inspected pages."
        headerAction={
          <div class={styles.actionGroup}>
            <Button
              variant="secondary"
              disabled={loading}
              onClick={() => {
                void refresh();
              }}
            >
              Refresh
            </Button>
            <Button
              variant="secondary"
              disabled={filteredEntries.length === 0}
              onClick={handleExport}
            >
              Export JSON ({filteredEntries.length})
            </Button>
            {confirmClear ? (
              <>
                <Button
                  variant="danger"
                  disabled={saving}
                  onClick={() => {
                    void clearLogs().then(() => {
                      setConfirmClear(false);
                      setExportStatus(null);
                    });
                  }}
                >
                  Confirm Clear
                </Button>
                <Button
                  variant="secondary"
                  disabled={saving}
                  onClick={() => {
                    setConfirmClear(false);
                  }}
                >
                  Cancel
                </Button>
              </>
            ) : (
              <Button
                variant="danger"
                disabled={store.entries.length === 0 || saving}
                onClick={() => {
                  setConfirmClear(true);
                }}
              >
                Clear Logs
              </Button>
            )}
          </div>
        }
      >
        {exportStatus !== null ? (
          <p role="status" class={styles.hint}>
            {exportStatus}
          </p>
        ) : null}

        <div class={styles.filterGrid}>
          <input
            type="search"
            class={styles.input}
            placeholder="Search origin, URL, payload..."
            aria-label="Search postMessage logs"
            value={filter.query}
            onInput={(event) => {
              const value = event.currentTarget.value;
              setFilter((prev) => ({ ...prev, query: value }));
            }}
          />
          <input
            type="text"
            class={styles.input}
            placeholder="Filter sender origin..."
            aria-label="Filter by sender origin"
            value={filter.origin}
            onInput={(event) => {
              const value = event.currentTarget.value;
              setFilter((prev) => ({ ...prev, origin: value }));
            }}
          />
          <select
            class={styles.select}
            aria-label="Filter by source relation"
            value={filter.sourceRelation}
            onChange={(event) => {
              const value = event.currentTarget.value as PostMessageSourceRelation | 'all';
              setFilter((prev) => ({ ...prev, sourceRelation: value }));
            }}
          >
            <option value="all">All sources</option>
            {POSTMESSAGE_SOURCE_RELATIONS.map((rel) => (
              <option key={rel} value={rel}>
                source: {rel}
              </option>
            ))}
          </select>
          <select
            class={styles.select}
            aria-label="Filter by container"
            value={filter.cookieStoreId}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setFilter((prev) => ({ ...prev, cookieStoreId: value }));
            }}
          >
            <option value="all">All containers</option>
            {uniqueStoreIds.map((id) => (
              <option key={id} value={id}>
                {containerNameByStoreId.get(id) ?? id}
              </option>
            ))}
          </select>
        </div>

        <label class={styles.checkboxRow}>
          <input
            type="checkbox"
            checked={filter.crossOriginOnly}
            onChange={(event) => {
              const checked = event.currentTarget.checked;
              setFilter((prev) => ({ ...prev, crossOriginOnly: checked }));
            }}
          />
          Cross-origin messages only
        </label>

        {loading ? (
          <div class={styles.empty}>Loading captured messages...</div>
        ) : filteredEntries.length === 0 ? (
          <div class={styles.empty}>
            {store.entries.length === 0
              ? config.enabled
                ? 'No postMessage events captured yet. Reload or interact with an HTTP/HTTPS tab.'
                : 'PostMessage capture is disabled. Enable capture above to start logging.'
              : 'No captured messages match your current filters.'}
          </div>
        ) : (
          <div class={styles.entryList} role="log" aria-label="Captured postMessage events">
            {filteredEntries.map((entry) => {
              const crossOrigin = isCrossOriginMessage(entry);
              const containerLabel =
                containerNameByStoreId.get(entry.cookieStoreId) ?? entry.cookieStoreId;
              return (
                <article key={entry.id} class={styles.entryCard}>
                  <div class={styles.entryHeader}>
                    <div class={styles.entryBadges}>
                      <Badge tone={crossOrigin ? 'warning' : 'neutral'}>
                        {crossOrigin ? 'Cross-origin' : 'Same-origin'}
                      </Badge>
                      <Badge tone="accent">{entry.sourceRelation}</Badge>
                      <Badge tone="neutral">{entry.dataType}</Badge>
                      <Badge tone="neutral">{containerLabel}</Badge>
                      {entry.isTopFrame ? null : <Badge tone="neutral">iframe</Badge>}
                      {entry.payloadTruncated ? <Badge tone="warning">Truncated</Badge> : null}
                    </div>
                    <span class={styles.hint}>{formatTime(entry.timestamp)}</span>
                  </div>

                  <div class={styles.metaGrid}>
                    <div class={styles.metaLine}>
                      <span class={styles.metaKey}>Origin:</span>
                      <span class={styles.metaVal}>{entry.origin || '(empty)'}</span>
                    </div>
                    <div class={styles.metaLine}>
                      <span class={styles.metaKey}>Destination:</span>
                      <span class={styles.metaVal}>{entry.destinationOrigin || '(empty)'}</span>
                    </div>
                    <div class={styles.metaLine}>
                      <span class={styles.metaKey}>URL:</span>
                      <span class={styles.metaVal}>{entry.destinationUrl || '—'}</span>
                    </div>
                    <div class={styles.metaLine}>
                      <span class={styles.metaKey}>Context:</span>
                      <span class={styles.metaVal}>
                        tab {entry.tabId} · frame {entry.frameId}
                      </span>
                    </div>
                  </div>

                  <pre class={styles.payload}>{entry.payloadPreview}</pre>
                </article>
              );
            })}
          </div>
        )}
      </Card>
    </div>
  );
}
