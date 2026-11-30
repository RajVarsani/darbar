import type { ReactNode } from 'react';
import { Link } from 'wouter';
import styles from './chip.module.css';

type Props = { children: ReactNode; href?: string | null; to?: string; title?: string; tone?: 'default' | 'mono'; external?: boolean };

export function Chip({ children, href, to, title, tone = 'default', external }: Props) {
  const cls = [styles.chip, tone === 'mono' ? styles.mono : ''].join(' ');
  if (to) return <Link href={to} className={cls} title={title}>{children}</Link>;
  if (href) {
    return (
      <a className={cls} href={href} title={title} {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}>
        {children}
      </a>
    );
  }
  return <span className={cls} title={title}>{children}</span>;
}
