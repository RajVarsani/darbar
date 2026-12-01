import { Label, SearchField, TextArea, TextField } from '@heroui/react';
import type { KeyboardEvent, ReactNode, Ref } from 'react';
import styles from './field.module.css';

// labelled multi-line field
export function TextAreaField({ label, value, onChange, onKeyDown, placeholder, rows = 3, autoFocus, name }: {
  label: string; value: string; onChange: (v: string) => void; onKeyDown?: (e: KeyboardEvent<HTMLTextAreaElement>) => void; placeholder?: string; rows?: number; autoFocus?: boolean; name?: string;
}) {
  return (
    <TextField className={styles.field} value={value} onChange={onChange} name={name} autoFocus={autoFocus} fullWidth>
      <Label>{label}</Label>
      <TextArea rows={rows} placeholder={placeholder} onKeyDown={onKeyDown} fullWidth />
    </TextField>
  );
}

// field label around any HeroUI control that carries its own aria-label
export function FieldLabel({ label, children }: { label: string; children: ReactNode }) {
  return <div className={styles.field}><span className={styles.label} aria-hidden="true">{label}</span>{children}</div>;
}

type SearchProps = { label: string; value: string; onChange: (v: string) => void; placeholder?: string; inputRef?: Ref<HTMLInputElement>; className?: string; end?: ReactNode };

// HeroUI search field; the caller's class shapes the group
export function Search({ label, value, onChange, placeholder, inputRef, className, end }: SearchProps) {
  return (
    <SearchField aria-label={label} value={value} onChange={onChange} className={[styles.search, className].filter(Boolean).join(' ')} fullWidth>
      <SearchField.Group>
        <SearchField.SearchIcon />
        <SearchField.Input ref={inputRef} placeholder={placeholder} autoComplete="off" />
        {value ? <SearchField.ClearButton /> : end}
      </SearchField.Group>
    </SearchField>
  );
}
