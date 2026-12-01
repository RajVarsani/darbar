import { Button as HeroButton, Link as HeroLink, ToggleButton } from '@heroui/react';
import type { CSSProperties, ReactNode } from 'react';
import { Tip } from '../tooltip/tip';
import styles from './button.module.css';

type Tone = 'default' | 'primary' | 'ghost';
const VARIANT = { default: 'outline', primary: 'primary', ghost: 'ghost' } as const;

type Common = { tone?: Tone; size?: 'sm' | 'md'; icon?: ReactNode; hint?: string; children?: ReactNode; className?: string; isDisabled?: boolean; autoFocus?: boolean };

function Body({ icon, hint, children }: Pick<Common, 'icon' | 'hint' | 'children'>) {
  return (
    <>
      {icon ? <span className={styles.icon} aria-hidden="true">{icon}</span> : null}
      {children ? <span>{children}</span> : null}
      {hint ? <kbd className={styles.hint} aria-hidden="true">{hint}</kbd> : null}
    </>
  );
}

export function Button({ tone = 'default', size = 'md', icon, hint, children, className, type = 'button', onPress, ...rest }: Common & { type?: 'button' | 'submit'; onPress?: () => void }) {
  return (
    <HeroButton type={type} variant={VARIANT[tone]} size={size} className={className} onPress={onPress} {...rest}>
      <Body icon={icon} hint={hint}>{children}</Body>
    </HeroButton>
  );
}

// pressed state for a mode switch (Merge, Reply, Send)
export function Toggle({ tone = 'default', size = 'md', icon, hint, children, className, isSelected, onChange, isDisabled }: Common & { isSelected: boolean; onChange: (v: boolean) => void }) {
  return (
    <ToggleButton variant={tone === 'ghost' ? 'ghost' : 'default'} size={size} className={className} isSelected={isSelected} onChange={onChange} isDisabled={isDisabled}>
      <Body icon={icon} hint={hint}>{children}</Body>
    </ToggleButton>
  );
}

type IconProps = { label: string; children: ReactNode; size?: number; className?: string; onPress?: () => void; tip?: boolean };

// round hairline button, like the reference "..." control
export function IconButton({ label, children, size = 44, className, onPress, tip = true }: IconProps) {
  const button = (
    <HeroButton isIconOnly variant="outline" aria-label={label} className={[styles.round, className].filter(Boolean).join(' ')} style={{ '--round': `${size}px` } as CSSProperties} onPress={onPress}>
      <span aria-hidden="true">{children}</span>
    </HeroButton>
  );
  return tip ? <Tip content={label} placement="bottom">{button}</Tip> : button;
}

export function IconLink({ label, children, href, size = 44, className }: { label: string; children: ReactNode; href: string; size?: number; className?: string }) {
  return (
    <Tip content={label} placement="bottom">
      <HeroLink href={href} target="_blank" rel="noreferrer" aria-label={label} className={[styles.round, styles.roundLink, className].filter(Boolean).join(' ')} style={{ '--round': `${size}px` } as CSSProperties}>
        <span aria-hidden="true">{children}</span>
      </HeroLink>
    </Tip>
  );
}

// primary pill that is a link out (e.g. "Open" on a Linear event)
export function ButtonLink({ href, children, icon, quiet }: { href: string; children: ReactNode; icon?: ReactNode; quiet?: boolean }) {
  return (
    <HeroLink href={href} target="_blank" rel="noreferrer" className={[styles.pillLink, quiet ? styles.quietLink : ''].join(' ')}>
      <span>{children}</span>
      {icon ? <span className={styles.icon} aria-hidden="true">{icon}</span> : null}
    </HeroLink>
  );
}
