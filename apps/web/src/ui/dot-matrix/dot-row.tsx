import styles from './dot-matrix.module.css';

// one dot per unit; each dot takes a CSS colour token name
type Props = { dots: string[]; label: string; max?: number };

export function DotRow({ dots, label, max }: Props) {
  const shown = max ? dots.slice(0, max) : dots;
  const rest = dots.length - shown.length;
  return (
    <span className={styles.row} role="img" aria-label={label} title={label}>
      {shown.map((tone, i) => <i key={i} className={styles.dot} style={{ background: `var(${tone})` }} />)}
      {rest > 0 ? <span className={styles.more}>+{rest}</span> : null}
    </span>
  );
}
