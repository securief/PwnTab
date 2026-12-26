import { useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { cx } from '../../../components/ui/cx';
import {
  HEADER_RULE_RESOURCE_TYPES,
  HEADER_RULE_RESOURCE_TYPE_LABELS,
  isSensitiveHeaderName,
  type HeaderRule,
  type HeaderRuleAction,
  type HeaderRuleResourceType,
} from '../../../lib/domain/request-policy';
import { validateHeaderRule } from '../../../lib/validation/config-schema';
import styles from './RuleEditors.module.css';

type HeaderRulesEditorProps = {
  containerEnabled: boolean;
  rules: readonly HeaderRule[];
  saving?: boolean;
  onSaveRules: (nextRules: readonly HeaderRule[]) => Promise<void>;
};

type HeaderDraft = {
  id: string;
  action: HeaderRuleAction;
  name: string;
  value: string;
  enabled: boolean;
  resourceTypes: HeaderRuleResourceType[];
};

function createEmptyDraft(): HeaderDraft {
  return {
    id: crypto.randomUUID(),
    action: 'set',
    name: '',
    value: '',
    enabled: true,
    resourceTypes: [],
  };
}

function draftFromRule(rule: HeaderRule): HeaderDraft {
  return {
    id: rule.id,
    action: rule.action,
    name: rule.name,
    value: rule.value,
    enabled: rule.enabled,
    resourceTypes: rule.resourceTypes !== undefined ? [...rule.resourceTypes] : [],
  };
}

function maskHeaderValue(value: string): string {
  if (value.length === 0) {
    return '(empty)';
  }
  return '••••••••';
}

export function HeaderRulesEditor({
  containerEnabled,
  rules,
  saving = false,
  onSaveRules,
}: HeaderRulesEditorProps) {
  const [editingMode, setEditingMode] = useState<'none' | 'create' | 'edit'>('none');
  const [draft, setDraft] = useState<HeaderDraft>(createEmptyDraft);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [revealedIds, setRevealedIds] = useState<ReadonlySet<string>>(new Set());
  const [feedback, setFeedback] = useState<string | null>(null);

  const openCreate = (): void => {
    setFeedback(null);
    setConfirmDeleteId(null);
    setFieldErrors({});
    setDraft(createEmptyDraft());
    setEditingMode('create');
  };

  const openEdit = (rule: HeaderRule): void => {
    setFeedback(null);
    setConfirmDeleteId(null);
    setFieldErrors({});
    setDraft(draftFromRule(rule));
    setEditingMode('edit');
  };

  const closeForm = (): void => {
    setEditingMode('none');
    setFieldErrors({});
  };

  const toggleReveal = (id: string): void => {
    setRevealedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleResourceType = (type: HeaderRuleResourceType): void => {
    setDraft((prev) => {
      const exists = prev.resourceTypes.includes(type);
      return {
        ...prev,
        resourceTypes: exists
          ? prev.resourceTypes.filter((item) => item !== type)
          : [...prev.resourceTypes, type],
      };
    });
  };

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    const candidate = {
      id: draft.id,
      action: draft.action,
      name: draft.name,
      value: draft.action === 'remove' ? '' : draft.value,
      enabled: draft.enabled,
      ...(draft.resourceTypes.length > 0 ? { resourceTypes: draft.resourceTypes } : {}),
    };

    const validation = validateHeaderRule(candidate);
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    const nextRules =
      editingMode === 'create'
        ? [...rules, validation.data]
        : rules.map((rule) => (rule.id === validation.data.id ? validation.data : rule));

    void onSaveRules(nextRules)
      .then(() => {
        setEditingMode('none');
        setFeedback(
          editingMode === 'create'
            ? `Added header rule "${validation.data.name}".`
            : `Updated header rule "${validation.data.name}".`,
        );
      })
      .catch(() => undefined);
  };

  const handleToggleEnabled = (rule: HeaderRule, enabled: boolean): void => {
    setFeedback(null);
    const nextRules = rules.map((item) => (item.id === rule.id ? { ...item, enabled } : item));
    void onSaveRules(nextRules).catch(() => undefined);
  };

  const handleDelete = (id: string, name: string): void => {
    setFeedback(null);
    const nextRules = rules.filter((item) => item.id !== id);
    void onSaveRules(nextRules)
      .then(() => {
        setConfirmDeleteId(null);
        setFeedback(`Deleted header rule "${name}".`);
      })
      .catch(() => undefined);
  };

  return (
    <div class={styles.container}>
      <div class={styles.toolbar}>
        <p class={styles.scopeNote}>
          Applies to HTTP/HTTPS requests in this container only. <strong>Set</strong> replaces the
          first case-insensitive match and removes duplicates; <strong>Remove</strong> deletes all
          matching headers.
        </p>
        {editingMode === 'none' ? (
          <Button variant="secondary" disabled={saving} onClick={openCreate}>
            + Add header rule
          </Button>
        ) : null}
      </div>

      {!containerEnabled && rules.some((rule) => rule.enabled) ? (
        <p class={styles.errorText}>
          This container is disabled in PwnTab. Enable it above for header rules to apply.
        </p>
      ) : null}

      {feedback !== null ? (
        <p role="status" class={styles.statusText}>
          {feedback}
        </p>
      ) : null}

      {editingMode !== 'none' ? (
        <form class={styles.formPanel} onSubmit={handleSubmit} noValidate>
          <h4 class={styles.formTitle}>
            {editingMode === 'create' ? 'New custom header rule' : 'Edit custom header rule'}
          </h4>

          <div class={styles.formGrid}>
            <div class={styles.field}>
              <label htmlFor="header-rule-action" class={styles.label}>
                Action
              </label>
              <select
                id="header-rule-action"
                class={styles.select}
                value={draft.action}
                disabled={saving}
                onChange={(event) => {
                  const value = event.currentTarget.value as HeaderRuleAction;
                  setDraft((prev) => ({
                    ...prev,
                    action: value,
                    value: value === 'remove' ? '' : prev.value,
                  }));
                }}
              >
                <option value="set">Set header</option>
                <option value="remove">Remove header</option>
              </select>
            </div>

            <div class={styles.field}>
              <label htmlFor="header-rule-name" class={styles.label}>
                Header name
              </label>
              <input
                id="header-rule-name"
                type="text"
                class={cx(
                  styles.input,
                  styles.monoInput,
                  fieldErrors.name !== undefined && styles.inputInvalid,
                )}
                placeholder="e.g. X-Test-Identity"
                value={draft.name}
                disabled={saving}
                aria-invalid={fieldErrors.name !== undefined}
                aria-describedby={
                  fieldErrors.name !== undefined ? 'header-rule-name-err' : undefined
                }
                onInput={(event) => {
                  setDraft((prev) => ({ ...prev, name: event.currentTarget.value }));
                  if (fieldErrors.name !== undefined) {
                    setFieldErrors((prev) => {
                      const { name: _removed, ...rest } = prev;
                      return rest;
                    });
                  }
                }}
              />
              {fieldErrors.name !== undefined ? (
                <p id="header-rule-name-err" role="alert" class={styles.errorText}>
                  {fieldErrors.name}
                </p>
              ) : null}
            </div>
          </div>

          {draft.action === 'set' ? (
            <div class={styles.field}>
              <label htmlFor="header-rule-value" class={styles.label}>
                Header value
              </label>
              <input
                id="header-rule-value"
                type={isSensitiveHeaderName(draft.name) ? 'password' : 'text'}
                class={cx(
                  styles.input,
                  styles.monoInput,
                  fieldErrors.value !== undefined && styles.inputInvalid,
                )}
                placeholder="Value to set"
                value={draft.value}
                disabled={saving}
                aria-invalid={fieldErrors.value !== undefined}
                aria-describedby={
                  fieldErrors.value !== undefined
                    ? 'header-rule-value-err'
                    : 'header-rule-value-help'
                }
                onInput={(event) => {
                  setDraft((prev) => ({ ...prev, value: event.currentTarget.value }));
                  if (fieldErrors.value !== undefined) {
                    setFieldErrors((prev) => {
                      const { value: _removed, ...rest } = prev;
                      return rest;
                    });
                  }
                }}
              />
              {fieldErrors.value !== undefined ? (
                <p id="header-rule-value-err" role="alert" class={styles.errorText}>
                  {fieldErrors.value}
                </p>
              ) : isSensitiveHeaderName(draft.name) ? (
                <p id="header-rule-value-help" class={styles.helperText}>
                  Sensitive header detected — masked in UI and stored locally only. Avoid storing
                  production credentials.
                </p>
              ) : (
                <p id="header-rule-value-help" class={styles.helperText}>
                  CR, LF, and NUL characters are rejected. Firefox may still restrict forbidden
                  browser-managed headers.
                </p>
              )}
            </div>
          ) : null}

          <fieldset class={styles.fieldset}>
            <legend class={styles.legend}>
              Resource types (optional — leave unchecked for all HTTP/HTTPS requests)
            </legend>
            <div class={styles.chipGrid}>
              {HEADER_RULE_RESOURCE_TYPES.map((type) => (
                <label key={type} class={styles.checkChip}>
                  <input
                    type="checkbox"
                    checked={draft.resourceTypes.includes(type)}
                    disabled={saving}
                    onChange={() => {
                      toggleResourceType(type);
                    }}
                  />
                  <span>{HEADER_RULE_RESOURCE_TYPE_LABELS[type]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <label class={styles.toggleLabel}>
            <input
              type="checkbox"
              class={styles.checkbox}
              checked={draft.enabled}
              disabled={saving}
              onChange={(event) => {
                setDraft((prev) => ({ ...prev, enabled: event.currentTarget.checked }));
              }}
            />
            <span>Rule enabled</span>
          </label>

          <div class={styles.formActions}>
            <Button variant="secondary" disabled={saving} onClick={closeForm}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving...' : editingMode === 'create' ? 'Add rule' : 'Save rule'}
            </Button>
          </div>
        </form>
      ) : null}

      {rules.length === 0 ? (
        <p class={styles.emptyText}>
          No custom request header rules configured for this container.
        </p>
      ) : (
        <ul class={styles.ruleList} aria-label="Custom request header rules">
          {rules.map((rule) => {
            const validation = validateHeaderRule(rule);
            const isSensitive = isSensitiveHeaderName(rule.name);
            const isRevealed = revealedIds.has(rule.id);
            const isConfirming = confirmDeleteId === rule.id;

            return (
              <li
                key={rule.id}
                class={cx(
                  styles.ruleRow,
                  !rule.enabled && styles.ruleRowDisabled,
                  !validation.ok && styles.ruleRowInvalid,
                )}
              >
                <div class={styles.ruleTop}>
                  <div class={styles.ruleLead}>
                    <input
                      type="checkbox"
                      class={styles.checkbox}
                      checked={rule.enabled}
                      disabled={saving}
                      aria-label={`Enable header rule ${rule.name}`}
                      onChange={(event) => {
                        handleToggleEnabled(rule, event.currentTarget.checked);
                      }}
                    />
                    <div class={styles.ruleContent}>
                      <div class={styles.ruleTitleLine}>
                        <Badge tone={rule.action === 'set' ? 'accent' : 'warning'}>
                          {rule.action === 'set' ? 'SET' : 'REMOVE'}
                        </Badge>
                        <span class={styles.monoText}>{rule.name}</span>
                        {!rule.enabled ? <Badge tone="neutral">Off</Badge> : null}
                        {!validation.ok ? <Badge tone="danger">Invalid (skipped)</Badge> : null}
                      </div>

                      {rule.action === 'set' ? (
                        <span class={styles.mutedMono}>
                          {isSensitive && !isRevealed
                            ? maskHeaderValue(rule.value)
                            : rule.value || '(empty)'}
                        </span>
                      ) : null}

                      <span class={styles.helperText}>
                        Scope:{' '}
                        {rule.resourceTypes !== undefined && rule.resourceTypes.length > 0
                          ? rule.resourceTypes.join(', ')
                          : 'All HTTP/HTTPS resource types'}
                      </span>

                      {!validation.ok ? (
                        <span class={styles.errorText}>{validation.error}</span>
                      ) : null}
                    </div>
                  </div>

                  <div class={styles.ruleActions}>
                    {rule.action === 'set' && isSensitive ? (
                      <button
                        type="button"
                        class={styles.smallButton}
                        onClick={() => {
                          toggleReveal(rule.id);
                        }}
                      >
                        {isRevealed ? 'Hide' : 'Show'}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      class={styles.smallButton}
                      disabled={saving}
                      onClick={() => {
                        openEdit(rule);
                      }}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      class={cx(styles.smallButton, styles.smallDanger)}
                      disabled={saving}
                      onClick={() => {
                        setConfirmDeleteId(rule.id);
                      }}
                    >
                      Delete
                    </button>
                  </div>
                </div>

                {isConfirming ? (
                  <div class={styles.confirmBar} role="alert">
                    <span>Delete header rule &ldquo;{rule.name}&rdquo;?</span>
                    <div class={styles.ruleActions}>
                      <button
                        type="button"
                        class={cx(styles.smallButton, styles.smallDanger)}
                        disabled={saving}
                        onClick={() => {
                          handleDelete(rule.id, rule.name);
                        }}
                      >
                        Confirm delete
                      </button>
                      <button
                        type="button"
                        class={styles.smallButton}
                        disabled={saving}
                        onClick={() => {
                          setConfirmDeleteId(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
