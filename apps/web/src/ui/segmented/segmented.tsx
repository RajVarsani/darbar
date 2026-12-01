import { ToggleButton, ToggleButtonGroup } from '@heroui/react';
import { useId, type ReactNode } from 'react';
import { AnimatedNumber } from '../motion/animated-number';
import { Glide } from '../motion/glide';
import { Tip } from '../tooltip/tip';
import styles from './segmented.module.css';

type Option<T extends string> = { value: T; label: ReactNode; count?: number; title?: string };
type Props<T extends string> = { options: Option<T>[]; value: T | null; onChange: (v: T) => void; label: string; size?: 'sm' | 'md'; stretch?: boolean };

// HeroUI single-select toggle group: white pill track, black active pill
export function Segmented<T extends string>({ options, value, onChange, label, size = 'md', stretch }: Props<T>) {
  const glide = `segment-${useId()}`;
  return (
    <ToggleButtonGroup
      aria-label={label}
      selectionMode="single"
      disallowEmptySelection={value !== null}
      selectedKeys={value === null ? [] : [value]}
      onSelectionChange={keys => { const [k] = [...keys]; if (k !== undefined) onChange(String(k) as T); }}
      isDetached
      fullWidth={stretch}
      className="segmented"
      data-size={size}
    >
      {options.map(o => {
        const button = (
          <ToggleButton key={o.value} id={o.value}>
            {value === o.value ? <Glide id={glide} tone="pill" /> : null}
            <span>{o.label}</span>
            {o.count !== undefined ? <AnimatedNumber className={styles.count} value={o.count} /> : null}
          </ToggleButton>
        );
        return o.title ? <Tip key={o.value} content={o.title} placement="bottom">{button}</Tip> : button;
      })}
    </ToggleButtonGroup>
  );
}
