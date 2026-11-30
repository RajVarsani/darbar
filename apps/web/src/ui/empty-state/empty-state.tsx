import type { ReactNode } from 'react';
import styles from './empty-state.module.css';

export const EmptyState = ({ title, children }: { title: string; children?: ReactNode }) => (
  <div className={styles.empty}>
    <p className={styles.title}>{title}</p>
    {children ? <p className={styles.body}>{children}</p> : null}
  </div>
);
