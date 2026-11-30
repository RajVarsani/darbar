import { MagnifyingGlass } from '@phosphor-icons/react';
import type { RefObject } from 'react';
import styles from './list.module.css';

// the one accented surface on the desk: a soft blue well holding the search field
export function SearchBar({ query, onQuery, searchRef }: { query: string; onQuery: (q: string) => void; searchRef: RefObject<HTMLInputElement | null> }) {
  return (
    <div className={styles.ask}>
      <label className={styles.askField}>
        <MagnifyingGlass aria-hidden="true" />
        <span className="visually-hidden">Search desk</span>
        <input ref={searchRef} type="search" name="q" placeholder="Search titles, people and channels…" value={query} onChange={e => onQuery(e.target.value)} autoComplete="off" />
        <kbd>/</kbd>
      </label>
    </div>
  );
}
