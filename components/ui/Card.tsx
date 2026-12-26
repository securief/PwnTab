import type { ComponentChildren } from 'preact';
import { cx } from './cx';
import styles from './Card.module.css';

type CardProps = {
  title?: string;
  description?: string;
  headerAction?: ComponentChildren;
  compact?: boolean;
  children: ComponentChildren;
};

export function Card({ title, description, headerAction, compact = false, children }: CardProps) {
  const hasHeader = title !== undefined || description !== undefined || headerAction !== undefined;
  return (
    <section class={cx(styles.card, compact && styles.compact)}>
      {hasHeader ? (
        <div class={styles.header}>
          <div class={styles.headingGroup}>
            {title !== undefined ? <h2 class={styles.title}>{title}</h2> : null}
            {description !== undefined ? <p class={styles.description}>{description}</p> : null}
          </div>
          {headerAction}
        </div>
      ) : null}
      {children}
    </section>
  );
}
