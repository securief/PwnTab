import { useEffect, useState } from 'preact/hooks';
import { Button } from '../../../components/ui/Button';
import { cx } from '../../../components/ui/cx';
import { MAX_CONTAINER_NAME_LENGTH, MAX_CONTAINER_NOTE_LENGTH } from '../../../lib/constants';
import {
  CONTAINER_COLORS,
  CONTAINER_COLOR_CODES,
  CONTAINER_COLOR_LABELS,
  CONTAINER_ICONS,
  CONTAINER_ICON_LABELS,
  type ContainerColor,
  type ContainerIcon as ContainerIconName,
  type CreateContainerInput,
} from '../../../lib/domain/container';
import { validateCreateContainerInput } from '../../../lib/validation/config-schema';
import { ContainerIcon } from './ContainerIcon';
import styles from './ContainerForm.module.css';

export type ContainerFormValues = {
  readonly name: CreateContainerInput['name'];
  readonly color: CreateContainerInput['color'];
  readonly icon: CreateContainerInput['icon'];
  readonly note: CreateContainerInput['note'];
  readonly enabled: CreateContainerInput['enabled'];
  readonly sendBurpHeaders: boolean;
};

type ContainerFormProps = {
  initialValues: ContainerFormValues;
  submitLabel: string;
  submitting?: boolean;
  onSubmit: (values: ContainerFormValues) => Promise<void>;
  onCancel?: () => void;
  showResetOnDirty?: boolean;
};

export function ContainerForm({
  initialValues,
  submitLabel,
  submitting = false,
  onSubmit,
  onCancel,
  showResetOnDirty = false,
}: ContainerFormProps) {
  const [name, setName] = useState(initialValues.name);
  const [color, setColor] = useState<ContainerColor>(initialValues.color);
  const [icon, setIcon] = useState<ContainerIconName>(initialValues.icon);
  const [note, setNote] = useState(initialValues.note);
  const [enabled, setEnabled] = useState(initialValues.enabled);
  const [sendBurpHeaders, setSendBurpHeaders] = useState(initialValues.sendBurpHeaders);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setName(initialValues.name);
    setColor(initialValues.color);
    setIcon(initialValues.icon);
    setNote(initialValues.note);
    setEnabled(initialValues.enabled);
    setSendBurpHeaders(initialValues.sendBurpHeaders);
    setFieldErrors({});
  }, [
    initialValues.name,
    initialValues.color,
    initialValues.icon,
    initialValues.note,
    initialValues.enabled,
    initialValues.sendBurpHeaders,
  ]);

  const isDirty =
    name !== initialValues.name ||
    color !== initialValues.color ||
    icon !== initialValues.icon ||
    note !== initialValues.note ||
    enabled !== initialValues.enabled ||
    sendBurpHeaders !== initialValues.sendBurpHeaders;

  const selectedColorCode = CONTAINER_COLOR_CODES[color];

  const handleSubmit = (event: SubmitEvent): void => {
    event.preventDefault();
    const validation = validateCreateContainerInput({
      name,
      color,
      icon,
      note,
      enabled,
      sendBurpHeaders,
    });
    if (!validation.ok) {
      setFieldErrors(validation.fieldErrors);
      return;
    }
    setFieldErrors({});
    void onSubmit({
      ...validation.data,
      sendBurpHeaders: validation.data.sendBurpHeaders ?? sendBurpHeaders,
    });
  };

  const handleDiscard = (): void => {
    setName(initialValues.name);
    setColor(initialValues.color);
    setIcon(initialValues.icon);
    setNote(initialValues.note);
    setEnabled(initialValues.enabled);
    setSendBurpHeaders(initialValues.sendBurpHeaders);
    setFieldErrors({});
  };

  const nameError = fieldErrors.name;
  const noteError = fieldErrors.note;

  return (
    <form class={styles.form} onSubmit={handleSubmit} noValidate>
      <div class={styles.section}>
        <h3 class={styles.sectionTitle}>Identity · Synced with Firefox</h3>

        <div class={styles.field}>
          <div class={styles.labelRow}>
            <label htmlFor="container-name" class={styles.label}>
              Container name
            </label>
            <span class={styles.counter}>
              {name.trim().length}/{MAX_CONTAINER_NAME_LENGTH}
            </span>
          </div>
          <input
            id="container-name"
            type="text"
            class={cx(styles.input, nameError !== undefined && styles.inputInvalid)}
            value={name}
            maxLength={MAX_CONTAINER_NAME_LENGTH + 16}
            placeholder="e.g. Admin, Low-Priv User, Unauthenticated"
            disabled={submitting}
            aria-invalid={nameError !== undefined}
            aria-describedby={nameError !== undefined ? 'container-name-error' : undefined}
            onInput={(event) => {
              setName(event.currentTarget.value);
              if (nameError !== undefined) {
                setFieldErrors((prev) => {
                  const { name: _removed, ...rest } = prev;
                  return rest;
                });
              }
            }}
          />
          {nameError !== undefined && nameError.length > 0 ? (
            <p id="container-name-error" role="alert" class={styles.errorText}>
              {nameError}
            </p>
          ) : null}
        </div>

        <fieldset class={styles.fieldset}>
          <legend class={styles.legend}>Color</legend>
          <div class={styles.colorGrid}>
            {CONTAINER_COLORS.map((colorOption) => (
              <label key={colorOption} class={styles.pickerOption}>
                <input
                  type="radio"
                  name="container-color"
                  value={colorOption}
                  checked={color === colorOption}
                  disabled={submitting}
                  class={styles.hiddenRadio}
                  onChange={() => {
                    setColor(colorOption);
                  }}
                />
                <span
                  class={styles.swatch}
                  style={{ backgroundColor: CONTAINER_COLOR_CODES[colorOption] }}
                  aria-hidden="true"
                />
                <span>{CONTAINER_COLOR_LABELS[colorOption]}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset class={styles.fieldset}>
          <legend class={styles.legend}>Icon</legend>
          <div class={styles.iconGrid}>
            {CONTAINER_ICONS.map((iconOption) => (
              <label key={iconOption} class={styles.pickerOption}>
                <input
                  type="radio"
                  name="container-icon"
                  value={iconOption}
                  checked={icon === iconOption}
                  disabled={submitting}
                  class={styles.hiddenRadio}
                  onChange={() => {
                    setIcon(iconOption);
                  }}
                />
                <ContainerIcon
                  icon={iconOption}
                  color={icon === iconOption ? selectedColorCode : 'currentColor'}
                  size={15}
                />
                <span>{CONTAINER_ICON_LABELS[iconOption]}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </div>

      <div class={styles.section}>
        <h3 class={styles.sectionTitle}>General & Notes · PwnTab only</h3>

        <label class={styles.toggleRow}>
          <input
            type="checkbox"
            class={styles.checkbox}
            checked={enabled}
            disabled={submitting}
            onChange={(event) => {
              setEnabled(event.currentTarget.checked);
            }}
          />
          <span class={styles.toggleText}>
            <span class={styles.label}>Enabled in PwnTab</span>
            <span class={styles.helper}>
              Controls whether per-container proxy overrides, request rules, and security-header
              rules apply to this identity. Does not disable native Firefox container isolation.
            </span>
          </span>
        </label>

        <label class={styles.toggleRow}>
          <input
            type="checkbox"
            class={styles.checkbox}
            checked={sendBurpHeaders}
            disabled={submitting}
            onChange={(event) => {
              setSendBurpHeaders(event.currentTarget.checked);
            }}
          />
          <span class={styles.toggleText}>
            <span class={styles.label}>Include Burp identification headers</span>
            <span class={styles.helper}>
              Only takes effect when Burp identification headers are enabled globally in the Burp
              &amp; Proxy tab. Uncheck to exclude this container.
            </span>
          </span>
        </label>

        <div class={styles.field}>
          <div class={styles.labelRow}>
            <label htmlFor="container-note" class={styles.label}>
              Notes
            </label>
            <span class={styles.counter}>
              {note.length}/{MAX_CONTAINER_NOTE_LENGTH}
            </span>
          </div>
          <textarea
            id="container-note"
            class={cx(styles.textarea, noteError !== undefined && styles.inputInvalid)}
            value={note}
            maxLength={MAX_CONTAINER_NOTE_LENGTH + 32}
            placeholder="Account email, role, scope, or reminders for this container..."
            disabled={submitting}
            aria-invalid={noteError !== undefined}
            aria-describedby={
              noteError !== undefined ? 'container-note-error' : 'container-note-help'
            }
            onInput={(event) => {
              setNote(event.currentTarget.value);
              if (noteError !== undefined) {
                setFieldErrors((prev) => {
                  const { note: _removed, ...rest } = prev;
                  return rest;
                });
              }
            }}
          />
          {noteError !== undefined && noteError.length > 0 ? (
            <p id="container-note-error" role="alert" class={styles.errorText}>
              {noteError}
            </p>
          ) : (
            <p id="container-note-help" class={styles.helper}>
              Stored locally in PwnTab. Avoid pasting passwords or sensitive tokens here.
            </p>
          )}
        </div>
      </div>

      <div class={styles.actions}>
        {showResetOnDirty && isDirty ? (
          <Button variant="secondary" disabled={submitting} onClick={handleDiscard}>
            Discard
          </Button>
        ) : null}
        {onCancel !== undefined ? (
          <Button variant="secondary" disabled={submitting} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button
          type="submit"
          variant="primary"
          disabled={submitting || (showResetOnDirty && !isDirty)}
        >
          {submitting ? 'Saving...' : submitLabel}
        </Button>
      </div>
    </form>
  );
}
