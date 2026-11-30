import { Fragment, type ReactNode } from 'react';
import styles from './tip-pill.module.css';

// small pill tooltip: segments joined by hairline separators, e.g. "5 tasks | 2 orchestrators"
export function TipPill({ parts, className }: { parts: ReactNode[]; className?: string }) {
  return (
    <span className={[styles.pill, className].filter(Boolean).join(' ')}>
      {parts.map((p, i) => <Fragment key={i}>{i ? <i className={styles.sep} aria-hidden="true" /> : null}<span>{p}</span></Fragment>)}
    </span>
  );
}

export const Strong = ({ children }: { children: ReactNode }) => <b className={styles.strong}>{children}</b>;
