import styles from './dot-matrix.module.css';

// dot-matrix columns: lit dots only, light green; the peak column dark green
type Props = { values: number[]; rows?: number; label: string; titles?: string[]; peak?: number; stretch?: boolean; tone?: 'green' | 'blue' | 'ink' };

export function DotColumns({ values, rows = 5, label, titles, peak, stretch, tone = 'green' }: Props) {
  const max = Math.max(1, ...values);
  const top = peak ?? values.indexOf(Math.max(...values));
  return (
    <span className={styles.columns} data-tone={tone} data-stretch={stretch || undefined} role="img" aria-label={label}
      style={stretch ? { gridTemplateColumns: `repeat(${values.length}, 1fr)` } : undefined}>
      {values.map((v, i) => {
        const lit = v === 0 ? 1 : Math.max(1, Math.round((v / max) * rows));
        return (
          <span key={i} className={styles.column} title={titles?.[i]} data-peak={i === top && v > 0 ? '' : undefined} data-zero={v === 0 || undefined}>
            {Array.from({ length: lit }, (_, r) => <i key={r} className={styles.dot} />)}
          </span>
        );
      })}
    </span>
  );
}
