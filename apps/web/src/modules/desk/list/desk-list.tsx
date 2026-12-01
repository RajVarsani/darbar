import { AnimatePresence } from 'motion/react';
import type { RefObject } from 'react';
import { Kbd } from '../../../ui/kbd/kbd';
import { Search } from '../../../ui/field/field';
import { Segmented } from '../../../ui/segmented/segmented';
import { VIEW_LABEL, VIEWS, type DeskView, type Row } from '../model/desk-model';
import { DeskRow } from './desk-row';
import styles from './list.module.css';

type Props = {
  rows: Row[];
  counts: Record<DeskView, number>;
  view: DeskView;
  onView: (v: DeskView) => void;
  query: string;
  onQuery: (q: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  names: Record<string, string>;
};

const EMPTY: Record<DeskView, string> = {
  mine: 'Nothing needs you.',
  agents: 'Nothing is with an orchestrator.',
  people: 'You are not waiting on anyone.',
  done: 'Nothing settled yet.',
};
const GROUP = { you: 'Needs you', routing: 'Needs routing' } as const;

export function DeskList(p: Props) {
  return (
    <section className={styles.pane} aria-label="Desk">
      <header className={styles.header}>
        <Segmented label="Desk view" size="sm" value={p.view} onChange={p.onView}
          options={VIEWS.map((v, i) => ({ value: v, label: VIEW_LABEL[v], count: v === 'mine' && p.counts.mine ? p.counts.mine : undefined, title: `${VIEW_LABEL[v]} (${i + 1})` }))} />
        <Search label="Search desk" className={styles.search} value={p.query} onChange={p.onQuery} inputRef={p.searchRef} placeholder="Search" end={<Kbd>/</Kbd>} />
      </header>
      {!p.rows.length ? <p className={styles.empty}>{p.query ? 'No matches.' : EMPTY[p.view]}</p> : (
        <ul className={styles.list} aria-label={VIEW_LABEL[p.view]}>
          <AnimatePresence initial={false}>
            {p.rows.flatMap((r, i) => {
              const head = r.group && r.group !== p.rows[i - 1]?.group && (p.view === 'mine' && (r.group === 'routing' || p.rows.some(x => x.group === 'routing')))
                ? [<li key={`h-${r.group}`} className={styles.groupHead}>{GROUP[r.group]}</li>] : [];
              return [...head, <DeskRow key={r.id} row={r} selected={r.id === p.selectedId} onSelect={p.onSelect} names={p.names} />];
            })}
          </AnimatePresence>
        </ul>
      )}
    </section>
  );
}
