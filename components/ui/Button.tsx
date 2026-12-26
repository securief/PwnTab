import type { ComponentChildren } from 'preact';
import { cx } from './cx';
import styles from './Button.module.css';

export type ButtonVariant = 'primary' | 'secondary' | 'danger';

type ButtonProps = {
  children: ComponentChildren;
  variant?: ButtonVariant;
  type?: 'button' | 'submit' | 'reset';
  disabled?: boolean;
  fullWidth?: boolean;
  onClick?: () => void;
};

export function Button({
  children,
  variant = 'secondary',
  type = 'button',
  disabled = false,
  fullWidth = false,
  onClick,
}: ButtonProps) {
  return (
    <button
      type={type}
      class={cx(styles.button, styles[variant], fullWidth && styles.fullWidth)}
      disabled={disabled}
      onClick={onClick}
    >
      {children}
    </button>
  );
}
