import { Chip as HeroChip } from '@heroui/react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { HoverTip } from '../tooltip/tip';
import styles from './chip.module.css';

type Props = { children: ReactNode; href?: string | null; to?: string; title?: string; tone?: 'default' | 'mono'; external?: boolean };

// HeroUI chip; a link chip renders the chip as the anchor
export function Chip({ children, href, to, title, tone = 'default', external }: Props) {
  const cls = [styles.chip, tone === 'mono' ? styles.mono : ''].join(' ');
  if (to) return <HeroChip className={cls} render={p => <Link {...(p as object)} href={to} />}>{children}</HeroChip>;
  if (href) {
    return <HeroChip className={cls} render={p => <a {...(p as object)} href={href} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})} />}>{children}</HeroChip>;
  }
  const chip = <HeroChip className={cls}>{children}</HeroChip>;
  return title ? <HoverTip content={title}>{chip}</HoverTip> : chip;
}
