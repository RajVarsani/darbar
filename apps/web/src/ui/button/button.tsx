import type { ButtonHTMLAttributes, ReactNode } from 'react';
import styles from './button.module.css';

type Props = ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'default' | 'primary' | 'ghost' | 'danger';
  size?: 'sm' | 'md';
  icon?: ReactNode;
  hint?: string;
};

export function Button({ tone = 'default', size = 'md', icon, hint, children, className, type = 'button', ...rest }: Props) {
  return (
    <button type={type} className={[styles.button, styles[tone], styles[size], className].filter(Boolean).join(' ')} {...rest}>
      {icon ? <span className={styles.icon} aria-hidden="true">{icon}</span> : null}
      {children ? <span>{children}</span> : null}
      {hint ? <kbd className={styles.hint} aria-hidden="true">{hint}</kbd> : null}
    </button>
  );
}

type IconProps = ButtonHTMLAttributes<HTMLButtonElement> & { label: string; children: ReactNode; size?: number };

// round ghost button with a hairline border, like the reference "..." control
export function IconButton({ label, children, size = 44, className, type = 'button', style, ...rest }: IconProps) {
  return (
    <button type={type} aria-label={label} title={label} className={[styles.round, className].filter(Boolean).join(' ')} style={{ width: size, height: size, ...style }} {...rest}>
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

export function IconLink({ label, children, href, size = 44 }: { label: string; children: ReactNode; href: string; size?: number }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" aria-label={label} title={label} className={styles.round} style={{ width: size, height: size }}>
      <span aria-hidden="true">{children}</span>
    </a>
  );
}
