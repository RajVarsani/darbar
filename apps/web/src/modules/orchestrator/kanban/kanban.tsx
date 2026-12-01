import { useState } from 'react';
import type { Task, TaskStatus } from '../../../lib/api/types';
import { CLOSED } from '../../../lib/format/labels';
import { LaneBoard } from '../../../ui/kanban/lane';
import type { BoardModel } from '../hooks/use-board-model';
import { FoldedRail } from './folded-rail';
import { KanbanColumn } from './kanban-column';
import styles from './kanban.module.css';

export const KANBAN: TaskStatus[] = ['backlog', 'todo', 'in_progress', 'in_review', 'qa', 'blocked', 'done'];
const FOLDABLE = new Set<TaskStatus>(['backlog', 'done']);
// the working columns stay on screen even when empty; the rest appear only when they hold cards
const CORE = new Set<TaskStatus>(['todo', 'in_progress', 'in_review']);
const DONE_SHOWN = 20;

type Props = { model: BoardModel; selected: string | null; onOpen: (ref: string) => void; onMove: (t: Task, s: TaskStatus) => void };

// a subtask rides inside its open parent's card; under a closed parent it is a card of its own
export function nested(model: BoardModel, t: Task) {
  const parent = t.parentTaskId ? model.byId.get(t.parentTaskId) : undefined;
  return !!parent && parent.type !== 'review' && !CLOSED.has(parent.status);
}

// the visible order j/k walks: board columns left to right, newest first
export function boardOrder(model: BoardModel) {
  return KANBAN.filter(s => !FOLDABLE.has(s)).flatMap(s => cardsFor(model, s));
}

export function cardsFor(model: BoardModel, status: TaskStatus) {
  const cards = model.work.filter(t => t.status === status && !nested(model, t)).toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return status === 'done' ? cards.slice(0, DONE_SHOWN) : cards;
}

export function Kanban({ model, selected, onOpen, onMove }: Props) {
  // `flipped` holds the folded columns the viewer opened (or open ones they folded)
  const [flipped, setFlipped] = useState<Set<TaskStatus>>(new Set());
  const toggle = (s: TaskStatus) => setFlipped(prev => { const next = new Set(prev); if (next.has(s)) next.delete(s); else next.add(s); return next; });
  const totals = new Map(KANBAN.map(s => [s, model.work.filter(t => t.status === s && !nested(model, t)).length]));
  const drop = (ref: string, status: TaskStatus) => { const t = model.byRef.get(ref); if (t && t.status !== status) onMove(t, status); };
  const columns = KANBAN
    .filter(s => CORE.has(s) || (totals.get(s) ?? 0) > 0)
    .map(s => ({ s, folded: FOLDABLE.has(s) !== flipped.has(s) }));

  return (
    <LaneBoard className={styles.board} columns={columns.map(c => c.folded ? '44px' : 'var(--orch-col)').join(' ')}>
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
            onFold={FOLDABLE.has(s) ? () => toggle(s) : undefined}
          />
        );
      })}
    </LaneBoard>
  );
}
