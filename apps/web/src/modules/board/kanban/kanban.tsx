import { useState } from 'react';
import type { Task, TaskStatus } from '../../../lib/api/types';
import type { BoardModel } from '../hooks/use-board-model';
import { KanbanColumn } from './kanban-column';
import { FoldedRail } from './folded-rail';
import styles from './kanban.module.css';

export const KANBAN: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'qa', 'blocked', 'done'];
const FOLDABLE = new Set<TaskStatus>(['backlog', 'done']);
const DONE_SHOWN = 20;

type Props = { model: BoardModel; selected: string | null; compact: boolean; onOpen: (ref: string) => void; onMove: (t: Task, s: TaskStatus) => void };

export function cardsFor(model: BoardModel, status: TaskStatus) {
  const cards = model.work.filter(t => t.status === status);
  return status === 'done' ? cards.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, DONE_SHOWN) : cards.toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function Kanban({ model, selected, compact, onOpen, onMove }: Props) {
  // backlog and done start as rails, and empty columns too while the task panel narrows the board
  const [flipped, setFlipped] = useState<Set<TaskStatus>>(new Set());
  const toggle = (s: TaskStatus) => setFlipped(prev => { const next = new Set(prev); if (next.has(s)) next.delete(s); else next.add(s); return next; });
  const totals = new Map(KANBAN.map(s => [s, model.work.filter(t => t.status === s).length]));
  const foldsByDefault = (s: TaskStatus) => FOLDABLE.has(s) || (compact && totals.get(s) === 0);
  const drop = (ref: string, status: TaskStatus) => { const t = model.byRef.get(ref); if (t && t.status !== status) onMove(t, status); };
  const columns = KANBAN.map(s => ({ s, folded: foldsByDefault(s) !== flipped.has(s) }));

  return (
    <div className={styles.board} style={{ gridTemplateColumns: columns.map(c => c.folded ? '52px' : 'minmax(220px, 1fr)').join(' ') }}>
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
    </div>
  );
}
