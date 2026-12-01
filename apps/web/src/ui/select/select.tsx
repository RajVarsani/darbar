import { ListBox, Select as HeroSelect } from '@heroui/react';
import type { ReactNode } from 'react';
import { OverlaySurface } from '../motion/surface';
import styles from './select.module.css';

export type SelectOption<T extends string> = { value: T; label: ReactNode; text?: string };

type Props<T extends string> = {
  value: T | '';
  onChange: (v: T) => void;
  options: SelectOption<T>[];
  label: string;
  placeholder?: string;
  scale?: 'sm' | 'md';
  block?: boolean;
  isDisabled?: boolean;
  autoFocus?: boolean;
  className?: string;
};

// HeroUI Select as a hairline pill; '' is "nothing chosen" and shows the placeholder
export function Select<T extends string>({ value, onChange, options, label, placeholder, scale = 'md', block, isDisabled, autoFocus, className }: Props<T>) {
  return (
    <HeroSelect
      aria-label={label}
      placeholder={placeholder}
      value={value === '' ? null : value}
      onChange={k => { if (k !== null && k !== undefined) onChange(String(k) as T); }}
      isDisabled={isDisabled}
      fullWidth={block}
      className={className}
      data-size={scale}
    >
      <HeroSelect.Trigger autoFocus={autoFocus}>
        <HeroSelect.Value />
        <HeroSelect.Indicator />
      </HeroSelect.Trigger>
      <HeroSelect.Popover>
        <OverlaySurface className={styles.menu}>
        <ListBox>
          {options.map(o => (
            <ListBox.Item key={o.value} id={o.value} textValue={o.text ?? (typeof o.label === 'string' ? o.label : o.value)}>
              {o.label}
              <ListBox.ItemIndicator />
            </ListBox.Item>
          ))}
        </ListBox>
        </OverlaySurface>
      </HeroSelect.Popover>
    </HeroSelect>
  );
}
