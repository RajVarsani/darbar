import { Archive as ArchiveIcon, ArrowCounterClockwise } from '@phosphor-icons/react';
import { Button as HeroButton } from '@heroui/react';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { ago, stamp } from '../../lib/format/time';
import { Drawer } from '../drawer/drawer';
import { Search } from '../field/field';
import { Pressable } from '../pressable/pressable';
import { Tip } from '../tooltip/tip';
import styles from './archive.module.css';

export type ArchiveRow = { id: string; title: string; meta: ReactNode; seconds: number; search: string };

// the small quiet button at a board's top right
export function ArchiveButton({ count, onPress, noun = 'items' }: { count: number; onPress: () => void; noun?: string }) {
  return (
    <Tip content="Archive (g a)" placement="bottom">
      <HeroButton variant="ghost" size="sm" className={styles.button} onPress={onPress} aria-label={`Archive, ${count} closed ${noun}`}>
        <ArchiveIcon aria-hidden="true" />
        <span>Archive</span>
        {count ? <span className={styles.count}>{count}</span> : null}
      </HeroButton>
    </Tip>
  );
}

const SHOWN = 200;

// closed items or tasks, newest first, searchable; a row opens it, the arrow reopens it
export function ArchiveDrawer({ rows, isOpen, onClose, onOpen, onReopen, noun = 'items' }: {
  noun?: string;
  rows: ArchiveRow[]; isOpen: boolean; onClose: () => void; onOpen: (id: string) => void; onReopen: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const q = useDeferredValue(query.trim().toLowerCase());
  const shown = useMemo(() => rows.filter(r => !q || r.search.includes(q)).toSorted((a, b) => b.seconds - a.seconds), [rows, q]);
  return (
    <Drawer title="Archive" isOpen={isOpen} onClose={onClose} aside={<span className={styles.titleCount}>{rows.length}</span>}>
      <div className={styles.wrap}>
        <Search label={`Search closed ${noun}`} className={styles.search} value={query} onChange={setQuery} placeholder="Search" />
        <ul className={styles.list}>
          {shown.slice(0, SHOWN).map(r => (
            <li key={r.id} className={styles.row}>
              <Pressable className={styles.open} onPress={() => { onOpen(r.id); onClose(); }}>
                <span className={styles.title}>{r.title}</span>
                <span className={styles.meta}>{r.meta}<Tip content={stamp(r.seconds)}><time className={styles.when}>{ago(r.seconds)}</time></Tip></span>
              </Pressable>
              <Tip content="Reopen" placement="left">
                <HeroButton isIconOnly variant="ghost" size="sm" aria-label={`Reopen ${r.title}`} className={styles.reopen} onPress={() => onReopen(r.id)}><ArrowCounterClockwise /></HeroButton>
              </Tip>
            </li>
          ))}
          {!shown.length ? <li className={styles.none}>{q ? 'No matches.' : `No closed ${noun} yet.`}</li> : null}
          {shown.length > SHOWN ? <li className={styles.none}>Latest {SHOWN} of {shown.length}. Search to narrow.</li> : null}
        </ul>
      </div>
    </Drawer>
  );
}
