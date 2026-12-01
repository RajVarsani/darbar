import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { ElementType } from 'react';
import { rewrite } from '../../lib/motion/spec';
import styles from './living-text.module.css';

// text the AI can rewrite in place: a soft shimmer while it works, then the old words blur out as the new settle in.
// Both versions share one grid cell, so the line never jumps; reduced motion swaps at once.
export function LivingText({ text, busy, as: Tag = 'span', className }: { text: string; busy?: boolean; as?: ElementType; className?: string }) {
  const reduce = useReducedMotion();
  return (
    <Tag className={styles.stack} data-busy={busy || undefined} aria-busy={busy || undefined}>
      <AnimatePresence initial={false}>
        <motion.span key={text} className={[styles.layer, className].filter(Boolean).join(' ')}
          initial={reduce ? false : rewrite.initial} animate={reduce ? { opacity: 1 } : rewrite.animate} exit={reduce ? { opacity: 0, transition: { duration: 0 } } : rewrite.exit}>
          {text}
        </motion.span>
      </AnimatePresence>
    </Tag>
  );
}
