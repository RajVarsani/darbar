import type { OpenCounts } from '../../../lib/api/types';
import { OPEN_BAR, STATUS_LABEL } from '../../../lib/format/labels';
import { HoverTip } from '../../../ui/tooltip/tip';
import styles from './open-bar.module.css';

export const openTotal = (c?: OpenCounts) => (c ? OPEN_BAR.reduce((n, s) => n + c[s], 0) : 0);

// DAR-550: one segment per open status, widths in proportion; an empty track at zero so the row never changes height
export function OpenBar({ counts, className }: { counts?: OpenCounts; className?: string }) {
  const cls = [styles.bar, className].filter(Boolean).join(' ');
  if (!counts || !openTotal(counts)) return <span className={cls} data-empty=""><span className={styles.track} /></span>;
  const parts = OPEN_BAR.filter(s => counts[s] > 0);
  const said = parts.map(s => `${counts[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(', ');
  const breakdown = (
    <span className={styles.tip}>
      {parts.map(s => (
        <span key={s} className={styles.line}>
          <i className={styles.swatch} style={{ background: `var(--open-bar-${s})` }} />
          <span>{STATUS_LABEL[s]}</span>
          <span className={styles.n}>{counts[s]}</span>
        </span>
      ))}
    </span>
  );
  return (
    <HoverTip content={breakdown} className={cls} placement="right" focusable>
      <span className={styles.track} style={{ gridTemplateColumns: parts.map(s => `${counts[s]}fr`).join(' ') }} role="img" aria-label={said}>
        {parts.map(s => <span key={s} style={{ background: `var(--open-bar-${s})` }} />)}
      </span>
    </HoverTip>
  );
}
