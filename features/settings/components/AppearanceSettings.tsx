import { cx } from '../../../components/ui/cx';
import type { ResolvedTheme } from '../../../lib/browser/theme';
import type { ThemeMode } from '../../../lib/domain/config';
import styles from './AppearanceSettings.module.css';

type AppearanceSettingsProps = {
  theme: ThemeMode;
  systemTheme: ResolvedTheme;
  disabled?: boolean;
  compact?: boolean;
  name?: string;
  onChange: (theme: ThemeMode) => void;
};

type ThemeOption = {
  value: ThemeMode;
  label: string;
  hint: string;
};

export function AppearanceSettings({
  theme,
  systemTheme,
  disabled = false,
  compact = false,
  name = 'pwntab-theme',
  onChange,
}: AppearanceSettingsProps) {
  const options: readonly ThemeOption[] = [
    {
      value: 'system',
      label: 'System',
      hint: `Currently ${systemTheme}`,
    },
    {
      value: 'light',
      label: 'Light',
      hint: 'Always light',
    },
    {
      value: 'dark',
      label: 'Dark',
      hint: 'Always dark',
    },
  ];

  const groupClass = cx(styles.options, !compact && styles.optionsWide);

  return (
    <fieldset class={styles.fieldset}>
      <legend class={styles.legend}>Color theme</legend>
      <div class={groupClass}>
        {options.map((option) => (
          <label key={option.value} class={cx(styles.option, compact && styles.optionCompact)}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={theme === option.value}
              disabled={disabled}
              class={styles.radio}
              onChange={() => {
                onChange(option.value);
              }}
            />
            <span class={styles.label}>{option.label}</span>
            {compact ? null : <span class={styles.hint}>{option.hint}</span>}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
