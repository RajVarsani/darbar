import { CaretLeft } from '@phosphor-icons/react';
import { useState } from 'react';
import type { Task, TaskStatus } from '../../../lib/api/types';
import { STATUS_LABEL } from '../../../lib/format/labels';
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

export function KanbanColumn({ status, total, cards, model, selected, onOpen, onDrop, onFold }: Props) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={styles.column}
      data-over={over || undefined}
      aria-label={STATUS_LABEL[status]}
      onDragOver={e => { if (e.dataTransfer.types.includes('text/x-task')) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={e => { e.preventDefault(); setOver(false); const ref = e.dataTransfer.getData('text/x-task'); if (ref) onDrop(ref); }}
    >
      <header className={styles.columnHead}>
        <StatusDot status={status} />
        <h3>{STATUS_LABEL[status]}</h3>
        <span className={styles.count}>{total}</span>
        {onFold ? <button type="button" className={styles.fold} onClick={onFold} aria-label={`Fold ${STATUS_LABEL[status]}`}><CaretLeft /></button> : null}
      </header>
      <div className={styles.cards}>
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
        {total > cards.length ? <p className={styles.more}>Latest {cards.length} of {total}. The List tab has every row.</p> : null}
        {!cards.length ? <p className={styles.emptyCol}>No tasks</p> : null}
      </div>
    </section>
  );
}
