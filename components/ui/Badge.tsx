import type { ComponentChildren } from 'preact';
import { cx } from './cx';
import styles from './Badge.module.css';

export type BadgeTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger';

type BadgeProps = {
  children: ComponentChildren;
  tone?: BadgeTone;
  showDot?: boolean;
};

export function Badge({ children, tone = 'neutral', showDot = false }: BadgeProps) {
  return (
    <span class={cx(styles.badge, styles[tone])}>
      {showDot ? <span class={styles.dot} aria-hidden="true" /> : null}
      {children}
    </span>
  );
}
