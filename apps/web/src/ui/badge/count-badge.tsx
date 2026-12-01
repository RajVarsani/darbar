import { Chip } from '@heroui/react';
import { AnimatedNumber } from '../motion/animated-number';
import styles from './count-badge.module.css';

// small inline count; renders nothing at zero
export function CountBadge({ n, tone = 'default', label }: { n: number; tone?: 'default' | 'bad'; label?: string }) {
  if (!n) return null;
  return (
    <Chip className={styles.badge} data-tone={tone} aria-label={label ? `${n} ${label}` : undefined}>
      <AnimatedNumber value={n} />
    </Chip>
  );
}
