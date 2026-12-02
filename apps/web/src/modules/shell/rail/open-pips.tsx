import { motion, useReducedMotion } from 'motion/react';
import type { OpenCounts } from '../../../lib/api/types';
import { OPEN_BAR, STATUS_LABEL } from '../../../lib/format/labels';
import { HoverTip } from '../../../ui/tooltip/tip';
import styles from './open-pips.module.css';

export const openTotal = (c?: OpenCounts) => (c ? OPEN_BAR.reduce((n, s) => n + c[s], 0) : 0);
export const openSaid = (c?: OpenCounts) => (c ? OPEN_BAR.filter(s => c[s] > 0).map(s => `${c[s]} ${STATUS_LABEL[s].toLowerCase()}`).join(', ') : '');

const BREATHE = { duration: 1.6, ease: 'easeInOut', repeat: Infinity } as const;

// per-status counts for the tooltip, under the full name when the row only shows its code
export function OpenBreakdown({ counts, name }: { counts?: OpenCounts; name?: string }) {
  const parts = counts ? OPEN_BAR.filter(s => counts[s] > 0) : [];
  if (!name && !parts.length) return null;
  return (
    <span className={styles.tip}>
      {name ? <span className={styles.name}>{name}</span> : null}
      {parts.map(s => (
        <span key={s} className={styles.line}>
          <i className={styles.swatch} style={{ background: `var(--open-bar-${s})` }} />
          <span>{STATUS_LABEL[s]}</span>
          <span className={styles.n}>{counts![s]}</span>
        </span>
      ))}
    </span>
  );
}

// past the cap, blocked and in_review always show; todo folds into the leading "+N" first, then in_progress
const fit = (c: OpenCounts | undefined, max: number, fold: number): OpenCounts => {
  if (!c) return { todo: 0, in_progress: 0, in_review: 0, blocked: 0 };
  if (openTotal(c) <= max) return c;
  const room = Math.max(0, fold - c.blocked - c.in_review);
  const in_progress = Math.min(c.in_progress, room);
  return { todo: Math.min(c.todo, room - in_progress), in_progress, in_review: c.in_review, blocked: c.blocked };
};

// DAR-554: one square per open ticket in workflow order, blocked ones breathe; past `max` it shows at most `fold` after a "+N".
// The line keeps its height at zero so rows never change size.
export function Pips({ counts, max, fold, mini, className }: { counts?: OpenCounts; max: number; fold: number; mini?: boolean; className?: string }) {
  const reduce = useReducedMotion();
  const keep = fit(counts, max, fold);
  const shown = OPEN_BAR.flatMap(s => Array<keyof OpenCounts>(keep[s]).fill(s));
  const more = openTotal(counts) - shown.length;
  return (
    <span className={[styles.pips, className].filter(Boolean).join(' ')} data-mini={mini || undefined} aria-hidden="true">
      {more ? <span className={styles.more}>+{more}</span> : null}
      {shown.map((s, i) => s === 'blocked' && !reduce
        ? <motion.i key={i} style={{ background: `var(--open-bar-${s})` }} animate={{ opacity: [1, 0.35, 1] }} transition={BREATHE} />
        : <i key={i} style={{ background: `var(--open-bar-${s})` }} />)}
    </span>
  );
}

// the expanded row's pip line: a tab stop with the breakdown on hover and focus, an empty reserved line at zero
export function OpenPips({ counts, className }: { counts?: OpenCounts; className?: string }) {
  const cls = [styles.hold, className].filter(Boolean).join(' ');
  if (!openTotal(counts)) return <span className={cls}><Pips counts={counts} max={12} fold={12} /></span>;
  return (
    <HoverTip content={<OpenBreakdown counts={counts} />} className={cls} placement="right" focusable>
      <span role="img" aria-label={openSaid(counts)}><Pips counts={counts} max={12} fold={12} /></span>
    </HoverTip>
  );
}
