import { useEffect, useMemo, useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { Card } from '../../../components/ui/Card';
import { Notice } from '../../../components/ui/Notice';
import type { ManagedContainer } from '../../../lib/domain/container';
import {
  getToolboxToolById,
  TOOLBOX_TOOLS,
  type ToolboxExecutionWorld,
  type ToolboxToolId,
} from '../../../lib/domain/toolbox';
import { useHostPermissions } from '../../request-rules/hooks/useHostPermissions';
import { useToolbox } from '../hooks/useToolbox';
import styles from './JsToolbox.module.css';

type JsToolboxProps = {
  containers: readonly ManagedContainer[];
};

function buildInitialParams(toolId: ToolboxToolId): Record<string, string | boolean> {
  const tool = getToolboxToolById(toolId);
  const next: Record<string, string | boolean> = {};
  for (const field of tool.params) {
    next[field.key] =
      field.kind === 'checkbox' ? field.defaultValue === 'true' : field.defaultValue;
  }
  return next;
}

export function JsToolbox({ containers }: JsToolboxProps) {
  const { tabs, history, loadingTabs, executing, error, refreshTabs, executeTool, clearHistory } =
    useToolbox();
  const {
    granted: hostAccessGranted,
    requesting: requestingHostAccess,
    requestAccess,
  } = useHostPermissions();

  const [selectedTabId, setSelectedTabId] = useState<number | null>(null);
  const [selectedToolId, setSelectedToolId] = useState<ToolboxToolId>('page-context');
  const [world, setWorld] = useState<ToolboxExecutionWorld>('ISOLATED');
  const [allFrames, setAllFrames] = useState(false);
  const [params, setParams] = useState<Record<string, string | boolean>>(() =>
    buildInitialParams('page-context'),
  );
  const [confirming, setConfirming] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const containerNameByStoreId = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of containers) {
      map.set(c.firefoxCookieStoreId, c.name);
    }
    return map;
  }, [containers]);

  const selectedTool = useMemo(() => getToolboxToolById(selectedToolId), [selectedToolId]);

  useEffect(() => {
    if (selectedTabId !== null && tabs.some((t) => t.id === selectedTabId)) {
      return;
    }
    const firstEligible = tabs.find((t) => t.eligible) ?? tabs[0];
    setSelectedTabId(firstEligible !== undefined ? firstEligible.id : null);
  }, [tabs, selectedTabId]);

  const selectedTab = useMemo(
    () => (selectedTabId !== null ? (tabs.find((t) => t.id === selectedTabId) ?? null) : null),
    [tabs, selectedTabId],
  );

  const handleToolChange = (nextToolId: ToolboxToolId): void => {
    const nextTool = getToolboxToolById(nextToolId);
    setSelectedToolId(nextToolId);
    setWorld(nextTool.defaultWorld);
    setParams(buildInitialParams(nextToolId));
    setConfirming(false);
    setValidationError(null);
  };

  const handleRequestConfirm = (): void => {
    setValidationError(null);
    if (selectedTab === null) {
      setValidationError('Select an open tab first.');
      return;
    }
    if (!selectedTab.eligible) {
      setValidationError(selectedTab.restrictionReason ?? 'This tab cannot be scripted.');
      return;
    }
    setConfirming(true);
  };

  const handleConfirmExecute = (): void => {
    if (!selectedTab?.eligible) {
      setConfirming(false);
      return;
    }
    void executeTool({
      tabId: selectedTab.id,
      toolId: selectedToolId,
      world,
      allFrames,
      params,
      confirmed: true,
    }).then(() => {
      setConfirming(false);
    });
  };

  return (
    <div class={styles.stack}>
      {hostAccessGranted === false ? (
        <Notice tone="warning">
          HTTP/HTTPS site access is required for JS Toolbox execution.{' '}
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
      {validationError !== null ? <Notice tone="warning">{validationError}</Notice> : null}

      <Card
        title="JS Toolbox"
        description="Run built-in inspection actions on demand against an open tab. Never runs automatically or executes remote code."
        headerAction={<Badge tone="accent">Manual only</Badge>}
      >
        <div class={styles.gridTwo}>
          <label class={styles.field}>
            <span class={styles.label}>Target Tab</span>
            <select
              class={styles.select}
              aria-label="Target tab"
              disabled={loadingTabs || executing}
              value={selectedTabId ?? ''}
              onChange={(event) => {
                const parsed = Number.parseInt(event.currentTarget.value, 10);
                setSelectedTabId(Number.isFinite(parsed) ? parsed : null);
                setConfirming(false);
              }}
            >
              {tabs.length === 0 ? (
                <option value="">No tabs found</option>
              ) : (
                tabs.map((tab) => {
                  const containerLabel =
                    containerNameByStoreId.get(tab.cookieStoreId) ?? tab.cookieStoreId;
                  const statusLabel = tab.eligible ? '' : ' [restricted]';
                  return (
                    <option key={tab.id} value={tab.id}>
                      #{tab.id} · {containerLabel} · {tab.title || tab.origin || 'Untitled'}
                      {statusLabel}
                    </option>
                  );
                })
              )}
            </select>
          </label>

          <label class={styles.field}>
            <span class={styles.label}>Inspection Action</span>
            <select
              class={styles.select}
              aria-label="Inspection action"
              disabled={executing}
              value={selectedToolId}
              onChange={(event) => {
                handleToolChange(event.currentTarget.value as ToolboxToolId);
              }}
            >
              {TOOLBOX_TOOLS.map((tool) => (
                <option key={tool.id} value={tool.id}>
                  [{tool.riskLevel}] {tool.name} ({tool.category})
                </option>
              ))}
            </select>
          </label>

          <label class={styles.field}>
            <span class={styles.label}>Execution Context</span>
            <select
              class={styles.select}
              aria-label="Execution context"
              disabled={executing || selectedTool.allowedWorlds.length === 1}
              value={world}
              onChange={(event) => {
                setWorld(event.currentTarget.value as ToolboxExecutionWorld);
                setConfirming(false);
              }}
            >
              {selectedTool.allowedWorlds.map((option) => (
                <option key={option} value={option}>
                  {option === 'ISOLATED'
                    ? 'Isolated (separate from page scripts)'
                    : 'Page context (shared with site scripts)'}
                </option>
              ))}
            </select>
          </label>

          <div class={styles.field}>
            <span class={styles.label}>Frame Scope</span>
            <label class={styles.checkboxRow}>
              <input
                type="checkbox"
                checked={allFrames}
                disabled={executing}
                onChange={(event) => {
                  setAllFrames(event.currentTarget.checked);
                  setConfirming(false);
                }}
              />
              Run in all accessible frames (top + iframes)
            </label>
          </div>
        </div>

        <p class={styles.hint}>{selectedTool.description}</p>

        {selectedTab !== null && !selectedTab.eligible ? (
          <Notice tone="warning">
            {selectedTab.restrictionReason ?? 'This tab cannot be scripted.'}
          </Notice>
        ) : null}

        {world === 'MAIN' ? (
          <Notice tone="warning">
            <strong>Page context execution:</strong> runs alongside the site&apos;s own JavaScript.
            Page scripts can observe or interfere with this action, though they cannot access PwnTab
            data or permissions.
          </Notice>
        ) : null}

        {selectedTool.params.length > 0 ? (
          <div class={styles.stack}>
            {selectedTool.params.map((field) => {
              const currentVal = params[field.key];
              if (field.kind === 'checkbox') {
                return (
                  <label key={field.key} class={styles.checkboxRow}>
                    <input
                      type="checkbox"
                      checked={currentVal === true}
                      disabled={executing}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        setParams((prev) => ({ ...prev, [field.key]: checked }));
                        setConfirming(false);
                      }}
                    />
                    {field.label}
                  </label>
                );
              }
              if (field.kind === 'textarea') {
                return (
                  <label key={field.key} class={styles.field}>
                    <span class={styles.label}>{field.label}</span>
                    <textarea
                      class={styles.textarea}
                      placeholder={field.placeholder}
                      value={typeof currentVal === 'string' ? currentVal : ''}
                      disabled={executing}
                      onInput={(event) => {
                        const value = event.currentTarget.value;
                        setParams((prev) => ({ ...prev, [field.key]: value }));
                        setConfirming(false);
                      }}
                    />
                    {field.description !== undefined ? (
                      <span class={styles.hint}>{field.description}</span>
                    ) : null}
                  </label>
                );
              }
              return (
                <label key={field.key} class={styles.field}>
                  <span class={styles.label}>{field.label}</span>
                  <input
                    type="text"
                    class={styles.input}
                    placeholder={field.placeholder}
                    value={typeof currentVal === 'string' ? currentVal : ''}
                    disabled={executing}
                    onInput={(event) => {
                      const value = event.currentTarget.value;
                      setParams((prev) => ({ ...prev, [field.key]: value }));
                      setConfirming(false);
                    }}
                  />
                  {field.description !== undefined ? (
                    <span class={styles.hint}>{field.description}</span>
                  ) : null}
                </label>
              );
            })}
          </div>
        ) : null}

        {confirming && selectedTab !== null ? (
          <div class={styles.confirmBox} role="alert">
            <div>
              Confirm running <strong>{selectedTool.name}</strong> ({selectedTool.riskLevel}) on tab{' '}
              <strong>#{selectedTab.id}</strong> (
              <code>{selectedTab.origin || selectedTab.url}</code>) in container{' '}
              <strong>
                {containerNameByStoreId.get(selectedTab.cookieStoreId) ?? selectedTab.cookieStoreId}
              </strong>{' '}
              ({world === 'MAIN' ? 'page context' : 'isolated context'},{' '}
              {allFrames ? 'all frames' : 'top frame only'})?
            </div>
            <div class={styles.actions}>
              <Button variant="primary" disabled={executing} onClick={handleConfirmExecute}>
                {executing ? 'Executing...' : 'Confirm & Execute'}
              </Button>
              <Button
                variant="secondary"
                disabled={executing}
                onClick={() => {
                  setConfirming(false);
                }}
              >
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <div class={styles.actions}>
            <Button
              variant={selectedTool.riskLevel === 'mutating' ? 'danger' : 'primary'}
              disabled={executing || !selectedTab?.eligible}
              onClick={handleRequestConfirm}
            >
              Review &amp; Execute
            </Button>
            <Button
              variant="secondary"
              disabled={loadingTabs || executing}
              onClick={() => {
                void refreshTabs();
              }}
            >
              {loadingTabs ? 'Refreshing tabs...' : 'Refresh Tabs'}
            </Button>
          </div>
        )}
      </Card>

      <Card
        title="Execution History"
        description="Recent results from this session. Output is displayed as plain text."
        headerAction={
          <Button variant="secondary" disabled={history.length === 0} onClick={clearHistory}>
            Clear History
          </Button>
        }
      >
        {history.length === 0 ? (
          <div class={styles.empty}>
            No toolbox executions yet. Select an eligible tab and confirm an action above.
          </div>
        ) : (
          <div class={styles.stack}>
            {history.map((report) => (
              <article key={report.id} class={styles.reportCard}>
                <div class={styles.reportHeader}>
                  <div class={styles.badges}>
                    <strong>{report.toolName}</strong>
                    <Badge tone={report.riskLevel === 'mutating' ? 'warning' : 'neutral'}>
                      {report.riskLevel}
                    </Badge>
                    <Badge tone="accent">
                      {report.world === 'MAIN' ? 'Page context' : 'Isolated'}
                    </Badge>
                    <Badge tone="neutral">
                      tab #{report.tabId} · {report.tabOrigin}
                    </Badge>
                    <Badge tone="neutral">
                      {report.allFrames ? 'all frames' : 'top frame'} · {report.durationMs}ms
                    </Badge>
                  </div>
                  <span class={styles.hint}>
                    {new Date(report.executedAt).toLocaleTimeString()}
                  </span>
                </div>

                {report.frames.map((frame) => (
                  <div key={`${report.id}-f-${String(frame.frameId)}`} class={styles.field}>
                    <span class={styles.label}>
                      Frame {frame.frameId}{' '}
                      {frame.ok ? (frame.truncated ? '(truncated)' : '') : '(error)'}
                    </span>
                    {frame.ok ? (
                      <pre class={styles.output}>{frame.resultJson ?? 'null'}</pre>
                    ) : (
                      <Notice tone="danger">{frame.error ?? 'Execution failed.'}</Notice>
                    )}
                  </div>
                ))}
              </article>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}
