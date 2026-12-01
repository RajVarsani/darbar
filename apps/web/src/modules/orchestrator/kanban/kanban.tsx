import { useState } from 'react';
import type { Task, TaskStatus } from '../../../lib/api/types';
import { LaneBoard } from '../../../ui/kanban/lane';
import type { BoardModel } from '../hooks/use-board-model';
import { FoldedRail } from './folded-rail';
import { KanbanColumn } from './kanban-column';
import styles from './kanban.module.css';

export const KANBAN: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'qa', 'blocked', 'done'];
const FOLDABLE = new Set<TaskStatus>(['backlog', 'done']);
const DONE_SHOWN = 20;

type Props = { model: BoardModel; selected: string | null; onOpen: (ref: string) => void; onMove: (t: Task, s: TaskStatus) => void };

// the visible order j/k walks: board columns left to right, newest first
export function boardOrder(model: BoardModel) {
  return KANBAN.filter(s => !FOLDABLE.has(s)).flatMap(s => cardsFor(model, s));
}

export function cardsFor(model: BoardModel, status: TaskStatus) {
  const cards = model.work.filter(t => t.status === status).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return status === 'done' ? cards.slice(0, DONE_SHOWN) : cards;
}

export function Kanban({ model, selected, onOpen, onMove }: Props) {
  // `flipped` holds the columns the viewer toggled
  const [flipped, setFlipped] = useState<Set<TaskStatus>>(new Set());
  const toggle = (s: TaskStatus) => setFlipped(prev => { const next = new Set(prev); if (next.has(s)) next.delete(s); else next.add(s); return next; });
  const totals = new Map(KANBAN.map(s => [s, model.work.filter(t => t.status === s).length]));
  const drop = (ref: string, status: TaskStatus) => { const t = model.byRef.get(ref); if (t && t.status !== status) onMove(t, status); };
  // backlog, done and any empty column start as rails (they still take drops); a press flips one
  const columns = KANBAN.map(s => ({ s, folded: (FOLDABLE.has(s) || totals.get(s) === 0) !== flipped.has(s) }));

  return (
    <LaneBoard className={styles.board} columns={columns.map(c => c.folded ? '40px' : 'minmax(216px, 1fr)').join(' ')}>
      {columns.map(({ s, folded }) => {
        const total = totals.get(s) ?? 0;
        return folded ? (
          <FoldedRail key={s} status={s} count={total} onOpen={() => toggle(s)} onDrop={ref => drop(ref, s)} />
        ) : (
          <KanbanColumn
            key={s}
            status={s}
            total={total}
            cards={cardsFor(model, s)}
            model={model}
            selected={selected}
            onOpen={onOpen}
            onDrop={ref => drop(ref, s)}
            onFold={() => toggle(s)}
          />
        );
      })}
    </LaneBoard>
  );
}
