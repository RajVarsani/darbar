import type { ReactNode } from 'react';
import styles from './segmented.module.css';

type Option<T extends string> = { value: T; label: ReactNode; count?: number; title?: string };
type Props<T extends string> = { options: Option<T>[]; value: T; onChange: (v: T) => void; label: string; size?: 'sm' | 'md'; stretch?: boolean };

// white pill track, black active pill
export function Segmented<T extends string>({ options, value, onChange, label, size = 'md', stretch }: Props<T>) {
  return (
    <div className={styles.track} data-size={size} data-stretch={stretch || undefined} role="radiogroup" aria-label={label}>
      {options.map(o => (
        <button key={o.value} type="button" role="radio" aria-checked={value === o.value} title={o.title} className={styles.option} onClick={() => onChange(o.value)}>
          <span>{o.label}</span>
          {o.count !== undefined ? <span className={styles.count}>{o.count}</span> : null}
        </button>
      ))}
    </div>
  );
}
