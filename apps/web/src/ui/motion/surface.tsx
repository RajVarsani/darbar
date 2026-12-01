import { motion } from 'motion/react';
import type { ReactNode } from 'react';
import { rise } from '../../lib/motion/spec';
import styles from './surface.module.css';

// the visible card of a HeroUI overlay; the HeroUI root stays bare and positions it, Motion enters it
export function OverlaySurface({ children, className, from = -6, kind = 'menu' }: { children: ReactNode; className?: string; from?: number; kind?: 'menu' | 'tooltip' }) {
  const m = rise(from);
  return (
    <motion.div className={[styles[kind], className].filter(Boolean).join(' ')} initial={m.initial} animate={m.animate} transition={m.transition}>
      {children}
    </motion.div>
  );
}
