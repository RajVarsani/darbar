import type { ReactNode } from 'react';
import styles from './metric-columns.module.css';

export type MetricColumn = { key: string; label: string; value: number; display?: string; title?: string };

type Props = {
  columns: MetricColumn[];
  focus: number;
  onFocus?: (i: number) => void;
  onPick?: (i: number) => void;
  chartHeight?: number;
  tooltip?: ReactNode;
  axis?: boolean;
  label: string;
};

// five ticks with one step of headroom above the tallest bar, so the tooltip has room
const ticksFor = (max: number) => {
  const step = Math.max(1, Math.ceil(max / 4));
  return Array.from({ length: 6 }, (_, i) => step * i);
};

// labelled metric columns with thin dividers; each carries a hatched bar scaled to the max,
// the focused column gets a soft glow, a solid bar and a black numeral
export function MetricColumns({ columns, focus, onFocus, onPick, chartHeight = 0, tooltip, axis, label }: Props) {
  const max = Math.max(1, ...columns.map(c => c.value));
  const ticks = ticksFor(max);
  const top = axis ? ticks.at(-1)! : max * 1.25;
  const chart = chartHeight > 0;
  return (
    <div className={styles.wrap} data-axis={axis || undefined} role="group" aria-label={label} style={{ '--chart-h': `${chartHeight}px`, '--cols': columns.length } as React.CSSProperties}>
      {axis && chart ? (
        <div className={styles.axis} aria-hidden="true">
          {ticks.slice(0, -1).map(t => <span key={t} style={{ bottom: (t / top) * chartHeight }}>{t}</span>)}
        </div>
      ) : null}
      {columns.map((c, i) => {
        const h = chart ? Math.round((c.value / top) * chartHeight) : 0;
        const focused = i === focus;
        return (
          <button
            key={c.key}
            type="button"
            className={styles.col}
            data-focus={focused || undefined}
            aria-pressed={onPick ? focused : undefined}
            title={c.title}
            onMouseEnter={onFocus ? () => onFocus(i) : undefined}
            onFocus={onFocus ? () => onFocus(i) : undefined}
            onClick={onPick ? () => onPick(i) : undefined}
          >
            <span className={styles.label}>{c.label}</span>
            <span className={styles.value}>{c.display ?? c.value}</span>
            {chart ? (
              <span className={styles.plot}>
                {focused ? <span className={styles.glow} aria-hidden="true" /> : null}
                <span className={styles.marker} style={{ bottom: h + 10 }} aria-hidden="true" />
                {h ? <span className={styles.bar} style={{ height: h }} aria-hidden="true" /> : null}
                {focused && tooltip ? <span className={styles.tip} style={{ bottom: Math.max(h, 0) + 20 }}>{tooltip}</span> : null}
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}
