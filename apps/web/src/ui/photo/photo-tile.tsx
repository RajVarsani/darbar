import type { ReactNode } from 'react';
import styles from './photo-tile.module.css';

// the one soft-gradient tile allowed per screen
export function PhotoTile({ chip, value, sub }: { chip: ReactNode; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className={styles.tile}>
      <span className={styles.chip}>{chip}</span>
      <span className={styles.bottom}>
        <span className={styles.value}>{value}</span>
        {sub ? <span className={styles.sub}>{sub}</span> : null}
      </span>
    </div>
  );
}
