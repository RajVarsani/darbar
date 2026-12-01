import { CaretLeft } from '@phosphor-icons/react';
import { useState } from 'react';
import type { Task, TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
import { CountBadge } from '../../../ui/badge/count-badge';
import { IconButton } from '../../../ui/button/button';
import { StatusDot } from '../../../ui/glyphs/glyphs';
import type { BoardModel } from '../hooks/use-board-model';
import { TaskCard } from './task-card';
import styles from './kanban.module.css';

type Props = {
  status: TaskStatus;
  total: number;
  cards: Task[];
  model: BoardModel;
  selected: string | null;
  onOpen: (ref: string) => void;
  onDrop: (ref: string) => void;
  onFold?: () => void;
};

export function useDropTarget(onDrop: (ref: string) => void) {
  const [over, setOver] = useState(false);
  return {
    over,
    handlers: {
      onDragOver: (e: React.DragEvent) => { if (e.dataTransfer.types.includes('text/x-task')) { e.preventDefault(); setOver(true); } },
      onDragLeave: () => setOver(false),
      onDrop: (e: React.DragEvent) => { e.preventDefault(); setOver(false); const ref = e.dataTransfer.getData('text/x-task'); if (ref) onDrop(ref); },
    },
  };
}

export function KanbanColumn({ status, total, cards, model, selected, onOpen, onDrop, onFold }: Props) {
  const { over, handlers } = useDropTarget(onDrop);
  return (
    <section className={styles.column} data-over={over || undefined} aria-label={STATUS_LABEL[status]} {...handlers}>
      <header className={styles.columnHead}>
        <StatusDot status={status} />
        <h3>{STATUS_LABEL[status]}</h3>
        <CountBadge n={total} />
        {onFold ? <span className={styles.fold}><IconButton label={`Fold ${STATUS_LABEL[status]}`} size={28} onPress={onFold}><CaretLeft /></IconButton></span> : null}
      </header>
      <ul className={styles.cards}>
        {cards.map(t => (
          <TaskCard
            key={t._id}
            task={t}
            reviews={model.reviewsOf(t)}
            feedback={model.feedbackOf(t)}
            parent={t.parentTaskId ? model.byId.get(t.parentTaskId) : undefined}
            selected={selected === t.shortId}
            onOpen={onOpen}
          />
        ))}
        {total > cards.length ? <li className={styles.more}>Latest {cards.length} of {total}</li> : null}
        {!cards.length ? <li className={styles.emptyCol}>No tasks</li> : null}
      </ul>
    </section>
  );
}
