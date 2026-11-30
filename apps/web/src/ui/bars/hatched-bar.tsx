import styles from './hatched-bar.module.css';

type Props = { label: string; value: number; max: number; tone: 'blue' | 'green' | 'pink' | 'ink'; display?: string; onClick?: () => void };

// labelled horizontal hatched capsule, like a metric row
export function HatchedBar({ label, value, max, tone, display, onClick }: Props) {
  const pct = max ? Math.max(value ? 4 : 0, Math.round((value / max) * 100)) : 0;
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag type={onClick ? 'button' : undefined} className={styles.row} onClick={onClick}>
      <span className={styles.head}><span className={styles.label}>{label}</span><span className={styles.value}>{display ?? value}</span></span>
      <span className={styles.track} role="img" aria-label={`${label}: ${display ?? value}`}>
        {pct ? <span className={styles.fill} data-tone={tone} style={{ width: `${pct}%` }} /> : null}
      </span>
    </Tag>
  );
}
