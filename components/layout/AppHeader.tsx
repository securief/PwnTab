import type { ComponentChildren } from 'preact';
import { APP_NAME } from '../../lib/constants';
import { Badge } from '../ui/Badge';
import { cx } from '../ui/cx';
import styles from './AppHeader.module.css';

type AppHeaderProps = {
  version: string;
  subtitle?: string;
  large?: boolean;
  rightSlot?: ComponentChildren;
};

export function AppHeader({ version, subtitle, large = false, rightSlot }: AppHeaderProps) {
  return (
    <header class={styles.header}>
      <div class={styles.brand}>
        <img
          src="/icons/icon-48.png"
          alt=""
          class={cx(styles.logo, large && styles.logoLarge)}
          width={large ? 34 : 28}
          height={large ? 34 : 28}
        />
        <div class={styles.titles}>
          <h1 class={styles.name}>{APP_NAME}</h1>
          {subtitle !== undefined ? <p class={styles.subtitle}>{subtitle}</p> : null}
        </div>
      </div>
      {rightSlot ?? <Badge tone="accent">v{version}</Badge>}
    </header>
  );
}
