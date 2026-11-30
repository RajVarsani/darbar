import styles from './dot-matrix.module.css';

// percentage as a row of dots; dark green lit, light rest
type Props = { pct: number; steps?: number; label: string; tone?: 'green' | 'warn' | 'bad' };

export function DotMeter({ pct, steps = 10, label, tone = 'green' }: Props) {
  const lit = Math.round((Math.min(100, Math.max(0, pct)) / 100) * steps);
  return (
    <span className={styles.row} data-tone={tone} role="img" aria-label={label} title={label}>
      {Array.from({ length: steps }, (_, i) => <i key={i} className={styles.dot} data-on={i < lit || undefined} />)}
    </span>
  );
}
