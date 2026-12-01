import { AnimatePresence, LayoutGroup } from 'motion/react';
import type { RefObject } from 'react';
import { Kbd } from '../../../ui/kbd/kbd';
import { Search } from '../../../ui/field/field';
import { ArchiveButton } from '../../../ui/archive/archive';
import { LaneBoard, LaneColumn, LaneEmpty, LaneSub } from '../../../ui/kanban/lane';
import { BOARD, VIEW_LABEL, type BoardView, type DeskColumns, type DeskView } from '../model/desk-model';
import { DeskCard } from './desk-card';
import type { SourceAction } from '../sources/source-drag';
import styles from './board.module.css';

type Props = {
  columns: DeskColumns;
  counts: Record<DeskView, number>;
  onArchive: () => void;
  onMerge: (fromId: string, toId: string) => void;
  onSource?: SourceAction;
  activeColumn: BoardView | null;
  query: string;
  onQuery: (q: string) => void;
  searchRef: RefObject<HTMLInputElement | null>;
  selectedId: string | null;
  onSelect: (id: string) => void;
  names: Record<string, string>;
};

const EMPTY: Record<BoardView, string> = {
  mine: 'Nothing needs you.',
  agents: 'Nothing is with an orchestrator.',
  people: 'You are not waiting on anyone.',
};

export function DeskBoard(p: Props) {
  const template = BOARD.map(() => 'minmax(var(--desk-col-min), var(--desk-col-max))').join(' ');
  return (
    <section className={styles.pane} aria-label="Court">
      <header className={styles.header}>
        <Search label="Search the court" className={styles.search} value={p.query} onChange={p.onQuery} inputRef={p.searchRef} placeholder="Search" end={<Kbd>/</Kbd>} />
        <ArchiveButton noun="matters" count={p.counts.done} onPress={p.onArchive} />
      </header>
      <LayoutGroup id="desk-board">
        <LaneBoard className={styles.board} columns={template} label="Court board">
          {BOARD.map(v => {
            const rows = p.columns[v];
            return (
              <LaneColumn
                key={v}
                className={styles.column}
                label={VIEW_LABEL[v]}
                count={p.counts[v] || null}
                active={p.activeColumn === v}
              >
                <AnimatePresence initial={false}>
                  {rows.flatMap((r, i) => {
                    const head = v === 'mine' && r.group === 'routing' && rows[i - 1]?.group !== 'routing' ? [<LaneSub key="h-routing">Needs routing</LaneSub>] : [];
                    return [...head, <DeskCard key={r.id} row={r} selected={r.id === p.selectedId} onSelect={p.onSelect} names={p.names} onMerge={p.onMerge} onSource={p.onSource} />];
                  })}
                </AnimatePresence>
                {!rows.length ? <LaneEmpty>{p.query ? 'No matches.' : EMPTY[v]}</LaneEmpty> : null}
              </LaneColumn>
            );
          })}
        </LaneBoard>
      </LayoutGroup>
    </section>
  );
}
