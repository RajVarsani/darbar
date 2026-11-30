import type { HTMLAttributes, ReactNode } from 'react';
import styles from './card.module.css';

type Props = HTMLAttributes<HTMLElement> & { title?: ReactNode; actions?: ReactNode; flush?: boolean; as?: 'section' | 'div' | 'aside' };

// near-white surface, hairline border, faint top highlight, barely-there shadow
export function Card({ title, actions, flush, as: Tag = 'section', className, children, ...rest }: Props) {
  return (
    <Tag className={[styles.card, className].filter(Boolean).join(' ')} data-flush={flush || undefined} {...rest}>
      {title || actions ? (
        <header className={styles.head}>
          {title ? <h2 className={styles.title}>{title}</h2> : <span />}
          {actions ? <div className={styles.actions}>{actions}</div> : null}
        </header>
      ) : null}
      {children}
    </Tag>
  );
}
