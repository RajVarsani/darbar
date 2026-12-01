import { CheckCircle } from '@phosphor-icons/react';
import { AnimatePresence, LayoutGroup } from 'motion/react';
import type { RefObject } from 'react';
import { Kbd } from '../../../ui/kbd/kbd';
import { Search } from '../../../ui/field/field';
import { LaneBoard, LaneColumn, LaneEmpty, LaneNote, LaneRail, LaneSub } from '../../../ui/kanban/lane';
import { VIEW_LABEL, VIEWS, type DeskColumns, type DeskView } from '../model/desk-model';
import { DeskCard } from './desk-card';
import styles from './board.module.css';

type Props = {
  columns: DeskColumns;
  counts: Record<DeskView, number>;
  doneTotal: number;
  doneOpen: boolean;
  onDone: (open: boolean) => void;
  activeColumn: DeskView | null;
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

export function DeskBoard(p: Props) {
  const template = VIEWS.map(v => v === 'done' && !p.doneOpen ? '40px' : 'minmax(var(--desk-col-min), 1fr)').join(' ');
  return (
    <section className={styles.pane} aria-label="Desk">
      <header className={styles.header}>
        <Search label="Search desk" className={styles.search} value={p.query} onChange={p.onQuery} inputRef={p.searchRef} placeholder="Search" end={<Kbd>/</Kbd>} />
      </header>
      <LayoutGroup id="desk-board">
        <LaneBoard className={styles.board} columns={template} label="Desk board">
          {VIEWS.map(v => {
            const rows = p.columns[v];
            if (v === 'done' && !p.doneOpen) return <LaneRail key={v} label={VIEW_LABEL[v]} mark={<CheckCircle size={14} weight="bold" aria-hidden="true" />} count={p.counts.done} onOpen={() => p.onDone(true)} />;
            return (
              <LaneColumn
                key={v}
                className={styles.column}
                label={VIEW_LABEL[v]}
                count={p.counts[v] || null}
                active={p.activeColumn === v}
                onFold={v === 'done' ? () => p.onDone(false) : undefined}
              >
                <AnimatePresence initial={false}>
                  {rows.flatMap((r, i) => {
                    const head = v === 'mine' && r.group === 'routing' && rows[i - 1]?.group !== 'routing' ? [<LaneSub key="h-routing">Needs routing</LaneSub>] : [];
                    return [...head, <DeskCard key={r.id} row={r} selected={r.id === p.selectedId} onSelect={p.onSelect} names={p.names} />];
                  })}
                </AnimatePresence>
                {!rows.length ? <LaneEmpty>{p.query ? 'No matches.' : EMPTY[v]}</LaneEmpty> : null}
                {v === 'done' && p.doneTotal > rows.length ? <LaneNote>Latest {rows.length} of {p.doneTotal}</LaneNote> : null}
              </LaneColumn>
            );
          })}
        </LaneBoard>
      </LayoutGroup>
    </section>
  );
}
