import type { ComponentChildren } from 'preact';
import { cx } from './cx';
import styles from './Notice.module.css';

type NoticeProps = {
  tone?: 'warning' | 'danger';
  children: ComponentChildren;
};

export function Notice({ tone = 'warning', children }: NoticeProps) {
  return (
    <p role="alert" class={cx(styles.banner, tone === 'danger' && styles.danger)}>
      {children}
    </p>
  );
}
