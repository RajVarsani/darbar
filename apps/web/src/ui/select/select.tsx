import { CaretDown } from '@phosphor-icons/react';
import type { SelectHTMLAttributes } from 'react';
import styles from './select.module.css';

type Props = Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'> & { scale?: 'sm' | 'md'; block?: boolean };

export function Select({ scale = 'md', block, className, children, ...rest }: Props) {
  return (
    <span className={[styles.wrap, className].filter(Boolean).join(' ')} data-size={scale} data-block={block || undefined}>
      <select className={styles.select} {...rest}>{children}</select>
      <CaretDown className={styles.caret} aria-hidden="true" weight="bold" />
    </span>
  );
}
