import { useMemo, useState } from 'preact/hooks';
import { Badge } from '../../../components/ui/Badge';
import { Button } from '../../../components/ui/Button';
import { cx } from '../../../components/ui/cx';
import {
  MATCH_REPLACE_ALLOWED_FLAGS,
  MATCH_REPLACE_FLAG_LABELS,
  reindexMatchReplaceRules,
  sortMatchReplaceRules,
  type MatchReplaceFlag,
  type MatchReplaceRule,
} from '../../../lib/domain/request-policy';
import { validateMatchReplaceRule } from '../../../lib/validation/config-schema';
import styles from './RuleEditors.module.css';

type MatchReplaceEditorProps = {
  containerEnabled: boolean;
  rules: readonly MatchReplaceRule[];
  saving?: boolean;
  onSaveRules: (nextRules: readonly MatchReplaceRule[]) => Promise<void>;
};

type MatchReplaceDraft = {
  id: string;
  pattern: string;
  replacement: string;
  flags: MatchReplaceFlag[];
  enabled: boolean;
  order: number;
};

function parseAllowedFlags(raw: string): MatchReplaceFlag[] {
  const result: MatchReplaceFlag[] = [];
  for (const ch of MATCH_REPLACE_ALLOWED_FLAGS) {
    if (raw.includes(ch)) {
      result.push(ch);
    }
  }
  return result;
}

function createEmptyDraft(nextOrder: number): MatchReplaceDraft {
  return {
    id: crypto.randomUUID(),
    pattern: '',
    replacement: '',
    flags: [],
    enabled: true,
    order: nextOrder,
  };
}

function draftFromRule(rule: MatchReplaceRule): MatchReplaceDraft {
  return {
    id: rule.id,
    pattern: rule.pattern,
    replacement: rule.replacement,
    flags: parseAllowedFlags(rule.flags),
    enabled: rule.enabled,
    order: rule.order,
  };
}

export function MatchReplaceEditor({
  containerEnabled,
  rules,
  saving = false,
  onSaveRules,
}: MatchReplaceEditorProps) {
  const sortedRules = useMemo(() => sortMatchReplaceRules(rules), [rules]);

  const [editingMode, setEditingMode] = useState<'none' | 'create' | 'edit'>('none');
  const [draft, setDraft] = useState<MatchReplaceDraft>(() => createEmptyDraft(rules.length));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const openCreate = (): void => {
    setFeedback(null);
    setConfirmDeleteId(null);
    setFieldErrors({});
    setDraft(createEmptyDraft(sortedRules.length));
    setEditingMode('create');
  };

  const openEdit = (rule: MatchReplaceRule): void => {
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

  const toggleFlag = (flag: MatchReplaceFlag): void => {
    setDraft((prev) => {
      const hasFlag = prev.flags.includes(flag);
      const next = hasFlag ? prev.flags.filter((item) => item !== flag) : [...prev.flags, flag];
      return {
        ...prev,
        flags: MATCH_REPLACE_ALLOWED_FLAGS.filter((item) => next.includes(item)),
      };
    });
  };

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    const candidate = {
      id: draft.id,
      pattern: draft.pattern,
      replacement: draft.replacement,
      flags: draft.flags.join(''),
      enabled: draft.enabled,
      order: draft.order,
      target: 'request-header-value' as const,
    };

    const validation = validateMatchReplaceRule(candidate);
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      return;
    }

    setFieldErrors({});
    const updatedList =
      editingMode === 'create'
        ? [...sortedRules, validation.data]
        : sortedRules.map((item) => (item.id === validation.data.id ? validation.data : item));

    const reindexed = reindexMatchReplaceRules(updatedList);
    void onSaveRules(reindexed)
      .then(() => {
        setEditingMode('none');
        setFeedback(
          editingMode === 'create'
            ? 'Added Match & Replace rule.'
            : 'Updated Match & Replace rule.',
        );
      })
      .catch(() => undefined);
  };

  const handleToggleEnabled = (rule: MatchReplaceRule, enabled: boolean): void => {
    setFeedback(null);
    const nextRules = sortedRules.map((item) =>
      item.id === rule.id ? { ...item, enabled } : item,
    );
    void onSaveRules(reindexMatchReplaceRules(nextRules)).catch(() => undefined);
  };

  const handleMove = (index: number, direction: -1 | 1): void => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sortedRules.length) {
      return;
    }
    const copy = [...sortedRules];
    const current = copy[index];
    const swap = copy[targetIndex];
    if (current === undefined || swap === undefined) {
      return;
    }
    copy[index] = swap;
    copy[targetIndex] = current;
    setFeedback(null);
    void onSaveRules(reindexMatchReplaceRules(copy)).catch(() => undefined);
  };

  const handleDelete = (id: string): void => {
    setFeedback(null);
    const remaining = sortedRules.filter((item) => item.id !== id);
    void onSaveRules(reindexMatchReplaceRules(remaining))
      .then(() => {
        setConfirmDeleteId(null);
        setFeedback('Deleted Match & Replace rule.');
      })
      .catch(() => undefined);
  };

  return (
    <div class={styles.container}>
      <div class={styles.toolbar}>
        <p class={styles.scopeNote}>
          Target: <strong>Request header values only</strong>. Runs in listed order before custom
          header set/remove rules. Request bodies, URLs, header names, and response headers are not
          modified.
        </p>
        {editingMode === 'none' ? (
          <Button variant="secondary" disabled={saving} onClick={openCreate}>
            + Add M&amp;R rule
          </Button>
        ) : null}
      </div>

      {!containerEnabled && sortedRules.some((rule) => rule.enabled) ? (
        <p class={styles.errorText}>
          This container is disabled in PwnTab. Enable it above for Match &amp; Replace rules to
          apply.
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
            {editingMode === 'create'
              ? 'New Match & Replace rule (request header values)'
              : 'Edit Match & Replace rule (request header values)'}
          </h4>

          <div class={styles.field}>
            <label htmlFor="mr-pattern" class={styles.label}>
              Regex pattern
            </label>
            <input
              id="mr-pattern"
              type="text"
              class={cx(
                styles.input,
                styles.monoInput,
                fieldErrors.pattern !== undefined && styles.inputInvalid,
              )}
              placeholder="e.g. Firefox/\\d+"
              value={draft.pattern}
              disabled={saving}
              aria-invalid={fieldErrors.pattern !== undefined}
              aria-describedby={
                fieldErrors.pattern !== undefined ? 'mr-pattern-err' : 'mr-pattern-help'
              }
              onInput={(event) => {
                setDraft((prev) => ({ ...prev, pattern: event.currentTarget.value }));
                if (fieldErrors.pattern !== undefined) {
                  setFieldErrors((prev) => {
                    const { pattern: _removed, ...rest } = prev;
                    return rest;
                  });
                }
              }}
            />
            {fieldErrors.pattern !== undefined ? (
              <p id="mr-pattern-err" role="alert" class={styles.errorText}>
                {fieldErrors.pattern}
              </p>
            ) : (
              <p id="mr-pattern-help" class={styles.helperText}>
                JavaScript regular expression syntax. Compiled once when saved; invalid patterns are
                rejected and isolated.
              </p>
            )}
          </div>

          <fieldset class={styles.fieldset}>
            <legend class={styles.legend}>Regex flags</legend>
            <div class={styles.flagGrid}>
              {MATCH_REPLACE_ALLOWED_FLAGS.map((flag) => (
                <label key={flag} class={styles.checkChip} title={MATCH_REPLACE_FLAG_LABELS[flag]}>
                  <input
                    type="checkbox"
                    checked={draft.flags.includes(flag)}
                    disabled={saving}
                    onChange={() => {
                      toggleFlag(flag);
                    }}
                  />
                  <span class={styles.monoText}>{flag}</span>
                  <span>{MATCH_REPLACE_FLAG_LABELS[flag]}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div class={styles.field}>
            <label htmlFor="mr-replacement" class={styles.label}>
              Replacement value
            </label>
            <input
              id="mr-replacement"
              type="text"
              class={cx(
                styles.input,
                styles.monoInput,
                fieldErrors.replacement !== undefined && styles.inputInvalid,
              )}
              placeholder="Supports capture groups like $1, $2 (empty removes match)"
              value={draft.replacement}
              disabled={saving}
              aria-invalid={fieldErrors.replacement !== undefined}
              aria-describedby={
                fieldErrors.replacement !== undefined ? 'mr-replacement-err' : undefined
              }
              onInput={(event) => {
                setDraft((prev) => ({ ...prev, replacement: event.currentTarget.value }));
                if (fieldErrors.replacement !== undefined) {
                  setFieldErrors((prev) => {
                    const { replacement: _removed, ...rest } = prev;
                    return rest;
                  });
                }
              }}
            />
            {fieldErrors.replacement !== undefined ? (
              <p id="mr-replacement-err" role="alert" class={styles.errorText}>
                {fieldErrors.replacement}
              </p>
            ) : null}
          </div>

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

      {sortedRules.length === 0 ? (
        <p class={styles.emptyText}>No Match &amp; Replace rules configured for this container.</p>
      ) : (
        <ul class={styles.ruleList} aria-label="Match and Replace rules">
          {sortedRules.map((rule, index) => {
            const validation = validateMatchReplaceRule(rule);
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
                      aria-label={`Enable Match and Replace rule ${String(index + 1)}`}
                      onChange={(event) => {
                        handleToggleEnabled(rule, event.currentTarget.checked);
                      }}
                    />
                    <div class={styles.ruleContent}>
                      <div class={styles.ruleTitleLine}>
                        <span class={styles.orderIndex}>#{index + 1}</span>
                        <span class={styles.monoText}>
                          /{rule.pattern}/{rule.flags}
                        </span>
                        {rule.flags.length > 0 ? (
                          <Badge tone="neutral">flags: {rule.flags}</Badge>
                        ) : null}
                        {!rule.enabled ? <Badge tone="neutral">Off</Badge> : null}
                        {!validation.ok ? <Badge tone="danger">Invalid (skipped)</Badge> : null}
                      </div>
                      <span class={styles.mutedMono}>
                        → {rule.replacement.length > 0 ? rule.replacement : '(empty string)'}
                      </span>
                      {!validation.ok ? (
                        <span class={styles.errorText}>{validation.error}</span>
                      ) : null}
                    </div>
                  </div>

                  <div class={styles.ruleActions}>
                    <button
                      type="button"
                      class={styles.smallButton}
                      disabled={saving || index === 0}
                      aria-label={`Move rule ${String(index + 1)} up`}
                      onClick={() => {
                        handleMove(index, -1);
                      }}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      class={styles.smallButton}
                      disabled={saving || index === sortedRules.length - 1}
                      aria-label={`Move rule ${String(index + 1)} down`}
                      onClick={() => {
                        handleMove(index, 1);
                      }}
                    >
                      ↓
                    </button>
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
                    <span>Delete Match &amp; Replace rule #{index + 1}?</span>
                    <div class={styles.ruleActions}>
                      <button
                        type="button"
                        class={cx(styles.smallButton, styles.smallDanger)}
                        disabled={saving}
                        onClick={() => {
                          handleDelete(rule.id);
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
